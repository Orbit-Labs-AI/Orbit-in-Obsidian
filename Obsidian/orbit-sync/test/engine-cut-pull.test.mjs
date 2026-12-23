import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { createTeam } from "../../orbit-testkit/devices.mjs";
import { gitFailure } from "../../orbit-testkit/git.mjs";
import { joinNote } from "../src/note-merge.js";

const RECORD = ".git/orbit-sync/pull.json", LOCK = ".git/index.lock", PENDING = ".git/orbit-sync/held-merges.json";
const PAGES = ["team/a.md", "team/b.md", "team/c.md", "team/d.md"];
const page = (name, version) => `${name}, version ${version}\n${`${name} says ${version}. `.repeat(30)}\n`;
const pages = version => Object.fromEntries(PAGES.map(name => [name, page(name, version)]));
const START = { "README.md": "init\n", "mine.md": "mine\n", "open.md": page("open.md", 0), "team/gone.md": page("gone", 0), ...pages(0) };
const changeOf = (team, version) => ({ ...pages(version), "team/gone.md": team.lab.remoteText("team/gone.md") === null ? page("gone", version) : null, [`team/new-${version}.md`]: page("new", version) });
const byName = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const busy = () => { throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); };

const onto = (op, target) => entry => entry.op === op && (entry.to ?? entry.path) === target;
const MOMENTS = {
  "before it holds Git's lock": [onto("link", LOCK), "before"],
  "while Git prepares the files": [entry => entry.op === "git checkout-index", "before"],
  "before its record is there": [onto("rename", RECORD), "before"],
  "before the first file": [onto("rename", RECORD), "after"],
  "with one file taken away": [onto("link", "team/b.md"), "before"],
  "between two files": [onto("link", "team/b.md"), "after"],
  "with all files in place": [onto("rename", ".git/index"), "before"],
  "with the index in place": [entry => entry.op === "git update-ref", "before"],
  "with the branch in place": [entry => entry.op === "git update-ref", "after"],
  "with nothing left but its record": [onto("unlink", RECORD), "before"],
};
const LANDING = Object.keys(MOMENTS).slice(3, 8);

async function cutOff(team, device, moment, reason = "timer") {
  const [fits, stage] = MOMENTS[moment] ?? moment;
  let reached = false;
  device.gate.cutWith(entry => { if (reached || !fits(entry)) return null; reached = true; return stage; });
  const ended = new Promise(resolve => device.gate.program.endings.add(resolve));
  void device.engine.cycle(reason);
  await team.clock.until(ended);
  device.gate.cutWith(null);
  device.restart();
}

const commitsBy = (team, login) => team.lab.git(team.lab.remote, "log", "--no-merges", `--author=${login}`, "--format=", "--name-only", "collab").split("\n").filter(Boolean);
const teamsText = (team, name) => team.lab.remoteText(name);
const clean = device => device.git("status", "--porcelain", "--untracked-files=all").trim();
const recordOf = device => JSON.parse(device.text(RECORD));
const nothingLeft = device => assert.deepEqual([RECORD, `${RECORD}.copy`, PENDING, `${PENDING}.copy`, LOCK, ".git/orbit-sync/landing", ".git/orbit-sync/index-lock"].filter(name => device.disk.exists(name)), []);

function followsTeam(team, device, names, where) {
  assert.equal(device.status().state, "synced", `${where}: ${device.status().message} ${device.status().detail}`);
  assert.equal(device.head(), team.lab.tip(), where);
  for (const name of names) assert.equal(device.text(name)?.replace(/\r\n/g, "\n") ?? null, teamsText(team, name), `${where}: ${name}`);
  assert.equal(clean(device), "", where);
  nothingLeft(device);
}

function closedFolders(t) {
  const closed = new Set();
  const open = () => { for (const folder of closed) fs.chmodSync(folder, 0o755); closed.clear(); };
  t.after(open);
  return { open, close: folder => { closed.add(folder); fs.chmodSync(folder, 0o555); } };
}

function readFrom(device, op, fits) {
  const read = new Set(), inode = name => fs.lstatSync(path.join(device.folder, name), { throwIfNoEntry: false })?.ino;
  const inside = name => (fs.lstatSync(path.join(device.folder, name), { throwIfNoEntry: false })?.isDirectory() ? device.disk.paths(name) : [name]);
  let reads = true;
  device.faults.after(op, { times: Infinity }, ({ to }) => { if (reads && fits.test(to)) read.add(inode(to)); });
  for (const refused of ["unlink", "rename", "rm"]) device.faults.before(refused, { times: Infinity }, entry => { if (read.size && inside(entry.path).some(name => read.has(inode(name)))) busy(); });
  return () => { reads = false; read.clear(); };
}

async function alone(t, { files = START, ...options } = {}) {
  const team = await createTeam(t, { devices: ["bob"], files, ...options }), bob = team.device("bob");
  await bob.sync();
  return { team, bob };
}
async function together(t, options = {}) {
  const team = await createTeam(t, { devices: ["maint", "bob"], files: START, ...options }), bob = team.device("bob");
  await team.run(["maint", "bob"]);
  return { team, bob };
}

