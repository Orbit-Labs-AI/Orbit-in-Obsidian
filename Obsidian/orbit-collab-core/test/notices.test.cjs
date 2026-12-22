"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const loader = require("./load.cjs");

const notices = loader.createSandbox({}).require(path.resolve(__dirname, "../../orbit-core/collab/notices.js"));
const ID = "0b8f1e2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b";
const AT = "2026-12-03T10:00:00.000Z";
const base = (extra = {}) => ({ schema: 1, id: ID, at: AT, by: "bob", authors: ["bob"], to: ["*"], body: "Hello team", expires: "2027-01-02T10:00:00.000Z", ...extra });

test("a notice an agent writes belongs to the agent and its operator, with the operator kept as the single author for older readers", () => {
  const record = notices.createNotice({ id: ID, at: AT, by: "bob", agent: { harness: " Claude Code ", model: "Opus 5.5" }, to: ["alice"], body: "Done: the plan is ready." });
  assert.deepEqual([...record.authors], ["agent", "bob"]);
  assert.equal(record.by, "bob");
  assert.deepEqual({ ...record.agent }, { harness: "Claude Code", model: "Opus 5.5" });
  const legacy = notices.createNotice({ id: ID, at: AT, by: "bob", byAgent: true, to: ["bob"], body: "Please review" });
  assert.deepEqual([...legacy.authors], ["agent", "bob"], "an agent request without the agent object still names the agent");
  assert.equal(legacy.agent, undefined);
  assert.deepEqual([...notices.createNotice({ id: ID, at: AT, by: "bob", to: ["*"], body: "Lunch at noon" }).authors], ["bob"]);
});

test("the agent object follows the shared rule of contract C1, two texts without line breaks, control or format characters or @, and the caller never chooses the member", () => {
  for (const agent of [{ harness: "Claude", model: "" }, { harness: "Claude\nCode", model: "Opus" }, { harness: "@alice", model: "Opus" }, { harness: "x".repeat(41), model: "Opus" }, { harness: "Claude", model: "Opus", login: "alice" },
    { harness: "Claude\u{200B}", model: "Opus" }, { harness: "Claude\u{202E}edoC", model: "Opus" }, { harness: "Claude\u{FF20}", model: "Opus" }]) {
    assert.throws(() => notices.createNotice({ id: ID, at: AT, by: "bob", agent, to: ["*"], body: "Hi" }), error => error.code === "INVALID_ARGUMENT" && /Name the agent as \{harness, model\}/.test(error.message), JSON.stringify(agent));
    assert.equal(notices.validNotice(base({ authors: ["agent", "bob"], agent }), `${ID}.json`), null, JSON.stringify(agent));
  }
  assert.equal(notices.validNotice(base({ authors: ["agent", "alice"] }), `${ID}.json`), null, "authors must name the sender");
  assert.equal(notices.validNotice(base({ authors: ["agent", "agent", "bob"] }), `${ID}.json`), null);
  assert.equal(notices.validNotice(base({ agent: { harness: "Claude Code", model: "Opus 5.5" } }), `${ID}.json`), null, "an agent object needs the agent in authors");
});

test("a notice record is refused, not guessed at, when a field is unknown, the file name differs or a limit is passed", () => {
  assert.ok(notices.validNotice(base(), `${ID}.json`));
  assert.equal(notices.validNotice(base({ extra: true }), `${ID}.json`), null);
  assert.equal(notices.validNotice(base(), "other.json"), null);
  assert.equal(notices.validNotice(base({ body: "x".repeat(2001) }), `${ID}.json`), null);
  assert.equal(notices.validNotice(base({ to: [] }), `${ID}.json`), null);
  assert.equal(notices.validNotice(base({ to: ["*", "alice"] }), `${ID}.json`), null);
  assert.equal(notices.validNotice(base({ title: "Two\nlines" }), `${ID}.json`), null);
  assert.equal(notices.validNotice(base({ expires: "2027-03-30T10:00:00.000Z" }), `${ID}.json`), null, "a notice is shown for at most 90 days");
  assert.equal(notices.validNotice(base({ paths: ["../outside.md"] }), `${ID}.json`), null);
});

test("a notice notifies the members it names or everyone, never its sender, except a member's own agent reporting to that member", () => {
  const everyone = notices.validNotice(base(), `${ID}.json`), direct = notices.validNotice(base({ to: ["alice", "carol"] }), `${ID}.json`);
  const report = notices.validNotice(base({ authors: ["agent", "bob"], to: ["bob"] }), `${ID}.json`), broadcast = notices.validNotice(base({ authors: ["agent", "bob"] }), `${ID}.json`);
  assert.deepEqual(["alice", "bob"].map(login => notices.notifies(everyone, login)), [true, false]);
  assert.deepEqual(["alice", "carol", "dave"].map(login => notices.notifies(direct, login)), [true, true, false]);
  assert.equal(notices.notifies(report, "bob"), true);
  assert.equal(notices.notifies(broadcast, "bob"), false, "the operator's agent announcing to everyone is the operator's own notice");
});

test("a notice is shown until it expires, and its sender's devices remove it thirty days later", () => {
  const record = notices.validNotice(base(), `${ID}.json`), until = Date.parse("2027-01-02T10:00:00.000Z"), day = 86400000;
  assert.equal(notices.shownUntil(record), until);
  assert.equal(notices.prunable(record, "bob", until + 29 * day), false);
  assert.equal(notices.prunable(record, "bob", until + 30 * day), true);
  assert.equal(notices.prunable(record, "bob", until + 31 * day), true);
  assert.equal(notices.prunable(record, "alice", until + 31 * day), false, "only the sender's devices remove a notice");
});
