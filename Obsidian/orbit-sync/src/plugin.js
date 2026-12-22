"use strict";
const { Plugin, PluginSettingTab, Setting, Modal, MarkdownView, Platform, Notice, setIcon } = require("obsidian");
const { t, language, configureI18n, registerCatalogs, languageResolver } = require("../../orbit-core/runtime/i18n");
const { place, storePath, watchLayout, layoutOf, setLayout, currentLayout } = require("../../orbit-collab-core/store-layout");
const { rootNames, spellAs } = require("../../orbit-collab-core/vault-paths");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const kit = new Proxy({}, { get: (_, k) => require("../../orbit-collab-core/ui-kit")[k] });
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const { LayoutSync } = require("./layout-sync");

const requestErrors = () => require("../../orbit-core/runtime/request-errors");
const requestFields = () => require("./request-fields");
const refuse = (msg, code = "INVALID_ARGUMENT") => { throw requestErrors().requestRefusal(msg, code); };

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

const CONFLICT_FOLDERS = () => [storePath(1, "conflicts"), storePath(2, "conflicts")];
const HOUR = 3600000, DAY = 24 * HOUR, ACTIVE_MS = 2 * 60000, ACTION_DEADLINE_MS = 5 * 60000, ENGINE_WAIT_MS = 30000;
const DEFAULTS = { enabled: true, gitBinary: "", fetchSeconds: 10, letObsidianGit: false, obsidianGit: null, branch: "", upstream: "" };
const TEAM_DEFAULTS = Object.freeze({ remoteHeadProbe: false });
const STATE = {
  idle: ["refresh-cw", "Sync starting"], syncing: ["refresh-cw", "Syncing…"], synced: ["check", "Synced {time}"],
  offline: ["wifi-off", "Offline"], paused: ["pause", "Sync paused"], auth: ["key-round", "Sign in to GitHub again"],
  unavailable: ["circle-slash", "Git unavailable"], blocked: ["octagon-alert", "Sync stopped"], error: ["triangle-alert", "Sync failed"],
  waiting: ["hourglass", "Waiting for Git"], off: ["circle-off", "Sync off"], busy: ["hourglass", "Pausing…"], unsupported: ["circle-slash", "Update Git"],
};
const HELD_ACTION = { edit: "Changed", create: "New file", delete: "Deleted file", move: "Moved" };
const RELOADING = Symbol.for("orbit-sync.reloading"), FIRST_CYCLE_MILESTONE = "sync:first-cycle", PANEL_TITLE_ID = "orbit-sync-panel-title";
const XCRUN_GIT_SHIM = "/usr/bin/git", XCRUN = "/usr/bin/xcrun";
const QUIET_REASONS = new Set(["timer", "hot", "focus", "online", "wake"]);
const RETRYING_STATES = new Set(["offline", "auth", "unavailable", "waiting", "blocked", "error"]);
const ACTIVITY_EVENTS = new Set(["keydown", "pointerdown", "wheel"]);
const TYPING_EVENTS = new Set(["beforeinput", "keydown", "paste", "cut", "drop", "compositionend"]);
const DELIVERY_STATES = new Set(["local", "committed", "pushed"]);
const ACCESS_ACTIONS = Object.freeze(["discard", "restore", "keep", "ask", "merge"]);
const SECTION_MARK = /^ {0,3}(?:#|`{3}|~{3}|---)/;
const ACCOUNT_TABS_PATH = /(?:^|\/)accounts\/[^/]+\/workspace--[0-9a-f-]{36}\.json$/i;
const GITHUB_REMOTE = /^(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/;

const inConflicts = p => CONFLICT_FOLDERS().some(f => String(p).toLowerCase().startsWith(`${f.toLowerCase()}/`));
const quietRaw = (p, dir) => p === ".git" || p.startsWith(".git/") || p.startsWith(`${dir}/workspace`)
  || (p.startsWith(`${dir}/plugins/`) && !/\/(?:main\.js|manifest\.json|styles\.css)$/.test(p));
const teamSettingsOf = d => ({ remoteHeadProbe: d?.remoteHeadProbe === true });
const githubRepoOf = url => { const m = GITHUB_REMOTE.exec(String(url || "").trim()); return m ? `${m[1]}/${m[2]}` : ""; };
const pathList = v => (Array.isArray(v) ? v.filter(i => typeof i === "string" && i) : null);
const listsOf = d => ({ added: pathList(d?.added), modified: pathList(d?.modified), deleted: pathList(d?.deleted) });
const freshProbe = () => ({ last: new Map(), ignored: 0, refused: false });
const stoppedHold = info => (info.holds || []).find(h => h.dead && h.keep) || null;
const composingIn = v => { try { return v?.editor?.cm?.composing === true; } catch { return false; } };
const bytesText = b => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);
const clock = at => {
  try { return new Date(at).toLocaleTimeString(language(), { hour: "2-digit", minute: "2-digit" }); }
  catch { return new Date(at).toTimeString().slice(0, 5); }
};
const shortTime = at => new Date(at).toLocaleString(language(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const drawIcon = (el, name) => { try { setIcon(el, name); return true; } catch { el.replaceChildren(); return false; } };
const meta = (parent, text) => kit.el(parent, "p", "orbit-ui-meta", text);
const button = (p, label, onClick, { variant = "", size, hook } = {}) => {
  const el = kit.button(p, { label, variant, size, onClick: e => { e?.stopPropagation?.(); onClick(e); } });
  if (hook) el.dataset.action = hook;
  return el;
};
const smallBtn = (p, label, onClick, hook, variant = "quiet") => button(p, label, onClick, { variant, size: "small", hook });
const busyAction = (ctrl, fn) => require("../../orbit-core/ui/loading").runBusy(ctrl, () => fn(), { deadlineMs: ACTION_DEADLINE_MS });
const clashNames = list => `${list.slice(0, 3).map(i => `${i.with} ↔ ${i.path}`).join(", ")}${list.length > 3 ? ", …" : ""}`;
const lf = v => String(v).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
const restoreEncoding = (text, raw) => {
  if (typeof raw !== "string") return text;
  const body = /\r\n/.test(raw) ? text.replace(/\r?\n/g, "\r\n") : text;
  return raw.startsWith("\uFEFF") ? `\uFEFF${body}` : body;
};

async function pathGit() {
  const fs = require("node:fs"), np = require("node:path");
  for (const d of String(process.env.PATH || "").split(np.delimiter)) {
    if (!d) continue;
    try {
      const f = np.join(d, "git");
      await fs.promises.access(f, fs.constants.X_OK);
      return f;
    } catch {}
  }
  return "";
}

function smallestChange(a, b) {
  let s = 0, ea = a.length, eb = b.length;
  const max = Math.min(ea, eb), hi = c => c >= 0xd800 && c <= 0xdbff, lo = c => c >= 0xdc00 && c <= 0xdfff;
  while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++;
  while (ea > s && eb > s && a.charCodeAt(ea - 1) === b.charCodeAt(eb - 1)) { ea--; eb--; }
  if (s > 0 && hi(a.charCodeAt(s - 1)) && (lo(a.charCodeAt(s)) || lo(b.charCodeAt(s)))) s--;
  if (ea < a.length && lo(a.charCodeAt(ea)) && ((ea > s && hi(a.charCodeAt(ea - 1))) || eb === s || hi(b.charCodeAt(eb - 1)))) { ea++; eb++; }
  return { from: s, to: ea, insert: b.slice(s, eb) };
}

function minimalChanges(a, b) {
  if (a === b) return [];
  const { diffKeys } = require("../../orbit-collab-core/diff");
  const al = a.match(/[^\n]*\n|[^\n]+/g) || [], bl = b.match(/[^\n]*\n|[^\n]+/g) || [], starts = new Array(al.length + 1);
  starts[0] = 0;
  for (let i = 0; i < al.length; i++) starts[i + 1] = starts[i] + al[i].length;
  const changes = diffKeys(al, bl).map(h => {
    const f = starts[h.a0], sm = smallestChange(a.slice(f, starts[h.a1]), bl.slice(h.b0, h.b1).join(""));
    return { from: f + sm.from, to: f + sm.to, insert: sm.insert };
  });
  return changes.length ? changes : [smallestChange(a, b)];
}

function hostTransaction(cm) {
  if (cm?.Transaction) return cm.Transaction;
  try { const tr = cm?.state?.update?.({}); if (tr?.constructor?.addToHistory?.of) return tr.constructor; } catch {}
  try { return require("@codemirror/state").Transaction || null; } catch { return null; }
}

function panelSection(parent, label, count) {
  const box = kit.el(parent, "section", "orbit-sync-panel-section");
  const head = kit.el(box, "h3", "orbit-sync-panel-section-title", label);
  if (count) kit.el(head, "span", "orbit-ui-count", String(count));
  return box;
}

function drawList(parent, items, drawRow, { max = 50, total = items.length } = {}) {
  const list = kit.el(parent, "ul", "orbit-sync-list");
  for (const i of items.slice(0, max)) drawRow(kit.el(list, "li"), i);
  const shown = Math.min(items.length, max);
  if (total > shown) meta(parent, t("and {count} more", { count: total - shown }));
}

function drawNotice(parent, text, cls = "", action = null) {
  const line = kit.el(parent, "div", cls ? `orbit-sync-panel-notice ${cls}` : "orbit-sync-panel-notice");
  kit.el(line, "span", "orbit-ui-meta", text);
  if (action) smallBtn(line, action.label, action.onClick, action.hook);
}

function refocus(node, before, fallback) {
  const hook = before?.dataset?.action;
  ((hook && node.querySelector?.(`[data-action="${hook}"]`)) || node.querySelector?.("button:not([disabled])") || fallback)?.focus?.();
}

class DiscardModal extends Modal {
  constructor(plugin, item, onDone) { super(plugin.app); Object.assign(this, { plugin, item, onDone }); }
  onOpen() {
    const { KEEP_DAYS } = require("./engine"), body = this.contentEl;
    const items = Array.isArray(this.item) ? this.item : [this.item], item = items[0];
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-discard");
    this.titleEl.setText(items.length > 1 ? t("Discard {count} changes?", { count: items.length }) : t("Discard your change?"));
    const copy = items.length > 1
      ? t("Each file goes back to the team's version: moved files return to where they were and new files go away.")
      : item.action === "move" ? t("{from} goes back to where it was and {path} goes away.", { from: item.from, path: item.path })
        : item.action === "create" ? t("{path} goes away.", { path: item.path })
          : t("The team's version of {path} comes back.", { path: item.path });
    kit.el(body, "p", "", copy);
    meta(body, t("Your version is saved in .git/orbit-sync/kept/ first. Clean up Orbit Sync's files on this device removes copies older than {days} days.", { days: KEEP_DAYS }));
    const err = kit.el(body, "p", "orbit-sync-error");
    err.setAttribute("role", "alert");
    const footer = kit.el(body, "div", "orbit-ui-modal-footer");
    kit.el(footer, "span", "orbit-ui-spacer");
    button(footer, t("Cancel"), () => this.close(), { variant: "quiet", hook: "keep" });
    const target = items.length > 1 ? items.map(e => e.path) : item.path;
    button(footer, items.length > 1 ? t("Discard all") : t("Discard my change"), e => {
      err.textContent = "";
      busyAction(e.currentTarget, () => this.plugin.discardHeld(target))
        .then(() => { this.close(); this.onDone?.(); }, f => { err.textContent = t(f?.message || "Sync failed"); });
    }, { variant: "primary danger", hook: "confirm-discard" });
  }
  onClose() { this.contentEl.replaceChildren(); }
}

class SyncPanel extends Modal {
  constructor(plugin) { super(plugin.app); Object.assign(this, { plugin, parts: new Map(), errorEl: null }); }
  onOpen() {
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-panel");
    this.modalEl.removeAttribute("aria-label");
    this.modalEl.setAttribute("aria-labelledby", PANEL_TITLE_ID);
    this.render();
    this.off = this.app.workspace.on("orbit-sync:changed", () => this.render());
  }
  onClose() {
    if (this.off) this.app.workspace.offref(this.off);
    this.off = this.errorEl = null;
    this.parts.clear();
    this.contentEl.replaceChildren();
  }
  act(fn) {
    return e => {
      if (this.errorEl) this.errorEl.textContent = "";
      return busyAction(e?.currentTarget || null, fn).catch(err => {
        if (this.errorEl?.isConnected) this.errorEl.textContent = t(err?.message || "Sync failed");
      });
    };
  }
  render() {
    const root = this.contentEl, doc = root.ownerDocument, focused = doc.activeElement, next = new Map();
    let prev = null;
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
        if (hadFocus) {
          root.insertBefore(node, prev ? prev.nextSibling : root.firstChild);
          refocus(node, focused, this.modalEl);
        }
        entry = { node, sig };
      }
      const slot = prev ? prev.nextSibling : root.firstChild;
      if (entry.node !== slot) root.insertBefore(entry.node, slot);
      prev = entry.node;
      next.set(part.key, entry);
    }
    for (const [k, e] of this.parts) {
      if (!next.has(k)) {
        const had = Boolean(focused && e.node.contains(focused));
        e.node.remove();
        if (had) this.modalEl.focus?.();
      }
    }
    this.parts = next;
  }
  partsOf(info) {
    const p = this.plugin, parts = [], add = (key, sig, draw) => parts.push({ key, sig, draw });
    add("head", [info.state, p.statusText(info), info.branch, info.upstream, Math.floor((info.at || 0) / 60000), info.ahead, info.paused], b => this.drawHead(b, info));
    const stopped = stoppedHold(info);
    if (stopped) {
      add("hold-stopped", [stopped.reason], b => drawNotice(b, t(
        "Orbit did not finish {work}. Sync stays paused, so that the team does not receive half of it. Do it again to finish it, or resume to share what is there now.",
        { work: t(stopped.reason) },
      ), "mod-warning"));
    }
    if (info.paused && !info.paused.until && info.paused.at && Date.now() - info.paused.at > DAY) {
      add("paused-long", [info.paused.at], b => drawNotice(
        b, t("Sync has been paused since {time}, for more than a day. Nothing from this device reaches the team until you resume.", { time: shortTime(info.paused.at) }), "mod-warning",
      ));
    }
    const conflicts = p._store ? p._store.list() : [];
    if (conflicts.length) {
      add("conflicts", conflicts, b => {
        const list = kit.el(panelSection(b, t("Conflicts to resolve"), conflicts.length), "div", "orbit-sync-panel-cards");
        for (const r of conflicts) p.renderConflictInto(list, r, { compact: true, onOpen: async () => { this.close(); await p.openConflict(r.id); } });
      });
    }
    if (info.heldDeletes?.count) add("deletions", info.heldDeletes, b => this.drawDeletions(b, info.heldDeletes));
    if (info.heldAccess?.length || info.accessNotes?.length || info.accessError) {
      const m = p.membersList().map(x => [x.id, x.label]);
      add("held", [info.heldAccess, info.heldTotal, info.accessNotes, info.accessError, m], b => {
        this.drawHeld(panelSection(b, t("Not synced: no permission"), info.heldTotal || info.heldAccess?.length || 0), info);
      });
    }
    if (info.waitingMerge?.length) add("waiting", info.waitingMerge, b => this.drawWaiting(b, info.waitingMerge));
    if (info.crossed?.length) add("crossed", info.crossed, b => this.drawCrossed(panelSection(b, t("Commits that crossed the edit rules"), info.crossed.length), info.crossed));
    if (info.skipped?.length) {
      add("skipped", info.skipped, b => drawList(panelSection(b, t("Not synced"), info.skipped.length), info.skipped, (r, i) => {
        kit.el(r, "span", "orbit-sync-list-path", i.count > 1 ? t("{path} ({count} files)", { path: i.path, count: i.count }) : i.path);
        kit.el(r, "span", "orbit-sync-list-reason", t(i.reason));
      }));
    }
    if (info.kept?.count) {
      add("kept", info.kept, b => {
        const s = panelSection(b, t("Kept aside (managed by the maintainers)"), info.kept.count);
        drawList(s, info.kept.paths || [], (r, x) => kit.el(r, "span", "orbit-sync-list-path", x), { total: (info.kept.paths || []).length });
        meta(s, t("Saved in {folder}", { folder: info.kept.folder }));
      });
    }
    if (info.setAside?.length) {
      add("set-aside", info.setAside, b => drawList(panelSection(b, t("Set aside as copies"), info.setAside.length), info.setAside, (r, i) => {
        kit.el(r, "span", "orbit-sync-list-path", i.copy.split("/").pop());
        kit.el(r, "span", "orbit-sync-list-reason", i.path);
      }, { max: info.setAside.length }));
    }
    if (p.layoutSync?.pendingTeam) {
      add("layout", [p.layoutSync.blocked], b => drawNotice(
        b, p.layoutSync.blocked ? t(p.layoutSync.blocked) : t("Team layout updated · applies at the next start"), "",
        { label: t("Apply now"), onClick: this.act(() => p.layoutSync.applyTeamNow()), hook: "apply-layout" },
      ));
    }
    if (p.layoutSync?.pendingTabs) {
      add("tabs", [p.layoutSync.pendingTabs.at], b => drawNotice(
        b, t("Your other device has newer tabs open."), "",
        { label: t("Open those tabs"), onClick: this.act(() => p.layoutSync.applyTabsNow()), hook: "open-tabs" },
      ));
    }
    const cfg = info.config;
    if (cfg && (cfg.problems?.length || cfg.pending?.length)) {
      add("config", [cfg.message, cfg.problems, cfg.pending], b => {
        const s = panelSection(b, t("Team settings")), all = [...(cfg.problems || []), ...(cfg.pending || [])];
        if (cfg.message) meta(s, t(cfg.message));
        drawList(s, all, (r, i) => { r.textContent = typeof i === "string" ? t(i) : t(i?.message || String(i)); }, { max: all.length });
      });
    }
    if (info.state === "blocked" && info.nameClashes?.length) {
      add("clashes", info.nameClashes, b => {
        const s = panelSection(b, t("Two names for one file"), info.nameClashes.length);
        drawList(s, info.nameClashes, (r, i) => { r.textContent = `${i.with} ↔ ${i.path}`; }, { max: info.nameClashes.length });
        meta(s, t("A maintainer removes one of the two names with Git; this device then syncs again by itself."));
      });
    }
    if (info.detail) {
      add("detail", [info.detail], b => {
        const d = kit.el(b, "details", "orbit-sync-panel-detail");
        kit.el(d, "summary", "", t("Last error"));
        kit.el(d, "pre", "orbit-sync-error-text", info.detail.slice(0, 1200));
      });
    }
    add("error", [], b => { (this.errorEl = kit.el(b, "p", "orbit-sync-error")).setAttribute("role", "alert"); });
    add("footer", [Boolean(info.staleLock), Boolean(info.paused || stopped), ["syncing", "busy", "off", "unsupported"].includes(info.state)], b => this.drawFooter(b, info));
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
    if (info.paused) {
      kit.el(facts, "span", "", info.paused.until
        ? t("Paused until {time}", { time: new Date(info.paused.until).toLocaleString(language()) })
        : t("Resumed by hand"));
    }
  }
  drawDeletions(box, held) {
    const s = panelSection(box, t("Deletions waiting for you"), held.count), { count, records } = held;
    meta(s, records
      ? t("{count} files vanished from this device at once, {records} of them shared records of Orbit (comments, decisions, tasks). Nothing was deleted for the team. Restore them, unless a maintainer cleaned up the store on purpose.", { count, records })
      : t("{count} files were deleted on this device at once. They are not deleted for the team until you confirm.", { count }));
    drawList(s, held.paths || [], (r, p) => kit.el(r, "span", "orbit-sync-list-path", p), { max: (held.paths || []).length, total: held.count });
    const a = kit.el(s, "div", "orbit-sync-panel-actions");
    smallBtn(a, t("Restore the files"), this.act(() => this.plugin.deletions("restore")), "restore-deletions", records ? "primary" : "");
    smallBtn(a, t("Confirm deletion"), this.act(() => this.plugin.deletions("confirm")), "confirm-deletions", records ? "danger" : "primary danger");
  }
  drawWaiting(box, waiting) {
    const s = panelSection(box, t("Waiting to merge"), waiting.length);
    meta(s, t("The team changed these notes while you were typing. Your text stays as it is; the team's change goes in, and the note syncs, as soon as you pause typing for a moment."));
    const list = kit.rows(s, { cols: "minmax(0, 1fr) auto auto" });
    for (const i of waiting) {
      const r = kit.row(list);
      kit.cell(r, "mod-title", i.path).setAttribute("title", i.path);
      kit.cell(r, "mod-num", kit.relativeTime(i.since));
      smallBtn(kit.cell(r, "mod-actions"), t("Merge now"), this.act(() => this.plugin.mergeDeferred(i.path)), "merge");
    }
  }
  drawFooter(box, info) {
    const p = this.plugin, f = kit.el(box, "div", "orbit-ui-modal-footer");
    if (info.staleLock) button(f, t("Remove stale lock"), this.act(() => p.engine?.removeStaleLock()), { variant: "danger", hook: "remove-lock" });
    if (info.paused || stoppedHold(info)) button(f, t("Resume"), this.act(() => p.resume()), { hook: "resume" });
    else button(f, t("Pause 1 hour"), this.act(() => p.pause(HOUR)), { variant: "quiet", hook: "pause" });
    kit.el(f, "span", "orbit-ui-spacer");
    button(f, t("Sync now"), this.act(() => p.syncNow()), { variant: "primary", hook: "sync-now" }).disabled =
      ["syncing", "busy", "off", "unsupported"].includes(info.state);
  }
  drawHeld(box, info) {
    const p = this.plugin, members = p.membersList(), held = info.heldAccess || [], err = info.accessError;
    const name = l => `@${p.memberLabel(l, members)}`;
    if (err) {
      const failed = { error: err.error || "Error", file: err.file || "" };
      const msg = err.kind === "read"
        ? (err.kept
          ? t("The edit rules ({file}) could not be read ({error}); the rules read before stay in force, and the next sync reads them again.", failed)
          : t("The edit rules ({file}) could not be read ({error}); nothing is held for them until a sync can read them.", failed))
        : err.kind !== "step"
          ? t("{file} could not be read and was kept beside it; Orbit Sync started a new one.", failed)
          : err.kept
            ? t("The edit rules could not be checked at the last sync ({error}); the changes held before stay held, and the next sync checks again.", failed)
            : t("The edit rules could not be checked at the last sync ({error}); nothing is held for them until the next sync checks again.", failed);
      kit.el(box, "p", "orbit-sync-error", msg);
    }
    if (held.length) {
      meta(box, held.every(i => i.reason === "account")
        ? t("These changes wait until this device knows your account; then the edit rules decide.")
        : t("These changes stay on this device and are not synced. They sync by themselves once an owner gives you the right or the team turns the rules off."));
    }
    const list = kit.rows(box, { cols: "minmax(0, 1fr) auto auto auto auto" });
    list.classList.add("orbit-sync-held");
    const ask = typeof p.plugin("orbit-identity")?.access?.askToEdit === "function";
    for (const i of held) {
      const r = kit.row(list), label = i.from ? `${i.from} → ${i.path}` : i.path, title = kit.cell(r, "mod-title", label);
      title.setAttribute("title", label);
      const notes = [
        i.guess ? t("paired by file name") : "",
        i.orphan ? t("the team deleted or moved this note; your version stays here as a new file") : "",
        i.conflicts ? t("{count} conflicts with the team's version, recorded when it syncs", { count: i.conflicts }) : "",
      ].filter(Boolean);
      if (notes.length) kit.el(title, "div", "orbit-ui-meta", notes.join(" · "));
      const who = i.reason === "account" ? t("account not known yet")
        : i.reason === "merge" ? t("merging the team's change")
          : i.owners.length ? t("{owners} in charge", { owners: i.owners.map(name).join("、") }) : "";
      kit.cell(r, "mod-meta", who);
      const actLabel = t(HELD_ACTION[i.action] || "Changed");
      kit.cell(r, "mod-meta", i.mixed ? t("{action} (held whole)", { action: actLabel }) : actLabel);
      kit.cell(r, "mod-num", kit.relativeTime(i.since));
      const a = kit.cell(r, "mod-actions");
      if (i.reason === "rules" && ask && i.owners.length) smallBtn(a, t("Ask to edit"), this.act(() => p.askToEdit(i.path)), "ask");
      if (i.reason === "merge") continue;
      if (i.action === "delete") smallBtn(a, t("Restore the file"), this.act(() => p.discardHeld(i.path)), "restore");
      else smallBtn(a, t("Discard my change"), () => new DiscardModal(p, i, () => this.render()).open(), "discard", "quiet danger");
    }
    if ((info.heldTotal || 0) > held.length) meta(box, t("and {count} more", { count: info.heldTotal - held.length }));
    if (held.some(i => i.mixed)) {
      meta(box, t("A change marked “held whole” also holds a part that could sync on its own (a vote, a review step, a link update): a change goes out whole or not at all."));
    }
    const all = held.filter(i => i.reason !== "merge");
    if (all.length > 1) {
      smallBtn(kit.el(box, "div", "orbit-sync-panel-actions"), t("Discard all {count}", { count: all.length }), () => new DiscardModal(p, all, () => this.render()).open(), "discard-all", "quiet danger");
    }
    const notes = info.accessNotes || [];
    if (!notes.length) return;
    const box2 = kit.el(box, "div", "orbit-sync-access-notes");
    for (const n of notes.slice(0, 10)) {
      meta(box2, n.kind === "restored"
        ? t("{path}: the team changed this file, so the pull brought it back; your deletion no longer applies.", { path: n.path })
        : n.kind === "orphan"
          ? t("{path}: the team deleted or moved this note; your version stays here as a new file, still held.", { path: n.path })
          : t("{path}: a newer file took its place during a pull; your version was saved in {folder}.", { path: n.path, folder: n.kept || ".git/orbit-sync/kept/" }));
    }
    smallBtn(kit.el(box2, "div", "orbit-sync-panel-actions"), t("Got it"), this.act(() => p.accessRequest({ action: "dismiss" })), "dismiss");
  }
  drawCrossed(box, crossed) {
    meta(box, t("These commits came from devices that do not check the edit rules (older builds, or Git by hand). Nothing was undone; decide yourself what to do."));
    const list = kit.rows(box, { cols: "auto auto minmax(0, 1fr) auto auto" });
    list.classList.add("orbit-sync-crossed");
    for (const i of crossed.slice(0, 20)) {
      const r = kit.row(list);
      kit.cell(r, "mod-meta orbit-sync-sha", i.commit.slice(0, 8));
      kit.cell(r, "mod-meta", `@${i.author}`);
      kit.cell(r, "mod-title", i.path).setAttribute("title", i.path);
      kit.cell(r, "mod-meta", t(HELD_ACTION[i.action] || "Changed"));
      kit.cell(r, "mod-num", kit.relativeTime(i.at));
    }
    if (crossed.length > 20) meta(box, t("and {count} more", { count: crossed.length - 20 }));
    smallBtn(kit.el(box, "div", "orbit-sync-panel-actions"), t("Got it"), this.act(() => this.plugin.accessRequest({ action: "clear" })), "clear");
  }
}

class CleanupModal extends Modal {
  constructor(plugin) { super(plugin.app); Object.assign(this, { plugin, load: null, surface: null }); }
  onOpen() {
    const { createLoadState } = require("../../orbit-core/ui/load-state"), { loadSurface } = require("../../orbit-core/ui/loading");
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-panel");
    const title = t("Clean up Orbit Sync's files on this device");
    kit.el(this.contentEl, "h2", "orbit-sync-panel-title", title);
    this.surface = loadSurface(kit.el(this.contentEl, "div", "orbit-sync-cleanup"), {
      skeleton: { shape: "rows", count: 4 }, label: title,
      render: (c, r) => this.drawResult(c, r), retry: () => this.load?.retry(),
    });
    this.load = createLoadState({ deadlineMs: ACTION_DEADLINE_MS, onChange: s => this.surface?.update(s) });
    void this.load.request(() => this.plugin.cleanup({ dryRun: true }));
  }
  onClose() {
    this.load?.destroy();
    this.surface?.destroy();
    this.load = this.surface = null;
    this.contentEl.replaceChildren();
  }
  drawResult(content, res) {
    content.replaceChildren();
    meta(content, !res.count ? t("Nothing to clean up.")
      : res.dryRun ? t("{count} items, {size}. Notes and synced files are never touched.", { count: res.count, size: bytesText(res.bytes) })
        : t("Removed {count} items, {size}.", { count: res.count, size: bytesText(res.bytes) }));
    drawList(content, res.items, (r, i) => {
      kit.el(r, "span", "orbit-sync-list-path", i.path);
      kit.el(r, "span", "orbit-sync-list-reason", i.error ? t("could not be removed") : bytesText(i.bytes));
    });
    const f = kit.el(content, "div", "orbit-ui-modal-footer");
    kit.el(f, "span", "orbit-ui-spacer");
    if (res.dryRun && res.count) {
      button(f, t("Clean up"), e => void busyAction(e.currentTarget, () => this.load?.request(() => this.plugin.cleanup({ dryRun: false }))), { variant: "primary", hook: "clean-up" });
    } else button(f, t("Close"), () => this.close(), { variant: "quiet", hook: "close" });
  }
}

class SyncSettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); Object.assign(this, { plugin, waiting: new Map(), statusRef: null }); }
  later(field, ms, run) {
    window.clearTimeout(this.waiting.get(field)?.timer);
    this.waiting.set(field, { timer: window.setTimeout(() => { this.waiting.delete(field); run(); }, ms), run });
  }
  flush() {
    const w = [...this.waiting.values()];
    this.waiting.clear();
    for (const i of w) { window.clearTimeout(i.timer); i.run(); }
  }
  unwatch() { if (this.statusRef) this.app.workspace.offref(this.statusRef); this.statusRef = null; }
  hide() { this.flush(); this.unwatch(); }
  display() {
    const c = this.containerEl, p = this.plugin, loc = p.local;
    this.unwatch();
    c.replaceChildren();
    c.classList.add("orbit-sync-settings");
    const save = patch => void p.run(async () => { if (!p.active) return; await p.updateLocal(patch); this.display(); });
    const row = (name, desc) => { const s = new Setting(c).setName(name); return desc ? s.setDesc(desc) : s; };
    const toggleRow = (name, desc, val, fn) => row(name, desc).addToggle(x => x.setValue(val).onChange(fn));
    const textRow = (name, desc, field, ph, val, ms, fn) => row(name, desc).addText(x => {
      x.inputEl.dataset.field = field;
      x.setPlaceholder(ph).setValue(val).onChange(v => this.later(field, ms, () => fn(v.trim())));
    });
    row(t("Git sync")).setHeading();
    toggleRow(
      t("Sync this vault with Git"),
      t("Commits your changes, pulls and pushes every few seconds, and merges edits made at the same time. Turn off to stop all automatic Git work on this device."),
      loc.enabled, v => save({ enabled: v }),
    );
    const st = row(t("Status"), p.statusText(p.statusInfo()));
    button(st.controlEl, t("Details"), () => p.openPanel(), { hook: "details" });
    this.statusRef = this.app.workspace.on("orbit-sync:changed", () => {
      if (st.descEl?.isConnected !== false) st.setDesc(p.statusText(p.statusInfo()));
    });
    row(t("Check for changes every (seconds)"), t("Your own edits sync three seconds after you stop typing, whatever this says.")).addSlider(s => {
      s.sliderEl.dataset.field = "fetch-seconds";
      s.setLimits(5, 120, 5).setValue(loc.fetchSeconds).setDynamicTooltip().onChange(v => this.later("fetchSeconds", 400, () => save({ fetchSeconds: v })));
    });
    textRow(t("Git program"), t("Leave empty to use git from the system path. On Windows, Git for Windows is found automatically."), "git-binary", "git", loc.gitBinary, 800, gitBinary => save({ gitBinary }));
    textRow(
      t("Synced branch"),
      t("Orbit Sync syncs only this branch on this device and stops while another branch is checked out. Set at the first sync; empty means the branch checked out then."),
      "branch", "collab", loc.branch || "", 800, branch => save({ branch, upstream: "" }),
    );
    toggleRow(
      t("Let Obsidian Git sync this device"),
      t("Off: Orbit Sync turns Obsidian Git's automatic commit, pull and push off on this device and keeps its views. On: Obsidian Git's previous timers come back and Orbit Sync stops."),
      loc.letObsidianGit, v => save({ letObsidianGit: v }),
    );
    const team = p.api?.teamSettings?.(p.manifest?.id || "orbit-sync") || { managed: false, editable: false };
    row(
      t("Ask GitHub before each check"),
      t("Team setting, off unless the maintainers turn it on. Orbit Projects asks GitHub whether the branch moved, and Orbit Sync fetches only when it did. Needs Orbit Projects connected to GitHub."),
    ).addToggle(x => {
      x.toggleEl.dataset.field = "remote-head-probe";
      x.setValue(p.team.remoteHeadProbe).setDisabled(!(team.managed && team.editable)).onChange(v => void p.run(() => p.updateTeam({ remoteHeadProbe: v })));
    });
    try { p.configSync?.renderSettings?.(c); }
    catch (e) { kit.el(c, "p", "orbit-sync-error", t(e?.message || "Team settings are unavailable.")); }
  }
}