describe("a pull that is cut off", () => {
  for (const half of [0, 1]) {
    it(`is finished by the next sync wherever Obsidian ends, and nothing of it goes out as the member's own edit (${half ? "later" : "early"} moments)`, async t => {
      const { team, bob } = await alone(t);
      for (const [index, moment] of Object.keys(MOMENTS).entries()) {
        if (index % 2 !== half) continue;
        const change = changeOf(team, index + 1), old = Object.fromEntries(Object.keys(change).map(name => [name, bob.text(name)]));
        team.lab.push("maint", change);
        await cutOff(team, bob, moment);
        for (const name of Object.keys(change)) assert.ok([old[name], change[name], null].includes(bob.text(name)), `${moment}: ${name} is half a page`);
        await bob.sync("startup");
        followsTeam(team, bob, Object.keys(change), moment);
        assert.deepEqual(commitsBy(team, "bob"), [], moment);
      }
    });
  }

  for (const moment of LANDING) {
    it(`keeps what the member writes into its files before it is finished, together with the team's version (${moment})`, async t => {
      const { team, bob } = await together(t), change = changeOf(team, 1);
      team.lab.push("maint", change);
      await cutOff(team, bob, moment);
      for (const name of ["team/a.md", "team/d.md", "mine.md"]) bob.edit(name, text => `${text}bob adds to ${name}\n`);
      await team.converged();
      for (const name of ["team/a.md", "team/d.md"]) assert.equal(teamsText(team, name), `${change[name]}bob adds to ${name}\n`);
      assert.deepEqual([...new Set(commitsBy(team, "bob"))].sort(), ["mine.md", "team/a.md", "team/d.md"]);
      assert.deepEqual(bob.paths().filter(name => /conflict/.test(name)), []);
      team.nothingLost();
      nothingLeft(bob);
    });
  }

  for (const [what, stops] of [["Windows refuses to replace Git's index", async (team, bob) => { bob.faults.fail("rename", { path: ".git/index", code: "EPERM", times: 4 }); assert.equal((await bob.sync("timer")).state, "error"); }], ["Obsidian ends", (team, bob) => cutOff(team, bob, "with all files in place")]]) {
    it(`keeps what the member deletes from its pages after they have arrived, when ${what} before the last step`, async t => {
      const text = "# Plan\n\n- one\n- two\n", grown = `${text}- three, by the colleague\n- four, by the colleague\n`, names = ["team/a.md", "team/b.md", "team/c.md"];
      const { team, bob } = await together(t, { files: { ...START, ...Object.fromEntries(names.map(name => [name, text])) } });
      team.lab.push("maint", Object.fromEntries([...names, "team/new.md"].map(name => [name, grown])));
      await stops(team, bob);
      const own = { "team/a.md": grown.replace("- four, by the colleague\n", ""), "team/b.md": "# Plan\n", "team/c.md": grown, "team/new.md": "# Plan\n\n- one\n" };
      for (const [name, wanted] of Object.entries(own)) { assert.equal(bob.text(name), grown, "the page has arrived"); bob.write(name, wanted); }
      await team.clock.advance(65_000);
      await team.converged();
      for (const [name, wanted] of Object.entries(own)) assert.deepEqual([bob.text(name), teamsText(team, name)], [wanted, wanted], name);
      assert.deepEqual(bob.paths().filter(name => /conflict/.test(name)), []);
      nothingLeft(bob);
    });
  }

  it("keeps what the member deletes from a page that has arrived also when the team changes or deletes that page before the pull is finished", async t => {
    const text = "# Plan\n\n- one\n- two\n", grown = `${text}- three, by the colleague\n- four, by the colleague\n`, names = ["team/a.md", "team/b.md"];
    const { team, bob } = await alone(t, { files: { ...START, ...Object.fromEntries(names.map(name => [name, text])) } });
    team.lab.push("maint", Object.fromEntries(names.map(name => [name, grown])));
    await cutOff(team, bob, "with all files in place");
    bob.write("team/a.md", grown.replace("- four, by the colleague\n", ""));
    bob.write("team/b.md", "# Plan\n\n- one\n");
    team.lab.push("maint", { "team/a.md": grown.replace("- one\n", "- one, today\n"), "team/b.md": null });
    await team.converged();
    const wanted = { "team/a.md": "# Plan\n\n- one, today\n- two\n- three, by the colleague\n", "team/b.md": "# Plan\n\n- one\n" };
    for (const [name, page] of Object.entries(wanted)) assert.deepEqual([bob.text(name), teamsText(team, name)], [page, page], name);
    nothingLeft(bob);
  });

  it("gives a page the team's version when it holds its old version again, as after a discard in a Git panel", async t => {
    const { team, bob } = await alone(t), change = changeOf(team, 1), old = bob.text("team/a.md");
    team.lab.push("maint", change);
    await cutOff(team, bob, "with all files in place");
    bob.write("team/a.md", old);
    await bob.sync("startup");
    followsTeam(team, bob, Object.keys(change), "discarded");
    assert.deepEqual(commitsBy(team, "bob"), []);
  });

  it("never leaves half a page behind, so a line written into it afterwards costs the team none of its sections", async t => {
    const list = "任务清单：\n- [ ] 列出本周进展和待办\n- [ ] 确认分工和负责人\n- [ ] 发给团队\n", NOTE = "office/计划.md";
    const base = `# 会议纪要\n## 一组\n${list}## 二组\n原来内容\n${list}`, goal = base.replace("原来内容", "团队刚刚批准的内容");
    const { team, bob } = await alone(t, { files: { ...START, [NOTE]: base } });
    for (const moment of ["with one file taken away", "between two files"]) {
      const text = moment === "between two files" ? goal : base;
      team.lab.push("maint", { "team/b.md": `${moment}\n`, [NOTE]: text === goal ? goal : base.replace("原来内容", "先改一次") });
      await cutOff(team, bob, moment);
      bob.edit(NOTE, now => `${now}我加了一句（${moment}）\n`);
      await bob.sync("startup");
      await bob.sync();
      assert.ok(teamsText(team, NOTE).includes("## 二组\n"), teamsText(team, NOTE));
      assert.ok(teamsText(team, NOTE).endsWith(`我加了一句（${moment}）\n`), teamsText(team, NOTE));
    }
  });

  it("recognizes its files on a device where Git writes Windows line ends", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: START }), bob = team.device("bob");
    bob.git("config", "core.autocrlf", "true");
    await bob.sync();
    for (const [index, moment] of ["between two files", "with all files in place"].entries()) {
      const change = changeOf(team, index + 1);
      team.lab.push("maint", change);
      await cutOff(team, bob, moment);
      assert.match(bob.text("team/a.md"), /\r\n/);
      await bob.sync("manual");
      followsTeam(team, bob, Object.keys(change), moment);
      assert.deepEqual(commitsBy(team, "bob"), []);
    }
  });

  const FAILURES = [
    ["git update-index", gitFailure("fatal: out of memory\n"), [true, false]], ["git checkout-index", gitFailure("error: unable to write file team/c.md\n", { code: 1 }), [false, false]],
    ["writeFile", "ENOSPC", [true, false]], ["rename", "EIO", [true, true]], ["git update-ref", gitFailure("fatal: unable to create thread\n"), [true, true]],
  ];
  for (const [step, code, end] of FAILURES) {
    it(`is finished also when ${step} fails in the same session, and is told as unfinished only when files of it are there`, async t => {
      const ends = [], { team, bob } = await alone(t, { hooks: { pulled: ({ failed, unfinished = false }) => ends.push([failed, unfinished]) } }), change = changeOf(team, 1);
      team.lab.push("maint", change);
      const where = { writeFile: { path: `${RECORD}.tmp` }, rename: { path: /orbit-sync-index-/ } }[step] || {};
      bob.faults.fail(step, { ...where, code: typeof code === "string" ? code : () => code });
      await bob.sync("timer");
      assert.deepEqual(commitsBy(team, "bob"), []);
      await bob.sync("timer");
      followsTeam(team, bob, Object.keys(change), step);
      assert.deepEqual(commitsBy(team, "bob"), []);
      assert.deepEqual(ends, [end, [false, false]]);
    });
  }

  it("is told as unfinished when its record cannot be read after the failure", async t => {
    const ends = [], { team, bob } = await alone(t, { hooks: { pulled: ({ failed, unfinished = false }) => ends.push([failed, unfinished]) } });
    team.lab.push("maint", changeOf(team, 1));
    bob.faults.before("git update-index", {}, () => { bob.faults.fail("readFile", { path: RECORD, times: 3, code: "EBUSY" }); });
    bob.faults.fail("git update-index", { code: () => gitFailure("fatal: out of memory\n") });
    await bob.sync("timer");
    assert.deepEqual(ends, [[true, true]]);
  });

  it("takes back Git's lock that it left itself, at once and however old it is, and never one of somebody else", async t => {
    const { team, bob } = await alone(t), change = changeOf(team, 1);
    team.lab.push("maint", change);
    await cutOff(team, bob, "between two files");
    assert.equal(bob.disk.exists(LOCK), true);
    await team.clock.advance(3 * 3600_000);
    const from = team.clock.now();
    await bob.sync("startup");
    assert.ok(team.clock.now() - from < 1000);
    followsTeam(team, bob, Object.keys(change), "hours later");
    team.lab.push("maint", changeOf(team, 2));
    await cutOff(team, bob, "between two files");
    bob.disk.outside.remove(LOCK);
    bob.disk.outside.write(LOCK, "");
    await bob.sync("startup");
    assert.deepEqual([bob.status().state, bob.disk.exists(LOCK)], ["waiting", true]);
  });

  it("is taken back when the member has committed by hand meanwhile, so only the member's own files are in their commits", async t => {
    const { team, bob } = await together(t), change = changeOf(team, 1);
    team.lab.push("maint", change);
    await cutOff(team, bob, "between two files");
    bob.disk.outside.remove(LOCK);
    bob.edit("mine.md", text => `${text}by hand\n`);
    bob.git("commit", "-q", "-m", "by hand", "--", "mine.md");
    bob.edit("team/a.md", text => `${text}bob adds to a page that is new already\n`);
    bob.edit("team/d.md", text => `${text}bob adds to a page that was not new yet\n`);
    await team.converged();
    const own = { "team/a.md": "bob adds to a page that is new already\n", "team/d.md": "bob adds to a page that was not new yet\n" };
    for (const name of Object.keys(change)) assert.equal(teamsText(team, name), own[name] ? change[name] + own[name] : change[name], name);
    assert.deepEqual([...new Set(commitsBy(team, "bob"))].sort(), ["mine.md", "team/a.md", "team/d.md"]);
    assert.deepEqual(bob.status().setAside, []);
    nothingLeft(bob);
  });

  it("is not forgotten when Git fails at any command of the sync that finishes it", async t => {
    const { team, bob } = await alone(t);
    let version = 1, tried = 0;
    for (let failed = true; failed; tried += 1, version += 1) {
      const change = changeOf(team, version), limit = tried;
      let index = 0;
      failed = false;
      team.lab.push("maint", change);
      await cutOff(team, bob, "between two files");
      bob.faults.fail(op => op.startsWith("git ") && index++ >= limit && (failed = true), { code: () => gitFailure("fatal: unable to create thread: Resource temporarily unavailable\n"), times: 1000 });
      await bob.sync("startup");
      bob.faults.clear();
      await bob.sync("manual");
      assert.deepEqual(commitsBy(team, "bob"), [], `everything from command ${limit} on failed`);
      followsTeam(team, bob, Object.keys(change), `everything from command ${limit} on failed`);
    }
    assert.ok(tried > 8, `the sync that finishes a pull runs several Git commands: ${tried}`);
  });

  for (const moment of ["between two files", "with the branch in place"]) {
    it(`has its settings checked before it counts as finished (${moment})`, async t => {
      const SETTINGS = ".obsidian/app.json", checked = [];
      const { team, bob } = await alone(t, { files: { ...START, [SETTINGS]: "{}\n" }, hooks: { verifyObsidian: ({ changed }) => { checked.push([...changed].sort(byName)); } } });
      const change = { ...changeOf(team, 1), [SETTINGS]: "{\"a\":1}\n" };
      team.lab.push("maint", change);
      await cutOff(team, bob, moment);
      assert.deepEqual(checked, []);
      await bob.sync("startup");
      assert.deepEqual(checked, [Object.keys(change).sort(byName)]);
      followsTeam(team, bob, Object.keys(change), moment);
    });
  }

  it("renames a page and a folder whose text did not change and whose name did only in letter case", async t => {
    const { team, bob } = await together(t, { files: { ...START, "drafts/a.md": "a\n", "drafts/deep/b.md": "b\n" } });
    if (!bob.disk.ignoresCase) { t.skip("this disk tells the two names apart"); return; }
    bob.disk.outside.write("drafts/own.tmp", "ignored\n");
    bob.disk.outside.write(".git/info/exclude", "*.tmp\n");
    const elsewhere = team.lab.clone("maint", "by-hand"), git = (...args) => team.lab.git(elsewhere, ...args);
    git("mv", "mine.md", "Mine.md");
    git("mv", "drafts", "moving");
    git("mv", "moving", "Drafts");
    git("commit", "-q", "-m", "capital letters");
    git("push", "-q", "origin", "collab");
    await bob.sync("timer");
    followsTeam(team, bob, ["Mine.md", "Drafts/a.md", "Drafts/deep/b.md"], "renamed");
    assert.deepEqual(bob.paths().filter(name => /^(mine|drafts)/i.test(name)), ["Drafts/a.md", "Drafts/deep/b.md", "Drafts/own.tmp", "Mine.md"]);
  });

  it("renames a page whose name changed only in letter case, without a second copy or a conflict", async t => {
    const { team, bob } = await together(t, { files: { ...START, "team/Plan.md": page("plan", 1) } });
    if (!bob.disk.ignoresCase) { t.skip("this disk tells the two names apart"); return; }
    const elsewhere = team.lab.clone("maint", "by-hand"), moments = [onto("rename", RECORD), onto("link", "team/plan.md")];
    team.lab.git(elsewhere, "mv", "team/Plan.md", "team/plan.md");
    fs.writeFileSync(path.join(elsewhere, "team/plan.md"), page("plan", 2));
    team.lab.git(elsewhere, "commit", "-q", "-am", "rename"); team.lab.git(elsewhere, "push", "-q", "origin", "collab");
    for (const fits of moments) {
      MOMENTS.now = [fits, "after"];
      await cutOff(team, bob, "now");
      await bob.sync("startup");
      followsTeam(team, bob, ["team/plan.md"], "renamed");
      assert.deepEqual(commitsBy(team, "bob"), []);
      assert.deepEqual(bob.paths().filter(name => /plan/i.test(name)), ["team/plan.md"]);
      bob.git("reset", "-q", "--hard", "HEAD~1");
      assert.deepEqual(bob.paths().filter(name => /plan/i.test(name)), ["team/Plan.md"]);
    }
    delete MOMENTS.now;
  });

  for (const moment of [null, "before the first file", "with all files in place", "with the branch in place"]) {
    it(`brings a new submodule, and a pull never takes it away again (${moment || "not cut off"})`, async t => {
      const { team, bob } = await alone(t), { lab } = team, other = lab.clone("maint", "by-hand"), git = (...args) => lab.git(other, ...args);
      git("config", "-f", ".gitmodules", "submodule.reference.path", "references/design");
      git("config", "-f", ".gitmodules", "submodule.reference.url", "../design.git");
      git("add", ".gitmodules");
      git("update-index", "--add", "--cacheinfo", `160000,${lab.head(other)},references/design`);
      git("commit", "-q", "-m", "track design as a submodule"); git("push", "-q", "origin", "collab");
      if (moment) await cutOff(team, bob, moment);
      await bob.sync("startup");
      await bob.sync("manual");
      assert.ok(lab.remotePaths().includes("references/design"), lab.git(lab.remote, "log", "-1", "--format=%an %s", "--name-status", "collab"));
      assert.equal(clean(bob), "");
    });
  }
});

