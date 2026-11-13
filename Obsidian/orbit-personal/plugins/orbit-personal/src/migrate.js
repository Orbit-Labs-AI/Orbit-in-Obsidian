"use strict";
// The first start after Orbit Personal 0.0.1. That version kept its records in Collaboration/, marked by a store.json
// that it wrote with "movedBy": "me", and the task list in a task folder that Collaboration/team/folders/me.json names
// (by default Orbit/<name> (@me)/). This start
// - brings the tasks of 任务与待办.md and of its quarter pages into the task list (the workspace's importLegacy, which
//   leaves out their people fields);
// - moves Split View's history from Collaboration/log/explorer/ to Orbit/data/explorer/;
// - keeps the scan scope that Collaboration/team/scope.json held (the folders read for checkboxes and the folders
//   skipped inside them);
// - puts the old task folder's Orbit files and Collaboration/ into Obsidian's trash (the vault's .trash folder). A file
//   the person added stays where it is.
// It does nothing in a vault without that store.json. It can run again after an interruption: tasks come over without
// duplicates, history lines without repeats, and the store.json that starts it goes to the trash last, once everything
// else went.
const { place, deviceFile } = require("../../../core/store-layout");
const { ensureFolder } = require("./store-start");

// What 0.0.1 wrote: the fixed name in its records ("me"), its store's folder at the vault root (compared without regard
// to case), the file that binds a folder to that name, and the Orbit files of the task folder.
const NAME = "me", STORE = "collaboration", MARKER = "store.json", BINDING = "orbit-member-folder.json";
const TASKS = "任务与待办.md", BOARD = "个人看板.md", QUARTER = /^已完成任务 \d{4} Q[1-4]\.md$/;
// What 0.0.1 kept at the top of its store besides the marker; anything else there is the person's.
const STORE_ENTRIES = new Set(["README.md", "catalog.json", "team", "records", "log", "state", "reports"]);
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/, JSON_BYTES = 262144;

const isFolder = item => Array.isArray(item?.children);
const nameOf = path => String(path).split("/").at(-1);

async function readJson(adapter, path) {
  try {
    const stat = typeof adapter.stat === "function" ? await adapter.stat(path) : null;
    if (stat?.size > JSON_BYTES) return null;
    return JSON.parse(await adapter.read(path));
  } catch { return null; }
}
// A note's `orbit_kind`, read from the file itself (Obsidian's cache may not know the note yet), or "".
async function kindOf(adapter, file) {
  try {
    const text = await adapter.read(file.path), block = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
    const line = block ? /^orbit_kind:[ \t]*["']?([a-z-]+)["']?[ \t]*$/m.exec(block[1]) : null;
    return line ? line[1] : "";
  } catch { return ""; }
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

// The folders that me.json binds, { member, weekly, token }: the task folder ("member" in 0.0.1's terms) and the weekly
// folder, where me.json says or, for a folder the person moved, where its binding file is now. The vault root never
// counts.
async function boundFolders(app, store) {
  const adapter = app.vault.adapter, map = await readJson(adapter, `${store.path}/team/folders/${NAME}.json`);
  const found = { member: null, weekly: null, token: "" };
  if (!map || map.schema !== 1 || map.login !== NAME || typeof map.token !== "string" || !map.token || !map.folders || typeof map.folders !== "object") return found;
  found.token = map.token;
  let bindings = null;
  for (const kind of ["member", "weekly"]) {
    const path = map.folders[kind]?.path, folder = typeof path === "string" && path ? app.vault.getAbstractFileByPath(path) : null;
    if (isFolder(folder) && folder.parent) { found[kind] = folder; continue; }
    bindings ??= app.vault.getFiles().filter(file => file.name === BINDING);
    for (const file of bindings) {
      if (file.parent?.parent && await ownBinding(adapter, file, kind, map.token)) { found[kind] = file.parent; break; }
    }
  }
  return found;
}
// Whether a binding file is the one 0.0.1 wrote for a folder of this kind.
async function ownBinding(adapter, file, kind, token) {
  const binding = await readJson(adapter, file.path);
  return Boolean(binding) && binding.login === NAME && binding.kind === kind && (!token || binding.token === token);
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

// Runs the move when the vault holds the store of 0.0.1; resolves with null otherwise, else with
// { tasks, history, scope, trashed, failed }: the tasks brought over, the history lines added, whether the scan scope
// changed, the paths put into the trash, and the files that could not be put there ({ path, error }). Throws when the
// tasks or the history could not be brought over; nothing is put into the trash then.
async function migrate(app, workspace) {
  const adapter = app.vault.adapter, store = await legacyStore(app);
  if (!store) return null;
  const folders = await boundFolders(app, store), member = folders.member;
  const sources = [];
  for (const file of member?.children || []) {
    if (isFolder(file) || (file.name !== TASKS && !QUARTER.test(file.name))) continue;
    if (await kindOf(adapter, file) === "personal-tasks") sources.push(file);
  }
  let tasks = 0;
  if (sources.length) {
    if (typeof workspace?.importLegacy !== "function") throw new Error("The workspace cannot bring over the tasks of Orbit Personal 0.0.1.");
    tasks = (await workspace.importLegacy(sources.map(file => file.path)))?.tasks ?? 0;
  }
  const history = await moveHistory(adapter, store);
  const scope = await carryScope(adapter, store, workspace);

  const trashed = [], failed = [], gone = new Set();
  const trash = async item => {
    try { await app.vault.trash(item, false); trashed.push(item.path); gone.add(item.path); }
    catch (error) { failed.push({ path: item.path, error: error?.message || String(error) }); }
  };
  for (const file of sources) await trash(file);
  for (const file of [...(member?.children || [])]) {
    if (isFolder(file) || gone.has(file.path)) continue;
    const ours = file.name === BOARD ? await kindOf(adapter, file) === "personal-board"
      : file.name === BINDING && await ownBinding(adapter, file, "member", folders.token);
    if (ours) await trash(file);
  }
  // The weekly folder goes when it holds only its binding file; otherwise only the binding file goes.
  const weekly = folders.weekly, binding = weekly?.children.find(file => file.name === BINDING && !isFolder(file));
  if (binding && await ownBinding(adapter, binding, "weekly", folders.token)) await trash(weekly.children.some(file => file.path !== binding.path) ? binding : weekly);
  // An old task folder that holds nothing more goes too (never the store's own folder).
  if (member?.parent && member.path !== place("root") && member.children.every(child => gone.has(child.path))) await trash(member);
  // Collaboration/ last, and only when everything above went: me.json in it finds the task folder on the next try.
  if (!failed.length) {
    for (const child of [...store.children]) if (child.name !== MARKER && STORE_ENTRIES.has(child.name)) await trash(child);
  }
  if (!failed.length) {
    const marker = store.children.find(child => child.name === MARKER && !isFolder(child));
    if (marker) await trash(marker);
    if (!failed.length && store.children.every(child => gone.has(child.path))) await trash(store);
  }
  return { tasks, history, scope, trashed, failed };
}

module.exports = { migrate };
