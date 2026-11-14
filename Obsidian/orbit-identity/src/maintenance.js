"use strict";
// Upkeep of this device and of the shared store (Orbit Collab 0.1.0): 规范全部文档属性 (Normalize all document
// properties) and 重建缓存并清理 (Rebuild caches and clean up), with their reports.
//
// Cleaning up deletes only this device's leftovers and rebuilds only caches. It never touches the shared history
// (log/events, log/packs, log/purged, log/flags, log/admin, log/history), records/, team/, other devices' files, the
// creation baseline, the current actor's index snapshot, any data.json, the legacy .orbit-collab/ folder,
// .git/orbit-sync/kept/ or the device ID. Emptying the trash is only offered. The shared step (index snapshots that no
// build reads any more, files of devices that have been silent for 180 days) is a maintainer's separate, confirmed
// action that pauses Orbit Sync, so the team receives it as one commit.
const { Modal, setIcon } = require("obsidian");
const { place, rootOf, currentLayout } = require("../../orbit-collab-core/store-layout");
const { walk } = require("../../orbit-collab-core/store-move");
const { forgetPhysicalPaths } = require("../../orbit-collab-core/markdown");
const { t } = require("../../orbit-core/runtime/i18n");
const { REFUSALS } = require("../../orbit-collab-core/properties");
const { sentinel, nextCount } = require("../../orbit-collab-core/windowed-list");
const { button } = require("./ui");

const DAY = 86400000;
// Install leftovers next to the plugins (a plugin's install.sh --replace keeps the previous build and stages the new one).
const INSTALL_LEFTOVER = /^\.orbit-[a-z0-9-]+-(?:backup|install)\.[A-Za-z0-9]+$/, INSTALL_DAYS = 7;
// A temporary file of an interrupted pack or account write (Git ignores it).
const TEMPORARY = /\.tmp$/, TEMPORARY_DAYS = 1;
// The device ID at the end of a per-device file name (state/devices, state/accounts, state/anchors).
const DEVICE_FILE = /--([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
const SILENT_DAYS = 180;

const nameOf = path => path.slice(path.lastIndexOf("/") + 1);
async function statOf(adapter, path) { try { return typeof adapter.stat === "function" ? await adapter.stat(path) : null; } catch { return null; } }
async function listOf(adapter, folder) { try { return await adapter.exists(folder) ? await adapter.list(folder) : { files: [], folders: [] }; } catch { return { files: [], folders: [] }; } }
// "<version>+<date>[-dev.N]": the suite version first, then the build text (dates sort as text, and a release of a date
// sorts after its development builds).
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

// Why cleaning up waits, or "".
function blocked(plugin) {
  const sync = plugin.app.plugins?.plugins?.["orbit-sync"]?.api;
  if (plugin.storeMoving) return t("The store is already moving. Please wait.");
  let running = false;
  try { running = Boolean(sync?.status?.()?.running); } catch { running = false; }
  if (running) return t("Orbit Sync is synchronizing. Try again when it has finished.");
  if (plugin.journal.errors().length) return t("Fix the collaboration journal's diagnostics before cleaning up.");
  return "";
}

// What cleaning up would do on this device: { action: "delete" | "rebuild" | "offer", what, path?, count? }.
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
  // Index snapshots of logins other than the current actor (only the actor's own is the observation baseline).
  const actor = plugin.getActor();
  for (const path of (await listOf(adapter, `${home}/index`)).files) {
    if (actor && /\.json$/.test(path) && nameOf(path) !== `${actor}.json`) items.push({ action: "delete", what: "old-index", path });
  }
  const reminders = plugin.reminderService;
  if (reminders?.legacyRetired?.() && await adapter.exists(reminders.path)) items.push({ action: "delete", what: "reminder-receipts", path: reminders.path });
  for (const what of ["journal-cache", "history-cache", "path-checks", "lifecycle", ...(plugin.isAdmin(actor) ? ["catalog"] : [])]) items.push({ action: "rebuild", what });
  const trash = await listOf(adapter, ".trash");
  if (trash.files.length || trash.folders.length) items.push({ action: "offer", what: "trash", path: ".trash", count: trash.files.length + trash.folders.length });
  return items;
}

// What the maintainer's shared step would remove: index snapshots in the store once every recently seen device runs this
// build or a newer one (no reader is left), and the per-device files of devices that are silent for 180 days.
const INDEX_MIN_BUILD = "0.0.9+2026.11.06-dev.1";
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

async function sharedItems(plugin) {
  const adapter = plugin.app.vault.adapter, now = Date.now(), items = [];
  const records = [...plugin.devices.values()].map(entry => entry.record).filter(Boolean);
  const old = records.filter(record => now - Date.parse(record.at) <= 30 * DAY && compareBuild(record.build, INDEX_MIN_BUILD) < 0);
  const index = await listOf(adapter, place("index")), snapshots = index.files.filter(path => /\.json$/.test(path));
  if (snapshots.length && old.length) items.push({ action: "wait", what: "dead-index", count: snapshots.length, devices: old.map(record => `${record.login} (${record.device.slice(0, 8)}, ${record.build})`) });
  else {
    for (const path of snapshots) items.push({ action: "delete", what: "dead-index", path, shared: true });
    // The place itself goes once nothing but its README (written by earlier builds) is left in it.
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
  const lifecycle = plugin.lifecycle || plugin.workspaceService?.documentLifecycle;
  for (const path of lifecycle?.listDeletedRecordPaths?.() || []) {
    items.push({ action: "delete", what: "dead-deleted-record", path, shared: true, kind: "deleted-record" });
  }
  return items;
}

// maintenance.status: what cleaning up would do now, and why it would wait.
async function status(plugin) {
  const admin = plugin.isAdmin(plugin.getActor());
  return { blocked: blocked(plugin), admin, device: await deviceItems(plugin), shared: admin ? await sharedItems(plugin) : [] };
}

async function remove(plugin, item) {
  const vault = plugin.app.vault, file = vault.getAbstractFileByPath?.(item.path);
  if (file) await withTimeout(vault.delete(file, true), CLEAN_OP_TIMEOUT_MS, `Delete ${item.path}`);
  else if (item.folder) await withTimeout(vault.adapter.rmdir(item.path, true), CLEAN_OP_TIMEOUT_MS, `Remove folder ${item.path}`);
  else await withTimeout(vault.adapter.remove(item.path), CLEAN_OP_TIMEOUT_MS, `Remove ${item.path}`);
}

// Rebuilds this device's caches: the journal's (resetCache, when the journal has one), the task history entries, the
// physical path checks, the document lifecycle index and, on a maintainer's device, the store catalog.
async function rebuild(plugin) {
  forgetPhysicalPaths();
  const history = plugin.workspaceService?.historyStore;
  if (history?.cachePath) {
    try { if (await plugin.app.vault.adapter.exists(history.cachePath)) await plugin.app.vault.adapter.remove(history.cachePath); } catch { /* Rewritten from the files. */ }
    history.cached = null; history.loose?.clear?.(); history.invalidate?.();
  }
  if (typeof plugin.journal.resetCache === "function") await plugin.withJournal(() => plugin.journal.resetCache());
  plugin.lifecycle?.reindex?.();
  if (plugin.isAdmin(plugin.getActor())) await plugin.writeCatalog().catch(() => false);
  await plugin.refresh();
}

// maintenance.clean: `dryRun` lists what would happen; otherwise this device's leftovers go and its caches are rebuilt,
// or with `shared: true` (maintainers) the shared step runs with Orbit Sync paused.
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
        } catch { /* Ignore non-empty folders. */ }
      }
      (plugin.lifecycle || plugin.workspaceService?.documentLifecycle)?.reindex?.();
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

