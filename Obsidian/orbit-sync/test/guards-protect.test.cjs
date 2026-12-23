"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, execFile } = require("node:child_process");

const { SyncEngine } = require("../src/engine");
const { createGit } = require("../src/git");
const protection = require("../src/protection");
const { parseProtection } = require("../../orbit-core/collab/team-rules");
const { QUIET_GIT_CONFIG } = require("../../orbit-testkit/quiet-git.cjs");

const INDEX = "Memory/Folders/file-index.md";
const TEAM_INDEX = "# File index\n\n- 产品/\n";
const RULES_JSON = JSON.stringify({ schema: 1, paths: ["AGENTS.md", "Memory/"], allow: ["Memory/Members/{login}.md", "Memory/Members/{login}/"], topLevel: true });
const LOOP_REASON = "managed by the maintainers; it keeps changing on this device, so it stays uncommitted";

const MINUTE_MS = 60000;

function scratch() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-sync-guards-"));
  const env = { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(root, "gitconfig"), GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, QUIET_GIT_CONFIG);
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" });
  const remote = path.join(root, "remote.git");
  git(root, "init", "-q", "--bare", "-b", "collab", remote);
  const clone = login => {
    const dir = path.join(root, login);
    git(root, "clone", "-q", remote, dir);
    git(dir, "config", "user.name", login); git(dir, "config", "user.email", `${login}@users.noreply.github.com`); git(dir, "config", "commit.gpgsign", "false");
    return dir;
  };
  const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  const maint = clone("maint");
  git(maint, "checkout", "-q", "-b", "collab");
  write(maint, INDEX, TEAM_INDEX);
  write(maint, "Memory/README.md", "# Memory\n");
  write(maint, "AGENTS.md", "# Rules\n");
  write(maint, "公开/随手记.md", "公开的笔记。\n");
  git(maint, "add", "-A"); git(maint, "commit", "-q", "-m", "seed"); git(maint, "push", "-q", "-u", "origin", "collab");
  const bob = clone("bob");
  const read = (dir, rel) => { try { return fs.readFileSync(path.join(dir, rel), "utf8"); } catch { return null; } };
  const remoteText = rel => { try { return git(remote, "show", `collab:${rel}`); } catch { return null; } };
  const publish = (rel, text) => { git(maint, "pull", "-q", "--ff-only"); write(maint, rel, text); git(maint, "add", "-A"); git(maint, "commit", "-q", "-m", `maint ${rel}`); git(maint, "push", "-q"); };
  const keptCopies = rel => {
    const kept = path.join(bob, ".git/orbit-sync/kept");
    let folders = [];
    try { folders = fs.readdirSync(kept).sort(); } catch { folders = []; }
    return folders.map(folder => ({ folder, text: read(path.join(kept, folder), rel) })).filter(item => item.text !== null);
  };
  return { root, env, git, remote, maint, bob, write, read, remoteText, publish, keptCopies, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test("the member hook follows the same file, folder and allowance rules as Sync in the C locale", t => {
  const s = scratch();
  t.after(s.cleanup);
  const rules = protection.rulesFor({
    paths: ["Guides/", "Été/Équipe/", "Memory/", "Été/Édition.md", "O'Brien [R&D]*/"],
    allow: ["Memory/{login}/", "Memory/Été/"], gitHook: true, topLevel: false,
  }, "bob");
  const hook = path.join(s.bob, ".git/hooks/pre-commit");
  fs.writeFileSync(hook, protection.hookScript(rules, ["maint"]), { mode: 0o755 });
  const oid = s.git(s.bob, "rev-parse", "HEAD:AGENTS.md").trim();
  const refused = p => {
    s.git(s.bob, "read-tree", "HEAD");
    s.git(s.bob, "update-index", "--add", "--cacheinfo", "100644", oid, p);
    try { s.git(s.bob, "commit", "-q", "-m", "a change"); return false; }
    catch (err) { assert.match(String(err.stderr), /managed by the maintainers/); return true; }
  };
  const bad = [];
  for (const p of ["Guides", "Guides2", "éTÉ/ÉQuiPe/a.md", "Été/Édition.md".normalize("NFD"),
    "Memory/BOB", "Memory/éTÉ/a.md", "Memory/Other", "O'Brien [R&D]*/x.md", "O'Brien R/x.md"]) {
    if (refused(p) !== protection.isProtected(p, rules)) bad.push(p);
  }
  assert.deepEqual(bad, []);
});

test("the hook names a spelling it cannot compare without refusing names outside that rule", t => {
  const s = scratch();
  t.after(s.cleanup);
  const rules = protection.rulesFor({ paths: ["Memory/Σύνολο/"], allow: [], gitHook: true, topLevel: false }, "bob");
  fs.writeFileSync(path.join(s.bob, ".git/hooks/pre-commit"), protection.hookScript(rules, ["maint"]), { mode: 0o755 });
  s.write(s.bob, "公开/笔记.md", "notes\n");
  s.git(s.bob, "add", "公开");
  s.git(s.bob, "commit", "-q", "-m", "an ordinary note");
  const file = "Memory/Σύνολο/test.md";
  s.write(s.bob, file, "notes\n");
  s.git(s.bob, "add", "Memory");
  assert.throws(() => s.git(s.bob, "commit", "-q", "-m", "another spelling"), err =>
    String(err.stderr).includes(file) && String(err.stderr).includes("cannot verify this spelling"));
});

test("an allowance in a protected folder still needs an existing top-level entry", t => {
  const s = scratch();
  t.after(s.cleanup);
  const rules = protection.rulesFor({ paths: ["New/"], allow: ["New/{login}/"], gitHook: true, topLevel: true }, "bob");
  fs.writeFileSync(path.join(s.bob, ".git/hooks/pre-commit"), protection.hookScript(rules, ["maint"]), { mode: 0o755 });
  s.write(s.bob, "New/bob/notes.md", "notes\n");
  s.git(s.bob, "add", "New");
  assert.throws(() => s.git(s.bob, "commit", "-q", "-m", "new folder"), /new top-level entry/);
});

function protectedEngine(s, { guard = {}, fsApi = fs.promises, failCheckout = "", start = Date.parse("2026-11-22T08:00:00Z") } = {}) {
  const calls = [], reports = [], events = [];
  let now = start;
  const spawn = (binary, args, ...rest) => {
    calls.push(args.filter(arg => !/^(?:-c|--literal-pathspecs)$/.test(arg) && !arg.includes("=")));
    return execFile(binary, args, ...rest);
  };
  const git = createGit({ execFile: spawn, cwd: s.bob, binary: "git", env: s.env });
  const rules = protection.rulesFor(parseProtection(RULES_JSON), "bob");
  const log = { info: (event, data) => events.push({ level: "info", event, data }), warn: (event, data) => events.push({ level: "warn", event, data }), perf() {}, error() {} };
  const engine = new SyncEngine({ git, fs: fsApi, root: s.bob, clock: { now: () => now }, hooks: { protection: () => ({ rules, ...guard }), onProtected: report => reports.push(report) }, settings: { fetchMs: 1000, auditDelayMs: 0, log } });
  const replaced = [], replace = engine.replaceText.bind(engine);
  engine.replaceText = (p, ...rest) => {
    replaced.push(p);
    if (p === failCheckout) throw new Error("locked");
    return replace(p, ...rest);
  };
  const checkouts = file => replaced.filter(p => p === file).length;
  const skippedReason = file => engine.status().skipped.find(item => item.path === file)?.reason ?? null;
  const loops = () => events.filter(item => item.event === "protect.loop");
  return { engine, calls, reports, events, checkouts, skippedReason, loops, advance: ms => { now += ms; } };
}

for (const file of [INDEX, "公开/.gitattributes"]) {
  test(`an outside save after the last backup check survives rollback of ${file}`, async t => {
    const s = scratch();
    t.after(s.cleanup);
    if (file !== INDEX) { s.publish(file, "# team\n"); s.git(s.bob, "pull", "-q", "--ff-only"); }
    const { engine } = protectedEngine(s), latest = "# saved at replacement\n";
    engine.hooks.filterCommit = entries => require("../src/config-policy").filterPaths(entries, { maintainer: false });
    s.write(s.bob, file, "# first draft\n");
    let saved = false;
    const write = () => { s.write(s.bob, file, latest); saved = true; };
    const replace = engine.replaceText.bind(engine);
    engine.replaceText = (p, ...rest) => { if (p === file) write(); return replace(p, ...rest); };
    await engine.cycle("manual");
    assert.ok(saved);
    assert.equal(s.read(s.bob, file), latest);
    assert.deepEqual(s.keptCopies(file).map(c => c.text), ["# first draft\n"]);
    assert.ok(engine.status().skipped.some(item => item.path === file));
  });
}

test("an attributes file stays in place if its backup fails, tracked or not", async t => {
  const s = scratch(), tracked = "公开/.gitattributes", fresh = "公开/sub/.gitattributes";
  t.after(s.cleanup);
  s.publish(tracked, "# team\n"); s.git(s.bob, "pull", "-q", "--ff-only");
  const { engine } = protectedEngine(s, { fsApi: { ...fs.promises, async copyFile() { throw new Error("disk full"); } } });
  engine.hooks.filterCommit = entries => require("../src/config-policy").filterPaths(entries, { maintainer: false });
  for (const p of [tracked, fresh]) s.write(s.bob, p, "# local\n");
  await engine.cycle("manual");
  for (const p of [tracked, fresh]) {
    assert.equal(s.read(s.bob, p), "# local\n");
    assert.ok(engine.status().skipped.some(item => item.path === p));
  }
});

test("A protected file that comes back with exactly the text that was restored once is held, not restored again, until HEAD's version of it changes", async () => {
  const s = scratch();
  try {
    const run = protectedEngine(s);
    const agentIndex = "# File index\n\n- 产品/\n- 团队/\n";
    s.write(s.bob, INDEX, agentIndex);
    await run.engine.cycle("manual");
    assert.equal(s.read(s.bob, INDEX), TEAM_INDEX);
    assert.equal(run.checkouts(INDEX), 1);
    assert.equal(run.reports.length, 1);
    assert.deepEqual(s.keptCopies(INDEX).map(item => item.text), [agentIndex]);

    run.advance(MINUTE_MS);
    s.write(s.bob, INDEX, agentIndex);
    await run.engine.cycle("manual");
    assert.equal(s.read(s.bob, INDEX), agentIndex, "the repeated rewrite stays on the device");
    assert.equal(s.remoteText(INDEX), TEAM_INDEX, "and is never committed");
    assert.equal(run.checkouts(INDEX), 1, "no second restore");
    assert.equal(run.reports.length, 1, "no second notice");
    assert.equal(s.keptCopies(INDEX).length, 1, "no second kept copy");
    assert.equal(run.skippedReason(INDEX), LOOP_REASON);
    assert.deepEqual(run.loops().map(item => [item.level, item.data.path, item.data.same]), [["warn", INDEX, true]]);

    run.advance(MINUTE_MS);
    s.write(s.bob, INDEX, "# File index\n\n- 其他/\n");
    await run.engine.cycle("manual");
    assert.equal(s.read(s.bob, INDEX), "# File index\n\n- 其他/\n", "held until HEAD's version changes, like any looping file");
    assert.equal(run.checkouts(INDEX), 1);

    s.write(s.bob, INDEX, TEAM_INDEX);
    const teamUpdate = "# File index\n\n- 产品/\n- 公开/\n";
    s.publish(INDEX, teamUpdate);
    run.advance(MINUTE_MS);
    await run.engine.cycle("manual");
    assert.equal(s.read(s.bob, INDEX), teamUpdate, "the maintainers' change is pulled");

    run.advance(MINUTE_MS);
    s.write(s.bob, INDEX, agentIndex);
    await run.engine.cycle("manual");
    assert.equal(s.read(s.bob, INDEX), teamUpdate, "a new team version restores the file again");
    assert.equal(run.checkouts(INDEX), 2);
    assert.equal(run.reports.length, 2);
    assert.equal(s.keptCopies(INDEX).length, 1, "the identical kept copy is reused");
    assert.equal(run.reports[1].folder, `.git/orbit-sync/kept/${s.keptCopies(INDEX)[0].folder}`);
  } finally {
    s.cleanup();
  }
});

test("A held protected file never holds back the maintainers' pull: the member's version is kept aside and never committed", async () => {
  const s = scratch();
  try {
    const run = protectedEngine(s);
    const agentIndex = "# File index\n\n- 团队/\n";
    for (let round = 0; round < 2; round++) {
      s.write(s.bob, INDEX, agentIndex);
      await run.engine.cycle("manual");
      run.advance(MINUTE_MS);
    }
    assert.equal(s.read(s.bob, INDEX), agentIndex);
    const teamUpdate = "# File index\n\n- 产品/\n- 公开/\n";
    s.publish(INDEX, teamUpdate);
    await run.engine.cycle("manual");
    run.advance(MINUTE_MS);
    await run.engine.cycle("manual");
    assert.equal(s.read(s.bob, INDEX), teamUpdate);
    assert.equal(s.remoteText(INDEX), teamUpdate);
    const remoteFiles = s.git(s.remote, "-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", "collab").split("\n").filter(Boolean);
    assert.deepEqual(remoteFiles.filter(file => file.startsWith("Memory/Folders/")), [INDEX]);
    assert.deepEqual(fs.readdirSync(path.join(s.bob, "Memory/Folders")), ["file-index.md"]);
    const kept = fs.readdirSync(path.join(s.bob, ".git/orbit-sync/kept"), { recursive: true }).filter(name => name.endsWith(".md")).map(name => fs.readFileSync(path.join(s.bob, ".git/orbit-sync/kept", name), "utf8"));
    assert.ok(kept.includes(agentIndex));
    assert.equal(s.git(s.bob, "status", "--porcelain"), "");
  } finally {
    s.cleanup();
  }
});

test("Nothing is restored unless its version was kept first: a kept copy that was removed is written again", async () => {
  const s = scratch();
  try {
    const run = protectedEngine(s);
    const mine = "# Memory\n\nmy notes\n";
    s.write(s.bob, "Memory/README.md", mine);
    await run.engine.cycle("manual");
    assert.equal(s.read(s.bob, "Memory/README.md"), "# Memory\n");
    const [first] = s.keptCopies("Memory/README.md");
    fs.rmSync(path.join(s.bob, ".git/orbit-sync/kept", first.folder), { recursive: true, force: true });

    s.publish("Memory/README.md", "# Memory\n\nteam\n");
    run.advance(MINUTE_MS);
    await run.engine.cycle("manual");
    run.advance(MINUTE_MS);
    s.write(s.bob, "Memory/README.md", mine);
    await run.engine.cycle("manual");
    assert.equal(s.read(s.bob, "Memory/README.md"), "# Memory\n\nteam\n");
    assert.deepEqual(s.keptCopies("Memory/README.md").map(item => item.text), [mine], "the member's version exists in kept/");
    assert.equal(run.reports.at(-1).folder, `.git/orbit-sync/kept/${s.keptCopies("Memory/README.md")[0].folder}`);
  } finally {
    s.cleanup();
  }
});

test("A protected file restored three times within ten minutes stays held until HEAD's version of it changes; restores further apart never hold", async () => {
  const s = scratch();
  try {
    const run = protectedEngine(s);
    for (const version of ["one", "two", "three"]) {
      s.write(s.bob, "AGENTS.md", `# Rules\n\n${version}\n`);
      await run.engine.cycle("manual");
      assert.equal(s.read(s.bob, "AGENTS.md"), "# Rules\n");
      run.advance(MINUTE_MS);
    }
    s.write(s.bob, "AGENTS.md", "# Rules\n\nfour\n");
    await run.engine.cycle("manual");
    assert.equal(s.read(s.bob, "AGENTS.md"), "# Rules\n\nfour\n");
    assert.equal(s.remoteText("AGENTS.md"), "# Rules\n");
    assert.equal(run.skippedReason("AGENTS.md"), LOOP_REASON);
    assert.deepEqual(run.loops().map(item => [item.data.path, item.data.count]), [["AGENTS.md", 3]]);

    const spaced = protectedEngine(s);
    s.write(s.bob, "AGENTS.md", "# Rules\n");
    for (const version of ["five", "six", "seven", "eight"]) {
      s.write(s.bob, "AGENTS.md", `# Rules\n\n${version}\n`);
      await spaced.engine.cycle("manual");
      assert.equal(s.read(s.bob, "AGENTS.md"), "# Rules\n", version);
      spaced.advance(6 * MINUTE_MS);
    }
    assert.equal(spaced.loops().length, 0);
  } finally {
    s.cleanup();
  }
});

test("A restore that fails holds the path and the cycle still publishes the rest; the member's version is kept first", async () => {
  const s = scratch();
  try {
    const run = protectedEngine(s, { failCheckout: INDEX });
    s.write(s.bob, INDEX, "# mine\n");
    s.write(s.bob, "公开/随手记.md", "公开的笔记。\n补充。\n");
    await run.engine.cycle("manual");
    assert.equal(run.checkouts(INDEX), 1);
    assert.equal(s.read(s.bob, INDEX), "# mine\n");
    assert.equal(s.remoteText(INDEX), TEAM_INDEX);
    assert.equal(s.remoteText("公开/随手记.md"), "公开的笔记。\n补充。\n");
    assert.equal(run.skippedReason(INDEX), "managed by the maintainers; could not be restored (locked or read-only)");
    assert.deepEqual(s.keptCopies(INDEX).map(item => item.text), ["# mine\n"]);
  } finally {
    s.cleanup();
  }
});

test("A file that changes while it is kept aside is not overwritten; it waits for the next cycle", async () => {
  const s = scratch();
  try {
    let racing = true;
    const target = path.join(s.bob, INDEX);
    const fsApi = { ...fs.promises, copyFile: async (from, to, ...rest) => {
      await fs.promises.copyFile(from, to, ...rest);
      if (racing && from === target) { racing = false; await fs.promises.appendFile(target, "- typed during the copy\n"); }
    } };
    const run = protectedEngine(s, { fsApi });
    s.write(s.bob, INDEX, "# mine\n");
    await run.engine.cycle("manual");
    assert.equal(s.read(s.bob, INDEX), "# mine\n- typed during the copy\n");
    assert.equal(run.checkouts(INDEX), 0);
    assert.equal(run.skippedReason(INDEX), "managed by the maintainers; changed while it was kept aside");
    run.advance(MINUTE_MS);
    await run.engine.cycle("manual");
    assert.equal(s.read(s.bob, INDEX), TEAM_INDEX);
    assert.ok(s.keptCopies(INDEX).some(item => item.text === "# mine\n- typed during the copy\n"));
  } finally {
    s.cleanup();
  }
});

test("A new file in a protected folder moves to kept/ and never reaches the index; a new top-level entry stays where it is, uncommitted", async () => {
  const s = scratch();
  try {
    const run = protectedEngine(s);
    s.write(s.bob, "Memory/Log/2026-11.md", "- my entry\n");
    s.write(s.bob, "Agent/notes.md", "draft\n");
    await run.engine.cycle("manual");
    assert.equal(s.read(s.bob, "Memory/Log/2026-11.md"), null);
    assert.deepEqual(s.keptCopies("Memory/Log/2026-11.md").map(item => item.text), ["- my entry\n"]);
    assert.equal(fs.existsSync(path.join(s.bob, "Memory/Log")), false, "the emptied folder goes too");
    assert.equal(s.read(s.bob, "Agent/notes.md"), "draft\n");
    assert.equal(run.skippedReason("Agent/"), "new top-level entry; only the maintainers add these");
    assert.equal(s.remoteText("Memory/Log/2026-11.md"), null);
    assert.equal(s.remoteText("Agent/notes.md"), null);
    assert.deepEqual(run.reports.map(report => [report.moved, report.topLevel]), [[["Memory/Log/2026-11.md"], ["Agent/notes.md"]]]);
  } finally {
    s.cleanup();
  }
});

test("A new file in a protected folder is told apart from one that is restored also where plain file numbers are rounded or missing", async t => {
  for (const ino of [2 ** 60, 0]) {
    const s = scratch(), fresh = "Memory/Log/mine.md";
    t.after(s.cleanup);
    const rounded = op => async (file, options) => { const st = await fs.promises[op](file, options); return options?.bigint ? (ino ? st : Object.assign(st, { ino: 0n })) : Object.assign(st, { ino }); };
    const { engine } = protectedEngine(s, { fsApi: { ...fs.promises, stat: rounded("stat"), lstat: rounded("lstat") } });
    s.write(s.bob, INDEX, "# mine\n");
    s.write(s.bob, fresh, "a draft\n");
    await engine.cycle("manual");
    assert.equal(s.read(s.bob, fresh), null, `number ${ino}`);
    assert.deepEqual(s.keptCopies(fresh).map(copy => copy.text), ["a draft\n"]);
  }
});

test("While the device's role is not known, protected changes are only held: neither committed nor restored", async () => {
  const s = scratch();
  try {
    const run = protectedEngine(s, { guard: { hold: true, reason: "waiting for the role" } });
    s.write(s.bob, INDEX, "# mine\n");
    await run.engine.cycle("manual");
    assert.equal(s.read(s.bob, INDEX), "# mine\n");
    assert.equal(s.remoteText(INDEX), TEAM_INDEX);
    assert.equal(run.checkouts(INDEX), 0);
    assert.equal(run.skippedReason(INDEX), "waiting for the role");
    assert.equal(s.keptCopies(INDEX).length, 0);
  } finally {
    s.cleanup();
  }
});
