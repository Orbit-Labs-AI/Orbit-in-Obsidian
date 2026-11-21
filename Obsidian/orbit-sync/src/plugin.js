"use strict";
const { Plugin, PluginSettingTab, Setting, Modal, MarkdownView, Platform, Notice, setIcon } = require("obsidian");
const { t, language, configureI18n, registerCatalogs } = require("../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");

const LOCAL_CATALOG = Object.freeze({
  "Ask to edit": "申请编辑",
  "Changed": "修改",
  "Open full copy to compare": "打开完整副本进行对比",
  "Sync conflict": "同步冲突",
  "the maintainers": "维护者",
  "untrusted configuration rolled back locally": "不受信任的配置已在本地回退",
});

const CATALOGS = [
  require("../../orbit-core/locales/collab/sync"),
  require("../../orbit-core/locales/collab/sync-config"),
  require("../../orbit-core/locales/collab/common"),
  require("../../orbit-core/locales/shared/common"),
  require("../../orbit-core/locales/collab/ui-dialogs"),
  require("../../orbit-core/locales/collab/discussion"),
  require("../../orbit-core/locales/shared/notify"),
  LOCAL_CATALOG,
];

function ensureCatalogs() { registerCatalogs(CATALOGS); }

function normalizeLanguageTag(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return "";
  if (raw.startsWith("zh")) return "zh-CN";
  if (raw.startsWith("en")) return "en";
  return "en";
}

function resolveLanguage(app) {
  try {
    const idLang = app?.plugins?.plugins?.["orbit-identity"]?.settings?.language;
    const resolved = normalizeLanguageTag(idLang);
    if (resolved) return resolved;
  } catch { /* Ignore missing Orbit Identity plugin. */ }
  try {
    const obsidian = require("obsidian");
    if (typeof obsidian?.getLanguage === "function") {
      const resolved = normalizeLanguageTag(obsidian.getLanguage());
      if (resolved) return resolved;
    }
  } catch { /* Obsidian may not expose getLanguage in tests. */ }
  try {
    const configLang = app?.vault?.getConfig?.("language");
    const resolved = normalizeLanguageTag(configLang);
    if (resolved) return resolved;
  } catch { /* Ignore missing vault config. */ }
  return "zh-CN";
}

ensureCatalogs();
const { diffKeys } = require("../../orbit-collab-core/diff");
const { trustedGit } = require("./config-policy");
const { createGit } = require("./git");
const { SyncEngine, loginOf } = require("./engine");
const { EditingTracker, PresenceBoard, parseLog, LOG_ARGS } = require("./presence");
const { trailerBlock } = require("../../orbit-collab-core/editing");
const { renderConflictCard } = require("./conflict-card");
const { LayoutSync } = require("./layout-sync");
const { ConflictStore, ConflictModal } = require("./conflicts");
const { takeOver, restoreObsidianGit, restoreValues, fileStore } = require("./takeover");
const configSyncModule = require("./config-sync");
const ConfigSync = configSyncModule.ConfigSync || configSyncModule;

const { place, storePath, followLayout } = require("../../orbit-collab-core/store-layout");
const { reloadAccountStates } = require("../../orbit-collab-core/account-state");
const { rootNames, spellAs } = require("../../orbit-collab-core/vault-paths");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const kit = require("../../orbit-collab-core/ui-kit");
const { reviewRequester } = require("../../orbit-collab-core/review-state");
const { KEEP_DAYS } = require("./engine-local");
// Conflict records go to the active store layout's conflicts folder; the resolver lists both while legacy ones remain.
const CONFLICT_FOLDERS = () => [storePath(1, "conflicts"), storePath(2, "conflicts")], HOUR = 3600000, DAY = 24 * HOUR;
// The store root may be spelled collaboration/ or Collaboration/ (vault-paths.js): compared without regard to case.
const inConflicts = path => CONFLICT_FOLDERS().some(folder => String(path).toLowerCase().startsWith(`${folder.toLowerCase()}/`));
// The person counts as active this long after their last key, pointer or wheel input while the window has focus.
const ACTIVE_MS = 2 * 60000;
// Raw file events that never lead to a commit: Git's own folder, Obsidian's view state, and everything in a plugin's
// folder but its three build files (settings, device state and caches such as Identity's index snapshot always stay on
// the device).
const quietRaw = (path, configDir) => path === ".git" || path.startsWith(".git/") || path.startsWith(`${configDir}/workspace`)
  || (path.startsWith(`${configDir}/plugins/`) && !/\/(?:main\.js|manifest\.json|styles\.css)$/.test(path));
