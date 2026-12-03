"use strict";
const { Plugin, PluginSettingTab, Setting, Modal, MarkdownView, Platform, Notice, setIcon } = require("obsidian");
const { t, language, configureI18n, registerCatalogs, languageResolver } = require("../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");
const requestErrors = () => require("../../orbit-core/runtime/request-errors");
const requestFields = () => require("./request-fields");

registerCatalogs([
  () => require("../../orbit-core/locales/collab/sync"),
  () => require("../../orbit-core/locales/collab/sync-config"),
  () => require("../../orbit-core/locales/collab/sync-trust"),
  () => require("../../orbit-core/locales/collab/common"),
  () => require("../../orbit-core/locales/shared/common"),
  () => require("../../orbit-core/locales/collab/ui-dialogs"),
  () => require("../../orbit-core/locales/collab/discussion"),
  () => require("../../orbit-core/locales/shared/notify"),
  () => require("../../orbit-core/locales/shared/loading"),
  () => require("../../orbit-core/locales/shared/controls"),
  () => require("../../orbit-core/locales/shared/overlay"),
]);
const { diffKeys } = require("../../orbit-collab-core/diff");
const { loginOf } = require("./login");
const { EditingTracker, PresenceBoard, parseLog, LOG_ARGS } = require("./presence");
const { LayoutSync } = require("./layout-sync");
const { ConflictStore, ConflictModal } = require("./conflicts");
const { takeOver, restoreObsidianGit, restoreValues, fileStore } = require("./takeover");
const { place, storePath, watchLayout, layoutOf, setLayout, currentLayout } = require("../../orbit-collab-core/store-layout");
const { rootNames, spellAs } = require("../../orbit-collab-core/vault-paths");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const kit = require("../../orbit-collab-core/ui-kit");
const { reviewRequester } = require("../../orbit-collab-core/review-state");
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const CONFLICT_FOLDERS = () => [storePath(1, "conflicts"), storePath(2, "conflicts")], HOUR = 3600000, DAY = 24 * HOUR;
const inConflicts = path => CONFLICT_FOLDERS().some(folder => String(path).toLowerCase().startsWith(`${folder.toLowerCase()}/`));
const ACTIVE_MS = 2 * 60000;
const quietRaw = (path, configDir) => path === ".git" || path.startsWith(".git/") || path.startsWith(`${configDir}/workspace`)
  || (path.startsWith(`${configDir}/plugins/`) && !/\/(?:main\.js|manifest\.json|styles\.css)$/.test(path));
