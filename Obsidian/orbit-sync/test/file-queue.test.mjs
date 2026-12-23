import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createTeam } from "../../orbit-testkit/devices.mjs";

const require = createRequire(import.meta.url);
const { execFile } = require("node:child_process");
const { createGit } = require("../src/git.js");
const { createLanding } = require("../src/landing.js");
const { rulesFor } = require("../src/protection.js");
const { parseProtection } = require("../../orbit-core/collab/team-rules.js");
const access = require("../../orbit-collab-core/access.js");
const { scratchRepos, engineFor } = require("./engine-helpers.cjs");

const NOTE = "notes/plan.md";
const signal = () => { let give; const given = new Promise(resolve => { give = resolve; }); return { give, given }; };

describe("a pull and Obsidian's own writes take turns", () => {
  async function pullInto(t, options = {}) {
    let landing = null;
    const asked = signal();
    const team = await createTeam(t, {
      devices: ["alice", "bob"], files: { "README.md": "init\n", [NOTE]: "- [ ] Task\n\nFirst draft\n", ...options.files }, hooks: options.hooks,
      land: (device, work) => { if (device.name !== "bob" || !landing) return work(); asked.give(); return landing.write(work); },
    });
    const [alice, bob] = team.devices, adapter = createAdapter(bob.disk, { clock: bob.time });
    await team.run(["alice", "bob"]);
    await team.clock.until(adapter.watch(() => {}));
    t.after(() => adapter.unwatch());
    landing = createLanding({ vault: { adapter } }, { clock: bob.time });
    alice.edit(NOTE, text => text.replace("First draft", "Approved by the team"));
    await alice.sync();
    const both = async () => {
      await team.settle();
      for (const device of team.devices) assert.equal(device.text(NOTE), "- [x] Task\n\nApproved by the team\n", device.name);
    };
    return { team, bob, adapter, asked, both, finish: text => text.replace("[ ]", "[x]") };
  }

  it("a task edit that has read the note when a pull arrives is written first, and both changes stay", async t => {
    const { team, bob, adapter, asked, both, finish } = await pullInto(t), writing = bob.faults.hold("writeFile", { path: NOTE });
    const edit = adapter.process(NOTE, finish);
    await writing.reached;
    const pull = bob.engine.cycle("manual");
    await team.clock.until(asked.given);
    writing.release();
    await team.clock.until(Promise.all([edit, pull]));
    await both();
  });

  it("an edit that begins while the pull lands waits for it and changes the pulled note", async t => {
    const { team, bob, adapter, both, finish } = await pullInto(t), landing = bob.faults.hold("rename", { path: NOTE }), read = [];
    const pull = bob.engine.cycle("manual");
    await team.clock.until(landing.reached);
    const edit = adapter.process(NOTE, text => { read.push(text); return finish(text); });
    await team.clock.advance(200);
    assert.deepEqual(read, []);
    landing.release();
    await team.clock.until(Promise.all([edit, pull]));
    assert.deepEqual(read, ["- [ ] Task\n\nApproved by the team\n"]);
    await both();
  });

  it("a device that keeps an appearance of its own is asked for it before the pull takes its turn, so the answer may read the vault and no note waits for it", async t => {
    const APPEARANCE = ".obsidian/appearance.json", TEAM = "{\"theme\":\"obsidian\",\"enabledCssSnippets\":[\"team\"]}\n";
    let own = null;
    const { team, bob, adapter } = await pullInto(t, {
      files: { [APPEARANCE]: "{\"theme\":\"obsidian\"}\n" },
      hooks: { keepsLocal: async path => path === APPEARANCE && await own?.read(path) !== undefined, settleConfig: ({ lent }) => (own && !lent.has(APPEARANCE) ? [{ path: APPEARANCE, reason: "kept on this device" }] : []) },
    });
    own = adapter;
    bob.write(APPEARANCE, "{\"theme\":\"moonstone\"}\n");
    await bob.sync();
    team.lab.push("alice", { [APPEARANCE]: TEAM });
    const began = team.clock.now(), pull = bob.engine.cycle("manual"), landing = bob.faults.hold("rename", { path: APPEARANCE });
    await team.clock.until(landing.reached);
    const opened = adapter.read(NOTE);
    landing.release();
    await team.clock.until(Promise.all([opened, pull]));
    assert.ok(team.clock.now() - began < 10000, `the pull and the note took ${team.clock.now() - began} ms`);
    assert.equal(bob.text(APPEARANCE), TEAM, "the team's version has taken the place of the one that this device brings back by itself");
  });
});

