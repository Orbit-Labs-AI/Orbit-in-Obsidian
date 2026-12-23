import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { assertDecisionDiscussion } = require("../collab/decision-discussion.js");
const { ARCHIVED } = require("../collab/core-constants.js");

const decision = values => ({ id: "decision-1", values: { title: "Where to meet", ...values } });

function appWith(bound) {
  const lifecycle = { version: 1, status: () => ({ state: "unknown" }), history: () => [] };
  return {
    vault: { getAbstractFileByPath: () => null },
    plugins: { plugins: {
      "orbit-identity": { api: { documentLifecycle: lifecycle } },
      "orbit-decisions": { api: { version: 1, documentBound: () => bound } },
    } },
  };
}

describe("writing in the discussion of a decision", () => {
  it("an open decision takes comments", () => {
    assert.doesNotThrow(() => assertDecisionDiscussion(appWith(null), decision()));
  });

  it("an archived decision refuses and says to restore it", () => {
    assert.throws(() => assertDecisionDiscussion(appWith(null), { ...decision(), archived: { actor: "bob" } }), { code: "archived", message: ARCHIVED });
  });

  it("a decision whose page was deleted refuses and says to restore the page", () => {
    assert.throws(() => assertDecisionDiscussion(appWith({ path: "Plan.md", at: 1 }), decision()), { code: "archived", message: /restore the page first/ });
  });
});
