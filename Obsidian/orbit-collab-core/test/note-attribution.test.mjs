import assert from "node:assert/strict";
import { test } from "node:test";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { runStateMachine } from "../../orbit-testkit/random.mjs";

const NEW = "Notes/New.md", OLD = "Notes/Old.md", LOCK = ".git/index.lock", LOCAL = ["added", "updated", "Author", "Owner"], WAITS_MS = 15_000;

async function vaultOf({ files = {} } = {}) {
  const clock = createClock({ now: "2026-12-10T12:00:00Z" }), tracked = new Set(Object.keys(files));
  const git = { execFile(file, args, options, done) {
    const known = tracked.has(args.at(-1)), asksOne = args.includes("--error-unmatch");
    queueMicrotask(() => done(asksOne && !known ? Object.assign(new Error("untracked"), { code: 1 }) : null, asksOne ? "" : [...tracked].join("\0")));
  } };
  const host = createObsidian({ files: { "Notes/": "", ".git/": "", ...files }, clock, builtins: { child_process: git } }), { app, vault, disk } = host, { source } = host.sandbox();
  await vault.load();
  const { parse } = source("orbit-core/collab/properties.js"), create = vault.create, refs = [], issues = {}, audits = [];
  const state = { actor: "alice", ready: true, section: "human", over: false };
  const asks = {
    app, ws: { scope: { excludedFolders: [] }, personalPaths: new Set(), assertWrite() {}, audit: async entry => { audits.push(entry); } },
    actor: () => state.actor, access: () => null, allowed: () => true, sectionOf: () => state.section, locationOf: () => null, disposed: () => state.over,
  };
  const pagePeople = new (source("orbit-collab-core/page-people.js").PagePeople)({ ...asks, members: () => [], isAdmin: () => false, validatePath() {}, changed() {} });
  const attribution = new (source("orbit-collab-core/note-attribution.js").NoteAttribution)({
    ...asks, pagePeople, isOn: () => true, ready: () => state.ready, registerEvent: ref => refs.push(ref),
    issue(key, error) { if (error) issues[key] = error.message; else delete issues[key]; },
  });
  attribution.start();
  return {
    clock, vault, disk, tracked, state, issues, audits, attribution, isBare: () => vault.create === create,
    has: path => vault.getFileByPath(path) !== null, properties: path => parse(disk.text(path)).frontmatter, body: path => disk.text(path).replace(/^---\n[\s\S]*?\n---\n/, ""),
    pane(path) {
      const file = vault.getFileByPath(path), { cm, getValue } = createEditor({ text: disk.text(path) }), view = Object.assign(cm, { path });
      cm.focus();
      return {
        file, text: getValue,
        change(insert, event = "input.type", from = getValue().length, to = from) {
          const startState = cm.state;
          cm.dispatch({ changes: { from, to, insert }, userEvent: event });
          attribution.heard({ docChanged: true, view, state: { field: () => ({ file }) }, transactions: [{
            docChanged: true, startState, state: cm.state, isUserEvent: name => event === name || event.startsWith(name + "."),
            changes: { iterChangedRanges: visit => visit(from, to, from, from + insert.length) },
          }] });
        },
      };
    },
    async end() {
      state.over = true;
      attribution.dispose();
      for (const ref of refs) vault.offref(ref);
      await host.dispose();
      clock.assertIdle();
    },
  };
}

test("a new note gets its properties before anybody sees it, and once the module ends Obsidian creates notes as before", async () => {
  const h = await vaultOf();
  await h.clock.until(h.vault.create(NEW, "Plan\n"));
  assert.deepEqual([h.properties(NEW).Author, h.properties(NEW).Owner, h.properties(NEW).added, h.body(NEW)], [["alice"], "alice", "2026-12-10", "Plan\n"]);
  assert.deepEqual(h.audits.map(({ action, path }) => [action, path]), [["new-note-attribution", NEW]]);
  h.state.ready = false;
  await h.clock.until(h.vault.create("Notes/Late.md", "Late\n"));
  await h.end();
  assert.ok(h.isBare());
  assert.equal(h.disk.text("Notes/Late.md"), "Late\n");
});

