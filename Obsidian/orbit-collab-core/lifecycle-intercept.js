"use strict";

const { archivedPath } = require("./markdown");

const PROMPTS = ["promptForDeletion", "promptForFileDeletion", "promptForFolderDeletion"];

function installIntercept(app, { intercept, disposed = () => false } = {}) {
  const fm = app?.fileManager, undo = [], originals = {}, pass = new Map();
  let batch = null, tm = null, ctx = { app, intercept, disposed };
  const drop = c => { if (!c || batch === c) { batch = null; clearTimeout(tm); tm = null; } };
  const rm = () => { drop(); pass.clear(); ctx = null; undo.splice(0).forEach(f => { try { f(); } catch {} }); };
  rm.originals = originals;
  if (!fm || typeof intercept !== "function") return rm;
  const okP = p => { const e = pass.get(p); if (!e || Date.now() > e.until) { pass.delete(p); return null; } return e; };
  const thru = async (p, fn, prompt = null) => {
    const entry = { until: Date.now() + 3e4, trash: prompt?.trash };
    pass.set(p, entry);
    let answered = false;
    try { const result = await fn(); answered = result === true; return result; }
    finally { if ((!prompt || !answered) && pass.get(p) === entry) pass.delete(p); }
  };
  const ask = async (a, fs, o) => { try { return await ctx.intercept(a, fs, o); } catch { return "native"; } };
  const askPrompt = async files => {
    let trash = null;
    const out = await ask("delete", files, { onTrash: run => { trash = run; } });
    return out === "native" && trash ? { trash } : out;
  };
  const wrap = (n, fn) => {
    const o = fm[n];
    if (typeof o !== "function") return;
    originals[n] = o;
    const s = { off: false }, w = fn(o, s);
    fm[n] = w;
    undo.push(() => { if (fm[n] === w) fm[n] = o; else s.off = true; });
  };
  const sel = f => {
    let hit = null;
    try {
      const ws = ctx.app.workspace, act = globalThis.document?.activeElement || null;
      const elsewhere = c => Boolean(act && c?.contains && !c.contains(act) && act !== act.ownerDocument?.body && !act.closest?.(".menu"));
      ws?.iterateAllLeaves?.(l => {
        const ds = l?.view?.tree?.selectedDoms, c = l?.view?.containerEl;
        if (hit || !ds || ds.size < 2 || (elsewhere(c) && l !== ws.activeLeaf)) return;
        const fs = [...ds].map(d => d?.file).filter(e => typeof e?.path === "string");
        if (fs.length > 1 && fs.some(e => e.path === f.path)) hit = fs;
      });
    } catch {}
    return hit;
  };
  for (const n of PROMPTS) {
    wrap(n, (o, s) => async function (f, ...r) {
      const p = f?.path;
      if (s.off || !ctx || ctx.disposed() || typeof p !== "string" || okP(p)) return o.call(this, f, ...r);
      let out;
      if (batch?.ps.has(p)) {
        const c = batch;
        c.ps.delete(p);
        out = await c.out;
        if (!c.ps.size) drop(c);
      } else {
        const isLive = e => !archivedPath(e.path, ctx.app), g = isLive(f) ? sel(f)?.filter(isLive) : null;
        if (g?.length > 1) {
          const c = { ps: new Set(g.map(e => e.path).filter(x => x !== p)), out: askPrompt(g) };
          batch = c;
          out = await c.out;
          if (c.ps.size) { clearTimeout(tm); tm = setTimeout(() => drop(c), 5000); } else drop(c);
        } else out = await askPrompt([f]);
      }
      return out === "native" || out?.trash ? thru(p, () => o.call(this, f, ...r), out) : out === "applied";
    });
  }
  wrap("trashFile", (o, s) => async function (f, ...r) {
    const p = f?.path;
    if (s.off || !ctx || ctx.disposed() || typeof p !== "string" || archivedPath(p, ctx.app)) return o.call(this, f, ...r);
    const entry = okP(p);
    if (entry) { pass.delete(p); return entry.trash ? entry.trash(p) : o.call(this, f, ...r); }
    const out = await ask("delete", [f], { quiet: true });
    if (out?.failed) throw out.failed;
    return out === "native" ? thru(p, () => o.call(this, f, ...r)) : out === "applied";
  });
  wrap("renameFile", (o, s) => async function (f, to, ...r) {
    const p = f?.path;
    if (!s.off && ctx && !ctx.disposed() && typeof p === "string" && typeof to === "string" && !okP(p)
      && !archivedPath(p, ctx.app) && archivedPath(to, ctx.app) && await ask("archive", [f], { to }) !== "native") return undefined;
    return o.call(this, f, to, ...r);
  });
  return rm;
}

module.exports = { installIntercept };
