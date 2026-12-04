"use strict";

const { place, inStore } = require("./store-layout");
const { teamConfigPath, rootNames, resolveTop } = require("./vault-paths");
const { newId } = require("../orbit-core/runtime/ids");
const { t } = require("../orbit-core/runtime/i18n");
const registries = require("./lifecycle-registries");
const actions = require("./lifecycle-actions");

const FIRST_PASS_MS = 30000;
const EVENT_PASS_MS = 15000;
const PULL_PASS_MS = 5000;
const TRACE_EVERY_MS = 21600000;
const TICK_MS = 600000;
const IDLE_MS = 5000;
const IDLE_RETRY_MS = 5000;
const DIGEST_EVERY_MS = 86400000;
const RESTORE_PARSE_MS = 604800000;
const PARSE_MAX = 200;
const HEALTH_SAMPLE = 20;
const LOG_LIMIT = 100;
const LOG_MAX = 500;
const DIGEST_DAYS = 7;
const AWAY_MS = 172800000;
const PRESENCE_EVERY_MS = 600000;
const SELF_WRITE_MS = 5000;
const RETRY_MS = 15000;
const RETRY_MAX_MS = 120000;
const BULK_PULL = 50;
const PERSON_TYPES = Object.freeze(["leak", "partial-operation", "forked", "orphan-attachment", "unreadable-operation", "registry-missing", "registry-changed", "registry-unregistered", "registry-unreadable", "expired-batch", "cycle", "dangling-record"]);
const ACTION_TEXT = Object.freeze({
  leak: "Settle what nothing keeps: lifecycle.settle, or Rebuild caches and clean up.",
  "partial-operation": "Try the operation again: lifecycle.retry, or Rebuild caches and clean up.",
  forked: "Delete the archived copy that a renamed page left behind, or restore it.",
  "orphan-attachment": "Archive or delete the attachments that no page uses.",
  "unreadable-operation": "Repair or remove the unreadable lifecycle records.",
  "registry-missing": "Bring the files back or remove their rows from the registry.",
  "registry-changed": "Keep each changed original as a new file.",
  "registry-unregistered": "Sort the new attachments and register them.",
  "registry-unreadable": "Repair the registry file so that it reads as JSON.",
  "expired-batch": "Remove the archive batches past their retention in one commit.",
  cycle: "Break the cycle of linked tasks or decisions.",
  "dangling-record": "Remove the links to records that no longer exist.",
});

const text = value => typeof value === "string" ? value : "";
const lower = value => String(value).toLowerCase();
const messageOf = error => String(error?.message || error || "Error");
const nameOf = path => text(path).split("/").at(-1) || "";
const hiddenNote = path => text(path).split("/").some(part => part.startsWith("."));

function buildRank(build) {
  const [version = "", label = ""] = text(build).split("+");
  const parts = version.split(".").map(part => Number.parseInt(part, 10) || 0);
  const match = /^(\d{4})\.(\d{2})\.(\d{2})(?:-dev\.(\d+))?/.exec(label);
  const day = match ? Number(match[1] + match[2] + match[3]) : 0;
  const dev = match ? (match[4] === undefined ? Number.MAX_SAFE_INTEGER : Number(match[4])) : 0;
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0, day, dev];
}

function compareRank(a, b) {
  for (let index = 0; index < Math.max(a.length, b.length); index++) if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) - (b[index] || 0);
  return 0;
}

function lastSeenOf(record, seen) {
  const at = Date.parse(record?.at || "");
  return Math.max(Number.isFinite(at) ? at : 0, Number(seen?.get?.(record?.device)) || 0);
}

