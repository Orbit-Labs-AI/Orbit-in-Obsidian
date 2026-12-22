"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { createMockObsidian, loadDecisionModule } = require("./helpers/mock-env.cjs");

const GIT_MODULE = "../../orbit-core/node/git-history";
const ID_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ID_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ID_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const fence = (id, prefix = "") => ["```orbit-decision", JSON.stringify({ id }), "```"].map(line => `${prefix}${line}`).join("\n");

function fakeTimers() {
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  const pending = new Map();
  let next = 1, armed = 0, cleared = 0;
  globalThis.setTimeout = (fn, ms) => { const id = next++; armed++; pending.set(id, { fn, ms }); return id; };
  globalThis.clearTimeout = id => { if (pending.delete(id)) cleared++; };
  return {
    get armed() { return armed; },
    get cleared() { return cleared; },
    get pending() { return pending.size; },
    runAll() { for (const [id, entry] of [...pending]) { pending.delete(id); entry.fn(); } },
    restore() { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; },
  };
}

function createWorld({ notes = {}, stored = null, decisions = [], deleted = [], lifecycle = true, gitTexts = {}, gitAvailable = true, folderDecisions = [] } = {}) {
  const obsidian = createMockObsidian();
  const files = new Map();
  const reads = [];
  const saved = [];
  const writes = [];
  const gitCalls = [];
  let gitInstances = 0;
  const addFile = (filePath, { text = "", mtime = 1, size, sections } = {}) => {
    const file = new obsidian.TFile(filePath);
    file.stat = { mtime, size: size ?? text.length, ctime: 1 };
    files.set(filePath, { file, text, sections });
    return file;
  };
  for (const [filePath, note] of Object.entries(notes)) addFile(filePath, note);
  for (const id of folderDecisions) addFile(`Collaboration/Decisions/${id}.md`, { text: fence(id), sections: [{ type: "code" }] });
  const refuse = name => () => { writes.push(name); throw new Error(`${name} is not allowed`); };
  const storage = new Map(stored ? [["orbit-decisions-homes", stored]] : []);
  const api = {
    version: 1,
    workspace: { version: 1 },
    getActor: () => "alice",
    refresh: async () => {},
    list: kind => (kind === "decision" ? decisions.map(id => ({ id, kind: "decision", values: {} })) : []),
    get: () => null,
    mutate: async () => null,
    errors: () => [],
    documentLifecycle: lifecycle ? {
      version: 1,
      status: filePath => (deleted.includes(filePath) ? { state: "deleted", at: 5, by: "bob", commit: "f".repeat(40) } : { state: "live" }),
      deletedPaths: () => [...deleted],
    } : undefined,
  };
  const app = {
    vault: {
      getMarkdownFiles: () => [...files.values()].map(entry => entry.file),
      getAbstractFileByPath: filePath => files.get(filePath)?.file || null,
      cachedRead: async file => { reads.push(file.path); return files.get(file.path)?.text ?? ""; },
      create: refuse("create"),
      modify: refuse("modify"),
      process: refuse("process"),
      adapter: { getBasePath: () => "/vault", write: refuse("adapter.write") },
    },
    metadataCache: { getFileCache: file => { const sections = files.get(file.path)?.sections; return sections ? { sections } : null; } },
    loadLocalStorage: key => (storage.has(key) ? JSON.parse(JSON.stringify(storage.get(key))) : null),
    saveLocalStorage: (key, value) => { saved.push(key); storage.set(key, JSON.parse(JSON.stringify(value))); },
    plugins: { plugins: { "orbit-identity": { api } } },
  };
  class FakeGit {
    constructor() { gitInstances++; }
    async available() { gitCalls.push("available"); return gitAvailable; }
    async blobs(specs) {
      return new Map(specs.map(spec => {
        const [revision, filePath] = [spec.slice(0, 41), spec.slice(42)], text = gitTexts[filePath];
        assert.match(revision, /^[0-9a-f]{40}\^$/, "the text before the deletion");
        gitCalls.push(`read ${filePath}`);
        return [spec, text === undefined ? { missing: true } : { text }];
      }));
    }
    dispose() { gitCalls.push("dispose"); }
  }
  const logged = [];
  const plugin = { app, logger: { info: (event, data) => logged.push(["info", event, data]), warn: (event, data) => logged.push(["warn", event, data]) } };
  const homes = loadDecisionModule("homes.js", obsidian, { [GIT_MODULE]: { GitHistory: FakeGit, gitBinary: async () => "git" } });
  return { obsidian, files, addFile, reads, saved, writes, gitCalls, get gitInstances() { return gitInstances; }, storage, app, plugin, homes, logged, api };
}

