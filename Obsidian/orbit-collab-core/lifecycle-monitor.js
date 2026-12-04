"use strict";

const fs = require("node:fs");
const nodePath = require("node:path");
const { place, inStore } = require("./store-layout");
const { teamConfigPath, rootNames, resolveTop } = require("./vault-paths");
const { newId } = require("../orbit-core/runtime/ids");
const { t } = require("../orbit-core/runtime/i18n");
const { _ } = require("./lifecycle-ops");
const R = require("./lifecycle-registries");
const A = require("./lifecycle-actions");

const TRACE_EVERY_MS = 21600000, AWAY_MS = 172800000, DAY = 86400000;
const PERSON_TYPES = Object.freeze([
  "leak", "partial-operation", "forked", "orphan-attachment", "unreadable-operation",
  "registry-missing", "registry-changed", "registry-unregistered", "registry-unreadable", "expired-batch", "cycle", "dangling-record",
]);

function buildRank(b) {
  const [v = "", l = ""] = _.T(b).split("+"), p = v.split(".").map(x => parseInt(x, 10) || 0);
  const m = /^(\d{4})\.(\d{2})\.(\d{2})(?:-dev\.(\d+))?/.exec(l);
  return [p[0] || 0, p[1] || 0, p[2] || 0, m ? Number(m[1] + m[2] + m[3]) : 0, m ? (m[4] === undefined ? Number.MAX_SAFE_INTEGER : Number(m[4])) : 0];
}
const compareRank = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
  return 0;
};

function electDevice(recs, { admins = [], device = "", build = "", seen = new Map(), now = Date.now(), awayMs = AWAY_MS } = {}) {
  const w = new Set(admins.map(_.low)), c = new Map();
  for (const r of _.A(recs)) {
    if (!r || !w.has(_.low(r.login || "")) || typeof r.device !== "string" || !r.device) continue;
    const at = Date.parse(r.at || "");
    c.set(r.device, { rank: buildRank(r.build), seen: Math.max(Number.isFinite(at) ? at : 0, Number(seen?.get?.(r.device)) || 0) });
  }
  if (device && !c.has(device)) c.set(device, { rank: buildRank(build), seen: Number(seen?.get?.(device)) || 0 });
  const all = [...c], pres = all.filter(([, e]) => now - e.seen <= awayMs);
  const pool = (pres.length ? pres : all).sort((a, b) => compareRank(b[1].rank, a[1].rank) || _.cmp(a[0], b[0]));
  return { device: pool[0]?.[0] || "", candidates: all.length, present: pres.length, away: all.filter(([, e]) => now - e.seen > awayMs).map(([id]) => id).sort() };
}

function lastStamp(s) {
  const ls = typeof s === "string" ? s.trimEnd().split("\n") : [];
  for (let i = ls.length - 1; i >= 0; i--) try { const v = Date.parse(JSON.parse(ls[i])?.ts || ""); if (Number.isFinite(v)) return v; } catch {}
  return 0;
}

async function readTail(ad, rel) {
  const b = ad.getBasePath?.();
  if (typeof b === "string" && b) {
    let fh = null;
    try {
      fh = await fs.promises.open(nodePath.join(b, ...rel.split("/")), "r");
      const { size } = await fh.stat(), n = Math.min(size, 8192);
      if (!n) return "";
      const buf = Buffer.allocUnsafe(n), { bytesRead } = await fh.read(buf, 0, n, size - n);
      return buf.subarray(0, bytesRead).toString("utf8");
    } catch {} finally { await fh?.close?.().catch(() => {}); }
  }
  return ad.read(rel);
}

