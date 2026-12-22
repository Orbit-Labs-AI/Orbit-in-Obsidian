"use strict";

const { place, currentLayout, monthFolder } = require("./store-layout");

const latest = new WeakMap();
const statK = s => (s?.size !== undefined && s.mtime !== undefined ? s.size + ":" + s.mtime : "");
const nameOf = path => path.slice(path.lastIndexOf("/") + 1);

async function directories(adapter, root) {
  if (!await adapter.exists(root)) return [];
  if (currentLayout() === 1) return [root];
  return (await adapter.list(root)).folders.filter(f => monthFolder(nameOf(f)));
}

async function loadRecords(app, { key, files, records, problems, stamps, parse, onTmp, dead, onError }) {
  const ad = app?.vault?.adapter, root = place(key);
  if (dead() || typeof ad?.list !== "function") return null;
  const before = new Map([...files].map(([path, id]) => [path, records.get(id)])), issues = new Set(problems.keys());
  const unchanged = path => records.get(files.get(path)) === before.get(path);
  const current = () => !dead() && latest.get(records) === current && place(key) === root;
  latest.set(records, current);
  const seen = new Set(), fresh = [], tmp = [];
  try {
    for (const d of await directories(ad, root)) {
      if (!current()) return null;
      const children = app.vault.getAbstractFileByPath?.(d)?.children;
      const entries = Array.isArray(children)
        ? children.filter(c => !Array.isArray(c.children)).map(c => ({ path: c.path, size: c.stat?.size, mtime: c.stat?.mtime }))
        : (await ad.list(d)).files.map(path => ({ path }));
      for (const f of entries) {
        if (onTmp && f.path.endsWith(".json.tmp")) { tmp.push(f); continue; }
        if (!f.path.endsWith(".json")) continue;
        seen.add(f.path);
        const stamp = statK(f);
        if (!stamp || stamps.get(f.path) !== stamp || (!files.has(f.path) && !problems.has(f.path))) fresh.push({ ...f, stamp });
      }
    }
  } catch (error) { onError?.(error, root); return null; }
  for (let i = 0; i < fresh.length && current(); i += 32) {
    await Promise.all(fresh.slice(i, i + 32).map(async f => {
      try { f.result = await parse(f, ad); }
      catch (e) { onError?.(e, f.path); f.error = String(e?.message || e || "Error"); }
    }));
  }
  if (!current()) return null;
  let changed = false;
  for (const { path, result, stamp, error } of fresh) {
    if (!unchanged(path)) continue;
    if (error) {
      changed ||= !issues.has(path);
      problems.set(path, error);
      stamps.delete(path);
    } else {
      changed ||= result.changed || issues.has(path);
      records.set(result.id, result.rec);
      files.set(path, result.id);
      problems.delete(path);
      if (stamp || result.stamp) stamps.set(path, stamp || result.stamp);
    }
  }
  for (const path of new Set([...before.keys(), ...issues])) {
    if (seen.has(path) || !unchanged(path)) continue;
    records.delete(files.get(path));
    files.delete(path);
    problems.delete(path);
    stamps.delete(path);
    changed = true;
  }
  for (const f of tmp) {
    if (!current()) return null;
    await onTmp(f, current);
  }
  return { changed };
}

module.exports = { directories, loadRecords, statK };
