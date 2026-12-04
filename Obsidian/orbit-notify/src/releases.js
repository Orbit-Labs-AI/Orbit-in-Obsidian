"use strict";
const { Modal, ButtonComponent } = require("obsidian");
const { rowId } = require("../../orbit-collab-core/notifications");
const { archivedPath, protectedPath, safePath, digest } = require("../../orbit-collab-core/markdown");
const { validLogin } = require("../../orbit-core/runtime/login");
const { place } = require("../../orbit-collab-core/store-layout");
const { openPlace } = require("../../orbit-collab-core/reveal");
const { t } = require("../../orbit-core/runtime/i18n");
const { RELEASES, DAY, HASH, isObj, safely } = require("./common");

const RELEASE_FILE = /^([a-z0-9][a-z0-9-]{0,63})-v(\d{1,4}\.\d{1,4}\.\d{1,6})\.json$/;
const RELEASE_KEYS = "at,build,by,guide,notes,plugins,schema,summary,title,tool,version";
const PROMPT_MAX = 8000, RELEASES_MAX_AGE_MS = 600000, RELEASE_RETRY_MS = 60000, RELEASE_RECORD_MAX_BYTES = 16384, RELEASES_LISTED_MAX = 50;

function parseSemver(value) {
  const clean = String(value || "0").trim().replace(/\+.*$/, ""), dash = clean.indexOf("-");
  const core = (dash >= 0 ? clean.slice(0, dash) : clean).split(".").map(n => (/^\d+$/.test(n) ? Number(n) : 0));
  return { core: [core[0] || 0, core[1] || 0, core[2] || 0], pre: dash >= 0 && clean.slice(dash + 1) ? clean.slice(dash + 1).split(".") : [] };
}

function compareVersions(a, b) {
  const x = parseSemver(a), y = parseSemver(b);
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] > y.core[i] ? 1 : -1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    if (i >= x.pre.length) return -1;
    if (i >= y.pre.length) return 1;
    const px = x.pre[i], py = y.pre[i], nx = /^\d+$/.test(px), ny = /^\d+$/.test(py);
    if (nx && ny && Number(px) !== Number(py)) return Number(px) > Number(py) ? 1 : -1;
    if (nx !== ny) return nx ? -1 : 1;
    if (px !== py) return px < py ? -1 : 1;
  }
  return 0;
}

function compareBuilds(a, b) {
  const parse = v => { const m = /^(\d+)\.(\d+)\.(\d+)\+(\d{4})\.(\d{2})\.(\d{2})(?:-dev(?:\.(\d+))?)?$/.exec(String(v || "")); return m ? [...m.slice(1, 7).map(Number), m[0].includes("-dev") ? Number(m[7] || 0) : Infinity] : null; };
  const x = parse(a), y = parse(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}

function trustedRelease(record, history, maintainers) {
  if (!record || !maintainers.includes(record.by) || !history?.length) return false;
  const adds = history.filter(c => c.status === "A");
  return adds.length > 0 && adds.every(c => c.login === record.by) && history.every(c => c.login && maintainers.includes(c.login));
}

function validRelease(value, name) {
  const match = RELEASE_FILE.exec(name), text = (v, max) => typeof v === "string" && v.length <= max;
  const keys = isObj(value) ? Object.keys(value).filter(k => k !== "prompt").sort().join(",") : "";
  if (!match || keys !== RELEASE_KEYS || value.schema !== 1) return null;
  if (value.prompt !== undefined && !(typeof value.prompt === "string" && value.prompt.trim() && value.prompt.length <= PROMPT_MAX)) return null;
  if (value.tool !== match[1] || value.version !== match[2] || !text(value.build, 64) || !validLogin(value.by) || !text(value.title, 120) || !value.title.trim() || !text(value.summary, 200)) return null;
  if (!text(value.at, 40) || !Number.isFinite(Date.parse(value.at))) return null;
  if (!["notes", "guide"].every(k => text(value[k], 1024) && (!value[k] || (safePath(value[k]) && /\.md$/i.test(value[k]))))) return null;
  const plugins = value.plugins;
  if (!isObj(plugins) || Object.keys(plugins).length > 30 || Object.entries(plugins).some(([id, v]) => !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) || !/^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(v))) return null;
  return {
    schema: 1, tool: value.tool, version: value.version, build: value.build, plugins: { ...plugins },
    at: value.at, by: value.by, title: value.title.trim(), summary: value.summary, notes: value.notes, guide: value.guide,
    ...(value.prompt ? { prompt: value.prompt } : {}),
  };
}