function electDevice(records, { admins = [], device = "", build = "", seen = new Map(), now = Date.now(), awayMs = AWAY_MS } = {}) {
  const wanted = new Set(admins);
  const candidates = new Map();
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || !wanted.has(record.login) || typeof record.device !== "string" || !record.device) continue;
    candidates.set(record.device, { rank: buildRank(record.build), seen: lastSeenOf(record, seen) });
  }
  if (device && !candidates.has(device)) candidates.set(device, { rank: buildRank(build), seen: Number(seen?.get?.(device)) || 0 });
  const all = [...candidates];
  const present = all.filter(([, entry]) => now - entry.seen <= awayMs);
  const pool = present.length ? present : all;
  const ranked = pool.sort((a, b) => compareRank(b[1].rank, a[1].rank) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { device: ranked[0]?.[0] || "", candidates: all.length, present: present.length, away: all.filter(([, entry]) => now - entry.seen > awayMs).map(([id]) => id).sort() };
}

function lastStamp(text) {
  const lines = typeof text === "string" ? text.trimEnd().split("\n") : [];
  for (let index = lines.length - 1; index >= 0; index--) {
    try { const value = Date.parse(JSON.parse(lines[index])?.ts || ""); if (Number.isFinite(value)) return value; } catch {}
  }
  return 0;
}

function digestOf(findings, { now = Date.now() } = {}) {
  const counts = new Map();
  for (const finding of findings) {
    if (!PERSON_TYPES.includes(finding.type)) continue;
    counts.set(finding.type, (counts.get(finding.type) || 0) + (Number.isInteger(finding.count) ? finding.count : 1));
  }
  if (!counts.size) return null;
  const types = [...counts.keys()].sort();
  const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
  const lines = types.map(type => "- " + t("{count} × {type}: {action}", { count: counts.get(type), type, action: t(ACTION_TEXT[type] || "Look at the findings with lifecycle.health.") }));
  const body = [t("The lifecycle check found {count} item(s) that need a person. Every other repair ran by itself and is in the action log (lifecycle.log).", { count: total }), "", ...lines, "", t("Agents read the details with lifecycle.health and lifecycle.scan.")].join("\n").slice(0, 1990);
  const signature = types.map(type => type + "=" + counts.get(type)).join(",");
  let hash = 0;
  for (const character of signature) hash = (hash * 31 + character.codePointAt(0)) >>> 0;
  const day = new Date(now).toISOString().slice(0, 10);
  return { title: t("Lifecycle: {count} item(s) need a person", { count: total }), body, key: "lifecycle-digest-" + day + "-" + hash.toString(16).padStart(8, "0"), signature, total, counts: Object.fromEntries(counts) };
}

class LifecycleMonitor {
  constructor(service) {
    this.service = service;
    this.plugin = service.plugin;
    this.app = service.app;
    this.timer = null;
    this.tick = null;
    this.running = null;
    this.wanted = null;
    this.lastInput = 0;
    this.lastTrace = 0;
    this.traceFindings = [];
    this.traceCounts = {};
    this.healthValue = null;
    this.pending = new Map();
    this.declarationCache = null;
    this.dirtyNotes = new Set();
    this.selfWrites = new Map();
    this.presenceCache = { at: 0, files: new Map(), seen: new Map() };
    this.runs = 0;
    this.retryTimer = null;
    this.retryMs = RETRY_MS;
    this.retryStep = 0;
    this.awaitingSync = false;
    this.started = false;
    this.disposed = false;
    this.refs = [];
  }

  logger() { return this.service.logger(); }

  start() {
    if (this.started || this.disposed) return;
    this.started = true;
    const workspace = this.app?.workspace;
    if (typeof workspace?.on === "function") {
      this.refs.push(workspace.on("orbit-sync:pulled", detail => {
        const changed = Array.isArray(detail?.changed) ? detail.changed.length : 0;
        this.request("pull", PULL_PASS_MS, { trace: changed >= BULK_PULL });
      }));
      this.refs.push(workspace.on("orbit-moves:changed", () => this.request("moves", EVENT_PASS_MS)));
      this.refs.push(workspace.on("orbit-sync:changed", () => { if (this.awaitingSync && this.syncState().ready) this.request("sync-ready", PULL_PASS_MS); }));
    }
    const host = globalThis.window;
    if (host && typeof this.plugin.registerDomEvent === "function") {
      const mark = () => { this.lastInput = Date.now(); };
      for (const name of ["keydown", "pointerdown", "wheel"]) this.plugin.registerDomEvent(host, name, mark, { passive: true, capture: true });
    }
    this.tick = setInterval(() => { if (Date.now() - this.lastTrace >= TRACE_EVERY_MS) this.request("period", 0, { trace: true }); }, TICK_MS);
    this.request("start", FIRST_PASS_MS, { trace: true });
  }

