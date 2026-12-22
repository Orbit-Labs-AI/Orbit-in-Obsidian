"use strict";

const { Modal, setIcon } = require("obsidian");
const { renamedPath } = require("../storage/vault-paths");
const { followPath, reviewRoots } = require("./history-paths");
const { t, language } = require("../runtime/i18n");
const { button, el } = require("./ui-kit");
const { DECISION_FORMAT, EXTENSION_DAYS, MAX_EXTENSIONS, VOTE_GRACE_MS, stable, teamOf } = require("./core-constants");
function ensureKitStyles(target, layer) {
  const rt = require("../ui/kit-styles-runtime");
  if (!rt.KIT_LAYER_SOURCES.review.length) {
    rt.registerKitLayer("review", [() => require("../styles/trajectory.css")]);
  }
  if (!rt.KIT_LAYER_SOURCES.people.length) {
    rt.registerKitLayer("people", [() => require("../styles/collab-people.css")]);
  }
  return rt.ensureKitStyles(target, layer);
}
const { decisionState, voteDeadline, voteWakeDelay, heldBallotsFor, HELD_VOTE_TEXT, voteTally, sameBallotAnswer } = require("./decisions-tally");
const { documentLifecycle, documentEvents, boundDecision, reviewPage } = require("./notification-links");
let _docAst = null;
const compareIsoTime = (a, b) => (_docAst ||= require("../markdown/doc-ast")).compareIsoTime(a, b);

