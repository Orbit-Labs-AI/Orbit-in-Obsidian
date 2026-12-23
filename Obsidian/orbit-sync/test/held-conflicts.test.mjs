import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";

import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { createTeam } from "../../orbit-testkit/devices.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { gitFailure } from "../../orbit-testkit/git.mjs";

const require = createRequire(import.meta.url);
const { parseAccess } = require("../../orbit-collab-core/access.js");
const { HeldConflicts } = require("../src/held-conflicts.js");
const { joinNote } = require("../src/note-merge.js");

const NOTE = "notes/plan.md", BASE = "one\n\ntwo\n", TEAM = "one by the team\n\ntwo\n", MINE = "one by bob\n\ntwo\n";

function deskOf(disk, { team = TEAM } = {}) {
  let serial = 0;
  const at = { team, published: [], aside: [], failing: "" }, { promises } = disk.fs;
  const fails = name => { if (at.failing === name) { at.failing = ""; throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); } };
  const desk = {
    fs: promises, clock: { now: () => 1_800_000_000_000 }, log() {}, changed() {},
    folder: async () => disk.at("held"),
    describe: async list => list.map(({ path: p, conflict }) => ({ item: desk.itemOf(p, conflict, 1), copy: null })),
    itemOf: (p, conflict, when) => ({ id: `00000000-0000-4000-8000-${String(++serial).padStart(12, "0")}`, path: p, at: when, copyPath: "", oursLogin: "", theirsLogin: "", ...conflict }),
    teamVersion: async () => { fails("Git"); return at.team === null ? null : Buffer.from(at.team); },
    sign: async item => { Object.assign(item, { oursLogin: "bob", theirsLogin: "maint" }); return false; },
    publish: async items => { fails("the store"); at.published.push(...items.map(({ item }) => item)); return items.map(({ item }) => `conflicts/${item.id}.json`); },
    keepVersion: async (folder, p, text) => { fails("the kept copy"); const file = disk.at(path.posix.join("git", folder, p)); await promises.mkdir(path.posix.dirname(file), { recursive: true }); await promises.writeFile(file, text); at.aside.push(text); },
    keptAside() {}, sortSoon() {},
  };
  return Object.assign(at, { desk });
}
const disputeOf = (base, ours, other) => ({ conflict: joinNote(NOTE, base, ours, other).conflicts[0], base, ours, other });
const listOf = items => items.map(({ path: p, ours, theirs, theirsLogin }) => [p, ours.trim(), theirs.trim(), theirsLogin]);

