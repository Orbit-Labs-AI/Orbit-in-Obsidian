"use strict";
const { ACCEPTANCE, plainTitle } = require("../../orbit-collab-core/notifications");
const sections = require("../../orbit-collab-core/notify-sections");
const { validLogin } = require("../../orbit-core/runtime/login");
const { t, language } = require("../../orbit-core/runtime/i18n");
const kit = () => require("../../orbit-core/collab/ui-kit");

const { TODO_SECTIONS, ACTIVITY_SECTIONS, MENTION_CATEGORIES, NEWS_CATEGORIES } = sections;
const COLLAB_SECTIONS = sections.COLLAB_SECTIONS || Object.freeze(["tasks", "decisions", "reviews", "mentions", "discussions", "notices"]);
const VIEW = "orbit-notify-inbox", BULLETIN = "orbit-notify-bulletin";
const HOUR = 3600000, DAY = 86400000, SHARE_MIN = 0.05, SEEN_MAX = 2000, READ_MARK_DAYS = 30;
const SNAPSHOT_MAX = 500, HASH = /^[a-f0-9]{64}$/;
const REFRESH_GATHER_MS = 150, COUNT_SOON_MS = 60, SNOOZE_SLACK_MS = 1000;
const PANES = { todo: { sections: TODO_SECTIONS, last: "archived" }, activity: { sections: ACTIVITY_SECTIONS, last: "read" } };
const SETTINGS_URL = { mac: "x-apple.systempreferences:com.apple.Notifications-Settings.extension", windows: "ms-settings:notifications" };
const NEEDS = {
  mac: "System banners need macOS to allow Obsidian to send notifications.",
  windows: "System banners need Windows to allow Obsidian to send notifications.",
  other: "System banners need your system to allow Obsidian to send notifications.",
};
const STEPS = {
  mac: "Open System Settings → Notifications → Obsidian, turn on Allow notifications and choose the Banners style.",
  windows: "Open Settings → System → Notifications and turn on notifications for Obsidian.",
  other: "Allow Obsidian in your system notification settings.",
};
const FEED_STATUS = { idle: ["Checking Git activity…", ""], ok: ["Git activity up to date", "ok"], unavailable: ["Git activity unavailable", "warning"] };
const CANDIDATES = new Set(["mention-candidate", "decision-request-candidate"]);
const REFRESH_EVENTS = Object.freeze([
  "orbit-collab:changed", "orbit-workspace:changed", "orbit-identity:changed", "orbit-identity:loaded",
  "orbit-comments:changed", "orbit-identity:lifecycle", "orbit-reminders:changed",
]);
const REDRAW_EVENTS = Object.freeze(["orbit-reviews:changed", "orbit-moves:changed", "orbit-language:changed", "orbit-references:changed"]);
const EPOCH_EVENTS = Object.freeze([...REFRESH_EVENTS, ...REDRAW_EVENTS]);
const BULLETIN_GROUPINGS = Object.freeze(["day", "member", "folder"]);
const BULLETIN_TYPES = Object.freeze([
  "created", "edited", "moved", "deleted", "attachment", "thread", "reply", "resolved",
  "decision", "vote", "closed", "task", "assigned", "completed", "review", "approved", "changes", "release",
]);
const OUTCOME_FALLBACK = { yes: "Yes", no: "No", other: "Other" };
const ERR = Object.freeze({
  identity: "Enable Orbit Identity, refresh identity and resolve diagnostics first.",
  changed: "Identity changed. Refresh before acting on notifications.",
  unloading: "Orbit Notify is unloading.",
  unavailable: "Orbit notifications are unavailable.",
  receipts: "Notification receipts are unavailable.",
  page: "This page is no longer available.",
  noGit: "Team activity needs a vault that is a Git repository with commits.",
});

