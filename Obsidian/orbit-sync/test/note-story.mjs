import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";
import { createRandom, shrinkSequence } from "../../orbit-testkit/random.mjs";
import { explore } from "../../orbit-testkit/schedule.mjs";
import { createVault } from "../../orbit-testkit/vault.mjs";

const require = createRequire(import.meta.url);
const { rewriteNote } = require("../../orbit-core/storage/open-editor.js");
const { OpenNotes } = require("../src/open-notes.js");
const { HeldConflicts } = require("../src/held-conflicts.js");
const { joinNote } = require("../src/note-merge.js");
const { NoteView, NoteCard } = require("./note-view.cjs");

const PACE_MS = 12, EDITS = new Set(["type", "remove", "card"]);
const START = "---\nadded: 2026-11-01\n---\n\n# Head\n\nalpha line.\n\nbeta line.\n\n- [ ] gamma\n- [ ] delta\n";
const HELD = ".git/orbit-sync/held-conflicts", OWN = ["Head", "alpha", "beta", "gamma", "delta"], WORD = /\b(?:typed|card|plugin|team)\d+x\b/g;
const plain = text => text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"), windows = text => `\uFEFF${text.replace(/\n/g, "\r\n")}`;
const failure = (code, message) => Object.assign(new Error(`${code}: ${message}`), { code });
const wordsIn = text => text.match(WORD) || [];

function withWord(text, { word, at, joined }) {
  const lines = text.split("\n"), first = lines.indexOf("---", 1) + 2, line = first + Math.floor(at * (lines.length - first));
  if (joined && lines[line].trim()) lines[line] += ` ${word}`; else lines.splice(line, 0, word);
  return lines.join("\n");
}

function typeInto(view, next) {
  const now = view.getViewData();
  let from = 0, end = 0;
  while (from < now.length && now[from] === next[from]) from++;
  while (end < Math.min(now.length, next.length) - from && now.at(-1 - end) === next.at(-1 - end)) end++;
  view.dispatch({ changes: { from, to: now.length - end, insert: next.slice(from, next.length - end) }, userEvent: "input.type" });
}

export function createStory(seed) {
  const random = createRandom(seed), mode = () => random.pick(["source", "source", "preview"]), note = () => random.int(0, 1), steps = [];
  const place = who => ({ word: `${who}${steps.length}x`, at: random.next(), joined: random.bool() });
  const member = [
    [8, () => ({ act: "type", ...place("typed") })], [2, () => ({ act: "remove" })], [5, () => ({ act: "save" })], [1, () => ({ act: "mode" })], [1, () => ({ act: "compose" })],
    [1, () => ({ act: "refuse" })], [1, () => ({ act: "go", note: note() })], [1, () => ({ act: "open", note: note(), mode: mode() })], [1, () => ({ act: "close" })],
    [2, () => ({ act: "card", now: random.bool(), ...place("card") })],
  ];
  for (let i = 0; i < 14; i++) {
    steps.push({ who: "member", pane: random.int(0, 3), ...random.weighted(member)() });
    if (random.bool(0.3)) steps.push({ who: "member", act: "wait" });
  }
  for (let i = 0; i < 4; i++) steps.push({ who: "plugin", act: "edit", note: note(), ...place("plugin") });
  for (let i = 0; i < 4; i++) steps.push({ who: "team", act: "push", note: note(), ...place("team") }, { who: "team", act: "sync" });
  const put = step => { const own = steps.map((other, i) => [other, i]).filter(([other]) => other.who === step.who).map(([, i]) => i); steps.splice(own.length ? random.pick(own) : steps.length, 0, step); };
  if (random.bool(0.25)) put({ who: "member", act: "rename" }); else if (random.bool(0.33)) put({ who: "team", act: "rename" });
  if (random.bool(0.6)) steps.push(...Array.from({ length: random.int(0, 5) }, () => ({ who: "disk", act: "wait" })), { who: "disk", act: "fail", kind: random.pick(["read", "write", "cut"]) });
  return { panes: [{ note: 0, mode: "source" }, { note: note(), mode: mode() }], card: random.bool(0.4) ? note() : -1, steps };
}

