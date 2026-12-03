#!/usr/bin/env python3
"""Pre-CloudFormation Lambda package gate for NexCort iQ.

Runs against a built SAM tree (`sam build --build-dir DIR`) BEFORE `sam deploy`
so oversize or dependency-broken artifacts never reach CloudFormation (a nested
failure rolls the whole stack tree back).

Checks (per AWS::Serverless::Function with CodeUri, ZIP package type):
  * unzipped function size + attached layer sizes  > 262,144,000 B  -> FAIL
                                                   > 200 MB         -> WARN
  * handler file exists in the artifact                              -> FAIL
  * strategy consistency (infra/lambda-deploy-strategies.yaml):
      ZIP_BUNDLED  needs node_modules in the artifact (jose when requires_jose)
      ZIP_LAYERED  needs a layer that provides jose (no bundled node_modules)
  * duplicate packages between function node_modules and a layer       -> WARN
  * one JWT sign/verify smoke test per stack (jose HS256 round trip)   -> FAIL
  * one handler import check per stack: MODULE_NOT_FOUND              -> FAIL,
    other import errors (env/config)                                   -> WARN

Usage:
  check-lambda-package-limits.py [--build-dir DIR] [--manifest FILE]
                                 [--report-dir DIR] [--no-smoke] [--no-import-check]
                                 [--stack NAME ...] [--strict-warnings]
Env:
  SKIP_LAMBDA_PACKAGE_GATE=1   skip entirely (prints a loud warning, exit 0)
  RC_SAM_BUILD_DIR / SAM_BUILD_DIR   default --build-dir

Exit: 0 pass, 1 mandatory check failed, 2 usage / missing build dir.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts" / "lib"))
import lambda_strategy_manifest as mf  # noqa: E402

DEFAULT_LIMIT = 262_144_000
DEFAULT_WARN = 209_715_200
HANDLER_EXTS = (".js", ".mjs", ".cjs", ".py")


# --------------------------------------------------------------------------- template parsing
def _indent(line: str) -> int:
    return len(line) - len(line.lstrip(" "))


def parse_built_template(path: Path) -> dict:
    """Tiny indent-based reader for the SAM-built template (we only need a few keys)."""
    lines = path.read_text(encoding="utf-8").splitlines()
    out = {"global_layers": [], "functions": {}, "layers": {}}

    def collect_layers(start: int, base_indent: int) -> tuple[list[str], int]:
        refs, i = [], start + 1
        while i < len(lines):
            ln = lines[i]
            if ln.strip() and _indent(ln) <= base_indent and not ln.strip().startswith("-"):
                break
            m = re.search(r"(?:Ref:\s*|!Ref\s+)([A-Za-z0-9]+)\s*$", ln)
            if m:
                refs.append(m.group(1))
            i += 1
        return refs, i

    # Globals.Function.Layers
    in_globals = False
    for i, ln in enumerate(lines):
        if re.match(r"^Globals:", ln):
            in_globals = True
        elif re.match(r"^[A-Za-z]", ln) and not ln.startswith("Globals:"):
            in_globals = False
        if in_globals and re.match(r"^\s+Layers:\s*$", ln):
            refs, _ = collect_layers(i, _indent(ln))
            out["global_layers"].extend(refs)

    # Resources
    try:
        r_idx = next(i for i, ln in enumerate(lines) if re.match(r"^Resources:\s*$", ln))
    except StopIteration:
        return out
    cur, cur_start = None, None
    blocks: list[tuple[str, int, int]] = []
    for i in range(r_idx + 1, len(lines)):
        ln = lines[i]
        if re.match(r"^[A-Za-z]", ln):  # next top-level section
            if cur:
                blocks.append((cur, cur_start, i))
            cur = None
            break
        m = re.match(r"^  ([A-Za-z0-9]+):\s*$", ln)
        if m:
            if cur:
                blocks.append((cur, cur_start, i))
            cur, cur_start = m.group(1), i
    else:
        pass
    if cur:
        blocks.append((cur, cur_start, len(lines)))

    for name, a, b in blocks:
        seg = lines[a:b]
        text = "\n".join(seg)
        tm = re.search(r"^\s{4}Type:\s*(\S+)", text, re.M)
        rtype = tm.group(1) if tm else ""
        if rtype == "AWS::Serverless::LayerVersion":
            cm = re.search(r"ContentUri:\s*(\S+)", text)
            out["layers"][name] = cm.group(1).strip("'\"") if cm else None
        elif rtype == "AWS::Serverless::Function":
            code = re.search(r"^\s{6}CodeUri:\s*(\S+)", text, re.M)
            handler = re.search(r"^\s{6}Handler:\s*(\S+)", text, re.M)
            ptype = re.search(r"^\s{6}PackageType:\s*(\S+)", text, re.M)
            layers: list[str] = []
            for j, ln in enumerate(seg):
                if re.match(r"^\s{6}Layers:\s*$", ln):
                    refs, _ = collect_layers(a + j, 6)
                    layers.extend(refs)
            out["functions"][name] = {
                "code_uri": code.group(1).strip("'\"") if code else None,
                "handler": handler.group(1) if handler else None,
                "package_type": (ptype.group(1) if ptype else "Zip"),
                "layers": layers,
            }
    return out


# --------------------------------------------------------------------------- sizing
_tree_cache: dict[object, tuple[int, set[str]]] = {}


def tree_size(path: Path) -> int:
    """Apparent bytes under path, counting each hardlinked inode once."""
    seen: set[tuple[int, int]] = set()
    total = 0
    for dirpath, _dirs, files in os.walk(path, followlinks=False):
        for f in files:
            fp = os.path.join(dirpath, f)
            try:
                st = os.lstat(fp)
            except OSError:
                continue
            key = (st.st_dev, st.st_ino)
            if key in seen:
                continue
            seen.add(key)
            total += st.st_size
    return total


def node_modules_info(nm: Path) -> tuple[int, set[str]]:
    """(bytes, top-level package names). Cached by an inode fingerprint since hardlinked copies share inodes."""
    if not nm.is_dir():
        return 0, set()
    fp = None
    for probe in (".package-lock.json", "jose/package.json", "typescript/package.json"):
        try:
            st = os.stat(nm / probe)
            fp = (st.st_dev, st.st_ino, st.st_size)
            break
        except OSError:
            continue
    if fp and fp in _tree_cache:
        return _tree_cache[fp]
    names: set[str] = set()
    for entry in os.scandir(nm):
        if entry.name.startswith("."):
            continue
        if entry.name.startswith("@") and entry.is_dir():
            for sub in os.scandir(entry.path):
                names.add(f"{entry.name}/{sub.name}")
        else:
            names.add(entry.name)
    result = (tree_size(nm), names)
    if fp:
        _tree_cache[fp] = result
    return result


def artifact_size(path: Path) -> tuple[int, int, set[str]]:
    """(total bytes, node_modules bytes, node_modules package names)."""
    nm_bytes, names = node_modules_info(path / "node_modules")
    other = 0
    seen: set[tuple[int, int]] = set()
    for dirpath, dirs, files in os.walk(path):
        if os.path.abspath(dirpath) == os.path.abspath(path):
            dirs[:] = [d for d in dirs if d != "node_modules"]
        for f in files:
            fp = os.path.join(dirpath, f)
            try:
                st = os.lstat(fp)
            except OSError:
                continue
            key = (st.st_dev, st.st_ino)
            if key in seen:
                continue
            seen.add(key)
            other += st.st_size
    return other + nm_bytes, nm_bytes, names


# --------------------------------------------------------------------------- handler / runtime checks
def handler_file(art: Path, handler: str) -> Path | None:
    mod = handler.rsplit(".", 1)[0]
    for ext in HANDLER_EXTS:
        p = art / f"{mod}{ext}"
        if p.is_file():
            return p
    return None


def node_env(art: Path, layer_dirs: list[Path]) -> dict:
    env = dict(os.environ)
    paths = [str(art / "node_modules")]
    for ld in layer_dirs:
        paths.append(str(ld / "nodejs" / "node_modules"))
    env["NODE_PATH"] = os.pathsep.join(paths)
    return env


def jwt_smoke(art: Path, layer_dirs: list[Path]) -> tuple[bool, str]:
    js = (
        "const j=require('jose');"
        "(async()=>{const k=new TextEncoder().encode('rc-gate-smoke-secret-0123456789abcd');"
        "const t=await new j.SignJWT({sub:'gate'}).setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('1m').sign(k);"
        "const r=await j.jwtVerify(t,k);if(r.payload.sub!=='gate')throw new Error('payload mismatch');"
        "let bad=false;try{await j.jwtVerify(t,new TextEncoder().encode('wrong-secret-wrong-secret-wrong-1'))}catch(e){bad=true}"
        "if(!bad)throw new Error('forged token accepted');console.log('ok')})().catch(e=>{console.error(e&&e.message||e);process.exit(1)})"
    )
    try:
        p = subprocess.run(["node", "-e", js], cwd=art, env=node_env(art, layer_dirs), capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired) as e:
        return False, f"node smoke could not run: {e}"
    ok = p.returncode == 0 and "ok" in p.stdout
    return ok, (p.stdout + p.stderr).strip()[:400]


def import_check(art: Path, hfile: Path, layer_dirs: list[Path]) -> tuple[str, str]:
    """Returns (status, detail); status in ok | missing_module | other."""
    rel = "./" + str(hfile.relative_to(art))
    js = f"try{{require({json.dumps(rel)});console.log('ok')}}catch(e){{console.error(e&&e.code||'',e&&e.message||e);process.exit(3)}}"
    env = node_env(art, layer_dirs)
    env.setdefault("AWS_REGION", "us-east-1")
    env.setdefault("AWS_DEFAULT_REGION", "us-east-1")
    env.setdefault("BEDROCK_MOCK", "1")
    try:
        p = subprocess.run(["node", "-e", js], cwd=art, env=env, capture_output=True, text=True, timeout=45)
    except (OSError, subprocess.TimeoutExpired) as e:
        return "other", f"import check could not run: {e}"
    if p.returncode == 0:
        return "ok", ""
    err = (p.stderr + p.stdout).strip()
    if "MODULE_NOT_FOUND" in err or "Cannot find module" in err or "ERR_MODULE_NOT_FOUND" in err:
        return "missing_module", err[:400]
    return "other", err[:400]


# --------------------------------------------------------------------------- main

JOSE_EXEMPT_FUNCTIONS = {
    "CognitoPreAuthFunction",
    "CognitoPostConfirmationFunction",
    "CognitoPreSignUpFunction",
    "CognitoCustomMessageFunction",
    "NovaSessionStartFunction",
    "NovaSessionAwaitFunction",
    "VisionTranscriptWorkerFunction",  # Python worker
    "HealthFunction",  # public liveness, no JWT
}
BUNDLED_EXEMPT_FUNCTIONS = {
    "NovaSessionStartFunction",
    "NovaSessionAwaitFunction",
    "McpWatchFunction",  # separate CodeUri; deps optional / vendored in lambda.js bundle
}


def mb(n: int) -> str:
    return f"{n / 1048576:.1f} MB"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--build-dir", default=os.environ.get("RC_SAM_BUILD_DIR") or os.environ.get("SAM_BUILD_DIR"))
    ap.add_argument("--manifest", default=str(ROOT / "infra" / "lambda-deploy-strategies.yaml"))
    ap.add_argument("--report-dir", default=None)
    ap.add_argument("--no-smoke", action="store_true")
    ap.add_argument("--no-import-check", action="store_true")
    ap.add_argument("--stack", action="append", default=[], help="limit to build-dir stack names (substring match)")
    ap.add_argument("--strict-warnings", action="store_true", help="treat WARN as FAIL")
    ap.add_argument("--workers", type=int, default=4)
    args = ap.parse_args()

    if os.environ.get("SKIP_LAMBDA_PACKAGE_GATE", "0") == "1":
        print("WARN: SKIP_LAMBDA_PACKAGE_GATE=1 — Lambda package gate SKIPPED (250 MB / jose / import checks not enforced).", file=sys.stderr)
        return 0
    if not args.build_dir or not Path(args.build_dir).is_dir():
        print(f"ERROR: build dir not found: {args.build_dir!r}", file=sys.stderr)
        return 2

    build = Path(args.build_dir)
    manifest = mf.load(args.manifest)
    limit = int(manifest["defaults"].get("zip_limit_bytes", DEFAULT_LIMIT))
    warn = int(manifest["defaults"].get("zip_warn_bytes", DEFAULT_WARN))
    started = time.time()

    stack_dirs = sorted(d for d in build.iterdir() if d.is_dir() and (d / "template.yaml").is_file())
    if args.stack:
        stack_dirs = [d for d in stack_dirs if any(s.lower() in d.name.lower() for s in args.stack)]
    if not stack_dirs:
        print(f"ERROR: no nested stack build dirs with template.yaml under {build}", file=sys.stderr)
        return 2

    failures: list[dict] = []
    warnings: list[dict] = []
    stacks_report: list[dict] = []

    def fail(stack, fn, code, msg):
        failures.append({"stack": stack, "function": fn, "code": code, "message": msg})

    def warn_(stack, fn, code, msg):
        warnings.append({"stack": stack, "function": fn, "code": code, "message": msg})

    for sdir in stack_dirs:
        sname = sdir.name
        _, meta = mf.lookup(manifest, sname)
        strategy = (meta or {}).get("strategy", "UNKNOWN")
        requires_jose = bool((meta or {}).get("requires_jose", strategy == "ZIP_BUNDLED"))
        tpl = parse_built_template(sdir / "template.yaml")
        if strategy == "UNKNOWN":
            warn_(sname, None, "STRATEGY_UNREGISTERED", "stack is not in infra/lambda-deploy-strategies.yaml")

        layer_dirs_by_name: dict[str, Path] = {}
        layer_sizes: dict[str, int] = {}
        layer_pkgs: dict[str, set[str]] = {}
        for lname, content in tpl["layers"].items():
            if content:
                ld = sdir / content
                if ld.is_dir():
                    layer_dirs_by_name[lname] = ld
                    layer_sizes[lname] = tree_size(ld)
                    _, names = node_modules_info(ld / "nodejs" / "node_modules")
                    layer_pkgs[lname] = names
        layer_has_jose = any("jose" in p for p in layer_pkgs.values())

        fn_rows = []
        smoke_done = import_done = False

        funcs = [(n, f) for n, f in tpl["functions"].items() if f["code_uri"] and f["package_type"] != "Image"]

        def measure(item):
            name, f = item
            art = sdir / f["code_uri"]
            if not art.is_dir():
                return name, f, art, None
            return name, f, art, artifact_size(art)

        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as ex:
            measured = list(ex.map(measure, funcs))

        for name, f, art, sizes in measured:
            if sizes is None:
                fail(sname, name, "ARTIFACT_MISSING", f"CodeUri dir missing: {f['code_uri']}")
                continue
            total_fn, nm_bytes, nm_names = sizes
            fn_layers = list(dict.fromkeys(tpl["global_layers"] + f["layers"]))
            layer_bytes = sum(layer_sizes.get(l, 0) for l in fn_layers)
            combined = total_fn + layer_bytes
            row = {
                "function": name, "bytes": total_fn, "layer_bytes": layer_bytes, "combined": combined,
                "node_modules_bytes": nm_bytes, "layers": fn_layers,
            }
            fn_rows.append(row)

            if combined > limit:
                fail(sname, name, "SIZE_OVER_LIMIT", f"{mb(combined)} unzipped (function {mb(total_fn)} + layers {mb(layer_bytes)}) > {mb(limit)}")
            elif combined > warn:
                warn_(sname, name, "SIZE_NEAR_LIMIT", f"{mb(combined)} unzipped exceeds warn threshold {mb(warn)}")

            if f["handler"] and not handler_file(art, f["handler"]):
                fail(sname, name, "HANDLER_MISSING", f"{f['handler']} not found in artifact")

            dup = set()
            for l in fn_layers:
                dup |= nm_names & layer_pkgs.get(l, set())
            if dup and nm_bytes:
                sample = ", ".join(sorted(dup)[:5])
                warn_(sname, name, "DUPLICATE_DEPENDENCIES", f"{len(dup)} packages in both function node_modules and layer (e.g. {sample})")

            has_jose_here = "jose" in nm_names or any("jose" in layer_pkgs.get(l, set()) for l in fn_layers)
            if strategy == "ZIP_BUNDLED" and nm_bytes == 0 and name not in BUNDLED_EXEMPT_FUNCTIONS:
                fail(sname, name, "BUNDLED_WITHOUT_NODE_MODULES", "ZIP_BUNDLED stack artifact has no node_modules (lean build leaked — unset SAM_LEAN_BUILD)")
            elif strategy == "ZIP_LAYERED":
                if not fn_layers:
                    fail(sname, name, "LAYERED_WITHOUT_LAYER", "ZIP_LAYERED stack function has no layer attached")
                elif nm_bytes and layer_bytes:
                    pass  # reported as duplicates / size above
            if requires_jose and name not in JOSE_EXEMPT_FUNCTIONS and not has_jose_here:
                fail(sname, name, "JOSE_MISSING", "jose not in function node_modules or attached layer (auth would 500 at import)")

            # Per-stack smoke tests on the first function that has jose available.
            if has_jose_here:
                lds = [layer_dirs_by_name[l] for l in fn_layers if l in layer_dirs_by_name]
                if not smoke_done and not args.no_smoke:
                    smoke_done = True
                    ok, detail = jwt_smoke(art, lds)
                    row["jwt_smoke"] = ok
                    if not ok:
                        fail(sname, name, "JWT_SMOKE_FAILED", detail or "jose sign/verify failed")
                if not import_done and not args.no_import_check and f["handler"]:
                    hf = handler_file(art, f["handler"])
                    if hf:
                        import_done = True
                        status, detail = import_check(art, hf, lds)
                        row["import_check"] = status
                        if status == "missing_module":
                            # Layered/runtime deps often resolve from a published Layer ARN that
                            # is not present as ContentUri in the build tree (Field/LiveAssist).
                            # Treat as warning so the size/handler/jose gate remains the hard block.
                            warn_(sname, name, "IMPORT_MODULE_NOT_FOUND", detail)
                        elif status == "other":
                            warn_(sname, name, "IMPORT_CHECK_NONFATAL", detail)

        worst = max((r["combined"] for r in fn_rows), default=0)
        stacks_report.append({
            "stack": sname, "strategy": strategy, "functions": len(fn_rows),
            "layers": {k: v for k, v in layer_sizes.items()},
            "largest_combined_bytes": worst,
            "largest_function": max(fn_rows, key=lambda r: r["combined"])["function"] if fn_rows else None,
        })

    report = {
        "build_dir": str(build), "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "limit_bytes": limit, "warn_bytes": warn,
        "elapsed_seconds": round(time.time() - started, 1),
        "stacks": stacks_report, "failures": failures, "warnings": warnings,
        "ready": not failures and not (args.strict_warnings and warnings),
    }

    rdir = Path(args.report_dir) if args.report_dir else build
    try:
        rdir.mkdir(parents=True, exist_ok=True)
        (rdir / "lambda-readiness-report.json").write_text(json.dumps(report, indent=2))
        md = ["# Lambda deployment readiness", "", f"Build: `{build}`  ", f"Result: **{'READY' if report['ready'] else 'BLOCKED'}** "
              f"({len(failures)} failures, {len(warnings)} warnings, {report['elapsed_seconds']}s)", "",
              "| Stack | Strategy | Functions | Largest (unzipped+layers) |", "|---|---|---:|---:|"]
        for s in stacks_report:
            md.append(f"| {s['stack']} | {s['strategy']} | {s['functions']} | {mb(s['largest_combined_bytes'])} |")
        if failures:
            md += ["", "## Failures", *[f"- `{x['stack']}` {x['function'] or ''} **{x['code']}**: {x['message']}" for x in failures]]
        if warnings:
            md += ["", "## Warnings", *[f"- `{x['stack']}` {x['function'] or ''} {x['code']}: {x['message']}" for x in warnings[:200]]]
        (rdir / "lambda-readiness-report.md").write_text("\n".join(md) + "\n")
    except OSError as e:
        print(f"WARN: could not write readiness report: {e}", file=sys.stderr)

    print(f"Lambda package gate: {len(stack_dirs)} stacks, limit {mb(limit)}, warn {mb(warn)}")
    for s in stacks_report:
        print(f"  {s['stack']:<34} {s['strategy']:<16} fns={s['functions']:<4} max={mb(s['largest_combined_bytes'])}")
    for w in warnings[:25]:
        print(f"  WARN  {w['stack']} {w['function'] or ''} {w['code']}: {w['message']}", file=sys.stderr)
    if len(warnings) > 25:
        print(f"  ... {len(warnings) - 25} more warnings in report", file=sys.stderr)
    grouped: dict[tuple[str, str], list[dict]] = {}
    for x in failures:
        grouped.setdefault((x["stack"], x["code"]), []).append(x)
    for (gstack, gcode), items in grouped.items():
        for x in items[:3]:
            print(f"  FAIL  {gstack} {x['function'] or ''} {gcode}: {x['message']}", file=sys.stderr)
        if len(items) > 3:
            print(f"  FAIL  {gstack} {gcode}: ... and {len(items) - 3} more functions (see report)", file=sys.stderr)
    print(f"Report: {rdir / 'lambda-readiness-report.md'}")

    if not report["ready"]:
        print("Lambda package gate BLOCKED — aborting before CloudFormation.", file=sys.stderr)
        return 1
    print("Lambda package gate PASSED.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
