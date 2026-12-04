"use strict";
const { place, deviceFile } = require("../../../core/store-layout");
const { ensureFolder } = require("./store-start");

const NAME = "me", STORE = "collaboration", MARKER = "store.json", BINDING = "orbit-member-folder.json";
const TASKS = "任务与待办.md", BOARD = "个人看板.md", QUARTER = /^已完成任务 \d{4} Q[1-4]\.md$/;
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
async function propertiesOf(adapter, file) {
  try {
    const text = await adapter.read(file.path), block = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
    const kind = block ? /^orbit_kind:[ \t]*["']?([a-z-]+)["']?[ \t]*$/m.exec(block[1]) : null;
    return { kind: kind ? kind[1] : "", own: Boolean(block) && /^orbit_(?:member|owner):[ \t]*["']?me["']?[ \t]*$/m.test(block[1]) };
  } catch { return { kind: "", own: false }; }
}

async function legacyStore(app) {
  for (const child of app.vault.getRoot?.()?.children || []) {
    if (!isFolder(child) || child.name.toLowerCase() !== STORE) continue;
    const marker = await readJson(app.vault.adapter, `${child.path}/${MARKER}`);
    if (marker && typeof marker === "object" && marker.movedBy === NAME) return child;
  }
  return null;
}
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

function keyOf(line) {
  try { const entry = JSON.parse(line); if (entry && typeof entry.id === "string") return `id:${entry.id}`; } catch {}
  return `line:${line}`;
}
function withoutName(line) {
  try {
    const entry = JSON.parse(line);
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || !Object.hasOwn(entry, "author")) return line;
    delete entry.author;
    return JSON.stringify(entry);
  } catch { return line; }
}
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

function strandedFolders(app, folders) {
  const root = app.vault.getAbstractFileByPath(place("root")), found = new Set();
  for (const child of isFolder(root) ? root.children : []) {
    if (isFolder(child) && (/ \(@me\)$/.test(child.name) || folders.some(folder => within(folder.path, child.path)))) found.add(child);
  }
  return [...found];
}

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

async function migrate(app, workspace) {
  const adapter = app.vault.adapter, store = await legacyStore(app), files = await legacyFiles(app);
  const outside = file => !store || !within(file.path, store.path);
  const sources = files.tasks.filter(outside), own = new Set([...sources, ...files.others.filter(outside)]);
  if (!store && !own.size && !strandedFolders(app, []).length) return null;
  let tasks = 0;
  if (sources.length) {
    if (typeof workspace?.importLegacy !== "function") throw new Error("The workspace cannot bring over the tasks of Orbit in Obsidian Personal 0.0.1.");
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
  const whole = folder => folder.children.length > 0 && folder.children.every(child => isFolder(child) ? whole(child) : own.has(child));
  const parents = [...new Set([...own].map(file => file.parent))].filter(folder => folder?.parent && folder.path !== place("root"));
  const wholes = parents.filter(whole), covered = item => wholes.some(folder => item.path !== folder.path && within(item.path, folder.path));
  for (const folder of wholes) if (!covered(folder)) await trash(folder);
  for (const file of own) if (!wholes.some(folder => within(file.path, folder.path))) await trash(file);
  for (const top of strandedFolders(app, parents.filter(folder => !wholes.includes(folder) && !covered(folder)))) {
    let target = top.name;
    for (let n = 2; await adapter.exists(target); n++) target = `${top.name} ${n}`;
    const from = top.path;
    try { await app.fileManager.renameFile(top, target); moved.push({ from, to: target }); }
    catch (error) { failed.push({ path: from, error: error?.message || String(error) }); }
  }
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