describe("a dispute between typing and another version of a note", () => {
  it("waits on this device: it goes to the team with the note, stays while the note is held, and ends when nothing is left to tell", async () => {
    for (const [name, { staging = [], skip = [], published }] of Object.entries({ "with the note": { staging: [NOTE], published: 1 }, "while the note is held": { skip: [NOTE], published: 0 } })) {
      const disk = createMemoryDisk({}), at = deskOf(disk), held = new HeldConflicts(at.desk);
      const [id] = await held.open(NOTE, [disputeOf(BASE, MINE, TEAM)]);
      assert.equal(held.waits(NOTE), true, "the note is not committed while its text is being replaced");
      await held.close([id], new Set([id]));
      assert.equal(held.waits(NOTE), true, "nor before it is known whose version it was");
      held.beginStep();
      await held.sort();
      assert.equal(held.waits(NOTE), false);
      assert.equal((await held.release(new Set(staging), new Set(skip))).files.length, published, name);
      assert.deepEqual(listOf(at.published), Array(published).fill([NOTE, "one by bob", "one by the team", "maint"]), name);
      assert.equal(held.count(NOTE), 1 - published, name);
      held.beginStep();
      await held.release(new Set(), new Set());
      assert.deepEqual([held.count(NOTE), at.published.length], [0, published], "the note is as the team has it: there is no dispute any more");
    }
  });

  it("is never dropped by a commit step that began before the note was changed", async () => {
    const at = deskOf(createMemoryDisk({})), held = new HeldConflicts(at.desk);
    held.beginStep();
    const [id] = await held.open(NOTE, [disputeOf(BASE, MINE, TEAM)]);
    await held.release(new Set(), new Set());
    await held.close([id], new Set([id]));
    await held.sort();
    await held.release(new Set(), new Set());
    assert.equal(held.count(NOTE), 1);
    held.beginStep();
    await held.release(new Set([NOTE]), new Set());
    assert.equal(at.published.length, 1);
  });

  it("goes along when the note is renamed, also after a restart, and puts the copy of a long version beside the new name", async () => {
    const at = deskOf(createMemoryDisk({})), first = new HeldConflicts(at.desk), long = "notes/plan (conflict maint 2026-12-14 1000).md";
    await first.keep([{ path: NOTE, conflict: disputeOf(BASE, MINE, TEAM).conflict }, { path: NOTE, conflict: { kind: "text", base: "", ours: "two by bob", theirs: "", theirsLogin: "maint", copyPath: long } }], 1);
    await first.follow(NOTE, "archive/plan 2027.md");
    const held = new HeldConflicts(at.desk);
    await held.load();
    assert.deepEqual([first, held].map(known => [known.count(NOTE), known.count("archive/plan 2027.md")]), [[0, 2], [0, 2]]);
    held.beginStep();
    await held.release(new Set(["archive/plan 2027.md"]), new Set());
    assert.deepEqual(at.published.map(({ path: p, copyPath }) => [p, /^archive\/plan 2027 \(conflict maint .+\)\.md$/.test(copyPath)]).sort(), [["archive/plan 2027.md", false], ["archive/plan 2027.md", true]]);
  });

  it("about one setting is renewed by the next version of it, also when the earlier record could not be deleted; other settings keep theirs", async () => {
    const at = deskOf(createMemoryDisk({})), { unlink } = at.desk.fs, SETTINGS = "Tools/settings.json";
    const meet = (held, key, base, theirs) => held.keep([{ path: SETTINGS, conflict: { kind: "json", pointer: [key], base, ours: "300", theirs } }], 1);
    const first = new HeldConflicts(at.desk);
    await meet(first, "height", "20", "30");
    await meet(first, "width", "200", "101");
    at.desk.fs.unlink = async () => { throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); };
    await meet(first, "width", "101", "102");
    at.desk.fs.unlink = unlink;
    const held = new HeldConflicts(at.desk);
    await held.load();
    assert.equal(held.count(SETTINGS), 3);
    for (let round = 0; round < 2; round++) await meet(held, "width", "102", "103");
    held.beginStep();
    await held.release(new Set([SETTINGS]), new Set());
    assert.deepEqual(at.published.map(({ pointer, base, ours, theirs }) => [...pointer, base, ours, theirs].join(" ")).sort(), ["height 20 300 30", "width 200 300 103"]);
  });

  it("with another program's version is no conflict of the team: that version is kept beside, each one once", async () => {
    const at = deskOf(createMemoryDisk({}), { team: null }), held = new HeldConflicts(at.desk), others = ["one by a program\n\ntwo\n", "one by an agent\n\ntwo\n"];
    const ids = await held.open(NOTE, [...others, others[0]].map(other => disputeOf(BASE, MINE, other)));
    await held.close(ids, new Set(ids));
    held.beginStep();
    await held.sort();
    await held.release(new Set([NOTE]), new Set());
    assert.deepEqual([at.aside, at.published, held.count(NOTE)], [others, [], 0]);
  });

  it("with the team's version is recognised in a numbered list as in a bullet list when another item has moved the numbers", async () => {
    for (const [kind, mark] of [["bullets", () => "- "], ["numbers", n => `${n + 1}. `]]) {
      const list = (...items) => items.map((item, n) => `${mark(n)}${item}\n`).join(""), team = list("开场", "周一交付初稿给客户"), other = list("预订会议室", "开场", "周一交付初稿给客户");
      const at = deskOf(createMemoryDisk({}), { team }), held = new HeldConflicts(at.desk), ids = await held.open(NOTE, [disputeOf(list("开场", "交付初稿给客户"), list("开场", "周五交付初稿给客户"), other)]);
      await held.close(ids, new Set(ids));
      held.beginStep();
      await held.sort();
      await held.release(new Set([NOTE]), new Set());
      assert.deepEqual([at.published.length, at.aside], [1, []], kind);
    }
  });

  it("is tried again when Git, the kept copy or the store fails once", async () => {
    for (const [failing, team] of [["Git", TEAM], ["the kept copy", null], ["the store", TEAM]]) {
      const at = deskOf(createMemoryDisk({}), { team }), held = new HeldConflicts(at.desk), ids = await held.open(NOTE, [disputeOf(BASE, MINE, TEAM)]);
      await held.close(ids, new Set(ids));
      at.failing = failing;
      for (let step = 0; step < 2; step++) { held.beginStep(); await held.sort(); await held.release(new Set([NOTE]), new Set()); }
      assert.deepEqual([at.published.length, at.aside], team ? [1, []] : [0, [TEAM]], failing);
    }
  });

  it("that begins while the older ones of the note are handed over stays on record", async () => {
    const at = deskOf(createMemoryDisk({})), held = new HeldConflicts(at.desk), { publish } = at.desk;
    await held.keep([{ path: NOTE, conflict: disputeOf(BASE, MINE, TEAM).conflict }], 1);
    at.desk.publish = async items => { await held.open(NOTE, [disputeOf(TEAM, MINE, "one by an agent\n\ntwo\n")]); return publish(items); };
    held.beginStep();
    await held.release(new Set([NOTE]), new Set());
    assert.deepEqual([at.published.length, held.count(NOTE), held.waits(NOTE)], [1, 1, true]);
  });

  it("whose record is damaged is set aside with everything that belongs to it, and the other disputes of the note go on", async () => {
    for (const when of ["before a restart", "before the note leaves"]) {
      const disk = createMemoryDisk({}), at = deskOf(disk), first = new HeldConflicts(at.desk), log = [];
      at.desk.log = (level, event, data) => { log.push([event, data?.file]); };
      const conflicts = [disputeOf(BASE, MINE, TEAM), disputeOf(BASE, "one\n\ntwo by bob\n", "one\n\ntwo by the team\n")].map(({ conflict }) => ({ path: NOTE, conflict }));
      await first.keep(conflicts, 1);
      const [damaged, whole] = (await first.load()).get(NOTE), held = when === "before a restart" ? new HeldConflicts(at.desk) : first;
      await disk.fs.promises.writeFile(disk.at(`held/${damaged}.copy`), TEAM);
      await disk.fs.promises.writeFile(disk.at(`held/${damaged}.json`), '{"path": "notes');
      held.beginStep();
      await held.sort();
      await held.release(new Set([NOTE]), new Set());
      assert.deepEqual([at.published.map(({ id }) => id), held.count(NOTE)], [[whole], 0], when);
      assert.deepEqual(log.filter(([event]) => event === "sync.record-set-aside"), [["sync.record-set-aside", `.git/orbit-sync/held-conflicts/${damaged}.json`]], when);
      assert.deepEqual((await disk.fs.promises.readdir(disk.at("held"))).map(name => name.replace(/-\d{4}-\d\d-.*$/, "")).sort(), [`${damaged}.copy`, `${damaged}.json.unreadable`], when);
    }
  });

  it("that cannot be recorded in full leaves nothing behind that would keep the note from the team", async () => {
    const disk = createMemoryDisk({}), at = deskOf(disk), held = new HeldConflicts(at.desk), disputes = [disputeOf(BASE, MINE, TEAM), disputeOf(BASE, MINE, "one by an agent\n\ntwo\n")];
    disk.faults.fail("rename", { nth: 3, code: "ENOSPC" });
    await assert.rejects(held.open(NOTE, disputes), { code: "ENOSPC" });
    disk.faults.assertUsed();
    assert.deepEqual([held.waits(NOTE), held.count(NOTE)], [false, 0]);
    assert.deepEqual(await disk.fs.promises.readdir(disk.at("held")).then(names => names.filter(name => name.endsWith(".json"))), []);
  });

  it("is known again after a restart, and the same dispute is not recorded twice", async () => {
    const disk = createMemoryDisk({}), at = deskOf(disk), first = new HeldConflicts(at.desk), dispute = disputeOf(BASE, MINE, TEAM), ids = await first.open(NOTE, [dispute]);
    await first.close(ids, new Set(ids));
    const held = new HeldConflicts(at.desk);
    assert.equal(held.waits(NOTE), true, "nothing of a note is committed before the records are read");
    await held.keep([{ path: NOTE, conflict: dispute.conflict }], 1);
    held.beginStep();
    await held.sort();
    await held.release(new Set([NOTE]), new Set());
    assert.equal(at.published.length, 1);
  });

  it("two places in the same words stay two disputes", async () => {
    const at = deskOf(createMemoryDisk({})), held = new HeldConflicts(at.desk), base = "# a\n\nopen\n\n# b\n\nopen\n", { conflicts } = joinNote(NOTE, base, base.replaceAll("open", "yes"), base.replaceAll("open", "no"));
    assert.equal(conflicts.length, 2);
    for (let i = 0; i < 2; i++) await held.keep(conflicts.map(conflict => ({ path: NOTE, conflict })), 1);
    assert.equal(held.count(NOTE), 2);
  });

  it("survives the end of the program at every write: the other version is in the record, in the kept copy or still in the note", async () => {
    const other = "one by a program\n\ntwo\n";
    await everyCrash({
      files: { [NOTE]: other },
      run: async ({ disk }) => {
        const at = deskOf(disk, { team: null }), held = new HeldConflicts(at.desk), ids = await held.open(NOTE, [disputeOf(BASE, MINE, other)]);
        await disk.fs.promises.writeFile(disk.at(NOTE), MINE);
        await held.close(ids, new Set(ids));
        held.beginStep();
        await held.sort();
      },
      check: async ({ disk }) => {
        const at = deskOf(disk, { team: null }), held = new HeldConflicts(at.desk);
        held.beginStep();
        await held.sort();
        await held.release(new Set([NOTE]), new Set());
        const files = disk.tree("");
        assert.ok(Object.entries(files).some(([name, text]) => text === other && (name === NOTE || name.startsWith("git/"))), JSON.stringify(files));
      },
    });
  });
});

