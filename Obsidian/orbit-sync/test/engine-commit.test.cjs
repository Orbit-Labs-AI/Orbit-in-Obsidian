"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { scratchRepos, engineFor, gitWith } = require("./engine-helpers.cjs");

const NOTE = "notes/a.md", DRAFT = "Private/draft.md";
const COMMIT_PHASES = new Set(["commit", "access", "protect"]);

function device(s, { hooks = {}, settings = {} } = {}) {
  const at = { step: -1, count: 0, ran: 0, act: null };
  const git = gitWith(s.env, s.bob, args => {
    if (!COMMIT_PHASES.has(at.engine.phase)) return null;
    return at.count++ === at.step ? at.act(args) : null;
  });
  at.engine = engineFor(s, s.bob, { git, hooks, settings: { branch: "collab", ...settings } });
  at.edit = (text, file = NOTE) => { s.write(s.bob, file, text); at.engine.touch(file); };
  at.commit = async (step = -1, act = null) => {
    Object.assign(at, { step, act, count: 0 });
    await at.engine.cycle("change");
    at.ran = at.count;
    return at.engine.status();
  };
  return at;
}

async function atEveryCommand(bob, run) {
  await bob.commit();
  bob.edit("a\nundisturbed\n");
  await bob.commit();
  let commands = bob.ran;
  assert.ok(commands > 3, "the commit step runs several Git commands");
  for (let step = 0; step < commands; step++) {
    await run(step);
    commands = Math.max(commands, bob.ran);
  }
}

const branchOf = (s, name) => s.git(s.bob, "rev-parse", name).trim();
const lockError = s => Object.assign(new Error("locked"), { code: 128, stderr: `fatal: Unable to create '${s.bob}/.git/index.lock': File exists.` });

test("a private draft that another program stages at any moment of a commit never leaves the device", async () => {
  const s = scratchRepos();
  try {
    const bob = device(s, { hooks: { privateFolder: () => "Private" } });
    s.write(s.bob, DRAFT, "only for bob\n");
    await atEveryCommand(bob, async step => {
      const text = `a\nedit ${step}\n`;
      let stagedAfter = null;
      bob.edit(text);
      await bob.commit(step, args => { s.git(s.bob, "add", "--", DRAFT); stagedAfter = args[0]; });
      assert.equal(bob.engine.status().state, "synced", bob.engine.status().detail);
      assert.equal(s.remoteText(DRAFT), null, `staged before git ${stagedAfter}`);
      assert.equal(s.remoteText(NOTE), text, "the member's note goes out");
      assert.equal(s.read(s.bob, DRAFT), "only for bob\n");
    });
  } finally { s.cleanup(); }
});

test("a file that another program stages while Sync commits keeps its place in the index and goes out with the next commit, after the same checks as every file", async () => {
  const s = scratchRepos();
  try {
    const judged = [], reported = [];
    const bob = device(s, { hooks: { filterCommit: list => { judged.push(list.map(item => item.path)); return { stage: list.map(item => item.path), revert: [] }; }, afterCommit: paths => reported.push(paths) } });
    await bob.commit();
    judged.length = 0;
    bob.edit("a\nbob\n");
    let late = false;
    await bob.commit(1, () => { late = true; s.write(s.bob, "notes/late.md", "late\n"); s.git(s.bob, "add", "--", "notes/late.md"); });
    assert.equal(late, true);
    assert.deepEqual([judged, reported], [[[NOTE]], [[NOTE]]]);
    assert.equal(s.remoteText("notes/late.md"), null);
    assert.equal(s.git(s.bob, "diff", "--cached", "--name-only").trim(), "notes/late.md");
    await bob.engine.cycle("timer");
    assert.equal(s.remoteText("notes/late.md"), "late\n");
    assert.deepEqual(judged.at(-1), ["notes/late.md"]);
  } finally { s.cleanup(); }
});

