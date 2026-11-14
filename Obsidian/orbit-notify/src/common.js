"use strict";
// Orbit Notify: helpers and constants that the view and the plugin's parts share.
const fs = require("fs");
const paths = require("path");
const { Platform, setIcon } = require("obsidian");
const { ACCEPTANCE } = require("../../orbit-collab-core/notifications");
const { TODO_SECTIONS, ACTIVITY_SECTIONS, MENTION_CATEGORIES, NEWS_CATEGORIES } = require("../../orbit-collab-core/notify-sections");
const { validLogin } = require("../../orbit-core/runtime/login");
const { language } = require("../../orbit-core/runtime/i18n");
const VIEW = "orbit-notify-inbox", DEVICE = "orbit-notify-device", RELEASES = "orbit-notify-releases", HOUR = 3600000, DAY = 86400000, NAME = "\u0001", ITEM = "\u0002";
// Panes: a section's share of the height stays within these bounds, and an open pane is never dragged below PANE_MIN
// pixels (the kit's min-height); first-seen times are kept for this many rows.
const SHARE_MIN = 0.05, SHARE_MAX = 20, PANE_ID = /^[a-z]{1,16}$/, SEEN_MAX = 2000, PANE_MIN = 104, PANE_STEP = 24;
// The section panes of each tab, the last one (Read, Archived) below them: label and chip tone.
const PANES = {
  todo: { sections: TODO_SECTIONS, last: "archived" }, activity: { sections: ACTIVITY_SECTIONS, last: "read" } };
// A mention reminder (Identity's), also from an older Identity whose comment mentions carried only a sender and a comment.
const isMention = row => MENTION_CATEGORIES.includes(row?.category) || (row?.category === undefined && Boolean(row?.sender && row?.commentId));
// A reminder that Activity shows instead of To-do: a mention, or news that nothing the reader does completes (a vote that
// ended at its deadline). Both are read and archived like activity rows.
const isNews = row => isMention(row) || NEWS_CATEGORIES.includes(row?.category);
// A task's to-do for its owner after an assignee submitted it for acceptance (Identity's reason; category `assignment`).
const isAcceptance = row => row?.category === "assignment" && row?.reason === ACCEPTANCE;
// Archived to-dos stay 30 days; the snapshots that keep a finished to-do listed until it is archived are capped too.
const ARCHIVE_KEEP = 30 * DAY, SNAPSHOT_MAX = 500, SNAPSHOT_TOUCH = HOUR, HASH = /^[a-f0-9]{64}$/;
// macOS and Windows decide whether banners appear at all; these open their notification settings (never a shell command).
const SETTINGS_URL = { mac: "x-apple.systempreferences:com.apple.Notifications-Settings.extension", windows: "ms-settings:notifications" };
const NEEDS = { mac: "System banners need macOS to allow Obsidian to send notifications.", windows: "System banners need Windows to allow Obsidian to send notifications.",
  other: "System banners need your system to allow Obsidian to send notifications." };
const STEPS = { mac: "Open System Settings → Notifications → Obsidian, turn on Allow notifications and choose the Banners style.",
  windows: "Open Settings → System → Notifications and turn on notifications for Obsidian.", other: "Allow Obsidian in your system notification settings." };