describe("the block index of decision placements (homes.js)", () => {
  let timers;
  beforeEach(() => { timers = fakeTimers(); });
  afterEach(() => { timers.restore(); });

  it("the block index reads only notes whose size or modification time changed since it last read them", async () => {
    const world = createWorld({ notes: {
      "Notes/vote.md": { text: `Intro\n\n${fence(ID_A)}\n`, mtime: 10, sections: [{ type: "paragraph" }, { type: "code" }] },
      "Notes/code.md": { text: "```js\nlet x;\n```\n", mtime: 11, sections: [{ type: "code" }] },
    } });
    const first = new world.homes.DecisionHomes(world.plugin);
    assert.equal(await first.scan(), true);
    assert.deepEqual(world.reads.sort(), ["Notes/code.md", "Notes/vote.md"]);
    first.dispose();

    world.reads.length = 0;
    const second = new world.homes.DecisionHomes(world.plugin);
    assert.deepEqual(second.ids().get(ID_A), ["Notes/vote.md"], "the persisted index answers before any read");
    assert.equal(await second.scan(), false);
    assert.deepEqual(world.reads, [], "an unchanged vault costs no read at start");

    world.files.get("Notes/code.md").file.stat.mtime = 12;
    world.files.get("Notes/code.md").text = `${fence(ID_B)}\n`;
    const third = new world.homes.DecisionHomes(world.plugin);
    second.dispose();
    assert.equal(await third.scan(), true);
    assert.deepEqual(world.reads, ["Notes/code.md"]);
    assert.deepEqual(third.ids().get(ID_B), ["Notes/code.md"]);
  });

  it("a note whose metadata shows no list, callout, quote or code section is never read", async () => {
    const world = createWorld({ notes: { "Notes/plain.md": { text: "Hello", sections: [{ type: "paragraph" }, { type: "heading" }] } } });
    const homes = new world.homes.DecisionHomes(world.plugin);
    assert.equal(await homes.scan(), false);
    assert.equal(await homes.index(world.files.get("Notes/plain.md").file), false);
    assert.deepEqual(world.reads, []);
  });

  it("votes inside comments are not placements, including saved stamps and deleted pages read from Git", async () => {
    const hidden = "- Draft\n\n%%\n" + fence(ID_A) + "\n%%\n\n<!--\n" + fence(ID_B) + "\n-->\n";
    const visible = "---\ntitle: '%%'\n---\n```md\n%%\n<!--\n```\n\nUse `%%` and `<!--`\n\n" + fence(ID_C);
    const world = createWorld({
      notes: {
        "Notes/draft.md": { text: hidden, sections: [{ type: "list" }, { type: "comment" }, { type: "html" }] },
        "Notes/fresh.md": { text: hidden, sections: [{ type: "list" }] },
        "Notes/live.md": { text: visible, sections: [{ type: "code" }] },
      },
      stored: { schema: 1, paths: { "Notes/draft.md": [ID_A] }, stamps: { "Notes/draft.md": "1:" + hidden.length } },
      decisions: [ID_A, ID_B, ID_C], deleted: ["Notes/gone.md"], gitTexts: { "Notes/gone.md": hidden },
    });
    const homes = new world.homes.DecisionHomes(world.plugin);
    try {
      await homes.scan();
      await homes.fromGit();
      assert.deepEqual([...homes.ids()], [[ID_C, ["Notes/live.md"]]]);
      assert.ok(world.gitCalls.includes("read Notes/gone.md"));
    } finally { homes.dispose(); }
  });

  it("a vote inside a list item or a callout is indexed like a top-level one", async () => {
    const world = createWorld({ notes: {
      "Notes/list.md": { text: `- Topic\n${fence(ID_A, "  ")}\n`, sections: [{ type: "list" }] },
      "Notes/callout.md": { text: `> [!note] Choice\n${fence(ID_B, "> ")}\n`, sections: [{ type: "callout" }] },
      "Notes/quote.md": { text: `> Quoted\n${fence(ID_C, "> ")}\n`, sections: [{ type: "blockquote" }] },
    } });
    const homes = new world.homes.DecisionHomes(world.plugin);
    await homes.scan();
    assert.deepEqual(homes.ids().get(ID_A), ["Notes/list.md"]);
    assert.deepEqual(homes.ids().get(ID_B), ["Notes/callout.md"]);
    assert.deepEqual(homes.ids().get(ID_C), ["Notes/quote.md"]);
  });

  it("indexing a note without decision blocks reports no change, and a scan arms at most one save timer", async () => {
    const notes = {};
    for (let index = 0; index < 50; index++) notes[`Notes/plain-${index}.md`] = { text: "text", sections: [{ type: "paragraph" }] };
    for (let index = 0; index < 5; index++) notes[`Notes/code-${index}.md`] = { text: "```js\n1\n```", mtime: 3, sections: [{ type: "code" }] };
    const world = createWorld({ notes });
    const homes = new world.homes.DecisionHomes(world.plugin);
    assert.equal(await homes.scan(), false);
    assert.equal(timers.armed, 1, "one coalesced save for the new stamps");
    assert.equal(await homes.index(world.files.get("Notes/plain-0.md").file), false);
    assert.equal(await homes.index(world.files.get("Notes/code-0.md").file), false);
    assert.equal(timers.armed, 1);
  });

  it("the block index lives in this device's local storage, never in the vault, and reads Git only", async () => {
    const world = createWorld({
      notes: { "Notes/live.md": { text: fence(ID_A), sections: [{ type: "code" }] } },
      decisions: [ID_A, ID_B], deleted: ["Notes/gone.md"], gitTexts: { "Notes/gone.md": fence(ID_B) },
    });
    const homes = new world.homes.DecisionHomes(world.plugin);
    await homes.scan();
    assert.equal(await homes.fromGit(), true);
    homes.rename({ path: "Notes/moved.md" }, "Notes/live.md");
    timers.runAll();
    assert.deepEqual(world.writes, [], "no vault write method is called");
    assert.deepEqual([...new Set(world.saved)], ["orbit-decisions-homes"]);
    assert.deepEqual(world.gitCalls, ["available", "read Notes/gone.md", "dispose"]);
    assert.deepEqual(homes.ids().get(ID_B), ["Notes/gone.md"]);
  });

  it("each deleted note is read from Git once, at most HOMES_GIT_BATCH per run, also when two backfills overlap", async () => {
    const deleted = Array.from({ length: 45 }, (_, index) => `Notes/old-${index}.md`);
    const world = createWorld({ decisions: [ID_A], deleted, gitTexts: Object.fromEntries(deleted.map(filePath => [filePath, "no block"])) });
    const homes = new world.homes.DecisionHomes(world.plugin);
    const first = homes.fromGit(), second = homes.fromGit();
    assert.equal(first, second, "a call during a run joins it");
    await first;
    const logs = world.gitCalls.filter(call => call.startsWith("read"));
    assert.equal(logs.length, 45);
    assert.equal(new Set(logs).size, 45, "no path is read twice");
    assert.equal(world.gitInstances, 2, "the joined call reruns once for the rest of the batch");
    assert.equal(world.homes.HOMES_GIT_BATCH, 40);
    await homes.fromGit();
    assert.equal(world.gitCalls.filter(call => call.startsWith("read")).length, 45, "checked paths are never read again");
  });

  it("deleting a restored page keeps its placements, but restoring it without the block clears them", async () => {
    const path = "Notes/vote.md", note = { text: fence(ID_A), sections: [{ type: "code" }] };
    const world = createWorld({ decisions: [ID_A], deleted: [path], gitTexts: { [path]: note.text } });
    const homes = new world.homes.DecisionHomes(world.plugin);
    for (let i = 0; i < 2; i++) {
      const file = world.addFile(path, note);
      await homes.index(file);
      assert.ok(!homes.bound(ID_A));
      world.files.delete(path);
      assert.ok(homes.remove(file));
      assert.equal(homes.stamps.has(path), false);
      await homes.fromGit();
      assert.equal(homes.bound(ID_A)?.path, path);
    }
    assert.equal(world.gitInstances, 2, "the last text is read once for each deletion");
    homes.dispose();
    const restarted = new world.homes.DecisionHomes(world.plugin);
    assert.equal(restarted.bound(ID_A)?.path, path);
    world.addFile(path, { ...note, text: fence(ID_B) });
    await restarted.scan();
    assert.ok(!restarted.ids().has(ID_A));
    assert.deepEqual(restarted.ids().get(ID_B), [path]);
  });

  it("a successful Git lookup covers one deletion, not an earlier build's failed lookup or a later deletion of the same path", async () => {
    const path = "Notes/old.md", gitTexts = { [path]: "No block" };
    const world = createWorld({ decisions: [ID_A], deleted: [path], gitTexts, stored: { schema: 1, checked: [path] } });
    const homes = new world.homes.DecisionHomes(world.plugin);
    await homes.fromGit();
    assert.equal(world.gitInstances, 1);
    homes.dispose();
    const restarted = new world.homes.DecisionHomes(world.plugin);
    await restarted.fromGit();
    assert.equal(world.gitInstances, 1);
    gitTexts[path] = fence(ID_A);
    world.api.documentLifecycle.status = () => ({ state: "deleted", at: 7, commit: "a".repeat(40) });
    assert.ok(await restarted.fromGit());
    assert.equal(restarted.bound(ID_A)?.at, 7);
  });

  it("a failed Git read reports counts only and retries at the next start, not in the same session", async () => {
    const world = createWorld({ decisions: [ID_A], deleted: ["Notes/secret plan.md"], gitTexts: { "Notes/secret plan.md": fence(ID_A) } });
    const homes = new world.homes.DecisionHomes(world.plugin);
    homes.lastText = async () => { throw new Error("fatal: bad object"); };
    assert.equal(await homes.fromGit(), false);
    const reported = world.logged.filter(([level]) => level === "warn");
    assert.deepEqual(reported, [["warn", "decisions.homes-git-reads-failed", { paths: 1, failures: 1 }]]);
    assert.equal(JSON.stringify(world.logged).includes("secret plan"), false, "no note path or text reaches diagnostics");
    assert.equal(await homes.fromGit(), false);
    assert.equal(world.gitInstances, 1);
    homes.dispose();
    const next = new world.homes.DecisionHomes(world.plugin);
    assert.ok(await next.fromGit());
    assert.equal(next.bound(ID_A)?.path, "Notes/secret plan.md");
  });

  it("a deleted page holds the votes of its last text in Git, whatever an earlier build or an earlier text left in the index", async () => {
    const path = "Notes/draft.md", hidden = `- Draft\n\n%%\n${fence(ID_A)}\n%%\n`;
    for (const [last, stored] of [
      [hidden, { schema: 1, paths: { [path]: [ID_A] }, checked: [path] }],
      [hidden, { schema: 1, visibleOnly: true, paths: { [path]: [ID_A] }, checked: [path], deletions: { [path]: "" } }],
      [fence(ID_B), { schema: 1, visibleOnly: true, paths: { [path]: [ID_A] } }],
    ]) {
      const world = createWorld({ stored, decisions: [ID_A, ID_B], deleted: [path], gitTexts: { [path]: last } }), held = last === hidden ? null : path;
      const homes = new world.homes.DecisionHomes(world.plugin);
      await homes.scan();
      assert.equal(homes.bound(ID_A)?.path, path, "what was known stays until the text has been read");
      assert.equal(await homes.fromGit(), true);
      assert.deepEqual([homes.bound(ID_A), homes.bound(ID_B)?.path || null], [null, held]);
      homes.dispose();
      const restarted = new world.homes.DecisionHomes(world.plugin);
      await restarted.scan();
      assert.equal(await restarted.fromGit(), false);
      assert.deepEqual([restarted.bound(ID_A), restarted.bound(ID_B)?.path || null], [null, held]);
      assert.equal(world.gitInstances, 1, "one deletion is read once");
      restarted.dispose();
    }
  });

  it("a vote that the last text of its known page no longer holds is looked for in the other deleted pages at once", async () => {
    const [known, other] = ["Notes/known.md", "Notes/other.md"];
    const world = createWorld({ stored: { schema: 1, visibleOnly: true, paths: { [known]: [ID_A] } }, decisions: [ID_A], deleted: [other, known], gitTexts: { [known]: "No block", [other]: fence(ID_A) } });
    const homes = new world.homes.DecisionHomes(world.plugin);
    await homes.scan();
    await homes.fromGit();
    assert.equal(homes.bound(ID_A)?.path, other);
    homes.dispose();
  });

  it("a deleted page keeps its votes while Git cannot give its last text, and a failed read is tried again at the next start", async () => {
    const path = "Notes/old.md", stored = { schema: 1, paths: { [path]: [ID_A] }, checked: [path] };
    const failing = createWorld({ stored, decisions: [ID_A], deleted: [path], gitTexts: { [path]: "No block" } });
    const first = new failing.homes.DecisionHomes(failing.plugin);
    first.lastText = async () => { throw new Error("fatal: bad object"); };
    await first.scan();
    assert.equal(await first.fromGit(), false);
    assert.equal(first.bound(ID_A)?.path, path);
    first.dispose();
    const second = new failing.homes.DecisionHomes(failing.plugin);
    await second.scan();
    assert.equal(await second.fromGit(), true);
    assert.equal(second.bound(ID_A), null);
    second.dispose();
    for (const world of [createWorld({ stored, decisions: [ID_A], deleted: [path] }), createWorld({ stored, decisions: [ID_A], deleted: [path], gitAvailable: false })]) {
      const homes = new world.homes.DecisionHomes(world.plugin);
      await homes.scan();
      assert.equal(await homes.fromGit(), false);
      assert.equal(homes.bound(ID_A)?.path, path, "a clone without that history, or without Git");
      homes.dispose();
    }
    const homes = new failing.homes.DecisionHomes(failing.plugin), last = blob => homes.lastText({ blobs: async specs => new Map(specs.map(spec => [spec, blob])) }, { commit: "f".repeat(40), path });
    assert.deepEqual([await last({ tooLarge: true }), await last({ text: "" })], [null, ""], "too large to read is no answer, an emptied page is one");
    homes.dispose();
  });

  it("whoever asked is told which votes to ask about again, and a start that changes nothing tells nobody", async () => {
    const page = "Notes/live.md", copy = "Notes/copy.md", gone = "Notes/gone.md", note = { text: fence(ID_A), sections: [{ type: "code" }] };
    const world = createWorld({ stored: { schema: 1, visibleOnly: true, paths: { [copy]: [ID_A], [gone]: [ID_A] } }, decisions: [ID_A], deleted: [gone], gitTexts: { [gone]: fence(ID_A) } });
    const told = [], follow = () => new world.homes.DecisionHomes(world.plugin, ids => told.push(ids)), since = () => told.splice(0);
    const homes = follow();
    assert.equal(homes.bound(ID_A), undefined, "a page that is not there may still come");
    await homes.scan();
    assert.deepEqual([since(), homes.bound(ID_A)?.path], [[[ID_A]], gone], "the first complete reading decides");
    const file = world.addFile(page, note);
    await homes.index(file);
    assert.deepEqual([since(), homes.bound(ID_A)], [[[ID_A]], null], "the vote came into a page");
    await homes.index(file);
    await homes.fromGit();
    assert.deepEqual(since(), [], "nothing changed");
    world.files.delete(page);
    homes.remove(file);
    assert.deepEqual([since(), homes.bound(ID_A)?.path], [[[ID_A]], gone], "its page went away");
    await homes.index(world.addFile(page, note));
    assert.deepEqual([since(), homes.bound(ID_A)], [[[ID_A]], null], "the same page came back");
    const entry = world.files.get(page), sections = entry.sections;
    world.files.delete(page);
    entry.file.path = "Notes/renamed.md";
    world.files.set(entry.file.path, { ...entry, sections: null });
    homes.rename(entry.file, page);
    assert.deepEqual(since(), [[ID_A]], "its page has another name, before Obsidian has read it again");
    world.files.get(entry.file.path).sections = sections;
    homes.dispose();
    const restarted = follow();
    await restarted.scan();
    await restarted.fromGit();
    assert.deepEqual(since(), []);
    restarted.dispose();
  });

  it("a missing Git is probed once per session", async () => {
    const world = createWorld({ decisions: [ID_A], deleted: ["Notes/gone.md"], gitAvailable: false });
    const homes = new world.homes.DecisionHomes(world.plugin);
    assert.equal(await homes.fromGit(), false);
    assert.equal(await homes.fromGit(), false);
    assert.equal(world.gitInstances, 1);
  });

  it("the Git backfill is skipped while every decision has a known placement or a reference note", async () => {
    const world = createWorld({
      notes: { "Notes/live.md": { text: fence(ID_A), sections: [{ type: "code" }] } },
      folderDecisions: [ID_B], decisions: [ID_A, ID_B], deleted: ["Notes/gone.md"],
    });
    const homes = new world.homes.DecisionHomes(world.plugin);
    await homes.scan();
    assert.equal(await homes.fromGit(), false);
    assert.equal(world.gitInstances, 0, "no Git process starts");
  });

  it("the saved index keeps the shape the installed build reads, and a record of the installed build loads", async () => {
    const world = createWorld({
      stored: { schema: 1, paths: { "Notes/gone.md": [ID_A], "Notes/bad.md": ["not-an-id"] }, checked: ["Notes/older.md"] },
      notes: { "Notes/live.md": { text: fence(ID_B), mtime: 4, sections: [{ type: "code" }] } },
    });
    const homes = new world.homes.DecisionHomes(world.plugin);
    assert.deepEqual(homes.ids().get(ID_A), ["Notes/gone.md"]);
    assert.equal(homes.ids().has("not-an-id"), false);
    await homes.scan();
    assert.deepEqual(world.reads, ["Notes/live.md"], "a record without stamps reads every candidate once");
    homes.dispose();
    const record = world.storage.get("orbit-decisions-homes");
    assert.equal(record.schema, 1);
    assert.deepEqual(record.paths, { "Notes/gone.md": [ID_A], "Notes/live.md": [ID_B] });
    assert.deepEqual(record.checked, ["Notes/older.md"]);
    assert.deepEqual(record.stamps, { "Notes/live.md": `4:${fence(ID_B).length}` });
  });

  it("dispose writes pending changes at once and leaves no timer", async () => {
    const world = createWorld({ notes: { "Notes/live.md": { text: fence(ID_A), sections: [{ type: "code" }] } } });
    const homes = new world.homes.DecisionHomes(world.plugin);
    await homes.scan();
    assert.equal(timers.pending, 1);
    homes.dispose();
    assert.equal(timers.pending, 0);
    assert.deepEqual(world.saved, ["orbit-decisions-homes"]);
    homes.save();
    assert.equal(timers.pending, 0, "a disposed index arms nothing");
  });

  it("a renamed note keeps its placements and its stamp under the new path", async () => {
    const world = createWorld({ notes: { "Notes/a.md": { text: fence(ID_A), mtime: 7, sections: [{ type: "code" }] } } });
    const homes = new world.homes.DecisionHomes(world.plugin);
    await homes.scan();
    homes.rename({ path: "Notes/b.md" }, "Notes/a.md");
    assert.deepEqual(homes.ids().get(ID_A), ["Notes/b.md"]);
    assert.equal(homes.stamps.get("Notes/b.md"), `7:${fence(ID_A).length}`);
    assert.equal(homes.stamps.has("Notes/a.md"), false);
  });

  it("a decision whose every placement was deleted, without a reference note, is bound to its newest deletion", async () => {
    const world = createWorld({ stored: { schema: 1, paths: { "Notes/gone.md": [ID_A] }, checked: [] }, deleted: ["Notes/gone.md"] });
    const homes = new world.homes.DecisionHomes(world.plugin);
    assert.deepEqual(homes.bound(ID_A), { path: "Notes/gone.md", at: 5, by: "bob", commit: "f".repeat(40) });
    world.addFile("Notes/gone.md", { text: fence(ID_A) });
    assert.equal(homes.bound(ID_A), null, "a live note keeps the decision unbound");
  });
});
