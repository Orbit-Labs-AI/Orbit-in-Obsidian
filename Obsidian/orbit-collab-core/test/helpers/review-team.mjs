import { createClock } from "../../../orbit-testkit/clock.mjs";
import loader from "../../../orbit-testkit/loader.cjs";
import { describeApp, printsAs } from "../../../orbit-testkit/print.mjs";

const MOVED_MS = 1000;
const START = "2026-12-20T08:00:00.000Z";
const STORE = "Collaboration/";
const NOTHING_COMMITTED = Object.freeze({
  available: async () => true, head: async () => "0".repeat(40), isAncestor: async () => true, upstream: async () => null,
  changes: async () => [], blobs: async () => new Map(), dispose() {},
});
export const PAGE = "Docs/report.md";
export const MINUTE = 60_000;

const parentOf = file => (file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "");
const nameOf = file => file.slice(file.lastIndexOf("/") + 1);
const missing = file => Object.assign(new Error(`ENOENT: no such file or directory, open '${file}'`), { code: "ENOENT" });

export function pageText(reviewers, { authors = ["agent"], owner = "alice", line = `> [!danger] Agent 撰写 · 待 ${reviewers.join("、")} 审阅`, body = "Body" } = {}) {
  const list = (key, values) => (values.length ? `${key}:\n${values.map(value => `  - ${value}\n`).join("")}` : `${key}: []\n`);
  return `---\nadded: 2026-12-20\nupdated: 2026-12-20\n${list("Author", authors)}Owner: ${owner}\nAgent: []\n${list("Reviewer", reviewers)}Types: []\n---\n\n${line ? `${line}\n\n` : ""}${body}\n`;
}

export const calloutLine = text => (text.split(/\r?\n/).find(line => /^> \[![a-z]+(?:\|orbit-review-[^\]]+)?\]/.test(line)) || "").replace(/\|orbit-review-[0-9a-f-]{36}/, "|hook");

function eventHub() {
  const listeners = new Map();
  return {
    on(name, callback) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      const reference = { name, callback };
      listeners.get(name).add(reference);
      return reference;
    },
    offref: reference => listeners.get(reference?.name)?.delete(reference),
    trigger(name, ...values) { for (const { callback } of [...(listeners.get(name) || [])]) callback(...values); },
  };
}

function memoryVault(files, now) {
  class TAbstractFile {}
  class TFile extends TAbstractFile {}
  class TFolder extends TAbstractFile {}
  const disk = new Map(), index = new Map(), folders = new Set(), vaultEvents = eventHub(), cacheEvents = eventHub(), hooks = new Map();
  let ticks = 0;
  const isFolder = file => folders.has(file) || [...disk.keys()].some(known => known.startsWith(`${file}/`));
  const step = async (name, file) => { await null; await hooks.get(name)?.(file); };
  const put = (file, text) => {
    ticks += 1;
    const mtime = now() + ticks, known = index.get(file);
    disk.set(file, String(text));
    const stat = { size: Buffer.byteLength(String(text)), mtime, ctime: known?.stat.ctime ?? mtime };
    if (known) Object.assign(known.stat, stat);
    else index.set(file, Object.assign(new TFile(), { path: file, name: nameOf(file), basename: nameOf(file).replace(/\.[^.]+$/, ""), extension: nameOf(file).split(".").at(-1), stat }));
    vaultEvents.trigger(known ? "modify" : "create", index.get(file));
    if (index.get(file).extension === "md") cacheEvents.trigger("changed", index.get(file), String(text), {});
  };
  const drop = file => {
    const known = index.get(file);
    disk.delete(file);
    index.delete(file);
    if (known) vaultEvents.trigger("delete", known);
  };
  const rename = (from, to) => {
    const known = index.get(from);
    disk.set(to, disk.get(from));
    disk.delete(from);
    index.delete(from);
    Object.assign(known, { path: to, name: nameOf(to), basename: nameOf(to).replace(/\.[^.]+$/, "") });
    index.set(to, known);
    vaultEvents.trigger("rename", known, from);
  };
  const adapter = {
    exists: async file => disk.has(file) || isFolder(file),
    read: async file => { await step("read", file); if (!disk.has(file)) throw missing(file); return disk.get(file); },
    write: async (file, text) => { await step("write", file); put(file, text); },
    remove: async file => drop(file),
    rename: async (from, to) => { if (!disk.has(from)) throw missing(from); const text = disk.get(from); drop(from); await step("write", to); put(to, text); },
    mkdir: async file => { folders.add(file); },
    stat: async file => (disk.has(file) ? { type: "file", ...index.get(file).stat } : isFolder(file) ? { type: "folder", size: 0, mtime: 0, ctime: 0 } : null),
    list: async folder => {
      const prefix = `${folder}/`, found = { files: [], folders: new Set() };
      for (const file of disk.keys()) if (file.startsWith(prefix)) { const rest = file.slice(prefix.length); if (rest.includes("/")) found.folders.add(prefix + rest.split("/")[0]); else found.files.push(file); }
      for (const file of folders) if (parentOf(file) === folder) found.folders.add(file);
      return { files: found.files, folders: [...found.folders] };
    },
  };
  const vault = {
    adapter, configDir: ".obsidian", on: vaultEvents.on, offref: vaultEvents.offref,
    getAbstractFileByPath: file => index.get(file) || null,
    getMarkdownFiles: () => [...index.values()].filter(file => file.extension === "md"),
    read: file => adapter.read(file.path), cachedRead: file => adapter.read(file.path),
    async process(file, change) {
      await step("process", file.path);
      if (!disk.has(file.path)) throw missing(file.path);
      const text = change(disk.get(file.path));
      put(file.path, text);
      return text;
    },
  };
  for (const [file, text] of Object.entries(files)) put(file, text);
  return { TAbstractFile, TFile, TFolder, disk, vault, cacheEvents, hooks, put, drop, rename };
}

