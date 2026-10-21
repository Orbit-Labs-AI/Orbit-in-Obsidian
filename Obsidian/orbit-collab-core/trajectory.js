"use strict";
// Review UI shared by Board, Decisions and Notify: the review states and steps (labels, tones, buttons), the review row
// of a decision, and the review trajectory, a Git-graph-like history of one reviewed page built from Identity's
// api.reviews.timeline(). Contract (kept stable): openTrajectory(app, path) opens the view and resolves once it is shown;
// renderTrajectory(parent, timeline, options) draws it inline and returns a cleanup function.
// Styles: section "Reviews (shared)" in orbit-identity/styles.css, loaded whenever any Orbit plugin runs. Only obsidian
// and i18n are imported, so any plugin can bundle this module without the comment editor.
const { Modal, setIcon } = require("obsidian");
const { t, language } = require("./i18n");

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

// Highlighter chips: the review state and, from the second round on, the round.
function stateChip(parent, state, className = "") {
  const info = REVIEW_STATES[state];
  const node = el(parent, "span", `orbit-ui-chip orbit-review-state${className ? ` ${className}` : ""}`, t(info?.label || "Unknown"));
  node.dataset.tone = info?.tone || "gray"; node.dataset.state = state || "";
  return node;
}
function roundChip(parent, round, className = "") {
  if (!(round > 1)) return null;
  const node = el(parent, "span", `orbit-ui-chip orbit-review-round${className ? ` ${className}` : ""}`, t("Round {n}", { n: round }));
  node.dataset.tone = "gray";
  return node;
}
function kitButton(parent, label, icon, mods = []) {
  const node = el(parent, "button", ["orbit-ui-btn", ...mods.map(mod => `mod-${mod}`)].join(" "));
  node.type = "button";
  if (icon) setIcon(el(node, "span", "orbit-review-glyph"), icon);
  el(node, "span", "orbit-review-label", t(label));
  return node;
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
function historyOf(timeline) {
  const events = (timeline?.events || []).filter(event => event && typeof event.type === "string");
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
// reopened review) starts the next one. Numbers end at the page's current round when history was cut short.
function roundsOf(events, current = 0) {
  let round = 1;
  const rounds = events.map(event => {
    if (event.type === "state" && event.from && (event.to === "revised" || (event.to === "pending" && event.from === "approved"))) round += 1;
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
// Node shapes around (0, 0): commit dot, Agent ring with a spark, state target, verdict diamond, comment bubble with a
// speech glyph and decision square.
function drawNode(group, event) {
  const mark = svg(group, "g", {}, "orbit-trajectory-mark");
  if (event.type === "commit" && event.assisted) {
    svg(mark, "circle", { r: 7.5 }, "orbit-trajectory-ring");
    svg(mark, "path", { d: "M0 -4.6C.5 -1.4 1.4 -.5 4.6 0C1.4 .5 .5 1.4 0 4.6C-.5 1.4 -1.4 .5 -4.6 0C-1.4 -.5 -.5 -1.4 0 -4.6Z" }, "orbit-trajectory-spark");
  } else if (event.type === "commit") svg(mark, "circle", { r: 5 }, "orbit-trajectory-dot");
  else if (event.type === "state") {
    svg(mark, "circle", { r: 8 }, `orbit-trajectory-state${event.unsynced ? " is-unsynced" : ""}`).dataset.state = event.to || "";
    if (!event.unsynced) svg(mark, "circle", { r: 2.6 }, "orbit-trajectory-core");
  } else if (event.type === "verdict") {
    svg(mark, "rect", { x: -5.5, y: -5.5, width: 11, height: 11, rx: 1.6, transform: "rotate(45)" }, "orbit-trajectory-diamond").dataset.choice = event.choice || "withdrawn";
  } else if (event.type === "comment") {
    svg(mark, "circle", { r: 7 }, "orbit-trajectory-bubble");
    for (const x of [-2.6, 0, 2.6]) svg(mark, "circle", { cx: x, cy: 0, r: 1 }, "orbit-trajectory-speech");
  } else {
    const square = svg(mark, "rect", { x: -5.5, y: -5.5, width: 11, height: 11, rx: 2.2 }, "orbit-trajectory-square");
    square.dataset.step = event.step || ""; square.dataset.outcome = event.outcome || "";
  }
  return mark;
}

function outcomeChip(parent, choice) {
  const node = el(parent, "span", "orbit-ui-chip", t(VERDICT_LABELS[choice] || choice));
  node.dataset.tone = VERDICT_TONES[choice] || "gray";
  return node;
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
  verb(t(event.reply ? "Reply" : "Comment"));
  el(what, "span", "orbit-trajectory-subject", plain(event.text) || "…");
  if (event.resolved) el(what, "span", "orbit-ui-chip", t("Resolved")).dataset.tone = "green";
  const comments = api?.comments;
  return { hint: "Open the comment", icon: "chevron-right", action: event.id && typeof comments?.open === "function" ? async () => { close?.(); await comments.open(event.id); } : null };
}

// Legend glyphs reuse the node shapes in a neutral color.
function legend(parent) {
  const list = el(parent, "div", "orbit-trajectory-legend");
  for (const [label, event] of [["Commit", { type: "commit" }], ["Agent commit", { type: "commit", assisted: true }], ["Status change", { type: "state", to: "pending" }],
    ["Vote", { type: "verdict", choice: "approve" }], ["Comment", { type: "comment" }], ["Decision", { type: "decision", step: "created" }]]) {
    const item = el(list, "span", "orbit-trajectory-legend-item");
    const icon = svg(item, "svg", { width: 18, height: 18, viewBox: "-9 -9 18 18", "aria-hidden": "true" }, "orbit-trajectory-legend-glyph");
    drawNode(svg(icon, "g", {}, "orbit-trajectory-node is-legend"), event);
    el(item, "span", "", t(label));
  }
  return list;
}

// options: { app, close } where close() runs before navigating away (a hosting dialog closes itself first).
function renderTrajectory(parent, timeline, options = {}) {
  const doc = parent.ownerDocument, app = options.app || doc.defaultView?.app, api = identity(app);
  const root = el(parent, "div", "orbit-trajectory"), timers = new Set();
  const notes = (timeline?.notes || []).filter(Boolean);
  if (notes.length) el(root, "div", "orbit-ui-banner orbit-trajectory-notes", notes.map(note => t(note)).join(" ")).dataset.tone = "info";
  const events = historyOf(timeline);
  if (!events.length) {
    el(root, "p", "orbit-ui-empty orbit-trajectory-empty", t("No review history yet. Commits, votes and comments on this page appear here."));
    return () => root.remove();
  }
  const { rounds, total, first } = roundsOf(events, timeline?.review?.round);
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
  legend(heads);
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
    const group = tint(svg(graph, "g", { transform: `translate(${x(laneOf(event))} ${y.get(index)})` }, "orbit-trajectory-node"), laneOf(event));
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
    const who = el(row, "span", "orbit-trajectory-who");
    if (event.unsynced) who.classList.add("is-empty");
    else if (event.actor) { api?.renderPerson?.(who, event.actor); el(who, "span", "orbit-trajectory-name", memberName(api, event.actor)); }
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
      [workspace, workspace?.on?.("orbit-collab:changed", schedule)],
      [cache, cache?.on?.("changed", file => { if (file?.path === this.path) schedule(); })],
    ].filter(([, ref]) => ref);
    void this.load();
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
  const modal = new TrajectoryModal(app, path);
  modal.open();
  return modal;
}

module.exports = { openTrajectory, renderTrajectory, reviewsApi, reviewRows, reviewsByDecision, reviewSteps, performStep, stateChip, roundChip,
  stepLabel, doneText, relativeTime, exactTime, REVIEW_STATES, REVIEW_STEPS, VERDICT_STEPS, VERDICT_LABELS };