describe("the record of a pull", () => {
  it("is on the disk, flushed, before it takes its name", async t => {
    const { team, bob } = await alone(t), from = bob.disk.log.length;
    team.lab.push("maint", pages(1));
    await bob.sync("timer");
    const steps = bob.disk.log.slice(from), at = (op, name) => steps.findIndex(entry => entry.op === op && [entry.path, entry.to].includes(name));
    assert.ok(at("handle.sync", `${RECORD}.tmp`) > 0);
    assert.ok(at("handle.sync", `${RECORD}.tmp`) < at("rename", RECORD));
    assert.ok(at("rename", RECORD) < at("rename", "team/a.md"));
  });

  it("names every path with both versions before the first file changes", async t => {
    const { team, bob } = await alone(t), before = bob.head(), change = changeOf(team, 1);
    const target = team.lab.push("maint", change);
    await cutOff(team, bob, "before the first file");
    const record = recordOf(bob), entry = (commit, name) => { const m = /^(\d+) blob (\w+)/.exec(team.lab.git(team.lab.remote, "ls-tree", commit, "--", name)); return m ? { mode: m[1], sha: m[2] } : null; };
    assert.deepEqual([record.branch, record.before, record.target], ["collab", before, target]);
    assert.deepEqual(record.files, Object.fromEntries(Object.keys(change).sort(byName).map(name => [name, { was: entry(before, name), now: entry(target, name), before }])));
  });

  const whileFilesWait = async t => {
    const { team, bob } = await alone(t), { open, close } = closedFolders(t), change = changeOf(team, 1);
    team.lab.push("maint", change);
    close(path.join(bob.folder, "team"));
    await bob.sync("timer");
    open();
    assert.deepEqual(Object.keys(recordOf(bob).files).sort(), Object.keys(change).sort());
    bob.restart();
    bob.edit("mine.md", text => `${text}bob\n`);
    return { team, bob, change };
  };

  for (const [what, damaged] of [["is cut off", "{\"schema\":1,"], ["is full of zeros", "\0".repeat(200)], ["is empty", ""]]) {
    it(`is taken from its copy when it ${what}: the files that wait still get the team's version, and nothing goes back in its old one`, async t => {
      const { team, bob, change } = await whileFilesWait(t);
      bob.disk.outside.write(RECORD, damaged);
      await bob.sync("startup");
      followsTeam(team, bob, Object.keys(change), "with the first sync");
      assert.deepEqual(commitsBy(team, "bob"), ["mine.md"]);
      assert.deepEqual(bob.disk.paths(".git/orbit-sync").filter(name => name.includes("pull.json")).map(name => bob.text(name)), [damaged], "the damaged one is kept aside");
    });
  }

  for (const [why, spoil] of Object.entries({
    "the disk is full": async (team, bob) => { bob.faults.fail("writeFile", { path: `${RECORD}.tmp`, code: "ENOSPC" }); await bob.sync("startup"); bob.faults.assertUsed(); },
    "Obsidian ends": (team, bob) => cutOff(team, bob, [entry => entry.write && entry.path !== RECORD && entry.path.startsWith(RECORD), "after"]),
  })) {
    it(`is not forgotten when ${why} while its copy takes its place: no older version goes back to the team`, async t => {
      const { team, bob, change } = await whileFilesWait(t);
      bob.disk.outside.write(RECORD, "{\"schema\":1,");
      await spoil(team, bob);
      assert.deepEqual(commitsBy(team, "bob"), []);
      await bob.sync("startup");
      followsTeam(team, bob, Object.keys(change), "with the next sync");
      assert.deepEqual(commitsBy(team, "bob"), ["mine.md"]);
    });
  }

  for (const [what, spoil, state] of [
    ["cannot be read for a moment", bob => bob.faults.fail("readFile", { path: RECORD, times: 3, code: "EBUSY" }), "waiting"],
    ["is damaged together with its copy", bob => { for (const name of [RECORD, `${RECORD}.copy`]) bob.disk.outside.write(name, "{\"schema\":1,"); }, "blocked"],
  ]) {
    it(`stops every commit while it ${what}, and says so`, async t => {
      const { team, bob, change } = await whileFilesWait(t), record = bob.text(RECORD);
      spoil(bob);
      await bob.sync("startup");
      assert.equal(bob.status().state, state);
      assert.match(bob.status().message, /commits nothing/);
      assert.match(bob.status().detail, /pull\.json/);
      assert.deepEqual(commitsBy(team, "bob"), []);
      if (state === "blocked") bob.disk.outside.write(RECORD, record);
      await bob.sync("manual");
      followsTeam(team, bob, Object.keys(change), "once it can be read again");
      assert.deepEqual(commitsBy(team, "bob"), ["mine.md"]);
    });
  }
});

