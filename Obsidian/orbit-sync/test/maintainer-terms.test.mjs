import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import { require, syncFile } from "./config-fixtures.mjs";
import { ACCESS, SYNC, NOTE, access, device, joined, team } from "./team-device.mjs";

const { signsIn } = require("../../orbit-core/collab/document-records");
const { MaintainerTerms, changesIn } = require("../src/maintainer-terms");
const { scratchRepos } = require("./engine-helpers.cjs");
const FOLDER = "Collaboration/records/tasks-db/2026-12", recordsOf = login => `${FOLDER}/${login}--one.jsonl`, STATE = ".obsidian/plugins/orbit-sync/config-state.json";
const page = name => `Pages/${name}.md`, bodyOf = (owner = "alice") => `---\nAuthor: [alice]\nOwner: ${owner}\n---\n\nText\n`;
let minute = 0;
const at = () => new Date(Date.UTC(2026, 11, 1, 8, minute++)).toISOString();
const line = (actor, name, patch, extra = {}) => `${JSON.stringify({ schema: 1, eventId: randomUUID(), kind: "doc-meta", op: "update", path: page(name), at: at(), seq: 1, actor, device: "one", patch, ...extra })}\n`;
const sets = (actor, name, permission, extra) => line(actor, name, { permission }, extra);

function carolsTeam(t, { maintainers = ["maint", "carol"], alices = "", carols = "", pages = {} } = {}) {
  const s = team(t, { [SYNC]: syncFile(maintainers), ...Object.fromEntries(Object.entries(pages).map(([name, owner]) => [page(name), bodyOf(owner)])), ...(alices ? { [recordsOf("alice")]: alices } : {}) });
  s.carol = s.clone("carol");
  if (carols) s.commitAs(s.carol, "carol's records", { [recordsOf("carol")]: carols });
  return s;
}
const names = (s, list) => s.commitAs(s.maint, `the maintainers are ${list}`, { [SYNC]: syncFile(list) });
const adds = (s, dir, login, text) => fs.appendFileSync(path.join(s[dir], recordsOf(login)), text);
async function heldWhenBobWrites(s, bob, pages, what) {
  for (const name of pages) bob.write(page(name), (s.read(s.bob, page(name)) || bodyOf()).replace(/Text.*\n/, `Text by bob, ${what}\n`));
  await bob.sync();
  assert.deepEqual(pages.filter(name => !s.remoteText(page(name))?.includes(`by bob, ${what}`)).map(page), bob.held(), "what is not held is published");
  return bob.held().map(file => path.basename(file, ".md"));
}

