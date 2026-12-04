"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const loader = require("./load.cjs");

const sandbox = loader.createSandbox({});
const ids = sandbox.require(path.resolve(__dirname, "../../orbit-core/collab/identities.js"));
const notices = sandbox.require(path.resolve(__dirname, "../../orbit-core/collab/notices.js"));
const key = value => ids.identityKey(ids.parseIdentity(value));
const ID = "0b8f1e2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b";
const AT = "2026-12-03T10:00:00.000Z";
const record = (extra = {}) => ({ schema: 1, id: ID, at: AT, by: "bob", authors: ["bob"], to: ["alice"], body: "Hello", expires: "2027-01-02T10:00:00.000Z", ...extra });

test("an identity is a member, or a member's agent named by harness and model, and every written form gives the same key", () => {
  assert.equal(key("bob"), "bob");
  assert.equal(key("@Bob"), "bob");
  assert.equal(key("bob@Claude Code@Opus 5.5"), "bob@Claude Code@Opus 5.5");
  assert.equal(key({ login: "bob", harness: " Claude  Code ", model: "Opus 5.5" }), "bob@Claude Code@Opus 5.5");
  assert.equal(key({ login: "bob", agent: { harness: "Claude Code", model: "Opus 5.5" } }), "bob@Claude Code@Opus 5.5");
  assert.equal(key("bob@*"), "bob@*");
  assert.equal(key("*@Codex@GPT-6"), "*@Codex@GPT-6");
  assert.equal(key("*"), "*");
});

test("an identity that is not exactly one of the forms is refused, not guessed at", () => {
  for (const value of ["", "agent", "bob@Claude", "bob@*@x", "bob@Claude Code@Opus@5", "bad login", { login: "bob", agent: { harness: "*", model: "x" } }, { login: "bob", harness: "Claude" },
    { login: "bob", agent: { harness: "A", model: "B" }, harness: "A", model: "B" }, { login: "bob", extra: 1 }, { login: "bob", agent: { harness: "A\nB", model: "C" } }, 42, null]) {
    assert.equal(ids.parseIdentity(value), null, JSON.stringify(value));
  }
  assert.throws(() => ids.validateIdentity("bob@x"), error => error.code === "INVALID_ARGUMENT");
});

test("the same member with another harness or model is another identity, and harness and model match without regard to case", () => {
  const opus = ids.parseIdentity("bob@Claude Code@Opus 5.5"), fable = ids.parseIdentity("bob@Claude Code@Fable 5.2");
  assert.equal(ids.sameIdentity(opus, fable), false);
  assert.equal(ids.sameIdentity(opus, ids.parseIdentity("bob@claude code@opus 5.5")), true);
  assert.equal(ids.sameIdentity(opus, ids.parseIdentity("alice@Claude Code@Opus 5.5")), false);
  assert.equal(ids.sameIdentity(ids.parseIdentity("bob"), opus), false);
});

test("a pattern addresses every agent of a member, or one harness and model of every member, and everyone means the members only", () => {
  const opus = ids.parseIdentity("bob@Claude Code@Opus 5.5"), bob = ids.parseIdentity("bob");
  assert.equal(ids.matchesIdentity(ids.parseIdentity("bob@*"), opus), true);
  assert.equal(ids.matchesIdentity(ids.parseIdentity("bob@*"), bob), false);
  assert.equal(ids.matchesIdentity(ids.parseIdentity("alice@*"), opus), false);
  assert.equal(ids.matchesIdentity(ids.parseIdentity("*@CLAUDE CODE@opus 5.5"), opus), true);
  assert.equal(ids.matchesIdentity(ids.parseIdentity("*@Codex@GPT-6"), opus), false);
  assert.equal(ids.matchesIdentity(ids.parseIdentity("*"), bob), true);
  assert.equal(ids.matchesIdentity(ids.parseIdentity("*"), opus), false);
  assert.equal(ids.matchesIdentity(bob, opus), false);
  assert.equal(ids.addressedTo(ids.parseIdentities(["alice", "bob@*"]), opus), true);
});

test("a list of identities is deduplicated, keeps its order and holds at most fifty entries", () => {
  assert.deepEqual(ids.parseIdentities(["bob", "@bob", "bob@A@B", "bob@a@b", "*"]).map(ids.identityKey), ["bob", "bob@A@B", "*"]);
  assert.equal(ids.parseIdentities([]), null);
  assert.equal(ids.parseIdentities(["bob", "bob@x"]), null);
  assert.equal(ids.parseIdentities(Array.from({ length: 51 }, (_, index) => `m${index}`)), null);
  assert.deepEqual(ids.parseIdentities("*").map(ids.identityKey), ["*"]);
});