function digestOf(fs, { now = Date.now() } = {}) {
  const c = new Map();
  for (const f of fs) if (PERSON_TYPES.includes(f.type)) c.set(f.type, (c.get(f.type) || 0) + (Number.isInteger(f.count) ? f.count : 1));
  if (!c.size) return null;
  const ts = [...c.keys()].sort(), total = [...c.values()].reduce((s, v) => s + v, 0), sig = ts.map(k => `${k}=${c.get(k)}`).join(",");
  let h = 0;
  for (const ch of sig) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const title = t("Lifecycle: {count} item(s) need a person", { count: total });
  return {
    title, body: [title, ...ts.map(k => `- ${c.get(k)} × ${k}`), "lifecycle.health / lifecycle.scan"].join("\n").slice(0, 1990),
    key: `lifecycle-digest-${new Date(now).toISOString().slice(0, 10)}-${h.toString(16).padStart(8, "0")}`,
    signature: sig, total, counts: Object.fromEntries(c),
  };
}

class LifecycleMonitor {
  constructor(service) {
    Object.assign(this, { service, plugin: service.plugin, app: service.app, tm: null, tick: null, running: null, wanted: null, inp: 0, lastTr: 0, trF: [] });
    Object.assign(this, { healthValue: null, pend: new Map(), decC: null, dirtyNotes: new Set(), selfW: new Map(), presC: { at: 0, fs: new Map(), seen: new Map() } });
    Object.assign(this, { runs: 0, retryTimer: null, retryMs: 15000, rSt: 0, waitS: false, started: false, disposed: false, refs: [], lq: Promise.resolve(), rq: Promise.resolve() });
  }
  start() {
    if (this.started || this.disposed) return;
    this.started = true;
    const ws = this.app?.workspace, host = globalThis.window;
    if (typeof ws?.on === "function") {
      this.refs.push(
        ws.on("orbit-sync:pulled", d => this.request("pull", 5000, { trace: _.A(d?.changed).length >= 50 })),
        ws.on("orbit-moves:changed", () => this.request("moves", 15000)),
        ws.on("orbit-sync:changed", () => { if (this.waitS && this.syncState().ready) this.request("sync-ready", 5000); }),
      );
    }
    if (host && typeof this.plugin.registerDomEvent === "function") {
      for (const n of ["keydown", "pointerdown", "wheel"]) this.plugin.registerDomEvent(host, n, () => { this.inp = Date.now(); }, { passive: true, capture: true });
    }
    this.tick = setInterval(() => { if (Date.now() - this.lastTr >= TRACE_EVERY_MS) this.request("period", 0, { trace: true }); }, 6e5);
    this.request("start", 3e4, { trace: true });
  }
  touched(ps = []) {
    if (!this.started) return;
    const now = Date.now();
    for (const [p, u] of this.selfW) if (u < now) this.selfW.delete(p);
    if (ps.length && ps.every(p => this.selfW.has(p))) return;
    for (const p of ps) if (typeof p === "string" && _.isMd(p) && this.dirtyNotes.size < 5000) this.dirtyNotes.add(p);
    this.request("vault", 15000);
  }
  request(reason, d = 15000, { trace = false } = {}) {
    if (this.disposed) return;
    this.wanted = { reason: this.wanted ? this.wanted.reason : reason, trace: Boolean(this.wanted?.trace || trace), at: Math.min(this.wanted?.at ?? Infinity, Date.now() + d), imm: Boolean(this.wanted?.imm) };
    if (!this.running) { clearTimeout(this.tm); this.tm = setTimeout(() => this.fire(), Math.max(0, this.wanted.at - Date.now())); }
  }
  fire() {
    this.tm = null;
    if (this.disposed || this.running || !this.wanted) return;
    if (Date.now() - this.inp < 5000 || this.service.applying || this.plugin.storeMoving) { this.tm = setTimeout(() => this.fire(), 5000); return; }
    const w = this.wanted;
    this.wanted = null;
    void this.pass(w.reason, { trace: w.trace }).catch(() => {});
  }
  async pass(reason = "request", { trace = false } = {}) {
    if (this.disposed) return this.healthValue;
    if (this.running) {
      this.wanted = { reason: this.wanted?.reason || reason, trace: Boolean(this.wanted?.trace || trace), at: Date.now(), imm: true };
      await this.running.catch(() => {});
      return this.running || this.healthValue;
    }
    const go = async (r, tr) => {
      for (let nx = { reason: r, trace: tr }; nx && !this.disposed;) {
        await this.run(nx.reason, { trace: nx.trace });
        nx = !this.disposed && this.wanted && (this.wanted.imm || this.wanted.at <= Date.now()) ? this.wanted : null;
        if (nx) this.wanted = null;
      }
      return this.healthValue;
    };
    this.running = go(reason, trace);
    try { return await this.running; }
    finally {
      this.running = null;
      if (this.wanted && !this.disposed) { clearTimeout(this.tm); this.tm = setTimeout(() => this.fire(), Math.max(0, this.wanted.at - Date.now())); }
    }
  }
  async run(reason, { trace }) {
    const t0 = Date.now(), errs = [], dirty = [...this.dirtyNotes];
    this.runs++; this.dirtyNotes.clear();
    await this.presence().catch(() => null);
    const el = this.election();
    let reg = [], exp = [];
    try {
      await this.service.load();
      const s = await this.settleRegistries({ cause: "pass:" + reason, write: el.acting, gate: this.syncState(), parse: dirty, trackSkipped: true });
      reg = s.report; s.unparsed.forEach(p => this.dirtyNotes.add(p));
      if (s.unparsed.length) this.request("more", 15000);
    } catch (e) { dirty.forEach(p => this.dirtyNotes.add(p)); errs.push("registries: " + _.err(e)); }
    if (trace || !this.lastTr) try { this.trF = (await this.service.scan()).findings; this.lastTr = Date.now(); } catch (e) { errs.push("scan: " + _.err(e)); }
    try {
      const dec = await this.declarations(), f = this.service.facts();
      exp = R.expiredBatches(this.ops(), { retentionDays: dec.retentionDays, exists: p => this.service.exists(p), reverted: f.reverted });
    } catch (e) { errs.push("archive: " + _.err(e)); }
    const dirs = [resolveTop(rootNames(this.app), "attachments"), ...reg.map(e => (this.decC?.v?.registries || []).find(s => s.id === e.id)?.files).filter(Boolean)];
    const findings = [
      ...this.trF.map(f => (f.type === "orphan-attachment" && !dirs.some(d => R.within(f.path, d)) ? { ...f, type: "unused-file", written: "derived" } : f)),
      ...reg.flatMap(e => e.findings),
      ...exp.map(e => ({ type: "expired-batch", operation: e.operation, count: e.count, paths: e.paths, days: e.days, written: "person" })),
    ];
    const counts = {}, per = findings.filter(f => PERSON_TYPES.includes(f.type));
    findings.forEach(f => { counts[f.type] = (counts[f.type] || 0) + 1; });
    const h = Object.freeze({
      at: new Date().toISOString(), reason, device: this.service.device(), actor: this.service.actor() || "", acting: el.acting, electedDevice: el.device,
      state: errs.length ? "failed" : per.length ? "attention" : "ok", took: Date.now() - t0, counts, findings: findings.slice(0, 20), total: findings.length,
      needPerson: per.length, registries: reg.map(({ findings: l, ...r }) => ({ ...r, findings: l.length })),
      traced: this.lastTr ? new Date(this.lastTr).toISOString() : "", nextTrace: new Date((this.lastTr || t0) + TRACE_EVERY_MS).toISOString(), errors: errs,
    });
    this.healthValue = h;
    try { this.plugin.setIssue?.("lifecycle-monitor", errs.length ? new Error(errs.join("; ")) : null); } catch {}
    const wait = el.acting && reg.some(e => e.state === "pending" && String(e.reason || "").startsWith("sync-"));
    this.waitS = wait;
    if (!wait) { clearTimeout(this.retryTimer); this.retryTimer = null; this.rSt = 0; }
    else if (!this.disposed && !this.retryTimer) this.retryTimer = setTimeout(() => { this.retryTimer = null; this.request("retry", 0); }, Math.min(this.retryMs * 2 ** this.rSt++, 12e4));
    if (el.acting && !errs.length) await this.digest(findings).catch(() => {});
    this.app?.workspace?.trigger?.("orbit-lifecycle:health", h);
    return h;
  }
  election() {
    const a = this.service.actor(), dev = this.service.device();
    if (!a || !dev || !this.plugin.isAdmin?.(a)) return { acting: false, device: "", candidates: 0 };
    const recs = _.safe(() => [...(this.plugin.devices?.values?.() || [])].map(e => e?.record || e).filter(Boolean), []);
    const c = electDevice(recs, { admins: this.plugin.admins?.() || [], device: dev, build: _.safe(() => this.plugin.suiteBuild?.(), ""), seen: this.presC.seen });
    return { acting: c.device === dev, device: c.device, candidates: c.candidates, away: c.away };
  }
  async presence() {
    const now = Date.now(), pc = this.presC;
    if (pc.at && now - pc.at < 6e5) return pc.seen;
    const ad = this.app?.vault?.adapter, adms = new Set((this.plugin.admins?.() || []).map(_.low)), seen = new Map(), live = new Set();
    if (!ad || !adms.size) return seen;
    const d = new Date(now);
    for (const m of [d.toISOString().slice(0, 7), new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 15)).toISOString().slice(0, 7)]) {
      const dir = place("diagnostics") + "/" + m;
      let fs = [];
      try { fs = await ad.exists(dir) ? (await ad.list(dir)).files : []; } catch {}
      for (const p of fs) {
        const h = /^([A-Za-z0-9-]+)--([A-Za-z0-9-]+)\.jsonl$/.exec(_.base(p));
        if (!h || !adms.has(_.low(h[1]))) continue;
        live.add(p);
        let sm = "";
        try { sm = _.statK(await ad.stat(p)); } catch {}
        let v = pc.fs.get(p);
        if (!v || !sm || v.sm !== sm) { let raw = ""; try { raw = await readTail(ad, p); } catch {} v = { sm, seen: lastStamp(raw) }; pc.fs.set(p, v); }
        seen.set(h[2], Math.max(seen.get(h[2]) || 0, v.seen));
      }
    }
    for (const k of [...pc.fs.keys()]) if (!live.has(k)) pc.fs.delete(k);
    pc.at = now; pc.seen = seen;
    return seen;
  }
  syncState() {
    const s = this.app?.plugins?.plugins?.["orbit-sync"]?.api, open = { ready: true, reason: "", conflicts: new Set() };
    if (typeof s?.status !== "function") return open;
    return _.safe(() => {
      const st = s.status() || {}, cs = Number(st.conflicts) > 0 && typeof s.conflicts === "function" ? _.safe(() => s.conflicts(), []) : [];
      const conflicts = new Set(cs.map(i => _.norm(i?.path || "")).filter(Boolean));
      if (Number(st.behind) > 0) return { ready: false, reason: "sync-behind", conflicts };
      return Array.isArray(st.waitingMerge) && st.waitingMerge.length ? { ready: false, reason: "sync-waiting-merge", conflicts } : { ready: true, reason: "", conflicts };
    }, open);
  }
  async declarations() {
    const ad = this.app?.vault?.adapter, p = teamConfigPath(rootNames(this.app), R.DECLARATION_FILE);
    if (!ad || !await ad.exists(p)) { this.decC = null; return { path: p, registries: [], retentionDays: R.RETENTION_DAYS, errors: [] }; }
    let sm = "";
    try { sm = typeof ad.stat === "function" ? _.statK(await ad.stat(p)) : ""; } catch {}
    if (sm && this.decC?.sm === sm) return this.decC.v;
    const v = { path: p, ...R.parseDeclarations(await ad.read(p)) };
    if (sm) this.decC = { sm, v };
    return v;
  }
  ops() { return _.safe(() => this.service.operations(), []); }
  async parse(notes, spec) {
    const parsed = new Map(), skipped = [], q = [], seen = new Set(), sv = this.service;
    const opts = { exists: p => sv.exists(p), configDir: this.app.vault.configDir || ".obsidian" };
    for (const raw of notes) {
      const f = sv.fileAt(raw);
      for (const n of _.isDir(f) ? _.walk(f) : [raw]) {
        const nk = _.nfc(n);
        if (seen.has(nk) || !R.countedNote(n, spec, opts)) continue;
        const fl = sv.fileAt(n);
        if (!fl) continue;
        seen.add(nk);
        if (q.length < 200) q.push(fl); else skipped.push(fl.path);
      }
    }
    const res = this.app.metadataCache?.resolvedLinks || {};
    for (let i = 0; i < q.length; i += 16) {
      await Promise.all(q.slice(i, i + 16).map(async f => {
        try {
          const ts = R.noteTargets(f.path, await this.app.vault.cachedRead(f));
          for (const d of Object.keys(res[f.path] || {})) ts.add(_.norm(d));
          parsed.set(f.path, ts);
        } catch {}
      }));
    }
    return { parsed, skipped };
  }
  settleRegistries(opts = {}) {
    const go = () => this._settleRegistries(opts), pend = this.rq.then(go, go);
    this.rq = pend.catch(() => {});
    return pend;
  }
  async _settleRegistries({ cause = "", write = false, gate = { ready: true, reason: "", conflicts: new Set() }, extra = [], parse = [], trackSkipped = false } = {}) {
    const dec = await this.declarations(), report = [], act = new Set(dec.registries.map(s => s.id)), unp = new Set(), sv = this.service, ad = this.app.vault.adapter;
    for (const id of [...this.pend.keys()]) if (!act.has(id)) this.pend.delete(id);
    for (const sp of dec.registries) {
      const e = { id: sp.id, path: sp.path, rows: 0, state: "current", changes: 0, removed: 0, findings: [] };
      report.push(e);
      if (inStore(sp.path) || inStore(sp.files)) {
        e.state = "refused"; e.findings = [{ type: "registry-unreadable", registry: sp.id, path: sp.path, reason: "inside store", written: "person" }];
        continue;
      }
      const f = sv.fileAt(sp.path);
      if (!f) { e.state = "absent"; continue; }
      try {
        const ids = new Set(extra.map(o => o.id)), list = [...this.ops().filter(o => !ids.has(o.id)), ...extra];
        const fromOps = R.forwarder(R.movesOfOperations(list)), rems = R.removalsOfOperations(list), fmt = R.FORMATS[sp.format];
        const fwd = p => {
          const a = fromOps(p);
          if (a && sv.exists(a)) return sv.fileAt(a)?.path || a;
          const b = sv.follow(p);
          return b && b !== p && sv.exists(b) ? sv.fileAt(b)?.path || b : a || "";
        };
        const counted = n => R.countedNote(n, sp, { exists: p => sv.exists(p), configDir: this.app.vault.configDir || ".obsidian" });
        const plan = async () => {
          const bef = await ad.read(f.path), man = R.parseManifest(bef, sp), rows = man[fmt.rows];
          const mvR = rows.filter(r => r && typeof r[fmt.path] === "string" && !sv.exists(r[fmt.path]) && fwd(r[fmt.path]));
          const mvS = new Set(mvR.map(r => _.norm(fwd(r[fmt.path]))));
          const backs = [];
          if (mvS.size) for (const [fr, ts] of Object.entries(this.app.metadataCache?.resolvedLinks || {})) if (Object.keys(ts || {}).some(k => mvS.has(_.norm(k)))) backs.push(fr);
          const rec = this.ops().filter(o => o.action === "restore" && _.live(o) && Date.now() - Date.parse(o.at) <= 6048e5).flatMap(o => o.documents.map(d => d.path));
          const mvN = rows.flatMap(r => _.A(r?.[fmt.notes])).filter(n => typeof n === "string" && !sv.exists(n)).map(fwd).filter(Boolean);
          const { parsed, skipped } = await this.parse([...new Set([...parse, ...rec, ...mvN, ...mvR.flatMap(r => _.A(r[fmt.notes])), ...backs].map(p => sv.follow(p)))], sp);
          skipped.forEach(s => unp.add(s));
          return {
            bef, man,
            pl: R.planRegistry(man, sp, {
              exists: p => sv.exists(p), size: p => { const x = sv.fileAt(p); return Number.isInteger(x?.stat?.size) ? x.stat.size : null; },
              forward: fwd, noteForward: fwd, removed: p => rems.has(_.norm(p)), counted, parsed, files: _.walk(sv.fileAt(sp.files)),
            }),
          };
        };
        let { bef, man, pl } = await plan();
        e.rows = man[fmt.rows].length; e.findings = pl.findings;
        if (!pl.changed) continue;
        e.changes = pl.changes.length; e.removed = pl.dropped.length;
        const blk = !write ? "not-acting" : !gate.ready ? gate.reason : gate.conflicts?.has(_.norm(f.path)) ? "sync-conflict" : "";
        if (blk) {
          e.state = "pending"; e.reason = blk; this.pend.set(sp.id, { cause, changes: e.changes, reason: blk });
          e.findings = [...e.findings, { type: "registry-pending", registry: sp.id, count: e.changes + e.removed, written: "derived" }];
          continue;
        }
        if (await ad.read(f.path) !== bef) ({ bef, man, pl } = await plan());
        if (!pl.changed) { e.state = "current"; continue; }
        this.selfW.set(f.path, Date.now() + 5000);
        await ad.write(f.path, R.serialize(pl.manifest));
        this.pend.delete(sp.id); e.state = "updated";
        await this.record({
          action: "registry.update", target: f.path, cause, summary: `${f.path}: ${pl.changes.length} updated, ${pl.dropped.length} removed`,
          undo: "Restore before values or revert commit", changes: [...pl.changes, ...pl.dropped.map(r => ({ row: r[fmt.path], removed: r }))],
        });
      } catch (er) {
        e.state = "unreadable";
        e.findings = [{ type: "registry-unreadable", registry: sp.id, path: sp.path, reason: _.err(er).slice(0, 200), written: "person" }];
      }
    }
    return trackSkipped ? { report, unparsed: [...unp] } : report;
  }
  async finalize(op, { parse = [] } = {}) {
    if (this.disposed || !op) return [];
    const a = this.service.actor();
    try {
      return await this.settleRegistries({
        cause: "operation:" + op.id, write: Boolean(a && this.plugin.isAdmin?.(a)), gate: this.syncState(),
        extra: [{ ...op, state: op.state === "planned" ? "applied" : op.state }], parse,
      });
    } catch { return []; }
  }
  async record({ action, target = "", cause = "", summary = "", undo = "", changes = [] }) {
    const actor = this.service.actor(), device = this.service.device();
    if (!actor || !device) return null;
    const entry = A.createAction({ id: newId(), at: new Date().toISOString(), device, actor, action, target, cause, summary, undo, changes });
    const p = A.actionFile(place("lifecycle"), device, entry.at), ad = this.app.vault.adapter, ln = A.actionLine(entry);
    const go = async () => {
      try {
        await this.plugin.workspaceService?.ensureFolder?.(_.dir(p));
        if (typeof ad.append === "function" && await ad.exists(p)) await ad.append(p, ln);
        else await ad.write(p, (await ad.exists(p) ? await ad.read(p) : "") + ln);
      } catch {}
    };
    const pend = this.lq.then(go, go);
    this.lq = pend.catch(() => {});
    await pend;
    return entry;
  }
  async log({ since = "", limit = 100, device = "" } = {}) {
    _.chk((!since || (typeof since === "string" && Number.isFinite(Date.parse(since)))) && Number.isInteger(limit) && limit >= 1 && limit <= 500 && typeof device === "string");
    const ad = this.app.vault.adapter, root = place("lifecycle"), out = [], probs = [];
    if (!await ad.exists(root)) return { entries: [], problems: probs, operations: [] };
    for (const dir of (await ad.list(root)).folders.sort().reverse()) {
      if (since && _.base(dir) < since.slice(0, 7)) break;
      for (const p of (await ad.list(dir)).files) {
        const own = A.deviceOfFile(_.base(p));
        if (!own || (device && own !== device)) continue;
        const r = A.parseActions(await ad.read(p));
        r.problems.forEach(pr => probs.push({ path: p, ...pr }));
        for (const e of r.actions) if (!since || _.iso(e.at, since) >= 0) out.push(e);
      }
      if (out.length >= limit * 4) break;
    }
    out.sort((a, b) => _.byIso(b, a));
    const operations = this.ops().filter(o => !since || _.iso(o.at, since) >= 0).slice().reverse().slice(0, limit).map(o => ({
      id: o.id, action: o.action, actor: o.actor, device: o.device, at: o.at, state: o.state, ...(o.agent ? { agent: o.agent } : {}),
      documents: o.documents.map(d => ({ path: d.path, to: d.to })),
      attachments: o.attachments.map(a => ({ path: a.path, to: a.to, choice: a.choice, done: a.done })), restores: o.restores,
    }));
    return { entries: out.slice(0, limit), problems: probs.slice(0, 20), operations };
  }
  async health({ refresh = false } = {}) { _.chk(typeof refresh === "boolean"); return refresh || !this.healthValue ? this.pass(refresh ? "request" : "first", { trace: true }) : this.healthValue; }
  healthLine() {
    const h = this.healthValue;
    if (!h) return t("Lifecycle check: not run yet on this device.");
    if (h.state === "failed") return t("Lifecycle check failed at {at}: {error}", { at: h.at, error: h.errors.join("; ") });
    return h.needPerson
      ? t("Lifecycle check at {at}: {count} item(s) need a person; repairs run on {device}.", { at: h.at, count: h.needPerson, device: h.electedDevice || "-" })
      : t("Lifecycle check at {at}: healthy; repairs run on {device}.", { at: h.at, device: h.electedDevice || "-" });
  }
  async digest(fs) {
    const d = digestOf(fs);
    if (!d) return null;
    const k = "orbit-lifecycle-digest:" + this.service.actor(), now = Date.now(), last = _.lsG(this.app, k);
    if (last && now - (Number(last.at) || 0) < DAY * (last.signature === d.signature ? 7 : 1)) return null;
    const nt = this.app.plugins?.plugins?.["orbit-notify"]?.api, post = nt?.postSystemNotice || nt?.postNotice, adms = (this.plugin.admins?.() || []).filter(Boolean);
    if (typeof post !== "function" || !adms.length) return null;
    const res = await post.call(nt, { to: adms.slice(0, 50), title: d.title, body: d.body, key: d.key, days: 7 });
    _.lsS(this.app, k, { signature: d.signature, at: now, notice: res?.notice?.id || "" });
    return res;
  }
  dispose() {
    this.disposed = true; clearTimeout(this.tm); clearTimeout(this.retryTimer); clearInterval(this.tick);
    this.refs.forEach(r => this.app?.workspace?.offref?.(r)); this.refs = [];
    [this.pend, this.dirtyNotes, this.selfW, this.presC.fs].forEach(m => m.clear());
  }
}

module.exports = { LifecycleMonitor, electDevice, buildRank, compareRank, digestOf, lastStamp, PERSON_TYPES, TRACE_EVERY_MS, AWAY_MS };
