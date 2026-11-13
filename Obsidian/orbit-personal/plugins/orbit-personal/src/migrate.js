"use strict";
// The first start after Orbit Personal 0.0.1. That version kept its records in Collaboration/ (marked by a store.json
// that it wrote with "movedBy": "me") and the task list 任务与待办.md, with its quarter pages, in a task folder named
// "<name> (@me)". This start
// - brings the tasks into the task list (the workspace's importLegacy, which leaves out their people fields). The old
//   task documents are found by their own properties (orbit_kind: personal-tasks, orbit_member: me), wherever the
//   person keeps them and whatever became of the old store;
// - moves Split View's history from Collaboration/log/explorer/ to Orbit/data/explorer/;
// - keeps the scan scope that Collaboration/team/scope.json held (the folders read for checkboxes and the folders
//   skipped inside them);
// - moves the canvases exported from Board (Collaboration/records/canvases/) to Orbit/画布/;
// - puts 0.0.1's own files and Collaboration/ into the vault's .trash folder (whatever the person chose for deleted
//   files, so nothing is deleted for good), a folder in one piece when it holds only such files. A file the person
//   added stays; when its folder lies inside Orbit/, where notes are no longer read, the folder moves to the top of the
//   vault.
// It does nothing in a vault without files of 0.0.1. It can run again after an interruption: tasks come over without
// duplicates, history lines without repeats, and the store.json that marks the old store goes to the trash last.
const { place, deviceFile, inStore } = require("../../../core/store-layout");
const { ensureFolder } = require("./store-start");

// What 0.0.1 wrote: the fixed name in its files ("me"), its store's folder at the vault root (compared without regard
// to case), the file that marks a folder as its own, and its notes.
const NAME = "me", STORE = "collaboration", MARKER = "store.json", BINDING = "orbit-member-folder.json";
const TASKS = "任务与待办.md", BOARD = "个人看板.md", QUARTER = /^已完成任务 \d{4} Q[1-4]\.md$/;
// What 0.0.1 kept at the top of its store besides the marker; anything else there is the person's.
const STORE_ENTRIES = new Set(["README.md", "catalog.json", "team", "records", "log", "state", "reports"]);
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/, JSON_BYTES = 262144;

const isFolder = item => Array.isArray(item?.children);
const nameOf = path => String(path).split("/").at(-1);
const within = (path, folder) => path === folder || path.startsWith(`${folder}/`);

