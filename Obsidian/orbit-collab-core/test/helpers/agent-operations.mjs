import { isName, isPunct, literalText } from "./source-walk.mjs";

export const OPERATION = /^[a-z]+\.[a-zA-Z]+(?:\.[a-zA-Z]+)*$/;
export const REQUEST_TABLE = /^\| (?:Operation|请求) \|/;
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

export function tableRows(text, header) {
  const rows = [];
  let inside = false;
  text.split("\n").forEach((line, index) => {
    if (!line.startsWith("|")) inside = false;
    else if (header.test(line)) inside = true;
    else if (inside && !line.startsWith("| ---")) rows.push({ line: index + 1, cells: line.slice(2, line.lastIndexOf("|")).trim().split(" | ") });
  });
  return rows;
}

export const documentedOperations = text => tableRows(text, REQUEST_TABLE).map(({ line, cells }) => ({ line, operation: cells[0].replaceAll("`", "") }));
