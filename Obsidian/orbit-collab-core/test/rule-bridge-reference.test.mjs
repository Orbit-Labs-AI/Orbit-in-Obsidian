import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { absolutePath } from "./helpers/source-walk.mjs";
import { REFERENCE, OPERATIONS_BEGIN, OPERATIONS_END, CODES_BEGIN, CODES_END, answeredOperations, contractRows, declarationProblems, generatedBlock, renderCodes, renderOperations } from "./helpers/bridge-reference.mjs";

const REFERENCE_RULE = "The agent bridge reference lists every operation a router answers, with the parameters the router accepts, and the stable request codes, exactly as they are generated from the routers and CONTRACT.md (qa-8).";
const DECLARED_RULE = "Every operation a router answers declares the parameters it accepts, apart from those its plugin checks itself, and no router declares an operation it does not answer.";
const DOCUMENTED_RULE = "Every operation a router answers is described in a request table of CONTRACT.md.";
const REGENERATE = "run node Obsidian/orbit-collab-core/test/helpers/bridge-reference.mjs --write after changing a router's operations or a request table of CONTRACT.md";

describe("agent bridge reference", () => {
  it("the declaration check finds a planted undeclared operation and a planted stale declaration", () => {
    const answered = new Map([["demo.get", { operation: "demo.get", plugin: "orbit-demo" }], ["demo.set", { operation: "demo.set", plugin: "orbit-demo" }], ["demo.comment.add", { operation: "demo.comment.add", plugin: "orbit-demo" }]]);
    const router = { id: "orbit-demo", module: "orbit-demo/src/request-fields.js", delegated: { "demo.comment.": "Demo Comments" } };
    const fields = new Map([["demo.get", []], ["demo.old", ["id"]]]);
    assert.deepEqual(declarationProblems(answered, [router], () => fields), [
      "orbit-demo: demo.set declares no parameters in orbit-demo/src/request-fields.js",
      "orbit-demo: orbit-demo/src/request-fields.js declares demo.old, which no router of orbit-demo answers",
    ]);
  });

  it(DECLARED_RULE, () => {
    assert.deepEqual(declarationProblems(answeredOperations()), []);
  });

  it(DOCUMENTED_RULE, () => {
    const rows = contractRows();
    assert.deepEqual([...answeredOperations().keys()].filter(operation => !rows.has(operation)).sort(), []);
  });

  it(REFERENCE_RULE, () => {
    const text = readFileSync(absolutePath(REFERENCE), "utf8");
    assert.equal(generatedBlock(text, OPERATIONS_BEGIN, OPERATIONS_END), renderOperations(), REGENERATE);
    assert.equal(generatedBlock(text, CODES_BEGIN, CODES_END), renderCodes(), REGENERATE);
  });
});
