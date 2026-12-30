import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { absolutePath, checkSites, javaScriptOf, rootOf, sourceFiles } from "./helpers/source-walk.mjs";
import { documentedOperations, handledOperations } from "./helpers/agent-operations.mjs";

const { pluginIdForOperation } = await import(pathToFileURL(absolutePath("orbit-core/node/agent.mjs")).href);

const OPERATIONS_RULE = "Every request operation a plugin answers is described in the agent bridge reference and routed to that plugin by the agent bridge, and every operation of the reference has a handler.";
const REFERENCE = "../docs/archive/legacy-dev23/agent-orbit-collab/agent-bridge-reference.md";

function operationSites(handled, documented, pluginIdOf) {
  const sites = [], described = new Set(documented.map(entry => entry.operation));
  for (const entry of handled) {
    if (!described.has(entry.operation)) sites.push({ file: entry.file, line: entry.line, key: `${entry.operation} is not described in the bridge reference` });
    const routed = pluginIdForOperation(entry.operation);
    if (routed !== pluginIdOf(entry.file)) sites.push({ file: entry.file, line: entry.line, key: `${entry.operation} is routed to ${routed}` });
  }
  const answered = new Set(handled.map(entry => entry.operation));
  for (const entry of documented) if (!answered.has(entry.operation)) sites.push({ file: REFERENCE, line: entry.line, key: `${entry.operation} has no handler` });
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
      "Board answers `planted.get`.",
      "",
      "| Operation | Parameters | Answer |",
      "| --- | --- | --- |",
      "| `board.view.get` | none | the view |",
      "| `board.view.set` | `id` | the view |",
      "| `board.view.list` | none | the views |",
      "",
      "| Code | Meaning |",
      "| --- | --- |",
      "| `planted.get` | not a request |",
    ].join("\n"));
    assert.deepEqual(operationSites(handled, documented, () => "orbit-identity").map(site => site.key), [
      "planted.get is not described in the bridge reference",
      "board.view.list has no handler",
    ]);
    assert.deepEqual(operationSites(handled, documented, () => "orbit-board").map(site => site.key), [
      "board.view.get is routed to orbit-identity",
      "planted.get is not described in the bridge reference",
      "planted.get is routed to orbit-identity",
      "board.view.set is routed to orbit-identity",
      "board.view.list has no handler",
    ]);
  });

  it(OPERATIONS_RULE, t => {
    const handled = sourceFiles().flatMap(rel => handledOperations(javaScriptOf(rel)));
    const documented = documentedOperations(readFileSync(absolutePath(REFERENCE), "utf8"));
    assert.ok(documented.length > 0, `${REFERENCE} has request tables`);
    t.diagnostic(`${new Set(handled.map(entry => entry.operation)).size} operations answered, ${documented.length} in the reference`);
    const result = checkSites(t, { check: "agent-operations", rule: OPERATIONS_RULE, sites: operationSites(handled, documented, manifestIdOf) });
    assert.ok(result.ok, result.message);
  });
});
