import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";

import { createTeam, page, DAY, HOUR, MINUTE, SESSION, OTHER_SESSION } from "./helpers/member-devices.mjs";

const { captureAnchor } = createRequire(import.meta.url)("../../orbit-core/collab/comment-anchor.js");
const PLAN = "Notes/plan.md";
const OTHER = "Notes/other.md";
const SECOND = 1000;
const READ = 80 * SECOND;
const plan = (...lines) => ({ [PLAN]: page(["# Plan", ...lines], { Owner: "bob" }) });
const other = (...lines) => ({ [OTHER]: page(["# Other", ...lines]) });
const files = { ...plan(), ...other() };
const ID = text => createHash("sha256").update(text).digest("hex");
const mentionOf = path => ({ id: ID(path), kind: "task", targetId: "m-1", category: "mention-candidate", title: "please look", reason: "Mentioned or assigned", sourcePath: path });
const kinds = device => device.rows().map(row => row.kind + " " + (row.sender || row.reason) + " " + row.path).sort();
const MENTION = "mention alice " + PLAN;
const EDIT = "edit alice " + PLAN;

function comment(at, patch) {
  const entityId = randomUUID();
  const place = patch.anchor ? { taskId: "", documentId: entityId } : {};
  const event = { schema: 1, id: randomUUID(), entity: "comment", entityId, actor: "alice", at: new Date(at).toISOString(), parents: [], patch: { owner: "alice", deleted: false, ...place, ...patch } };
  return { id: event.entityId, change: { ["Agent/collaboration/events/" + event.id + ".json"]: JSON.stringify(event) } };
}
const reasons = device => device.rows().map(row => row.reason).sort();

async function written(t, { sessions = [SESSION], options } = {}) {
  const team = createTeam(t, { files });
  const bob = await team.ready("bob", "bob", options);
  for (const [index, session] of sessions.entries()) {
    const lines = Array.from({ length: index + 1 }, (_, at) => (at === sessions.length - 1 ? "@小鲍 please look." : "Line " + at + "."));
    team.commit("alice", plan(...lines), { session });
    if (index < sessions.length - 1) {
      await bob.pulled();
      await team.clock.advance(40 * MINUTE);
    }
  }
  return { team, bob };
}