describe("a change that waits for its owner while a pull lands", () => {
  const RULED = "team/a.md", OWN = "bob's sentence that the owner has not allowed yet\n";
  const guard = { rules: { "team/": { owners: ["maint"], editors: [] } }, admins: ["maint"], actor: "bob", key: "1" };
  const setup = async (t, more = () => ({})) => {
    const { team, bob } = await alone(t, { hooks: device => ({ access: () => guard, ...more(device) }) });
    bob.edit(RULED, text => `${OWN}${text}`);
    await bob.sync("change");
    assert.deepEqual(bob.status().heldAccess.map(item => item.path), [RULED]);
    return { team, bob };
  };
  const withBoth = (team, bob) => {
    assert.equal(bob.head(), team.lab.tip());
    assert.equal(bob.text(RULED), `${OWN}${page(RULED, 1)}`, "the team's new version and the member's sentence");
    assert.equal(teamsText(team, RULED), page(RULED, 1));
    assert.deepEqual(bob.status().heldAccess.map(item => item.path), [RULED]);
  };

  for (const [how, code] of Object.entries({ "is reported as stopped": Object.assign(new Error("stopped"), { killed: true, code: null, signal: "SIGTERM" }), "is reported as failed": gitFailure("fatal: cannot write the log\n") })) {
    it(`takes in the team's version also when the last step of a complete pull ${how}`, async t => {
      const { team, bob } = await setup(t);
      team.lab.push("maint", pages(1));
      bob.faults.before("git update-ref", {}, entry => bob.git("update-ref", ...entry.target.split(" ").slice(-3)));
      bob.faults.fail("git update-ref", { code: () => code });
      await bob.sync("timer");
      await bob.sync("manual");
      withBoth(team, bob);
    });
  }

  for (const moment of ["before the first file", "between two files", "with the branch in place"]) {
    it(`takes in the team's version after a cut (${moment})`, async t => {
      const { team, bob } = await setup(t);
      team.lab.push("maint", pages(1));
      await cutOff(team, bob, moment);
      await bob.sync("startup");
      await bob.sync("manual");
      withBoth(team, bob);
    });
  }

  const written = entry => entry.op === "writeFile" && entry.path.endsWith(RULED);
  for (const [when, stop] of Object.entries({
    "the disk is full": async (team, bob) => { bob.faults.tear("writeFile", { path: new RegExp(`${RULED}$`), keep: 0, code: "ENOSPC" }); await bob.sync("timer"); bob.faults.assertUsed(); bob.restart(); },
    "Obsidian ends": (team, bob) => cutOff(team, bob, [written, "inside"]),
  })) {
    it(`keeps the member's sentence and the whole of the team's version when ${when} while the merged note is written`, async t => {
      const { team, bob } = await setup(t);
      team.lab.push("maint", pages(1));
      await stop(team, bob);
      assert.ok([`${OWN}${page(RULED, 0)}`, `${OWN}${page(RULED, 1)}`].includes(bob.text(RULED)), "the note is whole at any time");
      await bob.sync("startup");
      await bob.sync("manual");
      withBoth(team, bob);
    });
  }

  it("goes on with a held move, and leaves a held page that the team deleted on this device", async t => {
    const { team, bob } = await setup(t), moved = "team/mine.md";
    bob.rename("mine.md", moved);
    await bob.sync("change");
    assert.ok(bob.status().heldAccess.some(item => item.path === moved && item.from === "mine.md"));
    team.lab.push("maint", { "team/b.md": page("team/b.md", 1), "mine.md": "mine\nteam addition\n", [RULED]: null });
    await cutOff(team, bob, "between two files");
    await bob.sync("startup");
    assert.equal(bob.text("team/b.md"), page("team/b.md", 1));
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
    const { team, bob } = await setup(t, device => ({ saveEditors: () => {
      const disk = device.text(OPEN), { text } = editor ? joinNote(OPEN, editor.base, editor.text, disk) : { text: disk };
      if (editor) editor = { text, base: text };
      if (text !== disk) device.write(OPEN, text);
      return { saved: text === disk ? [] : [OPEN], failed: [] };
    } }));
    for (let nth = 0; failed; nth += 1, version += 1) {
      let arrived = false, index = 0;
      failed = false;
      team.lab.push("maint", { ...pages(version), [OPEN]: `${page(OPEN, version)}${typed}` });
      editor = { text: `${bob.text(OPEN)}typed ${version}\n`, base: bob.text(OPEN) };
      typed += `typed ${version}\n`;
      bob.faults.clear();
      bob.faults.after("git update-ref", {}, () => { arrived = true; });
      bob.faults.fail(op => arrived && /^git (cat-file|ls-tree|hash-object)$/.test(op) && index++ === nth && (failed = true), { code: () => gitFailure("fatal: unable to create thread: Resource temporarily unavailable\n") });
      await bob.sync("timer");
      await bob.sync("manual");
      await bob.sync("manual");
      assert.equal(bob.text(RULED), `${OWN}${page(RULED, version)}`, `read ${nth} failed: the held note`);
      assert.equal(teamsText(team, OPEN), `${page(OPEN, version)}${typed}`, `read ${nth} failed: the open note`);
      assert.deepEqual(bob.paths().filter(name => name.includes("conflicts/")), [], `read ${nth} failed: no conflict`);
    }
    assert.ok(version > 4, "several reads follow the arrival of the files");
  });
});

