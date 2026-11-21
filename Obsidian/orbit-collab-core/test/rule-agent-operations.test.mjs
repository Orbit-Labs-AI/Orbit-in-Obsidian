import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { absolutePath, checkSites, isName, isPunct, javaScriptOf, literalText, rootOf, sourceFiles } from "./helpers/source-walk.mjs";

const { pluginIdForOperation } = await import(pathToFileURL(absolutePath("orbit-core/node/agent.mjs")).href);

const OPERATIONS_RULE = "Every request operation a plugin answers is documented in CONTRACT.md and routed to that plugin by the agent bridge, and every operation of the agent interface tables has a handler (development.md, Feature upgrades).";
const CONTRACT = "orbit-collab-core/CONTRACT.md";
const INTERFACE_HEADING = "## Agent query/write interface";
const OPERATION = /^[a-z]+\.[a-zA-Z]+(?:\.[a-zA-Z]+)*$/;
const BACKTICKED_OPERATION = /`([a-z]+\.[a-zA-Z]+(?:\.[a-zA-Z]+)*)`/g;
const COMPARISONS = new Set(["===", "!==", "=="]);

function handledOperations(model) {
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

function documentedOperations(text) {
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

function operationSites(handled, documented, pluginIdOf) {
  const sites = [];
  for (const entry of handled) {
    if (!documented.anywhere.has(entry.operation)) sites.push({ file: entry.file, line: entry.line, key: `${entry.operation} is not documented in CONTRACT.md` });
    const routed = pluginIdForOperation(entry.operation);
    if (routed !== pluginIdOf(entry.file)) sites.push({ file: entry.file, line: entry.line, key: `${entry.operation} is routed to ${routed}` });
  }
  const answered = new Set(handled.map(entry => entry.operation));
  for (const entry of documented.tables) if (!answered.has(entry.operation)) sites.push({ file: CONTRACT, line: entry.line, key: `${entry.operation} has no handler` });
  return sites;
}

const manifestIdOf = rel => JSON.parse(readFileSync(absolutePath(`${rootOf(rel)}/manifest.json`), "utf8")).id;

describe("agent request operations", () => {
  it("the check finds a planted undocumented, misrouted and unhandled operation", () => {
    const model = javaScriptOf("orbit-board/src/planted.js", [
      "async function request(input) {",
      "  switch (input.operation) { case \"board.view.get\": return 1; case \"planted.get\": return 2; }",
      "  if ([\"board.view.set\"].includes(input.operation)) return 3;",
      "  if (input.kind === \"board.view.old\") return 4;",
      "}",
    ].join("\n"));
    const handled = handledOperations(model);
    assert.deepEqual(handled.map(entry => entry.operation), ["board.view.get", "planted.get", "board.view.set"]);
    const documented = documentedOperations([
      "Board answers `board.view.get` and `board.view.set`.",
      INTERFACE_HEADING,
      "| Operation | Result |",
      "| --- | --- |",
      "| `board.view.get` | the view |",
      "| `board.view.list` | the views |",
      "## Next",
    ].join("\n"));
    assert.deepEqual(operationSites(handled, documented, () => "orbit-identity").map(site => site.key), [
      "planted.get is not documented in CONTRACT.md",
      "board.view.list has no handler",
    ]);
    assert.deepEqual(operationSites(handled, documented, () => "orbit-board").map(site => site.key), [
      "board.view.get is routed to orbit-identity",
      "planted.get is not documented in CONTRACT.md",
      "planted.get is routed to orbit-identity",
      "board.view.set is routed to orbit-identity",
      "board.view.list has no handler",
    ]);
  });

  it(OPERATIONS_RULE, t => {
    const handled = sourceFiles().flatMap(rel => handledOperations(javaScriptOf(rel)));
    const documented = documentedOperations(readFileSync(absolutePath(CONTRACT), "utf8"));
    assert.ok(documented.tables.length > 0, `${CONTRACT} has the agent interface tables`);
    t.diagnostic(`${new Set(handled.map(entry => entry.operation)).size} operations answered, ${documented.tables.length} in the interface tables`);
    const result = checkSites(t, { check: "agent-operations", rule: OPERATIONS_RULE, sites: operationSites(handled, documented, manifestIdOf) });
    assert.ok(result.ok, result.message);
  });
});
