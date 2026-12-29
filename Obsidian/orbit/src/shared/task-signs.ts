import type { MarkdownTree } from "./markdown/tree.ts";

export const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const ID_END = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/;
export const NOTE_ID = /<!--\s*orbit-id:([0-9a-f-]{36})\s*-->/;
export const STATE = /<!--\s*orbit-status:([a-z-]+)\s*-->/;
export const signs = /<!--\s*orbit-(?:status:[a-z-]+|(?:container-)?id:[0-9a-f-]{36})\s*-->/g;
export const DUE = /📅\s*(\d{4}-\d\d-\d\d)/;
export const DECISION = /(?:^|\s)#(?:decision|decision-needed|决策|待决策)(?![\w/-])/;
export const urgency = [["🔺", "urgent"], ["⏫", "high"], ["🔼", "medium"], ["🔽", "low"], ["⏬", "low"]] as const;
const literal = new Set(["code", "formula", "comment", "wikilink", "link", "address"]);

export function visible(tree: MarkdownTree): string {
  const { text } = tree;
  if (!/[@#📅🔺⏫🔼🔽⏬🔁]/u.test(text)) return text;
  let seen = "", last = 0;
  for (const block of tree.blocks()) for (const { kind, from, to } of tree.inline(block)) if (literal.has(kind) && from >= last) {
    seen += text.slice(last, from) + text.slice(from, to).replace(/[^\r\n]/g, " ");
    last = to;
  }
  return seen + text.slice(last);
}