test("a note that is deleted while Sync commits an edit of it is deleted for the team only after it was judged as a deletion", async () => {
  const s = scratchRepos();
  try {
    const judged = new Set(), commits = [];
    const bob = device(s, { hooks: {
      filterCommit: list => { judged.clear(); for (const item of list) if (item.y === "D" || item.x === "D") judged.add(item.path); return { stage: list.map(item => item.path), revert: [] }; },
      afterCommit: (paths, detail) => commits.push({ deleted: detail.deleted, judged: [...judged] }),
    } });
    const noteOf = step => `notes/short-${step}.md`;
    for (let step = 0; step < 20; step++) bob.edit("one\n", noteOf(step));
    await atEveryCommand(bob, async step => {
      const note = noteOf(step);
      let gone = false;
      commits.length = 0;
      bob.edit("two\n", note);
      await bob.commit(step, () => { gone = true; fs.unlinkSync(path.join(s.bob, note)); });
      if (!gone) return;
      bob.engine.touch(note);
      await bob.engine.cycle("change");
      assert.equal(s.remoteText(note), null, `the deletion before command ${step} arrives`);
      for (const { deleted, judged: seen } of commits) assert.deepEqual(deleted.filter(file => !seen.includes(file)), [], `deleted before command ${step}`);
    });
  } finally { s.cleanup(); }
});

test("a branch that somebody checks out at any moment of a commit never receives it, and Sync stops until its own branch is back", async () => {
  const s = scratchRepos();
  try {
    const bob = device(s);
    await atEveryCommand(bob, async step => {
      const text = `a\nedit ${step}\n`, other = `other-${step}`, tip = branchOf(s, "collab");
      let switched = false;
      bob.edit(text);
      const status = await bob.commit(step, () => { switched = true; s.git(s.bob, "switch", "-q", "-c", other); });
      if (!switched) return;
      assert.equal(branchOf(s, other), tip, `the branch checked out before command ${step} stays where it was`);
      assert.equal(status.state, "blocked", `before command ${step}: ${status.state}`);
      assert.equal(s.read(s.bob, NOTE), text);
      s.git(s.bob, "switch", "-q", "collab");
      await bob.engine.cycle("manual");
      assert.equal(bob.engine.status().state, "synced", bob.engine.status().detail);
      assert.equal(s.remoteText(NOTE), text);
    });
  } finally { s.cleanup(); }
});

test("a commit that somebody makes in a terminal at any moment of Sync's own commit is kept, and both go out", async () => {
  const s = scratchRepos();
  try {
    const bob = device(s);
    await atEveryCommand(bob, async step => {
      const text = `a\nedit ${step}\n`, byHand = `notes/hand-${step}.md`;
      bob.edit(text);
      let made = false;
      await bob.commit(step, () => {
        made = true;
        s.write(s.bob, byHand, "by hand\n");
        s.git(s.bob, "add", "--", byHand);
        s.git(s.bob, "commit", "-q", "-m", `by hand ${step}`, "--", byHand);
      });
      for (let i = 0; i < 2; i++) await bob.engine.cycle("timer");
      assert.equal(bob.engine.status().state, "synced", bob.engine.status().detail);
      assert.equal(s.remoteText(NOTE), text);
      if (!made) return;
      assert.equal(s.remoteText(byHand), "by hand\n", `made before command ${step}`);
      assert.match(s.git(s.remote, "log", "--format=%s", "collab"), new RegExp(`^by hand ${step}$`, "m"));
    });
  } finally { s.cleanup(); }
});

test("a commit step that fails at any of its commands is tried again, and Sync says synced only when the edit has arrived", async () => {
  const s = scratchRepos();
  try {
    const bob = device(s);
    await atEveryCommand(bob, async step => {
      const text = `a\nedit ${step}\n`;
      bob.edit(text);
      const failed = await bob.commit(step, () => lockError(s));
      if (failed.state === "synced") assert.equal(s.remoteText(NOTE), text, `command ${step} failed and the state is synced`);
      await bob.engine.cycle("timer");
      assert.equal(bob.engine.status().state, "synced", bob.engine.status().detail);
      assert.equal(s.remoteText(NOTE), text, `the retry after command ${step} commits`);
    });
  } finally { s.cleanup(); }
});

test("the first commit on a branch that has none is made like every other", async () => {
  const s = scratchRepos();
  try {
    const empty = path.join(s.root, "empty.git"), dir = path.join(s.root, "first");
    s.git(s.root, "init", "-q", "--bare", "-b", "collab", empty);
    s.git(s.root, "clone", "-q", empty, dir);
    s.git(dir, "config", "user.name", "bob"); s.git(dir, "config", "user.email", "bob@users.noreply.github.com");
    s.write(dir, NOTE, "first\n");
    await engineFor(s, dir).cycle("manual");
    assert.equal(s.git(dir, "show", `collab:${NOTE}`), "first\n");
    assert.match(s.git(dir, "log", "--format=%an %P %s", "collab"), /^bob  docs\(sync\): .* · 1 files$/m);
    assert.equal(s.git(dir, "status", "--porcelain").trim(), "");
  } finally { s.cleanup(); }
});

