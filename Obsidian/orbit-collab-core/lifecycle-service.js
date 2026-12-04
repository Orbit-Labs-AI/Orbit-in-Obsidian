"use strict";

const fs = require("node:fs");
const nodePath = require("node:path");
const { archivedPath, hiddenPath } = require("./markdown");
const { PLACES, place, recordAt, monthFolder, inStore, within: sWithin } = require("./store-layout");
const { isPersonalTaskPath } = require("./personal-tasks");
const { resolveTop, rootNames } = require("./vault-paths");
const { newId } = require("../orbit-core/runtime/ids");
const { t } = require("../orbit-core/runtime/i18n");
const { pathKey, plan, scan, pointersOf } = require("./reference-graph");
const { createRegistry, builtInProviders, graphOf } = require("./reference-providers");
const ops = require("./lifecycle-ops");
const { LifecycleMonitor } = require("./lifecycle-monitor");

const { _ } = ops, DAY = 864e5, UNDO_S = ["flag", "field", "purge"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOC_RE = /^orbit_document_id:[ \t]*["']?([0-9a-f-]{36})["']?[ \t]*$/m, iGraphs = new WeakMap();
const localDay = _.day;
const topicOf = ps => _.stem(ps[0]).replace(/[\\/:*?"<>|#^[\]\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim() || "archive";
const meta = n => ({ title: n?.title || "", owner: n?.owner || "", people: [...(n?.people || [])], status: n?.status || "", source: n?.home?.path || "", written: n?.written || "person" });

async function timeout(p, ms, w) {
  let t0;
  try { return await Promise.race([p, new Promise((_, j) => { t0 = setTimeout(() => j(new Error(w + " timed out.")), ms); })]); }
  finally { clearTimeout(t0); }
}

class LifecycleService {
  constructor(plugin) {
    Object.assign(this, { plugin, app: plugin.app, registry: createRegistry(builtInProviders()), records: new Map(), files: new Map(), problems: new Map(), stamps: new Map() });
    Object.assign(this, { rev: 0, tick: 0, fC: null, lC: new Map(), tIdx: null, cC: new Map(), idFb: new Map(), disposed: false, started: false, loaded: false });
    Object.assign(this, { loading: null, applying: null, refs: [], tm: null, aTm: null, sumV: null, monitorValue: null });
  }
  monitor() { return this.disposed ? null : (this.monitorValue ||= new LifecycleMonitor(this)); }
  actor() { return this.plugin.getActor?.() || null; }
  device() { return _.safe(() => this.plugin.deviceId?.(), ""); }
  fileAt(p) { return _.at(this.app, p); }
  exists(p) { return Boolean(this.fileAt(p)); }
  docLive(p) { const f = this.fileAt(p); return Boolean(f && !archivedPath(f.path, this.app)); }
  follow(p) { return _.safe(() => { const n = this.plugin.moves?.resolve?.(p); return typeof n === "string" && n ? n : p; }, p); }
  can(a, p, o) { return _.safe(() => this.plugin.access?.can?.(a, p, { actor: this.actor(), ...o })?.ok !== false, false); }
  held(k, id) { return _.safe(() => this.plugin.journal?.heldRecord?.(k, id), null); }
  heldK(k) { const i = typeof k === "string" ? k.indexOf(":") : -1; return i > 0 && Boolean(this.held(k.slice(0, i), k.slice(i + 1))); }
  bump() { this.rev++; this.fC = null; this.lC.clear(); this.tIdx = null; }
  async ensureLoaded() { if (!this.loaded && !this.disposed) await (this.loading ||= this.load().finally(() => { this.loaded = true; this.loading = null; })); }

  async start() {
    if (this.started || this.disposed) return;
    this.started = true;
    const v = this.app?.vault;
    if (typeof v?.on === "function") {
      this.refs = ["create", "delete", "rename", "modify"].map(n => v.on(n, (f, o) => {
        if (this.disposed) return;
        const ps = [f?.path, n === "rename" ? o : null].filter(p => typeof p === "string");
        if (ps.some(p => sWithin(p, place("lifecycle")))) { this.sched(); return; }
        if (ps.some(p => inStore(p) || hiddenPath(p))) return;
        ps.forEach(p => { if (/\.canvas$/i.test(p)) this.cC.delete(p); });
        if (n === "modify") { const r = ps.filter(p => /\.(md|json)$/i.test(p)); if (r.length) this.monitorValue?.touched(r); return; }
        this.tick++; this.fC = null; this.lC.clear(); this.tIdx = null;
        this.monitorValue?.touched(ps); this.sched(); this.announce();
      }));
    }
    if (typeof this.app?.workspace?.on === "function") this.lRef = this.app.workspace.on("orbit-identity:lifecycle", () => { this.lC.clear(); this.tIdx = null; this.announce(); });
    await this.ensureLoaded();
    await this.reconcile();
    this.monitor()?.start();
  }
  sched(d = 2000) {
    if (this.disposed) return;
    clearTimeout(this.tm);
    this.tm = setTimeout(() => { this.tm = null; void this.load().then(() => this.reconcile()).catch(() => {}); }, d);
  }
  announce() {
    if (this.disposed || this.aTm) return;
    this.aTm = setTimeout(() => { this.aTm = null; if (!this.disposed) this.app.workspace?.trigger?.("orbit-references:changed", { revision: this.rev }); }, 200);
  }

  async load() {
    const res = await _.load(this.app, {
      root: place("lifecycle"), dirs: fs0 => fs0.filter(f => monthFolder(_.base(f))),
      files: this.files, records: this.records, problems: this.problems, stamps: this.stamps, dead: () => this.disposed,
      read: async (f, ad) => {
        try {
          const s = await ad.read(f.path), op = ops.parseOperation(s, _.base(f.path));
          _.chk(recordAt("lifecycle", op.id, op.at) === f.path);
          const ch = !this.records.has(op.id) || ops.operationText(this.records.get(op.id)) !== s;
          this.records.set(op.id, op); this.files.set(f.path, op.id); this.problems.delete(f.path);
          if (f.stamp) this.stamps.set(f.path, f.stamp);
          return ch;
        } catch (e) { const ch = !this.problems.has(f.path); this.problems.set(f.path, _.err(e)); this.stamps.delete(f.path); return ch; }
      },
      onTmp: async f => {
        const ad = this.app.vault.adapter, tgt = f.path.slice(0, -4);
        try {
          const s = await ad.read(f.path), op = ops.parseOperation(s, _.base(tgt));
          if (op.device !== this.device()) return;
          const cur = this.records.get(op.id);
          if (!await ad.exists(tgt) || (cur && ops.STATE_RANK[op.state] > ops.STATE_RANK[cur.state])) {
            await this.putOpFile(f.path, tgt, s);
            this.records.set(op.id, op); this.files.set(tgt, op.id); this.stamps.delete(tgt); this.bump();
          } else if (Date.now() - (f.mtime || 0) > DAY) await ad.remove(f.path);
        } catch {}
      },
    });
    if (!res) return;
    this.loaded = true;
    if (res.changed) {
      this.bump(); this.announce();
      const ps = [...this.problems.keys()];
      try { this.plugin.setIssue?.("lifecycle-operations", ps.length ? new Error(`${ps.length} unreadable: ${ps.slice(0, 3).join(", ")}`) : null); } catch {}
    }
    this.notePartial();
  }
  async putOpFile(tmp, tgt, body) {
    const ad = this.app.vault.adapter, b = ad.getBasePath?.();
    if (typeof b === "string" && b) {
      await ad.write(tmp, body);
      await fs.promises.rename(nodePath.join(b, ...tmp.split("/")), nodePath.join(b, ...tgt.split("/")));
      return;
    }
    await ad.write(tgt, body);
    if (tmp !== tgt && await ad.exists(tmp)) await ad.remove(tmp).catch(() => {});
  }
  async writeOp(op) {
    const p = recordAt("lifecycle", op.id, op.at);
    await (this.plugin.workspaceService?.ensureFolder?.(_.dir(p)) || _.mkdir(this.app, _.dir(p)));
    await this.putOpFile(p + ".tmp", p, ops.operationText(op));
    this.records.set(op.id, op); this.files.set(p, op.id); this.stamps.delete(p);
    this.bump(); this.announce();
    return op;
  }

  docId(p) {
    const f = this.fileAt(p);
    if (!f || _.isDir(f)) return "";
    const id = this.app.metadataCache?.getFileCache?.(f)?.frontmatter?.orbit_document_id || this.idFb.get(_.nfc(f.path)) || "";
    return typeof id === "string" && UUID.test(id) ? id.toLowerCase() : "";
  }
  archCopy(d) {
    if (!d.to) return "";
    if (this.exists(d.to)) return this.fileAt(d.to)?.path || d.to;
    const mv = this.follow(d.to);
    return mv && mv !== d.to && _.nfc(mv) !== _.nfc(d.path) && this.exists(mv) && archivedPath(mv, this.app) ? mv : "";
  }
  docBack(d, op) {
    const f = this.fileAt(d.path);
    if (!f || _.isDir(f) || archivedPath(f.path, this.app)) return false;
    if (op.action === "archive") return !this.archCopy(d) && (!d.documentId || this.docId(d.path) === d.documentId);
    return Boolean(d.documentId) && this.docId(d.path) === d.documentId;
  }
  itemsOf(op, ps, g) {
    const w = new Set(ps.filter(Boolean).map(pathKey));
    const inW = r => { const k = pathKey(g.docs.get(r)?.path || r); return w.has(k) || [...w].some(f => k.startsWith(f + "/")); };
    const ks = new Set(), go = op.items.filter(i => i.choice === "archive" || i.choice === "delete");
    for (const i of go) { const n = g.nodes.get(ops.itemKey(i)); if (n && pointersOf(n).some(inW)) ks.add(ops.itemKey(i)); }
    for (let ch = true; ch;) {
      ch = false;
      for (const i of go) { const k = ops.itemKey(i); if (!ks.has(k) && [...(g.downstream.get(k) || [])].some(x => ks.has(x))) { ks.add(k); ch = true; } }
    }
    return ks;
  }
  linkedFrom(ps) {
    const o = new Set(), res = this.app.metadataCache?.resolvedLinks || {};
    for (const p of ps) for (const d of Object.keys(res[p] || {})) o.add(d);
    return o;
  }
  partials() {
    const a = this.actor(), adm = Boolean(a && this.plugin.isAdmin?.(a));
    return this.operations().filter(o => o.state === "partial" && o.action !== "restore" && (o.actor === a || adm));
  }
  notePartial() {
    const n = this.partials().length;
    try {
      const msg = t("{count} archive or delete operation(s) ended with problems. Open Rebuild caches and clean up to see them and try again.", { count: n });
      this.plugin.setIssue?.("lifecycle-partial", n ? new Error(msg) : null);
    } catch {}
  }
  async withLock(fn) {
    if (this.applying) throw new Error(t("Orbit is already archiving or deleting documents. Please wait."));
    const p = Promise.resolve().then(fn);
    this.applying = p;
    try { return await p; } finally { if (this.applying === p) this.applying = null; }
  }
  async withSync(fn) {
    const s = this.app.plugins?.plugins?.["orbit-sync"]?.api;
    let resume = null;
    if (typeof s?.pause === "function" && typeof s?.resume === "function" && !s.status?.()?.paused) {
      try {
        await timeout(s.pause(0), 3e4, "Orbit Sync pause");
        for (const end = Date.now() + 3e4; !s.status?.()?.paused && Date.now() < end;) await new Promise(r => setTimeout(r, 250));
        resume = async () => {
          try { await timeout(s.resume(), 3e4, "Orbit Sync resume"); }
          catch (e) { this.plugin.setIssue?.("store", new Error(t("Resume Orbit Sync by hand: {error}", { error: _.err(e) }))); }
        };
      } catch {}
    }
    try { return await fn(); } finally { await resume?.(); }
  }

  async retry(id) {
    await this.ensureLoaded();
    const op = this.operations().find(e => e.id === id);
    _.chk(Boolean(op && op.state === "partial" && op.action !== "restore"), t("Only an archive or deletion that ended with problems can be tried again."));
    _.chk(this.partials().some(e => e.id === id), t("Only the member who ran it or a maintainer can try it again."));
    this.plugin.workspaceService.assertWrite();
    try { return await this.withLock(() => this.run(op)); } finally { this.notePartial(); }
  }
  facts() {
    const k = `${this.rev}:${this.tick}`;
    if (this.fC?.k === k) return this.fC.v;
    return (this.fC = { k, v: ops.resolveFacts([...this.records.values()], { docLive: p => this.docLive(p), docBack: (d, o) => this.docBack(d, o), device: this.device() }) }).v;
  }
  operations() { return [...this.records.values()].sort(_.byIso); }
  recordState(k, id) { return this.facts().states.get(k + ":" + id) || null; }

  async graph() {
    const pl = this.plugin, app = this.app, a = this.actor(), fs0 = this.facts(), files = [], links = [], liveC = new Set();
    for (const f of app.vault.getFiles?.() || []) {
      if (hiddenPath(f.path)) continue;
      const ext = _.low(_.T(f.extension)), st = inStore(f.path);
      if (!st || ext === "md") files.push({ path: f.path, attachment: ext !== "md" && ext !== "canvas", managed: st });
      if (ext === "canvas" && !st && liveC.size < 500 && !(f.stat?.size > 2097152)) {
        liveC.add(f.path);
        const sm = _.statK(f.stat), hit = sm ? this.cC.get(f.path) : null;
        if (hit?.sm === sm) links.push(...hit.ls);
        else {
          const cl = [];
          try {
            for (const n of JSON.parse(await app.vault.cachedRead(f))?.nodes || []) {
              if (n?.type === "file" && typeof n.file === "string" && n.file) cl.push({ from: f.path, to: n.file, attachment: !/\.(md|canvas)$/i.test(n.file) });
            }
          } catch {}
          if (sm) this.cC.set(f.path, { sm, ls: cl });
          links.push(...cl);
        }
      }
    }
    for (const k of [...this.cC.keys()]) if (!liveC.has(k)) this.cC.delete(k);
    for (const [fr, ts] of Object.entries(app.metadataCache?.resolvedLinks || {})) if (!hiddenPath(fr) && !inStore(fr)) {
      for (const to of Object.keys(ts || {})) if (to !== fr && !hiddenPath(to)) links.push({ from: fr, to, attachment: !/\.(md|canvas)$/i.test(to) });
    }
    const anchors = [], homes = new Map();
    try {
      const ad = app.vault.adapter, r = place("anchors");
      if (await ad.exists(r)) for (const p of (await ad.list(r)).files) {
        const m = /^(.+?)--[^/]+--[^/]+\.json$/.exec(_.base(p));
        if (m) anchors.push({ topic: m[1], file: _.base(p), path: p });
      }
    } catch {}
    for (const [p, ids] of Object.entries(_.safe(() => app.plugins?.plugins?.["orbit-decisions"]?.api?.placements?.(), {}))) for (const id of _.A(ids)) _.push(homes, id, p);
    let boards = [];
    try { boards = (await pl.workspaceService?.boardLayout?.())?.nodes || []; } catch {}
    const dbPl = PLACES?.tasksDb ? place("tasksDb") : "";
    return graphOf({
      actor: a, admin: Boolean(a && pl.isAdmin?.(a)), files, links, native: _.safe(() => pl.workspaceService?.list?.(), []),
      tasksDb: _.safe(() => pl.workspaceService?.listTasksDb?.(), []),
      journal: Object.fromEntries(["task", "decision", "comment", "ballot", "reaction"].map(k => [k, _.safe(() => pl.journal?.list?.(k), [])])),
      reviews: _.safe(() => pl.reviewService?.list?.(), []), boards, anchors, cold: _.safe(() => pl.journal?.coldTopics?.({})?.topics, []),
      exists: p => this.exists(p), archived: p => archivedPath(p, app), resolve: p => this.follow(p),
      status: p => pl.lifecycle?.status?.(p) || null, tombstone: p => fs0.tombstones.get(pathKey(p)) || null,
      canEdit: p => this.can("edit", p), personalTaskPath: isPersonalTaskPath,
      taskNotePath: p => sWithin(p, place("tasks")) || (Boolean(dbPl) && sWithin(p, dbPl)), decisionHomes: id => homes.get(id) || [],
    }, this.registry);
  }

  chMap(ch) {
    if (ch instanceof Map) return ch;
    const msg = t("Choices are an object of item keys and keep, archive or delete.");
    _.chk(_.O(ch), msg);
    const m = new Map();
    for (const [k, v] of Object.entries(ch)) { _.chk(["keep", "archive", "delete"].includes(v), msg); m.set(k, v); }
    return m;
  }
  planDesc(g, tgt, action, choices) {
    const f = this.facts(), res = plan(g, { action, paths: tgt.files, choices: this.chMap(choices), facts: { kept: f.kept, archived: f.archived } });
    const fol = i => Boolean(i.of) || g.nodes.get(i.key)?.detail?.packed === true, deps = new Map();
    for (const i of res.items) if (i.of) { const e = deps.get(i.of) || {}; e[i.kind] = (e[i.kind] || 0) + 1; deps.set(i.of, e); }
    const desc = {
      action: res.action, affected: res.affected, documents: res.documents, counts: res.counts, roots: tgt.roots.map(x => x.path),
      items: res.items.filter(i => !fol(i)).map(i => {
        const n = g.nodes.get(i.key);
        return {
          ...i, ...meta(n), may: { ...(n?.may || {}) },
          via: (i.via || []).map(k => ({ key: k, title: g.nodes.get(k)?.title || k })), dependents: deps.get(i.key) || {}, others: Math.max(0, i.after || 0),
        };
      }),
      followers: res.items.filter(fol).map(({ key, kind, id, of, category }) => ({ key, kind, id, of, category })),
      shared: res.shared.map(i => ({ ...i, ...meta(g.nodes.get(i.key)) })), attachments: res.attachments, links: res.links,
    };
    iGraphs.set(desc, { g, tgt });
    return desc;
  }
  async _impact({ action = "archive", paths = [], choices = {} } = {}) {
    _.chk(action === "archive" || action === "delete", t("Choose archive or delete."));
    _.chk(Array.isArray(paths) && paths.length && !paths.some(p => typeof p !== "string"), t("Name the documents or folders as a list of vault paths."));
    await this.ensureLoaded();
    const files = [], roots = [], miss = [];
    for (const raw of paths) {
      const p = _.T(raw).replace(/^\/+|\/+$/g, ""), f = this.fileAt(p);
      if (!f) miss.push(p); else { roots.push(f); files.push(...(_.isDir(f) ? _.walk(f, hiddenPath) : [f.path])); }
    }
    _.chk(!miss.length, t("No file or folder at {paths}.", { paths: miss.slice(0, 3).join(", ") }));
    const tgt = { files: [...new Set(files)], roots }, g = await this.graph(), desc = this.planDesc(g, tgt, action, choices), byP = new Map();
    for (const it of desc.items) {
      const n = g.nodes.get(it.key), ln = n?.detail?.line;
      if (it.kind === "mention" && n?.home?.path && Number.isInteger(ln) && ln >= 0) _.push(byP, n.home.path, { it, ln });
    }
    for (const [p, ls] of byP) {
      let raw = [];
      try { const fl = this.fileAt(p); raw = fl ? (await this.app.vault.cachedRead(fl)).split(/\r?\n/) : []; } catch {}
      for (const { it, ln } of ls) {
        const r = _.cut(String(raw[ln] || "").replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/, "").replace(/\s+\^[\w-]+\s*$/, ""));
        if (r) it.title = r;
      }
    }
    return { desc, g, tgt };
  }
  async impact(o = {}) { return (await this._impact(o)).desc; }
  replanImpact(base, { action = "archive", paths = [], choices = {}, mode = "impact" } = {}) {
    const c = iGraphs.get(base);
    if (!c) return mode === "settle" ? this.settleImpact(choices) : this.impact({ action, paths, choices });
    if (mode === "settle") return Promise.resolve(this._settleFrom(c.g, choices, c.found));
    const desc = this.planDesc(c.g, c.tgt, action, choices), prev = new Map((base.items || []).filter(i => i.kind === "mention").map(i => [i.key, i.title]));
    desc.items.forEach(i => { if (i.kind === "mention" && prev.has(i.key)) i.title = prev.get(i.key); });
    return Promise.resolve(desc);
  }

  archDest(roots, exp = "") {
    if (exp) return roots.length === 1 && _.isDir(roots[0]) ? p => (p === roots[0].path ? exp : exp + p.slice(roots[0].path.length)) : () => exp;
    const b = `${resolveTop(rootNames(this.app), "archive")}/${localDay()}-${topicOf(roots.map(f => f.path))}`;
    let c = b;
    for (let n = 2; this.exists(c) && n < 100; n++) c = `${b}-${n}`;
    while (this.exists(c)) c = `${b}-${newId().slice(0, 8)}`;
    return p => `${c}/${p}`;
  }
  stepOf(i, c) {
    if (c === "left") return "none";
    if (c === "keep") return i.reason === "home" && i.kind === "mention" ? "promote" : "fact";
    if (c === "delete") return i.kind === "decision" || i.kind === "comment" ? "purge" : "fact";
    return i.kind === "decision" ? "flag" : i.kind === "task" ? (i.detailStep === "field" ? "field" : "fact") : i.reason === "home" ? "none" : "fact";
  }
  async commitOp({ action, docs, items, atts = [], agent = null, dryRun, impact, dirs = [] }) {
    const a = this.actor();
    _.chk(Boolean(a), t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    this.plugin.workspaceService.assertWrite();
    const ks = new Set(items.map(ops.itemKey));
    const sup = this.operations().filter(o => o.state !== "rolled-back" && o.items.some(i => ks.has(ops.itemKey(i)))).map(o => o.id);
    const op = ops.createOperation({ id: newId(), action, actor: a, device: this.device(), at: new Date().toISOString(), documents: docs, items, attachments: atts, supersedes: sup, agent });
    return dryRun ? { dryRun: true, operation: op, impact } : { dryRun: false, operation: await this.withLock(() => this.run(op, { writeBefore: true, dirs })), impact };
  }
  async apply({ action, paths, choices = {}, to = "", dryRun = false, agent = null } = {}) {
    _.chk(typeof dryRun === "boolean", t("dryRun is true or false."));
    const { desc: impact, g, tgt } = await this._impact({ action, paths, choices });
    const dest = action === "archive" ? this.archDest(tgt.roots, tgt.roots.length === 1 ? to : "") : null;
    for (const r of tgt.roots) {
      const ok = action === "delete" ? this.can("delete", r.path) : this.can("move", r.path, { to: dest(r.path) });
      _.chk(ok, t("You may not {action} {path}; ask its owner.", { action: action === "delete" ? t("delete") : t("archive"), path: r.path }));
    }
    const items = impact.items.map(i => {
      const n = g.nodes.get(i.key), c = i.locked ? "left" : i.fixed && i.reason === "home" && !n?.may?.rescue ? "archive" : i.choice;
      return { kind: i.kind, id: i.id, choice: c, step: this.stepOf({ ...i, detailStep: n?.detail?.step }, c), done: false, ref: "" };
    });
    const docs = (tgt.files.length ? tgt.files.slice(0, 5000) : tgt.roots.map(r => r.path)).map(p => ({ path: p, to: dest ? dest(p) : "", documentId: this.docId(p) }));
    const exp = action === "archive" && tgt.roots.length === 1 && typeof to === "string" && to ? to : "";
    const attB = exp
      ? p => { const rp = tgt.roots[0].path, mir = exp.endsWith("/" + rp), b = mir ? exp.slice(0, exp.length - rp.length - 1) : _.dir(exp); return (b ? b + "/" : "") + (mir ? p : _.base(p)); }
      : dest || this.archDest(tgt.roots);
    const taken = new Set();
    const free = p => {
      const d = p.lastIndexOf("."), s = p.lastIndexOf("/"), st = d > s ? p.slice(0, d) : p, ex = d > s ? p.slice(d) : "";
      let c = p;
      for (let n = 2; (this.exists(c) || taken.has(c)) && n < 100; n++) c = `${st} ${n}${ex}`;
      while (this.exists(c) || taken.has(c)) c = `${st} ${newId().slice(0, 8)}${ex}`;
      taken.add(c);
      return c;
    };
    const atts = impact.attachments.collected.map(e => ({ path: e.path, to: e.choice === "archive" ? free(attB(e.path)) : "", choice: e.choice, done: false }));
    return this.commitOp({ action, docs, items, atts, agent, dryRun, impact, dirs: tgt.roots.filter(_.isDir).map(f => f.path) });
  }

  fmOrig(n) {
    const fm = this.app.fileManager, f = this.plugin.lifecycleIntercept?.originals?.[n];
    return f ? f.bind(fm) : typeof fm?.[n] === "function" ? fm[n].bind(fm) : null;
  }
  async move(p, to) {
    const f = this.fileAt(p);
    if (!f) return;
    _.chk(!this.exists(to), t("{path} exists already.", { path: to }));
    await _.mkdir(this.app, _.dir(to), true);
    const fn = this.fmOrig("renameFile");
    if (fn) await fn(f, to); else await this.app.vault.rename(f, to);
  }
  async trash(p) {
    const f = this.fileAt(p);
    if (!f) return;
    const fn = this.fmOrig("trashFile");
    if (fn) await fn(f); else await this.app.vault.trash(f, true);
    for (let w = 0; this.exists(p) && w < 5000; w += 100) await new Promise(r => setTimeout(r, 100));
  }

  async run(op, { writeBefore = false, dirs = [] } = {}) {
    return this.withSync(async () => {
      const errs = [], api = this.plugin.api;
      const docDone = (o, d) => (o.action === "archive" ? (d.to ? !this.exists(d.path) && this.exists(d.to) : !this.docLive(d.path)) : !this.exists(d.path));
      const docReady = (o, d) => docDone(o, d) || (o.action === "archive" ? Boolean(d.to) && this.exists(d.path) && !this.exists(d.to) : this.exists(d.path));
      const doItem = async i => {
        if (i.step === "flag") {
          const r = api.get("decision", i.id);
          if (r && !r.archived) await api.archive("decision", i.id, { expectedHeads: r.heads });
          return { ...i, done: true, ref: _.T(api.get("decision", i.id)?.archived?.flag) };
        }
        if (i.step === "field") {
          const r = api.get("task", i.id);
          if (r && r.values?.archived !== true) await api.mutate("task", i.id, { archived: true }, { expectedHeads: r.heads });
          return { ...i, done: true };
        }
        if (i.step === "purge") {
          const h = api.hidden(i.kind, i.id);
          if (h) return { ...i, done: true, ref: _.T(h.receipt) };
          const r = api.get(i.kind, i.id);
          if (r) await api.purge(i.kind, i.id, { expectedHeads: r.heads });
          return { ...i, done: true, ref: _.T(api.hidden(i.kind, i.id)?.receipt) };
        }
        if (i.step === "promote") await this.plugin.workspaceService.promote(i.id, {});
        return { ...i, done: true };
      };
      const exec = async (ls, pred) => {
        const o = [];
        for (const i of ls) {
          if (i.done || !pred(i)) o.push(i);
          else try { o.push(await doItem(i)); } catch (e) { o.push(i); errs.push({ target: ops.itemKey(i), error: _.err(e) }); }
        }
        return o;
      };
      let cur = op;
      if (writeBefore) await this.writeOp(cur);
      const docByP = new Map(cur.documents.map(d => [_.nfc(d.path), d])), allReady = cur.documents.every(d => docReady(cur, d));
      const canProm = i => {
        if (i.step !== "promote") return false;
        const src = _.safe(() => this.plugin.workspaceService?.get?.(i.id)?.source?.path, ""), doc = src ? docByP.get(_.nfc(src)) : null;
        return doc ? docReady(cur, doc) : allReady;
      };
      let items = await exec(cur.items, canProm), okD = 0, badD = 0;
      for (const d of cur.documents) {
        if (docDone(cur, d)) { okD++; continue; }
        try {
          if (cur.action === "archive") { _.chk(Boolean(d.to), t("{path} is live again.", { path: d.path })); await this.move(d.path, d.to); }
          else await this.trash(d.path);
          okD++;
        } catch (e) { badD++; errs.push({ target: d.path, error: _.err(e) }); }
      }
      if (!badD) for (const d of dirs) { const f = this.fileAt(d); if (_.isDir(f) && !_.walk(f, hiddenPath).length) try { await this.trash(d); } catch {} }
      const atts = [];
      if (okD > 0 || !cur.documents.length) {
        items = await exec(items, i => i.step !== "promote");
        for (const a of cur.attachments) {
          if (a.done || a.choice === "keep") { atts.push({ ...a, done: true }); continue; }
          try { if (a.choice === "archive") await this.move(a.path, a.to); else await this.trash(a.path); atts.push({ ...a, done: true }); }
          catch (e) { atts.push(a); errs.push({ target: a.path, error: _.err(e) }); }
        }
      } else atts.push(...cur.attachments);
      const pend = badD > 0 || items.some(i => !i.done) || atts.some(a => !a.done) || cur.documents.some(d => !docDone(cur, d));
      cur = ops.withState(ops.validOperation({ ...cur, items, attachments: atts }), pend || errs.length ? "partial" : "applied", errs);
      await this.monitor()?.finalize(cur);
      await this.writeOp(cur);
      return cur;
    });
  }

  async reconcile() {
    if (this.disposed || this.applying) return;
    const a = this.actor(), dev = this.device();
    if (!a) return;
    for (const op of ops.pendingOn(this.operations(), dev)) {
      if (this.disposed || this.applying) return;
      try {
        const d = await this.withLock(() => this.run(op));
        await this.monitor()?.record({
          action: "operation.resume", target: op.id, cause: "start", summary: `Resumed ${op.action}: ${d?.state}`,
          undo: `document.restore ${op.id}`, changes: [{ operation: op.id, state: d?.state || "" }],
        });
      } catch {}
    }
    for (const op of this.operations()) if (op.action !== "restore") for (const d of op.documents) {
      if (!d.documentId || !this.docLive(d.path) || this.docId(d.path)) continue;
      const fl = this.fileAt(d.path);
      if (fl && !_.isDir(fl)) try {
        const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec((await this.app.vault.cachedRead(fl)).slice(0, 4096));
        const m = fm && DOC_RE.exec(fm[1]);
        if (m && UUID.test(m[1])) this.idFb.set(_.nfc(fl.path), m[1].toLowerCase());
      } catch {}
    }
    this.fC = null;
    const f = this.facts(), adm = Boolean(this.plugin.isAdmin?.(a)), now = Date.now(), key = "orbit-lifecycle-reverted:" + a;
    const rawS = _.lsG(this.app, key), seen = _.O(rawS) ? { ...rawS } : {};
    let dirty = false, g = null;
    for (const op of this.operations()) {
      if (op.action === "restore" || this.disposed) continue;
      const rec = f.recorded?.get(op.id) || new Set(), full = f.reverted.has(op.id);
      const pend = full || f.returned?.has(op.id) ? op.documents.filter(d => !rec.has(_.nfc(d.path)) && this.docBack(d, op)) : [];
      if (!pend.length) { if (seen[op.id]) { delete seen[op.id]; dirty = true; } continue; }
      const v = ops.undoDue(op, { actor: a, admin: adm, now, firstSeen: seen[op.id] || 0 });
      if (v.firstSeen && seen[op.id] !== v.firstSeen && op.actor !== a) { seen[op.id] = v.firstSeen; dirty = true; }
      if (!v.due || this.applying) continue;
      try {
        await this.withLock(async () => {
          g ||= await this.graph();
          const ps = pend.map(d => d.path);
          const u = await this.undo(op, full ? { docs: pend } : { docs: pend, keys: this.itemsOf(op, ps, g), linked: this.linkedFrom(ps) });
          await this.monitor()?.record({
            action: "operation.revert", target: op.id, cause: "documents-back", summary: `${pend.length} page(s) live again`,
            undo: `Archive again: ${ps.slice(0, 3).join(", ")}`, changes: [{ operation: op.id, restore: u?.id || "", documents: ps.slice(0, 50) }],
          });
          await this.reviveMore(ps, new Set([op.id]), g);
        });
      } catch {}
    }
    if (dirty) _.lsS(this.app, key, seen);
  }

  async reviveMore(ps, exc, g) {
    const f = this.facts();
    for (const o of this.operations()) if (o.action !== "restore" && !exc.has(o.id) && !f.reverted.has(o.id) && _.live(o)) {
      const rev = f.revived?.get(o.id) || new Set(), keys = new Set([...this.itemsOf(o, ps, g)].filter(k => !rev.has(k)));
      if (keys.size) await this.undo(o, { docs: ps.map(path => ({ path })), keys, linked: new Set() });
    }
  }
  undoPick(op, keys, linked) {
    const rev = this.facts().revived?.get(op.id) || new Set();
    const items = op.items.filter(i => !rev.has(ops.itemKey(i)) && (!keys || keys.has(ops.itemKey(i))));
    const atts = op.attachments.filter(a => a.done && a.choice === "archive" && a.to && (!linked || linked.has(a.to)));
    return { items, atts, blocked: items.filter(i => i.done && UNDO_S.includes(i.step) && this.held(i.kind, i.id)) };
  }
  async undo(op, { docs = null, keys = null, linked = null } = {}) {
    const api = this.plugin.api, errs = [], items = [], atts = [], sel = this.undoPick(op, keys, linked);
    _.chk(!sel.blocked.length, t("{count} record(s) to bring back cannot be read on this device; Orbit tries again once they can be read.", { count: sel.blocked.length }));
    for (const i of sel.items) {
      if (i.done && UNDO_S.includes(i.step)) {
        try {
          if (i.step === "flag") {
            const r = api.get("decision", i.id);
            if (r?.archived && (r.archived.flag === i.ref || (!i.ref && r.archived.actor === op.actor))) await api.unarchive("decision", i.id);
          } else if (i.step === "field") {
            const r = api.get("task", i.id);
            if (r?.values?.archived === true) await api.mutate("task", i.id, { archived: false }, { expectedHeads: r.heads });
          } else if (i.step === "purge" && i.ref && api.hidden(i.kind, i.id)) await api.restore(i.ref);
          items.push({ ...i, choice: "restore", done: true });
        } catch (e) { items.push({ ...i, choice: "restore", done: false }); errs.push({ target: ops.itemKey(i), error: _.err(e) }); }
      } else if (keys && (i.choice === "archive" || i.choice === "delete")) items.push({ ...i, choice: "restore", done: true });
    }
    for (const a of sel.atts) {
      try { if (this.exists(a.to) && !this.exists(a.path)) await this.move(a.to, a.path); atts.push({ ...a, choice: "archive", done: true }); }
      catch (e) { atts.push({ ...a, done: false }); errs.push({ target: a.path, error: _.err(e) }); }
    }
    const w = ops.withState(ops.createOperation({
      id: newId(), action: "restore", actor: this.actor(), device: this.device(), at: new Date().toISOString(),
      documents: (docs || op.documents).map(d => ({ path: d.path, to: "", documentId: d.documentId || "" })), items, attachments: atts, restores: [op.id],
    }), errs.length ? "partial" : "applied", errs);
    await this.writeOp(w);
    await this.monitor()?.finalize(w, { parse: w.documents.map(d => d.path) });
    return w;
  }

  rMatch(p) { return d => d.path === p || d.to === p || sWithin(p, d.to) || sWithin(d.path, p) || Boolean(d.to && sWithin(d.to, p)) || Boolean(d.to && this.follow(d.to) === p); }
  restorable(p) {
    if (typeof p !== "string" || !p || !archivedPath(p, this.app)) return false;
    const f = this.facts(), m = this.rMatch(p);
    return this.operations().some(o => o.action === "archive" && !f.reverted.has(o.id) && o.state !== "rolled-back" && o.documents.some(m));
  }
  async restore({ path = "", operation = "", dryRun = false } = {}) {
    await this.ensureLoaded();
    _.chk(Boolean(this.actor()), t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    const f = this.facts(), m = this.rMatch(path), list = this.operations().filter(o => o.action !== "restore" && !f.reverted.has(o.id) && o.state !== "rolled-back");
    const want = operation ? list.filter(o => o.id === operation) : list.filter(o => o.documents.some(m));
    _.chk(want.length > 0, t("No archive or deletion of {path} can be restored.", { path: operation || path }));
    const moves = [], scope = new Map();
    const tgtOf = p => {
      const d = _.dir(p);
      if (!d || this.exists(d)) return p;
      const mv = this.follow(d);
      return mv && mv !== d && this.exists(mv) && !archivedPath(mv, this.app) ? `${mv}/${_.base(p)}` : p;
    };
    for (const op of want) {
      const rec = f.recorded?.get(op.id) || new Set(), docs = op.documents.filter(d => !rec.has(_.nfc(d.path)) && (operation || m(d)));
      scope.set(op.id, docs);
      for (const d of docs) {
        const at = d.to ? (this.exists(d.to) ? d.to : this.follow(d.to)) : "";
        const fr = op.action === "archive" && at && _.nfc(at) !== _.nfc(d.path) && this.exists(at) ? this.fileAt(at)?.path || at : "";
        if (this.exists(d.path)) {
          _.chk(!fr || (d.documentId && this.docId(d.path) === d.documentId), t("{path} is taken by another document. Rename or move that one first, then restore.", { path: d.path }));
          continue;
        }
        moves.push(fr ? { from: fr, to: tgtOf(d.path), op: op.id, path: d.path } : { from: "", to: d.path, op: op.id, missing: true });
      }
    }
    const g = await this.graph(), plans = want.map(op => {
      const rec = f.recorded?.get(op.id) || new Set(), docs = scope.get(op.id) || [];
      if (rec.size + docs.length >= op.documents.length) return { op, docs, keys: null, linked: null };
      const s = moves.filter(x => x.op === op.id);
      return {
        op, docs, keys: this.itemsOf(op, docs.map(d => d.path).concat(s.flatMap(x => [x.from, x.to])), g),
        linked: this.linkedFrom(s.map(x => x.from).concat(docs.map(d => d.path))),
      };
    }), miss = moves.filter(x => x.missing);
    if (dryRun) {
      const seen = new Set(), items = [], attachments = [];
      for (const p of plans) {
        const sel = this.undoPick(p.op, p.keys, p.linked);
        for (const i of sel.items) { const k = ops.itemKey(i); if ((i.choice === "archive" || i.choice === "delete") && !seen.has(k)) { seen.add(k); items.push(i); } }
        attachments.push(...sel.atts);
      }
      return { dryRun: true, operations: want.map(o => o.id), moves, missing: miss.map(x => x.to), items, attachments };
    }
    _.chk(!miss.length, t("Restore {paths} from the trash or from Git first; Orbit then brings back what was archived with it.", { paths: miss.slice(0, 3).map(x => x.to).join(", ") }));
    this.plugin.workspaceService.assertWrite();
    for (const x of moves) _.chk(this.can("move", x.from, { to: x.to }), t("You may not {action} {path}; ask its owner.", { action: t("restore"), path: x.from }));
    const blk = plans.reduce((n, p) => n + this.undoPick(p.op, p.keys, p.linked).blocked.length, 0);
    _.chk(!blk, t("{count} record(s) to bring back cannot be read on this device; Orbit tries again once they can be read.", { count: blk }));
    const operations = await this.withLock(() => this.withSync(async () => {
      const out = [], moved = [];
      try { for (const x of moves) { await this.move(x.from, x.to); moved.push(x); } }
      catch (e) { for (const x of moved.reverse()) try { await this.move(x.to, x.from); } catch {} throw e; }
      for (const p of plans) out.push(await this.undo(p.op, p));
      try {
        const back = [...new Set(moves.flatMap(x => [x.to, x.path]).concat([...scope.values()].flat().map(d => d.path)))];
        await this.reviveMore(back, new Set(want.map(o => o.id)), await this.graph());
      } catch {}
      return out;
    }));
    return { dryRun: false, operations };
  }

  linkState(linktext, src = "") {
    const tgt = _.T(linktext).split("#")[0].split("|")[0].trim();
    if (!tgt) return "live";
    const key = `${tgt}\0${src}`;
    if (this.lC.has(key)) return this.lC.get(key);
    let st = "live";
    try {
      const f = this.app.metadataCache?.getFirstLinkpathDest?.(tgt, src) || null;
      if (f) st = archivedPath(f.path, this.app) && !archivedPath(src, this.app) ? "archived" : "live";
      else {
        if (!this.tIdx) {
          const idx = new Map(), add = (p, state) => { const k = _.norm(_.stem(p)); if (k) _.push(idx, k, { path: p, state }); };
          for (const [p, t0] of this.facts().tombstones) add(p, t0.action === "delete" ? "deleted" : "archived");
          for (const p of _.safe(() => this.plugin.lifecycle?.deletedPaths?.(), [])) if (!this.exists(p)) add(p, "deleted");
          this.tIdx = idx;
        }
        const w = _.norm(tgt.replace(/\.md$/i, ""));
        const cs = (this.tIdx.get(_.norm(_.stem(tgt))) || []).filter(e => {
          if (!tgt.includes("/")) return true;
          const s = _.norm(e.path.replace(/\.md$/i, ""));
          return s === w || s.endsWith("/" + w);
        });
        const ss = new Set(cs.map(e => e.state));
        st = ss.size === 1 ? [...ss][0] : ss.has("deleted") ? "deleted" : "live";
      }
    } catch {}
    if (this.lC.size >= 5000) this.lC.delete(this.lC.keys().next().value);
    this.lC.set(key, st);
    return st;
  }

  _settleFrom(g, choices, found) {
    const exp = this.chMap(choices), gone = new Set(), items = [], counts = {};
    for (const f of found) if (f.type === "dangling" && f.path && g.nodes.get(f.key)?.detail?.packed === true) gone.add(f.path);
    const deadOf = k => { const n = g.nodes.get(k); return n ? pointersOf(n).map(r => g.docs.get(r)).filter(d => d && d.state !== "live").map(d => d.path) : []; };
    for (const f of found) {
      if (f.type !== "leak") continue;
      const n = g.nodes.get(f.key);
      if (!n) continue;
      const seen = new Set([f.key]), q = [f.key], docs = [];
      while (q.length && docs.length < 20) {
        const k = q.shift();
        docs.push(...deadOf(k));
        for (const x of g.downstream.get(k) || []) if (!seen.has(x)) { seen.add(x); q.push(x); }
      }
      if (!docs.length) continue;
      docs.forEach(p => gone.add(p));
      const locked = !n.may.archive, v = exp.get(f.key), choice = locked ? "keep" : v === "keep" || v === "archive" ? v : "archive";
      const cat = f.reason === "chain" ? "chain" : n.category;
      counts[cat] ||= { items: 0, keep: 0, archive: 0, delete: 0 };
      counts[cat].items++; counts[cat][choice]++;
      items.push({
        key: f.key, kind: n.kind, id: n.id, category: cat, reason: f.reason, of: "", before: 0, after: 0, via: [],
        documents: [...new Set(docs)], choice, kept: choice === "keep", fixed: locked, locked, incharge: locked ? n.incharge || n.owner : "",
        ...meta(n), may: { ...n.may, delete: false }, dependents: {}, detailStep: n.detail?.step || "",
      });
    }
    const documents = [...gone].map(p => {
      if (!this.exists(p)) return { path: p, to: "", state: "deleted" };
      const f0 = _.safe(() => this.plugin.moves?.history?.(p)?.[0]?.from, ""), o = f0 && !archivedPath(f0, this.app) ? f0 : p;
      return { path: o, to: o === p ? "" : p, state: "archived" };
    });
    const out = {
      action: "archive", mode: "settle", affected: items.length > 0 || documents.length > 0, documents, counts, items,
      followers: [], shared: [], attachments: { collected: [], shared: [] }, links: [], roots: [],
    };
    iGraphs.set(out, { g, found, mode: "settle" });
    return out;
  }
  async settleImpact(ch = {}) {
    await this.ensureLoaded();
    const g = await this.graph(), f = this.facts();
    return this._settleFrom(g, ch, scan(g, { facts: { kept: f.kept, archived: f.archived } }));
  }
  async settle({ choices = {}, dryRun = true, agent = null } = {}) {
    _.chk(typeof dryRun === "boolean", t("dryRun is true or false."));
    const impact = await this.settleImpact(choices);
    if (dryRun || (!impact.items.length && !impact.documents.length)) return { dryRun, impact, operation: null };
    return this.commitOp({
      action: "archive", docs: impact.documents.slice(0, 5000).map(d => ({ path: d.path, to: d.to || "" })),
      items: impact.items.map(i => { const c = i.locked ? "left" : i.choice; return { kind: i.kind, id: i.id, choice: c, step: this.stepOf(i, c), done: false, ref: "" }; }),
      agent, dryRun: false, impact,
    });
  }

  async scan() {
    await this.ensureLoaded();
    const g = await this.graph(), f = this.facts(), fs0 = scan(g, { facts: { kept: f.kept, archived: f.archived } }), now = Date.now();
    for (const o of this.operations()) {
      if (o.state === "planned" && now - Date.parse(o.at) > 7 * DAY) fs0.push({ type: "stale-operation", operation: o.id, device: o.device, at: o.at, written: "derived" });
      if (o.state === "partial") fs0.push({ type: "partial-operation", operation: o.id, device: o.device, at: o.at, errors: o.errors.length, written: "person" });
    }
    for (const [p, reason] of this.problems) fs0.push({ type: "unreadable-operation", path: p, reason, written: "derived" });
    const mvs = this.plugin.moves;
    if (typeof mvs?.departures === "function") {
      const rd = async p => { try { const fl = this.fileAt(p); return fl ? (await this.app.vault.cachedRead(fl)).replace(/\r\n/g, "\n").trim() : null; } catch { return null; } };
      let reads = 0;
      for (const o of this.operations()) if (o.action === "archive" && !f.reverted.has(o.id) && _.live(o)) for (const d of o.documents) {
        if (this.exists(d.path) || reads >= 200) continue;
        const cp = this.archCopy(d);
        if (!cp) continue;
        for (const mv of _.safe(() => mvs.departures(d.path), [])) {
          const lv = typeof mv?.target === "string" ? this.fileAt(mv.target)?.path || "" : "";
          if (!lv || lv === cp || !this.docLive(lv)) continue;
          reads += 2;
          const [a, b] = await Promise.all([rd(cp), rd(lv)]);
          if (a !== null && a === b) fs0.push({ type: "forked", operation: o.id, path: d.path, copy: cp, live: lv, written: "person" });
        }
      }
    }
    const held = _.safe(() => this.plugin.journal?.held?.()?.records?.length, 0);
    if (held) fs0.push({ type: "held-records", count: held, written: "derived" });
    const counts = {};
    fs0.forEach(x => { counts[x.type] = (counts[x.type] || 0) + 1; });
    return {
      at: new Date(now).toISOString(), counts,
      findings: fs0.map(x => {
        const n = x.key ? g.nodes.get(x.key) : null;
        return n ? { ...x, title: n.title, owner: n.owner, source: n.home?.path || "", ...(n.detail?.packed === true ? { packed: true } : {}) } : x;
      }),
    };
  }

  async collect({ dryRun = true, report = null } = {}) {
    _.chk(typeof dryRun === "boolean", t("lifecycle.collect takes dryRun (true or false)."));
    const rep = report || await this.scan(), ws = this.plugin.workspaceService, hold = ws?.journalHolds?.() === true;
    const archT = k => {
      const id = typeof k === "string" && k.startsWith("task:") ? k.slice(5) : "";
      return Boolean(id) && (ws?.archivedIds?.has?.(id) === true || this.recordState("task", id)?.state === "archived");
    };
    const disp = rep.findings.filter(f => f.written === "derived" && ["orphan", "dangling", "stale-operation"].includes(f.type)
      && f.kind === "position" && !this.heldK(f.owner) && !this.heldK(f.target) && !archT(f.owner));
    const tmp = [];
    try {
      const r = place("lifecycle"), ad = this.app.vault.adapter;
      if (await ad.exists(r)) for (const dir of (await ad.list(r)).folders) for (const p of (await ad.list(dir)).files) {
        if (/\.tmp$/.test(p) && Date.now() - ((await ad.stat(p))?.mtime || 0) > DAY) tmp.push(p);
      }
    } catch {}
    const pl = { positions: disp.map(f => f.id), temporary: tmp, kept: rep.findings.length - disp.length, ...(hold && disp.length ? { positionsKept: "Held records block position cleanup." } : {}) };
    if (dryRun) return { dryRun: true, ...pl, findings: rep.counts };
    let positions = 0, removed = 0;
    if (pl.positions.length && !hold && typeof ws?.setBoardLayout === "function") try {
      const r = await ws.setBoardLayout({ nodes: [] });
      if (Number.isInteger(r?.removed)) positions = r.removed;
      else if (typeof ws.boardLayout === "function") {
        const want = new Set(pl.positions), after = (await ws.boardLayout())?.nodes || [];
        positions = Math.max(0, pl.positions.length - after.filter(n => n?.id && want.has(n.id)).length);
      } else positions = r?.changed ? pl.positions.length : 0;
    } catch {}
    for (const f of tmp) try { await this.app.vault.adapter.remove(f); removed++; } catch {}
    if (positions || removed) {
      await this.monitor()?.record({
        action: "collect", target: place("lifecycle"), cause: "collect", summary: `Removed ${positions} position(s), ${removed} temp file(s)`,
        undo: "Derived", changes: [{ positions: pl.positions.slice(0, 50), temporary: tmp.slice(0, 50) }],
      });
    }
    return { dryRun: false, positions, temporary: removed, left: Math.max(0, rep.findings.length - positions) };
  }
  async backgroundScan() {
    const k = "orbit-lifecycle-scan:" + (this.actor() || "");
    if (Date.now() - (Number(_.lsG(this.app, k, 0)) || 0) < DAY) return null;
    _.lsS(this.app, k, String(Date.now())); this.sumV = null;
    const rep = await this.scan();
    return { summary: await this.summary(rep), collected: await this.collect({ dryRun: false, report: rep }) };
  }
  async summary(rep = null) { if (this.sumV && !rep) return this.sumV; const r = rep || await this.scan(); return (this.sumV = { at: r.at, counts: r.counts }); }

  async intercept(action, files, { to = "", quiet = false } = {}) {
    if (this.disposed || !this.actor() || this.plugin.storeMoving || this.applying) return "native";
    if (typeof this.plugin.startup?.reached === "function" && !this.plugin.startup.reached("identity:workspace")) return "native";
    const ps = files.map(f => f?.path).filter(p => typeof p === "string" && p && !hiddenPath(p) && !inStore(p));
    if (!ps.length) return "native";
    let impact;
    try { impact = await this.impact({ action, paths: ps }); } catch { return "native"; }
    if (!impact.affected) return "native";
    if (quiet) {
      try { await this.apply({ action, paths: ps, choices: Object.fromEntries(impact.attachments.collected.map(e => ["attachment:" + e.key, "keep"])), to }); } catch {}
      return "applied";
    }
    const choices = await require("./lifecycle-dialog").openImpactDialog(this, { action, paths: ps, impact, to });
    if (!choices) return "cancelled";
    try {
      const res = await this.apply({ action, paths: ps, choices, to });
      if (res.operation?.state === "partial") try {
        const errors = res.operation.errors.slice(0, 3).map(e => `${e.target}: ${e.error}`).join("; ");
        new (require("obsidian").Notice)(t("Done with problems: {errors}. Open Rebuild caches and clean up to try again.", { errors }), 0);
      } catch {}
      return "applied";
    } catch (e) { try { new (require("obsidian").Notice)(_.err(e)); } catch {} return "cancelled"; }
  }
  dispose() {
    this.disposed = true; clearTimeout(this.tm); clearTimeout(this.aTm); this.monitorValue?.dispose();
    this.refs.forEach(r => this.app?.vault?.offref?.(r)); if (this.lRef) this.app?.workspace?.offref?.(this.lRef);
    this.refs = []; [this.records, this.files, this.problems, this.stamps, this.lC, this.cC, this.idFb].forEach(m => m.clear());
  }
}

module.exports = { LifecycleService, topicOf, localDay };
