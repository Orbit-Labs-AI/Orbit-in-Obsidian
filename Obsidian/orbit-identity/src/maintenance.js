"use strict";
const { Modal } = require("obsidian");
const { place, rootOf, currentLayout } = require("../../orbit-collab-core/store-layout");
const { generatedPage } = require("../../orbit-collab-core/store-pages");
const { walk } = require("../../orbit-collab-core/store-move");
const { forgetPhysicalPaths } = require("../../orbit-collab-core/markdown");
const { t } = require("../../orbit-core/runtime/i18n");
const { validLogin } = require("../../orbit-core/runtime/login");
const { REFUSALS } = require("../../orbit-collab-core/properties");
const { sentinel, nextCount } = require("../../orbit-collab-core/windowed-list");
const { button, banner, messageOf } = require("./ui");

const DAY = 86400000;
const INSTALL_LEFTOVER = /^\.orbit-[a-z0-9-]+-(?:backup|install)\.[A-Za-z0-9]+$/, INSTALL_DAYS = 7;
const TEMPORARY = /\.tmp$/, TEMPORARY_DAYS = 1;
const DEVICE_FILE = /--([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
const SILENT_DAYS = 180;

const nameOf = path => path.slice(path.lastIndexOf("/") + 1);
const INDEX_SNAPSHOT = /^(.+)\.json$/;
const snapshotLogin = path => { const login = INDEX_SNAPSHOT.exec(nameOf(path))?.[1]; return validLogin(login) ? login : ""; };
async function statOf(adapter, path) { try { return typeof adapter.stat === "function" ? await adapter.stat(path) : null; } catch { return null; } }
async function listOf(adapter, folder) { try { return await adapter.exists(folder) ? await adapter.list(folder) : { files: [], folders: [] }; } catch { return { files: [], folders: [] }; } }
function compareBuild(a, b) {
  const [va = "", da = ""] = String(a || "").split("+"), [vb = "", db = ""] = String(b || "").split("+");
  const [ca = "", preA = ""] = va.split("-", 2), [cb = "", preB = ""] = vb.split("-", 2);
  const pa = ca.split(".").map(Number), pb = cb.split(".").map(Number);
  for (let index = 0; index < 3; index++) if ((pa[index] || 0) !== (pb[index] || 0)) return (pa[index] || 0) - (pb[index] || 0);
  const tag = text => !text ? "~" : text.replace(/\.(\d+)/g, (_, n) => `.${n.padStart(6, "0")}`);
  if (tag(preA) !== tag(preB)) return tag(preA) < tag(preB) ? -1 : 1;
  const date = text => text.replace(/-dev\.(\d+)$/, (_, n) => `-dev.${n.padStart(6, "0")}`).replace(/^([\d.]+)$/, "$1-~");
  return date(da) < date(db) ? -1 : date(da) > date(db) ? 1 : 0;
}

function blocked(plugin) {
  const sync = plugin.app.plugins?.plugins?.["orbit-sync"]?.api;
  if (plugin.storeMoving) return t("The store is already moving. Please wait.");
  let running = false;
  try { running = Boolean(sync?.status?.()?.running); } catch { running = false; }
  if (running) return t("Orbit Sync is synchronizing. Try again when it has finished.");
  if (plugin.journal.errors().length) return t("Fix the collaboration journal's diagnostics before cleaning up.");
  return "";
}

async function deviceItems(plugin) {
  const app = plugin.app, adapter = app.vault.adapter, now = Date.now(), items = [];
  const plugins = `${app.vault.configDir}/plugins`, home = `${plugins}/orbit-identity`;
  for (const folder of (await listOf(adapter, plugins)).folders) {
    if (!INSTALL_LEFTOVER.test(nameOf(folder))) continue;
    const stat = await statOf(adapter, folder);
    if (stat && now - stat.mtime > INSTALL_DAYS * DAY) items.push({ action: "delete", what: "install-leftover", path: folder, folder: true });
  }
  let store = { files: [] };
  try { store = await walk(adapter, rootOf(currentLayout())); } catch { store = { files: [] }; }
  for (const path of store.files.filter(file => TEMPORARY.test(file))) {
    const stat = await statOf(adapter, path);
    if (stat && now - stat.mtime > TEMPORARY_DAYS * DAY) items.push({ action: "delete", what: "temporary", path });
  }
  const actor = plugin.getActor();
  for (const path of (await listOf(adapter, `${home}/index`)).files) {
    const login = snapshotLogin(path);
    if (actor && login && login !== actor) items.push({ action: "delete", what: "old-index", path });
  }
  const reminders = plugin.reminderService;
  if (reminders?.legacyRetired?.() && await adapter.exists(reminders.path)) items.push({ action: "delete", what: "reminder-receipts", path: reminders.path });
  for (const what of ["journal-cache", "history-cache", "path-checks", "lifecycle", ...(plugin.isAdmin(actor) ? ["catalog"] : [])]) items.push({ action: "rebuild", what });
  const trash = await listOf(adapter, ".trash");
  if (trash.files.length || trash.folders.length) items.push({ action: "offer", what: "trash", path: ".trash", count: trash.files.length + trash.folders.length });
  return items;
}

const INDEX_MIN_BUILD = "0.0.9+2026.11.06-dev.1";
const README_MIN_BUILD = "0.0.9+2026.12.03-dev.17";
const SYNC_PAUSE_TIMEOUT_MS = 30000;
const CLEAN_OP_TIMEOUT_MS = 15000;

function withTimeout(promise, ms, label) {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms.`)), ms);
    }),
  ]).finally(() => { if (timer !== null) clearTimeout(timer); });
}

async function readmeItems(plugin, records, now) {
  const adapter = plugin.app.vault.adapter, layout = currentLayout(), root = rootOf(layout), found = [];
  let store = { files: [] };
  try { store = await walk(adapter, root); } catch { store = { files: [] }; }
  for (const path of store.files.filter(file => nameOf(file) === "README.md" && file !== `${root}/README.md`)) {
    let text = null;
    try { text = await adapter.read(path); } catch { text = null; }
    if (generatedPage(layout, path, text)) found.push(path);
  }
  if (!found.length) return [];
  const old = records.filter(record => now - Date.parse(record.at) <= 30 * DAY && compareBuild(record.build, README_MIN_BUILD) < 0);
  if (old.length) return [{ action: "wait", what: "store-readme", count: found.length, devices: old.map(record => `${record.login} (${record.device.slice(0, 8)}, ${record.build})`) }];
  return found.map(path => ({ action: "delete", what: "store-readme", path, shared: true }));
}

async function sharedItems(plugin) {
  const adapter = plugin.app.vault.adapter, now = Date.now(), items = [];
  const records = [...plugin.devices.values()].map(entry => entry.record).filter(Boolean);
  const old = records.filter(record => now - Date.parse(record.at) <= 30 * DAY && compareBuild(record.build, INDEX_MIN_BUILD) < 0);
  const index = await listOf(adapter, place("index")), snapshots = index.files.filter(path => /\.json$/.test(path));
  if (snapshots.length && old.length) items.push({ action: "wait", what: "dead-index", count: snapshots.length, devices: old.map(record => `${record.login} (${record.device.slice(0, 8)}, ${record.build})`) });
  else {
    for (const path of snapshots) items.push({ action: "delete", what: "dead-index", path, shared: true });
    const rest = index.files.filter(path => !snapshots.includes(path) && nameOf(path) !== "README.md");
    if (!rest.length && !index.folders.length && await adapter.exists(place("index"))) items.push({ action: "delete", what: "dead-index-folder", path: place("index"), folder: true, shared: true });
  }
  const files = new Map(), own = plugin.deviceId();
  let accounts = { files: [] }, diagnostics = { files: [] };
  try { accounts = await walk(adapter, place("accounts")); } catch { accounts = { files: [] }; }
  try { diagnostics = await walk(adapter, place("diagnostics")); } catch { diagnostics = { files: [] }; }
  for (const path of [...(await listOf(adapter, place("devices"))).files, ...accounts.files, ...(await listOf(adapter, place("anchors"))).files, ...diagnostics.files]) {
    const device = DEVICE_FILE.exec(path)?.[1];
    if (device && device !== own) files.set(device, [...(files.get(device) || []), path]);
  }
  for (const [device, paths] of files) {
    if (records.some(record => record.device === device && now - Date.parse(record.at) <= SILENT_DAYS * DAY)) continue;
    let silent = true;
    for (const path of paths) { const stat = await statOf(adapter, path); if (!stat || now - stat.mtime <= SILENT_DAYS * DAY) { silent = false; break; } }
    if (silent) for (const path of paths) items.push({ action: "delete", what: "silent-device", path, device: device.slice(0, 8), shared: true });
  }
  items.push(...await readmeItems(plugin, records, now));
  const lifecycle = plugin.lifecycle;
  for (const path of lifecycle?.listDeletedRecordPaths?.() || []) {
    items.push({ action: "delete", what: "dead-deleted-record", path, shared: true, kind: "deleted-record" });
  }
  return items;
}

async function status(plugin) {
  const admin = plugin.isAdmin(plugin.getActor());
  const health = plugin.references?.monitorValue?.healthValue || null;
  return { blocked: blocked(plugin), admin, device: await deviceItems(plugin), shared: admin ? await sharedItems(plugin) : [], lifecycle: health ? { state: health.state, at: health.at, needPerson: health.needPerson, line: plugin.references.monitorValue.healthLine() } : null };
}

async function remove(plugin, item) {
  const vault = plugin.app.vault, file = vault.getAbstractFileByPath?.(item.path);
  if (file) await withTimeout(vault.delete(file, true), CLEAN_OP_TIMEOUT_MS, `Delete ${item.path}`);
  else if (item.folder) await withTimeout(vault.adapter.rmdir(item.path, true), CLEAN_OP_TIMEOUT_MS, `Remove folder ${item.path}`);
  else await withTimeout(vault.adapter.remove(item.path), CLEAN_OP_TIMEOUT_MS, `Remove ${item.path}`);
}

async function rebuild(plugin) {
  forgetPhysicalPaths();
  const history = plugin.workspaceService?.historyStore;
  if (history?.cachePath) {
    try { if (await plugin.app.vault.adapter.exists(history.cachePath)) await plugin.app.vault.adapter.remove(history.cachePath); } catch {}
    history.cached = null; history.loose?.clear?.(); history.invalidate?.();
  }
  await plugin.workspaceService?.forgetSourceCache?.();
  if (typeof plugin.journal.resetCache === "function") await plugin.withJournal(() => plugin.journal.resetCache());
  await plugin.moves?.clearIndex?.();
  plugin.lifecycle?.reindex?.();
  if (plugin.isAdmin(plugin.getActor())) await plugin.writeCatalog().catch(() => false);
  await plugin.refresh();
}

async function clean(plugin, { dryRun = true, shared = false } = {}) {
  if (typeof dryRun !== "boolean" || typeof shared !== "boolean") throw new Error(t("maintenance.clean takes dryRun and shared (true or false)."));
  const actor = plugin.getActor();
  if (!actor) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
  if (shared && !plugin.isAdmin(actor)) throw new Error(t("Only a maintainer can clean up shared files."));
  const items = shared ? await sharedItems(plugin) : await deviceItems(plugin);
  if (dryRun) return { dryRun, shared, blocked: blocked(plugin), items };
  const reason = blocked(plugin);
  if (reason) throw new Error(reason);
  if (plugin.cleaning) throw new Error(t("Orbit is already cleaning up. Please wait."));
  plugin.cleaning = true;
  const span = plugin.logger?.span?.("maintenance.clean", { shared }), done = [], failed = [];
  const sync = shared ? plugin.app.plugins?.plugins?.["orbit-sync"]?.api : null;
  let paused = false;
  try {
    if (shared) {
      plugin.workspaceService.assertWrite();
      if (typeof sync?.pause !== "function" || typeof sync?.resume !== "function") throw new Error(t("Orbit Sync must sync this device to clean up shared files, so the team receives them as one commit."));
      if (!sync.status?.()?.paused) {
        await withTimeout(sync.pause(0), SYNC_PAUSE_TIMEOUT_MS, "Orbit Sync pause");
        const deadline = Date.now() + SYNC_PAUSE_TIMEOUT_MS;
        while (!sync.status?.()?.paused) {
          if (Date.now() >= deadline) throw new Error(t("Orbit Sync did not pause, so nothing was removed."));
          await new Promise(resolve => setTimeout(resolve, 500));
        }
        paused = true;
      }
    }
    for (const item of items.filter(entry => entry.action === "delete")) {
      try { await remove(plugin, item); done.push(item); }
      catch (error) { failed.push({ ...item, error: error.message }); }
    }
    if (shared && done.some(item => item.kind === "deleted-record")) {
      const adapter = plugin.app.vault.adapter, dirs = new Set();
      for (const item of done) {
        if (item.kind !== "deleted-record") continue;
        const slash = item.path.lastIndexOf("/");
        if (slash > 0) dirs.add(item.path.slice(0, slash));
      }
      for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
        try {
          const listing = await listOf(adapter, dir);
          if (!listing.files.length && !listing.folders.length && await adapter.exists(dir)) await withTimeout(adapter.rmdir(dir, false), CLEAN_OP_TIMEOUT_MS, `Prune ${dir}`);
        } catch {}
      }
      plugin.lifecycle?.reindex?.();
    }
    if (!shared) await withTimeout(rebuild(plugin), SYNC_PAUSE_TIMEOUT_MS, "Maintenance rebuild");
    span?.end?.({ removed: done.length, failed: failed.length });
    if (failed.length) plugin.logger?.warn?.("maintenance.clean-failed", { shared, failed: failed.length, paths: failed.slice(0, 5).map(item => item.path) });
    return { dryRun, shared, removed: done, failed, rebuilt: shared ? [] : items.filter(item => item.action === "rebuild").map(item => item.what) };
  } finally {
    plugin.cleaning = false;
    if (paused) { try { await withTimeout(sync.resume(), SYNC_PAUSE_TIMEOUT_MS, "Orbit Sync resume"); } catch (error) { plugin.setIssue("store", new Error(t("Resume Orbit Sync by hand: {error}", { error: error.message }))); } }
  }
}

const WHAT = Object.freeze({
  "install-leftover": "Previous plugin build left by an installer", temporary: "Temporary file of an interrupted write",
  "old-index": "Index snapshot of another login", "reminder-receipts": "Earlier reminder receipts (now in your account)",
  "journal-cache": "Journal cache", "history-cache": "Task history cache", "path-checks": "Path checks", lifecycle: "Document lifecycle index",
  catalog: "Store catalog", trash: "Obsidian's trash ({count} items)", "dead-index": "Index snapshot that no build reads any more",
  "silent-device": "File of a device silent for 180 days ({device})", "dead-index-folder": "The index folder, which no build uses any more",
  "dead-deleted-record": "Retired deleted-document log record", "store-readme": "Generated README of a store folder",
});
const WAITS = Object.freeze({
  "dead-index": "{count} index snapshot(s) stay until these devices run this build: {devices}",
  "store-readme": "{count} generated README file(s) stay until these devices run this build: {devices}",
});
const CHANGE = Object.freeze({ legacy: "legacy key", value: "changed value", removed: "empty, removed", format: "property format", patch: "changed value", fill: "filled",
  order: "property order", bom: "byte order mark", blank: "blank lines", callout: "review callout" });

const footerOf = parent => parent.createDiv({ cls: "orbit-ui-modal-footer" });
function windowed(parent, rows, draw, root) {
  const list = parent.createDiv({ cls: "orbit-ui-list" });
  let drawn = 0;
  const end = sentinel(list, { root, more: () => { const next = nextCount(drawn, rows.length); for (; drawn < next; drawn++) draw(list, rows[drawn]); end.update(rows.length - drawn); },
    label: left => t("Show {count} more", { count: left }) });
  const first = nextCount(0, rows.length);
  for (; drawn < first; drawn++) draw(list, rows[drawn]);
  end.update(rows.length - drawn);
  return end;
}
function row(list, title, meta) {
  const element = list.createDiv({ cls: "orbit-ui-list-row" }), body = element.createSpan({ cls: "orbit-ui-list-title" });
  body.createSpan({ cls: "orbit-ui-list-text", text: title });
  if (meta) body.createSpan({ cls: "orbit-ui-list-meta", text: meta });
  return element;
}

class ReportModal extends Modal {
  constructor(plugin, title) { super(plugin.app); this.plugin = plugin; this.title = title; this.ends = []; }
  onOpen() {
    this.plugin.dialogs.add(this);
    this.modalEl.addClass("orbit-ui-modal", "orbit-identity-dialog");
    this.titleEl.setText(this.title);
    void this.load();
  }
  section(title = "") {
    const section = this.contentEl.createDiv({ cls: "orbit-ui-modal-section" });
    if (title) section.createEl("h3", { cls: "orbit-ui-modal-section-title", text: title });
    return section;
  }
  clear() { for (const end of this.ends.splice(0)) end.disconnect(); this.contentEl.empty(); }
  async run(work) {
    this.clear();
    this.section().createDiv({ cls: "orbit-ui-empty", text: t("Working…") });
    try { await work(); }
    catch (error) {
      if (this.closed) return;
      this.clear(); banner(this.section(), "error", t(error.message)); const footer = footerOf(this.contentEl); footer.createDiv({ cls: "orbit-ui-spacer" }); button(footer, t("Close"), () => this.close());
    }
  }
  onClose() { this.closed = true; this.clear(); this.plugin.dialogs.delete(this); }
}

class NormalizeReportModal extends ReportModal {
  constructor(plugin) { super(plugin, t("Normalize all document properties")); }
  load() { return this.run(async () => this.show(await this.plugin.extension.normalizeAll({ dryRun: true }))); }
  show(report) {
    if (this.closed) return;
    this.clear();
    const { totals, rows } = report, summary = this.section();
    summary.createDiv({ cls: "orbit-ui-meta", text: t("{files} documents checked · {changed} to change · {missing} with missing properties · {kept} with values to look at · {refused} left alone", totals) });
    if (!report.dryRun) banner(summary, totals.skipped ? "warning" : "success", t("{written} documents changed; {skipped} skipped because they changed meanwhile or have unsaved text.", totals));
    else if (!totals.changed) banner(summary, "success", t("Every document's properties are already in order."));
    summary.createDiv({ cls: "orbit-ui-field-help", text: t("Only the properties change: the order, the format and legacy keys. Text, dates and people are never guessed; missing ones are only listed.") });
    const list = this.section(t("Documents"));
    if (!rows.length) list.createDiv({ cls: "orbit-ui-empty", text: t("Nothing to report.") });
    this.ends.push(windowed(list, rows, (parent, item) => {
      const parts = [
        ...item.changes.map(change => change.key ? `${change.key}: ${t(CHANGE[change.what] || change.what)}` : t(CHANGE[change.what] || change.what)),
        ...(item.missing.length ? [t("Missing: {keys}", { keys: item.missing.join(", ") })] : []),
        ...(item.kept.length ? [t("Look at: {keys}", { keys: item.kept.join(", ") })] : []),
        ...(item.refused ? [t("Left alone: {reason}", { reason: t(REFUSALS[item.refused] || item.refused) })] : []),
        ...(item.skipped ? [t("Skipped: it changed meanwhile or has unsaved text")] : []),
      ];
      const element = row(parent, item.path, parts.join(" · "));
      element.addEventListener("click", () => { const file = this.app.vault.getAbstractFileByPath(item.path); if (file) void this.app.workspace.getLeaf(false).openFile(file); });
    }, this.modalEl));
    const footer = footerOf(this.contentEl), apply = report.dryRun && totals.changed && this.plugin.isAdmin(this.plugin.getActor());
    if (report.dryRun && totals.changed && !apply) footer.createSpan({ cls: "orbit-ui-meta", text: t("A maintainer applies these changes.") });
    footer.createDiv({ cls: "orbit-ui-spacer" });
    button(footer, t("Close"), () => this.close(), { quiet: true });
    if (apply) {
      const expected = Object.fromEntries(rows.map(item => [item.path, item.hash]));
      button(footer, t("Apply to {count} documents", { count: totals.changed }), () => this.run(async () => this.show(await this.plugin.extension.normalizeAll({ dryRun: false, expected }))), { primary: true });
    }
  }
}

const FINDING_TEXT = Object.freeze({
  dangling: "Records that point to a document gone without a trace", "dangling-record": "Records that point to a record that no longer exists",
  orphan: "Records whose owner is gone", "orphan-attachment": "Attachments that no note or canvas uses", cycle: "Chains of tasks that lead to no live document",
  leak: "Items whose documents were archived or deleted elsewhere", "stale-operation": "Operations left planned for more than 7 days",
  "partial-operation": "Operations that ended with problems", forked: "Archived copies of pages that live on under another name", "held-records": "Records this device cannot read; what they point to is unknown, so nothing is collected for them", "unreadable-operation": "Operation records that could not be read",
});

class MaintenanceModal extends ReportModal {
  constructor(plugin) { super(plugin, t("Rebuild caches and clean up")); }
  journalSection() {
    let held = null;
    try { held = this.plugin.journal?.held?.() || null; } catch { held = null; }
    if (!held) return;
    const section = this.section(t("Shared log"));
    section.dataset.section = "journal";
    const total = held.records.length + held.files.length + held.ignored.length;
    if (!total) { section.createDiv({ cls: "orbit-ui-empty", text: t("Every record and file of the shared log reads normally.") }); return; }
    const newer = held.records.some(entry => entry.hold === "newer") || held.files.some(entry => entry.kind === "newer");
    section.createDiv({ cls: "orbit-ui-field-help", text: t("{records} record(s) set aside, {files} file(s) that cannot be read, {ignored} stray file(s) or folder(s) ignored. Everything else keeps working.", { records: held.records.length, files: held.files.length, ignored: held.ignored.length }) });
    section.createDiv({ cls: "orbit-ui-field-help", text: newer ? t("Some of them were written by a newer Orbit build: update Orbit on this device to read them.") : t("A maintainer can repair or remove the listed files with Git; the records come back by themselves.") });
    const holder = section.createDiv();
    const draw = (by = {}) => {
      const who = path => by[path] ? " · " + t("added by {who}", { who: by[path] }) : "";
      const entries = [
        ...held.records.map(entry => [t("Record {key}", { key: entry.key }), t(entry.reason)]),
        ...held.files.map(entry => [entry.path, t(entry.reason) + who(entry.path)]),
        ...held.ignored.map(entry => [entry.path, t("Ignored: {reason}", { reason: t(entry.reason) }) + who(entry.path)]),
      ];
      holder.empty();
      this.ends.push(windowed(holder, entries, (parent, [title, meta]) => row(parent, title, meta), this.modalEl));
    };
    draw();
    void this.plugin.journal.addedBy?.([...held.files, ...held.ignored].map(entry => entry.path))?.then(by => { if (!this.closed) draw(by); }).catch(() => {});
  }
  lifecycleSection() {
    const service = this.plugin.referencesService?.();
    if (!service) return;
    const section = this.section(t("Document lifecycle"));
    section.dataset.section = "lifecycle";
    section.createDiv({ cls: "orbit-ui-field-help", text: t("Archives and deletions keep track of what belonged to the documents. Whatever a person wrote waits here for a decision; only derived data is collected.") });
    const health = service.monitor?.()?.healthLine?.();
    if (health) section.createDiv({ cls: "orbit-ui-field-help", text: health, attr: { "data-field": "lifecycle-health" } });
    const holder = section.createDiv();
    holder.createDiv({ cls: "orbit-ui-empty", text: t("Working…") });
    void service.scan().then(report => {
      if (this.closed) return;
      holder.empty();
      const entries = Object.entries(report.counts || {});
      if (!entries.length) { holder.createDiv({ cls: "orbit-ui-empty", text: t("Nothing to review.") }); return; }
      const list = holder.createDiv({ cls: "orbit-ui-list" });
      for (const [type, count] of entries) row(list, t(FINDING_TEXT[type] || type), String(count));
      const actions = holder.createDiv({ cls: "orbit-ui-list-actions" });
      if (report.counts.leak) button(actions, t("Review {count} item(s)", { count: report.counts.leak }), async () => {
        const impact = await service.settleImpact({});
        const { openImpactDialog } = require("../../orbit-collab-core/lifecycle-dialog");
        const choices = await openImpactDialog(service, { action: "archive", paths: [], impact, mode: "settle" });
        if (choices) await this.run(async () => { await service.settle({ choices, dryRun: false }); this.show(await status(this.plugin)); });
      }, { primary: true });
      const partial = (report.findings || []).filter(finding => finding.type === "partial-operation");
      if (partial.length) button(actions, t("Try again ({count})", { count: partial.length }), () => this.run(async () => { for (const finding of partial) { try { await service.retry(finding.operation); } catch {} } this.show(await status(this.plugin)); }), { primary: !report.counts.leak });
      button(actions, t("Collect derived data"), () => this.run(async () => { await service.collect({ dryRun: false }); this.show(await status(this.plugin)); }), { quiet: true });
    }).catch(error => { if (!this.closed) { holder.empty(); banner(holder, "warning", messageOf(error)); } });
  }
  load() { return this.run(async () => this.show(await status(this.plugin))); }
  show(state, result = null) {
    if (this.closed) return;
    this.clear();
    const describe = item => t(WHAT[item.what] || item.what, { count: item.count ?? 0, device: item.device || "" });
    const top = this.section();
    if (state.blocked) banner(top, "warning", state.blocked);
    if (result) banner(top, result.failed.length ? "warning" : "success", result.failed.length
      ? t("{removed} removed; {failed} could not be removed: {files}", { removed: result.removed.length, failed: result.failed.length, files: result.failed.slice(0, 3).map(item => item.path).join(", ") })
      : t("{removed} removed; caches rebuilt.", { removed: result.removed.length }));
    top.createDiv({ cls: "orbit-ui-field-help", text: t("Only this device's leftovers go and only caches are rebuilt. Shared history, records, other devices' files and your settings stay.") });
    const local = state.device.filter(item => item.action !== "offer"), offers = state.device.filter(item => item.action === "offer");
    const device = this.section(t("This device"));
    this.ends.push(windowed(device, local, (parent, item) => row(parent, describe(item), item.path || (item.action === "rebuild" ? t("Rebuilt") : ""))));
    for (const item of offers) {
      const element = row(device, describe(item), t("Empty it yourself when you no longer need what it holds."));
      if (typeof this.app.showInFolder === "function") button(element, t("Show in folder"), () => this.app.showInFolder(item.path), { quiet: true, small: true });
    }
    this.journalSection();
    this.lifecycleSection();
    if (state.admin) {
      const shared = this.section(t("Shared files (maintainers)"));
      const waits = state.shared.filter(item => item.action === "wait"), removals = state.shared.filter(item => item.action === "delete");
      for (const item of waits) banner(shared, "info", t(WAITS[item.what] || WAITS["dead-index"], { count: item.count, devices: item.devices.join(", ") }));
      if (!removals.length && !waits.length) shared.createDiv({ cls: "orbit-ui-empty", text: t("Nothing to remove.") });
      this.ends.push(windowed(shared, removals, (parent, item) => row(parent, describe(item), item.path)));
      if (removals.length) button(shared.createDiv({ cls: "orbit-ui-list-actions" }), t("Remove {count} shared file(s) in one commit", { count: removals.length }),
        () => this.run(async () => { await clean(this.plugin, { dryRun: false, shared: true }); this.show(await status(this.plugin)); }), { danger: true });
    }
    const footer = footerOf(this.contentEl);
    footer.createDiv({ cls: "orbit-ui-spacer" });
    button(footer, t("Close"), () => this.close(), { quiet: true });
    if (!state.blocked && !result) button(footer, t("Clean up this device"), () => this.run(async () => { const done = await clean(this.plugin, { dryRun: false }); this.show(await status(this.plugin), done); }), { primary: true });
  }
}

module.exports = { status, clean, compareBuild, withTimeout, NormalizeReportModal, MaintenanceModal };