function hook(s, name, body, folder = ".git/hooks") {
  s.write(s.bob, `${folder}/${name}`, `#!/bin/sh\n${body}\n`);
  fs.chmodSync(path.join(s.bob, folder, name), 0o755);
}

for (const folder of [".git/hooks", ".git/team-hooks"]) {
  test(`the member's own Git hooks run for a commit of Sync as for any commit (${folder})`, async () => {
    const s = scratchRepos();
    try {
      if (folder !== ".git/hooks") s.git(s.bob, "config", "core.hooksPath", folder);
      const bob = device(s);
      await bob.commit();
      hook(s, "pre-commit", "git diff --cached --name-only > .git/seen; if grep -q refused notes/a.md; then echo 'no such words' >&2; exit 3; fi", folder);
      hook(s, "commit-msg", "echo 'Checked-by: hook' >> \"$1\"", folder);
      hook(s, "post-commit", "git log -1 --format=%s > .git/after", folder);
      bob.edit("a\nrefused\n");
      const tip = branchOf(s, "collab"), stopped = await bob.commit();
      assert.deepEqual([stopped.state, stopped.message], ["error", "A Git hook stopped the commit"]);
      assert.match(stopped.detail, /no such words/);
      assert.equal(branchOf(s, "collab"), tip);
      bob.edit("a\nallowed\n");
      await bob.commit();
      assert.equal(s.remoteText(NOTE), "a\nallowed\n");
      assert.equal(s.read(s.bob, ".git/seen"), `${NOTE}\n`);
      assert.match(s.git(s.remote, "log", "-1", "--format=%B", "collab"), /^docs\(sync\): .* · 1 files\n[\s\S]*Checked-by: hook/);
      assert.match(s.read(s.bob, ".git/after") || "", /^docs\(sync\): /);
    } finally { s.cleanup(); }
  });
}

test("a hook that stages another file does not add it to the commit", async () => {
  const s = scratchRepos();
  try {
    const bob = device(s, { hooks: { privateFolder: () => "Private" } });
    await bob.commit();
    s.write(s.bob, DRAFT, "only for bob\n");
    hook(s, "pre-commit", `git add -- ${DRAFT}`);
    bob.edit("a\nbob\n");
    await bob.commit();
    assert.equal(s.remoteText(NOTE), "a\nbob\n");
    assert.equal(s.remoteText(DRAFT), null);
  } finally { s.cleanup(); }
});

test("a hook sees exactly what the commit will hold, whatever somebody stages a moment before it runs", async t => {
  const s = scratchRepos();
  t.after(s.cleanup);
  let staged = false;
  const git = gitWith(s.env, s.bob, args => {
    if (args[0] === "hook" && !staged) { staged = true; s.write(s.bob, NOTE, "a\nlater\n"); s.git(s.bob, "add", "--", DRAFT, NOTE); }
    return null;
  });
  const engine = engineFor(s, s.bob, { git, hooks: { privateFolder: () => "Private" }, settings: { branch: "collab" } });
  t.after(() => engine.stop());
  hook(s, "pre-commit", "git diff --cached --name-only > .git/seen; git show :notes/a.md >> .git/seen; git diff-files --name-only -- notes/new.md >> .git/seen");
  hook(s, "commit-msg", "git diff --cached --name-only > .git/seen-with-message");
  s.write(s.bob, DRAFT, "only for bob\n");
  s.write(s.bob, NOTE, "a\nchecked\n");
  s.write(s.bob, "notes/new.md", "new\n");
  await engine.cycle("manual");
  assert.equal(staged, true);
  assert.equal(s.read(s.bob, ".git/seen"), `${NOTE}\nnotes/new.md\na\nchecked\n`);
  assert.equal(s.read(s.bob, ".git/seen-with-message"), `${NOTE}\nnotes/new.md\n`);
  assert.equal(s.remoteText(NOTE), "a\nchecked\n");
  assert.equal(s.remoteText(DRAFT), null);
});

