import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { createTeam } from "../../orbit-testkit/devices.mjs";
import { gitFailure } from "../../orbit-testkit/git.mjs";

const PAGES = ["team/a.md", "team/b.md", "team/c.md", "team/d.md"];
const ROUNDS = 7;
const page = (name, version) => `${name}, version ${version}\n${`${name} says ${version}. `.repeat(30)}\n`;
const pages = version => Object.fromEntries(PAGES.map(name => [name, page(name, version)]));
const goneIn = round => `team/gone-${round}.md`, newIn = round => `team/new-${round}.md`;
const START = { "README.md": "init\n", "mine.md": "mine\n", "open.md": page("open.md", 0), ...pages(0), ...Object.fromEntries(Array.from({ length: ROUNDS }, (_, round) => [goneIn(round), page("gone", round)])) };
const changeOf = round => ({ ...pages(round + 1), [goneIn(round)]: null, [newIn(round)]: page("new", round) });
const byName = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

function writeLikeGit(folder, change, whole, onDisk = text => text) {
  const names = Object.keys(change).sort(byName);
  const steps = [...names.filter(name => change[name] === null), ...names.filter(name => change[name] !== null)];
  for (const [index, name] of steps.entries()) {
    if (index > whole) return;
    const file = path.join(folder, ...name.split("/"));
    if (change[name] === null) { if (index < whole) fs.rmSync(file); continue; }
    const text = onDisk(change[name]);
    fs.rmSync(file, { force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, index < whole ? text : text.slice(0, Math.floor(text.length / 2)));
  }
}

const CUTS = {
  "Git fails at one file": {
    after: [0, 2, 5],
    pull: async (bob, change, whole, onDisk) => {
      bob.faults.clear();
      bob.faults.before("git merge", {}, () => writeLikeGit(bob.folder, change, whole, onDisk));
      bob.faults.fail("git merge", { code: () => gitFailure("error: unable to write file team/c.md\n", { code: 1 }) });
      return bob.sync("timer");
    },
  },
  "Git takes too long and is stopped": {
    after: [1, 4],
    pull: async (bob, change, whole, onDisk, team) => {
      bob.faults.clear();
      const merge = bob.faults.hold("git merge"), cycle = bob.engine.cycle("timer");
      await merge.reached;
      writeLikeGit(bob.folder, change, whole, onDisk);
      await team.clock.advance(125_000);
      merge.release();
      await team.clock.until(cycle);
      assert.equal(bob.status().state, "error");
    },
  },
  "Obsidian ends": {
    after: [0, 1, 3, 5, 6],
    pull: async (bob, change, whole, onDisk, team) => {
      bob.gate.cutWith(entry => { if (entry.op !== "git merge") return null; writeLikeGit(bob.folder, change, whole, onDisk); return "before"; });
      const ended = new Promise(resolve => bob.gate.program.endings.add(resolve));
      void bob.engine.cycle("timer");
      await team.clock.until(ended);
      bob.gate.cutWith(null);
      bob.restart();
    },
  },
};

const commitsBy = (team, login) => team.lab.git(team.lab.remote, "log", "--no-merges", `--author=${login}`, "--format=", "--name-only", "collab").split("\n").filter(Boolean);
const teamsText = (team, name) => team.lab.remoteText(name);
const clean = device => device.git("status", "--porcelain", "--untracked-files=all").trim();

function followsTeam(team, device, names, where) {
  assert.equal(device.status().state, "synced", `${where}: ${device.status().message} ${device.status().detail}`);
  assert.equal(device.head(), team.lab.tip(), where);
  for (const name of names) assert.equal(device.text(name)?.replace(/\r\n/g, "\n") ?? null, teamsText(team, name), `${where}: ${name}`);
  assert.equal(clean(device), "", where);
}

function closedFolders(t) {
  const closed = new Set();
  const open = () => { for (const folder of closed) fs.chmodSync(folder, 0o755); closed.clear(); };
  t.after(open);
  return { open, close: folder => { closed.add(folder); fs.chmodSync(folder, 0o555); } };
}

describe("a pull that is cut off while Git writes its files", () => {
  for (const [how, { pull, after }] of Object.entries(CUTS)) {
    it(`is finished by the next sync, and nothing of it goes out as the member's own edit (${how})`, async t => {
      const team = await createTeam(t, { devices: ["bob"], files: START }), bob = team.device("bob");
      await bob.sync();
      for (const round of after) {
        const change = changeOf(round);
        team.lab.push("maint", change);
        await pull(bob, change, round, undefined, team);
        await bob.sync("timer");
        followsTeam(team, bob, Object.keys(change), `cut after ${round} files`);
        assert.deepEqual(commitsBy(team, "bob"), []);
      }
    });
  }

  it("recognizes its files on a device where Git writes Windows line ends", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: START }), bob = team.device("bob");
    bob.git("config", "core.autocrlf", "true");
    await bob.sync();
    for (const round of [2, 5]) {
      const change = changeOf(round);
      team.lab.push("maint", change);
      await CUTS["Obsidian ends"].pull(bob, change, round, text => text.replace(/\n/g, "\r\n"), team);
      await bob.sync("manual");
      followsTeam(team, bob, Object.keys(change), `cut after ${round} files`);
      assert.deepEqual(commitsBy(team, "bob"), []);
    }
  });

  it("keeps what the member writes into its files before it is finished, together with the team's version", async t => {
    const team = await createTeam(t, { devices: ["maint", "bob"], files: START }), bob = team.device("bob");
    await team.run(["maint", "bob"]);
    const change = changeOf(0);
    team.lab.push("maint", change);
    await CUTS["Obsidian ends"].pull(bob, change, 3, undefined, team);
    bob.edit("team/a.md", text => `${text}bob adds to a page that is new already\n`);
    bob.edit("team/d.md", text => `${text}bob adds to a page that Git had not reached\n`);
    bob.edit("mine.md", text => `${text}bob's own page\n`);
    await team.converged();
    assert.equal(teamsText(team, "team/a.md"), `${change["team/a.md"]}bob adds to a page that is new already\n`);
    assert.equal(teamsText(team, "team/d.md"), `${change["team/d.md"]}bob adds to a page that Git had not reached\n`);
    assert.deepEqual([...new Set(commitsBy(team, "bob"))].sort(), ["mine.md", "team/a.md", "team/d.md"]);
    team.nothingLost();
  });

  for (const [where, edit] of Object.entries({ "at its beginning": text => `bob writes here\n${text}`, "at its end": text => `${text} bob writes here\n` })) {
    it(`gives the team its whole page back when the member has written into the half that Git left, and keeps their text beside it (${where})`, async t => {
      const team = await createTeam(t, { devices: ["maint", "bob"], files: START }), bob = team.device("bob");
      await team.run(["maint", "bob"]);
      const change = changeOf(0);
      team.lab.push("maint", change);
      await CUTS["Obsidian ends"].pull(bob, change, 3, undefined, team);
      const half = bob.text("team/c.md");
      bob.edit("team/c.md", edit);
      await bob.sync("startup");
      const [{ path: page_, copy }] = bob.status().setAside;
      assert.deepEqual([page_, bob.text(copy)], ["team/c.md", edit(half)]);
      await team.converged();
      assert.equal(teamsText(team, "team/c.md"), change["team/c.md"]);
      assert.equal(teamsText(team, copy), edit(half));
    });
  }

  it("is finished within seconds after the computer went down, although Git left its lock, and any other lock stays", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: START }), bob = team.device("bob");
    await bob.sync();
    const change = changeOf(0), lock = path.join(bob.folder, ".git/index.lock"), crash = async () => {
      bob.gate.cutWith(entry => { if (entry.op !== "git merge") return null; writeLikeGit(bob.folder, change, 3); return "inside"; });
      const ended = new Promise(resolve => bob.gate.program.endings.add(resolve));
      void bob.engine.cycle("timer");
      await team.clock.until(ended);
      bob.gate.cutWith(null);
      bob.restart();
    };
    team.lab.push("maint", change);
    await crash();
    for (const running of [true, null]) {
      bob.engine.git.running = async () => running;
      await bob.sync("startup");
      assert.deepEqual([bob.status().state, fs.existsSync(lock)], ["waiting", true], `a Git process may be at work: ${running}`);
    }
    bob.engine.git.running = async () => false;
    fs.utimesSync(lock, team.clock.now() / 1000 - 60, team.clock.now() / 1000 - 60);
    await bob.sync("startup");
    assert.deepEqual([bob.status().state, fs.existsSync(lock)], ["waiting", true], "a lock from before the pull is somebody else's");
    fs.utimesSync(lock, team.clock.now() / 1000, team.clock.now() / 1000);
    const from = team.clock.now();
    await bob.sync("startup");
    followsTeam(team, bob, Object.keys(change), "after the crash");
    assert.ok(team.clock.now() - from < 10_000);
    assert.deepEqual(commitsBy(team, "bob"), []);
  });

  it("is taken back when the member has committed by hand meanwhile, so only the member's own files are in their commits", async t => {
    const team = await createTeam(t, { devices: ["maint", "bob"], files: START }), bob = team.device("bob");
    await team.run(["maint", "bob"]);
    const change = changeOf(0);
    team.lab.push("maint", change);
    await CUTS["Obsidian ends"].pull(bob, change, 3, undefined, team);
    bob.edit("mine.md", text => `${text}by hand\n`);
    bob.git("commit", "-q", "-m", "by hand", "--", "mine.md");
    bob.edit("team/d.md", text => `${text}bob adds to a page that Git had not reached\n`);
    await team.converged();
    for (const name of Object.keys(change)) assert.equal(teamsText(team, name), name === "team/d.md" ? `${change[name]}bob adds to a page that Git had not reached\n` : change[name], name);
    assert.deepEqual([...new Set(commitsBy(team, "bob"))].sort(), ["mine.md", "team/d.md"]);
    assert.deepEqual(bob.status().setAside, []);
  });

  it("is not forgotten when Git fails at any command of the sync that finishes it", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: START }), bob = team.device("bob");
    await bob.sync();
    const change = changeOf(0);
    team.lab.push("maint", change);
    await CUTS["Obsidian ends"].pull(bob, change, 3, undefined, team);
    let tried = 0;
    for (; ; tried += 1) {
      let failed = false, index = 0;
      const limit = tried;
      bob.faults.clear();
      bob.faults.fail(op => op.startsWith("git ") && index++ === limit && (failed = true), { code: () => gitFailure("fatal: unable to create thread: Resource temporarily unavailable\n"), times: 1000 });
      await bob.sync("timer");
      assert.deepEqual(commitsBy(team, "bob"), [], `command ${limit} failed`);
      if (!failed) break;
      if (bob.head() === team.lab.tip()) { bob.git("update-ref", "refs/heads/collab", "collab@{1}"); bob.git("reset", "-q", "--hard"); await CUTS["Obsidian ends"].pull(bob, change, 3, undefined, team); }
    }
    assert.ok(tried > 8, `the sync that finishes a pull runs several Git commands: ${tried}`);
    followsTeam(team, bob, Object.keys(change), "at last");
  });

  it("checks all pulled settings again before it counts as finished", async t => {
    const checked = [];
    const SETTINGS = ".obsidian/app.json", files = { ...START, [SETTINGS]: "{}\n" };
    const team = await createTeam(t, { devices: ["bob"], files, hooks: { verifyObsidian: ({ changed }) => { checked.push([...changed].sort(byName)); } } });
    const bob = team.device("bob"), change = { ...changeOf(0), [SETTINGS]: "{\"a\":1}\n" };
    await bob.sync();
    team.lab.push("maint", change);
    await CUTS["Obsidian ends"].pull(bob, change, 3, undefined, team);
    assert.deepEqual(checked, []);
    await bob.sync("timer");
    assert.deepEqual(checked, [Object.keys(change).sort(byName)]);
  });

  it("renames a page whose name changed only in letter case, without a second copy or a conflict", async t => {
    const team = await createTeam(t, { devices: ["maint", "bob"], files: { ...START, "team/Plan.md": page("plan", 1) } }), bob = team.device("bob");
    if (!bob.disk.ignoresCase) { t.skip("this disk tells the two names apart"); return; }
    await bob.sync();
    const change = { "team/Plan.md": null, "team/plan.md": page("plan", 2) };
    const elsewhere = team.lab.clone("maint", "by-hand");
    team.lab.git(elsewhere, "mv", "team/Plan.md", "team/plan.md");
    fs.writeFileSync(path.join(elsewhere, "team/plan.md"), change["team/plan.md"]);
    team.lab.git(elsewhere, "commit", "-q", "-am", "rename"); team.lab.git(elsewhere, "push", "-q", "origin", "collab");
    for (const whole of [0, 1, 2]) {
      bob.git("reset", "-q", "--hard", "collab@{0}");
      await CUTS["Obsidian ends"].pull(bob, change, whole, undefined, team);
      await bob.sync("manual");
      followsTeam(team, bob, ["team/plan.md"], `cut after ${whole}`);
      assert.deepEqual(commitsBy(team, "bob"), []);
      assert.deepEqual(bob.paths().filter(name => /plan/i.test(name)), ["team/plan.md"]);
      bob.git("reset", "-q", "--hard", "HEAD~1");
    }
  });
});

