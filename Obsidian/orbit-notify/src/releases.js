"use strict";
const { Modal, ButtonComponent } = require("obsidian");
const { rowId } = require("../../orbit-collab-core/notifications");
const { archivedPath, protectedPath, safePath, digest } = require("../../orbit-core/collab/markdown");
const { validLogin } = require("../../orbit-core/runtime/login");
const { place } = require("../../orbit-collab-core/store-layout");
const { openPlace } = require("../../orbit-core/collab/reveal");
const { t } = require("../../orbit-core/runtime/i18n");
const { HASH, ERR, isObj, mdFile, safely, readJsonCached, readLocal, writeLocal } = require("./common");

const RELEASES = "orbit-notify-releases", RELEASE_FILE = /^([a-z0-9][a-z0-9-]{0,63})-v(\d{1,4}\.\d{1,4}\.\d{1,6})\.json$/;
const RELEASE_KEYS = "at,build,by,guide,notes,plugins,schema,summary,title,tool,version";
const cmpNums = (x, y) => { for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1; return 0; };

function compareVersions(a, b) {
  const parse = v => {
    const clean = String(v || "0").trim().replace(/\+.*$/, ""), at = clean.indexOf("-");
    const c = (at >= 0 ? clean.slice(0, at) : clean).split(".").map(n => (/^\d+$/.test(n) ? Number(n) : 0));
    return { core: [c[0] || 0, c[1] || 0, c[2] || 0], pre: at >= 0 && clean.slice(at + 1) ? clean.slice(at + 1).split(".") : [] };
  };
  const x = parse(a), y = parse(b), diff = cmpNums(x.core, y.core);
  if (diff) return diff;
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
  const parse = v => {
    const m = /^(\d+)\.(\d+)\.(\d+)\+(\d{4})\.(\d{2})\.(\d{2})(?:-dev(?:\.(\d+))?)?$/.exec(String(v || ""));
    return m ? [...m.slice(1, 7).map(Number), m[0].includes("-dev") ? Number(m[7] || 0) : Infinity] : null;
  };
  const x = parse(a), y = parse(b);
  return !x || !y ? (x ? 1 : y ? -1 : 0) : cmpNums(x, y);
}

function trustedRelease(rec, history, maintainers) {
  if (!rec || !maintainers.includes(rec.by) || !history?.length) return false;
  const adds = history.filter(c => c.status === "A");
  return adds.length > 0 && adds.every(c => c.login === rec.by) && history.every(c => c.login && maintainers.includes(c.login));
}

function validRelease(v, name) {
  const m = RELEASE_FILE.exec(name), tx = (s, max) => typeof s === "string" && s.length <= max;
  const keys = isObj(v) ? Object.keys(v).filter(k => k !== "prompt").sort().join(",") : "";
  if (!m || keys !== RELEASE_KEYS || v.schema !== 1) return null;
  if (v.prompt !== undefined && !(tx(v.prompt, 8000) && v.prompt.trim())) return null;
  if (v.tool !== m[1] || v.version !== m[2] || !tx(v.build, 64) || !validLogin(v.by) || !tx(v.title, 120) || !v.title.trim() || !tx(v.summary, 200)) return null;
  if (!tx(v.at, 40) || !Number.isFinite(Date.parse(v.at))) return null;
  if (!["notes", "guide"].every(k => tx(v[k], 1024) && (!v[k] || (safePath(v[k]) && /\.md$/i.test(v[k]))))) return null;
  if (!isObj(v.plugins) || Object.keys(v.plugins).length > 30 || Object.entries(v.plugins).some(([id, ver]) => !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) || !/^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(ver))) return null;
  return {
    schema: 1, tool: v.tool, version: v.version, build: v.build, plugins: { ...v.plugins },
    at: v.at, by: v.by, title: v.title.trim(), summary: v.summary, notes: v.notes, guide: v.guide,
    ...(v.prompt ? { prompt: v.prompt } : {}),
  };
}

const committedAs = (blob, item) => {
  try { return JSON.stringify(validRelease(JSON.parse(blob.text), item.name)) === JSON.stringify(item.entry.record); } catch { return false; }
};