test("a comment's or a notice's author list is the identity of its writer, and the identity gives the author list back", () => {
  const agent = { harness: "Pi", model: "Opus 5.5" };
  assert.equal(ids.identityKey(ids.identityOfAuthors(["agent", "bob"], agent)), "bob@Pi@Opus 5.5");
  assert.equal(ids.identityKey(ids.identityOfAuthors(["agent", "bob"])), "bob@*", "an agent whose harness and model were not recorded");
  assert.equal(ids.identityKey(ids.identityOfAuthors(["bob"])), "bob");
  assert.equal(ids.identityKey(ids.identityOfAuthors(null, null, "carol")), "carol");
  assert.deepEqual(JSON.parse(JSON.stringify(ids.authorsOfIdentity(ids.parseIdentity("bob@Pi@Opus 5.5")))), { authors: ["agent", "bob"], agent });
  assert.deepEqual(JSON.parse(JSON.stringify(ids.authorsOfIdentity(ids.parseIdentity("bob")))), { authors: ["bob"] });
  assert.equal(ids.authorsOfIdentity(ids.parseIdentity("*")), null);
});

test("a stored identity takes only {login, agent} with the agent present only when it is an agent", () => {
  assert.equal(ids.identityKey(ids.storedIdentity({ login: "bob" })), "bob");
  assert.equal(ids.identityKey(ids.storedIdentity({ login: "bob", agent: "*" })), "bob@*");
  assert.equal(ids.storedIdentity({ login: "bob", agent: null }), null);
  assert.equal(ids.storedIdentity({ login: "bob", harness: "A", model: "B" }), null);
  assert.deepEqual(ids.serializeIdentity(ids.parseIdentity("bob@A@B")), { login: "bob", agent: { harness: "A", model: "B" } });
  assert.deepEqual(ids.identityTags(ids.parseIdentity("bob@A@B")).map(tag => tag.text), ["@A/B", "@Agent", "@bob"]);
});

test("a notice of 0.1.0-dev.18 gets its sender and recipients by projection from what it holds, without being rewritten", () => {
  const plain = notices.validNotice(record(), `${ID}.json`);
  const before = JSON.stringify(plain);
  assert.equal(ids.identityKey(notices.noticeSender(plain)), "bob");
  assert.deepEqual(notices.noticeRecipients(plain).map(ids.identityKey), ["alice"]);
  const agent = notices.validNotice(record({ authors: ["agent", "bob"], agent: { harness: "Claude Code", model: "Opus 5.5" }, to: ["*"] }), `${ID}.json`);
  assert.equal(ids.identityKey(notices.noticeSender(agent)), "bob@Claude Code@Opus 5.5");
  assert.deepEqual(notices.noticeRecipients(agent).map(ids.identityKey), ["*"]);
  const review = notices.validNotice(record({ authors: ["agent", "bob"], to: ["bob"] }), `${ID}.json`);
  assert.equal(ids.identityKey(notices.noticeSender(review)), "bob@*", "notify.review without an agent object");
  assert.equal(JSON.stringify(plain), before);
});

test("who a projected notice notifies is exactly what 0.1.0-dev.18 decided", () => {
  const cases = [record(), record({ to: ["*"] }), record({ to: ["bob", "alice"] }), record({ authors: ["agent", "bob"], to: ["bob"] }), record({ authors: ["agent", "bob"], to: ["*"] }), record({ authors: ["agent", "bob"], to: ["alice"] })];
  for (const raw of cases) {
    const notice = notices.validNotice(raw, `${ID}.json`);
    for (const login of ["alice", "bob", "carol"]) assert.equal(notices.notifiesMember(notice, notices.noticeRecipients(notice), login), notices.notifies(notice, login), `${JSON.stringify(raw.to)} ${raw.authors} ${login}`);
  }
});

test("a notice to agent identities stays a 0.1.0-dev.18 record addressed to their members, and its address record names the identities", () => {
  const to = ids.parseIdentities(["alice", "bob@Claude Code@Opus 5.5", "carol@*"]);
  assert.equal(notices.needsAddresses(to), true);
  assert.equal(notices.needsAddresses(ids.parseIdentities(["alice", "*"])), false);
  assert.deepEqual(notices.loginsOf(to), ["alice", "bob", "carol"]);
  assert.deepEqual(notices.loginsOf(ids.parseIdentities(["*@Codex@GPT-6"])), ["*"]);
  const notice = notices.createNotice({ id: ID, at: AT, by: "dave", agent: { harness: "Codex", model: "GPT-6" }, to: notices.loginsOf(to), body: "Please look" });
  assert.ok(notices.validNotice(JSON.parse(JSON.stringify(notice)), `${ID}.json`), "0.1.0-dev.18 reads the notice itself");
  const { record: stored, valid } = notices.createAddresses({ id: ID, at: AT, by: "dave", to });
  assert.deepEqual(stored.to, [{ login: "alice" }, { login: "bob", agent: { harness: "Claude Code", model: "Opus 5.5" } }, { login: "carol", agent: "*" }]);
  const recipients = notices.noticeRecipients(notice, valid);
  assert.deepEqual(recipients.map(ids.identityKey), ["alice", "bob@Claude Code@Opus 5.5", "carol@*"]);
  assert.equal(notices.notifiesMember(notice, recipients, "alice"), true);
  assert.equal(notices.notifiesMember(notice, recipients, "bob"), false, "a notice to bob's agent is not bob's own message");
  assert.equal(notices.notifiesIdentity(notice, recipients, ids.parseIdentity("bob@claude code@opus 5.5")), true);
  assert.equal(notices.notifiesIdentity(notice, recipients, ids.parseIdentity("bob@Codex@GPT-6")), false);
  assert.equal(notices.notifiesIdentity(notice, recipients, ids.parseIdentity("carol@Pi@Opus 5.5")), true);
  assert.equal(notices.notifiesIdentity(notice, recipients, ids.parseIdentity("dave@Codex@GPT-6")), false, "an identity is never notified of its own notice");
  assert.equal(notices.toAgentsOf(recipients, "bob"), true);
  assert.equal(notices.toAgentsOf(recipients, "alice"), false);
});