describe("a change that waits for its owner while a pull lands", () => {
  const RULED = "team/a.md", OWN = "bob's sentence that the owner has not allowed yet\n";
  const guard = { rules: { "team/": { owners: ["maint"], editors: [] } }, admins: ["maint"], actor: "bob", key: "1" };
  const setup = async (t, more = () => ({})) => {
    const team = await createTeam(t, { devices: ["bob"], files: START, hooks: device => ({ access: () => guard, ...more(device) }) }), bob = team.device("bob");
    await bob.sync();
    bob.edit(RULED, text => `${OWN}${text}`);
    await bob.sync("change");
    assert.deepEqual(bob.status().heldAccess.map(item => item.path), [RULED]);
    return { team, bob };
  };
  const together = (team, bob) => {
    assert.equal(bob.head(), team.lab.tip());
    assert.equal(bob.text(RULED), `${OWN}${page(RULED, 1)}`, "the team's new version and the member's sentence");
    assert.equal(teamsText(team, RULED), page(RULED, 1));
    assert.deepEqual(bob.status().heldAccess.map(item => item.path), [RULED]);
  };

  for (const [how, code] of Object.entries({ "is reported as stopped": Object.assign(new Error("stopped"), { killed: true, code: null, signal: "SIGTERM" }), "is reported as failed": gitFailure("error: cannot run gc\n", { code: 1 }) })) {
    it(`takes in the team's version also when a pull that was complete ${how}`, async t => {
      const { team, bob } = await setup(t);
      team.lab.push("maint", pages(1));
      bob.faults.before("git merge", {}, entry => bob.git("merge", "-q", "--ff-only", entry.target.split(" ").at(-1)));
      bob.faults.fail("git merge", { code: () => code });
      await bob.sync("timer");
      await bob.sync("manual");
      together(team, bob);
    });
  }

  it("resumes a pull into a held move and leaves a different held page the team deleted on this device", async t => {
    const { team, bob } = await setup(t);
    const moved = "team/mine.md", change = { "team/b.md": page("team/b.md", 1) };
    bob.rename("mine.md", moved);
    await bob.sync("change");
    assert.ok(bob.status().heldAccess.some(item => item.path === moved && item.from === "mine.md"));
    team.lab.push("maint", { ...change, "mine.md": "mine\nteam addition\n", [RULED]: null });
    await CUTS["Obsidian ends"].pull(bob, change, 0, undefined, team);
    await bob.sync("startup");
    assert.equal(bob.text("team/b.md"), change["team/b.md"]);
    assert.equal(bob.text("mine.md"), null);
    assert.equal(bob.text(moved), teamsText(team, "mine.md"));
    assert.equal(bob.text(RULED), `${OWN}${page(RULED, 0)}`);
    assert.ok(bob.status().heldAccess.some(item => item.path === RULED && item.orphan));
    assert.ok(bob.status().heldAccess.some(item => item.path === moved && item.from === "mine.md"));
    assert.deepEqual(commitsBy(team, "bob"), []);
  });

  it("takes in the team's version, like a note that is open, whichever read of Git fails after the files have arrived", async t => {
    const OPEN = "open.md";
    let editor = null, typed = "", version = 1, failed = true;
    const { team, bob } = await setup(t, device => ({ editors: async list => (editor === null || !(await list()).includes(OPEN) ? null : {
      paths: [OPEN], composing: () => [], holdReload() {}, close() {},
      read: async () => ({ text: editor.text, seen: [], base: editor.base }),
      write: async (name, text) => { editor = { text, base: text }; device.write(name, text); return true; },
    }) }));
    for (let nth = 0; failed; nth += 1, version += 1) {
      let arrived = false, index = 0;
      failed = false;
      team.lab.push("maint", { ...pages(version), [OPEN]: `${page(OPEN, version)}${typed}` });
      editor = { text: `${bob.text(OPEN)}typed ${version}\n`, base: bob.text(OPEN) };
      typed += `typed ${version}\n`;
      bob.faults.clear();
      bob.faults.after("git merge", {}, () => { arrived = true; });
      bob.faults.fail(op => arrived && /^git (cat-file|ls-tree|hash-object)$/.test(op) && index++ === nth && (failed = true), { code: () => gitFailure("fatal: unable to create thread: Resource temporarily unavailable\n") });
      await bob.sync("timer");
      await bob.sync("manual");
      assert.equal(bob.text(RULED), `${OWN}${page(RULED, version)}`, `read ${nth} failed: the held note`);
      assert.equal(teamsText(team, OPEN), `${page(OPEN, version)}${typed}`, `read ${nth} failed: the open note`);
      assert.deepEqual(bob.paths().filter(name => name.includes("conflicts/")), [], `read ${nth} failed: no conflict`);
    }
    assert.ok(version > 4, "several reads follow the arrival of the files");
  });

  it("takes in the team's version also when Git fails right after the cut-off pull was finished", async t => {
    const { team, bob } = await setup(t);
    team.lab.push("maint", pages(1));
    bob.faults.before("git merge", {}, () => writeLikeGit(bob.folder, Object.fromEntries(Object.entries(pages(1)).slice(1)), 1));
    bob.faults.fail("git merge", { code: () => gitFailure("error: unable to write file team/c.md\n", { code: 1 }) });
    bob.faults.after("git update-ref", {}, () => bob.faults.fail("git ls-tree", { code: () => gitFailure("fatal: out of memory\n") }));
    await bob.sync("timer");
    await bob.sync("manual");
    together(team, bob);
  });
});