describe("a file that another program keeps open during a pull", () => {
  const PLAN = "office/plan.docx", GONE = "office/old.docx", LIST = "office/list.md", FILES = { ...START, [PLAN]: "plan 1\n", [GONE]: "old 1\n", [LIST]: "one\ntwo\nthree\n" };
  const setup = async (t, hooks = {}) => {
    const { open, close } = closedFolders(t), { team, bob } = await together(t, { files: FILES, hooks });
    const lock = (folder = "office") => close(path.join(bob.folder, folder));
    return { team, bob, lock, unlock: open, waiting: () => bob.status().skipped.map(item => item.path).sort() };
  };

  it("holds up neither the other files nor the member's own edits, is listed at once, and takes the team's newest version once it is free", async t => {
    const { team, bob, lock, unlock, waiting } = await setup(t);
    team.lab.push("maint", { ...pages(1), [PLAN]: "plan 2\n", [GONE]: null });
    lock();
    await bob.sync("timer");
    assert.equal(bob.status().state, "synced", bob.status().detail);
    assert.deepEqual(waiting(), [GONE, PLAN], "the sync that left them behind names them already");
    assert.match(bob.status().skipped[0].reason, /could not be saved here yet/);
    for (const name of PAGES) assert.equal(bob.text(name), page(name, 1));
    bob.edit("mine.md", text => `${text}bob\n`);
    await bob.sync("change");
    assert.equal(teamsText(team, "mine.md"), "mine\nbob\n", "the member's edit goes out while the file is open");
    assert.deepEqual(waiting(), [GONE, PLAN]);
    const commands = bob.disk.log.length;
    await bob.sync("timer");
    assert.equal(bob.disk.log.slice(commands).some(entry => entry.op === "git status"), false, "an open file does not make every check a full one");
    team.lab.push("maint", { [PLAN]: "plan 3\n" });
    await bob.sync("timer");
    await bob.sync("manual");
    assert.equal(bob.head(), team.lab.tip());
    assert.deepEqual([bob.text(PLAN), bob.status().setAside], ["plan 1\n", []]);
    unlock();
    await bob.sync("manual");
    assert.deepEqual([bob.text(PLAN), bob.text(GONE), waiting()], ["plan 3\n", null, []]);
    await team.converged();
    assert.deepEqual([teamsText(team, PLAN), teamsText(team, GONE)], ["plan 3\n", null]);
    assert.deepEqual(commitsBy(team, "bob"), ["mine.md"]);
    nothingLeft(bob);
  });

  for (const [when, end] of Object.entries({ "after a restart": async ({ bob }) => { bob.restart(); }, "when Obsidian ended right after the pull": null })) {
    it(`still waits ${when}, and is never sent back in its old version`, async t => {
      const at = await setup(t), { team, bob, lock, unlock, waiting } = at;
      team.lab.push("maint", { [PLAN]: "plan 2\n", [GONE]: null });
      lock();
      if (end) { await bob.sync("timer"); await end(at); } else await cutOff(team, bob, "with the branch in place");
      await bob.sync("startup");
      assert.deepEqual(waiting(), [GONE, PLAN]);
      unlock();
      await team.converged();
      assert.deepEqual([teamsText(team, PLAN), teamsText(team, GONE)], ["plan 2\n", null]);
      assert.deepEqual(commitsBy(team, "bob"), []);
    });
  }

  for (const target of ["one by the team\ntwo\nthree\n", null]) {
    it(`keeps what somebody saves into it in the very moment in which it is ${target ? "replaced" : "deleted"}`, async t => {
      const { team, bob, lock, unlock } = await setup(t), saved = "one\ntwo\nthree by bob\n";
      team.lab.push("maint", { [LIST]: target });
      lock();
      await bob.sync("timer");
      unlock();
      let moments = 0;
      bob.faults.before("rename", { path: LIST }, () => { moments += 1; bob.write(LIST, saved); });
      await bob.sync("manual");
      await team.converged();
      assert.equal(moments, 1);
      assert.equal(teamsText(team, LIST), target ? "one by the team\ntwo\nthree by bob\n" : saved);
      team.nothingLost();
    });
  }

  it("keeps what the member saves into it from that program, together with the team's version", async t => {
    const { team, bob, lock, unlock } = await setup(t);
    team.lab.push("maint", { [LIST]: "one by the team\ntwo\nthree\n", [GONE]: null });
    lock();
    await bob.sync("timer");
    assert.equal(bob.head(), team.lab.tip(), "the pull finishes before the other program saves");
    bob.edit(LIST, text => text.replace("three", "three by bob"));
    bob.edit(GONE, () => "bob goes on with it\n");
    team.lab.push("maint", { [LIST]: "one by the team\ntwo by the team\nthree\n" });
    await bob.sync("manual");
    unlock();
    await team.converged();
    assert.equal(teamsText(team, LIST), "one by the team\ntwo by the team\nthree by bob\n");
    assert.equal(teamsText(team, GONE), "bob goes on with it\n");
    team.nothingLost();
  });

  it("is checked like every pulled setting when it arrives late, and waits on when that check fails, without holding up the pages", async t => {
    const checked = [], BUILD = ".obsidian/plugins/demo/main.js";
    let broken = false;
    const { team, bob, lock, unlock, waiting } = await setup(t, { verifyObsidian: ({ changed, before }) => { if (broken) busy(); checked.push(["checked", changed, before]); }, afterIntegrate: ({ changed, before }) => { checked.push(["applied", changed, before]); } });
    const first = team.lab.push("maint", { [BUILD]: "build 1\n" });
    await bob.sync("timer");
    team.lab.push("maint", { [BUILD]: "build 2\n", [PLAN]: "plan 2\n" });
    lock(".obsidian/plugins/demo");
    lock();
    await bob.sync("timer");
    assert.equal(bob.head(), team.lab.tip(), "the branch takes the new build while its file still waits");
    assert.equal(bob.text(BUILD), "build 1\n");
    unlock();
    checked.length = 0;
    broken = true;
    await bob.sync("manual");
    assert.deepEqual([bob.status().state, waiting(), checked], ["synced", [], [["applied", [PLAN], first]]]);
    broken = false;
    checked.length = 0;
    await bob.sync("manual");
    assert.equal(bob.text(BUILD), "build 2\n");
    assert.deepEqual(checked, [["checked", [BUILD], first], ["applied", [BUILD], first]], "with the commit whose build this device ran until now");
    nothingLeft(bob);
  });

  it("is respected by another engine of the same vault that did not see it", async t => {
    const { team, bob, lock, unlock } = await setup(t), { default: loader } = await import("../../orbit-testkit/loader.cjs");
    const { engineFor } = loader.createSandbox({}).source("orbit-sync/test/engine-helpers.cjs"), first = engineFor({ env: team.lab.env }, bob.folder);
    t.after(() => first.stop());
    await first.cycle("startup");
    team.lab.push("maint", { [PLAN]: "plan 2\n" });
    lock();
    await bob.sync("timer");
    unlock();
    await first.cycle("manual");
    assert.deepEqual([teamsText(team, PLAN), bob.text(PLAN)], ["plan 2\n", "plan 2\n"]);
  });
});

