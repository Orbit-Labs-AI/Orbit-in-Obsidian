"use strict";
const { Plugin, ItemView, PluginSettingTab, Setting, Notice, Menu, Modal, Component, MarkdownRenderer, Keymap, Platform, TFile, setIcon, parseYaml } = require("obsidian");
const { createNotifier } = require("../../orbit-collab-core/native-notification");
const { documentLifecycle, deletedDocument, deletedThread, boundDecision } = require("../../orbit-collab-core/notifications");
const { NotificationDelivery, initialState, validRows, displayName, activityText, reminderText, quote, plainText, plainTitle, rowId, cluster, KINDS, ACCEPTANCE } = require("../../orbit-collab-core/notifications");
const { TODO_SECTIONS, ACTIVITY_SECTIONS, MENTION_CATEGORIES, NEWS_CATEGORIES, MENTION_REASONS, todoSection, activitySection } = require("../../orbit-collab-core/notify-sections");
const { revealChange } = require("../../orbit-collab-core/changes");
const { archivedPath, protectedPath, safePath, mentionSpans, splitFrontmatter } = require("../../orbit-collab-core/markdown");
const { mayResend, notifyRound, lineKey } = require("../../orbit-collab-core/activity");
const { configurePermissions } = require("../../orbit-collab-core/permissions");
const { validLogin, decisionState } = require("../../orbit-collab-core/core");
const { digest } = require("../../orbit-collab-core/markdown");
const { place, inStore, recordFile, followLayout } = require("../../orbit-collab-core/store-layout");
const { teamConfigPath, rootNames } = require("../../orbit-collab-core/vault-paths");
const { AccountState, deviceIdOf, reloadAccountStates } = require("../../orbit-collab-core/account-state");
const { revealInNote } = require("../../orbit-collab-core/reveal");
const { isPersonalTaskPath, parsePersonalTasks } = require("../../orbit-collab-core/personal-tasks");
const { t, language, configureI18n } = require("../../orbit-collab-core/i18n");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { useGitLogger } = require("../../orbit-collab-core/git-history");
const { ActivityFeed } = require("./feed");
const VIEW = "orbit-notify-inbox", PAGE = 200, DEVICE = "orbit-notify-device", HOUR = 3600000, DAY = 86400000, NAME = "\u0001", ITEM = "\u0002";
// Panes: a section's share of the height stays within these bounds, and an open pane is never dragged below PANE_MIN
// pixels (the kit's min-height); first-seen times are kept for this many rows.
const SHARE_MIN = 0.05, SHARE_MAX = 20, PANE_ID = /^[a-z]{1,16}$/, SEEN_MAX = 2000, PANE_MIN = 104, PANE_STEP = 24;
// The section panes of each tab, the last one (Read, Archived) below them: label and chip tone.
const PANES = {
  todo: { sections: TODO_SECTIONS, last: "archived" }, activity: { sections: ACTIVITY_SECTIONS, last: "read" } };
const PANE_LABELS = { tasks: ["Tasks", "blue"], decisions: ["Decisions", "purple"], reviews: ["Reviews", "accent"], system: ["Sync & updates", "orange"],
  mentions: ["Mentions", "cyan"], comments: ["Comments", "pink"], edits: ["Edits", "yellow"], updates: ["Updates", "blue"], read: ["Read", ""], archived: ["Archived", ""] };
// Activity cards: the kind chip of a row (its tone like To-do's), by reason first (mentions), then by kind.
const ACTIVITY_CHIPS = { comment: ["Comment", "pink"], edit: ["Changed", "yellow"], summary: ["Changed", "yellow"], assignment: ["Assigned", "blue"], task: ["Completed", "green"],
  decision: ["Decision", "purple"], agent: ["Agent", "accent"], release: ["Update", "accent"], notice: ["Notice", "gray"] };
function activityChip(row) {
  if (MENTION_CATEGORIES.includes(row.category) || MENTION_REASONS.includes(row.reason)) return row.reason === "decision-request" ? ["Request", "cyan"] : ["Mention", "cyan"];
  return ACTIVITY_CHIPS[row.kind] || ["Notice", "gray"];
}
// A mention reminder (Identity's), also from an older Identity whose comment mentions carried only a sender and a comment.
const isMention = row => MENTION_CATEGORIES.includes(row?.category) || (row?.category === undefined && Boolean(row?.sender && row?.commentId));
// A reminder that Activity shows instead of To-do: a mention, or news that nothing the reader does completes (a vote that
// ended at its deadline). Both are read and archived like activity rows.
const isNews = row => isMention(row) || NEWS_CATEGORIES.includes(row?.category);
// A task's to-do for its owner after an assignee submitted it for acceptance (Identity's reason; category `assignment`).
const isAcceptance = row => row?.category === "assignment" && row?.reason === ACCEPTANCE;
// Rows fold away in LEAVE_MS when they change section; read marks of to-dos that are no longer listed fade after two weeks.
const LEAVE_MS = 200;
// Refreshes wait until the member has not scrolled a list for SETTLE_MS; a same-identity outage (a Git checkout) keeps the
// list and retries every RETRY_MS, names itself in the header after STALL_MS and gives way to the error state after
// STALL_LIMIT (a lasting problem, such as a record no build can read, must be seen).
const SETTLE_MS = 400, RETRY_MS = 1500, STALL_MS = 4000, STALL_LIMIT = 30000;
// Archived to-dos stay 30 days; the snapshots that keep a finished to-do listed until it is archived are capped too.
const ARCHIVE_KEEP = 30 * DAY, SNAPSHOT_MAX = 500, SNAPSHOT_TOUCH = HOUR, HASH = /^[a-f0-9]{64}$/;
const PERMISSION = { granted: "System notifications: allowed", denied: "System notifications: blocked. Allow Obsidian in your system notification settings.",
  default: "System notifications: not enabled yet", unsupported: "System notifications are unavailable on this device." };
const KIND_SETTINGS = [
  ["mention", "Mentions and assignments", "Someone mentions you or @all, asks for your decision, or assigns a page or task to you."],
  ["task", "Task updates", "A task you created or assigned was completed."],
  ["comment", "Comments", "Comments on your text, pages, tasks or decisions, replies to you, and replies in threads you joined."],
  ["edit", "Edits", "Another member edits text you wrote or a page you own."],
  ["decision", "Decision results", "A decision you could vote on has an outcome."],
  ["review", "Agent page reviews", "An agent page waits for your review or re-review, or a reviewer asks for changes to your page."],
  ["agent", "Agent notices", "Your own agent session finished a task and asks you to review it."],
];
const REVIEW_FIELDS = ["operation", "summary", "paths", "decisions", "tasks", "key"];
// macOS and Windows decide whether banners appear at all; these open their notification settings (never a shell command).
const SETTINGS_URL = { mac: "x-apple.systempreferences:com.apple.Notifications-Settings.extension", windows: "ms-settings:notifications" };
const NEEDS = { mac: "System banners need macOS to allow Obsidian to send notifications.", windows: "System banners need Windows to allow Obsidian to send notifications.",
  other: "System banners need your system to allow Obsidian to send notifications." };
const STEPS = { mac: "Open System Settings → Notifications → Obsidian, turn on Allow notifications and choose the Banners style.",
  windows: "Open Settings → System → Notifications and turn on notifications for Obsidian.", other: "Allow Obsidian in your system notification settings." };
const QUIET_HOURS = { mac: "Focus modes hide banners while they are on.", windows: "Do not disturb hides banners while it is on.", other: "" };
const BANNER_STATUS = { confirmed: ["bell", "Banners confirmed", "ok"], untested: ["bell", "Banners not tested yet", "warning"], pending: ["bell", "Banner test sent", "warning"],
  missed: ["bell-off", "Banners not appearing", "warning"], off: ["bell-off", "Banners off", ""],
  default: ["bell-off", "System notifications off", "warning"], denied: ["bell-off", "System notifications blocked", "warning"],
  unsupported: ["bell-off", "No system notifications on this device", ""], unavailable: ["bell-off", "Banners unavailable", "warning"] };
const FEED_STATUS = { idle: ["Checking Git activity…", ""], ok: ["Git activity up to date", "ok"], unavailable: ["Git activity unavailable", "warning"] };
// To-do kinds: a highlighter chip per category (deadlines show their date, review pages their review state), and an order
// that puts deadlines and reviews first.
const TODO = { expired: ["Vote", "red", 0], deadline: ["Task", "orange", 1], "page-revise": ["Changes requested", "orange", 2], "page-review": ["Pending review", "accent", 2],
  "page-rereview": ["Revised", "blue", 2], "document-review": ["Page review", "green", 2], vote: ["Vote", "purple", 3], "decision-request-candidate": ["Mention", "cyan", 4],
  "comment-mention": ["Comment", "pink", 5], "mention-candidate": ["Mention", "cyan", 5], draft: ["Vote", "purple", 6], assignment: ["Task", "blue", 7],
  "sync-conflict": ["Sync conflict", "red", 0], "release-update": ["Update", "accent", 0] };
// A to-do whose work was completed or ended elsewhere stays listed with its state until the member archives it.
// `submitted`: the reader's task went to its owner for acceptance (in review), so the reader's part is handed in.
const ENDED = { completed: ["Completed", "green"], submitted: ["Submitted for acceptance", "purple"], ended: ["Ended", "gray"], unassigned: ["No longer assigned", "gray"], removed: ["Removed", "gray"] };
// A review to-do that left the list because its review moved on (a verdict, a revision, a new round) is never
// "completed": its card shows the review's state and round as they are now (endState "review").
const REVIEW_NOW = { pending: "Waiting for review in round {n}", "changes-requested": "Changes were requested in round {n}",
  revised: "Revised in round {n}, waiting for re-review", approved: "Approved in round {n}" };