const FEED_STATUS = { idle: ["Checking Git activity…", ""], ok: ["Git activity up to date", "ok"], unavailable: ["Git activity unavailable", "warning"] };
const CANDIDATES = new Set(["mention-candidate", "decision-request-candidate"]);
function node(parent, tag, text, className = "") {
  const element = parent.ownerDocument.createElement(tag); element.className = className;
  if (text !== undefined) element.textContent = text; parent.appendChild(element); return element;
}
function glyph(parent, name, className = "orbit-notify-glyph") {
  const element = node(parent, "span", undefined, className); element.setAttribute("aria-hidden", "true");
  try { setIcon(element, name); } catch { /* Icons are decoration. */ }
  return element;
}
const memberList = api => { try { return api?.getMembers?.() || []; } catch { return []; } };
const basename = path => path.split("/").at(-1).replace(/\.md$/i, "");
const platform = () => (Platform?.isMacOS ? "mac" : Platform?.isWin ? "windows" : "other");
const record = (api, kind, id) => { try { return id ? api?.get?.(kind, id) || null : null; } catch { return null; } };
// The review UI shared with Board and Decisions (state and round chips, step buttons, the trajectory), loaded on first use.
const reviewUi = () => require("../../orbit-collab-core/trajectory");
// A shown to-do as the account remembers it: what its row needs to render and open once its reminder is gone. The
// account copy (shareable) is content-free: IDs, paths, a category and Identity's reason code. Titles are the member's
// own view of shared records and stay in this device's title cache.
function snapshotOf(id, item) {
  if (!HASH.test(id) || !item || typeof item !== "object" || !["task", "decision", "document", "page", "sync"].includes(item.kind) || typeof item.targetId !== "string" || !Number.isSafeInteger(item.at)) return null;
  const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");
  const result = { id, kind: item.kind, category: text(item.category, 64), title: text(item.title, 300), targetId: text(item.targetId, 1024), sourcePath: text(item.sourcePath, 1024),
    due: text(item.due, 40), commentId: text(item.commentId, 256), sender: validLogin(item.sender) ? item.sender : "", reason: text(item.reason, 200), at: item.at };
  if (Number.isSafeInteger(item.archivedAt)) result.archivedAt = item.archivedAt;
  if (item.acknowledged === true) result.acknowledged = true;
  return result;
}
const shareable = ({ id, title, at, archivedAt, ...rest }) => Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== "" && value !== undefined));
function dueText(value) {
  const date = /^\d{4}-\d\d-\d\d$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  if (!value || Number.isNaN(date.getTime())) return value || "";
  try { return new Intl.DateTimeFormat(language(), value.length > 10 ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" }).format(date); }
  catch { return value; }
}
async function readGitHeadSignature(root, extraPath = "") {
  if (typeof root !== "string" || !root) return "";
  const io = fs.promises;
  const read = async file => { try { return await io.readFile(file, "utf8"); } catch { return ""; } };
  const stat = async file => { try { const s = await io.stat(file); return `${s.mtimeMs}:${s.size}`; } catch { return "-"; } };
  let dir = paths.join(root, ".git");
  try {
    const info = await io.stat(dir);
    if (!info.isDirectory()) {
      const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(await read(dir))?.[1];
      dir = pointer ? paths.resolve(root, pointer) : "";
    }
  } catch { dir = ""; }
  const extraStamp = extraPath ? await stat(paths.join(root, extraPath)) : "";
  if (!dir) return "";
  const common = await read(paths.join(dir, "commondir")), shared = common.trim() ? paths.resolve(dir, common.trim()) : dir;
  const head = await read(paths.join(dir, "HEAD")), ref = /^ref:\s*(\S+)\s*$/.exec(head)?.[1];
  const parts = [dir, head.trim(), ...(extraPath ? [extraStamp] : [])];
  if (ref && /^refs\/[^\0\r\n\\]+$/.test(ref) && ref.split("/").every(p => p && p !== "." && p !== "..")) {
    for (const base of new Set([dir, shared])) parts.push((await read(paths.join(base, ...ref.split("/")))).trim());
  }
  parts.push(await stat(paths.join(shared, "packed-refs")));
  return parts.join("|");
}
module.exports = { VIEW, DEVICE, RELEASES, HOUR, DAY, NAME, ITEM, SHARE_MIN, SHARE_MAX, PANE_ID, SEEN_MAX, PANE_MIN, PANE_STEP, PANES, isMention, isNews, isAcceptance, ARCHIVE_KEEP, SNAPSHOT_MAX, SNAPSHOT_TOUCH, HASH, SETTINGS_URL, NEEDS, STEPS, FEED_STATUS, CANDIDATES, node, glyph, memberList, basename, platform, record, reviewUi, snapshotOf, shareable, dueText, readGitHeadSignature };
