"use strict";

const fs = require("node:fs");
const nodePath = require("node:path");
const { archivedPath, hiddenPath, safePath, stableId } = require("./markdown");
const { LEGACY_ROOT, place, recordAt, inStore, temporaryPath, within: sWithin } = require("./store-layout");
const { isPersonalTaskPath } = require("./personal-tasks");
const { resolveTop, rootNames } = require("./vault-paths");
const { newId } = require("../orbit-core/runtime/ids");
const {
  AC, KEYS, STATES, live, validOperation, operationText, parseOperation, operationAt, createOperation, withState,
  createAction, actionLine, actionFile, chk, pick, S, DAY, UNDO_TAKEOVER_MS, undoDue, pendingOn,
} = require("./lifecycle-records");
const { t } = require("../orbit-core/runtime/i18n");
const { isIndexCompleteSoon } = require("../orbit-core/runtime/metadata-index");
const { taskStoreOf } = require("../orbit-core/collab/document-store");
const { OPEN_NOTE_CHANGED, saveOpenNote } = require("../orbit-core/storage/open-editor");
const { BLANK, isPage, isRow, keyOf: ik, attachmentKey, planOf, shapeOf, evidenceFor, isTaken, isSame, sameDocument, begin, byFacts, byPerson, byRetry, perform, abandoned, rivalOf, whereIs, returning } = require("./lifecycle-steps");
const { CanvasLinks } = require("./canvas-links");
const { info, warn, RecoveryFailures } = require("./lifecycle-diagnostics");
const { syncRuns, withSyncHold, settleHold } = require("./sync-hold");
const { stateOnDisk } = require("./operation-state");
const { documentIdIn, evidenceOf, filesBelow, takeInOneTurn } = require("./file-evidence");
const { _p: { at } } = require("./path-moves");
const { pathKey, plan, scan, evaluate, isLocked, pointersOf, mayMissUses, unshown, createRegistry, builtInProviders, graphOf, _ } = require("./reference-providers");
const { directories, loadRecords, statK } = require("./lifecycle-load");
const { promotedKey, resolveFacts, stampFor, unfinished } = require("./lifecycle-facts");
const { STEP_DO, STEP_UNDO, ownRecord, readForUndo, requireReadable } = require("./lifecycle-items");
const { plannedReturn, isStillConfirmed, isMovedBack, withoutEffect, leftForOthers } = require("./lifecycle-returns");
const { regained, isGivenBack } = require("./lifecycle-regained");
const { AWAY_MS, LifecycleMonitor, buildRank, compareRank, digestOf, electDevice, lastStamp, lsG, lsS } = require("./lifecycle-monitor");
const { Retries } = require("./lifecycle-retries");
const {
  within, walk, asUnused, parseDeclarations, serialize, planRegistry, countedNote, noteTargets, codePointCompare, compareParts,
  movesOfOperations, removalsOfOperations, forwarder, expiredBatches, resolveFrom, maskBackticks,
} = require("./lifecycle-registries");

const { T, O, A, nfc, low, norm, base, dir, stem, err, isDir, iso, byIso, safe, push, cut, day: localDay } = _;

const BRIEF_MS = 5000, FIRST_RETRY_MS = 15e3, LAST_RETRY_MS = 3e5, MAX_PATH = 400, MAX_SUPERSEDED = 1000;
const RESUME_RETRY_MS = 6e4, HOLD_REASON = "archiving, deleting or restoring documents";
const MEMBER_MARKER = "orbit-member-folder.json";
const leftBehind = holds => A(holds).filter(h => h.dead && h.operationId && h.reason === HOLD_REASON);
const iGraphs = new WeakMap(), restoreOffers = new WeakMap();