async function openTeam({ program, step, clock }) {
  const { disk } = program({ files: { "notes/a.md": START, "notes/b.md": windows(START), ".git/HEAD": "ref\n" } }), vault = createVault(disk, { clock });
  await vault.load();
  const views = [], cards = [], at = { app: null, disk, vault, views, cards, words: new Map(), removed: new Set(), store: [], recovery: [], story: [], torn: new Set(), fault: "" };
  const note = (path, encode) => ({ file: vault.getAbstractFileByPath(path), encode, head: START, remote: START, synced: START, to: "" });
  at.notes = [note("notes/a.md", text => text), note("notes/b.md", windows)];
  at.textOf = one => { const raw = disk.text(one.file.path); return raw === null ? null : plain(raw); };
  at.noteOf = file => at.notes.find(one => one.file === file);
  at.tell = line => { at.story.push(line); };

  const failing = async (file, edit) => {
    const kind = at.fault;
    if (kind === "read") { at.fault = ""; at.tell(`reading ${file.path} fails`); throw failure("EBUSY", "resource busy or locked"); }
    return vault.adapter.queue(async () => {
      const before = disk.text(file.path);
      if (before === null) throw failure("ENOENT", "no such file or directory");
      const after = edit(before);
      if (after === before) return after;
      at.fault = "";
      at.tell(`the write of ${file.path} fails (${kind})`);
      if (kind === "cut") {
        disk.outside.write(file.path, Buffer.from(after).subarray(0, Math.floor(Buffer.byteLength(after) * 0.4)));
        at.torn.add(disk.text(file.path));
        await vault.adapter.reconcileInternalFile(file.path);
      }
      throw failure(kind === "cut" ? "ENOSPC" : "EBUSY", "the write fails");
    });
  };
  const host = {
    views, cards, clock, fuzzyMerge: (base, ours, theirs) => theirs,
    preview(file, text) { for (const view of views) if (view.file === file) { try { view.setData(text, false); } catch {} } for (const card of cards) card.onPreview(file, text); },
    app: printsAs({
      vault: {
        adapter: vault.adapter, on: (...args) => vault.on(...args), offref: ref => vault.offref(ref), read: file => vault.read(file), create: (...args) => vault.create(...args),
        getAbstractFileByPath: path => vault.getAbstractFileByPath(path), modify: (file, text) => vault.modify(file, text),
        process: (file, edit) => (at.fault ? failing(file, edit) : vault.process(file, edit)),
      },
      workspace: { getLeavesOfType: type => (type === "markdown" ? views.map(view => view.leaf) : []) },
      fileManager: { storeTextFileBackup: (path, text) => { at.recovery.push({ path, text }); } },
      embedRegistry: { embedByExtension: { md: (context, file) => new Card(host, file) } },
    }, describeApp),
  };
  at.app = host.app;
  class View extends NoteView {}
  class Card extends NoteCard {}
  let turn = Promise.resolve();
  const exclusive = work => (turn = turn.then(work, work)), { promises } = disk.fs, ids = createRandom(1);
  const desk = {
    fs: promises, clock, log() {}, changed() {}, keptAside() {},
    folder: async () => disk.at(HELD),
    describe: async list => list.map(({ path, conflict }) => ({ item: desk.itemOf(path, conflict, 1), copy: null })),
    itemOf: (path, conflict, when) => ({ id: ids.uuid(), path, at: when, copyPath: "", ...conflict }),
    teamVersion: async path => { const one = at.notes.find(({ file }) => file.path === path); return one ? Buffer.from(one.head) : null; },
    sign: async () => false,
    publish: async items => { at.store.push(...items.map(({ item }) => item)); return []; },
    keepVersion: async (folder, path, text) => { const file = disk.at(`.git/${folder}/${path}`); await promises.mkdir(disk.path.dirname(file), { recursive: true }); await promises.writeFile(file, text); },
    sortSoon: sort => { void exclusive(sort); },
  };
  const held = new HeldConflicts(desk), notes = new OpenNotes({ app: host.app, active: true, log: null, engine: { heldConflicts: held, locate: async () => {} } });
  notes.guard(View);
  vault.on("modify", file => {
    for (const view of [...views]) void Promise.resolve(view.onModify(file)).catch(() => {});
    if (cards.length) clock.setTimeout(() => { const raw = disk.text(file.path); if (raw !== null) for (const card of cards) card.onFileChanged(file, raw); }, 5);
  });
  vault.on("delete", file => { for (const view of [...views]) void view.onDelete(file); });

  async function pull(one) {
    const { path } = one.file, { to } = one;
    if (one.remote === one.synced && !to) { one.remote = one.synced = one.head; return; }
    const merged = one.head === one.synced ? { text: one.remote, conflicts: [] } : joinNote(path, one.synced, one.head, one.remote);
    if (to) notes.expect(new Map([[path, to]]));
    const landed = await vault.adapter.queue(async () => {
      if (one.file.path !== path || at.textOf(one) !== one.head) return false;
      await step("git writes");
      if (to) disk.outside.remove(path);
      disk.outside.write(to || path, one.encode(merged.text));
      return true;
    });
    if (!landed) { if (to) notes.expect(new Map()); return; }
    at.tell(`the pull of ${path} lands${to ? ` as ${to}` : ""}`);
    at.store.push(...merged.conflicts);
    one.head = one.remote = one.synced = merged.text;
    if (to) {
      one.to = "";
      await vault.adapter.update(to);
      one.file = vault.getAbstractFileByPath(to);
      await notes.settle();
    }
    await notes.meetAll();
  }
  at.sync = () => exclusive(async () => {
    const { failed } = await notes.meetAll(), staged = new Set(), skipped = new Set();
    held.beginStep();
    await held.sort();
    for (const one of at.notes) {
      const { path } = one.file, text = at.textOf(one);
      if (text === null || text === one.head) continue;
      if (failed.includes(path) || held.waits(path) || notes.isHalfWritten?.(path)) { skipped.add(path); continue; }
      one.head = text;
      staged.add(path);
    }
    await held.release(staged, skipped);
    for (const one of at.notes) await pull(one);
  });
  at.open = async (one, mode) => { const view = new View(host, mode); views.push(view); await view.leaf.openFile(one.file); };
  at.card = async one => { const card = host.app.embedRegistry.embedByExtension.md({}, one.file); cards.push(card); await card.loadFile(); };
  at.pause = ms => new Promise(resolve => { clock.setTimeout(resolve, ms); });
  return at;
}

