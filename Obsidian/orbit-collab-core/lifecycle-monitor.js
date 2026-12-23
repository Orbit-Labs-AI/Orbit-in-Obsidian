"use strict";

const fs = require("node:fs");
const nodePath = require("node:path");
const { place, inStore } = require("./store-layout");
const { resolveTop, rootNames, teamConfigPath } = require("./vault-paths");
const { teamFileReader } = require("./team-file");
const { newId } = require("../orbit-core/runtime/ids");
const { S, DAY, live, validAction, createAction, actionLine, actionFile, chk, pick } = require("./lifecycle-records");
const { t } = require("../orbit-core/runtime/i18n");
const { isIndexCompleteSoon } = require("../orbit-core/runtime/metadata-index");
const { isAbsent } = require("../orbit-core/storage/absent");
const { shapeOf } = require("./lifecycle-steps");
const { info, warn } = require("./lifecycle-diagnostics");
const { _ } = require("./reference-providers");
const { statK } = require("./lifecycle-load");
const {
  asUnused, countedNote, expiredBatches, forwarder, movesOfOperations, noteTargets,
  parseDeclarations, planRegistry, relOk, removalsOfOperations, serialize, walk,
} = require("./lifecycle-registries");
const { T, O, A, nfc, low, norm, base, dir, err, isMd, isDir, cmp, iso, byIso, safe } = _;

const F = Object.freeze;
const AWAY_MS = 1728e5, TRACE_MS = 216e5;
const FINDING = F({
  dangling: "Records that point to a document gone without a trace", "dangling-record": "Records that point to a record that no longer exists",
  orphan: "Records whose owner is gone", "orphan-attachment": "Attachments that no note or canvas uses",
  cycle: "Chains of tasks that lead to no live document", leak: "Items whose documents were archived or deleted elsewhere",
  "stale-operation": "Operations left planned for more than 7 days", "partial-operation": "Operations that ended with problems",
  forked: "Archived copies of pages that live on under another name",
  "held-records": "Records this device cannot read; what they point to is unknown, so nothing is collected for them",
  "unreadable-operation": "Operation records that could not be read",
  "registry-missing": "Registry rows whose file is gone", "registry-changed": "Registered files that have changed",
  "registry-unregistered": "Files without a row in the registry", "registry-unreadable": "Registries that are not valid",
  "expired-batch": "Archived files past their retention",
});
const ACTION = F({
  leak: "Settle what nothing keeps: lifecycle.settle, or Rebuild caches and clean up.",
  "partial-operation": "Try the operation again: lifecycle.retry, or Rebuild caches and clean up.",
  forked: "Delete one of the two.",
  "orphan-attachment": "Archive or delete the attachments that no page uses.",
  "unreadable-operation": "Repair or remove the unreadable lifecycle records.",
  "registry-missing": "Bring the files back or remove their rows from the registry.",
  "registry-changed": "Keep each changed original as a new file.",
  "registry-unregistered": "Sort the new attachments and register them.",
  "registry-unreadable": "Correct the registry or its entry in registries.json.",
  "expired-batch": "Remove the archive batches past their retention in one commit.",
  cycle: "Break the cycle of linked tasks or decisions.",
  "dangling-record": "Remove the links to records that no longer exist.",
});
const PTYPES = Object.keys(ACTION);
const ACT_FILE = /^([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)\.actions\.jsonl$/;

const lsG = (app, k, d = null) => safe(() => app.loadLocalStorage?.(k), d);
const lsS = (app, k, v) => { try { app.saveLocalStorage?.(k, v); } catch {} };

function buildRank(b) {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\+(\d{4})\.(\d{2})\.(\d{2})(?:-dev\.(\d+))?)?/.exec(T(b));
  return m ? [+m[1] || 0, +m[2] || 0, +m[3] || 0, m[4] ? Number(m[4] + m[5] + m[6]) : 0, m[4] ? (m[7] === undefined ? Number.MAX_SAFE_INTEGER : +m[7]) : 0] : [0, 0, 0, 0, 0];
}
const compareRank = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
  return 0;
};