describe("the conflict of a change that waits on this device", () => {
  const PLAN = "plans/plan.md", RECORD = /\/conflicts\/[^/]+\.json$/, page = day => `# Plan\n\nThe review is on ${day}.\n`;
  const rulesFor = editors => parseAccess(JSON.stringify({ schema: 1, enforce: true, rules: { "plans/": { owners: ["maint"], editors } } })).rules;

  async function waits(t) {
    const guard = { rules: rulesFor([]), admins: ["maint"], actor: "bob", key: "closed" }, protection = { rules: null }, asked = { moves: () => null };
    const hooks = ({ name }) => (name === "bob" ? { access: () => guard, accessContext: () => ({ members: [{ id: "maint" }, { id: "bob" }], key: "members" }), protection: () => protection, moves: () => asked.moves() } : {});
    const team = await createTeam(t, { devices: ["maint", "bob"], files: { "README.md": "init\n", [PLAN]: page("a day to be agreed") }, hooks }), [maint, bob] = team.devices;
    await team.run(["maint", "bob"]);
    bob.write(PLAN, page("Monday"));
    await bob.sync();
    maint.write(PLAN, page("Friday"));
    await team.run(["maint", "bob", "bob"]);
    const records = () => team.lab.remotePaths().filter(name => RECORD.test(name)).map(name => JSON.parse(team.lab.remoteText(name)));
    assert.deepEqual([bob.text(PLAN), team.lab.remoteText(PLAN), bob.engine.heldConflicts.count(PLAN), records().length], [page("Monday"), page("Friday"), 1, 0]);
    return { team, maint, bob, records, protection, asked, allow: () => Object.assign(guard, { rules: rulesFor(["bob"]), key: "open" }) };
  }

  for (const [what, disturb] of Object.entries({
    "another program has the note open": ({ bob }) => { bob.faults.fail("open", { path: PLAN, code: "EBUSY" }); return () => bob.faults.assertUsed(); },
    "it is not known who may change protected pages": ({ protection }) => {
      Object.assign(protection, { rules: { paths: ["plans/"] }, hold: true, reason: "waits" });
      return () => { protection.rules = null; };
    },
  })) {
    it(`stays on record in a sync in which ${what}, and goes to the team together with the note`, async t => {
      const at = await waits(t), { team, bob, records, allow } = at, over = disturb(at);
      await bob.sync();
      assert.deepEqual(bob.status().skipped.map(item => item.path), [PLAN]);
      over();
      for (let sync = 0; sync < 2; sync++) await bob.sync();
      assert.deepEqual(bob.status().heldAccess.map(item => [item.path, item.conflicts]), [[PLAN, 1]]);
      allow();
      for (let sync = 0; sync < 2; sync++) await bob.sync();
      assert.deepEqual([team.lab.remoteText(PLAN), records().map(({ path: p, theirs }) => [p, /Friday/.test(theirs)])], [page("Monday"), [[PLAN, true]]]);
    });
  }

  for (const [what, disturb] of Object.entries({
    "the disk refuses the record": ({ bob }) => { bob.faults.fail("writeFile", { path: RECORD, code: "ENOSPC" }); return () => bob.faults.assertUsed(); },
    "another program opens the note just before Git reads it": ({ bob }) => {
      bob.faults.fail("git update-index", { code: () => gitFailure(`error: open("${PLAN}"): Permission denied\n`) });
      bob.faults.fail("open", { path: PLAN, nth: 2, code: "EBUSY" });
      return () => bob.faults.assertUsed();
    },
    "a device that has just been started cannot find out who may change the note": ({ bob, asked }) => {
      let answers = 0;
      bob.restart();
      asked.moves = () => { answers += 1; if (answers === 1) throw new Error("Git timed out"); return null; };
      return () => assert.ok(answers > 1);
    },
  })) {
    it(`goes to the team together with the note also when at first ${what}`, async t => {
      const at = await waits(t), { team, bob, records } = at;
      at.allow();
      const over = disturb(at), sent = [];
      for (let sync = 0; sync < 3; sync++) {
        await bob.sync();
        sent.push([team.lab.remoteText(PLAN) === page("Monday"), records().length]);
      }
      assert.deepEqual(sent, [[false, 0], [true, 1], [true, 1]], "the team never gets the one without the other");
      over();
      assert.deepEqual([bob.engine.heldConflicts.count(PLAN), bob.status().heldAccess], [0, []]);
    });
  }

  const NEW = "plans/plan 2027.md", renames = async ({ maint }) => { maint.rename(PLAN, NEW); maint.engine.noteRenames([[PLAN, NEW]]); await maint.sync(); };
  for (const [when, fits] of [
    ["before the record has the new name", entry => entry.op === "rename" && /\/held-conflicts\/[^/]+\.json$/.test(entry.to)],
    ["before the change is under the new name", entry => ["link", "rename"].includes(entry.op) && entry.to === NEW],
    ["before the change has left the old name", entry => entry.op === "rename" && entry.path === PLAN],
    ["before the pull is done", entry => entry.op === "git update-ref"],
  ]) for (const stage of ["before", "after"]) {
    it(`goes along when the owner renames the note, also when Obsidian ends in the pull ${stage === "after" ? when.replace("before", "just after") : when}`, async t => {
      const at = await waits(t), { team, bob, records } = at;
      await renames(at);
      let reached = false;
      bob.gate.cutWith(entry => { if (reached || !fits(entry)) return null; reached = true; return stage; });
      const ended = new Promise(resolve => bob.gate.program.endings.add(resolve));
      void bob.engine.cycle("timer").catch(() => {});
      await team.clock.until(ended);
      bob.gate.cutWith(null);
      bob.restart();
      for (const reason of ["startup", "manual"]) { await bob.sync(reason); await team.clock.advance(65_000); }
      assert.deepEqual([bob.text(PLAN), bob.text(NEW), team.lab.remoteText(PLAN), team.lab.remoteText(NEW)], [null, page("Monday"), null, page("Friday")]);
      assert.deepEqual(bob.status().heldAccess.map(item => [item.path, item.conflicts]), [[NEW, 1]]);
      at.allow();
      for (let sync = 0; sync < 2; sync++) await bob.sync();
      assert.deepEqual([team.lab.remoteText(NEW), records().map(({ path: p, theirs }) => [p, /Friday/.test(theirs)])], [page("Monday"), [[NEW, true]]]);
    });
  }

  it("stays with the change under the old name when the change cannot follow the renamed note, and goes with neither", async t => {
    const at = await waits(t), { bob, team } = at;
    await renames(at);
    bob.faults.fail("rename", { path: NEW, times: 1000, code: "EBUSY" });
    for (let sync = 0; sync < 3; sync++) await bob.sync();
    bob.faults.clear();
    await bob.sync();
    const waiting = bob.disk.paths(".git/orbit-sync/held-conflicts").map(name => JSON.parse(bob.text(name))).map(item => [item.path, item.kind]).sort();
    assert.deepEqual([PLAN, NEW].map(p => [bob.text(p), team.lab.remoteText(p)]), [[page("Monday"), null], [page("Friday"), page("Friday")]]);
    assert.deepEqual(waiting, [[PLAN, "deleted"], [PLAN, "text"]], "the dispute, and that the team no longer has the old name");
  });

  it("waits with every record while the disk refuses them, also when the team goes on and Obsidian starts again; other notes go out meanwhile", async t => {
    const at = await waits(t), { team, maint, bob, records } = at;
    at.allow();
    bob.faults.fail("writeFile", { path: RECORD, times: 1000, code: "EPERM" });
    bob.write("other.md", "Another note.\n");
    await bob.sync();
    maint.write(PLAN, page("Sunday"));
    await team.run(["maint", "bob", "bob"]);
    bob.restart();
    await bob.sync("startup");
    assert.deepEqual([bob.text(PLAN), team.lab.remoteText(PLAN), team.lab.remoteText("other.md"), bob.engine.heldConflicts.count(PLAN), records().length], [page("Monday"), page("Sunday"), "Another note.\n", 2, 0]);
    bob.faults.clear();
    for (let sync = 0; sync < 2; sync++) await bob.sync();
    assert.deepEqual([team.lab.remoteText(PLAN), records().map(({ theirs }) => /Friday|Sunday/.exec(theirs)?.[0]).sort(), bob.engine.heldConflicts.count(PLAN)], [page("Monday"), ["Friday", "Sunday"], 0]);
  });
});