class Releases {
  invalidateReleases() { this.releasesMemo = this.releasesRun = null; this.statsVersion = (this.statsVersion || 0) + 1; }
  releases({ force = false } = {}) {
    if (force) this.releasesMemo = null;
    return (this.releasesRun ||= this.readReleases({ force }).finally(() => { this.releasesRun = null; }));
  }

  async readReleases({ force = false } = {}) {
    const now = Date.now(), memo = this.releasesMemo;
    if (!force && memo && now - memo.at < RELEASES_MAX_AGE_MS && !(this.nextReleaseRetry && now >= this.nextReleaseRetry)) return memo.rows;
    const adapter = this.app?.vault?.adapter, folder = place("releases"), cache = (this.releaseCache ||= new Map());
    const remember = rows => ((this.releasesMemo = { at: now, rows }), rows);
    try { if (!adapter?.getBasePath?.() || !await adapter.exists(folder)) return remember([]); } catch { return []; }
    const maintainers = await this.maintainerLogins();
    if (!maintainers.length) return [];
    let files = [];
    try {
      files = ((await adapter.list(folder)).files || []).map(path => ({ path, match: RELEASE_FILE.exec(path.slice(folder.length + 1)) }))
        .filter(i => i.match).sort((a, b) => a.match[1].localeCompare(b.match[1]) || compareVersions(a.match[2], b.match[2]) || a.path.localeCompare(b.path))
        .slice(-RELEASES_LISTED_MAX).map(i => i.path);
    } catch {}
    const read = async path => {
      try {
        const stat = await adapter.stat(path), stamp = `${stat?.mtime}:${stat?.size}`;
        let entry = cache.get(path);
        if (entry?.stamp !== stamp) {
          if (!(stat?.size <= RELEASE_RECORD_MAX_BYTES)) throw new Error("Release record too large.");
          const text = await adapter.read(path);
          entry = { stamp, text, record: validRelease(JSON.parse(text), path.slice(folder.length + 1)) };
          cache.set(path, entry);
        }
        return entry.record ? { path, entry, key: digest(JSON.stringify([path, entry.text, maintainers])) } : null;
      } catch { cache.delete(path); return null; }
    };
    const listed = (await Promise.all(files.map(read))).filter(Boolean);
    const trusted = this.trustedReleases(), retry = (this.releaseRetry ||= new Map()), refused = (this.releaseRefused ||= new Set());
    const pending = listed.filter(i => !trusted.has(i.key) && !refused.has(i.key) && !(retry.get(i.path) > now));
    let retryAt = 0;
    if (pending.length) {
      let history = null;
      const span = this.logger?.span?.("notify.releases");
      try { history = await (await this.gitReader()).folderHistory(folder); } catch {}
      span?.end?.({ records: pending.length });
      for (const item of pending) {
        const list = history?.get(item.path);
        if (!list?.length) { const until = now + RELEASE_RETRY_MS; retry.set(item.path, until); retryAt = retryAt ? Math.min(retryAt, until) : until; continue; }
        if (trustedRelease(item.entry.record, list, maintainers)) trusted.add(item.key); else refused.add(item.key);
      }
      this.saveTrustedReleases(trusted);
    }
    this.nextReleaseRetry = retryAt;
    return remember(listed.filter(i => trusted.has(i.key)).map(i => ({ ...i.entry.record, path: i.path })));
  }

  trustedReleases() {
    if (this.trusted) return this.trusted;
    const value = safely(() => this.app.loadLocalStorage?.(RELEASES) ?? null);
    return (this.trusted = new Set(Array.isArray(value?.keys) ? value.keys.filter(k => HASH.test(k)).slice(-100) : []));
  }
  saveTrustedReleases(set) { safely(() => this.app.saveLocalStorage?.(RELEASES, { keys: [...set].slice(-100) })); }