describe("a file that another program on Windows opens in the moment in which a pull replaces or removes it", () => {
  const GONE = "team/gone.md", TAKEN = /landing\/taken\//, quiet = bob => [bob.status().state, bob.status().skipped, bob.status().accessNotes];

  for (const [what, act] of Object.entries({ deleted: maint => maint.remove(GONE), moved: maint => maint.rename(GONE, "archive/gone.md") })) {
    it(`stays ${what} for everybody, however long it is read, also after a restart`, async t => {
      const { team, bob } = await together(t), maint = team.device("maint"), stopReading = readFrom(bob, "rename", TAKEN);
      act(maint);
      await maint.sync();
      for (const reason of ["timer", "timer", "manual", "startup"]) {
        if (reason === "startup") bob.restart();
        await bob.sync(reason);
        assert.deepEqual([bob.text(GONE), ...quiet(bob)], [null, "synced", [], []], reason);
      }
      stopReading();
      await bob.sync("timer");
      await team.converged();
      assert.deepEqual([teamsText(team, GONE), teamsText(team, "archive/gone.md"), commitsBy(team, "bob")], [null, what === "moved" ? START[GONE] : null, []]);
      nothingLeft(bob);
    });
  }

  it("never comes back in its old version when the member moves the new one away", async t => {
    const { team, bob } = await together(t), stopReading = readFrom(bob, "rename", TAKEN), MOVED = "team/moved.md";
    team.lab.push("maint", { [PAGES[0]]: page(PAGES[0], 1) });
    await bob.sync("timer");
    stopReading();
    bob.rename(PAGES[0], MOVED);
    await bob.sync("change");
    await team.converged();
    assert.deepEqual([teamsText(team, PAGES[0]), teamsText(team, MOVED), ...quiet(bob)], [null, page(PAGES[0], 1), "synced", [], []]);
    nothingLeft(bob);
  });

  it("does not stop the sync while it stays open after it arrived", async t => {
    const { team, bob } = await together(t), stopReading = readFrom(bob, "link", /^team\/a\.md$/);
    team.lab.push("maint", pages(1));
    await bob.sync("timer");
    bob.edit("mine.md", text => `${text}bob\n`);
    await bob.sync("change");
    assert.deepEqual([quiet(bob), teamsText(team, "mine.md"), bob.text(PAGES[0])], [["synced", [], []], "mine\nbob\n", page(PAGES[0], 1)]);
    stopReading();
    await team.converged();
    nothingLeft(bob);
  });
});