describe("a Git command that fails while Notify reads the team's changes", () => {
  for (const [name, command, about, sessions] of [
    ["the comparison of the page", "diff", PLAN],
    ["the page's two versions", "cat-file", ""],
    ["the history of an earlier edit that this one joins", "log", PLAN, [SESSION, OTHER_SESSION]],
  ]) {
    it("once, for " + name + ", delays the mention and loses nothing", async t => {
      const { team, bob } = await written(t, { sessions });
      const before = bob.banners.length;
      const failure = bob.commands.fail(command, { about });
      await bob.pulled();
      await team.clock.advance(READ);
      assert.equal(failure.met, 1);
      await team.clock.advance(20 * SECOND);
      assert.deepEqual(kinds(bob), [EDIT, MENTION]);
      assert.equal(bob.banners.length, before + 1);
      assert.equal(bob.cursor(), bob.head());
      await team.clock.advance(HOUR);
      assert.equal(bob.banners.length, before + 1);
    });
  }

  it("once, for who wrote the lines of a page that two members changed, delays the mention and keeps its sender", async t => {
    const team = createTeam(t, { files });
    const bob = await team.ready("bob");
    const failure = bob.commands.fail("blame", { about: PLAN });
    team.commit("alice", plan("First."), { session: SESSION });
    team.commit("carol", plan("First.", "Second."), { session: OTHER_SESSION });
    team.commit("alice", plan("First.", "Second.", "@小鲍 please look."), { session: SESSION });
    await bob.pulled();
    await team.clock.advance(2 * MINUTE);
    assert.equal(failure.met, 1);
    assert.deepEqual(kinds(bob).filter(kind => kind.startsWith("mention")), [MENTION]);
  });

  it("once, for who wrote the text that a comment is about, delays that comment only", async t => {
    const text = page(["# Bob's page", "Bob wrote this line."]);
    const team = createTeam(t, { files: { "Notes/a.md": page(["a"]) } });
    team.commit("bob", { "Notes/bob.md": text });
    const bob = await team.ready("bob");
    const failure = bob.commands.fail("blame", { about: "Notes/bob.md" });
    const from = text.indexOf("Bob wrote");
    const anchored = comment(team.clock.now(), { text: "Why?", anchor: captureAnchor("Notes/bob.md", text, { from, to: from + 20 }) });
    const plain = comment(team.clock.now(), { text: "@小鲍 please look.", taskId: randomUUID() });
    team.commit("alice", { ...anchored.change, ...plain.change });
    await bob.pulled();
    assert.equal(failure.met, 1);
    assert.deepEqual(reasons(bob), ["comment-mention"]);
    assert.notEqual(bob.cursor(), bob.head());
    await team.clock.advance(10 * SECOND);
    assert.deepEqual(reasons(bob), ["comment-mention", "commented-your-text"]);
    assert.equal(bob.cursor(), bob.head());
    await bob.restart();
    await team.clock.advance(MINUTE);
    assert.deepEqual(reasons(bob), ["comment-mention", "commented-your-text"]);
    assert.deepEqual([bob.unread().length, bob.banners.length], [2, 2]);
  });

  it("is like a pack of older history that cannot be read at first: the reply to an older comment arrives with the next try", async t => {
    const [parent, task] = [randomUUID(), randomUUID()];
    let [broken, warm] = [2, false];
    const known = { values: { owner: "bob", text: "Which index?", taskId: task, deleted: false }, history: [] };
    const team = createTeam(t, { files });
    const bob = await team.ready("bob", "bob", { api: {
      get: (kind, id) => (id === parent && warm ? known : null),
      isCold: (kind, id) => id === parent && !warm,
      thaw: async () => { if (broken > 0) { broken -= 1; throw Object.assign(new Error("EBUSY"), { code: "ORBIT_PACK" }); } warm = true; return 1; },
    } });
    team.commit("alice", comment(team.clock.now(), { text: "The new one.", parentId: parent, taskId: task }).change);
    await bob.pulled();
    assert.deepEqual(bob.rows(), []);
    await team.clock.advance(MINUTE);
    assert.deepEqual(reasons(bob), ["replied-to-you"]);
    assert.equal(bob.banners.length, 1);
    assert.equal(bob.cursor(), bob.head());
  });

  it("is tried again after 5 seconds, 30 seconds and 2 minutes; the pages it does not concern arrive at once", async t => {
    const { team, bob } = await written(t);
    const tries = [];
    const failure = bob.commands.fail("diff", { about: PLAN, times: 3 });
    team.commit("alice", { [OTHER]: page(["# Other", "@小鲍 this too."]) }, { session: OTHER_SESSION });
    await bob.pulled();
    for (let elapsed = 0; !failure.met && elapsed < 2 * MINUTE; elapsed += SECOND) await team.clock.advance(SECOND);
    assert.equal(failure.met, 1);
    const began = team.clock.now();
    assert.deepEqual(kinds(bob), ["mention alice " + OTHER]);
    assert.notEqual(bob.cursor(), bob.head());
    for (let met = failure.met; !kinds(bob).includes(MENTION); met = failure.met) {
      while (failure.met === met && !kinds(bob).includes(MENTION)) {
        assert.ok(team.clock.now() - began < 3 * MINUTE, "the last retry delivers the mention");
        await team.clock.advance(SECOND);
      }
      tries.push(Math.round((team.clock.now() - began) / SECOND));
      assert.ok(tries.length < 10);
    }
    assert.deepEqual(tries.map((at, index) => at - (tries[index - 1] ?? 0) <= [6, 31, 121][index]), [true, true, true], String(tries));
    assert.equal(bob.cursor(), bob.head());
    assert.equal(bob.banners.length, 2);
  });

  it("on two pages of one editor loses neither page, although Obsidian is closed before the last try", async t => {
    const team = createTeam(t, { files });
    const bob = await team.ready("bob");
    team.commit("alice", { ...plan("@小鲍 the plan."), ...other("@小鲍 and this.") }, { session: SESSION });
    const failures = [PLAN, OTHER].map(about => bob.commands.fail("diff", { about, times: 2 }));
    await bob.pulled();
    await team.clock.advance(READ + 10 * SECOND);
    assert.deepEqual(failures.map(failure => failure.met), [2, 2]);
    assert.deepEqual(bob.rows(), []);
    await bob.restart();
    await team.clock.advance(3 * MINUTE);
    assert.deepEqual(kinds(bob), [EDIT, "mention alice " + OTHER, MENTION].sort());
    assert.equal(bob.banners.length, 1);
    assert.equal(bob.cursor(), bob.head());
  });

  it("again and again ends in a notice that names the page, and the mention's reminder then rings and is listed", async t => {
    const listed = [];
    const { team, bob } = await written(t, { options: { reminders: () => listed } });
    listed.push(mentionOf(PLAN));
    bob.commands.fail("diff", { about: PLAN, times: 100 });
    await bob.pulled();
    await team.clock.advance(2 * MINUTE);
    assert.deepEqual([bob.banners.length, kinds(bob)], [0, []]);
    assert.deepEqual((await bob.entries()).map(entry => entry.reminder), []);
    assert.deepEqual(bob.plugin.api.heldPaths(), [PLAN]);
    await team.clock.advance(3 * MINUTE);
    assert.deepEqual(kinds(bob), ["notice git-failed " + PLAN]);
    assert.match(bob.plugin.noticeItemOf(bob.plugin.activity("bob")[0]).title, /plan/);
    assert.equal(bob.banners.length, 1);
    assert.deepEqual((await bob.entries()).filter(entry => entry.reminder).map(entry => entry.kind), ["mention"]);
    assert.equal(bob.cursor(), bob.head());
    await bob.restart();
    await team.clock.advance(HOUR);
    assert.equal(bob.banners.length, 1);
    assert.deepEqual((await bob.entries()).filter(entry => entry.reminder).map(entry => entry.kind), ["mention"]);
  });

  it("does not turn the quiet first look at the last 30 days into banners", async t => {
    const team = createTeam(t, { files });
    await team.clock.advance(DAY);
    team.commit("alice", plan("@小鲍 please look."));
    await team.clock.advance(DAY);
    team.commit("carol", other("Later."));
    const bob = await team.device("bob");
    bob.end();
    bob.disk.outside.remove(bob.stateFile);
    for (const path of bob.accountFiles()) bob.disk.outside.remove(path);
    const failure = bob.commands.fail("diff", { about: PLAN });
    await bob.start();
    await team.clock.advance(HOUR);
    assert.equal(failure.met, 1);
    assert.deepEqual([kinds(bob), bob.banners.length], [[EDIT, MENTION], 0]);
    assert.equal(bob.cursor(), bob.head());
  });

  it("before any page is read keeps the mention's reminder waiting for the next two tries, so the mention rings once", async t => {
    const listed = [];
    const { team, bob } = await written(t, { options: { reminders: () => listed } });
    listed.push(mentionOf(PLAN));
    const failure = bob.commands.fail("rev-list", { times: 2 });
    await bob.pulled();
    await team.clock.advance(3 * MINUTE);
    assert.equal(failure.met, 2);
    assert.deepEqual(kinds(bob), [EDIT, MENTION]);
    assert.equal(bob.banners.length, 1);
  });

  it("before any page is read, three times in a row, lets the reminders ring; the same mention does not ring again when Git is back, the next one does", async t => {
    const listed = [];
    const source = { path: PLAN, line: 5, endLine: 5, text: "@小鲍 please look." };
    const { team, bob } = await written(t, { options: { reminders: () => listed, api: { get: (kind, id) => (id === "m-1" ? { source } : null) } } });
    listed.push(mentionOf(PLAN));
    const failure = bob.commands.fail("rev-list", { times: 3 });
    await bob.pulled();
    await team.clock.advance(20 * SECOND);
    assert.equal(bob.banners.length, 0);
    await team.clock.advance(30 * SECOND);
    assert.equal(bob.banners.length, 1);
    await team.clock.advance(5 * MINUTE);
    assert.equal(failure.met, 3);
    assert.deepEqual([kinds(bob), bob.banners.length], [[EDIT, MENTION, "notice feed-unavailable undefined"], 1]);
    team.commit("carol", other("@小鲍 and here."), { session: OTHER_SESSION });
    await bob.pulled();
    await team.clock.advance(2 * MINUTE);
    assert.equal(bob.banners.length, 2);
  });
});