const isObj = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const safely = (fn, fallback = null) => { try { return fn(); } catch { return fallback; } };
const mapGet = (m, k, mk) => (m.has(k) ? m.get(k) : m.set(k, mk()).get(k));
const errCode = e => e?.code || e?.name || "Error";
const pluginApi = (app, id) => { const a = app?.plugins?.plugins?.[id]?.api; return a?.version === 1 ? a : null; };
const isMention = r => MENTION_CATEGORIES.includes(r?.category) || (r?.category === undefined && Boolean(r?.sender && r?.commentId));
const isNews = r => isMention(r) || NEWS_CATEGORIES.includes(r?.category);
const isAcceptance = r => r?.category === "assignment" && r?.reason === ACCEPTANCE;
const memberList = api => safely(() => api?.getMembers?.() || [], []);
const basename = p => String(p || "").split("/").at(-1).replace(/\.md$/i, "");
const fileOf = (app, p) => (typeof p === "string" && p ? app?.vault?.getAbstractFileByPath?.(p) || null : null);
const mdFile = (app, p) => { const f = fileOf(app, p); return f && f.extension === "md" && f.path === p ? f : null; };
const platform = () => { const p = safely(() => require("obsidian").Platform); return p?.isMacOS ? "mac" : p?.isWin ? "windows" : "other"; };
const record = (api, kind, id) => (id ? safely(() => api?.get?.(kind, id) || null) : null);
const reviewUi = () => require("../../orbit-core/collab/trajectory");
const quietDelta = p => isObj(p) && ["changed", "removed"].every(k => Array.isArray(p[k]) && !p[k].length);
const workspaceQuiet = d => isObj(d) && quietDelta(d.records) && quietDelta(d.documents);
const sameDeps = (a, b) => Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i]);
const pickEntries = (obj, test, limit = 0, mapVal = v => v) => {
  const list = Object.entries(isObj(obj) ? obj : {}).filter(([k, v]) => test(k, v));
  return Object.fromEntries((limit > 0 ? list.slice(-limit) : list).map(([k, v]) => [k, mapVal(v)]));
};
const dayIso = at => {
  const d = at instanceof Date ? at : new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const hasMentionFor = (text, actor, members) => (
  typeof text === "string" && text.includes("@")
  && require("../../orbit-core/collab/markdown").mentionSpans(text, members).some(sp => sp.all || sp.login === actor)
);
const attrs = (el, map) => {
  for (const [k, v] of Object.entries(map)) if (v === null || v === undefined) el.removeAttribute(k); else el.setAttribute(k, String(v));
  return el;
};
const rowIds = row => (row.rows || [row]).map(i => i.id);
const headSigOf = root => require("../../orbit-collab-core/git-history").headSignature(root, { maxAgeMs: 0 }).then(s => (s === "none" ? "" : s));
const readLocal = (app, key) => safely(() => (
  typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(key) : JSON.parse(globalThis.localStorage?.getItem(`${app?.appId}-${key}`) || "null")
));
const writeLocal = (app, key, val) => safely(() => (
  typeof app?.saveLocalStorage === "function" ? app.saveLocalStorage(key, val) : globalThis.localStorage?.setItem(`${app?.appId}-${key}`, JSON.stringify(val))
));
function commentRef(row) {
  if (row?.kind === "comment" && row.topicKind === "document" && row.topicId) return { topicId: row.topicId, commentId: row.commentId || "" };
  const r = row?.reminder || row;
  return r?.kind === "document" && r.targetId && r.commentId ? { topicId: r.targetId, commentId: r.commentId } : null;
}
function outcomeText(id, options, fallback) {
  const found = Array.isArray(options) ? options.find(i => i?.id === id)?.label : "";
  if (found) return found;
  return OUTCOME_FALLBACK[id] ? t(OUTCOME_FALLBACK[id]) : fallback !== undefined ? fallback : plainTitle(id || "", 40);
}
async function readJsonCached(adapter, cache, path, maxBytes, parse, onReadError) {
  try {
    const st = await adapter.stat(path), stamp = `${st?.mtime}:${st?.size}`;
    let entry = cache.get(path);
    if (entry?.stamp !== stamp) {
      if (!st) throw new Error("Record not found.");
      if (!(st.size <= maxBytes)) { cache.delete(path); return null; }
      const text = await adapter.read(path);
      try { entry = { stamp, text, record: parse(JSON.parse(text), path) }; }
      catch { cache.delete(path); return null; }
      cache.set(path, entry);
    }
    return entry.record ? entry : null;
  } catch (error) { cache.delete(path); onReadError?.(error); return null; }
}
function bulletinState(v) {
  const list = (items, test, max) => (Array.isArray(items) ? [...new Set(items.filter(test))].slice(0, max) : null);
  const folds = pickEntries(v?.folds, (k, o) => typeof k === "string" && k.length <= 300 && o === false, 200);
  return {
    grouping: BULLETIN_GROUPINGS.includes(v?.grouping) ? v.grouping : "day",
    members: list(v?.members, validLogin, 50) || [],
    hidden: list(v?.hidden, id => BULLETIN_TYPES.includes(id), BULLETIN_TYPES.length) || ["moved"],
    own: v?.own === true, folds, view: v?.view === "stats" ? "stats" : "feed", stats: isObj(v?.stats) ? v.stats : null,
  };
}

class BoundedMap extends Map {
  constructor(max) { super(); this.max = max; }
  set(k, v) {
    super.delete(k);
    super.set(k, v);
    while (this.size > this.max) super.delete(this.keys().next().value);
    return this;
  }
}

const node = (parent, tag, text, cls = "") => kit().el(parent, tag, cls, text);
function glyph(parent, name, cls = "") {
  const el = kit().el(parent, "span", cls);
  el.setAttribute("aria-hidden", "true");
  kit().fillIcon(el, name);
  return el;
}

function ballotsByDecision(list) {
  const index = new Map();
  for (const b of Array.isArray(list) ? list : []) {
    const k1 = b?.values?.decisionId, k2 = typeof b?.id === "string" && b.id.includes("--") ? b.id.slice(0, b.id.lastIndexOf("--")) : "";
    for (const k of new Set([k1, k2].filter(v => typeof v === "string" && v))) mapGet(index, k, () => []).push(b);
  }
  return index;
}

function snapshotOf(id, item) {
  if (!HASH.test(id) || !isObj(item) || !["task", "decision", "document", "page", "sync"].includes(item.kind) || typeof item.targetId !== "string" || !Number.isSafeInteger(item.at)) return null;
  const tx = (v, m) => (typeof v === "string" ? v.slice(0, m) : "");
  return {
    id, kind: item.kind, category: tx(item.category, 64), title: tx(item.title, 300),
    targetId: tx(item.targetId, 1024), sourcePath: tx(item.sourcePath, 1024), due: tx(item.due, 40),
    commentId: tx(item.commentId, 256), sender: validLogin(item.sender) ? item.sender : "",
    reason: tx(item.reason, 200), at: item.at,
    ...(Number.isSafeInteger(item.archivedAt) ? { archivedAt: item.archivedAt } : {}),
    ...(item.acknowledged === true ? { acknowledged: true } : {}),
  };
}
const shareable = ({ id: _i, title: _t, at: _a, archivedAt: _r, ...rest }) => Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== "" && v !== undefined));