describe("a pull while somebody else works in the same repository", () => {
  const LAST_MOMENT = ["link", { path: ".git/orbit-sync/index-lock" }];

  for (const divergent of [false, true]) {
    it(`stops when ${divergent ? "a branch with other files" : "another branch"} is checked out at the last moment, and touches nothing there`, async t => {
      const { team, bob } = await alone(t, { settings: { branch: "collab" } }), tip = bob.head();
      bob.git("switch", "-q", "-c", "other");
      if (divergent) { bob.disk.outside.write("team/a.md", "written on the other branch\n"); bob.git("commit", "-q", "-am", "other"); }
      const other = bob.git("rev-parse", "other").trim(), tree = () => bob.disk.tree("team");
      const onOther = tree();
      bob.git("switch", "-q", "collab");
      team.lab.push("maint", pages(1));
      bob.faults.before(...LAST_MOMENT, () => bob.git("switch", "-q", "other"));
      await bob.sync("timer");
      assert.deepEqual([bob.status().state, bob.status().message], ["blocked", "The checked-out branch changed during sync"]);
      assert.deepEqual([bob.git("rev-parse", "collab").trim(), bob.git("rev-parse", "other").trim(), clean(bob)], [tip, other, ""]);
      assert.deepEqual(tree(), onOther);
      bob.git("switch", "-q", "collab");
      await bob.sync("manual");
      followsTeam(team, bob, PAGES, "back on the branch");
    });
  }

  it("keeps Git from checking out, staging or committing anything while the files change", async t => {
    const { team, bob } = await alone(t), refused = [];
    bob.git("branch", "other");
    team.lab.push("maint", pages(1));
    for (const command of [["switch", "-q", "other"], ["add", "--", "mine.md"], ["commit", "-q", "--allow-empty", "-m", "by hand"]]) {
      bob.faults.before("link", { path: /landing\/fresh/, nth: refused.length + 1 }, () => { try { bob.git(...command); } catch (error) { refused.push(/index\.lock/.test(String(error.stderr))); } });
    }
    await bob.sync("timer");
    assert.deepEqual(refused, [true, true, true]);
    followsTeam(team, bob, PAGES, "undisturbed");
  });

  it("goes on by itself after a commit that somebody makes at the last moment", async t => {
    const { team, bob } = await together(t);
    team.lab.push("maint", pages(1));
    bob.faults.before(...LAST_MOMENT, () => { bob.edit("mine.md", text => `${text}by hand\n`); bob.git("commit", "-q", "-m", "by hand", "--", "mine.md"); });
    await bob.sync("timer");
    assert.equal(bob.status().state, "waiting", bob.status().detail);
    await team.converged();
    assert.equal(teamsText(team, "mine.md"), "mine\nby hand\n");
    assert.deepEqual(commitsBy(team, "bob"), ["mine.md"]);
  });

  for (const tracked of [false, true]) {
    it(`moves a file that is not synced here out of the way as a whole, with the last words saved into it (${tracked ? "the team has it already" : "new for the team"})`, async t => {
      const OWN = "team/big.md", LIMIT = 4000, long = (name, lines) => `${name}\n${"x".repeat(80)}\n`.repeat(lines);
      const { team, bob } = await alone(t, { files: tracked ? { ...START, [OWN]: "small\n" } : START, settings: { maxBytes: LIMIT } });
      bob.write(OWN, long("bob", 60));
      await bob.sync("change");
      assert.match(bob.status().skipped.find(item => item.path === OWN).reason, /larger than/);
      team.lab.push("maint", { [OWN]: "the team's small page\n" });
      let saves = 0;
      bob.faults.before("rename", { path: OWN }, () => { saves += 1; bob.disk.outside.append(OWN, "the last words\n"); });
      await bob.sync("timer");
      await bob.sync("manual");
      assert.equal(saves, 1);
      const [{ path: from, copy }, ...more] = bob.status().setAside;
      assert.deepEqual([from, more, bob.text(OWN)], [OWN, [], "the team's small page\n"]);
      assert.equal(bob.text(copy), `${long("bob", 60)}the last words\n`);
      assert.equal(teamsText(team, OWN), "the team's small page\n");
      nothingLeft(bob);
    });
  }

  it("does not stumble over a file that its own program removes while it is moved out of the way", async t => {
    const OWN = "export.app/Contents/part", { team, bob } = await alone(t);
    bob.write(OWN, "half an export\n");
    await bob.sync("change");
    assert.equal(bob.status().skipped[0].reason, "executable program");
    team.lab.push("maint", { [OWN]: "the team's\n" });
    bob.faults.before("rename", { path: OWN }, () => bob.disk.outside.remove(OWN));
    await bob.sync("timer");
    assert.deepEqual([bob.status().state, bob.text(OWN), bob.status().setAside], ["synced", "the team's\n", []]);
  });

  it("keeps every copy when files are moved out of the way twice within a minute", async t => {
    const OWN = "team/big.md", { team, bob } = await alone(t, { settings: { maxBytes: 4000 } }), texts = ["first\n", "second\n", "third\n"].map(line => line.repeat(800));
    for (const [index, text] of texts.entries()) {
      bob.write(OWN, text);
      await bob.sync("change");
      team.lab.push("maint", { [OWN]: `the team's ${index}\n` });
      await bob.sync("timer");
    }
    assert.deepEqual(bob.status().setAside.map(({ copy }) => bob.text(copy)), texts);
  });

  it("runs the member's own post-merge hook, as a pull with Git does", async t => {
    const { team, bob } = await alone(t), hook = path.join(bob.folder, ".git/hooks/post-merge");
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, "#!/bin/sh\ngit log -1 --format=%s > .git/merged; echo \"$1\" >> .git/merged; exit 1\n", { mode: 0o755 });
    team.lab.push("maint", pages(1), { message: "team pages" });
    await bob.sync("timer");
    assert.equal(bob.text(".git/merged"), "team pages\n0\n");
    followsTeam(team, bob, PAGES, "a hook that fails changes nothing");
  });

  it("puts a file that Git ignores here aside, out of the team's sight, instead of writing over it", async t => {
    const { team, bob } = await alone(t), OWN = "team/local.md";
    bob.disk.outside.write(".git/info/exclude", `${OWN}\n`);
    bob.disk.outside.write(OWN, "only for bob\n");
    team.lab.push("maint", { [OWN]: "for everybody\n" });
    await bob.sync("timer");
    await bob.sync("manual");
    assert.deepEqual([bob.text(OWN), teamsText(team, OWN), commitsBy(team, "bob")], ["for everybody\n", "for everybody\n", []]);
    const [note] = bob.status().accessNotes;
    assert.deepEqual([note.kind, note.path, bob.text(`${note.kept.replace(/\/$/, "")}/${OWN}`)], ["kept", OWN, "only for bob\n"]);
  });
});

