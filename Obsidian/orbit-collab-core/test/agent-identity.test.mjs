import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { normalizeAgent, validateAgent, agentLabel, sameAgent, agentTags, agentLine, AGENT_TEXT_MAX, normalizeAuthors, validateAuthors, authorsFor, authorsOf, agentAuthored, memberAuthors } = require("../agent-identity.js");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const { loadLocal } = require("./load.cjs");
const { documentFixture, host } = require("./comment-dom.cjs");
const { renderAgentTags, hueHex } = loadLocal(path.join(path.dirname(fileURLToPath(import.meta.url)), "../agent-tags.js"), host);

describe("agent identity on records (contract C1)", () => {
  it("normalizes the harness and the model: trimmed, NFC, inner spaces folded, frozen", () => {
    const agent = normalizeAgent({ harness: "  Claude\u{00A0} Code ", model: "Opus 5.5" });
    assert.deepEqual(agent, { harness: "Claude Code", model: "Opus 5.5" });
    assert.ok(Object.isFrozen(agent));
    assert.equal(normalizeAgent({ harness: "Cafe\u{0301}", model: "m" }).harness, "Caf\u{E9}");
  });

  it("refuses an agent with line breaks, control or format characters, an at sign, extra keys or missing parts", () => {
    for (const value of [null, "Claude", [], {}, { harness: "Claude" }, { harness: "Claude", model: "Opus", extra: 1 }, { harness: "", model: "Opus" }, { harness: "   ", model: "Opus" },
      { harness: "Claude\nCode", model: "Opus" }, { harness: "Claude\tCode", model: "Opus" }, { harness: "Claude", model: "@Opus" }, { harness: "Claude\u{FF20}", model: "Opus" },
      { harness: "Claude\u{202E}edoC", model: "Opus" }, { harness: "Claude\u{200B}", model: "Opus" }, { harness: 1, model: "Opus" }, { harness: "Claude", model: "x".repeat(AGENT_TEXT_MAX + 1) }]) {
      assert.equal(normalizeAgent(value), null, JSON.stringify(value));
      assert.throws(() => validateAgent(value), error => error.code === "INVALID_ARGUMENT");
    }
  });

  it("counts characters by code point, so 40 characters of any script fit", () => {
    assert.ok(normalizeAgent({ harness: "智".repeat(AGENT_TEXT_MAX), model: "\u{1F916}".repeat(AGENT_TEXT_MAX) }));
    assert.equal(normalizeAgent({ harness: "智".repeat(AGENT_TEXT_MAX + 1), model: "m" }), null);
  });

  it("labels and compares agents and renders the author line as @harness/model, @Agent, @operator", () => {
    const agent = { harness: "Claude Code", model: "Opus 5.5" };
    assert.equal(agentLabel(agent), "Claude Code/Opus 5.5");
    assert.equal(agentLabel({ harness: "x" }), "");
    assert.ok(sameAgent(agent, { harness: " Claude Code", model: "Opus 5.5 " }));
    assert.ok(!sameAgent(agent, { harness: "Claude Code", model: "Opus 5" }));
    assert.deepEqual(agentTags(agent, "alice").map(tag => [tag.kind, tag.text]), [["model", "@Claude Code/Opus 5.5"], ["agent", "@Agent"], ["operator", "@alice"]]);
    assert.equal(agentLine(agent, "alice"), "@Claude Code/Opus 5.5 @Agent @alice");
    assert.deepEqual(agentTags(null, "alice"), []);
    assert.deepEqual(agentTags(agent, "").map(tag => tag.kind), ["model", "agent"]);
  });

  it("authorship is an ordered list of member logins with at most one agent, like a page's Author", () => {
    assert.deepEqual(normalizeAuthors(["alice"]), ["alice"]);
    assert.deepEqual(normalizeAuthors(["agent", "@Alice", "agent", "alice"]), ["agent", "alice"]);
    for (const value of [[], ["agent"], ["bad login!"], "alice", null, Array.from({ length: 33 }, (_, index) => `m${index}`)]) {
      assert.equal(normalizeAuthors(value), null, JSON.stringify(value));
      assert.throws(() => validateAuthors(value), error => error.code === "INVALID_ARGUMENT");
    }
    assert.deepEqual(authorsFor("alice", { harness: "Claude Code", model: "Opus 5.5" }), ["agent", "alice"]);
    assert.deepEqual(authorsFor("alice"), ["alice"]);
    assert.throws(() => authorsFor("agent"), error => error.code === "INVALID_ARGUMENT");
    assert.throws(() => authorsFor("Not A Login"), error => error.code === "INVALID_ARGUMENT");
    assert.deepEqual(authorsOf(undefined, "bob"), ["bob"]);
    assert.deepEqual(authorsOf(["agent", "bob"], "bob"), ["agent", "bob"]);
    assert.ok(agentAuthored(["agent", "bob"]) && !agentAuthored(["bob"]));
    assert.deepEqual(memberAuthors(["agent", "bob"]), ["bob"]);
    assert.deepEqual(agentTags({ harness: "Claude Code", model: "Opus 5.5" }, ["agent", "bob"]).map(tag => tag.text), ["@Claude Code/Opus 5.5", "@Agent", "@bob"]);
  });

  it("draws the three tags as kit chips in a labelled group, the operator in the member's color", () => {
    const doc = documentFixture();
    const parent = doc.createElement("div");
    const row = renderAgentTags(parent, { agent: { harness: "Claude Code", model: "Opus 5.5" }, operator: "alice" });
    assert.equal(row.parentNode, parent);
    assert.equal(row.getAttribute("role"), "group");
    assert.match(row.getAttribute("aria-label"), /Claude Code\/Opus 5\.5/);
    const chips = row.children;
    assert.deepEqual(chips.map(chip => chip.dataset.agentTag), ["model", "agent", "operator"]);
    assert.ok(chips.every(chip => chip.className.split(" ").includes("orbit-ui-chip")));
    assert.equal(chips[2].dataset.tone, "hex");
    assert.equal(renderAgentTags(parent, { agent: null, operator: "alice" }), null);
    assert.match(hueHex(212), /^#[0-9a-f]{6}$/);
  });

  it("draws content that names the agent in its authors but carries no agent object, as an earlier request writes it, as @Agent and its operator", () => {
    assert.deepEqual(agentTags(null, ["agent", "bob"]).map(tag => [tag.kind, tag.text]), [["agent", "@Agent"], ["operator", "@bob"]]);
    assert.equal(agentLine(null, ["agent", "bob"]), "@Agent @bob");
    assert.deepEqual(agentTags(null, ["bob"]), []);
    const doc = documentFixture();
    const parent = doc.createElement("div");
    const row = renderAgentTags(parent, { agent: null, authors: ["agent", "bob"] });
    assert.deepEqual(row.children.map(chip => chip.dataset.agentTag), ["agent", "operator"]);
    assert.equal(row.getAttribute("aria-label"), "Written by an agent for @bob");
    assert.equal(renderAgentTags(parent, { agent: null, authors: ["bob"] }), null);
    const named = renderAgentTags(parent, { agent: { harness: "Claude Code", model: "Opus 5.5" }, authors: ["agent", "bob"] });
    assert.equal(named.children[0].title, "", "the chip has no native tooltip beside the group's, which names the agent (Image #5)");
    assert.match(named.getAttribute("aria-label"), /Claude Code\/Opus 5\.5/);
  });
});
