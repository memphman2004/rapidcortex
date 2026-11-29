/**
 * One-time migration helpers: stored agency text that still names the voice assistant "Nexiq".
 *
 * Only assistant-identity phrasing is rewritten ("I'm Nexiq", "my name is Nexiq", "NEX-ik"…).
 * Any other "Nexiq" mention is reported for human review, never rewritten, because it may be
 * the product name, an identifier, or agency-authored copy.
 */

export const MIGRATION_ASSISTANT_NAME = "BellaCort";

type Rule = readonly [RegExp, string];

const IDENTITY_RULES: readonly Rule[] = [
  [/Sou o Nexiq(?![-/\w])/g, "Sou a BellaCort"],
  [/(?<=I'm )Nexiq(?![-/\w])/g, "BellaCort"],
  [/(?<=I am )Nexiq(?![-/\w])/g, "BellaCort"],
  [/(?<=Soy )Nexiq(?![-/\w])/g, "BellaCort"],
  [/(?<=name is )Nexiq(?![-/\w])/g, "BellaCort"],
  [/(?<=[Yy]ou are )Nexiq(?![-/\w])/g, "BellaCort"],
  [/(?<=you're )Nexiq(?![-/\w])/g, "BellaCort"],
  [/Nexiq(?= responds)/g, "BellaCort"],
  [/Nexiq(?=, (?:your|an) AI assistant)/g, "BellaCort"],
  [/Nexiq(?=, the non-emergency assistant)/g, "BellaCort"],
  [/Nexiq(?=, your virtual assistant)/g, "BellaCort"],
  [/NEX-ik/g, "BELL-ah-kort"],
];

const LEGACY_MENTION = /(?<![\w./@-])(?:Nexiq|NEXiQ|NEXIQ|Nexik)(?![\w-])/g;

export type AssistantNameRewrite = { text: string; changed: boolean };

/** Rewrites assistant-identity phrasing only. Idempotent. */
export function rewriteLegacyAssistantName(text: string): AssistantNameRewrite {
  let next = text;
  for (const [pattern, replacement] of IDENTITY_RULES) {
    next = next.replace(pattern, replacement);
  }
  return { text: next, changed: next !== text };
}

/** Remaining legacy mentions with a little context, for the review report. */
export function findLegacyAssistantMentions(text: string, context = 40): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(LEGACY_MENTION)) {
    const start = Math.max(0, (match.index ?? 0) - context);
    const end = Math.min(text.length, (match.index ?? 0) + match[0].length + context);
    out.push(text.slice(start, end).replace(/\s+/g, " "));
  }
  return out;
}

/** Keys that are identifiers or storage metadata and must never be rewritten. */
const SKIP_KEYS = new Set([
  "agencyId",
  "sk",
  "entityType",
  "gsi1pk",
  "gsi1sk",
  "gsi2pk",
  "gsi2sk",
  "promptId",
  "updatedAt",
  "updatedBy",
  "createdAt",
  "ttl",
]);

export type DeepRewriteResult<T> = {
  value: T;
  /** JSON-path style locations of rewritten strings. */
  changedPaths: string[];
  /** Legacy mentions left untouched, keyed by path. */
  reviewMentions: Array<{ path: string; snippets: string[] }>;
};

/** Walks plain JSON, rewriting string leaves. Returns a new value; the input is not mutated. */
export function deepRewriteLegacyAssistantName<T>(input: T): DeepRewriteResult<T> {
  const changedPaths: string[] = [];
  const reviewMentions: Array<{ path: string; snippets: string[] }> = [];

  const visit = (node: unknown, path: string): unknown => {
    if (typeof node === "string") {
      const rewritten = rewriteLegacyAssistantName(node);
      if (rewritten.changed) changedPaths.push(path);
      const left = findLegacyAssistantMentions(rewritten.text);
      if (left.length) reviewMentions.push({ path, snippets: left });
      return rewritten.text;
    }
    if (Array.isArray(node)) return node.map((item, i) => visit(item, `${path}[${i}]`));
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        out[key] = SKIP_KEYS.has(key) ? value : visit(value, path ? `${path}.${key}` : key);
      }
      return out;
    }
    return node;
  };

  return { value: visit(input, "") as T, changedPaths, reviewMentions };
}