const inEditor = (at, view) => Boolean(view) && !view.refuses && view.mode === "source" && view.lastSavedData !== null && Boolean(at.noteOf(view.file)) && ![...at.torn].some(text => plain(text) === plain(view.lastSavedData));
const ACTS = {
  type(at, { word, ...place }, view) {
    if (!inEditor(at, view)) return;
    at.words.set(word, at.noteOf(view.file));
    at.tell(`${word} is typed in pane ${view.number} (${view.file.path}${view.editor.cm.composing ? ", composing" : ""})`);
    typeInto(view, withWord(view.getViewData(), { word, ...place }));
  },
  remove(at, step, view) {
    if (!inEditor(at, view)) return;
    const lines = view.getViewData().split("\n"), own = lines.findIndex(line => wordsIn(line).length);
    if (own < 0) return;
    for (const word of [...wordsIn(lines[own]), ...OWN.filter(known => lines[own].includes(known))]) at.removed.add(`${word} ${at.notes.indexOf(at.noteOf(view.file))}`);
    at.tell(`the line "${lines[own]}" is removed in pane ${view.number} (${view.file.path})`);
    typeInto(view, lines.toSpliced(own, 1).join("\n"));
  },
  save(at, step, view) { at.tell(`pane ${view.number} saves`); return view.save(); },
  mode(at, step, view) { if (view.refuses) return; at.tell(`pane ${view.number} changes its mode`); return view.leaf.toggleMode(); },
  compose(at, step, view) { view.editor.cm.composing = !view.editor.cm.composing; },
  refuse(at, step, view) { view.refuses = !view.refuses; at.tell(`the editor of pane ${view.number} ${view.refuses ? "refuses" : "takes"} changes`); },
  go(at, { note }, view) { at.tell(`pane ${view.number} opens ${at.notes[note].file.path}`); return view.leaf.openFile(at.notes[note].file); },
  open(at, { note, mode }) { if (at.views.length < 4) return at.open(at.notes[note], mode); },
  close(at, step, view) { if (at.views.length < 2) return; at.tell(`pane ${view.number} closes`); at.views.splice(at.views.indexOf(view), 1); return view.open(null); },
  card(at, { word, now }) {
    const [card] = at.cards;
    if (!card || card.lastSavedData === null || !at.noteOf(card.file)) return;
    at.words.set(word, at.noteOf(card.file));
    at.tell(`${word} is typed in the card of ${card.file.path}`);
    card.type(`${word}\n`);
    return now ? card.save(card.text, true) : null;
  },
  rename(at, { who }) {
    if (who === "team") at.notes[0].to = "notes/a by the team.md";
    else return at.vault.rename(at.notes[0].file, "moved/a.md");
  },
  edit(at, { note, word, ...place }) {
    const one = at.notes[note];
    at.words.set(word, one);
    at.tell(`${word} is written by a plugin in ${one.file.path}`);
    return rewriteNote(at.app, one.file, text => (at.torn.has(text) ? assert.fail("a torn file") : one.encode(withWord(plain(text), { word, ...place })))).catch(error => {
      at.words.delete(word);
      at.tell(`${word} is not written: ${error.message}`);
    });
  },
  push(at, { note, word, ...place }) {
    const one = at.notes[note];
    at.words.set(word, one);
    at.tell(`${word} is pushed by the team for ${one.file.path}`);
    one.remote = withWord(one.remote, { word, ...place });
  },
  fail(at, { kind }) { at.fault = kind; },
};