test("who types in a note is credited once it rests, from the text on the disk; what comes from elsewhere credits nobody", async t => {
  const page = "---\nadded: 2026-12-01\nupdated: 2026-12-01\nAuthor: bob\nOwner: bob\n---\nPlan\n", h = await vaultOf({ files: { [OLD]: page, "Notes/Other.md": page } });
  t.after(h.end);
  const typed = h.pane(OLD), other = h.pane("Notes/Other.md");
  typed.change("typed\n");
  other.change("pulled\n", "set");
  for (const pane of [typed, other]) h.disk.outside.write(pane.file.path, pane.text());
  assert.equal(h.attribution.busy(), true);
  await h.clock.advance(1600);
  assert.equal(h.attribution.busy(), false);
  assert.deepEqual([h.properties(OLD).Author, h.properties(OLD).updated, h.body(OLD)], [["bob", "alice"], "2026-12-10", "Plan\ntyped\n"]);
  assert.equal(h.disk.text("Notes/Other.md"), page + "pulled\n");
  assert.deepEqual(h.issues, {});
});

const CONTENTS = ["", "Text\n", "\uFEFFText\n", "---\ntags:\n  - plan\n---\nText\n", "---\nAuthor: bob\n---\nText\n"];
const isWhole = fm => [fm.Author].flat().includes("bob") || LOCAL.every(key => Object.hasOwn(fm, key));
const STEPS = 30;

test("whatever happens to new notes while Orbit starts, each gets its properties, or the status names it; nobody else's file gets any", async () => {
  await runStateMachine({
    name: "new notes", trials: 10, steps: STEPS,
    async setup() { return { h: await vaultOf(), notes: [], pulled: [], isLocked: false, count: 0 }; },
    generateCommand: (random, { notes }, step) => step === STEPS - 1 ? { does: "settle" } : random.weighted([
      [4, { does: "create", content: random.pick(CONTENTS) }],
      [notes.length ? 2 : 0, { does: "rename", which: random.int(0, notes.length - 1) }],
      [notes.length ? 1 : 0, { does: "delete", which: random.int(0, notes.length - 1) }],
      [2, { does: "ready", value: random.bool(0.6) }],
      [1, { does: "section", value: random.bool(0.6) ? "human" : null }],
      [1, { does: "lock" }],
      [2, { does: "sync" }],
      [1, { does: "pull" }],
      [6, { does: "wait", ms: random.pick([20, 700, 1500, 1700, 4000]) }],
    ]),
    async execute(env, { does, content, which, value, ms }) {
      const { h, notes, pulled } = env, { clock, vault, disk, state, tracked } = h, name = () => "Notes/n" + ++env.count + ".md";
      if (does === "create") {
        const path = name();
        await clock.until(vault.create(path, content));
        notes.push({ path, body: content.replace(/^\uFEFF?(?:---\n[\s\S]*?\n---\n)?/, ""), blocked: 0 });
      } else if (does === "rename") {
        const note = notes[which], path = name();
        await clock.until(vault.rename(vault.getFileByPath(note.path), path));
        note.path = path;
      } else if (does === "delete") await clock.until(vault.delete(vault.getFileByPath(notes.splice(which, 1)[0].path)));
      else if (does === "ready") state.ready = value;
      else if (does === "section") state.section = value;
      else if (does === "lock") {
        env.isLocked = !env.isLocked;
        if (env.isLocked) disk.outside.write(LOCK, ""); else disk.outside.remove(LOCK);
      } else if (does === "sync") for (const { path } of notes) tracked.add(path);
      else if (does === "pull") {
        pulled.push(name());
        disk.outside.write(pulled.at(-1), "From the team\n");
        tracked.add(pulled.at(-1));
      } else if (does === "settle") {
        Object.assign(state, { ready: true, section: "human" });
        if (env.isLocked) disk.outside.remove(LOCK);
        env.isLocked = false;
        await clock.advance(30_000);
        for (const { path, blocked } of notes) {
          const isNamed = blocked >= WAITS_MS - 1500 && h.issues.attribution?.includes(path);
          assert.ok(isWhole(h.properties(path)) || isNamed, path + " has no properties after " + blocked + " ms of waiting: " + h.issues.attribution);
        }
        for (const path of pulled) assert.equal(disk.text(path), "From the team\n");
      } else {
        for (const note of notes) if (!state.ready || !state.section || env.isLocked) note.blocked += ms;
        await clock.advance(ms);
      }
    },
    checkInvariant({ h, notes }) {
      for (const { path, body } of notes) assert.equal(h.body(path).replace(/^\uFEFF/, ""), body, path);
    },
    cleanup: ({ h }) => h.end(),
  });
});