// ---- Reports ----

const WHAT = Object.freeze({
  "install-leftover": "Previous plugin build left by an installer", temporary: "Temporary file of an interrupted write",
  "old-index": "Index snapshot of another login", "reminder-receipts": "Earlier reminder receipts (now in your account)",
  "journal-cache": "Journal cache", "history-cache": "Task history cache", "path-checks": "Path checks", lifecycle: "Document lifecycle index",
  catalog: "Store catalog", trash: "Obsidian's trash ({count} items)", "dead-index": "Index snapshot that no build reads any more",
  "silent-device": "File of a device silent for 180 days ({device})", "dead-index-folder": "The index folder, which no build uses any more",
  "dead-deleted-record": "Retired deleted-document log record",
});
const CHANGE = Object.freeze({ legacy: "legacy key", value: "changed value", removed: "empty, removed", format: "property format", patch: "changed value", fill: "filled",
  order: "property order", bom: "byte order mark", blank: "blank lines" });

// A kit button (ui.js button(), the markup of ui-kit.js button()).
function kitButton(parent, text, action, options = {}) { return button(parent, text, action, options); }
// A dialog footer in the kit's order: a note on the left, then a spacer, Close (quiet) and the primary action.
function footerOf(parent) { const footer = parent.createDiv({ cls: "orbit-ui-modal-footer" }); return footer; }
function kitBanner(parent, tone, message) {
  const element = parent.createDiv({ cls: "orbit-ui-banner", attr: { "data-tone": tone } });
  setIcon(element, tone === "error" ? "alert-circle" : tone === "warning" ? "alert-triangle" : tone === "success" ? "check-circle" : "info");
  element.createDiv({ text: message });
  return element;
}
// Rows drawn a page at a time while the list scrolls (windowed-list.js).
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
    catch (error) { this.clear(); kitBanner(this.section(), "error", t(error.message)); const footer = footerOf(this.contentEl); footer.createDiv({ cls: "orbit-ui-spacer" }); kitButton(footer, t("Close"), () => this.close()); }
  }
  onClose() { this.clear(); this.plugin.dialogs.delete(this); }
}