test("a rename that Obsidian reports a moment after Orbit Sync has seen the new name still counts, and so does one whose page gets its next name while it is committed", async t => {
  const s = scratchRepos(), [B, C, D, E] = ["b", "c", "d", "e"].map(name => `notes/${name}.md`), late = [], rename = (from, to) => fs.renameSync(path.join(s.bob, from), path.join(s.bob, to));
  t.after(s.cleanup);
  const git = gitWith(s.env, s.bob, args => { if (args[0] === "diff-index") for (const act of late.splice(0)) act(); return null; });
  const engine = engineFor(s, s.bob, { git, settings: { branch: "collab" } }), news = count => s.git(s.remote, "log", "-n", String(count), "--reverse", "-M", "--name-status", "--format=", "collab").trim().split(/\n+/).map(line => line.replaceAll("\t", " "));
  t.after(() => engine.stop());
  s.write(s.bob, D, "d\n");
  await engine.cycle("manual");
  rename(NOTE, B);
  engine.noteRenames([[NOTE, B]]);
  s.write(s.bob, B, "a\nand more\n");
  rename(D, E);
  s.write(s.bob, E, "d\nand more\n");
  late.push(() => engine.noteRenames([[D, E]]), () => { rename(B, C); engine.noteRenames([[B, C]]); });
  await engine.cycle("manual");
  assert.deepEqual(news(2), [`R100 ${NOTE} ${B}`, `R100 ${D} ${E}`, `M ${B}`, `M ${E}`]);
  s.write(s.bob, C, "a\nand more\nand still more\n");
  await engine.cycle("manual");
  assert.deepEqual(news(2), [`R100 ${B} ${C}`, `M ${C}`]);
});

test("of the two commits of a page that was renamed and changed each has its own message and hook for it but one time for both, while the hooks before and after a commit run once", async t => {
  const s = scratchRepos(), NEW = "notes/b.md", bob = device(s);
  t.after(s.cleanup);
  await bob.commit();
  hook(s, "pre-commit", "git diff --cached --name-status --no-renames >> .git/checked; echo end >> .git/checked");
  hook(s, "prepare-commit-msg", "git diff --cached --name-status --no-renames >> .git/messages; echo end >> .git/messages");
  hook(s, "commit-msg", "echo 'Checked-by: hook' >> \"$1\"; sleep 1");
  hook(s, "post-commit", "git log -1 --format=%H >> .git/after");
  fs.renameSync(path.join(s.bob, NOTE), path.join(s.bob, NEW));
  bob.engine.noteRenames([[NOTE, NEW]]);
  bob.edit("a\nand more\n", NEW);
  bob.edit("new\n", "notes/c.md");
  await bob.commit();
  const all = `D\t${NOTE}\nA\t${NEW}\nA\tnotes/c.md\nend\n`;
  assert.deepEqual([s.read(s.bob, ".git/checked"), s.read(s.bob, ".git/messages")], [all, `D\t${NOTE}\nA\t${NEW}\nend\n${all}`]);
  assert.equal(s.read(s.bob, ".git/after"), `${branchOf(s, "collab")}\n`);
  assert.match(s.git(s.remote, "log", "-2", "--reverse", "--format=%B%x00", "collab"), /^docs\(sync\): .* · 1 files\n\n?Checked-by: hook\n+\0\ndocs\(sync\): .* · 2 files\n\n?Checked-by: hook\n+\0\n$/);
  assert.equal(s.git(s.remote, "show", `collab~1:${NEW}`), "a\n");
  const [first, second] = s.git(s.remote, "log", "-2", "--format=%at %ct %ai", "collab").trim().split("\n");
  assert.equal(first, second);
});

test("a change that was staged by hand and taken back leaves nothing staged behind", async t => {
  const s = scratchRepos();
  t.after(s.cleanup);
  const bob = device(s), added = "notes/never.md";
  t.after(() => bob.engine.stop());
  await bob.commit();
  bob.edit("a\nstaged\n");
  bob.edit("staged, then deleted\n", added);
  s.git(s.bob, "add", "--", NOTE, added);
  bob.edit("a\n");
  fs.unlinkSync(path.join(s.bob, added));
  const tip = branchOf(s, "collab"), status = await bob.commit();
  assert.equal(status.state, "synced", status.detail);
  assert.equal(branchOf(s, "collab"), tip, "there is nothing to commit");
  assert.equal(s.git(s.bob, "status", "--porcelain"), "");
});

