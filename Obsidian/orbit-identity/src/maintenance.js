"use strict";

const { place, rootOf, currentLayout, temporaryPath } = require("../../orbit-collab-core/store-layout");
const { generatedPage } = require("../../orbit-collab-core/store-pages");
const { walk, removeEmptyFolder } = require("../../orbit-collab-core/store-move");
const { forgetPhysicalPaths } = require("../../orbit-collab-core/markdown");
const { t } = require("../../orbit-core/runtime/i18n");
const { validLogin } = require("../../orbit-core/runtime/login");
const { REFUSALS } = require("../../orbit-collab-core/properties");
const { OrbitModal, fail, refuse, div, span, pluginApi, openNote, button, banner, listRow, windowed, messageOf } = require("./ui");
const { waitForSyncPause } = require("./store-ops");

const DAY = 86400000;
const INSTALL_LEFTOVER = /^\.orbit-[a-z0-9-]+-(?:backup|install)\.[A-Za-z0-9]+$/;
const DEVICE_FILE = /--([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
const INDEX_MIN_BUILD = "0.0.9+2026.11.06-dev.1";
const README_MIN_BUILD = "0.0.9+2026.12.03-dev.17";
const SYNC_PAUSE_MS = 30000;
const CLEAN_OP_MS = 15000;
const SILENT_DAYS = 180;

const nameOf = p => p.slice(p.lastIndexOf("/") + 1);
const statMtime = stat => require("../../orbit-core/storage/vault-paths").statMtimeMs(stat);
const statOf = async (a, p) => { try { return typeof a.stat === "function" ? await a.stat(p) : null; } catch { return null; } };
const listOf = async (a, dir) => { try { return await a.exists(dir) ? await a.list(dir) : { files: [], folders: [] }; } catch { return { files: [], folders: [] }; } };
const walkSafe = async (a, dir) => { try { return await walk(a, dir); } catch { return { files: [] }; } };

function compareBuild(a, b) {
  const [va = "", da = ""] = String(a || "").split("+");
  const [vb = "", db = ""] = String(b || "").split("+");
  const [ca = "", preA = ""] = va.split("-", 2);
  const [cb = "", preB = ""] = vb.split("-", 2);
  const pa = ca.split(".").map(Number);
  const pb = cb.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  const tag = s => (!s ? "~" : s.replace(/\.(\d+)/g, (_, n) => `.${n.padStart(6, "0")}`));
  if (tag(preA) !== tag(preB)) return tag(preA) < tag(preB) ? -1 : 1;
  const date = s => s.replace(/-dev\.(\d+)$/, (_, n) => `-dev.${n.padStart(6, "0")}`).replace(/^([\d.]+)$/, "$1-~");
  return date(da) < date(db) ? -1 : date(da) > date(db) ? 1 : 0;
}

function withTimeout(promise, ms, label) {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms.`)), ms); }),
  ]).finally(() => { if (timer !== null) clearTimeout(timer); });
}

function blocked(plugin) {
  if (plugin.storeMoving) return t("The store is already moving. Please wait.");
  try { if (pluginApi(plugin.app, "orbit-sync")?.status?.()?.running) return t("Orbit Sync is synchronizing. Try again when it has finished."); } catch {}
  return plugin.journal.errors().length ? t("Fix the collaboration journal's diagnostics before cleaning up.") : "";
}

async function deviceItems(plugin) {
  const app = plugin.app, adapter = app.vault.adapter, now = Date.now(), items = [];
  const plugins = `${app.vault.configDir}/plugins`;
  for (const folder of (await listOf(adapter, plugins)).folders) {
    if (!INSTALL_LEFTOVER.test(nameOf(folder))) continue;
    const mt = statMtime(await statOf(adapter, folder));
    if (Number.isFinite(mt) && now - mt > 7 * DAY) items.push({ action: "delete", what: "install-leftover", path: folder, folder: true });
  }
  for (const p of (await walkSafe(adapter, rootOf(currentLayout()))).files.filter(temporaryPath)) {
    const mt = statMtime(await statOf(adapter, p));
    if (Number.isFinite(mt) && now - mt > DAY) items.push({ action: "delete", what: "temporary", path: p });
  }
  const actor = plugin.getActor();
  for (const p of (await listOf(adapter, `${plugins}/orbit-identity/index`)).files) {
    const login = /^(.+)\.json$/.exec(nameOf(p))?.[1];
    if (actor && login && validLogin(login) && login !== actor) items.push({ action: "delete", what: "old-index", path: p });
  }
  const rem = plugin.reminderService;
  if (rem?.legacyRetired?.() && await adapter.exists(rem.path)) items.push({ action: "delete", what: "reminder-receipts", path: rem.path });
  for (const what of ["journal-cache", "history-cache", "path-checks", "lifecycle", ...(plugin.isAdmin(actor) ? ["catalog"] : [])]) items.push({ action: "rebuild", what });
  const trash = await listOf(adapter, ".trash");
  const count = trash.files.length + trash.folders.length;
  if (count) items.push({ action: "offer", what: "trash", path: ".trash", count });
  return items;
}

async function removableReadme(app, layout, path) {
  const text = await app.vault.adapter.read(path).catch(() => null);
  return generatedPage(layout, path, text) && !app.workspace?.getLeavesOfType?.("markdown")?.some(leaf => leaf.view?.file?.path === path);
}

async function sharedItems(plugin) {
  const adapter = plugin.app.vault.adapter, now = Date.now(), items = [];
  const layout = currentLayout(), root = rootOf(layout);
  const { readDeviceActivity, recentDevices } = require("./device-activity");
  await readDeviceActivity(plugin, now);
  const recent = recentDevices(plugin.devices, now);
  const olderThan = min => recent.filter(r => compareBuild(r.build, min) < 0);
  const oldDev = list => list.map(r => `${r.login} (${r.device.slice(0, 8)}, ${r.build})`);
  const tree = await walk(adapter, root).catch(() => null);
  if (!tree) return [{ action: "wait", what: "unreadable", path: root, error: t("Orbit could not list all shared folders, so nothing was removed.") }];
  const index = place("index"), devices = place("devices"), anchors = place("anchors");
  const accounts = place("accounts") + "/", diagnostics = place("diagnostics") + "/";
  const parent = p => p.slice(0, p.lastIndexOf("/"));
  const entries = tree.files.filter(p => parent(p) === index);
  const snapshots = entries.filter(p => /\.json$/.test(p));
  const oldIndex = olderThan(INDEX_MIN_BUILD);
  if (snapshots.length && oldIndex.length) items.push({ action: "wait", what: "dead-index", count: snapshots.length, devices: oldDev(oldIndex) });
  else for (const p of snapshots) items.push({ action: "delete", what: "dead-index", path: p, shared: true });
  const files = new Map(), own = plugin.deviceId();
  for (const p of tree.files) {
    if (parent(p) !== devices && parent(p) !== anchors && !p.startsWith(accounts) && !p.startsWith(diagnostics)) continue;
    const dev = DEVICE_FILE.exec(p)?.[1];
    if (dev && dev !== own) files.set(dev, [...(files.get(dev) || []), p]);
  }
  const active = new Set(recentDevices(plugin.devices, now, SILENT_DAYS * DAY).map(r => r.device));
  for (const [dev, paths] of files) {
    if (active.has(dev)) continue;
    let silent = true;
    for (const p of paths) {
      const mt = statMtime(await statOf(adapter, p));
      if (!Number.isFinite(mt) || now - mt <= SILENT_DAYS * DAY) { silent = false; break; }
    }
    if (silent) for (const p of paths) items.push({ action: "delete", what: "silent-device", path: p, device: dev.slice(0, 8), shared: true });
  }
  const readmes = [];
  for (const p of tree.files.filter(f => nameOf(f) === "README.md" && f !== `${root}/README.md`)) {
    if (await removableReadme(plugin.app, layout, p)) readmes.push(p);
  }
  if (readmes.length) {
    const oldReadme = olderThan(README_MIN_BUILD);
    if (oldReadme.length) items.push({ action: "wait", what: "store-readme", count: readmes.length, devices: oldDev(oldReadme) });
    else for (const p of readmes) items.push({ action: "delete", what: "store-readme", path: p, shared: true });
  }
  for (const p of plugin.lifecycle?.listDeletedRecordPaths?.() || []) items.push({ action: "delete", what: "dead-deleted-record", path: p, shared: true, kind: "deleted-record" });
  if (tree.folders.includes(index) && !tree.folders.some(p => parent(p) === index)) {
    const deletions = new Set(items.filter(i => i.action === "delete").map(i => i.path));
    if (entries.every(p => deletions.has(p))) items.push({ action: "delete", what: "dead-index-folder", path: index, folder: true, shared: true });
  }
  return items;
}

async function status(plugin) {
  const admin = plugin.isAdmin(plugin.getActor());
  const health = plugin.references?.monitorValue?.healthValue || null;
  return {
    blocked: blocked(plugin), admin, device: await deviceItems(plugin), shared: admin ? await sharedItems(plugin) : [],
    lifecycle: health ? { state: health.state, at: health.at, needPerson: health.needPerson, line: plugin.references.monitorValue.healthLine() } : null,
  };
}

async function rebuild(plugin) {
  forgetPhysicalPaths();
  const h = plugin.workspaceService?.historyStore;
  if (h?.cachePath) {
    try { if (await plugin.app.vault.adapter.exists(h.cachePath)) await plugin.app.vault.adapter.remove(h.cachePath); } catch {}
    h.cached = null;
    h.loose?.clear?.();
    h.invalidate?.();
  }
  await plugin.workspaceService?.forgetSourceCache?.();
  if (typeof plugin.journal.resetCache === "function") await plugin.withJournal(() => plugin.journal.resetCache());
  await plugin.moves?.clearIndex?.();
  plugin.lifecycle?.reindex?.();
  if (plugin.isAdmin(plugin.getActor())) await plugin.writeCatalog().catch(() => false);
  await plugin.refresh();
}

async function removeItem(app, item) {
  const { adapter } = app.vault, { path } = item;
  if (item.what === "store-readme" && !await removableReadme(app, currentLayout(), path)) return false;
  if (item.what === "dead-index-folder") return withTimeout(removeEmptyFolder(adapter, path), CLEAN_OP_MS, `Prune ${path}`);
  const op = item.what === "install-leftover" ? adapter.rmdir(path, true) : adapter.remove(path);
  await withTimeout(op, CLEAN_OP_MS, `Remove ${path}`);
  return true;
}

async function clean(plugin, { dryRun = true, shared = false } = {}) {
  if (typeof dryRun !== "boolean" || typeof shared !== "boolean") throw refuse(t("maintenance.clean takes dryRun and shared (true or false)."), "INVALID_ARGUMENT");
  const actor = plugin.getActor();
  if (!actor) throw refuse(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."), "NOT_READY");
  if (shared && !plugin.isAdmin(actor)) throw refuse(t("Only a maintainer can clean up shared files."), "FORBIDDEN");
  const items = shared ? await sharedItems(plugin) : await deviceItems(plugin);
  if (dryRun) return { dryRun, shared, blocked: blocked(plugin), items };
  const reason = blocked(plugin);
  if (reason) throw refuse(reason, "NOT_READY");
  if (plugin.cleaning) throw refuse(t("Orbit is already cleaning up. Please wait."), "CONFLICT");
  plugin.cleaning = true;
  const spanLog = plugin.logger?.span?.("maintenance.clean", { shared });
  const done = [], failed = [];
  const sync = shared ? pluginApi(plugin.app, "orbit-sync") : null;
  let paused = false;
  try {
    if (shared) {
      plugin.workspaceService.assertWrite();
      if (typeof sync?.pause !== "function" || typeof sync?.resume !== "function") {
        fail("Orbit Sync must sync this device to clean up shared files, so the team receives them as one commit.");
      }
      if (!sync.status?.()?.paused) {
        await withTimeout(sync.pause(0), SYNC_PAUSE_MS, "Orbit Sync pause");
        await waitForSyncPause(sync, plugin, SYNC_PAUSE_MS, t("Orbit Sync did not pause, so nothing was removed."));
        paused = true;
      }
    }
    const vault = plugin.app.vault;
    for (const item of items.filter(e => e.action === "delete")) {
      try {
        if (await removeItem(plugin.app, item)) done.push(item);
      } catch (error) {
        failed.push({ ...item, error: error.message });
      }
    }
    failed.push(...items.filter(i => i.error));
    if (shared && done.some(i => i.kind === "deleted-record")) {
      const dirs = new Set(done.filter(i => i.kind === "deleted-record" && i.path.includes("/")).map(i => i.path.slice(0, i.path.lastIndexOf("/"))));
      for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
        try {
          await withTimeout(removeEmptyFolder(vault.adapter, dir), CLEAN_OP_MS, `Prune ${dir}`);
        } catch {}
      }
      plugin.lifecycle?.reindex?.();
    }
    if (!shared) await withTimeout(rebuild(plugin), SYNC_PAUSE_MS, "Maintenance rebuild");
    spanLog?.end?.({ removed: done.length, failed: failed.length });
    if (failed.length) plugin.logger?.warn?.("maintenance.clean-failed", { shared, failed: failed.length, paths: failed.slice(0, 5).map(i => i.path) });
    return { dryRun, shared, removed: done, failed, rebuilt: shared ? [] : items.filter(i => i.action === "rebuild").map(i => i.what) };
  } finally {
    plugin.cleaning = false;
    if (paused) {
      try { await withTimeout(sync.resume(), SYNC_PAUSE_MS, "Orbit Sync resume"); }
      catch (error) { plugin.setIssue("store", new Error(t("Resume Orbit Sync by hand: {error}", { error: error.message }))); }
    }
  }
}

const WHAT = Object.freeze({
  "install-leftover": "Previous plugin build left by an installer", temporary: "Temporary file of an interrupted write",
  "old-index": "Index snapshot of another login", "reminder-receipts": "Earlier reminder receipts (now in your account)",
  "journal-cache": "Journal cache", "history-cache": "Task history cache", "path-checks": "Path checks",
  lifecycle: "Document lifecycle index", catalog: "Store catalog", trash: "Obsidian's trash ({count} items)",
  "dead-index": "Index snapshot that no build reads any more", "silent-device": "File of a device silent for 180 days ({device})",
  "dead-index-folder": "The index folder, which no build uses any more", "dead-deleted-record": "Retired deleted-document log record",
  "store-readme": "Generated README of a store folder",
});
const WAITS = Object.freeze({
  "dead-index": "{count} index snapshot(s) stay until these devices run this build: {devices}",
  "store-readme": "{count} generated README file(s) stay until these devices run this build: {devices}",
});
const CHANGE = Object.freeze({
  legacy: "legacy key", value: "changed value", removed: "empty, removed", format: "property format",
  patch: "changed value", fill: "filled", order: "property order", bom: "byte order mark", blank: "blank lines", callout: "review callout",
});
const FINDING = Object.freeze({
  dangling: "Records that point to a document gone without a trace", "dangling-record": "Records that point to a record that no longer exists",
  orphan: "Records whose owner is gone", "orphan-attachment": "Attachments that no note or canvas uses",
  cycle: "Chains of tasks that lead to no live document", leak: "Items whose documents were archived or deleted elsewhere",
  "stale-operation": "Operations left planned for more than 7 days", "partial-operation": "Operations that ended with problems",
  forked: "Archived copies of pages that live on under another name",
  "held-records": "Records this device cannot read; what they point to is unknown, so nothing is collected for them",
  "unreadable-operation": "Operation records that could not be read",
});

class ReportModal extends OrbitModal {
  constructor(plugin, title) { super(plugin); this.title = title; }
  onOpen() { super.onOpen(); this.frame(this.title); void this.load(); }
  async run(work) {
    this.clear();
    this.empty(this.section(), t("Working…"));
    try {
      await work();
    } catch (error) {
      if (this.closed) return;
      this.clear();
      banner(this.section(), "error", t(error.message));
      this.closeFooter();
    }
  }
}

class NormalizeReportModal extends ReportModal {
  constructor(plugin) { super(plugin, t("Normalize all document properties")); }
  load() { return this.run(async () => this.show(await this.plugin.extension.normalizeAll({ dryRun: true }))); }
  show(report) {
    if (this.closed) return;
    this.clear();
    const { totals, rows } = report, summary = this.section();
    div(summary, "orbit-ui-meta", t("{files} documents checked · {changed} to change · {missing} with missing properties · {kept} with values to look at · {refused} left alone", totals));
    if (!report.dryRun) banner(summary, totals.skipped ? "warning" : "success", t("{written} documents changed; {skipped} skipped because they changed meanwhile or have unsaved text.", totals));
    else if (!totals.changed) banner(summary, "success", t("Every document's properties are already in order."));
    this.help(summary, t("Only the properties change: the order, the format and legacy keys. Text, dates and people are never guessed; missing ones are only listed."));
    const list = this.section(t("Documents"));
    if (!rows.length) this.empty(list, t("Nothing to report."));
    this.ends.push(windowed(list, rows, (parent, item) => {
      const parts = [
        ...item.changes.map(c => (c.key ? `${c.key}: ${t(CHANGE[c.what] || c.what)}` : t(CHANGE[c.what] || c.what))),
        ...(item.missing.length ? [t("Missing: {keys}", { keys: item.missing.join(", ") })] : []),
        ...(item.kept.length ? [t("Look at: {keys}", { keys: item.kept.join(", ") })] : []),
        ...(item.refused ? [t("Left alone: {reason}", { reason: t(REFUSALS[item.refused] || item.refused) })] : []),
        ...(item.skipped ? [t("Skipped: it changed meanwhile or has unsaved text")] : []),
      ];
      listRow(parent, item.path, parts.join(" · ")).el.addEventListener("click", () => {
        const file = this.app.vault.getAbstractFileByPath(item.path);
        if (file) openNote(this.plugin, file);
      });
    }, this.modalEl));
    const apply = report.dryRun && totals.changed && this.plugin.isAdmin(this.plugin.getActor());
    const f = this.closeFooter(el => { if (report.dryRun && totals.changed && !apply) span(el, "orbit-ui-meta", t("A maintainer applies these changes.")); });
    if (apply) {
      const expected = Object.fromEntries(rows.map(i => [i.path, i.hash]));
      button(f, t("Apply to {count} documents", { count: totals.changed }), () => this.run(async () => this.show(await this.plugin.extension.normalizeAll({ dryRun: false, expected }))), { primary: true });
    }
  }
}

class MaintenanceModal extends ReportModal {
  constructor(plugin) { super(plugin, t("Rebuild caches and clean up")); }
  load() { return this.run(async () => this.show(await status(this.plugin))); }
  journalSection() {
    let held = null;
    try { held = this.plugin.journal?.held?.() || null; } catch {}
    if (!held) return;
    const sec = this.section(t("Shared log"));
    sec.dataset.section = "journal";
    if (!(held.records.length + held.files.length + held.ignored.length)) {
      this.empty(sec, t("Every record and file of the shared log reads normally."));
      return;
    }
    const newer = held.records.some(e => e.hold === "newer") || held.files.some(e => e.kind === "newer");
    this.help(
      sec,
      t(
        "{records} record(s) set aside, {files} file(s) that cannot be read, {ignored} stray file(s) or folder(s) ignored. Everything else keeps working.",
        { records: held.records.length, files: held.files.length, ignored: held.ignored.length },
      ),
    );
    this.help(
      sec,
      newer
        ? t("Some of them were written by a newer Orbit build: update Orbit on this device to read them.")
        : t("A maintainer can repair or remove the listed files with Git; the records come back by themselves."),
    );
    const holder = div(sec);
    const draw = (by = {}) => {
      const who = p => (by[p] ? ` · ${t("added by {who}", { who: by[p] })}` : "");
      const entries = [
        ...held.records.map(e => [t("Record {key}", { key: e.key }), t(e.reason)]),
        ...held.files.map(e => [e.path, t(e.reason) + who(e.path)]),
        ...held.ignored.map(e => [e.path, t("Ignored: {reason}", { reason: t(e.reason) }) + who(e.path)]),
      ];
      holder.empty();
      this.ends.push(windowed(holder, entries, (p, [title, meta]) => listRow(p, title, meta), this.modalEl));
    };
    draw();
    void this.plugin.journal.addedBy?.([...held.files, ...held.ignored].map(e => e.path))?.then(by => { if (!this.closed) draw(by); }).catch(() => {});
  }
  lifecycleSection() {
    const service = this.plugin.referencesService?.();
    if (!service) return;
    const sec = this.section(t("Document lifecycle"));
    sec.dataset.section = "lifecycle";
    this.help(sec, t("Archives and deletions keep track of what belonged to the documents. Whatever a person wrote waits here for a decision; only derived data is collected."));
    const health = service.monitor?.()?.healthLine?.();
    if (health) this.help(sec, health, { "data-field": "lifecycle-health" });
    const holder = div(sec);
    this.empty(holder, t("Working…"));
    void service.scan().then(report => {
      if (this.closed) return;
      holder.empty();
      const entries = Object.entries(report.counts || {}).filter(([type]) => type !== "unused-file");
      if (!entries.length) { this.empty(holder, t("Nothing to review.")); return; }
      const list = div(holder, "orbit-ui-list");
      for (const [type, count] of entries) listRow(list, t(FINDING[type] || type), String(count));
      const actions = div(holder, "orbit-ui-list-actions");
      if (report.counts.leak) {
        button(actions, t("Review {count} item(s)", { count: report.counts.leak }), async () => {
          const impact = await service.settleImpact({});
          const choices = await require("../../orbit-collab-core/lifecycle-dialog").openImpactDialog(service, { action: "archive", paths: [], impact, mode: "settle" });
          if (choices) await this.run(async () => { await service.settle({ choices, dryRun: false, shown: impact }); this.show(await status(this.plugin)); });
        }, { primary: true });
      }
      const partial = (report.findings || []).filter(f => f.type === "partial-operation");
      if (partial.length) {
        button(actions, t("Try again ({count})", { count: partial.length }), () => this.run(async () => {
          const failures = [];
          for (const f of partial) {
            try {
              const result = await service.retry(f.operation);
              if (result.state === "partial") failures.push(...result.errors.map(e => t(e.error)));
            } catch (error) { failures.push(messageOf(error)); }
          }
          this.show(await status(this.plugin));
          if (!this.closed && failures.length) banner(this.section(), "warning", t("Done with problems: {errors}", { errors: [...new Set(failures)].slice(0, 3).join("; ") }));
        }), { primary: !report.counts.leak });
      }
      button(actions, t("Collect derived data"), () => this.run(async () => { await service.collect({ dryRun: false }); this.show(await status(this.plugin)); }), { quiet: true });
    }).catch(error => { if (!this.closed) { holder.empty(); banner(holder, "warning", messageOf(error)); } });
  }
  show(state, result = null) {
    if (this.closed) return;
    this.clear();
    const describe = item => t(WHAT[item.what] || item.what, { count: item.count ?? 0, device: item.device || "" });
    const top = this.section();
    if (state.blocked) banner(top, "warning", state.blocked);
    if (result) {
      banner(top, result.failed.length ? "warning" : "success", result.failed.length
        ? t("{removed} removed; {failed} could not be removed: {files}", { removed: result.removed.length, failed: result.failed.length, files: result.failed.slice(0, 3).map(i => i.path).join(", ") })
        : t("{removed} removed; caches rebuilt.", { removed: result.removed.length }));
    }
    this.help(top, t("Only this device's leftovers go and only caches are rebuilt. Shared history, records, other devices' files and your settings stay."));
    const device = this.section(t("This device"));
    this.ends.push(windowed(device, state.device.filter(i => i.action !== "offer"), (p, item) => listRow(p, describe(item), item.path || (item.action === "rebuild" ? t("Rebuilt") : "")), this.modalEl));
    for (const item of state.device.filter(i => i.action === "offer")) {
      const { el } = listRow(device, describe(item), t("Empty it yourself when you no longer need what it holds."));
      if (typeof this.app.showInFolder === "function") button(el, t("Show in folder"), () => this.app.showInFolder(item.path), { quiet: true, small: true });
    }
    this.journalSection();
    this.lifecycleSection();
    if (state.admin) {
      const shared = this.section(t("Shared files (maintainers)"));
      const waits = state.shared.filter(i => i.action === "wait"), removals = state.shared.filter(i => i.action === "delete");
      for (const item of waits) {
        if (item.error) banner(shared, "warning", item.error);
        else banner(shared, "info", t(WAITS[item.what], { count: item.count, devices: item.devices.join(", ") }));
      }
      if (!removals.length && !waits.length) this.empty(shared, t("Nothing to remove."));
      this.ends.push(windowed(shared, removals, (p, item) => listRow(p, describe(item), item.path), this.modalEl));
      if (removals.length) {
        button(div(shared, "orbit-ui-list-actions"), t("Remove {count} shared file(s) in one commit", { count: removals.length }),
          () => this.run(async () => {
            const result = await clean(this.plugin, { dryRun: false, shared: true });
            if (result.failed.length) throw new Error(result.failed[0].error);
            this.show(await status(this.plugin));
          }), { danger: true });
      }
    }
    const f = this.closeFooter();
    if (!state.blocked && !result) {
      button(f, t("Clean up this device"), () => this.run(async () => { const done = await clean(this.plugin, { dryRun: false }); this.show(await status(this.plugin), done); }), { primary: true });
    }
  }
}

module.exports = { status, clean, compareBuild, withTimeout, NormalizeReportModal, MaintenanceModal };