class Releases {
  invalidateReleases() { this.releasesMemo = this.releasesRun = null; this.statsVersion = (this.statsVersion || 0) + 1; }
  releases({ force = false } = {}) {
    if (force) this.releasesMemo = null;
    return (this.releasesRun ||= this.readReleases({ force }).finally(() => { this.releasesRun = null; }));
  }
  async readReleases({ force = false } = {}) {
    const now = Date.now(), memo = this.releasesMemo, maintainers = this.verifiedMaintainers(), by = JSON.stringify(maintainers);
    if (!force && memo?.by === by && now - memo.at < 600000 && !(this.nextReleaseRetry && now >= this.nextReleaseRetry)) return memo.rows;
    const turn = (this.releaseTurn = (this.releaseTurn || 0) + 1), verified = () => [...(this.verifiedReleases?.records.values() || [])];
    const remember = rows => {
      if (turn !== this.releaseTurn) return verified();
      this.verifiedReleases = { by, records: new Map(rows.map(r => [r.path, r])) };
      this.releasesMemo = { at: now, by, rows };
      return rows;
    };
    if (!maintainers) return verified();
    if (!maintainers.length) return remember([]);
    const adapter = this.app?.vault?.adapter, folder = place("releases"), cache = (this.releaseCache ||= new Map());
    let files = [];
    try {
      if (!adapter?.getBasePath?.() || !await adapter.exists(folder)) return remember([]);
      files = ((await adapter.list(folder)).files || [])
        .map(p => ({ p, m: RELEASE_FILE.exec(p.slice(folder.length + 1)) }))
        .filter(i => i.m)
        .sort((a, b) => a.m[1].localeCompare(b.m[1]) || compareVersions(a.m[2], b.m[2]) || a.p.localeCompare(b.p))
        .slice(-50).map(i => i.p);
    } catch { return verified(); }
    const listed = (await Promise.all(files.map(p => readJsonCached(adapter, cache, p, 16384, (raw, fp) => validRelease(raw, fp.slice(folder.length + 1)))
      .then(entry => (entry ? { path: p, name: p.slice(folder.length + 1), entry, key: digest(JSON.stringify([p, entry.text, maintainers, "committed"])) } : null))))).filter(Boolean);
    const trusted = this.trustedReleases(), retry = (this.releaseRetry ||= new Map()), refused = (this.releaseRefused ||= new Set());
    const pending = listed.filter(i => !trusted.has(i.key) && !refused.has(i.key) && (force || !(retry.get(i.path) > now)));
    let retryAt = 0;
    if (pending.length) {
      let head = "", committed = null, history = null;
      const span = this.logger?.span?.("notify.releases");
      try {
        const git = await this.gitReader();
        head = await git.head();
        [committed, history] = await Promise.all([git.blobs(pending.map(i => `${head}:${i.path}`)), git.folderHistory(folder, head)]);
      } catch {}
      span?.end?.({ records: pending.length });
      for (const item of pending) {
        const list = history?.get(item.path);
        if (!list?.length || !committedAs(committed?.get(`${head}:${item.path}`), item)) { const until = now + 60000; retry.set(item.path, until); retryAt = retryAt ? Math.min(retryAt, until) : until; continue; }
        if (trustedRelease(item.entry.record, list, maintainers)) trusted.add(item.key); else refused.add(item.key);
      }
      writeLocal(this.app, RELEASES, { keys: [...trusted].slice(-100) });
    }
    this.nextReleaseRetry = retryAt;
    const before = this.verifiedReleases?.by === by ? this.verifiedReleases.records : new Map();
    return remember(listed.map(i => (trusted.has(i.key) ? { ...i.entry.record, path: i.path } : refused.has(i.key) ? null : before.get(i.path))).filter(Boolean));
  }
  trustedReleases() {
    if (this.trusted) return this.trusted;
    const val = readLocal(this.app, RELEASES);
    return (this.trusted = new Set(Array.isArray(val?.keys) ? val.keys.filter(k => HASH.test(k)).slice(-100) : []));
  }
  upToDate(rec) {
    const plugins = this.app.plugins || {};
    if (/-dev(?:\.\d+)?$/.test(rec.build || "")) {
      const running = safely(() => plugins.plugins?.["orbit-identity"]?.api?.build || "", "");
      if (running) return compareBuilds(running, rec.build) >= 0;
      if (plugins.plugins?.["orbit-identity"] || plugins.manifests?.["orbit-identity"] || plugins.enabledPlugins?.has?.("orbit-identity")) return true;
    }
    return Object.entries(rec.plugins).every(([id, ver]) => {
      const installed = plugins.manifests?.[id];
      if (!installed) return true;
      const running = plugins.plugins?.[id]?.manifest?.version;
      return compareVersions(installed.version, ver) >= 0 && (running === undefined || compareVersions(running, ver) >= 0);
    });
  }
  async releaseRows(actor) {
    const newest = new Map();
    for (const r of await this.releases()) {
      const top = newest.get(r.tool);
      if (!top || compareVersions(r.version, top.version) > 0) newest.set(r.tool, r);
    }
    return [...newest.values()].filter(r => !this.upToDate(r)).map(r => ({
      id: rowId(actor, "release-update", r.tool, r.version), kind: "release", targetId: r.path, category: "release-update",
      reason: "Update available", title: r.title, sourcePath: r.notes || "", due: "", sender: r.by,
    }));
  }
  async ingestReleases(actor, api, { force = false } = {}) {
    if (!this.delivery) return;
    const rows = (await this.releases({ force })).filter(r => r.by !== actor)
      .map(r => ({
        id: rowId(actor, "release", r.tool, r.version), group: `release:${r.tool}:${r.version}`,
        kind: "release", reason: "release-published", sender: r.by, senders: [r.by], path: r.path, line: 0, at: Date.parse(r.at), count: 1,
      }))
      .filter(r => !this.delivery.receipt(actor, r.id) && Number.isFinite(r.at));
    await this.ingestAged(actor, rows, api);
  }
  releaseOf(path) { const r = this.verifiedReleases?.records.get(path); return r ? { ...r } : null; }
  async openRelease(path, which = "notes", event = null) {
    const target = this.releaseOf(path)?.[which];
    if (!target) throw new Error("This release record is no longer available.");
    if (!(typeof target === "string" && safePath(target) && !protectedPath(target) && !archivedPath(target, this.app) && mdFile(this.app, target))) throw new Error(ERR.page);
    return openPlace(this.app, { path: target }, { mode: this.openMode(event) });
  }
  async releasePrompt(path) {
    const rec = this.releaseOf(path);
    if (!rec) throw new Error("This release record is no longer available.");
    if (!rec.prompt) throw new Error("This release has no update prompt.");
    return rec.prompt;
  }
  async copyReleasePrompt(path) {
    const text = await this.releasePrompt(path), clip = safely(() => require("electron")?.clipboard);
    if (typeof clip?.writeText === "function") return (clip.writeText(text), text);
    if (typeof globalThis.navigator?.clipboard?.writeText !== "function") throw new Error("The clipboard is unavailable.");
    await globalThis.navigator.clipboard.writeText(text);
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