describe("a file that another program keeps open during a pull", () => {
  const LOCKED = { "office/plan.docx": "plan 1\n", "office/old.docx": "old 1\n", "office/list.md": "one\ntwo\nthree\n" };
  const setup = async (t, hooks = {}) => {
    const { open, close } = closedFolders(t);
    const team = await createTeam(t, { devices: ["maint", "bob"], files: { ...START, ...LOCKED }, hooks }), bob = team.device("bob");
    await team.run(["maint", "bob"]);
    const lock = (folder = "office") => close(path.join(bob.folder, folder));
    return { team, bob, lock, unlock: open, waiting: () => bob.status().skipped.map(item => item.path).sort() };
  };

  it("holds up neither the other files nor the member's own edits, is listed, and takes the team's newest version once it is free", async t => {
    const { team, bob, lock, unlock, waiting } = await setup(t);
    team.lab.push("maint", { ...pages(1), "office/plan.docx": "plan 2\n", "office/old.docx": null });
    lock();
    await bob.sync("timer");
    assert.equal(bob.status().state, "synced", bob.status().detail);
    for (const name of PAGES) assert.equal(bob.text(name), page(name, 1));
    bob.edit("mine.md", text => `${text}bob\n`);
    await bob.sync("change");
    assert.equal(teamsText(team, "mine.md"), "mine\nbob\n", "the member's edit goes out while the file is open");
    assert.deepEqual(waiting(), ["office/old.docx", "office/plan.docx"]);
    assert.match(bob.status().skipped[0].reason, /could not be saved here yet/);
    const commands = bob.disk.log.length;
    await bob.sync("timer");
    assert.equal(bob.disk.log.slice(commands).some(entry => entry.op === "git status"), false, "an open file does not make every check a full one");
    team.lab.push("maint", { "office/plan.docx": "plan 3\n" });
    await bob.sync("timer");
    await bob.sync("manual");
    assert.equal(bob.head(), team.lab.tip());
    assert.equal(bob.text("office/plan.docx"), "plan 1\n");
    unlock();
    await bob.sync("manual");
    assert.deepEqual([bob.text("office/plan.docx"), bob.text("office/old.docx")], ["plan 3\n", null]);
    assert.deepEqual(waiting(), []);
    await team.converged();
    assert.deepEqual([teamsText(team, "office/plan.docx"), teamsText(team, "office/old.docx")], ["plan 3\n", null]);
    assert.deepEqual(commitsBy(team, "bob"), ["mine.md"]);
  });

  it("still waits after a restart, and is never sent back in its old version", async t => {
    const { team, bob, lock, unlock, waiting } = await setup(t);
    team.lab.push("maint", { "office/plan.docx": "plan 2\n", "office/old.docx": null });
    lock();
    await bob.sync("timer");
    bob.restart();
    await bob.sync("startup");
    assert.deepEqual(waiting(), ["office/old.docx", "office/plan.docx"]);
    unlock();
    await team.converged();
    assert.deepEqual([teamsText(team, "office/plan.docx"), teamsText(team, "office/old.docx")], ["plan 2\n", null]);
    assert.deepEqual(commitsBy(team, "bob"), []);
  });

  it("keeps what the member saves into it from that program, together with the team's version", async t => {
    const { team, bob, lock, unlock } = await setup(t);
    team.lab.push("maint", { "office/list.md": "one by the team\ntwo\nthree\n", "office/old.docx": null });
    lock();
    await bob.sync("timer");
    assert.equal(bob.head(), team.lab.tip(), "the pull finishes before the other program saves");
    bob.edit("office/list.md", text => text.replace("three", "three by bob"));
    bob.edit("office/old.docx", () => "bob goes on with it\n");
    await bob.sync("manual");
    unlock();
    await team.converged();
    assert.equal(teamsText(team, "office/list.md"), "one by the team\ntwo\nthree by bob\n");
    assert.equal(teamsText(team, "office/old.docx"), "bob goes on with it\n");
    team.nothingLost();
  });

  it("is checked like every pulled setting when it arrives late", async t => {
    const checked = [];
    const BUILD = ".obsidian/plugins/demo/main.js";
    const { team, bob, lock, unlock } = await setup(t, { verifyObsidian: ({ changed, before }) => { checked.push(["checked", changed, before]); }, afterIntegrate: ({ changed, before }) => { checked.push(["applied", changed, before]); } });
    const first = team.lab.push("maint", { [BUILD]: "build 1\n" });
    await bob.sync("timer");
    team.lab.push("maint", { [BUILD]: "build 2\n" });
    lock(".obsidian/plugins/demo");
    await bob.sync("timer");
    assert.equal(bob.head(), team.lab.tip(), "the branch takes the new build while its file still waits");
    assert.equal(bob.text(BUILD), "build 1\n");
    unlock();
    checked.length = 0;
    await bob.sync("manual");
    assert.equal(bob.text(BUILD), "build 2\n");
    assert.deepEqual(checked, [["checked", [BUILD], first], ["applied", [BUILD], first]], "with the commit whose build this device ran until now");
  });
});