async function readJson(adapter, path) {
  try {
    const stat = typeof adapter.stat === "function" ? await adapter.stat(path) : null;
    if (stat?.size > JSON_BYTES) return null;
    return JSON.parse(await adapter.read(path));
  } catch { return null; }
}
// What a note's properties say, read from the file itself (Obsidian's cache may not know the note yet): its
// `orbit_kind`, and whether 0.0.1 wrote it (`orbit_member: me` or `orbit_owner: me`).
async function propertiesOf(adapter, file) {
  try {
    const text = await adapter.read(file.path), block = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
    const kind = block ? /^orbit_kind:[ \t]*["']?([a-z-]+)["']?[ \t]*$/m.exec(block[1]) : null;
    return { kind: kind ? kind[1] : "", own: Boolean(block) && /^orbit_(?:member|owner):[ \t]*["']?me["']?[ \t]*$/m.test(block[1]) };
  } catch { return { kind: "", own: false }; }
}

// The store that 0.0.1 created: a folder at the vault root named "Collaboration" (in any letter case) whose store.json
// says that 0.0.1 set it up ("movedBy": "me"), or null.
async function legacyStore(app) {
  for (const child of app.vault.getRoot?.()?.children || []) {
    if (!isFolder(child) || child.name.toLowerCase() !== STORE) continue;
    const marker = await readJson(app.vault.adapter, `${child.path}/${MARKER}`);
    if (marker && typeof marker === "object" && marker.movedBy === NAME) return child;
  }
  return null;
}
// The files of 0.0.1 outside its store, wherever they are now: { tasks, others }. `tasks` are its task documents (the
// task list and the quarter pages); `others` are its board link page and the files that mark its folders.
async function legacyFiles(app) {
  const adapter = app.vault.adapter, tasks = [], others = [];
  for (const file of app.vault.getFiles()) {
    if (isFolder(file)) continue;
    if (file.name === BINDING) { const binding = await readJson(adapter, file.path); if (binding && binding.schema === 1 && binding.login === NAME) others.push(file); continue; }
    const task = file.name === TASKS || QUARTER.test(file.name);
    if (!task && file.name !== BOARD) continue;
    const properties = await propertiesOf(adapter, file);
    if (!properties.own) continue;
    if (task && properties.kind === "personal-tasks") tasks.push(file);
    else if (!task && properties.kind === "personal-board") others.push(file);
  }
  return { tasks, others };
}

// An entry's key in Split View's history: its ID, or for a line that is no entry the line itself.
function keyOf(line) {
  try { const entry = JSON.parse(line); if (entry && typeof entry.id === "string") return `id:${entry.id}`; } catch { /* Not an entry. */ }
  return `line:${line}`;
}
// A history line without the name that 0.0.1 recorded with an entry ("author").
function withoutName(line) {
  try {
    const entry = JSON.parse(line);
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || !Object.hasOwn(entry, "author")) return line;
    delete entry.author;
    return JSON.stringify(entry);
  } catch { return line; }
}
// Split View's history: <store>/log/explorer/<YYYY-MM>/<device>.jsonl into Orbit/data/explorer/<YYYY-MM>/<device>.jsonl.
// Entries that the target already has are not repeated. Resolves with the number of lines added.
async function moveHistory(adapter, store) {
  const from = `${store.path}/log/explorer`;
  if (!await adapter.exists(from)) return 0;
  let added = 0;
  for (const folder of (await adapter.list(from)).folders || []) {
    const month = nameOf(folder);
    if (!MONTH.test(month)) continue;
    for (const path of (await adapter.list(folder)).files || []) {
      const name = nameOf(path);
      if (!name.endsWith(".jsonl")) continue;
      let target;
      try { target = deviceFile("explorer", name.slice(0, -".jsonl".length), `${month}-01T00:00:00.000Z`); } catch { continue; }
      const exists = await adapter.exists(target), before = exists ? await adapter.read(target) : "";
      const present = new Set(before.split(/\r?\n/).filter(line => line.trim()).map(keyOf)), lines = [];
      for (const line of (await adapter.read(path)).split(/\r?\n/)) {
        if (!line.trim()) continue;
        const entry = withoutName(line), key = keyOf(entry);
        if (present.has(key)) continue;
        present.add(key);
        lines.push(entry);
      }
      if (!lines.length) continue;
      const text = `${before && !before.endsWith("\n") ? "\n" : ""}${lines.join("\n")}\n`;
      if (exists) await adapter.append(target, text);
      else { await ensureFolder(adapter, target.slice(0, target.lastIndexOf("/"))); await adapter.write(target, text); }
      added += lines.length;
    }
  }
  return added;
}

// The scan scope of 0.0.1 (<store>/team/scope.json): its skipped folders join this version's scope, and its folders to
// read replace the default (the whole vault) unless the person chose folders here already. Resolves with whether the
// scope changed. A scope file that cannot be used is left out: the whole vault is read, as without one.
async function carryScope(adapter, store, workspace) {
  const old = await readJson(adapter, `${store.path}/team/scope.json`);
  if (!old || typeof old !== "object" || typeof workspace?.configure !== "function") return false;
  const folders = value => Array.isArray(value) ? [...new Set(value.filter(item => typeof item === "string"))] : [];
  const wholeVault = list => !list.length || list.includes("");
  const now = { watched: folders(workspace.scope?.watchedFolders), excluded: folders(workspace.scope?.excludedFolders) };
  const watched = folders(old.watchedFolders), excluded = [...new Set([...now.excluded, ...folders(old.excludedFolders)])];
  const next = {};
  if (!wholeVault(watched) && wholeVault(now.watched)) next.watchedFolders = watched;
  if (excluded.length > now.excluded.length) next.excludedFolders = excluded;
  if (!Object.keys(next).length) return false;
  try { await workspace.configure(next); return true; } catch { return false; }
}

// The folders directly below Orbit/ that were task folders of 0.0.1 and are still there: those named "<name> (@me)",
// as 0.0.1 named them, and those that hold one of `folders` (folders known to hold files of 0.0.1).
function strandedFolders(app, folders) {
  const root = app.vault.getAbstractFileByPath(place("root")), found = new Set();
  for (const child of isFolder(root) ? root.children : []) {
    if (isFolder(child) && (/ \(@me\)$/.test(child.name) || folders.some(folder => within(folder.path, child.path)))) found.add(child);
  }
  return [...found];
}

// A canvas of 0.0.1 as this version would have written it: the note of the snapshot and the captions of the cards name
// nobody, and a card that showed a task in an old task document shows it where the task is now. `oldPaths` are the old
// task documents; `placeOf(id)` is the note that holds task `id` now. Text that is no canvas comes back as it is.
function carriedCanvas(text, oldPaths, placeOf) {
  let data;
  try { data = JSON.parse(text); } catch { return text; }
  if (!data || typeof data !== "object" || !Array.isArray(data.nodes)) return text;
  for (const node of data.nodes) {
    if (!node || typeof node !== "object") continue;
    if (node.type === "text" && typeof node.text === "string") {
      if (node.id === "snapshot") node.text = node.text.replace(/\n\nSnapshot by @me\.[\s\S]*$/, "\n\nSnapshot. Move cards freely; positions and captions do not change the tasks. Edit the linked Markdown file or use Orbit Board. Export again for a fresh layout; this file is never overwritten.");
      else if (typeof node.id === "string" && node.id.startsWith("task-")) node.text = node.text.replace(/\n\n(?:Unassigned|@[^\n·]+) · /, "\n\n");
    } else if (node.type === "file" && oldPaths.has(node.file)) {
      const id = /^#\^orbit-([0-9a-f-]{36})$/.exec(node.subpath || "")?.[1], now = id ? placeOf(id) : "";
      if (now) node.file = now;
    }
  }
  return `${JSON.stringify(data, null, "\t")}\n`;
}
// The canvases that 0.0.1 exported from Board (<store>/records/canvases/*.canvas) go to Orbit/画布/, in this version's
// form (carriedCanvas). A canvas whose name is taken there gets a number. Resolves with the number moved.
async function moveCanvases(app, store, oldPaths, placeOf) {
  const folder = app.vault.getAbstractFileByPath(`${store.path}/records/canvases`);
  const canvases = (isFolder(folder) ? folder.children : []).filter(file => !isFolder(file) && file.extension === "canvas");
  if (!canvases.length) return 0;
  const adapter = app.vault.adapter, target = place("canvases");
  if (!app.vault.getAbstractFileByPath(target)) {
    try { await app.vault.createFolder(target); } catch (error) { if (!await adapter.exists(target)) throw error; }
  }
  let moved = 0;
  for (const file of canvases) {
    let path = `${target}/${file.name}`;
    for (let n = 2; await adapter.exists(path); n++) path = `${target}/${file.basename} ${n}.canvas`;
    const before = await app.vault.read(file), after = carriedCanvas(before, oldPaths, placeOf);
    if (after !== before) await app.vault.modify(file, after);
    await app.fileManager.renameFile(file, path);
    moved++;
  }
  return moved;
}

// Runs the move when the vault holds files of 0.0.1; resolves with null otherwise, else with
// { tasks, history, scope, canvases, moved, trashed, failed }: the tasks brought over, the history lines added, whether
// the scan scope changed, the canvases moved, the folders of the person moved out of Orbit/ ({ from, to }), the paths
// put into the trash, and the files that could not be put there ({ path, error }). Throws when the tasks, the history
// or the canvases could not be brought over; nothing is put into the trash then.
async function migrate(app, workspace) {
  const adapter = app.vault.adapter, store = await legacyStore(app), files = await legacyFiles(app);
  // Files inside the old store are the store's: they go with it.
  const outside = file => !store || !within(file.path, store.path);
  const sources = files.tasks.filter(outside), own = new Set([...sources, ...files.others.filter(outside)]);
  if (!store && !own.size && !strandedFolders(app, []).length) return null;
  let tasks = 0;
  if (sources.length) {
    if (typeof workspace?.importLegacy !== "function") throw new Error("The workspace cannot bring over the tasks of Orbit Personal 0.0.1.");
    tasks = (await workspace.importLegacy(sources.map(file => file.path)))?.tasks ?? 0;
  }
  const history = store ? await moveHistory(adapter, store) : 0;
  const scope = store ? await carryScope(adapter, store, workspace) : false;
  const oldPaths = new Set(sources.map(file => file.path));
  const canvases = store ? await moveCanvases(app, store, oldPaths, id => workspace?.get?.(id)?.source?.path || "") : 0;

  const trashed = [], failed = [], moved = [];
  const trash = async item => {
    try { await app.vault.trash(item, false); trashed.push(item.path); return true; }
    catch (error) { failed.push({ path: item.path, error: error?.message || String(error) }); return false; }
  };
  // The folders that hold 0.0.1's files. One that holds nothing else, at any depth, goes in one piece (never the vault
  // root and never Orbit's own folder), so the trash keeps it together; elsewhere only 0.0.1's files go.
  const whole = folder => folder.children.length > 0 && folder.children.every(child => isFolder(child) ? whole(child) : own.has(child));
  const parents = [...new Set([...own].map(file => file.parent))].filter(folder => folder?.parent && folder.path !== place("root"));
  const wholes = parents.filter(whole), covered = item => wholes.some(folder => item.path !== folder.path && within(item.path, folder.path));
  for (const folder of wholes) if (!covered(folder)) await trash(folder);
  for (const file of own) if (!wholes.some(folder => within(file.path, folder.path))) await trash(file);
  // A task folder of 0.0.1 that still holds the person's files and lies inside Orbit/ (0.0.1 created it there by
  // default) moves to the top of the vault under its own name: notes inside Orbit/ are not read for checkboxes.
  for (const top of strandedFolders(app, parents.filter(folder => !wholes.includes(folder) && !covered(folder)))) {
    let target = top.name;
    for (let n = 2; await adapter.exists(target); n++) target = `${top.name} ${n}`;
    const from = top.path;
    try { await app.fileManager.renameFile(top, target); moved.push({ from, to: target }); }
    catch (error) { failed.push({ path: from, error: error?.message || String(error) }); }
  }
  // Collaboration/ last, and only when everything above went, so that an interrupted move starts again. It goes in one
  // piece when it holds only what 0.0.1 kept there; otherwise entry by entry, the marker last.
  if (store && !failed.length) {
    if (store.children.every(child => child.name === MARKER || STORE_ENTRIES.has(child.name))) await trash(store);
    else {
      for (const child of [...store.children]) if (child.name !== MARKER && STORE_ENTRIES.has(child.name)) await trash(child);
      const marker = store.children.find(child => child.name === MARKER && !isFolder(child));
      if (!failed.length && marker) await trash(marker);
    }
  }
  return { tasks, history, scope, canvases, moved, trashed, failed };
}

module.exports = { migrate };