  upToDate(record) {
    const plugins = this.app.plugins || {};
    if (/-dev(?:\.\d+)?$/.test(record.build || "")) {
      const running = safely(() => plugins.plugins?.["orbit-identity"]?.api?.build || "", "");
      if (running) return compareBuilds(running, record.build) >= 0;
      if (plugins.plugins?.["orbit-identity"] || plugins.manifests?.["orbit-identity"] || plugins.enabledPlugins?.has?.("orbit-identity")) return true;
    }
    return Object.entries(record.plugins).every(([id, version]) => {
      const installed = plugins.manifests?.[id];
      if (!installed) return true;
      const running = plugins.plugins?.[id]?.manifest?.version;
      return compareVersions(installed.version, version) >= 0 && (running === undefined || compareVersions(running, version) >= 0);
    });
  }

  async releaseRows(actor) {
    const newest = new Map();
    for (const rec of await this.releases()) {
      const top = newest.get(rec.tool);
      if (!top || compareVersions(rec.version, top.version) > 0) newest.set(rec.tool, rec);
    }
    return [...newest.values()].filter(r => !this.upToDate(r)).map(r => ({
      id: rowId(actor, "release-update", r.tool, r.version), kind: "release", targetId: r.path, category: "release-update",
      reason: "Update available", title: r.title, sourcePath: r.notes || "", due: "", sender: r.by,
    }));
  }

  async ingestReleases(actor, api, { force = false } = {}) {
    if (!this.delivery) return;
    const rows = (await this.releases({ force })).filter(r => r.by !== actor)
      .map(r => ({ id: rowId(actor, "release", r.tool, r.version), group: `release:${r.tool}:${r.version}`, kind: "release", reason: "release-published", sender: r.by, senders: [r.by], path: r.path, line: 0, at: Date.parse(r.at), count: 1 }))
      .filter(r => !this.delivery.receipt(actor, r.id) && Number.isFinite(r.at));
    if (!rows.length) return;
    const fresh = rows.filter(r => Date.now() - r.at < 7 * DAY), old = rows.filter(r => Date.now() - r.at >= 7 * DAY);
    if (fresh.length) await this.delivery.ingest(actor, { rows: fresh }, api);
    if (old.length) await this.delivery.ingest(actor, { rows: old, quiet: true }, api);
  }

  releaseOf(path) { const e = this.releaseCache?.get(path); return e?.record ? { ...e.record, path } : null; }

  async openRelease(path, which = "notes", event = null) {
    const target = this.releaseOf(path)?.[which];
    if (!target) throw new Error("This release record is no longer available.");
    const file = typeof target === "string" && safePath(target) && !protectedPath(target) && !archivedPath(target, this.app) ? this.app.vault.getAbstractFileByPath(target) : null;
    if (!file || file.extension !== "md" || file.path !== target) throw new Error("This page is no longer available.");
    return openPlace(this.app, { path: target }, { mode: this.openMode(event) });
  }

  async releasePrompt(path) {
    const record = this.releaseOf(path);
    if (!record) throw new Error("This release record is no longer available.");
    if (!record.prompt) throw new Error("This release has no update prompt.");
    return record.prompt;
  }

  async copyReleasePrompt(path) {
    const text = await this.releasePrompt(path), electron = safely(() => require("electron")?.clipboard);
    if (typeof electron?.writeText === "function") { electron.writeText(text); return text; }
    const clipboard = globalThis.navigator?.clipboard;
    if (typeof clipboard?.writeText !== "function") throw new Error("The clipboard is unavailable.");
    await clipboard.writeText(text);
    return text;
  }

  restartObsidian() {
    return new Promise(resolve => {
      const modal = new Modal(this.app);
      modal.titleEl.setText(t("Restart Obsidian?"));
      modal.contentEl.createEl("p", { text: t("Obsidian reloads now and every plugin starts with its installed version. Unsaved changes are kept by Obsidian.") });
      const bar = modal.contentEl.createDiv({ cls: "modal-button-container" });
      new ButtonComponent(bar).setButtonText(t("Restart")).setCta().onClick(() => { resolve(true); modal.close(); this.app.commands?.executeCommandById?.("app:reload"); });
      new ButtonComponent(bar).setButtonText(t("Cancel")).onClick(() => { resolve(false); modal.close(); });
      modal.onClose = () => resolve(false);
      modal.open();
    });
  }
}

module.exports = { Releases, compareVersions, trustedRelease, validRelease };