describe("a pull while somebody else works in the same repository", () => {
  it("stops when another branch is checked out at the last moment, and never calls the member's branch synced", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: START, settings: { branch: "collab" } }), bob = team.device("bob");
    await bob.sync();
    const tip = bob.head();
    team.lab.push("maint", pages(1));
    bob.faults.before("git merge", {}, () => bob.git("switch", "-q", "-c", "other"));
    await bob.sync("timer");
    assert.deepEqual([bob.status().state, bob.status().message], ["blocked", "The checked-out branch changed during sync"]);
    assert.equal(bob.git("rev-parse", "collab").trim(), tip);
    bob.git("switch", "-q", "collab");
    await bob.sync("manual");
    followsTeam(team, bob, PAGES, "back on the branch");
  });

  it("goes on by itself after a commit that somebody makes at the last moment", async t => {
    const team = await createTeam(t, { devices: ["maint", "bob"], files: START }), bob = team.device("bob");
    await team.run(["maint", "bob"]);
    team.lab.push("maint", pages(1));
    bob.faults.before("git merge", {}, () => { bob.edit("mine.md", text => `${text}by hand\n`); bob.git("commit", "-q", "-m", "by hand", "--", "mine.md"); });
    await bob.sync("timer");
    assert.equal(bob.status().state, "waiting", bob.status().detail);
    await team.converged();
    assert.equal(teamsText(team, "mine.md"), "mine\nby hand\n");
    assert.deepEqual(commitsBy(team, "bob"), ["mine.md"]);
  });
});

