import { isName, isPunct, literalText } from "./source-walk.mjs";

export const INTERFACE_HEADING = "## Agent query/write interface";
export const OPERATION = /^[a-z]+\.[a-zA-Z]+(?:\.[a-zA-Z]+)*$/;
export const BACKTICKED_OPERATION = /`([a-z]+\.[a-zA-Z]+(?:\.[a-zA-Z]+)*)`/g;
const COMPARISONS = new Set(["===", "!==", "=="]);

export function handledOperations(model) {
  const { tokens, partner, enclosing } = model;
  const mentionsOperation = (from, to) => tokens.slice(from, to).some(token => isName(token, "operation"));
  const found = [];
  tokens.forEach((token, index) => {
    if (token.type !== "string") return;
    const operation = literalText(token);
    if (!OPERATION.test(operation)) return;
    let handled = COMPARISONS.has(tokens[index - 1]?.value) && isName(tokens[index - 2], "operation");
    handled ||= COMPARISONS.has(tokens[index + 1]?.value) && isName(tokens[index + 2], "operation");
    if (isName(tokens[index - 1], "case") && isPunct(tokens[index + 1], ":")) {
      const block = enclosing[index];
      const open = block > 0 && isPunct(tokens[block - 1], ")") ? partner[block - 1] : -1;
      handled ||= open > 0 && isName(tokens[open - 1], "switch") && mentionsOperation(open, block);
    }
    const list = enclosing[index];
    if (list >= 0 && isPunct(tokens[list], "[")) {
      const close = partner[list];
      const call = close + 3;
      handled ||= isPunct(tokens[close + 1], ".") && isName(tokens[close + 2], "includes") && isPunct(tokens[call], "(") && mentionsOperation(call, partner[call] + 1);
    }
    if (handled) found.push({ operation, file: model.rel, line: model.lineOf(index) });
  });
  return found;
}

export function documentedOperations(text) {
  const anywhere = new Set([...text.matchAll(BACKTICKED_OPERATION)].map(match => match[1]));
  const start = text.indexOf(INTERFACE_HEADING);
  const end = start < 0 ? -1 : text.indexOf("\n## ", start + INTERFACE_HEADING.length);
  const tables = [];
  if (start >= 0) {
    const before = text.slice(0, start).split("\n").length;
    text.slice(start, end < 0 ? text.length : end).split("\n").forEach((line, offset) => {
      if (!line.startsWith("| `")) return;
      for (const match of line.split("|")[1].matchAll(BACKTICKED_OPERATION)) tables.push({ operation: match[1], line: before + offset });
    });
  }
  return { anywhere, tables };
}