export function reviewTeam(t, { files = { [PAGE]: pageText(["bob"]) }, members = ["alice", "bob", "carol"], admins = [], access = null } = {}) {
  const clock = createClock({ now: START }), devices = [], shared = new Map(Object.entries({ ...files, [`${STORE}store.json`]: "{\"layout\":2}\n", ...(access ? { "Tools/obsidian/access.json": JSON.stringify(access) } : {}) }));
  const settle = promise => clock.until(promise);

  async function device(login, { name = `${login}-${devices.length + 1}`, offsetMs = 0, start = true, indexed = true } = {}) {
    const time = clock.device({ offsetMs }), place = memoryVault(Object.fromEntries(shared), time.now), events = eventHub(), leaves = [], heard = [], notices = [];
    const { vault, disk } = place;
    let load = null, actor = login;
    const app = {
      vault,
      metadataCache: { on: place.cacheEvents.on, offref: place.cacheEvents.offref, getFileCache: file => (disk.has(file.path) ? { frontmatter: load("orbit-core/collab/properties.js").parse(disk.get(file.path)).frontmatter } : null) },
      workspace: { on: events.on, offref: events.offref, trigger: (event, ...values) => { heard.push([event, ...values]); events.trigger(event, ...values); }, getLeavesOfType: () => leaves },
      plugins: { plugins: {} },
    };
    printsAs(app, describeApp);
    class Shell { constructor(...values) { if (typeof values[0] === "string") notices.push(values[0]); } }
    const obsidian = { TAbstractFile: place.TAbstractFile, TFile: place.TFile, TFolder: place.TFolder, Notice: Shell, Modal: Shell, Plugin: Shell, parseYaml: () => ({}), setIcon() {} };
    const sandbox = loader.createSandbox(obsidian, { globals: time.globals() });
    load = sandbox.source;
    load("orbit-core/collab/store-layout.js").setStoreRoot("Collaboration");
    load("orbit-core/collab/store-layout.js").setLayout(2);
    load("orbit-core/runtime/i18n.js").configureI18n(() => "en");
    const isAdmin = who => admins.includes(who ?? actor), logs = [];
    load("orbit-core/collab/permissions.js").configurePermissions({ isAdmin });
    const plugin = {
      app, getActor: () => actor, isAdmin, admins: () => [...admins], getMembers: () => members.map(id => ({ id, label: id })),
      validateNotePath: file => file, registerEvent() {}, setIssue() {}, extension: { sectionOf: () => "human", locationOf: () => null },
      logger: { warn: (event, data) => logs.push({ event, data }), info() {}, error() {} }, lastChecked: null,
      async currentRefresh() { await self.journal.refresh(); plugin.lastChecked = new Date(); },
    };
    if (access) plugin.access = new (load("orbit-identity/src/access.js").AccessHost)(plugin);
    const journal = new (load("orbit-core/collab/journal.js").Journal)({
      adapter: vault.adapter, actor: () => actor, isAdmin, externalDocument: () => ({ values: { permission: "team", owner: "" }, conflicts: {} }), checkIgnore: async () => false, logger: { warn() {}, span: () => ({ end() {} }) },
      onChange: () => app.workspace.trigger("orbit-collab:changed"),
    });
    const moves = new (load("orbit-collab-core/path-moves.js").PathMoves)({ app, actor: () => actor, index: null, git: NOTHING_COMMITTED });
    const lifecycle = new (load("orbit-collab-core/document-lifecycle.js").DocumentLifecycle)({ app, moves });
    plugin.moves = moves;
    vault.on("rename", (file, from) => moves.noteRename(from, file.path));
    vault.on("create", file => moves.noteCreation(file.path));
    const served = (owner, names) => Object.fromEntries(names.map(name => [name, (...values) => owner[name](...values)]));
    plugin.api = {
      version: 1, moves: { version: 1, ...served(moves, ["resolve", "history", "list", "trail", "leftFrom", "isLater", "current"]), ready: path => moves.isRead(path) },
      documentLifecycle: { version: 1, ...served(lifecycle, ["status", "history", "deletionsAt", "deletedPaths"]) }, isAdmin, getMembers: plugin.getMembers, getActor: plugin.getActor,
      get: (kind, id) => journal.get(kind, id), list: kind => journal.list(kind), held: () => journal.held(), hidden: (kind, id) => journal.hidden(kind, id),
      isCold: (kind, id) => journal.isCold(kind, id), thaw: spec => journal.thaw(spec), coldTopics: spec => journal.coldTopics(spec), journalRevision: () => journal.revision(),
      mutate: (kind, id, patch, options = {}) => journal.mutate(kind, id, patch, { ...options, expectedHeads: options.expectedHeads ?? journal.get(kind, id)?.heads ?? [] }),
    };
    const reviews = plugin.reviewService = plugin.api.reviews = new (load("orbit-collab-core/review.js").ReviewService)(plugin);
    app.plugins.plugins["orbit-identity"] = { api: plugin.api };
    const self = {
      name, login, plugin, journal, moves, reviews, app, leaves, heard, notices, logs, load, time, hooks: place.hooks, base: new Map(shared), disk,
      as(who) { actor = who; },
      text: (file = PAGE) => disk.get(file), line: (file = PAGE) => calloutLine(disk.get(file)),
      write: (file, text) => place.put(file, text), edit: (change, file = PAGE) => place.put(file, change(disk.get(file))), remove: file => place.drop(file), rename: (from, to) => place.rename(from, to),
      row: (file = PAGE) => reviews.get(file),
      review: (file = PAGE) => { const row = reviews.get(file); return row ? `${row.state}, round ${row.round}` : "not under review"; },
      decision: (file = PAGE) => { const row = reviews.get(file); return row?.decisionId ? journal.get("decision", row.decisionId) : null; },
      records: () => ["decision", "ballot"].flatMap(kind => journal.list(kind).map(record => `${kind}:${record.id}`)),
      open(file = PAGE, typed = "") {
        const view = {
          file: vault.getAbstractFileByPath(file), text: disk.get(file), lastSavedData: disk.get(file), dirty: false,
          getMode: () => "source", getViewData: () => view.text, setViewData: text => { view.text = text; }, editor: { getValue: () => view.text },
        };
        const type = more => { typed = more; Object.assign(view, { text: view.lastSavedData + more, dirty: true }); }, ref = vault.on("modify", changed => {
          if (changed === view.file) Object.assign(view, { lastSavedData: disk.get(file), text: disk.get(file) + (view.dirty ? typed : "") });
        });
        if (typed) type(typed);
        leaves.push({ view });
        return { type, save() { const { text } = view; view.dirty = false; place.put(file, text); }, close: () => { leaves.length = 0; vault.offref(ref); } };
      },
      run: work => settle(Promise.resolve().then(() => work(reviews))),
      step: (to, { file = PAGE, expected } = {}) => self.run(() => reviews.transition(file, to, { expected })),
      refused: async work => { try { await self.run(work); } catch (error) { return error.message; } return "accepted"; },
      async refresh() { await settle(plugin.currentRefresh()); reviews.list(); await settle(reviews.warming); },
      dispose() { reviews.dispose(); lifecycle.dispose(); moves.dispose(); time.stop(); },
    };
    if (plugin.access) await settle(plugin.access.load());
    if (indexed) await settle(moves.refresh());
    if (start) await self.refresh();
    devices.push(self);
    return self;
  }

  function exchange(one) {
    const conflicts = [];
    for (const file of new Set([...one.base.keys(), ...shared.keys(), ...one.disk.keys()])) {
      const was = one.base.get(file), here = one.disk.get(file), there = shared.get(file);
      if (here === there) continue;
      if (here !== was && there !== was) conflicts.push(file);
      const next = here !== was ? here : there;
      if (next === undefined) { shared.delete(file); one.remove(file); } else { shared.set(file, next); if (here !== next) one.write(file, next); }
    }
    one.base = new Map(shared);
    return conflicts;
  }

  async function sync(...only) {
    const group = only.length ? only : devices, conflicts = [...group, ...group].flatMap(exchange);
    for (const one of group) await one.refresh();
    return conflicts;
  }

  t.after(() => { for (const one of devices) one.dispose(); clock.dispose(); });
  return { clock, devices, device, sync, shared, pass: (ms = MOVED_MS) => clock.advance(ms), settle };
}