describe("Sync checks a file and replaces it in one turn, so a write that was ahead in the queue is never lost", () => {
  const RULES = { "team/": { owners: ["maint"], editors: [] } }, NEWEST = "written a moment before\n";
  const guard = { rules: access.parseAccess(JSON.stringify({ schema: 1, enforce: true, rules: RULES })).rules, admins: ["maint"], actor: "bob", key: "rules" };

  function deviceOf(t, hooks = {}) {
    const s = scratchRepos(), queue = { ahead: null };
    t.after(s.cleanup);
    const land = async work => { await queue.ahead?.(); return work(); };
    const git = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env, land });
    const bob = engineFor(s, s.bob, { git, hooks });
    const once = (when, act) => { queue.ahead = async () => { if (!await when()) return; queue.ahead = null; act(); }; };
    const kept = rel => {
      const root = path.join(s.bob, ".git/orbit-sync/kept");
      return fs.existsSync(root) ? fs.readdirSync(root).map(folder => s.read(path.join(root, folder), rel)).filter(text => text !== null) : [];
    };
    return { s, bob, once, kept, write: (rel, text) => () => s.write(s.bob, rel, text), used: () => assert.equal(queue.ahead, null, "the write came at the moment it was meant for") };
  }

  it("a file that is in the way of a pull: its copy holds the newest text", async t => {
    const { s, bob, once, write, used } = deviceOf(t), FILE = ".scratch/notes.txt";
    await bob.cycle("manual");
    s.write(s.bob, FILE, "bob's own\n");
    bob.touch(FILE);
    s.commitAs(s.maint, "a hidden folder by hand", { [FILE]: "the team's\n" });
    once(() => true, write(FILE, NEWEST));
    await bob.cycle("change");
    used();
    assert.equal(s.read(s.bob, FILE), "the team's\n");
    assert.deepEqual(bob.status().setAside.map(({ copy }) => s.read(s.bob, copy)), [NEWEST]);
  });

  it("a held change that is discarded: the kept copy holds the newest text", async t => {
    const { s, bob, once, kept, write, used } = deviceOf(t, { access: () => guard }), FILE = "team/rules.md";
    s.commitAs(s.maint, "rules", { [FILE]: "the rules\n" });
    await bob.cycle("manual");
    s.write(s.bob, FILE, "the rules, changed by bob\n");
    await bob.cycle("manual");
    assert.deepEqual(bob.status().heldAccess.map(item => item.path), [FILE]);
    once(() => true, write(FILE, NEWEST));
    await bob.discardHeld(FILE);
    used();
    assert.equal(s.read(s.bob, FILE), "the rules\n");
    assert.deepEqual(kept(FILE), [NEWEST]);
  });

  it("a held change that gives way to a pull: the kept copy holds the newest text", async t => {
    const { s, bob, once, kept, write, used } = deviceOf(t, { access: () => guard }), FILE = "team/rules.md";
    s.commitAs(s.maint, "rules", { [FILE]: "the rules\n" });
    await bob.cycle("manual");
    s.write(s.bob, FILE, "the rules, changed by bob\n");
    await bob.cycle("manual");
    once(() => true, write(FILE, NEWEST));
    await bob.keepHeldForPull([FILE]);
    used();
    assert.equal(s.read(s.bob, FILE), "the rules\n");
    assert.deepEqual(kept(FILE), [NEWEST]);
  });

  it("discarding several changes stops if an earlier file is saved while the last is being copied", async t => {
    const { s, bob, kept } = deviceOf(t, { access: () => guard }), a = "team/a.md", b = "team/b.md";
    s.commitAs(s.maint, "two notes", { [a]: "team a\n", [b]: "team b\n" });
    await bob.cycle("manual");
    s.write(s.bob, a, "my first draft\n");
    s.write(s.bob, b, "my second draft\n");
    await bob.cycle("manual");
    bob.fs = { ...fs.promises, async copyFile(from, ...args) {
      if (from === bob.workFile(b)) s.write(s.bob, a, NEWEST);
      return fs.promises.copyFile(from, ...args);
    } };
    await assert.rejects(bob.discardHeld([a, b]), /changed/);
    assert.equal(s.read(s.bob, a), NEWEST);
    assert.deepEqual(kept(a), ["my first draft\n"]);
    assert.equal(bob.status().heldTotal, 2);
  });

  for (const what of ["a creation", "a deletion", "a move"]) {
    it(`discard does not undo a later save to ${what}, even when a missing path comes back`, async t => {
      const { s, bob } = deviceOf(t, { access: () => guard }), a = "team/a.md", b = "team/b.md", to = "team/moved.md";
      s.commitAs(s.maint, "held files", { ...(what === "a creation" ? {} : { [a]: "team a\n" }), [b]: "team b\n" });
      await bob.cycle("manual");
      if (what === "a move") {
        bob.noteRenames([[a, to]]);
        fs.renameSync(bob.workFile(a), bob.workFile(to));
      } else if (what === "a deletion") fs.unlinkSync(bob.workFile(a));
      else s.write(s.bob, a, "my draft\n");
      s.write(s.bob, b, "another draft\n");
      await bob.cycle("manual");
      assert.equal(bob.heldEntry(a)?.action, what === "a creation" ? "create" : what === "a deletion" ? "delete" : "move");
      const beforeRemoval = fn => (file, ...args) => {
        if (what === "a creation" && file === bob.workFile(a)) s.write(s.bob, a, NEWEST);
        return fn(file, ...args);
      };
      bob.fs = { ...fs.promises, rename: beforeRemoval(fs.promises.rename), unlink: beforeRemoval(fs.promises.unlink),
        async copyFile(from, ...args) {
          if (what !== "a creation" && from === bob.workFile(b)) s.write(s.bob, a, NEWEST);
          return fs.promises.copyFile(from, ...args);
        },
      };
      await assert.rejects(bob.discardHeld([a, b]), /changed/);
      assert.equal(s.read(s.bob, a), NEWEST);
      assert.ok(bob.heldEntry(a));
      if (what === "a move") assert.equal(s.read(s.bob, to), "team a\n");
    });
  }

  it("a writer with the old file still open finishes its save into the kept copy, not a lost file", async t => {
    const { s, bob, kept } = deviceOf(t, { access: () => guard }), file = "team/a.md";
    s.commitAs(s.maint, "held file", { [file]: "team\n" });
    await bob.cycle("manual");
    s.write(s.bob, file, "draft\n");
    await bob.cycle("manual");
    const fd = fs.openSync(bob.workFile(file), "r+");
    try {
      await bob.discardHeld(file);
      fs.writeFileSync(fd, NEWEST);
    } finally { fs.closeSync(fd); }
    assert.equal(s.read(s.bob, file), "team\n");
    assert.deepEqual(kept(file), [NEWEST]);
  });

  it("an edit deleted at the last moment stays deleted until it is reviewed again", async t => {
    const { s, bob } = deviceOf(t, { access: () => guard }), file = "team/a.md";
    s.commitAs(s.maint, "held file", { [file]: "team\n" });
    await bob.cycle("manual");
    s.write(s.bob, file, "draft\n");
    await bob.cycle("manual");
    const checkout = bob.checkoutHead.bind(bob);
    bob.checkoutHead = (...args) => { fs.unlinkSync(bob.workFile(file)); return checkout(...args); };
    bob.fs = { ...fs.promises, async rename(from, to) {
      if (from === bob.workFile(file)) fs.unlinkSync(from);
      return fs.promises.rename(from, to);
    } };
    await assert.rejects(bob.discardHeld(file), /changed/);
    assert.equal(s.read(s.bob, file), null);
    assert.ok(bob.heldEntry(file));
  });

  it("an unreadable file is never mistaken for a held deletion", async t => {
    const { s, bob } = deviceOf(t, { access: () => guard }), file = "team/a.md";
    s.commitAs(s.maint, "held file", { [file]: "team\n" });
    await bob.cycle("manual");
    s.write(s.bob, file, NEWEST);
    await bob.cycle("manual");
    const fail = fn => async p => {
      if (p === bob.workFile(file)) throw Object.assign(new Error("busy"), { code: "EBUSY" });
      return fn(p);
    };
    bob.fs = { ...fs.promises, stat: fail(fs.promises.stat), lstat: fail(fs.promises.lstat) };
    await assert.rejects(bob.discardHeld(file), { code: "EBUSY" });
    assert.equal(s.read(s.bob, file), NEWEST);
    assert.ok(bob.heldEntry(file));
  });

  it("a save after the last check of a copy still wins when a held file gives way to a pull", async t => {
    const { s, bob } = deviceOf(t, { access: () => guard }), file = "team/a.md";
    s.commitAs(s.maint, "held file", { [file]: "team\n" });
    await bob.cycle("manual");
    s.write(s.bob, file, "draft\n");
    await bob.cycle("manual");
    const run = bob.git.run;
    bob.git.run = (args, ...rest) => {
      if (args[0] === "checkout" && args.includes(file)) s.write(s.bob, file, NEWEST);
      return run(args, ...rest);
    };
    bob.fs = { ...fs.promises, async rename(from, to) {
      if (from === bob.workFile(file)) s.write(s.bob, file, NEWEST);
      return fs.promises.rename(from, to);
    } };
    assert.deepEqual(await bob.keepHeldForPull([file]), []);
    assert.equal(s.read(s.bob, file), NEWEST);
    assert.ok(bob.heldEntry(file));
  });

  it("a held note that takes in the team's change: what was written before the merge is merged too", async t => {
    const { s, bob, once, write, used } = deviceOf(t, { access: () => guard }), FILE = "team/rules.md", text = (one, two, three) => [one, two, three].join("\n\n") + "\n";
    s.commitAs(s.maint, "rules", { [FILE]: text("one", "two", "three") });
    await bob.cycle("manual");
    s.write(s.bob, FILE, text("one by bob", "two", "three"));
    await bob.cycle("manual");
    s.commitAs(s.maint, "more rules", { [FILE]: text("one", "two", "three by maint") });
    once(() => s.git(s.bob, "show", `HEAD:${FILE}`).includes("maint"), write(FILE, text("one by bob", "two by bob", "three")));
    await bob.cycle("manual");
    used();
    await bob.cycle("manual");
    assert.equal(s.read(s.bob, FILE), text("one by bob", "two by bob", "three by maint"));
  });

  it("a build that changes while a rollback waits for its turn is not reverted, even in part", async t => {
    const { s, bob, once, used } = deviceOf(t);
    const files = ["manifest.json", "styles.css"].map(name => `.obsidian/plugins/example/${name}`);
    s.commitAs(s.maint, "approved build", Object.fromEntries(files.map(p => [p, "approved"])));
    await bob.cycle("manual");
    for (const p of files) s.write(s.bob, p, "old");
    const head = s.head(s.bob), blobs = await bob.hashFiles(files), restored = [];
    bob.hooks.filterCommit = () => ({ stage: [], revert: files, checkedReverts: [{ head, blobs }] });
    bob.hooks.afterRevert = paths => restored.push(...paths);
    once(() => true, () => s.write(s.bob, files[0], "new"));
    await bob.cycle("manual");
    used();
    assert.deepEqual(files.map(p => s.read(s.bob, p)), ["new", "old"]);
    assert.deepEqual(restored, []);
    assert.equal(bob.dirty, true);
  });

  it("a protected file that is put back: a newer version stays until it has been kept", async t => {
    const rules = rulesFor(parseProtection(JSON.stringify({ schema: 1, paths: ["AGENTS.md"], allow: [], topLevel: false })), "bob");
    const { s, bob, once, kept, write, used } = deviceOf(t, { protection: () => ({ rules }) }), FILE = "AGENTS.md";
    s.commitAs(s.maint, "rules", { [FILE]: "# Rules\n" });
    await bob.cycle("manual");
    s.write(s.bob, FILE, "# Rules of bob\n");
    once(() => kept(FILE).length > 0, write(FILE, NEWEST));
    await bob.cycle("manual");
    used();
    assert.equal(s.read(s.bob, FILE), NEWEST);
    await bob.cycle("manual");
    assert.equal(s.read(s.bob, FILE), "# Rules\n");
    assert.deepEqual(kept(FILE).sort(), ["# Rules of bob\n", NEWEST].sort());
  });

  it("deleted files that are restored: one that was written anew meanwhile keeps its text", async t => {
    const { s, bob, once, write, used } = deviceOf(t), files = Object.fromEntries(Array.from({ length: 130 }, (_, index) => [`many/${index}.md`, `${index}\n`]));
    s.commitAs(s.maint, "many", files);
    await bob.cycle("manual");
    fs.rmSync(path.join(s.bob, "many"), { recursive: true });
    await bob.cycle("manual");
    assert.equal(bob.status().heldDeletes.count, 130);
    once(() => true, write("many/7.md", NEWEST));
    await bob.restoreDeletions();
    used();
    assert.deepEqual([s.read(s.bob, "many/7.md"), s.read(s.bob, "many/8.md")], [NEWEST, "8\n"]);
  });

});