test("an address record that does not fit its notice is ignored, and the notice falls back to its own recipients", () => {
  const notice = notices.validNotice(record({ to: ["alice", "bob"] }), `${ID}.json`);
  const fits = notices.validAddresses({ schema: 1, id: ID, at: AT, by: "bob", to: [{ login: "alice", agent: "*" }] }, `${ID}.json`);
  assert.deepEqual(notices.noticeRecipients(notice, fits).map(ids.identityKey), ["alice@*"]);
  for (const other of [{ by: "alice" }, { to: [{ login: "carol", agent: "*" }] }, { to: [{ login: "*", agent: "*" }] }]) {
    const addresses = notices.validAddresses({ schema: 1, id: ID, at: AT, by: "bob", to: [{ login: "alice" }], ...other }, `${ID}.json`);
    assert.ok(addresses, JSON.stringify(other));
    assert.deepEqual(notices.noticeRecipients(notice, addresses).map(ids.identityKey), ["alice", "bob"], JSON.stringify(other));
  }
  for (const bad of [{ extra: 1 }, { schema: 2 }, { to: [] }, { to: [{ login: "bob", agent: null }] }, { to: [{ login: "bob" }, { login: "BOB" }] }, { at: "yesterday" }]) {
    assert.equal(notices.validAddresses({ schema: 1, id: ID, at: AT, by: "bob", to: [{ login: "alice" }], ...bad }, `${ID}.json`), null, JSON.stringify(bad));
  }
  assert.equal(notices.validAddresses({ schema: 1, id: ID, at: AT, by: "bob", to: [{ login: "alice" }] }, "other.json"), null);
});

test("a notice may name several senders in its address record, the posting identity first, and 0.1.0-dev.18 still reads it as the poster's", () => {
  const notice = notices.createNotice({ id: ID, at: AT, by: "bob", agent: { harness: "Codex", model: "GPT-6" }, to: ["alice"], body: "Shipped together" });
  const from = ids.parseIdentities(["bob@Codex@GPT-6", "bob", "carol"]);
  assert.equal(notices.needsAddresses(ids.parseIdentities(["alice"]), from), true, "co-senders alone need the address record");
  assert.equal(notices.needsAddresses(ids.parseIdentities(["alice"]), from.slice(0, 1)), false);
  const { record: stored, valid } = notices.createAddresses({ id: ID, at: AT, by: "bob", from, to: ids.parseIdentities(["alice"]) });
  assert.deepEqual(stored.from, [{ login: "bob", agent: { harness: "Codex", model: "GPT-6" } }, { login: "bob" }, { login: "carol" }]);
  assert.ok(notices.validNotice(JSON.parse(JSON.stringify(notice)), `${ID}.json`), "the notice itself is unchanged");
  assert.deepEqual(notices.noticeSenders(notice, valid).map(ids.identityKey), ["bob@Codex@GPT-6", "bob", "carol"]);
  assert.deepEqual(notices.noticeSenders(notice).map(ids.identityKey), ["bob@Codex@GPT-6"], "without the address record only the poster");
  assert.equal(notices.sentByMember(notice, "carol", valid), true);
  assert.equal(notices.sentByIdentity(notice, ids.parseIdentity("bob"), valid), true);
  assert.equal(notices.sentByIdentity(notice, ids.parseIdentity("bob@Pi@Opus 5.5"), valid), false);
  const reordered = notices.validAddresses({ ...stored, from: [{ login: "carol" }, { login: "bob", agent: { harness: "Codex", model: "GPT-6" } }] }, `${ID}.json`);
  assert.deepEqual(notices.noticeSenders(notice, reordered).map(ids.identityKey), ["bob@Codex@GPT-6"], "a list that does not start with the poster is ignored");
  for (const from of [[{ login: "bob", agent: { harness: "Codex", model: "GPT-6" } }], [{ login: "bob", agent: { harness: "Codex", model: "GPT-6" } }, { login: "*" }], [{ login: "bob", agent: { harness: "Codex", model: "GPT-6" } }, { login: "carol", agent: "*" }],
    [{ login: "bob", agent: { harness: "Codex", model: "GPT-6" } }, { login: "carol" }, { login: "carol" }], Array.from({ length: 11 }, (_, index) => ({ login: `m${index}` }))]) {
    assert.equal(notices.validAddresses({ ...stored, from }, `${ID}.json`), null, JSON.stringify(from));
  }
});