const DEFAULTS = { enabled: true, gitBinary: "", fetchSeconds: 10, letObsidianGit: false, obsidianGit: null, branch: "", upstream: "" };
// The section under the cursor is read again at most this often per note while the person types.
const SECTION_MS = 500;
// Whether an input method is composing in an editor view (CodeMirror's `composing`: a composition that has changed the
// text at least once). Read without waiting: a pull waits for its next try instead (engine.js composeWait), and a merged
// text is not written then (writeThroughEditor).
const composingIn = view => { try { return view?.editor?.cm?.composing === true; } catch { return false; } };
const bytesText = bytes => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`);
const STATE = {
  idle: ["refresh-cw", "Sync starting"], syncing: ["refresh-cw", "Syncing…"], synced: ["check", "Synced {time}"], offline: ["wifi-off", "Offline"],
  paused: ["pause", "Sync paused"], auth: ["key-round", "Sign in to GitHub again"], unavailable: ["circle-slash", "Git unavailable"],
  blocked: ["octagon-alert", "Sync stopped"], error: ["triangle-alert", "Sync failed"], waiting: ["hourglass", "Waiting for Git"], off: ["circle-off", "Sync off"],
  busy: ["hourglass", "Pausing…"], unsupported: ["circle-slash", "Update Git"],
};
// Set by the settings sync around a planned reload of Orbit Sync: the unload is not the user turning Orbit Sync off.
const RELOADING = Symbol.for("orbit-sync.reloading");
const clock = at => { try { return new Date(at).toLocaleTimeString(language(), { hour: "2-digit", minute: "2-digit" }); } catch { return new Date(at).toTimeString().slice(0, 5); } };
// The smallest single change that turns `current` into `text`: { from, to, insert } in UTF-16 offsets of `current`, from
// the first to the last differing character; its ends never fall inside a surrogate pair.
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
// Disjoint per-hunk ChangeSpecs so unrelated sections, cursors, folds and selection stay intact.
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

function node(parent, tag, text, className = "") {
  const element = parent.ownerDocument.createElement(tag); if (className) element.className = className;
  if (text !== undefined) element.textContent = text; parent.appendChild(element); return element;
}
// A kit button (ui-kit.js button()): `variant` and `size` as the kit names them, `hook` becomes data-action (for tests
// and the guide's screenshots). A click does not reach the row or card behind it.
function button(parent, label, onClick, { variant = "", size, hook } = {}) {
  const element = kit.button(parent, { label, variant, size, onClick: event => { event.stopPropagation(); onClick(event); } });
  if (hook) element.dataset.action = hook;
  return element;
}
// Gives a kit button a data-action hook and returns it.
const hooked = (element, hook) => { element.dataset.action = hook; return element; };
// What a held change did, in the status panel's list (engine-access.js entry.action).
const HELD_ACTION = { edit: "Changed", create: "New file", delete: "Deleted file", move: "Moved" };

// 「放弃我的修改」 asks first: the member's version is kept in .git/orbit-sync/kept/ before the team's version comes back
// (清理同步的本机文件 removes copies older than KEEP_DAYS days). `item` is one held change, or an array for 全部放弃.
class DiscardModal extends Modal {
  constructor(plugin, item, onDone) { super(plugin.app); this.plugin = plugin; this.item = item; this.onDone = onDone; }
  onOpen() {
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-discard");
    const items = Array.isArray(this.item) ? this.item : [this.item], item = items[0], body = this.contentEl;
    this.titleEl.setText(items.length > 1 ? t("Discard {count} changes?", { count: items.length }) : t("Discard your change?"));
    kit.el(body, "p", "", items.length > 1 ? t("Each file goes back to the team's version: moved files return to where they were and new files go away.")
      : item.action === "move" ? t("{from} goes back to where it was and {path} goes away.", { from: item.from, path: item.path })
        : item.action === "create" ? t("{path} goes away.", { path: item.path })
          : t("The team's version of {path} comes back.", { path: item.path }));
    kit.el(body, "p", "orbit-ui-meta", t("Your version is saved in .git/orbit-sync/kept/ first. Clean up Orbit Sync's files on this device removes copies older than {days} days.", { days: KEEP_DAYS }));
    const error = kit.el(body, "p", "orbit-sync-error"); error.setAttribute("role", "alert");
    const footer = kit.el(body, "div", "orbit-ui-modal-footer");
    kit.el(footer, "span", "orbit-ui-spacer");
    hooked(kit.button(footer, { label: t("Cancel"), variant: "quiet", onClick: () => this.close() }), "keep");
    const busy = on => { confirm.disabled = on; confirm.classList.toggle("is-loading", on); if (on) confirm.setAttribute("aria-busy", "true"); else confirm.removeAttribute("aria-busy"); };
    const confirm = hooked(kit.button(footer, { label: items.length > 1 ? t("Discard all") : t("Discard my change"), variant: "primary danger", onClick: async () => {
      busy(true); error.textContent = "";
      try { await this.plugin.discardHeld(items.length > 1 ? items.map(entry => entry.path) : item.path); this.close(); this.onDone?.(); }
      catch (failure) { error.textContent = t(failure?.message || "Sync failed"); busy(false); }
    } }), "confirm-discard");
  }
  onClose() { this.contentEl.replaceChildren(); }
}

// Status details, calm and short: one headline with the state, one line of facts, the open conflicts as compact cards,
// then only the sections that have something to say (files not synced, copies, team settings, the last error).
class SyncPanel extends Modal {
  constructor(plugin) { super(plugin.app); this.plugin = plugin; }
  onOpen() {
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-panel");
    this.render();
    this.off = this.app.workspace.on("orbit-sync:changed", () => { if (!this.contentEl.contains(this.contentEl.ownerDocument.activeElement)) this.render(); });
  }
  onClose() { if (this.off) this.app.workspace.offref(this.off); this.contentEl.replaceChildren(); }
  render() {
    const plugin = this.plugin, info = plugin.statusInfo(), root = this.contentEl;
    root.replaceChildren();
    const hero = node(root, "header", undefined, "orbit-sync-panel-head");
    const icon = node(hero, "span", undefined, "orbit-sync-panel-icon"); icon.setAttribute("aria-hidden", "true");
    try { setIcon(icon, (STATE[info.state] || STATE.idle)[0]); } catch { /* Decoration. */ }
    const titles = node(hero, "div", undefined, "orbit-sync-panel-titles");
    const title = node(titles, "h2", plugin.statusText(info), "orbit-sync-panel-title");
    title.id = "orbit-sync-panel-title"; this.modalEl.removeAttribute("aria-label"); this.modalEl.setAttribute("aria-labelledby", title.id);
    hero.dataset.state = info.state;
    const facts = node(titles, "div", undefined, "orbit-ui-meta orbit-sync-panel-facts");
    if (info.branch) node(facts, "span", info.upstream ? `${info.branch} → ${info.upstream}` : info.branch);
    node(facts, "span", info.at ? t("Last synced {time}", { time: new Date(info.at).toLocaleString(language(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) }) : t("Not yet"));
    if (info.ahead) node(facts, "span", t("{count} commits to push", { count: info.ahead }));
    if (info.paused) node(facts, "span", info.paused.until ? t("Paused until {time}", { time: new Date(info.paused.until).toLocaleString(language()) }) : t("Resumed by hand"));
    // A pause without an end that somebody forgot: nothing of this device reaches the team meanwhile.
    if (info.paused && !info.paused.until && info.paused.at && Date.now() - info.paused.at > DAY) {
      node(node(root, "div", undefined, "orbit-sync-panel-notice mod-warning"), "span", t("Sync has been paused since {time}, for more than a day. Nothing from this device reaches the team until you resume.", { time: new Date(info.paused.at).toLocaleString(language(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) }), "orbit-ui-meta");
    }
    this.errorEl = root.ownerDocument.createElement("p"); this.errorEl.className = "orbit-sync-error"; this.errorEl.setAttribute("role", "alert");
    const act = action => async () => { this.errorEl.textContent = ""; try { await action(); } catch (error) { this.errorEl.textContent = t(error?.message || "Sync failed"); } };
    const section = (label, count) => {
      const box = node(root, "section", undefined, "orbit-sync-panel-section");
      const head = node(box, "h3", label, "orbit-sync-panel-section-title");
      if (count) node(head, "span", String(count), "orbit-ui-count");
      return box;
    };
    const conflicts = plugin.store.list();
    if (conflicts.length) {
      const box = section(t("Conflicts to resolve"), conflicts.length), list = node(box, "div", undefined, "orbit-sync-panel-cards");
      for (const record of conflicts) plugin.renderConflictInto(list, record, { compact: true, onOpen: async () => { this.close(); await plugin.openConflict(record.id); } });
    }
    if (info.heldDeletes?.count) {
      const box = section(t("Deletions waiting for you"), info.heldDeletes.count);
      node(box, "p", t("{count} files were deleted on this device at once. They are not deleted for the team until you confirm.", { count: info.heldDeletes.count }), "orbit-ui-meta");
      const list = node(box, "ul", undefined, "orbit-sync-list");
      for (const path of info.heldDeletes.paths || []) node(node(list, "li"), "span", path, "orbit-sync-list-path");
      if (info.heldDeletes.count > (info.heldDeletes.paths || []).length) node(box, "p", t("and {count} more", { count: info.heldDeletes.count - info.heldDeletes.paths.length }), "orbit-ui-meta");
      const actions = node(box, "div", undefined, "orbit-sync-panel-actions");
      button(actions, t("Restore the files"), act(() => plugin.deletions("restore")), { size: "small", hook: "restore-deletions" });
      button(actions, t("Confirm deletion"), act(() => plugin.deletions("confirm")), { variant: "primary danger", size: "small", hook: "confirm-deletions" });
    }
    if (info.heldAccess?.length || info.accessNotes?.length || info.accessError) this.renderHeld(section(t("Not synced: no permission"), info.heldTotal || info.heldAccess?.length || 0), info, act);
    if (info.waitingMerge?.length) {
      // Merges into an open note that have waited two minutes for a pause in typing (engine-access.js deferEditorMerge).
      const box = section(t("Waiting to merge"), info.waitingMerge.length);
      kit.el(box, "p", "orbit-ui-meta", t("The team changed these notes while you were typing. Your text stays as it is; the team's change goes in, and the note syncs, as soon as you pause typing for a moment."));
      const list = kit.rows(box, { cols: "minmax(0, 1fr) auto auto" });
      for (const item of info.waitingMerge) {
        const row = kit.row(list);
        kit.cell(row, "mod-title", item.path).setAttribute("title", item.path);
        kit.cell(row, "mod-num", kit.relativeTime(item.since));
        kit.button(kit.cell(row, "mod-actions"), { label: t("Merge now"), variant: "quiet", size: "small", onClick: act(() => plugin.mergeDeferred(item.path)) });
      }
    }
    if (info.crossed?.length) this.renderCrossed(section(t("Commits that crossed the edit rules"), info.crossed.length), info.crossed, act);
    if (info.skipped.length) {
      const box = section(t("Not synced"), info.skipped.length), list = node(box, "ul", undefined, "orbit-sync-list");
      for (const item of info.skipped.slice(0, 50)) { const row = node(list, "li"); node(row, "span", item.count > 1 ? t("{path} ({count} files)", { path: item.path, count: item.count }) : item.path, "orbit-sync-list-path"); node(row, "span", t(item.reason), "orbit-sync-list-reason"); }
      if (info.skipped.length > 50) node(box, "p", t("and {count} more", { count: info.skipped.length - 50 }), "orbit-ui-meta");
    }
    if (info.kept?.count) {
      const box = section(t("Kept aside (managed by the maintainers)"), info.kept.count), list = node(box, "ul", undefined, "orbit-sync-list");
      for (const path of info.kept.paths || []) node(node(list, "li"), "span", path, "orbit-sync-list-path");
      node(box, "p", t("Saved in {folder}", { folder: info.kept.folder }), "orbit-ui-meta");
    }
    if (info.setAside?.length) {
      const box = section(t("Set aside as copies"), info.setAside.length), list = node(box, "ul", undefined, "orbit-sync-list");
      for (const item of info.setAside) { const row = node(list, "li"); node(row, "span", item.copy.split("/").pop(), "orbit-sync-list-path"); node(row, "span", item.path, "orbit-sync-list-reason"); }
    }
    if (plugin.layoutSync?.pendingTeam) {
      const line = node(root, "div", undefined, "orbit-sync-panel-notice");
      node(line, "span", plugin.layoutSync.blocked ? t(plugin.layoutSync.blocked) : t("Team layout updated · applies at the next start"), "orbit-ui-meta");
      button(line, t("Apply now"), act(() => plugin.layoutSync.applyTeamNow()), { variant: "quiet", size: "small", hook: "apply-layout" });
    }
    const config = info.config;
    if (config && (config.problems?.length || config.pending?.length)) {
      const box = section(t("Team settings"));
      if (config.message) node(box, "p", t(config.message), "orbit-ui-meta");
      const list = node(box, "ul", undefined, "orbit-sync-list");
      for (const item of [...(config.problems || []), ...(config.pending || [])]) node(list, "li", typeof item === "string" ? t(item) : t(item?.message || String(item)));
    }
    if (info.detail) {
      const details = node(root, "details", undefined, "orbit-sync-panel-detail");
      node(details, "summary", t("Last error"));
      node(details, "pre", info.detail.slice(0, 1200), "orbit-sync-error-text");
    }
    this.errorEl.textContent = ""; root.appendChild(this.errorEl);
    // The kit's footer order: the other actions on the left (a stale lock's removal, pausing or resuming), then the
    // spacer and the primary action, Sync now.
    const footer = node(root, "div", undefined, "orbit-ui-modal-footer");
    if (info.staleLock) button(footer, t("Remove stale lock"), act(() => plugin.engine?.removeStaleLock()), { variant: "danger", hook: "remove-lock" });
    if (info.paused) button(footer, t("Resume"), act(() => plugin.resume()), { hook: "resume" });
    else button(footer, t("Pause 1 hour"), act(() => plugin.pause(HOUR)), { variant: "quiet", hook: "pause" });
    node(footer, "span", undefined, "orbit-ui-spacer");
    const now = button(footer, t("Sync now"), act(() => plugin.syncNow()), { variant: "primary", hook: "sync-now" });
    now.disabled = ["syncing", "busy", "off", "unsupported"].includes(info.state);
  }
  // The changes the edit rules hold on this device (engine-access.js), one row each: the note, who is in charge, what
  // the change did, since when, and the two ways out on hover or focus; then what that handling did by itself (notes),
  // and a failure of its last step or of the last read of the rules file.
  renderHeld(box, info, act) {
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
      if (item.reason === "rules" && ask && item.owners.length) hooked(kit.button(actions, { label: t("Ask to edit"), variant: "quiet", size: "small", onClick: act(() => plugin.askToEdit(item.path)) }), "ask");
      if (item.reason === "merge") continue;
      if (item.action === "delete") hooked(kit.button(actions, { label: t("Restore the file"), variant: "quiet", size: "small", onClick: act(() => plugin.discardHeld(item.path)) }), "restore");
      else hooked(kit.button(actions, { label: t("Discard my change"), variant: "quiet danger", size: "small", onClick: () => new DiscardModal(plugin, item, () => this.render()).open() }), "discard");
    }
    if ((info.heldTotal || 0) > held.length) kit.el(box, "p", "orbit-ui-meta", t("and {count} more", { count: info.heldTotal - held.length }));
    if (held.some(item => item.mixed)) kit.el(box, "p", "orbit-ui-meta", t("A change marked “held whole” also holds a part that could sync on its own (a vote, a review step, a link update): a change goes out whole or not at all."));
    // 全部放弃: every listed change at once (one confirmation; each version is kept first).
    const all = held.filter(item => item.reason !== "merge");
    if (all.length > 1) hooked(kit.button(kit.el(box, "div", "orbit-sync-panel-actions"), { label: t("Discard all {count}", { count: all.length }), variant: "quiet danger", size: "small", onClick: () => new DiscardModal(plugin, all, () => this.render()).open() }), "discard-all");
    const notes = info.accessNotes || [];
    if (notes.length) {
      const box2 = kit.el(box, "div", "orbit-sync-access-notes");
      for (const note of notes.slice(0, 10)) {
        kit.el(box2, "p", "orbit-ui-meta", note.kind === "restored" ? t("{path}: the team changed this file, so the pull brought it back; your deletion no longer applies.", { path: note.path })
          : note.kind === "orphan" ? t("{path}: the team deleted or moved this note; your version stays here as a new file, still held.", { path: note.path })
            : t("{path}: a newer file took its place during a pull; your version was saved in {folder}.", { path: note.path, folder: note.kept || ".git/orbit-sync/kept/" }));
      }
      hooked(kit.button(kit.el(box2, "div", "orbit-sync-panel-actions"), { label: t("Got it"), variant: "quiet", size: "small", onClick: act(() => plugin.accessRequest({ action: "dismiss" })) }), "dismiss");
    }
  }
  // On a maintainer's device: pulled commits that crossed the rules (devices on older builds, or Git by hand). Nothing
  // was undone; the maintainer decides, and 知道了 clears the list.
  renderCrossed(box, crossed, act) {
    kit.el(box, "p", "orbit-ui-meta", t("These commits came from devices that do not check the edit rules (older builds, or Git by hand). Nothing was undone; decide yourself what to do."));
    const list = kit.rows(box, { cols: "auto auto minmax(0, 1fr) auto auto" });
    list.classList.add("orbit-sync-crossed");
    for (const item of crossed.slice(0, 20)) {
      const row = kit.row(list);
      kit.cell(row, "mod-meta orbit-sync-sha", item.commit.slice(0, 8));
      kit.cell(row, "mod-meta", `@${item.author}`);
      kit.cell(row, "mod-title", item.path).setAttribute("title", item.path);
      kit.cell(row, "mod-meta", t(HELD_ACTION[item.action] || "Changed"));
      kit.cell(row, "mod-num", kit.relativeTime(item.at));
    }
    if (crossed.length > 20) kit.el(box, "p", "orbit-ui-meta", t("and {count} more", { count: crossed.length - 20 }));
    const actions = kit.el(box, "div", "orbit-sync-panel-actions");
    hooked(kit.button(actions, { label: t("Got it"), variant: "quiet", size: "small", onClick: act(() => this.plugin.accessRequest({ action: "clear" })) }), "clear");
  }
}

// 「清理同步的本机文件」: what Orbit Sync left on this device and no longer needs, listed with sizes before anything goes.
class CleanupModal extends Modal {
  constructor(plugin) { super(plugin.app); this.plugin = plugin; }
  onOpen() {
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-panel");
    void this.show(true);
  }
  onClose() { this.contentEl.replaceChildren(); }
  async show(dryRun) {
    const root = this.contentEl;
    root.replaceChildren();
    node(root, "h2", t("Clean up Orbit Sync's files on this device"), "orbit-sync-panel-title");
    let result;
    try { result = await this.plugin.cleanup({ dryRun }); }
    catch (error) { node(root, "p", t(error?.message || "Sync failed"), "orbit-sync-error"); return; }
    if (!this.contentEl.isConnected) return;
    node(root, "p", !result.count ? t("Nothing to clean up.") : dryRun ? t("{count} items, {size}. Notes and synced files are never touched.", { count: result.count, size: bytesText(result.bytes) })
      : t("Removed {count} items, {size}.", { count: result.count, size: bytesText(result.bytes) }), "orbit-ui-meta");
    const list = node(root, "ul", undefined, "orbit-sync-list");
    for (const item of result.items.slice(0, 50)) { const row = node(list, "li"); node(row, "span", item.path, "orbit-sync-list-path"); node(row, "span", item.error ? t("could not be removed") : bytesText(item.bytes), "orbit-sync-list-reason"); }
    if (result.items.length > 50) node(root, "p", t("and {count} more", { count: result.items.length - 50 }), "orbit-ui-meta");
    const footer = node(root, "div", undefined, "orbit-ui-modal-footer");
    node(footer, "span", undefined, "orbit-ui-spacer");
    if (dryRun && result.count) button(footer, t("Clean up"), () => { void this.show(false); }, { variant: "primary", hook: "clean-up" });
    else button(footer, t("Close"), () => this.close(), { variant: "quiet", hook: "close" });
  }
}

class SyncSettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  hide() { clearTimeout(this.fetchTimer); clearTimeout(this.gitTimer); clearTimeout(this.branchTimer); this.fetchTimer = this.gitTimer = this.branchTimer = null; }
  display() {
    const container = this.containerEl, plugin = this.plugin, local = plugin.local;
    container.replaceChildren(); container.classList.add("orbit-sync-settings");
    const save = patch => void plugin.run(async () => { if (!plugin.active) return; await plugin.updateLocal(patch); this.display(); });
    new Setting(container).setName(t("Git sync")).setHeading();
    new Setting(container).setName(t("Sync this vault with Git")).setDesc(t("Commits your changes, pulls and pushes every few seconds, and merges edits made at the same time. Turn off to stop all automatic Git work on this device."))
      .addToggle(control => control.setValue(local.enabled).onChange(value => save({ enabled: value })));
    const status = new Setting(container).setName(t("Status")).setDesc(plugin.statusText(plugin.statusInfo()));
    button(status.controlEl, t("Details"), () => plugin.openPanel(), { hook: "details" });
    new Setting(container).setName(t("Check for changes every (seconds)")).setDesc(t("Your own edits sync three seconds after you stop typing, whatever this says."))
      .addSlider(slider => { slider.sliderEl.dataset.field = "fetch-seconds"; slider.setLimits(5, 120, 5).setValue(local.fetchSeconds).setDynamicTooltip().onChange(value => { clearTimeout(this.fetchTimer); this.fetchTimer = setTimeout(() => save({ fetchSeconds: value }), 400); }); });
    new Setting(container).setName(t("Git program")).setDesc(t("Leave empty to use git from the system path. On Windows, Git for Windows is found automatically."))
      .addText(control => { control.inputEl.dataset.field = "git-binary"; control.setPlaceholder("git").setValue(local.gitBinary).onChange(value => { clearTimeout(this.gitTimer); this.gitTimer = setTimeout(() => save({ gitBinary: value.trim() }), 800); }); });
    new Setting(container).setName(t("Synced branch")).setDesc(t("Orbit Sync syncs only this branch on this device and stops while another branch is checked out. Set at the first sync; empty means the branch checked out then."))
      .addText(control => { control.inputEl.dataset.field = "branch"; control.setPlaceholder("collab").setValue(local.branch || "").onChange(value => { clearTimeout(this.branchTimer); this.branchTimer = setTimeout(() => save({ branch: value.trim(), upstream: "" }), 800); }); });
    new Setting(container).setName(t("Let Obsidian Git sync this device")).setDesc(t("Off: Orbit Sync turns Obsidian Git's automatic commit, pull and push off on this device and keeps its views. On: Obsidian Git's previous timers come back and Orbit Sync stops."))
      .addToggle(control => control.setValue(local.letObsidianGit).onChange(value => save({ letObsidianGit: value })));
    try { plugin.configSync?.renderSettings?.(container); } catch (error) { node(container, "p", t(error?.message || "Team settings are unavailable."), "orbit-sync-error"); }
  }
}

module.exports = class OrbitSyncPlugin extends Plugin {
  async onload() {
    this.active = true; this.lastError = "";
    // One JSONL diagnostics sink per app (orbit-collab-core/diagnostics.js): errors, slow phases, refusals, summaries.
    this.log = createLogger(this.app, { plugin: "orbit-sync", build: this.manifest?.version || "" });
    ensureCatalogs();
    configureI18n(() => resolveLanguage(this.app));
    this.local = { ...DEFAULTS, ...(await this.readLocal()) };
    // The engine reads the layout at every merge; the conflict list follows a switch.
    await followLayout(this, async () => { this.queueConflicts(0); await reloadAccountStates(); });
    this.store = new ConflictStore(this);
    try { this.configSync = new ConfigSync(this); } catch (error) { this.configSync = null; this.lastError = error?.message || String(error); }
    this.statusEl = this.addStatusBarItem();
    this.statusEl.classList.add("orbit-sync-status", "mod-clickable");
    this.statusEl.setAttribute("role", "button"); this.statusEl.setAttribute("tabindex", "0"); this.statusEl.setAttribute("data-tooltip-position", "top");
    this.statusIcon = node(this.statusEl, "span", undefined, "orbit-sync-status-icon"); this.statusIcon.setAttribute("aria-hidden", "true");
    this.statusLabel = node(this.statusEl, "span", "", "orbit-sync-status-text");
    this.presenceEl = node(this.statusEl, "span", "", "orbit-sync-status-presence"); this.presenceEl.hidden = true;
    this.tracker = new EditingTracker(); this.presence = new PresenceBoard();
    this.layoutSync = new LayoutSync(this);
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
      // Members editing `path` now (from other devices' session trailers): [{ login, section, at }].
      presence: path => this.presence.list(String(path || ""), Date.now()),
      // The shared conflict card for Notify and others; returns the card element, or null when the record is unknown.
      renderConflict: (container, id, options = {}) => { const record = this.store.get(id); return record && container ? this.renderConflictInto(container, record, options) : null; },
      // Whether a plugin's settings are managed by the team and may be changed on this device.
      teamSettings: id => (this.configSync?.teamSettings ? this.configSync.teamSettings(String(id || "")) : { managed: false, editable: true, maintainers: [], local: [] }) });
    // The engine gets the path: a change inside the private folder is never committed and starts no cycle.
    const touch = file => { if (typeof file?.path === "string" && inConflicts(file.path)) this.queueConflicts(); this.engine?.touch(typeof file?.path === "string" ? file.path : ""); };
    for (const name of ["modify", "create", "delete"]) this.registerEvent(this.app.vault.on(name, touch));
    this.registerEvent(this.app.vault.on("rename", (file, old) => { if (inConflicts(old)) this.queueConflicts(); touch(file); }));
    // Files Obsidian reports only as raw events (hidden folders, the configuration folder) make the next cycle look.
    this.registerEvent(this.app.vault.on("raw", path => { if (typeof path === "string" && !quietRaw(path, this.app.vault.configDir || ".obsidian")) this.engine?.markDirty(path); }));
    const focused = () => { if (this.engine && !this.engine.stopped && Date.now() - (this.engine.status().at || 0) > 5000) void this.engine.sync("focus"); };
    this.registerDomEvent(window, "focus", focused);
    this.registerDomEvent(document, "visibilitychange", () => { if (document.visibilityState === "visible") { focused(); this.renderPresence(); } });
    // Input after an idle spell brings the fetch interval back to normal at once.
    this.lastInput = Date.now();
    const input = () => { const idle = Date.now() - this.lastInput > ACTIVE_MS; this.lastInput = Date.now(); if (idle) this.engine?.wake("input"); };
    for (const name of ["keydown", "pointerdown", "wheel"]) this.registerDomEvent(document, name, input, { capture: true, passive: true });
    this.render();
    this.app.workspace.onLayoutReady(() => { void this.run(() => this.boot()); });
  }
  onunload() {
    this.active = false; clearTimeout(this.conflictTimer); window.clearInterval(this.sessionTimer); this.sessionTimer = null;
    globalThis.document?.body?.classList?.remove?.("orbit-sync-active");
    // A running cycle finishes under the vault lock; the next instance's cycles wait for it there.
    this.engine?.stop();
    void this.log?.dispose?.().catch(() => {});
    try { this.configSync?.stop(); } catch { /* Stopping is best effort. */ }
    this.api = undefined;
    try { this.layoutSync?.stop(); } catch { /* Best effort. */ }
    for (const view of this.markdownViews()) view.containerEl?.querySelector?.(".orbit-sync-presence")?.remove();
    // Turned off or uninstalled (not a planned reload, not Obsidian quitting): Obsidian Git gets its timers back, so the
    // device never silently stops syncing. The saved values are copied now: uninstalling deletes device.json right after
    // this unload. The check runs from a timer that holds only `app` and this copy.
    const app = this.app, id = this.manifest.id, dir = this.manifest.dir, plugin = this, saved = this.local?.obsidianGit ? { ...this.local.obsidianGit } : null;
    // Turned off for good (the same check): the team's appearance file returns, so Obsidian Git or another tool never
    // commits a member's own appearance as the team's. A reload or Obsidian quitting keeps it.
    const config = this.configSync;
    if (config && !globalThis[RELOADING]) window.setTimeout(() => {
      if (globalThis[RELOADING] || app.plugins?.plugins?.[id] || (!plugin._userDisabled && app.plugins?.enabledPlugins?.has(id))) return;
      void Promise.resolve(config.suspendAppearance?.()).catch(() => {});
      // Its managed pre-commit hook must not outlive it.
      void Promise.resolve(config.removeHook?.()).catch(() => {});
    }, 1000);
    if (saved && !globalThis[RELOADING]) window.setTimeout(() => {
      if (globalThis[RELOADING] || app.plugins?.plugins?.[id] || (!plugin._userDisabled && app.plugins?.enabledPlugins?.has(id))) return;
      void (async () => {
        await restoreValues(app, saved);
        // Disabled, not uninstalled: device.json is still there and must not claim a takeover any more.
        if (await app.vault.adapter.exists(`${dir}/manifest.json`)) { const store = fileStore(app), local = await store.read(); local.obsidianGit = null; await store.write(local); }
      })().catch(error => console.error("Orbit Sync: restoring Obsidian Git", error));
    }, 1000);
    releaseKitStyles(this);
  }

  // Device-local settings live next to the plugin, outside data.json (which belongs to the settings sync) and outside Git.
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
  // Spelled as the vault spells the store root on disk (collaboration/ or Collaboration/).
  conflictFolder() { return spellAs(place("conflicts"), rootNames(this.app)); }
  conflictFolders() { const names = rootNames(this.app); return CONFLICT_FOLDERS().map(folder => spellAs(folder, names)); }
  identity() { const api = this.app.plugins?.plugins?.["orbit-identity"]?.api; return api?.version === 1 ? api : null; }
  async run(action) {
    try { return await action(); }
    catch (error) { this.lastError = error?.message || String(error); this.render(); return undefined; }
  }

  // Every await is followed by an `active` check: an unload during boot must not leave an engine that nobody stops.
  async boot() {
    if (!this.active) return;
    await this.store.load();
    const root = this.app.vault.adapter?.getBasePath?.();
    if (!this.active) return;
    if (!Platform.isDesktopApp || !root) { this.engine = null; this.render(); await this.startConfig(); return; }
    const binary = await this.findGit(root);
    if (!this.active) return;
    const engine = this.engine = this.createEngine(root, binary);
    if (!this.local.enabled || this.local.letObsidianGit) { this.render(); await this.startConfig(); return; }
    let git = null;
    try { git = await engine.checkGit(); } catch { /* Git missing: the first cycle reports it. */ }
    if (!this.active) return;
    if (git && !git.supported) {
      // Too old for merges outside the working tree: Obsidian Git keeps (or gets back) this device.
      engine.set({ state: "unsupported", message: "Update Git to 2.38 or newer to use Orbit Sync", detail: `git ${git.version}` });
      await this.releaseObsidianGit();
      await this.startConfig(); return;
    }
    await engine.start();
    if (!this.active || this.engine !== engine) { engine.stop(); return; }
    await this.startConfig();
  }
  async startConfig() {
    if (!this.configSync || this.configStarted) return;
    this.configStarted = true;
    try { this.layoutSync?.start(); } catch { /* The layout stays as it is. */ }
    try { await this.configSync.start(); } catch (error) { this.lastError = error?.message || String(error); this.render(); }
  }
  // Stops the timers and waits for a cycle in progress, so a new engine never starts beside a running one.
  async stopEngine() {
    const engine = this.engine;
    if (!engine) return;
    engine.stop(); this.markActive();
    try { await engine.running; } catch { /* The cycle reported its own error. */ }
  }
  // Git from the setting (only if trusted by policy), then the system path, then the usual install places.
  async findGit(root) {
    const { execFile } = require("node:child_process");
    const customGit = trustedGit(this.local.gitBinary, this.app) ? this.local.gitBinary : "";
    const candidates = [customGit, "git", ...(Platform.isWin ? ["C:\\Program Files\\Git\\cmd\\git.exe", "C:\\Program Files (x86)\\Git\\cmd\\git.exe"] : ["/opt/homebrew/bin/git", "/usr/local/bin/git", "/usr/bin/git"])].filter(Boolean);
    for (const binary of candidates) {
      const ok = await new Promise(resolve => { try { execFile(binary, ["--version"], { cwd: root, timeout: 10000, windowsHide: true }, error => resolve(!error)); } catch { resolve(false); } });
      if (ok) return binary;
    }
    return candidates[0] || "git";
  }
  createEngine(root, binary) {
    const { execFile } = require("node:child_process"), fs = require("node:fs").promises;
    // Every Git process is counted for the diagnostics summary (git processes per minute).
    let engine = null;
    const counted = (...args) => { engine?.countGit(); return execFile(...args); };
    const git = createGit({ execFile: counted, cwd: root, binary, env: process.env });
    engine = new SyncEngine({ git, fs, root, settings: { fetchMs: Math.max(5, Number(this.local.fetchSeconds) || 10) * 1000, conflictFolder: () => place("conflicts"), branch: this.local.branch || "", upstream: this.local.upstream || "", log: this.log },
      hooks: {
        // Focused, visible and used in the last two minutes: the normal fetch interval; otherwise the idle one.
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
        // The edit rules (Tools/obsidian/access.json) for this device's commit, and on a maintainer's device for the list
        // of pulled commits that crossed them (engine-access.js); config-sync.js reads the maintainers' version only.
        access: () => this.configSync?.access?.() || null,
        // The rules this device read last, without Git, for the error path of the commit step.
        accessFallback: () => this.configSync?.accessFallback?.() || null,
        accessAudit: () => this.configSync?.accessAudit?.() || null,
        onAccessHeld: report => this.onAccessHeld(report),
        // What the exemptions need from the team: the member root, the roster, the journal's decisions, review requests.
        accessContext: () => this.accessContext(),
        verifyObsidian: input => this.configSync?.verifyPulledObsidian?.(input.changed, input.before),
        afterIntegrate: input => this.afterIntegrate(input),
        maintainers: () => this.configSync?.maintainers?.() || [],
        filterCommit: paths => (this.configSync?.filterCommit ? this.configSync.filterCommit(paths) : { stage: paths, revert: [] }),
        afterRevert: paths => this.configSync?.afterRevert?.(paths),
        keepsLocal: path => this.configSync?.keepsLocal?.(path) || false,
        members: () => this.identity()?.getMembers?.() || [],
        // This device's IDs, for the files that one device writes (whiteboard positions under Identity's ID, Orbit Split
        // View's history under its own): a merge keeps this device's version of its own file and the other side's of others'.
        devices: () => [this.identity()?.deviceId?.(), this.app.plugins?.plugins?.["orbit-split-explorer"]?.deviceId].filter(id => typeof id === "string" && id),
        onConflicts: () => this.queueConflicts(0),
        commitTrailer: staged => trailerBlock(this.tracker.sessionsFor(staged, Date.now())),
        afterCommit: staged => this.tracker.committed(staged),
        hot: () => this.presence.hot(this.app.workspace.getActiveFile?.()?.path || "", Date.now()),
      } });
    return engine;
  }
  // The files open in any tab, background tabs included (a deferred leaf has no file on its view, only in its view
  // state): the private sort leaves them where they are until a later run.
  openPaths() {
    const paths = new Set();
    const add = path => { if (typeof path === "string" && path) paths.add(path); };
    try {
      this.app.workspace.iterateAllLeaves(leaf => {
        add(leaf?.view?.file?.path);
        try { add(leaf?.getViewState?.()?.state?.file); } catch { /* A leaf without a view state. */ }
      });
    } catch { /* No workspace yet. */ }
    const active = this.app.workspace.getActiveFile?.()?.path;
    if (active) paths.add(active);
    return [...paths];
  }
  // What the edit rules' exemptions need to know about the team (engine-access.js accessContext): the member root as the
  // maintainers committed it, Identity's roster, each decision of its journal ({ exists, deleted, owner, deletedBy }, or
  // null while Identity cannot tell: not ready, or the record still packed) and who asked for a page's review
  // (review-state.js reviewRequester). `key` changes whenever an answer can.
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
  // A change the edit rules hold: one notice per batch, at most one a minute; the status bar and the panel keep the list.
  onAccessHeld(report) {
    const now = Date.now();
    if (now - (this.accessNoticeAt || 0) >= 60000) {
      this.accessNoticeAt = now;
      new Notice(t("{count} of your changes are not synced: you have no permission to change them there. See the sync status.", { count: report.count }), 12000);
    }
    this.render();
  }
  // Obsidian renamed or moved a file or folder: the engine remembers each file's old and new path, so the link updates
  // that Obsidian then makes in other notes are recognized as such (engine-access.js). A folder lists its files.
  noteRename(file, old) {
    if (!this.engine || typeof old !== "string" || typeof file?.path !== "string") return;
    const pairs = [];
    const walk = folder => { for (const child of folder.children || []) { if (pairs.length >= 5000) return; if (Array.isArray(child.children)) walk(child); else pairs.push([`${old}${child.path.slice(file.path.length)}`, child.path]); } };
    if (Array.isArray(file.children)) walk(file); else pairs.push([old, file.path]);
    this.engine.noteRenames(pairs);
  }
  // One notice per private sort that moved or removed something, and one per session for credentials left in place.
  onPrivateSorted(report) {
    const folder = `${report.folder}/`;
    if (report.moved) new Notice(t("Moved {count} files that Git ignores into {folder}; they keep their paths there.", { count: report.moved, folder }), 12000);
    else if (report.removed) new Notice(t("Removed {count} folders that only system files kept.", { count: report.removed }), 8000);
    if (report.secrets && !this.secretsNoticed) {
      this.secretsNoticed = true;
      new Notice(t("{count} credential files (.env, keys) that Git ignores stay where they are; move them out of the vault.", { count: report.secrets }), 15000);
    }
  }
  // One notice per refusal batch (and per new top-level entry); the status bar and the panel keep the state.
  onProtected(report) {
    const maintainers = this.configSync?.maintainersLabel?.() || t("the maintainers");
    if (report.restored.length || report.moved.length) new Notice(t("These files are managed by the maintainers; your changes were saved to {folder}. To change them, contact {maintainers}.", { folder: `${report.folder}/`, maintainers }), 15000);
    if (report.topLevel.length) {
      const tops = [...new Set(report.topLevel.map(path => path.split("/")[0]))];
      new Notice(t("New top-level files and folders are not synced ({paths}). Only the maintainers add them; contact {maintainers}.", { paths: tops.slice(0, 5).join(", "), maintainers }), 15000);
    }
    this.render();
  }

  // Editor safety: open editors are saved before the commit, so the cycle carries what was typed. Integration changes files
  // on disk only through a fast-forward to a finished merge. Obsidian merges such a change into an editor that has unsaved
  // text and reloads a clean one, but only when its file watcher reports the change; until then the editor's periodic
  // save can write the old text over the pulled note. editorSession and the engine's settleEditors close that gap.
  markdownViews() { return this.app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).filter(view => view instanceof MarkdownView && view.file && view.editor); }
  async saveEditors() { for (const view of this.markdownViews()) { try { await view.save(); } catch { /* A view that cannot save keeps its text; the next cycle retries. */ } } }
  // The engine's hooks.editors (engine.js openEditors): the open editors of the notes a fast-forward is about to rewrite.
  // `list()` gives those paths and is asked only when a note is open. From here on every text that Obsidian saves for
  // these notes is remembered (its own two-second save cannot be cancelled from outside): a save that slips in between
  // Git's check and Git's write is the only copy of what was typed once the editor reloads Git's version. The editors are
  // not saved here: text typed since the commit stays in the editor and is merged after the pull, while a save would make
  // Git refuse the fast-forward for every keystroke and turn steady typing into failed retries. Returns null without such
  // an editor, else { paths, composing, read, write, close } for the engine's integrate and settleEditors.
  //
  // What the merge needs to know about each editor (Obsidian 1.14 and 1.15, TextFileView): a save sets lastSavedData to
  // the editor's text before it writes; taking in text from outside (loadFileInternal, after the file watcher reports a
  // write) sets lastSavedData to the disk text it read and then, unless nothing changed, calls setViewData. So the
  // session notes each save (a modify event after which lastSavedData changed) and, through a wrapper on the view's own
  // setViewData for the session's length, each time a view took in text from outside, with the disk text it took in. The
  // editor's text holds every save made before it, unless such a reload came after the save and replaced it.
  async editorSession(list) {
    const views = this.markdownViews();
    if (!views.length) return null;
    const changing = new Set(await list()), open = new Map();
    for (const view of views) if (changing.has(view.file.path)) open.set(view.file.path, [...(open.get(view.file.path) || []), view]);
    if (!open.size) return null;
    // No wait for an input method here: this runs under the vault lock. `composing()` names the notes an input method is
    // composing in, and the engine then does not pull in this cycle (engine.js composeWait); a write never lands in a
    // composition either (writeThroughEditor answers "changed", and the merge waits for the next commit step).
    // saves: per note, the texts Obsidian saved during the pull, in order. state: per view, the disk text it held when
    // the pull began (`start`), the last lastSavedData this session accounted for (`seen`) and its last reload from
    // outside (`reload`: how many saves came before it, and the disk text it took in).
    const saves = new Map([...open.keys()].map(path => [path, []])), state = new Map(), wrapped = [];
    for (const [path, items] of open) {
      for (const view of items) {
        const start = typeof view.lastSavedData === "string" ? view.lastSavedData : null, entry = { start, seen: start, reload: null };
        state.set(view, entry);
        const original = view.setViewData;
        if (typeof original !== "function") continue;
        const own = Object.prototype.hasOwnProperty.call(view, "setViewData");
        const wrapper = function (...args) {
          try { const text = typeof view.lastSavedData === "string" ? view.lastSavedData : null; entry.reload = { at: saves.get(path).length, base: text }; entry.seen = text; } catch { /* Noting only. */ }
          return original.apply(this, args);
        };
        try { view.setViewData = wrapper; wrapped.push({ view, own, original, wrapper }); } catch { /* Without the wrapper, read() falls back below. */ }
      }
    }
    const ref = this.app.vault.on("modify", file => {
      const texts = saves.get(file?.path);
      if (!texts) return;
      for (const view of open.get(file.path)) {
        const entry = state.get(view), text = typeof view.lastSavedData === "string" ? view.lastSavedData : null;
        // Unchanged: an outside write (the view takes it in later, if at all). Changed: the view saved this text.
        if (text === null || text === entry.seen) continue;
        entry.seen = text;
        if (texts.at(-1) !== text && texts.length < 20) texts.push(text);
      }
    });
    const live = path => (open.get(path) || []).find(view => view.file?.path === path && view.editor && view.containerEl?.isConnected);
    return {
      paths: [...open.keys()],
      // The notes of this session in an open view of which an input method is composing at this moment.
      composing: () => [...open].filter(([path, items]) => items.some(view => view.file?.path === path && view.containerEl?.isConnected && composingIn(view))).map(([path]) => path),
      // { text, seen, base }: the editor's text (null for a note closed meanwhile: closing saved it, so every save counts),
      // the saves a reload from outside may have taken out of the editor (those before its last reload), and the
      // editor's baseline (the disk text it took in at that reload, else when the pull began): engine-access.js mergeOpen
      // applies the editor's own changes since that baseline, so an undo or a deletion made after a save stays made. A
      // reload the wrapper did not see (lastSavedData is none of the texts this session knows) counts as one after the
      // last save.
      read: async path => {
        const view = live(path), texts = saves.get(path) || [];
        if (!view) return { text: null, seen: [...texts] };
        const entry = state.get(view), saved = typeof view.lastSavedData === "string" ? view.lastSavedData : null;
        if (saved !== null && saved !== entry.seen && !texts.includes(saved)) return { text: view.getViewData(), seen: [...texts], base: saved };
        return { text: view.getViewData(), seen: entry.reload ? texts.slice(0, entry.reload.at) : [], base: entry.reload ? entry.reload.base : entry.start };
      },
      // write(path, text, from): `from` is the editor's text the merge was computed from (null for a closed note). The
      // answer is true (written), false (could not write) or "changed" (an open view of the note holds other text now, or
      // an input method is composing: nothing was written, and the engine merges again from the current text).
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
          try { if (item.view.setViewData === item.wrapper) { if (item.own) item.view.setViewData = item.original; else delete item.view.setViewData; } } catch { /* The view is gone. */ }
        }
      },
    };
  }
  // Puts merged text into an open note (`views`: every open view of it, `view` the one written to). `from` is the text
  // the merge was computed from: the check and the change happen in one synchronous step, so text typed after the merge
  // read the editor is never replaced. When an input method is composing in a view of the note, or any view holds other
  // text than `from` (typing since the read; another pane's typing that Obsidian has not copied over yet), nothing is
  // written and the answer is "changed": the engine merges again from the current text. Otherwise the change is the
  // smallest one, one range from the first to the last differing character (never the whole document, never splitting a
  // surrogate pair), dispatched to the editor's CodeMirror view without scrolling: Obsidian's Editor.replaceRange scrolls
  // the cursor into view, while a plain dispatch maps the cursor and the selection through the change and leaves the
  // scroll where it is, as Obsidian's own reload does (its editor `set` dispatches a minimal range with userEvent "set"),
  // and as that reload, a composition elsewhere is not touched. Obsidian copies the change to other panes of the note
  // itself. A note in reading view has no cursor to keep and takes the text through setViewData, as before. Then the view
  // saves. Returns true, or "changed". It never waits for an input method (it runs under the vault lock): a composition
  // gives up this try at once.
  async writeThroughEditor(view, text, from = null, views = [view]) {
    // Compared as the engine reads the editor (engine-access.js lf): LF line breaks, no byte-order mark.
    const lf = value => String(value).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    // From here to the change nothing awaits: no keystroke can come in between.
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
    // The view saves nothing when it believes the file already holds its text (its lastSavedData), and the file must hold
    // what the editor holds either way. Then the view is told what the file really holds and saves itself: its own save
    // writes the editor's text as it is at that moment, so nothing typed meanwhile is replaced from outside.
    try {
      const disk = lf(await this.app.vault.adapter.read(view.file.path)), now = view.getViewData();
      if (disk !== lf(now) && view.lastSavedData === now) { view.lastSavedData = disk; await view.save(); }
    } catch { /* The next cycle sees the difference and merges again. */ }
    return true;
  }
  // Presence is read inside the cycle (one `git log`); the team settings apply on their own queue after it, so a slow
  // apply (a plugin build reloading) no longer holds the vault lock or delays the push.
  async afterIntegrate({ changed, before, git }) {
    try { await this.readPresence(git, before); } catch { /* Presence is a hint; a failed read changes nothing. */ }
    try { await this.configSync?.afterIntegrate?.(changed, before); } catch (error) { this.lastError = error?.message || String(error); this.render(); }
    if (changed?.length) {
      try { this.app.workspace.trigger("orbit-sync:pulled", { changed: [...changed], before: before || "", at: Date.now() }); } catch { /* UI listeners only. */ }
    }
  }
  // The commits a cycle brought in: who is editing which note (session trailers), and which notes others changed.
  async readPresence(git, before) {
    if (!git || !before) return;
    const text = await git.text([...LOG_ARGS, `${before}..HEAD`], { ok: [0, 128] });
    const members = this.identity()?.getMembers?.() || [], self = this.identity()?.getActor?.() || this.configSync?.login || "";
    if (this.presence.ingest(parseLog(text), { login: commit => loginOf(commit.email, commit.name, members), self, now: Date.now(), own: this.tracker.ownSessions() })) this.renderPresence();
  }

  // ---- Editing sessions (sender) and presence (receiver) ----

  // The heading the cursor is under ("" above the first heading and inside the front matter). With an editor it reads
  // the editor's own text: the metadata cache lags behind edits that shift lines (a property write such as Identity's
  // contributor update, or a merge above the cursor), and a stale heading position would end the session.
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
  registerEditing() {
    // editor-change also fires when a pulled or merged file reaches an open editor; only a change right after the
    // person's own input (typing, IME, paste, cut, drop, undo keys) counts as editing.
    this.lastTyping = 0;
    for (const name of ["beforeinput", "keydown", "paste", "cut", "drop", "compositionend"]) this.registerDomEvent(document, name, () => { this.lastTyping = Date.now(); }, { capture: true });
    this.registerEvent(this.app.workspace.on("editor-change", (editor, info) => {
      const file = info?.file;
      if (!file?.path || typeof editor?.getCursor !== "function" || Date.now() - this.lastTyping > 1500) return;
      try {
        // The heading above the cursor is read from the top of the note: at most every SECTION_MS per note while typing.
        const now = Date.now(), last = this.sectionSeen;
        const section = last && last.path === file.path && now - last.at < SECTION_MS ? last.section : this.sectionAt(file, editor.getCursor().line, editor);
        if (!last || last.path !== file.path || now - last.at >= SECTION_MS) this.sectionSeen = { path: file.path, at: now, section };
        this.tracker.edit(file.path, section, now);
        this.watchSessions();
      } catch { /* Tracking is best effort. */ }
    }));
    this.registerEvent(this.app.workspace.on("layout-change", () => { this.tracker.keepOpen(new Set(this.markdownViews().map(view => view.file.path)), Date.now()); this.renderPresence(); }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.renderPresence()));
    this.registerEvent(this.app.vault.on("rename", (file, old) => { this.tracker.rename(old, file.path); this.presence.rename(old, file.path); this.noteRename(file, old); }));
    // Presence pills age out; refreshed only while the window shows and someone is (or was just) editing.
    this.registerInterval(window.setInterval(() => { if (document.visibilityState === "visible" && (this.presence.size?.() !== 0 || this.pillsShown)) this.renderPresence(); }, 20000));
  }
  // Leaving the section, closing the note and pausing end a session; the next edit there starts a new one. The check runs
  // every 1.5 s only while a session is live or an ended one waits for its commit, and stops with the last of them.
  watchSessions() {
    if (this.sessionTimer || !this.active) return;
    this.sessionTimer = window.setInterval(() => {
      const now = Date.now(), view = this.app.workspace.getActiveViewOfType?.(MarkdownView);
      try { if (view?.file && view.editor && this.tracker.live.has(view.file.path)) this.tracker.cursor(view.file.path, this.sectionAt(view.file, view.editor.getCursor().line, view.editor), now); } catch { /* Next tick. */ }
      this.tracker.expire(now);
      if (!this.tracker.live.size && !this.tracker.ended.length) { window.clearInterval(this.sessionTimer); this.sessionTimer = null; }
    }, 1500);
  }
  // A member's alias from Identity's roster (as every other Orbit person chip shows it), else the login.
  presenceName(login) { return this.identity()?.getMembers?.()?.find?.(member => member.id === login)?.label || login; }
  presenceText(list) {
    if (!list.length) return "";
    if (list.length > 1) return t("{count} people are editing", { count: list.length });
    const [item] = list, name = this.presenceName(item.login);
    if (item.self) return item.section ? t("You are editing “{section}” on another device", { section: item.section }) : t("You are editing this note on another device");
    return item.section ? t("@{name} is editing “{section}”", { name, section: item.section }) : t("@{name} is editing this note", { name });
  }
  // The status bar names who edits the note in front; every open note that someone edits shows a pill in its header.
  renderPresence() {
    if (!this.presenceEl) return;
    const now = Date.now(), active = this.app.workspace.getActiveFile?.()?.path || "";
    const text = this.presenceText(this.presence.list(active, now));
    this.presenceEl.hidden = !text; this.presenceEl.textContent = text;
    // No one edits anything and no pill is shown: nothing to walk.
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
      node(pill, "span", undefined, "orbit-sync-presence-dot");
      node(pill, "span", list.length > 1 ? t("{count} people are editing", { count: list.length }) : list[0].self ? t("Editing on your other device") : t("@{name} is editing", { name: this.presenceName(list[0].login) }), "orbit-sync-presence-text");
      // The tooltip adds the login wherever the alias differs from it.
      pill.setAttribute("aria-label", list.map(item => { const text = this.presenceText([item]); return !item.self && this.presenceName(item.login) !== item.login ? `${text} (@${item.login})` : text; }).join("\n"));
      pill.setAttribute("data-tooltip-position", "bottom");
    }
    this.pillsShown = shown;
  }

  // The shared conflict card wired to this plugin (resolve, open the note, open large copies, the viewer's login).
  renderConflictInto(container, record, { compact = false, onDone, onOpen, onOpenCopy } = {}) {
    return renderConflictCard(container, record, { compact, viewer: this.identity()?.getActor?.() || this.configSync?.login || "",
      onResolve: choice => this.resolveConflict(record.id, choice), onDone,
      onOpenCopy: onOpenCopy || (() => this.revealConflict(record, { copy: true })),
      onOpen: onOpen || (opts => this.revealConflict(record, opts)) });
  }

  // Obsidian Git takeover (takeover.js), with device.json as loaded by this instance.
  localStore() { return { read: async () => this.local, write: async local => { this.local = local; await this.writeLocal(); } }; }
  async takeOverObsidianGit() { await takeOver(this.app, this.localStore()); }
  // Obsidian Git stops its own timers once this engine has proven that it can reach the repository: on the first cycle
  // that ends synced (or offline: the repository and upstream are fine), at boot or any time later in the session. The
  // branch synced then becomes this device's branch.
  claim(status) {
    if (this.claimed || this.claiming || !this.active || !["synced", "offline"].includes(status?.state)) return;
    if (!this.local.enabled || this.local.letObsidianGit) return;
    this.claiming = true;
    this.claimDone = (async () => {
      try {
        // The branch and its upstream as synced now are this device's from here on (preflight stops on any other).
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
  // Obsidian Git takes this device back: it would commit a member's own appearance as the team's, so the team's file
  // returns first (the overrides stay stored for when Orbit Sync syncs again).
  async releaseObsidianGit() { try { await this.configSync?.suspendAppearance?.(); } catch { /* The file stays as it is. */ } try { await this.configSync?.removeHook?.(); } catch { /* Best effort. */ } this.claimed = false; this.markActive(); await restoreObsidianGit(this.app, this.localStore()); }
  // Whether Orbit Sync has Obsidian Git's role on this device: its engine runs and the takeover holds (claimed in this
  // session, or Obsidian Git's earlier timers are kept in device.json).
  syncsDevice() {
    const engine = this.engine;
    return Boolean(this.active && engine && !engine.stopped && this.local.enabled && !this.local.letObsidianGit
      && engine.state?.state !== "unsupported" && (this.claimed || this.local.obsidianGit));
  }
  // The settings sync is about to give Obsidian Git timers of its own (sync.json defaults on a device whose data.json had
  // none) while Orbit Sync syncs this device: the values are remembered as Obsidian Git's own, for the day the device is
  // handed back, and the settings sync writes the takeover values instead (config-sync.js guardObsidianGit).
  // Obsidian Git got settings from the settings sync, or was loaded or reloaded by it: its timers go off again while Orbit
  // Sync syncs this device (after a takeover that is still in flight has finished).
  async retakeObsidianGit() {
    if (this.claiming) await this.claimDone;
    if (this.syncsDevice()) { await this.takeOverObsidianGit(); this.markActive(); }
  }
  async rememberObsidianGit(values) {
    if (this.local.obsidianGit || !values || !Object.keys(values).length) return;
    this.local.obsidianGit = { ...values };
    await this.writeLocal();
  }
  // body.orbit-sync-active hides Obsidian Git's status bar items (styles.css), which would repeat this item's state.
  markActive() { globalThis.document?.body?.classList?.toggle?.("orbit-sync-active", this.syncsDevice()); }

  // Status for the bar, the panel, Notify and agents.
  statusInfo() {
    const engine = this.engine?.status() || { state: "off", message: "", detail: "", at: 0, ahead: 0, behind: 0, skipped: [], heldDeletes: null, heldAccess: [], heldTotal: 0, accessNotes: [], accessError: null, waitingMerge: [], crossed: [], paused: null, branch: "", upstream: "" };
    const state = (!this.local.enabled || this.local.letObsidianGit) && engine.state !== "unsupported" ? (engine.paused ? "paused" : "off") : engine.state;
    let config = null, access = { enforce: false, problem: "" };
    try { config = this.configSync?.status?.() || null; } catch { config = null; }
    try { access = this.configSync?.accessStatus?.() || access; } catch { /* No rules known. */ }
    return { ...engine, state, unpushed: engine.ahead || 0, conflicts: this.store?.list().length || 0, config, detail: engine.detail || this.lastError || "",
      // A pulled tools/obsidian/layout.json waits for the next start or "Apply now".
      teamLayoutPending: Boolean(this.layoutSync?.pendingTeam), teamLayoutBlocked: this.layoutSync?.blocked || "",
      // The edit rules as this device believes them: whether the team enforces them, and why not when the file is unusable.
      access };
  }
  statusText(info) {
    const [, label] = STATE[info.state] || STATE.idle;
    let text = t(label, { time: info.at ? clock(info.at) : "" });
    if (info.state === "offline" && info.unpushed) text = t("Offline · {count} unpushed", { count: info.unpushed });
    if (["blocked", "unsupported", "error", "auth"].includes(info.state) && info.message && info.message !== "Sync failed") text = t(info.message);
    // A pull that waits for a pause in typing says so (engine-access.js settleDeferredForPull).
    if (info.state === "waiting" && info.message && info.message !== "Waiting for another Git process") text = t(info.message);
    if (info.heldDeletes?.count) text += ` · ${t("{count} deletions waiting", { count: info.heldDeletes.count })}`;
    // Changes the edit rules hold on this device (never hidden: they show here until they sync or are discarded).
    const held = info.heldAccess || [], total = info.heldTotal || held.length;
    if (held.length) text += ` · ${held.every(item => item.reason === "account") ? t("{count} changes wait for this device's account", { count: total }) : t("{count} changes not synced: no permission", { count: total })}`;
    if (info.waitingMerge?.length) text += ` · ${t("{count} notes wait to merge the team's change: pause typing for a moment", { count: info.waitingMerge.length })}`;
    if (info.crossed?.length) text += ` · ${t("{count} commits crossed the edit rules", { count: info.crossed.length })}`;
    if (info.skipped?.length) text += ` · ${t("{count} files not synced", { count: info.skipped.length })}`;
    if (info.conflicts) text += ` · ${t("{count} conflicts kept", { count: info.conflicts })}`;
    // Changes to maintainer-managed files kept aside in the last hour.
    if (info.kept?.count && Date.now() - (info.kept.at || 0) < HOUR) text += ` · ${t("{count} changes kept aside", { count: info.kept.count })}`;
    return text;
  }
  // The status bar and `orbit-sync:changed` (which Notify and others re-render on) follow only changes that show: the
  // engine reports its timer and step changes several times per cycle.
  render() {
    if (!this.statusEl) return;
    const info = this.statusInfo(), [icon] = STATE[info.state] || STATE.idle;
    const digest = JSON.stringify([info.state, info.message, info.detail, info.ahead, info.behind, info.conflicts, info.skipped?.length, info.setAside?.length,
      info.paused, info.staleLock, info.heldDeletes?.count, info.teamLayoutPending, info.teamLayoutBlocked, info.kept?.at, Math.floor((info.at || 0) / 60000), info.config?.state,
      info.config?.problems?.length, info.config?.pending?.length, info.config?.message, this.lastError, language(),
      (info.heldAccess || []).map(item => `${item.path}\0${item.reason}\0${item.mixed ? 1 : 0}\0${item.conflicts || 0}\0${item.orphan ? 1 : 0}`), info.heldTotal, (info.accessNotes || []).length,
      info.accessError?.at, (info.waitingMerge || []).map(item => item.path), (info.crossed || []).length, info.access?.problem]);
    if (digest === this.renderDigest) return;
    this.renderDigest = digest;
    this.statusIcon.replaceChildren();
    try { setIcon(this.statusIcon, info.conflicts ? "git-merge" : icon); } catch { /* Icons are decoration. */ }
    this.statusEl.classList.toggle("is-syncing", info.state === "syncing");
    this.statusEl.classList.toggle("mod-warning", ["auth", "unavailable", "blocked", "error", "unsupported"].includes(info.state) || Boolean(info.conflicts) || Boolean(info.heldDeletes?.count) || Boolean(info.heldAccess?.length) || Boolean(info.waitingMerge?.length));
    const full = this.statusText(info);
    this.statusLabel.textContent = info.state === "synced" && !info.conflicts && !info.skipped?.length && !info.heldAccess?.length && !info.waitingMerge?.length ? clock(info.at) : full;
    this.statusEl.setAttribute("aria-label", full);
    this.markActive();
    this.app.workspace.trigger("orbit-sync:changed", info);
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
    // A pause file means nothing to Obsidian Git: while it syncs this device, saying "paused" would be wrong.
    if (!this.local.enabled || this.local.letObsidianGit || this.engine.state.state === "unsupported") throw new Error(t("Orbit Sync is not syncing this device; Obsidian Git is. Pause Obsidian Git instead."));
    await this.engine.pause(Math.max(0, Number(ms) || 0), this.identity()?.getActor?.() || "");
    return this.statusInfo();
  }
  // Removes the pause; a cycle runs only while Orbit Sync syncs this device (never beside Obsidian Git).
  async resume() {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    const on = this.local.enabled && !this.local.letObsidianGit && this.engine.state.state !== "unsupported";
    if (on) this.engine.stopped = false;
    await this.engine.resume({ sync: on });
    return this.statusInfo();
  }
  // Mass deletions that wait (engine.js holdDeletions): "confirm" commits them, "restore" brings the files back from HEAD.
  async deletions(action) {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    if (action === "confirm") await this.engine.confirmDeletions();
    else if (action === "restore") await this.engine.restoreDeletions();
    else throw new Error("action must be confirm or restore.");
    return this.statusInfo();
  }
  // The rules as this device believes them, read before a request answers: the commit step reads them only when there
  // is something to commit, so without this `access.enforce` could still show the state before a pull. Parsed once per
  // change of the file (config-sync.js accessFile), so this costs nothing in between.
  async readAccess() { try { await this.configSync?.accessFile?.(); } catch { /* The status keeps the last state read. */ } }
  // 放弃我的修改 / 恢复文件 for one change the edit rules hold, or several (an array of paths; engine-access.js
  // discardHeld): the member's version goes to .git/orbit-sync/kept/<time>/ first, then the team's version comes back.
  // The panel asks for a confirmation first.
  async discardHeld(path) {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    const result = await this.engine.discardHeld(path);
    this.render();
    return result;
  }
  // 立即合并 for a note whose merge waits for a pause in typing (engine-access.js mergeDeferred).
  async mergeDeferred(path) {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    const result = await this.engine.mergeDeferred(path);
    this.render();
    return result;
  }
  // 申请编辑 from the sync status: Orbit Identity's request to the first owner (a Board task that links the note), the
  // same one the bar above a note the member may not edit sends.
  async askToEdit(path) {
    const entry = this.engine?.heldEntry?.(path);
    if (!entry) throw new Error(t("This change is no longer held."));
    const host = this.app.plugins?.plugins?.["orbit-identity"]?.access;
    if (typeof host?.askToEdit !== "function") throw new Error(t("Orbit Identity is needed to ask for edit access."));
    const owner = entry.owners[0] || "";
    await host.askToEdit(entry.ruled || entry.path, owner);
    return { path: entry.ruled || entry.path, owner };
  }
  // sync.access: the held changes (the first 200, `total` all of them), what their handling did by itself (`notes`) and,
  // on a maintainer's device, the commits that crossed the rules (`list`, the default); `discard`, `restore` (a held
  // deletion), `keep` (leave it held: it goes out by itself once the rules allow it) and `ask` (申请编辑) act on one held
  // change by `path` (`discard` also on several: `paths`); `dismiss` empties the notes; `clear` empties the maintainers'
  // list.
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
      if (this.configSync?.role !== "maintainer") throw new Error("Only a maintainer's device lists, and clears, the commits that crossed the edit rules.");
      await this.engine.clearCrossed();
      return list();
    }
    if (action === "dismiss") { this.engine.clearAccessNotes(); this.render(); return list(); }
    if (action === "merge") {
      if (typeof path !== "string" || !path) throw new Error("sync.access merge needs the path of a note that waits to merge.");
      return { ...list(), result: await this.mergeDeferred(path) };
    }
    if (action === "discard" && Array.isArray(paths)) {
      const wanted = paths.filter(item => typeof item === "string" && item);
      if (!wanted.length || wanted.some(item => !this.engine.heldEntry(item))) throw new Error("sync.access discard: every path must name a held change.");
      return { ...list(), result: await this.discardHeld(wanted) };
    }
    if (!["discard", "restore", "keep", "ask"].includes(action)) throw new Error("action must be list, discard, restore, keep, ask, merge, dismiss or clear.");
    if (typeof path !== "string" || !path) throw new Error(`sync.access ${action} needs the path of a held change.`);
    const entry = this.engine.heldEntry(path);
    if (!entry) throw new Error(`No change is held at ${path}.`);
    if (action === "keep") return { ...list(), kept: path };
    if (action === "ask") return { ...list(), asked: await this.askToEdit(path) };
    if (action === "restore" && entry.action !== "delete") throw new Error("restore brings back a held deletion; use discard for other changes.");
    const result = await this.discardHeld(path);
    return { ...list(), result };
  }
  // What Orbit Sync left on this device and no longer needs (engine-local.js cleanupLocal for the Git folder, config-sync.js
  // cleanup for the configuration folder): { dryRun, count, bytes, items: [{ kind, path, bytes }] }. A dry run only lists.
  async cleanup({ dryRun = true } = {}) {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    const items = [...await this.engine.cleanupLocal({ dryRun }), ...((await this.configSync?.cleanup?.({ dryRun })) || [])];
    try { if (!dryRun) this.log?.info?.("sync.cleanup", { count: items.length, bytes: items.reduce((sum, item) => sum + (item.bytes || 0), 0), kinds: [...new Set(items.map(item => item.kind))] }, { keep: true }); } catch { /* Diagnostics only. */ }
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
  // Notify's navigation: open the note at the conflict, flash it, then the resolver.
  async openConflict(id) {
    if (!this.store.get(id)) await this.store.load();
    const record = this.store.get(id);
    if (!record) throw new Error(t("This conflict was already resolved."));
    try { await this.revealConflict(record); } catch { /* The resolver still opens; it can open the note itself. */ }
    new ConflictModal(this, record).open();
    return { ok: true };
  }
  async resolveConflict(id, choice) {
    await this.store.resolve(id, choice);
    this.render(); this.engine?.touch();
    return { ok: true };
  }
  // JSON requests from agent sessions, routed here by agent.mjs for every sync.* operation.
  async request(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.operation !== "string") throw new Error("Provide a JSON request object with an operation.");
    const strip = ({ config, ...info }) => ({ ...info, config: config ? { state: config.state, message: config.message } : null });
    switch (input.operation) {
      case "sync.status": await this.readAccess(); return { ...strip(this.statusInfo()), conflicts: this.api.conflicts() };
      case "sync.pause": {
        const minutes = input.minutes === undefined ? 60 : Number(input.minutes);
        if (!Number.isFinite(minutes) || minutes < 0 || minutes > 7 * 24 * 60) throw new Error("minutes must be between 0 (until resumed) and 10080.");
        return strip(await this.pause(minutes * 60000));
      }
      case "sync.resume": return strip(await this.resume());
      case "sync.now": await this.syncNow(); return strip(this.statusInfo());
      // dryRun is true unless the request says false: a cleanup never removes anything by accident.
      case "sync.cleanup": return this.cleanup({ dryRun: input.dryRun !== false });
      case "sync.deletions": return strip(await this.deletions(input.action));
      case "sync.access": return this.accessRequest({ action: input.action === undefined ? "list" : input.action, path: input.path, paths: input.paths });
      default: throw new Error(`Unknown operation ${input.operation}. Use sync.status, sync.pause, sync.resume, sync.now, sync.cleanup, sync.deletions or sync.access.`);
    }
  }
};