describe("a note that is open during a pull takes the team's change", () => {
  const SETTINGS = ".obsidian/app.json", NOTE = "team/a.md", OLD = "first\n\nlast\n";

  for (const [when, { verifyObsidian, unreadable = 0, state }] of Object.entries({
    "also when the pulled settings cannot be checked": { verifyObsidian: busy, state: "error" },
    "also when the note cannot be read at the first try": { unreadable: 1, state: "synced" },
  })) {
    it(`${when}, and its old text never goes back to the team`, async t => {
      let pane = { base: OLD, text: OLD }, failures = 0;
      const hooks = device => ({
        verifyObsidian,
        saveEditors: () => {
          if (failures-- > 0) return { saved: [], failed: [NOTE] };
          const disk = device.text(NOTE), { text } = joinNote(NOTE, pane.base, pane.text, disk);
          pane = { base: text, text };
          if (text !== disk) device.write(NOTE, text);
          return { saved: text === disk ? [] : [NOTE], failed: [] };
        },
      });
      const { team, bob } = await alone(t, { files: { ...START, [NOTE]: OLD, [SETTINGS]: "{}\n" }, hooks });
      team.lab.push("maint", { [NOTE]: "first by the team\n\nlast\n", [SETTINGS]: "{\"a\":1}\n" });
      bob.faults.after("git update-ref", {}, () => { pane.text = "first\n\nlast by bob\n"; failures = unreadable; });
      await bob.sync("timer");
      assert.equal(bob.status().state, state, bob.status().detail);
      await bob.sync("manual");
      await bob.sync("manual");
      assert.equal(pane.text, "first by the team\n\nlast by bob\n");
      assert.equal(teamsText(team, NOTE), pane.text);
    });
  }
});