const CANDIDATES = new Set(["mention-candidate", "decision-request-candidate"]);
const PRIORITY = { urgent: ["Urgent", "red"], high: ["High", "orange"], medium: ["Medium", "yellow"], low: ["Low", "gray"] };
// The state chip of a to-do's meta line: a task's status (Board's labels and tones) and a vote's phase (Decisions').
const TASK_STATUS = { backlog: ["Backlog", "gray"], todo: ["To do", "gray"], "in-progress": ["In progress", "yellow"], "in-review": ["In review", "purple"], done: ["Done", "green"], canceled: ["Canceled", "gray"] };
const VOTE_PHASE = { draft: ["Draft", "gray"], voting: ["Voting", "purple"], ended: ["Ended", "gray"], closed: ["Closed", "gray"] };
// A plain vote (one choice, no Other) with at most this many options is answered on the card; others open the dialog.
const OPTION_MAX = 6;
// Review steps on a review to-do, in button order, with their action names for api.actions(id).
const REVIEW_ACTIONS = { revised: "revised", approved: "approve", "changes-requested": "request-changes", pending: "reopen" };
const KIND_ICONS = { task: "list-todo", decision: "vote", page: "file-text", document: "message-square", notice: "triangle-alert", agent: "bot", sync: "git-merge", release: "package" };
const INTERACTIVE = "a, button, input, textarea, select, .orbit-mention, .orbit-person, [contenteditable]";
// Release records: `<tool>-v<version>.json` with exactly the fields below (CONTRACT, release records).
const RELEASE_FILE = /^([a-z0-9][a-z0-9-]{0,63})-v(\d{1,4}\.\d{1,4}\.\d{1,6})\.json$/;
const RELEASE_KEYS = "at,build,by,guide,notes,plugins,schema,summary,title,tool,version", PROMPT_MAX = 8000;
// A release's notes or guide page: an existing Markdown file outside archives, hidden and private folders.
function releasePage(app, path) {
  if (typeof path !== "string" || !safePath(path) || protectedPath(path) || archivedPath(path, app)) return null;
  const file = app.vault.getAbstractFileByPath(path);
  return file && file.extension === "md" && file.path === path ? file : null;
}
const compareVersions = (a, b) => { const x = String(a || "0").split(/[.+-]/).map(Number), y = String(b || "0").split(/[.+-]/).map(Number); for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return Math.sign(d); } return 0; };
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
// Whether the member selected text inside `element` (to copy it): then a click there is not a request to open. A selection
// elsewhere (in the note, which keeps its selection while the sidebar is clicked) does not count; before 0.1.0 it blocked
// every row's click.
function selectedIn(element) {
  try {
    const selection = element.ownerDocument.getSelection?.();
    if (!selection || selection.isCollapsed || !String(selection).trim()) return false;
    return element.contains(selection.anchorNode) || element.contains(selection.focusNode);
  } catch { return false; }
}
function node(parent, tag, text, className = "") {
  const element = parent.ownerDocument.createElement(tag); element.className = className;
  if (text !== undefined) element.textContent = text; parent.appendChild(element); return element;
}
function glyph(parent, name, className = "orbit-notify-glyph") {
  const element = node(parent, "span", undefined, className); element.setAttribute("aria-hidden", "true");
  try { setIcon(element, name); } catch { /* Icons are decoration. */ }
  return element;
}
// Quiet icon-only buttons: the label is the aria-label, which Obsidian also shows as the tooltip.
function iconButton(parent, name, label, onClick, className = "") {
  const element = node(parent, "button", undefined, `orbit-ui-icon-btn ${className}`.trim()); element.type = "button"; element.setAttribute("aria-label", t(label));
  try { setIcon(element, name); } catch { element.textContent = t(label); }
  element.addEventListener("click", event => { event.stopPropagation(); onClick(event); }); return element;
}
function textButton(parent, label, onClick, className = "") {
  const element = node(parent, "button", t(label), `orbit-ui-btn mod-small ${className}`.trim()); element.type = "button";
  element.addEventListener("click", event => { event.stopPropagation(); onClick(event); }); return element;
}
const memberList = api => { try { return api?.getMembers?.() || []; } catch { return []; } };
const basename = path => path.split("/").at(-1).replace(/\.md$/i, "");
const platform = () => (Platform?.isMacOS ? "mac" : Platform?.isWin ? "windows" : "other");
const record = (api, kind, id) => { try { return id ? api?.get?.(kind, id) || null : null; } catch { return null; } };
const reduced = element => Boolean(element.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
// The review UI shared with Board and Decisions (state and round chips, step buttons, the trajectory), loaded on first use.
const reviewUi = () => require("../../orbit-collab-core/trajectory");
// The navigation matrix shared with Identity's reminder service, and the excerpt builder, loaded on first use.
const navigation = () => require("../../orbit-collab-core/reminders");
const excerpts = () => require("./excerpts");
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
// Task and decision reminders renew under new IDs (a deadline turning overdue, the next step of an unanswered vote): their
// archive also holds for the subject, a digest of kind, record and category.
function subjectKey(row) {
  if (!row || !["task", "decision"].includes(row.kind) || typeof row.targetId !== "string" || !row.targetId) return "";
  // A task's acceptance is a new subject: archiving the task's earlier assignment to-do never hides it.
  return digest(JSON.stringify([row.kind, row.targetId, row.category || "", ...(isAcceptance(row) ? ["acceptance"] : [])]));
}
// The account state's interface over memory, for a session without a device ID (Identity not ready yet).
function memoryStore() {
  const values = new Map(), stamps = new Map();
  const put = (key, value, at = Date.now()) => { if (value === null) { values.delete(key); stamps.set(key, at); } else { values.set(key, value); stamps.set(key, at); } };
  return { memory: true, load: async () => {}, get: key => values.get(key), has: key => values.has(key), stamp: key => stamps.get(key) || 0,
    entries: (prefix = "") => new Map([...values].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, { value, at: stamps.get(key), device: "" }])),
    set: (key, value, at) => { put(key, value, at); return true; }, setMany: (object, at) => { for (const [key, value] of Object.entries(object)) put(key, value, at); return true; },
    delete: key => { put(key, null); return true; }, touch: () => false, flush: async () => {}, dispose: async () => {} };
}
function relativeTime(at, now = Date.now()) {
  const seconds = Math.round((at - now) / 1000), size = Math.abs(seconds);
  if (size < 45) return t("Just now");
  const [unit, span] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600]].find(([, span]) => size >= span) || ["minute", 60];
  try { return new Intl.RelativeTimeFormat(language(), { numeric: "auto" }).format(Math.round(seconds / span), unit); }
  catch { return new Date(at).toLocaleString(language()); }
}
function dueText(value) {
  const date = /^\d{4}-\d\d-\d\d$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  if (!value || Number.isNaN(date.getTime())) return value || "";
  try { return new Intl.DateTimeFormat(language(), value.length > 10 ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" }).format(date); }
  catch { return value; }
}
// A due date reads as urgent when it has passed (red) or comes within three days (orange).
function dueTone(value) {
  const day = String(value || "").slice(0, 10), key = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return "gray";
  const today = new Date(), soon = new Date(today); soon.setDate(soon.getDate() + 3);
  return day < key(today) ? "red" : day <= key(soon) ? "orange" : "gray";
}
function todoKind(row) {
  if (Object.hasOwn(TODO, row.category)) return TODO[row.category];
  return row.kind === "decision" ? TODO.vote : row.kind === "page" ? TODO["page-review"] : row.kind === "document" ? TODO["comment-mention"] : TODO.assignment;
}
const overdue = row => row.reason === "Overdue" || row.category === "expired";
const urgency = (a, b) => Number(overdue(b)) - Number(overdue(a)) || todoKind(a)[2] - todoKind(b)[2]
  || String(a.due || "9").localeCompare(String(b.due || "9")) || String(a.title).localeCompare(String(b.title));
function outcomeLabel(values) {
  const outcome = values?.outcome;
  if (!outcome || typeof outcome !== "string") return "";
  return values.options?.find(item => item.id === outcome)?.label || (outcome === "yes" ? t("Yes") : outcome === "no" ? t("No") : outcome === "other" ? t("Other") : t("Unavailable outcome"));
}
// A headline: the actor's name in bold and the item (a quoted title) emphasized. The template is translated with markers
// in their places, so word order follows the language; onItem makes the item a link to its topic.
function headline(parent, text, name, item, onItem = null) {
  for (const part of String(text).split(/([\u0001\u0002])/)) {
    if (part === NAME) node(parent, "strong", name, "orbit-notify-actor");
    else if (part === ITEM) {
      const element = node(parent, onItem ? "button" : "span", quote(item), "orbit-notify-item");
      if (onItem) { element.type = "button"; element.addEventListener("click", event => { event.stopPropagation(); onItem(event); }); }
    } else if (part) parent.appendChild(parent.ownerDocument.createTextNode(part));
  }
}
function banner(parent, tone, lines, actions = [], dismiss = null) {
  const box = node(parent, "div", undefined, "orbit-ui-banner orbit-notify-banner"); box.dataset.tone = tone; box.setAttribute("role", tone === "error" ? "alert" : "status");
  glyph(box, tone === "error" ? "circle-alert" : tone === "warning" ? "triangle-alert" : tone === "success" ? "circle-check" : "info", "");
  const body = node(box, "div", undefined, "orbit-notify-banner-body");
  for (const line of lines.filter(Boolean)) node(body, "p", line);
  if (actions.length) { const row = node(body, "div", undefined, "orbit-notify-banner-actions"); for (const [label, run, primary] of actions) textButton(row, label, event => run(event), primary ? "mod-primary" : ""); }
  if (dismiss) iconButton(box, "x", "Dismiss", dismiss, "mod-small orbit-notify-dismiss");
  return box;
}

class ReminderView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf); this.plugin = plugin; this.alive = false; this.generation = 0; this.shell = null; this.viewError = "";
    // Element IDs for aria-labelledby: Obsidian shows any aria-label, including a container's, as a hover tooltip.
    this.uid = `orbit-notify-${Math.random().toString(36).slice(2, 8)}`;
    // Excerpts: rendered boxes by row, text and source (`byRow`: a row's latest key, mounted at once on the next build).
    this.excerpts = new Map(); this.byRow = new Map(); this.bodies = new WeakMap(); this.texts = new Map(); this.expanded = new Set(); this.limits = {};
    // Motion between renders: the section each shown row was in and the fold-away in progress.
    this.shown = null; this.leaving = Promise.resolve(); this.viewNote = "";
    // What the list shows (the signature of its last build, before excerpts), when the member last scrolled it, whether a
    // pointer or finger holds it, and since when a same-identity refresh has waited for Identity.
    this.signature = ""; this.scrolled = 0; this.gripping = false; this.stalled = 0;
  }
  getViewType() { return VIEW; }
  getDisplayText() { return t("Orbit notifications"); }
  getIcon() { return "bell"; }
  async onOpen() {
    this.alive = true; this.contentEl.classList.add("orbit-notify-inbox");
    // Clamps are measured from the rendered height, again whenever wrapping or math changes it.
    if (typeof ResizeObserver === "function") this.observer = new ResizeObserver(entries => { for (const entry of entries) this.measure(this.bodies.get(entry.target)); });
    for (const name of ["orbit-collab:changed", "orbit-workspace:changed", "orbit-identity:changed", "orbit-comments:changed", "orbit-reviews:changed", "orbit-notify:changed", "orbit-sync:changed", "orbit-moves:changed"]) this.registerEvent(this.app.workspace.on(name, () => this.queue()));
    // A panel that is not shown (a collapsed sidebar, another tab in front, a hidden window) redraws once it shows (0.1.0).
    const shown = () => { if (this.dirty && this.visible()) this.queue(); };
    for (const name of ["layout-change", "active-leaf-change", "resize"]) this.registerEvent(this.app.workspace.on(name, shown));
    const doc = this.contentEl.ownerDocument;
    if (doc) this.registerDomEvent(doc, "visibilitychange", shown);
    await this.render();
  }
  // Refreshes are batched, and wait while the member scrolls (wheel, scroll, touch or a held scrollbar) until it settles.
  visible() {
    const element = this.contentEl;
    try { return element.isConnected !== false && (typeof element.isShown !== "function" || element.isShown()) && element.ownerDocument?.hidden !== true; } catch { return true; }
  }
  queue(delay = 60) {
    if (!this.alive) return;
    if (!this.visible()) { this.dirty = true; clearTimeout(this.timer); return; }
    this.dirty = false;
    clearTimeout(this.timer); this.timer = setTimeout(() => { const wait = this.busy(); if (wait > 0) this.queue(wait); else void this.render(); }, delay);
  }
  // A hold whose release never arrived (the pointer left the window) stops counting after 10 seconds without movement.
  // A press on a row (until its click) holds a redraw back too: a redraw between press and release replaced the row, and
  // the click never arrived (0.1.0).
  busy() { const idle = Date.now() - this.scrolled; return (this.gripping || this.pressing) && idle < 10000 ? SETTLE_MS : Math.max(0, SETTLE_MS - idle); }
  // `immediate`: the member's own step (a tab, a fold, Show older) draws at once, even right after a scroll.
  async render(immediate = false) {
    const generation = ++this.generation;
    // Another identity's rows never stay visible, and nothing stays once Identity is gone. The same identity's rows stay
    // while Identity is briefly unhealthy (a Git pull reports diagnostics for a moment); the view retries instead.
    let live = null, liveActor = null, healthy = false;
    const read = () => { try { live = this.plugin.provider(); liveActor = live?.getActor() || null; } catch { live = null; liveActor = null; /* Unloading provider. */ } };
    const kept = () => { read(); return Boolean(live && liveActor && liveActor === this.actor && this.shell?.list.isConnected && this.signature) && !(this.stalled && Date.now() - this.stalled > STALL_LIMIT); };
    read(); try { healthy = this.plugin.current(liveActor, live); } catch { healthy = false; }
    if (!healthy && kept()) return this.stall();
    if (!live || liveActor !== this.actor) this.wipe();
    let rows = [], error = "", actor, api;
    try { ({ rows, actor, api } = await this.plugin.snapshot()); }
    catch { error = "Enable matching Orbit Identity and resolve its diagnostics to read notifications."; }
    if (!this.alive || generation !== this.generation) return;
    if (error && kept()) return this.stall();
    if (actor !== this.actor) this.wipe();
    this.actor = actor; this.stalled = 0; clearTimeout(this.retryTimer);
    const shell = this.shell?.list.isConnected ? this.shell : (this.shell = this.build()), plugin = this.plugin, now = Date.now();
    // Activity: the feed's entries and the mention reminders it has no row for, newest first.
    const activity = error ? [] : plugin.activityEntries(actor, api, rows);
    // Open to-dos (listed now, or finished elsewhere and not archived yet) newest first, by when this device first showed
    // them; archived ones by when they were archived.
    const lists = error ? { open: [], archived: [] } : plugin.todoList(rows, api, actor, now);
    const seen = error ? new Map() : plugin.arrivals(actor, lists.open);
    // Overdue to-dos come first in their pane (the maintainer's choice, 2026-10-29); otherwise newest first.
    const late = row => !row.ended && overdue(row);
    const todo = lists.open.map(row => ({ ...row, at: seen.get(row.id) })).sort((a, b) => Number(late(b)) - Number(late(a)) || b.at - a.at || urgency(a, b));
    const data = { actor, api, error, activity, todo, archived: lists.archived, tab: plugin.tab(), unread: activity.filter(row => !row.read).length,
      todoUnread: todo.filter(row => !plugin.todoRead(row.id)).length, roster: memberList(api), failed: error ? 0 : plugin.failures(actor), generation };
    this.renderHeader(shell, data); this.renderStatus(shell, data);
    // A refresh that arrives while the member scrolls waits until the list settles (the header is already current).
    if (!immediate && this.busy() > 0) { this.queue(this.busy()); return; }
    await this.depart(shell.list, data);
    if (!this.alive || generation !== this.generation) return;
    this.renderList(shell, data);
  }
  wipe() { this.contentEl.replaceChildren(); this.shell = null; this.forget(); }
  // Identity is briefly unavailable for the identity shown: keep every row and its state, retry, and say so in the header
  // only when it lasts.
  stall() {
    this.stalled ||= Date.now(); clearTimeout(this.retryTimer); this.retryTimer = setTimeout(() => this.queue(), RETRY_MS);
    const status = this.shell?.status;
    if (!status || Date.now() - this.stalled < STALL_MS || status.querySelector(".is-stalled")) return;
    const item = node(status, "span", undefined, "orbit-notify-status-item is-warning is-stalled"); glyph(item, "loader", "");
    node(item, "span", t("Waiting for Orbit Identity. The list updates when it is ready.")); status.hidden = false;
  }
  build() {
    const root = this.contentEl; root.replaceChildren();
    const header = node(root, "div", undefined, "orbit-notify-header"), bar = node(header, "div", undefined, "orbit-notify-titlebar");
    const title = node(bar, "h2", undefined, "orbit-notify-title"); node(title, "span", t("Notifications"));
    const count = node(title, "span", "", "orbit-ui-count mod-accent");
    node(bar, "span", undefined, "orbit-ui-spacer");
    // Marks the open tab's items read: activity rows, or to-dos on this device.
    const readAll = iconButton(bar, "check-check", "Mark all as read", event => this.act(event.currentTarget, () => (this.plugin.tab() === "todo" ? this.plugin.markAllTodosRead() : this.plugin.markAllRead())));
    const refresh = iconButton(bar, "refresh-cw", "Refresh", event => this.act(event.currentTarget, () => this.plugin.refresh({ force: true })), "orbit-notify-refresh");
    iconButton(bar, "settings", "Notification settings", event => this.act(event.currentTarget, () => this.plugin.openSettings()));
    const strip = node(header, "div", undefined, "orbit-ui-segmented orbit-notify-tabs"); strip.setAttribute("role", "tablist");
    const tab = (id, label) => {
      const element = node(strip, "button"); element.type = "button"; element.dataset.tab = id; element.id = `${this.uid}-tab-${id}`;
      element.setAttribute("role", "tab"); element.setAttribute("aria-controls", `${this.uid}-list`);
      node(element, "span", t(label)); const badge = node(element, "span", "", "orbit-ui-count");
      element.addEventListener("click", () => this.select(id)); return { element, badge };
    };
    const tabs = { activity: tab("activity", "Activity"), todo: tab("todo", "To-do") };
    strip.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault(); const next = this.plugin.tab() === "todo" ? "activity" : "todo";
      this.select(next); tabs[next].element.focus();
    });
    const status = node(header, "div", undefined, "orbit-notify-status"), attention = node(header, "div", undefined, "orbit-notify-attention");
    const list = node(root, "div", undefined, "orbit-notify-list"); list.id = `${this.uid}-list`; list.setAttribute("role", "tabpanel");
    this.wire(list);
    return { count, readAll, refresh, tabs, status, attention, list };
  }
  // Links inside rendered excerpts open in the workspace (with hover previews); arrow keys move between rows.
  wire(list) {
    const source = target => target.closest?.(".orbit-notify-row")?.dataset.source || "";
    // Scrolling (wheel, momentum, touch, a held scrollbar) holds refreshes back until it settles (queue).
    const moved = () => { this.scrolled = Date.now(); };
    for (const name of ["wheel", "scroll", "touchmove"]) list.addEventListener(name, moved, { capture: true, passive: true });
    const release = () => { if (this.gripping) { this.gripping = false; moved(); } };
    list.addEventListener("touchstart", () => { this.gripping = true; moved(); }, { passive: true });
    for (const name of ["touchend", "touchcancel"]) list.addEventListener(name, release, { passive: true });
    list.addEventListener("pointerdown", () => {
      this.pressing = true; moved();
      const doc = list.ownerDocument, up = () => { doc.removeEventListener("pointerup", up, true); doc.removeEventListener("pointercancel", up, true); setTimeout(() => { this.pressing = false; }, 0); };
      doc.addEventListener("pointerup", up, true); doc.addEventListener("pointercancel", up, true);
    }, { capture: true });
    list.addEventListener("pointerdown", event => {
      // A press on a scrollbar: the pointer is past the pane's content box (scrollbars are not part of clientWidth).
      const box = event.target;
      if (typeof box?.matches !== "function" || !box.matches(".orbit-ui-pane-body, .orbit-notify-list") || event.offsetX < box.clientWidth) return;
      this.gripping = true; moved();
      const doc = list.ownerDocument, up = () => { doc.removeEventListener("pointerup", up, true); doc.removeEventListener("pointercancel", up, true); release(); };
      doc.addEventListener("pointerup", up, true); doc.addEventListener("pointercancel", up, true);
    });
    list.addEventListener("click", event => {
      const link = event.target.closest?.("a.internal-link");
      if (!link) return;
      event.preventDefault(); event.stopPropagation();
      void this.app.workspace.openLinkText(link.dataset.href || link.getAttribute("href") || "", source(link), Keymap?.isModEvent?.(event) || false);
    });
    list.addEventListener("mouseover", event => {
      const link = event.target.closest?.("a.internal-link");
      if (link) this.app.workspace.trigger("hover-link", { event, source: VIEW, hoverParent: this, targetEl: link, linktext: link.dataset.href || link.getAttribute("href") || "", sourcePath: source(link) });
    });
    list.addEventListener("keydown", event => {
      const row = event.target.closest?.(".orbit-notify-row");
      if (!row || event.target !== row || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      const rows = [...list.querySelectorAll(".orbit-notify-row")].filter(item => item.getClientRects().length), index = rows.indexOf(row);
      const next = event.key === "Home" ? rows[0] : event.key === "End" ? rows.at(-1) : rows[index + (event.key === "ArrowDown" ? 1 : -1)];
      if (next) { event.preventDefault(); next.focus(); }
    });
  }
  select(id) {
    if (this.plugin.tab() === id) return;
    this.plugin.setTab(id); void this.render(true);
  }
  // The title counts everything unread; each tab counts its own unread items.
  renderHeader(shell, data) {
    const total = data.unread + data.todoUnread;
    shell.count.textContent = total ? String(total) : ""; shell.count.hidden = !total;
    shell.count.setAttribute("aria-label", t("{count} unread", { count: total }));
    shell.readAll.disabled = !(data.tab === "todo" ? data.todoUnread : data.unread);
    for (const [id, { element, badge }] of Object.entries(shell.tabs)) {
      const selected = id === data.tab, count = id === "todo" ? data.todoUnread : data.unread;
      element.classList.toggle("is-active", selected); element.setAttribute("aria-selected", String(selected)); element.tabIndex = selected ? 0 : -1;
      badge.textContent = count ? String(count) : ""; badge.hidden = !count;
    }
    shell.list.setAttribute("aria-labelledby", `${this.uid}-tab-${data.tab}`);
  }
  // A calm header: the status line appears only when a state needs a look (banners not confirmed, Git activity not up
  // to date, history still loading); a kit banner only when something needs action.
  renderStatus(shell, data) {
    const { status, attention } = shell, plugin = this.plugin; status.replaceChildren(); attention.replaceChildren();
    const item = (icon, text, tone, title = "") => {
      const element = node(status, "span", undefined, `orbit-notify-status-item${tone ? ` is-${tone}` : ""}`); glyph(element, icon, "");
      node(element, "span", t(text)); if (title) element.title = title;
    };
    const state = plugin.bannerState(), [icon, text, tone] = BANNER_STATUS[state] || BANNER_STATUS.unavailable;
    if (tone === "warning") item(icon, text, tone);
    const feed = FEED_STATUS[plugin.feed?.status?.state] || FEED_STATUS.idle;
    // Account state that could not be written (or had to drop old entries) stays visible until a write succeeds.
    const accountError = plugin.account?.store?.lastError;
    if (accountError) item("cloud-off", "Your read marks could not be saved for your other devices", "warning", String(accountError?.message || accountError));
    if (plugin.feed?.status?.catchingUp) item("history", "Loading the last 30 days of activity…", "", plugin.feedDetails());
    else if (feed[1] !== "ok") item("git-branch", feed[0], feed[1], plugin.feedDetails());
    status.hidden = !status.childElementCount;
    for (const notice of this.notices(data, state)) banner(attention, notice.tone, notice.lines, notice.actions || [], notice.dismiss || null);
  }
  notices(data, state) {
    const plugin = this.plugin, os = platform(), list = [];
    const action = (label, task, primary = false) => [label, event => this.act(event.currentTarget, task), primary];
    const settings = (primary = false) => (SETTINGS_URL[os] ? [action("Open System Settings", () => plugin.openSystemSettings(), primary)] : []);
    if (data.error) return [{ tone: "error", lines: [t(data.error)] }];
    if (this.viewError) list.push({ tone: "error", lines: [t(this.viewError)], dismiss: () => { this.viewError = ""; this.queue(); } });
    // A navigation that could not land on the exact place says where it went instead, in one line.
    if (this.viewNote) list.push({ tone: "info", lines: [this.viewNote], dismiss: () => { this.viewNote = ""; this.queue(); } });
    if (plugin.lastError && plugin.lastError !== this.viewError) list.push({ tone: "error", lines: [t(plugin.lastError)], dismiss: () => { plugin.lastError = ""; this.queue(); } });
    if (state === "default") list.push({ tone: "info", lines: [t("System notifications are not on yet. Turn them on to get a banner when someone mentions or replies to you.")], actions: [action("Enable system notifications", () => plugin.permission(), true)] });
    else if (state === "denied") list.push({ tone: "warning", lines: [t("Obsidian is not allowed to send notifications."), t(STEPS[os])], actions: settings(true) });
    else if (state === "pending") list.push({ tone: "info", lines: [t("Test banner sent. Did you see it?")], actions: [action("I saw it", () => plugin.confirmBanner(true), true), action("I did not", () => plugin.confirmBanner(false))] });
    else if (state === "missed") list.push({ tone: "warning", lines: [t(STEPS[os]), QUIET_HOURS[os] && t(QUIET_HOURS[os])], actions: [...settings(true), action("Test again", () => plugin.sendTest())] });
    else if (state === "untested") list.push({ tone: "info", lines: [t(NEEDS[os]), t("Send a test banner once to check this device.")], actions: [action("Send test banner", () => plugin.sendTest(), true), ...settings()] });
    if (data.failed) list.push({ tone: "warning", lines: [t("{count} banners could not be sent. The notifications are still here.", { count: data.failed })], actions: [action("Retry", () => plugin.retry(), true)] });
    if (plugin.feed?.status?.state === "unavailable") list.push({ tone: "warning", lines: [t("Git activity is unavailable. Reminders still arrive."), t(plugin.feed.status.reason)], actions: [action("Retry", () => plugin.refresh({ force: true }))] });
    return list;
  }
  // Header and banner actions: busy while running, errors in the view's own status area (never a corner toast).
  act(control, task) {
    if (control) { control.disabled = true; control.setAttribute("aria-busy", "true"); control.classList.add("is-busy"); }
    this.viewError = "";
    void (async () => {
      try { await task(); }
      catch (error) { if (this.alive) this.viewError = error?.message || "Orbit notifications are unavailable."; }
      finally {
        if (control) { control.disabled = false; control.removeAttribute("aria-busy"); control.classList.remove("is-busy"); }
        this.queue();
      }
    })();
  }
  // Row actions recheck the identity, show progress on their control and report failures inline, next to the row.
  rowAction(actor, api, error, callback) {
    return event => {
      const control = event?.currentTarget; if (control) { control.setAttribute("aria-busy", "true"); if ("disabled" in control) control.disabled = true; }
      error.textContent = "";
      void (async () => {
        try {
          if (!this.plugin.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
          const result = await callback(control);
          if (typeof result?.note === "string" && this.alive) this.viewNote = result.note;
          this.plugin.changed();
        } catch (failure) { if (this.alive) this.live(error, ".orbit-notify-row-error").textContent = t(failure?.message || "Orbit notifications are unavailable."); }
        finally { if (control) { control.removeAttribute("aria-busy"); if ("disabled" in control) control.disabled = false; } }
      })();
    };
  }
  // The same element in the row as it is now: a render may replace a row while a dialog or picker it opened is still open.
  live(element, selector) {
    if (element.isConnected) return element;
    const id = element.closest?.(".orbit-notify-row")?.dataset.id;
    const row = id && [...(this.shell?.list.querySelectorAll(".orbit-notify-row") || [])].find(item => item.dataset.id === id);
    return row?.querySelector(selector) || element;
  }
  // Rows that leave their pane (read, archived, restored) fold away before the list is replaced, so the rows below close
  // the gap instead of jumping. Nothing moves when reduced motion is preferred.
  async depart(list, data) {
    if (data.error || list.dataset.tab !== data.tab || reduced(list)) return this.leaving;
    const sections = this.sections(data), rows = [...list.querySelectorAll(".orbit-notify-row[data-section]")]
      .filter(row => !row.classList.contains("is-leaving") && row.getClientRects().length && sections.get(row.dataset.id) !== row.dataset.section);
    if (rows.length) {
      for (const row of rows) row.style.height = `${row.offsetHeight}px`;
      void list.offsetHeight;
      for (const row of rows) row.classList.add("is-leaving");
      this.leaving = new Promise(resolve => setTimeout(resolve, LEAVE_MS));
    }
    return this.leaving;
  }
  // The pane each row belongs to in this render. A to-do keeps its place when it is read; only archiving and restoring
  // move it. An activity row moves to Read when it is read or archived.
  sections(data) {
    const map = new Map();
    if (data.tab === "todo") { for (const row of data.todo) map.set(row.id, todoSection(row)); for (const row of data.archived) map.set(row.id, "archived"); }
    else for (const row of data.activity) map.set(row.id, row.read ? "read" : activitySection(row));
    return map;
  }
  // The list is built off-screen first. A build identical to what is shown (same rows, texts, relative times, folds, limits
  // and the same Identity API) leaves the DOM, the menus and the excerpts as they are, so a sync that changed nothing
  // never touches the list; only the excerpts are checked again. Otherwise each row gets its cached excerpt before the
  // swap (heights are final), and every pane keeps its place by the first visible row.
  renderList(shell, data) {
    const list = shell.list, doc = list.ownerDocument, menus = this.menus, holder = doc.createElement("div"), fills = [];
    this.menus = new Map();
    if (data.error) node(holder, "div", t("Notifications appear here once Orbit Identity is ready."), "orbit-ui-empty");
    else this.renderPanes(holder, data, fills);
    const signature = `${data.tab}\u0000${data.error}\u0000${holder.innerHTML}`;
    if (signature === this.signature && data.api === this.shownApi && list.dataset.tab === (data.error ? "" : data.tab)) {
      this.menus = menus;
      // Rows a superseded refresh began to fold away (depart) are still in their section: show them again.
      for (const row of list.querySelectorAll(".orbit-notify-row.is-leaving")) { row.classList.remove("is-leaving"); row.style.height = ""; }
      const live = new Map([...list.querySelectorAll(".orbit-notify-row")].map(row => [row.dataset.id, row]));
      return this.settle(data, fills.map(fill => ({ ...fill, slot: live.get(fill.row.id)?.querySelector(".orbit-notify-excerpt-slot") || fill.slot })));
    }
    const active = doc.activeElement, focus = list.contains(active) ? this.focusPoint(list, active) : null;
    // Positions are read before excerpts move into the new rows.
    const places = list.dataset.tab === data.tab ? this.places(list) : new Map(), top = list.scrollTop;
    for (const fill of fills) this.cached(fill.slot, fill.row.id);
    list.replaceChildren(...holder.childNodes); list.dataset.tab = data.error ? "" : data.tab;
    this.signature = signature; this.shownApi = data.api;
    if (top) list.scrollTop = top;
    this.restore(list, places);
    this.arrive(list, data.tab);
    if (focus) this.refocus(list, focus);
    this.settle(data, fills);
  }
  // Live excerpts resolve after the swap; a changed text renders once and replaces the cached box. Excerpts of this render
  // are kept; the rest unload once every excerpt of this render has settled.
  settle(data, fills) {
    const done = fills.map(({ slot, row, todo }) => this.fill(slot, row, data, todo));
    void Promise.allSettled(done).then(() => { if (data.generation === this.generation) this.sweep(data.generation); });
  }
  // Each scrolled pane's first visible row and its offset from the pane's top, with the raw scrollTop as the fallback.
  places(list) {
    const map = new Map();
    for (const pane of list.querySelectorAll(".orbit-ui-pane[data-pane]")) {
      const body = pane.querySelector(".orbit-ui-pane-body");
      if (!body?.scrollTop) continue;
      const edge = body.getBoundingClientRect().top;
      const row = [...body.querySelectorAll(".orbit-notify-row")].find(item => !item.classList.contains("is-leaving") && item.getBoundingClientRect().bottom > edge + 1);
      map.set(pane.dataset.pane, { top: body.scrollTop, id: row?.dataset.id || "", offset: row ? row.getBoundingClientRect().top - edge : 0 });
    }
    return map;
  }
  // Rows that arrive above (new activity at the top of Read) or leave there do not move what the member was reading.
  restore(list, places) {
    for (const pane of list.querySelectorAll(".orbit-ui-pane[data-pane]")) {
      const place = places.get(pane.dataset.pane), body = pane.querySelector(".orbit-ui-pane-body");
      if (!place || !body) continue;
      const row = place.id && [...body.querySelectorAll(".orbit-notify-row")].find(item => item.dataset.id === place.id);
      body.scrollTop = row ? row.getBoundingClientRect().top - body.getBoundingClientRect().top - place.offset : place.top;
    }
  }
  // Rows new to their section (just marked unread, or new arrivals) fade in; a tab's first render shows all at once.
  arrive(list, tab) {
    const previous = this.shown?.tab === tab ? this.shown.sections : null, sections = new Map();
    for (const row of list.querySelectorAll(".orbit-notify-row[data-section]")) {
      sections.set(row.dataset.id, row.dataset.section);
      if (previous && previous.get(row.dataset.id) !== row.dataset.section && !reduced(list)) row.classList.add("is-arriving");
    }
    this.shown = { tab, sections };
  }
  // Where keyboard focus was: a row (or one of its controls) with its neighbors, a pane's header or a divider.
  focusPoint(list, active) {
    const row = active.closest?.(".orbit-notify-row");
    if (!row) return ["pane", "divider"].includes(active.dataset?.action) ? { pane: active.dataset.pane || "", action: active.dataset.action } : null;
    const rows = [...list.querySelectorAll(".orbit-notify-row")].filter(item => item.getClientRects().length), index = rows.indexOf(row);
    return { id: row.dataset.id, section: row.dataset.section, action: active === row ? "" : active.dataset?.action || "", near: [rows[index + 1], rows[index - 1]].filter(Boolean).map(item => item.dataset.id) };
  }
  // Focus stays in the list: on the same row, else on a neighbor of a row that moved away, else on its pane's header.
  refocus(list, focus) {
    const header = pane => [...list.querySelectorAll('[data-action="pane"]')].find(item => item.dataset.pane === pane && item.tabIndex >= 0);
    if (focus.pane !== undefined) {
      const same = [...list.querySelectorAll(`[data-action="${focus.action}"]`)].find(item => item.dataset.pane === focus.pane && item.tabIndex >= 0);
      (same || header(focus.pane) || list.querySelector('[data-action="pane"][tabindex="0"]'))?.focus({ preventScroll: true }); return;
    }
    const visible = id => [...list.querySelectorAll(".orbit-notify-row")].find(item => item.dataset.id === id && item.getClientRects().length);
    const row = visible(focus.id);
    if (row) { ((focus.action && row.querySelector(`[data-action="${focus.action}"]`)) || row).focus({ preventScroll: true }); return; }
    (focus.near.map(visible).find(Boolean) || header(focus.section) || list.querySelector('[data-action="pane"][tabindex="0"]'))?.focus({ preventScroll: true });
  }
  empty(parent, icon, text) { const box = node(parent, "div", undefined, "orbit-ui-empty orbit-notify-empty"); glyph(box, icon, ""); node(box, "p", t(text)); }
  limit(key) { return this.limits[key] ?? PAGE; }
  more(parent, hidden, key) {
    if (hidden <= 0) return;
    const footer = node(parent, "div", undefined, "orbit-notify-footer");
    textButton(footer, "Show {count} older", () => { this.limits[key] = this.limit(key) + PAGE; void this.render(true); }, "mod-quiet").textContent = t("Show {count} older", { count: hidden });
  }
  // Both tabs are a stack of section panes (notify-sections.js) above their last pane, Read in Activity and Archived in
  // To-do. A pane is a header (chip, count, chevron) and a body that scrolls by itself, newest first. Empty panes fold to
  // their header; open panes share the height by the member's shares (equal by default); the last pane starts folded.
  // Folds and shares are this device's (Notify's device settings). Rows of a folded pane are drawn when it opens.
  renderPanes(parent, data, fills) {
    const tab = data.tab, todo = tab === "todo", plugin = this.plugin, { sections, last } = PANES[tab];
    const groups = new Map([...sections, last].map(id => [id, []]));
    if (todo) { for (const row of data.todo) groups.get(todoSection(row) || "tasks").push(row); groups.get(last).push(...data.archived); }
    else for (const entry of data.activity) groups.get(entry.read ? last : activitySection(entry))?.push(entry);
    const box = node(parent, "div", undefined, "orbit-ui-panes orbit-notify-panes");
    const draw = (list, row) => (todo ? this.todoRow(list, row, data, fills) : this.activityRow(list, row, data, fills));
    let opened = 0;
    for (const [id, rows] of groups) {
      if (box.childElementCount) this.divider(box, id);
      const open = rows.length > 0 && plugin.paneOpen(tab, id, id === last);
      const pane = node(box, "section", undefined, `orbit-ui-pane orbit-notify-pane${open ? "" : " is-folded"}${rows.length ? "" : " is-empty"}`);
      pane.dataset.pane = id; if (open) { pane.style.flexGrow = String(plugin.paneShare(tab, id)); opened++; }
      const header = this.paneHeader(pane, tab, id, rows.length, open), body = node(pane, "div", undefined, "orbit-ui-pane-body orbit-notify-pane-body");
      body.id = `${this.uid}-pane-${id}`; header.setAttribute("aria-controls", body.id);
      if (!open) continue;
      const list = node(body, "div", undefined, "orbit-notify-rows"); list.setAttribute("role", "list"); list.setAttribute("aria-labelledby", `${this.uid}-pane-title-${id}`);
      const key = `${tab}-${id}`, shown = rows.slice(0, this.limit(key));
      for (const row of shown) draw(list, row);
      this.more(body, rows.length - shown.length, key);
    }
    // With every pane folded, the free space says why.
    box.classList.toggle("is-collapsed", !opened);
    if (!opened) {
      const box$ = node(parent, "div", undefined, "orbit-notify-panes-empty");
      const any = [...groups.values()].some(rows => rows.length);
      if (todo) this.empty(box$, "circle-check", any ? "Nothing to do. Archived to-dos stay below for 30 days." : "Nothing to do: tasks assigned to you, votes and pages to review appear here.");
      else this.empty(box$, "bell", any ? "No unread activity." : "No new activity: mentions, replies and edits to your text appear here.");
    }
    this.resizable(box, tab);
  }
  // A pane's header folds or opens it (click, Enter or Space); an empty pane stays folded and is skipped by Tab.
  paneHeader(pane, tab, id, count, open) {
    const [label, tone] = PANE_LABELS[id] || [id, ""], header = node(pane, "div", undefined, "orbit-ui-pane-header orbit-notify-pane-header");
    header.dataset.action = "pane"; header.dataset.pane = id; header.setAttribute("role", "button"); header.setAttribute("aria-expanded", String(open));
    const title = node(header, "span", t(label), tone ? "orbit-ui-chip orbit-notify-pane-chip" : "orbit-ui-pane-title"); title.id = `${this.uid}-pane-title-${id}`;
    if (tone) title.dataset.tone = tone;
    node(header, "span", String(count), "orbit-ui-count");
    if (!count) { header.setAttribute("aria-disabled", "true"); header.tabIndex = -1; return header; }
    header.tabIndex = 0;
    const toggle = () => { this.plugin.setPaneOpen(tab, id, !open); void this.render(true); };
    header.addEventListener("click", toggle);
    header.addEventListener("keydown", event => { if ((event.key === "Enter" || event.key === " ") && event.target === header) { event.preventDefault(); toggle(); } });
    return header;
  }
  divider(box, id) {
    const line = node(box, "div", undefined, "orbit-ui-pane-divider"); line.dataset.action = "divider"; line.dataset.pane = id;
    line.setAttribute("role", "separator"); line.setAttribute("aria-orientation", "horizontal"); line.setAttribute("aria-label", t("Drag to resize the sections"));
    return line;
  }
  // A divider resizes the nearest open panes above and below it: drag it (Escape cancels), use the arrow keys, or
  // double-click it to share their height equally again. The new shares are saved when the drag ends.
  resizable(box, tab) {
    const panes = [...box.querySelectorAll(":scope > .orbit-ui-pane")], open = pane => !pane.classList.contains("is-folded");
    for (const line of box.querySelectorAll(":scope > .orbit-ui-pane-divider")) {
      const index = panes.indexOf(line.nextElementSibling), above = panes.slice(0, index).reverse().find(open), below = panes.slice(index).find(open);
      if (!above || !below) { line.classList.add("is-inert"); line.setAttribute("aria-hidden", "true"); continue; }
      line.tabIndex = 0; line.setAttribute("aria-valuemin", "0"); line.setAttribute("aria-valuemax", "100");
      const share = pane => Number(pane.style.flexGrow) || 1;
      const value = () => line.setAttribute("aria-valuenow", String(Math.round((100 * share(above)) / (share(above) + share(below)))));
      value();
      // Heights follow the shares (flex-basis 0), so a new height for the upper pane gives its new share of the pair.
      const resize = (start, delta) => {
        const total = start.a + start.b, sum = start.sa + start.sb, height = Math.min(Math.max(start.a + delta, PANE_MIN), Math.max(PANE_MIN, total - PANE_MIN));
        const next = Math.min(Math.max((sum * height) / total, SHARE_MIN), sum - SHARE_MIN);
        above.style.flexGrow = String(next); below.style.flexGrow = String(sum - next); value();
      };
      const measure = () => ({ a: above.getBoundingClientRect().height, b: below.getBoundingClientRect().height, sa: share(above), sb: share(below) });
      const save = () => this.plugin.setPaneShares(tab, { [above.dataset.pane]: share(above), [below.dataset.pane]: share(below) });
      line.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        event.preventDefault(); const start = measure(), y = event.clientY;
        try { line.setPointerCapture(event.pointerId); } catch { /* Moves still arrive while the pointer is over the line. */ }
        line.classList.add("is-dragging"); box.classList.add("is-resizing");
        const move = next => resize(start, next.clientY - y);
        const stop = commit => {
          line.removeEventListener("pointermove", move); line.removeEventListener("pointerup", up); line.removeEventListener("pointercancel", cancel); line.ownerDocument.removeEventListener("keydown", escape, true);
          line.classList.remove("is-dragging"); box.classList.remove("is-resizing");
          if (commit) save(); else { above.style.flexGrow = String(start.sa); below.style.flexGrow = String(start.sb); value(); }
        };
        const up = () => stop(true), cancel = () => stop(false);
        const escape = key => { if (key.key === "Escape") { key.preventDefault(); key.stopPropagation(); stop(false); } };
        line.addEventListener("pointermove", move); line.addEventListener("pointerup", up); line.addEventListener("pointercancel", cancel); line.ownerDocument.addEventListener("keydown", escape, true);
      });
      line.addEventListener("keydown", event => {
        if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault(); resize(measure(), event.key === "ArrowUp" ? -PANE_STEP : PANE_STEP); save();
      });
      line.addEventListener("dblclick", () => { const sum = share(above) + share(below); above.style.flexGrow = below.style.flexGrow = String(sum / 2); value(); save(); });
    }
  }
  row(parent, id, className, section) {
    const item = node(parent, "div", undefined, `orbit-notify-row ${className}`.trim()); item.dataset.id = id; item.dataset.section = section; item.tabIndex = 0; item.setAttribute("role", "listitem");
    return { item, lead: node(item, "div", undefined, "orbit-notify-lead"), main: node(item, "div", undefined, "orbit-notify-main") };
  }
  // Rows are named by their headline; aria-labelledby, because Obsidian shows every aria-label as a hover tooltip.
  label(item, line) { line.id = `${this.uid}-${item.dataset.id.slice(0, 16)}`; item.setAttribute("aria-labelledby", line.id); }
  // Body click opens; clicks on links, pills, buttons and selected text keep their own meaning.
  clickable(item, open) {
    item.addEventListener("click", event => {
      const hit = event.target.closest?.(INTERACTIVE);
      if ((hit && hit !== item && item.contains(hit)) || selectedIn(item)) return;
      open({ currentTarget: item });
    });
    item.addEventListener("keydown", event => { if (event.key === "Enter" && event.target === item) { event.preventDefault(); open({ currentTarget: item }); } });
  }
  // Context after the action: chips for priority, due dates and states; plain text for section, round and size.
  context(meta, parts = []) {
    for (const part of parts) {
      if (Array.isArray(part.size)) {
        const size = node(meta, "span", undefined, "orbit-notify-size"); size.title = t("{added} lines added, {removed} removed", { added: part.size[0], removed: part.size[1] });
        node(size, "span", `+${part.size[0]}`, "is-added"); node(size, "span", `−${part.size[1]}`, "is-removed"); continue;
      }
      const element = node(meta, "span", part.text, part.tone ? "orbit-ui-chip" : part.fluid ? "orbit-notify-fluid" : "");
      if (part.tone) element.dataset.tone = part.tone;
    }
  }
  // An activity card, in To-do's anatomy: the kind chip and the item (《note》 › heading, a task or a decision) as its
  // title; one meta line with who did what and when, and context (size, due date); a live excerpt (two lines, changed
  // words highlighted); Archive as the one action (it marks the row read and moves it to Read); the overflow menu. A
  // click opens the row's place and marks it read. A folded entry stands for its rows: opening or archiving covers them
  // all. A mention reminder (one the Git feed has no row for) reads and opens like its to-do did.
  activityRow(parent, row, data, fills) {
    const { actor, api } = data, plugin = this.plugin, reminder = row.reminder || null, ids = (row.rows || [row]).map(item => item.id);
    const facts = reminder ? plugin.facts(reminder, false, api) : plugin.facts(row, true, api), target = facts.target || { kind: reminder?.kind || "none" }, gone = Boolean(target.gone);
    const { item, lead, main } = this.row(parent, row.id, `is-card ${row.read ? "is-read" : "is-unread"}${gone ? " is-gone" : ""}`, row.read ? "read" : activitySection(row));
    if (!row.read) { const dot = node(lead, "span", undefined, "orbit-ui-dot orbit-notify-dot"); dot.setAttribute("aria-label", t("Unread")); dot.setAttribute("role", "img"); }
    lead.classList.add("is-slim");
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    // The row and its item go to the same place (the navigation matrix); a notice has nothing to open.
    const open = this.rowAction(actor, api, error, async () => {
      if (reminder) return plugin.openMention(actor, row, api);
      const result = await plugin.openActivity(actor, row.id, api); plugin.markActivity(ids, true); return result;
    });
    const archive = this.rowAction(actor, api, error, () => plugin.markActivity(ids, true)), unread = this.rowAction(actor, api, error, () => plugin.markActivity(ids, false));
    // Line 1: the kind chip and the item; the overflow button at the end.
    const top = node(main, "div", undefined, "orbit-notify-card-top"); main.insertBefore(top, error);
    const [chip, tone] = activityChip(row), pill = node(top, "span", t(chip), "orbit-ui-chip orbit-notify-kind"); pill.dataset.tone = tone;
    const title = node(top, "span", this.activityTitle(row, facts, target), "orbit-notify-card-title"); this.label(item, title);
    if (target.path) title.title = target.path;
    // Line 2: who did what, when, then context.
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta"); main.insertBefore(meta, error);
    if (row.kind !== "notice") {
      const phrase = node(meta, "span", undefined, "orbit-notify-phrase");
      if (reminder) headline(phrase, reminderText(reminder, NAME, "", facts), displayName(reminder.sender || facts.sender, data.roster, reminder.agent === true), "");
      else headline(phrase, activityText(row, NAME, "", facts), displayName(row.sender, data.roster, row.agent === true && row.kind !== "agent"), "");
    }
    const time = node(meta, "span", relativeTime(row.at), "orbit-notify-time"); time.title = new Date(row.at).toLocaleString(language());
    if (!reminder) this.context(meta, facts.context);
    if (row.count > 1 && row.kind !== "summary") node(meta, "span", t("+{count} more", { count: row.count - 1 }), "orbit-notify-more");
    if (gone) node(meta, "span", t("Content deleted"), "orbit-notify-gone");
    if (row.delivery === "failed") node(meta, "span", t("Banner not delivered"), "orbit-notify-warning");
    const slot = node(main, "div", undefined, "orbit-notify-excerpt-slot"); main.insertBefore(slot, error);
    const bar = node(main, "div", undefined, "orbit-notify-todo-actions"); main.insertBefore(bar, error);
    if (!row.read) textButton(bar, "Archive", archive, "mod-primary").dataset.action = "archive";
    else bar.remove();
    const menu = [];
    if (row.kind !== "notice") menu.push([reminder?.category === "comment-mention" || row.kind === "comment" ? "Reply" : "Open", reminder?.category === "comment-mention" || row.kind === "comment" ? "reply" : "arrow-up-right", () => open({}), "open"]);
    if (row.read) menu.push(["Mark as unread", "circle-dot", () => unread({}), "unread"]);
    else menu.push(["Archive", "archive", () => archive({}), "archive"]);
    this.overflow(main, menu, error);
    item.classList.add("has-overflow");
    if (row.kind !== "notice") this.clickable(item, open); else item.classList.add("is-static");
    if (reminder) fills.push({ slot, row: reminder, todo: true });
    else if (!gone) fills.push({ slot, row, todo: false });
  }
  // The card title of an activity row: the note (with the heading of the row's line), the task's or decision's title, a
  // release's title, or the notice itself.
  activityTitle(row, facts, target) {
    if (row.reminder) return plainTitle(facts.item || row.reminder.title || "", 120) || t("Untitled");
    if (row.kind === "notice") return activityText(row, "");
    if (target.unavailable && !target.gone) return t(target.kind === "task" ? "Task no longer available" : target.kind === "decision" ? "Decision no longer available" : "Page no longer available");
    const name = plainTitle(facts.note || facts.item || facts.title || "", 120);
    return (facts.section ? `${name} › ${facts.section}` : name) || t("Untitled");
  }
  // The meta line's page as a folder breadcrumb, or a note that the target is gone. It opens that target.
  topic(meta, target, open) {
    if (!target || target.kind === "none") return;
    if (target.unavailable) {
      if (!target.gone) node(meta, "span", t(target.kind === "task" ? "Task no longer available" : target.kind === "decision" ? "Decision no longer available" : "Page no longer available"), "orbit-notify-gone");
      return;
    }
    const link = node(meta, "button", undefined, "orbit-notify-topic"); link.type = "button";
    glyph(link, KIND_ICONS[target.kind] || "file-text", "");
    if (target.kind === "page") {
      const parts = target.path.replace(/\.md$/i, "").split("/");
      parts.forEach((part, index) => { if (index) node(link, "span", "›", "orbit-notify-crumb-sep"); node(link, "span", part, index < parts.length - 1 ? "orbit-notify-crumb-folder" : "orbit-notify-crumb-page"); });
      link.title = target.path;
    } else { node(link, "span", plainTitle(target.title, 120), "orbit-notify-crumb-page"); link.title = plainTitle(target.title, 300); }
    link.addEventListener("click", event => { event.stopPropagation(); open(event); });
  }
  // A to-do card: a kind chip (one tone per kind) and the item as its title, one meta line (who asked, due date, state),
  // one primary action, and an overflow menu for everything else. A sync conflict shows Orbit Sync's own conflict card.
  todoRow(parent, row, data, fills) {
    const { actor, api } = data, plugin = this.plugin, archived = Boolean(row.archivedAt), ended = row.ended || "", read = archived || plugin.todoRead(row.id);
    const facts = plugin.facts(row, false, api), person = row.sender || facts.sender;
    const [chip, tone] = todoKind(row), late = !ended && overdue(row), receipt = plugin.delivery?.receipt(actor, row.id), snoozed = !ended && !archived && receipt?.status === "snoozed" && receipt.until > Date.now();
    const { item, lead, main } = this.row(parent, row.id, `is-card is-todo ${read ? "is-read" : "is-unread"}${snoozed ? " is-snoozed" : ""}${ended || archived ? " is-ended" : ""}`, archived ? "archived" : todoSection(row) || "tasks");
    if (!read) { const dot = node(lead, "span", undefined, "orbit-ui-dot orbit-notify-dot"); dot.setAttribute("aria-label", t("Unread")); dot.setAttribute("role", "img"); }
    lead.classList.add("is-slim");
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    const menu = [];
    // Read, remind later and archive live in the overflow menu with the to-do's secondary steps.
    if (!archived) menu.push([read ? "Mark as unread" : "Mark as read", read ? "circle-dot" : "check", () => plugin.markTodos([row.id], !read), read ? "unread" : "read"]);
    if (!archived && !ended && row.kind !== "release") {
      menu.push(["Remind in 1 hour", "alarm-clock", () => this.rowAction(actor, api, error, () => plugin.snooze(row.id, HOUR, actor))({}), "remind-hour"]);
      menu.push(["Remind tomorrow", "alarm-clock", () => this.rowAction(actor, api, error, () => plugin.snooze(row.id, DAY, actor))({}), "remind-tomorrow"]);
    }
    const conflict = row.kind === "sync" && !ended && !archived ? plugin.syncApi() : null;
    if (typeof conflict?.renderConflict === "function") {
      // Orbit Sync's conflict card (title, both versions, the resolve actions); Notify adds only the dot and the menu.
      const box = node(main, "div", undefined, "orbit-notify-conflict"); main.insertBefore(box, error);
      try { conflict.renderConflict(box, row.targetId, { compact: true }); }
      catch { box.remove(); }
      if (box.isConnected && box.childElementCount) {
        menu.push(["Archive", "archive", () => this.rowAction(actor, api, error, () => plugin.archiveTodos([row.id], data.todo))({}), "archive"]);
        this.overflow(main, menu, error);
        item.classList.add("is-conflict"); item.tabIndex = -1;
        return;
      }
    }
    // Line 1: the kind chip and the item; the overflow button at the end.
    const top = node(main, "div", undefined, "orbit-notify-card-top"); main.insertBefore(top, error);
    // A review card shows the page's review as it is now (also once its to-do ended), and its round.
    const moved = row.kind === "page" && ended === "review", round = facts.review?.round || row.round || 1;
    const state = row.kind === "page" && (!ended || moved) ? facts.review?.state || (moved ? "" : row.review) || "" : "";
    if (state) reviewUi().stateChip(top, state);
    else { const pill = node(top, "span", row.category === "deadline" && row.due && !ended ? t("Due {date}", { date: dueText(row.due) }) : t(chip), "orbit-ui-chip orbit-notify-kind"); pill.dataset.tone = late ? "red" : tone; }
    const name = plainTitle(facts.item || row.title || t(chip), 120), title = node(top, "span", row.kind === "release" ? t("Update to {item}", { item: name }) : name, "orbit-notify-card-title");
    this.label(item, title);
    // Line 2: who and why, then context (due date, priority, round, state).
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta"); main.insertBefore(meta, error);
    const phrase = node(meta, "span", undefined, "orbit-notify-phrase");
    headline(phrase, moved && REVIEW_NOW[state] ? t(REVIEW_NOW[state], { n: round }) : reminderText(row, NAME, "", facts), displayName(person, data.roster, row.agent === true && !moved), "");
    if (ended && ENDED[ended]) { const pill = node(meta, "span", t(ENDED[ended][0]), "orbit-ui-chip"); pill.dataset.tone = ENDED[ended][1]; }
    // Every round is named, the first one too (Board names only later rounds); a moved card's line already says it.
    if (state && !moved) { const chip$ = node(meta, "span", t("Round {n}", { n: round }), "orbit-ui-chip orbit-review-round"); chip$.dataset.tone = "gray"; }
    this.context(meta, facts.context.filter(part => !(state && part.round)));
    if (snoozed) node(meta, "span", t("Snoozed until {time}", { time: dueText(new Date(receipt.until).toISOString()) }));
    if (archived) { const time = node(meta, "span", t("Archived {time}", { time: relativeTime(row.archivedAt) })); time.title = new Date(row.archivedAt).toLocaleString(language()); }
    // A task written in a note shows that note; other items already name their page.
    const path = row.kind === "task" && row.sourcePath && !isPersonalTaskPath(row.sourcePath) && !row.sourcePath.startsWith("Agent/") && !inStore(row.sourcePath) ? row.sourcePath : "";
    if (path) this.topic(meta, { kind: "page", path, line: 0, unavailable: !plugin.allowed(path, api) || !this.app.vault.getAbstractFileByPath(path) },
      this.rowAction(actor, api, error, () => plugin.openTopic(actor, null, { kind: "page", path, line: 0 }, api)));
    const slot = node(main, "div", undefined, "orbit-notify-excerpt-slot"); main.insertBefore(slot, error);
    const bar = node(main, "div", undefined, "orbit-notify-todo-actions"); main.insertBefore(bar, error);
    if (archived) {
      // An acknowledged reminder (an earlier build's "Remove from To-do") is archived by Identity and has no Restore.
      if (!row.acknowledged) textButton(bar, "Restore", () => plugin.restoreTodo(row.id), "mod-quiet").dataset.action = "restore";
    } else if (ended) textButton(bar, "Archive", this.rowAction(actor, api, error, () => plugin.archiveTodos([row.id], data.todo)), "mod-primary").dataset.action = "archive";
    else this.todoActions(bar, row, data, facts, error, menu);
    if (!archived && !ended) menu.push(["Archive", "archive", () => this.rowAction(actor, api, error, () => plugin.archiveTodos([row.id], data.todo))({}), "archive"]);
    if (!bar.childElementCount) bar.remove();
    // The overflow button sits at the card's top end, outside the title line.
    this.overflow(main, menu, error);
    item.classList.add("has-overflow");
    // One click goes to the to-do's place (the navigation matrix) and clears its dot after it got there; the row stays.
    this.clickable(item, this.rowAction(actor, api, error, async () => { const result = await plugin.openReminder(actor, row.id, api, row); plugin.markTodos([row.id], true, { quiet: true }); return result; }));
    if (row.kind === "sync" || (row.sender && row.commentId)) fills.push({ slot, row, todo: true });
  }
  // A to-do's button as an api.actions(id) entry (before its menu entries), so agents and tests reach it like a click.
  expose(bar, action, label, run) {
    const id = bar.closest?.(".orbit-notify-row")?.dataset.id || "";
    if (id) (this.menus ||= new Map()).set(id, [...(this.menus.get(id) || []), { action, label, run }]);
  }
  // The overflow button: a menu of [label, icon, run, action] entries. Each menu item carries `data-orbit-action`, and
  // the entries of every shown to-do are kept for api.actions(id) / api.runAction(id, action) (menus need a visible window).
  overflow(parent, entries, error) {
    if (!entries.length) return;
    const id = parent.closest?.(".orbit-notify-row")?.dataset.id || "";
    const safe = run => () => { try { run(); } catch (failure) { error.textContent = t(failure?.message || "Orbit notifications are unavailable."); } };
    if (id) (this.menus ||= new Map()).set(id, [...(this.menus.get(id) || []), ...entries.map(([label, , run, action]) => ({ action: action || "", label: t(label), run: safe(run) }))]);
    const button = iconButton(parent, "more-horizontal", "More actions", event => {
      const menu = new Menu(), rect = event.currentTarget.getBoundingClientRect();
      for (const [label, icon, run, action] of entries) menu.addItem(entry => { entry.setTitle(t(label)).setIcon(icon).onClick(safe(run)); try { if (action) entry.dom?.setAttribute("data-orbit-action", action); } catch { /* Decoration. */ } });
      menu.showAtPosition({ x: rect.right, y: rect.bottom + 4 });
    }, "mod-small orbit-notify-overflow");
    button.dataset.action = "more"; button.setAttribute("aria-haspopup", "menu");
  }
  // Each to-do offers the actions that complete it, with their linked effect: a review verdict or "revised" (Identity
  // updates the review decision, the page's status and its "Agent 撰写" banner), a task set to done, submitted for
  // acceptance or given a due date, a vote, a reply, a sync conflict resolved, an update installed. Mentions are news,
  // not work: they live in Activity. The completing actions are the card's buttons, side by side; secondary steps go to
  // the overflow menu. Every button is also an api.actions(id) entry. While one runs, the card's other buttons wait;
  // progress shows on the button and errors on the row; an action that finishes the work archives the to-do.
  todoActions(bar, row, data, facts, error, menu) {
    const { actor, api } = data, plugin = this.plugin, category = row.category, path = row.targetId;
    const add = (id, label, task, { primary = false, button = primary, quiet = false, icon = "", archive = false, text = "" } = {}) => {
      const run = this.rowAction(actor, api, error, async control => {
        const others = control ? [...bar.querySelectorAll("button")].filter(other => other !== control && !other.disabled) : [];
        for (const other of others) other.disabled = true;
        try {
          if ((await task(control)) === false) return;
          plugin.markTodos([row.id], true, { quiet: true });
          if (archive) plugin.archiveTodos([row.id], data.todo);
        } finally { for (const other of others) other.disabled = false; }
      });
      if (!button) { menu.push([label, icon || "arrow-right", () => run({}), id]); return null; }
      const control = textButton(bar, label, run, primary ? "mod-primary" : quiet ? "mod-quiet" : ""); control.dataset.action = id;
      // A label that is the member's own text (a vote option) is shown as written, never translated.
      if (text) { control.textContent = text; control.title = text; }
      this.expose(bar, id, text || t(label), () => run({}));
      return control;
    };
    if (["page-review", "page-rereview", "page-revise"].includes(category)) {
      // The steps the reader may take now (Identity's next): a reviewer's Approve and Request changes side by side, the
      // author's Mark revised. Each updates the review decision, the page's status and its banner through the review
      // service (its permission and state checks), guarded by the state shown here. A step archives the to-do.
      const review = facts.review, steps = Object.keys(REVIEW_ACTIONS).filter(to => review?.next?.includes(to));
      if (!review) error.textContent = t("Update and enable Orbit Identity first.");
      steps.forEach((to, index) => {
        const control = add(REVIEW_ACTIONS[to], reviewUi().REVIEW_STEPS[to].label, () => reviewUi().performStep(this.app, review, to),
          { primary: index === 0 && to !== "pending", button: true, quiet: to === "pending", archive: true });
        control?.classList.toggle("orbit-review-approve", to === "approved");
      });
      // The author (or the member whose agent wrote the page) also opens the page to revise it.
      if (category === "page-revise") add("open", "Open document", () => plugin.openReminder(actor, row.id, api, row), { button: true, primary: !steps.length });
    } else if (category === "document-review") add("open", "Open document", () => plugin.openReminder(actor, row.id, api, row), { primary: true });
    else if (["assignment", "deadline"].includes(category)) {
      // Complete and Submit for acceptance side by side; a task already submitted shows that state and keeps Complete.
      add("complete", "Complete", () => plugin.completeTask(actor, api, row.targetId), { primary: true, archive: true });
      if (record(api, "task", row.targetId)?.values?.status !== "in-review") add("submit", "Submit for acceptance", () => plugin.submitTask(actor, api, row.targetId), { button: true });
      // The picker commits only an explicit choice; the save is guarded like completion and reports on the row as it is then.
      if (!row.due) menu.push(["Set due date", "calendar", () => {
        const anchor = bar.querySelector('[data-action="complete"]') || bar;
        try {
          plugin.pickDue(anchor, row, due => this.rowAction(actor, api, error, async () => {
            await plugin.setDue(actor, api, row.targetId, due); plugin.markTodos([row.id], true, { quiet: true });
          })({}));
        } catch (failure) { error.textContent = t(failure?.message || "Orbit notifications are unavailable."); }
      }, "due"]);
    } else if (["vote", "decision-edited"].includes(category)) {
      // A plain vote (one choice, no Other) is answered on the card: one button per option casts the ballot through
      // Decisions (its rules and the journal's); the dialog stays in the menu. Other votes open the dialog.
      const decision = record(api, "decision", row.targetId), values = decision?.values, options = Array.isArray(values?.options) ? values.options : [];
      // A conflicted own ballot is resolved in the dialog (Decisions refuses a ballot over it), so it keeps the dialog.
      const own = record(api, "ballot", `${row.targetId}--${actor}`), clash = Object.keys(own?.conflicts || {}).length > 0;
      const plain = !clash && facts.vote?.phase === "voting" && decision && !decision.archived && values.mode === "single" && !values.allowOther && options.length >= 2 && options.length <= OPTION_MAX
        && options.every(option => typeof option?.id === "string" && option.id && option.id !== "other" && typeof option.label === "string") && typeof plugin.decisionsApi()?.vote === "function";
      if (plain) {
        const ballot = record(api, "ballot", `${row.targetId}--${actor}`)?.values, mine = ballot && !ballot.withdrawn ? ballot.choices || [] : [];
        for (const option of options) {
          const control = add(`vote:${option.id}`, "", () => plugin.castVote(actor, api, row.targetId, [option.id]), { button: true, archive: true, text: plainTitle(option.label, 40) || option.id });
          // After an edit, the choice cast before it is marked: choosing it again confirms it.
          if (mine.includes(option.id)) { control.classList.add("is-current"); control.setAttribute("aria-pressed", "true"); }
        }
        add("vote", "Cast your vote", () => plugin.openDecision(row.targetId, { ballot: true }), { icon: "vote", archive: true });
      } else add("vote", "Cast your vote", () => plugin.openDecision(row.targetId, { ballot: true }), { primary: true, archive: true });
    }
    else if (category === "draft") add("start", "Start voting", () => plugin.openDecision(row.targetId), { primary: true });
    // Ending a vote happens in the dialog: decision-close stays until the vote is closed (opening the dialog is not the end).
    else if (["expired", "decision-close"].includes(category) && !facts.archived) add("close", "End voting", () => plugin.openDecision(row.targetId), { primary: true, archive: category === "expired" });
    else if (category === "sync-conflict") add("resolve", "Resolve", () => plugin.openConflict(row.targetId), { primary: true });
    else if (category === "release-update") {
      // Copying the prompt is the step that leads to the update; the button confirms in place.
      const copy = !plugin.releaseOf(row.targetId)?.prompt ? null : add("copy", "Copy update prompt", async control => {
        const say = (label, title = "") => { if (!control) return; control.textContent = t(label); control.title = title; setTimeout(() => { if (control.isConnected) { control.textContent = t("Copy update prompt"); control.title = ""; } }, 3000); };
        try { await plugin.copyReleasePrompt(row.targetId); say("Copied"); }
        catch (failure) { say("Could not copy", t(failure?.message || "")); throw failure; }
        return false;
      }, { primary: true });
      if (copy) copy.dataset.action = "copy";
      textButton(bar, "View release notes", this.rowAction(actor, api, error, () => plugin.openRelease(row.targetId, "notes")), "mod-quiet").dataset.action = "notes";
      if (plugin.releaseOf(row.targetId)?.guide) add("guide", "Open the update guide", () => plugin.openRelease(row.targetId, "guide"), { icon: "book-open" });
      add("restart", "Restart Obsidian", async () => { await plugin.restartObsidian(); return false; }, { icon: "rotate-ccw" });
    }
    else if (category === "comment-mention" || (row.sender && row.commentId)) add("reply", "Reply", () => plugin.openReminder(actor, row.id, api, row), { primary: true });
    if (row.kind === "page") {
      add("history", "Review trajectory", () => plugin.openHistory(path), { icon: "git-graph" });
      if (typeof plugin.boardApi()?.openReviews === "function") add("board", "View on the board", () => plugin.boardApi().openReviews(path), { icon: "kanban-square" });
    }
  }
  // The excerpt resolves live (comment text, mentioned line, outcome) and renders once per row and text.
  fill(slot, row, data, todo = false) {
    const generation = this.generation;
    return this.plugin.excerptOf(row, data.api, this.texts, { todo }).then(source => {
      if (generation !== this.generation || !slot.isConnected) return;
      // No text right now (a Git checkout can hide the file or the record for a moment): the row keeps the excerpt it
      // shows. Deleted content never gets here; its row is `gone` and is built without an excerpt.
      if (!source?.text) { const entry = this.excerpts.get(this.byRow.get(row.id)); if (entry?.box.parentNode === slot) entry.used = generation; return; }
      const row$ = slot.closest(".orbit-notify-row"); if (row$) row$.dataset.source = source.sourcePath || "";
      return this.mount(slot, `${row.id}\u0000${source.sourcePath || ""}\u0000${source.text}\u0000${source.removed || ""}`, source, row.id, data.api);
    }).catch(() => { /* No excerpt: the row keeps its headline and meta line. */ });
  }
  // Rendered Markdown is cached per row and text and moved between renders, so refreshes never re-render math or flicker.
  mount(slot, key, source, id, api) {
    let entry = this.excerpts.get(key);
    if (!entry) {
      const doc = slot.ownerDocument, box = doc.createElement("div"), body = doc.createElement("div"), more = doc.createElement("button"), component = new Component();
      box.className = "orbit-notify-excerpt orbit-ui-clamp"; body.className = "orbit-ui-markdown markdown-rendered"; box.appendChild(body);
      // An edit that only removed words shows them struck through under the block, as plain text.
      if (source.removed) { const gone = doc.createElement("p"), del = doc.createElement("del"); gone.className = "orbit-notify-removed"; del.textContent = source.removed; gone.appendChild(del); box.appendChild(gone); }
      // Plain text shows at once; the rendered Markdown replaces it when ready.
      body.textContent = plainText(source.text, 4000);
      more.type = "button"; more.className = "orbit-ui-more"; more.hidden = true;
      entry = { key, id, box, body, more, component, used: 0, collapsed: 0, source: source.sourcePath || "" };
      more.addEventListener("click", event => { event.stopPropagation(); if (this.expanded.has(id)) this.expanded.delete(id); else this.expanded.add(id); this.measure(entry); });
      this.excerpts.set(key, entry); this.addChild(component); this.bodies.set(body, entry); this.observer?.observe(body);
      const target = doc.createElement("div");
      entry.ready = Promise.resolve(MarkdownRenderer.render(this.app, source.text, target, source.sourcePath || "", component)).then(() => {
        if (!this.excerpts.has(key)) return;
        body.replaceChildren(...target.childNodes); this.decorate(body, api); this.measure(entry);
      }).catch(() => { /* The plain text stays. */ });
    }
    entry.used = this.generation; this.byRow.set(id, key);
    if (entry.box.parentNode !== slot || entry.more.parentNode !== slot) slot.replaceChildren(entry.box, entry.more);
    this.measure(entry);
    return entry.ready;
  }
  // A row's last excerpt goes into its new slot while the list is built, so the row has its final height before the swap.
  cached(slot, id) {
    const entry = this.excerpts.get(this.byRow.get(id));
    if (!entry) return;
    slot.replaceChildren(entry.box, entry.more);
    const row = slot.closest(".orbit-notify-row"); if (row) row.dataset.source = entry.source;
  }
  measure(entry) {
    if (!entry?.box.isConnected) return;
    const { box, body, more } = entry, expanded = this.expanded.has(entry.id);
    if (expanded && !entry.collapsed) { box.classList.remove("is-expanded"); entry.collapsed = box.clientHeight; }
    box.classList.toggle("is-expanded", expanded);
    if (!expanded) entry.collapsed = box.clientHeight;
    const overflow = body.offsetHeight > entry.collapsed + 2;
    box.classList.toggle("is-clamped", overflow && !expanded);
    more.hidden = !overflow; more.textContent = t(expanded ? "Show less" : "Show more"); more.setAttribute("aria-expanded", String(expanded));
  }
  // Mention pills for excerpts whose source path Identity does not decorate (decision threads have no page).
  decorate(body, api) {
    if (body.querySelector(".orbit-mention") || typeof api?.renderPerson !== "function" || !body.textContent.includes("@")) return;
    const members = memberList(api), doc = body.ownerDocument, walker = doc.createTreeWalker(body, 4), texts = [];
    if (!members.length) return;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) if (!text.parentElement?.closest("a, pre, code, button, .math, mjx-container, .orbit-person")) texts.push(text);
    for (const text of texts) {
      const value = text.textContent, spans = mentionSpans(value, members);
      if (!spans.length) continue;
      const fragment = doc.createDocumentFragment(); let offset = 0;
      for (const span of spans) {
        fragment.appendChild(doc.createTextNode(value.slice(offset, span.from)));
        const wrap = doc.createElement("span"); wrap.className = "orbit-mention";
        if (span.all) node(wrap, "span", t("@All"), "orbit-person orbit-person-mention orbit-mention-all");
        else { try { api.renderPerson(wrap, span.login, { mention: true }); } catch { wrap.textContent = value.slice(span.from, span.to); } }
        fragment.appendChild(wrap); offset = span.to;
      }
      fragment.appendChild(doc.createTextNode(value.slice(offset))); text.replaceWith(fragment);
    }
  }
  sweep(generation) {
    for (const [key, entry] of this.excerpts) {
      if (entry.used === generation) continue;
      this.observer?.unobserve(entry.body); this.removeChild(entry.component); entry.box.remove(); entry.more.remove(); this.excerpts.delete(key);
      if (this.byRow.get(entry.id) === key) this.byRow.delete(entry.id);
    }
  }
  forget() {
    for (const entry of this.excerpts.values()) { this.observer?.unobserve(entry.body); this.removeChild(entry.component); }
    this.excerpts.clear(); this.byRow.clear(); this.texts.clear(); this.expanded.clear(); this.limits = {}; this.viewError = ""; this.viewNote = ""; this.shown = null;
    this.signature = ""; this.shownApi = null; this.stalled = 0; this.menus = new Map();
  }
  async onClose() { this.alive = false; this.generation++; clearTimeout(this.timer); clearTimeout(this.retryTimer); this.observer?.disconnect(); this.forget(); this.shell = null; this.contentEl.replaceChildren(); }
}
class NotifySettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  // Settings errors show at the top of the tab, next to the controls that caused them.
  run(action) {
    this.errorEl.textContent = "";
    void (async () => { try { await action(); } catch (error) { this.errorEl.textContent = t(error?.message || "Orbit notifications are unavailable."); } })();
  }
  display() {
    const container = this.containerEl, plugin = this.plugin; container.replaceChildren(); container.classList.add("orbit-notify-settings");
    this.errorEl = node(container, "p", "", "orbit-notify-settings-error"); this.errorEl.setAttribute("role", "alert");
    if (!plugin.delivery) { this.errorEl.textContent = t(plugin.lastError || "Notification state is unavailable. Preserve local data and review it before restarting."); return; }
    const state = plugin.delivery.state, save = patch => this.run(async () => { await plugin.delivery.settings(patch); await plugin.refresh(); });
    // Preferences are team settings (Orbit Sync shares them from the maintainers' devices). When Orbit Sync says this
    // member cannot edit them, they show locked with who manages them; the banner test and permission stay per device.
    const team = plugin.teamSettings(), locked = Boolean(team?.managed && team.editable === false);
    if (team?.managed) {
      const names = (Array.isArray(team.maintainers) ? team.maintainers : []).filter(validLogin).map(login => `@${login}`).join("、");
      const note = node(container, "div", undefined, "orbit-notify-team"); glyph(note, locked ? "lock" : "users", "");
      node(note, "span", locked ? t("Team settings · managed by {maintainers}", { maintainers: names || t("the maintainers") }) : t("Team settings: your changes here apply to every member."));
    }
    const toggle = (name, description, value, onChange, held = false) => new Setting(container).setName(t(name)).setDesc(t(description)).addToggle(control => control.setValue(value).setDisabled(locked || held).onChange(onChange));
    // Builds before Orbit Collab 0.0.6 refuse a Notify state that names the `task` kind, which is left out while it is on,
    // and the preferences reach every member through Orbit Sync: Task updates stays on until every member runs 0.0.6
    // (Identity's store readiness, the same check that holds the store's move).
    let waiting = [];
    try { waiting = this.app.plugins?.plugins?.["orbit-identity"]?.storeReadiness?.()?.waiting || []; } catch { waiting = []; }
    const held = kind => kind === "task" && state.kinds.task !== false && waiting.length > 0;
    new Setting(container).setName(t("System banners")).setHeading();
    toggle("Show system banners", "On by default. Banners appear in the system notification center. When off, notifications still arrive here; new ones raise one banner when you turn this on again.", state.enabled, value => save({ enabled: value }));
    this.check = new Setting(container).setName(t("Banner test")); this.renderCheck();
    const permission = plugin.permissionState(), access = new Setting(container).setName(t("System notification permission")).setDesc(t(PERMISSION[permission]));
    if (permission === "default") access.addButton(control => control.setButtonText(t("Enable system notifications")).onClick(() => this.run(async () => { await plugin.permission(); this.display(); })));
    toggle("Show previews in banners", "Off by default. Banners always name the item and who acted; this adds the start of the text (a comment, the line that mentions you) as plain text. Previews can appear on the lock screen.", state.previews, value => save({ previews: value }));
    new Setting(container).setName(t("Notify me about")).setHeading();
    for (const [kind, name, description] of KIND_SETTINGS.filter(([kind]) => KINDS.includes(kind))) {
      const setting = toggle(name, description, state.kinds[kind] !== false, value => save({ kinds: { [kind]: value } }), held(kind));
      if (held(kind)) setting.descEl.createDiv({ text: t("You can turn this off once every member runs Orbit Collab 0.0.6 or later (waiting: {members}).", { members: waiting.map(login => `@${login}`).join("、") }) });
    }
    new Setting(container).setName(t("Grouping")).setHeading();
    new Setting(container).setName(t("Fold window (minutes)")).setDesc(t("Further updates from the same person on the same page within this window join the earlier notification instead of raising a new banner. Comment threads fold for five minutes."))
      .addSlider(slider => slider.setLimits(5, 240, 5).setValue(state.foldMinutes).setDynamicTooltip().setDisabled(locked).onChange(value => { clearTimeout(this.foldTimer); this.foldTimer = setTimeout(() => save({ foldMinutes: value }), 400); }));
    new Setting(container).setName(t("Git activity")).setHeading();
    new Setting(container).setName(t((FEED_STATUS[plugin.feed?.status?.state] || FEED_STATUS.idle)[0])).setDesc(plugin.feedDetails())
      .addExtraButton(control => control.setIcon("refresh-cw").setTooltip(t("Refresh")).onClick(() => this.run(async () => { await plugin.refresh({ force: true }); this.display(); })));
    node(container, "p", t("Your read marks, archived to-dos and snoozes follow your account on every device. A new device loads the last 30 days of activity quietly. Changes someone is still editing arrive once, when the edit is finished. Git is only read, never written."), "setting-item-description orbit-notify-settings-note");
  }
  // Re-renders when the team settings or their management changed, if the tab is open.
  refreshTeam() { if (this.containerEl?.isConnected && this.containerEl.childElementCount) this.display(); }
  // The banner test: only a person can tell whether macOS or Windows showed the banner, so the answer is remembered per device.
  renderCheck() {
    const setting = this.check, plugin = this.plugin, os = platform(), check = plugin.device.check;
    setting.controlEl.replaceChildren();
    setting.setDesc(t(check === "seen" ? "You confirmed that banners appear on this device." : check === "pending" ? "Test banner sent. Did you see it?"
      : check === "missed" ? STEPS[os] : NEEDS[os]));
    const add = (label, action, cta = false) => setting.addButton(control => { control.setButtonText(t(label)).onClick(() => this.run(async () => { await action(); this.renderCheck(); })); if (cta) control.setCta(); });
    if (check === "pending") { add("I saw it", () => plugin.confirmBanner(true), true); add("I did not", () => plugin.confirmBanner(false)); }
    else add(check === "missed" ? "Test again" : "Send test banner", () => plugin.sendTest(), check !== "seen");
    if (SETTINGS_URL[os]) add("Open System Settings", () => plugin.openSystemSettings());
  }
}
module.exports = class OrbitNotifyPlugin extends Plugin {
  async onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-notify", build: this.manifest?.version }); useGitLogger(this.logger);
    this.active = true; this.lastError = ""; this.device = this.loadDevice();
    // Admins (Identity's list) may edit others' items; the shared permission checks of this bundle ask Identity.
    configurePermissions?.({ isAdmin: login => { try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(login) === true; } catch { return false; } } });
    configureI18n(() => this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language || "zh-CN");
    // Account state, release records and event files follow the vault's store layout; a switch redraws the views.
    await followLayout(this, async () => { this.releaseCache?.clear(); await reloadAccountStates(); this.changed(); });
    this.notifier = createNotifier({ Notification: globalThis.Notification, onError: result => { if (this.active) { this.lastError = result.message; this.changed(); } } });
    try {
      const saved = await this.loadData();
      this.delivery = new NotificationDelivery({ state: saved ?? initialState(), save: state => this.saveData(state),
        notify: input => this.notifier.notify(input), current: (actor, api) => this.current(actor, api), facts: (row, activity, api) => this.bannerFacts(activity ? this.liveRow(row, api) : row, activity, api),
        preview: (row, activity, api) => this.previewText(activity ? this.liveRow(row, api) : row, activity, api),
        open: (actor, id, api) => this.run(() => this.openTarget(actor, id, api)), report: text => { this.lastError = text; this.changed(); },
        // The account decides what another device already told the member (banners skip it) and shares snoozes.
        shared: {
          seen: (id, activity) => { const store = this.store(); return store.get(`b:${id}`) === 1 || (activity ? store.get(`r:${id}`) === 1 : store.get(`t:${id}`) === 1); },
          snooze: id => { const store = this.store(), until = store.get(`z:${id}`); return Number.isSafeInteger(until) ? { until, at: store.stamp(`z:${id}`) } : null; },
          deliveredAt: id => (this.store().get(`b:${id}`) === 1 ? this.store().stamp(`b:${id}`) : 0),
          delivered: ids => { const values = {}; for (const id of ids) values[`b:${id}`] = 1; try { this.store().setMany(values); } catch { /* Banners still went out. */ } },
          // A row the member read on any device closes its entry: the next row of that group starts a new one with a banner.
          read: row => this.activityRead(row),
        } });
      // A feed that starts from scratch on a new device or after the upgrade: everything before the account's first such
      // start counts as read, so the rebuilt history arrives without a flood of unread rows.
      this.feed = new ActivityFeed({ app: this.app, delivery: this.delivery, current: (actor, api) => this.current(actor, api), parseYaml, maintainers: () => this.maintainerLogins(),
        onStart: actor => {
          const store = this.store(actor);
          if (store.memory) { (this.pendingStart ||= {})[actor] ||= Date.now(); return; }
          if (!Number.isSafeInteger(store.get("feed:readBefore"))) store.set("feed:readBefore", Date.now());
        } });
    } catch { this.lastError = "Notification state could not be loaded. Preserve data.json; no receipts were reset and no banners will be sent."; }
    this.registerView(VIEW, leaf => new ReminderView(leaf, this));
    this.registerHoverLinkSource?.(VIEW, { display: t("Orbit notifications"), defaultMod: true });
    this.settingsTab = new NotifySettings(this.app, this); this.addSettingTab(this.settingsTab);
    this.addRibbonIcon("bell", t("Orbit notifications"), () => { void this.run(() => this.openInbox()); });
    this.addCommand({ id: "open-inbox", name: t("Open notification inbox"), callback: () => { void this.run(() => this.openInbox()); } });
    this.addCommand({ id: "request-permission", name: t("Enable system notifications"), callback: () => { void this.run(() => this.permission()); } });
    this.addCommand({ id: "send-test-banner", name: t("Send test banner"), callback: () => { void this.run(() => this.sendTest()); } });
    this.addCommand({ id: "retry-banners", name: t("Retry failed banners"), callback: () => { void this.run(() => this.retry()); } });
    this.addCommand({ id: "mark-all-read", name: t("Mark all activity read"), callback: () => { void this.run(() => this.markAllRead()); } });
    this.addCommand({ id: "resend-mentions", name: t("Send this page's mentions again"), checkCallback: checking => {
      const file = this.app.workspace.getActiveFile();
      if (!(file instanceof TFile) || file.extension !== "md") return false;
      if (!checking) void this.run(() => this.resendMentions(file.path));
      return true;
    } });
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (!this.active || !(file instanceof TFile) || file.extension !== "md") return;
      menu.addItem(item => item.setTitle(t("Send mentions again")).setIcon("bell-ring").onClick(() => { void this.run(() => this.resendMentions(file.path)); }));
    }));
    // orbit-identity:lifecycle: a page was deleted or restored, so its rows archive or come back (0.1.0).
    for (const name of ["orbit-collab:changed", "orbit-workspace:changed", "orbit-identity:changed", "orbit-comments:changed", "orbit-sync:changed", "orbit-identity:lifecycle"]) this.registerEvent(this.app.workspace.on(name, () => this.schedule()));
    // Orbit Sync says when the team settings' management changed (who may edit them); the settings tab follows.
    this.registerEvent(this.app.workspace.on("orbit-sync:team-settings", () => this.settingsTab?.refreshTeam?.()));
    // Review requests live in front matter, which can change before Identity rescans the page.
    this.registerEvent(this.app.metadataCache.on("changed", (file, _data, cache) => {
      if (typeof file?.path === "string" && !protectedPath(file.path) && !archivedPath(file.path, this.app) && cache?.frontmatter && Object.hasOwn(cache.frontmatter, "orbit_reviewers")) this.schedule();
    }));
    this.registerInterval(setInterval(() => this.schedule(), 60000));
    this.registerDomEvent(window, "focus", () => this.schedule());
    this.api = Object.freeze({ version: 1, open: () => this.openInbox(), query: async () => (await this.snapshot()).rows,
      snooze: (id, milliseconds) => this.snooze(id, milliseconds), refresh: () => this.refresh(), request: input => this.request(input),
      // Account-wide marks for the current identity (reacquired on every call): activity rows and to-dos, to-do archive.
      markRead: (ids, read = true) => this.markReadIds(ids, read), archive: ids => this.archiveIds(ids), restore: ids => this.restoreIds(ids),
      // The overflow menu of a shown to-do: [{ action, label }], and running one of its entries by action.
      actions: id => this.menuActions(id), runAction: (id, action) => this.runMenuAction(id, action),
      // Board's order of mentions and requests: when this device last told the reader about each record (ms).
      mentionTimes: ids => this.mentionTimes(ids) });
    this.startCount();
    // Identity hides its fallback reminder count while Notify runs; it listens for this.
    this.changed();
    this.app.workspace.onLayoutReady(() => {
      if (!this.active) return;
      this.stopWatch = this.feed?.watch(() => this.schedule());
      this.schedule();
    });
  }
  // Orbit Sync rewrote data.json with the team's preferences (enabled, previews, fold windows, kinds). They apply at once;
  // this device's delivery state (`schema`, `actors`) stays as it is in memory. Calling it again changes nothing.
  async onExternalSettingsChange() {
    if (!this.active || !this.delivery) return;
    let saved = null;
    try { saved = await this.loadData(); } catch { return; }
    if (!saved || typeof saved !== "object") return;
    const state = this.delivery.state, patch = {};
    for (const key of ["enabled", "previews", "foldMinutes", "threadFoldMinutes"]) if (Object.hasOwn(saved, key) && saved[key] !== state[key]) patch[key] = saved[key];
    if (saved.kinds && typeof saved.kinds === "object" && JSON.stringify({ ...state.kinds, ...saved.kinds }) !== JSON.stringify(state.kinds)) patch.kinds = saved.kinds;
    if (!Object.keys(patch).length) return;
    try { await this.delivery.settings(patch); } catch (error) { this.lastError = error?.message || "Invalid notification preferences."; }
    this.settingsTab?.refreshTeam?.(); this.changed();
  }
  // Orbit Sync's view of Notify's team settings: { managed, editable, maintainers, local }, or null without Orbit Sync.
  teamSettings() { try { const value = this.syncApi()?.teamSettings?.(this.manifest?.id || "orbit-notify"); return value && typeof value === "object" ? value : null; } catch { return null; } }
  provider() { const api = this.app.plugins?.plugins?.["orbit-identity"]?.api; return this.active && api?.version === 1 ? api : null; }
  boardApi() { const api = this.app.plugins?.plugins?.["orbit-board"]?.api; return api?.version === 1 ? api : null; }
  current(actor, api) { return this.active && this.provider() === api && api?.getActor() === actor && !api.errors().length && !api.workspace?.scopeError && !(api.workspace?.diagnostics || []).length; }
  async snapshot() {
    const api = this.provider(), actor = api?.getActor();
    if (!actor || !this.current(actor, api)) throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    await this.ensureAccount(actor, api);
    const rows = validRows(await api.request({ operation: "reminders.list", accept: ["decision-close"] })), conflicts = await this.syncRows(actor), releases = await this.releaseRows(actor);
    if (!this.current(actor, api)) throw new Error("Identity changed while reading reminders.");
    // Mention and request records' reminders, for mentionTimes' fallback to when a reminder arrived.
    const reminders = rows.filter(row => CANDIDATES.has(row.category) && typeof row.targetId === "string" && row.targetId), key = `${actor}\u0000${reminders.map(row => `${row.targetId}:${row.id}`).join(",")}`;
    if (this.reminderIds?.key !== key) { this.reminderIds = { key, actor, map: new Map(reminders.map(row => [row.targetId, row.id])) }; this.timesMemo = null; }
    // An archived decision is read-only and asks for no vote: its vote and draft reminders never show or raise a banner.
    // A document-bound decision of a deleted page is archived by derivation: none of its reminders shows (Identity builds
    // with the lifecycle already leave them out).
    const lifecycle = documentLifecycle(this.app);
    const frozen = row => {
      if (row.kind !== "decision") return false;
      const decision = record(api, "decision", row.targetId);
      if (decision?.archived && ["vote", "draft"].includes(row.category)) return true;
      return Boolean(lifecycle && decision && !decision.archived && boundDecision(this.app, decision, lifecycle));
    };
    return { api, actor, rows: [...rows.filter(row => !frozen(row)), ...conflicts, ...releases] };
  }
  syncApi() { const api = this.app.plugins?.plugins?.["orbit-sync"]?.api; return api?.version === 1 ? api : null; }
  // Orbit Sync's open conflicts that involve the reader, as to-do rows of Notify's own kind "sync" (never journal records).
  async conflicts() {
    const sync = this.syncApi();
    if (typeof sync?.conflicts !== "function") return [];
    try { const list = await sync.conflicts(); return Array.isArray(list) ? list.filter(item => item && typeof item.id === "string" && item.id && item.id.length <= 256 && typeof item.path === "string" && safePath(item.path)) : []; }
    catch { return []; }
  }
  async syncRows(actor) {
    return (await this.conflicts()).filter(item => Array.isArray(item.logins) && item.logins.includes(actor)).slice(0, 200).map(item => {
      const other = item.logins.find(login => login !== actor && validLogin(login));
      return { id: rowId(actor, "sync-conflict", item.id), kind: "sync", targetId: item.id, category: "sync-conflict", reason: "Sync conflict", title: basename(item.path), sourcePath: item.path, due: "",
        ...(other ? { sender: other } : {}) };
    });
  }
  // A conflict opens at its place in the note (flashed), then in Orbit Sync's resolver. A resolved one opens the note only.
  async openConflict(id, { reveal = false } = {}) {
    const sync = this.syncApi(), item = (await this.conflicts()).find(entry => entry.id === id);
    let result = null;
    if (reveal) {
      if (!item) throw new Error("This sync conflict was resolved.");
      if (!this.allowed(item.path)) throw new Error("This page is no longer available.");
      result = await revealInNote(this.app, { path: item.path, line: Number.isSafeInteger(item.line) ? item.line : undefined, from: item.from, to: item.to, quote: item.quote });
    }
    if (item && typeof sync?.openConflict === "function") await sync.openConflict(id);
    else if (!reveal) throw new Error(item ? "Update Orbit Sync to resolve this conflict." : "This sync conflict was resolved.");
    return result;
  }
  // Release records (`<store>/releases/<tool>-v<version>.json`, records/releases/ in layout 2), written by a maintainer when a suite release is
  // installed. A record counts only when its `by` is a maintainer in tools/obsidian/sync.json and the Git author of the
  // commit that added the file is that maintainer. Parsed records are cached by file stamp; Git is only read.
  async releases() {
    const adapter = this.app?.vault?.adapter, folder = place("releases"), cache = (this.releaseCache ||= new Map());
    try { if (!adapter?.getBasePath?.() || !await adapter.exists(folder)) return []; } catch { return []; }
    let maintainers = [];
    try { const config = JSON.parse(await adapter.read(teamConfigPath(rootNames(this.app), "sync.json"))); maintainers = Array.isArray(config?.maintainers) ? config.maintainers.filter(validLogin) : []; } catch { maintainers = []; }
    if (!maintainers.length) return [];
    let files = [];
    try { files = ((await adapter.list(folder)).files || []).filter(path => RELEASE_FILE.test(path.slice(folder.length + 1))).sort().slice(-50); } catch { files = []; }
    const found = [];
    for (const path of files) {
      try {
        const stat = await adapter.stat(path), stamp = `${stat?.mtime}:${stat?.size}`;
        let entry = cache.get(path);
        if (entry?.stamp !== stamp) {
          if (!(stat?.size <= 16384)) throw new Error("Release record too large.");
          const record = validRelease(JSON.parse(await adapter.read(path)), path.slice(folder.length + 1));
          // Unverified until Git answers: nothing is listed for a record whose history could not be read, and that
          // answer is not kept (Git may be missing for a moment or the read may meet a fast-forward); the next refresh asks again.
          entry = { stamp, record, history: record ? await this.releaseHistory(path) : null };
          if (record && !entry.history) { cache.delete(path); continue; }
          cache.set(path, entry);
        }
        if (entry.record && trustedRelease(entry.record, entry.history, maintainers)) found.push({ ...entry.record, path });
      } catch { cache.set(path, { stamp: "", record: null, author: "" }); }
    }
    return found;
  }
  // Every non-merge commit that touched a release record (no rename following), or null when Git cannot tell.
  async releaseHistory(path) {
    const root = this.app.vault.adapter?.getBasePath?.();
    if (!root) return null;
    const { GitHistory, gitBinary } = require("../../orbit-collab-core/git-history");
    const git = new GitHistory({ root, gitPath: await gitBinary(this.app) });
    try { const list = await git.pathHistory(path); return Array.isArray(list) && list.length ? list : null; } catch { return null; } finally { try { git.dispose(); } catch { /* Closed. */ } }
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
  async ingestReleases(actor, api) {
    if (!this.delivery) return;
    const rows = (await this.releases()).filter(record => record.by !== actor).map(record => ({ id: rowId(actor, "release", record.tool, record.version), group: `release:${record.tool}:${record.version}`,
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
  async openRelease(path, which = "notes") {
    const record = this.releaseOf(path), target = record?.[which];
    if (!target) throw new Error("This release record is no longer available.");
    if (!releasePage(this.app, target)) throw new Error("This page is no longer available.");
    return revealInNote(this.app, { path: target });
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
  // Every change of rows, marks or state ends here: views and Board (mentionTimes) redraw on `orbit-notify:changed`.
  changed() { this.timesMemo = null; if (this.active) this.app.workspace.trigger("orbit-notify:changed"); }
  schedule() { if (!this.active) return; clearTimeout(this.timer); this.timer = setTimeout(() => { void this.run(() => this.refresh(), false); }, 1000); }
  async run(action, showError = true) {
    try { return await action(); }
    catch (error) { if (this.active) { if ((error?.message || "") !== this.lastError) this.logger?.warn("notify.failed", { error: error?.message || String(error) }); this.lastError = error?.message || "Orbit notifications are unavailable."; if (showError) new Notice(t(this.lastError)); this.changed(); } }
  }
  // Device-local storage (`orbit-notify-device`) keeps only what belongs to this device: the banner test answer, which
  // accounts it migrated, the titles of shown to-dos (titles are the member's view of shared records and never enter
  // account state), the inbox's panes (folds and shares per tab) and when this device first showed each to-do. Values from earlier builds load; their marks move to account state once (migrate).
  loadDevice() {
    let value = null;
    try { value = typeof this.app.loadLocalStorage === "function" ? this.app.loadLocalStorage(DEVICE) : JSON.parse(globalThis.localStorage?.getItem(`${this.app.appId}-${DEVICE}`) || "null"); }
    catch { value = null; }
    const map = field => (value?.[field] && typeof value[field] === "object" && !Array.isArray(value[field]) ? value[field] : {});
    const titles = Object.entries(map("titles")).filter(([id, title]) => HASH.test(id) && typeof title === "string").slice(-SNAPSHOT_MAX).map(([id, title]) => [id, title.slice(0, 300)]);
    // Panes: per tab, which sections the member folded or opened and their shares of the height.
    const panes = {};
    for (const tab of Object.keys(PANES)) {
      const item = value?.panes?.[tab], open = {}, shares = {}, fields = name => (item?.[name] && typeof item[name] === "object" && !Array.isArray(item[name]) ? item[name] : {});
      for (const [id, flag] of Object.entries(fields("open"))) if (PANE_ID.test(id) && typeof flag === "boolean") open[id] = flag;
      for (const [id, share] of Object.entries(fields("shares"))) if (PANE_ID.test(id) && Number.isFinite(share) && share >= SHARE_MIN && share <= SHARE_MAX) shares[id] = share;
      panes[tab] = { open, shares };
    }
    const seen = Object.entries(map("seen")).filter(([id, at]) => HASH.test(id) && Number.isSafeInteger(at) && at > 0).slice(-SEEN_MAX);
    return { check: ["untested", "pending", "seen", "missed"].includes(value?.check) ? value.check : "untested", at: Number.isSafeInteger(value?.at) ? value.at : 0,
      migrated: Object.fromEntries(Object.entries(map("migrated")).filter(([login, done]) => validLogin(login) && done === true)), titles: Object.fromEntries(titles), panes, seen: Object.fromEntries(seen),
      // What earlier builds kept here, read once by migrate().
      legacy: { tab: value?.tab, readOpen: map("readOpen"), todoRead: map("todoRead"), archived: map("archived"), snapshots: map("snapshots") } };
  }
  saveDevice(patch, { quiet = false } = {}) {
    this.device = { ...this.device, ...patch };
    const { legacy, ...kept } = this.device;
    try {
      if (typeof this.app.saveLocalStorage === "function") this.app.saveLocalStorage(DEVICE, kept);
      else globalThis.localStorage?.setItem(`${this.app.appId}-${DEVICE}`, JSON.stringify(kept));
    } catch { /* The choice holds for this session. */ }
    if (!quiet) this.changed();
  }
  // The member's account state (namespace `notify`): what every device of one GitHub account must agree on. Keys:
  // `r:<row>` activity read (1) or unread (0) · `feed:readBefore` rows up to this time count as read · `t:<id>` to-do read ·
  // `a:<id>` and `as:<subject>` to-do archived at (ms) · `s:<id>` content-free snapshot of a shown to-do · `z:<id>` snoozed
  // until (ms) · `b:<id>` banner delivered · `ui:tab` the inbox's tab. (`ui:open:<group>`, the folded Read groups of
  // earlier builds, is no longer read: panes are per device.) A mention reminder shown in Activity uses `r:<id>` too.
  // The loaded account (ensureAccount follows the current actor on every snapshot and refresh), else memory.
  store(actor = this.account?.login) {
    if (this.account && this.account.login === actor && this.account.store) return this.account.store;
    return this.memoryStore || (this.memoryStore = memoryStore());
  }
  async ensureAccount(actor, api) {
    if (!validLogin(actor || "")) return null;
    // A session that started without a device ID (Identity not ready) switches to the real store once there is one.
    let known = null;
    try { known = api?.deviceId?.() || null; } catch { known = null; }
    if (this.account?.login === actor && !(this.account.store.memory && (known || deviceIdOf(this.app)))) { await this.account.ready; return this.account.store; }
    const previous = this.account; this.account = null;
    if (previous?.store?.dispose) void previous.store.dispose();
    let device = null;
    try { device = api?.deviceId?.() || null; } catch { device = null; }
    device ||= deviceIdOf(this.app);
    let store = null;
    // Busy keys (activity read marks, delivered banners, snoozes) live 30 days; the rest 180, refreshed while needed.
    // `feed:` keys (the account's feed start) are never trimmed away when the file must shrink.
    try { if (device) store = new AccountState(this.app, { login: actor, namespace: "notify", device, retentionDays: { default: 180, prefixes: { "r:": 30, "b:": 30, "z:": 31 } }, keep: ["feed:"],
      onChange: () => { this.changed(); this.schedule(); }, onError: () => this.changed() }); }
    catch (error) { console.error("Orbit Notify account state", error); store = null; }
    // Without a device ID (Identity not ready), marks live in memory for this session.
    const entry = { login: actor, store: store || memoryStore(), ready: null };
    entry.ready = (async () => {
      try { await entry.store.load(); } catch { /* An unreadable store counts as empty. */ }
      // Migration and the feed start wait for the real store: in memory they would be lost at the next start.
      if (entry.store.memory) return;
      this.migrate(actor, entry.store);
      const pending = this.pendingStart?.[actor];
      if (pending) { if (!Number.isSafeInteger(entry.store.get("feed:readBefore"))) entry.store.set("feed:readBefore", pending); delete this.pendingStart[actor]; }
    })();
    this.account = entry; await entry.ready;
    return entry.store;
  }
  // Moves this device's marks of earlier builds into account state once per account: read marks of activity rows whose
  // IDs did not change, to-do read marks, archive marks, snapshots (titles stay local), snoozes, the open tab and groups.
  // Older values never override newer ones from other devices (each keeps its own time).
  migrate(actor, store) {
    this.device ||= this.loadDevice();
    if (this.device.migrated[actor] || !store?.setMany || store.memory) return;
    const legacy = this.device.legacy || {}, now = Date.now(), at = value => (Number.isSafeInteger(value) && value > 0 && value <= now ? value : now), stable = new Set(["mention", "comment", "decision"]);
    const writes = [];
    const put = (key, value, time = now) => { if (store.stamp(key) < time) writes.push([key, value, time]); };
    for (const [id, time] of Object.entries(legacy.todoRead || {})) if (HASH.test(id)) put(`t:${id}`, 1, at(time));
    for (const [id, time] of Object.entries(legacy.archived || {})) if (HASH.test(id)) put(`a:${id}`, at(time), at(time));
    for (const [id, item] of Object.entries(legacy.snapshots || {})) {
      const snap = snapshotOf(id, item);
      if (!snap) continue;
      put(`s:${id}`, shareable(snap), at(snap.at));
      if (snap.title && !this.device.titles[id]) this.device.titles[id] = snap.title;
      if (Number.isSafeInteger(snap.archivedAt)) put(`a:${id}`, snap.archivedAt, at(snap.archivedAt));
    }
    if (legacy.tab === "todo") put("ui:tab", "todo", 1);
    for (const group of ["activity", "archived"]) if (legacy.readOpen?.[group] === true) put(`ui:open:${group}`, true, 1);
    const bucket = this.delivery?.state.actors[actor];
    for (const row of bucket?.inbox || []) if (row.read && (stable.has(row.kind) || row.reason === "assigned-task")) put(`r:${row.id}`, 1, at(row.at));
    for (const [id, entry] of Object.entries(bucket?.receipts || {})) if (entry.status === "snoozed" && entry.until > now) put(`z:${id}`, entry.until, at(entry.at));
    for (const [key, value, time] of writes) { try { store.set(key, value, time); } catch { /* A malformed legacy value is skipped. */ } }
    this.saveDevice({ migrated: { ...this.device.migrated, [actor]: true } }, { quiet: true });
  }
  // The inbox's tab follows the account; its panes are this device's (a phone and a desktop differ in height).
  tab() { return this.store().get("ui:tab") === "todo" ? "todo" : "activity"; }
  setTab(id) { this.store().set("ui:tab", id === "todo" ? "todo" : "activity"); this.changed(); }
  // A pane is open unless the member folded it; the last pane (Read, Archived) is folded unless the member opened it.
  paneOpen(tab, id, last = false) { const value = this.device.panes?.[tab]?.open?.[id]; return typeof value === "boolean" ? value : !last; }
  setPaneOpen(tab, id, open) { this.savePanes(tab, item => ({ ...item, open: { ...item.open, [id]: Boolean(open) } })); }
  paneShare(tab, id) { const value = this.device.panes?.[tab]?.shares?.[id]; return Number.isFinite(value) ? value : 1; }
  setPaneShares(tab, shares) {
    const clean = Object.fromEntries(Object.entries(shares).filter(([id, value]) => PANE_ID.test(id) && Number.isFinite(value)).map(([id, value]) => [id, Math.min(Math.max(value, SHARE_MIN), SHARE_MAX)]));
    this.savePanes(tab, item => ({ ...item, shares: { ...item.shares, ...clean } }));
  }
  savePanes(tab, change) {
    if (!Object.hasOwn(PANES, tab)) return;
    const panes = this.device.panes || {}, item = panes[tab] || { open: {}, shares: {} };
    this.saveDevice({ panes: { ...panes, [tab]: change(item) } }, { quiet: true });
  }
  // When this device first showed each row (to-dos and mention reminders carry no time of their own): the delivery
  // receipt's time when there is one (it says when the reminder arrived), else now. Kept for the newest SEEN_MAX rows.
  arrivals(actor, rows, { record: keep = true } = {}) {
    const seen = this.device.seen || {}, added = {}, times = new Map(), now = Date.now();
    for (const row of rows) {
      let at = seen[row.id];
      if (!Number.isSafeInteger(at)) { const receipt = this.delivery?.receipt(actor, row.id)?.at; at = Number.isSafeInteger(receipt) && receipt <= now ? receipt : now; added[row.id] = at; }
      times.set(row.id, at);
    }
    if (keep && Object.keys(added).length) { this.timesMemo = null; this.saveDevice({ seen: Object.fromEntries(Object.entries({ ...seen, ...added }).sort((a, b) => a[1] - b[1]).slice(-SEEN_MAX)) }, { quiet: true }); }
    return times;
  }
  // An activity row is read when a device of the account marked it, or when it is older than the account's feed start.
  activityRead(row, store = this.store()) {
    // A row about a page that is deleted now is archived by derivation (read, out of the unread count, no banner) while
    // the page stays deleted; a restore brings back the account's own mark.
    if (this.deletedSubject(row)) return true;
    const mark = store.get(`r:${row.id}`);
    if (mark === 1 || mark === 0) return mark === 1;
    const before = store.get("feed:readBefore");
    return (Number.isSafeInteger(before) && row.at <= before) || row.read === true;
  }
  // The deleted page an Activity row is about (Identity's document lifecycle, 0.1.0): `{path, at, by}` or null. A row's
  // page (mentions, edits, page assignments, a review's agent notice), the page of a comment thread, or a document-bound
  // decision of a deleted page (decision rows and comments in its discussion). Moved pages are followed; a moved, archived
  // or unknown page is never deleted. Task rows (member task files) and summaries, notices and releases never are.
  deletedSubject(row, api = this.provider()) {
    const lifecycle = documentLifecycle(this.app);
    if (!lifecycle || !row || ["notice", "release", "summary", "task"].includes(row.kind) || row.reason === "assigned-task") return null;
    try {
      if (row.kind === "decision" || row.topicKind === "decision") {
        const decision = record(api, "decision", row.kind === "decision" ? row.topicId || row.decisionId : row.topicId);
        return decision && !decision.archived ? boundDecision(this.app, decision, lifecycle) : null;
      }
      if (row.kind === "comment" && row.topicKind === "task") return null;
      if (row.kind === "comment" && row.topicKind === "document" && row.topicId) {
        const thread = deletedThread(this.app, row.topicId, lifecycle);
        if (thread) return thread;
      }
      const path = row.kind === "agent" && Array.isArray(row.paths) && row.paths.length ? row.paths[0] : row.origin || row.path;
      return typeof path === "string" && path ? deletedDocument(this.app, path, lifecycle) : null;
    } catch { return null; }
  }
  activity(actor) { const store = this.store(actor), api = this.provider(); return (this.delivery?.inbox(actor) || []).map(row => ({ ...this.liveRow(row, api), read: this.activityRead(row, store) })); }
  // The Activity tab's entries, newest first: the feed's rows, folded into entries the same way on every device (an entry
  // is read when all its rows are), and each mention reminder the feed has no row for (mentionEntries).
  activityEntries(actor, api, reminders, { record: keep = true } = {}) {
    const state = this.delivery?.state || {}, rows = this.activity(actor);
    const entries = cluster(rows, { foldMinutes: state.foldMinutes || 30, threadMinutes: state.threadFoldMinutes || 5 }).map(entry => ({ ...entry, read: entry.rows.every(row => row.read) }));
    return [...entries, ...this.mentionEntries(actor, api, reminders, rows, { record: keep })].sort((a, b) => b.at - a.at || String(a.id).localeCompare(String(b.id)));
  }
  // Each mention is listed once: by the Git feed's row (a mention line, or a comment that mentions the member), else by
  // Identity's mention reminder, for pages the feed does not read (member task pages, boards) and while the feed is
  // behind or down. A reminder entry is read when a device of the account marked it (read or archived in Activity, or
  // read or archived while earlier builds listed it as a to-do), when this device recorded it before it started
  // delivering (baseline), or when it is older than the account's feed start.
  mentionEntries(actor, api, reminders, rows, { record: keep = true } = {}) {
    const list = (reminders || []).filter(row => isNews(row) && !row.acknowledged);
    if (!list.length) return [];
    const comments = new Set(), lines = new Set(), ids = new Set(), store = this.store(actor);
    for (const row of rows) {
      if (row.kind === "comment" && row.commentId) comments.add(row.commentId);
      if (row.kind !== "mention") continue;
      ids.add(row.id);
      for (const path of new Set([row.path, row.origin])) if (path && row.line > 0) lines.add(`${path}\u0000${row.line}`);
    }
    let lineKey = null;
    try { ({ lineKey } = require("../../orbit-collab-core/activity")); } catch { lineKey = null; }
    const covered = row => {
      if (row.commentId) return comments.has(row.commentId);
      const source = record(api, "task", row.targetId)?.source;
      if (!source?.path) return false;
      const first = Number.isSafeInteger(source.line) ? source.line : -1, end = Number.isSafeInteger(source.endLine) ? Math.min(source.endLine, first + 50) : first;
      for (let line = first; line >= 0 && line <= end; line++) if (lines.has(`${source.path}\u0000${line + 1}`)) return true;
      // The feed keys a mention by its line's text, so a candidate whose line moved is still found.
      if (typeof lineKey === "function" && typeof source.text === "string") {
        for (const text of source.text.split("\n").slice(0, 50)) {
          if (!text.includes("@")) continue;
          const key = lineKey(text);
          for (let occurrence = 0; occurrence < 5; occurrence++) if (ids.has(rowId(actor, "mention", source.path, key, occurrence))) return true;
        }
      }
      return false;
    };
    // The feed announces what it reads (delivery's rule for quiet reminders): every comment mention while it works, and a
    // mention in a page it reads while it works or while another member is still editing that page (it holds the change
    // until the session ends). Those reminders wait for the feed's row instead of showing early.
    // Until the feed has finished its first run for this reader in this session (right after a load or a plugin update),
    // it has not said whether it works: those reminders wait for that run instead of showing unread for a moment.
    const status = this.feed?.status, starting = Boolean(this.feed) && (status?.actor !== actor || status?.state === "idle");
    const healthy = starting || this.feed?.healthy?.(actor) === true;
    const announced = row => {
      if (row.category === "comment-mention" || (!row.category && row.commentId)) return healthy;
      const path = row.sourcePath || record(api, "task", row.targetId)?.source?.path || "";
      let holding = false;
      try { holding = Boolean(path) && this.feed?.held?.(actor, path) === true; } catch { holding = false; }
      return this.analyzed(path) && (healthy || holding);
    };
    // News reminders (a vote that ended) have no feed row: they always show while they apply.
    const shown = list.filter(row => !isMention(row) || (!covered(row) && !announced(row))), times = this.arrivals(actor, shown, { record: keep }), before = store.get("feed:readBefore");
    return shown.map(row => {
      const comment = row.commentId ? record(api, "comment", row.commentId) : null, written = Date.parse(comment?.history?.[0]?.at || "");
      const at = Number.isFinite(written) ? written : times.get(row.id), mark = store.get(`r:${row.id}`);
      const read = mark === 1 || mark === 0 ? mark === 1
        : this.todoRead(row.id) || this.archivedAt(row, store) !== undefined || this.delivery?.receipt(actor, row.id)?.status === "baseline" || (Number.isSafeInteger(before) && at <= before);
      const comment$ = row.category === "comment-mention" || Boolean(row.commentId), news = !isMention(row);
      const entry = { id: row.id, group: `reminder:${row.id}`, kind: news ? row.kind : comment$ ? "comment" : "mention", reason: news ? row.category : comment$ ? "comment-mention" : row.category === "decision-request-candidate" ? "decision-request" : "mention",
        category: row.category || "comment-mention", at, count: 1, read, reminder: row, ...(row.sender ? { sender: row.sender, senders: [row.sender] } : { senders: [] }) };
      entry.rows = [entry];
      return entry;
    });
  }
  // api.mentionTimes(ids): for each mention or request record (Identity task records), the newest `at` of the reader's
  // Git-feed mention rows that cover it, matched as mentionEntries() does (the page, also its earlier paths; a line in the
  // record's source range, or a mention row keyed by one of its lines); a re-send of the page (a row of a raised
  // `orbit_notify_round`) covers every mention in it. Else when the record's reminder arrived on this device. IDs without
  // a time are absent. Synchronous and never throws; results are kept until the rows change (changed()).
  mentionTimes(ids) {
    const times = new Map();
    try {
      const api = this.provider(), actor = api?.getActor?.();
      // Times carry no content, so they stay while Identity is briefly unhealthy (Board's order does not jump during a pull).
      if (!actor || !Array.isArray(ids) || !ids.length) return times;
      const memo = this.timesMemo?.actor === actor && this.timesMemo.api === api ? this.timesMemo : (this.timesMemo = { actor, api, values: new Map(), index: this.mentionRows(actor) });
      const { index, values } = memo, pages = new Map(), newest = (a, b) => (Number.isFinite(a) && a >= (b || 0) ? a : b);
      const paths = path => [path, ...(index.origins.get(path) || [])];
      const keys = source => (typeof source?.text === "string" ? source.text.split("\n").slice(0, 50).filter(text => text.includes("@")).map(text => lineKey(text)) : []);
      const wanted = [...new Set(ids)].filter(id => typeof id === "string" && id && !values.has(id)), sources = new Map();
      for (const id of wanted) { const source = record(api, "task", id)?.source; if (source?.path) sources.set(id, source); }
      // A re-send's row is keyed like a mention line's row plus the round: try each line of the page's records, latest rounds first.
      const resent = path => {
        if (pages.has(path)) return pages.get(path);
        const file = this.app.vault.getAbstractFileByPath(path), round = file ? notifyRound(this.app.metadataCache.getFileCache(file)?.frontmatter) : 0;
        const texts = new Set([...sources.values()].filter(source => source.path === path).flatMap(keys));
        let at;
        for (let r = round; r > 0 && r > round - 10; r--) for (const p of paths(path)) for (const key of texts) for (let k = 0; k < 5; k++) at = newest(index.ids.get(rowId(actor, "mention", p, key, k, r)), at);
        pages.set(path, at); return at;
      };
      for (const id of wanted) {
        const source = sources.get(id);
        let at;
        if (source) {
          const first = Number.isSafeInteger(source.line) ? source.line : -1, end = Number.isSafeInteger(source.endLine) ? Math.min(source.endLine, first + 50) : first;
          for (const p of paths(source.path)) {
            for (let line = first; line >= 0 && line <= end; line++) at = newest(index.lines.get(`${p}\u0000${line + 1}`), at);
            for (const key of keys(source)) for (let k = 0; k < 5; k++) at = newest(index.ids.get(rowId(actor, "mention", p, key, k)), at);
          }
          at = newest(resent(source.path), at);
        }
        if (!Number.isFinite(at)) {
          const reminder = this.reminderIds?.actor === actor ? this.reminderIds.map.get(id) : null, seen = reminder ? this.device.seen?.[reminder] : undefined;
          const receipt = reminder ? this.delivery?.receipt(actor, reminder)?.at : undefined;
          at = Number.isSafeInteger(seen) ? seen : Number.isSafeInteger(receipt) ? receipt : undefined;
        }
        values.set(id, Number.isFinite(at) ? at : null);
      }
      for (const id of ids) { const at = values.get(id); if (Number.isFinite(at)) times.set(id, at); }
    } catch { /* Board falls back to its own order. */ }
    return times;
  }
  // The reader's Git-feed mention rows by ID, by page line (stored and current path) and the earlier paths of moved pages.
  mentionRows(actor) {
    const ids = new Map(), lines = new Map(), origins = new Map(), newer = (map, key, at) => { if (!(map.get(key) >= at)) map.set(key, at); };
    for (const row of this.activity(actor)) {
      if (row.kind !== "mention" || !Number.isFinite(row.at)) continue;
      newer(ids, row.id, row.at);
      for (const path of new Set([row.path, row.origin])) if (path && row.line > 0) newer(lines, `${path}\u0000${row.line}`, row.at);
      if (row.origin && row.origin !== row.path) { if (!origins.has(row.path)) origins.set(row.path, new Set()); origins.get(row.path).add(row.origin); }
    }
    return { ids, lines, origins };
  }
  // Where a page that a row names lives now: the path itself while it exists, else where Identity's moves say the document
  // went (renames and folder moves, from Git and this session), else the stored path ("no longer available").
  livePath(path, api) {
    if (typeof path !== "string" || !path || this.app.vault.getAbstractFileByPath(path)) return path;
    try {
      const moves = api?.moves, found = moves?.version === 1 && typeof moves.resolve === "function" ? moves.resolve(path) : null;
      return typeof found === "string" && found && this.app.vault.getAbstractFileByPath(found) ? found : path;
    } catch { return path; }
  }
  // A row as it reads now: a moved page's row shows, opens and folds under the page's current path. The stored path stays
  // in `origin` (never saved), because Git reads (an edit's base text) and mention IDs use the path the row was made for.
  liveRow(row, api) {
    if (!row || ["notice", "release"].includes(row.kind)) return row;
    const path = this.livePath(row.path, api), paths = Array.isArray(row.paths) ? row.paths.map(item => this.livePath(item, api)) : row.paths;
    if (path === row.path && (!Array.isArray(paths) || paths.every((item, index) => item === row.paths[index]))) return row;
    const next = { ...row, origin: row.origin || row.path, path, ...(Array.isArray(paths) ? { paths } : {}) };
    for (const prefix of ["doc:", "thread:document:"]) if (path !== row.path && String(row.group).startsWith(`${prefix}${row.path}:`)) next.group = `${prefix}${path}${row.group.slice(prefix.length + row.path.length)}`;
    if (row.kind === "agent" && Array.isArray(paths) && row.group === `agent:page:${row.paths[0]}`) next.group = `agent:page:${paths[0]}`;
    return next;
  }
  markActivity(ids, read) {
    const store = this.store(), values = {};
    for (const id of ids) if (HASH.test(id)) values[`r:${id}`] = read ? 1 : 0;
    if (Object.keys(values).length) store.setMany(values);
    this.changed();
  }
  // A to-do's read mark follows the account: reading never completes it, so it stays listed until its work is done.
  todoRead(id) { return this.store().get(`t:${id}`) === 1; }
  markTodos(ids, read, options = {}) {
    const store = this.store(), values = {};
    for (const id of ids) if (HASH.test(id) && this.todoRead(id) !== read) values[`t:${id}`] = read ? 1 : null;
    if (Object.keys(values).length) store.setMany(values);
    if (!options.quiet) this.changed();
  }
  // "Mark all as read" on the To-do tab clears dots only; nothing is archived.
  async markAllTodosRead() { const { api, rows, actor } = await this.snapshot(); this.markTodos(this.todoList(rows, api, actor).open.map(row => row.id), true); }
  // Archiving is an account mark, like reading: the work itself is untouched. It also clears the dot. Task and decision
  // to-dos are archived by subject too (kind, record and category), so a reminder that renews with a new ID (a deadline
  // that turns overdue, the next step of an unanswered vote) stays archived on every device.
  archiveTodos(ids, rows = []) {
    const store = this.store(), now = Date.now(), values = {}, byId = new Map(rows.map(row => [row.id, row]));
    for (const id of ids) {
      if (!HASH.test(id)) continue;
      if (store.get(`a:${id}`) === undefined) values[`a:${id}`] = now;
      const row = byId.get(id) || this.snapshotRow(id);
      const subject = row && subjectKey(row);
      if (subject && store.get(`as:${subject}`) === undefined) values[`as:${subject}`] = now;
    }
    this.markTodos(ids, true, { quiet: true });
    if (Object.keys(values).length) store.setMany(values);
    this.changed();
  }
  restoreTodo(id) {
    const store = this.store(), row = this.snapshotRow(id), subject = row && subjectKey(row), values = {};
    if (store.get(`a:${id}`) !== undefined) values[`a:${id}`] = null;
    if (subject && store.get(`as:${subject}`) !== undefined) values[`as:${subject}`] = null;
    if (Object.keys(values).length) store.setMany(values);
    this.changed();
  }
  archivedAt(row, store = this.store()) {
    const own = store.get(`a:${row.id}`), subject = subjectKey(row), shared = subject ? store.get(`as:${subject}`) : undefined;
    return Number.isSafeInteger(own) ? own : Number.isSafeInteger(shared) ? shared : undefined;
  }
  // A shown to-do as the account remembers it (content-free) with this device's title for it, or null.
  snapshotRow(id, store = this.store()) {
    const value = store.get(`s:${id}`);
    if (!value || typeof value !== "object") return null;
    return snapshotOf(id, { ...value, title: this.device.titles[id] || value.title || "", at: store.stamp(`s:${id}`) || Date.now() });
  }
  // The To-do tab's rows. Listed reminders are open unless archived. A row shown before and no longer listed (its task
  // done or reassigned, its vote cast or closed, its review approved, its thread resolved, its record deleted) stays open
  // with its state until it is archived, unless a new reminder about the same subject replaced it. Acknowledged reminders
  // read as archived. Archive marks of listed to-dos never expire (they are refreshed while listed); snapshots and the
  // archive marks of to-dos that are no longer listed last 30 days. Release to-dos complete by themselves and leave.
  // `record: false` computes the same lists without any write (no snapshots, touches, prunes or titles): the status bar
  // count reads it, so counting never adds account-state writes or Git commits. Only the tab's own render records.
  todoList(rows, api, actor, now = Date.now(), { record: keep = true } = {}) {
    const store = this.store(actor), listed = this.todos(rows), acknowledged = rows.filter(row => row.acknowledged && !isNews(row));
    const subject = row => `${row.kind}:${row.targetId}`, subjects = new Set([...listed, ...acknowledged].map(subject)), ids = new Set([...listed, ...acknowledged].map(row => row.id));
    const titles = { ...this.device.titles }, writes = {};
    let titlesDirty = false;
    const remember = row => {
      if (row.kind === "release") return;
      const next = snapshotOf(row.id, { ...row, at: now });
      if (!next) return;
      const shared = shareable(next), previous = store.get(`s:${row.id}`);
      if (JSON.stringify(previous) !== JSON.stringify(shared)) writes[`s:${row.id}`] = shared; else if (keep) store.touch(`s:${row.id}`);
      if (next.title && titles[row.id] !== next.title) { titles[row.id] = next.title; titlesDirty = true; }
    };
    const open = [], done = [];
    for (const row of listed) {
      remember(row);
      const archivedAt = this.archivedAt(row, store);
      if (archivedAt !== undefined) {
        // Still listed: the archive mark stays (touch refreshes it at most daily, so retention never drops it).
        if (keep) { store.touch(`a:${row.id}`); const key = subjectKey(row); if (key) store.touch(`as:${key}`); }
        done.push({ ...row, archivedAt });
      } else open.push(row);
    }
    for (const row of acknowledged) {
      remember({ ...row, acknowledged: true });
      const archivedAt = this.archivedAt(row, store) ?? store.stamp(`s:${row.id}`);
      if (archivedAt && now - archivedAt < ARCHIVE_KEEP) done.push({ ...row, archivedAt });
    }
    const kept = [];
    for (const [key] of store.entries("s:")) {
      const id = key.slice(2);
      if (ids.has(id) || !HASH.test(id)) continue;
      const item = this.snapshotRow(id, store);
      if (!item) continue;
      const archivedAt = this.archivedAt(item, store), seen = store.stamp(key), stale = now - (archivedAt ?? seen) >= ARCHIVE_KEEP;
      const drop = () => {
        writes[key] = null; if (store.get(`a:${id}`) !== undefined) writes[`a:${id}`] = null;
        if (titles[id]) { delete titles[id]; titlesDirty = true; }
      };
      if (stale || subjects.has(subject(item)) || item.kind === "release") { drop(); continue; }
      // A mention (or news) shown as a to-do by an earlier build is not a to-do any more. Its snapshot stays until it
      // expires (a device on an earlier build would only write it again), and its archive mark keeps it read in Activity.
      if (isNews(item)) continue;
      // A to-do whose subject is gone (a deleted task, decision, comment or page) leaves at once, archived or not. Its
      // snapshot and archive mark go when the deletion is certain (deleteConfirmed); a record that is only missing for
      // a moment (a rescan) keeps them, and its to-do comes back with it.
      const ended = this.endState(item, api, actor);
      if (ended === "removed") { if (this.deleteConfirmed(item, api)) drop(); continue; }
      kept.push(item);
      // A reminder acknowledged through Identity is archived there (no Restore here) and keeps its snapshot's time.
      if (item.acknowledged) done.push({ ...item, archivedAt: archivedAt ?? seen, ended });
      else if (archivedAt !== undefined) done.push({ ...item, archivedAt, ended });
      else open.push({ ...item, ended });
    }
    if (kept.length > SNAPSHOT_MAX) for (const item of kept.sort((a, b) => b.at - a.at).slice(SNAPSHOT_MAX)) writes[`s:${item.id}`] = null;
    if (keep && Object.keys(writes).length) { try { store.setMany(writes); } catch (error) { console.error("Orbit Notify", error); } }
    if (keep && titlesDirty) this.saveDevice({ titles: Object.fromEntries(Object.entries(titles).slice(-SNAPSHOT_MAX)) }, { quiet: true });
    return { open, archived: done.sort((a, b) => b.archivedAt - a.archivedAt) };
  }
  // Whether a removed subject is certainly gone, not just unread for a moment: a page or task note that no longer exists
  // in the vault, or a decision or comment thread hidden by its deletion receipt.
  deleteConfirmed(item, api) {
    // A page that Identity's document lifecycle records as deleted may be restored: its marks stay until they expire.
    const missing = path => typeof path === "string" && Boolean(path) && !this.app.vault.getAbstractFileByPath(path) && !deletedDocument(this.app, path);
    if (item.kind === "page") return missing(item.targetId);
    if (item.kind === "task") return missing(item.sourcePath) || this.gone(api, "task", item.targetId, false, "");
    if (item.kind === "decision") return this.gone(api, "decision", item.targetId, false, "");
    if (item.kind === "document") return this.gone(api, "comment", item.targetId, false, "") || Boolean(item.commentId && (this.gone(api, "comment", item.commentId, false, "") || record(api, "comment", item.commentId)?.values?.deleted === true));
    return false;
  }
  // Why a to-do that is no longer listed went away, from the live records.
  endState(item, api, actor) {
    const id = item.targetId;
    if (item.kind === "sync") return "completed";
    if (item.kind === "page") {
      if (!this.app.vault.getAbstractFileByPath(id)) return "removed";
      // The review moved on (a verdict, a revision, a new round): not "completed", the card shows where it is now. A page
      // that is no longer under review has ended.
      const review = this.review(api, id);
      if (!review) return "ended";
      // A reader who is no longer one of its reviewers, authors or its requester is not part of the review any more.
      const owner = review.decisionId ? record(api, "decision", review.decisionId)?.values?.owner : "";
      return [...(review.reviewers || []), ...(review.authors || []), owner].includes(actor) ? "review" : "unassigned";
    }
    if (item.kind === "task") {
      const task = record(api, "task", id);
      if (!task) return "removed";
      if (task.values?.status === "canceled" || task.values?.archived) return "ended";
      if (task.values?.status === "done" || CANDIDATES.has(item.category)) return "completed";
      // An acceptance that left without the task being done (it went back to its assignees) has ended; a task submitted
      // for acceptance has handed in the assignee's part (the owner's acceptance to-do takes over).
      if (isAcceptance(item)) return "ended";
      if (task.values?.status === "in-review") return "submitted";
      return (task.assignees || [task.values?.assignee]).includes(actor) ? "completed" : "unassigned";
    }
    if (item.kind === "decision") {
      const decision = record(api, "decision", id);
      if (!decision || this.gone(api, "decision", id, false, "")) return "removed";
      // A document-bound decision of a deleted page leaves like a deleted subject; its snapshot stays (deleteConfirmed),
      // so a restored page brings the to-do back.
      if (!decision.archived && boundDecision(this.app, decision)) return "removed";
      if (item.category === "vote" && record(api, "ballot", `${id}--${actor}`)) return "completed";
      if (decision.values?.status === "closed" || decision.archived) return "ended";
      if (Array.isArray(decision.values?.eligible) && decision.values.eligible.length && !decision.values.eligible.includes(actor)) return "unassigned";
      return "completed";
    }
    if (item.kind === "document") {
      const root = record(api, "comment", id), comment = item.commentId ? record(api, "comment", item.commentId) : root;
      if (!root || !comment || comment.values?.deleted || this.gone(api, "comment", id, false, "")) return "removed";
      // A thread on a page that is deleted now leaves too; its snapshot stays until the page comes back or it expires.
      if (deletedThread(this.app, id)) return "removed";
      return "completed";
    }
    return "ended";
  }
  // Pending to-dos: acknowledged ones (an earlier build's "Remove from To-do") stay hidden, and mentions are not to-dos
  // (Activity shows them).
  todos(rows) { return rows.filter(row => !row.acknowledged && !isNews(row)); }
  // The status bar's to-do count: the To-do tab's open list (same rows, filters, archive and read marks), computed without
  // writes. Hidden while nothing is open or the identity is not ready; Identity's reminder count stands in without Notify.
  startCount() {
    const el = this.countEl = this.addStatusBarItem();
    el.classList.add("orbit-notify-status", "mod-clickable"); el.hidden = true;
    el.setAttribute("role", "button"); el.setAttribute("tabindex", "0"); el.setAttribute("data-tooltip-position", "top");
    const open = () => { void this.run(async () => { if (this.tab() !== "todo") this.setTab("todo"); await this.openInbox(); }); };
    this.registerDomEvent(el, "click", open);
    this.registerDomEvent(el, "keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } });
    for (const name of ["orbit-notify:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-collab:changed", "orbit-language:changed", "orbit-identity:lifecycle"]) this.registerEvent(this.app.workspace.on(name, () => this.queueCount()));
  }
  queueCount() { if (!this.active || !this.countEl) return; clearTimeout(this.countTimer); this.countTimer = setTimeout(() => { void this.renderCount(); }, 250); }
  async renderCount() {
    const el = this.countEl, generation = (this.countGeneration = (this.countGeneration || 0) + 1);
    let open = 0, unread = 0;
    try {
      const { rows, api, actor } = await this.snapshot();
      const list = this.todoList(rows, api, actor, Date.now(), { record: false }).open;
      open = list.length; unread = list.filter(row => !this.todoRead(row.id)).length;
    } catch { open = 0; unread = 0; }
    if (!this.active || el !== this.countEl || generation !== this.countGeneration) return;
    el.hidden = !open; el.classList.toggle("is-unread", unread > 0);
    el.textContent = t("To-do {count}", { count: open });
    const tip = t("{open} open to-dos, {unread} unread", { open, unread });
    el.setAttribute("aria-label", tip);
  }
  // One cycle: the Git feed first, then reminder delivery, so a pull is analyzed before reminder banners are decided.
  async refresh({ force = false } = {}) {
    if (!this.delivery) throw new Error(this.lastError || "Notification receipts are unavailable.");
    if (force) this.forceFeed = true;
    if (this.refreshing) { this.refreshPending = true; return this.refreshing; }
    const span = this.logger?.span("notify.refresh");
    this.refreshing = (async () => {
      do {
        this.refreshPending = false;
        const api = this.provider(), actor = api?.getActor();
        if (!actor || !this.current(actor, api)) throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
        const forced = this.forceFeed; this.forceFeed = false;
        await this.ensureAccount(actor, api);
        const ran = await this.feed.run(actor, api, { force: forced });
        // A backfill or long catch-up continues in a moment, after this cycle's reminders.
        if (ran?.more) { clearTimeout(this.moreTimer); this.moreTimer = setTimeout(() => this.schedule(), 1500); }
        await this.ingestReleases(actor, api);
        // Banners name their items from the journal; the feed reads new events from Git and can run ahead of it.
        if (this.journalBehind(actor, api)) { try { await api.refresh(); } catch { /* The banner then names less. */ } }
        const snapshot = await this.snapshot();
        if (snapshot.actor !== actor || snapshot.api !== api) { this.refreshPending = true; continue; }
        const result = await this.delivery.refresh(actor, { reminders: snapshot.rows, feedHealthy: this.feed.healthy(actor), analyzed: path => this.analyzed(path), held: path => this.feed.held(actor, path) }, api);
        if (["submitted", "baseline"].includes(result.status)) this.lastError = "";
      } while (this.refreshPending && this.active);
      this.changed();
    })().finally(() => { this.refreshing = null; span?.end(); });
    return this.refreshing;
  }
  // A pending comment or decision row whose event file is in the vault while the journal has no record of it yet. Each row
  // asks once, so an event the journal never loads cannot start a refresh loop.
  journalBehind(actor, api) {
    const bucket = this.delivery?.state.actors[actor], asked = (this.journalAsked ||= new Set());
    const behind = (bucket?.inbox || []).filter(row => bucket.receipts[row.id]?.status === "pending" && ["comment", "decision"].includes(row.kind) && !asked.has(row.id)
      && !record(api, row.kind, row.kind === "comment" ? row.commentId : row.decisionId || row.topicId) && !this.gone(api, row.kind, row.kind === "comment" ? row.commentId : row.decisionId || row.topicId, true, row.eventId));
    for (const row of behind) asked.add(row.id);
    return behind.length > 0;
  }
  permissionState() {
    const host = globalThis.Notification;
    return typeof host === "function" && ["granted", "denied", "default"].includes(host.permission) ? host.permission : "unsupported";
  }
  // The web permission can read "granted" while macOS or Windows still hides every banner, so a person confirms once per device.
  bannerState() {
    if (!this.delivery) return "unavailable";
    if (!this.delivery.state.enabled) return "off";
    const permission = this.permissionState(), check = this.device.check;
    return permission !== "granted" ? permission : check === "seen" ? "confirmed" : ["pending", "missed"].includes(check) ? check : "untested";
  }
  async permission() {
    const result = await this.notifier.requestPermission();
    if (!result.ok) throw new Error(result.message);
    this.lastError = ""; await this.retry();
  }
  async sendTest() {
    if (this.permissionState() === "default") { const granted = await this.notifier.requestPermission(); if (!granted.ok) throw new Error(granted.message); }
    const result = this.notifier.notify({ title: "Orbit", body: t("This is a test banner from Orbit. If you can read it, banners work on this device."), tag: "orbit-test" });
    if (!result.ok) throw new Error(result.message);
    this.saveDevice({ check: "pending", at: Date.now() });
  }
  confirmBanner(seen) { this.saveDevice({ check: seen ? "seen" : "missed", at: Date.now() }); }
  openSystemSettings() {
    const url = SETTINGS_URL[platform()];
    if (!url) throw new Error("Allow Obsidian in your system notification settings.");
    let shell = null;
    try { shell = require("electron")?.shell; } catch { shell = null; }
    if (typeof shell?.openExternal === "function") return shell.openExternal(url);
    window.open(url);
  }
  openSettings() {
    const settings = this.app.setting;
    if (typeof settings?.open !== "function") throw new Error("Open Settings → Orbit Notify.");
    settings.open(); settings.openTabById?.(this.manifest.id);
  }
  failures(actor) { const bucket = this.delivery?.state.actors[actor]; return bucket ? Object.values(bucket.receipts).filter(entry => entry.status === "failed").length : 0; }
  hasFailures(actor) { return this.failures(actor) > 0; }
  async retry() {
    if (!this.delivery) throw new Error("Notification receipts are unavailable.");
    const { actor, api, rows } = await this.snapshot(); await this.delivery.retry(actor, rows, api); await this.refresh();
  }
  async markAllRead() {
    if (!this.delivery) throw new Error("Notification receipts are unavailable.");
    const { actor, api, rows } = await this.snapshot();
    this.markActivity(this.activityEntries(actor, api, rows).flatMap(entry => entry.rows).filter(row => !row.read).map(row => row.id), true);
  }
  async snooze(id, milliseconds, expectedActor) {
    if (!this.delivery) throw new Error("Notification receipts are unavailable.");
    const { actor, api, rows } = await this.snapshot();
    if (expectedActor && actor !== expectedActor) throw new Error("Identity changed before snoozing.");
    await this.delivery.snooze(actor, id, milliseconds, rows, api);
    // Every device of the account holds the reminder until then.
    this.store(actor).set(`z:${id}`, Date.now() + milliseconds); this.changed();
  }
  // Details under a label that already says "Git activity": the last run, the reason of a failure and the cursor.
  feedDetails() {
    const status = this.feed?.status, actor = this.provider()?.getActor?.(), cursor = actor ? this.delivery?.cursor(actor) : null;
    if (!status || !status.at) return t("Not run yet.");
    const time = new Date(status.at).toLocaleString(language()), sha = cursor?.head.slice(0, 7) || "—";
    if (status.state === "unavailable") return t("Unavailable since {time}: {reason} · cursor {sha}", { time, reason: t(status.reason), sha });
    return t("Last run {time} · cursor {sha}", { time, sha });
  }
  // The Git feed never reads Orbit store files or member task pages for mentions, so mention candidates there keep their banners.
  analyzed(path) {
    if (!path || inStore(path) || isPersonalTaskPath(path)) return false;
    try { const file = this.app.vault.getAbstractFileByPath(path); return !["personal-tasks", "personal-board"].includes(file && this.app.metadataCache.getFileCache(file)?.frontmatter?.orbit_kind); }
    catch { return false; }
  }
  // The team's maintainers (tools/obsidian/sync.json), who may always send a page's mentions again; [] without the file.
  async maintainerLogins() {
    try { const config = JSON.parse(await this.app.vault.adapter.read(teamConfigPath(rootNames(this.app), "sync.json"))); return Array.isArray(config?.maintainers) ? config.maintainers.filter(validLogin) : []; }
    catch { return []; }
  }
  // Sends a page's mentions again by raising its orbit_notify_round: once Orbit Sync shares the change, every member the
  // page mentions (everyone, for @all) gets a new mention row. Each reader's device checks again who raised the round
  // (activity.js mayResend), so the page as it is now decides here too.
  async resendMentions(path, { notice = true } = {}) {
    const api = this.provider(), actor = api?.getActor();
    if (!actor || !this.current(actor, api)) throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    const file = typeof path === "string" ? this.app.vault.getAbstractFileByPath(path) : null;
    if (!(file instanceof TFile) || file.extension !== "md" || !this.allowed(file.path, api)) throw new Error("Choose a Markdown page that Orbit may read.");
    const raw = await this.app.vault.read(file);
    let properties = {}, body = raw;
    try { ({ properties, body } = splitFrontmatter(raw, parseYaml)); } catch { throw new Error("Fix this page's properties first."); }
    if (!mayResend(actor, properties || {}, await this.maintainerLogins())) {
      throw new Error("Only the page's owner and contributors, the team's maintainers and the members its orbit_notify_senders lists can send its mentions again.");
    }
    if (!mentionSpans(body, api.getMembers()).length) throw new Error("This page mentions nobody.");
    let round = 0;
    await this.app.fileManager.processFrontMatter(file, front => { round = notifyRound(front) + 1; front.orbit_notify_round = round; });
    if (notice) new Notice(t("This page's mentions go out again (round {round}) once Orbit Sync shares the change.", { round }));
    return { path: file.path, round };
  }
  allowed(path, api = this.provider()) {
    try { return typeof path === "string" && safePath(path) && !protectedPath(path) && !archivedPath(path, this.app) && Boolean(api?.workspace?.allowedSource?.(path)); }
    catch { return false; }
  }
  // Deleting hides a comment thread or decision behind a receipt and keeps its event files, so deletion is read from
  // Identity's hidden(). Receipts from before that change removed the event files: a missing record whose event file is
  // gone counts as deleted too (unless the journal has simply not loaded it yet).
  gone(api, kind, id, missing, eventId) {
    try { if (id && typeof api?.hidden === "function" && api.hidden(kind, id)) return true; } catch { /* Identity is unloading. */ }
    return Boolean(missing && eventId && this.deleted(eventId));
  }
  deleted(eventId) {
    try { return !(typeof eventId === "string" && eventId && recordFile(this.app, "events", eventId)); }
    catch { return true; }
  }
  // What a row points at, live from the vault and records. gone: its comment or decision was deleted.
  target(row, api) {
    const page = (path, line = 0) => ({ kind: "page", path, line, title: path ? basename(path) : "", unavailable: !path || !this.allowed(path, api) || !this.app.vault.getAbstractFileByPath(path) });
    const task = id => { const found = record(api, "task", id); return { kind: "task", id, title: found?.values?.title || "", path: found?.source?.path || "", unavailable: !found }; };
    const decision = id => { const found = record(api, "decision", id); return { kind: "decision", id, title: found?.values?.title || "", unavailable: !found }; };
    if (row.kind === "notice") return { kind: "none" };
    if (row.kind === "release") { const record = this.releaseOf(row.path); return { kind: "release", path: row.path, title: record?.title || "", unavailable: !record }; }
    if (row.kind === "agent") return row.paths?.length ? page(row.paths[0]) : row.decisions?.length ? decision(row.decisions[0]) : row.tasks?.length ? task(row.tasks[0]) : { kind: "none" };
    if (row.kind === "assignment" && row.topicKind === "task") return task(row.topicId);
    if (row.kind === "decision") { const found = decision(row.decisionId || row.topicId); return { ...found, gone: this.gone(api, "decision", found.id, found.unavailable, row.eventId) }; }
    if (row.kind === "comment") {
      const comment = record(api, "comment", row.commentId), topic = row.topicKind === "task" ? task(row.topicId) : row.topicKind === "decision" ? decision(row.topicId) : page(this.topicPath(row, api), row.line);
      const gone = comment?.values?.deleted === true || this.gone(api, "comment", row.commentId, !comment, row.eventId) || (row.topicKind === "decision" && this.gone(api, "decision", row.topicId, false, ""));
      return { ...topic, gone };
    }
    return page(row.path, row.line);
  }
  // The heading a page line (1-based) sits under, from the metadata cache; a heading that repeats the page name is skipped.
  section(path, line) {
    try {
      const file = this.app.vault.getAbstractFileByPath(path), headings = (file && this.app.metadataCache.getFileCache(file)?.headings) || [];
      let found = "";
      for (const heading of headings) { if (heading.position.start.line > line - 1) break; found = heading.heading; }
      const text = plainTitle(found, 60);
      return text.toLocaleLowerCase() === basename(path).toLocaleLowerCase() ? "" : text;
    } catch { return ""; }
  }
  located(path, line) { const section = line > 0 ? this.section(path, line) : ""; return section ? `${basename(path)} › ${section}` : basename(path); }
  // A mention candidate's page and the heading above it.
  trail(task) {
    const path = task.source.path, name = basename(path).toLocaleLowerCase();
    const headings = (Array.isArray(task.source.headings) ? task.source.headings : []).map(item => plainTitle(typeof item === "string" ? item : item?.text || "", 60)).filter(item => item && item.toLocaleLowerCase() !== name);
    return headings.length ? `${basename(path)} › ${headings.at(-1)}` : basename(path);
  }
  review(api, path) { try { return api?.reviews?.get?.(path) || null; } catch { return null; } }
  // Who asked for changes: the reviewer whose verdict on the review decision is "revise", else the only other reviewer.
  requester(api, review, actor) {
    if (!review) return "";
    const others = (review.reviewers || []).filter(login => login !== actor);
    const voted = review.decisionId ? others.find(login => record(api, "ballot", `${review.decisionId}--${login}`)?.values?.choices?.[0] === "revise") : "";
    return voted || (others.length === 1 ? others[0] : "");
  }
  // A decision's vote as every device computes it (core decisionState), with the number of members who may vote. The
  // ballots are read once per moment, not once per row.
  voteOf(api, decision) {
    try {
      const now = Date.now();
      if (this.ballotCache?.api !== api || now - this.ballotCache.at > 1000) this.ballotCache = { api, at: now, list: api?.list?.("ballot") || [] };
      const ballots = this.ballotCache.list.filter(ballot => ballot.values?.decisionId === decision.id || ballot.id.startsWith(`${decision.id}--`));
      const state = decisionState(decision, ballots, { team: typeof api?.team === "function" ? api.team() : null, now });
      const eligible = decision.values?.eligible || [];
      return { ...state, total: eligible.length ? new Set(eligible).size : memberList(api).length };
    } catch { return null; }
  }
  priority(value, add) { if (Object.hasOwn(PRIORITY, value)) add({ text: t(PRIORITY[value][0]), tone: PRIORITY[value][1] }); }
  taskContext(values, add) {
    if (!values) return;
    if (values.due) add({ text: t("Due {date}", { date: dueText(values.due) }), tone: dueTone(values.due) });
    this.priority(values.priority, add);
  }
  // What a row is about, read live from the records, the review service and the metadata cache (rows store no titles): the
  // target, the item its sentence names (a title, with the section of a page line), the person behind a reminder, a
  // decision's outcome, and context parts ({text, tone} or {size}) such as due date, priority, round, section and size.
  facts(row, activity, api) {
    const facts = { target: null, item: "", note: "", section: "", title: "", sender: "", outcome: "", archived: false, review: null, context: [] }, add = part => facts.context.push(part);
    if (activity) {
      const target = facts.target = this.target(row, api);
      if (target.kind === "none") return facts;
      if (target.kind === "release") {
        const record = this.releaseOf(row.path);
        facts.item = facts.title = record?.title || "";
        if (record?.summary) add({ text: plainTitle(record.summary, 80), fluid: true });
        return facts;
      }
      facts.item = target.kind === "page" && !target.unavailable && ["mention", "comment"].includes(row.kind) ? this.located(target.path, row.line) : target.title;
      // The item line: the note and the heading of the row's line (pages), or the task's or decision's title.
      facts.note = target.title;
      if (target.kind === "page" && !target.unavailable && ["mention", "comment", "edit"].includes(row.kind) && row.line > 0) facts.section = this.section(target.path, row.line);
      if (row.added || row.removed) add({ size: [row.added || 0, row.removed || 0] });
      if (row.reason === "assigned-task") this.taskContext(record(api, "task", row.topicId)?.values, add);
      if (target.kind === "decision" && !target.gone) {
        const found = record(api, "decision", target.id);
        if (row.kind === "decision") facts.outcome = outcomeLabel(found?.values);
        if (found?.archived) { facts.archived = true; add({ text: t("Archived"), tone: "gray" }); }
      }
      if (row.kind === "agent") { const more = (row.paths?.length || 0) + (row.decisions?.length || 0) + (row.tasks?.length || 0) - 1; if (more > 0) add({ text: t("+{count} more", { count: more }) }); }
      // Archived by derivation because its page was deleted: the reason, and who deleted it when known.
      const gone = this.deletedSubject(row, api);
      if (gone) {
        facts.archived = true;
        let name = gone.by;
        try { name = api?.getMembers?.().find(member => member.id === gone.by)?.label || gone.by; } catch { name = gone.by; }
        add({ text: name ? t("Document deleted by {name}", { name }) : t("Document deleted"), tone: "gray" });
      }
      return facts;
    }
    const actor = api?.getActor?.(), task = row.kind === "task" ? record(api, "task", row.targetId) : null, decision = row.kind === "decision" ? record(api, "decision", row.targetId) : null;
    facts.item = CANDIDATES.has(row.category) && task?.source?.path ? this.trail(task) : row.title;
    if (row.kind === "page") {
      const review = facts.review = this.review(api, row.targetId), round = row.round || review?.round || 1;
      facts.sender = row.category === "page-revise" ? this.requester(api, review, actor) : (review?.authors || []).find(login => login !== actor) || "";
      if (round > 1) add({ text: t("Round {n}", { n: round }), round: true });
    }
    if (task && ["assignment", "document-review"].includes(row.category) && task.values?.owner && task.values.owner !== actor) facts.sender = task.values.owner;
    // The current state first: the task's status, or the vote's phase with its progress and deadline (a finished to-do
    // shows how it ended instead).
    const live = !row.ended && !row.archivedAt, status = task?.values?.status;
    if (live && task && ["assignment", "deadline"].includes(row.category) && Object.hasOwn(TASK_STATUS, status)) add({ text: t(TASK_STATUS[status][0]), tone: TASK_STATUS[status][1], status: true });
    // An acceptance to-do names the due date when there is one; it never asks its owner to confirm a deadline.
    if (task && row.category === "assignment") { if (row.due) add({ text: t("Due {date}", { date: dueText(row.due) }), tone: dueTone(row.due) }); else if (!isAcceptance(row)) add({ text: t("Deadline needs confirmation") }); }
    if (task && ["assignment", "deadline"].includes(row.category)) this.priority(task.values?.priority, add);
    const vote = facts.vote = live && decision ? this.voteOf(api, decision) : null;
    if (vote && Object.hasOwn(VOTE_PHASE, vote.phase)) {
      add({ text: t(VOTE_PHASE[vote.phase][0]), tone: VOTE_PHASE[vote.phase][1], status: true });
      if (vote.phase === "voting") add({ text: t("{count}/{total} voted", { count: vote.tally?.voters || 0, total: vote.total }) });
      if (vote.deadline && ["voting", "ended"].includes(vote.phase)) add({ text: t(vote.phase === "ended" ? "Ended {date}" : "Closes {date}", { date: dueText(vote.deadline) }) });
    } else if (row.category === "vote" && row.due) add({ text: t("Due {date}", { date: dueText(row.due) }) });
    if (decision?.archived) { facts.archived = true; add({ text: t("Archived"), tone: "gray" }); }
    return facts;
  }
  // Banner facts: the live facts, with a new task read from its member file while Identity's scan has not caught up.
  async bannerFacts(row, activity, api) {
    const facts = this.facts(row, activity, api);
    if (activity && row.reason === "assigned-task" && !facts.item) {
      const data = await this.fileTask(row, api);
      if (data) { facts.item = data.title; this.taskContext(data, part => facts.context.push(part)); }
    }
    // An edit's banner names the section it changed, as the inbox's item line does.
    const context = row.kind === "edit" && facts.section ? [{ text: t("Section {title}", { title: quote(facts.section) }) }, ...facts.context] : facts.context;
    return { item: facts.item, title: facts.title, sender: facts.sender, outcome: facts.outcome, context };
  }
  // A task block read from its member file: the Git feed can run ahead of Identity's scan of that file.
  async fileTask(row, api) {
    if (!row.path || !this.allowed(row.path, api)) return null;
    const file = this.app.vault.getAbstractFileByPath(row.path);
    if (!file || file.extension !== "md") return null;
    try { return parsePersonalTasks(await this.app.vault.cachedRead(file))?.tasks.find(task => task.data.id === row.topicId)?.data || null; } catch { return null; }
  }
  // The page of a comment thread: the task's source, the document's current location, or none for a decision.
  topicPath(row, api) {
    try {
      if (row.topicKind === "task") return record(api, "task", row.topicId)?.source?.path || row.path || "";
      if (row.topicKind === "decision") return "";
      return api?.comments?.location?.(row.topicId)?.path || row.path || "";
    } catch { return row.path || ""; }
  }
  // The original Markdown behind a row, read live: a comment, the mentioned or edited line, a decision's rationale, an agent's
  // summary or a mention candidate's line. Rows never store text, and a deleted (hidden) record is never quoted: its event
  // files stay in the vault but are not read.
  async excerptOf(row, api, cache = null, { todo = false } = {}) {
    if (todo) {
      // A mention candidate's block renders as in its note (a nested item, a callout, math), never as a raw line.
      if (CANDIDATES.has(row.category)) {
        const source = record(api, "task", row.targetId)?.source, text = typeof source?.text === "string" ? excerpts().blockExcerpt(source.text) : null;
        return text?.trim() ? { text, sourcePath: source.path || "" } : null;
      }
      if (row.kind === "sync") {
        const item = (await this.conflicts()).find(entry => entry.id === row.targetId);
        if (!item || !this.allowed(item.path, api)) return null;
        const file = this.app.vault.getAbstractFileByPath(item.path);
        if (!file || file.extension !== "md") return null;
        const text = excerpts().lineExcerpt(await this.fileText(file, cache), { path: item.path, line: Number.isSafeInteger(item.line) ? item.line : undefined, from: item.from, to: item.to, quote: item.quote });
        return text?.trim() ? { text, sourcePath: item.path } : null;
      }
      const comment = row.commentId ? record(api, "comment", row.commentId) : null;
      return comment && !comment.values.deleted && typeof comment.values.text === "string"
        ? { text: comment.values.text, sourcePath: this.topicPath({ topicKind: row.kind === "document" ? "document" : row.kind, topicId: row.targetId, path: row.sourcePath }, api) } : null;
    }
    if (row.kind === "agent") return row.summary ? { text: row.summary, sourcePath: row.paths?.[0] || "" } : null;
    if (["comment", "decision"].includes(row.kind) && this.target(row, api).gone) return null;
    if (row.kind === "comment") {
      const comment = record(api, "comment", row.commentId), values = comment ? comment.values : await this.eventPatch(row, "comment", row.commentId);
      return values && values.deleted !== true && typeof values.text === "string" ? { text: values.text, sourcePath: this.topicPath(row, api) } : null;
    }
    if (row.kind === "decision") {
      const id = row.decisionId || row.topicId, values = record(api, "decision", id)?.values;
      // With the record loaded, the outcome is in the headline and the excerpt keeps the rationale.
      if (values) return typeof values.rationale === "string" && values.rationale.trim() ? { text: values.rationale, sourcePath: "" } : null;
      const patch = await this.eventPatch(row, "decision", id), outcome = patch?.outcome;
      if (!outcome || typeof outcome !== "string") return null;
      const option = outcome === "yes" ? t("Yes") : outcome === "no" ? t("No") : outcome === "other" ? t("Other") : outcome;
      return { text: [t("Outcome: {option}", { option }), typeof patch.rationale === "string" ? patch.rationale : ""].filter(Boolean).join("\n\n"), sourcePath: "" };
    }
    if (!["mention", "edit"].includes(row.kind) || !row.line || !this.allowed(row.path, api)) return null;
    const file = this.app.vault.getAbstractFileByPath(row.path);
    if (!file || file.extension !== "md") return null;
    // The whole block(s) at the row's lines as they are now, found again by content after later edits (R7): nested items,
    // callouts, tables and math render as in the note. An edit marks what its sender changed since the row's base commit.
    const text = await this.fileText(file, cache), target = await this.lineTarget(row, text, api);
    if (!target) return null;
    if (row.kind === "mention") { const markdown = excerpts().lineExcerpt(text, target); return markdown?.trim() ? { text: markdown, sourcePath: row.path } : null; }
    const result = excerpts().editExcerpt(text, await this.baseText(row), target);
    return result?.markdown?.trim() ? { text: result.markdown, removed: result.removed || "", sourcePath: row.path } : null;
  }
  // Where a mention or edit row points now (0-based lines for reveal.js): its content keys, else, for rows stored before
  // keys existed, the mention line found by the row's ID, else the stored line while it still holds the mention.
  async lineTarget(row, text, api) {
    const line = row.line > 0 ? row.line - 1 : undefined, endLine = row.endLine > row.line ? row.endLine - 1 : undefined;
    if (row.lineKey || row.blockKey || row.kind !== "mention") return { path: row.path, line, endLine, lineKey: row.lineKey || "", blockKey: row.blockKey || "" };
    const index = this.mentionIndex(row, text.replace(/\r\n?/g, "\n").split("\n"), api);
    return index >= 0 ? { path: row.path, line: index } : null;
  }
  // The page at an edit row's base commit, read from Git once per row (Git is only read). Null without Git or a base.
  baseText(row) {
    const origin = row.origin || row.path;
    if (!row.base || !origin) return Promise.resolve(null);
    const spec = `${row.base}:${origin}`, bases = (this.bases ||= new Map());
    if (!bases.has(spec)) {
      bases.set(spec, (async () => {
        const root = this.app.vault.adapter?.getBasePath?.();
        if (!root) return null;
        const { GitHistory, gitBinary } = require("../../orbit-collab-core/git-history");
        const git = new GitHistory({ root, gitPath: await gitBinary(this.app) });
        // A page renamed in the same change was at an earlier name at base: the names it had before (Identity's moves) are tried next.
        let names = [origin];
        try { const history = this.provider()?.moves?.history?.(origin); if (Array.isArray(history)) names = [...new Set([origin, ...history.map(move => move.from).reverse()])].slice(0, 8); } catch { /* The stored name only. */ }
        try {
          const specs = names.map(name => `${row.base}:${name}`), blobs = await git.blobs(specs);
          for (const item of specs) { const blob = blobs.get(item); if (typeof blob?.text === "string") return blob.text; }
          return null;
        }
        finally { try { git.dispose(); } catch { /* Already closed. */ } }
      })().catch(() => null));
      // A bounded cache: the oldest entry leaves first.
      if (bases.size > 200) bases.delete(bases.keys().next().value);
    }
    return bases.get(spec);
  }
  // The event file a feed row came from: the Git feed can run ahead of Identity's journal, so a banner preview or a
  // fresh inbox row reads the event's own patch until the journal has loaded the record.
  async eventPatch(row, entity, entityId) {
    const file = typeof row.eventId === "string" && row.eventId ? recordFile(this.app, "events", row.eventId) : null;
    if (!file || file.extension !== "json") return null;
    try {
      const event = JSON.parse(await this.app.vault.cachedRead(file));
      return event?.entity === entity && event.entityId === entityId && event.patch && typeof event.patch === "object" && !Array.isArray(event.patch) ? event.patch : null;
    } catch { return null; }
  }
  async fileText(file, cache) {
    const hit = cache?.get(file.path), stamp = `${file.stat?.mtime}:${file.stat?.size}`;
    if (hit?.stamp === stamp) return hit.text;
    const text = await this.app.vault.cachedRead(file);
    cache?.set(file.path, { stamp, text }); return text;
  }
  // The feed keys a mention row by its line's normalized text, so the line is found again after edits above it; otherwise
  // the stored line counts only while it still mentions the reader.
  mentionIndex(row, lines, api) {
    let lineKey = null;
    try { ({ lineKey } = require("../../orbit-collab-core/activity")); } catch { lineKey = null; }
    const actor = api?.getActor?.();
    if (typeof lineKey === "function") for (let index = 0; index < lines.length; index++) {
      if (!lines[index].includes("@")) continue;
      const key = lineKey(lines[index]);
      for (let occurrence = 0; occurrence < 5; occurrence++) if (rowId(actor, "mention", row.origin || row.path, key, occurrence) === row.id) return index;
    }
    const index = row.line - 1;
    return lines[index] && mentionSpans(lines[index], memberList(api)).some(span => span.all || span.login === actor) ? index : -1;
  }
  // Banner previews read the same live text as the inbox; notifications.js turns it into plain text.
  async previewText(row, activity, api) { return (await this.excerptOf(row, api, null, { todo: !activity }))?.text || ""; }
  // A banner click: one row opens that row, several open the inbox. The identity is rechecked first.
  async openTarget(actor, id, api) {
    if (!this.current(actor, api)) throw new Error("Identity changed. Open the current reminder inbox instead.");
    if (!id) return this.openInbox();
    if (this.delivery?.inbox(actor).some(row => row.id === id)) return this.openActivity(actor, id, api);
    const { rows } = await this.snapshot(), result = await this.openReminder(actor, id, api);
    if (isNews(rows.find(row => row.id === id))) this.markActivity([id], true); else this.markTodos([id], true, { quiet: true });
    return result;
  }
  // A mention reminder in Activity opens like its to-do did (the mentioned line, the comment thread), then reads.
  async openMention(actor, entry, api) {
    const result = await this.openReminder(actor, entry.id, api, entry.reminder);
    if (!this.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    this.markActivity([entry.id], true);
    return result;
  }
  // One click on an activity row (or its headline item) goes to its place by the navigation matrix, then marks it read.
  // A failure leaves it unread and throws a short message for the row; a place found only nearby resolves with a note.
  async openActivity(actor, id, api) {
    if (!this.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    const row = this.liveRow(this.delivery?.inbox(actor).find(item => item.id === id), api);
    if (!row) throw new Error("This notification is no longer in the inbox.");
    if (row.kind === "release") { const result = await this.openRelease(row.path, "notes"); this.markActivity([id], true); return result; }
    const result = row.kind === "notice" ? null : await this.goActivity(row, api);
    if (!this.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    this.markActivity(row.rows?.map(item => item.id) || [id], true);
    return result;
  }
  async goActivity(row, api) {
    const nav = navigation(), target = this.target(row, api), gone = Boolean(target.gone), line = row.line > 0 ? row.line - 1 : undefined;
    const page = path => { if (!path || !this.allowed(path, api) || !this.app.vault.getAbstractFileByPath(path)) throw new Error("This page is no longer available."); return path; };
    if (row.kind === "comment") {
      const options = gone ? undefined : { commentId: row.commentId };
      if (row.topicKind === "task") return this.noted(await this.openTask(row.topicId, options), gone && t("That comment was deleted; the task opened instead."));
      if (row.topicKind === "decision") {
        if (this.gone(api, "decision", row.topicId, !record(api, "decision", row.topicId), "")) throw new Error("This decision was deleted.");
        return this.noted(await this.openDecision(row.topicId, options), gone && t("That comment was deleted; the decision opened instead."));
      }
      const path = this.topicPath(row, api);
      if (gone) return this.noted(await revealInNote(this.app, { path: page(path), line }), t("That comment was deleted; the page opened where it was."));
      return this.landed(await nav.revealThread(this.app, { topicId: row.topicId, commentId: row.commentId, comments: api.comments, path: path && this.allowed(path, api) ? path : "", line }), path);
    }
    if (row.kind === "decision") {
      if (gone) throw new Error("This decision was deleted.");
      return this.openDecision(row.decisionId || row.topicId);
    }
    if (row.kind === "agent") {
      if (row.paths?.length) return nav.revealPage(this.app, page(row.paths[0]));
      if (row.decisions?.length) return this.openDecision(row.decisions[0]);
      if (row.tasks?.length) return this.openTask(row.tasks[0]);
      return null;
    }
    if (row.kind === "assignment" && row.topicKind === "task") return this.openTask(row.topicId);
    if (row.kind === "assignment") return nav.revealPage(this.app, page(row.path));
    const path = page(row.path);
    if (row.kind === "summary") return revealInNote(this.app, { path });
    // An edit that carries its change opens the note with the changed passages flashed; changes.js falls back to the
    // row's line itself. Only an error there falls back to the plain open below.
    if (row.kind === "edit" && row.change && typeof row.change === "object") {
      try { await revealChange(this.app, row.change, { line }); return null; } catch { /* The plain open below. */ }
    }
    const file = this.app.vault.getAbstractFileByPath(path), text = await this.app.vault.cachedRead(file), at = await this.lineTarget(row, text, api);
    // A mention that is no longer on the page still opens the page where it was.
    if (!at) return this.noted(await revealInNote(this.app, { path, line }), this.nearNote(path));
    return this.landed(await revealInNote(this.app, at), path);
  }
  // A note when the exact place was not found again and the page opened at the nearest place there is. Orbit Comments
  // reports a passage it lost as "detached"; reveal.js reports how it found its target.
  landed(result, path) {
    if (!result || typeof result !== "object") return result;
    const near = typeof result.status === "string" ? result.status === "detached" : !result.exact && !["range", "key", "blockId", "quote"].includes(result.found);
    return near ? this.noted(result, this.nearNote(path)) : result;
  }
  nearNote(path) { return t("{page} opened near where it was: that text has changed since.", { page: basename(path || "") || t("The page") }); }
  noted(result, note) { return note ? { ...(result && typeof result === "object" ? result : {}), note } : result; }
  // The headline's item or the meta line's page; an activity row it belongs to is marked read.
  async openTopic(actor, id, target, api) {
    if (!this.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    if (target.kind === "task") await this.openTask(target.id);
    else if (target.kind === "decision") await this.openDecision(target.id);
    else if (target.kind === "page") await this.openPath(target.path, target.line || 0, api);
    if (id && this.activity(actor).some(row => row.id === id && !row.read)) this.markActivity([id], true);
  }
  // A page at a 1-based line, or at its top (no line).
  async openPath(path, line, api) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || file.extension !== "md" || file.path !== path || !this.allowed(path, api)) throw new Error("This page is no longer available.");
    return revealInNote(this.app, { path, ...(line > 0 ? { line: line - 1 } : {}) });
  }
  async openDecision(id, options) {
    const decisions = this.app.plugins?.plugins?.["orbit-decisions"]?.api;
    if (decisions?.version !== 1 || typeof decisions.openDecision !== "function") throw new Error("Enable Orbit Decisions to open this decision.");
    return decisions.openDecision(id, options);
  }
  async openTask(id, options) {
    const board = this.boardApi();
    if (typeof board?.openTask !== "function") throw new Error("Enable Orbit Board to open this task.");
    return board.openTask(id, options);
  }
  async openHistory(path) { await reviewUi().openTrajectory(this.app, path); }
  // Task to-dos change the task through the Board, guarded by the heads of the task as it is now.
  async updateTask(actor, api, id, patch) {
    if (!this.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    const board = this.boardApi(), task = record(api, "task", id);
    if (typeof board?.updateTask !== "function") throw new Error("Enable Orbit Board to change this task.");
    if (!task) throw new Error("This task is no longer available.");
    await board.updateTask(id, patch, { expectedHeads: task.heads });
  }
  completeTask(actor, api, id) { return this.updateTask(actor, api, id, { status: "done" }); }
  // Submit for acceptance: the task waits for its owner's acceptance (Board's In review).
  submitTask(actor, api, id) { return this.updateTask(actor, api, id, { status: "in-review" }); }
  decisionsApi() { const api = this.app.plugins?.plugins?.["orbit-decisions"]?.api; return api?.version === 1 ? api : null; }
  // A ballot from the card goes through Decisions' own ballot path (its checks, then the journal's).
  async castVote(actor, api, id, choices) {
    if (!this.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    const decisions = this.decisionsApi();
    if (typeof decisions?.vote !== "function") throw new Error("Update and enable Orbit Decisions to vote here.");
    await decisions.vote(id, choices);
  }
  setDue(actor, api, id, due) { return this.updateTask(actor, api, id, { due }); }
  pickDue(anchor, row, onPick) { require("../../orbit-collab-core/date-picker").openDatePicker(anchor, { value: row.due || "", onPick }); }
  // A to-do opens by the navigation matrix: a listed reminder as it is now, a finished one (shown) from its snapshot, so a
  // completed task or a closed vote still opens its details. A page is opened only while it is in scope.
  async openReminder(actor, id, api, shown = null) {
    if (!this.current(actor, api)) throw new Error("Identity changed. Open the current reminder inbox instead.");
    if (!id) return this.openInbox();
    const current = await this.snapshot();
    if (current.api !== api || current.actor !== actor) throw new Error("Reminder changed or was acknowledged; refresh the inbox.");
    const row = current.rows.find(item => item.id === id) || (shown?.id === id && (shown.ended || shown.archivedAt) ? shown : null) || this.snapshotRow(id);
    if (!row) throw new Error("Reminder changed or was acknowledged; refresh the inbox.");
    if (row.kind === "sync") return this.openConflict(row.targetId, { reveal: true });
    if (row.kind === "release") return this.openRelease(row.targetId, "notes");
    const path = row.kind === "page" ? row.targetId : CANDIDATES.has(row.category) || row.category === "document-review" ? record(api, "task", row.targetId)?.source?.path : "";
    if (path !== undefined && path !== "" && !this.allowed(path, api)) throw new Error("This page is no longer available.");
    if (CANDIDATES.has(row.category) && !path) throw new Error("This mention is no longer available.");
    const result = await navigation().openReminderTarget(this.app, row, { get: (kind, key) => api.get(kind, key), comments: api.comments });
    return row.kind === "document" ? this.landed(result, row.sourcePath || path) : result;
  }
  async openInbox() {
    if (!this.active) return;
    let leaf = this.app.workspace.getLeavesOfType(VIEW)[0];
    if (!leaf) { leaf = this.app.workspace.getRightLeaf(false); if (!leaf) throw new Error("The right sidebar is unavailable."); await leaf.setViewState({ type: VIEW, active: true }); }
    await this.app.workspace.revealLeaf(leaf); return leaf.view;
  }
  // JSON requests for agent sessions, routed here by agent.mjs for every notify.* operation.
  async request(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.operation !== "string") throw new Error("Provide a JSON request object with an operation.");
    if (input.operation === "notify.review") return this.reviewRequest(input);
    if (input.operation === "notify.list") return this.listRequest();
    if (input.operation === "notify.resend") {
      const unknown = Object.keys(input).filter(key => !["operation", "path"].includes(key));
      if (unknown.length) throw new Error(`Unknown notify.resend fields: ${unknown.join(", ")}.`);
      return this.resendMentions(input.path, { notice: false });
    }
    if (["notify.read", "notify.archive", "notify.restore"].includes(input.operation)) {
      const allowed = input.operation === "notify.read" ? ["operation", "ids", "read"] : ["operation", "ids"];
      const unknown = Object.keys(input).filter(key => !allowed.includes(key));
      if (unknown.length) throw new Error(`Unknown ${input.operation} fields: ${unknown.join(", ")}.`);
      if (input.read !== undefined && typeof input.read !== "boolean") throw new Error("read must be true or false.");
      if (input.operation === "notify.read") return this.markReadIds(input.ids, input.read !== false);
      return input.operation === "notify.archive" ? this.archiveIds(input.ids) : this.restoreIds(input.ids);
    }
    throw new Error(`Unknown Orbit Notify operation: ${input.operation}`);
  }
  // Public marks (api.markRead / archive / restore and notify.read / archive / restore): IDs of activity rows or to-dos
  // of the current identity. Each returns { updated } (how many marks changed).
  checkIds(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => typeof id !== "string" || !HASH.test(id))) throw new Error("Invalid notification IDs.");
    return [...new Set(ids)];
  }
  async markReadIds(ids, read = true) {
    const list = this.checkIds(ids);
    if (typeof read !== "boolean") throw new Error("read must be true or false.");
    const { actor, api, rows: reminders } = await this.snapshot(), activity = this.activityMap(actor, api, reminders);
    const rows = list.filter(id => activity.has(id) && activity.get(id).read !== read), todos = list.filter(id => !activity.has(id) && this.todoRead(id) !== read);
    if (rows.length) this.markActivity(rows, read);
    if (todos.length) this.markTodos(todos, read);
    return { updated: rows.length + todos.length };
  }
  // Every activity row (feed rows and mention reminders) by ID, as Activity shows it now.
  activityMap(actor, api, reminders) { return new Map(this.activityEntries(actor, api, reminders, { record: false }).flatMap(entry => entry.rows).map(row => [row.id, row])); }
  // Archiving an activity row marks it read (it moves to Read); restoring marks it unread again.
  async archiveIds(ids) {
    const list = this.checkIds(ids), { actor, api, rows } = await this.snapshot(), lists = this.todoList(rows, api, actor), activity = this.activityMap(actor, api, rows);
    const open = new Map(lists.open.map(row => [row.id, row])), wanted = list.filter(id => open.has(id)), news = list.filter(id => activity.has(id) && !activity.get(id).read);
    if (wanted.length) this.archiveTodos(wanted, [...open.values()]);
    if (news.length) this.markActivity(news, true);
    return { updated: wanted.length + news.length };
  }
  async restoreIds(ids) {
    const list = this.checkIds(ids), { actor, api, rows } = await this.snapshot(), lists = this.todoList(rows, api, actor), activity = this.activityMap(actor, api, rows);
    const archived = new Set(lists.archived.filter(row => !row.acknowledged).map(row => row.id)), wanted = list.filter(id => archived.has(id)), news = list.filter(id => activity.get(id)?.read === true);
    for (const id of wanted) this.restoreTodo(id);
    if (news.length) this.markActivity(news, false);
    return { updated: wanted.length + news.length };
  }
  menuView() { return this.app.workspace.getLeavesOfType?.(VIEW)?.[0]?.view || null; }
  menuActions(id) { return (this.menuView()?.menus?.get(id) || []).map(({ action, label }) => ({ action, label })); }
  runMenuAction(id, action) {
    const entry = this.menuView()?.menus?.get(id)?.find(item => item.action === action);
    if (!entry) throw new Error("This action is not available for that to-do.");
    entry.run(); return { ran: action };
  }
  async reviewRequest(input) {
    if (!this.delivery) throw new Error("Notification state is unavailable. Review Orbit Notify before requesting a review.");
    const api = this.provider(), actor = api?.getActor();
    if (!actor || !this.current(actor, api)) throw new Error("No current Orbit identity: enable Orbit Identity with the operator's Git identity and resolve its diagnostics before notify.review.");
    const unknown = Object.keys(input).filter(key => !REVIEW_FIELDS.includes(key));
    if (unknown.length) throw new Error(`Unknown notify.review fields: ${unknown.join(", ")}.`);
    const summary = typeof input.summary === "string" ? input.summary.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim() : "";
    if (!summary || summary.length > 200) throw new Error("summary must be 1–200 characters.");
    const list = (name, max) => {
      const value = input[name] ?? [];
      if (!Array.isArray(value) || value.length > 20 || value.some(item => typeof item !== "string" || !item || item.length > max) || new Set(value).size !== value.length) throw new Error(`${name} must be a list of at most 20 unique, non-empty strings.`);
      return [...value];
    };
    const paths = list("paths", 1024), decisions = list("decisions", 256), tasks = list("tasks", 256);
    for (const path of paths) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!file || file.extension !== "md" || file.path !== path || !this.allowed(path, api)) throw new Error(`Page is missing or outside the allowed scope: ${path}`);
    }
    for (const id of decisions) if (!api.get("decision", id)) throw new Error(`Decision not found: ${id}`);
    for (const id of tasks) if (!api.get("task", id)) throw new Error(`Task not found: ${id}`);
    if (input.key !== undefined && (typeof input.key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.key))) throw new Error("key must be 1–128 characters from A–Z, a–z, 0–9, '.', '_', ':' and '-'.");
    // A review request makes sure each review page's decision exists, so the Board links it from the start. Best effort:
    // a failure there never stops the notice (the first verdict creates the decision instead).
    for (const path of paths) {
      try { const review = this.review(api, path); if (review && review.state !== "approved" && typeof api.reviews?.ensureDecision === "function") await api.reviews.ensureDecision(path); }
      catch { /* The notice still goes out. */ }
    }
    const id = rowId(actor, "agent", input.key || JSON.stringify([paths, decisions, tasks, summary]));
    // Repeated requests about the same page fold into one inbox entry with one banner (the group names the first page).
    const row = { id, group: paths.length ? `agent:page:${paths[0]}` : `agent:${id}`, kind: "agent", reason: "agent-finished", sender: actor, senders: [actor], path: paths[0] || "", paths, decisions, tasks, summary, agent: true, request: true, at: Date.now(), count: 1 };
    const ingested = await this.delivery.ingest(actor, { rows: [row] }, api);
    if (ingested.status === "unavailable") throw new Error("Identity changed while recording the review request.");
    if (ingested.duplicates) return { id, status: "duplicate" };
    try { await this.refresh(); } catch { /* The row stays pending; the next refresh delivers it. */ }
    const status = this.delivery.receipt(actor, id)?.status;
    return { id, status: ["submitted", "folded", "failed"].includes(status) ? status : this.delivery.state.enabled ? "pending" : "disabled" };
  }
  // Rows without text: no titles, no summaries. Every row names its section (notify-sections.js). Activity lists the
  // feed's rows and the mention reminders it shows (with `category` and the reminder's `targetId`); to-do rows carry the
  // account's read and archive marks.
  async listRequest() {
    const { actor, api, rows } = await this.snapshot(), receipts = this.delivery?.state.actors[actor]?.receipts || {};
    const strip = ({ title, summary, reminder, rows: _rows, ...row }) => row;
    const status = this.feed?.status || {};
    const activity = [...this.activityMap(actor, api, rows).values()].map(row => {
      const extra = row.reminder ? { targetId: row.reminder.targetId, sourcePath: row.reminder.sourcePath || "", ...(row.reminder.commentId ? { commentId: row.reminder.commentId } : {}) } : {};
      return { ...strip(row), ...extra, section: activitySection(row) };
    });
    return { actor, feed: { state: status.state || "idle", reason: status.reason || "", at: status.at || 0, cursor: this.delivery?.cursor(actor)?.head || "" },
      activity, todo: this.todos(rows).map(row => ({ ...strip(row), section: todoSection(row) || "tasks", delivery: receipts[row.id]?.status || "", read: this.todoRead(row.id), archived: this.archivedAt(row) !== undefined })) };
  }
  onunload() {
    void this.logger?.dispose().catch(() => {});
    this.active = false; clearTimeout(this.timer); clearTimeout(this.moreTimer); clearTimeout(this.countTimer); this.countEl = null; this.stopWatch?.(); this.feed?.dispose(); this.delivery?.dispose(); this.notifier?.dispose(); this.api = undefined; this.bases = null;
    // Pending account marks are written before the plugin goes.
    void this.account?.store?.dispose?.(); this.account = null;
    // The inbox's leaves stay where they are: Obsidian opens them again when the plugin loads again (an update through
    // Orbit Sync), so an update no longer closes the panel or takes it out of the team layout.
    // Identity shows its fallback reminder count again (api is gone now).
    this.app.workspace.trigger("orbit-notify:changed");
  }
};
