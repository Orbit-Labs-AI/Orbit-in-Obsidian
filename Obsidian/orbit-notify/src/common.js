"use strict";
const { Platform, setIcon } = require("obsidian");
const { ACCEPTANCE } = require("../../orbit-collab-core/notifications");
const sections = require("../../orbit-collab-core/notify-sections");
const { validLogin } = require("../../orbit-core/runtime/login");
const { language } = require("../../orbit-core/runtime/i18n");

const { TODO_SECTIONS, ACTIVITY_SECTIONS, MENTION_CATEGORIES, NEWS_CATEGORIES } = sections;
const COLLAB_SECTIONS = sections.COLLAB_SECTIONS || Object.freeze(["tasks", "decisions", "reviews", "mentions", "discussions", "notices"]);
const VIEW = "orbit-notify-inbox", DEVICE = "orbit-notify-device", RELEASES = "orbit-notify-releases";
const HOUR = 3600000, DAY = 86400000, NAME = "\u0001", ITEM = "\u0002";
const SHARE_MIN = 0.05, SHARE_MAX = 20, PANE_ID = /^[a-z]{1,16}$/, SEEN_MAX = 2000, PANE_MIN = 104, PANE_STEP = 24;
const ARCHIVE_KEEP = 30 * DAY, SNAPSHOT_MAX = 500, HASH = /^[a-f0-9]{64}$/;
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
const REFRESH_EVENTS = Object.freeze(["orbit-collab:changed", "orbit-workspace:changed", "orbit-identity:changed", "orbit-identity:loaded", "orbit-comments:changed", "orbit-identity:lifecycle", "orbit-reminders:changed"]);
const REDRAW_EVENTS = Object.freeze(["orbit-reviews:changed", "orbit-moves:changed", "orbit-language:changed", "orbit-references:changed"]);
const EPOCH_EVENTS = Object.freeze([...REFRESH_EVENTS, ...REDRAW_EVENTS]);

const isObj = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const safely = (fn, fallback = null) => { try { return fn(); } catch { return fallback; } };
const mapGet = (map, key, make) => (map.has(key) ? map.get(key) : map.set(key, make()).get(key));
const errCode = err => err?.code || err?.name || "Error";
const pluginApi = (app, id) => { const api = app?.plugins?.plugins?.[id]?.api; return api?.version === 1 ? api : null; };
const isMention = row => MENTION_CATEGORIES.includes(row?.category) || (row?.category === undefined && Boolean(row?.sender && row?.commentId));
const isNews = row => isMention(row) || NEWS_CATEGORIES.includes(row?.category);
const isAcceptance = row => row?.category === "assignment" && row?.reason === ACCEPTANCE;
const memberList = api => safely(() => api?.getMembers?.() || [], []);
const basename = path => String(path || "").split("/").at(-1).replace(/\.md$/i, "");
const platform = () => (Platform?.isMacOS ? "mac" : Platform?.isWin ? "windows" : "other");
const record = (api, kind, id) => (id ? safely(() => api?.get?.(kind, id) || null) : null);
const reviewUi = () => require("../../orbit-collab-core/trajectory");
const quietDelta = part => isObj(part) && ["changed", "removed"].every(k => Array.isArray(part[k]) && !part[k].length);
const workspaceQuiet = detail => isObj(detail) && quietDelta(detail.records) && quietDelta(detail.documents);

class BoundedMap extends Map {
  constructor(max) {
    super();
    this.max = max;
  }
  set(key, value) {
    super.delete(key);
    super.set(key, value);
    while (this.size > this.max) super.delete(this.keys().next().value);
    return this;
  }
}

function node(parent, tag, text, className = "") {
  const el = parent.ownerDocument.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  parent.appendChild(el);
  return el;
}

function glyph(parent, name, className = "") {
  const el = node(parent, "span", undefined, className);
  el.setAttribute("aria-hidden", "true");
  safely(() => setIcon(el, name));
  return el;
}

function snapshotOf(id, item) {
  if (!HASH.test(id) || !isObj(item) || !["task", "decision", "document", "page", "sync"].includes(item.kind) || typeof item.targetId !== "string" || !Number.isSafeInteger(item.at)) return null;
  const text = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
  const out = {
    id, kind: item.kind, category: text(item.category, 64), title: text(item.title, 300),
    targetId: text(item.targetId, 1024), sourcePath: text(item.sourcePath, 1024), due: text(item.due, 40),
    commentId: text(item.commentId, 256), sender: validLogin(item.sender) ? item.sender : "",
    reason: text(item.reason, 200), at: item.at,
  };
  if (Number.isSafeInteger(item.archivedAt)) out.archivedAt = item.archivedAt;
  if (item.acknowledged === true) out.acknowledged = true;
  return out;
}

const shareable = ({ id: _i, title: _t, at: _a, archivedAt: _r, ...rest }) => Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== "" && v !== undefined));

function dueText(value) {
  const date = /^\d{4}-\d\d-\d\d$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  if (!value || Number.isNaN(date.getTime())) return value || "";
  const opts = value.length > 10 ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" };
  return safely(() => new Intl.DateTimeFormat(language(), opts).format(date), value);
}

module.exports = {
  VIEW, DEVICE, RELEASES, HOUR, DAY, NAME, ITEM, SHARE_MIN, SHARE_MAX, PANE_ID, SEEN_MAX, PANE_MIN, PANE_STEP,
  PANES, COLLAB_SECTIONS, isMention, isNews, isAcceptance, ARCHIVE_KEEP, SNAPSHOT_MAX, HASH, SETTINGS_URL, NEEDS, STEPS,
  FEED_STATUS, CANDIDATES, REFRESH_EVENTS, REDRAW_EVENTS, EPOCH_EVENTS, workspaceQuiet, node, glyph, memberList,
  basename, platform, record, reviewUi, snapshotOf, shareable, dueText, isObj, safely, mapGet, errCode, pluginApi, BoundedMap,
};
