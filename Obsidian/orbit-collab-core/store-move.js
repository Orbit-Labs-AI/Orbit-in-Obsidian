"use strict";

const fs = require("node:fs");
const nodePath = require("node:path");
const { LEGACY_ROOT, rootOf, markerPath, storePath, placeOf, migratedPath, monthOf, MONTHLY, inLayout } = require("./store-layout");
const { generatedPage, prose } = require("./store-pages");
const { assertPhysicalPath, statMtimeMs } = require("../orbit-core/storage/vault-paths");
const { isAbsent } = require("../orbit-core/storage/absent");
const { removeRecord } = require("../orbit-core/collab/store-removals");
const { rewriteNote } = require("../orbit-core/storage/open-editor");

const PDEV = new Set(["accounts", "devices", "anchors"]);
const DER = new Set(["index", "members", "memberFolders"]);
const IGN = new Set([".DS_Store", "Thumbs.db"]);
const MD_L = /\]\((<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\)/g;
const WK_L = /\[\[(\.{1,2}\/[^\]|#^\n]+)/g;
const NO_R = /^(?:[a-z][a-z0-9+.-]*:|[/#])/i;
const base = p => p.split("/").at(-1) || "";
const dir = p => { const i = p.lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); };
const isPg = pl => Boolean(pl?.key) && (pl.key === "readme" || pl.key === "tasksBase" || pl.rest === "README.md");
const rTxt = async (ad, p) => { try { return await ad.read(p); } catch { return null; } };
const retgt = s => s.split(`file.inFolder("${storePath(1, "tasks")}")`).join(`file.inFolder("${storePath(2, "tasks")}")`);
const isGen = (p, t, s) => typeof s === "string" && (generatedPage(1, p, s) || generatedPage(2, t, s));
const errMsg = e => String(e?.message || e || "Error");

async function mkdir(ad, d) {
  let c = "";
  for (const s of d.split("/").filter(Boolean)) {
    c = c ? `${c}/${s}` : s;
    if (!await ad.exists(c)) try { await ad.mkdir(c); } catch (e) { if (!await ad.exists(c)) throw e; }
  }
}

async function walk(ad, root) {
  const files = [], folders = [];
  if (await isAbsent(ad, root)) return { files, folders };
  for (const q = [root]; q.length;) {
    const d = q.shift(), l = await ad.list(d);
    folders.push(d);
    files.push(...l.files);
    q.push(...l.folders);
  }
  return { files: files.sort(), folders: folders.sort((a, b) => b.length - a.length) };
}

async function targetOf(ad, p) {
  const pl = placeOf(p);
  if (!pl || pl.layout !== 1) return { problem: "outside" };
  let at = "";
  if (MONTHLY.includes(pl.key) && /^[^/]+\.json$/.test(pl.rest)) {
    const st = typeof ad.stat === "function" ? await ad.stat(p) : null;
    if (!st || st.size <= 8388608) try { const v = JSON.parse(await ad.read(p)); if (monthOf(v?.at)) at = v.at; } catch {}
    if (!at) return { key: pl.key, problem: "time" };
  }
  try { return { key: pl.key, rest: pl.rest, target: migratedPath(p, at) }; } catch { return { key: pl.key, problem: "time" }; }
}

async function same(ad, a, b) {
  try {
    if (typeof ad.readBinary === "function") {
      const [x, y] = await Promise.all([ad.readBinary(a), ad.readBinary(b)]);
      return Buffer.from(x).equals(Buffer.from(y));
    }
    const [x, y] = await Promise.all([ad.read(a), ad.read(b)]);
    return typeof x === "string" && typeof y === "string" ? x === y : null;
  } catch { return null; }
}

async function tidyConflict(ad, path, { key, rest, target }) {
  if (!path.endsWith(".json")) return "keep";
  if (DER.has(key) && !rest.includes("/")) return "remove";
  if (!PDEV.has(key) || !base(path).includes("--")) return "keep";
  const [legacy, current] = await Promise.all([path, target].map(async p => statMtimeMs(await ad.stat(p)))).catch(() => []);
  if (legacy > current) return "replace";
  if (current > legacy) return "remove";
  return "keep";
}

async function vaultOp(app, fr, to = "") {
  const ad = app.vault.adapter, b = ad.getBasePath?.();
  assertPhysicalPath(b, dir(fr));
  if (to) { assertPhysicalPath(b, dir(to)); await mkdir(ad, dir(to)); }
  const f = !to || /\.(?:md|canvas|base)$/i.test(fr) ? app.vault.getAbstractFileByPath(fr) : null, fm = app.fileManager;
  const isFile = f && !Array.isArray(f.children);
  if (to) await (isFile && typeof fm?.renameFile === "function" ? fm.renameFile(f, to) : ad.rename(fr, to));
  else await removeRecord(app, fr, () => (isFile && typeof fm?.trashFile === "function" ? fm.trashFile(f) : ad.remove(fr)));
}

async function removeEmptyFolder(ad, folder) {
  const root = ad.getBasePath?.();
  try {
    if (root) await fs.promises.rmdir(nodePath.join(root, ...folder.split("/")));
    else await ad.rmdir(folder, false);
    return true;
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTEMPTY" || error.code === "EEXIST") return false;
    throw error;
  }
}

async function rmEmpty(app, dirs) {
  const ad = app.vault.adapter, top = dir(LEGACY_ROOT);
  let cur = [];
  try { cur = (await walk(ad, LEGACY_ROOT)).folders; } catch {}
  const list = [...new Set([...dirs, ...cur])].sort((a, x) => x.length - a.length);
  if (top && await ad.exists(top)) list.push(top);
  for (const d of list) try {
    if (!await ad.exists(d)) continue;
    const l = await ad.list(d);
    if (l.folders.some(p => base(p)[0] !== ".") || l.files.some(p => !IGN.has(base(p)))) continue;
    for (const p of l.files) await ad.remove(p);
    await removeEmptyFolder(ad, d);
  } catch {}
}

async function relink(app, moves, planned) {
  const { maskBackticks, resolveFrom } = require("./lifecycle-registries");
  const ad = app.vault.adapter, res = { relinked: 0, unresolved: [] };
  const has = async p => { try { return Boolean(p) && await ad.exists(p); } catch { return false; } };
  const rel = (d, p) => {
    const a = d ? d.split("/") : [], b = p.split("/");
    let c = 0;
    while (c < a.length && c < b.length - 1 && a[c] === b[c]) c++;
    return [...a.slice(c).map(() => ".."), ...b.slice(c)].join("/");
  };
  for (const { from, to } of moves) try {
    const s = await ad.read(to), mk = maskBackticks(s), d = dir(to), ed = [];
    const items = [...mk.matchAll(WK_L)].map(m => [m.index + 2, m[1].trimEnd(), true, false]);
    for (const m of mk.matchAll(MD_L)) {
      const ag = m[1][0] === "<", dst = ag ? m[1].slice(1, -1) : m[1];
      if (dst && !NO_R.test(dst)) items.push([m.index + 2 + (ag ? 1 : 0), dst.split("#")[0], false, ag]);
    }
    for (const [at, w, wk, ag] of items) {
      const fd = w.endsWith("/"), raw = fd ? w.slice(0, -1) : w;
      let p = raw;
      if (!wk) try { p = raw.split("/").map(decodeURIComponent).join("/"); } catch {}
      if (!p) continue;
      const bare = !fd && !/\.[^/.]+$/.test(p), ns = x => (!x ? [] : bare ? [x + ".md", x] : [x]);
      const now = resolveFrom(to, p), bef = resolveFrom(from, p);
      if ((await Promise.all(ns(now).map(has))).some(Boolean)) continue;
      let t = "";
      for (const x of [now, bef]) for (const n of ns(x)) {
        if (t) break;
        if (planned.has(n)) t = planned.get(n);
        else if (inLayout(n, 1)) { let nx = ""; try { nx = migratedPath(n); } catch {} if (await has(nx)) t = nx; }
        else if (x === bef && await has(n)) t = n;
      }
      if (!t) { res.unresolved.push({ path: to, link: w }); continue; }
      const v = rel(d, bare && /\.md$/i.test(t) ? t.slice(0, -3) : t) + (fd ? "/" : "");
      const val = wk ? (v.startsWith("../") ? v : "./" + v) : ag ? v : v.replace(/[ ()]/g, ch => "%" + ch.charCodeAt(0).toString(16).toUpperCase());
      if (val !== w) ed.push({ at, len: w.length, val });
    }
    if (!ed.length) continue;
    const nx = ed.sort((a, b) => b.at - a.at).reduce((c, e) => c.slice(0, e.at) + e.val + c.slice(e.at + e.len), s);
    const f = app.vault.getAbstractFileByPath(to);
    let ok = false;
    if (f && !Array.isArray(f.children) && typeof app.vault.process === "function") await rewriteNote(app, f, c => (c === s ? (ok = true, nx) : c));
    else if (await ad.read(to) === s) { await ad.write(to, nx); ok = true; }
    if (ok) res.relinked += ed.length;
  } catch {}
  return res;
}

async function migrate(app, { tidy = false, actor, at = new Date().toISOString(), progress = () => {} } = {}) {
  const ad = app.vault.adapter;
  const res = { moved: 0, removed: 0, kept: [], relinked: 0, unresolved: [], ...(tidy ? {} : { failed: [], marker: false }) };
  if (tidy && !await ad.exists(markerPath())) return res;
  const { files, folders } = await walk(ad, LEGACY_ROOT), work = files.filter(p => !IGN.has(base(p)));
  const plM = new Map(), mvs = [], doneOps = [], toRm = [], baks = [];
  const drop = async p => { if (tidy) { await vaultOp(app, p); res.removed++; } else toRm.push(p); };
  if (!tidy) {
    for (const p of work) {
      const pl = await targetOf(ad, p);
      if (!pl.problem) try { assertPhysicalPath(ad.getBasePath?.(), dir(p)); assertPhysicalPath(ad.getBasePath?.(), dir(pl.target)); } catch (e) { pl.problem = e.message; }
      if (pl.problem) res.failed.push({ path: p, reason: pl.problem }); else plM.set(p, pl);
    }
    if (res.failed.length) return res;
  }
  let done = 0;
  for (const p of work) {
    if (!tidy) progress({ done: done++, total: work.length, path: p });
    try {
      const fd = tidy ? await targetOf(ad, p) : plM.get(p);
      if (fd.problem) { res.kept.push({ path: p, target: "", reason: fd.problem }); continue; }
      if (tidy) plM.set(p, fd);
      const pl = placeOf(p), k = fd.key || pl?.key || "", pg = isPg(pl);
      if ((tidy ? pg : p === storePath(1, "readme") || k === "tasksBase") && isGen(p, fd.target, await rTxt(ad, p))) {
        await drop(p); continue;
      }
      let bak = "";
      if (await ad.exists(fd.target)) {
        const equal = await same(ad, p, fd.target);
        let out = equal ? "remove" : "keep";
        if (equal === false && pg) {
          const [s, o] = await Promise.all([rTxt(ad, p), rTxt(ad, fd.target)]);
          const eq = typeof s === "string" && typeof o === "string" && prose(k === "tasksBase" ? retgt(s) : s) === prose(o);
          out = typeof s !== "string" ? "keep" : isGen(p, fd.target, s) || eq ? "remove" : isGen(p, fd.target, o) ? "replace" : "keep";
        } else if (tidy && equal === false) out = await tidyConflict(ad, p, fd);
        if (out === "remove") { await drop(p); continue; }
        if (out === "keep") { res.kept.push({ path: p, target: fd.target, reason: "clash" }); continue; }
        bak = fd.target + ".orbit-bak";
        if (await ad.exists(bak)) await ad.remove(bak);
        await ad.rename(fd.target, bak);
        try {
          await vaultOp(app, p, fd.target);
          if (tidy) await ad.remove(bak).catch(() => {}); else baks.push(bak);
        } catch (e) {
          if (!await ad.exists(fd.target) && await ad.exists(bak)) await ad.rename(bak, fd.target).catch(() => {});
          throw e;
        }
      } else await vaultOp(app, p, fd.target);
      let orig = null;
      if (k === "tasksBase") try { const s = await ad.read(fd.target), nx = retgt(s); if (nx !== s) { orig = s; await ad.write(fd.target, nx); } } catch {}
      if (!tidy) doneOps.push({ from: p, to: fd.target, bak, orig });
      if (/\.md$/i.test(p)) mvs.push({ from: p, to: fd.target });
      res.moved++;
    } catch (e) {
      if (tidy) res.kept.push({ path: p, target: "", reason: errMsg(e) });
      else { res.failed.push({ path: p, reason: errMsg(e) }); break; }
    }
  }
  if (!tidy) {
    progress({ done, total: work.length, path: "" });
    if (res.failed.length) {
      for (const op of [...doneOps].reverse()) try {
        if (typeof op.orig === "string" && await ad.exists(op.to)) await ad.write(op.to, op.orig).catch(() => {});
        if (await ad.exists(op.to)) await vaultOp(app, op.to, op.from);
        if (op.bak && await ad.exists(op.bak) && !await ad.exists(op.to)) await ad.rename(op.bak, op.to);
      } catch {}
      res.moved = 0;
      return res;
    }
    for (const bk of baks) await ad.remove(bk).catch(() => {});
    for (const p of toRm) try { await vaultOp(app, p); res.removed++; } catch (e) { res.kept.push({ path: p, target: "", reason: errMsg(e) }); }
  }
  Object.assign(res, await relink(app, mvs, new Map([...plM].map(([p, pl]) => [p, pl.target]))));
  if (!tidy) {
    await mkdir(ad, rootOf(2));
    progress({ done, total: work.length, path: markerPath() });
    await ad.write(markerPath(), JSON.stringify({ schema: 1, layout: 2, from: LEGACY_ROOT, movedBy: actor, movedAt: at }, null, 2) + "\n");
    res.marker = true;
  }
  await rmEmpty(app, folders);
  return res;
}

module.exports = { moveStore: (app, o) => migrate(app, { ...o, tidy: false }), tidyLegacy: app => migrate(app, { tidy: true }), walk, removeEmptyFolder };