test("a link that this device keeps as a text file is listed as not synced and does not keep Sync busy", async t => {
  const s = scratchRepos(), link = "notes/link.md";
  t.after(s.cleanup);
  s.write(s.maint, link, "a.md");
  s.git(s.maint, "update-index", "--add", "--cacheinfo", `120000,${s.git(s.maint, "hash-object", "-w", link).trim()},${link}`);
  s.git(s.maint, "commit", "-q", "-m", "a link");
  s.git(s.maint, "push", "-q", "origin", "collab");
  s.git(s.bob, "config", "core.symlinks", "false");
  const bob = device(s);
  t.after(() => bob.engine.stop());
  await bob.commit();
  assert.equal(s.read(s.bob, link), "a.md");
  bob.edit("b.md", link);
  bob.edit("a\nbob\n");
  const status = await bob.commit();
  assert.equal(status.state, "synced", status.detail);
  assert.deepEqual(status.skipped, [{ path: link, reason: "symbolic link" }]);
  assert.equal(bob.engine.dirty, false);
  assert.deepEqual([s.remoteText(NOTE), s.remoteText(link)], ["a\nbob\n", "a.md"]);
});

test("a file that cannot be read waits by itself, is listed with the reason, and goes out once it can be read", { skip: process.platform === "win32" || process.getuid() === 0 }, async t => {
  const s = scratchRepos(), locked = "notes/recording.mp4", file = path.join(s.bob, locked);
  t.after(() => { fs.chmodSync(file, 0o644); s.cleanup(); });
  const bob = device(s);
  t.after(() => bob.engine.stop());
  await bob.commit();
  bob.edit("still recording\n", locked);
  fs.chmodSync(file, 0o000);
  bob.edit("a\nbob\n");
  s.commitAs(s.maint, "the team goes on", { "README.md": "by the team\n" });
  const status = await bob.commit();
  assert.equal(status.state, "synced", status.detail);
  assert.deepEqual(status.skipped, [{ path: locked, reason: "cannot be read: another program has the file open, or this device may not read it; Orbit Sync tries again by itself" }]);
  assert.deepEqual([s.remoteText(NOTE), s.read(s.bob, "README.md"), s.remoteText(locked)], ["a\nbob\n", "by the team\n", null]);
  fs.chmodSync(file, 0o644);
  assert.deepEqual((await (bob.engine.touch(locked), bob.commit())).skipped, []);
  assert.equal(s.remoteText(locked), "still recording\n");
});

test("what is written after sync was switched off at any moment of a commit stays on the device, and what was committed before still goes out", async () => {
  const s = scratchRepos();
  try {
    const counted = device(s), later = "notes/later.md", outcomes = new Set();
    counted.edit("a\nundisturbed\n");
    await counted.commit();
    for (let step = 0; step < counted.ran; step++) {
      const before = s.remoteText(NOTE), edit = `a\nedit ${step}\n`, bob = device(s);
      let next = "";
      bob.edit(edit);
      await bob.commit(step, args => { next = args[0]; void bob.engine.retire(); s.write(s.bob, NOTE, `${edit}typed later\n`); s.write(s.bob, later, `later ${step}\n`); });
      const note = s.remoteText(NOTE);
      assert.ok(note === before || note === edit, `switched off before git ${next}: ${JSON.stringify(note)}`);
      assert.notEqual(s.remoteText(later), `later ${step}\n`, `switched off before git ${next}`);
      outcomes.add(note === edit);
    }
    assert.deepEqual([...outcomes].sort(), [false, true]);
    await device(s).commit();
    assert.deepEqual([NOTE, later].map(s.remoteText), [NOTE, later].map(file => s.read(s.bob, file)), "switched on again, everything arrives");
  } finally { s.cleanup(); }
});

test("what is written after sync was switched off during its last fetch stays on the device, also when the team changed the same note", async () => {
  const s = scratchRepos();
  try {
    let engine = null, off = false;
    const git = gitWith(s.env, s.bob, args => {
      if (args[0] !== "fetch" || off) return null;
      off = true;
      s.commitAs(s.maint, "the team's change", { [NOTE]: "from the team\n" });
      void engine.retire();
      s.write(s.bob, NOTE, "typed later\n");
      s.write(s.bob, "notes/later.md", "later\n");
      return null;
    });
    engine = engineFor(s, s.bob, { git });
    await engine.start();
    assert.equal(off, true);
    assert.deepEqual([NOTE, "notes/later.md"].map(s.remoteText), ["from the team\n", null]);
    assert.deepEqual([NOTE, "notes/later.md"].map(file => s.read(s.bob, file)), ["typed later\n", "later\n"], "the member's text stays where it is");
  } finally { s.cleanup(); }
});