function electDevice(recs, { admins = [], device = "", build = "", seen = new Map(), now = Date.now(), awayMs = AWAY_MS } = {}) {
  const w = new Set(admins.map(low)), c = new Map();
  for (const r of A(recs)) {
    if (!r || !w.has(low(r.login || "")) || typeof r.device !== "string" || !r.device) continue;
    const tm = Date.parse(r.at || "");
    c.set(r.device, { rank: buildRank(r.build), seen: Math.max(Number.isFinite(tm) ? tm : 0, Number(seen?.get?.(r.device)) || 0) });
  }
  if (device && !c.has(device)) c.set(device, { rank: buildRank(build), seen: Number(seen?.get?.(device)) || 0 });
  const all = [...c], pres = all.filter(([, e]) => now - e.seen <= awayMs);
  const pool = (pres.length ? pres : all).sort((a, b) => compareRank(b[1].rank, a[1].rank) || cmp(a[0], b[0]));
  return { device: pool[0]?.[0] || "", candidates: all.length, present: pres.length, away: all.filter(([, e]) => now - e.seen > awayMs).map(([id]) => id).sort() };
}

function lastStamp(s) {
  const ls = typeof s === "string" ? s.trimEnd().split("\n") : [];
  for (let i = ls.length - 1; i >= 0; i--) try { const v = Date.parse(JSON.parse(ls[i])?.ts || ""); if (Number.isFinite(v)) return v; } catch {}
  return 0;
}

function digestOf(fs0, { now = Date.now() } = {}) {
  const c = new Map();
  for (const f of fs0) if (PTYPES.includes(f.type)) c.set(f.type, (c.get(f.type) || 0) + (Number.isInteger(f.count) ? f.count : 1));
  if (!c.size) return null;
  const ts = [...c.keys()].sort(), total = [...c.values()].reduce((s, v) => s + v, 0), sig = ts.map(k => `${k}=${c.get(k)}`).join(",");
  let h = 0;
  for (const ch of sig) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const title = t("Lifecycle: {count} item(s) need a person", { count: total });
  return {
    title, body: [title, ...ts.map(k => "- " + t("{count} × {type}: {action}", { count: c.get(k), type: t(FINDING[k]), action: t(ACTION[k]) })), t("Agents read the details with lifecycle.health and lifecycle.scan.")].join("\n").slice(0, 1990),
    key: `lifecycle-digest-${new Date(now).toISOString().slice(0, 10)}-${h.toString(16).padStart(8, "0")}`,
    signature: sig, total, counts: Object.fromEntries(c),
  };
}