function dueText(v) {
  const d = /^\d{4}-\d\d-\d\d$/.test(v) ? new Date(`${v}T00:00:00`) : new Date(v);
  if (!v || Number.isNaN(d.getTime())) return v || "";
  const o = v.length > 10 ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" };
  return safely(() => new Intl.DateTimeFormat(language(), o).format(d), v);
}

const defaultTimers = Object.freeze({ setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: id => clearTimeout(id) });
function leadingEdge(fire, { delayMs = REFRESH_GATHER_MS, timers = defaultTimers } = {}) {
  let timer = null, disposed = false;
  const cancel = () => { if (timer !== null) timers.clearTimer(timer); timer = null; };
  return {
    arm() {
      if (timer !== null || disposed) return false;
      timer = timers.setTimer(() => { timer = null; if (!disposed) fire(); }, delayMs);
      timer?.unref?.();
      return true;
    },
    get armed() { return timer !== null; }, cancel, dispose() { cancel(); disposed = true; },
  };
}

function cycleRunner(runCycle) {
  let started = 0, wanted = false, running = null, disposed = false, waiters = [];
  const settle = (n, out) => {
    const due = waiters.filter(w => w.ticket <= n);
    waiters = waiters.filter(w => w.ticket > n);
    for (const w of due) if (out.failed) w.reject(out.error); else w.resolve(out.value);
  };
  const loop = async () => {
    try {
      while (wanted && !disposed) {
        wanted = false;
        const n = ++started;
        try { settle(n, { value: await Promise.resolve().then(() => runCycle(n)) }); }
        catch (error) { settle(n, { failed: true, error }); }
      }
    } finally { running = null; }
    if (disposed) settle(Infinity, { failed: true, error: new Error(ERR.unloading) });
  };
  const start = () => { if (!running && !disposed) running = loop(); };
  return {
    request() {
      if (disposed) return Promise.reject(new Error(ERR.unloading));
      wanted = true;
      const ticket = started + 1, p = new Promise((resolve, reject) => waiters.push({ ticket, resolve, reject }));
      start();
      return p;
    },
    again() { wanted = true; start(); },
    get running() { return running; }, get started() { return started; },
    dispose() { disposed = true; if (!running) settle(Infinity, { failed: true, error: new Error(ERR.unloading) }); },
  };
}

module.exports = {
  VIEW, BULLETIN, HOUR, DAY, SHARE_MIN, SEEN_MAX, READ_MARK_DAYS, SNAPSHOT_MAX, HASH,
  REFRESH_GATHER_MS, COUNT_SOON_MS, SNOOZE_SLACK_MS, PANES, COLLAB_SECTIONS, SETTINGS_URL, NEEDS, STEPS,
  FEED_STATUS, CANDIDATES, REFRESH_EVENTS, REDRAW_EVENTS, EPOCH_EVENTS, ERR, isObj, safely, mapGet, errCode,
  pluginApi, isMention, isNews, isAcceptance, memberList, basename, fileOf, mdFile, platform, record, reviewUi,
  workspaceQuiet, sameDeps, pickEntries, dayIso, hasMentionFor, attrs, rowIds, headSigOf, readLocal, writeLocal,
  commentRef, outcomeText, readJsonCached, bulletinState, BoundedMap, node, glyph, ballotsByDecision,
  snapshotOf, shareable, dueText, leadingEdge, cycleRunner,
};