describe("what a maintainer wrote about a page keeps its weight when they hand the role on", () => {
  it("a restriction, an opening and a hand-over stay as they were, on a device that saw it happen, after a restart and on a new device", async t => {
    const s = carolsTeam(t, {
      pages: { Closed: "alice", Opened: "alice", Given: "dave", Free: "alice" }, alices: sets("alice", "Opened", "owner") + sets("alice", "Given", "owner"),
      carols: sets("carol", "Closed", "owner") + sets("carol", "Opened", "team") + line("carol", "Given", {}, { op: "owner", from: "alice", to: "dave" }),
    });
    const all = ["Closed", "Free", "Given", "Opened"], bob = await joined(s), [closed] = signsIn(s.read(s.carol, recordsOf("carol")));
    assert.deepEqual(await heldWhenBobWrites(s, bob, all, "before"), ["Closed", "Given"]);
    names(s, ["maint"]);
    await bob.sync();
    assert.deepEqual(await heldWhenBobWrites(s, bob, all, "after"), ["Closed", "Given"]);
    bob.restart();
    assert.deepEqual(await heldWhenBobWrites(s, bob, all, "restarted"), ["Closed", "Given"]);
    assert.deepEqual([bob.config.wroteAsMaintainer("carol", closed), bob.config.trustedMaintainers()], [true, ["maint"]]);
    assert.deepEqual([bob.config.wroteAsMaintainer("maint", "a new line"), bob.config.wroteAsMaintainer("carol", "a new line"), bob.config.wroteAsMaintainer("bob", "a new line")], [true, null, false]);
    const fresh = device(s, "bob", { folder: s.clone("new") });
    await fresh.sync();
    assert.equal(fresh.config.wroteAsMaintainer("carol", closed), true);
  });

  it("what they write afterwards opens nothing, whatever date it bears, and what a device wrote that had not heard of it yet still restricts", async t => {
    const s = carolsTeam(t, { pages: { Locked: "alice", Offline: "alice", Early: "alice" }, alices: sets("alice", "Locked", "owner") + sets("alice", "Early", "owner"), carols: sets("carol", "Free", "team") }), bob = await joined(s);
    adds(s, "carol", "carol", sets("carol", "Offline", "owner") + sets("carol", "Early", "team"));
    s.git(s.carol, "commit", "-qam", "written offline");
    names(s, ["maint"]);
    s.git(s.carol, "pull", "-q", "--no-rebase", "--no-edit", "origin", "collab");
    adds(s, "carol", "carol", sets("carol", "Locked", "team", { at: "2026-12-01T08:00:30.000Z" }));
    s.git(s.carol, "commit", "-qam", "written afterwards");
    s.git(s.carol, "push", "-q", "origin", "collab");
    await bob.sync();
    assert.deepEqual(await heldWhenBobWrites(s, bob, ["Early", "Locked", "Offline"], "after"), ["Early", "Locked", "Offline"]);
  });

  it("a line that a member wrote gains no weight when they become a maintainer, and one they write then has it", async t => {
    const s = carolsTeam(t, { maintainers: ["maint"], pages: { Locked: "alice", Free: "alice", Later: "alice" }, alices: sets("alice", "Locked", "owner"), carols: sets("carol", "Locked", "team") + sets("carol", "Free", "owner") }), bob = await joined(s);
    assert.deepEqual(await heldWhenBobWrites(s, bob, ["Free", "Later", "Locked"], "before"), ["Locked"]);
    names(s, ["maint", "carol"]);
    s.commitAs(s.carol, "as a maintainer", { [recordsOf("carol")]: s.read(s.carol, recordsOf("carol")) + sets("carol", "Later", "owner") });
    await bob.sync();
    assert.deepEqual(await heldWhenBobWrites(s, bob, ["Free", "Later", "Locked"], "after"), ["Later", "Locked"]);
  });

  it("a term that began and ended while a device was away counts as any other", async t => {
    const s = carolsTeam(t, { pages: { Closed: "alice", Between: "alice", Opened: "alice", Free: "alice" }, alices: sets("alice", "Opened", "owner"), carols: sets("carol", "Closed", "owner") }), bob = await joined(s);
    s.dave = s.clone("dave");
    names(s, ["maint", "dave"]);
    s.commitAs(s.dave, "dave's records", { [recordsOf("dave")]: sets("dave", "Between", "owner") + sets("dave", "Opened", "team") });
    names(s, ["maint", "erin"]);
    await bob.sync();
    assert.deepEqual(await heldWhenBobWrites(s, bob, ["Between", "Closed", "Free", "Opened"], "back again"), ["Between", "Closed"]);
  });

  it("where commits bear ordinary e-mail addresses, what a former maintainer opened stays closed only until Identity has the members' names", async t => {
    const s = scratchRepos("orbit-named-"), names = [], people = [["maint", "Mai Nt"], ["carol", "Carol Ro"], ["alice", "Alice Li"], ["bob", "Bob Bo"]].map(([id, label]) => ({ id, label }));
    t.after(s.cleanup);
    s.carol = s.clone("carol");
    for (const [dir, { id, label }] of [[s.maint, people[0]], [s.carol, people[1]]]) for (const [option, value] of [["user.name", label], ["user.email", `${id}@example.org`]]) s.git(dir, "config", option, value);
    s.commitAs(s.maint, "the team's files", { [SYNC]: syncFile(["maint", "carol"]), [ACCESS]: access(), ...Object.fromEntries(["Closed", "Opened"].map(name => [page(name), bodyOf()])), [recordsOf("alice")]: sets("alice", "Opened", "owner") });
    s.commitAs(s.carol, "carol's records", { [recordsOf("carol")]: sets("carol", "Closed", "owner") + sets("carol", "Opened", "team") });
    s.commitAs(s.maint, "handed on", { [SYNC]: syncFile(["maint"]) });
    const bob = await joined(s, "bob", { members: names });
    assert.deepEqual(await heldWhenBobWrites(s, bob, ["Closed", "Opened"], "without names"), ["Closed", "Opened"]);
    names.push(...people);
    assert.deepEqual(await heldWhenBobWrites(s, bob, ["Closed", "Opened"], "with names"), ["Closed"]);
    names.splice(0);
    bob.restart();
    assert.deepEqual(await heldWhenBobWrites(s, bob, ["Closed", "Opened"], "restarted"), ["Closed"], "the device remembers the names of the maintainers");
  });

  it("somebody who hands the role on and gets it back is judged line by line: as a maintainer in both terms, as a member in between", async t => {
    const first = sets("carol", "First", "owner"), between = sets("carol", "Between", "owner"), again = sets("carol", "Again", "owner"), s = carolsTeam(t, { carols: first }), bob = await joined(s);
    names(s, ["maint"]);
    s.commitAs(s.carol, "as a member", { [recordsOf("carol")]: first + between });
    names(s, ["maint", "carol"]);
    s.commitAs(s.carol, "as a maintainer again", { [recordsOf("carol")]: first + between + again });
    await bob.sync();
    const roles = () => [first, between, again].map(text => bob.config.wroteAsMaintainer("carol", signsIn(text)[0]));
    for (let turn = 0; turn < 100 && roles().includes(null); turn++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(roles(), [true, false, true]);
  });

  it("nothing changes in that while two versions of the list contradict each other and after a maintainer has settled it, and what somebody opened whom one of the two took on stays open when they leave", async t => {
    for (const [late, inCharge, held] of [[["carol"], ["carol", "maint"], ["Closed", "Locked"]], [["maint", "carol", "erin"], ["erin", "maint"], ["Closed"]]]) {
      const s = carolsTeam(t, {
        pages: { Closed: "alice", Opened: "alice", Locked: "alice" }, alices: sets("alice", "Opened", "owner") + sets("alice", "Locked", "owner"),
        carols: sets("carol", "Closed", "owner") + sets("carol", "Opened", "team"),
      }), all = ["Closed", "Locked", "Opened"], bob = await joined(s);
      s.erin = s.clone("erin");
      names(s, ["maint"]);
      s.write(s.carol, SYNC, syncFile(late));
      s.git(s.carol, "commit", "-qam", "written before carol heard of it");
      s.git(s.carol, "pull", "-q", "--no-rebase", "--no-edit", "-X", "ours", "origin", "collab");
      s.git(s.carol, "push", "-q", "origin", "collab");
      s.commitAs(s.erin, "erin's record", { [recordsOf("erin")]: sets("erin", "Locked", "team") });
      await bob.sync();
      assert.deepEqual([[...bob.config.trustedMaintainers()].sort(), await heldWhenBobWrites(s, bob, all, "contradicting")], [inCharge, held], late.join());
      names(s, ["maint"]);
      await bob.sync();
      assert.deepEqual([bob.config.trustedMaintainers(), await heldWhenBobWrites(s, bob, all, "settled")], [["maint"], held], late.join());
    }
  });

  it("while Git cannot say what they had written, a page that they had opened waits, and it is asked again at the next sync", async t => {
    const s = carolsTeam(t, { pages: { Opened: "alice" }, alices: sets("alice", "Opened", "owner"), carols: sets("carol", "Opened", "team") }), bob = await joined(s);
    names(s, ["maint"]);
    bob.faults.failing = args => args[0] === "ls-tree" && args.some(arg => arg.endsWith("tasks-db"));
    await bob.sync();
    assert.deepEqual(await heldWhenBobWrites(s, bob, ["Opened"], "unread"), ["Opened"]);
    bob.faults.failing = null;
    assert.deepEqual(await heldWhenBobWrites(s, bob, ["Opened"], "read"), []);
  });

  it("a device whose record of the maintainers was written before this rule learns it at the first sync, although no team file changed", async t => {
    const s = carolsTeam(t, { pages: { Closed: "alice" }, carols: sets("carol", "Closed", "owner") }), bob = await joined(s);
    names(s, ["maint"]);
    await bob.sync();
    const file = path.join(s.bob, STATE), stored = async () => {
      for (;;) {
        const state = JSON.parse(s.read(s.bob, STATE));
        if (state && isDeepStrictEqual(state, JSON.parse(JSON.stringify(bob.config.state)))) return state;
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    };
    const { maintainerChanges, ...older } = await stored();
    assert.deepEqual(maintainerChanges, [{ commit: s.git(s.maint, "rev-parse", "HEAD").trim(), roles: { carol: true } }]);
    for (const value of [undefined, "damaged", [{ commit: "x", roles: {} }]]) {
      fs.writeFileSync(file, JSON.stringify({ ...older, maintainerChanges: value }));
      bob.restart();
      assert.deepEqual(await heldWhenBobWrites(s, bob, ["Closed"], String(value)), ["Closed"]);
      assert.equal(bob.config.wroteAsMaintainer("carol", signsIn(s.read(s.carol, recordsOf("carol")))[0]), true);
      assert.deepEqual((await stored()).maintainerChanges, maintainerChanges);
    }
  });

  it("a clone whose history was cut off verifies the list of today and cannot tell who was on it before, so what somebody else had restricted stays closed", async t => {
    const s = carolsTeam(t, { pages: { Closed: "alice" }, carols: sets("carol", "Closed", "owner") }), folder = path.join(s.root, "cut"), [closed] = signsIn(s.read(s.carol, recordsOf("carol")));
    names(s, ["maint"]);
    s.git(s.root, "clone", "-q", "--depth", "1", pathToFileURL(s.remote).href, folder);
    for (const [option, value] of [["user.name", "bob"], ["user.email", "bob@users.noreply.github.com"], ["commit.gpgsign", "false"]]) s.git(folder, "config", option, value);
    const cut = device(s, "bob", { folder });
    cut.write(page("Closed"), bodyOf().replace("Text", "Text by bob"));
    await cut.sync();
    assert.deepEqual([cut.config.trustedMaintainers(), cut.config.wroteAsMaintainer("carol", closed), cut.config.wroteAsMaintainer("maint", "any line"), cut.held()], [["maint"], null, true, [page("Closed")]]);
    s.git(folder, "fetch", "-q", "--unshallow");
    cut.restart();
    await cut.sync();
    assert.deepEqual([cut.config.wroteAsMaintainer("carol", closed), cut.held()], [true, [page("Closed")]]);
  });

  it("a maintainer's own device asks again too when Git could not say what somebody had written", async t => {
    const s = carolsTeam(t, { pages: { Closed: "alice" }, carols: sets("carol", "Closed", "owner") }), maint = device(s, "maint"), [closed] = signsIn(s.read(s.carol, recordsOf("carol")));
    names(s, ["maint"]);
    maint.faults.failing = args => args[0] === "ls-tree" && args.some(arg => arg.endsWith("tasks-db"));
    await maint.sync();
    assert.equal(maint.config.wroteAsMaintainer("carol", closed), null);
    maint.faults.failing = null;
    maint.write(NOTE, "a change to share\n");
    await maint.sync();
    while (maint.config.wroteAsMaintainer("carol", closed) === null) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(maint.config.wroteAsMaintainer("carol", closed), true);
  });

  it("a team whose list never changed asks Git for nothing, and in a vault without maintainers nobody ever was one", async t => {
    const s = carolsTeam(t, { pages: { Closed: "alice" }, carols: sets("carol", "Closed", "owner") }), bob = await joined(s);
    s.commitAs(s.maint, "another setting", { [SYNC]: syncFile(["maint", "carol"], { dataview: { policy: "local" } }) });
    await bob.sync();
    assert.deepEqual(await heldWhenBobWrites(s, bob, ["Closed"], "now"), ["Closed"]);
    assert.deepEqual(bob.calls.filter(args => args[0] === "ls-tree" && args.some(arg => String(arg).endsWith("tasks-db"))), []);
    const alone = scratchRepos("orbit-no-team-"), solo = device(alone, "bob");
    t.after(alone.cleanup);
    solo.write(NOTE, "text\n");
    await solo.sync();
    assert.equal(solo.config.wroteAsMaintainer("bob", "a line"), false);
  });
});

describe("how the list of maintainers changed", () => {
  const version = (sha, maintainers, ...before) => ({ sha, maintainers, before });

  it("leaves a doubt about somebody whom only one of two joined histories names, unless they are a maintainer now", () => {
    let now = ["maint", "carol"];
    const terms = new MaintainerTerms({ git: () => null, maintainers: () => now });
    Object.assign(terms, { isRead: true, changes: [{ commit: "m", roles: { carol: null } }], lines: new Map([["carol", new Map([["a line", null]])]]) });
    assert.equal(terms.wrote("carol", "a line"), true);
    now = ["maint"];
    assert.equal(terms.wrote("carol", "a line"), null);
  });

  it("leaves a doubt about whoever once joined or left until their earlier lines have been read, also when they are a maintainer now", async () => {
    let answer = null;
    const terms = new MaintainerTerms({ git: () => ({ fields: () => new Promise(resolve => { answer = resolve; }) }), maintainers: () => ["maint", "carol"] });
    const roles = () => ["maint", "carol", "erin", "bob"].map(login => terms.wrote(login, "a line"));
    assert.deepEqual(roles(), [true, true, null, null], "the changes of the list are not known either");
    const read = terms.follow([{ commit: "c".repeat(40), roles: { carol: false, erin: true } }]);
    assert.deepEqual(roles(), [true, null, null, false]);
    answer([]);
    await read;
    assert.deepEqual(roles(), [true, true, null, false]);
  });

  it("names at each version only those whose role ended or began there, with the role they had until then", () => {
    assert.deepEqual(changesIn([version("a", ["maint", "carol"]), version("b", ["maint", "dave"], ["maint", "carol"]), version("c", ["maint", "dave"], ["maint", "dave"])]), [{ commit: "b", roles: { dave: false, carol: true } }]);
  });

  it("does not guess the role of somebody whom only one of two joined histories names", () => {
    assert.deepEqual(changesIn([version("m", ["maint", "dave"], ["maint", "carol"], ["maint", "dave"])]), [{ commit: "m", roles: { dave: null, carol: null } }]);
  });
});
