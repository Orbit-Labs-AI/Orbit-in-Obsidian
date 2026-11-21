"use strict";
// Review UI shared by Board, Decisions and Notify: the review states and steps (labels, tones, buttons), the review row
// of a decision, and the Git-graph-like history that reviews and decisions share. A review trajectory is one reviewed
// page's history from Identity's api.reviews.timeline(); a decision history is one decision's from decisionTimeline().
// Contract (kept stable): openTrajectory(app, path) opens a page's review trajectory and resolves once it is shown;
// renderTrajectory(parent, timeline, options) draws either kind inline (timeline.kind "decision", else a review) and
// returns a cleanup function; decisionTimeline(api, id) builds a decision's timeline and openDecisionHistory(app, id)
// opens its dialog. Styles: section "Reviews (shared)" in orbit-identity/styles.css, loaded whenever any Orbit plugin
// runs (Decisions adds the decision node variants). Only obsidian, i18n, the UI kit's helpers and core (the computed vote
// state) are imported, so any plugin can bundle this module without the comment editor.
const { Modal, setIcon } = require("obsidian");
const { t, language } = require("../runtime/i18n");
const { button } = require("./ui-kit");
const { ensureKitStyles } = require("../ui/kit-styles");
const { DECISION_FORMAT, EXTENSION_DAYS, MAX_EXTENSIONS, VOTE_GRACE_MS } = require("./core-constants");
const { decisionState, voteDeadline } = require("./decisions-tally");
const { documentLifecycle, documentEvents, boundDecision, reviewPagePath } = require("./notification-links");

// Review states: chip label and tone, and the lane title on the Board.
const REVIEW_STATES = Object.freeze({
  pending: Object.freeze({ label: "Pending review", tone: "accent", lane: "Pending review" }),
  "changes-requested": Object.freeze({ label: "Changes requested", tone: "orange", lane: "Changes requested" }),
  revised: Object.freeze({ label: "Revised", tone: "blue", lane: "Revised · awaiting re-review" }),
  approved: Object.freeze({ label: "Approved", tone: "green", lane: "Approved" }),
});
// Steps a person takes (api.reviews.transition targets), in button order: an author's revision report first, then the
// verdicts; reopening an approved page usually lives in menus.
const REVIEW_STEPS = Object.freeze({
  revised: Object.freeze({ label: "Mark revised", icon: "file-check-2" }),
  approved: Object.freeze({ label: "Approve", icon: "check" }),
  "changes-requested": Object.freeze({ label: "Request changes", icon: "pencil-line" }),
  pending: Object.freeze({ label: "Reopen review", icon: "rotate-ccw" }),
});
const STEP_ORDER = Object.freeze(Object.keys(REVIEW_STEPS));
// Verdict options of a review decision (review-state.js OPTIONS) and the step each one performs.
const VERDICT_STEPS = Object.freeze({ approve: "approved", revise: "changes-requested" });
const VERDICT_LABELS = Object.freeze({ approve: "Approve", revise: "Request changes" });
const VERDICT_TONES = Object.freeze({ approve: "green", revise: "orange" });