module.exports = class OrbitSyncPlugin extends Plugin {
  get store() { return (this._store ||= new (require("./conflicts").ConflictStore)(this)); }
  set store(v) { this._store = v; }
  get tracker() { return (this._tracker ||= new (require("./presence").EditingTracker)()); }
  set tracker(v) { this._tracker = v; }
  get presence() { return (this._presence ||= new (require("./presence").PresenceBoard)()); }
  set presence(v) { this._presence = v; }

  async onload() {
    Object.assign(this, {
      active: true, lastError: "", unloading: new AbortController(), local: { ...DEFAULTS }, team: { ...TEAM_DEFAULTS },
      probe: freshProbe(), lastInput: Date.now(), lastTyping: 0, lastTickAt: Date.now(),
      scheduler: startupScheduler(this.app), log: createLogger(this.app, { plugin: "orbit-sync", build: this.manifest?.version || "" }),
      storeReady: null, _store: null, _tracker: null, _presence: null, configSync: null,
    });
    this.engineMade = new Promise(resolve => { this.noteEngine = resolve; });
    configureI18n(languageResolver(this.app, { preferredBy: "orbit-identity" }));
    this.followStore();
    this.layoutSync = new LayoutSync(this);
    this.layoutSync.preload({ storeReady: () => this.storeLayoutReady() });
    this.statusEl = this.addStatusBarItem();
    this.statusEl.classList.add("orbit-sync-status", "mod-clickable");
    this.statusEl.setAttribute("role", "button");
    this.statusEl.setAttribute("tabindex", "0");
    this.statusEl.setAttribute("data-tooltip-position", "top");
    const span = (cls, tx = "") => { const s = this.statusEl.ownerDocument.createElement("span"); s.className = cls; if (tx) s.textContent = tx; this.statusEl.appendChild(s); return s; };
    this.statusIcon = span("orbit-sync-status-icon");
    this.statusIcon.setAttribute("aria-hidden", "true");
    this.statusLabel = span("orbit-sync-status-text");
    this.presenceEl = span("orbit-sync-status-presence");
    this.presenceEl.hidden = true;
    this.registerEditing();
    this.registerDomEvent(this.statusEl, "click", () => this.openPanel());
    this.registerDomEvent(this.statusEl, "keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.openPanel(); } });
    this.addSettingTab(new SyncSettings(this.app, this));
    for (const [id, name, callback] of [
      ["sync-now", t("Sync now"), () => void this.run(() => this.syncNow())],
      ["pause-sync", t("Pause sync"), () => void this.run(() => this.pause(0))],
      ["resume-sync", t("Resume sync"), () => void this.run(() => this.resume())],
      ["open-status", t("Show sync status"), () => this.openPanel()],
      ["clean-up", t("Clean up Orbit Sync's files on this device"), () => new CleanupModal(this).open()],
      ["apply-team-layout", t("Apply team layout"), () => {
        void this.layoutSync.applyTeamNow().then(() => new Notice(t("Team layout applied.")), e => new Notice(t(e?.message || "Sync failed"), 8000));
      }],
    ]) this.addCommand({ id, name, callback });
    this.api = Object.freeze({
      version: 1,
      status: () => this.statusInfo(),
      syncNow: () => this.syncNow(),
      pause: ms => this.pause(ms),
      resume: () => this.resume(),
      hold: (reason, opts) => this.hold(reason, opts),
      releaseHold: id => this.releaseHold(id),
      conflicts: () => (this._store ? this._store.list().map(r => this._store.summary(r)) : []),
      openConflict: id => this.openConflict(id),
      resolveConflict: (id, c) => this.resolveConflict(id, c),
      request: i => this.request(i),
      presence: p => (this._presence ? this._presence.list(String(p || ""), Date.now()) : []),
      renderConflict: (c, id, opts = {}) => { const r = this._store?.get(id); return r && c ? this.renderConflictInto(c, r, opts) : null; },
      teamSettings: id => (this.configSync?.teamSettings ? this.configSync.teamSettings(String(id || "")) : { managed: false, editable: true, maintainers: [], local: [] }),
      readTeamFile: async name => {
        if (!this.configSync) throw require("../../orbit-collab-core/team-file").teamFileUnavailable();
        return this.configSync.readTeamFile(name);
      },
      delivery: p => this.delivery(p),
    });
    const touch = f => {
      if (typeof f?.path === "string" && inConflicts(f.path)) this.queueConflicts();
      this.engine?.touch(typeof f?.path === "string" ? f.path : "");
    };
    for (const n of ["modify", "create", "delete"]) this.registerEvent(this.app.vault.on(n, touch));
    this.registerEvent(this.app.vault.on("rename", (f, old) => { if (inConflicts(old)) this.queueConflicts(); touch(f); }));
    this.registerEvent(this.app.vault.on("raw", p => {
      if (typeof p === "string" && !quietRaw(p, this.app.vault.configDir || ".obsidian")) this.engine?.markDirty(p);
    }));
    this.registerDomEvent(window, "focus", () => this.syncOnReturn());
    this.registerDomEvent(window, "online", () => this.syncFor("online"));
    this.registerDomEvent(document, "visibilitychange", () => { if (document.visibilityState === "visible") { this.syncOnReturn(); this.renderPresence(); } });
    const onInput = e => this.noteInput(e);
    for (const n of new Set([...ACTIVITY_EVENTS, ...TYPING_EVENTS])) this.registerDomEvent(document, n, onInput, { capture: true, passive: true });
    this.registerInterval(window.setInterval(() => this.tick(), 20000));
    this.render();
    const local = await this.readLocal();
    if (!this.active) return;
    this.local = { ...DEFAULTS, ...local };
    this.render();
    void this.scheduler.schedule(() => this.run(() => this.boot()), { priority: "background", label: "sync:boot", signal: this.unloading.signal }).catch(() => null);
  }
  onunload() {
    this.unloading?.abort();
    try { this.scheduler?.reset?.(FIRST_CYCLE_MILESTONE); } catch (e) { this.reportFailure("sync.milestone-reset-failed", e); }
    this.active = false;
    clearTimeout(this.conflictTimer);
    window.clearInterval(this.sessionTimer);
    this.sessionTimer = null;
    globalThis.document?.body?.classList?.remove?.("orbit-sync-active");
    this.engine?.stop();
    void this.log?.dispose?.().catch(() => {});
    try { this.configSync?.stop(); } catch {}
    this.api = undefined;
    try { this.layoutSync?.stop(); } catch {}
    for (const v of this.markdownViews()) v.containerEl?.querySelector?.(".orbit-sync-presence")?.remove();
    const app = this.app, id = this.manifest.id, dir = this.manifest.dir, plugin = this;
    const saved = this.local?.obsidianGit ? { ...this.local.obsidianGit } : null, config = this.configSync;
    if ((config || saved) && !globalThis[RELOADING]) {
      queueMicrotask(() => {
        if (globalThis[RELOADING] || app.plugins?.plugins?.[id] || (!plugin._userDisabled && app.plugins?.enabledPlugins?.has(id))) return;
        if (config) {
          void Promise.resolve(config.lendHeld?.()).catch(() => {});
          void Promise.resolve(config.suspendAppearance?.()).catch(() => {});
          void Promise.resolve(config.removeHook?.()).catch(() => {});
        }
        if (saved) {
          void (async () => {
            const { restoreValues, fileStore } = require("./config-apply");
            await restoreValues(app, saved);
            if (await app.vault.adapter.exists(`${dir}/manifest.json`)) {
              const store = fileStore(app), loc = await store.read();
              loc.obsidianGit = null;
              await store.write(loc);
            }
          })().catch(e => console.error("Orbit Sync: restoring Obsidian Git", e));
        }
      });
    }
    try { require("../../orbit-core/ui/floating").closeOverlays(this); } catch (e) { this.reportFailure("sync.overlays-close-failed", e); }
    require("../../orbit-core/ui/kit-styles-runtime").releaseKitStyles(this);
  }

  localPath() { return `${this.manifest.dir}/device.json`; }
  async readLocal() { try { return JSON.parse(await this.app.vault.adapter.read(this.localPath())); } catch { return {}; } }
  async writeLocal() { await this.app.vault.adapter.write(this.localPath(), `${JSON.stringify(this.local, null, 2)}\n`); }
  async updateLocal(patch) {
    const before = { ...this.local };
    Object.assign(this.local, patch);
    await this.writeLocal();
    if ((patch.letObsidianGit === true && !before.letObsidianGit) || (patch.enabled === false && before.enabled)) {
      await this.stopEngine();
      await this.releaseObsidianGit();
    } else if ("gitBinary" in patch || "fetchSeconds" in patch || "branch" in patch || patch.enabled === true || patch.letObsidianGit === false) {
      await this.stopEngine();
      await this.boot();
    }
    this.render();
  }
  plugin(id) { return this.app.plugins?.plugins?.[id] || null; }
  conflictFolder() { return spellAs(place("conflicts"), rootNames(this.app)); }
  conflictFolders() { const n = rootNames(this.app); return CONFLICT_FOLDERS().map(f => spellAs(f, n)); }
  identity() { const api = this.plugin("orbit-identity")?.api; return api?.version === 1 ? api : null; }
  membersList() { return this.identity()?.getMembers?.() || []; }
  memberLabel(login, members = this.membersList()) { return members.find(m => m.id === login)?.label || login; }
  selfLogin() { return this.identity()?.getActor?.() || this.configSync?.login || ""; }
  async run(fn) { try { return await fn(); } catch (e) { this.lastError = e?.message || String(e); this.render(); return undefined; } }
  followStore() {
    watchLayout(this, async () => { this.queueConflicts(0); await require("../../orbit-collab-core/account-state").reloadAccountStates(); });
  }
  storeLayoutReady() {
    return (this.storeReady ||= Promise.resolve().then(() => { setLayout(layoutOf(this.app)); return this.layoutCheck?.(); }).then(() => currentLayout(), () => currentLayout()));
  }
  ensureConfig() {
    if (!this.configSync && !this.configFailed) {
      try { this.configSync = new (require("./config-sync").ConfigSync)(this); }
      catch (e) { this.configFailed = true; this.lastError = e?.message || String(e); }
    }
    return this.configSync;
  }
  firstCycleSettled() { try { this.scheduler?.signal?.(FIRST_CYCLE_MILESTONE); } catch (e) { this.reportFailure("sync.milestone-failed", e); } }
  reportFailure(ev, err, data = {}) { try { this.log?.warn?.(ev, { ...data, error: String(err?.message || err || "Error") }); } catch {} }
  reportInfo(ev, data = {}) { try { this.log?.info?.(ev, data); } catch {} }

  async boot() {
    if (!this.active) return;
    const [team] = await Promise.all([this.readTeamSettings(), this.storeLayoutReady()]);
    if (!this.active) return;
    this.team = team;
    void this.store.load().then(() => this.render(), e => this.reportFailure("sync.conflicts-load-failed", e));
    this.ensureConfig();
    const root = this.app.vault.adapter?.getBasePath?.();
    if (!Platform.isDesktopApp || !root) {
      this.engine = null;
      this.noteEngine?.();
      this.render();
      this.firstCycleSettled();
      void this.startConfig();
      return;
    }
    const git = await this.findGit(root);
    if (!this.active) return;
    const engine = (this.engine = this.createEngine(root, git.binary));
    this.noteEngine?.();
    if (git.version) engine.gitVersion = git.version;
    await this.configSync?.ensureState?.();
    if (!this.active || this.engine !== engine) return;
    if (await this.configSync?.finishOwnUpdate?.()) return;
    if (!this.active || this.engine !== engine) return;
    void this.startConfig();
    if (!this.local.enabled || this.local.letObsidianGit) {
      this.render();
      this.firstCycleSettled();
      return;
    }
    let checked = null;
    try { checked = await engine.checkGit(); } catch {}
    if (!this.active || this.engine !== engine) return;
    if (checked && !checked.supported) {
      engine.set({ state: "unsupported", message: "Update Git to 2.38 or newer to use Orbit Sync", detail: `git ${checked.version}` });
      this.firstCycleSettled();
      await this.releaseObsidianGit();
      return;
    }
    this.firstCycle = Promise.resolve(engine.start())
      .catch(e => { this.lastError = e?.message || String(e); this.render(); })
      .finally(() => { if (this.engine === engine) this.firstCycleSettled(); });
  }
  async startConfig() {
    if (!this.configSync || this.configStarted) return;
    this.configStarted = true;
    try { this.layoutSync?.start(); } catch (e) { this.reportFailure("sync.layout-start-failed", e); }
    try { await this.configSync.start(); } catch (e) { this.lastError = e?.message || String(e); this.render(); }
  }
  async stopEngine() {
    if (!this.engine) return;
    this.engine.stop();
    this.markActive();
    try { await this.engine.running; } catch {}
  }
  async findGit(root) {
    const { execFile } = require("node:child_process"), { trustedGit } = require("./config-policy");
    const custom = trustedGit(this.local.gitBinary, this.app) ? this.local.gitBinary : "";
    const cands = [
      custom, "git",
      ...(Platform.isWin
        ? ["C:\\Program Files\\Git\\cmd\\git.exe", "C:\\Program Files (x86)\\Git\\cmd\\git.exe"]
        : ["/opt/homebrew/bin/git", "/usr/local/bin/git", XCRUN_GIT_SHIM]),
    ].filter(Boolean);
    const ask = (bin, args) => new Promise(r => {
      try { execFile(bin, args, { cwd: root, timeout: 10000, windowsHide: true }, (e, out) => r(e ? null : String(out || "").trim())); }
      catch { r(null); }
    });
    for (const bin of cands) {
      const ans = await ask(bin, ["--version"]);
      if (ans === null) continue;
      const version = ans.replace(/^git version\s*/, "");
      return { binary: await this.withoutGitShim(bin, version, ask), version };
    }
    return { binary: cands[0] || "git", version: "" };
  }
  async withoutGitShim(binary, version, ask, gitOnPath = pathGit) {
    if (!Platform.isMacOS || (binary !== XCRUN_GIT_SHIM && (binary !== "git" || (await gitOnPath()) !== XCRUN_GIT_SHIM))) return binary;
    const real = await ask(XCRUN, ["--find", "git"]);
    if (typeof real !== "string" || !real.startsWith("/") || real === XCRUN_GIT_SHIM) return binary;
    const ans = await ask(real, ["--version"]);
    return typeof ans === "string" && ans.replace(/^git version\s*/, "") === version ? real : binary;
  }
  createEngine(root, binary) {
    const { execFile } = require("node:child_process"), fs = require("node:fs").promises;
    const { SyncEngine } = require("./engine"), { createGit } = require("./git");
    const { trailerBlock } = require("../../orbit-collab-core/editing");
    let engine = null;
    const git = createGit({ execFile: (...a) => { engine?.countGit(); return execFile(...a); }, cwd: root, binary, env: process.env });
    const cfg = (m, fb) => (...a) => this.configSync?.[m]?.(...a) || fb;
    return (engine = new SyncEngine({
      git, fs, root,
      settings: {
        fetchMs: Math.max(5, Number(this.local.fetchSeconds) || 10) * 1000,
        configDir: this.app.vault.configDir || ".obsidian",
        conflictFolder: () => place("conflicts"),
        branch: this.local.branch || "", upstream: this.local.upstream || "", log: this.log,
      },
      hooks: {
        active: () => document.visibilityState === "visible" && document.hasFocus() && Date.now() - (this.lastInput || 0) < ACTIVE_MS,
        protection: cfg("protection", null),
        onProtected: r => this.onProtected(r),
        privateFolder: cfg("privateFolder", ""),
        openPaths: () => this.openPaths(),
        onPrivateSorted: r => this.onPrivateSorted(r),
        onStatus: s => { this.render(); this.claim(s); },
        saveEditors: () => this.saveEditors(),
        editors: list => this.editorSession(list),
        onDeletionsHeld: ({ count, records }) => new Notice(records
          ? t("{count} files vanished from this device at once, {records} of them shared records of Orbit (comments, decisions, tasks). Nothing was deleted for the team. Restore them in the sync status.", { count, records })
          : t("{count} files were deleted on this device at once. They are not deleted for the team until you confirm in the sync status.", { count }), 15000),
        access: cfg("access", null),
        accessFallback: cfg("accessFallback", null),
        accessAudit: cfg("accessAudit", null),
        onAccessHeld: r => this.onAccessHeld(r),
        accessContext: () => this.accessContext(),
        moves: async () => { const moves = this.identity()?.moves; try { await moves?.current?.(); } catch {} return moves; },
        pageRefused: (p, action) => ["document", "loading"].includes(this.identity()?.access?.can?.(action, p)?.reason),
        verifyObsidian: i => this.configSync?.verifyPulledObsidian?.(i.changed, i.before),
        pulling: d => this.announcePulling(d),
        pulled: d => this.announcePulled(d),
        afterIntegrate: i => this.afterIntegrate(i),
        pushed: d => this.announcePushed(d),
        remoteHead: i => this.remoteHead(i),
        teamActive: () => (this._presence ? this._presence.size(Date.now()) > 0 : false),
        filterCommit: (ps, opts) => (this.configSync?.filterCommit ? this.configSync.filterCommit(ps, opts) : { stage: ps, revert: [] }),
        signingRequired: cfg("signingRequired", false),
        signedOnly: cfg("signedOnly", false),
        signersFile: cfg("signersFile", false),
        afterRevert: ps => this.configSync?.afterRevert?.(ps),
        keepsLocal: cfg("keepsLocal", false),
        settleConfig: cfg("settleConfig", null),
        members: () => this.membersList(),
        devices: () => [this.identity()?.deviceId?.(), this.plugin("orbit-split-explorer")?.deviceId].filter(i => typeof i === "string" && i),
        onConflicts: () => this.queueConflicts(0),
        commitTrailer: s => trailerBlock(this._tracker ? this._tracker.sessionsFor(s, Date.now()) : []),
        afterCommit: (s, d) => { this._tracker?.committed(s); this.announceCommit(s, d); void this.configSync?.afterCommit?.(s, d)?.catch?.(() => {}); },
        hot: () => (this._presence ? this._presence.hot(this.app.workspace.getActiveFile?.()?.path || "", Date.now()) : false),
      },
    }));
  }
  openPaths() {
    const out = new Set(), add = p => { if (typeof p === "string" && p) out.add(p); };
    try { this.app.workspace.iterateAllLeaves(l => { add(l?.view?.file?.path); try { add(l?.getViewState?.()?.state?.file); } catch {} }); } catch {}
    add(this.app.workspace.getActiveFile?.()?.path);
    return [...out];
  }
  async accessContext() {
    const api = this.identity();
    let memberRoot = "", members = [], rev = "";
    try { memberRoot = (await this.configSync?.memberRoot?.()) || ""; } catch {}
    try { members = this.membersList().map(m => ({ id: m.id, label: m.label })); rev = String(api?.journalRevision?.() || ""); } catch {}
    const decisionOf = id => {
      if (!api || typeof id !== "string") return null;
      try {
        if (api.isCold?.("decision", id)) return null;
        const r = api.get("decision", id);
        if (r) {
          return {
            exists: true, deleted: false, archived: Boolean(r.archived),
            owner: String(r.values?.owner || ""), rationale: String(r.values?.rationale || ""),
            options: Array.isArray(r.values?.options) ? r.values.options.map(o => String(o?.id || "")) : [],
          };
        }
        const h = api.hidden?.("decision", id);
        return h ? { exists: true, deleted: true, owner: "", deletedBy: String(h.actor || "") } : { exists: false };
      } catch { return null; }
    };
    const requesterOf = info => {
      try {
        const d = api && info?.decisionId ? api.get("decision", info.decisionId) : null;
        return d ? require("../../orbit-collab-core/review-state").reviewRequester(info, d, api.get("ballot", `${d.id}--${d.values?.owner}`)) : "";
      } catch { return ""; }
    };
    return { memberRoot, members, decisionOf, requesterOf, key: `${memberRoot}\0${rev}\0${members.map(m => `${m.id}:${m.label}`).join(",")}` };
  }
  onAccessHeld(r) {
    if (Date.now() - (this.accessNoticeAt || 0) >= 60000) {
      this.accessNoticeAt = Date.now();
      new Notice(t("{count} of your changes are not synced: you have no permission to change them there. See the sync status.", { count: r.count }), 12000);
    }
    this.render();
  }
  noteRename(file, old) {
    if (!this.engine || typeof old !== "string" || typeof file?.path !== "string") return;
    const pairs = [];
    const walk = dir => {
      for (const c of dir.children || []) {
        if (pairs.length >= 5000) return;
        if (Array.isArray(c.children)) walk(c);
        else pairs.push([`${old}${c.path.slice(file.path.length)}`, c.path]);
      }
    };
    if (Array.isArray(file.children)) walk(file);
    else pairs.push([old, file.path]);
    this.engine.noteRenames(pairs);
  }
  onPrivateSorted(r) {
    if (r.moved) new Notice(t("Moved {count} files that Git ignores into {folder}; they keep their paths there.", { count: r.moved, folder: `${r.folder}/` }), 12000);
    else if (r.removed) new Notice(t("Removed {count} folders that only system files kept.", { count: r.removed }), 8000);
    if (r.secrets && !this.secretsNoticed) {
      this.secretsNoticed = true;
      new Notice(t("{count} credential files (.env, keys) that Git ignores stay where they are; move them out of the vault.", { count: r.secrets }), 15000);
    }
  }
  onProtected(r) {
    const m = this.configSync?.maintainersLabel?.() || t("the maintainers");
    if (r.restored.length || r.moved.length) {
      new Notice(t("These files are managed by the maintainers; your changes were saved to {folder}. To change them, contact {maintainers}.", { folder: `${r.folder}/`, maintainers: m }), 15000);
    }
    if (r.topLevel.length) {
      const paths = [...new Set(r.topLevel.map(p => p.split("/")[0]))].slice(0, 5).join(", ");
      new Notice(t("New top-level files and folders are not synced ({paths}). Only the maintainers add them; contact {maintainers}.", { paths, maintainers: m }), 15000);
    }
    this.render();
  }

  markdownViews() { return this.app.workspace.getLeavesOfType("markdown").map(l => l.view).filter(v => v instanceof MarkdownView && v.file && v.editor); }
  async saveEditors() { for (const v of this.markdownViews()) { try { await v.save(); } catch {} } }
  async editorSession(list) {
    const views = this.markdownViews();
    if (!views.length) return null;
    const changing = new Set(await list()), open = new Map();
    for (const v of views) if (changing.has(v.file.path)) open.set(v.file.path, [...(open.get(v.file.path) || []), v]);
    if (!open.size) return null;
    const saves = new Map([...open.keys()].map(p => [p, []])), state = new Map(), wrapped = [], heldReloaded = new WeakSet();
    let reloadHeld = false;
    for (const [p, items] of open) {
      for (const view of items) {
        const start = typeof view.lastSavedData === "string" ? view.lastSavedData : null, entry = { start, seen: start, reload: null };
        state.set(view, entry);
        const orig = view.setViewData;
        if (typeof orig !== "function") continue;
        const own = Object.prototype.hasOwnProperty.call(view, "setViewData");
        const wrapper = function (...args) {
          const sourceMode = typeof view.getMode !== "function" || view.getMode() === "source";
          const mirrored = (open.get(p) || []).some(o => o !== view && !heldReloaded.has(o) && (typeof o.getMode !== "function" || o.getMode() === "source") && o.getViewData?.() === args[0]);
          if (reloadHeld && view.editor?.cm && sourceMode && !mirrored) return;
          if (reloadHeld && !sourceMode) heldReloaded.add(view);
          try {
            const text = typeof view.lastSavedData === "string" ? view.lastSavedData : null;
            entry.reload = { at: saves.get(p).length, base: text };
            entry.seen = text;
          } catch {}
          return orig.apply(this, args);
        };
        try { view.setViewData = wrapper; wrapped.push({ view, own, orig, wrapper }); } catch {}
      }
    }
    const ref = this.app.vault.on("modify", file => {
      const texts = saves.get(file?.path);
      if (!texts) return;
      for (const v of open.get(file.path)) {
        const e = state.get(v), text = typeof v.lastSavedData === "string" ? v.lastSavedData : null;
        if (text !== null && text !== e.seen) {
          e.seen = text;
          if (texts.at(-1) !== text && texts.length < 20) texts.push(text);
        }
      }
    });
    const liveViews = p => {
      const vs = (open.get(p) || []).filter(v => v.file?.path === p && v.editor && v.containerEl?.isConnected);
      const act = this.app.workspace?.activeLeaf?.view;
      return act && vs.includes(act) && vs[0] !== act ? [act, ...vs.filter(v => v !== act)] : vs;
    };
    return {
      paths: [...open.keys()],
      holdReload: on => { reloadHeld = Boolean(on); },
      composing: () => [...open].filter(([p, items]) => items.some(v => v.file?.path === p && v.containerEl?.isConnected && composingIn(v))).map(([p]) => p),
      read: async p => {
        const v = liveViews(p)[0], texts = saves.get(p) || [];
        if (!v) return { text: null, seen: [...texts] };
        const e = state.get(v), saved = typeof v.lastSavedData === "string" ? v.lastSavedData : null;
        if (saved !== null && saved !== e.seen && !texts.includes(saved)) return { text: v.getViewData(), seen: [...texts], base: saved };
        return { text: v.getViewData(), seen: e.reload ? texts.slice(0, e.reload.at) : [], base: e.reload ? e.reload.base : e.start };
      },
      write: async (p, text, from = null) => {
        const vs = liveViews(p);
        if (vs.length) return this.writeThroughEditor(vs[0], text, from, vs);
        const file = this.app.vault.getAbstractFileByPath(p);
        if (!file || file.children) return false;
        const raw = await this.app.vault.adapter?.read?.(p).catch(() => null);
        await this.app.vault.modify(file, restoreEncoding(text, raw));
        return true;
      },
      redirect: async (fromPath, toPath, text) => {
        const target = this.app.vault.getAbstractFileByPath(toPath);
        if (!target || target.children) return false;
        let moved = false;
        for (const v of (open.get(fromPath) || []).filter(x => x.containerEl?.isConnected)) {
          let leaf = null;
          try { this.app.workspace.iterateAllLeaves(i => { if (i?.view === v) leaf = i; }); } catch {}
          if (leaf && typeof leaf.openFile === "function") {
            await leaf.openFile(target, { active: false });
            const lv = leaf.view;
            if (lv && lv.getViewData?.() !== text) {
              if (lv.editor?.cm && (typeof lv.getMode !== "function" || lv.getMode() === "source")) await this.writeThroughEditor(lv, text);
              else if (typeof lv.setViewData === "function") lv.setViewData(text, false);
            }
            moved = true;
          }
        }
        return moved;
      },
      close: () => {
        reloadHeld = false;
        this.app.vault.offref(ref);
        for (const i of wrapped) {
          try {
            if (i.view.setViewData === i.wrapper) {
              if (i.own) i.view.setViewData = i.orig;
              else delete i.view.setViewData;
            }
          } catch {}
        }
      },
    };
  }
  async writeThroughEditor(view, text, from = null, views = [view]) {
    if (views.some(composingIn)) return "changed";
    const editing = typeof view.getMode !== "function" || view.getMode() === "source", editor = view.editor;
    const current = editing ? editor.getValue() : view.getViewData();
    if (from !== null && (lf(current) !== from || views.some(i => i !== view && lf(i.getViewData()) !== from))) return "changed";
    let diskRaw = null;
    try { diskRaw = await this.app.vault.adapter.read(view.file.path); } catch {}
    if (views.some(composingIn)) return "changed";
    const fresh = editing ? editor.getValue() : view.getViewData();
    if (fresh !== current || (from !== null && views.some(i => i !== view && lf(i.getViewData()) !== from))) return "changed";
    const encoded = restoreEncoding(text, diskRaw);
    if (current !== text && !editing) view.setViewData(encoded, false);
    else if (current !== text) {
      const changes = minimalChanges(current, text), cm = editor.cm;
      if (cm && typeof cm.dispatch === "function") {
        const Tr = hostTransaction(cm);
        cm.dispatch({
          changes: changes.length === 1 ? changes[0] : changes,
          userEvent: "orbit-sync.merge",
          ...(Tr?.addToHistory?.of ? { annotations: [Tr.addToHistory.of(false)] } : {}),
        });
      } else {
        for (let i = changes.length - 1; i >= 0; i--) {
          editor.replaceRange(changes[i].insert, editor.offsetToPos(changes[i].from), editor.offsetToPos(changes[i].to));
        }
      }
    }
    if (diskRaw !== null && lf(diskRaw) === lf(text)) {
      if (typeof view.lastSavedData === "string" || "lastSavedData" in view) view.lastSavedData = diskRaw;
      return true;
    }
    await view.save();
    try {
      const afterDisk = await this.app.vault.adapter.read(view.file.path), now = view.getViewData();
      if (lf(afterDisk) !== lf(now) && view.lastSavedData === now) { view.lastSavedData = lf(afterDisk); await view.save(); }
      if (typeof diskRaw === "string" && (/\r\n/.test(diskRaw) || diskRaw.startsWith("\uFEFF")) && typeof this.app.vault.adapter.write === "function") {
        const curDisk = await this.app.vault.adapter.read(view.file.path), fixed = restoreEncoding(lf(curDisk), diskRaw);
        if (fixed !== curDisk) {
          await this.app.vault.adapter.write(view.file.path, fixed);
          if (typeof view.lastSavedData === "string" || "lastSavedData" in view) view.lastSavedData = fixed;
        }
      }
    } catch {}
    return true;
  }

  async afterIntegrate({ changed, before, git } = {}) {
    await this.readPresence(git, before).catch(e => this.reportFailure("sync.presence-read-failed", e));
    try { await this.configSync?.afterIntegrate?.(changed, before); }
    catch (e) { this.lastError = e?.message || String(e); this.render(); }
    if (Array.isArray(changed) && changed.some(p => ACCOUNT_TABS_PATH.test(String(p)))) void this.layoutSync?.refreshTabs?.();
  }
  announce(name, d) { try { this.app.workspace.trigger(name, d); } catch (e) { this.reportFailure("sync.event-failed", e, { event: name }); } }
  publish(kind, d) { try { require("../../orbit-core/runtime/change-bus").changeBus(this.app).publish(kind, d); } catch (e) { this.reportFailure("sync.publish-failed", e, { kind }); } }
  announcePulling(d = {}) { this.announce("orbit-sync:pulling", { before: d.before || "", target: d.target || "", ...listsOf(d) }); }
  announcePulled(d = {}) {
    const lists = listsOf(d), before = typeof d.before === "string" ? d.before : "", after = typeof d.after === "string" ? d.after : "";
    this.announce("orbit-sync:pulled", { changed: pathList(d.changed) || [], before, after, ...lists, at: Number.isFinite(d.at) ? d.at : Date.now() });
    if (d.failed !== true && after && after !== before) this.publish("git.head", { before, after, ...lists, own: false });
  }
  announceCommit(staged, d = {}) {
    const lists = listsOf(d), known = Object.values(lists).every(Array.isArray);
    const paths = known ? [...new Set([...lists.added, ...lists.modified, ...lists.deleted])] : pathList(staged) || [];
    if (!paths.length) return;
    this.publish("sync.delivery", { paths, state: "committed" });
    if (known && typeof d?.after === "string" && d.after) this.publish("git.head", { before: d.before || "", after: d.after, ...lists, own: true });
  }
  announcePushed(d = {}) {
    const paths = pathList(d.paths) || [];
    this.announce("orbit-sync:pushed", { paths, at: Date.now() });
    if (paths.length) this.publish("sync.delivery", { paths, state: "pushed" });
  }
  delivery(p) {
    try { const s = this.engine?.delivery?.(String(p || "")) || ""; return DELIVERY_STATES.has(s) ? s : "local"; }
    catch { return "local"; }
  }
  async readPresence(git, before) {
    if (!git || !before) return;
    const { parseLog, LOG_ARGS } = require("./presence"), { loginOf } = require("./git");
    const text = await git.text([...LOG_ARGS, `${before}..HEAD`], { ok: [0, 128] }), members = this.membersList();
    const changed = this.presence.ingest(parseLog(text), {
      login: c => loginOf(c.email, c.name, members),
      self: this.selfLogin(),
      now: Date.now(),
      own: this._tracker ? this._tracker.ownSessions() : new Set(),
    });
    if (changed) this.renderPresence();
  }

  sectionAt(file, line, editor = null) {
    let section = "";
    if (typeof editor?.getLine === "function" && typeof editor.lineCount === "function") {
      const { parseFenceOpen, isFenceClose } = require("../../orbit-core/markdown/fences");
      const last = Math.min(line, editor.lineCount() - 1);
      let from = 0, fence = null;
      if (String(editor.getLine(0) ?? "").replace(/^\uFEFF/, "") === "---") {
        for (let n = 1; n < editor.lineCount(); n++) if (editor.getLine(n) === "---") { from = n + 1; break; }
        if (!from || last < from) return "";
      }
      for (let n = from; n <= last; n++) {
        const text = String(editor.getLine(n) ?? "");
        if (!fence) { const open = parseFenceOpen(text); if (open) { fence = open; continue; } }
        else { if (isFenceClose(text, fence)) fence = null; continue; }
        const h = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(text);
        if (h) section = h[1].trim();
      }
      return section;
    }
    for (const h of this.app.metadataCache.getFileCache(file)?.headings || []) {
      if (h.position.start.line <= line) section = h.heading;
      else break;
    }
    return section;
  }
  noteInput(e) {
    const now = Date.now();
    if (TYPING_EVENTS.has(e?.type)) this.lastTyping = now;
    if (!ACTIVITY_EVENTS.has(e?.type)) return;
    const idle = now - (this.lastInput || 0) > ACTIVE_MS;
    this.lastInput = now;
    if (idle) this.engine?.wake("input");
  }
  sectionUnderCursor(file, editor, now) {
    const line = editor.getCursor().line, lineCount = typeof editor.lineCount === "function" ? editor.lineCount() : -1, seen = this.sectionSeen;
    const text = typeof editor.getLine === "function" ? String(editor.getLine(line) ?? "") : "";
    const sameSpot = seen?.path === file.path && seen.line === line && seen.lineCount === lineCount && now - seen.at < 10000 && !SECTION_MARK.test(text);
    if (sameSpot || (seen?.path === file.path && now - seen.at < 500)) return seen.section;
    const section = this.sectionAt(file, line, editor);
    this.sectionSeen = { path: file.path, line, lineCount, section, at: now };
    return section;
  }
  noteEdit(editor, file) {
    if (!file?.path || typeof editor?.getCursor !== "function" || Date.now() - this.lastTyping > 1500) return;
    const now = Date.now();
    try { this.tracker.edit(file.path, this.sectionUnderCursor(file, editor, now), now); }
    catch (e) { this.reportFailure("sync.session-failed", e); return; }
    if (!this.sessionTimer && this.active) this.sessionTimer = window.setInterval(() => this.checkSessions(), 1500);
  }
  registerEditing() {
    this.registerEvent(this.app.workspace.on("editor-change", (e, info) => this.noteEdit(e, info?.file)));
    this.registerEvent(this.app.workspace.on("layout-change", () => {
      this._tracker?.keepOpen(new Set(this.markdownViews().map(v => v.file.path)), Date.now());
      this.renderPresence();
    }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.renderPresence()));
    this.registerEvent(this.app.vault.on("rename", (f, old) => {
      this._tracker?.rename(old, f.path);
      this._presence?.rename(old, f.path);
      this.noteRename(f, old);
    }));
  }
  checkSessions() {
    if (!this._tracker) return;
    const now = Date.now(), v = this.app.workspace.getActiveViewOfType?.(MarkdownView);
    if (v?.file && v.editor && this._tracker.live.has(v.file.path)) {
      try { this._tracker.cursor(v.file.path, this.sectionUnderCursor(v.file, v.editor, now), now); }
      catch (e) { this.reportFailure("sync.session-failed", e); }
    }
    this._tracker.expire(now);
    if (!this._tracker.live.size && !this._tracker.ended.length) { window.clearInterval(this.sessionTimer); this.sessionTimer = null; }
  }
  tick() {
    const now = Date.now(), last = this.lastTickAt || now, vis = document.visibilityState === "visible";
    this.lastTickAt = now;
    if (vis && now - last > 80000) this.syncFor("wake");
    if (vis && ((this._presence?.size?.() || 0) !== 0 || this.pillsShown)) this.renderPresence();
  }
  syncFor(reason) { if (!this.engine || this.engine.stopped) return false; this.engine.reconnect(reason); return true; }
  syncOnReturn() {
    const e = this.engine, now = Date.now();
    if (!e || e.stopped || now - (this.returnSyncAt || 0) < 5000 || now - (e.status().at || 0) < 5000) return false;
    this.returnSyncAt = now;
    void e.sync("focus");
    return true;
  }
  presenceName(login) { return this.memberLabel(login); }
  presenceText(list) {
    if (!list.length) return "";
    if (list.length > 1) return t("{count} people are editing", { count: list.length });
    const [i] = list, name = this.presenceName(i.login);
    if (i.self) return i.section ? t("You are editing “{section}” on another device", { section: i.section }) : t("You are editing this note on another device");
    return i.section ? t("@{name} is editing “{section}”", { name, section: i.section }) : t("@{name} is editing this note", { name });
  }
  renderPresence() {
    if (!this.presenceEl) return;
    if (!this._presence && !this.pillsShown) { this.presenceEl.hidden = true; this.presenceEl.textContent = ""; return; }
    const now = Date.now(), activePath = this.app.workspace.getActiveFile?.()?.path || "";
    const text = this.presenceText(this._presence ? this._presence.list(activePath, now) : []);
    this.presenceEl.hidden = !text;
    this.presenceEl.textContent = text;
    if ((this._presence?.size?.() || 0) === 0 && !this.pillsShown) return;
    let shown = false;
    for (const v of this.markdownViews()) {
      const hdr = v.containerEl?.querySelector?.(".view-header");
      if (!hdr) continue;
      const list = this._presence ? this._presence.list(v.file.path, now) : [];
      let pill = hdr.querySelector(".orbit-sync-presence");
      if (!list.length) { pill?.remove(); continue; }
      shown = true;
      if (!pill) {
        pill = hdr.ownerDocument.createElement("span");
        pill.className = "orbit-sync-presence";
        hdr.insertBefore(pill, hdr.querySelector(".view-actions"));
      }
      pill.replaceChildren();
      kit.el(pill, "span", "orbit-sync-presence-dot");
      kit.el(
        pill, "span", "orbit-sync-presence-text",
        list.length > 1 ? t("{count} people are editing", { count: list.length })
          : list[0].self ? t("Editing on your other device") : t("@{name} is editing", { name: this.presenceName(list[0].login) }),
      );
      pill.setAttribute("aria-label", list.map(i => {
        const x = this.presenceText([i]);
        return !i.self && this.presenceName(i.login) !== i.login ? `${x} (@${i.login})` : x;
      }).join("\n"));
      pill.setAttribute("data-tooltip-position", "bottom");
    }
    this.pillsShown = shown;
  }
  renderConflictInto(container, record, { compact = false, onDone, onOpen, onOpenCopy } = {}) {
    return require("./conflicts").renderConflictCard(container, record, {
      compact, viewer: this.selfLogin(), refusal: () => this.store.whyNot(record),
      onResolve: c => this.resolveConflict(record.id, c), onDone,
      onOpenCopy: onOpenCopy || (() => this.revealConflict(record, { copy: true })),
      onOpen: onOpen || (opts => this.revealConflict(record, opts)),
    });
  }

  localStore() { return { read: async () => this.local, write: async l => { this.local = l; await this.writeLocal(); } }; }
  async takeOverObsidianGit() { await require("./config-apply").takeOver(this.app, this.localStore()); }
  claim(status) {
    if (this.claimed || this.claiming || !this.active || !["synced", "offline"].includes(status?.state) || !this.local.enabled || this.local.letObsidianGit) return;
    this.claiming = true;
    this.claimDone = (async () => {
      try {
        if ((!this.local.branch && status.branch) || (!this.local.upstream && status.upstream)) {
          this.local.branch ||= status.branch;
          this.local.upstream ||= status.upstream;
          await this.writeLocal();
          if (this.engine) { this.engine.settings.branch = this.local.branch; this.engine.settings.upstream = this.local.upstream; }
        }
        await this.takeOverObsidianGit();
        this.claimed = true;
        this.markActive();
      } catch (e) { this.lastError = e?.message || String(e); }
      finally { this.claiming = false; }
    })();
  }
  async releaseObsidianGit() {
    try { await this.configSync?.lendHeld?.(); } catch (e) { this.reportFailure("sync.held-not-lent", e); }
    try { await this.configSync?.suspendAppearance?.(); } catch {}
    try { await this.configSync?.removeHook?.(); } catch {}
    this.claimed = false;
    this.markActive();
    await require("./config-apply").restoreObsidianGit(this.app, this.localStore());
  }
  syncsDevice() {
    return Boolean(
      this.active && this.engine && !this.engine.stopped && this.local.enabled && !this.local.letObsidianGit
      && this.engine.state?.state !== "unsupported" && (this.claimed || this.local.obsidianGit),
    );
  }
  async retakeObsidianGit() { if (this.claiming) await this.claimDone; if (this.syncsDevice()) { await this.takeOverObsidianGit(); this.markActive(); } }
  async rememberObsidianGit(v) { if (!this.local.obsidianGit && v && Object.keys(v).length) { this.local.obsidianGit = { ...v }; await this.writeLocal(); } }
  markActive() { globalThis.document?.body?.classList?.toggle?.("orbit-sync-active", this.syncsDevice()); }

  statusInfo() {
    const e = this.engine?.status() || {
      state: this.engine === undefined && this.active ? "idle" : "off",
      message: "", detail: "", at: 0, ahead: 0, behind: 0, skipped: [], heldDeletes: null,
      heldAccess: [], heldTotal: 0, accessNotes: [], accessError: null, waitingMerge: [], crossed: [],
      paused: null, holds: [], branch: "", upstream: "",
    };
    const state = this.visibleState(
      (!this.local.enabled || this.local.letObsidianGit) && e.state !== "unsupported" ? (e.paused ? "paused" : "off") : e.state,
      e,
    );
    let config = null, access = { enforce: false, problem: "" };
    try { config = this.configSync?.status?.() || null; } catch {}
    try { access = this.configSync?.accessStatus?.() || access; } catch {}
    return {
      ...e, state, unpushed: e.ahead || 0, conflicts: this._store ? this._store.list().length : 0,
      config, detail: e.detail || this.lastError || "",
      teamLayoutPending: Boolean(this.layoutSync?.pendingTeam),
      teamLayoutBlocked: this.layoutSync?.blocked || "",
      accountTabsPending: Boolean(this.layoutSync?.pendingTabs),
      access,
    };
  }
  statusText(info) {
    let text = t((STATE[info.state] || STATE.idle)[1], { time: info.at ? clock(info.at) : "" });
    if (info.state === "offline" && info.unpushed) text = t("Offline · {count} unpushed", { count: info.unpushed });
    if (["blocked", "unsupported", "error", "auth"].includes(info.state) && info.message && info.message !== "Sync failed") text = t(info.message);
    if (info.state === "blocked" && info.nameClashes?.length) {
      text = t("Sync stopped: {names} differ only in letter case or form. A maintainer removes one of the two names with Git; this device then syncs again by itself.", { names: clashNames(info.nameClashes) });
    }
    if (info.state === "waiting" && info.message && info.message !== "Waiting for another Git process") text = t(info.message);
    if (info.state === "paused" && info.holds?.length && !info.paused) {
      const stopped = stoppedHold(info), work = t((stopped || info.holds[0]).reason);
      text = stopped ? t("Sync paused: Orbit did not finish {work}", { work }) : t("Sync waits while Orbit is busy: {work}", { work });
    }
    const held = info.heldAccess || [], total = info.heldTotal || held.length;
    for (const [on, msg] of [
      [info.heldDeletes?.count, () => t("{count} deletions waiting", { count: info.heldDeletes.count })],
      [held.length, () => (held.every(i => i.reason === "account")
        ? t("{count} changes wait for this device's account", { count: total })
        : t("{count} changes not synced: no permission", { count: total }))],
      [info.waitingMerge?.length, () => t("{count} notes wait to merge the team's change: pause typing for a moment", { count: info.waitingMerge.length })],
      [info.crossed?.length, () => t("{count} commits crossed the edit rules", { count: info.crossed.length })],
      [info.skipped?.length, () => t("{count} files not synced", { count: info.skipped.length })],
      [info.conflicts, () => t("{count} conflicts kept", { count: info.conflicts })],
      [info.kept?.count && Date.now() - (info.kept.at || 0) < HOUR, () => t("{count} changes kept aside", { count: info.kept.count })],
    ]) if (on) text += ` · ${msg()}`;
    return text;
  }
  visibleState(st, eng) {
    if (st !== "syncing") { this.settledState = st; return st; }
    return QUIET_REASONS.has(eng?.reason) && RETRYING_STATES.has(this.settledState) ? this.settledState : st;
  }
  render() {
    if (!this.statusEl) return;
    const info = this.statusInfo(), [icon, stLabel] = STATE[info.state] || STATE.idle, full = this.statusText(info);
    const attn = (info.conflicts || 0) + (info.skipped?.length || 0) + (info.heldTotal || info.heldAccess?.length || 0)
      + (info.waitingMerge?.length || 0) + (info.crossed?.length || 0) + (info.heldDeletes?.count || 0);
    const short = info.state === "synced" ? clock(info.at) : t(stLabel, { time: info.at ? clock(info.at) : "" });
    const label = attn ? `${short} · ${attn}` : short;
    const warn = ["auth", "unavailable", "blocked", "error", "unsupported"].includes(info.state)
      || Boolean(info.conflicts || info.heldDeletes?.count || info.heldAccess?.length || info.waitingMerge?.length);
    const view = JSON.stringify([info.state, info.conflicts ? 1 : 0, label, full, warn]);
    if (view !== this.statusView) {
      this.statusView = view;
      this.statusIcon.replaceChildren();
      drawIcon(this.statusIcon, info.conflicts ? "git-merge" : icon);
      this.statusEl.classList.toggle("is-syncing", info.state === "syncing");
      this.statusEl.classList.toggle("mod-warning", warn);
      this.statusLabel.textContent = label;
      this.statusEl.setAttribute("aria-label", full);
    }
    const digest = JSON.stringify([
      info.state, info.message, info.detail, info.ahead, info.conflicts,
      info.skipped?.length, info.setAside?.length, info.paused, info.holds, info.staleLock, info.heldDeletes?.count,
      info.teamLayoutPending, info.teamLayoutBlocked, info.accountTabsPending, info.kept?.at,
      info.config?.state, info.config?.problems?.length, info.config?.pending?.length, info.config?.message,
      this.lastError, language(),
      (info.heldAccess || []).map(i => `${i.path}\0${i.reason}\0${i.mixed ? 1 : 0}\0${i.conflicts || 0}\0${i.orphan ? 1 : 0}`),
      info.heldTotal, (info.accessNotes || []).length, info.accessError?.at,
      (info.waitingMerge || []).map(i => i.path), (info.crossed || []).length, info.access?.problem,
    ]);
    if (digest !== this.renderDigest) {
      this.renderDigest = digest;
      this.markActive();
      this.app.workspace.trigger("orbit-sync:changed", info);
    }
    if (this.publishedState === undefined) this.publishedState = info.state;
    else if (info.state !== this.publishedState) { this.publishedState = info.state; this.publish("sync.state", { state: info.state }); }
  }
  openPanel() { new SyncPanel(this).open(); }
  queueConflicts(delay = 300) {
    clearTimeout(this.conflictTimer);
    this.conflictTimer = setTimeout(() => { void this.store.load().then(() => this.render()); }, delay);
  }

  requireEngine() { if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer.")); }
  requireSyncing() {
    this.requireEngine();
    if (!this.local.enabled || this.local.letObsidianGit) throw new Error(t("Git sync is off on this device. Turn it on in Orbit Sync's settings."));
  }
  async syncNow() {
    this.requireSyncing();
    if (this.engine.state.state === "unsupported") throw new Error(t("Update Git to 2.38 or newer to use Orbit Sync"));
    this.engine.stopped = false;
    return this.engine.sync("manual");
  }
  async pause(ms = 0) {
    this.requireEngine();
    if (!this.local.enabled || this.local.letObsidianGit || this.engine.state.state === "unsupported") {
      throw new Error(t("Orbit Sync is not syncing this device; Obsidian Git is. Pause Obsidian Git instead."));
    }
    await this.engine.pause(Math.max(0, Number(ms) || 0), this.identity()?.getActor?.() || "");
    return this.statusInfo();
  }
  async resume() {
    this.requireEngine();
    const on = this.local.enabled && !this.local.letObsidianGit && this.engine.state.state !== "unsupported";
    if (on) this.engine.stopped = false;
    await this.engine.resume({ sync: on });
    return this.statusInfo();
  }
  async engineToHold() {
    if (this.engine === undefined && this.active) {
      let timer = null;
      const late = new Promise(resolve => { timer = window.setTimeout(resolve, ENGINE_WAIT_MS); });
      try { await Promise.race([this.engineMade, late]); } finally { window.clearTimeout(timer); }
    }
    const engine = this.engine;
    if (engine === undefined) refuse(t("Orbit Sync is still starting. Try again in a moment."), "NOT_READY");
    try { await engine?.locate(); }
    catch (e) { if (e?.code === "ENOENT" || Number.isInteger(e?.code)) return null; throw e; }
    return engine;
  }
  async hold(reason, { operationId = "", keep = false } = {}) {
    if (typeof reason !== "string" || !reason.trim() || typeof operationId !== "string") refuse("hold takes a reason, and optionally an operationId and keep.");
    try {
      const engine = await this.engineToHold();
      return engine ? await engine.hold(reason, { operationId, keep: keep === true }) : { release: async () => {}, leave() {} };
    } catch (e) {
      if (e?.code === "NOT_READY") throw e;
      this.reportFailure("sync.hold-refused", e, { reason });
      return refuse(t("Nothing was changed, because Orbit Sync could not stop first: {error} Try again in a moment.", { error: t(e?.message || "Error") }), "NOT_READY");
    }
  }
  async releaseHold(operationId) {
    if (typeof operationId !== "string" || !operationId) refuse("releaseHold takes an operationId.");
    await (await this.engineToHold())?.releaseHold(operationId);
  }
  async deletions(action) {
    this.requireSyncing();
    if (action === "confirm") await this.engine.confirmDeletions();
    else if (action === "restore") await this.engine.restoreDeletions();
    else refuse("action must be confirm or restore.");
    return this.statusInfo();
  }
  async readAccess() { try { await this.configSync?.accessFile?.(); } catch {} }
  async discardHeld(p) { this.requireSyncing(); const r = await this.engine.discardHeld(p); this.render(); return r; }
  async mergeDeferred(p) { this.requireSyncing(); const r = await this.engine.mergeDeferred(p); this.render(); return r; }
  async askToEdit(p) {
    const e = this.engine?.heldEntry?.(p);
    if (!e) throw new Error(t("This change is no longer held."));
    const host = this.plugin("orbit-identity")?.access;
    if (typeof host?.askToEdit !== "function") throw new Error(t("Orbit Identity is needed to ask for edit access."));
    const owner = e.owners[0] || "";
    await host.askToEdit(e.ruled || e.path, owner);
    return { path: e.ruled || e.path, owner };
  }
  async accessRequest({ action = "list", path, paths } = {}) {
    this.requireEngine();
    await this.readAccess();
    const list = () => {
      const i = this.statusInfo();
      return {
        enforce: i.access.enforce, problem: i.access.problem,
        held: i.heldAccess || [], total: i.heldTotal || (i.heldAccess || []).length,
        notes: i.accessNotes || [], error: i.accessError || null,
        waiting: i.waitingMerge || [], crossed: i.crossed || [],
      };
    };
    if (action === "list") return list();
    if (action === "clear") {
      if (this.configSync?.role !== "maintainer") refuse("Only a maintainer's device lists, and clears, the commits that crossed the edit rules.", "FORBIDDEN");
      await this.engine.clearCrossed();
      return list();
    }
    if (action === "dismiss") { this.engine.clearAccessNotes(); this.render(); return list(); }
    if (!ACCESS_ACTIONS.includes(action)) throw new Error("action must be list, discard, restore, keep, ask, merge, dismiss or clear.");
    const many = Array.isArray(paths);
    const wanted = many ? [...new Set(paths.filter(i => typeof i === "string" && i))] : typeof path === "string" && path ? [path] : [];
    if (!wanted.length) {
      throw new Error(`sync.access ${action} needs the path of ${action === "merge" ? "a note that waits to merge" : "a held change"} (path), or several (paths).`);
    }
    if (action === "merge") {
      this.requireSyncing();
      const r = [];
      for (const i of wanted) r.push(await this.mergeDeferred(i));
      return { ...list(), result: many ? r : r[0] };
    }
    const entries = wanted.map(i => this.engine.heldEntry(i));
    if (entries.some(e => !e)) throw new Error(many ? `sync.access ${action}: every path must name a held change.` : `No change is held at ${wanted[0]}.`);
    if (action === "keep") return { ...list(), kept: many ? wanted : wanted[0] };
    if (action === "ask") {
      const a = [];
      for (const i of wanted) a.push(await this.askToEdit(i));
      return { ...list(), asked: many ? a : a[0] };
    }
    if (action === "restore" && entries.some(e => e.action !== "delete")) throw new Error("restore brings back a held deletion; use discard for other changes.");
    return { ...list(), result: await this.discardHeld(many ? wanted : wanted[0]) };
  }
  async readTeamSettings() {
    try { return teamSettingsOf(typeof this.loadData === "function" ? await this.loadData() : null); }
    catch { return { ...TEAM_DEFAULTS }; }
  }
  async onExternalSettingsChange() { this.team = await this.readTeamSettings(); this.probe = freshProbe(); this.render(); }
  async updateTeam(patch) {
    let data = null;
    try { data = typeof this.loadData === "function" ? await this.loadData() : null; } catch {}
    const next = { ...(data && typeof data === "object" ? data : {}), ...patch };
    this.team = teamSettingsOf(next);
    this.probe = freshProbe();
    await this.saveData(next);
    return this.team;
  }
  teamManaged() {
    try { return this.configSync?.teamSettings?.(this.manifest?.id || "orbit-sync")?.managed === true; }
    catch { return false; }
  }
  async remoteHead({ url, branch } = {}) {
    if (!this.team.remoteHeadProbe || this.probe.refused || !this.teamManaged()) return null;
    const api = this.plugin("orbit-projects")?.api, repo = githubRepoOf(url), ref = String(branch || "");
    if (typeof api?.remoteHead !== "function" || !repo || !ref) return null;
    let ans = null;
    try { ans = await api.remoteHead({ repo, branch: ref }); } catch { return null; }
    if (!ans || typeof ans.sha !== "string" || !ans.sha) return null;
    const key = `${repo}\0${ref}`, sha = ans.sha.toLowerCase(), changed = ans.changed !== false, last = this.probe.last.get(key);
    this.probe.last.set(key, sha);
    if (changed && last === sha) {
      if (++this.probe.ignored >= 3) {
        this.probe.refused = true;
        this.reportInfo("sync.remote-head-refused", { answers: this.probe.ignored });
        return null;
      }
    } else if (!changed) this.probe.ignored = 0;
    return { sha, changed };
  }
  async cleanup({ dryRun = true } = {}) {
    this.requireEngine();
    const items = [...await this.engine.cleanupLocal({ dryRun }), ...((await this.configSync?.cleanup?.({ dryRun })) || [])];
    const bytes = items.reduce((s, i) => s + (i.bytes || 0), 0);
    if (!dryRun) {
      try { this.log?.info?.("sync.cleanup", { count: items.length, bytes, kinds: [...new Set(items.map(i => i.kind))] }, { keep: true }); } catch {}
    }
    return { dryRun: Boolean(dryRun), count: items.length, bytes, items };
  }
  async openPath(p) { if (this.app.vault.getAbstractFileByPath(p)) await this.app.workspace.openLinkText(p, "", false); }
  async revealConflict(rec, { copy = false } = {}) {
    if (copy && rec.copyPath) { await this.openPath(rec.copyPath); return { ok: true }; }
    if (rec.kind !== "text" && rec.kind !== "frontmatter") { await this.openPath(rec.kind === "moved" ? rec.copyPath : rec.path); return { ok: true }; }
    return require("../../orbit-collab-core/reveal").revealInNote(this.app, {
      path: rec.path, line: rec.line, from: rec.from, to: rec.to, quote: rec.quote,
    });
  }
  async openConflict(id) {
    if (!this.store.get(id)) await this.store.load();
    const rec = this.store.get(id);
    if (!rec) throw new Error(t("This conflict was already resolved."));
    try { await this.revealConflict(rec); } catch {}
    new (require("./conflicts").ConflictModal)(this, rec).open();
    return { ok: true };
  }
  async resolveConflict(id, c) { await this.store.resolve(id, c); this.render(); this.engine?.touch(); return { ok: true }; }
  async signersRequest(input) {
    if (!this.configSync?.signersStatus) refuse("The team settings are not running on this device.", "NOT_READY");
    const action = input.action === undefined ? "status" : input.action;
    if (action === "status") return this.configSync.signersStatus();
    if (action !== "pin") refuse("action must be status or pin.");
    if (input.commit !== undefined && typeof input.commit !== "string") refuse("commit must be a string.");
    if (input.fingerprint !== undefined && typeof input.fingerprint !== "string") refuse("fingerprint must be a string.");
    if (input.fingerprints !== undefined && !(Array.isArray(input.fingerprints) && input.fingerprints.every(i => typeof i === "string"))) {
      refuse("fingerprints must be a list of strings.");
    }
    return this.configSync.pinSigners({ commit: input.commit, fingerprint: input.fingerprint, fingerprints: input.fingerprints });
  }
  async request(input) {
    try { return await this.answerRequest(input); }
    catch (e) { throw requestErrors().requestError(e); }
  }
  async answerRequest(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.operation !== "string") {
      refuse("Provide a JSON request object with an operation.");
    }
    const { SYNC_REQUEST_FIELDS } = requestFields();
    const fields = Object.hasOwn(SYNC_REQUEST_FIELDS, input.operation) ? SYNC_REQUEST_FIELDS[input.operation] : null;
    if (!fields) refuse(`Unknown operation ${input.operation}. Use ${Object.keys(SYNC_REQUEST_FIELDS).join(", ")}.`, "UNKNOWN_OPERATION");
    const unknown = Object.keys(input).filter(k => !fields.includes(k));
    if (unknown.length) refuse(`Unknown ${input.operation} fields: ${unknown.join(", ")}.`);
    const strip = ({ config, ...info }) => ({ ...info, config: config ? { state: config.state, message: config.message } : null });
    switch (input.operation) {
      case "sync.status": await this.readAccess(); return { ...strip(this.statusInfo()), conflicts: this.api.conflicts() };
      case "sync.pause": {
        const m = input.minutes === undefined ? 60 : Number(input.minutes);
        if (!Number.isFinite(m) || m < 0 || m > 10080) refuse("minutes must be between 0 (until resumed) and 10080.");
        return strip(await this.pause(m * 60000));
      }
      case "sync.resume": return strip(await this.resume());
      case "sync.now": await this.syncNow(); return strip(this.statusInfo());
      case "sync.cleanup": return this.cleanup({ dryRun: input.dryRun !== false });
      case "sync.deletions": return strip(await this.deletions(input.action));
      case "sync.access": return this.accessRequest({ action: input.action === undefined ? "list" : input.action, path: input.path, paths: input.paths });
      case "sync.signers": return this.signersRequest(input);
      default: refuse(`Unknown operation ${input.operation}.`, "UNKNOWN_OPERATION");
    }
  }
};