  touched(paths = []) {
    if (!this.started) return;
    const now = Date.now();
    for (const [path, until] of this.selfWrites) if (until < now) this.selfWrites.delete(path);
    if (paths.length && paths.every(path => this.selfWrites.has(path))) return;
    for (const path of paths) if (typeof path === "string" && path.endsWith(".md") && this.dirtyNotes.size < PARSE_MAX) this.dirtyNotes.add(path);
    this.request("vault", EVENT_PASS_MS);
  }

  request(reason, delay = EVENT_PASS_MS, { trace = false } = {}) {
    if (this.disposed) return;
    this.wanted = { reason: this.wanted ? this.wanted.reason : reason, trace: Boolean(this.wanted?.trace || trace), at: Math.min(this.wanted?.at ?? Infinity, Date.now() + delay) };
    if (this.running) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fire(), Math.max(0, this.wanted.at - Date.now()));
  }

  idle() {
    return Date.now() - this.lastInput >= IDLE_MS && !this.service.applying && !this.plugin.storeMoving;
  }

  fire() {
    this.timer = null;
    if (this.disposed || this.running || !this.wanted) return;
    if (!this.idle()) { this.timer = setTimeout(() => this.fire(), IDLE_RETRY_MS); return; }
    const wanted = this.wanted;
    this.wanted = null;
    void this.pass(wanted.reason, { trace: wanted.trace }).catch(() => {});
  }

  async pass(reason = "request", { trace = false } = {}) {
    if (this.disposed) return this.healthValue;
    if (this.running) {
      this.wanted = { reason: this.wanted?.reason || reason, trace: Boolean(this.wanted?.trace || trace), at: Date.now() };
      await this.running.catch(() => {});
      return this.running ? this.running : this.healthValue;
    }
    this.running = this.run(reason, { trace });
    try { return await this.running; }
    finally {
      this.running = null;
      if (this.wanted && !this.disposed) { clearTimeout(this.timer); this.timer = setTimeout(() => this.fire(), Math.max(0, this.wanted.at - Date.now())); }
    }
  }

  async run(reason, { trace }) {
    const started = Date.now();
    const errors = [];
    this.runs++;
    await this.presence().catch(() => null);
    const election = this.election();
    let registryReport = [];
    const dirty = [...this.dirtyNotes];
    try {
      await this.service.load();
      registryReport = await this.settleRegistries({ cause: "pass:" + reason, write: election.acting, gate: this.syncState(), parse: dirty });
      for (const path of dirty) this.dirtyNotes.delete(path);
    } catch (error) { errors.push("registries: " + messageOf(error)); }
    if (trace || !this.lastTrace) {
      try {
        const report = await this.service.scan();
        this.traceFindings = report.findings;
        this.traceCounts = report.counts;
        this.lastTrace = Date.now();
      } catch (error) { errors.push("scan: " + messageOf(error)); }
    }
    let expired = [];
    try { expired = await this.expired(); } catch (error) { errors.push("archive: " + messageOf(error)); }
    const registryFindings = registryReport.flatMap(entry => entry.findings);
    const folders = [resolveTop(rootNames(this.app), "attachments"), ...registryReport.map(entry => (this.declarationCache?.value?.registries || []).find(spec => spec.id === entry.id)?.files).filter(Boolean)];
    const traced = this.traceFindings.map(finding => finding.type === "orphan-attachment" && !folders.some(folder => registries.within(finding.path, folder)) ? { ...finding, type: "unused-file", written: "derived" } : finding);
    const findings = [...traced, ...registryFindings, ...expired.map(entry => ({ type: "expired-batch", operation: entry.operation, count: entry.count, paths: entry.paths, days: entry.days, written: "person" }))];
    const counts = {};
    for (const finding of findings) counts[finding.type] = (counts[finding.type] || 0) + 1;
    const person = findings.filter(finding => PERSON_TYPES.includes(finding.type));
    const health = Object.freeze({
      at: new Date().toISOString(), reason, device: this.service.device(), actor: this.service.actor() || "", acting: election.acting, electedDevice: election.device,
      state: errors.length ? "failed" : person.length ? "attention" : "ok", took: Date.now() - started,
      counts, findings: findings.slice(0, HEALTH_SAMPLE), total: findings.length, needPerson: person.length,
      registries: registryReport.map(({ findings: list, ...rest }) => ({ ...rest, findings: list.length })),
      traced: this.lastTrace ? new Date(this.lastTrace).toISOString() : "", nextTrace: new Date((this.lastTrace || started) + TRACE_EVERY_MS).toISOString(), errors,
    });
    this.healthValue = health;
    this.logger()?.info?.("lifecycle.health", { state: health.state, findings: health.total, person: health.needPerson, took: health.took, acting: health.acting, reason, registries: registryReport.length });
    try { this.plugin.setIssue?.("lifecycle-monitor", errors.length ? new Error(t("The lifecycle check could not finish: {error}", { error: errors.join("; ") })) : null); } catch {}
    this.scheduleRetry(election.acting && registryReport.some(entry => entry.state === "pending" && String(entry.reason || "").startsWith("sync-")));
    if (election.acting && !errors.length) await this.digest(findings).catch(error => this.logger()?.warn?.("lifecycle.digest-failed", { error: error?.name || "Error" }));
    this.app.workspace?.trigger?.("orbit-lifecycle:health", health);
    return health;
  }

  election() {
    const actor = this.service.actor(), device = this.service.device();
    if (!actor || !device || !this.plugin.isAdmin?.(actor)) return { acting: false, device: "", candidates: 0 };
    let records = [];
    try { records = [...(this.plugin.devices?.values?.() || [])].map(entry => entry?.record || entry).filter(Boolean); } catch { records = []; }
    let build = "";
    try { build = this.plugin.suiteBuild?.() || ""; } catch { build = ""; }
    const chosen = electDevice(records, { admins: this.plugin.admins?.() || [], device, build, seen: this.presenceCache.seen });
    return { acting: chosen.device === device, device: chosen.device, candidates: chosen.candidates, away: chosen.away };
  }

  async presence() {
    const now = Date.now();
    if (now - this.presenceCache.at < PRESENCE_EVERY_MS && this.presenceCache.at) return this.presenceCache.seen;
    const adapter = this.app?.vault?.adapter, admins = new Set(this.plugin.admins?.() || []), seen = new Map();
    if (!adapter || !admins.size) return seen;
    const months = [new Date(now).toISOString().slice(0, 7), new Date(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() - 1, 15)).toISOString().slice(0, 7)];
    for (const month of months) {
      const folder = place("diagnostics") + "/" + month;
      let files = [];
      try { files = await adapter.exists(folder) ? (await adapter.list(folder)).files : []; } catch { files = []; }
      for (const path of files) {
        const match = /^([A-Za-z0-9-]+)--([A-Za-z0-9-]+)\.jsonl$/.exec(nameOf(path));
        if (!match || !admins.has(match[1])) continue;
        let stamp = "";
        try { const stat = await adapter.stat(path); stamp = stat ? stat.size + ":" + stat.mtime : ""; } catch { stamp = ""; }
        let value = this.presenceCache.files.get(path);
        if (!value || value.stamp !== stamp || !stamp) {
          let text = "";
          try { text = await adapter.read(path); } catch { text = ""; }
          value = { stamp, seen: lastStamp(text) };
          this.presenceCache.files.set(path, value);
        }
        seen.set(match[2], Math.max(seen.get(match[2]) || 0, value.seen));
      }
    }
    this.presenceCache.at = now;
    this.presenceCache.seen = seen;
    return seen;
  }

  syncState() {
    const sync = this.app.plugins?.plugins?.["orbit-sync"]?.api;
    const open = { ready: true, reason: "", conflicts: new Set() };
    if (typeof sync?.status !== "function") return open;
    try {
      const status = sync.status() || {};
      let conflicts = [];
      try { conflicts = Number(status.conflicts) > 0 && typeof sync.conflicts === "function" ? sync.conflicts() || [] : []; } catch { conflicts = []; }
      const paths = new Set(conflicts.map(item => lower(item?.path || "")).filter(Boolean));
      if (Number(status.behind) > 0) return { ready: false, reason: "sync-behind", conflicts: paths };
      if (Array.isArray(status.waitingMerge) && status.waitingMerge.length > 0) return { ready: false, reason: "sync-waiting-merge", conflicts: paths };
      return { ready: true, reason: "", conflicts: paths };
    } catch { return open; }
  }

  scheduleRetry(pending) {
    this.awaitingSync = pending;
    if (!pending) { clearTimeout(this.retryTimer); this.retryTimer = null; this.retryStep = 0; return; }
    if (this.disposed || this.retryTimer) return;
    const delay = Math.min(this.retryMs * 2 ** this.retryStep, RETRY_MAX_MS);
    this.retryStep++;
    this.retryTimer = setTimeout(() => { this.retryTimer = null; this.request("retry", 0); }, delay);
  }

  async declarations() {
    const adapter = this.app?.vault?.adapter;
    const path = teamConfigPath(rootNames(this.app), registries.DECLARATION_FILE);
    if (!adapter || !await adapter.exists(path)) { this.declarationCache = null; return { path, registries: [], retentionDays: registries.RETENTION_DAYS, errors: [] }; }
    let stat = null;
    try { stat = typeof adapter.stat === "function" ? await adapter.stat(path) : null; } catch { stat = null; }
    const stamp = stat ? stat.size + ":" + stat.mtime : "";
    if (stamp && this.declarationCache?.stamp === stamp) return this.declarationCache.value;
    const value = { path, ...registries.parseDeclarations(await adapter.read(path)) };
    if (stamp) this.declarationCache = { stamp, value };
    if (value.errors.length) this.logger()?.warn?.("lifecycle.registries-invalid", { path, errors: value.errors.length });
    return value;
  }

  operations() { try { return this.service.operations(); } catch { return []; } }

  operationsWith(extra = []) {
    const replaced = new Set(extra.map(op => op.id));
    return [...this.operations().filter(op => !replaced.has(op.id)), ...extra];
  }

  forwardOf(list) {
    const fromOps = registries.forwarder(registries.movesOfOperations(list));
    return path => {
      const viaOps = fromOps(path);
      if (viaOps && this.service.exists(viaOps)) return this.service.fileAt(viaOps)?.path || viaOps;
      const viaMoves = this.service.follow(path);
      if (viaMoves && viaMoves !== path && this.service.exists(viaMoves)) return this.service.fileAt(viaMoves)?.path || viaMoves;
      return viaOps || "";
    };
  }

  filesUnder(folder) {
    const out = [];
    const root = this.service.fileAt(folder);
    const stack = root && Array.isArray(root.children) ? [root] : [];
    while (stack.length) {
      const current = stack.pop();
      for (const child of current.children || []) {
        if (Array.isArray(child.children)) stack.push(child);
        else out.push(child.path);
      }
    }
    return out;
  }

  backlinks(paths) {
    const wanted = new Set(paths.map(lower)), out = new Set();
    const resolved = this.app.metadataCache?.resolvedLinks || {};
    for (const [from, targets] of Object.entries(resolved)) for (const target of Object.keys(targets || {})) if (wanted.has(lower(target))) out.add(from);
    return out;
  }

  restoredRecently() {
    const now = Date.now(), out = new Set();
    for (const op of this.operations()) {
      if (op.action !== "restore" || !(op.state === "applied" || op.state === "partial") || now - Date.parse(op.at) > RESTORE_PARSE_MS) continue;
      for (const doc of op.documents) out.add(doc.path);
    }
    return out;
  }

  async parse(notes, spec) {
    const parsed = new Map();
    const exists = path => this.service.exists(path);
    let reads = 0;
    for (const raw of notes) {
      const expanded = this.service.fileAt(raw) && Array.isArray(this.service.fileAt(raw).children) ? this.filesUnder(raw) : [raw];
      for (const note of expanded) {
        if (reads >= PARSE_MAX || parsed.has(note) || !registries.countedNote(note, spec, { exists, configDir: this.app.vault.configDir || ".obsidian" })) continue;
        const file = this.service.fileAt(note);
        if (!file) continue;
        reads++;
        try { parsed.set(file.path, registries.noteTargets(file.path, await this.app.vault.cachedRead(file))); } catch {}
      }
    }
    return parsed;
  }

  async settleRegistries({ cause = "", write = false, gate = { ready: true, reason: "", conflicts: new Set() }, extra = [], parse = [] } = {}) {
    const declared = await this.declarations();
    const report = [];
    for (const spec of declared.registries) {
      const entry = { id: spec.id, path: spec.path, rows: 0, state: "current", changes: 0, removed: 0, findings: [] };
      report.push(entry);
      if (inStore(spec.path) || inStore(spec.files)) { entry.state = "refused"; entry.findings = [{ type: "registry-unreadable", registry: spec.id, path: spec.path, reason: "inside the Orbit store", written: "person" }]; continue; }
      const file = this.service.fileAt(spec.path);
      if (!file) { entry.state = "absent"; continue; }
      try {
        const list = this.operationsWith(extra);
        const forward = this.forwardOf(list);
        const removals = registries.removalsOfOperations(list);
        const format = registries.FORMATS[spec.format];
        const configDir = this.app.vault.configDir || ".obsidian";
        const counted = note => registries.countedNote(note, spec, { exists: path => this.service.exists(path) || hiddenNote(path), configDir });
        const plan = async () => {
          const before = await this.app.vault.adapter.read(file.path);
          const manifest = registries.parseManifest(before, spec);
          const rows = manifest[format.rows];
          const movedRows = rows.filter(row => row && typeof row[format.path] === "string" && !this.service.exists(row[format.path]) && forward(row[format.path]));
          const moved = movedRows.map(row => forward(row[format.path]));
          const movedNotes = rows.flatMap(row => Array.isArray(row?.[format.notes]) ? row[format.notes] : []).filter(note => typeof note === "string" && !this.service.exists(note)).map(note => forward(note)).filter(Boolean);
          const rowNotes = movedRows.flatMap(row => Array.isArray(row[format.notes]) ? row[format.notes] : []);
          const candidates = new Set([...parse, ...this.restoredRecently(), ...movedNotes, ...rowNotes, ...(moved.length ? this.backlinks(moved) : [])].map(path => this.service.follow(path)));
          const parsed = await this.parse([...candidates], spec);
          const facts = {
            exists: path => this.service.exists(path), size: path => { const found = this.service.fileAt(path); return Number.isInteger(found?.stat?.size) ? found.stat.size : null; },
            forward, noteForward: forward, removed: path => removals.has(lower(path)), counted, parsed, files: this.filesUnder(spec.files),
          };
          return { before, manifest, planned: registries.planRegistry(manifest, spec, facts) };
        };
        let { before, manifest, planned } = await plan();
        entry.rows = manifest[format.rows].length;
        entry.findings = planned.findings;
        if (!planned.changed) continue;
        entry.changes = planned.changes.length;
        entry.removed = planned.dropped.length;
        const blocked = !write ? "not-acting" : !gate.ready ? gate.reason : gate.conflicts?.has(lower(file.path)) ? "sync-conflict" : "";
        if (blocked) { entry.state = "pending"; entry.reason = blocked; this.pending.set(spec.id, { cause, changes: entry.changes, reason: blocked }); entry.findings = [...entry.findings, { type: "registry-pending", registry: spec.id, count: entry.changes + entry.removed, written: "derived" }]; continue; }
        const current = await this.app.vault.adapter.read(file.path);
        if (current !== before) ({ before, manifest, planned } = await plan());
        if (!planned.changed) { entry.state = "current"; continue; }
        const next = registries.serialize(planned.manifest);
        this.selfWrites.set(file.path, Date.now() + SELF_WRITE_MS);
        await this.app.vault.adapter.write(file.path, next);
        this.pending.delete(spec.id);
        entry.state = "updated";
        await this.record({
          action: "registry.update", target: file.path, cause,
          summary: t("{path}: {moved} row(s) follow a move, {notes} row(s) list other notes, {removed} row(s) of deleted files leave.", { path: file.path, moved: planned.changes.filter(change => change.path).length, notes: planned.changes.filter(change => change.notes).length, removed: planned.dropped.length }),
          undo: t("Put back the before values of each change (or revert the commit that holds them); a moved file brought back makes the next pass write them by itself."),
          changes: [...planned.changes, ...planned.dropped.map(row => ({ row: row[format.path], removed: row }))],
        });
        this.logger()?.info?.("lifecycle.registry-updated", { registry: spec.id, changes: planned.changes.length, removed: planned.dropped.length });
      } catch (error) {
        entry.state = "unreadable";
        entry.findings = [{ type: "registry-unreadable", registry: spec.id, path: spec.path, reason: messageOf(error).slice(0, 200), written: "person" }];
        this.logger()?.warn?.("lifecycle.registry-failed", { registry: spec.id, error: error?.name || "Error" });
      }
    }
    return report;
  }

  async finalize(op, { parse = [] } = {}) {
    if (this.disposed || !op) return [];
    const actor = this.service.actor();
    const write = Boolean(actor && this.plugin.isAdmin?.(actor));
    try {
      const report = await this.settleRegistries({ cause: "operation:" + op.id, write, extra: [{ ...op, state: op.state === "planned" ? "applied" : op.state }], parse });
      if (!write && report.some(entry => entry.state === "pending")) this.logger()?.info?.("lifecycle.registry-waits", { operation: op.id });
      return report;
    } catch (error) {
      this.logger()?.warn?.("lifecycle.finalize-failed", { operation: op.id, error: error?.name || "Error" });
      return [];
    }
  }

  async expired() {
    const declared = await this.declarations();
    const facts = this.service.facts();
    return registries.expiredBatches(this.operations(), { retentionDays: declared.retentionDays, exists: path => this.service.exists(path), reverted: facts.reverted });
  }

  async record({ action, target = "", cause = "", summary = "", undo = "", changes = [] }) {
    const actor = this.service.actor(), device = this.service.device();
    if (!actor || !device) return null;
    const entry = actions.createAction({ id: newId(), at: new Date().toISOString(), device, actor, action, target, cause, summary, undo, changes });
    const path = actions.actionFile(place("lifecycle"), device, entry.at);
    const adapter = this.app.vault.adapter;
    try {
      await this.plugin.workspaceService?.ensureFolder?.(path.slice(0, path.lastIndexOf("/")));
      const line = actions.actionLine(entry);
      if (typeof adapter.append === "function" && await adapter.exists(path)) await adapter.append(path, line);
      else await adapter.write(path, (await adapter.exists(path) ? await adapter.read(path) : "") + line);
    } catch (error) { this.logger()?.warn?.("lifecycle.action-log-failed", { action, error: error?.name || "Error" }); }
    this.logger()?.info?.("lifecycle.action", { action, target, cause });
    return entry;
  }

  async log({ since = "", limit = LOG_LIMIT, device = "" } = {}) {
    if (since !== "" && (typeof since !== "string" || !Number.isFinite(Date.parse(since)))) throw new Error(t("since is an ISO time."));
    if (!Number.isInteger(limit) || limit < 1 || limit > LOG_MAX) throw new Error(t("limit is a whole number from 1 to 500."));
    if (typeof device !== "string") throw new Error(t("device is a device ID."));
    const adapter = this.app.vault.adapter, root = place("lifecycle"), out = [], problems = [];
    if (!await adapter.exists(root)) return { entries: [], problems, operations: [] };
    const folders = (await adapter.list(root)).folders.sort().reverse();
    for (const folder of folders) {
      if (since && nameOf(folder) < since.slice(0, 7)) break;
      for (const path of (await adapter.list(folder)).files) {
        const owner = actions.deviceOfFile(nameOf(path));
        if (!owner || (device && owner !== device)) continue;
        const parsed = actions.parseActions(await adapter.read(path));
        for (const problem of parsed.problems) problems.push({ path, ...problem });
        for (const entry of parsed.actions) if (!since || entry.at >= since) out.push(entry);
      }
      if (out.length >= limit * 4) break;
    }
    out.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
    const operations = this.operations().filter(op => !since || op.at >= since).slice().reverse().slice(0, limit).map(op => ({
      id: op.id, action: op.action, actor: op.actor, device: op.device, at: op.at, state: op.state, ...(op.agent ? { agent: op.agent } : {}),
      documents: op.documents.map(doc => ({ path: doc.path, to: doc.to })), attachments: op.attachments.map(entry => ({ path: entry.path, to: entry.to, choice: entry.choice, done: entry.done })), restores: op.restores,
    }));
    return { entries: out.slice(0, limit), problems: problems.slice(0, 20), operations };
  }

  async health({ refresh = false } = {}) {
    if (typeof refresh !== "boolean") throw new Error(t("refresh is true or false."));
    if (refresh || !this.healthValue) return this.pass(refresh ? "request" : "first", { trace: true });
    return this.healthValue;
  }

  healthLine() {
    const health = this.healthValue;
    if (!health) return t("Lifecycle check: not run yet on this device.");
    if (health.state === "failed") return t("Lifecycle check failed at {at}: {error}", { at: health.at, error: health.errors.join("; ") });
    return health.needPerson
      ? t("Lifecycle check at {at}: {count} item(s) need a person; repairs run on {device}.", { at: health.at, count: health.needPerson, device: health.electedDevice || "-" })
      : t("Lifecycle check at {at}: healthy; repairs run on {device}.", { at: health.at, device: health.electedDevice || "-" });
  }

  async digest(findings) {
    const digest = digestOf(findings);
    if (!digest) return null;
    const actor = this.service.actor();
    const key = "orbit-lifecycle-digest:" + actor;
    let last = null;
    try { last = this.app.loadLocalStorage?.(key) || null; } catch { last = null; }
    const now = Date.now();
    if (last && last.signature === digest.signature && now - (Number(last.at) || 0) < DIGEST_EVERY_MS * DIGEST_DAYS) return null;
    if (last && now - (Number(last.at) || 0) < DIGEST_EVERY_MS) return null;
    const notify = this.app.plugins?.plugins?.["orbit-notify"]?.api;
    const post = typeof notify?.postSystemNotice === "function" ? notify.postSystemNotice : typeof notify?.postNotice === "function" ? notify.postNotice : null;
    if (!post) return null;
    const admins = (this.plugin.admins?.() || []).filter(Boolean);
    if (!admins.length) return null;
    const result = await post.call(notify, { to: admins.slice(0, 50), title: digest.title, body: digest.body, key: digest.key, days: DIGEST_DAYS });
    try { this.app.saveLocalStorage?.(key, { signature: digest.signature, at: now, notice: result?.notice?.id || "" }); } catch {}
    this.logger()?.info?.("lifecycle.digest", { findings: digest.total, types: Object.keys(digest.counts).length });
    return result;
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
    clearTimeout(this.retryTimer);
    clearInterval(this.tick);
    for (const ref of this.refs) this.app?.workspace?.offref?.(ref);
    this.refs = [];
  }
}

module.exports = { LifecycleMonitor, electDevice, buildRank, compareRank, digestOf, lastStamp, PERSON_TYPES, TRACE_EVERY_MS, AWAY_MS };