class LifecycleMonitor {
  constructor(service) {
    Object.assign(this, {
      service, plugin: service.plugin, app: service.app, healthValue: null, wanted: null, retryTimer: null, running: null,
      inp: 0, lastTr: 0, trF: [], dirtyNotes: new Set(), selfW: new Map(), presC: { at: 0, fs: new Map(), seen: new Map() },
      retryMs: 15000, rSt: 0, refs: [], lq: Promise.resolve(), rq: Promise.resolve(),
    });
  }
  ser(k, fn) { const p = this[k].then(fn, fn); this[k] = p.catch(() => {}); return p; }
  queue(reason, at, trace, imm) {
    const w = this.wanted;
    this.wanted = { reason: w?.reason || reason, trace: Boolean(w?.trace || trace), at, imm: Boolean(w?.imm || imm) };
  }
  start() {
    if (this.started || this.disposed) return;
    this.started = true;
    const ws = this.app?.workspace, host = globalThis.window;
    if (typeof ws?.on === "function") {
      this.refs.push(
        ws.on("orbit-sync:pulled", d => this.request("pull", 5000, { trace: A(d?.changed).length >= 50 })),
        ws.on("orbit-moves:changed", () => this.request("moves", 15000)),
        ws.on("orbit-sync:changed", () => { if (this.waitS && this.syncState().ready) this.request("sync-ready", 5000); }),
      );
    }
    if (host && typeof this.plugin.registerDomEvent === "function") {
      for (const n of ["keydown", "pointerdown", "wheel"]) this.plugin.registerDomEvent(host, n, () => { this.inp = Date.now(); }, { passive: true, capture: true });
    }
    this.tick = setInterval(() => { if (Date.now() - this.lastTr >= TRACE_MS) this.request("period", 0, { trace: true }); }, 6e5);
    this.request("start", 3e4, { trace: true });
  }
  touched(ps = []) {
    if (!this.started) return;
    const now = Date.now();
    for (const [p, u] of this.selfW) if (u < now) this.selfW.delete(p);
    if (ps.length && ps.every(p => this.selfW.has(p))) return;
    for (const p of ps) if (typeof p === "string" && isMd(p) && this.dirtyNotes.size < 5000) this.dirtyNotes.add(p);
    this.request("vault", 15000);
  }
  arm() {
    if (!this.wanted || this.running || this.disposed) return;
    clearTimeout(this.tm);
    this.tm = setTimeout(() => {
      this.tm = null;
      if (this.disposed || this.running || !this.wanted) return;
      if (Date.now() - this.inp < 5000 || this.service.applying || this.plugin.storeMoving) { this.tm = setTimeout(() => this.arm(), 5000); return; }
      const w = this.wanted;
      this.wanted = null;
      void this.pass(w.reason, { trace: w.trace }).catch(error => warn(this.plugin, "monitor-failed", error));
    }, Math.max(0, this.wanted.at - Date.now()));
  }
  request(reason, d = 15000, { trace = false } = {}) {
    if (this.disposed) return;
    this.queue(reason, Math.min(this.wanted?.at ?? Infinity, Date.now() + d), trace, false);
    this.arm();
  }
  async pass(reason = "request", { trace = false } = {}) {
    if (this.disposed) return this.healthValue;
    if (this.running) {
      this.queue(reason, Date.now(), trace, true);
      await this.running.catch(() => {});
      return this.running || this.healthValue;
    }
    this.running = (async () => {
      for (let nx = { reason, trace }; nx && !this.disposed;) {
        await this.run(nx.reason, { trace: nx.trace });
        nx = !this.disposed && this.wanted && (this.wanted.imm || this.wanted.at <= Date.now()) ? this.wanted : null;
        if (nx) this.wanted = null;
      }
      return this.healthValue;
    })();
    try { return await this.running; } finally { this.running = null; this.arm(); }
  }
  async run(reason, { trace }) {
    const t0 = Date.now(), errs = [], problems = [], dirty = [...this.dirtyNotes];
    const failed = (what, e) => { errs.push(what + ": " + err(e)); if (e?.code !== "NOT_READY") problems.push(errs.at(-1)); };
    this.dirtyNotes.clear();
    await this.presence().catch(error => warn(this.plugin, "presence-failed", error));
    const el = this.election();
    let reg = [], exp = [], dec = null;
    try {
      await this.service.load();
      const s = await this.settleRegistries({ cause: "pass:" + reason, write: el.acting, gate: () => this.syncState(), parse: dirty, trackSkipped: true });
      reg = s.report;
      if (reg.some(e => e.state === "unreadable" || (e.state === "pending" && e.reason !== "not-acting"))) dirty.forEach(p => this.dirtyNotes.add(p));
      s.unparsed.forEach(p => this.dirtyNotes.add(p));
      if (s.unparsed.length) this.request("more", 15000);
    } catch (e) { dirty.forEach(p => this.dirtyNotes.add(p)); failed("registries", e); }
    if (trace || !this.lastTr) try { this.trF = (await this.service.scan()).findings; this.lastTr = Date.now(); } catch (e) { failed("scan", e); }
    try {
      dec = await this.declarations();
      exp = expiredBatches(this.ops(), { retentionDays: dec.retentionDays, exists: p => this.service.exists(p), reverted: this.service.facts().reverted });
    } catch (e) { failed("archive", e); }
    const findings = [
      ...asUnused(this.trF, resolveTop(rootNames(this.app), "attachments"), A(dec?.registries)),
      ...(A(dec?.errors).length ? [{ type: "registry-unreadable", path: dec.path, reason: dec.errors.join(", ").slice(0, 200), written: "person" }] : []),
      ...reg.flatMap(e => e.findings),
      ...exp.map(e => ({ type: "expired-batch", operation: e.operation, count: e.count, paths: e.paths, days: e.days, written: "person" })),
    ];
    const counts = {}, per = findings.filter(f => PTYPES.includes(f.type));
    findings.forEach(f => { counts[f.type] = (counts[f.type] || 0) + 1; });
    const h = F({
      at: new Date().toISOString(), reason, device: this.service.device(), actor: this.service.actor() || "", acting: el.acting, electedDevice: el.device,
      state: errs.length ? "failed" : per.length ? "attention" : "ok", took: Date.now() - t0, counts, findings: findings.slice(0, 20), total: findings.length,
      needPerson: per.length, registries: reg.map(({ findings: l, ...r }) => ({ ...r, findings: l.length })),
      traced: this.lastTr ? new Date(this.lastTr).toISOString() : "", nextTrace: new Date((this.lastTr || t0) + TRACE_MS).toISOString(), errors: errs,
    });
    this.healthValue = h;
    info(this.plugin, "health", { state: h.state, findings: h.total, person: h.needPerson, took: h.took, acting: h.acting, registries: reg.length, errors: errs.length });
    try { this.plugin.setIssue?.("lifecycle-monitor", problems.length ? new Error(problems.join("; ")) : null); } catch {}
    this.waitS = el.acting && reg.some(e => e.state === "pending" && e.reason !== "not-acting");
    const wait = this.waitS || errs.length > problems.length;
    if (!wait) { clearTimeout(this.retryTimer); this.retryTimer = null; this.rSt = 0; }
    else if (!this.disposed && !this.retryTimer) {
      this.retryTimer = setTimeout(() => { this.retryTimer = null; this.request("retry", 0); }, Math.min(this.retryMs * 2 ** this.rSt++, 12e4));
    }
    if (el.acting && !errs.length) await this.digest(findings).catch(error => warn(this.plugin, "digest-failed", error));
    this.app?.workspace?.trigger?.("orbit-lifecycle:health", h);
    return h;
  }
  election() {
    const a = this.service.actor(), dev = this.service.device();
    if (!a || !dev || !this.plugin.isAdmin?.(a)) return { acting: false, device: "", candidates: 0 };
    const recs = safe(() => [...(this.plugin.devices?.values?.() || [])].map(e => e?.record || e).filter(Boolean), []);
    const c = electDevice(recs, { admins: this.plugin.admins?.() || [], device: dev, build: safe(() => this.plugin.suiteBuild?.(), ""), seen: this.presC.seen });
    return { acting: c.device === dev, device: c.device, candidates: c.candidates, away: c.away };
  }
  async presence() {
    const now = Date.now(), pc = this.presC;
    if (pc.at && now - pc.at < 6e5) return pc.seen;
    const ad = this.app?.vault?.adapter, adms = new Set((this.plugin.admins?.() || []).map(low)), seen = new Map(), liveF = new Set();
    if (!ad || !adms.size) return seen;
    const d = new Date(now), baseP = ad.getBasePath?.();
    const tail = async p => {
      if (typeof baseP === "string" && baseP) {
        let fh;
        try {
          fh = await fs.promises.open(nodePath.join(baseP, ...p.split("/")), "r");
          const { size } = await fh.stat(), n = Math.min(size, 8192), buf = Buffer.allocUnsafe(n);
          return n ? buf.subarray(0, (await fh.read(buf, 0, n, size - n)).bytesRead).toString("utf8") : "";
        } catch {} finally { await fh?.close?.().catch(() => {}); }
      }
      return ad.read(p);
    };
    for (const m of [d, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 15))].map(x => x.toISOString().slice(0, 7))) {
      const folder = place("diagnostics") + "/" + m;
      let fs0 = [];
      try { if (await ad.exists(folder)) fs0 = (await ad.list(folder)).files; } catch {}
      for (const p of fs0) {
        const h = /^([A-Za-z0-9-]+)--([A-Za-z0-9-]+)\.jsonl$/.exec(base(p));
        if (!h || !adms.has(low(h[1]))) continue;
        liveF.add(p);
        let sm = "";
        try { sm = statK(await ad.stat(p)); } catch {}
        let v = pc.fs.get(p);
        if (!v || !sm || v.sm !== sm) {
          let raw = "";
          try { raw = await tail(p); } catch {}
          pc.fs.set(p, (v = { sm, seen: lastStamp(raw) }));
        }
        seen.set(h[2], Math.max(seen.get(h[2]) || 0, v.seen));
      }
    }
    for (const k of [...pc.fs.keys()]) if (!liveF.has(k)) pc.fs.delete(k);
    pc.at = now;
    return (pc.seen = seen);
  }
  syncState() {
    const s = this.app?.plugins?.plugins?.["orbit-sync"]?.api, open = { ready: true, reason: "", conflicts: new Set() };
    if (typeof s?.status !== "function") return open;
    return safe(() => {
      const st0 = s.status() || {}, cs = Number(st0.conflicts) > 0 && typeof s.conflicts === "function" ? safe(() => s.conflicts(), []) : [];
      const reason = Number(st0.behind) > 0 ? "sync-behind" : "";
      return { ready: !reason, reason, conflicts: new Set(cs.map(i => norm(i?.path || "")).filter(Boolean)) };
    }, open);
  }
  async declarations() {
    const ad = this.app?.vault?.adapter, p = teamConfigPath(rootNames(this.app), "registries.json");
    const sync = teamFileReader(this.app);
    if (sync) return { path: p, ...parseDeclarations(await sync.readTeamFile("registries.json")) };
    if (!ad || !await ad.exists(p)) { this.decC = null; return { path: p, registries: [], retentionDays: 30, errors: [] }; }
    let sm = "";
    try { sm = typeof ad.stat === "function" ? statK(await ad.stat(p)) : ""; } catch {}
    if (sm && this.decC?.sm === sm) return this.decC.v;
    const v = { path: p, ...parseDeclarations(await ad.read(p)) };
    if (sm) this.decC = { sm, v };
    return v;
  }
  ops() { return safe(() => this.service.operations(), []); }
  settleRegistries(opts = {}) { return this.ser("rq", () => this._settleRegistries(opts)); }
  async awaitingIndex(paths) {
    for (let i = 0; i < paths.length; i += 16) {
      const absent = await Promise.all(paths.slice(i, i + 16).map(path => isAbsent(this.app.vault.adapter, path)));
      if (!absent.every(Boolean)) return true;
    }
    return false;
  }
  async writeRegistry(f, planned, text) {
    const v = this.app.vault, ad = v.adapter, moved = new Error("The registry changed while it was planned.");
    this.selfW.set(f.path, Date.now() + 5000);
    try {
      if (typeof v.process === "function") await v.process(f, now => { if (now !== planned) throw moved; return text; });
      else if (await ad.read(f.path) !== planned) throw moved;
      else await ad.write(f.path, text);
      return true;
    } catch (e) {
      this.selfW.delete(f.path);
      if (e === moved) return false;
      throw e;
    }
  }
  async _settleRegistries({ cause = "", write = false, gate = () => ({ ready: true, reason: "", conflicts: new Set() }), extra = [], parse = [], trackSkipped = false } = {}) {
    const dec = await this.declarations(), report = [], unp = new Set(), sv = this.service, ad = this.app.vault.adapter;
    const isRead = !dec.registries.length || await this.plugin.moves?.current?.() !== false;
    const cntO = { exists: p => sv.exists(p), configDir: this.app.vault.configDir || ".obsidian" };
    for (const sp of dec.registries) {
      const e = { id: sp.id, path: sp.path, rows: 0, state: "current", changes: 0, removed: 0, findings: [] };
      report.push(e);
      if (inStore(sp.path) || inStore(sp.files)) {
        e.state = "refused";
        e.findings = [{ type: "registry-unreadable", registry: sp.id, path: sp.path, reason: "inside store", written: "person" }];
        continue;
      }
      const f = sv.fileAt(sp.path);
      if (!f) { e.state = "absent"; continue; }
      if (!isRead) { Object.assign(e, { state: "pending", reason: "commits-unread" }); continue; }
      try {
        const ids = new Set(extra.map(o => o.id)), list = [...this.ops().filter(o => !ids.has(o.id)), ...extra];
        const fromOps = forwarder(movesOfOperations(list)), rems = removalsOfOperations(list);
        let spelled = null;
        const inIndex = p => (spelled ||= new Map((this.app.vault.getFiles?.() || []).map(({ path }) => [norm(path), path]))).get(norm(p)) || "";
        const fwd = p => {
          const a = fromOps(p);
          if (a && sv.exists(a)) return sv.fileAt(a)?.path || a;
          const b = sv.follow(p);
          return b && b !== p && sv.exists(b) ? sv.fileAt(b)?.path || b : inIndex(p) || a || "";
        };
        for (let pass = 0; pass < 2; pass++) {
          const bef = await ad.read(f.path);
          chk(typeof bef === "string" && bef.length <= 33554432 && sp.format === "teamhub-attachments");
          const man = JSON.parse(bef), rows = man?.assets;
          chk(O(man) && Array.isArray(rows) && rows.length <= 1e5);
          const mvS = new Set(), cands = [...parse], missing = new Set();
          const absent = p => {
            if (sv.exists(p)) return false;
            if (relOk(p) && !inIndex(p)) missing.add(p);
            return true;
          };
          for (const o of this.ops()) if (o.action === "restore" && live(o) && Date.now() - Date.parse(o.at) <= 6048e5) cands.push(...o.documents.map(d => d.path));
          for (const r of rows) if (O(r)) {
            const to = typeof r.path === "string" && absent(r.path) ? fwd(r.path) : "";
            if (to) { mvS.add(norm(to)); cands.push(...A(r.related_notes)); }
            for (const n of A(r.related_notes)) if (typeof n === "string" && absent(n)) { const t2 = fwd(n); if (t2) cands.push(t2); }
          }
          e.rows = rows.length;
          if ((cands.length && !await isIndexCompleteSoon(this.app)) || await this.awaitingIndex([...missing])) {
            e.state = "pending";
            e.reason = "index";
            e.findings = [{ type: "registry-pending", registry: sp.id, count: missing.size, written: "derived" }];
            break;
          }
          const resL = this.app.metadataCache?.resolvedLinks || {};
          if (mvS.size) for (const [fr, ts] of Object.entries(resL)) if (Object.keys(ts || {}).some(k => mvS.has(norm(k)))) cands.push(fr);
          const parsed = new Map(), q = [], seen = new Set();
          for (const raw of new Set(cands.map(p => sv.follow(p)))) {
            const nf = sv.fileAt(raw);
            for (const n of isDir(nf) ? walk(nf) : [raw]) {
              const nk = nfc(n), fl = !seen.has(nk) && countedNote(n, sp, cntO) ? sv.fileAt(n) : null;
              if (!fl) continue;
              seen.add(nk);
              if (q.length < 200) q.push(fl); else unp.add(fl.path);
            }
          }
          for (let i = 0; i < q.length; i += 16) await Promise.all(q.slice(i, i + 16).map(async fl => {
            try {
              parsed.set(fl.path, noteTargets(fl.path, await this.app.vault.cachedRead(fl)));
            } catch (error) { warn(this.plugin, "registry-note-failed", error, { path: fl.path }); }
          }));
          const pl = planRegistry(man, sp, {
            exists: cntO.exists, size: p => { const x = sv.fileAt(p); return Number.isInteger(x?.stat?.size) ? x.stat.size : null; },
            forward: fwd, noteForward: fwd, removed: p => rems.has(norm(p)), counted: n => countedNote(n, sp, cntO), parsed, files: walk(sv.fileAt(sp.files)),
          });
          e.findings = pl.findings;
          if (!pl.changed) { e.state = "current"; break; }
          e.changes = pl.changes.length;
          e.removed = pl.dropped.length;
          const now = gate();
          let blk = !write ? "not-acting" : !now.ready ? now.reason : now.conflicts?.has(norm(f.path)) ? "sync-conflict" : "";
          if (!blk && !await this.writeRegistry(f, bef, serialize(pl.manifest))) { if (!pass) continue; blk = "changed"; }
          if (blk) {
            e.state = "pending";
            e.reason = blk;
            e.findings = [...e.findings, { type: "registry-pending", registry: sp.id, count: e.changes + e.removed, written: "derived" }];
            break;
          }
          e.state = "updated";
          info(this.plugin, "registry-updated", { registry: sp.id, changes: pl.changes.length, removed: pl.dropped.length });
          await this.record({
            action: "registry.update", target: f.path, cause, summary: `${f.path}: ${pl.changes.length} updated, ${pl.dropped.length} removed`,
            undo: "Restore before values or revert commit", changes: [...pl.changes, ...pl.dropped.map(r => ({ row: r.path, removed: r }))],
          });
          break;
        }
      } catch (er) {
        warn(this.plugin, "registry-failed", er, { registry: sp.id, path: sp.path });
        e.state = "unreadable";
        e.findings = [{ type: "registry-unreadable", registry: sp.id, path: sp.path, reason: err(er).slice(0, 200), written: "person" }];
      }
    }
    return trackSkipped ? { report, unparsed: [...unp] } : report;
  }
  async finalize(op, { parse = [] } = {}) {
    if (this.disposed || !op) return [];
    const a = this.service.actor();
    try {
      return await this.settleRegistries({
        cause: "operation:" + op.id, write: Boolean(a && this.plugin.isAdmin?.(a)), gate: () => this.syncState(),
        extra: [{ ...op, state: op.state === "planned" ? "applied" : op.state }], parse,
      });
    } catch (error) { warn(this.plugin, "finalize-failed", error, { operation: op.id }); return []; }
  }
  async record({ action, target = "", cause = "", summary = "", undo = "", changes = [] }) {
    const actor = this.service.actor(), device = this.service.device();
    if (!actor || !device) return null;
    const entry = createAction({ id: newId(), at: new Date().toISOString(), device, actor, action, target, cause, summary, undo, changes });
    const p = actionFile(place("lifecycle"), device, entry.at), ad = this.app.vault.adapter, ln = actionLine(entry);
    await this.ser("lq", async () => {
      try {
        await this.plugin.workspaceService?.ensureFolder?.(dir(p));
        if (typeof ad.append === "function" && await ad.exists(p)) await ad.append(p, ln);
        else await ad.write(p, (await ad.exists(p) ? await ad.read(p) : "") + ln);
      } catch (error) { warn(this.plugin, "action-log-failed", error, { action, path: p }); }
    });
    return entry;
  }
  async log({ since = "", limit = 100, device = "" } = {}) {
    chk((!since || (typeof since === "string" && Number.isFinite(Date.parse(since)))) && Number.isInteger(limit) && limit >= 1 && limit <= 500 && typeof device === "string",
      t("lifecycle.log takes since (a date and time), limit (1 to 500) and device (the name of a device)."), "INVALID_ARGUMENT");
    const sinceIso = since ? new Date(Date.parse(since)).toISOString() : "", sinceMonth = sinceIso ? sinceIso.slice(0, 7) : "";
    const ad = this.app.vault.adapter, root = place("lifecycle"), out = [], probs = [];
    if (!await ad.exists(root)) return { entries: [], problems: probs, operations: [] };
    for (const folder of (await ad.list(root)).folders.sort().reverse()) {
      const m = base(folder);
      if (sinceMonth && /^\d{4}-\d{2}$/.test(m) && m < sinceMonth) break;
      for (const p of (await ad.list(folder)).files) {
        const own = ACT_FILE.exec(base(p))?.[1] || "";
        if (!own || (device && own !== device)) continue;
        T(await ad.read(p)).split("\n").forEach((l, i) => {
          if (!l.trim()) return;
          try { const e = validAction(JSON.parse(l)); if (!sinceIso || iso(e.at, sinceIso) >= 0) out.push(e); }
          catch (er) { probs.push({ path: p, line: i + 1, reason: err(er) }); }
        });
      }
      if (out.length >= limit * 4) break;
    }
    out.sort((a, b) => byIso(b, a));
    const operations = this.ops().filter(o => !sinceIso || iso(o.at, sinceIso) >= 0).reverse().slice(0, limit).map(o => ({
      ...pick(o, S("id action actor device at state restores")), ...(o.agent ? { agent: o.agent } : {}),
      documents: shapeOf(o).roots.map(({ path, to }) => ({ path, to })),
      attachments: o.attachments.map(({ path, to, choice, done }) => ({ path, to, choice, done })),
    }));
    return { entries: out.slice(0, limit), problems: probs.slice(0, 20), operations };
  }
  async health({ refresh = false } = {}) {
    chk(typeof refresh === "boolean", t("lifecycle.health takes refresh (true or false)."), "INVALID_ARGUMENT");
    return refresh || !this.healthValue ? this.pass(refresh ? "request" : "first", { trace: true }) : this.healthValue;
  }
  healthLine() {
    const h = this.healthValue;
    if (!h) return t("Lifecycle check: not run yet on this device.");
    if (h.state === "failed") return t("Lifecycle check failed at {at}: {error}", { at: h.at, error: h.errors.join("; ") });
    return h.needPerson
      ? t("Lifecycle check at {at}: {count} item(s) need a person; repairs run on {device}.", { at: h.at, count: h.needPerson, device: h.electedDevice || "-" })
      : t("Lifecycle check at {at}: healthy; repairs run on {device}.", { at: h.at, device: h.electedDevice || "-" });
  }
  async digest(fs0) {
    const d = digestOf(fs0);
    if (!d) return null;
    const k = "orbit-lifecycle-digest:" + this.service.actor(), now = Date.now(), last = lsG(this.app, k);
    if (last && now - (Number(last.at) || 0) < DAY * (last.signature === d.signature ? 7 : 1)) return null;
    const nt = this.app.plugins?.plugins?.["orbit-notify"]?.api, post = nt?.postSystemNotice || nt?.postNotice, adms = (this.plugin.admins?.() || []).filter(Boolean);
    if (typeof post !== "function" || !adms.length) return null;
    const res = await post.call(nt, { to: adms.slice(0, 50), title: d.title, body: d.body, key: d.key, days: 7 });
    lsS(this.app, k, { signature: d.signature, at: now, notice: res?.notice?.id || "" });
    return res;
  }
  dispose() {
    this.disposed = true;
    clearTimeout(this.tm);
    clearTimeout(this.retryTimer);
    clearInterval(this.tick);
    this.refs.splice(0).forEach(r => this.app?.workspace?.offref?.(r));
    for (const m of [this.dirtyNotes, this.selfW, this.presC.fs]) m.clear();
  }
}

module.exports = { AWAY_MS, FINDING, LifecycleMonitor, buildRank, compareRank, digestOf, electDevice, lastStamp, lsG, lsS };