describe("a note that is open during a pull takes the team's change", () => {
  const SETTINGS = ".obsidian/app.json", NOTE = "team/a.md", OLD = "first\n\nlast\n";
  const busy = () => { throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); };

  for (const [when, { verifyObsidian, read = value => value, state }] of Object.entries({
    "also when the pulled settings cannot be checked": { verifyObsidian: busy, state: "error" },
    "also when the note cannot be read at the first try": { read: (value, count) => (count === 1 ? busy() : value), state: "synced" },
  })) {
    it(`${when}, and its old text never goes back to the team`, async t => {
      const opened = [], closed = [];
      let typed = OLD, reads = 0;
      const hooks = device => ({
        verifyObsidian,
        saveEditors: () => { if (device.text(NOTE) !== typed) device.write(NOTE, typed); },
        editors: async list => {
          if (!(await list()).includes(NOTE)) return null;
          opened.push(NOTE);
          return {
            paths: [NOTE], composing: () => [], holdReload() {}, close: () => closed.push(NOTE),
            read: async () => read({ text: typed, seen: [], base: OLD }, reads += 1),
            write: async (name, text) => { typed = text; device.write(name, text); return true; },
          };
        },
      });
      const team = await createTeam(t, { devices: ["bob"], files: { ...START, [NOTE]: OLD, [SETTINGS]: "{}\n" }, hooks }), bob = team.device("bob");
      await bob.sync();
      team.lab.push("maint", { [NOTE]: "first by the team\n\nlast\n", [SETTINGS]: "{\"a\":1}\n" });
      bob.faults.after("git merge", {}, () => { typed = "first\n\nlast by bob\n"; });
      await bob.sync("timer");
      assert.equal(bob.status().state, state, bob.status().detail);
      await bob.sync("manual");
      await bob.sync("manual");
      assert.equal(typed, "first by the team\n\nlast by bob\n");
      assert.equal(teamsText(team, NOTE), typed);
      assert.deepEqual(closed, opened, "every editor session ends");
    });
  }
});
