"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createObsidian } = require("../../orbit-testkit/index.mjs");
const { blockOf } = require("./helpers/decision-host.cjs");
const { gitAnswering } = require("./helpers/vote-pages.cjs");

const ID_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", ID_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", ID_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const STORED = "orbit-decisions-homes", DELETED = { state: "deleted", at: 5, by: "bob", commit: "f".repeat(40) };
const within = (id, prefix) => blockOf(id).replace(/^(?=.)/gm, prefix);
const stampOf = ({ stat }) => `${stat.mtime}:${stat.size}`;

async function pages(t, { notes = {}, stored = null, decisions = [], deleted = [], gitTexts = {}, gitAvailable = true } = {}) {
  const git = gitAnswering(path => gitTexts[path], { available: gitAvailable }), reads = [], logged = [], open = [];
  const host = createObsidian({ files: notes, overrides: git.overrides }), { app, vault, clock, dom } = host, { cachedRead } = vault;
  const documentLifecycle = { version: 1, status: path => (deleted.includes(path) ? DELETED : { state: "live" }), deletedPaths: () => [...deleted] };
  app.plugins.plugins["orbit-identity"] = { api: {
    version: 1, workspace: { version: 1 }, getActor: () => "alice", refresh: async () => {}, get: () => null, mutate: async () => null, errors: () => [], documentLifecycle,
    list: kind => (kind === "decision" ? decisions.map(id => ({ id, kind, values: {} })) : []),
  } };
  await clock.until(host.start());
  await clock.advance(100);
  if (stored) app.saveLocalStorage(STORED, stored);
  vault.cachedRead = file => { reads.push(file.path); return cachedRead.call(vault, file); };
  const { DecisionHomes, HOMES_GIT_BATCH } = host.sandbox().source("orbit-decisions/src/homes.js"), logger = Object.fromEntries(["info", "warn"].map(level => [level, (event, data) => logged.push([level, event, data])]));
  t.after(async () => {
    for (const homes of open) homes.dispose();
    await host.dispose();
    await clock.settle();
    clock.assertIdle();
  });
  const settled = async work => { const answer = await clock.until(work); await clock.advance(100); return answer; };
  return {
    app, vault, clock, git, reads, logged, documentLifecycle, HOMES_GIT_BATCH,
    notes: () => Object.fromEntries(Object.entries(host.disk.tree("")).filter(([path]) => !path.startsWith("."))),
    start(onChange) { const homes = new DecisionHomes({ app, logger }, onChange); open.push(homes); return homes; },
    file: path => vault.getFileByPath(path),
    saved: () => app.loadLocalStorage(STORED),
    savedKeys: () => Object.keys(dom.localStorage),
    waitingSaves: () => clock.pending().filter(({ callback }) => String(callback).includes("saveTimer")).length,
    gitReads: () => git.calls.filter(call => call.startsWith("read")),
    async write(path, text) {
      const file = vault.getFileByPath(path), folder = path.slice(0, path.lastIndexOf("/"));
      if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
      return settled(file ? vault.modify(file, text) : vault.create(path, text));
    },
    remove: path => settled(vault.delete(vault.getFileByPath(path))),
    rename: (path, to) => settled(host.fileManager.renameFile(vault.getFileByPath(path), to)),
  };
}