// 规范全部文档属性: the dry run's report; a maintainer applies it.
class NormalizeReportModal extends ReportModal {
  constructor(plugin) { super(plugin, t("Normalize all document properties")); }
  load() { return this.run(async () => this.show(await this.plugin.extension.normalizeAll({ dryRun: true }))); }
  show(report) {
    this.clear();
    const { totals, rows } = report, summary = this.section();
    summary.createDiv({ cls: "orbit-ui-meta", text: t("{files} documents checked · {changed} to change · {missing} with missing properties · {kept} with values to look at · {refused} left alone", totals) });
    if (!report.dryRun) kitBanner(summary, totals.skipped ? "warning" : "success", t("{written} documents changed; {skipped} skipped because they changed meanwhile or have unsaved text.", totals));
    else if (!totals.changed) kitBanner(summary, "success", t("Every document's properties are already in order."));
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
    kitButton(footer, t("Close"), () => this.close(), { quiet: true });
    if (apply) {
      const expected = Object.fromEntries(rows.map(item => [item.path, item.hash]));
      kitButton(footer, t("Apply to {count} documents", { count: totals.changed }), () => this.run(async () => this.show(await this.plugin.extension.normalizeAll({ dryRun: false, expected }))), { primary: true });
    }
  }
}

// 重建缓存并清理: the list first, then this device's clean-up; a maintainer's shared step is a second, separate button.
class MaintenanceModal extends ReportModal {
  constructor(plugin) { super(plugin, t("Rebuild caches and clean up")); }
  load() { return this.run(async () => this.show(await status(this.plugin))); }
  show(state, result = null) {
    this.clear();
    const describe = item => t(WHAT[item.what] || item.what, { count: item.count ?? 0, device: item.device || "" });
    const top = this.section();
    if (state.blocked) kitBanner(top, "warning", state.blocked);
    if (result) kitBanner(top, result.failed.length ? "warning" : "success", result.failed.length
      ? t("{removed} removed; {failed} could not be removed: {files}", { removed: result.removed.length, failed: result.failed.length, files: result.failed.slice(0, 3).map(item => item.path).join(", ") })
      : t("{removed} removed; caches rebuilt.", { removed: result.removed.length }));
    top.createDiv({ cls: "orbit-ui-field-help", text: t("Only this device's leftovers go and only caches are rebuilt. Shared history, records, other devices' files and your settings stay.") });
    const local = state.device.filter(item => item.action !== "offer"), offers = state.device.filter(item => item.action === "offer");
    const device = this.section(t("This device"));
    this.ends.push(windowed(device, local, (parent, item) => row(parent, describe(item), item.path || (item.action === "rebuild" ? t("Rebuilt") : ""))));
    for (const item of offers) {
      const element = row(device, describe(item), t("Empty it yourself when you no longer need what it holds."));
      if (typeof this.app.showInFolder === "function") kitButton(element, t("Show in folder"), () => this.app.showInFolder(item.path), { quiet: true, small: true });
    }
    if (state.admin) {
      const shared = this.section(t("Shared files (maintainers)"));
      const waits = state.shared.filter(item => item.action === "wait"), removals = state.shared.filter(item => item.action === "delete");
      for (const item of waits) kitBanner(shared, "info", t("{count} index snapshot(s) stay until these devices run this build: {devices}", { count: item.count, devices: item.devices.join(", ") }));
      if (!removals.length && !waits.length) shared.createDiv({ cls: "orbit-ui-empty", text: t("Nothing to remove.") });
      this.ends.push(windowed(shared, removals, (parent, item) => row(parent, describe(item), item.path)));
      if (removals.length) kitButton(shared.createDiv({ cls: "orbit-ui-list-actions" }), t("Remove {count} shared file(s) in one commit", { count: removals.length }),
        () => this.run(async () => { await clean(this.plugin, { dryRun: false, shared: true }); this.show(await status(this.plugin)); }), { danger: true });
    }
    const footer = footerOf(this.contentEl);
    footer.createDiv({ cls: "orbit-ui-spacer" });
    kitButton(footer, t("Close"), () => this.close(), { quiet: true });
    if (!state.blocked && !result) kitButton(footer, t("Clean up this device"), () => this.run(async () => { const done = await clean(this.plugin, { dryRun: false }); this.show(await status(this.plugin), done); }), { primary: true });
  }
}

module.exports = { status, clean, compareBuild, withTimeout, NormalizeReportModal, MaintenanceModal };