const DEFAULTS = { enabled: true, gitBinary: "", fetchSeconds: 10, letObsidianGit: false, obsidianGit: null, branch: "", upstream: "" };
const SECTION_MS = 500;
const composingIn = view => { try { return view?.editor?.cm?.composing === true; } catch { return false; } };
const bytesText = bytes => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`);
const STATE = {
  idle: ["refresh-cw", "Sync starting"], syncing: ["refresh-cw", "Syncing…"], synced: ["check", "Synced {time}"], offline: ["wifi-off", "Offline"],
  paused: ["pause", "Sync paused"], auth: ["key-round", "Sign in to GitHub again"], unavailable: ["circle-slash", "Git unavailable"],
  blocked: ["octagon-alert", "Sync stopped"], error: ["triangle-alert", "Sync failed"], waiting: ["hourglass", "Waiting for Git"], off: ["circle-off", "Sync off"],
  busy: ["hourglass", "Pausing…"], unsupported: ["circle-slash", "Update Git"],
};
const RELOADING = Symbol.for("orbit-sync.reloading");
const clock = at => { try { return new Date(at).toLocaleTimeString(language(), { hour: "2-digit", minute: "2-digit" }); } catch { return new Date(at).toTimeString().slice(0, 5); } };
const FIRST_CYCLE_MILESTONE = "sync:first-cycle";
const RETURN_SYNC_GAP_MS = 5000;
const TICK_MS = 20000;
const SLEEP_GAP_MS = 60000;
const TYPING_WINDOW_MS = 1500;
const SESSION_CHECK_MS = 1500;
const SECTION_STALE_MS = 10000;
const GIT_PROBE_TIMEOUT_MS = 10000;
const XCRUN_GIT_SHIM = "/usr/bin/git", XCRUN = "/usr/bin/xcrun";
async function pathGit() {
  const fs = require("node:fs"), nodePath = require("node:path");
  for (const dir of String(process.env.PATH || "").split(nodePath.delimiter)) {
    if (!dir) continue;
    try { await fs.promises.access(nodePath.join(dir, "git"), fs.constants.X_OK); return nodePath.join(dir, "git"); } catch { continue; }
  }
  return "";
}
const ACTION_DEADLINE_MS = 5 * 60000;
const FETCH_SETTING_DELAY_MS = 400;
const TEXT_SETTING_DELAY_MS = 800;
const PROBE_IGNORED_LIMIT = 3;
const PANEL_LIST_LIMIT = 50;
const PANEL_CROSSED_LIMIT = 20;
const PANEL_NOTES_LIMIT = 10;
const PANEL_DETAIL_CHARS = 1200;
const PANEL_TITLE_ID = "orbit-sync-panel-title";
const QUIET_REASONS = new Set(["timer", "hot", "focus", "online", "wake"]);
const RETRYING_STATES = new Set(["offline", "auth", "unavailable", "waiting", "blocked", "error"]);
const ACTIVITY_EVENTS = new Set(["keydown", "pointerdown", "wheel"]);
const TYPING_EVENTS = new Set(["beforeinput", "keydown", "paste", "cut", "drop", "compositionend"]);
const DELIVERY_STATES = new Set(["local", "committed", "pushed"]);
const ACCESS_ACTIONS = Object.freeze(["discard", "restore", "keep", "ask", "merge"]);
const SECTION_MARK = /^ {0,3}(?:#|`{3}|~{3}|---)/;
const ACCOUNT_TABS_PATH = /(?:^|\/)accounts\/[^/]+\/workspace--[0-9a-f-]{36}\.json$/i;
const GITHUB_REMOTE = /^(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/;
const TEAM_DEFAULTS = Object.freeze({ remoteHeadProbe: false });
const teamSettingsOf = data => ({ remoteHeadProbe: data?.remoteHeadProbe === true });
const githubRepoOf = url => { const match = GITHUB_REMOTE.exec(String(url || "").trim()); return match ? `${match[1]}/${match[2]}` : ""; };
const pathList = value => (Array.isArray(value) ? value.filter(item => typeof item === "string" && item) : null);
const freshProbe = () => ({ last: new Map(), ignored: 0, refused: false });
function smallestChange(current, text) {
  let start = 0, endA = current.length, endB = text.length;
  const max = Math.min(endA, endB);
  while (start < max && current.charCodeAt(start) === text.charCodeAt(start)) start++;
  while (endA > start && endB > start && current.charCodeAt(endA - 1) === text.charCodeAt(endB - 1)) { endA--; endB--; }
  const high = code => code >= 0xd800 && code <= 0xdbff, low = code => code >= 0xdc00 && code <= 0xdfff;
  if (start > 0 && high(current.charCodeAt(start - 1)) && (low(current.charCodeAt(start)) || low(text.charCodeAt(start)))) start--;
  if (endA < current.length && low(current.charCodeAt(endA)) && endA > start && high(current.charCodeAt(endA - 1))) { endA++; endB++; }
  else if (endA < current.length && low(current.charCodeAt(endA)) && (endB === start || high(text.charCodeAt(endB - 1)))) { endA++; endB++; }
  return { from: start, to: endA, insert: text.slice(start, endB) };
}
function minimalChanges(current, text) {
  if (current === text) return [];
  const aLines = current.match(/[^\n]*\n|[^\n]+/g) || [];
  const bLines = text.match(/[^\n]*\n|[^\n]+/g) || [];
  const starts = new Array(aLines.length + 1);
  starts[0] = 0;
  for (let index = 0; index < aLines.length; index++) starts[index + 1] = starts[index] + aLines[index].length;
  const changes = [];
  for (const hunk of diffKeys(aLines, bLines)) {
    const hunkFrom = starts[hunk.a0], hunkTo = starts[hunk.a1];
    const oldSlice = current.slice(hunkFrom, hunkTo), newSlice = bLines.slice(hunk.b0, hunk.b1).join("");
    const small = smallestChange(oldSlice, newSlice);
    changes.push({ from: hunkFrom + small.from, to: hunkFrom + small.to, insert: small.insert });
  }
  return changes.length ? changes : [smallestChange(current, text)];
}
function cmTransaction() {
  try { return require("@codemirror/state").Transaction || null; } catch { return null; }
}

function button(parent, label, onClick, { variant = "", size, hook } = {}) {
  const element = kit.button(parent, { label, variant, size, onClick: event => { event.stopPropagation(); onClick(event); } });
  if (hook) element.dataset.action = hook;
  return element;
}
const hooked = (element, hook) => { element.dataset.action = hook; return element; };
const HELD_ACTION = { edit: "Changed", create: "New file", delete: "Deleted file", move: "Moved" };
const drawIcon = (element, name) => { try { setIcon(element, name); return true; } catch { element.replaceChildren(); return false; } };
const shortTime = at => new Date(at).toLocaleString(language(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

function busyAction(control, action) {
  const { runBusy } = require("../../orbit-core/ui/loading");
  return runBusy(control, () => action(), { deadlineMs: ACTION_DEADLINE_MS });
}

function clashNames(clashes) {
  const shown = clashes.slice(0, 3).map(item => `${item.with} ↔ ${item.path}`).join(", ");
  return clashes.length > 3 ? `${shown}, …` : shown;
}
function panelSection(parent, label, count) {
  const box = kit.el(parent, "section", "orbit-sync-panel-section");
  const head = kit.el(box, "h3", "orbit-sync-panel-section-title", label);
  if (count) kit.el(head, "span", "orbit-ui-count", String(count));
  return box;
}

function refocus(node, before, fallback) {
  const hook = before?.dataset?.action;
  const target = (hook && node.querySelector?.(`[data-action="${hook}"]`)) || node.querySelector?.("button:not([disabled])") || fallback;
  target?.focus?.();
}

class DiscardModal extends Modal {
  constructor(plugin, item, onDone) { super(plugin.app); this.plugin = plugin; this.item = item; this.onDone = onDone; }
  onOpen() {
    const { KEEP_DAYS } = require("./engine-local");
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-discard");
    const items = Array.isArray(this.item) ? this.item : [this.item], item = items[0], body = this.contentEl;
    this.titleEl.setText(items.length > 1 ? t("Discard {count} changes?", { count: items.length }) : t("Discard your change?"));
    kit.el(body, "p", "", items.length > 1 ? t("Each file goes back to the team's version: moved files return to where they were and new files go away.")
      : item.action === "move" ? t("{from} goes back to where it was and {path} goes away.", { from: item.from, path: item.path })
        : item.action === "create" ? t("{path} goes away.", { path: item.path })
          : t("The team's version of {path} comes back.", { path: item.path }));
    kit.el(body, "p", "orbit-ui-meta", t("Your version is saved in .git/orbit-sync/kept/ first. Clean up Orbit Sync's files on this device removes copies older than {days} days.", { days: KEEP_DAYS }));
    const error = kit.el(body, "p", "orbit-sync-error");
    error.setAttribute("role", "alert");
    const footer = kit.el(body, "div", "orbit-ui-modal-footer");
    kit.el(footer, "span", "orbit-ui-spacer");
    hooked(kit.button(footer, { label: t("Cancel"), variant: "quiet", onClick: () => this.close() }), "keep");
    const target = items.length > 1 ? items.map(entry => entry.path) : item.path;
    hooked(kit.button(footer, { label: items.length > 1 ? t("Discard all") : t("Discard my change"), variant: "primary danger", onClick: event => {
      error.textContent = "";
      busyAction(event.currentTarget, () => this.plugin.discardHeld(target)).then(() => { this.close(); this.onDone?.(); }, failure => { error.textContent = t(failure?.message || "Sync failed"); });
    } }), "confirm-discard");
  }
  onClose() { this.contentEl.replaceChildren(); }
}

class SyncPanel extends Modal {
  constructor(plugin) { super(plugin.app); this.plugin = plugin; this.parts = new Map(); this.errorEl = null; }
  onOpen() {
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-panel");
    this.modalEl.removeAttribute("aria-label");
    this.modalEl.setAttribute("aria-labelledby", PANEL_TITLE_ID);
    this.render();
    this.off = this.app.workspace.on("orbit-sync:changed", () => this.render());
  }
  onClose() {
    if (this.off) this.app.workspace.offref(this.off);
    this.off = null; this.parts.clear(); this.errorEl = null;
    this.contentEl.replaceChildren();
  }
  act(action) {
    return event => {
      if (this.errorEl) this.errorEl.textContent = "";
      return busyAction(event?.currentTarget || null, action).catch(error => { if (this.errorEl?.isConnected) this.errorEl.textContent = t(error?.message || "Sync failed"); });
    };
  }
  render() {
    const root = this.contentEl, doc = root.ownerDocument, focused = doc.activeElement, next = new Map();
    let previous = null;
    for (const part of this.partsOf(this.plugin.statusInfo())) {
      const sig = JSON.stringify([part.sig, language()]);
      let entry = this.parts.get(part.key);
      if (!entry || entry.sig !== sig) {
        const node = doc.createElement("div");
        node.className = "orbit-sync-part";
        node.dataset.part = part.key;
        part.draw(node);
        const hadFocus = Boolean(entry && focused && entry.node.contains(focused));
        if (entry) entry.node.replaceWith(node);
        if (hadFocus) { root.insertBefore(node, previous ? previous.nextSibling : root.firstChild); refocus(node, focused, this.modalEl); }
        entry = { node, sig };
      }
      const slot = previous ? previous.nextSibling : root.firstChild;
      if (entry.node !== slot) root.insertBefore(entry.node, slot);
      previous = entry.node;
      next.set(part.key, entry);
    }
    for (const [key, entry] of this.parts) {
      if (next.has(key)) continue;
      const hadFocus = Boolean(focused && entry.node.contains(focused));
      entry.node.remove();
      if (hadFocus) this.modalEl.focus?.();
    }
    this.parts = next;
  }
  partsOf(info) {
    const plugin = this.plugin, parts = [];
    parts.push({ key: "head", sig: [info.state, plugin.statusText(info), info.branch, info.upstream, Math.floor((info.at || 0) / 60000), info.ahead, info.paused], draw: box => this.drawHead(box, info) });
    if (info.paused && !info.paused.until && info.paused.at && Date.now() - info.paused.at > DAY) {
      parts.push({ key: "paused-long", sig: [info.paused.at], draw: box => kit.el(kit.el(box, "div", "orbit-sync-panel-notice mod-warning"), "span", "orbit-ui-meta",
        t("Sync has been paused since {time}, for more than a day. Nothing from this device reaches the team until you resume.", { time: shortTime(info.paused.at) })) });
    }
    const conflicts = plugin.store.list();
    if (conflicts.length) parts.push({ key: "conflicts", sig: conflicts, draw: box => this.drawConflicts(box, conflicts) });
    if (info.heldDeletes?.count) parts.push({ key: "deletions", sig: info.heldDeletes, draw: box => this.drawDeletions(box, info.heldDeletes) });
    if (info.heldAccess?.length || info.accessNotes?.length || info.accessError) {
      const members = (plugin.identity()?.getMembers?.() || []).map(member => [member.id, member.label]);
      parts.push({ key: "held", sig: [info.heldAccess, info.heldTotal, info.accessNotes, info.accessError, members], draw: box => this.drawHeld(panelSection(box, t("Not synced: no permission"), info.heldTotal || info.heldAccess?.length || 0), info) });
    }
    if (info.waitingMerge?.length) parts.push({ key: "waiting", sig: info.waitingMerge, draw: box => this.drawWaiting(box, info.waitingMerge) });
    if (info.crossed?.length) parts.push({ key: "crossed", sig: info.crossed, draw: box => this.drawCrossed(panelSection(box, t("Commits that crossed the edit rules"), info.crossed.length), info.crossed) });
    if (info.skipped?.length) parts.push({ key: "skipped", sig: info.skipped, draw: box => this.drawSkipped(box, info.skipped) });
    if (info.kept?.count) parts.push({ key: "kept", sig: info.kept, draw: box => this.drawKept(box, info.kept) });
    if (info.setAside?.length) parts.push({ key: "set-aside", sig: info.setAside, draw: box => this.drawSetAside(box, info.setAside) });
    if (plugin.layoutSync?.pendingTeam) parts.push({ key: "layout", sig: [plugin.layoutSync.blocked], draw: box => this.drawLayout(box) });
    if (plugin.layoutSync?.pendingTabs) parts.push({ key: "tabs", sig: [plugin.layoutSync.pendingTabs.at], draw: box => this.drawTabs(box) });
    const config = info.config;
    if (config && (config.problems?.length || config.pending?.length)) parts.push({ key: "config", sig: [config.message, config.problems, config.pending], draw: box => this.drawConfig(box, config) });
    if (info.state === "blocked" && info.nameClashes?.length) parts.push({ key: "clashes", sig: info.nameClashes, draw: box => this.drawClashes(box, info.nameClashes) });
    if (info.detail) parts.push({ key: "detail", sig: [info.detail], draw: box => this.drawDetail(box, info.detail) });
    parts.push({ key: "error", sig: [], draw: box => { this.errorEl = kit.el(box, "p", "orbit-sync-error"); this.errorEl.setAttribute("role", "alert"); } });
    parts.push({ key: "footer", sig: [Boolean(info.staleLock), Boolean(info.paused), ["syncing", "busy", "off", "unsupported"].includes(info.state)], draw: box => this.drawFooter(box, info) });
    return parts;
  }
  drawHead(box, info) {
    const hero = kit.el(box, "header", "orbit-sync-panel-head");
    hero.dataset.state = info.state;
    const icon = kit.el(hero, "span", "orbit-sync-panel-icon");
    icon.setAttribute("aria-hidden", "true");
    drawIcon(icon, (STATE[info.state] || STATE.idle)[0]);
    const titles = kit.el(hero, "div", "orbit-sync-panel-titles");
    kit.el(titles, "h2", "orbit-sync-panel-title", this.plugin.statusText(info)).id = PANEL_TITLE_ID;
    const facts = kit.el(titles, "div", "orbit-ui-meta orbit-sync-panel-facts");
    if (info.branch) kit.el(facts, "span", "", info.upstream ? `${info.branch} → ${info.upstream}` : info.branch);
    kit.el(facts, "span", "", info.at ? t("Last synced {time}", { time: shortTime(info.at) }) : t("Not yet"));
    if (info.ahead) kit.el(facts, "span", "", t("{count} commits to push", { count: info.ahead }));
    if (info.paused) kit.el(facts, "span", "", info.paused.until ? t("Paused until {time}", { time: new Date(info.paused.until).toLocaleString(language()) }) : t("Resumed by hand"));
  }
  drawConflicts(box, conflicts) {
    const list = kit.el(panelSection(box, t("Conflicts to resolve"), conflicts.length), "div", "orbit-sync-panel-cards");
    for (const record of conflicts) this.plugin.renderConflictInto(list, record, { compact: true, onOpen: async () => { this.close(); await this.plugin.openConflict(record.id); } });
  }
  drawDeletions(box, held) {
    const section = panelSection(box, t("Deletions waiting for you"), held.count), paths = held.paths || [];
    kit.el(section, "p", "orbit-ui-meta", t("{count} files were deleted on this device at once. They are not deleted for the team until you confirm.", { count: held.count }));
    const list = kit.el(section, "ul", "orbit-sync-list");
    for (const path of paths) kit.el(kit.el(list, "li"), "span", "orbit-sync-list-path", path);
    if (held.count > paths.length) kit.el(section, "p", "orbit-ui-meta", t("and {count} more", { count: held.count - paths.length }));
    const actions = kit.el(section, "div", "orbit-sync-panel-actions");
    button(actions, t("Restore the files"), this.act(() => this.plugin.deletions("restore")), { size: "small", hook: "restore-deletions" });
    button(actions, t("Confirm deletion"), this.act(() => this.plugin.deletions("confirm")), { variant: "primary danger", size: "small", hook: "confirm-deletions" });
  }
  drawWaiting(box, waiting) {
    const section = panelSection(box, t("Waiting to merge"), waiting.length);
    kit.el(section, "p", "orbit-ui-meta", t("The team changed these notes while you were typing. Your text stays as it is; the team's change goes in, and the note syncs, as soon as you pause typing for a moment."));
    const list = kit.rows(section, { cols: "minmax(0, 1fr) auto auto" });
    for (const item of waiting) {
      const row = kit.row(list);
      kit.cell(row, "mod-title", item.path).setAttribute("title", item.path);
      kit.cell(row, "mod-num", kit.relativeTime(item.since));
      hooked(kit.button(kit.cell(row, "mod-actions"), { label: t("Merge now"), variant: "quiet", size: "small", onClick: this.act(() => this.plugin.mergeDeferred(item.path)) }), "merge");
    }
  }
  drawSkipped(box, skipped) {
    const section = panelSection(box, t("Not synced"), skipped.length), list = kit.el(section, "ul", "orbit-sync-list");
    for (const item of skipped.slice(0, PANEL_LIST_LIMIT)) {
      const row = kit.el(list, "li");
      kit.el(row, "span", "orbit-sync-list-path", item.count > 1 ? t("{path} ({count} files)", { path: item.path, count: item.count }) : item.path);
      kit.el(row, "span", "orbit-sync-list-reason", t(item.reason));
    }
    if (skipped.length > PANEL_LIST_LIMIT) kit.el(section, "p", "orbit-ui-meta", t("and {count} more", { count: skipped.length - PANEL_LIST_LIMIT }));
  }
  drawKept(box, kept) {
    const section = panelSection(box, t("Kept aside (managed by the maintainers)"), kept.count), list = kit.el(section, "ul", "orbit-sync-list");
    for (const path of kept.paths || []) kit.el(kit.el(list, "li"), "span", "orbit-sync-list-path", path);
    kit.el(section, "p", "orbit-ui-meta", t("Saved in {folder}", { folder: kept.folder }));
  }
  drawSetAside(box, setAside) {
    const list = kit.el(panelSection(box, t("Set aside as copies"), setAside.length), "ul", "orbit-sync-list");
    for (const item of setAside) {
      const row = kit.el(list, "li");
      kit.el(row, "span", "orbit-sync-list-path", item.copy.split("/").pop());
      kit.el(row, "span", "orbit-sync-list-reason", item.path);
    }
  }
  drawLayout(box) {
    const layout = this.plugin.layoutSync, line = kit.el(box, "div", "orbit-sync-panel-notice");
    kit.el(line, "span", "orbit-ui-meta", layout.blocked ? t(layout.blocked) : t("Team layout updated · applies at the next start"));
    button(line, t("Apply now"), this.act(() => layout.applyTeamNow()), { variant: "quiet", size: "small", hook: "apply-layout" });
  }
  drawTabs(box) {
    const line = kit.el(box, "div", "orbit-sync-panel-notice");
    kit.el(line, "span", "orbit-ui-meta", t("Your other device has newer tabs open."));
    button(line, t("Open those tabs"), this.act(() => this.plugin.layoutSync.applyTabsNow()), { variant: "quiet", size: "small", hook: "open-tabs" });
  }
  drawConfig(box, config) {
    const section = panelSection(box, t("Team settings"));
    if (config.message) kit.el(section, "p", "orbit-ui-meta", t(config.message));
    const list = kit.el(section, "ul", "orbit-sync-list");
    for (const item of [...(config.problems || []), ...(config.pending || [])]) kit.el(list, "li", "", typeof item === "string" ? t(item) : t(item?.message || String(item)));
  }
  drawClashes(box, clashes) {
    const section = panelSection(box, t("Two names for one file"), clashes.length);
    const list = kit.el(section, "ul", "orbit-sync-list");
    for (const item of clashes) kit.el(list, "li", "", `${item.with} ↔ ${item.path}`);
    kit.el(section, "p", "orbit-ui-meta", t("A maintainer removes one of the two names with Git; this device then syncs again by itself."));
  }
  drawDetail(box, detail) {
    const details = kit.el(box, "details", "orbit-sync-panel-detail");
    kit.el(details, "summary", "", t("Last error"));
    kit.el(details, "pre", "orbit-sync-error-text", detail.slice(0, PANEL_DETAIL_CHARS));
  }
  drawFooter(box, info) {
    const plugin = this.plugin, footer = kit.el(box, "div", "orbit-ui-modal-footer");
    if (info.staleLock) button(footer, t("Remove stale lock"), this.act(() => plugin.engine?.removeStaleLock()), { variant: "danger", hook: "remove-lock" });
    if (info.paused) button(footer, t("Resume"), this.act(() => plugin.resume()), { hook: "resume" });
    else button(footer, t("Pause 1 hour"), this.act(() => plugin.pause(HOUR)), { variant: "quiet", hook: "pause" });
    kit.el(footer, "span", "orbit-ui-spacer");
    const now = button(footer, t("Sync now"), this.act(() => plugin.syncNow()), { variant: "primary", hook: "sync-now" });
    now.disabled = ["syncing", "busy", "off", "unsupported"].includes(info.state);
  }
  drawHeld(box, info) {
    const plugin = this.plugin, members = plugin.identity()?.getMembers?.() || [], held = info.heldAccess || [];
    const name = login => `@${members.find(member => member.id === login)?.label || login}`;
    const failed = { error: info.accessError?.error || "Error", file: info.accessError?.file || "" }, kind = info.accessError?.kind;
    if (info.accessError) kit.el(box, "p", "orbit-sync-error", kind === "read" ? (info.accessError.kept ? t("The edit rules ({file}) could not be read ({error}); the rules read before stay in force, and the next sync reads them again.", failed)
      : t("The edit rules ({file}) could not be read ({error}); nothing is held for them until a sync can read them.", failed))
      : kind !== "step" ? t("{file} could not be read and was kept beside it; Orbit Sync started a new one.", failed)
        : info.accessError.kept ? t("The edit rules could not be checked at the last sync ({error}); the changes held before stay held, and the next sync checks again.", failed)
          : t("The edit rules could not be checked at the last sync ({error}); nothing is held for them until the next sync checks again.", failed));
    if (held.length) kit.el(box, "p", "orbit-ui-meta", held.every(item => item.reason === "account") ? t("These changes wait until this device knows your account; then the edit rules decide.")
      : t("These changes stay on this device and are not synced. They sync by themselves once an owner gives you the right or the team turns the rules off."));
    const list = kit.rows(box, { cols: "minmax(0, 1fr) auto auto auto auto" });
    list.classList.add("orbit-sync-held");
    const ask = typeof plugin.app.plugins?.plugins?.["orbit-identity"]?.access?.askToEdit === "function";
    for (const item of held) {
      const row = kit.row(list), label = item.from ? `${item.from} → ${item.path}` : item.path;
      const title = kit.cell(row, "mod-title", label);
      title.setAttribute("title", label);
      const notes = [item.guess ? t("paired by file name") : "", item.orphan ? t("the team deleted or moved this note; your version stays here as a new file") : "",
        item.conflicts ? t("{count} conflicts with the team's version, recorded when it syncs", { count: item.conflicts }) : ""].filter(Boolean);
      if (notes.length) kit.el(title, "div", "orbit-ui-meta", notes.join(" · "));
      kit.cell(row, "mod-meta", item.reason === "account" ? t("account not known yet") : item.reason === "merge" ? t("merging the team's change")
        : item.owners.length ? t("{owners} in charge", { owners: item.owners.map(name).join("、") }) : "");
      kit.cell(row, "mod-meta", item.mixed ? t("{action} (held whole)", { action: t(HELD_ACTION[item.action] || "Changed") }) : t(HELD_ACTION[item.action] || "Changed"));
      kit.cell(row, "mod-num", kit.relativeTime(item.since));
      const actions = kit.cell(row, "mod-actions");
      if (item.reason === "rules" && ask && item.owners.length) hooked(kit.button(actions, { label: t("Ask to edit"), variant: "quiet", size: "small", onClick: this.act(() => plugin.askToEdit(item.path)) }), "ask");
      if (item.reason === "merge") continue;
      if (item.action === "delete") hooked(kit.button(actions, { label: t("Restore the file"), variant: "quiet", size: "small", onClick: this.act(() => plugin.discardHeld(item.path)) }), "restore");
      else hooked(kit.button(actions, { label: t("Discard my change"), variant: "quiet danger", size: "small", onClick: () => new DiscardModal(plugin, item, () => this.render()).open() }), "discard");
    }
    if ((info.heldTotal || 0) > held.length) kit.el(box, "p", "orbit-ui-meta", t("and {count} more", { count: info.heldTotal - held.length }));
    if (held.some(item => item.mixed)) kit.el(box, "p", "orbit-ui-meta", t("A change marked “held whole” also holds a part that could sync on its own (a vote, a review step, a link update): a change goes out whole or not at all."));
    const all = held.filter(item => item.reason !== "merge");
    if (all.length > 1) hooked(kit.button(kit.el(box, "div", "orbit-sync-panel-actions"), { label: t("Discard all {count}", { count: all.length }), variant: "quiet danger", size: "small", onClick: () => new DiscardModal(plugin, all, () => this.render()).open() }), "discard-all");
    const notes = info.accessNotes || [];
    if (!notes.length) return;
    const box2 = kit.el(box, "div", "orbit-sync-access-notes");
    for (const note of notes.slice(0, PANEL_NOTES_LIMIT)) {
      kit.el(box2, "p", "orbit-ui-meta", note.kind === "restored" ? t("{path}: the team changed this file, so the pull brought it back; your deletion no longer applies.", { path: note.path })
        : note.kind === "orphan" ? t("{path}: the team deleted or moved this note; your version stays here as a new file, still held.", { path: note.path })
          : t("{path}: a newer file took its place during a pull; your version was saved in {folder}.", { path: note.path, folder: note.kept || ".git/orbit-sync/kept/" }));
    }
    hooked(kit.button(kit.el(box2, "div", "orbit-sync-panel-actions"), { label: t("Got it"), variant: "quiet", size: "small", onClick: this.act(() => plugin.accessRequest({ action: "dismiss" })) }), "dismiss");
  }
  drawCrossed(box, crossed) {
    kit.el(box, "p", "orbit-ui-meta", t("These commits came from devices that do not check the edit rules (older builds, or Git by hand). Nothing was undone; decide yourself what to do."));
    const list = kit.rows(box, { cols: "auto auto minmax(0, 1fr) auto auto" });
    list.classList.add("orbit-sync-crossed");
    for (const item of crossed.slice(0, PANEL_CROSSED_LIMIT)) {
      const row = kit.row(list);
      kit.cell(row, "mod-meta orbit-sync-sha", item.commit.slice(0, 8));
      kit.cell(row, "mod-meta", `@${item.author}`);
      kit.cell(row, "mod-title", item.path).setAttribute("title", item.path);
      kit.cell(row, "mod-meta", t(HELD_ACTION[item.action] || "Changed"));
      kit.cell(row, "mod-num", kit.relativeTime(item.at));
    }
    if (crossed.length > PANEL_CROSSED_LIMIT) kit.el(box, "p", "orbit-ui-meta", t("and {count} more", { count: crossed.length - PANEL_CROSSED_LIMIT }));
    hooked(kit.button(kit.el(box, "div", "orbit-sync-panel-actions"), { label: t("Got it"), variant: "quiet", size: "small", onClick: this.act(() => this.plugin.accessRequest({ action: "clear" })) }), "clear");
  }
}

class CleanupModal extends Modal {
  constructor(plugin) { super(plugin.app); this.plugin = plugin; this.load = null; this.surface = null; }
  onOpen() {
    const { createLoadState } = require("../../orbit-core/ui/load-state");
    const { loadSurface } = require("../../orbit-core/ui/loading");
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-panel");
    const title = t("Clean up Orbit Sync's files on this device");
    kit.el(this.contentEl, "h2", "orbit-sync-panel-title", title);
    const body = kit.el(this.contentEl, "div", "orbit-sync-cleanup");
    this.surface = loadSurface(body, { skeleton: { shape: "rows", count: 4 }, label: title, render: (content, result) => this.drawResult(content, result), retry: () => this.load?.retry() });
    this.load = createLoadState({ deadlineMs: ACTION_DEADLINE_MS, onChange: snapshot => this.surface?.update(snapshot) });
    void this.load.request(() => this.plugin.cleanup({ dryRun: true }));
  }
  onClose() {
    this.load?.destroy(); this.surface?.destroy();
    this.load = null; this.surface = null;
    this.contentEl.replaceChildren();
  }
  drawResult(content, result) {
    content.replaceChildren();
    kit.el(content, "p", "orbit-ui-meta", !result.count ? t("Nothing to clean up.") : result.dryRun ? t("{count} items, {size}. Notes and synced files are never touched.", { count: result.count, size: bytesText(result.bytes) })
      : t("Removed {count} items, {size}.", { count: result.count, size: bytesText(result.bytes) }));
    const list = kit.el(content, "ul", "orbit-sync-list");
    for (const item of result.items.slice(0, PANEL_LIST_LIMIT)) {
      const row = kit.el(list, "li");
      kit.el(row, "span", "orbit-sync-list-path", item.path);
      kit.el(row, "span", "orbit-sync-list-reason", item.error ? t("could not be removed") : bytesText(item.bytes));
    }
    if (result.items.length > PANEL_LIST_LIMIT) kit.el(content, "p", "orbit-ui-meta", t("and {count} more", { count: result.items.length - PANEL_LIST_LIMIT }));
    const footer = kit.el(content, "div", "orbit-ui-modal-footer");
    kit.el(footer, "span", "orbit-ui-spacer");
    if (result.dryRun && result.count) button(footer, t("Clean up"), event => { void busyAction(event.currentTarget, () => this.load?.request(() => this.plugin.cleanup({ dryRun: false }))); }, { variant: "primary", hook: "clean-up" });
    else button(footer, t("Close"), () => this.close(), { variant: "quiet", hook: "close" });
  }
}

class SyncSettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; this.waiting = new Map(); this.statusRef = null; }
  later(field, delayMs, run) {
    window.clearTimeout(this.waiting.get(field)?.timer);
    const timer = window.setTimeout(() => { this.waiting.delete(field); run(); }, delayMs);
    this.waiting.set(field, { timer, run });
  }
  flush() {
    const waiting = [...this.waiting.values()];
    this.waiting.clear();
    for (const item of waiting) { window.clearTimeout(item.timer); item.run(); }
  }
  unwatch() { if (this.statusRef) this.app.workspace.offref(this.statusRef); this.statusRef = null; }
  hide() { this.flush(); this.unwatch(); }
  display() {
    const container = this.containerEl, plugin = this.plugin, local = plugin.local;
    this.unwatch();
    container.replaceChildren(); container.classList.add("orbit-sync-settings");
    const save = patch => void plugin.run(async () => { if (!plugin.active) return; await plugin.updateLocal(patch); this.display(); });
    new Setting(container).setName(t("Git sync")).setHeading();
    new Setting(container).setName(t("Sync this vault with Git")).setDesc(t("Commits your changes, pulls and pushes every few seconds, and merges edits made at the same time. Turn off to stop all automatic Git work on this device."))
      .addToggle(control => control.setValue(local.enabled).onChange(value => save({ enabled: value })));
    const status = new Setting(container).setName(t("Status")).setDesc(plugin.statusText(plugin.statusInfo()));
    button(status.controlEl, t("Details"), () => plugin.openPanel(), { hook: "details" });
    this.statusRef = this.app.workspace.on("orbit-sync:changed", () => { if (status.descEl?.isConnected !== false) status.setDesc(plugin.statusText(plugin.statusInfo())); });
    new Setting(container).setName(t("Check for changes every (seconds)")).setDesc(t("Your own edits sync three seconds after you stop typing, whatever this says."))
      .addSlider(slider => { slider.sliderEl.dataset.field = "fetch-seconds"; slider.setLimits(5, 120, 5).setValue(local.fetchSeconds).setDynamicTooltip().onChange(value => this.later("fetchSeconds", FETCH_SETTING_DELAY_MS, () => save({ fetchSeconds: value }))); });
    new Setting(container).setName(t("Git program")).setDesc(t("Leave empty to use git from the system path. On Windows, Git for Windows is found automatically."))
      .addText(control => { control.inputEl.dataset.field = "git-binary"; control.setPlaceholder("git").setValue(local.gitBinary).onChange(value => this.later("gitBinary", TEXT_SETTING_DELAY_MS, () => save({ gitBinary: value.trim() }))); });
    new Setting(container).setName(t("Synced branch")).setDesc(t("Orbit Sync syncs only this branch on this device and stops while another branch is checked out. Set at the first sync; empty means the branch checked out then."))
      .addText(control => { control.inputEl.dataset.field = "branch"; control.setPlaceholder("collab").setValue(local.branch || "").onChange(value => this.later("branch", TEXT_SETTING_DELAY_MS, () => save({ branch: value.trim(), upstream: "" }))); });
    new Setting(container).setName(t("Let Obsidian Git sync this device")).setDesc(t("Off: Orbit Sync turns Obsidian Git's automatic commit, pull and push off on this device and keeps its views. On: Obsidian Git's previous timers come back and Orbit Sync stops."))
      .addToggle(control => control.setValue(local.letObsidianGit).onChange(value => save({ letObsidianGit: value })));
    const team = plugin.api?.teamSettings?.(plugin.manifest?.id || "orbit-sync") || { managed: false, editable: false };
    new Setting(container).setName(t("Ask GitHub before each check")).setDesc(t("Team setting, off unless the maintainers turn it on. Orbit Projects asks GitHub whether the branch moved, and Orbit Sync fetches only when it did. Needs Orbit Projects connected to GitHub."))
      .addToggle(control => { control.toggleEl.dataset.field = "remote-head-probe"; control.setValue(plugin.team.remoteHeadProbe).setDisabled(!(team.managed && team.editable)).onChange(value => void plugin.run(() => plugin.updateTeam({ remoteHeadProbe: value }))); });
    try { plugin.configSync?.renderSettings?.(container); } catch (error) { kit.el(container, "p", "orbit-sync-error", t(error?.message || "Team settings are unavailable.")); }
  }
}

module.exports = class OrbitSyncPlugin extends Plugin {
  async onload() {
    this.active = true; this.lastError = "";
    this.unloading = new AbortController();
    this.log = createLogger(this.app, { plugin: "orbit-sync", build: this.manifest?.version || "" });
    configureI18n(languageResolver(this.app, { preferredBy: "orbit-identity" }));
    this.local = { ...DEFAULTS }; this.team = { ...TEAM_DEFAULTS }; this.probe = freshProbe();
    this.lastInput = Date.now(); this.lastTyping = 0;
    this.scheduler = startupScheduler(this.app);
    this.storeReady = null;
    this.followStore();
    this.store = new ConflictStore(this);
    this.configSync = null;
    this.tracker = new EditingTracker(); this.presence = new PresenceBoard();
    this.layoutSync = new LayoutSync(this);
    this.layoutSync.preload({ storeReady: () => this.storeLayoutReady() });
    this.statusEl = this.addStatusBarItem();
    this.statusEl.classList.add("orbit-sync-status", "mod-clickable");
    this.statusEl.setAttribute("role", "button"); this.statusEl.setAttribute("tabindex", "0"); this.statusEl.setAttribute("data-tooltip-position", "top");
    this.statusIcon = kit.el(this.statusEl, "span", "orbit-sync-status-icon"); this.statusIcon.setAttribute("aria-hidden", "true");
    this.statusLabel = kit.el(this.statusEl, "span", "orbit-sync-status-text", "");
    this.presenceEl = kit.el(this.statusEl, "span", "orbit-sync-status-presence", ""); this.presenceEl.hidden = true;
    this.registerEditing();
    this.registerDomEvent(this.statusEl, "click", () => this.openPanel());
    this.registerDomEvent(this.statusEl, "keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this.openPanel(); } });
    this.addSettingTab(new SyncSettings(this.app, this));
    this.addCommand({ id: "sync-now", name: t("Sync now"), callback: () => { void this.run(() => this.syncNow()); } });
    this.addCommand({ id: "pause-sync", name: t("Pause sync"), callback: () => { void this.run(() => this.pause(0)); } });
    this.addCommand({ id: "resume-sync", name: t("Resume sync"), callback: () => { void this.run(() => this.resume()); } });
    this.addCommand({ id: "open-status", name: t("Show sync status"), callback: () => this.openPanel() });
    this.addCommand({ id: "clean-up", name: t("Clean up Orbit Sync's files on this device"), callback: () => new CleanupModal(this).open() });
    this.addCommand({ id: "apply-team-layout", name: t("Apply team layout"), callback: () => {
      void this.layoutSync.applyTeamNow().then(() => { new Notice(t("Team layout applied.")); }, error => { new Notice(t(error?.message || "Sync failed"), 8000); });
    } });
    this.api = Object.freeze({ version: 1, status: () => this.statusInfo(), syncNow: () => this.syncNow(), pause: ms => this.pause(ms), resume: () => this.resume(),
      conflicts: () => this.store.list().map(record => this.store.summary(record)), openConflict: id => this.openConflict(id),
      resolveConflict: (id, choice) => this.resolveConflict(id, choice), request: input => this.request(input),
      presence: path => this.presence.list(String(path || ""), Date.now()),
      renderConflict: (container, id, options = {}) => { const record = this.store.get(id); return record && container ? this.renderConflictInto(container, record, options) : null; },
      teamSettings: id => (this.configSync?.teamSettings ? this.configSync.teamSettings(String(id || "")) : { managed: false, editable: true, maintainers: [], local: [] }),
      delivery: path => this.delivery(path) });
    const touch = file => { if (typeof file?.path === "string" && inConflicts(file.path)) this.queueConflicts(); this.engine?.touch(typeof file?.path === "string" ? file.path : ""); };
    for (const name of ["modify", "create", "delete"]) this.registerEvent(this.app.vault.on(name, touch));
    this.registerEvent(this.app.vault.on("rename", (file, old) => { if (inConflicts(old)) this.queueConflicts(); touch(file); }));
    this.registerEvent(this.app.vault.on("raw", path => { if (typeof path === "string" && !quietRaw(path, this.app.vault.configDir || ".obsidian")) this.engine?.markDirty(path); }));
    this.registerDomEvent(window, "focus", () => this.syncOnReturn());
    this.registerDomEvent(window, "online", () => this.syncFor("online"));
    this.registerDomEvent(document, "visibilitychange", () => { if (document.visibilityState === "visible") { this.syncOnReturn(); this.renderPresence(); } });
    const onInput = event => this.noteInput(event);
    for (const name of new Set([...ACTIVITY_EVENTS, ...TYPING_EVENTS])) this.registerDomEvent(document, name, onInput, { capture: true, passive: true });
    this.lastTickAt = Date.now();
    this.registerInterval(window.setInterval(() => this.tick(), TICK_MS));
    this.render();
    const local = await this.readLocal();
    if (!this.active) return;
    this.local = { ...DEFAULTS, ...local };
    this.render();
    void this.scheduler.schedule(() => this.run(() => this.boot()), { priority: "background", label: "sync:boot", signal: this.unloading.signal }).catch(() => null);
  }
  onunload() {
    this.unloading?.abort();
    try { this.scheduler?.reset?.(FIRST_CYCLE_MILESTONE); } catch (error) { this.reportFailure("sync.milestone-reset-failed", error); }
    this.active = false; clearTimeout(this.conflictTimer); window.clearInterval(this.sessionTimer); this.sessionTimer = null;
    globalThis.document?.body?.classList?.remove?.("orbit-sync-active");
    this.engine?.stop();
    void this.log?.dispose?.().catch(() => {});
    try { this.configSync?.stop(); } catch {}
    this.api = undefined;
    try { this.layoutSync?.stop(); } catch {}
    for (const view of this.markdownViews()) view.containerEl?.querySelector?.(".orbit-sync-presence")?.remove();
    const app = this.app, id = this.manifest.id, dir = this.manifest.dir, plugin = this, saved = this.local?.obsidianGit ? { ...this.local.obsidianGit } : null;
    const config = this.configSync;
    if (config && !globalThis[RELOADING]) window.setTimeout(() => {
      if (globalThis[RELOADING] || app.plugins?.plugins?.[id] || (!plugin._userDisabled && app.plugins?.enabledPlugins?.has(id))) return;
      void Promise.resolve(config.suspendAppearance?.()).catch(() => {});
      void Promise.resolve(config.removeHook?.()).catch(() => {});
    }, 1000);
    if (saved && !globalThis[RELOADING]) window.setTimeout(() => {
      if (globalThis[RELOADING] || app.plugins?.plugins?.[id] || (!plugin._userDisabled && app.plugins?.enabledPlugins?.has(id))) return;
      void (async () => {
        await restoreValues(app, saved);
        if (await app.vault.adapter.exists(`${dir}/manifest.json`)) { const store = fileStore(app), local = await store.read(); local.obsidianGit = null; await store.write(local); }
      })().catch(error => console.error("Orbit Sync: restoring Obsidian Git", error));
    }, 1000);
    try { require("../../orbit-core/ui/floating").closeOverlays(this); } catch (error) { this.reportFailure("sync.overlays-close-failed", error); }
    releaseKitStyles(this);
  }

  localPath() { return `${this.manifest.dir}/device.json`; }
  async readLocal() { try { return JSON.parse(await this.app.vault.adapter.read(this.localPath())); } catch { return {}; } }
  async writeLocal() { await this.app.vault.adapter.write(this.localPath(), JSON.stringify(this.local, null, 2) + "\n"); }
  async updateLocal(patch) {
    const before = { ...this.local };
    Object.assign(this.local, patch); await this.writeLocal();
    if ((patch.letObsidianGit === true && !before.letObsidianGit) || (patch.enabled === false && before.enabled)) { await this.stopEngine(); await this.releaseObsidianGit(); }
    else if ("gitBinary" in patch || "fetchSeconds" in patch || "branch" in patch || patch.enabled === true || patch.letObsidianGit === false) { await this.stopEngine(); await this.boot(); }
    this.render();
  }
  conflictFolder() { return spellAs(place("conflicts"), rootNames(this.app)); }
  conflictFolders() { const names = rootNames(this.app); return CONFLICT_FOLDERS().map(folder => spellAs(folder, names)); }
  identity() { const api = this.app.plugins?.plugins?.["orbit-identity"]?.api; return api?.version === 1 ? api : null; }
  async run(action) {
    try { return await action(); }
    catch (error) { this.lastError = error?.message || String(error); this.render(); return undefined; }
  }

  followStore() {
    watchLayout(this, async () => { this.queueConflicts(0); await require("../../orbit-collab-core/account-state").reloadAccountStates(); });
  }
  storeLayoutReady() {
    this.storeReady ||= Promise.resolve().then(() => { setLayout(layoutOf(this.app)); return this.layoutCheck?.(); }).then(() => currentLayout(), () => currentLayout());
    return this.storeReady;
  }
  ensureConfig() {
    if (this.configSync || this.configFailed) return this.configSync;
    try { const { ConfigSync } = require("./config-sync"); this.configSync = new ConfigSync(this); }
    catch (error) { this.configFailed = true; this.lastError = error?.message || String(error); }
    return this.configSync;
  }
  firstCycleSettled() {
    try { this.scheduler?.signal?.(FIRST_CYCLE_MILESTONE); } catch (error) { this.reportFailure("sync.milestone-failed", error); }
  }
  reportFailure(event, error, data = {}) {
    try { this.log?.warn?.(event, { ...data, error: String(error?.message || error || "Error") }); } catch { return; }
  }
  async boot() {
    if (!this.active) return;
    const [team] = await Promise.all([this.readTeamSettings(), this.storeLayoutReady()]);
    if (!this.active) return;
    this.team = team;
    void this.store.load().then(() => this.render(), error => this.reportFailure("sync.conflicts-load-failed", error));
    this.ensureConfig();
    const root = this.app.vault.adapter?.getBasePath?.();
    if (!Platform.isDesktopApp || !root) { this.engine = null; this.render(); this.firstCycleSettled(); void this.startConfig(); return; }
    const git = await this.findGit(root);
    if (!this.active) return;
    const engine = this.engine = this.createEngine(root, git.binary);
    if (git.version) engine.gitVersion = git.version;
    await this.configSync?.ensureState?.();
    if (!this.active || this.engine !== engine) return;
    void this.startConfig();
    if (!this.local.enabled || this.local.letObsidianGit) { this.render(); this.firstCycleSettled(); return; }
    let checked = null;
    try { checked = await engine.checkGit(); } catch { checked = null; }
    if (!this.active || this.engine !== engine) return;
    if (checked && !checked.supported) {
      engine.set({ state: "unsupported", message: "Update Git to 2.38 or newer to use Orbit Sync", detail: `git ${checked.version}` });
      this.firstCycleSettled();
      await this.releaseObsidianGit();
      return;
    }
    this.firstCycle = Promise.resolve(engine.start())
      .catch(error => { this.lastError = error?.message || String(error); this.render(); })
      .finally(() => { if (this.engine === engine) this.firstCycleSettled(); });
  }
  async startConfig() {
    if (!this.configSync || this.configStarted) return;
    this.configStarted = true;
    try { this.layoutSync?.start(); } catch (error) { this.reportFailure("sync.layout-start-failed", error); }
    try { await this.configSync.start(); } catch (error) { this.lastError = error?.message || String(error); this.render(); }
  }
  async stopEngine() {
    const engine = this.engine;
    if (!engine) return;
    engine.stop(); this.markActive();
    try { await engine.running; } catch {}
  }
  async findGit(root) {
    const { execFile } = require("node:child_process");
    const { trustedGit } = require("./config-policy");
    const customGit = trustedGit(this.local.gitBinary, this.app) ? this.local.gitBinary : "";
    const candidates = [customGit, "git", ...(Platform.isWin ? ["C:\\Program Files\\Git\\cmd\\git.exe", "C:\\Program Files (x86)\\Git\\cmd\\git.exe"] : ["/opt/homebrew/bin/git", "/usr/local/bin/git", XCRUN_GIT_SHIM])].filter(Boolean);
    const ask = (binary, args) => new Promise(resolve => {
      try { execFile(binary, args, { cwd: root, timeout: GIT_PROBE_TIMEOUT_MS, windowsHide: true }, (error, stdout) => resolve(error ? null : String(stdout || "").trim())); }
      catch { resolve(null); }
    });
    for (const binary of candidates) {
      const answer = await ask(binary, ["--version"]);
      if (answer === null) continue;
      const version = answer.replace(/^git version\s*/, "");
      return { binary: await this.withoutGitShim(binary, version, ask), version };
    }
    return { binary: candidates[0] || "git", version: "" };
  }
  async withoutGitShim(binary, version, ask, gitOnPath = pathGit) {
    if (!Platform.isMacOS || (binary !== XCRUN_GIT_SHIM && (binary !== "git" || (await gitOnPath()) !== XCRUN_GIT_SHIM))) return binary;
    const real = await ask(XCRUN, ["--find", "git"]);
    if (typeof real !== "string" || !real.startsWith("/") || real === XCRUN_GIT_SHIM) return binary;
    const answer = await ask(real, ["--version"]);
    return typeof answer === "string" && answer.replace(/^git version\s*/, "") === version ? real : binary;
  }
  createEngine(root, binary) {
    const { execFile } = require("node:child_process"), fs = require("node:fs").promises;
    const { SyncEngine } = require("./engine"), { createGit } = require("./git"), { trailerBlock } = require("../../orbit-collab-core/editing");
    let engine = null;
    const counted = (...args) => { engine?.countGit(); return execFile(...args); };
    const git = createGit({ execFile: counted, cwd: root, binary, env: process.env });
    engine = new SyncEngine({ git, fs, root, settings: { fetchMs: Math.max(5, Number(this.local.fetchSeconds) || 10) * 1000, configDir: this.app.vault.configDir || ".obsidian", conflictFolder: () => place("conflicts"), branch: this.local.branch || "", upstream: this.local.upstream || "", log: this.log },
      hooks: {
        active: () => document.visibilityState === "visible" && document.hasFocus() && Date.now() - (this.lastInput || 0) < ACTIVE_MS,
        protection: () => this.configSync?.protection?.() || null,
        onProtected: report => this.onProtected(report),
        privateFolder: () => this.configSync?.privateFolder?.() || "",
        openPaths: () => this.openPaths(),
        onPrivateSorted: report => this.onPrivateSorted(report),
        onStatus: status => { this.render(); this.claim(status); },
        saveEditors: () => this.saveEditors(),
        editors: list => this.editorSession(list),
        onDeletionsHeld: report => { new Notice(t("{count} files were deleted on this device at once. They are not deleted for the team until you confirm in the sync status.", { count: report.count }), 15000); },
        access: () => this.configSync?.access?.() || null,
        accessFallback: () => this.configSync?.accessFallback?.() || null,
        accessAudit: () => this.configSync?.accessAudit?.() || null,
        onAccessHeld: report => this.onAccessHeld(report),
        accessContext: () => this.accessContext(),
        verifyObsidian: input => this.configSync?.verifyPulledObsidian?.(input.changed, input.before),
        pulling: detail => this.announcePulling(detail),
        pulled: detail => this.announcePulled(detail),
        afterIntegrate: input => this.afterIntegrate(input),
        pushed: detail => this.announcePushed(detail),
        remoteHead: input => this.remoteHead(input),
        teamActive: () => this.presence.size(Date.now()) > 0,
        filterCommit: (paths, options) => (this.configSync?.filterCommit ? this.configSync.filterCommit(paths, options) : { stage: paths, revert: [] }),
        signingRequired: () => this.configSync?.signingRequired?.() || false,
        signedOnly: path => this.configSync?.signedOnly?.(path) || false,
        signersFile: path => this.configSync?.signersFile?.(path) || false,
        afterRevert: paths => this.configSync?.afterRevert?.(paths),
        keepsLocal: path => this.configSync?.keepsLocal?.(path) || false,
        members: () => this.identity()?.getMembers?.() || [],
        devices: () => [this.identity()?.deviceId?.(), this.app.plugins?.plugins?.["orbit-split-explorer"]?.deviceId].filter(id => typeof id === "string" && id),
        onConflicts: () => this.queueConflicts(0),
        commitTrailer: staged => trailerBlock(this.tracker.sessionsFor(staged, Date.now())),
        afterCommit: (staged, detail) => { this.tracker.committed(staged); this.announceCommit(staged, detail); void this.configSync?.afterCommit?.(staged, detail)?.catch?.(() => {}); },
        hot: () => this.presence.hot(this.app.workspace.getActiveFile?.()?.path || "", Date.now()),
      } });
    return engine;
  }
  openPaths() {
    const paths = new Set();
    const add = path => { if (typeof path === "string" && path) paths.add(path); };
    try {
      this.app.workspace.iterateAllLeaves(leaf => {
        add(leaf?.view?.file?.path);
        try { add(leaf?.getViewState?.()?.state?.file); } catch {}
      });
    } catch {}
    const active = this.app.workspace.getActiveFile?.()?.path;
    if (active) paths.add(active);
    return [...paths];
  }
  async accessContext() {
    const api = this.identity();
    let memberRoot = "", members = [], revision = "";
    try { memberRoot = (await this.configSync?.memberRoot?.()) || ""; } catch { memberRoot = ""; }
    try { members = (api?.getMembers?.() || []).map(member => ({ id: member.id, label: member.label })); revision = String(api?.journalRevision?.() || ""); } catch { members = []; }
    const decisionOf = id => {
      if (!api || typeof id !== "string") return null;
      try {
        if (api.isCold?.("decision", id)) return null;
        const record = api.get("decision", id);
        if (record) {
          return { exists: true, deleted: false, archived: Boolean(record.archived), owner: String(record.values?.owner || ""), rationale: String(record.values?.rationale || ""),
            options: Array.isArray(record.values?.options) ? record.values.options.map(option => String(option?.id || "")) : [] };
        }
        const hidden = api.hidden?.("decision", id);
        return hidden ? { exists: true, deleted: true, owner: "", deletedBy: String(hidden.actor || "") } : { exists: false };
      } catch { return null; }
    };
    const requesterOf = info => {
      try {
        const decision = api && info?.decisionId ? api.get("decision", info.decisionId) : null;
        return decision ? reviewRequester(info, decision, api.get("ballot", `${decision.id}--${decision.values?.owner}`)) : "";
      } catch { return ""; }
    };
    return { memberRoot, members, decisionOf, requesterOf, key: `${memberRoot}\0${revision}\0${members.map(member => `${member.id}:${member.label}`).join(",")}` };
  }
  onAccessHeld(report) {
    const now = Date.now();
    if (now - (this.accessNoticeAt || 0) >= 60000) {
      this.accessNoticeAt = now;
      new Notice(t("{count} of your changes are not synced: you have no permission to change them there. See the sync status.", { count: report.count }), 12000);
    }
    this.render();
  }
  noteRename(file, old) {
    if (!this.engine || typeof old !== "string" || typeof file?.path !== "string") return;
    const pairs = [];
    const walk = folder => { for (const child of folder.children || []) { if (pairs.length >= 5000) return; if (Array.isArray(child.children)) walk(child); else pairs.push([`${old}${child.path.slice(file.path.length)}`, child.path]); } };
    if (Array.isArray(file.children)) walk(file); else pairs.push([old, file.path]);
    this.engine.noteRenames(pairs);
  }
  onPrivateSorted(report) {
    const folder = `${report.folder}/`;
    if (report.moved) new Notice(t("Moved {count} files that Git ignores into {folder}; they keep their paths there.", { count: report.moved, folder }), 12000);
    else if (report.removed) new Notice(t("Removed {count} folders that only system files kept.", { count: report.removed }), 8000);
    if (report.secrets && !this.secretsNoticed) {
      this.secretsNoticed = true;
      new Notice(t("{count} credential files (.env, keys) that Git ignores stay where they are; move them out of the vault.", { count: report.secrets }), 15000);
    }
  }
  onProtected(report) {
    const maintainers = this.configSync?.maintainersLabel?.() || t("the maintainers");
    if (report.restored.length || report.moved.length) new Notice(t("These files are managed by the maintainers; your changes were saved to {folder}. To change them, contact {maintainers}.", { folder: `${report.folder}/`, maintainers }), 15000);
    if (report.topLevel.length) {
      const tops = [...new Set(report.topLevel.map(path => path.split("/")[0]))];
      new Notice(t("New top-level files and folders are not synced ({paths}). Only the maintainers add them; contact {maintainers}.", { paths: tops.slice(0, 5).join(", "), maintainers }), 15000);
    }
    this.render();
  }

  markdownViews() { return this.app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).filter(view => view instanceof MarkdownView && view.file && view.editor); }
  async saveEditors() { for (const view of this.markdownViews()) { try { await view.save(); } catch {} } }
  async editorSession(list) {
    const views = this.markdownViews();
    if (!views.length) return null;
    const changing = new Set(await list()), open = new Map();
    for (const view of views) if (changing.has(view.file.path)) open.set(view.file.path, [...(open.get(view.file.path) || []), view]);
    if (!open.size) return null;
    const saves = new Map([...open.keys()].map(path => [path, []])), state = new Map(), wrapped = [];
    for (const [path, items] of open) {
      for (const view of items) {
        const start = typeof view.lastSavedData === "string" ? view.lastSavedData : null, entry = { start, seen: start, reload: null };
        state.set(view, entry);
        const original = view.setViewData;
        if (typeof original !== "function") continue;
        const own = Object.prototype.hasOwnProperty.call(view, "setViewData");
        const wrapper = function (...args) {
          try { const text = typeof view.lastSavedData === "string" ? view.lastSavedData : null; entry.reload = { at: saves.get(path).length, base: text }; entry.seen = text; } catch {}
          return original.apply(this, args);
        };
        try { view.setViewData = wrapper; wrapped.push({ view, own, original, wrapper }); } catch {}
      }
    }
    const ref = this.app.vault.on("modify", file => {
      const texts = saves.get(file?.path);
      if (!texts) return;
      for (const view of open.get(file.path)) {
        const entry = state.get(view), text = typeof view.lastSavedData === "string" ? view.lastSavedData : null;
        if (text === null || text === entry.seen) continue;
        entry.seen = text;
        if (texts.at(-1) !== text && texts.length < 20) texts.push(text);
      }
    });
    const live = path => (open.get(path) || []).find(view => view.file?.path === path && view.editor && view.containerEl?.isConnected);
    return {
      paths: [...open.keys()],
      composing: () => [...open].filter(([path, items]) => items.some(view => view.file?.path === path && view.containerEl?.isConnected && composingIn(view))).map(([path]) => path),
      read: async path => {
        const view = live(path), texts = saves.get(path) || [];
        if (!view) return { text: null, seen: [...texts] };
        const entry = state.get(view), saved = typeof view.lastSavedData === "string" ? view.lastSavedData : null;
        if (saved !== null && saved !== entry.seen && !texts.includes(saved)) return { text: view.getViewData(), seen: [...texts], base: saved };
        return { text: view.getViewData(), seen: entry.reload ? texts.slice(0, entry.reload.at) : [], base: entry.reload ? entry.reload.base : entry.start };
      },
      write: async (path, text, from = null) => {
        const views = (open.get(path) || []).filter(view => view.file?.path === path && view.editor && view.containerEl?.isConnected);
        if (views.length) return this.writeThroughEditor(views[0], text, from, views);
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!file || file.children) return false;
        await this.app.vault.modify(file, text);
        return true;
      },
      redirect: async (fromPath, toPath, text) => {
        const target = this.app.vault.getAbstractFileByPath(toPath);
        if (!target || target.children) return false;
        const views = (open.get(fromPath) || []).filter(view => view.containerEl?.isConnected);
        let moved = false;
        for (const view of views) {
          let leaf = null;
          try { this.app.workspace.iterateAllLeaves(item => { if (item?.view === view) leaf = item; }); } catch { leaf = null; }
          if (leaf && typeof leaf.openFile === "function") {
            await leaf.openFile(target, { active: false });
            if (typeof leaf.view?.setViewData === "function" && leaf.view.getViewData?.() !== text) leaf.view.setViewData(text, false);
            moved = true;
          }
        }
        return moved;
      },
      close: () => {
        this.app.vault.offref(ref);
        for (const item of wrapped) {
          try { if (item.view.setViewData === item.wrapper) { if (item.own) item.view.setViewData = item.original; else delete item.view.setViewData; } } catch {}
        }
      },
    };
  }
  async writeThroughEditor(view, text, from = null, views = [view]) {
    const lf = value => String(value).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    if (views.some(composingIn)) return "changed";
    const editing = typeof view.getMode !== "function" || view.getMode() === "source", editor = view.editor;
    const current = editing ? editor.getValue() : view.getViewData();
    if (from !== null && (lf(current) !== from || views.some(item => item !== view && lf(item.getViewData()) !== from))) return "changed";
    if (current !== text && !editing) view.setViewData(text, false);
    else if (current !== text) {
      const changes = minimalChanges(current, text), cm = editor.cm;
      if (cm && typeof cm.dispatch === "function") {
        const Transaction = cm?.Transaction || cmTransaction();
        const annotations = Transaction?.addToHistory?.of ? [Transaction.addToHistory.of(false)] : undefined;
        cm.dispatch({ changes: changes.length === 1 ? changes[0] : changes, userEvent: "orbit-sync.merge", ...(annotations ? { annotations } : {}) });
      } else {
        for (let index = changes.length - 1; index >= 0; index--) {
          const change = changes[index];
          editor.replaceRange(change.insert, editor.offsetToPos(change.from), editor.offsetToPos(change.to));
        }
      }
    }
    let diskRaw = null;
    try { diskRaw = await this.app.vault.adapter.read(view.file.path); } catch { diskRaw = null; }
    if (diskRaw !== null && lf(diskRaw) === lf(text)) {
      if (typeof view.lastSavedData === "string" || "lastSavedData" in view) view.lastSavedData = diskRaw;
      return true;
    }
    await view.save();
    try {
      const disk = lf(await this.app.vault.adapter.read(view.file.path)), now = view.getViewData();
      if (disk !== lf(now) && view.lastSavedData === now) { view.lastSavedData = disk; await view.save(); }
    } catch {}
    return true;
  }
  async afterIntegrate({ changed, before, git } = {}) {
    await this.readPresence(git, before).catch(error => this.reportFailure("sync.presence-read-failed", error));
    try { await this.configSync?.afterIntegrate?.(changed, before); } catch (error) { this.lastError = error?.message || String(error); this.render(); }
    if (Array.isArray(changed) && changed.some(path => ACCOUNT_TABS_PATH.test(String(path)))) void this.layoutSync?.refreshTabs?.();
  }
  announcePulled(detail = {}) {
    const lists = { added: pathList(detail.added), modified: pathList(detail.modified), deleted: pathList(detail.deleted) };
    const before = typeof detail.before === "string" ? detail.before : "", after = typeof detail.after === "string" ? detail.after : "";
    this.announce("orbit-sync:pulled", { changed: pathList(detail.changed) || [], before, after, ...lists, at: Number.isFinite(detail.at) ? detail.at : Date.now() });
    if (detail.failed !== true && after && after !== before) this.publish("git.head", { before, after, ...lists, own: false });
  }
  announce(name, detail) {
    try { this.app.workspace.trigger(name, detail); } catch (error) { this.reportFailure("sync.event-failed", error, { event: name }); }
  }
  publish(kind, detail) {
    try { require("../../orbit-core/runtime/change-bus").changeBus(this.app).publish(kind, detail); } catch (error) { this.reportFailure("sync.publish-failed", error, { kind }); }
  }
  announcePulling(detail = {}) {
    this.announce("orbit-sync:pulling", { before: detail.before || "", target: detail.target || "", added: pathList(detail.added), modified: pathList(detail.modified), deleted: pathList(detail.deleted) });
  }
  announceCommit(staged, detail = {}) {
    const lists = { added: pathList(detail?.added), modified: pathList(detail?.modified), deleted: pathList(detail?.deleted) };
    const known = Object.values(lists).every(Array.isArray);
    const paths = known ? [...new Set([...lists.added, ...lists.modified, ...lists.deleted])] : pathList(staged) || [];
    if (!paths.length) return;
    this.publish("sync.delivery", { paths, state: "committed" });
    if (known && typeof detail?.after === "string" && detail.after) this.publish("git.head", { before: detail.before || "", after: detail.after, ...lists, own: true });
  }
  announcePushed(detail = {}) {
    const paths = pathList(detail.paths) || [];
    this.announce("orbit-sync:pushed", { paths, at: Date.now() });
    if (paths.length) this.publish("sync.delivery", { paths, state: "pushed" });
  }
  delivery(path) {
    let state = "";
    try { state = this.engine?.delivery?.(String(path || "")) || ""; } catch { state = ""; }
    return DELIVERY_STATES.has(state) ? state : "local";
  }
  async readPresence(git, before) {
    if (!git || !before) return;
    const text = await git.text([...LOG_ARGS, `${before}..HEAD`], { ok: [0, 128] });
    const members = this.identity()?.getMembers?.() || [], self = this.identity()?.getActor?.() || this.configSync?.login || "";
    if (this.presence.ingest(parseLog(text), { login: commit => loginOf(commit.email, commit.name, members), self, now: Date.now(), own: this.tracker.ownSessions() })) this.renderPresence();
  }

  sectionAt(file, line, editor = null) {
    let section = "";
    if (typeof editor?.getLine === "function" && typeof editor.lineCount === "function") {
      const last = Math.min(line, editor.lineCount() - 1);
      let from = 0, fence = "";
      if (String(editor.getLine(0) ?? "").replace(/^\uFEFF/, "") === "---") {
        for (let n = 1; n < editor.lineCount(); n++) if (editor.getLine(n) === "---") { from = n + 1; break; }
        if (!from || last < from) return "";
      }
      for (let n = from; n <= last; n++) {
        const text = editor.getLine(n), marker = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1];
        if (marker) { if (!fence) fence = marker[0]; else if (marker[0] === fence) fence = ""; continue; }
        const heading = !fence && /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(text);
        if (heading) section = heading[1].trim();
      }
      return section;
    }
    for (const heading of this.app.metadataCache.getFileCache(file)?.headings || []) { if (heading.position.start.line <= line) section = heading.heading; else break; }
    return section;
  }
  noteInput(event) {
    const now = Date.now();
    if (TYPING_EVENTS.has(event?.type)) this.lastTyping = now;
    if (!ACTIVITY_EVENTS.has(event?.type)) return;
    const idle = now - (this.lastInput || 0) > ACTIVE_MS;
    this.lastInput = now;
    if (idle) this.engine?.wake("input");
  }
  sectionUnderCursor(file, editor, now) {
    const line = editor.getCursor().line, lineCount = typeof editor.lineCount === "function" ? editor.lineCount() : -1, seen = this.sectionSeen;
    const text = typeof editor.getLine === "function" ? String(editor.getLine(line) ?? "") : "";
    const samePlace = Boolean(seen) && seen.path === file.path && seen.line === line && seen.lineCount === lineCount && now - seen.at < SECTION_STALE_MS && !SECTION_MARK.test(text);
    if (samePlace || (seen && seen.path === file.path && now - seen.at < SECTION_MS)) return seen.section;
    const section = this.sectionAt(file, line, editor);
    this.sectionSeen = { path: file.path, line, lineCount, section, at: now };
    return section;
  }
  noteEdit(editor, file) {
    if (!file?.path || typeof editor?.getCursor !== "function" || Date.now() - this.lastTyping > TYPING_WINDOW_MS) return;
    const now = Date.now();
    try { this.tracker.edit(file.path, this.sectionUnderCursor(file, editor, now), now); } catch (error) { this.reportFailure("sync.session-failed", error); return; }
    this.watchSessions();
  }
  registerEditing() {
    this.registerEvent(this.app.workspace.on("editor-change", (editor, info) => this.noteEdit(editor, info?.file)));
    this.registerEvent(this.app.workspace.on("layout-change", () => { this.tracker.keepOpen(new Set(this.markdownViews().map(view => view.file.path)), Date.now()); this.renderPresence(); }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.renderPresence()));
    this.registerEvent(this.app.vault.on("rename", (file, old) => { this.tracker.rename(old, file.path); this.presence.rename(old, file.path); this.noteRename(file, old); }));
  }
  watchSessions() {
    if (this.sessionTimer || !this.active) return;
    this.sessionTimer = window.setInterval(() => this.checkSessions(), SESSION_CHECK_MS);
  }
  checkSessions() {
    const now = Date.now(), view = this.app.workspace.getActiveViewOfType?.(MarkdownView);
    if (view?.file && view.editor && this.tracker.live.has(view.file.path)) {
      try { this.tracker.cursor(view.file.path, this.sectionUnderCursor(view.file, view.editor, now), now); } catch (error) { this.reportFailure("sync.session-failed", error); }
    }
    this.tracker.expire(now);
    if (!this.tracker.live.size && !this.tracker.ended.length) { window.clearInterval(this.sessionTimer); this.sessionTimer = null; }
  }
  tick() {
    const now = Date.now(), last = this.lastTickAt || now, visible = document.visibilityState === "visible";
    this.lastTickAt = now;
    if (visible && now - last > TICK_MS + SLEEP_GAP_MS) this.syncFor("wake");
    if (visible && (this.presence.size?.() !== 0 || this.pillsShown)) this.renderPresence();
  }
  syncFor(reason) {
    const engine = this.engine;
    if (!engine || engine.stopped) return false;
    engine.reconnect(reason);
    return true;
  }
  syncOnReturn() {
    const engine = this.engine, now = Date.now();
    if (!engine || engine.stopped || now - (this.returnSyncAt || 0) < RETURN_SYNC_GAP_MS || now - (engine.status().at || 0) < RETURN_SYNC_GAP_MS) return false;
    this.returnSyncAt = now;
    void engine.sync("focus");
    return true;
  }
  presenceName(login) { return this.identity()?.getMembers?.()?.find?.(member => member.id === login)?.label || login; }
  presenceText(list) {
    if (!list.length) return "";
    if (list.length > 1) return t("{count} people are editing", { count: list.length });
    const [item] = list, name = this.presenceName(item.login);
    if (item.self) return item.section ? t("You are editing “{section}” on another device", { section: item.section }) : t("You are editing this note on another device");
    return item.section ? t("@{name} is editing “{section}”", { name, section: item.section }) : t("@{name} is editing this note", { name });
  }
  renderPresence() {
    if (!this.presenceEl) return;
    const now = Date.now(), active = this.app.workspace.getActiveFile?.()?.path || "";
    const text = this.presenceText(this.presence.list(active, now));
    this.presenceEl.hidden = !text; this.presenceEl.textContent = text;
    if (this.presence.size?.() === 0 && !this.pillsShown) return;
    let shown = false;
    for (const view of this.markdownViews()) {
      const header = view.containerEl?.querySelector?.(".view-header");
      if (!header) continue;
      const list = this.presence.list(view.file.path, now);
      let pill = header.querySelector(".orbit-sync-presence");
      if (!list.length) { pill?.remove(); continue; }
      shown = true;
      if (!pill) {
        pill = header.ownerDocument.createElement("span"); pill.className = "orbit-sync-presence";
        header.insertBefore(pill, header.querySelector(".view-actions"));
      }
      pill.replaceChildren();
      kit.el(pill, "span", "orbit-sync-presence-dot");
      kit.el(pill, "span", "orbit-sync-presence-text", list.length > 1 ? t("{count} people are editing", { count: list.length }) : list[0].self ? t("Editing on your other device") : t("@{name} is editing", { name: this.presenceName(list[0].login) }));
      pill.setAttribute("aria-label", list.map(item => { const text = this.presenceText([item]); return !item.self && this.presenceName(item.login) !== item.login ? `${text} (@${item.login})` : text; }).join("\n"));
      pill.setAttribute("data-tooltip-position", "bottom");
    }
    this.pillsShown = shown;
  }

  renderConflictInto(container, record, { compact = false, onDone, onOpen, onOpenCopy } = {}) {
    return require("./conflict-card").renderConflictCard(container, record, { compact, viewer: this.identity()?.getActor?.() || this.configSync?.login || "",
      onResolve: choice => this.resolveConflict(record.id, choice), onDone,
      onOpenCopy: onOpenCopy || (() => this.revealConflict(record, { copy: true })),
      onOpen: onOpen || (opts => this.revealConflict(record, opts)) });
  }

  localStore() { return { read: async () => this.local, write: async local => { this.local = local; await this.writeLocal(); } }; }
  async takeOverObsidianGit() { await takeOver(this.app, this.localStore()); }
  claim(status) {
    if (this.claimed || this.claiming || !this.active || !["synced", "offline"].includes(status?.state)) return;
    if (!this.local.enabled || this.local.letObsidianGit) return;
    this.claiming = true;
    this.claimDone = (async () => {
      try {
        if ((!this.local.branch && status.branch) || (!this.local.upstream && status.upstream)) {
          this.local.branch ||= status.branch; this.local.upstream ||= status.upstream;
          await this.writeLocal();
          if (this.engine) { this.engine.settings.branch = this.local.branch; this.engine.settings.upstream = this.local.upstream; }
        }
        await this.takeOverObsidianGit();
        this.claimed = true; this.markActive();
      } catch (error) { this.lastError = error?.message || String(error); }
      finally { this.claiming = false; }
    })();
  }
  async releaseObsidianGit() { try { await this.configSync?.suspendAppearance?.(); } catch {} try { await this.configSync?.removeHook?.(); } catch {} this.claimed = false; this.markActive(); await restoreObsidianGit(this.app, this.localStore()); }
  syncsDevice() {
    const engine = this.engine;
    return Boolean(this.active && engine && !engine.stopped && this.local.enabled && !this.local.letObsidianGit
      && engine.state?.state !== "unsupported" && (this.claimed || this.local.obsidianGit));
  }
  async retakeObsidianGit() {
    if (this.claiming) await this.claimDone;
    if (this.syncsDevice()) { await this.takeOverObsidianGit(); this.markActive(); }
  }
  async rememberObsidianGit(values) {
    if (this.local.obsidianGit || !values || !Object.keys(values).length) return;
    this.local.obsidianGit = { ...values };
    await this.writeLocal();
  }
  markActive() { globalThis.document?.body?.classList?.toggle?.("orbit-sync-active", this.syncsDevice()); }

  statusInfo() {
    const engine = this.engine?.status() || { state: this.engine === undefined && this.active ? "idle" : "off", message: "", detail: "", at: 0, ahead: 0, behind: 0, skipped: [], heldDeletes: null, heldAccess: [], heldTotal: 0, accessNotes: [], accessError: null, waitingMerge: [], crossed: [], paused: null, branch: "", upstream: "" };
    const state = this.visibleState((!this.local.enabled || this.local.letObsidianGit) && engine.state !== "unsupported" ? (engine.paused ? "paused" : "off") : engine.state, engine);
    let config = null, access = { enforce: false, problem: "" };
    try { config = this.configSync?.status?.() || null; } catch { config = null; }
    try { access = this.configSync?.accessStatus?.() || access; } catch {}
    return { ...engine, state, unpushed: engine.ahead || 0, conflicts: this.store?.list().length || 0, config, detail: engine.detail || this.lastError || "",
      teamLayoutPending: Boolean(this.layoutSync?.pendingTeam), teamLayoutBlocked: this.layoutSync?.blocked || "", accountTabsPending: Boolean(this.layoutSync?.pendingTabs),
      access };
  }
  statusText(info) {
    const [, label] = STATE[info.state] || STATE.idle;
    let text = t(label, { time: info.at ? clock(info.at) : "" });
    if (info.state === "offline" && info.unpushed) text = t("Offline · {count} unpushed", { count: info.unpushed });
    if (["blocked", "unsupported", "error", "auth"].includes(info.state) && info.message && info.message !== "Sync failed") text = t(info.message);
    if (info.state === "blocked" && info.nameClashes?.length) text = t("Sync stopped: {names} differ only in letter case or form. A maintainer removes one of the two names with Git; this device then syncs again by itself.", { names: clashNames(info.nameClashes) });
    if (info.state === "waiting" && info.message && info.message !== "Waiting for another Git process") text = t(info.message);
    if (info.heldDeletes?.count) text += ` · ${t("{count} deletions waiting", { count: info.heldDeletes.count })}`;
    const held = info.heldAccess || [], total = info.heldTotal || held.length;
    if (held.length) text += ` · ${held.every(item => item.reason === "account") ? t("{count} changes wait for this device's account", { count: total }) : t("{count} changes not synced: no permission", { count: total })}`;
    if (info.waitingMerge?.length) text += ` · ${t("{count} notes wait to merge the team's change: pause typing for a moment", { count: info.waitingMerge.length })}`;
    if (info.crossed?.length) text += ` · ${t("{count} commits crossed the edit rules", { count: info.crossed.length })}`;
    if (info.skipped?.length) text += ` · ${t("{count} files not synced", { count: info.skipped.length })}`;
    if (info.conflicts) text += ` · ${t("{count} conflicts kept", { count: info.conflicts })}`;
    if (info.kept?.count && Date.now() - (info.kept.at || 0) < HOUR) text += ` · ${t("{count} changes kept aside", { count: info.kept.count })}`;
    return text;
  }
  visibleState(state, engine) {
    if (state !== "syncing") { this.settledState = state; return state; }
    return QUIET_REASONS.has(engine?.reason) && RETRYING_STATES.has(this.settledState) ? this.settledState : state;
  }
  render() {
    if (!this.statusEl) return;
    const info = this.statusInfo(), [icon] = STATE[info.state] || STATE.idle;
    const full = this.statusText(info);
    const attention = (info.conflicts || 0) + (info.skipped?.length || 0) + (info.heldTotal || info.heldAccess?.length || 0) + (info.waitingMerge?.length || 0) + (info.crossed?.length || 0) + (info.heldDeletes?.count || 0);
    const short = info.state === "synced" ? clock(info.at) : t((STATE[info.state] || STATE.idle)[1], { time: info.at ? clock(info.at) : "" });
    const label = attention ? `${short} · ${attention}` : short;
    const warning = ["auth", "unavailable", "blocked", "error", "unsupported"].includes(info.state) || Boolean(info.conflicts) || Boolean(info.heldDeletes?.count) || Boolean(info.heldAccess?.length) || Boolean(info.waitingMerge?.length);
    const view = JSON.stringify([info.state, info.conflicts ? 1 : 0, label, full, warning]);
    if (view !== this.statusView) {
      this.statusView = view;
      this.statusIcon.replaceChildren();
      drawIcon(this.statusIcon, info.conflicts ? "git-merge" : icon);
      this.statusEl.classList.toggle("is-syncing", info.state === "syncing");
      this.statusEl.classList.toggle("mod-warning", warning);
      this.statusLabel.textContent = label;
      this.statusEl.setAttribute("aria-label", full);
    }
    const digest = JSON.stringify([info.state, info.message, info.detail, info.ahead, info.conflicts, info.skipped?.length, info.setAside?.length,
      info.paused, info.staleLock, info.heldDeletes?.count, info.teamLayoutPending, info.teamLayoutBlocked, info.accountTabsPending, info.kept?.at, info.config?.state,
      info.config?.problems?.length, info.config?.pending?.length, info.config?.message, this.lastError, language(),
      (info.heldAccess || []).map(item => `${item.path}\0${item.reason}\0${item.mixed ? 1 : 0}\0${item.conflicts || 0}\0${item.orphan ? 1 : 0}`), info.heldTotal, (info.accessNotes || []).length,
      info.accessError?.at, (info.waitingMerge || []).map(item => item.path), (info.crossed || []).length, info.access?.problem]);
    if (digest !== this.renderDigest) {
      this.renderDigest = digest;
      this.markActive();
      this.app.workspace.trigger("orbit-sync:changed", info);
    }
    if (this.publishedState === undefined) this.publishedState = info.state;
    else if (info.state !== this.publishedState) {
      this.publishedState = info.state;
      this.publish("sync.state", { state: info.state });
    }
  }
  openPanel() { new SyncPanel(this).open(); }
  queueConflicts(delay = 300) {
    clearTimeout(this.conflictTimer);
    this.conflictTimer = setTimeout(() => { void this.store.load().then(() => this.render()); }, delay);
  }

  async syncNow() {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    if (!this.local.enabled || this.local.letObsidianGit) throw new Error(t("Git sync is off on this device. Turn it on in Orbit Sync's settings."));
    if (this.engine.state.state === "unsupported") throw new Error(t("Update Git to 2.38 or newer to use Orbit Sync"));
    this.engine.stopped = false;
    return this.engine.sync("manual");
  }
  async pause(ms = 0) {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    if (!this.local.enabled || this.local.letObsidianGit || this.engine.state.state === "unsupported") throw new Error(t("Orbit Sync is not syncing this device; Obsidian Git is. Pause Obsidian Git instead."));
    await this.engine.pause(Math.max(0, Number(ms) || 0), this.identity()?.getActor?.() || "");
    return this.statusInfo();
  }
  async resume() {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    const on = this.local.enabled && !this.local.letObsidianGit && this.engine.state.state !== "unsupported";
    if (on) this.engine.stopped = false;
    await this.engine.resume({ sync: on });
    return this.statusInfo();
  }
  async deletions(action) {
    this.requireSyncing();
    if (action === "confirm") await this.engine.confirmDeletions();
    else if (action === "restore") await this.engine.restoreDeletions();
    else throw requestErrors().requestRefusal("action must be confirm or restore.", "INVALID_ARGUMENT");
    return this.statusInfo();
  }
  async readAccess() { try { await this.configSync?.accessFile?.(); } catch {} }
  async discardHeld(path) {
    this.requireSyncing();
    const result = await this.engine.discardHeld(path);
    this.render();
    return result;
  }
  async mergeDeferred(path) {
    this.requireSyncing();
    const result = await this.engine.mergeDeferred(path);
    this.render();
    return result;
  }
  async askToEdit(path) {
    const entry = this.engine?.heldEntry?.(path);
    if (!entry) throw new Error(t("This change is no longer held."));
    const host = this.app.plugins?.plugins?.["orbit-identity"]?.access;
    if (typeof host?.askToEdit !== "function") throw new Error(t("Orbit Identity is needed to ask for edit access."));
    const owner = entry.owners[0] || "";
    await host.askToEdit(entry.ruled || entry.path, owner);
    return { path: entry.ruled || entry.path, owner };
  }
  requireSyncing() {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    if (!this.local.enabled || this.local.letObsidianGit) throw new Error(t("Git sync is off on this device. Turn it on in Orbit Sync's settings."));
  }
  async accessRequest({ action = "list", path, paths } = {}) {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    await this.readAccess();
    const list = () => {
      const info = this.statusInfo();
      return { enforce: info.access.enforce, problem: info.access.problem, held: info.heldAccess || [], total: info.heldTotal || (info.heldAccess || []).length,
        notes: info.accessNotes || [], error: info.accessError || null, waiting: info.waitingMerge || [], crossed: info.crossed || [] };
    };
    if (action === "list") return list();
    if (action === "clear") {
      if (this.configSync?.role !== "maintainer") throw requestErrors().requestRefusal("Only a maintainer's device lists, and clears, the commits that crossed the edit rules.", "FORBIDDEN");
      await this.engine.clearCrossed();
      return list();
    }
    if (action === "dismiss") { this.engine.clearAccessNotes(); this.render(); return list(); }
    if (!ACCESS_ACTIONS.includes(action)) throw new Error("action must be list, discard, restore, keep, ask, merge, dismiss or clear.");
    const many = Array.isArray(paths);
    const wanted = many ? [...new Set(paths.filter(item => typeof item === "string" && item))] : typeof path === "string" && path ? [path] : [];
    if (!wanted.length) throw new Error(`sync.access ${action} needs the path of ${action === "merge" ? "a note that waits to merge" : "a held change"} (path), or several (paths).`);
    if (action === "merge") {
      this.requireSyncing();
      const results = [];
      for (const item of wanted) results.push(await this.mergeDeferred(item));
      return { ...list(), result: many ? results : results[0] };
    }
    const entries = wanted.map(item => this.engine.heldEntry(item));
    if (entries.some(entry => !entry)) throw new Error(many ? `sync.access ${action}: every path must name a held change.` : `No change is held at ${wanted[0]}.`);
    if (action === "keep") return { ...list(), kept: many ? wanted : wanted[0] };
    if (action === "ask") {
      const asked = [];
      for (const item of wanted) asked.push(await this.askToEdit(item));
      return { ...list(), asked: many ? asked : asked[0] };
    }
    if (action === "restore" && entries.some(entry => entry.action !== "delete")) throw new Error("restore brings back a held deletion; use discard for other changes.");
    const result = await this.discardHeld(many ? wanted : wanted[0]);
    return { ...list(), result };
  }
  async readTeamSettings() {
    try { return teamSettingsOf(typeof this.loadData === "function" ? await this.loadData() : null); } catch { return { ...TEAM_DEFAULTS }; }
  }
  async onExternalSettingsChange() {
    this.team = await this.readTeamSettings();
    this.probe = freshProbe();
    this.render();
  }
  async updateTeam(patch) {
    let data = null;
    try { data = typeof this.loadData === "function" ? await this.loadData() : null; } catch { data = null; }
    const next = { ...(data && typeof data === "object" ? data : {}), ...patch };
    this.team = teamSettingsOf(next);
    this.probe = freshProbe();
    await this.saveData(next);
    return this.team;
  }
  teamManaged() {
    try { return this.configSync?.teamSettings?.(this.manifest?.id || "orbit-sync")?.managed === true; } catch { return false; }
  }
  async remoteHead({ url, branch } = {}) {
    if (!this.team.remoteHeadProbe || this.probe.refused || !this.teamManaged()) return null;
    const api = this.app.plugins?.plugins?.["orbit-projects"]?.api, repo = githubRepoOf(url), ref = String(branch || "");
    if (typeof api?.remoteHead !== "function" || !repo || !ref) return null;
    let answer = null;
    try { answer = await api.remoteHead({ repo, branch: ref }); } catch { return null; }
    if (!answer || typeof answer.sha !== "string" || !answer.sha) return null;
    const key = `${repo}\0${ref}`, sha = answer.sha.toLowerCase(), changed = answer.changed !== false, last = this.probe.last.get(key);
    this.probe.last.set(key, sha);
    if (changed && last === sha) {
      this.probe.ignored += 1;
      if (this.probe.ignored >= PROBE_IGNORED_LIMIT) {
        this.probe.refused = true;
        this.reportInfo("sync.remote-head-refused", { answers: this.probe.ignored });
        return null;
      }
    } else if (!changed) this.probe.ignored = 0;
    return { sha, changed };
  }
  reportInfo(event, data = {}) {
    try { this.log?.info?.(event, data); } catch { return; }
  }
  async cleanup({ dryRun = true } = {}) {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    const items = [...await this.engine.cleanupLocal({ dryRun }), ...((await this.configSync?.cleanup?.({ dryRun })) || [])];
    try { if (!dryRun) this.log?.info?.("sync.cleanup", { count: items.length, bytes: items.reduce((sum, item) => sum + (item.bytes || 0), 0), kinds: [...new Set(items.map(item => item.kind))] }, { keep: true }); } catch {}
    return { dryRun: Boolean(dryRun), count: items.length, bytes: items.reduce((sum, item) => sum + (item.bytes || 0), 0), items };
  }
  async revealConflict(record, { copy = false } = {}) {
    if (copy && record.copyPath) {
      if (this.app.vault.getAbstractFileByPath(record.copyPath)) await this.app.workspace.openLinkText(record.copyPath, "", false);
      return { ok: true };
    }
    if (record.kind !== "text" && record.kind !== "frontmatter") {
      const path = record.kind === "moved" ? record.copyPath : record.path;
      if (this.app.vault.getAbstractFileByPath(path)) await this.app.workspace.openLinkText(path, "", false);
      return { ok: true };
    }
    const { revealInNote } = require("../../orbit-collab-core/reveal");
    return revealInNote(this.app, { path: record.path, line: record.line, from: record.from, to: record.to, quote: record.quote });
  }
  async openConflict(id) {
    if (!this.store.get(id)) await this.store.load();
    const record = this.store.get(id);
    if (!record) throw new Error(t("This conflict was already resolved."));
    try { await this.revealConflict(record); } catch {}
    new ConflictModal(this, record).open();
    return { ok: true };
  }
  async resolveConflict(id, choice) {
    await this.store.resolve(id, choice);
    this.render(); this.engine?.touch();
    return { ok: true };
  }
  async signersRequest(input) {
    const refuse = message => requestErrors().requestRefusal(message, "INVALID_ARGUMENT");
    if (!this.configSync?.signersStatus) throw requestErrors().requestRefusal("The team settings are not running on this device.", "NOT_READY");
    const action = input.action === undefined ? "status" : input.action;
    if (action === "status") return this.configSync.signersStatus();
    if (action !== "pin") throw refuse("action must be status or pin.");
    if (input.commit !== undefined && typeof input.commit !== "string") throw refuse("commit must be a string.");
    if (input.fingerprint !== undefined && typeof input.fingerprint !== "string") throw refuse("fingerprint must be a string.");
    if (input.fingerprints !== undefined && !(Array.isArray(input.fingerprints) && input.fingerprints.every(item => typeof item === "string"))) throw refuse("fingerprints must be a list of strings.");
    return this.configSync.pinSigners({ commit: input.commit, fingerprint: input.fingerprint, fingerprints: input.fingerprints });
  }
  async request(input) {
    try { return await this.answerRequest(input); }
    catch (error) { throw requestErrors().requestError(error); }
  }
  async answerRequest(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.operation !== "string") throw requestErrors().requestRefusal("Provide a JSON request object with an operation.", "INVALID_ARGUMENT");
    const { SYNC_REQUEST_FIELDS } = requestFields();
    const fields = Object.hasOwn(SYNC_REQUEST_FIELDS, input.operation) ? SYNC_REQUEST_FIELDS[input.operation] : null;
    if (!fields) throw requestErrors().requestRefusal(`Unknown operation ${input.operation}. Use ${Object.keys(SYNC_REQUEST_FIELDS).join(", ")}.`, "UNKNOWN_OPERATION");
    const unknown = Object.keys(input).filter(key => !fields.includes(key));
    if (unknown.length) throw requestErrors().requestRefusal(`Unknown ${input.operation} fields: ${unknown.join(", ")}.`, "INVALID_ARGUMENT");
    const strip = ({ config, ...info }) => ({ ...info, config: config ? { state: config.state, message: config.message } : null });
    switch (input.operation) {
      case "sync.status": await this.readAccess(); return { ...strip(this.statusInfo()), conflicts: this.api.conflicts() };
      case "sync.pause": {
        const minutes = input.minutes === undefined ? 60 : Number(input.minutes);
        if (!Number.isFinite(minutes) || minutes < 0 || minutes > 7 * 24 * 60) throw requestErrors().requestRefusal("minutes must be between 0 (until resumed) and 10080.", "INVALID_ARGUMENT");
        return strip(await this.pause(minutes * 60000));
      }
      case "sync.resume": return strip(await this.resume());
      case "sync.now": await this.syncNow(); return strip(this.statusInfo());
      case "sync.cleanup": return this.cleanup({ dryRun: input.dryRun !== false });
      case "sync.deletions": return strip(await this.deletions(input.action));
      case "sync.access": return this.accessRequest({ action: input.action === undefined ? "list" : input.action, path: input.path, paths: input.paths });
      case "sync.signers": return this.signersRequest(input);
      default: throw requestErrors().requestRefusal(`Unknown operation ${input.operation}.`, "UNKNOWN_OPERATION");
    }
  }
};