describe("the block index of decision placements (homes.js)", () => {
  it("the block index reads only notes whose size or modification time changed since it last read them", async t => {
    const world = await pages(t, { notes: { "Notes/vote.md": "Intro\n\n" + blockOf(ID_A), "Notes/code.md": "```js\nlet x;\n```\n" } }), first = world.start();
    assert.equal(await first.scan(), true);
    assert.deepEqual(world.reads.splice(0).sort(), ["Notes/code.md", "Notes/vote.md"]);
    first.dispose();

    const second = world.start();
    assert.deepEqual(second.ids().get(ID_A), ["Notes/vote.md"], "the persisted index answers before any read");
    assert.equal(await second.scan(), false);
    assert.deepEqual(world.reads, [], "an unchanged vault costs no read at start");
    second.dispose();

    await world.write("Notes/code.md", blockOf(ID_B));
    const third = world.start();
    assert.equal(await third.scan(), true);
    assert.deepEqual(world.reads, ["Notes/code.md"]);
    assert.deepEqual(third.ids().get(ID_B), ["Notes/code.md"]);
  });

  it("a note whose metadata shows no list, callout, quote or code section is never read", async t => {
    const world = await pages(t, { notes: { "Notes/plain.md": "Hello\n\n# Heading\n" } }), homes = world.start();
    assert.equal(await homes.scan(), false);
    assert.equal(await homes.index(world.file("Notes/plain.md")), false);
    assert.deepEqual(world.reads, []);
  });

  it("votes inside comments are not placements, including saved stamps and deleted pages read from Git", async t => {
    const hidden = "- Draft\n\n%%\n" + blockOf(ID_A) + "%%\n\n<!--\n" + blockOf(ID_B) + "-->\n";
    const visible = "---\ntitle: '%%'\n---\n```md\n%%\n<!--\n```\n\nUse `%%` and `<!--`\n\n" + blockOf(ID_C);
    const world = await pages(t, { notes: { "Notes/draft.md": hidden, "Notes/fresh.md": hidden, "Notes/live.md": visible }, decisions: [ID_A, ID_B, ID_C], deleted: ["Notes/gone.md"], gitTexts: { "Notes/gone.md": hidden } });
    world.app.saveLocalStorage(STORED, { schema: 1, paths: { "Notes/draft.md": [ID_A] }, stamps: { "Notes/draft.md": stampOf(world.file("Notes/draft.md")) } });
    const homes = world.start();
    await homes.scan();
    await homes.fromGit();
    assert.deepEqual([...homes.ids()], [[ID_C, ["Notes/live.md"]]]);
    assert.deepEqual(world.gitReads(), ["read Notes/gone.md"]);
  });

  it("a vote inside a list item or a callout is indexed like a top-level one", async t => {
    const world = await pages(t, { notes: {
      "Notes/list.md": "- Topic\n" + within(ID_A, "  "), "Notes/callout.md": "> [!note] Choice\n" + within(ID_B, "> "), "Notes/quote.md": "> Quoted\n" + within(ID_C, "> "),
    } }), homes = world.start();
    await homes.scan();
    assert.deepEqual([ID_A, ID_B, ID_C].map(id => homes.ids().get(id)), [["Notes/list.md"], ["Notes/callout.md"], ["Notes/quote.md"]]);
  });

  it("indexing a note without decision blocks reports no change, and a scan arms at most one save timer", async t => {
    const many = (count, name, text) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`Notes/${name}-${index}.md`, text]));
    const world = await pages(t, { notes: { ...many(50, "plain", "text"), ...many(5, "code", "```js\n1\n```") } }), homes = world.start();
    assert.equal(await homes.scan(), false);
    assert.equal(world.waitingSaves(), 1, "one coalesced save for the new stamps");
    for (const name of ["plain", "code"]) assert.equal(await homes.index(world.file(`Notes/${name}-0.md`)), false);
    assert.equal(world.waitingSaves(), 1);
  });

  it("the block index lives in this device's local storage, never in the vault, and reads Git only", async t => {
    const world = await pages(t, { notes: { "Notes/live.md": blockOf(ID_A) }, decisions: [ID_A, ID_B], deleted: ["Notes/gone.md"], gitTexts: { "Notes/gone.md": blockOf(ID_B) } });
    const homes = world.start(), before = world.notes();
    await homes.scan();
    assert.equal(await homes.fromGit(), true);
    homes.rename({ path: "Notes/moved.md" }, "Notes/live.md");
    await world.clock.advance(1000);
    assert.deepEqual(world.notes(), before, "no file of the vault changes");
    assert.deepEqual(world.savedKeys().map(key => key.replace(/^test-/, "")), [STORED]);
    assert.deepEqual(world.git.calls, ["available", "read Notes/gone.md", "dispose"]);
    assert.deepEqual(homes.ids().get(ID_B), ["Notes/gone.md"]);
  });

  it("each deleted note is read from Git once, at most HOMES_GIT_BATCH per run, also when two backfills overlap", async t => {
    const deleted = Array.from({ length: 45 }, (_, index) => `Notes/old-${index}.md`);
    const world = await pages(t, { decisions: [ID_A], deleted, gitTexts: Object.fromEntries(deleted.map(path => [path, "no block"])) }), homes = world.start();
    const first = homes.fromGit(), second = homes.fromGit();
    assert.ok(first === second, "a call during a run joins it");
    await first;
    assert.equal(world.gitReads().length, 45);
    assert.equal(new Set(world.gitReads()).size, 45, "no path is read twice");
    assert.equal(world.git.instances, 2, "the joined call reruns once for the rest of the batch");
    assert.equal(world.HOMES_GIT_BATCH, 40);
    await homes.fromGit();
    assert.equal(world.gitReads().length, 45, "checked paths are never read again");
  });

  it("deleting a restored page keeps its placements, but restoring it without the block clears them", async t => {
    const path = "Notes/vote.md", world = await pages(t, { decisions: [ID_A], deleted: [path], gitTexts: { [path]: blockOf(ID_A) } }), homes = world.start();
    for (const round of [1, 2]) {
      await world.write(path, blockOf(ID_A));
      const file = world.file(path);
      await homes.index(file);
      assert.ok(!homes.bound(ID_A), `round ${round}`);
      await world.remove(path);
      assert.ok(homes.remove(file));
      assert.equal(homes.stamps.has(path), false);
      await homes.fromGit();
      assert.equal(homes.bound(ID_A)?.path, path);
    }
    assert.equal(world.git.instances, 2, "the last text is read once for each deletion");
    homes.dispose();
    const restarted = world.start();
    assert.equal(restarted.bound(ID_A)?.path, path);
    await world.write(path, blockOf(ID_B));
    await restarted.scan();
    assert.ok(!restarted.ids().has(ID_A));
    assert.deepEqual(restarted.ids().get(ID_B), [path]);
  });

  it("a successful Git lookup covers one deletion, not an earlier build's failed lookup or a later deletion of the same path", async t => {
    const path = "Notes/old.md", gitTexts = { [path]: "No block" }, world = await pages(t, { decisions: [ID_A], deleted: [path], gitTexts, stored: { schema: 1, checked: [path] } });
    const homes = world.start();
    await homes.fromGit();
    assert.equal(world.git.instances, 1);
    homes.dispose();
    const restarted = world.start();
    await restarted.fromGit();
    assert.equal(world.git.instances, 1);
    gitTexts[path] = blockOf(ID_A);
    world.documentLifecycle.status = () => ({ state: "deleted", at: 7, commit: "a".repeat(40) });
    assert.ok(await restarted.fromGit());
    assert.equal(restarted.bound(ID_A)?.at, 7);
  });

  it("a failed Git read reports counts only and retries at the next start, not in the same session", async t => {
    const path = "Notes/secret plan.md", world = await pages(t, { decisions: [ID_A], deleted: [path], gitTexts: { [path]: blockOf(ID_A) } }), homes = world.start();
    homes.lastText = async () => { throw new Error("fatal: bad object"); };
    assert.equal(await homes.fromGit(), false);
    assert.deepEqual(world.logged.filter(([level]) => level === "warn"), [["warn", "decisions.homes-git-reads-failed", { paths: 1, failures: 1 }]]);
    assert.equal(JSON.stringify(world.logged).includes("secret plan"), false, "no note path or text reaches diagnostics");
    assert.equal(await homes.fromGit(), false);
    assert.equal(world.git.instances, 1);
    homes.dispose();
    const next = world.start();
    assert.ok(await next.fromGit());
    assert.equal(next.bound(ID_A)?.path, path);
  });

  it("a deleted page holds the votes of its last text in Git, whatever an earlier build or an earlier text left in the index", async t => {
    const path = "Notes/draft.md", hidden = "- Draft\n\n%%\n" + blockOf(ID_A) + "%%\n", known = { schema: 1, paths: { [path]: [ID_A] } };
    for (const [last, stored] of [
      [hidden, { ...known, checked: [path] }],
      [hidden, { ...known, visibleOnly: true, checked: [path], deletions: { [path]: "" } }],
      [blockOf(ID_B), { ...known, visibleOnly: true }],
    ]) {
      const world = await pages(t, { stored, decisions: [ID_A, ID_B], deleted: [path], gitTexts: { [path]: last } }), held = last === hidden ? null : path, homes = world.start();
      const holders = index => [index.bound(ID_A), index.bound(ID_B)?.path || null];
      await homes.scan();
      assert.equal(homes.bound(ID_A)?.path, path, "what was known stays until the text has been read");
      assert.equal(await homes.fromGit(), true);
      assert.deepEqual(holders(homes), [null, held]);
      homes.dispose();
      const restarted = world.start();
      await restarted.scan();
      assert.equal(await restarted.fromGit(), false);
      assert.deepEqual(holders(restarted), [null, held]);
      assert.equal(world.git.instances, 1, "one deletion is read once");
    }
  });

  it("a vote that the last text of its known page no longer holds is looked for in the other deleted pages at once", async t => {
    const [known, other] = ["Notes/known.md", "Notes/other.md"];
    const world = await pages(t, { stored: { schema: 1, visibleOnly: true, paths: { [known]: [ID_A] } }, decisions: [ID_A], deleted: [other, known], gitTexts: { [known]: "No block", [other]: blockOf(ID_A) } });
    const homes = world.start();
    await homes.scan();
    await homes.fromGit();
    assert.equal(homes.bound(ID_A)?.path, other);
  });

  it("a deleted page keeps its votes while Git cannot give its last text, and a failed read is tried again at the next start", async t => {
    const path = "Notes/old.md", known = { stored: { schema: 1, paths: { [path]: [ID_A] }, checked: [path] }, decisions: [ID_A], deleted: [path] };
    const failing = await pages(t, { ...known, gitTexts: { [path]: "No block" } }), first = failing.start();
    first.lastText = async () => { throw new Error("fatal: bad object"); };
    await first.scan();
    assert.equal(await first.fromGit(), false);
    assert.equal(first.bound(ID_A)?.path, path);
    first.dispose();
    const second = failing.start();
    await second.scan();
    assert.equal(await second.fromGit(), true);
    assert.equal(second.bound(ID_A), null);
    for (const world of [await pages(t, known), await pages(t, { ...known, gitAvailable: false })]) {
      const homes = world.start();
      await homes.scan();
      assert.equal(await homes.fromGit(), false);
      assert.equal(homes.bound(ID_A)?.path, path, "a clone without that history, or without Git");
    }
    const last = blob => second.lastText({ blobs: async specs => new Map(specs.map(spec => [spec, blob])) }, { commit: DELETED.commit, path });
    assert.deepEqual([await last({ tooLarge: true }), await last({ text: "" })], [null, ""], "too large to read is no answer, an emptied page is one");
  });

  it("whoever asked is told which votes to ask about again, and a start that changes nothing tells nobody", async t => {
    const page = "Notes/live.md", copy = "Notes/copy.md", gone = "Notes/gone.md", renamed = "Notes/renamed.md", told = [], since = () => told.splice(0);
    const world = await pages(t, { stored: { schema: 1, visibleOnly: true, paths: { [copy]: [ID_A], [gone]: [ID_A] } }, decisions: [ID_A], deleted: [gone], gitTexts: { [gone]: blockOf(ID_A) } });
    const follow = () => world.start(ids => told.push(ids)), homes = follow(), write = async () => { await world.write(page, blockOf(ID_A)); return world.file(page); };
    assert.equal(homes.bound(ID_A), undefined, "a page that is not there may still come");
    await homes.scan();
    assert.deepEqual([since(), homes.bound(ID_A)?.path], [[[ID_A]], gone], "the first complete reading decides");
    const file = await write();
    await homes.index(file);
    assert.deepEqual([since(), homes.bound(ID_A)], [[[ID_A]], null], "the vote came into a page");
    await homes.index(file);
    await homes.fromGit();
    assert.deepEqual(since(), [], "nothing changed");
    await world.remove(page);
    homes.remove(file);
    assert.deepEqual([since(), homes.bound(ID_A)?.path], [[[ID_A]], gone], "its page went away");
    await homes.index(await write());
    assert.deepEqual([since(), homes.bound(ID_A)], [[[ID_A]], null], "the same page came back");
    const { vault } = world, ref = vault.on("rename", (moved, from) => { homes.rename(moved, from); });
    await world.rename(page, renamed);
    vault.offref(ref);
    assert.deepEqual([since(), homes.ids().get(ID_A)], [[[ID_A]], [copy, gone, renamed]], "its page has another name");
    homes.dispose();
    const restarted = follow();
    await restarted.scan();
    await restarted.fromGit();
    assert.deepEqual(since(), []);
  });

  it("a missing Git is probed once per session", async t => {
    const world = await pages(t, { decisions: [ID_A], deleted: ["Notes/gone.md"], gitAvailable: false }), homes = world.start();
    for (const round of [1, 2]) assert.equal(await homes.fromGit(), false, `round ${round}`);
    assert.equal(world.git.instances, 1);
  });

  it("the Git backfill is skipped while every decision has a known placement or a reference note", async t => {
    const world = await pages(t, { notes: { "Notes/live.md": blockOf(ID_A), [`Agent/collaboration/decisions/${ID_B}.md`]: "The vote's own note, without its block" }, decisions: [ID_A, ID_B], deleted: ["Notes/gone.md"] });
    const homes = world.start();
    await homes.scan();
    assert.deepEqual([...homes.ids().keys()], [ID_A]);
    assert.equal(await homes.fromGit(), false);
    assert.equal(world.git.instances, 0, "no Git process starts");
  });

  it("the saved index keeps the shape the installed build reads, and a record of the installed build loads", async t => {
    const world = await pages(t, {
      stored: { schema: 1, paths: { "Notes/gone.md": [ID_A], "Notes/bad.md": ["not-an-id"] }, checked: ["Notes/older.md"] }, notes: { "Notes/live.md": blockOf(ID_B) },
    }), homes = world.start();
    assert.deepEqual(homes.ids().get(ID_A), ["Notes/gone.md"]);
    assert.equal(homes.ids().has("not-an-id"), false);
    await homes.scan();
    assert.deepEqual(world.reads, ["Notes/live.md"], "a record without stamps reads every candidate once");
    homes.dispose();
    const { schema, paths, checked, stamps } = world.saved();
    assert.deepEqual([schema, paths, checked, stamps], [1, { "Notes/gone.md": [ID_A], "Notes/live.md": [ID_B] }, ["Notes/older.md"], { "Notes/live.md": stampOf(world.file("Notes/live.md")) }]);
  });

  it("dispose writes pending changes at once and leaves no timer", async t => {
    const world = await pages(t, { notes: { "Notes/live.md": blockOf(ID_A) } }), homes = world.start();
    await homes.scan();
    assert.deepEqual([world.waitingSaves(), world.saved()], [1, null]);
    homes.dispose();
    assert.equal(world.waitingSaves(), 0);
    assert.deepEqual(world.saved().paths, { "Notes/live.md": [ID_A] });
    homes.save();
    assert.equal(world.waitingSaves(), 0, "a disposed index arms nothing");
  });

  it("a renamed note keeps its placements and its stamp under the new path", async t => {
    const world = await pages(t, { notes: { "Notes/a.md": blockOf(ID_A) } }), homes = world.start(), stamp = stampOf(world.file("Notes/a.md"));
    await homes.scan();
    await world.rename("Notes/a.md", "Notes/b.md");
    homes.rename(world.file("Notes/b.md"), "Notes/a.md");
    assert.deepEqual(homes.ids().get(ID_A), ["Notes/b.md"]);
    assert.equal(homes.stamps.get("Notes/b.md"), stamp);
    assert.equal(homes.stamps.has("Notes/a.md"), false);
  });

  it("a decision whose every placement was deleted, without a reference note, is bound to its newest deletion", async t => {
    const path = "Notes/gone.md", world = await pages(t, { stored: { schema: 1, paths: { [path]: [ID_A] }, checked: [] }, deleted: [path] }), homes = world.start(), { at, by, commit } = DELETED;
    assert.deepEqual(homes.bound(ID_A), { path, at, by, commit });
    await world.write(path, blockOf(ID_A));
    assert.equal(homes.bound(ID_A), null, "a live note keeps the decision unbound");
  });
});
