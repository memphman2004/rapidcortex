#!/usr/bin/env python3
"""Dependency-free reader for infra/lambda-deploy-strategies.yaml.

The manifest is intentionally flat (defaults / bundled_artifact_path_substrings /
stacks.<Name>.{template,strategy,requires_jose,...}) so we avoid requiring PyYAML
on deploy hosts.

CLI:
  lambda_strategy_manifest.py lookup <manifest> <stack-or-template>   -> prints strategy (exit 2 if unknown)
  lambda_strategy_manifest.py bundled-path <manifest> <path>          -> exit 0 if path is ZIP_BUNDLED
  lambda_strategy_manifest.py dump <manifest>                         -> JSON
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path


def _scalar(raw: str):
    raw = raw.strip()
    if raw.startswith(("'", '"')) and raw.endswith(raw[0]) and len(raw) >= 2:
        return raw[1:-1]
    low = raw.lower()
    if low in ("true", "false"):
        return low == "true"
    if re.fullmatch(r"-?\d+", raw):
        return int(raw)
    return raw


def parse_manifest(text: str) -> dict:
    data: dict = {"defaults": {}, "bundled_artifact_path_substrings": [], "stacks": {}}
    section = None
    current_stack = None
    for line in text.splitlines():
        stripped = line.split(" #")[0].rstrip() if not line.lstrip().startswith("#") else ""
        if not stripped.strip():
            continue
        indent = len(stripped) - len(stripped.lstrip())
        body = stripped.strip()
        if indent == 0:
            m = re.match(r"([A-Za-z0-9_]+):\s*(.*)$", body)
            if not m:
                continue
            key, val = m.group(1), m.group(2)
            section = key
            current_stack = None
            if val and key not in ("defaults", "stacks", "bundled_artifact_path_substrings"):
                data[key] = _scalar(val)
            continue
        if section == "defaults" and indent >= 2:
            m = re.match(r"([A-Za-z0-9_]+):\s*(.*)$", body)
            if m:
                data["defaults"][m.group(1)] = _scalar(m.group(2))
        elif section == "bundled_artifact_path_substrings" and body.startswith("- "):
            data["bundled_artifact_path_substrings"].append(_scalar(body[2:]))
        elif section == "stacks":
            if indent == 2:
                m = re.match(r"([A-Za-z0-9_]+):\s*$", body)
                if m:
                    current_stack = m.group(1)
                    data["stacks"][current_stack] = {}
            elif indent >= 4 and current_stack:
                m = re.match(r"([A-Za-z0-9_]+):\s*(.*)$", body)
                if m:
                    data["stacks"][current_stack][m.group(1)] = _scalar(m.group(2))
    return data


def load(path: str) -> dict:
    return parse_manifest(Path(path).read_text(encoding="utf-8"))


def _norm(name: str) -> str:
    return re.sub(r"\d+$", "", name.lower())


def lookup(manifest: dict, key: str):
    """Return (stack_name, meta) for a logical stack name, template basename, or build-dir name.

    Matching is case-insensitive and ignores trailing digits (SAM build dirs carry
    suffixes such as AppSamCadBridgeStack2 / AppSamMilestoneStack5).
    """
    stacks = manifest.get("stacks", {})
    if key in stacks:
        return key, stacks[key]
    want = key if key.endswith(".yaml") else f"{key}.yaml"
    want_alt = want if want.startswith("stack-") else f"stack-{want}"
    for name, meta in stacks.items():
        if str(meta.get("template", "")) in (want, want_alt):
            return name, meta
    nk = _norm(key)
    for name, meta in stacks.items():
        if _norm(name) == nk:
            return name, meta
    # Physical names like rapid-cortex-dev-AppSamStackV2-1BR5... -> substring on logical name.
    low = key.lower()
    for name, meta in sorted(stacks.items(), key=lambda kv: -len(kv[0])):
        if _norm(name) in low:
            return name, meta
    return None, None


def is_bundled_path(manifest: dict, path: str) -> bool:
    low = path.lower()
    return any(s.lower() in low for s in manifest.get("bundled_artifact_path_substrings", []))


def main(argv: list[str]) -> int:
    if len(argv) < 3:
        print(__doc__, file=sys.stderr)
        return 64
    cmd, mpath = argv[1], argv[2]
    m = load(mpath)
    if cmd == "lookup":
        _, meta = lookup(m, argv[3])
        if not meta or not meta.get("strategy"):
            print("UNKNOWN", end="")
            return 2
        print(meta["strategy"], end="")
        return 0
    if cmd == "bundled-path":
        return 0 if is_bundled_path(m, argv[3]) else 1
    if cmd == "dump":
        print(json.dumps(m, indent=2))
        return 0
    return 64


if __name__ == "__main__":
    sys.exit(main(sys.argv))