const topicOf = ps => stem(ps[0]).replace(/[\\/:*?"<>|#^[\]\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim() || "archive";
const parentIn = (paths, p) => { for (let k = dir(nfc(p)); k; k = dir(k)) if (paths.has(k)) return k; return ""; };
const outermost = fs0 => { const ps = new Map(fs0.map(f => [nfc(f.path), f])); return [...ps.values()].filter(f => !parentIn(ps, f.path)); };

class Changed extends Error { code = "CONFLICT"; leaves = true; }
class Halted extends Error { code = "NOT_READY"; isHalt = true; }
const refused = (message, code) => Object.assign(new Error(message), { code });
const stopped = () => t("Orbit was stopped or reloaded before this was finished. It goes on at its next start.");
const unsaved = path => t("Orbit could not save the settings of {path} yet. It goes on by itself as soon as it can; what belongs to the page stays as it is until then.", { path });
const REASONS = {
  changed: () => t("This is not what you confirmed, so Orbit left it as it is."),
  gone: () => t("This file is not at its place any more, so Orbit left it out."),
  unknown: () => t("Orbit was interrupted here and cannot tell what became of this file."),
  touched: () => t("Orbit was interrupted before this file, and it was moved or saved since. Try again if it should still go."),
};
const explain = ({ reason, error }) => (error ? err(error) : REASONS[reason]());
const unrecorded = op => t("An earlier Orbit recorded this {action} without what the files held, so it cannot be tried again. Do it once more for what is still there.", { action: t(op.action) });

const meta = n => ({ title: n?.title || "", owner: n?.owner || "", people: [...(n?.people || [])], status: n?.status || "", source: n?.home?.path || "", written: n?.written || "person" });

async function mkdir(app, d, v) {
  const ad = app.vault.adapter;
  let c = "";
  for (const s of T(d).split("/").filter(Boolean)) {
    c = c ? c + "/" + s : s;
    if (!await ad.exists(c)) try { await (v ? app.vault.createFolder(c) : ad.mkdir(c)); } catch (e) { if (!await ad.exists(c)) throw e; }
  }
}

class LifecycleService {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, registry: createRegistry(builtInProviders()), records: new Map(), files: new Map(), problems: new Map(), stamps: new Map(),
      rev: 0, tick: 0, failures: new RecoveryFailures(plugin), canvases: new CanvasLinks(), lC: new Map(), judged: new Map(), departed: new Map(), waits: new Map(), triedAt: new Map(), unsaved: new Map(), hasSynced: false, refs: [], monitorValue: null, named: null,
      refusedOps: new Set(), retries: new Retries(plugin.app),
    });
    this.retries.read();
  }
  monitor() { return this.disposed ? null : (this.monitorValue ||= new LifecycleMonitor(this)); }
  actor() { return this.plugin.getActor?.() || null; }
  device() { return safe(() => this.plugin.deviceId?.(), ""); }
  fileAt(p) { return at(this.app, p); }
  exists(p) { return Boolean(this.fileAt(p)); }
  docLive(p) { const f = this.fileAt(p); return Boolean(f && !archivedPath(f.path, this.app)); }
  follow(p, written = null) {
    const now = safe(() => this.plugin.moves?.resolve?.(p, written || {}), null);
    if (typeof now === "string" && now) return now;
    const end = written && safe(() => this.plugin.lifecycle?.status?.(p, written), null);
    return end?.state === "deleted" ? end.path : p;
  }
  placesOf(p, written) {
    const found = safe(() => this.plugin.moves?.whereabouts?.(p, written), null);
    return found?.state === "split" ? found.places : [this.follow(p, written)];
  }
  refusal(a, p, o) {
    const host = this.plugin.access;
    if (typeof host?.can !== "function") return null;
    try {
      const v = host.can(a, p, { actor: this.actor(), ...o });
      if (v?.ok !== false) return null;
      return typeof host.refusalOf === "function" ? host.refusalOf(v) : v;
    } catch { return { reason: "unknown", owners: [] }; }
  }
  can(a, p, o) { return !this.refusal(a, p, o); }
  assertMay(action, paths, dest = null, actor = this.actor()) {
    const no = [];
    for (const p of paths) {
      const r = this.refusal(action === "delete" ? "delete" : "move", p, { actor, ...(dest ? { to: dest(p) } : {}) });
      if (!r) continue;
      if (r.reason === "unknown") throw refused(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."), "NOT_READY");
      if (r.reason === "loading") throw refused(t("Access rules are still loading. Wait a moment and try again."), "NOT_READY");
      if (no.push(A(r.owners).length ? `${p} (${r.owners.map(l => "@" + l).join(", ")})` : p) > 2) break;
    }
    const named = { action: t(action), files: no.join(", ") };
    chk(!no.length, actor === this.actor() ? t("You may not {action} {files}. Ask the people in charge; nothing was changed.", named)
      : t("@{actor} may not {action} {files}, so Orbit left it where it is. A maintainer can finish this with Try again in Rebuild caches and clean up.", { actor, ...named }), "FORBIDDEN");
  }
  held(k, id) { return safe(() => this.plugin.journal?.heldRecord?.(k, id), null); }
  heldK(k) { const i = typeof k === "string" ? k.indexOf(":") : -1; return i > 0 && Boolean(this.held(k.slice(0, i), k.slice(i + 1))); }
  bump() { this.rev++; this.fC = this.tIdx = null; this.lC.clear(); }
  keepOp(op, p) { this.records.set(op.id, op); this.files.set(p, op.id); this.stamps.delete(p); this.bump(); }
  async ensureLoaded() { if (!this.loaded && !this.disposed) await (this.loading ||= this.load().finally(() => { this.loaded = true; this.loading = null; })); }

  async start() {
    if (this.started || this.disposed) return;
    this.started = true;
    const v = this.app?.vault;
    if (typeof v?.on === "function") {
      this.refs = S("create delete rename modify").map(n => v.on(n, (f, o) => {
        if (this.disposed) return;
        const ps = [f?.path, n === "rename" ? o : null].filter(p => typeof p === "string");
        if (ps.some(p => sWithin(p, place("lifecycle")))) return this.sched();
        if (ps.some(p => inStore(p) || hiddenPath(p))) return;
        if (ps.some(p => /\.canvas$/i.test(p))) this.canvases.changed(f);
        if (n === "modify") { const r = ps.filter(p => /\.(md|json)$/i.test(p)); if (r.length) this.monitorValue?.touched(r); return; }
        this.tick++;
        this.fC = this.tIdx = null;
        this.lC.clear();
        if (n === "rename" && this.namedPaths().has(nfc(o))) this.departed.set(nfc(o), f);
        if (n !== "delete") this.recognizeSoon(ps);
        this.monitorValue?.touched(ps);
        this.sched();
        this.announce();
      }));
    }
    if (typeof this.app?.workspace?.on === "function") {
      this.lRef = this.app.workspace.on("orbit-identity:lifecycle", () => { this.lC.clear(); this.tIdx = null; this.announce(); this.sched(); });
      this.sRef = this.app.workspace.on("orbit-sync:changed", info => { if (leftBehind(info?.holds).length) this.settleSoon(); });
    }
    await this.goOn(() => this.ensureLoaded());
    this.monitor()?.start();
  }
  namedPaths() {
    if (this.named?.rev !== this.rev) {
      const documents = [...this.records.values()].flatMap(op => (op.action === "restore" ? [] : op.documents));
      this.named = { rev: this.rev, paths: new Set(documents.flatMap(({ path, to }) => (to ? [nfc(path), nfc(to)] : [nfc(path)]))) };
    }
    return this.named.paths;
  }
  recognizeSoon(ps) {
    const named = this.namedPaths();
    if (!ps.some(p => named.has(nfc(p)))) return;
    clearTimeout(this.lookTm);
    this.lookTm = setTimeout(() => void this.recognize().catch(error => warn(this.plugin, "recognize-failed", error)), 0);
  }
  sched(d = 2000) {
    if (this.disposed) return;
    clearTimeout(this.tm);
    this.lookAt = Date.now() + d;
    this.tm = setTimeout(() => { this.tm = null; void this.goOn(() => this.load()).catch(error => warn(this.plugin, "reconcile-failed", error)); }, d);
  }
  async goOn(read) {
    try { await read(); await this.reconcile(); await this.settleHolds(); } finally { this.lookLater(); }
  }
  lookLater() {
    this.hasSynced ||= !syncRuns(this.app) || this.syncStatus().state === "synced";
    if (!this.tm && (!this.hasSynced || this.leftHolds().length || this.underWay().length)) this.sched(RESUME_RETRY_MS);
  }
  underWay() {
    const ops = this.operations(), begun = this.retries.among(ops);
    return [...begun, ...pendingOn(ops, this.device()).filter(op => !begun.includes(op) && this.isHeld(op.id))];
  }
  settleSoon(d = 2000) { if (!this.tm || this.lookAt - Date.now() > d) this.sched(d); }
  announce() {
    if (this.disposed || this.aTm) return;
    this.aTm = setTimeout(() => { this.aTm = null; if (!this.disposed) this.app.workspace?.trigger?.("orbit-references:changed", { revision: this.rev }); }, 200);
  }

  layoutSwitched() {
    for (const m of [this.records, this.files, this.problems, this.stamps, this.judged]) m.clear();
    this.loaded = false;
    this.bump();
    this.sched(0);
  }
  async load() {
    const res = await loadRecords(this.app, {
      key: "lifecycle", onError: (error, path) => warn(this.plugin, "load-failed", error, { path }),
      files: this.files, records: this.records, problems: this.problems, stamps: this.stamps, dead: () => this.disposed,
      parse: async (f, ad) => {
        const s = await ad.read(f.path), op = operationAt(f.path, s);
        return { id: op.id, rec: op, changed: !this.records.has(op.id) || operationText(this.records.get(op.id)) !== s };
      },
      onTmp: async (f, current) => {
        const ad = this.app.vault.adapter, tgt = f.path.slice(0, -4);
        try {
          const s = await ad.read(f.path), op = parseOperation(s, base(tgt));
          if (!current() || op.device !== this.device()) return;
          if (this.refusedOps.has(op.id)) { await ad.remove(f.path); return; }
          const exists = await ad.exists(tgt), cur = this.records.get(op.id);
          if (!current()) return;
          if (!exists || (cur && STATES.indexOf(op.state) > STATES.indexOf(cur.state))) {
            await this.putOpFile(f.path, tgt, s);
            this.keepOp(op, tgt);
          } else if (Date.now() - (f.mtime || 0) > DAY) await ad.remove(f.path);
        } catch (error) { warn(this.plugin, "recover-file-failed", error, { path: f.path }); }
      },
    });
    if (!res) return;
    this.loaded = true;
    if (res.changed) {
      this.bump();
      this.announce();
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
    await (this.plugin.workspaceService?.ensureFolder?.(dir(p)) || mkdir(this.app, dir(p)));
    await this.putOpFile(p + ".tmp", p, operationText(op));
    this.keepOp(op, p);
    this.announce();
    return op;
  }
  async writeFirst(op) {
    this.retries.begin(op.id, op.actor);
    try { return await this.writeOp(op); }
    catch (error) {
      this.retries.end(op.id);
      this.refusedOps.add(op.id);
      await Promise.resolve(this.app.vault.adapter.remove?.(recordAt("lifecycle", op.id, op.at) + ".tmp")).catch(() => {});
      throw error;
    }
  }

  archCopy(d) {
    if (!d.to) return "";
    if (this.exists(d.to)) return this.fileAt(d.to)?.path || d.to;
    const mv = this.follow(d.to);
    return mv && mv !== d.to && nfc(mv) !== nfc(d.path) && this.exists(mv) && archivedPath(mv, this.app) ? mv : "";
  }
  onDisk(p) { return this.app.vault.adapter.exists(p); }
  async copyOf(entry) {
    const { adapter } = this.app.vault;
    for (const at0 of new Set([entry.to, this.archCopy(entry)])) {
      const info = at0 && await adapter.exists(at0) ? await adapter.stat(at0) : null;
      if (info && (info.type !== "folder" || (await filesBelow(this.app, at0)).length)) return at0;
    }
    return "";
  }
  async freePlace(p) {
    const cutAt = p.lastIndexOf("."), end = cutAt > p.lastIndexOf("/") + 1 ? cutAt : p.length;
    for (let n = 1; ; n++) {
      const free = n > 1 ? `${p.slice(0, end)} ${n}${p.slice(end)}` : p;
      if (!this.exists(free) && !await this.onDisk(free)) return free;
    }
  }
  recordAtPath(p) { return (taskStoreOf(this.app)?.recordsAt?.(p) || []).join("+"); }
  finder(claims = null) {
    return {
      look: p => evidenceOf(this.app, p), copyOf: entry => this.copyOf(entry), placeOf: (entry, op) => this.placeNow(entry, op), isReturned: (entry, op) => this.docBack(entry, op),
      isOther: (p, { doc = "" }) => { const now = this.recordAtPath(p); return Boolean(now) && now !== doc; },
      rivalOf: (op, entry, p, now) => {
        if (entry.to && nfc(this.follow(entry.to)) === nfc(p)) return "";
        claims ||= this.claims();
        return rivalOf(op, entry, now, { claims: claims.get(this.fileAt(p)) || [], restores: this.facts().returns.get(nfc(p)) || [], sourceOf: id => this.records.get(id) });
      },
    };
  }
  claims() {
    const { recorded } = this.facts(), found = new Map();
    for (const op of this.operations()) if (op.action !== "restore" && live(op)) for (const entry of op.documents) {
      const at0 = nfc(entry.path);
      if (recorded.get(op.id)?.has(at0) || !isTaken(op, at0)) continue;
      const file = this.fileAt(this.placeNow(entry, op));
      if (file && this.docLive(file.path)) push(found, file, { op, entry, isBack: this.docBack(entry, op) });
    }
    return found;
  }
  pageBack({ path }, op) {
    const known = this.judged.get(op.id + "\0" + nfc(path));
    return known?.isBack && this.isLiveFile(known.file) ? known.file : null;
  }
  isLiveFile(file) { return Boolean(file && this.docLive(file.path) && this.fileAt(file.path) === file); }
  placeNow({ path, to }, op) {
    const back = this.pageBack({ path }, op), left = this.departed.get(nfc(path));
    if (back) return back.path;
    if (this.exists(path)) return path;
    const now = to ? this.follow(to) : this.isLiveFile(left) ? left.path : "";
    return now && now !== to && this.docLive(now) ? now : path;
  }
  pageSince({ path, to }, restore) {
    const p = to || path, ends = safe(() => this.plugin.moves?.trail?.(p, { since: Date.parse(restore.at) }), null) || [p];
    return ends.find(e => this.exists(e)) || this.follow(p);
  }
  pageNow(d, restore) {
    const p = this.pageSince(d, restore);
    return this.docLive(p) ? { path: p, id: documentIdIn(this.app.metadataCache?.getFileCache?.(this.fileAt(p))?.frontmatter), doc: this.recordAtPath(p) } : null;
  }
  docBack(d, op) { return Boolean(this.pageBack(d, op)); }
  async recognize() {
    const claims = this.claims(), finder = this.finder(claims);
    let isNews = false;
    for (const [file, claimants] of claims) for (const { op, entry } of claimants) {
      const key = op.id + "\0" + nfc(entry.path), known = this.judged.get(key), stamp = statK(file.stat) + ":" + this.tick;
      if (known?.file === file && (known.isBack || known.stamp === stamp)) continue;
      const found = await whereIs(op, entry, finder).catch(error => { warn(this.plugin, "recognize-failed", error, { operation: op.id, path: entry.path }); return null; });
      if (this.disposed) return;
      const latest = this.judged.get(key);
      if (!found || (latest?.isBack && latest.file === file) || (!found.isArchived && this.fileAt(found.path) !== file)) continue;
      const isBack = found.isBack && (found.isSure || shapeOf(op).below.has(nfc(entry.path)));
      this.judged.set(key, { file, stamp, isBack, isUnsure: found.isBack && !isBack && found.rival !== "given", rival: found.rival });
      isNews ||= isBack;
    }
    if (isNews) { this.bump(); this.announce(); }
  }
  offerUnsure() {
    const { recorded } = this.facts(), told = new Set();
    for (const op of this.operations().reverse()) {
      if (op.action === "restore") continue;
      const unsure = op.documents.flatMap(d => {
        const known = this.judged.get(op.id + "\0" + nfc(d.path));
        return known?.isUnsure && this.isLiveFile(known.file) && !recorded.get(op.id)?.has(nfc(d.path)) ? [{ d, ...known }] : [];
      });
      for (const rival of ["", "several"]) {
        const rows = unsure.filter(row => row.rival === rival);
        if (rows.length) this.offer(op, rows.map(row => row.d), { isSeveral: rival === "several", isTold: rows.every(row => rival && told.has(row.file)) });
        if (rival) rows.forEach(row => told.add(row.file));
      }
    }
  }
  offer(op, entries, { isSeveral, isTold }) {
    const key = "orbit-lifecycle-offered:" + op.actor, told = A(lsG(this.app, key)), fresh = entries.filter(d => !told.includes(op.id + ":" + d.path));
    if (op.actor !== this.actor() || !fresh.length || !this.hasMore(op, fresh)) return;
    lsS(this.app, key, [...told, ...fresh.map(d => op.id + ":" + d.path)].slice(-500));
    if (isTold) return;
    const files = fresh.slice(0, 3).map(d => d.path).join(", "), hadSettings = op.action === "delete" && fresh.some(d => evidenceFor(op, d.path).doc);
    const text = isSeveral ? "{files} is there again, but more than one page with these words went from there, so Orbit cannot tell which one it is and left what went with them where it is. Restore with what went with it… in its menu brings back what went with the last one."
      : op.action === "delete" ? "{files} is there again, but it is not word for word what you deleted, so Orbit left what went with it deleted. If it is the same page, choose Restore with what went with it… in its menu."
      : "{files} is there again, but it is not word for word what you archived, so Orbit left what went with it in the archive. If it is the same page, choose Restore with what went with it… in its menu.";
    this.tell([t(text, { files }), hadSettings && t("Until then its earlier permission and priority do not apply.")].filter(Boolean).join("\n"));
  }
  hasMore(op, documents) {
    if (op.action === "delete" && documents.some(d => evidenceFor(op, d.path).doc)) return true;
    const { revived } = this.facts(), isKnown = op.documents.length === 1 || op.items.some(isRow), part = isKnown ? returning(op, documents) : op;
    return part.items.some(i => !isRow(i) && ["flag", "field", "purge", "promote", "fact"].includes(i.step) && !revived.get(op.id)?.has(ik(i))) || part.attachments.some(a => a.done && a.choice === "archive");
  }
  async partOf(op, documents, places0 = []) {
    const { recorded, revived, filesBack } = this.facts(), back = new Set([...(recorded.get(op.id) || []), ...documents.map(d => nfc(d.path))]);
    const isWhole = op.documents.every(d => back.has(nfc(d.path)) || !isTaken(op, d.path)), isKnown = op.documents.length === 1 || op.items.some(isRow);
    const part = isWhole ? op : isKnown ? returning(op, documents) : await this.byPointers(op, [...documents.flatMap(d => [d.path, d.to]), ...places0]);
    return {
      isWhole, items: part.items.filter(i => !isRow(i) && !revived.get(op.id)?.has(ik(i))),
      attachments: part.attachments.filter(a => a.done && a.choice === "archive" && a.to && !filesBack.get(op.id)?.has(a.to)),
    };
  }
  async byPointers(op, ps) {
    const g = await this.undoGraph(op), w = new Set(ps.filter(Boolean).map(pathKey)), { bySource } = this.view(), ks = new Set();
    const inW = r => { const k = pathKey(g.docs.get(r)?.path || r); return w.has(k) || Boolean(parentIn(w, k)); }, go = op.items.filter(i => i.choice === "archive" || i.choice === "delete");
    for (const i of op.items) {
      const n = g.nodes.get(i.choice === "archive" || i.choice === "delete" ? ik(i) : promotedKey(i, bySource));
      if (n && pointersOf(n).some(inW)) ks.add(ik(i));
    }
    for (let ch = true; ch;) {
      ch = false;
      for (const i of go) { const k = ik(i); if (!ks.has(k) && [...(g.downstream.get(k) || [])].some(x => ks.has(x))) { ks.add(k); ch = true; } }
    }
    const linked = new Set(), mc = this.app.metadataCache;
    for (const p of w) {
      for (const d of Object.keys(mc?.resolvedLinks?.[p] || {})) linked.add(d);
      const open = new Set(Object.keys(mc?.unresolvedLinks?.[p] || {}).flatMap(l => [l, resolveFrom(p, l)]));
      for (const a of open.size ? op.attachments : []) if (open.has(a.path) || open.has(base(a.path))) linked.add(a.to);
    }
    return { items: op.items.filter(i => ks.has(ik(i))), attachments: op.attachments.filter(a => linked.has(a.to)) };
  }
  mayFinish(op) {
    const a = this.actor();
    return live(op) && op.action !== "restore" && a && (op.actor === a || this.plugin.isAdmin?.(a));
  }
  retryActors(restores) {
    const { pending } = this.facts(), actors = new Set();
    for (const restore of restores) for (const id of restore.restores) {
      const actor = this.records.get(id)?.actor;
      if (actor && actor !== this.actor() && pending.get(id)?.get(restore.id)?.keys.size) actors.add(actor);
    }
    return [...actors];
  }
  retrySource(op, f) {
    if (!unfinished(op, f)) return null;
    if (op.action !== "restore") return this.mayFinish(op) ? op.id : null;
    return op.restores.find(id => f.pending.get(id)?.has(op.id) && this.mayFinish(this.records.get(id)));
  }
  partials() {
    const f = this.facts();
    return this.operations().filter(o => this.retrySource(o, f));
  }
  notePartial() {
    const n = this.partials().length;
    const msg = n ? new Error(t("{count} archive, delete or restore operation(s) ended with problems. Open Rebuild caches and clean up to see them and try again.", { count: n })) : null;
    try { this.plugin.setIssue?.("lifecycle-partial", msg); } catch {}
  }
  async withLock(fn) {
    if (this.applying) throw refused(t("Orbit is already archiving or deleting documents. Please wait."), "CONFLICT");
    const p = Promise.resolve().then(fn);
    this.applying = p;
    try { return await p; }
    catch (error) {
      if (error?.beforeWork || error?.syncWaits) warn(this.plugin, error.syncWaits ? "sync-waits" : "sync-hold-failed", error);
      throw error;
    } finally { if (this.applying === p) this.applying = null; }
  }
  async isOver(id) { const state = await stateOnDisk(this.app.vault.adapter, id); return state !== "planned" && !(state === "partial" && this.retries.actorOf(id)); }
  async toItsEnd(id, work) {
    const done = await work();
    this.retries.end(id);
    return done;
  }
  isHeld(id) { return A(this.syncStatus().holds).some(h => h.operationId === id); }
  async withSync(work, { operationId = "" } = {}) {
    const isShared = this.underWay().some(({ id }) => id === operationId) && !this.isHeld(operationId), operation = operationId && !isShared ? { id: operationId, isOver: () => this.isOver(operationId) } : null;
    let isDone = false, result;
    try {
      await withSyncHold(this.app, { reason: HOLD_REASON, operation }, async () => { result = await work(); isDone = true; });
      this.plugin.setIssue?.("lifecycle-sync", null);
    } catch (error) {
      if (!isDone) {
        if (operation && error?.syncWaits && !(error instanceof Halted)) error.message = t("Orbit could not finish this yet and tries again by itself: {error}", { error: error.message });
        throw error;
      }
      this.releaseFailure(operationId, error);
    } finally { if (!this.tm) this.sched(RESUME_RETRY_MS); }
    return result;
  }
  releaseFailure(operation, error) {
    warn(this.plugin, "sync-release-failed", error, { operation });
    this.plugin.setIssue?.("lifecycle-sync", new Error(t("Orbit could not release Orbit Sync after a document operation. Your changes are saved; check the sync status.")));
  }
  syncStatus() { return safe(() => this.app.plugins.plugins["orbit-sync"].api.status(), null) || {}; }
  leftHolds() { return leftBehind(this.syncStatus().holds); }
  async settleHolds() {
    if (this.disposed || this.applying || !this.actor()) return;
    for (const { operationId: id } of this.leftHolds()) await settleHold(this.app, { id, isOver: () => this.isOver(id) }).catch(error => this.releaseFailure(id, error));
  }

  async retry(id) {
    await this.ensureLoaded();
    const op = this.records.get(id), f = this.facts();
    if (op && f.reverted.has(id)) throw refused(t("The documents of this {action} are back, so there is nothing left to try again.", { action: t(op.action) }), "CONFLICT");
    chk(op && unfinished(op, f), t("Only an unfinished archive, deletion or restore can be tried again."), op ? "CONFLICT" : "NOT_FOUND");
    const actor = this.actor(), source = this.retrySource(op, f);
    chk(source, t("Only the member who ran it or a maintainer can try it again."), "FORBIDDEN");
    this.plugin.workspaceService.assertWrite();
    try {
      if (op.action !== "restore") return await this.withLock(() => this.again(op));
      return await this.withLock(() => this.withSync(async () => {
        await this.current();
        this.assertGoing(actor);
        const open = await this.stillOpen(source, op.id);
        chk(open, t("Only an unfinished archive, deletion or restore can be tried again."));
        return this.finishRestore(source, open, { isConfirmed: true });
      }, { operationId: source }));
    } finally { this.notePartial(); }
  }
  facts() {
    const k = `${this.rev}:${this.tick}:${this.plugin.workspaceService?.recordsRevision}`;
    if (this.fC?.k === k) return this.fC.v;
    return (this.fC = { k, v: resolveFacts([...this.records.values()], this.view()) }).v;
  }
  view() {
    return {
      docLive: p => this.docLive(p), pageNow: (d, o) => this.pageNow(d, o), docBack: (d, o) => this.docBack(d, o),
      bySource: id => this.plugin.workspaceService?.promotedTask?.(id)?.id, device: this.device(),
    };
  }
  operations() { return [...this.records.values()].sort(byIso); }
  recordState(k, id) { return this.facts().states.get(k + ":" + id) || null; }

  async undoGraph(op) {
    const jn = this.plugin.journal, revived = this.facts().revived.get(op.id);
    const open = op.items.filter(i => i.done && STEP_UNDO[i.step] && !revived?.has(ik(i)));
    await readForUndo(this.plugin.api, open);
    const gone = open.filter(i => jn?.hidden?.(i.kind, i.id));
    const records = gone.map(i => jn.hiddenRecord(i.kind, i.id)).filter(Boolean);
    requireReadable(gone.length - records.length + open.filter(i => this.held(i.kind, i.id)).length);
    return this.graph(records);
  }
  recordsNow(extra = []) {
    const pl = this.plugin, app = this.app, ws = pl.workspaceService, jn = pl.journal, a = this.actor(), fs0 = this.facts(), homes = new Map();
    for (const [p, ids] of Object.entries(safe(() => app.plugins?.plugins?.["orbit-decisions"]?.api?.placements?.(), {}))) for (const id of A(ids)) push(homes, id, p);
    return {
      onProviderError: (kind, error) => warn(pl, "provider-failed", error, { kind }),
      actor: a, admin: Boolean(a && pl.isAdmin?.(a)), native: safe(() => ws?.list?.(), []),
      journal: Object.fromEntries(S("task decision comment ballot reaction").map(k => [k, [...safe(() => jn?.list?.(k), []), ...extra.filter(r => r.kind === k)]])),
      purged: (k, id) => safe(() => jn?.purged?.has?.(`${k}/${id}`) === true, false),
      reviews: safe(() => pl.reviewService?.list?.(), []),
      exists: p => this.exists(p), archived: p => archivedPath(p, app), moves: pl.moves, resolve: (p, written) => this.follow(p, written), places: (p, written) => this.placesOf(p, written),
      status: p => pl.lifecycle?.status?.(p) || null, tombstone: p => fs0.tombstones.get(pathKey(p)) || null,
      canEdit: p => this.can("edit", p), personalTaskPath: isPersonalTaskPath,
      taskNotePath: p => sWithin(p, place("tasks")), decisionHomes: id => homes.get(id) || [],
    };
  }
  itemGraph(keys) {
    const now = this.recordsNow(), named = (kind, records) => A(records).filter(({ id }) => keys.has(kind + ":" + id));
    return graphOf({ ...now, native: named("task", now.native), journal: { task: named("task", now.journal.task), decision: named("decision", now.journal.decision) } }, this.registry);
  }
  async graph(extra = []) {
    const pl = this.plugin, app = this.app, ws = pl.workspaceService, jn = pl.journal;
    const files = [], links = [], anchors = [], isAtt = p => !/\.(md|canvas)$/i.test(p);
    const priv = safe(() => T(pl.access?.context?.()?.protection?.privateFolder), ""), skip = p => hiddenPath(p) || within(p, priv);
    const canvasChange = this.canvases.lastChange, unchecked = [];
    let boards = [];
    for (const f of app.vault.getFiles?.() || []) {
      if (skip(f.path)) continue;
      const ext = low(T(f.extension)), st0 = inStore(f.path) || base(f.path) === MEMBER_MARKER;
      if (!st0 || ext === "md") files.push({ path: f.path, attachment: ext !== "md" && ext !== "canvas", managed: st0 });
      if (ext === "canvas" && !st0 && !archivedPath(f.path, app)) {
        const targets = await this.canvases.targets(app.vault, f);
        if (!targets) unchecked.push(f.path);
        else for (const to of targets) links.push({ from: f.path, to, attachment: isAtt(to) });
      }
    }
    const linksUnread = !await isIndexCompleteSoon(app);
    if (linksUnread) info(pl, "links-unread");
    for (const [fr, ts] of Object.entries(app.metadataCache?.resolvedLinks || {})) if (!skip(fr) && !inStore(fr)) {
      for (const to of Object.keys(ts || {})) if (to !== fr && !skip(to)) links.push({ from: fr, to, attachment: isAtt(to) });
    }
    try {
      const ad = app.vault.adapter, r = place("anchors");
      if (await ad.exists(r)) for (const p of (await ad.list(r)).files) {
        const m = /^(.+?)--[^/]+--[^/]+\.json$/.exec(base(p));
        if (m) anchors.push({ topic: m[1], file: base(p), path: p });
      }
    } catch {}
    try { boards = (await ws?.boardLayout?.())?.nodes || []; } catch {}
    if (canvasChange !== this.canvases.lastChange) unchecked.push(this.canvases.lastChange.path);
    if (unchecked.length) warn(pl, "canvas-unchecked", null, { count: unchecked.length, paths: unchecked.slice(0, 5) });
    return graphOf({ ...this.recordsNow(extra), canvasChange, unchecked, linksUnread, files, links, boards, anchors, cold: safe(() => jn?.coldTopics?.({})?.topics, []) }, this.registry);
  }
  isReturned(p) {
    const at0 = nfc(p), { tracked, recorded, returns } = this.facts(), { moves } = this.plugin;
    if (!this.docLive(p) || moves?.isRead?.(p) === false) return false;
    const isAway = ({ op, entry }) => nfc(entry.path) === at0 && !recorded.get(op.id)?.has(at0) && !this.docBack(entry, op);
    return !(tracked.get(at0) || []).some(isAway) && (isGivenBack(p, returns, (at, record) => moves?.trail?.(at, record) ?? [at]) || moves?.cameBack?.(p) === true);
  }
  regained(isBack) { return regained(this.operations(), this.facts(), keys => this.itemGraph(keys), isBack); }
  regainedNow() {
    const facts = this.facts(), revision = this.plugin.journal?.revision?.();
    if (this.regainedAt?.facts !== facts || this.regainedAt.revision !== revision) this.regainedAt = { facts, revision, parts: this.regained(p => this.isReturned(p)) };
    return this.regainedAt.parts;
  }
  async thawArchived() {
    const { reverted, revived } = this.facts(), inForce = this.operations().filter(o => o.action !== "restore" && live(o) && !reverted.has(o.id));
    await readForUndo(this.plugin.api, inForce.flatMap(o => o.items.filter(i => i.choice === "archive" && !revived.get(o.id)?.has(ik(i))))).catch(error => warn(this.plugin, "thaw-failed", error));
  }
  giveBackItems(id, part) { return this.undo(this.records.get(id), { ...part, attachments: [], isWhole: false }); }
  async giveBackShared(restores) {
    const pages = new Set(restores.flatMap(o => o.documents.map(d => nfc(d.to || d.path)))), given = [];
    try {
      await this.thawArchived();
      for (const [id, part] of this.regained(p => this.docLive(p) && (pages.has(nfc(p)) || Boolean(parentIn(pages, p))))) given.push(await this.withSync(() => this.giveBackItems(id, part), { operationId: id }));
    } catch (error) { warn(this.plugin, "shared-items-failed", error, { operations: restores.map(o => o.id) }); }
    return given;
  }

  chMap(ch) {
    if (ch instanceof Map) return ch;
    const msg = t("Choices are an object of item keys and keep, archive or delete.");
    chk(O(ch), msg, "INVALID_ARGUMENT");
    const m = new Map();
    for (const [k, v] of Object.entries(ch)) { chk(AC.includes(v), msg, "INVALID_ARGUMENT"); m.set(k, v); }
    return m;
  }
  planDesc(g, tgt, action, choices) {
    const f = this.facts(), arc = resolveTop(rootNames(this.app), "archive");
    const res = plan(g, {
      action, paths: tgt.files, choices: this.chMap(choices), facts: { kept: f.kept, archived: f.archived },
      refused: p => this.refusal("move", p, { to: arc + "/" + p }),
    });
    const fol = i => Boolean(i.of) || g.nodes.get(i.key)?.detail?.packed === true, deps = new Map();
    for (const i of res.items) if (i.of) { const e = deps.get(i.of) || {}; e[i.kind] = (e[i.kind] || 0) + 1; deps.set(i.of, e); }
    const desc = {
      ...pick(res, S("action affected documents counts attachments links")), roots: tgt.roots.map(x => x.path),
      items: res.items.filter(i => !fol(i)).map(i => {
        const n = g.nodes.get(i.key);
        return {
          ...i, ...meta(n), may: { ...(n?.may || {}) },
          via: (i.via || []).map(k => ({ key: k, title: g.nodes.get(k)?.title || k })), dependents: deps.get(i.key) || {}, others: Math.max(0, i.after || 0),
        };
      }),
      followers: res.items.filter(fol).map(i => pick(i, S("key kind id of category"))),
      shared: res.shared.map(i => ({ ...i, ...meta(g.nodes.get(i.key)) })),
    };
    iGraphs.set(desc, { g, tgt });
    return desc;
  }
  async _impact({ action = "archive", paths = [], choices = {} } = {}) {
    chk(action === "archive" || action === "delete", t("Choose archive or delete."), "INVALID_ARGUMENT");
    chk(Array.isArray(paths) && paths.length && !paths.some(p => typeof p !== "string"), t("Name the documents or folders as a list of vault paths."), "INVALID_ARGUMENT");
    await this.ensureLoaded();
    const given = [], miss = [];
    for (const raw of paths) {
      const p = T(raw).replace(/^\/+|\/+$/g, ""), f = this.fileAt(p);
      const path = f?.path || p;
      if (!path || inStore(path) || hiddenPath(path) || archivedPath(path, this.app) || (sWithin(LEGACY_ROOT, path) && await this.onDisk(LEGACY_ROOT))) {
        throw refused(t("{path} is not a live document or folder outside Orbit's store. Nothing was changed.", { path: path || "/" }), "INVALID_ARGUMENT");
      }
      f ? given.push(f) : miss.push(p);
    }
    chk(!miss.length, t("No file or folder at {paths}.", { paths: miss.slice(0, 3).join(", ") }), "NOT_FOUND");
    await this.plugin.places?.assertNone(given.map(({ path }) => path));
    const roots = outermost(given), files = roots.flatMap(f => (isDir(f) ? walk(f, hiddenPath) : [f.path])), actor = this.actor(), seen = new Map();
    await this.settleNotes(roots);
    const look = async p => { const found = await evidenceOf(this.app, p); chk(found, t("No file or folder at {paths}.", { paths: p }), "NOT_FOUND"); seen.set(p, found); };
    for (const root of roots) await look(root.path);
    const tgt = { files, roots, seen, actor }, g = await this.graph(), desc = this.planDesc(g, tgt, action, choices), byP = new Map();
    tgt.heads = new Map(desc.items.filter(i => i.may.delete).map(i => [i.key, this.headOf("purge", i)]));
    for (const { path } of desc.attachments.collected) await look(path);
    for (const it of desc.items) {
      const n = g.nodes.get(it.key), ln = n?.detail?.line;
      if (it.kind === "mention" && n?.home?.path && Number.isInteger(ln) && ln >= 0) push(byP, n.home.path, { it, ln });
    }
    for (const [p, ls] of byP) {
      let raw = [];
      try { const fl = this.fileAt(p); raw = fl ? (await this.app.vault.cachedRead(fl)).split(/\r?\n/) : []; } catch {}
      for (const { it, ln } of ls) {
        const r = cut(String(raw[ln] || "").replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/, "").replace(/\s+\^[\w-]+\s*$/, ""));
        if (r) it.title = r;
      }
    }
    return { desc, g, tgt };
  }
  async impact(o = {}) { return (await this._impact(o)).desc; }
  replanImpact(baseDesc, { action = "archive", paths = [], choices = {}, mode = "impact" } = {}) {
    const c = iGraphs.get(baseDesc);
    if (!c) return mode === "settle" ? this.settleImpact(choices) : this.impact({ action, paths, choices });
    if (mode === "settle") return Promise.resolve(this._settleFrom(c.g, choices, c.found));
    const desc = this.planDesc(c.g, c.tgt, action, choices);
    const prev = new Map((baseDesc.items || []).filter(i => i.kind === "mention").map(i => [i.key, i.title]));
    desc.items.forEach(i => { if (i.kind === "mention" && prev.has(i.key)) i.title = prev.get(i.key); });
    return Promise.resolve(desc);
  }

  uniqPath(st0, ext, sep, taken = null) {
    const busy = p => this.exists(p) || Boolean(taken?.has(p));
    let c = st0 + ext;
    for (let n = 2; busy(c) && n < 100; n++) c = `${st0}${sep}${n}${ext}`;
    while (busy(c)) c = `${st0}${sep}${newId().slice(0, 8)}${ext}`;
    taken?.add(c);
    return c;
  }
  archDest(roots, exp = "") {
    if (exp) return roots.length === 1 && isDir(roots[0]) ? p => (p === roots[0].path ? exp : exp + p.slice(roots[0].path.length)) : () => exp;
    const c = this.uniqPath(`${resolveTop(rootNames(this.app), "archive")}/${localDay()}-${topicOf(roots.map(f => f.path))}`, "", "-");
    return p => `${c}/${p}`;
  }
  headOf(step, { kind, id }) {
    const jn = this.plugin.journal, headsAt = (k, x) => [...((k === "task" ? this.plugin.api : jn).get(k, x)?.heads || [])].sort();
    return safe(() => stableId(JSON.stringify(step === "purge" ? jn.purgeTargets(kind, id).sort().map(k => { const c = k.indexOf("/"); return [k, headsAt(k.slice(0, c), k.slice(c + 1))]; }) : headsAt(kind, id))), "");
  }
  opItem(i, n = null) {
    const c = i.locked ? "left" : n && i.fixed && i.reason === "home" && !n.may?.rescue ? "archive" : i.choice;
    const ds = n ? n.detail?.step : i.detailStep;
    const step = c === "left" ? "none"
      : c === "keep" ? (i.reason === "home" && i.kind === "mention" ? "promote" : "fact")
      : c === "delete" ? (i.kind === "decision" || i.kind === "comment" ? "purge" : "fact")
      : i.kind === "decision" ? "flag" : i.kind === "task" ? (ds === "field" ? "field" : "fact") : i.reason === "home" ? "none" : "fact";
    return { kind: i.kind, id: i.id, choice: c, step, done: false, ref: ["flag", "field", "purge"].includes(step) ? this.headOf(step, i) : "" };
  }
  belongsIn({ items, attachments }) {
    const own = new Map(items.map(i => [i.key, new Set(i.documents)])), loose = items.filter(i => !i.documents.length);
    for (let grew = true; grew;) {
      grew = false;
      for (const i of loose) for (const v of i.via) for (const p of own.get(v.key) || []) if (!own.get(i.key).has(p)) { own.get(i.key).add(p); grew = true; }
    }
    return new Map([...[...own].map(([key, ps]) => [key, [...ps]]), ...attachments.collected.map((a, n) => [attachmentKey(n), a.users])]);
  }
  async settleNotes(roots) {
    for (const { view } of this.app.workspace?.getLeavesOfType?.("markdown") || []) {
      const file = view?.file;
      if (!file || !roots.some(r => sWithin(file.path, r.path))) continue;
      await this.plugin.extension?.settleContribution?.(file);
      if (await saveOpenNote(this.app, file) === "changed") throw refused(t(OPEN_NOTE_CHANGED), "CONFLICT");
    }
  }
  async choose({ action, paths, choices, to }, confirmed = null) {
    const { desc: impact, g, tgt: { roots, files, seen, actor, heads } } = await this._impact({ action, paths, choices }), disk = roots.flatMap(r => [...seen.get(r.path).files.keys()]);
    this.assertIndexed(disk, files);
    const long = [...disk, ...roots.map(r => r.path)].find(p => p.length > MAX_PATH);
    chk(!long, t("{path} is too long a path for Orbit to keep track of. Shorten it first.", { path: long }), "INVALID_ARGUMENT");
    const exp = action === "archive" ? to : "", dest = action === "archive" ? this.archDest(roots, exp) : null;
    this.assertMay(action, [...new Set([...roots.map(r => r.path), ...disk])], dest);
    const attB = exp
      ? p => { const rp = roots[0].path, mir = exp.endsWith("/" + rp), b = mir ? exp.slice(0, exp.length - rp.length - 1) : dir(exp); return (b ? b + "/" : "") + (mir ? p : base(p)); }
      : dest || this.archDest(roots);
    for (const e of confirmed ? unshown(impact.attachments, confirmed) : []) { e.choice = "keep"; seen.delete(e.path); }
    const taken = new Set();
    const attachments = impact.attachments.collected.map(e => {
      const p = attB(e.path), d = p.lastIndexOf("."), s = p.lastIndexOf("/");
      const goal = e.choice === "archive" ? this.uniqPath(d > s ? p.slice(0, d) : p, d > s ? p.slice(d) : "", " ", taken) : "";
      const kept = e.choice === "keep" || !this.can(goal ? "move" : "delete", e.path, goal ? { to: goal } : undefined);
      return { path: e.path, to: kept ? "" : goal, choice: kept ? "keep" : e.choice, evidence: seen.get(e.path) };
    });
    return {
      impact, g, seen, actor, heads,
      plan: planOf({
        roots: roots.map(({ path }) => ({ path, to: dest ? dest(path) : "", evidence: seen.get(path) })), attachments,
        items: impact.items.map(i => this.opItem(i, g.nodes.get(i.key))), belongs: this.belongsIn(impact), docOf: p => this.recordAtPath(p), newId,
      }),
    };
  }
  assertShown(shown, now) {
    const filesIn = seen => new Map([...seen.values()].flatMap(found => [...found.files])), was = filesIn(shown.seen), is = filesIn(now.seen);
    const changed = [...new Set([...was.keys(), ...is.keys()])].filter(p => was.get(p)?.bytes !== is.get(p)?.bytes);
    chk(!changed.length, t("{files} changed in the meantime, so nothing was done. Look at it again, then repeat.", { files: changed.slice(0, 3).join(", ") }), "CONFLICT");
    const keysOf = im => [...im.items, ...im.attachments.collected.map(a => ({ ...a, key: "attachment:" + a.key }))].filter(i => !i.locked);
    const known = new Set(keysOf(shown.impact).map(i => i.key)), late = keysOf(now.impact).filter(i => i.choice !== "keep" && !known.has(i.key));
    chk(!late.length, t("{count} more item(s) would go with it now than you were shown, so nothing was done. Look at it again, then repeat.", { count: late.length }), "CONFLICT");
    const edited = now.plan.items.filter(i => i.step === "purge" && (!i.ref || i.ref !== shown.heads.get(ik(i))));
    chk(!edited.length, t("{count} decision(s) or thread(s) that would be deleted changed in the meantime, so nothing was done. Look at it again, then repeat.", { count: edited.length }), "CONFLICT");
  }
  assertGoing(actor) {
    if (this.disposed) throw new Halted(stopped());
    if (this.actor() !== actor) throw new Halted(t("@{actor} is no longer signed in on this device, so Orbit stopped here.", { actor }));
  }
  assertIndexed(disk, index) {
    const read = new Set(disk.map(nfc)), listed = new Set(index.map(nfc)), late = [...read].find(p => !listed.has(p)) || [...listed].find(p => !read.has(p));
    chk(!late, t("Obsidian is still reading {path}. Wait a moment and try again; nothing was changed.", { path: late }), "NOT_READY");
  }
  async current() {
    await this.load();
    await this.plugin.access?.load?.();
    await this.plugin.journal?.refresh?.();
    await this.plugin.moves?.current?.();
  }

  async send(p, to = "") {
    const { fileManager: fm, vault } = this.app, n = to ? "renameFile" : "trashFile", fn = this.plugin.lifecycleIntercept?.originals?.[n] || fm?.[n], f = this.fileAt(p);
    let failure = null, sent;
    try { sent = await (fn ? fn.call(fm, f, ...(to ? [to] : [])) : to ? vault.rename(f, to) : vault.trash(f, true)); } catch (e) { failure = e; }
    for (let w = 0; !failure && sent !== false && this.exists(p) && w < 5000; w += 100) await new Promise(r => setTimeout(r, 100));
    if (this.exists(p) || await this.onDisk(p) || (to && !this.exists(to))) throw failure || new Error(t("{path} is still there.", { path: p }));
  }
  async take({ path, to }, isRight, { action, actor, author = actor }) {
    const { vault } = this.app, dest = to ? p => to + nfc(p).slice(nfc(path).length) : null;
    if (to) await mkdir(this.app, dir(to), true);
    return takeInOneTurn(this.app, { path, to }, isRight, {
      mayGo: found => {
        this.assertGoing(actor);
        chk(this.exists(path), t("Obsidian is still reading {path}. Wait a moment and try again; nothing was changed.", { path }));
        try { for (const who of new Set([actor, author])) this.assertMay(action, [...new Set([path, ...found.files.keys()])], dest, who); } catch (e) { throw new Changed(err(e)); }
      },
      go: () => this.send(path, to),
      putBack: async texts => {
        if (to) { await this.send(to, path); return; }
        for (const [p, data] of texts) { await mkdir(this.app, dir(p), true); await vault.createBinary(p, Uint8Array.from(data).buffer); }
      },
    });
  }
  isUsed(p) { const links = this.app.metadataCache?.resolvedLinks || {}; return Object.keys(links).some(from => links[from]?.[p] && this.docLive(from)); }
  stepHost(actor, first = "") {
    const { plugin } = this;
    let fresh = null, last = first;
    const after = op => (fresh ||= (async () => {
      const g = await this.graph(), f = resolveFacts([...this.records.values()].filter(o => o.id !== op.id), this.view());
      return { g, ...evaluate(g, { pins: f.kept, archived: f.archived }) };
    })());
    return {
      ...this.finder(), explain,
      freePlace: p => this.freePlace(p),
      isElsewhere: p => { const now = this.follow(p); return now !== p && this.exists(now); },
      take: (step, isRight) => this.take(step, isRight, { action: step.to ? "archive" : "delete", actor }),
      write: async (op, i) => {
        const own = ownRecord(op, i), sure = () => { this.assertGoing(actor); if (i.step !== "promote" && i.ref !== this.headOf(i.step, i)) throw new Changed(REASONS.changed()); };
        if (i.step === "promote") sure();
        return STEP_DO[i.step](plugin.api, i, { own, sure, isWritten: Boolean(plugin.journal?.written?.(i.kind, i.id, own)), workspace: plugin.workspaceService });
      },
      isLost: async (op, i) => {
        const { g, live: stays, dead } = await after(op), key = ik(i), n = g.nodes.get(key);
        if (stays.has(key) || !n || !isLocked(n, dead.get(key))) return !stays.has(key);
        if (n.home && this.refusal("edit", n.home.path)?.reason === "loading") throw new Halted(t("Access rules are still loading. Wait a moment and try again."));
        return false;
      },
      isFree: async (op, p) => { const { g } = await after(op), isKnown = !mayMissUses(g) && await isIndexCompleteSoon(this.app); return isKnown && g.canvasChange === this.canvases.lastChange && !this.isUsed(p) && ![...(g.usersOf.get(pathKey(p)) || [])].some(user => g.docs.get(user)?.state === "live"); },
      forget: async (op, pages) => {
        const store = taskStoreOf(this.app), recorded = this.facts().recorded.get(op.id);
        for (const { path, doc } of pages) {
          if (recorded?.has(nfc(path))) continue;
          for (const id of doc.split("+")) {
            if (store?.state === "ready") await store.documentRemoved(path, id);
            if (store?.state !== "ready" || store.isOwed(id)) throw new Halted(unsaved(path));
          }
        }
      },
      finish: async op => { if (live(op)) await this.monitor()?.finalize(op); },
      save: async op => {
        if (this.disposed && last !== await this.app.vault.adapter.read(recordAt("lifecycle", op.id, op.at))) throw new Halted(stopped());
        this.unsaved.set(op.id, op);
        await this.writeOp(op);
        this.unsaved.delete(op.id);
        last = operationText(op);
      },
    };
  }
  earlierPages(documents) {
    const { tracked } = this.facts();
    return documents.flatMap(d => (tracked.get(nfc(d.path)) || []).filter(({ op, entry }) => nfc(entry.path) === nfc(d.path) && !this.docBack(entry, op)).map(({ op }) => op));
  }
  async commitOp({ action, agent = null, dryRun = false, actor = this.actor(), first, again }) {
    chk(Boolean(this.actor()), t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."), "NOT_READY");
    if (agent !== null) agent = require("../orbit-core/collab/agent-identity").validateAgent(agent);
    this.plugin.workspaceService.assertWrite();
    const draft = (planned, id) => {
      const ks = new Set(planned.items.filter(i => !isRow(i)).map(ik)), { bySource } = this.view();
      const ofItems = this.operations().filter(o => o.state !== "rolled-back" && o.items.some(i => !isRow(i) && (ks.has(ik(i)) || ks.has(promotedKey(i, bySource)))));
      const supersedes = [...new Set([...ofItems, ...this.earlierPages(planned.documents)].map(o => o.id))].slice(0, MAX_SUPERSEDED);
      return createOperation({ id, action, actor: this.actor(), device: this.device(), at: stampFor(planned, this.operations()), ...planned, supersedes, agent });
    };
    const id = newId(), { impact } = first;
    if (dryRun) return { dryRun: true, operation: draft(first.plan, id), impact };
    const { operation, problems } = await this.withLock(() => this.withSync(async () => {
      await this.current();
      const { plan: planned } = await again();
      this.assertGoing(actor);
      const op = draft(planned, id);
      await this.writeFirst(op);
      return this.toItsEnd(id, () => perform(begin(op), this.stepHost(actor, operationText(op))));
    }, { operationId: id })).catch(e => { if (e?.isHalt && !this.disposed) this.sched(); throw e; });
    if (operation.state === "partial") warn(this.plugin, "apply-partial", null, { operation: operation.id, failed: problems.length, paths: problems.slice(0, 5).map(p => p.target) });
    if (operation.state === "rolled-back") throw new Changed(this.refusalIn(problems) || t("{files} changed in the meantime, so nothing was done. Look at it again, then repeat.", { files: this.namesOf(problems) }));
    this.tellLeft(operation, problems);
    return { dryRun: false, operation, impact };
  }
  async apply({ action, paths, choices = {}, to = "", dryRun = false, agent = null, shown = null } = {}) {
    chk(typeof dryRun === "boolean", t("dryRun is true or false."), "INVALID_ARGUMENT");
    if (to !== "" && (action !== "archive" || paths?.length !== 1 || !safePath(to, "", { excludeSpecialFolders: false }) || inStore(to) || !archivedPath(dir(to), this.app))) {
      throw refused(t("Choose one document or folder and a destination inside the archive. Nothing was changed."), "INVALID_ARGUMENT");
    }
    const ask = known => this.choose({ action, paths, choices, to }, known), first = await ask(), { g, tgt } = iGraphs.get(shown) || {};
    const confirmed = tgt ? { ...tgt, g, impact: shown } : first;
    return this.commitOp({ action, agent, dryRun, actor: confirmed.actor, first, again: async () => { const now = await ask(confirmed); this.assertShown(confirmed, now); return now; } });
  }
  async dropEmpty(d) {
    const f = this.fileAt(d), ad = this.app.vault.adapter, root = ad?.getBasePath?.();
    if (!isDir(f) || f.children.some(c => !isDir(c))) return;
    for (const c of [...f.children]) await this.dropEmpty(c.path);
    try {
      const left = root ? await fs.promises.readdir(nodePath.join(root, ...d.split("/"))) : Object.values(await ad.list(d)).flat();
      if (!left.length) await this.send(d);
    } catch {}
  }

  async resume(planned) {
    const op = this.unsaved.get(planned.id) || planned, actor = this.retries.actorOf(op.id) || op.actor, { operation, problems } = await this.withSync(async () => {
      await this.current();
      const host = this.stepHost(actor, operationText(op)), start = await (planned.state === "partial" ? byRetry : byFacts)(op, host), isMine = actor === this.actor(), { rows } = shapeOf(op);
      if (isMine && rows.size) return this.toItsEnd(op.id, () => perform(start, host));
      const why = isMine ? unrecorded(op) : t("Another account is signed in on this device now.");
      const end = abandoned(start.operation, shapeOf(op).roots.filter(({ path }) => !rows.size || !isTaken(start.operation, path)).map(({ path }) => ({ target: path, error: why })));
      await this.writeOp(end);
      this.retries.end(op.id);
      return { operation: end, problems: [{ target: op.documents[0].path, ...(isMine ? { error: new Changed(why) } : { reason: "account" }) }] };
    }, { operationId: op.id });
    const action = t(op.action), of = reason => problems.filter(p => p.reason === reason);
    if (of("account").length) this.tell(t("An interrupted {action} by @{actor} was not finished, because another account is signed in on this device now.", { action, actor }));
    else if (operation.state === "rolled-back") this.tell(this.notDone(op, problems));
    else if (of("unknown").length || of("touched").length) {
      this.tell(t("Orbit was interrupted during the {action} of {files} and cannot tell what became of it. What belongs to it is untouched. Try again in Rebuild caches and clean up finishes the {action}.", { action, files: this.namesOf([...of("unknown"), ...of("touched")]) }));
    } else this.tellLeft(operation, problems);
    return operation;
  }
  async again(op) {
    const actor = this.actor(), { operation, problems } = await this.withSync(async () => {
      await this.current();
      chk(shapeOf(op).rows.size, unrecorded(op));
      this.assertGoing(actor);
      const host = this.stepHost(actor, operationText(op)), start = await byPerson(op, host);
      this.retries.begin(op.id, actor);
      return this.toItsEnd(op.id, () => perform(start, host));
    }, { operationId: op.id });
    if (operation.state === "rolled-back") this.tell(this.notDone(op, problems)); else this.tellLeft(operation, problems);
    return operation;
  }
  namesOf(problems) { return problems.flatMap(({ target, files }) => (files?.length ? files : [target])).slice(0, 3).join(", "); }
  notDone(op, problems) {
    return this.refusalIn(problems) || t("Orbit did not finish an interrupted {action}: {files} changed after you confirmed it. Nothing was done; repeat it if you still want it.", { action: t(op.action), files: this.namesOf(problems) });
  }
  refusalIn(problems) { return problems.find(({ error }) => error?.leaves)?.error.message || ""; }
  tellLeft(op, problems) {
    const errors = this.refusalIn(problems), changed = problems.filter(({ reason }) => reason);
    if (errors) this.tell(t("Done with problems: {errors}", { errors }));
    else if (changed.length) this.tell(t("{files} changed after you confirmed the {action}, so Orbit left it as it is. The rest is done.", { action: t(op.action), files: this.namesOf(changed) }));
  }
  tell(text, ms = 0) { try { new (require("obsidian").Notice)(text, ms); } catch {} }

  async reconcile() {
    if (this.disposed || this.applying) return;
    const a = this.actor(), dev = this.device();
    if (!a) return;
    this.retries.adopt(this.operations(), dev);
    this.retries.forget(this.operations());
    for (const op of this.underWay()) {
      if (this.disposed || this.applying) return;
      if (Math.abs(Date.now() - (this.triedAt.get(op.id) || 0)) < RESUME_RETRY_MS) continue;
      if (this.syncStatus().state === "syncing") { this.settleSoon(RESUME_RETRY_MS / 4); continue; }
      this.triedAt.set(op.id, Date.now());
      try {
        const isRestore = op.action === "restore", d = await this.withLock(() => (isRestore ? this.resumeRestore(op) : this.resume(op)));
        await this.monitor()?.record({
          action: "operation.resume", target: op.id, cause: "start", summary: `Resumed ${op.action}: ${d.state}`,
          undo: isRestore ? `Archive again: ${d.documents.slice(0, 3).map(({ path }) => path).join(", ")}` : `document.restore ${op.id}`, changes: [{ operation: op.id, state: d.state }],
        });
      } catch (e) {
        warn(this.plugin, "resume-failed", e, { operation: op.id });
        this.failures.failed(op.id);
        if (!this.tm) this.sched(RESUME_RETRY_MS);
      }
    }
    await this.recognize();
    if (this.disposed) return;
    if (!this.applying) this.offerUnsure();
    this.fC = null;
    const adm = Boolean(this.plugin.isAdmin?.(a)), now = Date.now(), key = "orbit-lifecycle-reverted:" + a, rawS = lsG(this.app, key), seen = O(rawS) ? { ...rawS } : {};
    let dirty = false, next = Infinity;
    for (const op of this.operations()) {
      if (op.action === "restore" || !live(op) || this.disposed) continue;
      const { documents, pending, regained: more } = this.undoWork(op);
      if (!documents.length && !pending.length && !more) { this.waits.delete(op.id); if (seen[op.id]) { delete seen[op.id]; dirty = true; } continue; }
      const v = undoDue(op, { actor: a, admin: adm, now, firstSeen: seen[op.id] || 0 });
      if (v.firstSeen && seen[op.id] !== v.firstSeen && op.actor !== a) { seen[op.id] = v.firstSeen; dirty = true; }
      if (!v.due) { if (adm) next = Math.min(next, v.firstSeen + UNDO_TAKEOVER_MS - now); continue; }
      const what = JSON.stringify([documents.map(d => d.path), pending, more, this.plugin.journal?.revision?.()]), wait = this.waits.get(op.id);
      if (this.applying || (wait?.what === what && now < wait.at)) { next = Math.min(next, wait ? wait.at - now : FIRST_RETRY_MS); continue; }
      const isDone = await this.finishUndo(op.id, a);
      if (isDone) this.waits.delete(op.id);
      else {
        this.failures.failed(op.id);
        const delay = Math.min(LAST_RETRY_MS, 2 * (wait?.delay || FIRST_RETRY_MS / 2));
        this.waits.set(op.id, { what, delay, at: Date.now() + delay });
        next = Math.min(next, delay);
      }
    }
    this.failures.report(this.underWay(), this.waits);
    if (dirty) lsS(this.app, key, seen);
    clearTimeout(this.undoTimer);
    if (Number.isFinite(next) && !this.disposed) this.undoTimer = setTimeout(() => this.sched(0), next);
    this.notePartial();
  }
  async finishUndo(id, actor) {
    try {
      await this.withLock(() => this.withSync(async () => {
        await this.current();
        this.assertGoing(actor);
        const op = this.records.get(id);
        if (!this.mayFinish(op)) return;
        const work = this.undoWork(op), finder = this.finder(), back = [], places = new Map();
        for (const entry of work.documents) {
          const { isBack, isSure, rival, was, now } = await whereIs(op, entry, finder), file = this.fileAt(this.placeNow(entry, op));
          const isProven = isSure || shapeOf(op).below.has(nfc(entry.path)) || (!rival && this.docBack(entry, op) && !(was.id && now?.id));
          if (isBack && isProven && file) { back.push(entry); places.set(nfc(entry.path), file); } else this.judged.delete(op.id + "\0" + nfc(entry.path));
        }
        if (back.length < work.documents.length) this.bump();
        if (back.length) await this.recordUndo(op, await this.undo(op, { documents: back, places, ...await this.partOf(op, back, [...places.values()].map(file => file.path)) }));
        for (const restore of this.undoWork(op).pending) {
          const open = await this.stillOpen(id, restore);
          if (open) await this.recordUndo(op, await this.finishRestore(id, open));
        }
        if (back.length) await this.thawArchived();
        const more = this.undoWork(op).regained;
        if (more) await this.recordUndo(op, await this.giveBackItems(id, more));
      }, { operationId: id }));
      return !this.facts().pending.has(id);
    } catch (e) {
      warn(this.plugin, "undo-failed", e, { operation: id });
      return false;
    }
  }
  undoWork(op) {
    const f = this.facts(), recorded = f.recorded.get(op.id), back = new Set((f.reverted.has(op.id) ? op.documents.map(d => d.path) : f.returned.get(op.id) || []).map(nfc));
    return { documents: op.documents.filter(d => !recorded?.has(nfc(d.path)) && back.has(nfc(d.path))), pending: [...(f.pending.get(op.id)?.keys() || [])], regained: this.regainedNow().get(op.id) || null };
  }
  async recordUndo(op, restore) {
    const ps = restore.documents.map(d => d.path);
    await this.monitor()?.record({
      action: "operation.revert", target: op.id, cause: "documents-back", summary: `${ps.length} page(s) live again`,
      undo: `Archive again: ${ps.slice(0, 3).join(", ")}`, changes: [{ operation: op.id, restore: restore.id, documents: ps.slice(0, 50) }],
    });
  }
  async stillOpen(source, id) {
    const op = this.records.get(source), restore = this.records.get(id), open = this.facts().pending.get(source)?.get(id), documents = [];
    for (const d of open?.documents || []) {
      const was = evidenceFor(op, d.path), p = this.pageSince(d, restore), now = was.id ? await evidenceOf(this.app, p) : await this.onDisk(p) && {};
      if (now && sameDocument(was, { id: now.id, doc: this.recordAtPath(p) }) !== false) documents.push(d);
    }
    if (!documents.length) return null;
    const part = documents.length === open.documents.length ? op : returning(op, documents), items = part.items.filter(i => open.keys.has(ik(i))), attachments = part.attachments.filter(a => open.linked.has(a.to));
    return items.length || attachments.length ? { documents, items, attachments } : null;
  }
  async finishRestore(source, open, { isConfirmed = false } = {}) {
    const op = this.records.get(source);
    chk(this.mayFinish(op), t("Only the member who ran it or a maintainer can try it again."));
    this.plugin.workspaceService.assertWrite();
    return this.undo(op, { ...open, places: new Map(open.documents.map(d => [nfc(d.path), this.pageAt(d.to || d.path)])), isWhole: false, isConfirmed });
  }
  async readable(items) {
    await readForUndo(this.plugin.api, items);
    requireReadable(items.filter(i => i.done && STEP_UNDO[i.step] && this.held(i.kind, i.id)).length);
  }
  async returnAttachment(op, a, { actor, isConfirmed }) {
    const was = evidenceFor(op, a.path), now = await evidenceOf(this.app, a.to);
    if (!now) return { ...a, done: true };
    chk(archivedPath(a.to, this.app) && (was.words ? was.words === now.words : isConfirmed), t("{archive} is not the file that was archived there, so {path} did not come back.", { archive: a.to, path: a.path }));
    const to = await this.freePlace(a.path), { went } = await this.take({ path: a.to, to }, later => later.bytes === now.bytes, { action: "restore", actor, author: isConfirmed ? actor : op.actor });
    chk(went, REASONS.changed());
    return { ...a, path: to, done: true };
  }
  pageAt(p) { return this.fileAt(p) || { path: p }; }
  async undo(op, { documents, items, attachments, isWhole, isConfirmed = false, places: at0 = new Map(), draft = null }) {
    const { api, journal: jn } = this.plugin, actor = this.actor(), errs = [], lifted = [], moved = [], notes = [];
    const taken = (path, place1) => t("{path} is taken by another file, so what was archived from there is now {place}.", { path, place: place1 });
    await this.readable(items);
    const recorded = this.facts().recorded.get(op.id), fresh = documents.filter(d => !recorded?.has(nfc(d.path))), { roots, below } = shapeOf(op);
    const named = new Set([...(recorded || []), ...documents.map(d => nfc(d.path))]), whole = [];
    for (const r of fresh.length ? roots : []) if (!named.has(nfc(r.path)) && below.get(nfc(r.path))?.every(d => named.has(nfc(d.path))) && !await this.copyOf(r)) whole.push(r);
    const isOwn = i => id => { const w = jn?.written?.(i.kind, i.id, id); return Boolean(w) && (id === ownRecord(op, i) || (w.actor === op.actor && iso(w.at, op.at) >= 0)); };
    for (const i of items) {
      this.assertGoing(actor);
      if (i.done && STEP_UNDO[i.step]) {
        try { await STEP_UNDO[i.step](api, i, isOwn(i)); lifted.push({ ...i, choice: "restore", done: true }); }
        catch (e) { lifted.push({ ...i, choice: "restore", done: false }); errs.push({ target: ik(i), error: err(e) }); }
      } else if (!isWhole && (i.choice === "archive" || i.choice === "delete" || i.step === "promote")) lifted.push({ ...i, choice: "restore", done: true });
    }
    for (const a of attachments) {
      this.assertGoing(actor);
      try {
        const back = await this.returnAttachment(op, a, { actor, isConfirmed });
        moved.push(back);
        if (back.path !== a.path) notes.push(taken(a.path, back.path));
        else if (!this.exists(a.path)) notes.push(t("{path} is no longer in the archive, so it did not come back.", { path: a.path }));
      } catch (e) {
        if (e?.isHalt) throw e;
        moved.push({ ...a, done: false });
        errs.push({ target: a.path, error: err(e) });
      }
    }
    this.assertGoing(actor);
    const placeOf = d => { const now = at0.get(nfc(d.path))?.path; return now && now !== d.path ? now : ""; };
    if (fresh.length && op.action === "delete") await this.giveBack(op, fresh, placeOf);
    if (errs.length) warn(this.plugin, "restore-partial", null, { operation: op.id, failed: errs.length, paths: errs.slice(0, 5).map(e => e.target) });
    const completed = rows => (fresh.length ? rows : rows.filter(r => r.done)), written = completed(lifted), returned = completed(moved);
    if (!fresh.length && !written.length && !returned.length) throw new Error(errs[0]?.error || t("Only an unfinished archive, deletion or restore can be tried again."));
    const outcome = { documents: [...documents, ...whole].map(d => ({ path: d.path, to: placeOf(d), documentId: d.documentId || "" })), items: written, attachments: returned, restores: [op.id] };
    const w = withState(createOperation({
      id: draft?.id || newId(), action: "restore", actor, device: this.device(), at: draft?.at || stampFor(outcome, this.operations()), ...outcome,
    }), fresh.length && errs.length ? "partial" : "applied", fresh.length ? errs : []);
    await this.writeOp(w);
    info(this.plugin, "restored", { operation: op.id, items: written.length, attachments: returned.length, failed: errs.length });
    if (fresh.length || returned.length) await this.monitor()?.finalize(w, { parse: w.documents.map(d => d.to || d.path) });
    if (fresh.length) notes.push(...w.documents.filter(d => d.to && this.exists(d.path)).map(d => taken(d.path, d.to)));
    if (notes.length) this.tell(notes.slice(0, 3).join("\n"));
    if (!fresh.length && errs.length) throw new Error(errs[0].error);
    return w;
  }
  async giveBack(op, documents, placeOf) {
    const store = taskStoreOf(this.app);
    for (const d of documents) for (const id of (evidenceFor(op, d.path).doc || "").split("+").filter(Boolean)) {
      if (store?.state === "ready") await store.documentReturned(placeOf(d) || d.path, d.path, id);
      if (store?.state !== "ready" || store.isOwed(id)) throw new Halted(unsaved(placeOf(d) || d.path));
    }
  }

  isNow(d, op, p) { return nfc(d.path) === nfc(p) || (!d.to && nfc(this.placeNow(d, op)) === nfc(p)); }
  picked(op, p) {
    const own = op.documents.filter(d => sWithin(d.path, p) || this.isNow(d, op, p) || (d.to && (sWithin(d.to, p) || (!this.exists(d.to) && sWithin(this.archCopy(d), p)))));
    if (own.length) return own;
    for (const d of shapeOf(op).roots) for (const x of [d.path, d.to, d.to && this.archCopy(d)]) if (x && sWithin(p, x)) {
      const rest = p.slice(x.length);
      return [{ path: d.path + rest, to: d.to ? d.to + rest : "", documentId: "" }];
    }
    return [];
  }
  restorable(p) {
    if (typeof p !== "string" || !p) return false;
    const f = this.facts(), isArchived = archivedPath(p, this.app);
    return this.operations().some(o => {
      if (o.action === "restore" || !live(o) || f.reverted.has(o.id) || (isArchived && o.action !== "archive")) return false;
      const left = this.picked(o, p).filter(d => !f.recorded.get(o.id)?.has(nfc(d.path)) && isTaken(o, d.path));
      return isArchived ? left.length > 0 : left.some(d => this.isNow(d, o, p)) && this.exists(p) && this.hasMore(o, left);
    });
  }
  homeOf(p) {
    const parts = dir(p).split("/").filter(Boolean);
    for (let i = parts.length; i >= 1 && !this.exists(dir(p)); i--) {
      const pre = parts.slice(0, i).join("/"), mv = this.follow(pre);
      if (mv && mv !== pre && this.exists(mv) && !archivedPath(mv, this.app)) return [mv, ...parts.slice(i), base(p)].join("/");
    }
    return p;
  }
  async stepsBack(op, picked, finder = this.finder()) {
    const files = [], back = [], missing = [], folders = [], chosen = new Set(picked.map(d => nfc(d.path))), { rows, below } = shapeOf(op);
    const whyOf = ({ was, now, isSure, isKnown, rival }) => (isSure ? "" : isKnown && rival ? "several" : was.id && now.id ? "other" : was.words ? "changed" : "unrecorded");
    const pending = outermost(picked);
    for (const entry of pending) {
      const found = await whereIs(op, entry, finder), { now, path } = found, home = this.homeOf(entry.path);
      const pages = below.get(nfc(entry.path));
      if (pages && !found.isSure) {
        const archived = found.isArchived && now?.holds ? now.files : null;
        for (const page of pages) {
          const at = nfc(page.path);
          if (chosen.has(at) && !archived?.has(nfc(path) + at.slice(nfc(entry.path).length))) pending.push(page);
        }
        if (!archived) continue;
      }
      if (!found.isArchived) { if (found.isBack) back.push({ entry, path, now, why: whyOf(found) }); else missing.push(entry); continue; }
      if (now.holds) this.assertIndexed([...now.files.keys()], walk(this.fileAt(path), hiddenPath));
      if (!now.holds || (found.isSure && !await this.onDisk(home))) { files.push({ entry, from: path, home, now, why: whyOf(found) }); continue; }
      folders.push({ entry, path, home, now });
      for (const [at0, file] of now.files) {
        const rest = at0.slice(nfc(path).length), inside = { path: entry.path + rest, to: "" }, was = evidenceFor(op, inside.path), isKnown = !rows.size || rows.has(nfc(inside.path));
        files.push({ entry: inside, from: path + rest, home: home + rest, now: file, folder: path, why: isKnown ? whyOf({ was, now: file, isSure: isSame(was, file) }) : "added" });
      }
    }
    for (const { from, home, now } of files) this.assertMay("restore", [from, ...(now.holds ? now.files.keys() : [])], p => home + nfc(p).slice(nfc(from).length));
    return { op, files, back, missing, folders };
  }
  async restorePlan({ path, operation }) {
    const { recorded, reverted } = this.facts(), parts = [], finder = this.finder();
    for (const op of this.operations()) {
      if (op.action === "restore" || !live(op) || reverted.has(op.id) || (operation && op.id !== operation)) continue;
      const picked = (operation ? op.documents : this.picked(op, path)).filter(d => !recorded.get(op.id)?.has(nfc(d.path)) && isTaken(op, d.path));
      if (picked.length) parts.push(await this.stepsBack(op, picked, finder));
    }
    chk(parts.length > 0, t("No archive or deletion of {path} can be restored.", { path: operation || path }), "NOT_FOUND");
    return operation ? parts : this.onePerPage(parts);
  }
  onePerPage(parts) {
    const last = new Map(), isSeveral = ({ why }) => why === "several", hasRows = ({ files, back, missing, folders }) => [files, back, missing, folders].some(rows => rows.length);
    for (const { op, back } of parts) for (const { path, entry } of back.filter(isSeveral)) if (!last.has(path) || this.hasMore(op, [entry])) last.set(path, op);
    return parts.map(part => ({ ...part, back: part.back.filter(row => !isSeveral(row) || last.get(row.path) === part.op) })).filter(hasRows);
  }
  whyNot({ from, path = from, why }, op) {
    if (why === "other" || why === "added") return t("{path} is another document than the one that was archived there. Move it somewhere else first, then restore.", { path });
    if (why === "several") return t("{path} holds the words of more than one page that went from there, so Orbit cannot tell which one it is. Restore it from its menu.", { path });
    if (why === "changed") return t("{path} changed since, so Orbit cannot tell whether it is the same page or another document. Look at it, then restore it from its menu.", { path });
    return t("An earlier Orbit recorded this {action} without what the files held, so Orbit cannot tell whether {path} is the same page or another document. Look at it, then restore it from its menu.", { action: t(op.action), path });
  }
  notHere(paths) { return t("Restore {paths} from the trash or from Git first; Orbit then brings back what was archived with it.", { paths: paths.slice(0, 3).join(", ") }); }
  documentsAt(op, rows) { return op.documents.filter(d => rows.some(({ entry }) => sWithin(nfc(d.path), nfc(entry.path)))); }
  async described(parts, isAllowed) {
    const items = new Map(), attachments = [], settings = [], moves = new Map(), rows = parts.flatMap(({ op, files, back }) => [...files, ...back].map(row => ({ ...row, op }))), missing = parts.flatMap(part => part.missing.map(d => d.path));
    if (!rows.some(isAllowed)) throw refused(rows.length ? this.whyNot(rows[0], rows[0].op) : this.notHere(missing), "CONFLICT");
    for (const { op } of parts) {
      const taken = rows.filter(row => row.op === op && isAllowed(row)), part = await this.partOf(op, this.documentsAt(op, taken), taken.flatMap(row => [row.from, row.home]));
      for (const i of part.items) if (i.choice === "archive" || i.choice === "delete") items.set(ik(i), i);
      attachments.push(...part.attachments);
      if (op.action === "delete") settings.push(...this.documentsAt(op, taken).filter(d => evidenceFor(op, d.path).doc).map(d => d.path));
      for (const { entry, from, home, now, why } of taken) if (from && !moves.has(from)) moves.set(from, { from, to: await this.freePlace(home), op: op.id, path: entry.path, pages: now.holds ? [...now.files.keys()].filter(isPage).length : 1, ...(why ? { why } : {}) });
    }
    const going = new Set(rows.filter(isAllowed).flatMap(({ entry, from, home, path }) => [entry.path, from, home, path]).filter(Boolean).map(nfc));
    await this.thawArchived();
    for (const part of this.regained(p => going.has(nfc(p)) || Boolean(parentIn(going, p))).values()) for (const i of part.items) items.set(ik(i), i);
    const unsure = rows.filter(row => row.why).map(row => ({ path: row.from || row.path, why: row.why, reason: this.whyNot(row, row.op) }));
    const here = [...new Set(rows.filter(row => !row.from && isAllowed(row)).flatMap(({ path, now }) => (now.holds ? [...now.files.keys()].filter(isPage) : [path])))];
    return { dryRun: true, operations: parts.map(({ op }) => op.id), moves: [...moves.values()], here, missing, unsure, settings: [...new Set(settings)], items: [...items.values()], attachments };
  }
  async restoreOffer({ path = "", operation = "" } = {}) {
    await this.ensureLoaded();
    const parts = await this.restorePlan({ path, operation }), isOffered = ({ why }) => why !== "other" && why !== "added", offer = await this.described(parts, isOffered);
    restoreOffers.set(offer, new Map(parts.flatMap(part => [...part.files, ...part.back]).filter(isOffered).map(row => [row.from || row.path, row.now.bytes])));
    return offer;
  }
  async restore({ path = "", operation = "", dryRun = false, accept = [], shown = null } = {}) {
    chk(Array.isArray(accept) && accept.every(p => typeof p === "string"), t("accept is a list of vault paths."), "INVALID_ARGUMENT");
    await this.ensureLoaded();
    chk(Boolean(this.actor()), t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."), "NOT_READY");
    const offered = restoreOffers.get(shown), isAllowed = ({ from, path: here, why, now }) => !why || (why !== "other" && (accept.includes(from || here) || offered?.get(from || here) === now.bytes));
    if (dryRun) return this.described(await this.restorePlan({ path, operation }), isAllowed);
    const { operations, left } = await this.restoreParts(() => this.restorePlan({ path, operation }), isAllowed);
    if (!operations.length) throw refused(left[0]?.reason || t("No archive or deletion of {path} can be restored.", { path: operation || path }), "CONFLICT");
    return { dryRun: false, operations, left };
  }
  async restoreParts(planNow, isAllowed) {
    const actor = this.actor(), run = { isAllowed, actor, places: new Map(), left: [] }, result = await this.withLock(() => this.withSync(async () => {
      this.assertGoing(actor);
      await this.current();
      const parts = await planNow(), operations = [];
      this.plugin.workspaceService.assertWrite();
      for (const part of parts) {
        const id = newId(), undone = await this.withSync(() => this.toItsEnd(id, () => this.bringBack(part, run, { id })), { operationId: id });
        if (undone) operations.push(undone);
      }
      const left = run.left.filter(row => !run.places.has(row.path));
      return { operations: operations.length ? [...operations, ...await this.giveBackShared(operations)] : [], left };
    })).catch(e => { if (e?.isHalt && !this.disposed) this.sched(); throw e; });
    await this.reconcile().catch(error => warn(this.plugin, "reconcile-failed", error));
    return result;
  }
  tellRestored(name, { operations, left }) {
    const errors = new Set([...operations.flatMap(o => o.errors.map(e => t(e.error))), ...left.map(row => t(row.reason))]), actors = this.retryActors(operations);
    if (!errors.size) { this.tell(t("Restored {name} with what went with it.", { name }), BRIEF_MS); return; }
    const lines = [t("Restored {name}, but Orbit could not bring everything back: {errors}", { name, errors: [...errors].slice(0, 3).join("; ") })];
    if (actors.length) lines.push(t("Orbit on the devices of {people} will try again after syncing. A maintainer’s device can take over after a day.", { people: actors.map(a => "@" + a).join(t(", ")) }));
    this.tell(lines.join("\n"));
  }
  removalsOf({ path, was }) {
    const { recorded, reverted } = this.facts(), names = new Set([path, was, ...safe(() => this.plugin.moves.history(path), []).map(({ from }) => from)].map(nfc));
    const isOpen = (op, d) => names.has(nfc(d.path)) && !recorded.get(op.id)?.has(nfc(d.path)) && isTaken(op, d.path);
    return this.operations().filter(op => op.action !== "restore" && live(op) && !reverted.has(op.id))
      .map(op => ({ op, documents: op.documents.filter(d => isOpen(op, d)) })).filter(({ documents }) => documents.length);
  }
  async keptParts(page) {
    const file = this.fileAt(page.path), now = await evidenceOf(this.app, page.path), parts = [];
    for (const { op, documents } of now ? this.removalsOf(page) : []) {
      const entry = documents.find(d => this.plugin.moves.wasLastPage(d.path, { since: Date.parse(op.at) }, page));
      if (!entry) continue;
      if (!await this.copyOf(entry)) this.judged.set(op.id + "\0" + nfc(entry.path), { file, isBack: true });
      const was = evidenceFor(op, entry.path);
      parts.push({ op, files: [], back: [{ entry, path: file.path, now, why: was.id && now.id && was.id !== now.id ? "other" : "" }], missing: [], folders: [] });
    }
    this.bump();
    return parts;
  }
  async keepPage({ path, was = path, commit = "" }) {
    const page = { path, was, commit };
    try {
      await this.load();
      const [first] = this.docLive(path) ? this.removalsOf(page) : [];
      if (!first) return;
      while (this.applying) await this.applying.catch(() => {});
      const { operations, left } = await this.restoreParts(() => this.keptParts(page), ({ why }) => !why);
      if (operations.some(o => o.items.length || o.attachments.length || o.errors.length) || left.length) this.tellRestored(base(path), { operations, left });
      else if (!operations.length && this.hasMore(first.op, first.documents)) this.tell(this.whyNot({ path, why: "changed" }, first.op));
    } catch (error) {
      warn(this.plugin, "keep-page-failed", error, { path });
      this.tell(t("{name} stays, but Orbit could not bring back what went with it: {error} Choose Restore with what went with it… in its menu to try again.", { name: base(path), error: err(error) }));
    }
  }
  async bringBack({ op, files, back, missing, folders }, run, { id, at: at0 = "" }) {
    const { isAllowed, actor, places, left } = run, here = back.filter(isAllowed).map(row => ({ ...row, file: this.pageAt(row.path) })), allowed = files.filter(isAllowed), skip = (path, reason) => { left.push({ path, reason }); };
    await this.readable((await this.partOf(op, this.documentsAt(op, [...allowed, ...here]), allowed.flatMap(step => [step.from, step.home]))).items);
    for (const row of [...files, ...back]) if (!isAllowed(row)) skip(row.from || row.path, this.whyNot(row, op));
    for (const { path } of missing) skip(path, this.notHere([path]));
    if (!here.length && !allowed.length) return null;
    const steps = [], draft = { id, at: at0 || stampFor({ documents: [...here, ...allowed].map(row => row.entry), restores: [op.id] }, this.operations()), actor, device: this.device(), source: op.id };
    for (const step of allowed) steps.push({ ...step, goal: places.get(step.from) || await this.freePlace(step.home) });
    const plannedNow = () => plannedReturn(draft, [...here.map(row => ({ ...row, goal: row.file.path })), ...steps]);
    await (at0 ? this.writeOp(plannedNow()) : this.writeFirst(plannedNow()));
    for (const step of steps) try {
      if (!places.has(step.from)) {
        const goal = await this.freePlace(step.home);
        if (goal !== step.goal) { step.goal = goal; await this.writeOp(plannedNow()); }
        const { went } = await this.take({ path: step.from, to: goal }, now => now.bytes === step.now.bytes, { action: "restore", actor });
        if (!went) { skip(step.from, REASONS.changed()); continue; }
        places.set(step.from, goal);
      }
      here.push({ ...step, file: this.pageAt(places.get(step.from)) });
    } catch (e) { if (e?.isHalt || this.disposed) throw e; skip(step.from, err(e)); }
    const stays = [];
    for (const row of here) if ((await evidenceOf(this.app, row.file.path))?.words === row.now.words) stays.push(row); else skip(row.file.path, REASONS.changed());
    const named = new Set([...(this.facts().recorded.get(op.id) || []), ...stays.map(row => nfc(row.entry.path))]);
    for (const folder of folders) {
      await this.dropEmpty(folder.path);
      const pages = shapeOf(op).below.get(nfc(folder.entry.path)) || [];
      if (pages.every(d => named.has(nfc(d.path))) && stays.filter(row => row.folder === folder.path).length === folder.now.files.size) stays.unshift({ entry: folder.entry, file: this.pageAt(folder.home) });
    }
    const documents = this.documentsAt(op, stays), pages = new Map();
    for (const { entry, file } of stays) for (const d of documents) if (sWithin(nfc(d.path), nfc(entry.path))) pages.set(nfc(d.path), this.pageAt(file.path + nfc(d.path).slice(nfc(entry.path).length)));
    if (!documents.length) { await this.writeOp(withoutEffect(this.records.get(id))); return null; }
    return this.undo(op, { documents, places: pages, isConfirmed: true, draft, ...await this.partOf(op, documents, stays.flatMap(row => [row.from, row.file.path])) });
  }
  async resumeRestore(planned) {
    const run = { isAllowed: row => !row.why || isStillConfirmed(planned, row), actor: planned.actor, places: new Map(), left: [] }, isMine = planned.actor === this.actor(), other = t("Another account is signed in on this device now.");
    const end = await this.withSync(() => this.toItsEnd(planned.id, async () => {
      await this.current();
      const op = this.records.get(planned.restores[0]), recorded = this.facts().recorded.get(op?.id), open = op ? planned.documents.filter(d => !recorded?.has(nfc(d.path))) : [];
      for (const d of open) {
        const file = this.fileAt(d.to || d.path);
        if (file && isMovedBack(planned, d, await evidenceOf(this.app, file.path))) this.judged.set(op.id + "\0" + nfc(d.path), { file, isBack: true });
      }
      this.bump();
      if (!isMine) {
        const documents = open.filter(d => this.docBack(d, op)), { items, attachments } = documents.length ? await this.partOf(op, documents) : {};
        return this.writeOp(leftForOthers(planned, { documents, items: A(items).filter(i => i.done && STEP_UNDO[i.step]), attachments: A(attachments) }, other));
      }
      const picked = open.flatMap(d => this.picked(op, d.path)).filter(d => !recorded?.has(nfc(d.path)) && isTaken(op, d.path)), part = picked.length ? await this.stepsBack(op, picked) : null;
      return (part && await this.bringBack(part, run, planned)) || this.writeOp(withoutEffect(planned));
    }), { operationId: planned.id });
    if (!isMine) this.tell(t("An interrupted {action} by @{actor} was not finished, because another account is signed in on this device now.", { action: t(planned.action), actor: planned.actor }));
    else if (run.left.length) this.tell(t("Orbit went on with an interrupted restore, but not everything came back: {errors}", { errors: [...new Set(run.left.map(row => row.reason))].slice(0, 3).join("; ") }));
    return end;
  }

  linkState(linktext, src = "") {
    const tgt = T(linktext).split("#")[0].split("|")[0].trim();
    if (!tgt) return "live";
    const key = `${tgt}\0${src}`;
    if (this.lC.has(key)) return this.lC.get(key);
    let st0 = "live";
    try {
      const f = this.app.metadataCache?.getFirstLinkpathDest?.(tgt, src) || null;
      if (f) st0 = archivedPath(f.path, this.app) && !archivedPath(src, this.app) ? "archived" : "live";
      else {
        if (!this.tIdx) {
          const idx = new Map(), put = (p, state) => { const k = norm(stem(p)); if (k) push(idx, k, { path: p, state }); };
          for (const [p, t0] of this.facts().tombstones) put(p, t0.action === "delete" ? "deleted" : "archived");
          for (const p of safe(() => this.plugin.lifecycle?.deletedPaths?.(), [])) if (!this.exists(p)) put(p, "deleted");
          this.tIdx = idx;
        }
        const w = norm(tgt.replace(/\.md$/i, ""));
        const cs = (this.tIdx.get(norm(stem(tgt))) || []).filter(e => {
          if (!tgt.includes("/")) return true;
          const s = norm(e.path.replace(/\.md$/i, ""));
          return s === w || s.endsWith("/" + w);
        });
        const ss = new Set(cs.map(e => e.state));
        st0 = ss.size === 1 ? [...ss][0] : ss.has("deleted") ? "deleted" : "live";
      }
    } catch {}
    if (this.lC.size >= 5000) this.lC.delete(this.lC.keys().next().value);
    this.lC.set(key, st0);
    return st0;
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
      const locked = isLocked(n, f.reason), choice = locked || (exp.get(f.key) === "keep" && n.may.keep) ? "keep" : "archive";
      const cat = f.reason === "chain" ? "chain" : n.category;
      counts[cat] ||= { items: 0, keep: 0, archive: 0, delete: 0 };
      counts[cat].items++;
      counts[cat][choice]++;
      items.push({
        key: f.key, kind: n.kind, id: n.id, category: cat, reason: f.reason, of: "", before: 0, after: 0, via: [],
        documents: [...new Set(docs)], choice, kept: choice === "keep", fixed: locked, locked, incharge: locked ? n.incharge || n.owner : "",
        ...meta(n), may: { ...n.may, delete: false }, dependents: {}, detailStep: n.detail?.step || "",
      });
    }
    const documents = [...gone].map(p => {
      if (!this.exists(p)) return { path: p, to: "", state: "deleted" };
      const f0 = safe(() => this.plugin.moves?.history?.(p)?.[0]?.from, ""), o = f0 && !archivedPath(f0, this.app) ? f0 : p;
      return { path: o, to: o === p ? "" : p, state: "archived" };
    });
    const out = {
      action: "archive", mode: "settle", affected: items.length > 0 || documents.length > 0, documents, counts, items,
      followers: [], shared: [], attachments: { collected: [], shared: [] }, links: [], roots: [],
    };
    iGraphs.set(out, { g, found, mode: "settle", actor: this.actor() });
    return out;
  }
  async settleImpact(ch = {}) {
    await this.ensureLoaded();
    const g = await this.graph(), f = this.facts();
    return this._settleFrom(g, ch, scan(g, { facts: { kept: f.kept, archived: f.archived } }));
  }
  async settle({ choices = {}, dryRun = true, agent = null, shown = null } = {}) {
    chk(typeof dryRun === "boolean", t("dryRun is true or false."), "INVALID_ARGUMENT");
    const impact = shown || await this.settleImpact(choices), named = this.chMap(choices);
    if (dryRun || (!impact.items.length && !impact.documents.length)) return { dryRun, impact, operation: null };
    const isSeen = shown || !named.size ? new Set(impact.items.map(i => i.key)) : new Set(named.keys()), at0 = new Set(impact.documents.map(d => nfc(d.path)));
    return this.commitOp({
      action: "archive", agent, actor: iGraphs.get(impact)?.actor, first: { impact },
      again: async () => {
        const now = await this.settleImpact(choices), items = now.items.filter(i => isSeen.has(i.key)), pagesOf = list => new Set(list.flatMap(i => i.documents).map(nfc)), used = pagesOf(items), all = pagesOf(now.items);
        const names = (set, d) => [d.path, d.to].some(p => p && set.has(nfc(p))), documents = now.documents.filter(d => at0.has(nfc(d.path)) && (names(used, d) || !names(all, d))).slice(0, 5000);
        chk(documents.length, t("There is nothing left to settle. Look again."), "CONFLICT");
        const roots = [];
        for (const { path, to } of documents) roots.push({ path, to: to || "", evidence: (to && await evidenceOf(this.app, to)) || {}, isGone: true });
        return { plan: planOf({ roots, items: items.map(i => this.opItem(i)), belongs: new Map(items.map(i => [i.key, documents.filter(d => i.documents.some(p => [d.path, d.to].includes(p))).map(d => d.path)])), newId }) };
      },
    });
  }

  async forkAtHome(op, path, copy, graph) {
    const [here, there] = await Promise.all([evidenceOf(this.app, path), evidenceOf(this.app, copy)]);
    if (!here || !there || here.holds || there.holds) return false;
    const was = evidenceFor(op, path), same = sameDocument(was, { id: here.id, doc: this.recordAtPath(path) });
    if (same === false || ((was.words || was.id) && !isSame(was, there))) return false;
    if (same) return true;
    const survived = await this.plugin.lifecycle?.survivedArchive?.(path, copy);
    if (survived != null) return survived;
    return (was.words !== BLANK && isSame(was, here)) || op.items.some(i => i.done && i.kind === "task" && i.choice === "archive" && graph.nodes.get(ik(i))?.home?.key === pathKey(path));
  }
  async scan() {
    await this.ensureLoaded();
    const g = await this.graph(), f = this.facts(), ops = this.operations(), fs0 = scan(g, { facts: { kept: f.kept, archived: f.archived } }), now = Date.now();
    for (const o of ops) {
      if (o.state === "planned" && now - Date.parse(o.at) > 7 * DAY) fs0.push({ type: "stale-operation", operation: o.id, device: o.device, at: o.at, written: "derived" });
      if (unfinished(o, f)) fs0.push({ type: "partial-operation", operation: o.id, device: o.device, at: o.at, errors: o.errors.length, written: "person" });
    }
    for (const [p, reason] of this.problems) fs0.push({ type: "unreadable-operation", path: p, reason, written: "derived" });
    const mvs = this.plugin.moves;
    if (typeof mvs?.departures === "function") {
      const rd = async p => { try { const fl = this.fileAt(p); return fl ? (await this.app.vault.cachedRead(fl)).replace(/\r\n/g, "\n").trim() : null; } catch { return null; } };
      let reads = 0;
      for (const o of ops) if (o.action === "archive" && !f.reverted.has(o.id) && live(o)) for (const d of o.documents) {
        if (reads >= 200 || !isTaken(o, d.path) || f.recorded.get(o.id)?.has(nfc(d.path))) continue;
        const cp = this.archCopy(d);
        if (!cp) continue;
        if (this.exists(d.path)) {
          if (!isPage(d.path) || !this.docLive(d.path)) continue;
          reads += 2;
          try {
            if (await this.forkAtHome(o, d.path, cp, g)) fs0.push({ type: "forked", operation: o.id, path: d.path, copy: cp, live: d.path, written: "person" });
          } catch (error) { warn(this.plugin, "fork-check-failed", error, { operation: o.id, path: d.path }); }
          continue;
        }
        for (const mv of safe(() => mvs.departures(d.path), [])) {
          const lv = typeof mv?.target === "string" ? this.fileAt(mv.target)?.path || "" : "";
          if (!lv || lv === cp || !this.docLive(lv)) continue;
          reads += 2;
          const [a, b] = await Promise.all([rd(cp), rd(lv)]);
          if (a !== null && a === b) fs0.push({ type: "forked", operation: o.id, path: d.path, copy: cp, live: lv, written: "person" });
        }
      }
    }
    const held = safe(() => this.plugin.journal?.held?.()?.records?.length, 0);
    if (held) fs0.push({ type: "held-records", count: held, written: "derived" });
    const out = asUnused(fs0, resolveTop(rootNames(this.app), "attachments"), await this.registries()), counts = {};
    out.forEach(x => { counts[x.type] = (counts[x.type] || 0) + 1; });
    info(this.plugin, "scan", { counts, paths: out.filter(f => f.path).slice(0, 5).map(f => f.path) });
    return {
      at: new Date(now).toISOString(), counts,
      findings: out.map(x => {
        const n = x.key ? g.nodes.get(x.key) : null;
        return n ? { ...x, title: n.title, owner: n.owner, source: n.home?.path || "", ...(n.detail?.packed === true ? { packed: true } : {}) } : x;
      }),
    };
  }

  async registries() { try { return A((await this.monitorValue?.declarations())?.registries); } catch { return []; } }

  async collect({ dryRun = true, report = null } = {}) {
    chk(typeof dryRun === "boolean", t("lifecycle.collect takes dryRun (true or false)."), "INVALID_ARGUMENT");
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
      for (const folder of await directories(ad, r)) for (const p of (await ad.list(folder)).files) {
        if (temporaryPath(p) && Date.now() - ((await ad.stat(p))?.mtime || 0) > DAY) tmp.push(p);
      }
    } catch (error) { warn(this.plugin, "collect-list-failed", error); }
    const pl = { positions: disp.map(f => f.id), temporary: tmp, kept: rep.findings.length - disp.length, ...(hold && disp.length ? { positionsKept: "Held records block position cleanup." } : {}) };
    if (dryRun) {
      info(this.plugin, "collect", { dryRun, positions: pl.positions.length, temporary: tmp.length, paths: tmp.slice(0, 5) });
      return { dryRun: true, ...pl, findings: rep.counts };
    }
    let positions = 0, removed = 0;
    if (pl.positions.length && !hold && typeof ws?.setBoardLayout === "function") try {
      const r = await ws.setBoardLayout({ nodes: [] }), want = new Set(pl.positions);
      positions = Number.isInteger(r?.removed) ? r.removed
        : typeof ws.boardLayout === "function" ? Math.max(0, pl.positions.length - ((await ws.boardLayout())?.nodes || []).filter(n => n?.id && want.has(n.id)).length)
        : r?.changed ? pl.positions.length : 0;
    } catch (error) { warn(this.plugin, "collect-positions-failed", error, { count: pl.positions.length }); }
    for (const f of tmp) try { await this.app.vault.adapter.remove(f); removed++; } catch (error) { warn(this.plugin, "collect-file-failed", error, { path: f }); }
    info(this.plugin, "collect", { dryRun, positions, temporary: removed, paths: tmp.slice(0, 5) });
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
    if (Date.now() - (Number(lsG(this.app, k, 0)) || 0) < DAY) return null;
    lsS(this.app, k, String(Date.now()));
    const rep = await this.scan();
    info(this.plugin, "summary", { counts: rep.counts });
    return { summary: { at: rep.at, counts: rep.counts }, collected: await this.collect({ dryRun: false, report: rep }) };
  }

  async everyFile(p) {
    const f = this.fileAt(p);
    return isDir(f) ? [...new Set([p, ...walk(f, hiddenPath), ...await filesBelow(this.app, p).catch(() => [])])] : [p];
  }
  async applyQuiet({ action, paths, to }, impact) {
    const choices = Object.fromEntries(impact.attachments.collected.map(e => ["attachment:" + e.key, "keep"]));
    const { operation } = await this.apply({ action, paths, choices, shown: impact, to });
    chk(!paths.some(p => this.exists(p)), operation.errors.map(e => `${e.target}: ${e.error}`).join("; "));
    return true;
  }
  async intercept(action, files, { to = "", quiet = false, onTrash = null } = {}) {
    const ps = files.map(f => f?.path).filter(p => typeof p === "string" && p && !hiddenPath(p) && !inStore(p));
    if (this.disposed || !ps.length) return "native";
    const refuse = error => { if (quiet) return { failed: error }; this.tell(err(error)); return "cancelled"; };
    try {
      if (action === "delete" && (await this.plugin.places?.among(ps))?.length === ps.length) return "native";
      await this.plugin.places?.assertNone(ps);
      for (const p of ps) this.assertMay(action, await this.everyFile(p), to ? x => to + x.slice(p.length) : null);
    } catch (error) { return refuse(error); }
    if (!this.actor() || ps.every(p => archivedPath(p, this.app)) || this.plugin.storeMoving || this.applying) return "native";
    if (typeof this.plugin.startup?.reached === "function" && !this.plugin.startup.reached("identity:workspace")) return "native";
    let impact;
    try { impact = await this.impact({ action, paths: ps }); } catch (error) {
      warn(this.plugin, "impact-failed", error, { action, paths: ps.slice(0, 5) });
      return error?.code ? refuse(error) : "native";
    }
    if (!impact.affected) {
      const { g, tgt } = iGraphs.get(impact);
      if (action !== "delete" || !tgt.files.some(path => this.recordAtPath(path))) return "native";
      if (!quiet) {
        const gone = [], isGone = at0 => gone.some(p => sWithin(at0, nfc(p)));
        onTrash?.(async path => {
          if (isGone(nfc(path))) return true;
          const holder = [...tgt.seen].find(([p]) => sWithin(path, p))?.[1], files = [...holder?.files || []].filter(([at0]) => sWithin(at0, nfc(path)) && !isGone(at0));
          const shown = { ...impact }, seen = new Map([[path, { files: new Map(files) }]]);
          for (const a of impact.attachments.collected) if (a.users.some(p => sWithin(p, path))) seen.set(a.path, tgt.seen.get(a.path));
          iGraphs.set(shown, { g, tgt: { ...tgt, seen } });
          try { const isDone = await this.applyQuiet({ action, paths: [path] }, shown); gone.push(path); return isDone; }
          catch (error) { this.tell(err(error)); throw error; }
        });
        return "native";
      }
    }
    if (quiet) {
      try { await this.applyQuiet({ action, paths: ps, to }, impact); return "applied"; }
      catch (error) { warn(this.plugin, "quiet-failed", error, { action, paths: ps.slice(0, 5) }); return { failed: error }; }
    }
    const choices = await require("./lifecycle-dialog").openImpactDialog(this, { action, paths: ps, impact, to });
    if (!choices) return "cancelled";
    try {
      const res = await this.apply({ action, paths: ps, choices, to, shown: impact });
      if (res.operation?.state === "partial") {
        const errors = res.operation.errors.slice(0, 3).map(e => `${e.target}: ${e.error}`).join("; ");
        this.tell(t("Done with problems: {errors}. Open Rebuild caches and clean up to try again.", { errors }));
      }
      return "applied";
    } catch (e) { warn(this.plugin, "apply-failed", e, { action, paths: ps.slice(0, 5) }); this.tell(err(e)); return "cancelled"; }
  }
  dispose() {
    this.disposed = true;
    for (const timer of [this.tm, this.aTm, this.undoTimer, this.lookTm]) clearTimeout(timer);
    this.monitorValue?.dispose();
    this.refs.splice(0).forEach(r => this.app?.vault?.offref?.(r));
    for (const r of [this.lRef, this.sRef]) if (r) this.app?.workspace?.offref?.(r);
    this.failures.attempts.clear();
    for (const m of [this.records, this.files, this.problems, this.stamps, this.lC, this.judged, this.departed, this.waits, this.triedAt, this.unsaved, this.refusedOps]) m.clear();
  }
}

module.exports = {
  LifecycleService, LifecycleMonitor, KEYS, UNDO_TAKEOVER_MS, AWAY_MS,
  validOperation, operationText, parseOperation, createOperation, withState, resolveFacts, pendingOn, undoDue,
  createAction, actionLine, actionFile, electDevice, buildRank, compareRank, digestOf, lastStamp,
  parseDeclarations, serialize, planRegistry, countedNote, noteTargets, codePointCompare, compareParts,
  movesOfOperations, removalsOfOperations, forwarder, expiredBatches, resolveFrom, maskBackticks,
  _: { ..._, statK },
};
