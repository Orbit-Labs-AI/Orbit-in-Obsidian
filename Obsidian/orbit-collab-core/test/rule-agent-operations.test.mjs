import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { absolutePath, checkSites, javaScriptOf, rootOf, sourceFiles } from "./helpers/source-walk.mjs";
import { INTERFACE_HEADING, documentedOperations, handledOperations } from "./helpers/agent-operations.mjs";

const { pluginIdForOperation } = await import(pathToFileURL(absolutePath("orbit-core/node/agent.mjs")).href);

const OPERATIONS_RULE = "Every request operation a plugin answers is documented in CONTRACT.md and routed to that plugin by the agent bridge, and every operation of the agent interface tables has a handler (development.md, Feature upgrades).";
const CONTRACT = "orbit-collab-core/CONTRACT.md";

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