describe("a pull and renames with their link updates", () => {
  it("renames wait from before the pull until Obsidian has been told the pulled files, and a pull that fails lets them go on", async t => {
    const s = scratchRepos(), order = [];
    t.after(s.cleanup);
    const bob = engineFor(s, s.bob, { hooks: {
      holdRenames: async () => { order.push("renames wait"); return async paths => { order.push(`renames go on, told ${paths.join(", ") || "nothing"}`); }; },
      pulling: () => order.push("the pull lands"), pulled: detail => order.push(detail.failed ? "it failed" : "it landed"),
    } });
    await bob.cycle("manual");
    assert.deepEqual(order, [], "nothing to pull");
    s.commitAs(s.maint, "team", { "notes/a.md": "a, by the team\n" });
    await bob.cycle("manual");
    assert.deepEqual(order.splice(0), ["renames wait", "the pull lands", "it landed", "renames go on, told notes/a.md"]);
    s.commitAs(s.maint, "again", { "notes/a.md": "a, by the team again\n" });
    const run = bob.git.run;
    bob.git.run = (args, options) => (args[0] === "checkout-index" ? Promise.reject(Object.assign(new Error("Git timed out: git checkout-index"), { code: "TIMEOUT" })) : run(args, options));
    await bob.cycle("manual");
    assert.deepEqual(order.splice(0), ["renames wait", "the pull lands", "it failed", "renames go on, told nothing"]);
    bob.git.run = run;
    bob.hooks.holdRenames = async () => { throw new Error("no such queue"); };
    await bob.cycle("manual");
    assert.equal(s.read(s.bob, "notes/a.md"), "a, by the team again\n", "a hook that fails never stops a pull");
  });
});
