"use strict";
// Orbit Notify: suite release records, as plugin methods: verified records, update to-dos and activity rows, notes,
// guides and the update prompt.
const { Modal } = require("obsidian");
const { rowId } = require("../../orbit-collab-core/notifications");
const { archivedPath, protectedPath, safePath } = require("../../orbit-collab-core/markdown");
const { validLogin } = require("../../orbit-core/runtime/login");
const { digest } = require("../../orbit-collab-core/markdown");
const { place } = require("../../orbit-collab-core/store-layout");
const { teamConfigPath, rootNames } = require("../../orbit-collab-core/vault-paths");
const { openPlace } = require("../../orbit-collab-core/reveal");
const { t } = require("../../orbit-core/runtime/i18n");
const { RELEASES, DAY, HASH, readGitHeadSignature } = require("./common");
// Release records: `<tool>-v<version>.json` with exactly the fields below (CONTRACT, release records).
const RELEASE_FILE = /^([a-z0-9][a-z0-9-]{0,63})-v(\d{1,4}\.\d{1,4}\.\d{1,6})\.json$/;
const RELEASE_KEYS = "at,build,by,guide,notes,plugins,schema,summary,title,tool,version", PROMPT_MAX = 8000;
// A release's notes or guide page: an existing Markdown file outside archives, hidden and private folders.
function releasePage(app, path) {
  if (typeof path !== "string" || !safePath(path) || protectedPath(path) || archivedPath(path, app)) return null;
  const file = app.vault.getAbstractFileByPath(path);
  return file && file.extension === "md" && file.path === path ? file : null;
}
function parseSemver(value) {
  const clean = String(value || "0").trim().replace(/\+.*$/, "");
  const dash = clean.indexOf("-");
  const core = (dash >= 0 ? clean.slice(0, dash) : clean).split(".").map(n => (/^\d+$/.test(n) ? Number(n) : 0));
  const pre = dash >= 0 && clean.slice(dash + 1) ? clean.slice(dash + 1).split(".") : [];
  return { core: [core[0] || 0, core[1] || 0, core[2] || 0], pre };
}
function compareVersions(a, b) {
  const x = parseSemver(a), y = parseSemver(b);
  for (let i = 0; i < 3; i++) { const d = x.core[i] - y.core[i]; if (d) return d > 0 ? 1 : -1; }
  if (!x.pre.length && !y.pre.length) return 0;
  if (!x.pre.length) return 1;
  if (!y.pre.length) return -1;
  const len = Math.max(x.pre.length, y.pre.length);
  for (let i = 0; i < len; i++) {
    if (i >= x.pre.length) return -1;
    if (i >= y.pre.length) return 1;
    const px = x.pre[i], py = y.pre[i];
    const nx = /^\d+$/.test(px), ny = /^\d+$/.test(py);
    if (nx && ny) { const d = Number(px) - Number(py); if (d) return d > 0 ? 1 : -1; }
    else if (nx !== ny) return nx ? -1 : 1;
    else if (px !== py) return px < py ? -1 : 1;
  }
  return 0;
}
// Suite builds "<x.y.z>+<YYYY.MM.DD>[-dev[.N]]": by version, then date, then a release over its development builds
// (no -dev counts as newer), then the development number.
function compareBuilds(a, b) {
  const parse = value => { const match = /^(\d+)\.(\d+)\.(\d+)\+(\d{4})\.(\d{2})\.(\d{2})(?:-dev(?:\.(\d+))?)?$/.exec(String(value || ""));
    return match ? [...match.slice(1, 7).map(Number), match[0].includes("-dev") ? Number(match[7] || 0) : Infinity] : null; };
  const x = parse(a), y = parse(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  for (let index = 0; index < x.length; index++) if (x[index] !== y[index]) return x[index] > y[index] ? 1 : -1;
  return 0;
}
// A release record is trusted when its `by` is a maintainer, every commit that added the file was authored by `by`, and
// every other commit that changed it (merges that wrote their own content there included) was authored by a maintainer.
// No history (not committed yet, Git unavailable) fails.
function trustedRelease(record, history, maintainers) {
  if (!record || !maintainers.includes(record.by) || !Array.isArray(history) || !history.length) return false;
  const adds = history.filter(commit => commit.status === "A");
  return adds.length > 0 && adds.every(commit => commit.login === record.by) && history.every(commit => commit.login && maintainers.includes(commit.login));
}
function validRelease(value, name) {
  const match = RELEASE_FILE.exec(name), text = (item, max) => typeof item === "string" && item.length <= max;
  // `prompt` (optional) is the agent prompt to copy: it lives in the record, whose Git history is what is verified.
  const keys = value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value).filter(key => key !== "prompt").sort().join(",") : "";
  if (!match || keys !== RELEASE_KEYS || value.schema !== 1 || (value.prompt !== undefined && !(typeof value.prompt === "string" && value.prompt.trim() && value.prompt.length <= PROMPT_MAX))) return null;
  if (value.tool !== match[1] || value.version !== match[2] || !text(value.build, 64) || !validLogin(value.by) || !text(value.title, 120) || !value.title.trim() || !text(value.summary, 200)) return null;
  if (!text(value.at, 40) || !Number.isFinite(Date.parse(value.at)) || !["notes", "guide"].every(key => text(value[key], 1024) && (!value[key] || (safePath(value[key]) && /\.md$/i.test(value[key]))))) return null;
  const plugins = value.plugins;
  if (!plugins || typeof plugins !== "object" || Array.isArray(plugins) || Object.keys(plugins).length > 30 || Object.entries(plugins).some(([id, version]) => !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) || !/^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(version))) return null;
  return { schema: 1, tool: value.tool, version: value.version, build: value.build, plugins: { ...plugins }, at: value.at, by: value.by, title: value.title.trim(), summary: value.summary, notes: value.notes, guide: value.guide, ...(value.prompt ? { prompt: value.prompt } : {}) };
}
class Releases {
  // Release records (`<store>/releases/<tool>-v<version>.json`, records/releases/ in layout 2), written by a maintainer when a suite release is
  // installed. A record counts only when its `by` is a maintainer in tools/obsidian/sync.json and the Git author of the
  // commit that added the file is that maintainer. Parsed records are cached by file stamp; Git is only read. Callers at
  // the same time share one reading (0.1.0).
  invalidateReleases() { this.releasesMemo = null; this.releasesRun = null; this.statsVersion = (this.statsVersion || 0) + 1; }
  releases({ force = false } = {}) {
    if (force) this.releasesMemo = null;
    return (this.releasesRun ||= this.readReleases({ force }).finally(() => { this.releasesRun = null; }));
  }
  async readReleases({ force = false } = {}) {
    const adapter = this.app?.vault?.adapter, folder = place("releases"), cache = (this.releaseCache ||= new Map());
    const root = adapter?.getBasePath?.() || "";
    try { if (!root || !await adapter.exists(folder)) { this.releasesMemo = null; return []; } } catch { return []; }
    const now = Date.now();
    const headSig = await readGitHeadSignature(root, folder);
    if (!force && headSig && this.releasesMemo && this.releasesMemo.head === headSig && now - this.releasesMemo.at < 600000 && !(this.nextReleaseRetry && now >= this.nextReleaseRetry)) {
      return this.releasesMemo.rows;
    }
    let maintainers = [];
    try { const config = JSON.parse(await adapter.read(teamConfigPath(rootNames(this.app), "sync.json"))); maintainers = Array.isArray(config?.maintainers) ? config.maintainers.filter(validLogin) : []; } catch { maintainers = []; }
    if (!maintainers.length) return [];
    let files = [];
    try {
      const parsed = ((await adapter.list(folder)).files || [])
        .map(path => ({ path, match: RELEASE_FILE.exec(path.slice(folder.length + 1)) }))
        .filter(item => item.match);
      parsed.sort((a, b) => a.match[1].localeCompare(b.match[1]) || compareVersions(a.match[2], b.match[2]) || a.path.localeCompare(b.path));
      files = parsed.slice(-50).map(item => item.path);
    } catch { files = []; }
    const listed = [];
    for (const path of files) {
      try {
        const stat = await adapter.stat(path), stamp = `${stat?.mtime}:${stat?.size}`;
        let entry = cache.get(path);
        if (entry?.stamp !== stamp) {
          if (!(stat?.size <= 16384)) throw new Error("Release record too large.");
          const text = await adapter.read(path);
          entry = { stamp, text, record: validRelease(JSON.parse(text), path.slice(folder.length + 1)) };
          cache.set(path, entry);
        }
        // Trust holds for this text under these maintainers: verified once, it is kept on this device across restarts.
        if (entry.record) listed.push({ path, entry, key: digest(JSON.stringify([path, entry.text, maintainers])) });
      } catch { cache.set(path, { stamp: "", text: "", record: null }); }
    }
    const trusted = this.trustedReleases(), retry = (this.releaseRetry ||= new Map()), refused = (this.releaseRefused ||= new Set());
    // Unverified records are checked together, in one pair of Git walks over the folder. A record without history (not
    // committed yet, Git unavailable for a moment) is asked again after a minute, not on every call.
    const pending = listed.filter(item => !trusted.has(item.key) && !refused.has(item.key) && !(retry.get(item.path) > now));
    let retryAt = 0;
    if (pending.length) {
      let history = null;
      const span = this.logger?.span?.("notify.releases");
      try { history = await (await this.gitReader()).folderHistory(folder); } catch { history = null; }
      span?.end?.({ records: pending.length });
      for (const item of pending) {
        const list = history?.get(item.path);
        if (!list?.length) { const until = now + 60000; retry.set(item.path, until); retryAt = retryAt ? Math.min(retryAt, until) : until; continue; }
        if (trustedRelease(item.entry.record, list, maintainers)) trusted.add(item.key); else refused.add(item.key);
      }
      this.saveTrustedReleases(trusted);
    }
    this.nextReleaseRetry = retryAt;
    const rows = listed.filter(item => trusted.has(item.key)).map(item => ({ ...item.entry.record, path: item.path }));
    if (headSig) this.releasesMemo = { head: headSig, at: now, rows };
    return rows;
  }
  // Verified release records (digests of path, text and maintainers), device-local: `orbit-notify-releases`.
  trustedReleases() {
    if (this.trusted) return this.trusted;
    let value = null;
    try { value = typeof this.app.loadLocalStorage === "function" ? this.app.loadLocalStorage(RELEASES) : null; } catch { value = null; }
    return (this.trusted = new Set(Array.isArray(value?.keys) ? value.keys.filter(key => HASH.test(key)).slice(-100) : []));
  }
  saveTrustedReleases(set) {
    try { this.app.saveLocalStorage?.(RELEASES, { keys: [...set].slice(-100) }); } catch { /* Verified again next session. */ }
  }
  // Whether this device runs every plugin of a release at its version or later. A plugin that is not installed here has
  // nothing to update; an updated plugin that is still running its old build waits for the restart.
  // A development build (0.1.0) keeps the release's plugin versions, so a record whose `build` is a development build
  // ("<suite>+<YYYY.MM.DD>-dev[.N]") is done when this device runs that suite build or a later one (Identity's api.build,
  // the build its device record names). Builds before 0.1.0 compare only `plugins`, so such a record lists a version above
  // the installed one for them (CONTRACT.md, release records).
  upToDate(record) {
    const plugins = this.app.plugins || {};
    if (/-dev(?:\.\d+)?$/.test(record.build || "")) {
      let running = "";
      try { running = plugins.plugins?.["orbit-identity"]?.api?.build || ""; } catch { running = ""; }
      if (running) return compareBuilds(running, record.build) >= 0;
      const hasIdentity = Boolean(plugins.plugins?.["orbit-identity"] || plugins.manifests?.["orbit-identity"] || plugins.enabledPlugins?.has?.("orbit-identity"));
      if (hasIdentity) return true;
    }
    return Object.entries(record.plugins).every(([id, version]) => {
      const installed = plugins.manifests?.[id];
      if (!installed) return true;
      const running = plugins.plugins?.[id]?.manifest?.version;
      return compareVersions(installed.version, version) >= 0 && (running === undefined || compareVersions(running, version) >= 0);
    });
  }
  // The update to-dos: the newest release of each tool that this device does not run yet. They complete by themselves.
  async releaseRows(actor) {
    const newest = new Map();
    for (const record of await this.releases()) { const top = newest.get(record.tool); if (!top || compareVersions(record.version, top.version) > 0) newest.set(record.tool, record); }
    return [...newest.values()].filter(record => !this.upToDate(record)).map(record => ({ id: rowId(actor, "release-update", record.tool, record.version), kind: "release", targetId: record.path,
      category: "release-update", reason: "Update available", title: record.title, sourcePath: record.notes || "", due: "", sender: record.by }));
  }
  // One activity row per member and release; the maintainer who published it gets none. Releases older than a week (a new
  // device's first look) arrive quietly.
  async ingestReleases(actor, api, { force = false } = {}) {
    if (!this.delivery) return;
    const rows = (await this.releases({ force })).filter(record => record.by !== actor).map(record => ({ id: rowId(actor, "release", record.tool, record.version), group: `release:${record.tool}:${record.version}`,
      kind: "release", reason: "release-published", sender: record.by, senders: [record.by], path: record.path, line: 0, at: Date.parse(record.at), count: 1 }));
    const known = id => Boolean(this.delivery.receipt(actor, id));
    rows.splice(0, rows.length, ...rows.filter(row => !known(row.id) && Number.isFinite(row.at)));
    if (!rows.length) return;
    const fresh = rows.filter(row => Date.now() - row.at < 7 * DAY), old = rows.filter(row => Date.now() - row.at >= 7 * DAY);
    if (fresh.length) await this.delivery.ingest(actor, { rows: fresh }, api);
    if (old.length) await this.delivery.ingest(actor, { rows: old, quiet: true }, api);
  }
  releaseOf(path) { const entry = this.releaseCache?.get(path); return entry?.record ? { ...entry.record, path } : null; }
  // Opens a release's fix record (which = "notes") or its update guide ("guide").
  async openRelease(path, which = "notes", event = null) {
    const record = this.releaseOf(path), target = record?.[which];
    if (!target) throw new Error("This release record is no longer available.");
    if (!releasePage(this.app, target)) throw new Error("This page is no longer available.");
    return openPlace(this.app, { path: target }, { mode: this.openMode(event) });
  }
  // The agent prompt of a release: the record's own `prompt` (the guide page is for people and any member can edit it).
  async releasePrompt(path) {
    const record = this.releaseOf(path);
    if (!record) throw new Error("This release record is no longer available.");
    if (!record.prompt) throw new Error("This release has no update prompt.");
    return record.prompt;
  }
  // Electron's clipboard first (it needs no focused document), else the web clipboard.
  async copyReleasePrompt(path) {
    const text = await this.releasePrompt(path);
    let electron = null;
    try { electron = require("electron")?.clipboard || null; } catch { electron = null; }
    if (typeof electron?.writeText === "function") { electron.writeText(text); return text; }
    const clipboard = globalThis.navigator?.clipboard;
    if (typeof clipboard?.writeText !== "function") throw new Error("The clipboard is unavailable.");
    await clipboard.writeText(text);
    return text;
  }
  // Restarting reloads every plugin with its new build; it asks first.
  restartObsidian() {
    return new Promise(resolve => {
      const modal = new Modal(this.app);
      modal.titleEl.setText(t("Restart Obsidian?"));
      modal.contentEl.createEl("p", { text: t("Obsidian reloads now and every plugin starts with its installed version. Unsaved changes are kept by Obsidian.") });
      const bar = modal.contentEl.createDiv({ cls: "modal-button-container" });
      const go = bar.createEl("button", { text: t("Restart"), cls: "mod-cta" }), cancel = bar.createEl("button", { text: t("Cancel") });
      go.addEventListener("click", () => { modal.close(); resolve(true); this.app.commands?.executeCommandById?.("app:reload"); });
      cancel.addEventListener("click", () => { modal.close(); resolve(false); });
      modal.onClose = () => resolve(false);
      modal.open();
    });
  }
}
module.exports = { Releases, compareVersions, compareBuilds };