function el(parent, tag, className = "", text) {
  const node = parent.ownerDocument.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  parent.appendChild(node);
  return node;
}
function identity(app) {
  const api = app?.plugins?.plugins?.["orbit-identity"]?.api;
  return api?.version === 1 ? api : null;
}
// Identity's journal revision (it changes whenever list() or get() of a journal kind could answer differently), or null
// from builds without it.
function journalRevision(api) {
  try { return typeof api?.journalRevision === "function" ? api.journalRevision() : null; } catch { return null; }
}
// One listing of a journal kind per journal revision, shared by every view that reads it (decision cards, the dialog,
// history dialogs), and the same records grouped by the decision they belong to (ballots by decisionId or their
// "<decision>--<login>" ID, comments by decisionId). Without a revision every call lists again. The records are shared:
// callers never change them.
const listings = new WeakMap();
function cachedListing(api, kind) {
  const revision = journalRevision(api), cache = api && typeof api === "object" ? listings.get(api) : null;
  if (revision !== null && cache?.[kind]?.revision === revision) return cache[kind];
  let records = [];
  try { records = api?.list?.(kind) || []; } catch { records = []; }
  const entry = { revision, records, byDecision: null };
  if (revision !== null) listings.set(api, { ...(cache || {}), [kind]: entry });
  return entry;
}
function journalListing(api, kind) { return cachedListing(api, kind).records; }
function recordsByDecision(api, kind) {
  const entry = cachedListing(api, kind);
  if (entry.byDecision) return entry.byDecision;
  const map = new Map();
  for (const record of entry.records) {
    const ids = new Set([record?.values?.decisionId, kind === "ballot" ? String(record?.id || "").split("--")[0] : ""].filter(Boolean));
    for (const id of ids) { if (!map.has(id)) map.set(id, []); map.get(id).push(record); }
  }
  return (entry.byDecision = map);
}
const decisionRecords = (api, kind, id) => recordsByDecision(api, kind).get(id) || [];
// A history dialog reloads on orbit-collab:changed only when what it shows changed: the journal revision first (a change
// event without a new projection costs nothing), then `key()`, the heads of the records it reads. Builds without a journal
// revision reload on every event, as before.
function journalWatch(app, key, reload) {
  let revision, last = key();
  return () => {
    const next = journalRevision(identity(app));
    if (next !== null && next === revision) return;
    revision = next;
    const value = key();
    if (next !== null && value === last) return;
    last = value;
    reload();
  };
}
const headsOf = records => (records || []).map(record => [record.id, record.heads]);
function reviewsApi(app) {
  const reviews = identity(app)?.reviews;
  return reviews?.version === 1 ? reviews : null;
}
function reviewRows(app) {
  try { return reviewsApi(app)?.list() || []; } catch { return []; }
}
// Review decisions: the decision each review page links through orbit_review_decision (front matter, read by Identity).
function reviewsByDecision(app) {
  return new Map(reviewRows(app).filter(row => row.decisionId).map(row => [row.decisionId, row]));
}
function memberName(api, login) {
  if (!login) return t("Unknown");
  try { return api?.getMembers?.().find(member => member.id === login)?.label || login; } catch { return login; }
}
function hueOf(api, login) {
  try { return Number(api?.personColor?.(login)) || 0; } catch { return 0; }
}
function message(error) { return t(error instanceof Error ? error.message : String(error || "")); }
// Local copies of the discussion helpers keep this module light (Notify bundles it without discussion.js).
function relativeTime(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const seconds = Math.round((ms - now) / 1000), size = Math.abs(seconds);
  if (size < 45) return t("Just now");
  const [unit, span] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600]].find(([, length]) => size >= length) || ["minute", 60];
  try { return new Intl.RelativeTimeFormat(language(), { numeric: "auto" }).format(Math.round(seconds / span), unit); }
  catch { return new Date(ms).toLocaleString(); }
}
function exactTime(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  try { return new Date(ms).toLocaleString(language() === "en" ? "en-US" : "zh-CN", { dateStyle: "medium", timeStyle: "short" }); }
  catch { return new Date(ms).toLocaleString(); }
}
function plain(text, limit = 140) {
  return String(text || "").replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    .replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_~`>#$]/g, "").replace(/\s+/g, " ").trim().slice(0, limit);
}
function titleOf(path) { return String(path || "").split("/").at(-1).replace(/\.md$/i, ""); }
// Moves from Identity's moves (Git renames and this session's): a document this history belongs to, or one it links,
// moved. Each is a "moved" event {at (ms), actor, from, to, linked} in the lane of who moved it; nothing notifies.
function moveEvents(api, paths, { since = 0, linked = false } = {}) {
  const moves = api?.moves, events = [], seen = new Set();
  if (typeof moves?.history !== "function") return events;
  for (const path of paths) {
    if (typeof path !== "string" || !path || seen.has(path)) continue;
    seen.add(path);
    let chain = [];
    try { chain = moves.history(path) || []; } catch { chain = []; }
    for (const move of chain) if (Number(move.at) >= since) events.push({ type: "moved", at: Number(move.at), actor: move.login || "", from: move.from, to: move.to, linked });
  }
  return events;
}
// Deletions, restores and archiving of pages from Orbit Identity's document lifecycle (0.1.0), after `since` (ms): a
// "document" event {at, actor, step: deleted | restored | archived, path, linked} in the lane of who did it. Moves come
// from moveEvents. Without the lifecycle API there are none.
function lifecycleEvents(app, paths, { since = 0, linked = false } = {}) {
  const lifecycle = documentLifecycle(app), events = [], seen = new Set();
  if (!lifecycle) return events;
  for (const path of paths) {
    if (typeof path !== "string" || !path || seen.has(path)) continue;
    seen.add(path);
    for (const entry of documentEvents(app, path, lifecycle)) {
      if (["deleted", "restored", "archived"].includes(entry.event) && entry.at >= since) events.push({ type: "document", at: entry.at, actor: entry.by || "", step: entry.event, path: entry.path || path, linked });
    }
  }
  return events;
}
// Where a stored path lives now (the path itself while it exists or when nothing is known).
function followPath(api, path) {
  let next = null;
  try { next = typeof api?.moves?.resolve === "function" ? api.moves.resolve(path) : null; } catch { next = null; }
  return typeof next === "string" && next ? next : path;
}
// Inserts events into a timeline that is already in order, each after the events of its time or earlier.
function insertEvents(events, extra) {
  const result = [...events];
  for (const event of [...extra].sort((a, b) => a.at - b.at)) {
    const index = result.findIndex(item => Number(item.at) > event.at);
    result.splice(index < 0 ? result.length : index, 0, event);
  }
  return result;
}

// Highlighter chips: the review state and, from the second round on, the round.
function stateChip(parent, state, className = "") {
  ensureKitStyles(parent, "review");
  const info = REVIEW_STATES[state];
  const node = el(parent, "span", `orbit-ui-chip orbit-review-state${className ? ` ${className}` : ""}`, t(info?.label || "Unknown"));
  node.dataset.tone = info?.tone || "gray"; node.dataset.state = state || "";
  return node;
}
function roundChip(parent, round, className = "") {
  if (!(round > 1)) return null;
  ensureKitStyles(parent, "review");
  const node = el(parent, "span", `orbit-ui-chip orbit-review-round${className ? ` ${className}` : ""}`, t("Round {n}", { n: round }));
  node.dataset.tone = "gray";
  return node;
}
// A kit button (ui-kit.js) from a label to translate and modifiers: "small" or "large", the rest variants.
function kitButton(parent, label, icon, mods = []) {
  const size = mods.find(mod => mod === "small" || mod === "large");
  return button(parent, { label: t(label), icon, size, variant: mods.filter(mod => mod !== size).join(" ") });
}
function stepLabel(to) { return t(REVIEW_STEPS[to]?.label || "Unknown"); }
function doneText(to) { return t("Now {state}. The page banner is updated.", { state: t(REVIEW_STATES[to]?.label || "Unknown") }); }

// One review step through Identity, guarded by the state the caller displayed.
async function performStep(app, row, to) {
  const reviews = reviewsApi(app);
  if (!reviews) throw new Error("Update and enable Orbit Identity first.");
  return reviews.transition(row.path, to, { expected: row.state });
}
// Kit buttons for the steps the reader may take now. The first button is the primary one (approval reads green);
// report(message, tone) receives the inline result, onDone runs after a successful step.
function reviewSteps(parent, row, { app, steps = row?.next || [], report = () => {}, onDone = null, small = true, focusKey = "" } = {}) {
  ensureKitStyles(parent, "review");
  const group = el(parent, "div", "orbit-review-steps");
  const shown = STEP_ORDER.filter(to => steps.includes(to));
  shown.forEach((to, index) => {
    const mods = [...(small ? ["small"] : []), index === 0 && to !== "pending" ? "primary" : "quiet"];
    const control = kitButton(group, REVIEW_STEPS[to].label, REVIEW_STEPS[to].icon, mods);
    control.dataset.step = to;
    control.classList.toggle("orbit-review-approve", to === "approved");
    if (focusKey) control.dataset.focusKey = `${focusKey}-${to}`;
    control.addEventListener("click", async event => {
      event.stopPropagation();
      if (control.dataset.busy === "true") return;
      const buttons = [...group.querySelectorAll("button")];
      for (const node of buttons) node.disabled = true;
      control.dataset.busy = "true"; control.setAttribute("aria-busy", "true");
      report("", "");
      try { await performStep(app, row, to); report(doneText(to), "success"); await onDone?.(to); }
      catch (error) { report(message(error), "error"); }
      finally { for (const node of buttons) node.disabled = false; delete control.dataset.busy; control.removeAttribute("aria-busy"); }
    });
  });
  group.hidden = !shown.length;
  return group;
}

// ----- Trajectory: rows newest first, a lane per person, the page's history as one line across the lanes. -----
const SVG = "http://www.w3.org/2000/svg";
// Row height, round rule height, lane-head row height, lane spacing and the graph's side paddings (px). The first lane
// sits half a 20px head in, so the lane heads start on the dialog's column edge; the end keeps room before the rows.
const ROW = 44, RULE = 30, HEAD = 36, GAP = 24, PAD = 10, PAD_END = 16;

function svg(parent, tag, attributes = {}, className = "") {
  const node = parent.ownerDocument.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (className) node.setAttribute("class", className);
  parent.appendChild(node);
  return node;
}

// Oldest first. A state change follows the commit that recorded it (equal times would otherwise sort it after later
// commits). When the page's current state differs from the last committed one, an unsynced state ends the history.
// A decision's timeline is already in order.
function historyOf(timeline) {
  const events = (timeline?.events || []).filter(event => event && typeof event.type === "string");
  if (timeline?.kind === "decision") return events;
  const commits = new Set(events.filter(event => event.type === "commit" && event.sha).map(event => event.sha)), ordered = [];
  for (const event of events) {
    if (event.type === "state" && commits.has(event.sha)) continue;
    ordered.push(event);
    if (event.type === "commit") ordered.push(...events.filter(other => other.type === "state" && other.sha && other.sha === event.sha));
  }
  const review = timeline?.review, last = ordered.findLast(event => event.type === "state");
  if (review?.state && (last?.to || "") !== review.state) {
    ordered.push({ type: "state", at: Math.max(Number(review.updated) || 0, ordered.at(-1)?.at || 0), actor: "", from: last?.to || "", to: review.state,
      unsynced: true, lane: ordered.at(-1)?.actor || review.reviewers?.[0] || "" });
  }
  return ordered;
}
// Round of each event: a real transition to "revised" (a reported revision) or from "approved" back to "pending" (a
// reopened review) starts the next one; in a decision, reopened voting does. Numbers end at the page's current round
// when history was cut short.
function roundsOf(events, current = 0, kind = "review") {
  let round = 1;
  const rounds = events.map(event => {
    if (kind === "decision" ? event.type === "reopened" : event.type === "state" && event.from && (event.to === "revised" || (event.to === "pending" && event.from === "approved"))) round += 1;
    return round;
  });
  // The commit that recorded such a change opens the round with it.
  events.forEach((event, index) => { if (index && event.type === "state" && events[index - 1].type === "commit" && events[index - 1].sha === event.sha) rounds[index - 1] = rounds[index]; });
  const offset = Math.max(0, (Number(current) || 0) - round);
  return { rounds: rounds.map(value => value + offset), total: round + offset, first: 1 + offset };
}

function edgePath(x1, y1, x2, y2) {
  if (x1 === x2) return `M${x1} ${y1}V${y2}`;
  // The line climbs its own lane and bends into the newer event's lane within the last row, like a branch merging.
  const bend = Math.min(y1 - y2, ROW), start = y2 + bend, middle = y2 + bend / 2;
  return `M${x1} ${y1}V${start}C${x1} ${middle} ${x2} ${middle} ${x2} ${y2}`;
}
// Decision history events (decisionTimeline): steps draw as squares (like the review decision's), edits as dots (like
// commits), ballots as diamonds (like verdicts) and computed steps (`computed`, written by nobody) as clocks.
const DECISION_STEPS = Object.freeze({ created: "created", started: "opened", ended: "closed", outcome: "closed", reopened: "reopened", archived: "archived",
  tiebreak: "tiebreak" });
const DECISION_EDITS = new Set(["context", "definition", "settings", "links", "moved", "document"]);

// Node shapes around (0, 0): commit dot, Agent ring with a spark, state target, verdict diamond, comment bubble with a
// speech glyph, computed clock and decision square.
function drawNode(group, event) {
  const mark = svg(group, "g", {}, "orbit-trajectory-mark");
  if (event.type === "commit" && event.assisted) {
    svg(mark, "circle", { r: 7.5 }, "orbit-trajectory-ring");
    svg(mark, "path", { d: "M0 -4.6C.5 -1.4 1.4 -.5 4.6 0C1.4 .5 .5 1.4 0 4.6C-.5 1.4 -1.4 .5 -4.6 0C-1.4 -.5 -.5 -1.4 0 -4.6Z" }, "orbit-trajectory-spark");
  } else if (event.type === "commit" || DECISION_EDITS.has(event.type)) svg(mark, "circle", { r: 5 }, "orbit-trajectory-dot").dataset.change = DECISION_EDITS.has(event.type) ? event.type : "";
  else if (event.type === "state") {
    svg(mark, "circle", { r: 8 }, `orbit-trajectory-state${event.unsynced ? " is-unsynced" : ""}`).dataset.state = event.to || "";
    if (!event.unsynced) svg(mark, "circle", { r: 2.6 }, "orbit-trajectory-core");
  } else if (event.type === "verdict" || event.type === "ballot") {
    const choice = event.type === "ballot" ? event.change === "withdrawn" ? "withdrawn" : "ballot" : event.choice || "withdrawn";
    svg(mark, "rect", { x: -5.5, y: -5.5, width: 11, height: 11, rx: 1.6, transform: "rotate(45)" }, "orbit-trajectory-diamond").dataset.choice = choice;
  } else if (event.type === "comment") {
    svg(mark, "circle", { r: 7 }, "orbit-trajectory-bubble");
    for (const x of [-2.6, 0, 2.6]) svg(mark, "circle", { cx: x, cy: 0, r: 1 }, "orbit-trajectory-speech");
  } else if (event.computed) {
    svg(mark, "circle", { r: 6.5 }, "orbit-trajectory-clock");
    svg(mark, "path", { d: "M0 -3.6V0H2.8" }, "orbit-trajectory-hand");
  } else {
    const square = svg(mark, "rect", { x: -5.5, y: -5.5, width: 11, height: 11, rx: 2.2 }, "orbit-trajectory-square");
    square.dataset.step = DECISION_STEPS[event.type] || event.step || ""; square.dataset.outcome = event.type === "decision" ? event.outcome || "" : "";
    if (event.result) square.dataset.result = event.result;
  }
  return mark;
}

function outcomeChip(parent, choice) {
  const node = el(parent, "span", "orbit-ui-chip", t(VERDICT_LABELS[choice] || choice));
  node.dataset.tone = VERDICT_TONES[choice] || "gray";
  return node;
}
function toneChip(parent, text, tone) {
  const node = el(parent, "span", "orbit-ui-chip", text);
  node.dataset.tone = tone;
  return node;
}

// Decision history rows: what changed, field by field ("Question: A → B", "Options: +C −B", "Deadline: … → …").
const DECISION_VERBS = Object.freeze({ created: "Created the decision", started: "Started voting", ended: "Ended voting", outcome: "Recorded the outcome",
  reopened: "Reopened voting", archived: "Archived the decision", context: "Changed the context", definition: "Changed the vote", settings: "Changed the settings", links: "Changed the links" });
const FIELD_LABELS = Object.freeze({ title: "Question", options: "Options", mode: "Voting mode", allowOther: "Allow Other", eligible: "Eligible voters",
  quorum: "Quorum", closesAt: "Deadline", priority: "Priority", taskId: "Linked task", permission: "Permission", editors: "Editors", links: "Links" });
const PRIORITY_NAMES = Object.freeze({ none: "None", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" });
const PERMISSION_NAMES = Object.freeze({ team: "Team", participants: "Participants and editors", owner: "Owner only" });
function shortText(value, limit = 40) {
  const text = plain(value, limit + 1);
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}
function peopleChange(api, from = [], to = [], everyone = false) {
  const name = login => `@${memberName(api, login)}`;
  if (everyone && (!from.length || !to.length)) return `${from.length ? from.map(name).join(" ") : t("All identified members")} → ${to.length ? to.map(name).join(" ") : t("All identified members")}`;
  return [...to.filter(login => !from.includes(login)).map(login => `+${name(login)}`), ...from.filter(login => !to.includes(login)).map(login => `−${name(login)}`)].join(" ");
}
// Options by ID: a new ID is added, a missing one removed, a kept one with new wording reworded.
function optionsChange(from = [], to = []) {
  const before = new Map(from.map(item => [item.id, item.label])), after = new Map(to.map(item => [item.id, item.label])), parts = [];
  for (const [id, label] of after) {
    if (!before.has(id)) parts.push(`+${shortText(label, 24)}`);
    else if (before.get(id) !== label) parts.push(`${shortText(before.get(id), 20)} → ${shortText(label, 20)}`);
  }
  for (const [id, label] of before) if (!after.has(id)) parts.push(`−${shortText(label, 24)}`);
  return parts.join(" ");
}
function fieldValue(field, value, api) {
  if (field === "title") return shortText(value) || "…";
  if (field === "mode") return t(value === "multiple" ? "Multiple choices" : "Single choice");
  if (field === "allowOther") return t(value ? "Yes" : "No");
  if (field === "quorum") return value ? String(value) : t("No minimum");
  if (field === "closesAt") return value ? exactTime(Date.parse(value)) : t("No deadline");
  if (field === "priority") return t(PRIORITY_NAMES[value || "none"] || String(value));
  if (field === "permission") return t(PERMISSION_NAMES[value || "team"] || String(value));
  if (field === "taskId") {
    if (!value) return t("None");
    let title = "";
    try { title = api?.get?.("task", value)?.values?.title || ""; } catch { title = ""; }
    return shortText(title || t("Linked task unavailable"), 30);
  }
  return String(value ?? "");
}
function changeText(change, api) {
  const field = t(FIELD_LABELS[change.field] || change.field);
  if (change.field === "options") return t("{field}: {changes}", { field, changes: optionsChange(change.from, change.to) });
  if (change.field === "eligible" || change.field === "editors") return t("{field}: {changes}", { field, changes: peopleChange(api, change.from, change.to, change.field === "eligible") });
  if (change.field === "links") return t("{field}: {from} → {to}", { field, from: String(change.from?.length || 0), to: String(change.to?.length || 0) });
  return t("{field}: {from} → {to}", { field, from: fieldValue(change.field, change.from, api), to: fieldValue(change.field, change.to, api) });
}
// Row text: what happened, with chips. Returns { action, hint, icon }: action runs on click, Enter or Space, and may
// resolve to a short confirmation shown in place of the time.
function describe(row, event, context) {
  const { app, api, timeline, close } = context, what = el(row, "span", "orbit-trajectory-what");
  const verb = text => el(what, "span", "orbit-trajectory-verb", text);
  const decision = () => {
    const id = timeline?.review?.decisionId;
    return id ? async () => {
      const decisions = app?.plugins?.plugins?.["orbit-decisions"]?.api, board = app?.plugins?.plugins?.["orbit-board"];
      if (decisions?.version === 1 && typeof decisions.openDecision === "function") return void await decisions.openDecision(id);
      if (typeof board?.openDecision === "function") return void await board.openDecision(id);
      throw new Error("Enable Orbit Decisions to open this decision.");
    } : null;
  };
  if (event.type === "commit") {
    verb(t("Commit"));
    el(what, "code", "orbit-trajectory-sha", String(event.sha || "").slice(0, 7));
    if (event.assisted) el(what, "span", "orbit-ui-chip orbit-trajectory-agent", "Agent").dataset.tone = "purple";
    el(what, "span", "orbit-trajectory-subject", event.subject || "");
    const stats = el(what, "span", "orbit-trajectory-stats");
    if (event.added) el(stats, "span", "is-added", `+${event.added}`);
    if (event.removed) el(stats, "span", "is-removed", `−${event.removed}`);
    stats.hidden = !event.added && !event.removed;
    const clipboard = globalThis.navigator?.clipboard;
    return { hint: "Copy the commit SHA", icon: "copy", action: event.sha && typeof clipboard?.writeText === "function" ? async () => { await clipboard.writeText(event.sha); return "Copied"; } : null };
  }
  if (event.type === "state") {
    verb(t(event.unsynced ? "Current state" : "Status"));
    if (event.from) { stateChip(what, event.from, "is-from"); el(what, "span", "orbit-trajectory-arrow", "→"); }
    stateChip(what, event.to);
    if (event.unsynced && !(timeline?.notes || []).length) el(what, "span", "orbit-trajectory-note", t("Not synced yet"));
    return {};
  }
  if (event.type === "verdict") {
    if (event.choice) { verb(t("Vote")); outcomeChip(what, event.choice); } else verb(t("Withdrew the vote"));
    return { hint: "Open decision", icon: "chevron-right", action: decision() };
  }
  if (event.type === "decision") {
    if (event.step === "closed") { verb(t("Closed the review decision")); if (event.outcome) outcomeChip(what, event.outcome); }
    else verb(t(event.step === "reopened" ? "Reopened the review decision" : "Created the review decision"));
    return { hint: "Open decision", icon: "chevron-right", action: decision() };
  }
  // The tie-breaker's record. Computed steps: a deadline that nobody (or too few) had answered moving 3 days, and the
  // end at the effective deadline with what it left (the result, a tie, or no result).
  if (event.type === "tiebreak") { verb(t("Broke the tie: {option}", { option: shortText(event.label, 30) })); return {}; }
  if (event.type === "extended") {
    const steps = event.steps || [], date = exactTime(Date.parse(event.until)), quorum = event.reason === "quorum";
    if (steps.length > 1) {
      verb(t(quorum ? "Too few voters by the deadline: extended {count} times, to {date}" : "No votes by the deadline: extended {count} times, to {date}", { count: steps.length, date }));
      // Each step's deadline and the one it moved to.
      row.title = steps.map(item => `${exactTime(item.at)} → ${exactTime(Date.parse(item.until))}`).join("\n");
    } else verb(t(quorum ? "Too few voters by the deadline: extended to {date}" : "No votes by the deadline: extended to {date}", { date }));
    return {};
  }
  if (event.type === "deadline") {
    verb(t("Voting ended at the deadline"));
    if (event.label) toneChip(what, t("Outcome: {label}", { label: shortText(event.label, 30) }), "green");
    else if (event.counts?.length) el(what, "span", "orbit-trajectory-subject", event.counts.map(item => `${shortText(item.label, 18)} ${item.count}`).join(" · "));
    else if (event.waiting === "tiebreak") toneChip(what, t("Tied, waiting for {name}", { name: event.name }), "orange");
    else if (event.tied) toneChip(what, t("Tied"), "gray");
    else if (event.other) toneChip(what, t("Other leads, waiting for the owner"), "orange");
    else if (event.waiting === "owner") toneChip(what, t(event.empty ? "No votes by the deadline" : "Too few voters by the deadline"), "orange");
    return {};
  }
  if (Object.hasOwn(DECISION_STEPS, event.type)) {
    verb(t(event.type === "created" && event.open ? "Created and started voting" : DECISION_VERBS[event.type]));
    // The result: a single choice's outcome, or a multiple choice's final counts.
    if (event.label) toneChip(what, t("Outcome: {label}", { label: shortText(event.label, 30) }), "green");
    else if (event.counts?.length) el(what, "span", "orbit-trajectory-subject", event.counts.map(item => `${shortText(item.label, 18)} ${item.count}`).join(" · "));
    if (event.text) el(what, "span", "orbit-trajectory-subject", event.text);
    return {};
  }
  if (event.type === "moved") {
    // Names, or the folders when only the folder changed.
    const name = (path, other) => titleOf(path) !== titleOf(other) ? titleOf(path) : String(path || "").replace(/\.md$/i, "");
    verb(t(event.linked ? "Related document “{from}” moved to “{to}”" : "Document “{from}” moved to “{to}”", { from: name(event.from, event.to), to: name(event.to, event.from) }));
    return {};
  }
  if (event.type === "document") {
    const name = titleOf(event.path), texts = event.linked
      ? { deleted: "Related document “{name}” was deleted", restored: "Related document “{name}” was restored", archived: "Related document “{name}” was archived" }
      : { deleted: "Document “{name}” was deleted", restored: "Document “{name}” was restored", archived: "Document “{name}” was archived" };
    verb(t(texts[event.step] || texts.deleted, { name }));
    return {};
  }
  if (DECISION_EDITS.has(event.type)) {
    verb(t(DECISION_VERBS[event.type]));
    el(what, "span", "orbit-trajectory-subject", event.type === "context" ? event.text || "…" : (event.changes || []).map(change => changeText(change, api)).join(" · "));
    return {};
  }
  if (event.type === "ballot") {
    verb(t(event.change === "withdrawn" ? "Withdrew the vote" : event.change === "changed" ? "Changed their vote" : "Vote"));
    const labels = event.change === "withdrawn" ? [] : event.labels || [];
    for (const label of labels.slice(0, 3)) toneChip(what, shortText(label, 24), "gray");
    if (labels.length > 3) el(what, "span", "orbit-trajectory-note", `+${labels.length - 3}`);
    return {};
  }
  verb(t(event.reply ? "Reply" : "Comment"));
  el(what, "span", "orbit-trajectory-subject", plain(event.text) || "…");
  if (event.resolved) el(what, "span", "orbit-ui-chip", t("Resolved")).dataset.tone = "green";
  const comments = api?.comments;
  return { hint: "Open the comment", icon: "chevron-right", action: event.id && typeof comments?.open === "function" ? async () => { close?.(); await comments.open(event.id); } : null };
}

// Legend glyphs reuse the node shapes in a neutral color; the computed clock only when a row shows it.
function legend(parent, kind = "review", computed = false) {
  const list = el(parent, "div", "orbit-trajectory-legend");
  const items = kind === "decision" ? [["Status change", { type: "created" }], ["Edit", { type: "context" }], ["Vote", { type: "ballot" }], ["Comment", { type: "comment" }],
    ...(computed ? [["Computed", { type: "extended", computed: true }]] : [])]
    : [["Commit", { type: "commit" }], ["Agent commit", { type: "commit", assisted: true }], ["Status change", { type: "state", to: "pending" }],
      ["Vote", { type: "verdict", choice: "approve" }], ["Comment", { type: "comment" }], ["Decision", { type: "decision", step: "created" }]];
  for (const [label, event] of items) {
    const item = el(list, "span", "orbit-trajectory-legend-item");
    const icon = svg(item, "svg", { width: 18, height: 18, viewBox: "-9 -9 18 18", "aria-hidden": "true" }, "orbit-trajectory-legend-glyph");
    drawNode(svg(icon, "g", {}, "orbit-trajectory-node is-legend"), event);
    el(item, "span", "", t(label));
  }
  return list;
}

// timeline: a review's (api.reviews.timeline) or a decision's (decisionTimeline, kind "decision").
// options: { app, close } where close() runs before navigating away (a hosting dialog closes itself first).
function renderTrajectory(parent, timeline, options = {}) {
  const doc = parent.ownerDocument, app = options.app || doc.defaultView?.app, api = identity(app);
  ensureKitStyles(doc, "review");
  ensureKitStyles(doc, "people");
  const kind = timeline?.kind === "decision" ? "decision" : "review";
  const root = el(parent, "div", "orbit-trajectory"), timers = new Set();
  root.dataset.kind = kind;
  const notes = (timeline?.notes || []).filter(Boolean);
  if (notes.length) el(root, "div", "orbit-ui-banner orbit-trajectory-notes", notes.map(note => t(note)).join(" ")).dataset.tone = "info";
  const events = historyOf(timeline);
  if (!events.length) {
    el(root, "p", "orbit-ui-empty orbit-trajectory-empty", t(kind === "decision" ? "No history yet. Votes, comments and changes to this decision appear here."
      : "No review history yet. Commits, votes and comments on this page appear here."));
    return () => root.remove();
  }
  const { rounds, total, first } = roundsOf(events, timeline?.review?.round, kind);
  // Lanes: people in the timeline's order (writers and agents first, reviewers last), then anyone else; unknown last.
  const laneOf = event => event.lane ?? event.actor ?? "";
  const lanes = [...new Set([...(timeline.lanes || []), ...events.map(laneOf).filter(Boolean), ...events.map(laneOf).filter(login => !login)])];
  const x = login => PAD + lanes.indexOf(login) * GAP, width = PAD + PAD_END + (lanes.length - 1) * GAP;
  root.style.setProperty("--orbit-trajectory-graph", `${width}px`);
  // Layout, newest first: a dashed rule names each round above its events once there is more than one.
  const items = [], y = new Map();
  let top = HEAD;
  for (let index = events.length - 1; index >= 0; index--) {
    if (total > first && (index === events.length - 1 || rounds[index] !== rounds[index + 1])) { items.push({ round: rounds[index], top }); top += RULE; }
    items.push({ index, top }); y.set(index, top + ROW / 2); top += ROW;
  }
  const body = el(root, "div", "orbit-trajectory-body");
  body.style.height = `${top}px`;
  const graph = svg(body, "svg", { width, height: top, viewBox: `0 0 ${width} ${top}`, "aria-hidden": "true" }, "orbit-trajectory-graph");
  const heads = el(body, "div", "orbit-trajectory-heads");
  heads.style.height = `${HEAD}px`;
  for (const login of lanes) {
    const head = el(heads, "span", "orbit-trajectory-head");
    head.style.left = `${x(login)}px`;
    if (login) api?.renderPerson?.(head, login); else el(head, "span", "orbit-person orbit-trajectory-unknown", "?");
  }
  legend(heads, kind, events.some(event => event.computed));
  // Faint lane lines span each person's first to last event; the history line joins consecutive events.
  const tint = (node, login) => { if (login) node.style.setProperty("--orbit-person-hue", String(hueOf(api, login))); else node.classList.add("is-unknown"); return node; };
  for (const login of lanes) {
    const marks = events.map((event, index) => laneOf(event) === login ? y.get(index) : null).filter(value => value !== null);
    if (marks.length > 1) tint(svg(graph, "line", { x1: x(login), y1: Math.min(...marks), x2: x(login), y2: Math.max(...marks) }, "orbit-trajectory-lane"), login);
  }
  for (let index = 1; index < events.length; index++) {
    const older = events[index - 1], newer = events[index];
    tint(svg(graph, "path", { d: edgePath(x(laneOf(older)), y.get(index - 1), x(laneOf(newer)), y.get(index)) }, `orbit-trajectory-edge${newer.unsynced ? " is-unsynced" : ""}`), laneOf(newer));
  }
  const nodes = new Map();
  events.forEach((event, index) => {
    const group = tint(svg(graph, "g", { transform: `translate(${x(laneOf(event))} ${y.get(index)})` }, `orbit-trajectory-node${event.computed ? " is-computed" : ""}`), laneOf(event));
    group.dataset.type = event.type; drawNode(group, event); nodes.set(index, group);
  });
  const context = { app, api, timeline, close: options.close }, rows = [];
  for (const item of items) {
    if (item.round !== undefined) {
      const rule = el(body, "div", "orbit-trajectory-rule");
      rule.style.top = `${item.top}px`; rule.style.height = `${RULE}px`;
      el(rule, "span", "orbit-trajectory-rule-label", t("Round {n}", { n: item.round }));
      continue;
    }
    const event = events[item.index], row = el(body, "div", "orbit-trajectory-row");
    row.style.top = `${item.top}px`; row.style.height = `${ROW}px`;
    row.dataset.type = event.type;
    // A computed row (written by nobody) names no one.
    if (event.computed) row.classList.add("is-computed");
    const who = el(row, "span", "orbit-trajectory-who");
    if (event.unsynced || event.computed) who.classList.add("is-empty");
    else if (event.actor) {
      api?.renderPerson?.(who, event.actor); el(who, "span", "orbit-trajectory-name", memberName(api, event.actor));
      if (event.admin) el(who, "span", "orbit-ui-chip orbit-trajectory-admin", t("Admin")).dataset.tone = "purple";
    }
    else { el(who, "span", "orbit-person orbit-trajectory-unknown", "?"); el(who, "span", "orbit-trajectory-name", event.email || t("Unknown")); }
    const { action, hint, icon } = describe(row, event, context);
    const when = el(row, "time", "orbit-trajectory-when", relativeTime(event.at));
    when.title = exactTime(event.at);
    if (Number.isFinite(event.at) && event.at > 0) when.setAttribute("datetime", new Date(event.at).toISOString());
    // Every row keeps the cue's slot so times line up; rows that act show it on hover or focus.
    const cue = el(row, "span", "orbit-trajectory-cue");
    cue.setAttribute("aria-hidden", "true");
    const node = nodes.get(item.index), active = on => node?.classList.toggle("is-active", on);
    row.addEventListener("mouseenter", () => active(true));
    row.addEventListener("mouseleave", () => active(false));
    if (action) {
      row.classList.add("is-action"); row.tabIndex = 0; row.setAttribute("role", "button");
      setIcon(cue, icon);
      el(row, "span", "orbit-trajectory-sr", ` · ${t(hint)}`);
      let busy = false;
      row.addEventListener("click", async () => {
        if (busy) return;
        busy = true; row.classList.remove("is-failed");
        try {
          const done = await action();
          if (done) {
            // A short confirmation replaces the time for a moment; the exact time stays in its tooltip.
            when.textContent = t(done); row.classList.add("is-done");
            const timer = setTimeout(() => { when.textContent = relativeTime(event.at); row.classList.remove("is-done"); timers.delete(timer); }, 1600);
            timers.add(timer);
          }
        } catch (error) { when.textContent = message(error); row.classList.add("is-failed"); }
        finally { busy = false; }
      });
      row.addEventListener("focus", () => active(true));
      row.addEventListener("blur", () => active(false));
    }
    rows.push(row);
  }
  // Arrow keys move between rows that act; Enter or Space acts.
  body.addEventListener("keydown", event => {
    const current = rows.indexOf(event.target);
    if (current < 0) return;
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.target.click(); return; }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    for (let index = current + step; index >= 0 && index < rows.length; index += step) if (rows[index].tabIndex === 0) { rows[index].focus(); break; }
  });
  return () => { for (const timer of timers) clearTimeout(timer); timers.clear(); root.remove(); };
}

// ----- Trajectory dialog: the page with its state and next steps, the graph, links to the page and the decision. -----
class TrajectoryModal extends Modal {
  constructor(app, path) { super(app); this.path = path; this.serial = 0; this.closed = false; }

  onOpen() {
    this.closed = false;
    ensureKitStyles(this.contentEl, "review");
    this.modalEl.classList.add("orbit-ui-modal", "mod-wide", "orbit-trajectory-modal");
    this.titleEl?.setText?.(t("Review trajectory"));
    this.modalEl.setAttribute("aria-label", t("Review trajectory"));
    this.contentEl.classList.add("orbit-trajectory-dialog");
    this.hero = el(this.contentEl, "header", "orbit-ui-modal-hero orbit-trajectory-hero");
    this.status = el(this.contentEl, "div", "orbit-ui-banner orbit-trajectory-status");
    this.status.setAttribute("role", "status"); this.status.hidden = true;
    this.body = el(this.contentEl, "section", "orbit-trajectory-section");
    el(this.body, "p", "orbit-trajectory-loading", t("Loading review history…"));
    const footer = el(this.contentEl, "footer", "orbit-ui-modal-footer orbit-trajectory-footer");
    const links = el(footer, "div", "orbit-review-steps");
    el(footer, "span", "orbit-ui-spacer");
    this.openPage = kitButton(links, "Open document", "file-text", ["quiet"]);
    this.openPage.addEventListener("click", () => { void this.attempt(() => this.revealPage()); });
    this.openDecision = kitButton(links, "Open review decision", "vote", ["quiet"]);
    this.openDecision.hidden = true;
    this.openDecision.addEventListener("click", () => { void this.attempt(async () => {
      const id = this.row?.decisionId, decisions = this.app.plugins?.plugins?.["orbit-decisions"]?.api, board = this.app.plugins?.plugins?.["orbit-board"];
      if (!id) return;
      if (decisions?.version === 1 && typeof decisions.openDecision === "function") await decisions.openDecision(id);
      else if (typeof board?.openDecision === "function") await board.openDecision(id);
      else throw new Error("Enable Orbit Decisions to open this decision.");
    }); });
    // Live: review steps, journal records (votes, comments) and front matter edits of this page refresh it.
    const schedule = () => { clearTimeout(this.timer); this.timer = setTimeout(() => { void this.load(); }, 350); };
    const workspace = this.app.workspace, cache = this.app.metadataCache;
    this.refs = [
      [workspace, workspace?.on?.("orbit-reviews:changed", path => { if (!path || path === this.path) schedule(); })],
      [workspace, workspace?.on?.("orbit-collab:changed", journalWatch(this.app, () => this.journalKey(), schedule))],
      [workspace, workspace?.on?.("orbit-moves:changed", schedule)],
      [cache, cache?.on?.("changed", file => { if (file?.path === this.path) schedule(); })],
    ].filter(([, ref]) => ref);
    void this.load();
  }

  // The journal records the trajectory reads: the review decision with its ballots, and the threads anchored in the page.
  journalKey() {
    const api = identity(this.app);
    try {
      const id = reviewsApi(this.app)?.get(this.path)?.decisionId || "", decision = id ? api?.get("decision", id) : null;
      const comments = journalListing(api, "comment"), roots = new Set(comments.filter(record => record.values?.documentId === record.id && record.values?.anchor?.path === this.path).map(record => record.id));
      return JSON.stringify([id, decision?.heads || null, headsOf(id ? decisionRecords(api, "ballot", id) : []), headsOf(comments.filter(record => roots.has(record.values?.documentId)))]);
    } catch { return ""; }
  }

  async attempt(action) {
    this.report("", "");
    try { await action(); } catch (error) { this.report(message(error), "error"); }
  }

  report(text, tone) {
    clearTimeout(this.statusTimer);
    this.status.textContent = text || ""; this.status.hidden = !text; this.status.dataset.tone = tone || "info";
    if (text && tone !== "error") this.statusTimer = setTimeout(() => { this.status.hidden = true; }, 5000);
  }

  async revealPage() {
    const file = this.app.vault.getAbstractFileByPath(this.path);
    if (!file || file.extension !== "md") throw new Error("This page is not available for review.");
    this.close();
    await this.app.workspace.getLeaf(false).openFile(file);
  }

  async load() {
    const serial = ++this.serial, reviews = reviewsApi(this.app);
    if (!reviews) { this.report(t("Update and enable Orbit Identity first."), "error"); return; }
    let row, timeline;
    try { row = reviews.get(this.path); timeline = await reviews.timeline(this.path); }
    catch (error) { if (!this.closed && serial === this.serial) this.report(message(error), "error"); return; }
    if (this.closed || serial !== this.serial) return;
    // The page's own moves join its history.
    const moved = [...moveEvents(identity(this.app), [this.path]), ...lifecycleEvents(this.app, [this.path])];
    if (moved.length && Array.isArray(timeline?.events)) timeline = { ...timeline, events: insertEvents(timeline.events, moved) };
    const key = JSON.stringify([row, timeline, language()]);
    if (key === this.key) return;
    this.key = key; this.row = row;
    this.renderHero(row, timeline);
    this.openDecision.hidden = !row?.decisionId;
    // Keep the reader's place: the dialog body scrolls while the graph is rebuilt in place.
    const scroller = this.contentEl, scroll = scroller.scrollTop;
    this.cleanup?.(); this.body.replaceChildren();
    this.cleanup = renderTrajectory(this.body, timeline, { app: this.app, close: () => this.close() });
    scroller.scrollTop = scroll;
  }

  renderHero(row, timeline) {
    const api = identity(this.app);
    this.hero.replaceChildren();
    const page = el(this.hero, "button", "orbit-trajectory-page");
    page.type = "button";
    setIcon(el(page, "span", "orbit-review-glyph"), "file-text");
    el(page, "span", "orbit-trajectory-page-title", row?.title || timeline?.title || titleOf(this.path));
    page.addEventListener("click", () => { void this.attempt(() => this.revealPage()); });
    const meta = el(this.hero, "div", "orbit-ui-meta orbit-trajectory-meta");
    if (row) { stateChip(meta, row.state); roundChip(meta, row.round); }
    for (const [label, people] of [["Reviewers", row?.reviewers || []], ["Authors", row?.authors || []]]) {
      if (!people.length) continue;
      const group = el(meta, "span", "orbit-review-people");
      el(group, "span", "orbit-review-people-label", t(label));
      for (const login of people) api?.renderPerson?.(group, login);
    }
    if (row?.updated) { const time = el(meta, "time", "", relativeTime(row.updated)); time.title = exactTime(row.updated); }
    if (row?.next?.length) reviewSteps(this.hero, row, { app: this.app, small: false, report: (text, tone) => this.report(text, tone), onDone: () => this.load() });
  }

  onClose() {
    this.closed = true;
    clearTimeout(this.timer); clearTimeout(this.statusTimer);
    for (const [source, ref] of this.refs || []) source?.offref?.(ref);
    this.refs = [];
    this.cleanup?.(); this.cleanup = null;
    this.contentEl.replaceChildren();
  }
}

async function openTrajectory(app, path) {
  if (typeof path !== "string" || !path) throw new Error("This page is not available for review.");
  const modal = new TrajectoryModal(app, followPath(identity(app), path)); // A stored path of a page that moved since.
  modal.open();
  return modal;
}

// ----- Decision history: one decision's journal history as a timeline for renderTrajectory. -----
const DEFINITION_FIELDS = Object.freeze(["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt"]);
const SETTING_FIELDS = Object.freeze(["priority", "taskId", "permission", "editors"]);
// Values that an optional field reads as when an event never wrote it.
const FIELD_DEFAULTS = Object.freeze({ priority: "none", permission: "team", editors: [], taskId: "", links: [], rationale: "", outcome: "" });
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}
const atOf = value => Date.parse(value || "") || 0;
// A record's events in causal order (an event after its parents; equal depths by time), so events written in the same
// millisecond keep their order.
function inOrder(history) {
  const events = [...(history || [])], byId = new Map(events.map(event => [event.id, event])), depth = new Map();
  const depthOf = event => {
    if (depth.has(event.id)) return depth.get(event.id);
    let value = 0;
    for (const parent of event.parents || []) if (byId.has(parent)) value = Math.max(value, depthOf(byId.get(parent)) + 1);
    depth.set(event.id, value);
    return value;
  };
  return events.sort((a, b) => depthOf(a) - depthOf(b) || String(a.at).localeCompare(String(b.at)) || String(a.id).localeCompare(String(b.id)));
}
const optionLabel = (definition, choice) => choice === "other" ? t("Other") : definition?.options?.find(item => item.id === choice)?.label || t("Unavailable option");

// { kind: "decision", id, title, decision, events, lanes, notes, state, status }. Events, oldest first: created {open},
// started, ended {result: "outcome" | "counts", label | counts, text}, outcome (an outcome recorded or changed after
// closing), reopened, definition {changes: [{field, from, to}]} (format 2 edits), context {text}, settings {changes},
// links {changes}, ballot {change: cast | changed | withdrawn, choices, labels}, comment {id, text, reply, resolved},
// tiebreak {choice, label} (the tie-breaker's record) and archived; each with `at` (ms) and `actor`. Computed steps
// (`computed`, no actor, on the lane of the event before them) come from the vote's computed state (`state`, core
// decisionState), which nothing writes: extended {until, reason: "empty" | "quorum", steps: [{at, until}]} for the
// deadline steps nobody or too few had answered by (consecutive steps for the same reason fold into one row at the
// first, `until` the last step's), and deadline {label | counts | tied, waiting, empty, name} where a vote still open
// at its effective deadline ended. `status` is the dialog's chip (decisionStatus). Lanes: the owner first, then voters
// and commenters as they appear. A packed decision is loaded first. Labels follow the definition each event saw.
async function decisionTimeline(api, id) {
  if (typeof api?.get !== "function") throw new Error("Update and enable Orbit Identity first.");
  const notes = [];
  try { if (typeof api.isCold === "function" && api.isCold("decision", id) && typeof api.thaw === "function") await api.thaw({ keys: [`decision/${id}`] }); }
  catch (error) { notes.push(error instanceof Error ? error.message : String(error || "")); }
  const decision = api.get("decision", id);
  if (!decision) throw new Error("Decision unavailable.");
  const ballots = decisionRecords(api, "ballot", id);
  // A ballot as its events left it at a time; for the final counts of a multiple-choice vote.
  const ballotAt = (record, at) => {
    let state = null;
    for (const event of inOrder(record.history)) { if (atOf(event.at) > at) break; state = { ...(state || {}), ...(event.patch || {}) }; }
    return state;
  };
  const resultOf = (definition, at) => {
    if (definition.outcome) return { result: "outcome", label: optionLabel(definition, definition.outcome) };
    if (definition.mode !== "multiple") return {};
    const counts = new Map((definition.options || []).map(item => [item.id, 0]));
    if (definition.allowOther) counts.set("other", 0);
    for (const record of ballots) {
      const state = ballotAt(record, at);
      if (state && !state.withdrawn) for (const choice of state.choices || []) if (counts.has(choice)) counts.set(choice, counts.get(choice) + 1);
    }
    return { result: "counts", counts: [...counts].map(([choice, count]) => ({ label: optionLabel(definition, choice), count })).sort((a, b) => b.count - a.count) };
  };
  const events = [], snapshots = [];
  let values = null;
  for (const event of inOrder(decision.history)) {
    // An admin's step on another member's decision: written in the owner's name with an admin receipt (`by`, from the
    // journal) or, from 0.0.9 only, as a marked event. Its row names the admin.
    const patch = event.patch || {}, at = atOf(event.at), actor = event.by || event.actor || "", admin = Boolean(event.by) || event.admin === true;
    const first = events.length;
    if (!values) {
      values = { ...patch }; snapshots.push([at, values]);
      events.push({ type: "created", at, actor, open: patch.status === "open" });
      continue;
    }
    const before = values, prior = field => before[field] ?? FIELD_DEFAULTS[field];
    const changed = field => Object.hasOwn(patch, field) && stable(patch[field]) !== stable(prior(field));
    values = { ...before, ...patch }; snapshots.push([at, values]);
    const closing =changed("status") && values.status === "closed", recorded = changed("outcome") && values.status === "closed" && Boolean(values.outcome);
    if (changed("status")) {
      if (values.status === "open") events.push({ type: before.status === "closed" ? "reopened" : "started", at, actor });
      else if (closing) events.push({ type: "ended", at, actor, ...resultOf(values, at) });
    } else if (recorded) events.push({ type: "outcome", at, actor, ...resultOf(values, at) });
    // A rationale written with the closing step explains the outcome; any other is the vote's context.
    if (changed("rationale")) {
      if ((closing || recorded) && values.rationale) events.at(-1).text = shortText(values.rationale, 60);
      else if (!closing && !recorded) events.push({ type: "context", at, actor, text: shortText(values.rationale, 80) || t("Cleared") });
    }
    const definition = DEFINITION_FIELDS.filter(changed).map(field => ({ field, from: prior(field), to: values[field] }));
    if (definition.length) events.push({ type: "definition", at, actor, changes: definition });
    const settings = SETTING_FIELDS.filter(changed).map(field => ({ field, from: prior(field), to: values[field] }));
    if (settings.length) events.push({ type: "settings", at, actor, changes: settings });
    if (changed("links")) events.push({ type: "links", at, actor, changes: [{ field: "links", from: prior("links"), to: values.links || [] }] });
    if (admin) for (const step of events.slice(first)) step.admin = true;
  }
  const definitionAt = at => { let found = snapshots[0]?.[1] || decision.values; for (const [when, snapshot] of snapshots) { if (when > at) break; found = snapshot; } return found; };
  for (const record of ballots) {
    let previous = null;
    for (const event of inOrder(record.history)) {
      const state = { ...(previous || {}), ...(event.patch || {}) }, at = atOf(event.at);
      const same = previous && stable(previous.choices) === stable(state.choices) && Boolean(previous.withdrawn) === Boolean(state.withdrawn) && (previous.otherText || "") === (state.otherText || "");
      if (!same) {
        const change = state.withdrawn ? "withdrawn" : previous && !previous.withdrawn ? "changed" : "cast", definition = definitionAt(at);
        events.push({ type: "ballot", at, actor: event.actor || record.values?.owner || "", change, choices: state.withdrawn ? [] : [...(state.choices || [])],
          labels: state.withdrawn ? [] : (state.choices || []).map(choice => optionLabel(definition, choice)) });
      }
      previous = state;
    }
  }
  const comments = decisionRecords(api, "comment", id), byId = new Map(comments.map(record => [record.id, record]));
  for (const record of comments) {
    if (record.values.deleted) continue;
    let root = record;
    for (let depth = 0; root.values.parentId && byId.has(root.values.parentId) && depth < 50; depth++) root = byId.get(root.values.parentId);
    const first = inOrder(record.history)[0];
    events.push({ type: "comment", at: atOf(first?.at), actor: record.values.owner || first?.actor || "", id: record.id, reply: Boolean(record.values.parentId),
      text: String(record.values.text || "").replace(/\s+/g, " ").trim().slice(0, 160), resolved: Boolean(root.values.resolved) });
  }
  if (decision.archived) events.push({ type: "archived", at: atOf(decision.archived.at), actor: decision.archived.actor || "" });
  // Linked pages that moved after the decision was created (decision format 2 links).
  const pages = (Array.isArray(decision.values?.links) ? decision.values.links : []).filter(link => link?.kind === "page").map(link => followPath(api, link.target));
  events.push(...moveEvents(api, pages, { since: atOf(inOrder(decision.history)[0]?.at), linked: true }));
  // The tie-breaker's record that counts for this round (decision format 2), in the tie-breaker's lane.
  const tiebreak = decision.tiebreak;
  if (tiebreak?.choice) events.push({ type: "tiebreak", at: atOf(tiebreak.at), actor: tiebreak.actor || "", choice: tiebreak.choice, label: optionLabel(definitionAt(atOf(tiebreak.at)), tiebreak.choice) });
  // The computed vote: under decision format 2 each deadline step that nobody or too few had answered by moves the
  // deadline 3 days (its reason as voteDeadline gives it at that step), and a vote still open at its effective deadline
  // ends there. A conflicted record has no computed result.
  let team = null, state = null;
  try { team = typeof api.team === "function" ? api.team() || null : null; } catch { team = null; }
  try { state = Array.isArray(decision.values?.options) ? decisionState(decision, ballots, { team }) : null; } catch { state = null; }
  if (state && !state.conflicted) {
    const current = decision.values, first = Date.parse(current.closesAt || ""), step = EXTENSION_DAYS * 86400000;
    // At most MAX_EXTENSIONS steps; each is decided once its deadline's grace period passed, so its reason is read then.
    for (let index = 0; index < Math.min(state.extensions, MAX_EXTENSIONS) && Number.isFinite(first); index++) {
      const at = first + index * step, until = new Date(at + step).toISOString();
      events.push({ type: "extended", computed: true, at, actor: "", until, steps: [{ at, until }],
        reason: voteDeadline(decision, ballots, DECISION_FORMAT, at + VOTE_GRACE_MS).unanswered || state.unanswered });
    }
    if (state.phase === "ended") {
      const result = state.result || {}, end = { type: "deadline", computed: true, at: Date.parse(state.deadline), actor: "", waiting: state.waiting, empty: Boolean(result.empty) };
      if (state.decidedBy === "votes" && result.kind === "multiple") {
        const order = [...(current.options || []).map(item => item.id), ...(current.allowOther ? ["other"] : [])];
        end.counts = order.map(choice => ({ label: optionLabel(current, choice), count: state.tally?.counts?.[choice] || 0 })).sort((a, b) => b.count - a.count);
      } else if (state.decidedBy === "votes" && state.outcome) end.label = optionLabel(current, state.outcome);
      else if (result.tied?.length) Object.assign(end, { tied: true, name: memberName(api, team?.tieBreaker || current.owner) });
      // Decision format 2: "Other" leads a single-choice vote, so its owner decides the result.
      else if (result.other) end.other = true;
      events.push(end);
    }
  }
  events.sort((a, b) => a.at - b.at);
  // Consecutive steps for the same reason (no other row between them) fold into one row at the first step.
  for (let index = events.length - 1; index > 0; index--) {
    const before = events[index - 1], event = events[index];
    if (event.type !== "extended" || before.type !== "extended" || before.reason !== event.reason) continue;
    before.steps.push(...event.steps); before.until = event.until; events.splice(index, 1);
  }
  // A computed step stays on the lane of the event before it, so it adds no lane of its own.
  events.forEach((event, index) => { if (event.computed) event.lane = index ? events[index - 1].lane ?? events[index - 1].actor ?? "" : decision.values?.owner || ""; });
  const lanes = [...new Set([decision.values?.owner, ...events.map(event => event.actor)].filter(Boolean))];
  return { kind: "decision", id, title: decision.values?.title || "", decision, events, lanes, notes, state,
    status: decisionStatus(decision, state, team, login => memberName(api, login)) };
}

// A decision tied to a page (a review decision's page, or a document-bound decision's last page) adds that page's
// deletions and restores to its history; while the page stays deleted the decision reads as archived by derivation.
function withPageEvents(app, timeline) {
  const decision = timeline?.decision;
  if (!decision || !documentLifecycle(app)) return timeline;
  const bound = boundDecision(app, decision), page = bound?.path || reviewPagePath(decision.values);
  const extra = page ? lifecycleEvents(app, [page], { since: atOf(inOrder(decision.history)[0]?.at) }) : [];
  const next = extra.length ? { ...timeline, events: insertEvents(timeline.events, extra) } : timeline;
  if (!bound || decision.archived) return next;
  const lanes = [...new Set([...(next.lanes || []), ...extra.map(event => event.actor).filter(Boolean)])];
  return { ...next, lanes, decision: { ...decision, archived: { actor: bound.by, at: bound.at ? new Date(bound.at).toISOString() : "", derived: "document-deleted", path: bound.path } },
    status: { label: t("Document deleted"), tone: "gray" } };
}

// The decision dialog's status chip, translated, from the computed vote (core decisionState): Archived, Conflict, Draft,
// Voting (投票中), Counting (计票中: decision format 2, the grace period after the deadline), Tied, waiting for the
// tie-breaker (平票，等待 {name} 拍板), Other leads, waiting for the owner (format 2) or Closed (已结束: ended at its
// effective deadline or by its owner). Without a computed state (a malformed record) the stored status decides.
function decisionStatus(decision, state = null, team = null, name = login => `@${login}`) {
  const values = decision?.values || {};
  if (decision?.archived) return { label: t("Archived"), tone: "gray" };
  if (state?.conflicted || Object.keys(decision?.conflicts || {}).length) return { label: t("Conflict"), tone: "red" };
  const phase = state?.phase || (values.status === "open" ? "voting" : values.status);
  if (phase === "draft") return { label: t("Draft"), tone: "gray" };
  // Decision format 2: the deadline passed and its grace period runs; no ballot is taken until the vote settles.
  if (phase === "voting" && state?.counting) return { label: t("Counting"), tone: "orange" };
  if (phase === "voting") return { label: t("Voting"), tone: "accent" };
  if (state?.waiting === "owner" && state.result?.other) return { label: t("Other leads, waiting for the owner"), tone: "orange" };
  if (state?.waiting === "tiebreak") return { label: t("Tied, waiting for {name}", { name: name(team?.tieBreaker || values.owner) }), tone: "orange" };
  return { label: t("Closed"), tone: "green" };
}

// ----- Decision history dialog: the question with its status, result and owner, the graph, links to the decision. -----
class DecisionHistoryModal extends Modal {
  // fromDialog: opened from the decision's own dialog, which stays open underneath (no second copy of it).
  constructor(app, id, { fromDialog = false } = {}) { super(app); this.id = id; this.fromDialog = fromDialog; this.serial = 0; this.closed = false; }

  onOpen() {
    this.closed = false;
    ensureKitStyles(this.contentEl, "review");
    this.modalEl.classList.add("orbit-ui-modal", "mod-wide", "orbit-trajectory-modal", "orbit-decision-history-modal");
    this.titleEl?.setText?.(t("Change history"));
    this.modalEl.setAttribute("aria-label", t("Change history"));
    this.contentEl.classList.add("orbit-trajectory-dialog");
    this.hero = el(this.contentEl, "header", "orbit-ui-modal-hero orbit-trajectory-hero");
    this.status = el(this.contentEl, "div", "orbit-ui-banner orbit-trajectory-status");
    this.status.setAttribute("role", "status"); this.status.hidden = true;
    this.body = el(this.contentEl, "section", "orbit-trajectory-section");
    el(this.body, "p", "orbit-trajectory-loading", t("Loading history…"));
    const footer = el(this.contentEl, "footer", "orbit-ui-modal-footer orbit-trajectory-footer");
    const links = el(footer, "div", "orbit-review-steps");
    el(footer, "span", "orbit-ui-spacer");
    this.openSource = kitButton(links, "Open source", "file-text", ["quiet"]);
    this.openSource.hidden = true;
    this.openSource.addEventListener("click", () => { void this.attempt(() => this.revealSource()); });
    this.openDecision = kitButton(links, "Open decision", "vote", ["quiet"]);
    this.openDecision.hidden = this.fromDialog;
    this.openDecision.addEventListener("click", () => { void this.attempt(() => this.showDecision()); });
    // Live: new ballots, comments and steps refresh it in place.
    const schedule = () => { clearTimeout(this.timer); this.timer = setTimeout(() => { void this.load(); }, 350); };
    const workspace = this.app.workspace;
    this.refs = [["orbit-collab:changed", journalWatch(this.app, () => this.journalKey(), schedule)], ["orbit-language:changed", schedule], ["orbit-moves:changed", schedule]]
      .map(([name, handler]) => [workspace, workspace?.on?.(name, handler)]).filter(([, ref]) => ref);
    void this.findSource();
    void this.load();
  }

  // The journal records the history reads: the decision (with its tie-break and archive state), its ballots and comments,
  // and the team settings that decide its computed vote.
  journalKey() {
    const api = identity(this.app);
    try {
      const decision = api?.get("decision", this.id), team = typeof api?.team === "function" ? api.team() : null;
      return JSON.stringify([decision?.heads || null, decision?.archived || null, decision?.tiebreak || null, headsOf(decisionRecords(api, "ballot", this.id)),
        headsOf(decisionRecords(api, "comment", this.id)), team?.decisionFormat ?? null, team?.tieBreaker ?? null]);
    } catch { return ""; }
  }
  decisions() { const api = this.app.plugins?.plugins?.["orbit-decisions"]?.api; return api?.version === 1 ? api : null; }
  async findSource() {
    try { this.found = (await this.decisions()?.locate?.(this.id)) || null; } catch { this.found = null; }
    if (!this.closed) this.openSource.hidden = !this.found;
  }
  async revealSource() {
    const file = this.found && this.app.vault.getAbstractFileByPath(this.found.path);
    if (!file) throw new Error("This decision is not in any note yet.");
    this.close();
    await this.app.workspace.getLeaf(false).openFile(file, this.found.line > 0 ? { eState: { line: this.found.line } } : {});
  }
  async showDecision() {
    // From the decision's dialog, closing returns to it.
    if (this.fromDialog) { this.close(); return; }
    const decisions = this.decisions(), board = this.app.plugins?.plugins?.["orbit-board"];
    if (typeof decisions?.openDecision === "function") { this.close(); await decisions.openDecision(this.id); return; }
    if (typeof board?.openDecision === "function") { this.close(); await board.openDecision(this.id); return; }
    throw new Error("Enable Orbit Decisions to open this decision.");
  }
  async attempt(action) {
    this.report("", "");
    try { await action(); } catch (error) { this.report(message(error), "error"); }
  }
  report(text, tone) {
    clearTimeout(this.statusTimer);
    this.status.textContent = text || ""; this.status.hidden = !text; this.status.dataset.tone = tone || "info";
    if (text && tone !== "error") this.statusTimer = setTimeout(() => { this.status.hidden = true; }, 5000);
  }

  async load() {
    const serial = ++this.serial, api = identity(this.app);
    if (!api) { this.report(t("Update and enable Orbit Identity first."), "error"); return; }
    let timeline;
    try { timeline = await decisionTimeline(api, this.id); }
    catch (error) { if (!this.closed && serial === this.serial) { this.report(message(error), "error"); this.body.replaceChildren(); } return; }
    if (this.closed || serial !== this.serial) return;
    timeline = withPageEvents(this.app, timeline);
    // The computed vote changes at its effective deadline without any write: load again then.
    clearTimeout(this.deadlineTimer);
    const due = timeline.state?.phase === "voting" ? Date.parse(timeline.state.deadline || "") + (timeline.state.counting ? VOTE_GRACE_MS : 0) - Date.now() : NaN;
    if (due > 0) this.deadlineTimer = setTimeout(() => { void this.load(); }, Math.min(due + 50, 2147483647));
    const key = JSON.stringify([timeline.events, timeline.lanes, timeline.notes, timeline.decision.values, timeline.decision.archived || null, timeline.status, timeline.state?.outcome || "", language()]);
    if (key === this.key) return;
    this.key = key;
    this.renderHero(timeline);
    // Keep the reader's place: the dialog body scrolls while the graph is rebuilt in place.
    const scroller = this.contentEl, scroll = scroller.scrollTop;
    this.cleanup?.(); this.body.replaceChildren();
    this.cleanup = renderTrajectory(this.body, timeline, { app: this.app, close: () => this.close() });
    scroller.scrollTop = scroll;
  }

  renderHero(timeline) {
    const api = identity(this.app), decision = timeline.decision, values = decision.values || {};
    this.hero.replaceChildren();
    const question = el(this.hero, "button", "orbit-trajectory-page");
    question.type = "button";
    setIcon(el(question, "span", "orbit-review-glyph"), "vote");
    el(question, "span", "orbit-trajectory-page-title", plain(values.title, 300) || t("Decision"));
    question.addEventListener("click", () => { void this.attempt(() => this.showDecision()); });
    const meta = el(this.hero, "div", "orbit-ui-meta orbit-trajectory-meta"), status = timeline.status || decisionStatus(decision);
    toneChip(meta, status.label, status.tone);
    // The result: the owner's outcome, or the computed one of a vote that ended at its deadline.
    const outcome = timeline.state ? timeline.state.outcome : values.status === "closed" ? values.outcome : "";
    if (outcome) toneChip(meta, t("Outcome: {label}", { label: shortText(optionLabel(values, outcome), 30) }), "green");
    if (values.owner) {
      const group = el(meta, "span", "orbit-review-people");
      el(group, "span", "orbit-review-people-label", t("Owner"));
      api?.renderPerson?.(group, values.owner);
    }
    // The last recorded change (computed steps are nobody's).
    const last = timeline.events.findLast(event => !event.computed)?.at;
    if (last) { const time = el(meta, "time", "", relativeTime(last)); time.title = exactTime(last); }
  }

  onClose() {
    this.closed = true;
    clearTimeout(this.timer); clearTimeout(this.statusTimer); clearTimeout(this.deadlineTimer);
    for (const [source, ref] of this.refs || []) source?.offref?.(ref);
    this.refs = [];
    this.cleanup?.(); this.cleanup = null;
    this.contentEl.replaceChildren();
  }
}

// Opens a decision's change history and resolves with the dialog. A review decision's history is its page's review
// trajectory (openTrajectory); callers choose.
async function openDecisionHistory(app, id, options = {}) {
  if (typeof id !== "string" || !id) throw new Error("Decision unavailable.");
  const modal = new DecisionHistoryModal(app, id, options);
  modal.open();
  return modal;
}

module.exports = { openTrajectory, renderTrajectory, decisionTimeline, openDecisionHistory, decisionStatus, reviewsApi, reviewRows, reviewsByDecision, reviewSteps,
  performStep, stateChip, roundChip, stepLabel, doneText, relativeTime, exactTime, REVIEW_STATES, REVIEW_STEPS, VERDICT_STEPS, VERDICT_LABELS,
  journalRevision, journalListing, recordsByDecision, decisionRecords };