test("a file that is in the way of a pull stays where it is once sync was switched off", async () => {
  const s = scratchRepos(), FILE = ".scratch/notes.txt";
  try {
    let engine = null, off = false;
    const git = gitWith(s.env, s.bob, args => {
      if (args[0] !== "fetch" || off) return null;
      off = true;
      s.commitAs(s.maint, "a hidden folder by hand", { [FILE]: "the team's\n" });
      void engine.retire();
      return null;
    });
    engine = engineFor(s, s.bob, { git });
    s.write(s.bob, FILE, "bob's own\n");
    await engine.start();
    assert.equal(off, true);
    assert.equal(s.read(s.bob, FILE), "bob's own\n");
    assert.deepEqual(engine.status().setAside, []);
  } finally { s.cleanup(); }
});

test("temporary store files stay local even if staged, while a member's own .tmp and completed records go out", async t => {
  const s = scratchRepos();
  t.after(s.cleanup);
  const bob = device(s), id = "11111111-1111-4111-8111-111111111111";
  t.after(() => bob.engine.stop());
  const event = `Collaboration/log/staging/event-${id}.json.tmp`, pack = `Collaboration/log/packs/events/${id}.index.json.tmp`;
  const flag = `Agent/collaboration/staging/flag-${id}.json.tmp`, note = "notes/draft.tmp", final = `Collaboration/log/events/2026-01/${id}.json`;
  for (const file of [event, flag, pack]) s.write(s.bob, file, "not published\n");
  s.git(s.bob, "add", "--", flag, pack);
  bob.edit("my note\n", note);
  const status = await bob.commit();
  assert.equal(status.state, "synced", status.detail);
  assert.equal(s.remoteText(note), "my note\n");
  assert.deepEqual(status.skipped, []);
  assert.equal(s.git(s.bob, "diff", "--cached", "--name-only"), "");
  for (const file of [event, flag, pack]) {
    assert.equal(s.remoteText(file), null, file);
    assert.equal(s.read(s.bob, file), "not published\n");
  }
  fs.unlinkSync(path.join(s.bob, event));
  bob.edit("published\n", final);
  await bob.engine.cycle("manual");
  assert.equal(s.remoteText(final), "published\n");
  assert.equal(s.git(s.remote, "log", "--oneline", "collab", "--", event, flag, pack), "");
});

test("Sync removes an old temporary file from the team folder without publishing new work under that name", async t => {
  const s = scratchRepos();
  t.after(s.cleanup);
  const file = "collaboration/state/accounts/bob/notify--device.json.99.x.tmp";
  s.commitAs(s.bob, "left over from a previous build", { [file]: "old\n" });
  const bob = device(s);
  t.after(() => bob.engine.stop());
  bob.edit("new\n", file);
  s.git(s.bob, "add", "--", file);
  await bob.engine.cycle("manual");
  assert.equal(s.remoteText(file), "old\n");
  assert.equal(s.git(s.bob, "diff", "--cached", "--name-only"), "");
  fs.unlinkSync(path.join(s.bob, file));
  bob.engine.touch(file);
  await bob.engine.cycle("manual");
  assert.equal(s.remoteText(file), null);
});

test("a device that signs every commit with OpenPGP keeps signing them, and what needs no signature goes out without one while it cannot", async () => {
  const s = scratchRepos();
  try {
    const gpg = path.join(s.root, "gpg.sh");
    const sign = body => { fs.writeFileSync(gpg, `#!/bin/sh\n${body}\n`); fs.chmodSync(gpg, 0o755); };
    s.git(s.bob, "config", "commit.gpgsign", "true"); s.git(s.bob, "config", "gpg.program", gpg);
    const bob = device(s);
    await bob.commit();
    sign("cat > /dev/null; exit 2");
    bob.edit("a\nbob\n");
    assert.equal((await bob.commit()).state, "synced");
    assert.equal(s.remoteText(NOTE), "a\nbob\n");
    assert.doesNotMatch(s.git(s.remote, "cat-file", "commit", "collab"), /^gpgsig/m);
    bob.engine.signing.failure.at = 0;
    sign("cat > /dev/null; echo '[GNUPG:] SIG_CREATED D 1 8 00 0 0' >&2; echo '-----BEGIN PGP SIGNATURE-----'; echo; echo 'c3ludGhldGlj'; echo '-----END PGP SIGNATURE-----'");
    bob.edit("a\nbob again\n");
    await bob.commit();
    assert.equal(s.remoteText(NOTE), "a\nbob again\n");
    assert.match(s.git(s.remote, "cat-file", "commit", "collab"), /^gpgsig -----BEGIN PGP SIGNATURE-----/m);
  } finally { s.cleanup(); }
});