const REVIEW_STATES = Object.freeze({
  pending: Object.freeze({ label: "Pending review", tone: "accent", lane: "Pending review" }),
  "changes-requested": Object.freeze({ label: "Changes requested", tone: "orange", lane: "Changes requested" }),
  revised: Object.freeze({ label: "Revised", tone: "blue", lane: "Revised · awaiting re-review" }),
  approved: Object.freeze({ label: "Approved", tone: "green", lane: "Approved" }),
});
const REVIEW_STEPS = Object.freeze({
  revised: Object.freeze({ label: "Mark revised", icon: "file-check-2" }),
  approved: Object.freeze({ label: "Approve", icon: "check" }),
  "changes-requested": Object.freeze({ label: "Request changes", icon: "pencil-line" }),
  pending: Object.freeze({ label: "Reopen review", icon: "rotate-ccw" }),
});
const STEP_ORDER = Object.freeze(Object.keys(REVIEW_STEPS));
const VERDICT_STEPS = Object.freeze({ approve: "approved", revise: "changes-requested" });
const VERDICT_LABELS = Object.freeze({ approve: "Approve", revise: "Request changes" });
const VERDICT_TONES = Object.freeze({ approve: "green", revise: "orange" });
const DECISION_STEPS = Object.freeze({ created: "created", started: "opened", ended: "closed", outcome: "closed", reopened: "reopened", archived: "archived", tiebreak: "tiebreak" });
const DECISION_EDITS = new Set(["context", "definition", "settings", "links", "moved", "document"]);
const DECISION_VERBS = Object.freeze({
  created: "Created the decision", started: "Started voting", ended: "Ended voting", outcome: "Recorded the outcome",
  reopened: "Reopened voting", archived: "Archived the decision", context: "Changed the context",
  definition: "Changed the vote", settings: "Changed the settings", links: "Changed the links",
});
const FIELD_LABELS = Object.freeze({
  title: "Question", options: "Options", mode: "Voting mode", allowOther: "Allow Other", eligible: "Eligible voters",
  quorum: "Quorum", closesAt: "Deadline", priority: "Priority", taskId: "Linked task", permission: "Permission", editors: "Editors", links: "Links",
});
const PRIORITY_NAMES = Object.freeze({ none: "None", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" });
const PERMISSION_NAMES = Object.freeze({ team: "Team", participants: "Participants and editors", owner: "Owner only" });
const FIELD_GROUPS = Object.freeze([
  ["definition", ["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt"]],
  ["settings", ["priority", "taskId", "permission", "editors"]],
  ["links", ["links"]],
]);
const FIELD_DEFAULTS = Object.freeze({ priority: "none", permission: "team", editors: [], taskId: "", links: [], rationale: "", outcome: "" });
const SVG = "http://www.w3.org/2000/svg", ROW = 44, RULE = 30, HEAD = 36, GAP = 24, PAD = 10, PAD_END = 16;
const listings = new WeakMap(), formatters = new Map();

function svg(parent, tag, attrs = {}, cls = "") {
  const n = parent.ownerDocument.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (cls) n.setAttribute("class", cls);
  parent.appendChild(n);
  return n;
}
const identity = app => { const api = app?.plugins?.plugins?.["orbit-identity"]?.api; return api?.version === 1 ? api : null; };
const journalRevision = api => { try { return typeof api?.journalRevision === "function" ? api.journalRevision() : null; } catch { return null; } };
function cachedListing(api, kind) {
  const rev = journalRevision(api), cache = api && typeof api === "object" ? listings.get(api) : null;
  if (rev !== null && cache?.[kind]?.revision === rev) return cache[kind];
  let records = [];
  try { records = api?.list?.(kind) || []; } catch {}
  const entry = { revision: rev, records, byDecision: null };
  if (rev !== null) listings.set(api, { ...cache, [kind]: entry });
  return entry;
}
const journalListing = (api, kind) => cachedListing(api, kind).records;
function recordsByDecision(api, kind) {
  const entry = cachedListing(api, kind);
  if (entry.byDecision) return entry.byDecision;
  const map = new Map();
  for (const r of entry.records) {
    for (const id of new Set([r?.values?.decisionId, kind === "ballot" ? String(r?.id || "").split("--")[0] : ""].filter(Boolean))) {
      if (!map.has(id)) map.set(id, []);
      map.get(id).push(r);
    }
  }
  return (entry.byDecision = map);
}
const decisionRecords = (api, kind, id) => recordsByDecision(api, kind).get(id) || [];
function journalWatch(app, key, reload) {
  let rev, last = key();
  return () => {
    const next = journalRevision(identity(app));
    if (next !== null && next === rev) return;
    rev = next;
    const val = key();
    if (next !== null && val === last) return;
    last = val;
    reload();
  };
}
const headsOf = rs => (rs || []).map(r => [r.id, r.heads]);
const reviewsApi = app => { const r = identity(app)?.reviews; return r?.version === 1 ? r : null; };
const reviewRows = app => { try { return reviewsApi(app)?.list() || []; } catch { return []; } };
const reviewsByDecision = app => new Map(reviewRows(app).filter(r => r.decisionId).map(r => [r.decisionId, r]));
const memberName = (api, login) => { if (!login) return t("Unknown"); try { return api?.getMembers?.().find(m => m.id === login)?.label || login; } catch { return login; } };
const hueOf = (api, login) => { try { return Number(api?.personColor?.(login)) || 0; } catch { return 0; } };
const message = err => t(err instanceof Error ? err.message : String(err || ""));
const actionError = err => (err?.code === require("../ui/load-state").LOAD_TIMEOUT_CODE ? t("Loading took too long.") : message(err));
const formatter = (kind, locale, create) => { const k = `${kind}:${locale}`; if (!formatters.has(k)) formatters.set(k, create(locale)); return formatters.get(k); };
function relativeTime(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const secs = Math.round((ms - now) / 1000), size = Math.abs(secs);
  if (size < 45) return t("Just now");
  const [unit, span] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600]].find(([, l]) => size >= l) || ["minute", 60];
  try { return formatter("relative", language(), l => new Intl.RelativeTimeFormat(l, { numeric: "auto" })).format(Math.round(secs / span), unit); }
  catch { return new Date(ms).toLocaleString(); }
}
function exactTime(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  try { return formatter("exact", language() === "en" ? "en-US" : "zh-CN", l => new Intl.DateTimeFormat(l, { dateStyle: "medium", timeStyle: "short" })).format(new Date(ms)); }
  catch { return new Date(ms).toLocaleString(); }
}
const plain = (text, limit = 140) => String(text || "")
  .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
  .replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/[*_~`>#$]/g, "").replace(/\s+/g, " ").trim().slice(0, limit);
const shortText = (val, limit = 40) => { const s = plain(val, limit + 1); return s.length > limit ? `${s.slice(0, limit)}…` : s; };
const titleOf = p => String(p || "").split("/").at(-1).replace(/\.md$/i, "");
const atOf = v => Date.parse(v || "") || 0;
const optionLabel = (def, choice) => (choice === "other" ? t("Other") : def?.options?.find(i => i.id === choice)?.label || t("Unavailable option"));
const uniquePaths = paths => [...new Set(paths.filter(p => typeof p === "string" && p))];

function moveEvents(api, paths, { since = 0, linked = false } = {}) {
  const moves = api?.moves, events = [];
  if (typeof moves?.history !== "function") return events;
  for (const p of uniquePaths(paths)) {
    let chain = [];
    try { chain = moves.history(p) || []; } catch {}
    for (const m of chain) if (Number(m.at) >= since) events.push({ type: "moved", at: Number(m.at), actor: m.login || "", from: m.from, to: m.to, linked });
  }
  return events;
}
function lifecycleEvents(app, paths, { since = 0, linked = false } = {}) {
  const lc = documentLifecycle(app), events = [];
  if (!lc) return events;
  for (const p of uniquePaths(paths)) {
    for (const e of documentEvents(app, p, lc)) {
      if (["deleted", "restored", "archived"].includes(e.event) && e.at >= since) {
        events.push({ type: "document", at: e.at, actor: e.by || "", step: e.event, path: e.path || p, linked });
      }
    }
  }
  return events;
}
function insertEvents(events, extra) {
  const result = [...events];
  for (const ev of [...extra].sort((a, b) => a.at - b.at)) {
    const idx = result.findIndex(i => Number(i.at) > ev.at);
    result.splice(idx < 0 ? result.length : idx, 0, ev);
  }
  return result;
}
function stateChip(parent, state, cls = "") {
  ensureKitStyles(parent, "review");
  const info = REVIEW_STATES[state], node = el(parent, "span", `orbit-ui-chip orbit-review-state${cls ? ` ${cls}` : ""}`, t(info?.label || "Unknown"));
  node.dataset.tone = info?.tone || "gray";
  node.dataset.state = state || "";
  return node;
}
function roundChip(parent, round, cls = "") {
  if (!(round > 1)) return null;
  ensureKitStyles(parent, "review");
  const node = el(parent, "span", `orbit-ui-chip orbit-review-round${cls ? ` ${cls}` : ""}`, t("Round {n}", { n: round }));
  node.dataset.tone = "gray";
  return node;
}
const kitButton = (parent, label, icon, mods = []) => {
  const size = mods.find(m => m === "small" || m === "large");
  return button(parent, { label: t(label), icon, size, variant: mods.filter(m => m !== size).join(" ") });
};
const doneText = to => t("Now {state}.", { state: t(REVIEW_STATES[to]?.label || "Unknown") });
async function performStep(app, row, to) {
  const reviews = reviewsApi(app);
  if (!reviews) throw new Error("Update and enable Orbit Identity first.");
  return reviews.transition(row.path, to, { expected: row.state });
}
const reviewSteps = (parent, row, { app, steps = row?.next || [], report = () => {}, onDone = null, small = true, focusKey = "" } = {}) =>
  require("../ui/trajectory").stepButtons(parent, row, {
    app, steps, order: STEP_ORDER, labels: REVIEW_STEPS, perform: performStep, done: doneText, report, onDone, small, focusKey, primary: to => to !== "pending",
  });

function historyOf(timeline) {
  const events = (timeline?.events || []).filter(e => e && typeof e.type === "string");
  if (timeline?.kind === "decision") return events;
  const commits = new Set(events.filter(e => e.type === "commit" && e.sha).map(e => e.sha)), ordered = [], statesBySha = new Map();
  for (const e of events) if (e.type === "state" && e.sha) statesBySha.set(e.sha, [...(statesBySha.get(e.sha) || []), e]);
  for (const e of events) {
    if (e.type === "state" && commits.has(e.sha)) continue;
    ordered.push(e);
    if (e.type === "commit") ordered.push(...(statesBySha.get(e.sha) || []));
  }
  const review = timeline?.review, last = ordered.findLast(e => e.type === "state");
  if (review?.state && (last?.to || "") !== review.state) {
    ordered.push({
      type: "state", at: Math.max(Number(review.updated) || 0, ordered.at(-1)?.at || 0), actor: "",
      from: last?.to || "", to: review.state, unsynced: true, lane: ordered.at(-1)?.actor || review.reviewers?.[0] || "",
    });
  }
  return ordered;
}
function roundsOf(events, current = 0, kind = "review") {
  let round = 1;
  const rounds = events.map(e => {
    const bump = kind === "decision" ? e.type === "reopened" : e.type === "state" && e.from && (e.to === "revised" || (e.to === "pending" && e.from === "approved"));
    if (bump) round += 1;
    return round;
  });
  events.forEach((e, i) => { if (i && e.type === "state" && events[i - 1].type === "commit" && events[i - 1].sha === e.sha) rounds[i - 1] = rounds[i]; });
  const offset = Math.max(0, (Number(current) || 0) - round);
  return { rounds: rounds.map(v => v + offset), total: round + offset, first: 1 + offset };
}
function edgePath(x1, y1, x2, y2) {
  if (x1 === x2) return `M${x1} ${y1}V${y2}`;
  const b = Math.min(y1 - y2, ROW), m = y2 + b / 2;
  return `M${x1} ${y1}V${y2 + b}C${x1} ${m} ${x2} ${m} ${x2} ${y2}`;
}

function drawNode(group, ev) {
  const mark = svg(group, "g", {}, "orbit-trajectory-mark");
  if (ev.type === "commit" && ev.assisted) {
    svg(mark, "circle", { r: 7.5 }, "orbit-trajectory-ring");
    svg(mark, "path", { d: "M0 -4.6C.5 -1.4 1.4 -.5 4.6 0C1.4 .5 .5 1.4 0 4.6C-.5 1.4 -1.4 .5 -4.6 0C-1.4 -.5 -.5 -1.4 0 -4.6Z" }, "orbit-trajectory-spark");
  } else if (ev.type === "commit" || DECISION_EDITS.has(ev.type)) {
    svg(mark, "circle", { r: 5 }, "orbit-trajectory-dot").dataset.change = DECISION_EDITS.has(ev.type) ? ev.type : "";
  } else if (ev.type === "state") {
    svg(mark, "circle", { r: 8 }, `orbit-trajectory-state${ev.unsynced ? " is-unsynced" : ""}`).dataset.state = ev.to || "";
    if (!ev.unsynced) svg(mark, "circle", { r: 2.6 }, "orbit-trajectory-core");
  } else if (ev.type === "verdict" || ev.type === "ballot") {
    const choice = ev.type === "ballot" ? (ev.change === "withdrawn" ? "withdrawn" : "ballot") : (ev.choice || "withdrawn");
    svg(mark, "rect", { x: -5.5, y: -5.5, width: 11, height: 11, rx: 1.6, transform: "rotate(45)" }, "orbit-trajectory-diamond").dataset.choice = choice;
  } else if (ev.type === "comment") {
    svg(mark, "circle", { r: 7 }, "orbit-trajectory-bubble");
    for (const cx of [-2.6, 0, 2.6]) svg(mark, "circle", { cx, cy: 0, r: 1 }, "orbit-trajectory-speech");
  } else if (ev.computed) {
    svg(mark, "circle", { r: 6.5 }, "orbit-trajectory-clock");
    svg(mark, "path", { d: "M0 -3.6V0H2.8" }, "orbit-trajectory-hand");
  } else {
    const sq = svg(mark, "rect", { x: -5.5, y: -5.5, width: 11, height: 11, rx: 2.2 }, "orbit-trajectory-square");
    sq.dataset.step = DECISION_STEPS[ev.type] || ev.step || "";
    sq.dataset.outcome = ev.type === "decision" ? ev.outcome || "" : "";
    if (ev.result) sq.dataset.result = ev.result;
  }
  return mark;
}

const toneChip = (parent, text, tone) => { const n = el(parent, "span", "orbit-ui-chip", text); n.dataset.tone = tone; return n; };
const outcomeChip = (parent, choice) => toneChip(parent, t(VERDICT_LABELS[choice] || choice), VERDICT_TONES[choice] || "gray");
function peopleChange(api, from = [], to = [], everyone = false) {
  const name = l => `@${memberName(api, l)}`;
  if (everyone && (!from.length || !to.length)) {
    const fmt = list => (list.length ? list.map(name).join(" ") : t("All identified members"));
    return `${fmt(from)} → ${fmt(to)}`;
  }
  return [...to.filter(l => !from.includes(l)).map(l => `+${name(l)}`), ...from.filter(l => !to.includes(l)).map(l => `−${name(l)}`)].join(" ");
}
function optionsChange(from = [], to = []) {
  const before = new Map(from.map(i => [i.id, i.label])), after = new Map(to.map(i => [i.id, i.label])), parts = [];
  for (const [id, lbl] of after) {
    if (!before.has(id)) parts.push(`+${shortText(lbl, 24)}`);
    else if (before.get(id) !== lbl) parts.push(`${shortText(before.get(id), 20)} → ${shortText(lbl, 20)}`);
  }
  for (const [id, lbl] of before) if (!after.has(id)) parts.push(`−${shortText(lbl, 24)}`);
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
    try { title = api?.get?.("task", value)?.values?.title || ""; } catch {}
    return shortText(title || t("Linked task unavailable"), 30);
  }
  return String(value ?? "");
}
function changeText(ch, api) {
  const field = t(FIELD_LABELS[ch.field] || ch.field);
  if (ch.field === "options") return t("{field}: {changes}", { field, changes: optionsChange(ch.from, ch.to) });
  if (ch.field === "eligible" || ch.field === "editors") return t("{field}: {changes}", { field, changes: peopleChange(api, ch.from, ch.to, ch.field === "eligible") });
  if (ch.field === "links") return t("{field}: {from} → {to}", { field, from: String(ch.from?.length || 0), to: String(ch.to?.length || 0) });
  return t("{field}: {from} → {to}", { field, from: fieldValue(ch.field, ch.from, api), to: fieldValue(ch.field, ch.to, api) });
}
async function openDecisionTarget(app, id) {
  const decisions = app?.plugins?.plugins?.["orbit-decisions"]?.api, board = app?.plugins?.plugins?.["orbit-board"];
  if (decisions?.version === 1 && typeof decisions.openDecision === "function") return void await decisions.openDecision(id);
  if (typeof board?.api?.openDecision === "function") return void await board.api.openDecision(id);
  if (typeof board?.openDecision === "function") return void await board.openDecision(id);
  throw new Error("Enable Orbit Decisions to open this decision.");
}

function describe(row, ev, { app, api, timeline, close }) {
  const what = el(row, "span", "orbit-trajectory-what");
  const verb = text => el(what, "span", "orbit-trajectory-verb", text);
  const subj = text => el(what, "span", "orbit-trajectory-subject", text);
  const decision = () => (timeline?.review?.decisionId ? () => openDecisionTarget(app, timeline.review.decisionId) : null);
  const showResult = () => {
    if (ev.label) {
      toneChip(what, t("Outcome: {label}", { label: shortText(ev.label, 30) }), "green");
      return true;
    }
    if (ev.counts?.length) {
      subj(ev.counts.map(i => `${shortText(i.label, 18)} ${i.count}`).join(" · "));
      return true;
    }
    return false;
  };
  if (ev.type === "commit") {
    verb(t("Commit"));
    el(what, "code", "orbit-trajectory-sha", String(ev.sha || "").slice(0, 7));
    if (ev.assisted) el(what, "span", "orbit-ui-chip orbit-trajectory-agent", "Agent").dataset.tone = "purple";
    subj(ev.subject || "");
    const stats = el(what, "span", "orbit-trajectory-stats");
    if (ev.added) el(stats, "span", "is-added", `+${ev.added}`);
    if (ev.removed) el(stats, "span", "is-removed", `−${ev.removed}`);
    stats.hidden = !ev.added && !ev.removed;
    const cb = globalThis.navigator?.clipboard;
    return {
      hint: "Copy the commit SHA", icon: "copy",
      action: ev.sha && typeof cb?.writeText === "function" ? async () => { await cb.writeText(ev.sha); return "Copied"; } : null,
    };
  }
  if (ev.type === "state") {
    verb(t(ev.unsynced ? "Current state" : "Status"));
    if (ev.from) { stateChip(what, ev.from, "is-from"); el(what, "span", "orbit-trajectory-arrow", "→"); }
    stateChip(what, ev.to);
    if (ev.unsynced && !(timeline?.notes || []).length) el(what, "span", "orbit-trajectory-note", t("Not synced yet"));
    return {};
  }
  if (ev.type === "verdict") {
    if (ev.choice) {
      verb(t("Vote"));
      outcomeChip(what, ev.choice);
    } else verb(t("Withdrew the vote"));
    return { hint: "Open decision", icon: "chevron-right", action: decision() };
  }
  if (ev.type === "decision") {
    if (ev.step === "closed") {
      verb(t("Closed the review decision"));
      if (ev.outcome) outcomeChip(what, ev.outcome);
    } else verb(t(ev.step === "reopened" ? "Reopened the review decision" : "Created the review decision"));
    return { hint: "Open decision", icon: "chevron-right", action: decision() };
  }
  if (ev.type === "tiebreak") {
    verb(t("Broke the tie: {option}", { option: shortText(ev.label, 30) }));
    return {};
  }
  if (ev.type === "extended") {
    const steps = ev.steps || [], date = exactTime(Date.parse(ev.until)), q = ev.reason === "quorum";
    if (steps.length > 1) {
      verb(t(q ? "Too few voters by the deadline: extended {count} times, to {date}" : "No votes by the deadline: extended {count} times, to {date}", { count: steps.length, date }));
      row.title = steps.map(i => `${exactTime(i.at)} → ${exactTime(Date.parse(i.until))}`).join("\n");
    } else verb(t(q ? "Too few voters by the deadline: extended to {date}" : "No votes by the deadline: extended to {date}", { date }));
    return {};
  }
  if (ev.type === "deadline") {
    verb(t("Voting ended at the deadline"));
    if (!showResult()) {
      if (ev.waiting === "held") toneChip(what, t(HELD_VOTE_TEXT), "orange");
      else if (ev.waiting === "tiebreak") toneChip(what, t("Tied, waiting for {name}", { name: ev.name }), "orange");
      else if (ev.tied) toneChip(what, t("Tied"), "gray");
      else if (ev.other) toneChip(what, t("Other leads, waiting for the owner"), "orange");
      else if (ev.waiting === "owner") toneChip(what, t(ev.empty ? "No votes by the deadline" : "Too few voters by the deadline"), "orange");
    }
    return {};
  }
  if (Object.hasOwn(DECISION_STEPS, ev.type)) {
    verb(t(ev.type === "created" && ev.open ? "Created and started voting" : DECISION_VERBS[ev.type]));
    showResult();
    if (ev.text) subj(ev.text);
    return {};
  }
  if (ev.type === "moved") {
    const n = (p, o) => (titleOf(p) !== titleOf(o) ? titleOf(p) : String(p || "").replace(/\.md$/i, ""));
    verb(t(ev.linked ? "Related document “{from}” moved to “{to}”" : "Document “{from}” moved to “{to}”", { from: n(ev.from, ev.to), to: n(ev.to, ev.from) }));
    return {};
  }
  if (ev.type === "document") {
    const texts = ev.linked
      ? { deleted: "Related document “{name}” was deleted", restored: "Related document “{name}” was restored", archived: "Related document “{name}” was archived" }
      : { deleted: "Document “{name}” was deleted", restored: "Document “{name}” was restored", archived: "Document “{name}” was archived" };
    verb(t(texts[ev.step] || texts.deleted, { name: titleOf(ev.path) }));
    return {};
  }
  if (DECISION_EDITS.has(ev.type)) {
    verb(t(DECISION_VERBS[ev.type]));
    subj(ev.type === "context" ? ev.text || "…" : (ev.changes || []).map(c => changeText(c, api)).join(" · "));
    return {};
  }
  if (ev.type === "ballot") {
    verb(t(ev.change === "withdrawn" ? "Withdrew the vote" : ev.change === "changed" ? "Changed their vote" : "Vote"));
    const labels = ev.change === "withdrawn" ? [] : ev.labels || [];
    for (const lbl of labels.slice(0, 3)) toneChip(what, shortText(lbl, 24), "gray");
    if (labels.length > 3) el(what, "span", "orbit-trajectory-note", `+${labels.length - 3}`);
    return {};
  }
  verb(t(ev.reply ? "Reply" : "Comment"));
  subj(plain(ev.text) || "…");
  if (ev.resolved) toneChip(what, t("Resolved"), "green");
  const comments = api?.comments;
  return {
    hint: "Open the comment", icon: "chevron-right",
    action: ev.id && typeof comments?.open === "function" ? async () => { close?.(); await comments.open(ev.id); } : null,
  };
}

function renderTrajectory(parent, timeline, options = {}) {
  const doc = parent.ownerDocument, app = options.app || doc.defaultView?.app, api = identity(app);
  ensureKitStyles(doc, "review");
  ensureKitStyles(doc, "people");
  const kind = timeline?.kind === "decision" ? "decision" : "review", root = el(parent, "div", "orbit-trajectory"), timers = new Set();
  root.dataset.kind = kind;
  const notes = (timeline?.notes || []).filter(Boolean);
  if (notes.length) el(root, "div", "orbit-ui-banner orbit-trajectory-notes", notes.map(n => t(n)).join(" ")).dataset.tone = "info";
  const events = historyOf(timeline);
  if (!events.length) {
    const emptyMsg = kind === "decision"
      ? "No history yet. Votes, comments and changes to this decision appear here."
      : "No review history yet. Commits, votes and comments on this page appear here.";
    el(root, "p", "orbit-ui-empty orbit-trajectory-empty", t(emptyMsg));
    return () => root.remove();
  }
  const { rounds, total, first } = roundsOf(events, timeline?.review?.round, kind);
  const laneOf = e => e.lane ?? e.actor ?? "";
  const lanes = [...new Set([...(timeline.lanes || []), ...events.map(laneOf).filter(Boolean), ...events.map(laneOf).filter(l => !l)])];
  const x = l => PAD + lanes.indexOf(l) * GAP, width = PAD + PAD_END + (lanes.length - 1) * GAP;
  root.style.setProperty("--orbit-trajectory-graph", `${width}px`);
  const items = [], y = new Map();
  let top = HEAD;
  for (let i = events.length - 1; i >= 0; i--) {
    if (total > first && (i === events.length - 1 || rounds[i] !== rounds[i + 1])) {
      items.push({ round: rounds[i], top });
      top += RULE;
    }
    items.push({ index: i, top });
    y.set(i, top + ROW / 2);
    top += ROW;
  }
  const body = el(root, "div", "orbit-trajectory-body");
  body.style.height = `${top}px`;
  const graph = svg(body, "svg", { width, height: top, viewBox: `0 0 ${width} ${top}`, "aria-hidden": "true" }, "orbit-trajectory-graph");
  const heads = el(body, "div", "orbit-trajectory-heads");
  heads.style.height = `${HEAD}px`;
  for (const l of lanes) {
    const h = el(heads, "span", "orbit-trajectory-head");
    h.style.left = `${x(l)}px`;
    if (l) api?.renderPerson?.(h, l);
    else el(h, "span", "orbit-person orbit-trajectory-unknown", "?");
  }
  const legendItems = kind === "decision"
    ? [
      ["Status change", { type: "created" }], ["Edit", { type: "context" }], ["Vote", { type: "ballot" }], ["Comment", { type: "comment" }],
      ...(events.some(e => e.computed) ? [["Computed", { type: "extended", computed: true }]] : []),
    ]
    : [
      ["Commit", { type: "commit" }], ["Agent commit", { type: "commit", assisted: true }], ["Status change", { type: "state", to: "pending" }],
      ["Vote", { type: "verdict", choice: "approve" }], ["Comment", { type: "comment" }], ["Decision", { type: "decision", step: "created" }],
    ];
  const legendList = el(heads, "div", "orbit-trajectory-legend");
  for (const [label, ev] of legendItems) {
    const item = el(legendList, "span", "orbit-trajectory-legend-item");
    const box = svg(item, "svg", { width: 18, height: 18, viewBox: "-9 -9 18 18", "aria-hidden": "true" }, "orbit-trajectory-legend-glyph");
    drawNode(svg(box, "g", {}, "orbit-trajectory-node is-legend"), ev);
    el(item, "span", "", t(label));
  }
  const tint = (n, l) => { if (l) n.style.setProperty("--orbit-person-hue", String(hueOf(api, l))); else n.classList.add("is-unknown"); return n; };
  for (const l of lanes) {
    const marks = events.map((e, i) => (laneOf(e) === l ? y.get(i) : null)).filter(v => v !== null);
    if (marks.length > 1) tint(svg(graph, "line", { x1: x(l), y1: Math.min(...marks), x2: x(l), y2: Math.max(...marks) }, "orbit-trajectory-lane"), l);
  }
  for (let i = 1; i < events.length; i++) {
    const d = edgePath(x(laneOf(events[i - 1])), y.get(i - 1), x(laneOf(events[i])), y.get(i));
    tint(svg(graph, "path", { d }, `orbit-trajectory-edge${events[i].unsynced ? " is-unsynced" : ""}`), laneOf(events[i]));
  }
  const nodes = new Map();
  events.forEach((ev, i) => {
    const g = tint(svg(graph, "g", { transform: `translate(${x(laneOf(ev))} ${y.get(i)})` }, `orbit-trajectory-node${ev.computed ? " is-computed" : ""}`), laneOf(ev));
    g.dataset.type = ev.type;
    drawNode(g, ev);
    nodes.set(i, g);
  });
  const ctx = { app, api, timeline, close: options.close }, rows = [];
  for (const item of items) {
    if (item.round !== undefined) {
      const rule = el(body, "div", "orbit-trajectory-rule");
      rule.style.top = `${item.top}px`;
      rule.style.height = `${RULE}px`;
      el(rule, "span", "orbit-trajectory-rule-label", t("Round {n}", { n: item.round }));
      continue;
    }
    const ev = events[item.index], row = el(body, "div", "orbit-trajectory-row");
    row.style.top = `${item.top}px`;
    row.style.height = `${ROW}px`;
    row.dataset.type = ev.type;
    if (ev.computed) row.classList.add("is-computed");
    const who = el(row, "span", "orbit-trajectory-who");
    if (ev.unsynced || ev.computed) who.classList.add("is-empty");
    else if (ev.actor) {
      api?.renderPerson?.(who, ev.actor);
      el(who, "span", "orbit-trajectory-name", memberName(api, ev.actor));
      if (ev.admin) el(who, "span", "orbit-ui-chip orbit-trajectory-admin", t("Admin")).dataset.tone = "purple";
    } else {
      el(who, "span", "orbit-person orbit-trajectory-unknown", "?");
      el(who, "span", "orbit-trajectory-name", ev.email || t("Unknown"));
    }
    const { action, hint, icon } = describe(row, ev, ctx), when = el(row, "time", "orbit-trajectory-when", relativeTime(ev.at));
    when.title = exactTime(ev.at);
    if (Number.isFinite(ev.at) && ev.at > 0) when.setAttribute("datetime", new Date(ev.at).toISOString());
    const cue = el(row, "span", "orbit-trajectory-cue");
    cue.setAttribute("aria-hidden", "true");
    const node = nodes.get(item.index), active = on => node?.classList.toggle("is-active", on);
    row.addEventListener("mouseenter", () => active(true));
    row.addEventListener("mouseleave", () => active(false));
    if (action) {
      row.classList.add("is-action");
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      setIcon(cue, icon);
      el(row, "span", "orbit-trajectory-sr", ` · ${t(hint)}`);
      row.addEventListener("click", () => {
        row.classList.remove("is-failed");
        require("../ui/loading").runBusy(row, () => action()).then(done => {
          if (!done) return;
          when.textContent = t(done);
          row.classList.add("is-done");
          const timer = setTimeout(() => { when.textContent = relativeTime(ev.at); row.classList.remove("is-done"); timers.delete(timer); }, 1600);
          timers.add(timer);
        }, err => { when.textContent = actionError(err); row.classList.add("is-failed"); });
      });
      row.addEventListener("focus", () => active(true));
      row.addEventListener("blur", () => active(false));
    }
    rows.push(row);
  }
  body.addEventListener("keydown", e => {
    const cur = rows.indexOf(e.target);
    if (cur < 0) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.target.click(); return; }
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    for (let i = cur + step; i >= 0 && i < rows.length; i += step) if (rows[i].tabIndex === 0) { rows[i].focus(); break; }
  });
  return () => { for (const timer of timers) clearTimeout(timer); timers.clear(); root.remove(); };
}

class HistoryModalBase extends Modal {
  constructor(app, heading, extraClass = "") {
    super(app);
    this.heading = heading;
    this.extraClass = extraClass;
    this.closed = false;
  }
  setupChrome(onDraw) {
    this.closed = false;
    ensureKitStyles(this.contentEl, "review");
    this.modalEl.classList.add("orbit-ui-modal", "mod-wide", "orbit-trajectory-modal", ...(this.extraClass ? [this.extraClass] : []));
    this.titleEl?.setText?.(t(this.heading));
    this.modalEl.setAttribute("aria-label", t(this.heading));
    this.contentEl.classList.add("orbit-trajectory-dialog");
    this.hero = el(this.contentEl, "header", "orbit-ui-modal-hero orbit-trajectory-hero");
    this.status = el(this.contentEl, "div", "orbit-ui-banner orbit-trajectory-status");
    this.status.setAttribute("role", "status");
    this.status.hidden = true;
    this.body = el(this.contentEl, "section", "orbit-trajectory-section");
    const { createLoadState } = require("../ui/load-state"), { loadSurface } = require("../ui/loading");
    const view = this.contentEl.ownerDocument?.defaultView || globalThis;
    let state = null;
    const surface = loadSurface(this.body, { skeleton: { shape: "rows", count: 4, avatar: true }, render: onDraw, label: t(this.heading), retry: () => state.retry() });
    state = createLoadState({ onChange: snap => surface.update(snap), setTimer: (cb, ms) => view.setTimeout(cb, ms), clearTimer: h => view.clearTimeout(h) });
    this.loader = { request: (run, opts) => state.request(run, opts), destroy() { state.destroy(); surface.destroy(); } };
    const footer = el(this.contentEl, "footer", "orbit-ui-modal-footer orbit-trajectory-footer");
    const links = el(footer, "div", "orbit-review-steps");
    el(footer, "span", "orbit-ui-spacer");
    return links;
  }
  addLink(links, label, icon, fn, hidden = false) {
    const b = kitButton(links, label, icon, ["quiet"]);
    b.hidden = hidden;
    b.addEventListener("click", () => { void this.attempt(fn); });
    return b;
  }
  scheduleReload() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.load({ quiet: true }); }, 350);
  }
  watch(pairs) { this.refs = pairs.map(([src, name, fn]) => [src, src?.on?.(name, fn)]).filter(([, r]) => r); }
  load({ quiet = false, coalesce = true } = {}) {
    return this.closed || !this.loader ? Promise.resolve(null) : this.loader.request(({ signal }) => this.read(signal), { quiet, coalesce });
  }
  mountTimeline(content, timeline) {
    const scroll = this.contentEl.scrollTop;
    this.cleanup?.();
    content.replaceChildren();
    this.cleanup = renderTrajectory(content, timeline, { app: this.app, close: () => this.close() });
    this.contentEl.scrollTop = scroll;
  }
  heroHead(icon, title, fn) {
    this.hero.replaceChildren();
    const btn = el(this.hero, "button", "orbit-trajectory-page");
    btn.type = "button";
    setIcon(el(btn, "span", "orbit-review-glyph"), icon);
    el(btn, "span", "orbit-trajectory-page-title", title);
    btn.addEventListener("click", () => { void this.attempt(fn); });
    return el(this.hero, "div", "orbit-ui-meta orbit-trajectory-meta");
  }
  async attempt(action) { this.report("", ""); try { await action(); } catch (err) { this.report(message(err), "error"); } }
  report(text, tone) {
    clearTimeout(this.statusTimer);
    this.status.textContent = text || "";
    this.status.hidden = !text;
    this.status.dataset.tone = tone || "info";
    if (text && tone !== "error") this.statusTimer = setTimeout(() => { this.status.hidden = true; }, 5000);
  }
  onClose() {
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.statusTimer);
    clearTimeout(this.deadlineTimer);
    for (const [src, ref] of this.refs || []) src?.offref?.(ref);
    this.refs = [];
    this.loader?.destroy();
    this.loader = null;
    this.cleanup?.();
    this.cleanup = null;
    this.contentEl.replaceChildren();
  }
}

class TrajectoryModal extends HistoryModalBase {
  constructor(app, path) { super(app, "Review trajectory"); this.path = path; }
  onOpen() {
    const links = this.setupChrome((c, v) => this.draw(c, v));
    this.openPage = this.addLink(links, "Open document", "file-text", () => this.revealPage());
    this.openDecision = this.addLink(links, "Open review decision", "vote", () => (this.row?.decisionId ? openDecisionTarget(this.app, this.row.decisionId) : null), true);
    const ws = this.app.workspace, cache = this.app.metadataCache, sched = () => this.scheduleReload();
    this.watch([
      [ws, "orbit-reviews:changed", p => { if (!p || p === this.path) sched(); }],
      [ws, "orbit-collab:changed", journalWatch(this.app, () => this.journalKey(), sched)],
      [ws, "orbit-moves:changed", () => {
        const path = followPath(identity(this.app), this.path);
        if (path === this.path) sched(); else this.moved(path);
      }],
      [this.app.vault, "rename", (file, old) => this.moved(renamedPath(this.path, file?.path, old))],
      [cache, "changed", f => { if (f?.path === this.path) sched(); }],
    ]);
    void this.load();
  }
  moved(path) {
    if (!path || path === this.path || this.closed) return;
    clearTimeout(this.timer);
    this.path = path;
    this.row = this.drawn = null;
    this.openDecision.hidden = true;
    this.renderHero(null);
    void this.load({ quiet: true, coalesce: false });
  }
  journalKey() {
    const api = identity(this.app);
    try {
      const id = reviewsApi(this.app)?.get(this.path)?.decisionId || "", dec = id ? api?.get("decision", id) : null;
      const comments = journalListing(api, "comment"), roots = reviewRoots(api, comments, this.path);
      return JSON.stringify([id, dec?.heads || null, headsOf(id ? decisionRecords(api, "ballot", id) : []), headsOf(comments.filter(r => roots.has(r.values?.documentId)))]);
    } catch { return ""; }
  }
  async revealPage() {
    const f = this.app.vault.getAbstractFileByPath(this.path);
    if (!f || f.extension !== "md") throw new Error("This page is not available for review.");
    this.close();
    await this.app.workspace.getLeaf(false).openFile(f);
  }
  async read(signal) {
    const reviews = reviewsApi(this.app), path = this.path;
    if (!reviews) throw new Error("Update and enable Orbit Identity first.");
    const row = reviews.get(path);
    let timeline = await reviews.timeline(path);
    if (signal?.aborted) return null;
    const moved = [...moveEvents(identity(this.app), [path]), ...lifecycleEvents(this.app, [path])];
    if (moved.length && Array.isArray(timeline?.events)) timeline = { ...timeline, events: insertEvents(timeline.events, moved) };
    const key = JSON.stringify([path, row, timeline, language()]);
    if (key === this.key && this.value) return this.value;
    this.key = key;
    return (this.value = { path, row, timeline });
  }
  draw(content, value) {
    if (this.closed || value.path !== this.path || value === this.drawn) return;
    this.drawn = value;
    this.row = value.row;
    this.renderHero(value.row, value.timeline);
    this.openDecision.hidden = !value.row?.decisionId;
    this.mountTimeline(content, value.timeline);
  }
  stepped(to) { if (this.row && this.drawn) this.renderHero({ ...this.row, state: to, next: [] }, this.drawn.timeline); return this.load({ quiet: true }); }
  renderHero(row, timeline) {
    const api = identity(this.app);
    const meta = this.heroHead("file-text", row?.title || timeline?.title || titleOf(this.path), () => this.revealPage());
    if (row) { stateChip(meta, row.state); roundChip(meta, row.round); }
    for (const [label, people] of [["Reviewers", row?.reviewers || []], ["Authors", row?.authors || []]]) {
      if (!people.length) continue;
      const g = el(meta, "span", "orbit-review-people");
      el(g, "span", "orbit-review-people-label", t(label));
      for (const l of people) api?.renderPerson?.(g, l);
    }
    if (row?.updated) { el(meta, "time", "", relativeTime(row.updated)).title = exactTime(row.updated); }
    if (row?.next?.length) reviewSteps(this.hero, row, { app: this.app, small: false, report: (tx, tn) => this.report(tx, tn), onDone: to => this.stepped(to) });
  }
}

function inOrder(history) {
  const events = [...(history || [])], byId = new Map(events.map(e => [e.id, e])), depth = new Map(), visiting = new Set();
  const depthOf = ev => {
    if (depth.has(ev.id)) return depth.get(ev.id);
    if (visiting.has(ev.id)) return 0;
    visiting.add(ev.id);
    let val = 0;
    for (const p of ev.parents || []) if (byId.has(p)) val = Math.max(val, depthOf(byId.get(p)) + 1);
    visiting.delete(ev.id);
    depth.set(ev.id, val);
    return val;
  };
  return events.sort((a, b) => depthOf(a) - depthOf(b) || compareIsoTime(a.at, b.at) || String(a.id).localeCompare(String(b.id)));
}

function decisionStatus(decision, state = null, team = null, name = l => `@${l}`) {
  const v = decision?.values || {};
  if (decision?.archived) return { label: t("Archived"), tone: "gray" };
  if (state?.conflicted || Object.keys(decision?.conflicts || {}).length) return { label: t("Conflict"), tone: "red" };
  const phase = state?.phase || (v.status === "open" ? "voting" : v.status);
  if (phase === "draft") return { label: t("Draft"), tone: "gray" };
  if (state?.result?.incomplete) return { label: t(HELD_VOTE_TEXT), tone: "orange" };
  if (phase === "voting") return state?.counting ? { label: t("Counting"), tone: "orange" } : { label: t("Voting"), tone: "accent" };
  if (state?.waiting === "owner" && state.result?.other) return { label: t("Other leads, waiting for the owner"), tone: "orange" };
  if (state?.waiting === "tiebreak") return { label: t("Tied, waiting for {name}", { name: name(team?.tieBreaker || v.owner) }), tone: "orange" };
  return { label: t("Closed"), tone: "green" };
}

async function decisionTimeline(api, id, now = Date.now()) {
  if (typeof api?.get !== "function") throw new Error("Update and enable Orbit Identity first.");
  const notes = [];
  try { if (typeof api.isCold === "function" && api.isCold("decision", id) && typeof api.thaw === "function") await api.thaw({ keys: [`decision/${id}`] }); }
  catch (err) { notes.push(err instanceof Error ? err.message : String(err || "")); }
  const decision = api.get("decision", id);
  if (!decision) throw new Error("Decision unavailable.");
  const heldBallots = heldBallotsFor(api), held = heldBallots(id);
  const ballots = decisionRecords(api, "ballot", id), decisionEvents = inOrder(decision.history);
  let team = null, state = null;
  try { team = typeof api.team === "function" ? api.team() || null : null; } catch {}
  try { state = Array.isArray(decision.values?.options) ? decisionState(decision, ballots, { team, now, heldBallots }) : null; } catch {}
  const choiceIds = def => [...(def.options || []).map(i => i.id), ...(def.allowOther ? ["other"] : [])];
  const sortCounts = (def, get) => choiceIds(def).map(c => ({ label: optionLabel(def, c), count: get(c) })).sort((a, b) => b.count - a.count);
  const resultOf = (def, closing) => {
    if (def.outcome) return { result: "outcome", label: optionLabel(def, def.outcome) };
    if (held || def.mode !== "multiple") return {};
    const end = snapshots.length === decisionEvents.length && state && !state.conflicted ? state
      : voteTally({ ...decision, values: def, conflicts: {}, history: decisionEvents.slice(0, snapshots.length) }, ballots, atOf(closing), { format: teamOf(team).decisionFormat, closing });
    return { result: "counts", counts: sortCounts(def, c => end.tally.counts[c] || 0) };
  };
  const events = [], snapshots = [];
  let values = null;
  for (const ev of decisionEvents) {
    const patch = ev.patch || {}, at = atOf(ev.at), actor = ev.by || ev.actor || "", admin = Boolean(ev.by) || ev.admin === true, first = events.length;
    if (!values) {
      values = { ...patch };
      snapshots.push([at, values]);
      events.push({ type: "created", at, actor, open: patch.status === "open" });
      continue;
    }
    const before = values, prior = f => before[f] ?? FIELD_DEFAULTS[f];
    const changed = f => Object.hasOwn(patch, f) && stable(patch[f]) !== stable(prior(f));
    values = { ...before, ...patch };
    snapshots.push([at, values]);
    const closing = changed("status") && values.status === "closed", recorded = changed("outcome") && values.status === "closed" && Boolean(values.outcome);
    if (changed("status")) {
      if (values.status === "open") events.push({ type: before.status === "closed" ? "reopened" : "started", at, actor });
      else if (closing) events.push({ type: "ended", at, actor, ...resultOf(values, ev.at) });
    } else if (recorded) events.push({ type: "outcome", at, actor, ...resultOf(values, ev.at) });
    if (changed("rationale")) {
      if ((closing || recorded) && values.rationale) events.at(-1).text = shortText(values.rationale, 60);
      else if (!closing && !recorded) events.push({ type: "context", at, actor, text: shortText(values.rationale, 80) || t("Cleared") });
    }
    for (const [type, fields] of FIELD_GROUPS) {
      const changes = fields.filter(changed).map(f => ({ field: f, from: prior(f), to: f === "links" ? values.links || [] : values[f] }));
      if (changes.length) events.push({ type, at, actor, changes });
    }
    if (admin) for (const step of events.slice(first)) step.admin = true;
  }
  const definitionAt = at => {
    let found = snapshots[0]?.[1] || decision.values;
    for (const [w, s] of snapshots) { if (w > at) break; found = s; }
    return found;
  };
  for (const r of ballots) {
    let prev = null;
    for (const ev of inOrder(r.history)) {
      const st = { ...prev, ...ev.patch }, at = atOf(ev.at);
      const same = prev && sameBallotAnswer(prev, st);
      if (!same) {
        const change = st.withdrawn ? "withdrawn" : prev && !prev.withdrawn ? "changed" : "cast", def = definitionAt(at);
        const choices = st.withdrawn ? [] : [...(st.choices || [])];
        events.push({ type: "ballot", at, actor: ev.actor || r.values?.owner || "", change, choices, labels: choices.map(c => optionLabel(def, c)) });
      }
      prev = st;
    }
  }
  const comments = decisionRecords(api, "comment", id), byId = new Map(comments.map(r => [r.id, r]));
  for (const r of comments) {
    if (r.values.deleted) continue;
    let root = r;
    for (let d = 0; root.values.parentId && byId.has(root.values.parentId) && d < 50; d++) root = byId.get(root.values.parentId);
    const first = inOrder(r.history)[0];
    events.push({
      type: "comment", at: atOf(first?.at), actor: r.values.owner || first?.actor || "", id: r.id,
      reply: Boolean(r.values.parentId), text: String(r.values.text || "").replace(/\s+/g, " ").trim().slice(0, 160), resolved: Boolean(root.values.resolved),
    });
  }
  if (decision.archived) events.push({ type: "archived", at: atOf(decision.archived.at), actor: decision.archived.actor || "" });
  const pages = (Array.isArray(decision.values?.links) ? decision.values.links : []).filter(l => l?.kind === "page").map(l => followPath(api, l.target));
  events.push(...moveEvents(api, pages, { since: atOf(decisionEvents[0]?.at), linked: true }));
  if (!held && decision.tiebreak?.choice) {
    const tat = atOf(decision.tiebreak.at);
    events.push({ type: "tiebreak", at: tat, actor: decision.tiebreak.actor || "", choice: decision.tiebreak.choice, label: optionLabel(definitionAt(tat), decision.tiebreak.choice) });
  }
  if (state && !state.conflicted) {
    const cur = decision.values, first = Date.parse(cur.closesAt || ""), step = EXTENSION_DAYS * 86400000;
    for (let i = 0; i < Math.min(state.extensions, MAX_EXTENSIONS) && Number.isFinite(first); i++) {
      const at = first + i * step, until = new Date(at + step).toISOString();
      const reason = voteDeadline(decision, ballots, DECISION_FORMAT, at + VOTE_GRACE_MS, { held }).unanswered || state.unanswered;
      events.push({ type: "extended", computed: true, at, actor: "", until, steps: [{ at, until }], reason });
    }
    if (state.phase === "ended") {
      const res = state.result || {}, end = { type: "deadline", computed: true, at: Date.parse(state.deadline), actor: "", waiting: state.waiting, empty: Boolean(res.empty) };
      if (state.decidedBy === "votes" && res.kind === "multiple") end.counts = sortCounts(cur, c => state.tally?.counts?.[c] || 0);
      else if (state.decidedBy === "votes" && state.outcome) end.label = optionLabel(cur, state.outcome);
      else if (res.tied?.length) Object.assign(end, { tied: true, name: memberName(api, team?.tieBreaker || cur.owner) });
      else if (res.other) end.other = true;
      events.push(end);
    }
  }
  events.sort((a, b) => a.at - b.at);
  for (let i = events.length - 1; i > 0; i--) {
    if (events[i].type === "extended" && events[i - 1].type === "extended" && events[i - 1].reason === events[i].reason) {
      events[i - 1].steps.push(...events[i].steps);
      events[i - 1].until = events[i].until;
      events.splice(i, 1);
    }
  }
  events.forEach((e, i) => { if (e.computed) e.lane = i ? events[i - 1].lane ?? events[i - 1].actor ?? "" : decision.values?.owner || ""; });
  return {
    kind: "decision", id, title: decision.values?.title || "", decision, events, notes, state,
    lanes: [...new Set([decision.values?.owner, ...events.map(e => e.actor)].filter(Boolean))],
    status: decisionStatus(decision, state, team, l => memberName(api, l)),
  };
}

function withPageEvents(app, timeline) {
  const dec = timeline?.decision;
  if (!dec || !documentLifecycle(app)) return timeline;
  const bound = boundDecision(app, dec), page = bound?.path || reviewPage(app, dec);
  const extra = page ? lifecycleEvents(app, [page], { since: atOf(inOrder(dec.history)[0]?.at) }) : [];
  const next = extra.length ? { ...timeline, events: insertEvents(timeline.events, extra) } : timeline;
  if (!bound || dec.archived) return next;
  return {
    ...next,
    lanes: [...new Set([...(next.lanes || []), ...extra.map(e => e.actor).filter(Boolean)])],
    decision: { ...dec, archived: { actor: bound.by, at: bound.at ? new Date(bound.at).toISOString() : "", derived: "document-deleted", path: bound.path } },
    status: { label: t("Document deleted"), tone: "gray" },
  };
}

class DecisionHistoryModal extends HistoryModalBase {
  constructor(app, id, { fromDialog = false } = {}) { super(app, "Change history", "orbit-decision-history-modal"); this.id = id; this.fromDialog = fromDialog; }
  onOpen() {
    const links = this.setupChrome((c, v) => this.draw(c, v));
    this.openSource = this.addLink(links, "Open source", "file-text", () => this.revealSource(), true);
    this.openDecision = this.addLink(links, "Open decision", "vote", () => this.showDecision(), this.fromDialog);
    const ws = this.app.workspace, sched = () => this.scheduleReload();
    this.watch([
      [ws, "orbit-collab:changed", journalWatch(this.app, () => this.journalKey(), sched)],
      [ws, "orbit-language:changed", sched],
      [ws, "orbit-moves:changed", sched],
    ]);
    void this.findSource();
    void this.load();
  }
  journalKey() {
    const api = identity(this.app);
    try {
      const d = api?.get("decision", this.id), team = typeof api?.team === "function" ? api.team() : null;
      return JSON.stringify([
        d?.heads || null, d?.archived || null, d?.tiebreak || null, d?.extension || null, heldBallotsFor(api)(this.id),
        headsOf(decisionRecords(api, "ballot", this.id)), headsOf(decisionRecords(api, "comment", this.id)),
        team?.decisionFormat ?? null, team?.tieBreaker ?? null,
      ]);
    } catch { return ""; }
  }
  decisions() { const api = this.app.plugins?.plugins?.["orbit-decisions"]?.api; return api?.version === 1 ? api : null; }
  async findSource() { try { this.found = (await this.decisions()?.locate?.(this.id)) || null; } catch { this.found = null; } if (!this.closed) this.openSource.hidden = !this.found; }
  async revealSource() {
    const f = this.found && this.app.vault.getAbstractFileByPath(this.found.path);
    if (!f) throw new Error("This decision is not in any note yet.");
    this.close();
    await this.app.workspace.getLeaf(false).openFile(f, this.found.line > 0 ? { eState: { line: this.found.line } } : {});
  }
  async showDecision() {
    this.close();
    if (!this.fromDialog) await openDecisionTarget(this.app, this.id);
  }
  async read(signal) {
    const api = identity(this.app);
    if (!api) throw new Error("Update and enable Orbit Identity first.");
    const now = Date.now(), timeline = withPageEvents(this.app, await decisionTimeline(api, this.id, now));
    if (signal?.aborted || this.closed) return this.value || timeline;
    clearTimeout(this.deadlineTimer);
    const delay = voteWakeDelay(timeline.state, now);
    if (delay !== null) this.deadlineTimer = setTimeout(() => { void this.load({ quiet: true }); }, delay);
    const key = JSON.stringify([timeline.events, timeline.lanes, timeline.notes, timeline.decision.values, timeline.decision.archived || null, timeline.status, timeline.state?.outcome || "", language()]);
    if (key === this.key && this.value) return this.value;
    this.key = key;
    return (this.value = timeline);
  }
  draw(content, timeline) {
    if (this.closed || timeline === this.drawn) return;
    this.drawn = timeline;
    this.renderHero(timeline);
    this.mountTimeline(content, timeline);
  }
  renderHero(timeline) {
    const api = identity(this.app), d = timeline.decision, v = d.values || {};
    const meta = this.heroHead("vote", plain(v.title, 300) || t("Decision"), () => this.showDecision());
    const st = timeline.status || decisionStatus(d);
    toneChip(meta, st.label, st.tone);
    const outcome = timeline.state ? timeline.state.outcome : v.status === "closed" ? v.outcome : "";
    if (outcome) toneChip(meta, t("Outcome: {label}", { label: shortText(optionLabel(v, outcome), 30) }), "green");
    if (v.owner) {
      const g = el(meta, "span", "orbit-review-people");
      el(g, "span", "orbit-review-people-label", t("Owner"));
      api?.renderPerson?.(g, v.owner);
    }
    const last = timeline.events.findLast(e => !e.computed)?.at;
    if (last) el(meta, "time", "", relativeTime(last)).title = exactTime(last);
  }
}

async function openTrajectory(app, path) {
  if (typeof path !== "string" || !path) throw new Error("This page is not available for review.");
  const m = new TrajectoryModal(app, followPath(identity(app), path));
  m.open();
  return m;
}
async function openDecisionHistory(app, id, options = {}) {
  if (typeof id !== "string" || !id) throw new Error("Decision unavailable.");
  const m = new DecisionHistoryModal(app, id, options);
  m.open();
  return m;
}

module.exports = {
  openTrajectory, renderTrajectory, decisionTimeline, openDecisionHistory, decisionStatus, reviewsApi, reviewRows,
  reviewsByDecision, reviewSteps, performStep, stateChip, roundChip, doneText, relativeTime, exactTime,
  REVIEW_STATES, REVIEW_STEPS, VERDICT_STEPS, VERDICT_LABELS, journalRevision, journalListing, decisionRecords,
};