async function quiet(at) {
  for (const view of at.views) { view.editor.cm.composing = false; view.refuses = false; }
  at.tell("everything comes to rest");
  for (let round = 0; round < 5; round++) {
    await at.pause(300);
    for (const view of at.views) await view.autosave().catch(() => {});
    for (const card of at.cards) if (card.due) await card.save(card.text, true).catch(() => {});
    await at.sync();
  }
  for (const { file } of at.notes) await at.vault.adapter.reconcileInternalFile(file.path);
  await at.pause(300);
}

function checkNothingLost(at) {
  const tree = at.disk.tree(".git"), kept = Object.entries(tree).filter(([path]) => path.includes("/kept/")).map(([, text]) => String(text));
  const disputed = JSON.stringify([at.store, tree]), elsewhere = disputed + JSON.stringify(at.recovery), say = message => `${message}\n  ${at.story.join("\n  ")}`;
  for (const one of at.notes) {
    const { path } = one.file, text = at.textOf(one);
    assert.equal(text, one.head, say(`${path}: the disk has what the team has`));
    for (const view of at.views) if (view.file === one.file) assert.equal(plain(view.getViewData()), text, say(`${path}: a pane in ${view.mode} shows the file`));
    for (const card of at.cards) if (card.file === one.file) assert.equal(plain(card.text), text, say(`${path}: the card shows the file`));
  }
  for (const view of at.views) assert.ok(view.unread || at.noteOf(view.file), say(`pane ${view.number} shows ${view.file?.path ?? "nothing"}`));
  for (const [word, one] of [...at.words, ...OWN.flatMap(own => at.notes.map(note => [own, note]))]) {
    const count = at.textOf(one).split(word).length - 1;
    if (at.removed.has(`${word} ${at.notes.indexOf(one)}`)) assert.ok(count === 0 || (count === 1 && (disputed.includes(word) || kept.some(text => !text.includes(word)))), say(`${word} was removed and is back`));
    else assert.ok(count === 1 || (count === 0 && elsewhere.includes(word)), say(`${word} stands ${count} times in ${one.file.path}, and ${elsewhere.includes(word) ? "is" : "is not"} on record`));
  }
}

export const tell = ({ panes, card, steps }) => async context => {
  const at = await openTeam(context), work = [];
  for (const { note, mode } of panes) await at.open(at.notes[note], mode);
  if (card >= 0) await at.card(at.notes[card]);
  at.views.forEach((view, i) => { view.number = i + 1; });
  await Promise.all([...new Set(steps.map(({ who }) => who))].map(who => context.run(who, async () => {
    for (const { who: own, act, pane = 0, ...step } of steps) {
      if (own !== who) continue;
      await context.step(who);
      if (act === "wait") await at.pause(12);
      else if (act === "sync") await at.sync();
      else {
        const view = at.views[pane % at.views.length];
        if (who === "member" && act !== "rename") for (const other of at.views) if (other !== view || act === "card") other.editor.cm.composing = false;
        const done = Promise.resolve(ACTS[act](at, { who, ...step }, view)).catch(() => {});
        at.views.forEach((view, i) => { view.number ??= i + 1; });
        if (who !== "member") await done; else { work.push(done); if (EDITS.has(act)) await at.pause(PACE_MS); }
      }
    }
  })));
  await Promise.all(work);
  await quiet(at);
  checkNothingLost(at);
};

const kindOf = error => error.message.split("\n")[0].replace(/^.*? fails: /, "").replace(/\d+/g, "0");

async function failsIn(story, options) {
  let found = null;
  await explore(async context => { if (!found) await tell(story)(context).catch(error => { found = error; }); }, { orders: "random", ...options });
  return found;
}

export async function shortest(story, options) {
  const first = await failsIn(story, options);
  if (!first) return null;
  const kind = kindOf(first), steps = await shrinkSequence(story.steps, async some => { const error = await failsIn({ ...story, steps: some }, options); return Boolean(error) && kindOf(error) === kind; }, 200);
  return { ...story, steps };
}
