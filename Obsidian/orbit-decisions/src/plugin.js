"use strict";

const { Plugin, Modal, Component, MarkdownView, MarkdownRenderer, MarkdownRenderChild, Notice, EditorSuggest, TFile, Scope, Menu, setIcon } = require("obsidian");
const { t, language, configureI18n } = require("../../orbit-collab-core/i18n");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { frameBatched } = require("../../orbit-collab-core/schedule");
// Admins (Identity 0.0.9) pass the bundle's edit checks; builds of the core before 0.0.9 have no resolver to configure.
const permissions = require("../../orbit-collab-core/permissions");
const { adminAccess, manages } = require("./admin");
const { safePath, archivedPath } = require("../../orbit-collab-core/markdown");
const { place, inStore, followLayout } = require("../../orbit-collab-core/store-layout");
// decisionState: the vote as every device computes it from its records (phase, effective deadline, counts, result).
const { newId, validLogin, parseDecisionBlock, tallyDecision, decisionState, safeNotePath } = require("./core");
// The two-step red delete of the comment threads, so deleting a decision looks and behaves the same.
const { deleteButton } = require("../../orbit-collab-core/discussion");
// Review decisions (the page each one reviews, its state and steps, and its trajectory) and every decision's history.
const { openTrajectory, openDecisionHistory, reviewsByDecision, reviewSteps, stateChip, roundChip, relativeTime, VERDICT_STEPS } = require("../../orbit-collab-core/trajectory");
const { dateField } = require("../../orbit-collab-core/date-picker");
// Live Preview editors for every multi-line field, the shared task picker, and the flash that marks a navigation target.
const { createLiveEditor } = require("../../orbit-collab-core/live-editor");
const { pickTasks, pickDecision, pickNotes, chipList, taskItem, statusChip } = require("../../orbit-collab-core/pickers");
const { flashElement } = require("../../orbit-collab-core/reveal");
// Ending a vote (results.js), lists as options (lists.js), agent inserts (placement.js), the quick vote (quick.js), and
// decision format 2: editing a vote in place and its links (editing.js).
const { voteResult, endPlan, tieBreakerOf, tiebreakReady, outcomeRationale, reviewShape, REPAIRABLE, repairable, repairView, repairPlan, GRACE_MS } = require("./results");
const { parseListSelection, checkVote, listItem } = require("./lists");
const { placeBlock, blockedAt } = require("./placement");
const { QuickVote, openQuickVote, localDate } = require("./quick");
const { DEFINITION, RECHECK, RELATIONS, MAX_LINKS, OPTION_ID, assignOptionIds, definitionChanges, editEffects, historicLabel, outgoingLinks, applyLinkChanges, linkPatch, linksTo } = require("./editing");
// Deleted pages (Orbit Collab 0.1.0): a document-bound decision of a deleted page is archived by derivation (homes.js
// remembers where each block lives; notifications.js holds the rule every plugin shares).
const { DecisionHomes } = require("./homes");
const { boundDecision, documentArchived } = require("../../orbit-collab-core/notifications");

const BALLOT_FIELDS = new Set(["decisionId", "choices", "otherText", "withdrawn"]);
const PRIORITIES = ["none", "low", "medium", "high", "urgent"];
// Pickers list "no priority" first, then the most urgent.
const PRIORITY_ORDER = ["none", "urgent", "high", "medium", "low"];
const PRIORITY_LABELS = { none: "None", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };
const PRIORITY_TONES = { urgent: "red", high: "orange", medium: "yellow", low: "blue" };
const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };
const STATUS_LABELS = { backlog: "Backlog", todo: "To do", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled" };
const PERMISSION_LABELS = { team: "Team", participants: "Participants and editors", owner: "Owner only" };
const PRESETS = {
  yesno: { labels: ["Yes", "No"], ids: ["yes", "no"] },
  abcd: { labels: ["A", "B", "C", "D"], ids: ["a", "b", "c", "d"] },
  custom: { labels: ["First option", "Second option"] },
};

function element(parent, tag, text, className) {
  const node = parent.ownerDocument.createElement(tag);
  if (text !== undefined) node.textContent = String(text);
  if (className) node.className = className;
  parent.appendChild(node);
  return node;
}

function button(parent, text, action, className) {
  const node = element(parent, "button", t(text), className);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

// Kit text button with an optional lucide icon; mods: primary, quiet, danger, small. `setLabel` keeps the icon.
function kitButton(parent, label, action, { icon = "", mods = [] } = {}) {
  const node = element(parent, "button", undefined, ["orbit-ui-btn", ...mods.map(mod => `mod-${mod}`)].join(" "));
  node.type = "button";
  if (icon && typeof setIcon === "function") setIcon(element(node, "span", undefined, "orbit-decisions-glyph"), icon);
  node.labelEl = element(node, "span", t(label), "orbit-decisions-button-label");
  if (action) node.addEventListener("click", action);
  return node;
}

function setLabel(node, text) {
  if (node.labelEl) node.labelEl.textContent = text; else node.textContent = text;
}

function chip(parent, text, tone = "gray", className = "") {
  const node = element(parent, "span", text, `orbit-ui-chip${className ? ` ${className}` : ""}`);
  node.dataset.tone = tone;
  return node;
}

// Kit field: muted label, the control, then optional help.
function field(parent, title, description, tag = "input") {
  const label = element(parent, "label", undefined, "orbit-ui-field orbit-decisions-field");
  element(label, "span", t(title), "orbit-ui-field-label");
  // Obsidian's dropdown class draws the chevron on selects.
  const control = element(label, tag, undefined, tag === "select" ? "dropdown" : undefined);
  if (description) element(label, "span", t(description), "orbit-ui-field-help");
  return control;
}

// One collapsed kit section for rarely needed tools.
function advancedSection(parent, title = "More") {
  const section = element(parent, "details", undefined, "orbit-ui-section orbit-decisions-advanced");
  const summary = element(section, "summary", undefined, "orbit-ui-section-header");
  element(summary, "span", t(title), "orbit-ui-section-title");
  return section;
}

function option(select, value, label) {
  const item = element(select, "option", label);
  item.value = value;
  return item;
}

function checkbox(parent, text, checked = false) {
  const label = element(parent, "label", undefined, "orbit-decisions-check");
  const input = element(label, "input");
  input.type = "checkbox";
  input.checked = checked;
  element(label, "span", t(text));
  return input;
}

// A Live Preview editor (Obsidian's own embedded editor; a text area with a live preview as fallback) that reads and
// writes like the text area it replaced: value, disabled, focus() and contains(). `owner` disposes it.
function liveField(app, owner, parent, options = {}) {
  const editor = createLiveEditor(app, parent, { owner, maxHeight: "320px", minHeight: "4.5em", ...options });
  return { editor, el: editor.el,
    get value() { return editor.getValue(); }, set value(text) { if (editor.getValue() !== String(text ?? "")) editor.setValue(String(text ?? "")); },
    get disabled() { return editor.disabled; }, set disabled(value) { editor.disabled = value; },
    focus() { editor.focus(); }, contains: node => Boolean(node && editor.el.contains(node)) };
}
// A kit field around a control that is not one form element (an editor, a picker): label, the control, help.
function fieldBlock(parent, title, build, description = "") {
  const wrap = element(parent, "div", undefined, "orbit-ui-field orbit-decisions-field");
  element(wrap, "span", t(title), "orbit-ui-field-label");
  const control = build(wrap);
  if (description) element(wrap, "span", t(description), "orbit-ui-field-help");
  return control;
}
// The shared task picker as one removable chip and a quiet Link task / Change button. `choose(id)` saves ("" unlinks).
function taskChooser(app, box, { taskId = "", locked = false, choose, open = null }) {
  box.replaceChildren();
  const api = provider(app), linked = taskId ? api?.get("task", taskId) : null;
  if (taskId) chipList(box, { items: [{ id: taskId, label: linked ? taskItem(linked).title : t("Linked task unavailable"), icon: "list-checks", onOpen: linked && open ? () => open(taskId) : null }],
    disabled: locked, onRemove: () => choose("") });
  if (locked) { if (!taskId) element(box, "span", t("None"), "orbit-decisions-fact"); return; }
  kitButton(box, taskId ? "Change" : "Link task", () => pickTasks(app, { tasks: (api?.list("task") || []).filter(task => !hasConflicts(task)), selected: taskId ? [taskId] : [],
    title: t("Linked task"), onApply: id => choose(id) }), { icon: taskId ? "" : "list-checks", mods: ["quiet", "small"] });
}

let uniqueCounter = 0;
function uniqueId(prefix) {
  uniqueCounter += 1;
  return `${prefix}-${uniqueCounter}`;
}

// Icon-only controls carry the accessible name, which Obsidian also shows as the tooltip. Containers never get
// aria-label, because Obsidian shows aria-label as a hover tooltip.
function iconButton(parent, icon, label, action, className = "") {
  const node = element(parent, "button", undefined, `orbit-ui-icon-btn mod-small orbit-decisions-icon ${className}`.trim());
  node.type = "button";
  node.setAttribute("aria-label", t(label));
  if (typeof setIcon === "function") setIcon(node, icon);
  node.addEventListener("click", (event) => { event?.stopPropagation?.(); action(event); });
  return node;
}

// Inline status replaces Notice toasts: successes fade, errors stay until the next action.
function feedbackLine(parent) {
  const node = element(parent, "p", "", "orbit-decisions-feedback");
  node.setAttribute("role", "status");
  node.hidden = true;
  return node;
}

function report(node, message, kind = "success") {
  if (!node) return;
  clearTimeout(node.orbitTimer);
  node.textContent = message || "";
  node.hidden = !message;
  node.dataset.kind = kind;
  if (!message || kind === "error") return;
  node.orbitTimer = setTimeout(() => { node.textContent = ""; node.hidden = true; }, 6000);
  node.orbitTimer?.unref?.();
}

function priorityOf(values) {
  return PRIORITIES.includes(values?.priority) ? values.priority : "none";
}

function personName(api, login) {
  if (!login) return t("Unknown");
  try { return api?.getMembers?.().find((member) => member.id === login)?.label || login; } catch (_) { return login; }
}

// Avatar plus display name.
function person(parent, api, login) {
  const node = element(parent, "span", undefined, "orbit-decisions-person");
  api?.renderPerson?.(node, login);
  element(node, "span", personName(api, login), "orbit-decisions-person-name");
  return node;
}

// Owner writes go through the plugin's write queue, so two actions on the same device never race.
function queued(plugin, action) { return typeof plugin?.enqueue === "function" ? plugin.enqueue(action) : action(); }

function hasConflicts(record) {
  return Object.keys(record?.conflicts || {}).length > 0;
}

function revision(record) {
  return record ? JSON.stringify([record.heads, record.values, record.conflicts]) : "missing";
}

// Errors carry an English message key; `values` fill its placeholders in the reader's language.
function errorMessage(error) {
  return t(error instanceof Error ? error.message : String(error || "Unknown error"), error?.values || {})
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, t("[record reference]"))
    .replace(/\b[0-9a-f]{64}\b/gi, t("[revision]"))
    .replace(/\b[0-9a-f]{40}\b/gi, t("[revision]"))
    .slice(0, 500);
}

// A refusal with a code for agents (decision.end and the other request operations) and a message key for people.
function coded(code, message, values = {}, extra = {}) { return Object.assign(new Error(message), { code, values, ...extra }); }
// Agents read the English message with its placeholders filled and the code in error.code; the CLI bridge prints it as
// "[code] message".
function agentError(error) {
  if (!(error instanceof Error)) return new Error(String(error || "Unknown error"));
  error.message = error.message.replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(error.values || {}, key) ? String(error.values[key]) : match);
  return error;
}

// Why End voting is refused, as message keys: a short line beside the button, and a sentence for errors.
const END_REASONS = Object.freeze({ empty: "No votes yet", "below-quorum": "Quorum not reached", tie: "Tied: {name} decides" });
const END_ERRORS = Object.freeze({
  conflict: "Resolve the decision's conflicts first.", archived: "This decision is archived. Unarchive it before ending the vote.",
  review: "A review decision ends through its page's review.", "not-owner": "Only the decision owner can end the vote.", "not-open": "Only an open vote can end.",
  empty: "No one has voted yet, so the vote cannot end.", "below-quorum": "Fewer people voted than the quorum, so the vote cannot end.",
  tie: "The vote is tied; {name} breaks the tie.", choose: "The vote is tied. Choose one of the tied options: {options}.", choice: "Choose one of the tied options: {options}.",
  ended: "Voting has ended at its deadline: the votes decide the result, so there is nothing to end.",
  running: "Voting stopped less than two minutes ago, and a vote cast on another device may still arrive. Break the tie from {time}.",
});
function endRefusal(plan, api) {
  return coded(plan.code, END_ERRORS[plan.code] || "The vote cannot end now.", { name: personName(api, plan.decider), options: (plan.tied || []).join(", "), time: plan.readyAt || "" },
    { tied: plan.tied || [], decider: plan.decider || "" });
}

// Decision format 2 (TeamHub D-20261021-2…4): the team's settings from Identity (api.team(), round 4), with no
// tie-breaker and format 1 when that API is missing; `known` tells whether this Identity reads team settings at all.
function teamOf(api) {
  try {
    const team = typeof api?.team === "function" ? api.team() : null;
    return { tieBreaker: typeof team?.tieBreaker === "string" ? team.tieBreaker : "", decisionFormat: team?.decisionFormat === 2 ? 2 : 1, known: Boolean(team) };
  } catch (_) { return { tieBreaker: "", decisionFormat: 1, known: false }; }
}
const EDITING_OFF = "Decision editing is not switched on for this team yet.";
// A vote never asks for more voters than it can have: its eligible voters, or every member (Identity's roster and member
// cards) when everyone may vote. Without a known roster no limit applies.
const QUORUM_LIMIT = "The quorum ({quorum}) is more than the {count} people who can vote.";
function voterCount(api, eligible) {
  if (Array.isArray(eligible) && eligible.length) return new Set(eligible).size;
  try { return (api?.getMembers?.() || []).length; } catch (_) { return 0; }
}
function checkQuorum(api, quorum, eligible) {
  const count = voterCount(api, eligible);
  if (count && Number(quorum) > count) throw coded("invalid", QUORUM_LIMIT, { quorum, count });
}
// Why the current definition no longer counts a ballot (tallyDecision's void reasons).
const VOID_REASONS = Object.freeze({ "option-removed": "the option was removed", "other-disabled": "Other is no longer allowed", mode: "the vote is now single choice",
  eligibility: "not an eligible voter anymore", deadline: "cast after the deadline" });
// What saving an edit does to the ballots already cast, by void reason ({names}: the voters).
const VOID_EFFECTS = Object.freeze({
  "option-removed": "{names} voted for an option you removed: their votes become void, and they are asked to vote again.",
  "other-disabled": "{names} chose Other: without Other their votes become void.",
  mode: "{names} chose several options: in a single-choice vote their votes become void.",
  eligibility: "{names} can no longer vote: their votes become void.",
  deadline: "{names} voted after the new deadline: their votes become void.",
});
// A link's label seen from this decision, and a decision link seen from the decision that it points to.
const LINK_LABELS = Object.freeze({ task: "Task", page: "Page", supersedes: "Supersedes", follows: "Follows", related: "Related" });
const REVERSE_LABELS = Object.freeze({ supersedes: "Superseded by", follows: "Follow-up", related: "Related" });
const LINK_TONES = Object.freeze({ task: "blue", page: "gray", supersedes: "orange", follows: "purple", related: "cyan" });
const PICK_TITLES = Object.freeze({ supersedes: "Choose the decision this one supersedes", follows: "Choose the decision this one follows", related: "Choose a related decision" });
// The fields a conflict between the owner's devices can leave (results.js REPAIRABLE), as Resolve conflicts names them.
const REPAIR_LABELS = Object.freeze({ status: "Status", outcome: "Outcome", closesAt: "Deadline" });
// People as one short list: "Alice, Bob and 2 more".
function namesOf(api, logins, limit = 3) {
  const names = logins.slice(0, limit).map(login => personName(api, login)).join(t(", "));
  return logins.length > limit ? t("{names} and {count} more", { names, count: logins.length - limit }) : names;
}
// A translated sentence with `node` (a link, a name) where {key} stands, since word order differs by language.
function sentence(parent, template, key, node, values = {}) {
  const [before, after = ""] = t(template, { ...values, [key]: "\u0000" }).split("\u0000");
  if (before) element(parent, "span", before);
  parent.appendChild(node);
  if (after) element(parent, "span", after);
}
const safeList = (api, kind) => { try { return api?.list(kind) || []; } catch (_) { return []; } };

const pad = number => String(number).padStart(2, "0");
// A deadline from a date (YYYY-MM-DD) and an optional time (HH:MM, else the end of that day), local time, as ISO UTC. An
// earlier datetime-local value ("YYYY-MM-DDTHH:MM") still works.
function deadlineIso(date, time = "") {
  const value = String(date || "").trim();
  if (!value) return "";
  const local = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?$/.exec(value), clock = /^(\d\d):(\d\d)$/.exec(String(time || "")) || [null, local?.[4] || "23", local?.[5] || "59"];
  const parsed = local ? new Date(Number(local[1]), Number(local[2]) - 1, Number(local[3]), Number(clock[1]), Number(clock[2])) : new Date(NaN);
  if (!Number.isFinite(parsed.getTime())) throw new Error("Choose a valid deadline.");
  return parsed.toISOString();
}
function localTime(iso) {
  const date = new Date(iso || "");
  return Number.isFinite(date.getTime()) ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : "";
}

function notifyError(error) {
  new Notice(t("Orbit Decisions: {message}", { message: errorMessage(error) }));
}

function dateLabel(value, withTime = true) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value || "");
  const year = date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  try { return date.toLocaleString(language() === "en" ? "en-US" : "zh-CN", { month: "short", day: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}), ...year }); }
  catch (_) { return date.toLocaleString(); }
}

// The vote as every device computes it from the records it has (core decisionState, with the team's decision format and
// tie-breaker): its phase (draft, voting, ended at its effective deadline, or closed by its owner), effective deadline,
// counts and result. Nothing is ever written when a deadline passes. null without a record or a working core.
function voteState(api, record, now = Date.now()) {
  if (!record) return null;
  try { return decisionState(record, safeList(api, "ballot"), { team: teamOf(api), now }); } catch (_) { return null; }
}
// Draft / Voting / Closed (草稿 / 投票中 / 已结束) from the computed state: a vote past its effective deadline is closed like
// one its owner ended.
function stateLabel(state, { stale = false } = {}) {
  if (stale || !state) return { state: "unavailable", label: "Unavailable", tone: "gray" };
  if (state.conflicted) return { state: "unavailable", label: "Conflict", tone: "red" };
  if (state.phase === "draft") return { state: "draft", label: "Draft", tone: "gray" };
  if (state.phase === "voting") return { state: "open", label: "Voting", tone: "accent" };
  return { state: "closed", label: "Closed", tone: "green" };
}
// What a vote still waits for, as a second chip, or null: a tie for the tie-breaker ("Tied, waiting for {name}"), an
// ended vote nobody or too few answered (decision format 1, which never moves a deadline), and under decision format 2
// a deadline that moved because nobody or too few voted ("No votes by the deadline, extended to {date}").
function stateNote(state, api, decision) {
  if (!state || state.conflicted) return null;
  if (state.phase === "ended" && state.waiting === "tiebreak") return { text: t("Tied, waiting for {name}", { name: personName(api, tieBreakerOf(api) || decision?.values?.owner) }), tone: "orange" };
  if (state.phase === "ended" && state.waiting === "owner") return { text: t(state.result?.empty ? "No votes by the deadline" : "Too few voters by the deadline"), tone: "orange" };
  if (state.phase === "voting" && state.extensions > 0) {
    return { text: t(state.unanswered === "quorum" ? "Too few voters by the deadline, extended to {date}" : "No votes by the deadline, extended to {date}", { date: dateLabel(state.deadline) }), tone: "orange" };
  }
  return null;
}
// The decision's values as the vote's state reads them: a vote that ended at its deadline shows like a closed one, with
// the outcome its votes (or a tie-break) give; the stored values stay the record's.
function shownValues(values, state) {
  if (!state || state.conflicted || state.phase === "draft" || state.phase === "voting") return values;
  return { ...values, status: "closed", outcome: state.outcome || "" };
}

// Identity keeps deletion receipts; a purged decision reads "deleted" rather than "not found".
function purgedDecision(app, id) {
  try { return Boolean(app.plugins?.plugins?.["orbit-identity"]?.journal?.purged?.has?.(`decision/${id}`)); } catch (_) { return false; }
}

// A settled decision waiting in a history pack (Identity's storage tiers); it is not listed until loaded.
function coldDecision(api, id) {
  try { return typeof api?.isCold === "function" && api.isCold("decision", id) === true; } catch (_) { return false; }
}
// How many settled decisions wait in history packs, not loaded in this session (0 without storage tiers).
function olderDecisions(api) {
  try { return typeof api?.coldTopics === "function" && typeof api.thaw === "function" ? Number(api.coldTopics({ kind: "decision" })?.count) || 0 : 0; } catch (_) { return 0; }
}

function optionLabel(values, id) {
  return id === "other" ? t("Other") : values?.options?.find(item => item.id === id)?.label || t("Unavailable option");
}
// A closed vote's counts, most votes first (ties keep the option order): the result of a multiple-choice vote.
function resultCounts(values, tally) {
  const ids = [...(values?.options || []).map(item => item.id), ...(values?.allowOther ? ["other"] : [])];
  return ids.map((id, index) => ({ id, index, label: optionLabel(values, id), count: tally?.counts?.[id] || 0 })).sort((a, b) => b.count - a.count || a.index - b.index);
}
// One line for a multiple-choice result: "A 3 · B 2 · C 0" (the first `limit` options).
function countsLine(values, tally, limit = 3) {
  const counts = resultCounts(values, tally);
  return counts.slice(0, limit).map(item => `${plainLabel(item.label, 24)} ${item.count}`).join(" · ") + (counts.length > limit ? " …" : "");
}
function plainLabel(text, limit = 40) {
  const value = String(text || "").replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2").replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_~`>#$]/g, "").replace(/\s+/g, " ").trim();
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

// The ballots and discussion comments that a purge removes together with the decision.
function cascadeCounts(api, id) {
  try {
    const ballots = api.list("ballot").filter(ballot => ballot.values.decisionId === id || ballot.id.startsWith(`${id}--`)).length;
    const comments = api.list("comment"), ids = new Set(comments.filter(comment => comment.values.decisionId === id).map(comment => comment.id));
    for (let grew = true; grew;) {
      grew = false;
      for (const comment of comments) if (!ids.has(comment.id) && ids.has(comment.values.parentId)) { ids.add(comment.id); grew = true; }
    }
    return { ballots, comments: ids.size };
  } catch (_) { return { ballots: 0, comments: 0 }; }
}

// The armed delete text: what leaves every view with the decision, and that the deletion can be undone.
function armedText({ ballots, comments }) {
  const parts = [
    ballots ? t(ballots === 1 ? "1 ballot" : "{count} ballots", { count: ballots }) : "",
    comments ? t(comments === 1 ? "1 comment" : "{count} comments", { count: comments }) : "",
  ].filter(Boolean);
  return parts.length ? t("Click again to remove this decision with its {items} from every view. You can restore it.", { items: parts.join(t(" and ")) })
    : t("Click again to remove this decision from every view. You can restore it.");
}

// "Archived · Alice 3 days ago": who archived the decision and when. A decision archived because its page was deleted
// says so, with who deleted the page and when ("Document deleted · Alice 3 days ago").
function archivedText(api, archived) {
  if (archived?.derived === "document-deleted") {
    const time = relativeTime(Date.parse(archived.at || ""));
    return archived.actor ? t("Document deleted · {name} {time}", { name: personName(api, archived.actor), time }) : t("Document deleted · {time}", { time });
  }
  return t("Archived · {name} {time}", { name: personName(api, archived?.actor), time: relativeTime(Date.parse(archived?.at || "")) });
}
// The decision as views read it: archived by derivation while it is the document-bound decision of a deleted page.
function effective(app, record) {
  if (!record || record.archived) return record;
  return documentArchived(record, boundDecision(app, record));
}
const pageDeleted = (app, record) => Boolean(record && !record.archived && boundDecision(app, record));
// Agent requests: `documentDeleted: {path, at, by}` (at as an ISO time) on a document-bound decision of a deleted page.
function deletedPage(app, record) {
  const bound = record && !record.archived ? boundDecision(app, record) : null;
  return bound ? { documentDeleted: { path: bound.path, at: bound.at ? new Date(bound.at).toISOString() : "", by: bound.by } } : {};
}

// Render display-only Markdown; raw HTML is text, never injected into the DOM.
// Each target owns a child Component so embeds/processors unload with its view.
function clearMarkdown(owner, parent) {
  for (const [target, entry] of owner.markdownViews || []) {
    if (target === parent || parent.contains(target)) {
      owner.removeChild(entry.component);
      owner.markdownViews.delete(target);
    }
  }
}

function renderMarkdown(owner, parent, text, app, sourcePath = "") {
  const source = String(text || "");
  owner.markdownViews ||= new Map();
  const previous = owner.markdownViews.get(parent);
  if (previous?.source === source && previous.sourcePath === sourcePath) return;
  clearMarkdown(owner, parent);
  parent.replaceChildren();
  const component = new Component();
  owner.addChild(component);
  const entry = { component, source, sourcePath };
  owner.markdownViews.set(parent, entry);
  const target = element(parent, "div", undefined, "orbit-decisions-markdown");
  const fail = () => {
    if (owner.markdownViews.get(parent) === entry) target.textContent = source;
  };
  try {
    const escaped = source.replace(/</g, "&lt;");
    Promise.resolve(MarkdownRenderer.render(app, escaped, target, sourcePath, component)).catch(fail);
  } catch (_) { fail(); }
}

function provider(app) {
  const api = app.plugins?.plugins?.["orbit-identity"]?.api;
  return api?.version === 1 && api.workspace?.version === 1 && ["getActor", "refresh", "list", "get", "mutate", "errors"]
    .every((name) => typeof api[name] === "function") ? api : null;
}

// Where a page that a decision links lives now: Identity's moves follow renames and moves (Git and this session); the
// stored path while it exists or when nothing is known.
function followPage(api, path) {
  let next = null;
  try { next = typeof api?.moves?.resolve === "function" ? api.moves.resolve(path) : null; } catch { next = null; }
  return typeof next === "string" && next && safeNotePath(next) ? next : path;
}
// The decision's values with its page links at their current paths (duplicates folded).
function followedLinks(api, values) {
  if (!Array.isArray(values?.links) || !values.links.some(link => link?.kind === "page")) return values;
  const seen = new Set(), links = [];
  for (const link of values.links) {
    const next = link?.kind === "page" ? { ...link, target: followPage(api, link.target) } : link, key = `${next?.kind}\0${next?.target}`;
    if (!seen.has(key)) { seen.add(key); links.push(next); }
  }
  return { ...values, links };
}
// An owner edit also stores the current paths of linked pages that moved (decision format 2, which writes links).
function withMovedLinks(api, values, patch) {
  if (patch.links || teamOf(api).decisionFormat < 2) return patch;
  const followed = followedLinks(api, values);
  return followed === values || JSON.stringify(followed.links) === JSON.stringify(values.links) ? patch : { ...patch, links: followed.links };
}

function boardProvider(app) {
  const api = app.plugins?.plugins?.["orbit-board"]?.api;
  return api?.version === 1 && typeof api.openTask === "function" ? api : null;
}

// Orbit Comments renders every decision thread. Reacquire its API for each render: null while it is disabled, outdated or unloading.
const COMMENTS_MISSING = "Enable Orbit Comments to read and write comments.";
const retiredComments = new WeakSet();
function commentsApi(app) {
  const api = app.plugins?.plugins?.["orbit-comments"]?.api;
  return api?.version === 1 && typeof api.renderDiscussion === "function" && !retiredComments.has(api) ? api : null;
}
// An unloading instance may still expose its API while it disposes the threads it rendered; never render through it again.
function retireComments(app) {
  const api = app.plugins?.plugins?.["orbit-comments"]?.api;
  if (api && typeof api === "object") retiredComments.add(api);
}

function requireIdentity(app, expectedActor) {
  const api = provider(app);
  if (!api) throw new Error("Enable Orbit Identity with API v1, then refresh this decision.");
  const actor = api.getActor();
  if (!actor) throw new Error("Refresh your Git identity in Orbit Identity before writing.");
  if (expectedActor && actor !== expectedActor) {
    throw new Error("Your identity changed. Review the form under the current identity before saving.");
  }
  if (api.errors().length) {
    throw new Error("The identity journal has diagnostics. Repair its original event files and refresh Orbit Identity before writing.");
  }
  return api;
}

async function freshIdentity(app, actor) {
  const api = requireIdentity(app, actor);
  await api.refresh();
  if (requireIdentity(app, actor) !== api) {
    throw new Error("Orbit Identity reloaded during this action. Review and try again.");
  }
  return api;
}

function blockId(source) {
  const parsed = parseDecisionBlock(source);
  // Accept either the parsed reference object or its id from the core parser.
  const id = typeof parsed === "string" ? parsed : parsed?.id;
  if (typeof id !== "string") throw new Error("Expected an orbit-decision JSON object containing only a UUID id.");
  return id;
}

function referenceId(source) {
  const text = String(source || "").trim();
  const fence = /^```orbit-decision\s*\r?\n([\s\S]*?)\r?\n```$/.exec(text);
  return blockId(fence ? fence[1] : text.startsWith("{") ? text : JSON.stringify({ id: text }));
}

function decisionBlock(id) {
  return `\`\`\`orbit-decision\n${JSON.stringify({ id })}\n\`\`\``;
}

const REFERENCE_HEADING = "# Decision proposal";
// A reference note may go to the trash only while it holds nothing but its properties, the generated heading and the block.
function generatedReference(text, id) {
  const body = String(text || "").replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---(?:\n|$)/, "").trim();
  return body.replace(/\s+/g, " ") === `${REFERENCE_HEADING}\n\n${decisionBlock(id)}`.replace(/\s+/g, " ");
}

function tasksFor(api) {
  const tasks = (api?.list("task") || []).filter(task => !hasConflicts(task))
    .map(task => ({ id: task.id, title: task.values.title || t("Untitled task"),
      context: task.source && !task.source.managed ? `${task.source.path}:${task.source.line + 1}`
        : [task.values.project, task.values.cycle, task.values.assignee ? `@${task.values.assignee}` : ""].filter(Boolean).join(" / ") }))
    .sort((left, right) => left.title.localeCompare(right.title) || left.id.localeCompare(right.id));
  const titles = new Map();
  for (const task of tasks) titles.set(task.title, (titles.get(task.title) || 0) + 1);
  const labels = tasks.map(task => titles.get(task.title) > 1 && task.context ? `${task.title} — ${task.context}` : task.title);
  const totals = new Map(), seen = new Map();
  for (const label of labels) totals.set(label, (totals.get(label) || 0) + 1);
  return tasks.map((task, index) => {
    const label = labels[index];
    let number = (seen.get(label) || 0) + 1;
    while (totals.has(`${label} (${number})`)) number++;
    seen.set(label, number);
    return { id: task.id, title: totals.get(label) > 1 ? `${label} (${number})` : label };
  });
}

function fillTasks(select, tasks, selected) {
  const key = JSON.stringify([tasks, selected, language()]);
  if (select.dataset.tasks === key) return;
  select.dataset.tasks = key;
  select.replaceChildren();
  option(select, "", t("No linked task"));
  for (const task of tasks) option(select, task.id, task.title);
  if (selected && !tasks.some((task) => task.id === selected)) {
    option(select, selected, t("Linked task unavailable"));
  }
  select.value = selected;
}

function checkTask(api, id) {
  if (!id) return;
  const task = api.get("task", id);
  if (!task || hasConflicts(task)) throw new Error("Choose an existing, conflict-free task, or remove the task link.");
}

// A decision block inside an archived note (Archive segment or Obsidian's Excluded files) stays inert: one muted card with
// the question as plain text, no ballot, owner actions or discussion. The live decision itself is unchanged.
function renderArchivedBlock(container, decision) {
  const root = element(container, "section", undefined, "orbit-ui-card is-muted orbit-decisions-card");
  root.dataset.state = "archived";
  const header = element(root, "div", undefined, "orbit-ui-card-header");
  chip(header, t("Archived"), "gray", "orbit-decisions-status").dataset.state = "archived";
  const heading = element(header, "div", undefined, "orbit-ui-card-heading");
  element(heading, "div", decision?.values.title || t("Decision"), "orbit-ui-card-title orbit-decisions-question");
  element(heading, "div", t("This note is archived. Its decision block is read-only here: no voting, owner actions or comments."), "orbit-ui-meta");
  return root;
}

function showConflicts(container, record, api = null) {
  container.replaceChildren();
  if (!hasConflicts(record)) return;
  const details = element(container, "details", undefined, "orbit-decisions-conflicts");
  element(details, "summary", t("Conflicting values · excluded from the tally"));
  for (const [name, variants] of Object.entries(record.conflicts)) {
    element(details, "h5", t({ title: "Question", options: "Options", mode: "Voting mode", allowOther: "Allow Other", eligible: "Eligible voters", quorum: "Quorum", closesAt: "Deadline", status: "Status", outcome: "Outcome", rationale: "Outcome rationale", owner: "Owner", decisionId: "Decision reference", taskId: "Task reference", choices: "Choices", otherText: "Other response", withdrawn: "Withdrawn", priority: "Priority", permission: "Permission", editors: "Editors" }[name] || name));
    for (const variant of variants) {
      const row = element(details, "div", undefined, "orbit-decisions-conflict-value");
      element(row, "span", `@${personName(api, variant.actor)} · ${variant.at}`, "orbit-ui-field-help");
      element(row, "pre", ["decisionId", "taskId"].includes(name) ? t("Reference differs; review the original record.") : typeof variant.value === "string" ? variant.value : JSON.stringify(variant.value));
    }
  }
}

// The decision view used by the dialog: hero, a main column (outcome, context, ballot, results, discussion, More) and a
// properties panel, with owner actions in a sticky footer. Note blocks use the compact DecisionCardChild instead.
class DecisionRenderChild extends MarkdownRenderChild {
  // `dialog` marks the instance a decision dialog hosts; `close` closes that dialog (after deletion, or to open the note).
  constructor(containerEl, plugin, id, sourcePath = "", { dialog = false, close = null } = {}) {
    super(containerEl);
    this.plugin = plugin;
    this.id = id;
    this.sourcePath = sourcePath;
    this.dialog = dialog;
    this.closeDialog = close;
    this.drafts = new Map();
    this.discussionDrafts = new Map();
    this.busy = false;
    this.alive = false;
    // The owner's tie-break choice (End voting on a tie the owner breaks) and the inline context editor.
    this.choosing = false;
    this.editingContext = false;
    // Decision format 2: the owner's edit of the definition (null when not editing).
    this.editing = null;
  }

  onload() {
    this.alive = true;
    this.plugin.renderers.add(this);
    this.register(() => {
      this.alive = false;
      this.plugin.renderers.delete(this);
      clearTimeout(this.deadlineTimer);
      this.releaseKeys();
      this.closeDiscussion();
      clearMarkdown(this, this.root);
      this.root?.remove();
    });
    this.buildShell();
    // One change fires several of these events: the card redraws once per animation frame for all of them (0.1.0).
    const soon = this.refreshSoon = frameBatched(() => this.refresh(), () => this.root?.ownerDocument?.defaultView);
    this.register(() => soon.cancel());
    for (const event of ["orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-language:changed", "orbit-reviews:changed", "orbit-identity:lifecycle", "layout-change"]) {
      this.registerEvent(this.plugin.app.workspace.on(event, soon));
    }
    // A review decision shows its page's state, which changes with the page's front matter.
    const cache = this.plugin.app.metadataCache;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", file => { if (this.review && file?.path === this.review.path) this.refresh(); }));
    this.refresh();
    // The document button appears once the decision's note is known.
    void Promise.resolve(this.plugin.locate?.(this.id)).then(found => {
      this.documentPath = found || null;
      if (this.alive && this.documentButton) this.documentButton.hidden = !found;
    }).catch(() => {});
  }

  buildShell() {
    this.shellLanguage = language();
    this.titleId ||= uniqueId("orbit-decision-title");
    const root = this.root = element(this.containerEl, "section", undefined, "orbit-decisions-view");
    // Named by the visible question; a container aria-label would become a hover tooltip.
    root.setAttribute("aria-labelledby", this.titleId);
    const hero = element(root, "header", undefined, "orbit-ui-modal-hero orbit-decisions-hero");
    this.titleEl = element(hero, "div", t("Loading decision"), "orbit-decisions-question");
    this.titleEl.id = this.titleId;
    this.titleEl.setAttribute("role", "heading");
    this.titleEl.setAttribute("aria-level", "2");
    // Decision format 2: while its owner edits the vote, the question is this field.
    this.titleInput = element(hero, "input", undefined, "orbit-decisions-title-input orbit-decisions-edit-title");
    this.titleInput.type = "text";
    this.titleInput.setAttribute("aria-label", t("Question"));
    this.titleInput.placeholder = t("What needs to be decided?");
    this.titleInput.hidden = true;
    this.titleInput.addEventListener("input", () => this.renderEditEffects());
    const chips = element(hero, "div", undefined, "orbit-decisions-chips");
    this.statusEl = chip(chips, "", "gray", "orbit-decisions-status");
    this.archivedChip = chip(chips, t("Archived"), "gray", "orbit-decisions-archived-chip");
    this.reviewChip = chip(chips, t("Page review"), "cyan", "orbit-decisions-review-chip");
    // What the vote still waits for: a tie-break, or (decision format 2) the deadline it moved to.
    this.noteChip = chip(chips, "", "orange", "orbit-decisions-state-note");
    this.deadlineEl = chip(chips, "", "gray", "orbit-decisions-deadline");
    this.priorityEl = chip(chips, "", "gray", "orbit-decisions-priority");
    this.noteChip.hidden = this.deadlineEl.hidden = this.priorityEl.hidden = this.archivedChip.hidden = this.reviewChip.hidden = true;
    const line = element(hero, "div", undefined, "orbit-decisions-hero-line");
    this.metaEl = element(line, "div", undefined, "orbit-ui-meta orbit-decisions-meta");
    // The decision's Git-style history. A review decision's history is its page's trajectory, in the review section.
    this.historyButton = kitButton(line, "Change history", () => this.plugin.guard(async () => this.plugin.track?.(await openDecisionHistory(this.plugin.app, this.id, { fromDialog: this.dialog })), this.ownerStatus),
      { icon: "git-graph", mods: ["quiet", "small"] });
    // Archived: one muted line naming who archived it and when; the dialog below is read-only.
    this.archivedEl = element(root, "div", "", "orbit-ui-banner orbit-decisions-archived-banner");
    this.archivedEl.setAttribute("role", "status"); this.archivedEl.hidden = true;
    this.bannerEl = element(root, "div", "", "orbit-ui-banner orbit-decisions-banner");
    this.bannerEl.dataset.tone = "warning";
    this.bannerEl.setAttribute("role", "status");
    // A decision that another one supersedes says so at the top, with a link to the newer one (decision format 2).
    this.supersededEl = element(root, "div", undefined, "orbit-ui-banner orbit-decisions-superseded");
    this.supersededEl.dataset.tone = "info";
    this.supersededEl.hidden = true;
    const layout = element(root, "div", undefined, "orbit-decisions-layout");
    this.content = element(layout, "div", undefined, "orbit-decisions-main");
    this.sideEl = element(layout, "aside", undefined, "orbit-decisions-side");
    // Two of the owner's devices changed the vote's status, result or deadline at once: its owner picks what stays, or
    // recomputes it from the votes, before anything else can change.
    this.repairEl = element(this.content, "section", undefined, "orbit-decisions-owner orbit-decisions-repair");
    this.repairEl.hidden = true;
    // A review decision: the reviewed page with its state, the steps its options do not cover, and its trajectory.
    this.reviewEl = element(this.content, "section", undefined, "orbit-decisions-review");
    this.reviewEl.hidden = true;
    this.reviewBody = element(this.reviewEl, "div", undefined, "orbit-decisions-review-body");
    this.reviewStatus = feedbackLine(this.reviewEl);
    // The owner's edit of the vote (decision format 2): options, rules and what saving does; it replaces the other
    // sections while open.
    this.editEl = element(this.content, "section", undefined, "orbit-decisions-edit");
    this.editEl.hidden = true;
    this.outcomeEl = element(this.content, "div", undefined, "orbit-decisions-outcome");
    this.buildContext();
    this.ballotEl = element(this.content, "section", undefined, "orbit-decisions-ballot");
    this.tallyEl = element(this.content, "div", undefined, "orbit-decisions-tally");
    // Ballots after an edit: cast before it (still counted; their voters check again) or void, with the reason.
    this.votesEl = element(this.content, "section", undefined, "orbit-decisions-votes");
    this.votesEl.hidden = true;
    this.otherResults = element(this.content, "section", undefined, "orbit-decisions-other-results");
    // The owner's tie-break: a small choice among the tied options, shown when End voting meets a tie the owner breaks.
    this.ownerEl = element(this.content, "section", undefined, "orbit-decisions-owner");
    this.ownerEl.hidden = true;
    // The team's tie-breaker for another member's vote (decision format 2): the tied options, or the choice recorded.
    this.tieBreakEl = element(this.content, "section", undefined, "orbit-decisions-owner orbit-decisions-tiebreak");
    this.tieBreakEl.hidden = true;
    // Reopening a vote whose deadline passed (decision format 2): the new deadline, since ballots count only until then.
    this.reopenEl = element(this.content, "section", undefined, "orbit-decisions-owner orbit-decisions-reopen");
    this.reopenEl.hidden = true;
    this.ownerStatus = feedbackLine(this.content);
    // An admin on another member's decision reads, quietly, whose decision their changes go to.
    this.adminHint = element(this.sideEl, "p", "", "orbit-decisions-admin-hint");
    this.adminHint.hidden = true;
    // Links to tasks, pages and other decisions, and the decisions that link here (decision format 2).
    this.linksEl = element(this.content, "section", undefined, "orbit-decisions-links");
    this.linksEl.hidden = true;
    this.linksBody = element(this.linksEl, "div");
    this.linksStatus = feedbackLine(this.linksEl);
    const thread = element(this.content, "section", undefined, "orbit-decisions-thread");
    const head = element(thread, "div", undefined, "orbit-decisions-section-header");
    element(head, "h3", t("Discussion"), "orbit-ui-modal-section-title");
    this.headerActions = element(head, "div", undefined, "orbit-decisions-section-actions");
    // The thread and composer open inline in the decision view; never a floating or modal card.
    this.discussionEl = element(thread, "div", undefined, "orbit-decisions-discussion");
    this.advanced = advancedSection(this.content);
    const tools = element(this.advanced, "div", undefined, "orbit-decisions-toolbar");
    this.referenceButton = kitButton(tools, "Copy reference", () => this.plugin.guard(async () => {
      await this.plugin.copy(decisionBlock(this.id));
      report(this.toolStatus, t("Copied decision reference."));
    }, this.toolStatus), { icon: "copy", mods: ["small"] });
    this.referenceButton.title = t("Copy the Markdown decision reference");
    this.refreshButton = kitButton(tools, "Refresh", () => this.plugin.guard(async () => {
      const api = provider(this.plugin.app);
      if (!api) throw new Error("Enable Orbit Identity with API v1, then refresh again.");
      try { await api.refresh(); } finally { this.refresh(); }
    }, this.toolStatus), { icon: "refresh-cw", mods: ["small"] });
    this.taskButton = kitButton(tools, "Open linked task", () => this.plugin.guard(async () => {
      const taskId = provider(this.plugin.app)?.get("decision", this.id)?.values.taskId;
      if (!taskId) throw new Error("This decision has no available task link. Refresh its journal first.");
      const api = boardProvider(this.plugin.app);
      if (!api) throw new Error("Enable Orbit Board with API v1 to open the linked task.");
      await api.openTask(taskId);
    }, this.toolStatus), { icon: "list-checks", mods: ["small"] });
    this.toolStatus = feedbackLine(this.advanced);
    this.definitionConflicts = element(this.advanced, "div");
    this.ballotDetails = element(this.advanced, "div");
    this.factsEl = element(this.sideEl, "dl", undefined, "orbit-ui-props orbit-decisions-facts");
    // Before decision format 2 the owner reads once, quietly, that editing the vote comes with it.
    this.editHint = element(this.sideEl, "p", "", "orbit-decisions-edit-hint");
    this.editHint.hidden = true;
    this.buildFooter(root);
    this.mountDiscussion(true);
  }

  // Context (the decision's rationale field): background for voters as Markdown. Its owner edits it in place; rationale
  // is not a definition field, so this works with every installed build. A draft survives refreshes.
  buildContext() {
    this.contextEl = element(this.content, "section", undefined, "orbit-decisions-context");
    const head = element(this.contextEl, "div", undefined, "orbit-decisions-section-header");
    element(head, "h3", t("Context"), "orbit-ui-modal-section-title");
    this.contextButton = kitButton(head, "Edit context", () => this.editContext(true), { icon: "pencil", mods: ["quiet", "small"] });
    this.contextBody = element(this.contextEl, "div", undefined, "orbit-ui-markdown orbit-decisions-context-body");
    this.contextEditor = element(this.contextEl, "div", undefined, "orbit-decisions-context-editor");
    this.contextEditor.hidden = true;
    // Live Preview while typing: Mod+Enter saves, Escape cancels (a link or @ suggestion takes Escape first).
    if (this.contextOwner) this.removeChild(this.contextOwner);
    this.contextOwner = this.addChild(new Component());
    this.rationaleInput = liveField(this.plugin.app, this.contextOwner, this.contextEditor, { className: "orbit-decisions-context-input", sourcePath: () => this.sourcePath,
      placeholder: t("Why this decision, and what each option means"), minHeight: "6em",
      onChange: text => {
        if (!this.ownerDraft) return;
        this.ownerDraft.rationale = text;
        this.ownerDraft.dirty = true;
        this.updateOwnerDraftLabel();
      },
      onSubmit: () => { if (!this.contextSave.disabled) this.contextSave.click(); }, onEscape: () => this.editContext(false) });
    const actions = element(this.contextEditor, "div", undefined, "orbit-decisions-actions");
    this.ownerDraftLabel = element(actions, "span", "", "orbit-decisions-draft-status");
    element(actions, "span", undefined, "orbit-ui-spacer");
    kitButton(actions, "Cancel", () => this.editContext(false), { mods: ["quiet", "small"] });
    this.contextSave = kitButton(actions, "Save", () => this.plugin.guard(() => this.saveContext(), this.contextStatus), { mods: ["primary", "small"] });
    this.contextStatus = feedbackLine(this.contextEl);
  }

  // Opening the editor starts from the saved context (or a kept draft); Escape or Cancel closes it without saving.
  editContext(open) {
    if (open && !this.canManage) return;
    this.editingContext = open;
    if (!open) this.ownerDraft = null;
    if (open) this.holdKeys(); else this.releaseKeys();
    this.refresh();
    if (open) { this.rationaleInput.focus?.(); this.contextEl?.scrollIntoView?.({ block: "nearest" }); }
    else this.contextButton?.focus?.();
  }

  // While the context editor or the edit of the vote is open, Escape cancels it instead of closing the dialog, and
  // Mod+Enter saves it.
  holdKeys() {
    const app = this.plugin.app;
    if (this.keyScope || typeof Scope !== "function" || !app?.keymap) return;
    this.keyScope = new Scope(app.scope);
    this.keyScope.register([], "Escape", () => { if (this.editing) this.cancelEdit(); else this.editContext(false); return false; });
    this.keyScope.register(["Mod"], "Enter", () => { (this.editing ? this.editSaveButton : this.contextSave)?.click(); return false; });
    app.keymap.pushScope(this.keyScope);
  }
  releaseKeys() {
    if (!this.keyScope) return;
    this.plugin.app?.keymap?.popScope?.(this.keyScope);
    this.keyScope = null;
  }

  // Footer: delete (owner) and navigation start; the owner's next step ends it.
  buildFooter(root) {
    this.footerEl = element(root, "footer", undefined, "orbit-ui-modal-footer orbit-decisions-footer");
    const start = element(this.footerEl, "div", undefined, "orbit-decisions-footer-group");
    element(this.footerEl, "span", undefined, "orbit-ui-spacer");
    const end = element(this.footerEl, "div", undefined, "orbit-decisions-footer-group");
    this.deleteSlot = element(start, "span", undefined, "orbit-decisions-delete");
    this.renderDeleteButton(t("Click again to delete"));
    // Decision format 2: the owner edits a draft or open vote in place (question, options, rules, voters, deadline).
    this.editButton = kitButton(start, "Edit", () => this.startEdit(), { icon: "pencil", mods: ["quiet"] });
    this.editButton.hidden = true;
    // The owner archives a decision (read-only, listed apart) or brings it back.
    this.archiveButton = kitButton(start, "Archive", () => this.plugin.guard(() => this.setArchived(!this.lastDecision?.archived), this.ownerStatus), { icon: "archive", mods: ["quiet"] });
    this.archiveButton.hidden = true;
    this.documentButton = kitButton(start, "Open source", () => this.plugin.guard(async () => {
      if (!await this.plugin.openDocument(this.id)) throw new Error("This decision is not in any note yet.");
      this.closeDialog?.();
    }, this.ownerStatus), { icon: "file-text", mods: ["quiet"] });
    this.documentButton.hidden = !this.documentPath;
    // Why End voting is refused right now (no votes, below the quorum, a tie someone else breaks), beside the button.
    this.endReason = element(end, "span", "", "orbit-decisions-end-reason");
    this.endReason.setAttribute("role", "status");
    this.endReason.hidden = true;
    this.applyButton = kitButton(end, "Apply to task", () => new ApplyOutcomeModal(this.plugin, this.id).open(), { icon: "list-checks" });
    // The owner's next step, from the vote's computed phase: Start voting (draft), End voting (voting, before its effective
    // deadline; the result follows from the votes), Reopen voting (ended or closed).
    this.closeButton = kitButton(end, "Start voting", () => {
      const phase = this.vote?.phase;
      if (phase === "voting") { void this.plugin.guard(() => this.endVoting(), this.ownerStatus); return; }
      if (phase === "draft") { void this.plugin.guard(() => this.saveOwner("open"), this.ownerStatus); return; }
      this.startReopen();
    }, { mods: ["primary"] });
    // While the owner edits the vote, Cancel and Save changes stand in for every other footer control.
    this.editActions = element(this.footerEl, "div", undefined, "orbit-decisions-footer-group orbit-decisions-edit-actions");
    this.editActions.hidden = true;
    kitButton(this.editActions, "Cancel", () => this.cancelEdit(), { mods: ["quiet"] });
    this.editSaveButton = kitButton(this.editActions, "Save changes", () => this.plugin.guard(() => this.saveEdit(), this.editing?.status || this.ownerStatus), { mods: ["primary"] });
  }

  // The shared two-step delete (discussion.js). Its armed text names what goes with the decision, so it is
  // rebuilt when those counts change, never while armed.
  renderDeleteButton(label) {
    if (this.deleteButton && (this.deleteLabel === label || this.deleteButton.classList.contains("is-armed"))) return;
    this.deleteLabel = label;
    this.deleteSlot.replaceChildren();
    this.deleteButton = deleteButton(this.deleteSlot, label, () => this.plugin.guard(() => this.deleteDecision(), this.ownerStatus));
  }

  // Cmd/Ctrl+Enter in the dialog: save an Other answer or the context being edited, else the footer's primary step. A
  // tie waiting for the owner's choice needs a click on one of the tied options.
  runPrimary() {
    const active = this.root?.ownerDocument?.activeElement;
    if (active?.closest?.(".orbit-discussion")) return;
    if (this.editing) { if (!this.editSaveButton.disabled) this.editSaveButton.click(); return; }
    if (this.otherInput?.contains?.(active)) { if (!this.saveButton.disabled) this.saveButton.click(); return; }
    if (this.editingContext) { if (!this.contextSave.disabled) this.contextSave.click(); return; }
    if (this.choosing) return;
    const target = [this.applyButton, this.closeButton].find(node => node && !node.hidden && node.classList.contains("mod-primary"));
    if (target && !target.hidden && !target.disabled) target.click();
  }

  // Scrolls the discussion to one comment and flashes it. Discussion modules before 2026-10-22 have no comment focus
  // (their focus() takes no ID); the whole discussion flashes instead.
  focusComment(commentId) {
    const handle = this.discussionCleanup;
    if (typeof handle?.focus === "function" && handle.focus.length >= 1) { handle.focus(commentId); return; }
    handle?.open?.({ focus: false, scroll: true });
    const section = this.discussionEl?.parentNode;
    setTimeout(() => { if (this.alive && section) flashElement(section, { block: "start" }); }, 60);
  }

  focusBallot() {
    const first = [...(this.optionElements?.values() || [])].map(view => view.control).find(control => !control.disabled);
    first?.focus?.();
    this.ballotEl?.scrollIntoView?.({ block: "nearest" });
  }

  // Orbit Comments renders the thread. Without it the dialog shows one muted line; `force` remounts after a new or
  // unloading Comments instance, whose predecessor's threads are gone.
  mountDiscussion(force = false) {
    if (!this.discussionEl) return;
    const api = commentsApi(this.plugin.app);
    if (!force && api === this.discussionApi) return;
    this.closeDiscussion();
    this.discussionEl.replaceChildren();
    this.discussionApi = api;
    if (!api) {
      element(this.discussionEl, "p", t(COMMENTS_MISSING), "orbit-decisions-comments-missing");
      return;
    }
    // Open, but folded to the latest comment behind a one-line summary.
    this.discussionCleanup = api.renderDiscussion(this.discussionEl, {
      app: this.plugin.app, owner: this, topicKind: "decision", topicId: this.id,
      sourcePath: this.sourcePath, drafts: this.discussionDrafts, notify: () => this.refresh(), initiallyOpen: true,
      collapsed: true, peek: 1, foldStyle: "summary",
    });
    // The count toggle joins the section header; the component keeps its handler and cleanup.
    if (this.discussionCleanup?.toggle) this.headerActions.appendChild(this.discussionCleanup.toggle);
  }

  closeDiscussion() {
    this.discussionCleanup?.();
    this.discussionCleanup = null;
  }

  refresh() {
    if (!this.alive) return;
    try {
      if (this.shellLanguage !== language()) {
        const advancedOpen = this.advanced.open;
        this.closeDiscussion();
        clearMarkdown(this, this.root);
        this.root.remove();
        Object.assign(this, { definitionKey: null, definitionConflictRevision: null, factCells: null, outcomeKey: null, contextKey: null, metaKey: null, deleteButton: null, deleteLabel: null, reviewKey: null, tieKey: null,
          editing: null, votesKey: null, tieBreakKey: null, linksKey: null, supersededKey: null, repairKey: null, reopenKey: null });
        this.buildShell();
        this.advanced.open = advancedOpen;
      }
      this.refreshState();
    } catch (error) {
      this.canEdit = false;
      this.canManage = false;
      this.canManageUngated = false;
      this.bannerEl.hidden = false;
      this.bannerEl.dataset.tone = "error";
      this.bannerEl.textContent = t("Read-only: {message} Use More > Refresh after repairing the journal.", { message: errorMessage(error) });
      this.statusEl.textContent = t("Unavailable");
      this.root.dataset.state = "unavailable";
      this.statusEl.dataset.state = "unavailable";
      this.statusEl.dataset.tone = "gray";
      // Reading the thread and the history and navigating stay possible; their own components guard writes.
      const keep = [this.refreshButton, this.referenceButton, this.taskButton, this.documentButton, this.historyButton, this.discussionCleanup?.toggle];
      // The Live Preview editors take no input either.
      for (const editor of [this.rationaleInput, this.otherInput]) if (editor) editor.disabled = true;
      for (const control of this.root.querySelectorAll("button, input, textarea, select")) {
        if (!keep.includes(control)) control.disabled = true;
      }
    }
  }

  refreshState() {
    const app = this.plugin.app, api = provider(app);
    const liveDecision = effective(app, api?.get("decision", this.id));
    const decision = liveDecision || this.lastDecision;
    const stale = !api || !liveDecision;
    const diagnostics = api?.errors() || [];
    const deleted = Boolean(api) && !liveDecision && purgedDecision(app, this.id);
    // A settled decision may wait in a history pack: it loads in the background and this view follows the change event.
    const cold = Boolean(api) && !liveDecision && !deleted && coldDecision(api, this.id), warmError = cold ? this.plugin.warmErrors?.get?.(this.id) : "";
    if (cold) this.plugin.warmDecision?.(this.id);
    // Keep the last actor's draft visible (but disabled) through provider reloads.
    this.actor = api ? api.getActor() || null : this.actor || null;
    this.canEdit = false;
    this.canManage = false;
    this.canManageUngated = false;
    Object.assign(this, { manages: false, asAdmin: false });
    if (this.adminHint) this.adminHint.hidden = true;
    this.taskButton.hidden = !decision?.values.taskId;
    this.taskButton.title = t(boardProvider(app) ? "Open in Orbit Board" : "Requires Orbit Board with API v1");
    this.content.hidden = this.sideEl.hidden = !decision;
    renderMarkdown(this, this.titleEl, decision?.values.title || t(deleted ? "This decision was deleted." : cold && !warmError ? "Loading decision" : "Decision unavailable"), app, this.sourcePath);
    this.mountDiscussion();
    this.discussionCleanup?.refresh?.();
    this.root.dataset.priority = "none";
    this.root.dataset.state = "unavailable";
    this.priorityEl.hidden = this.deadlineEl.hidden = this.noteChip.hidden = true;
    this.bannerEl.hidden = false;
    this.bannerEl.dataset.tone = "warning";
    // Decision format 2 (team settings in Identity): editing the vote, links, 3 more days for an unanswered vote and the
    // tie-breaker's record.
    const team = teamOf(api);
    this.format2 = team.decisionFormat >= 2;
    this.teamKnown = team.known;
    // The vote as every device computes it now: phase, effective deadline, counts and result.
    const vote = !stale ? voteState(api, decision) : null;
    this.vote = vote;
    if (!api) {
      this.bannerEl.textContent = t("Read-only: enable Orbit Identity with API v1 and refresh its Git identity, then use Refresh here. Any displayed results are a previous snapshot.");
    } else if (!liveDecision) {
      if (cold && !warmError) this.bannerEl.dataset.tone = "info";
      this.bannerEl.textContent = deleted ? t("This decision was deleted.") : warmError ? t("This decision's older history could not be loaded: {message}", { message: warmError })
        : cold ? t("Loading this decision from older history…") : t("Decision not found. Sync the shared {path} files with your usual Git workflow, then use Refresh. No replacement is created automatically.", { path: `${place("events")}/` });
    } else if (diagnostics.length) {
      this.bannerEl.textContent = t("Read-only: the identity journal reports {count} diagnostic(s). Repair the original event files and refresh Orbit Identity. Do not delete history to silence errors.", { count: diagnostics.length });
    } else if (hasConflicts(decision) && repairable(decision)) {
      // Two of the owner's devices changed the vote apart: its owner resolves it here (Resolve conflicts).
      const mine = Boolean(this.actor) && decision.values.owner === this.actor;
      this.bannerEl.textContent = mine ? t("Two of your devices changed this vote at the same time. Choose what stays below; until then nobody can vote on it or change it.")
        : t("Two of {name}'s devices changed this vote at the same time. {name} resolves it; until then nobody can vote on it or change it.", { name: personName(api, decision.values.owner) });
    } else if (hasConflicts(decision)) {
      this.bannerEl.textContent = t("Read-only: this decision has unresolved conflicts. Resolve them in the journal before voting; definitions cannot be edited here.");
    } else if (vote?.phase === "ended" && vote.waiting === "owner") {
      // Decision format 1 never moves a deadline: a vote nobody, or too few, answered ends without a result.
      this.bannerEl.dataset.tone = "info";
      this.bannerEl.textContent = t("Voting ended without enough votes, so it has no result. Once the team uses decision format 2, such a vote runs 3 more days.");
    } else {
      this.bannerEl.hidden = true;
    }
    if (!decision) {
      this.statusEl.textContent = t("Unavailable");
      this.statusEl.dataset.state = "unavailable";
      this.footerEl.hidden = true;
      return;
    }
    this.footerEl.hidden = false;
    this.lastDecision = decision;
    this.decisionRevision = revision(decision);
    const values = decision.values;
    const conflict = hasConflicts(decision);
    // The counts up to the effective deadline (every ballot so far while voting runs); a vote that ended reads as closed.
    const tally = !stale && !conflict && vote?.tally ? vote.tally :
      { counts: {}, voters: 0, quorumMet: false, ballots: [], excluded: 0, closed: true, void: [] };
    const shown = shownValues(values, vote);
    const state = stateLabel(vote, { stale });
    this.statusEl.textContent = t(state.label);
    this.statusEl.dataset.state = state.state;
    this.statusEl.dataset.tone = state.tone;
    this.root.dataset.state = state.state;
    const note = stateNote(vote, api, decision);
    this.noteChip.hidden = !note;
    if (note) { this.noteChip.textContent = note.text; this.noteChip.dataset.tone = note.tone; }
    const priority = priorityOf(values);
    this.root.dataset.priority = priority;
    this.priorityEl.textContent = priority === "none" ? "" : t(PRIORITY_LABELS[priority]);
    this.priorityEl.dataset.tone = PRIORITY_TONES[priority] || "gray";
    this.priorityEl.hidden = priority === "none" || shown.status === "closed";
    // When voting ends: the effective deadline (a moved one is named by the note chip instead).
    const deadline = vote?.deadline || values.closesAt || "";
    if (deadline && !conflict) {
      this.deadlineEl.textContent = t(vote?.phase === "ended" ? "Ended {date}" : "Closes {date}", { date: dateLabel(deadline) });
      this.deadlineEl.dataset.tone = "gray";
      this.deadlineEl.hidden = vote?.phase === "closed" || (Boolean(note) && vote?.phase === "voting");
    }
    const allowed = !values.eligible?.length || values.eligible.includes(this.actor);
    const writable = !stale && !conflict && !diagnostics.length && Boolean(this.actor);
    // An archived decision is read-only: results, votes and the discussion stay; only its owner may unarchive it.
    const archived = Boolean(decision.archived);
    this.archived = archived;
    // Archived because its page was deleted: frozen while the page stays deleted; nobody unarchives it here.
    this.archivedDerived = archived && decision.archived?.derived === "document-deleted";
    this.root.dataset.archived = String(archived);
    this.archivedChip.hidden = !archived;
    this.archivedEl.hidden = !archived;
    if (archived) this.archivedEl.textContent = archivedText(api, decision.archived);
    this.canEdit = writable && allowed && vote?.phase === "voting" && !this.busy && !archived;
    // The owner's steps, also for an admin (Identity 0.0.9) on another member's decision: the journal writes them in the
    // owner's name with an admin receipt, which every build reads, so nothing waits for members' builds.
    const access = adminAccess(api, this.actor);
    this.manages = Boolean(this.actor) && (values.owner === this.actor || access.admin);
    this.asAdmin = this.manages && values.owner !== this.actor;
    this.canManage = writable && this.manages && !this.busy && !archived;
    this.canManageUngated = writable && this.manages && !this.busy && !archived;
    this.canArchive = writable && this.manages && !this.busy && typeof api?.archive === "function" && !this.archivedDerived;
    // A review decision follows its page: options perform review steps, owner steps move to the page.
    this.review = !stale ? reviewsByDecision(app).get(this.id) || null : null;
    this.reviewWritable = writable && !archived && !this.busy;
    this.renderReview(this.review);
    this.historyButton.hidden = Boolean(this.review);
    this.renderMeta(values, api, decision);
    this.renderFacts(values, api, stale || conflict);
    if (this.definitionConflictRevision !== this.decisionRevision) {
      showConflicts(this.definitionConflicts, decision, api);
      this.definitionConflictRevision = this.decisionRevision;
    }
    this.renderOutcome(shown, decision, tally, stale || conflict, vote);
    this.renderTally(shown, tally, stale || conflict, api);
    const own = this.actor && api ? api.get("ballot", `${this.id}--${this.actor}`) : null;
    this.ownRevision = revision(own);
    // A ballot the current definition no longer counts starts no selection: its voter chooses again.
    this.updateDraft(own, values, (tally.void || []).some(entry => entry.actor === this.actor));
    if (Array.isArray(values.options) && values.options.length >= 2) this.ensureBallot(values);
    if (this.ballotHeading) this.updateBallot(shown, tally, own, { stale, conflict, allowed, diagnostics });
    this.renderOther(tally);
    this.updateOwner(values, api, stale || conflict, vote);
    this.renderVotes(shown, decision, tally, api);
    this.renderTieBreak(values, decision, vote, api, writable);
    this.renderRepair(decision, api, !stale && !diagnostics.length && Boolean(this.actor) && !archived);
    this.renderReopen(values, vote, api);
    const incoming = stale ? [] : linksTo(safeList(api, "decision"), this.id);
    this.renderSuperseded(incoming);
    this.renderLinks(values, decision, api, incoming, writable && !conflict);
    this.renderEditMode(values, decision, stale || conflict);
    this.renderAdminHint(values, api, writable);
    this.scheduleDeadline(vote?.deadline || "", vote?.phase || "");
  }

  // The reviewed page: name (opens it), review state and round, the steps the options do not cover (a revision report,
  // reopening), and the trajectory. Rebuilt only when the page's review changes, so its status line survives refreshes.
  renderReview(review) {
    this.reviewChip.hidden = !review;
    this.reviewEl.hidden = !review;
    const key = JSON.stringify([review, this.reviewWritable, language()]);
    if (this.reviewKey === key) return;
    this.reviewKey = key;
    this.reviewBody.replaceChildren();
    if (!review) return;
    const app = this.plugin.app;
    element(this.reviewBody, "h3", t("Reviewed page"), "orbit-ui-modal-section-title");
    const row = element(this.reviewBody, "div", undefined, "orbit-decisions-review-row");
    const page = element(row, "button", undefined, "orbit-decisions-review-page");
    page.type = "button";
    if (typeof setIcon === "function") setIcon(element(page, "span", undefined, "orbit-decisions-glyph"), "file-text");
    element(page, "span", review.title, "orbit-decisions-review-title");
    page.title = review.path;
    page.addEventListener("click", () => this.plugin.guard(async () => { await this.plugin.openPage(review.path); this.closeDialog?.(); }, this.reviewStatus));
    stateChip(row, review.state); roundChip(row, review.round);
    element(row, "span", undefined, "orbit-ui-spacer");
    const steps = this.reviewWritable ? review.next.filter(to => !Object.values(VERDICT_STEPS).includes(to)) : [];
    reviewSteps(row, review, { app, steps, report: (text, tone) => report(this.reviewStatus, text, tone === "error" ? "error" : "success"), onDone: () => this.refresh() });
    kitButton(row, "Review trajectory", () => this.plugin.guard(() => openTrajectory(app, review.path), this.reviewStatus), { icon: "git-graph", mods: ["quiet", "small"] });
  }

  // Archive or unarchive the owner's decision; an archived one is read-only and listed apart.
  async setArchived(archive) {
    if (!this.canArchive || this.busy) return;
    const actor = this.actor, expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      if (archive) await api.archive("decision", this.id, { expectedHeads: decision.heads });
      else await api.unarchive("decision", this.id);
      report(this.ownerStatus, t(archive ? "Archived. Votes, results and the discussion stay readable." : "Unarchived. Voting and comments are available again."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // Who proposed it and when.
  renderMeta(values, api, decision) {
    const key = JSON.stringify([values.owner, decision.history?.[0]?.at, language()]);
    if (this.metaKey === key) return;
    this.metaKey = key;
    this.metaEl.replaceChildren();
    if (values.owner) {
      api?.renderPerson?.(this.metaEl, values.owner);
      element(this.metaEl, "span", t("Proposed by {name}", { name: personName(api, values.owner) }), "orbit-ui-meta-plain");
    }
    const created = decision.history?.[0]?.at;
    if (created) element(this.metaEl, "span", dateLabel(created, false));
  }

  // Properties panel: plain values for everyone; the owner edits priority, linked task and permission in place.
  renderFacts(values, api, unavailable) {
    if (!this.factCells) {
      this.factCells = {};
      for (const [key, label] of [["owner", "Owner"], ["mode", "Voting mode"], ["eligible", "Eligible voters"], ["quorum", "Quorum"], ["deadline", "Deadline"],
        ["priority", "Priority"], ["taskId", "Linked task"], ["permission", "Permission"]]) {
        const term = element(this.factsEl, "dt", t(label));
        const cell = element(this.factsEl, "dd");
        this.factCells[key] = { cell, term, text: element(cell, "span", "", "orbit-decisions-fact") };
      }
      const pick = (key, build) => {
        const control = element(this.factCells[key].cell, "select", undefined, "dropdown orbit-decisions-prop-select");
        control.setAttribute("aria-label", t({ priority: "Priority", taskId: "Linked task", permission: "Permission" }[key]));
        build(control);
        control.addEventListener("change", () => this.plugin.guard(() => this.saveOwnerField(key, control.value), this.ownerStatus));
        return control;
      };
      this.priorityInput = pick("priority", control => { for (const value of PRIORITY_ORDER) option(control, value, t(PRIORITY_LABELS[value])); });
      // The linked task uses the shared task picker (search, status), not a select of every task.
      this.taskInput = element(this.factCells.taskId.cell, "div", undefined, "orbit-decisions-task-picker");
      this.permissionInput = pick("permission", control => { for (const [value, label] of Object.entries(PERMISSION_LABELS)) option(control, value, t(label)); });
    }
    // An archived decision shows plain values, even to its owner.
    const cells = this.factCells, owner = Boolean(this.manages) && !this.archived;
    const setText = (key, text) => { cells[key].text.textContent = text; };
    cells.owner.text.replaceChildren();
    if (values.owner) person(cells.owner.text, api, values.owner); else setText("owner", t("Unknown"));
    setText("mode", t(values.mode === "multiple" ? "Multiple choices" : "Single choice") + (values.allowOther ? t(" · Other allowed") : ""));
    cells.eligible.text.replaceChildren();
    if (values.eligible?.length) for (const login of values.eligible) api?.renderPerson?.(cells.eligible.text, login);
    else setText("eligible", t("All identified members"));
    setText("quorum", values.quorum ? t("{count} voters", { count: values.quorum }) : t("No minimum"));
    setText("deadline", values.closesAt ? dateLabel(values.closesAt) : t("No deadline"));
    const linked = values.taskId ? tasksFor(api).find(task => task.id === values.taskId)?.title || t("Linked task unavailable") : t("None");
    setText("priority", t(PRIORITY_LABELS[priorityOf(values)]));
    setText("taskId", linked);
    setText("permission", t(PERMISSION_LABELS[values.permission || "team"] || "Unavailable"));
    for (const [key, control] of [["priority", this.priorityInput], ["taskId", this.taskInput], ["permission", this.permissionInput]]) {
      cells[key].text.hidden = owner;
      control.hidden = !owner;
      control.disabled = !this.canManage || unavailable;
    }
    // Decision format 2 lists the linked task with the other links (its first task link), not as a property.
    cells.taskId.term.hidden = cells.taskId.cell.hidden = Boolean(this.format2);
    if (owner) {
      const locked = !this.canManage || unavailable, key = JSON.stringify([values.taskId || "", locked, api?.get?.("task", values.taskId)?.heads || null, language()]);
      if (this.taskInput.dataset.key !== key) {
        this.taskInput.dataset.key = key;
        taskChooser(this.plugin.app, this.taskInput, { taskId: values.taskId || "", locked, open: id => this.plugin.guard(() => boardProvider(this.plugin.app)?.openTask(id), this.ownerStatus),
          choose: id => this.plugin.guard(() => this.saveOwnerField("taskId", id), this.ownerStatus) });
      }
      const active = this.root.ownerDocument?.activeElement;
      if (active !== this.priorityInput) this.priorityInput.value = priorityOf(values);
      if (active !== this.permissionInput) this.permissionInput.value = values.permission || "team";
    }
  }

  // Once voting ended (at its effective deadline, or by its owner), the result is a green card: a single choice's outcome
  // (with the rationale its closing step wrote, for decisions ended that way earlier, and who broke a tie), or a multiple
  // choice's final counts, most votes first. `values` are the shown values (shownValues). The context sits above the
  // ballot, and its owner edits it in place (not on review decisions, whose context links the page).
  renderOutcome(values, decision, tally, unavailable = false, vote = null) {
    const explained = outcomeRationale(decision);
    const multiple = values.status === "closed" && !values.outcome && values.mode === "multiple" && !unavailable && Boolean(tally);
    const counts = multiple ? resultCounts(values, tally).map(item => [item.label, item.count]) : [];
    const selected = values.outcome ? values.options?.find(item => item.id === values.outcome)?.label || t(values.outcome === "other" ? "Other" : "Unavailable outcome") : "";
    const breaker = vote?.decidedBy === "tiebreak" ? decision.tiebreak?.actor || "" : "";
    const outcomeKey = JSON.stringify([selected, explained ? values.rationale : "", counts, breaker, language()]);
    if (this.outcomeKey !== outcomeKey) {
      this.outcomeKey = outcomeKey;
      clearMarkdown(this, this.outcomeEl);
      this.outcomeEl.replaceChildren();
      if (selected || multiple) {
        const head = element(this.outcomeEl, "div", undefined, "orbit-decisions-outcome-head");
        if (typeof setIcon === "function") setIcon(element(head, "span", undefined, "orbit-decisions-glyph"), "check-circle-2");
        element(head, "strong", t("Outcome"));
        if (breaker) element(head, "span", t("{name} broke the tie", { name: personName(provider(this.plugin.app), breaker) }), "orbit-decisions-outcome-note");
        if (selected) {
          renderMarkdown(this, element(this.outcomeEl, "div", undefined, "orbit-decisions-outcome-label"), selected, this.plugin.app, this.sourcePath);
          if (explained) renderMarkdown(this, element(this.outcomeEl, "div", undefined, "orbit-decisions-outcome-rationale"), values.rationale, this.plugin.app, this.sourcePath);
        } else {
          element(head, "span", t("Multiple choices · final counts"), "orbit-decisions-outcome-note");
          const list = element(this.outcomeEl, "ol", undefined, "orbit-decisions-result-counts");
          for (const [label, count] of counts) {
            const row = element(list, "li", undefined, "orbit-decisions-result-row");
            renderMarkdown(this, element(row, "div", undefined, "orbit-decisions-result-label"), label, this.plugin.app, this.sourcePath);
            element(row, "span", t(count === 1 ? "1 vote" : "{count} votes", { count }), "orbit-decisions-result-count");
          }
        }
      }
    }
    this.outcomeEl.hidden = !selected && !multiple;
    const context = explained ? "" : values.rationale || "";
    const contextKey = JSON.stringify([context, language()]);
    if (this.contextKey !== contextKey) {
      this.contextKey = contextKey;
      clearMarkdown(this, this.contextBody);
      this.contextBody.replaceChildren();
      if (context) renderMarkdown(this, this.contextBody, context, this.plugin.app, this.sourcePath);
    }
    const editable = this.canManage && !explained && !this.review;
    if (this.editingContext && !editable && !this.busy) { this.editingContext = false; this.releaseKeys(); }
    this.contextBody.hidden = !context || this.editingContext;
    this.contextEditor.hidden = !this.editingContext;
    this.contextButton.hidden = !editable || this.editingContext;
    this.contextButton.disabled = !editable;
    setLabel(this.contextButton, t(context ? "Edit context" : "Add context"));
    this.contextEl.hidden = !context && !this.editingContext && this.contextButton.hidden;
  }

  // Quorum progress: counted voters against the quorum and the eligible total.
  renderTally(values, tally, unavailable, api) {
    this.tallyEl.replaceChildren();
    // A draft has no votes yet; its progress line would only be noise.
    this.tallyEl.hidden = values.status === "draft";
    if (unavailable) { element(this.tallyEl, "span", t("Tally unavailable"), "orbit-decisions-tally-text"); return; }
    const total = values.eligible?.length || 0;
    const line = element(this.tallyEl, "div", undefined, "orbit-decisions-tally-line");
    element(line, "span", total ? t("{count} of {total} voted", { count: tally.voters, total }) : t("{count} voted", { count: tally.voters }), "orbit-decisions-tally-text");
    if (values.quorum) {
      element(line, "span", t("Quorum: {count}", { count: values.quorum }), "orbit-decisions-tally-text");
      chip(line, t(tally.quorumMet ? "Met" : "Not met"), tally.quorumMet ? "green" : "gray");
    }
    const withdrawn = api.list("ballot").filter(ballot => (ballot.values.decisionId === this.id || ballot.id.startsWith(`${this.id}--`)) && ballot.values.withdrawn && !hasConflicts(ballot)).length;
    // Void ballots (after an edit of the vote) are listed with their reason under Votes to check, not in More.
    const excluded = Math.max(0, tally.excluded - withdrawn - (tally.void?.length || 0));
    if (excluded) element(line, "span", t("{count} not counted; review More", { count: excluded }), "orbit-decisions-tally-text is-warning");
    // A single-choice tie, while voting is open: ending it needs the tie-breaker.
    if (values.status === "open" && voteResult(values, tally).tied?.length) chip(line, t("Tied"), "orange");
    const bar = element(this.tallyEl, "div", undefined, "orbit-decisions-progress");
    bar.setAttribute("aria-hidden", "true");
    const goal = Math.max(values.quorum || 0, total, 1);
    element(bar, "span", undefined, "orbit-decisions-progress-fill").style.width = `${Math.min(100, Math.round(tally.voters / goal * 100))}%`;
  }

  // At the effective deadline (the vote's state is computed again then, also a moved deadline), and again when its grace
  // ends (the tie-breaker waits for it).
  scheduleDeadline(deadline, phase) {
    clearTimeout(this.deadlineTimer);
    const remaining = Date.parse(deadline) - Date.now(), next = remaining > 0 ? remaining : remaining + GRACE_MS > 0 ? remaining + GRACE_MS : NaN;
    if ((phase === "voting" || phase === "ended") && Number.isFinite(next)) {
      this.deadlineTimer = setTimeout(() => this.refresh(), Math.min(next + 25, 2147483647));
    }
  }

  updateDraft(own, values = null, isVoid = false) {
    if (!this.actor) { this.draft = null; return; }
    let draft = this.drafts.get(this.actor);
    if (!draft || (!draft.dirty && draft.revision !== this.ownRevision)) {
      draft = {
        choices: new Set(own?.values.withdrawn ? [] : own?.values.choices || []),
        otherText: own?.values.otherText || "",
        dirty: false,
        resolve: false,
        revision: this.ownRevision,
        seenRevision: this.ownRevision,
      };
      this.drafts.set(this.actor, draft);
    }
    if (draft.seenRevision !== this.ownRevision) {
      draft.resolve = false;
      draft.seenRevision = this.ownRevision;
    }
    // Until its voter changes it, the draft shows the saved ballot as the current definition reads it (decision format
    // 2): a void ballot selects nothing, and a removed option is never selected.
    if (!draft.dirty && values) {
      const allowed = new Set([...(values.options || []).map(item => item.id), ...(values.allowOther ? ["other"] : [])]);
      draft.choices = new Set(isVoid || own?.values.withdrawn ? [] : (own?.values.choices || []).filter(id => allowed.has(id)));
    }
    this.draft = draft;
  }

  // Option cards: radio or checkbox semantics, a large hit area, live counts and a thin result bar.
  ensureBallot(values) {
    const key = JSON.stringify([values.options, values.allowOther, values.mode, language()]);
    if (this.definitionKey === key) return;
    this.definitionKey = key;
    clearMarkdown(this, this.ballotEl);
    this.ballotEl.replaceChildren();
    this.ballotDetails.replaceChildren();
    const header = element(this.ballotEl, "div", undefined, "orbit-decisions-section-header");
    this.ballotHeading = element(header, "h3", t("Options"), "orbit-ui-modal-section-title");
    this.ballotHeading.id = uniqueId("orbit-decision-ballot");
    this.ballotHelp = element(header, "span", "", "orbit-decisions-ballot-help");
    const single = values.mode !== "multiple";
    const grid = element(this.ballotEl, "div", undefined, "orbit-decisions-options");
    grid.setAttribute("role", single ? "radiogroup" : "group");
    grid.setAttribute("aria-labelledby", this.ballotHeading.id);
    // Arrow keys move between options, like a native radio group.
    grid.addEventListener("keydown", (event) => {
      if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
      const controls = [...this.optionElements.values()].map(view => view.control);
      const index = controls.indexOf(event.target);
      if (index < 0) return;
      event.preventDefault();
      controls[(index + (event.key === "ArrowDown" ? 1 : controls.length - 1)) % controls.length].focus();
    });
    this.optionElements = new Map();
    const options = [...values.options, ...(values.allowOther ? [{ id: "other", label: t("Other") }] : [])];
    for (const item of options) {
      const control = button(grid, "", () => this.choose(item.id, values), "orbit-decisions-option");
      control.setAttribute("role", single ? "radio" : "checkbox");
      element(control, "span", undefined, "orbit-decisions-option-mark");
      const label = element(control, "div", undefined, "orbit-decisions-option-label");
      // The option button owns interaction; rendered links must not nest active controls.
      // Its name comes from the visible label, so no duplicate hover tooltip appears.
      label.id = uniqueId("orbit-decision-option");
      label.setAttribute("inert", "");
      control.setAttribute("aria-labelledby", label.id);
      renderMarkdown(this, label, item.label, this.plugin.app, this.sourcePath);
      const stats = element(control, "span", undefined, "orbit-decisions-option-stats");
      const voters = element(stats, "span", "", "orbit-decisions-voters");
      const count = element(stats, "span", "0", "orbit-decisions-count");
      const share = element(stats, "span", "", "orbit-decisions-share");
      const bar = element(control, "span", undefined, "orbit-decisions-bar");
      const fill = element(bar, "span", undefined, "orbit-decisions-bar-fill");
      this.optionElements.set(item.id, { control, count, share, fill, voters, label });
    }
    this.otherField = element(this.ballotEl, "div", undefined, "orbit-decisions-other");
    // The written Other answer is a Live Preview editor too; Mod+Enter saves it.
    if (this.otherOwner) this.removeChild(this.otherOwner);
    this.otherOwner = this.addChild(new Component());
    this.otherInput = fieldBlock(this.otherField, "Your answer", wrap => liveField(this.plugin.app, this.otherOwner, wrap, { className: "orbit-decisions-other-input",
      sourcePath: () => this.sourcePath, placeholder: t("Shared with your ballot."), minHeight: "3.5em",
      onChange: text => {
        if (!this.draft) return;
        this.draft.otherText = text;
        this.draft.dirty = true;
        this.updateDirtyLabel();
      },
      onSubmit: () => { if (!this.saveButton.disabled) this.saveButton.click(); }, onEscape: () => this.closeDialog?.() }), "Shared with your ballot.");
    this.ballotActions = element(this.otherField, "div", undefined, "orbit-decisions-actions");
    this.saveButton = kitButton(this.ballotActions, "Save answer", () => this.plugin.guard(() => this.saveBallot(false), this.ballotStatus), { mods: ["primary", "small"] });
    this.dirtyLabel = element(this.ballotActions, "span", "", "orbit-decisions-draft-status");
    this.dirtyLabel.setAttribute("role", "status");
    const yours = element(this.ballotEl, "div", undefined, "orbit-decisions-your-vote");
    this.ballotSaved = element(yours, "span", "", "orbit-decisions-your-vote-text");
    // After an edit of the vote, a ballot cast before it is confirmed with one click: the same choices, cast again.
    this.confirmButton = kitButton(yours, "Keep my choice", () => this.plugin.guard(() => this.recastBallot(), this.ballotStatus), { icon: "check", mods: ["primary", "small"] });
    this.confirmButton.hidden = true;
    this.withdrawButton = kitButton(yours, "Withdraw", () => this.plugin.guard(() => this.saveBallot(true), this.ballotStatus), { mods: ["quiet", "small"] });
    this.ballotStatus = feedbackLine(this.ballotEl);
    this.ownConflictEl = element(this.ballotDetails, "div");
    this.ownConflictRevision = undefined;
    this.resolveField = element(this.ballotDetails, "div");
    this.resolveCheck = checkbox(this.resolveField, "I reviewed the conflicts. Explicitly replace every conflicting field with this complete ballot and keep the history.");
    this.resolveCheck.addEventListener("change", () => {
      if (!this.draft) return;
      this.draft.resolve = this.resolveCheck.checked;
      this.refresh();
    });
  }

  // Voting needs no extra confirm: a choice saves at once. "Other" waits for its written answer.
  choose(id, values) {
    if (this.review) return this.plugin.guard(() => this.reviewVerdict(id), this.ballotStatus);
    if (!this.canEdit || !this.draft || this.busy) return;
    // Only the current options count (an edit may have removed one, or Other).
    const allowed = new Set([...values.options.map(item => item.id), ...(values.allowOther ? ["other"] : [])]);
    const choices = new Set([...this.draft.choices].filter(choice => allowed.has(choice)));
    if (values.mode === "single") {
      if (choices.size === 1 && choices.has(id) && !(id === "other" && !this.draft.otherText.trim())) return;
      choices.clear(); choices.add(id);
    } else if (choices.has(id)) choices.delete(id);
    else choices.add(id);
    this.draft.choices = choices;
    this.draft.dirty = true;
    if (choices.has("other") && !this.draft.otherText.trim()) {
      this.refresh();
      this.otherInput?.focus();
      return;
    }
    return this.plugin.guard(() => this.saveBallot(!choices.size), this.ballotStatus);
  }

  // A review decision's options approve the page or request changes through the review service, so the page's state,
  // its banner and this decision stay in step (a bare ballot would leave the page behind).
  async reviewVerdict(option) {
    const review = this.review, to = VERDICT_STEPS[option];
    if (!review || !to || !this.reviewWritable || !review.next.includes(to)) return;
    const reviews = provider(this.plugin.app)?.reviews;
    if (reviews?.version !== 1) throw new Error("Update and enable Orbit Identity first.");
    this.busy = true;
    this.refresh();
    try {
      await reviews.transition(review.path, to, { expected: review.state });
      report(this.ballotStatus, t("Now {state}. The page banner is updated.", { state: t(to === "approved" ? "Approved" : "Changes requested") }));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  updateDirtyLabel() {
    if (!this.dirtyLabel) return;
    this.dirtyLabel.textContent = this.draft?.dirty ?
      t(this.draft.revision !== this.ownRevision ? "Unsaved answer kept. Your saved ballot changed elsewhere; review it before replacing it." : "Not saved yet") : "";
    this.dirtyLabel.hidden = !this.draft?.dirty || !this.draft?.choices.has("other");
  }

  updateBallot(values, tally, own, state) {
    const multiple = values.mode === "multiple", review = this.review;
    this.ballotHelp.textContent = t(state.stale ? "Provider unavailable. Any local draft is kept in this view." :
      state.conflict || state.diagnostics.length ? "Voting is read-only until the journal is repaired." :
      this.archived ? "This decision is archived. Unarchive it to vote again." :
      review ? review.state === "approved" ? "The page passed review. Reopen the review to change it."
        : !review.canReview ? "Only the page's reviewers give a verdict here." : "Choose Approve or Request changes; the page's review state and banner update too." :
      values.status === "draft" ? values.owner === this.actor ? "Voting has not started. Start it when the options are ready." : "Voting has not started yet." :
      values.status === "closed" ? "Voting has ended." :
      !this.actor ? "Refresh your Git identity in Orbit Identity to cast your own ballot." :
      !state.allowed ? "You are not in this decision's eligible logins. Results remain visible." :
      hasConflicts(own) ? "Your ballot has conflicts. Review More before saving." :
      multiple ? "Multiple choice · each click saves" : "Single choice · a click saves your vote");
    const leading = Math.max(0, ...Object.values(tally.counts || {}));
    for (const [id, view] of this.optionElements) {
      const selected = Boolean(this.draft?.choices.has(id));
      const count = tally.counts[id] || 0;
      view.control.disabled = review ? !this.reviewWritable || !review.next.includes(VERDICT_STEPS[id]) : !this.canEdit;
      view.control.setAttribute("aria-checked", String(selected));
      view.control.classList.toggle("is-selected", selected);
      view.control.classList.toggle("is-leading", count > 0 && count === leading);
      view.control.classList.toggle("is-outcome", values.status === "closed" && values.outcome === id);
      view.count.textContent = state.stale || state.conflict ? "—" : String(count);
      const share = tally.voters ? Math.round(count / tally.voters * 100) : 0;
      view.share.textContent = state.stale || state.conflict || !tally.voters ? "" : `${share}%`;
      view.fill.style.width = `${share}%`;
      view.voters.replaceChildren();
      const voters = tally.ballots.filter(ballot => ballot.choices.includes(id));
      view.voters.hidden = voters.length === 0;
      for (const ballot of voters) {
        const avatar = provider(this.plugin.app)?.renderPerson?.(view.voters, ballot.actor);
        // A ballot cast before the latest edit of the vote still counts; its avatar is marked until its voter confirms it.
        if (ballot.preEdit && avatar?.classList) {
          avatar.classList.add("is-pre-edit");
          avatar.title = t("{name} · cast before the edit", { name: personName(provider(this.plugin.app), ballot.actor) });
          avatar.setAttribute?.("aria-label", avatar.title);
        }
      }
    }
    this.otherField.hidden = !values.allowOther || !this.draft?.choices.has("other") || !this.canEdit;
    if (this.otherInput.value !== (this.draft?.otherText || "")) this.otherInput.value = this.draft?.otherText || "";
    this.otherInput.disabled = !this.canEdit;
    if (this.ownConflictRevision !== `${this.actor}:${this.ownRevision}`) {
      showConflicts(this.ownConflictEl, own, provider(this.plugin.app));
      this.ownConflictRevision = `${this.actor}:${this.ownRevision}`;
    }
    const conflict = hasConflicts(own);
    const resolvable = Object.keys(own?.conflicts || {}).every((name) => BALLOT_FIELDS.has(name));
    this.resolveField.hidden = !conflict;
    this.resolveCheck.checked = Boolean(this.draft?.resolve);
    this.resolveCheck.disabled = !this.canEdit || !resolvable;
    setLabel(this.saveButton, t(conflict ? "Resolve & save ballot" : "Save answer"));
    setLabel(this.withdrawButton, t(conflict ? "Resolve & withdraw" : "Withdraw"));
    const resolutionReady = !conflict || (resolvable && this.draft?.resolve);
    this.saveButton.disabled = !this.canEdit || !resolutionReady;
    this.withdrawButton.disabled = !this.canEdit || !own || (!conflict && own.values.withdrawn === true) || !resolutionReady;
    // A review verdict changes with the page's state, never by withdrawing it here.
    this.withdrawButton.hidden = !own || (!conflict && own.values.withdrawn === true) || values.status === "closed" || Boolean(review) || this.archived;
    const label = id => id === "other" ? t("Other") : values.options?.find((item) => item.id === id)?.label || historicLabel(this.lastDecision, id) || t("Unavailable option");
    // After an edit of the vote (decision format 2): a ballot the definition no longer counts says why and asks for a
    // new vote; one cast before the edit can be confirmed as it is with one click.
    const mine = !conflict && this.actor ? (tally.ballots || []).find(ballot => ballot.actor === this.actor) : null;
    const myVoid = !conflict && this.actor ? (tally.void || []).find(entry => entry.actor === this.actor) : null;
    const choiceText = own ? (own.values.choices || []).map(label).join(t(", ")) || t("None") : "";
    this.ballotSaved.textContent = conflict ? t(resolvable ?
      "Your conflicted ballot is excluded. Choose a complete replacement or explicitly withdraw it, then confirm resolution in More." :
      "This ballot has unsupported conflicting fields. It is read-only; repair the journal before saving.") :
      own?.values.withdrawn ? t("Your ballot was withdrawn. History is preserved.") :
      myVoid ? t(this.canEdit ? "Your vote is void: {reason}. Please vote again." : "Your vote is void: {reason}.", { reason: t(VOID_REASONS[myVoid.reason] || "it no longer fits the vote") }) :
      mine?.preEdit ? t("You voted before the edit: {choices}", { choices: choiceText }) :
      own ? t("You voted: {choices}", { choices: choiceText }) :
      this.canEdit ? t("You have not voted yet.") : "";
    this.ballotSaved.classList.toggle("is-warning", Boolean(myVoid));
    this.confirmButton.hidden = !mine?.preEdit || !this.canEdit || Boolean(review);
    this.confirmButton.disabled = !this.canEdit;
    this.ballotSaved.parentNode.hidden = !this.ballotSaved.textContent;
    this.updateDirtyLabel();
  }

  renderOther(tally) {
    this.otherResults.replaceChildren();
    const responses = tally.ballots.filter((ballot) => ballot.choices.includes("other"));
    this.otherResults.hidden = responses.length === 0;
    if (!responses.length) return;
    element(this.otherResults, "h3", t("Other answers"), "orbit-ui-modal-section-title");
    for (const response of responses) {
      const card = element(this.otherResults, "article", undefined, "orbit-decisions-response");
      person(card, provider(this.plugin.app), response.actor);
      element(card, "p", response.otherText, "orbit-decisions-prose");
    }
  }

  // Owner steps in the footer, from the vote's computed phase (`vote`): Start voting (draft), End voting (voting, before
  // its effective deadline: the result follows from the votes, a tie the owner breaks asks for the choice, and a vote
  // without votes or below its quorum shows why it cannot end), Reopen voting (ended or closed; after the deadline it asks
  // for a new one under decision format 2), Apply to task (a result to apply), Archive and Delete. Nothing is left to end
  // once the deadline passed. The context editor's draft is kept here too.
  updateOwner(values, api, unavailable, vote) {
    // The owner, or an admin on another member's decision (Identity 0.0.9).
    const owner = Boolean(this.manages);
    if (!this.ownerDraft || (!this.ownerDraft.dirty && this.ownerDraft.revision !== this.decisionRevision)) {
      this.ownerDraft = { rationale: values.rationale || "", dirty: false, revision: this.decisionRevision };
    }
    if (!this.ownerDraft.dirty) this.ownerDraft.rationale = values.rationale || "";
    if (this.rationaleInput.value !== this.ownerDraft.rationale) this.rationaleInput.value = this.ownerDraft.rationale;
    this.rationaleInput.disabled = this.contextSave.disabled = !this.canManage || unavailable;
    // A review decision opens and closes with its page's review steps, and an archived one only offers to unarchive it.
    const status = values.status, phase = vote?.phase || "", frozen = this.archived || Boolean(this.review);
    // Decision format 2: ending a running tie that someone else breaks ends voting now, and the vote waits for their
    // choice.
    const plan = owner && phase === "voting" && !unavailable && !frozen
      ? endPlan(this.lastDecision, vote, { actor: this.actor, tieBreaker: tieBreakerOf(api), review: Boolean(this.review), stopTie: Boolean(this.format2), admin: Boolean(this.asAdmin) }) : null;
    if (this.choosing && plan?.code !== "choose") this.choosing = false;
    if (this.reopening && !["ended", "closed"].includes(phase)) this.reopening = false;
    // Decision format 2: the owner edits a draft or an open vote in place (a closed one is reopened first). Before it, a
    // quiet line says that editing comes with format 2.
    const definable = owner && Boolean(this.format2) && ["draft", "open"].includes(status) && !frozen && !unavailable;
    this.canEditDefinition = definable && this.canManage;
    this.editButton.hidden = !definable || this.choosing || Boolean(this.editing);
    this.editButton.disabled = !this.canManage;
    this.editHint.hidden = !(owner && !this.format2 && this.teamKnown && ["draft", "open"].includes(status) && !frozen && !unavailable);
    this.editHint.textContent = this.editHint.hidden ? "" : t("Editing the question, options and voting rules turns on with decision format 2 (Orbit Identity settings → Team decisions).");
    this.renderTieChoice(values, plan);
    if (owner && api && !this.archived) this.renderDeleteButton(armedText(cascadeCounts(api, this.id)));
    this.deleteButton.hidden = !owner || this.archived;
    this.deleteButton.disabled = !this.canManageUngated;
    this.archiveButton.hidden = !owner || typeof api?.archive !== "function" || this.choosing || Boolean(this.archivedDerived);
    setLabel(this.archiveButton, t(this.archived ? "Unarchive" : "Archive"));
    const glyph = this.archiveButton.querySelector(".orbit-decisions-glyph");
    if (glyph && glyph.dataset.icon !== (this.archived ? "archive-restore" : "archive") && typeof setIcon === "function") {
      glyph.replaceChildren(); setIcon(glyph, this.archived ? "archive-restore" : "archive"); glyph.dataset.icon = this.archived ? "archive-restore" : "archive";
    }
    this.archiveButton.disabled = !this.canArchive || unavailable;
    // After its deadline an open vote is reopened by moving the deadline, which needs decision format 2; a closed one by
    // opening it again (under format 1 its ballots then stay closed when the deadline passed).
    const reopenable = phase === "closed" || (phase === "ended" && Boolean(this.format2));
    this.closeButton.hidden = !owner || frozen || this.choosing || this.reopening || !["draft", "voting"].includes(phase) && !reopenable;
    setLabel(this.closeButton, t(phase === "draft" ? "Start voting" : phase === "voting" ? "End voting" : "Reopen voting"));
    this.closeButton.classList.toggle("mod-primary", ["draft", "voting"].includes(phase));
    this.closeButton.classList.toggle("mod-quiet", !["draft", "voting"].includes(phase));
    const refused = Boolean(plan) && !plan.ok && plan.code !== "choose";
    this.closeButton.disabled = !this.canManage || unavailable || refused;
    // Beside End voting: why it cannot end now, or who breaks a tie it would stop.
    const reason = refused ? END_REASONS[plan.code] || "" : plan?.stop ? END_REASONS.tie : "";
    this.endReason.textContent = reason ? t(reason, { name: personName(api, plan?.decider) }) : "";
    this.endReason.hidden = !reason || this.closeButton.hidden;
    // A result to apply: one its owner recorded, or one the votes (or a tie-break) gave at the deadline.
    this.applyButton.hidden = !owner || !["ended", "closed"].includes(phase) || !vote?.outcome || !values.taskId || frozen;
    this.applyButton.classList.toggle("mod-primary", !this.applyButton.hidden);
    this.applyButton.disabled = !this.canManageUngated || unavailable;
    this.updateOwnerDraftLabel();
  }

  // A tie the owner breaks: the tied options, one button each; the one chosen becomes the result. No rationale is asked.
  renderTieChoice(values, plan) {
    const show = this.choosing && plan?.code === "choose", key = show ? JSON.stringify([plan.tied, values.options, this.canManage, language()]) : "";
    this.ownerEl.hidden = !show;
    if (this.tieKey === key) return;
    this.tieKey = key;
    clearMarkdown(this, this.ownerEl);
    this.ownerEl.replaceChildren();
    if (!show) return;
    element(this.ownerEl, "h3", t("Tied: choose the result"), "orbit-ui-modal-section-title");
    element(this.ownerEl, "p", t("These options have the most votes. You break the tie: the option you choose becomes the result."), "orbit-ui-field-help");
    const row = element(this.ownerEl, "div", undefined, "orbit-decisions-tie-options");
    this.tieButtons = plan.tied.map(id => {
      const control = kitButton(row, "", () => this.plugin.guard(() => this.endVoting(id), this.ownerStatus), { mods: ["small"] });
      // The button owns interaction; rendered links inside its label stay inert.
      control.labelEl.setAttribute("inert", "");
      renderMarkdown(this, control.labelEl, optionLabel(values, id), this.plugin.app, this.sourcePath);
      control.disabled = !this.canManage;
      return control;
    });
    element(row, "span", undefined, "orbit-ui-spacer");
    kitButton(row, "Cancel", () => { this.choosing = false; this.refresh(); this.closeButton?.focus?.(); }, { mods: ["quiet", "small"] });
  }

  updateOwnerDraftLabel() {
    if (!this.ownerDraftLabel) return;
    this.ownerDraftLabel.textContent = this.ownerDraft?.dirty && this.ownerDraft.revision !== this.decisionRevision ?
      t("Unsaved changes kept. The decision changed elsewhere; review it before saving.") : "";
    this.ownerDraftLabel.hidden = !this.ownerDraftLabel.textContent;
  }

  async saveBallot(withdrawn) {
    if (!this.canEdit || !this.actor || !this.draft || this.busy) return;
    const actor = this.actor;
    const draft = this.draft;
    const expected = this.ownRevision;
    const resolve = draft.resolve;
    const choices = withdrawn ? [] : [...draft.choices];
    const patch = {
      decisionId: this.id,
      choices,
      otherText: !withdrawn && choices.includes("other") ? draft.otherText : "",
      withdrawn,
    };
    if (!withdrawn && !choices.length) throw new Error("Choose at least one option before saving your ballot.");
    if (!withdrawn && choices.includes("other") && !patch.otherText.trim()) throw new Error("Type your Other response before saving.");
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No new ballot was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || hasConflicts(decision)) throw new Error("The decision is missing or conflicted. Refresh before voting.");
      const own = api.get("ballot", `${this.id}--${actor}`);
      if (revision(own) !== expected) throw new Error("Your saved ballot changed during this action. Review the refreshed ballot, then save again.");
      const conflicted = hasConflicts(own);
      if (conflicted && (!resolve || Object.keys(own.conflicts).some((name) => !BALLOT_FIELDS.has(name)))) {
        throw new Error("Review and explicitly confirm resolution of every conflicting ballot field first.");
      }
      await api.mutate("ballot", `${this.id}--${actor}`, patch, { resolve: conflicted && resolve });
      this.drafts.delete(actor);
      report(this.ballotStatus, t(withdrawn ? "Your ballot was withdrawn. History is preserved." : "Your vote was saved."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // Owner writes: "open" starts voting on a draft; "reopen" reopens a closed vote and clears its outcome, so its result
  // follows from the votes again (End voting, or its deadline).
  async saveOwner(mode) {
    if (!this.canManage || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      const patch = withMovedLinks(api, decision.values, { status: "open", ...(mode === "reopen" && decision.values.outcome ? { outcome: "" } : {}) });
      await queued(this.plugin, () => api.mutate("decision", this.id, patch, { expectedHeads: decision.heads }));
      const past = Boolean(decision.values.closesAt) && Date.parse(decision.values.closesAt) <= Date.now();
      report(this.ownerStatus, t(mode !== "reopen" ? "Voting started." : past ? "Voting reopened, but its deadline has passed: no new ballots can be cast, and the votes decide the result."
        : "Voting reopened. The original deadline still applies."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // Reopen voting on a vote that ended or that its owner closed. Before the deadline (or without one) it opens again as
  // it was; after the deadline, decision format 2 asks for a new deadline (ballots count only until then), and format 1
  // reopens a closed vote whose ballots then stay closed.
  startReopen() {
    const vote = this.vote, past = Boolean(vote?.deadline) && Date.parse(vote.deadline) <= Date.now();
    if (past && this.format2) {
      this.reopening = true;
      this.refresh();
      this.reopenDate?.focus?.();
      this.reopenEl?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    if (vote?.phase === "closed") void this.plugin.guard(() => this.saveOwner("reopen"), this.ownerStatus);
  }

  // The new deadline for reopening after the old one passed (decision format 2): a date picker and a time.
  renderReopen(values, vote, api) {
    const show = Boolean(this.reopening) && Boolean(this.format2) && ["ended", "closed"].includes(vote?.phase) && this.canManage;
    this.reopenEl.hidden = !show;
    const key = show ? JSON.stringify([vote.phase, vote.deadline, this.busy, language()]) : "";
    if (this.reopenKey === key) return;
    this.reopenKey = key;
    this.reopenEl.replaceChildren();
    if (!show) { this.reopenDate = null; return; }
    element(this.reopenEl, "h3", t("Reopen voting"), "orbit-ui-modal-section-title");
    element(this.reopenEl, "p", t("The deadline has passed. Choose a new one: ballots count until then, and the votes decide the result again."), "orbit-ui-field-help");
    const row = element(this.reopenEl, "div", undefined, "orbit-decisions-reopen-row");
    const day = new Date(Date.now() + 3 * 86400000);
    this.reopenDate = dateField(row, { value: localDate(day.toISOString()), label: t("Deadline"), className: "orbit-decisions-reopen-date" });
    this.reopenTime = element(row, "input", undefined, "orbit-decisions-reopen-time");
    this.reopenTime.type = "time"; this.reopenTime.value = "23:59"; this.reopenTime.setAttribute("aria-label", t("Time"));
    const actions = element(this.reopenEl, "div", undefined, "orbit-decisions-actions");
    element(actions, "span", undefined, "orbit-ui-spacer");
    kitButton(actions, "Cancel", () => { this.reopening = false; this.refresh(); this.closeButton?.focus?.(); }, { mods: ["quiet", "small"] });
    kitButton(actions, "Reopen voting", () => this.plugin.guard(() => this.saveReopen(), this.ownerStatus), { mods: ["primary", "small"] }).disabled = this.busy;
  }

  // Writes the reopening with the new deadline: the status and outcome of a closed vote, and the deadline (a definition
  // change, decision format 2), in one event.
  async saveReopen() {
    if (!this.canManage || this.busy || !this.reopenDate) return;
    const actor = this.actor, expected = this.decisionRevision;
    const closesAt = deadlineIso(this.reopenDate.value, this.reopenTime?.value || "23:59");
    if (!closesAt || Date.parse(closesAt) <= Date.now()) throw new Error("Choose a deadline in the future.");
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      if (teamOf(api).decisionFormat < 2) throw new Error(EDITING_OFF);
      const patch = withMovedLinks(api, decision.values, { ...(decision.values.status !== "open" ? { status: "open" } : {}), ...(decision.values.outcome ? { outcome: "" } : {}), closesAt });
      await queued(this.plugin, () => api.mutate("decision", this.id, patch, { expectedHeads: decision.heads }));
      this.reopening = false;
      report(this.ownerStatus, t("Voting reopened until {date}.", { date: dateLabel(closesAt) }));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // End voting before the deadline: the result follows from the votes (results.js). On a tie the owner breaks, the first
  // click shows the choice among the tied options and the second ends the vote with the chosen one. After the deadline
  // the owner who breaks a tie closes it with their choice here too (`choice`, from Tied: break the tie).
  async endVoting(choice = "") {
    if (!this.canManage || this.busy || !this.lastDecision) return;
    const actor = this.actor, decision = this.lastDecision, api = provider(this.plugin.app);
    if (!choice) {
      const plan = endPlan(decision, voteState(api, decision), { actor, tieBreaker: tieBreakerOf(api), review: Boolean(this.review), stopTie: Boolean(this.format2), admin: Boolean(this.asAdmin) });
      if (plan.code === "choose") { this.chooseTie(); return; }
      if (!plan.ok) throw endRefusal(plan, api);
    }
    this.busy = true;
    this.refresh();
    try {
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const ended = await this.plugin.endVote(this.id, { expectedHeads: decision.heads, choice, actor });
      this.choosing = false;
      const values = ended?.values || {};
      // Still open: a tie someone else breaks stopped voting (decision format 2) and waits for their choice.
      report(this.ownerStatus, values.status === "open" ? t("Voting stopped. {name} breaks the tie, and the vote ends with that choice.", { name: personName(api, tieBreakerOf(api) || values.owner) })
        : values.outcome ? t("Voting ended. Result: {label}", { label: plainLabel(optionLabel(values, values.outcome)) }) : t("Voting ended. The final counts are the result."));
    } catch (error) {
      // The votes changed into a tie the owner breaks: offer the choice instead of failing.
      if (error?.code === "choose") { this.busy = false; this.chooseTie(); return; }
      throw error;
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  chooseTie() {
    this.choosing = true;
    this.refresh();
    this.tieButtons?.find(control => !control.disabled)?.focus?.();
    this.ownerEl?.scrollIntoView?.({ block: "nearest" });
  }

  // The owner's context, saved against the displayed revision; an unsaved draft is kept when the decision changed.
  async saveContext() {
    if (!this.canManage || this.busy) return;
    const actor = this.actor, expected = this.decisionRevision, text = String(this.ownerDraft?.rationale ?? this.rationaleInput.value).trim();
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      if (text !== (decision.values.rationale || "")) await queued(this.plugin, () => api.mutate("decision", this.id, withMovedLinks(api, decision.values, { rationale: text }), { expectedHeads: decision.heads }));
      this.ownerDraft = null;
      this.editingContext = false;
      this.releaseKeys();
      report(this.contextStatus, t(text ? "Context saved." : "Context removed."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // Inline property edits by the owner save at once against the displayed revision.
  async saveOwnerField(name, value) {
    if (!this.canManage || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      if (name === "taskId" && value) checkTask(api, value);
      if ((decision.values[name] || { priority: "none", permission: "team" }[name] || "") === value) return;
      await queued(this.plugin, () => api.mutate("decision", this.id, withMovedLinks(api, decision.values, { [name]: value }), { expectedHeads: decision.heads }));
      report(this.ownerStatus, t("Saved."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // True deletion through Identity; the dialog closes afterwards and every view of it disappears.
  async deleteDecision() {
    if (!this.canManageUngated || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before deleting. Nothing was deleted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor)) throw new Error("Only the owner can delete this decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      await this.plugin.deleteDecision(this.id, decision.heads);
      this.closeDialog?.();
    } finally {
      this.busy = false;
      if (this.alive) this.refresh();
    }
  }

  // ----- Decision format 2: ballots after an edit, the tie-breaker's choice, links, and editing the vote -----

  // Ballots after an edit of an open vote: cast before the latest change of what it asks (still counted; their voters
  // are asked to check them) or void under the current definition (not counted), one row each with its mark.
  renderVotes(values, decision, tally, api) {
    const pre = (tally.ballots || []).filter(ballot => ballot.preEdit), voided = tally.void || [];
    const show = values.status === "open" && !this.review && (pre.length > 0 || voided.length > 0);
    this.votesEl.hidden = !show;
    const key = show ? JSON.stringify([pre.map(ballot => [ballot.actor, ballot.choices]), voided.map(entry => [entry.actor, entry.choices, entry.reason]), values.options, language()]) : "";
    if (this.votesKey === key) return;
    this.votesKey = key;
    this.votesEl.replaceChildren();
    if (!show) return;
    const head = element(this.votesEl, "div", undefined, "orbit-decisions-section-header");
    element(head, "h3", t("Votes to check"), "orbit-ui-modal-section-title");
    element(head, "span", t("The vote changed after these were cast."), "orbit-decisions-ballot-help");
    const list = element(this.votesEl, "div", undefined, "orbit-decisions-vote-rows");
    const label = id => id === "other" ? t("Other") : plainLabel(historicLabel(decision, id) || t("Unavailable option"), 48);
    const row = (entry, mark, tone, note = "") => {
      const line = element(list, "div", undefined, "orbit-decisions-vote-row");
      line.dataset.state = tone === "red" ? "void" : "pre-edit";
      person(line, api, entry.actor);
      element(line, "span", entry.choices.map(label).join(t(", ")), "orbit-decisions-vote-choices");
      chip(line, t(mark), tone);
      if (note) element(line, "span", note, "orbit-decisions-vote-note");
    };
    for (const entry of pre) row(entry, "Cast before the edit", "yellow");
    for (const entry of voided) row(entry, "Void", "red", t(VOID_REASONS[entry.reason] || "it no longer fits the vote"));
  }

  // A tie at the effective deadline (the computed state waits for a tie-break): the tie-breaker (the team's, else the
  // owner) sees only the tied options once the grace passed (a late ballot from another device can still arrive). The
  // owner's choice closes the vote; another tie-breaker's choice is a tie-break record (decision format 2) that every
  // device reads as the result. Before format 2 another tie-breaker cannot record one yet. Everyone else reads who breaks
  // it; a choice that counts shows with the result (renderOutcome).
  renderTieBreak(values, decision, vote, api, writable) {
    const waits = vote?.phase === "ended" && vote.waiting === "tiebreak" && !this.archived && !this.review;
    const tied = waits ? vote.result?.tied || [] : [], decider = tieBreakerOf(api) || values.owner, mine = Boolean(this.actor) && this.actor === decider;
    const records = this.actor === values.owner || (Boolean(this.format2) && typeof api?.tiebreak === "function");
    const ready = waits && tiebreakReady(vote), canBreak = waits && mine && records && writable && ready && tied.length > 0;
    this.tieBreakEl.hidden = !waits;
    const key = waits ? JSON.stringify([canBreak, mine, records, ready, tied, decider, values.options, this.busy, language()]) : "";
    if (this.tieBreakKey === key) return;
    this.tieBreakKey = key;
    clearMarkdown(this, this.tieBreakEl);
    this.tieBreakEl.replaceChildren();
    this.tieBreakButtons = undefined;
    if (!waits) return;
    element(this.tieBreakEl, "h3", t(mine ? "Tied: break the tie" : "Tied at the deadline"), "orbit-ui-modal-section-title");
    if (!mine) {
      element(this.tieBreakEl, "p", t("These options have the most votes. {name} breaks the tie, and the vote's result is their choice.", { name: personName(api, decider) }), "orbit-decisions-tiebreak-note");
      return;
    }
    if (!records) {
      element(this.tieBreakEl, "p", t("You break this tie once the team uses decision format 2 (Orbit Identity settings → Team decisions)."), "orbit-ui-field-help");
      return;
    }
    if (!ready) {
      element(this.tieBreakEl, "p", t("Voting just stopped, and a vote cast on another device may still arrive. You can break the tie from {time}.",
        { time: localTime(new Date(Date.parse(vote.deadline) + GRACE_MS).toISOString()) }), "orbit-ui-field-help");
      return;
    }
    element(this.tieBreakEl, "p", t(this.actor === values.owner ? "These options have the most votes. You break the tie: the option you choose becomes the result."
      : "These options have the most votes. As the team's tie-breaker you choose the result."), "orbit-ui-field-help");
    const row = element(this.tieBreakEl, "div", undefined, "orbit-decisions-tie-options");
    this.tieBreakButtons = tied.map(id => {
      const control = kitButton(row, "", () => this.plugin.guard(() => this.breakTie(id), this.ownerStatus), { mods: ["small"] });
      // The button owns interaction; rendered links inside its label stay inert.
      control.labelEl.setAttribute("inert", "");
      renderMarkdown(this, control.labelEl, optionLabel(values, id), this.plugin.app, this.sourcePath);
      control.disabled = this.busy;
      return control;
    });
  }

  // The tie-breaker's choice: the owner closes the vote with it; anyone else records a tie-break (decision format 2),
  // which every device reads as the result.
  async breakTie(choice) {
    if (this.busy) return;
    const actor = this.actor, values = this.lastDecision?.values || {};
    if (actor && actor === values.owner) return this.endVoting(choice);
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (typeof api.tiebreak !== "function") throw new Error("Update Orbit Identity to break ties.");
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. Nothing was recorded.");
      await api.tiebreak(this.id, choice);
      report(this.ownerStatus, t("Recorded: {label}. It is the vote's result.", { label: plainLabel(optionLabel(values, choice)) }));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // Resolve conflicts: two of the owner's devices changed the vote's status, result or deadline at once (results.js
  // repairable). Each conflicting field offers its versions and the value the votes give (the computed state of the vote
  // as both devices last had it open), which is chosen first; Resolve conflicts writes the choice with every conflicting
  // field. Only the owner sees it, and nothing repairs a conflict by itself.
  renderRepair(decision, api, writable) {
    const values = decision.values, show = Boolean(api) && Boolean(this.actor) && values.owner === this.actor && repairable(decision);
    this.repairEl.hidden = !show;
    if (!show) {
      if (this.repairKey) { this.repairKey = ""; this.repairDraft = null; clearMarkdown(this, this.repairEl); this.repairEl.replaceChildren(); }
      return;
    }
    const conflicts = decision.conflicts, recorded = revision(decision), multiple = values.mode === "multiple";
    const plan = repairPlan(decision, voteState(api, repairView(decision)));
    if (!plan) return;
    if (!this.repairDraft || this.repairDraft.revision !== recorded) this.repairDraft = { revision: recorded, ...plan.target };
    const draft = this.repairDraft;
    const key = JSON.stringify([recorded, draft, plan.target, writable, this.busy, language()]);
    if (this.repairKey === key) return;
    this.repairKey = key;
    clearMarkdown(this, this.repairEl);
    this.repairEl.replaceChildren();
    element(this.repairEl, "h3", t("Resolve conflicts"), "orbit-ui-modal-section-title");
    element(this.repairEl, "p", t("Your devices saved different versions of: {fields}. Choose what stays, or recompute it from the votes.",
      { fields: Object.keys(conflicts).map(field => t(REPAIR_LABELS[field])).join(t(", ")) }), "orbit-ui-field-help");
    // Each field's versions in a stable order: results as the options go (Other last), deadlines by time.
    const order = [...(values.options || []).map(item => item.id), "other"], rank = value => { const index = order.indexOf(value); return index < 0 ? order.length : index; };
    const versions = field => [...new Set([...(conflicts[field] || []).map(entry => entry.value), plan.target[field]].filter(value => typeof value === "string"))]
      .sort((a, b) => field === "outcome" ? rank(a) - rank(b) : field === "closesAt" ? (Date.parse(a) || 0) - (Date.parse(b) || 0) : 0);
    const label = (field, value) => field === "status" ? t(value === "closed" ? "Closed" : "Voting") : field === "closesAt" ? (value ? dateLabel(value) : t("No deadline"))
      : value ? plainLabel(optionLabel(values, value)) : t("No result");
    const summary = state => state.status === "closed" ? [t("Closed"), multiple ? t("final counts") : label("outcome", state.outcome)].join(" · ")
      : [t("Voting"), ...(state.closesAt ? [t("Closes {date}", { date: dateLabel(state.closesAt) })] : [])].join(" · ");
    const choose = (field, value) => {
      draft[field] = value;
      if (field === "status") draft.outcome = value === "closed" ? draft.outcome || plan.target.outcome || versions("outcome").find(Boolean) || "" : "";
      this.refresh();
    };
    const row = (field, choices, disabled = false) => {
      const line = element(this.repairEl, "div", undefined, "orbit-decisions-repair-row");
      const title = element(line, "span", t(REPAIR_LABELS[field]), "orbit-decisions-repair-label");
      title.id = uniqueId("orbit-decisions-repair");
      const group = element(line, "div", undefined, "orbit-ui-segmented orbit-decisions-repair-choices");
      group.setAttribute("role", "group"); group.setAttribute("aria-labelledby", title.id);
      for (const value of choices) {
        const control = button(group, label(field, value), () => choose(field, value));
        control.setAttribute("aria-pressed", String(draft[field] === value));
        control.disabled = disabled || !writable || this.busy;
      }
    };
    if (Object.hasOwn(conflicts, "status") || Object.hasOwn(conflicts, "outcome")) {
      row("status", ["open", "closed"]);
      if (!multiple) row("outcome", versions("outcome").filter(Boolean), draft.status !== "closed");
    }
    if (Object.hasOwn(conflicts, "closesAt")) row("closesAt", versions("closesAt"));
    element(this.repairEl, "p", t("From the votes: {state}", { state: summary(plan.target) }), "orbit-decisions-repair-note");
    const actions = element(this.repairEl, "div", undefined, "orbit-decisions-actions");
    const recompute = kitButton(actions, "Recompute from the votes", () => { Object.assign(draft, plan.target); this.refresh(); }, { icon: "refresh-cw", mods: ["quiet", "small"] });
    recompute.disabled = !writable || this.busy || REPAIRABLE.every(field => draft[field] === plan.target[field]);
    element(actions, "span", undefined, "orbit-ui-spacer");
    const resolve = kitButton(actions, "Resolve conflicts", () => this.plugin.guard(() => this.resolveConflict(), this.ownerStatus), { mods: ["primary", "small"] });
    resolve.disabled = !writable || this.busy || (draft.status === "closed" && !multiple && !draft.outcome);
  }

  // The owner's choice from Resolve conflicts, written with every conflicting field against the heads shown.
  async resolveConflict() {
    const decision = this.lastDecision, draft = this.repairDraft;
    if (!decision || !draft || this.busy || !repairable(decision)) return;
    const values = decision.values, target = { status: draft.status, outcome: draft.status === "closed" ? draft.outcome : "", closesAt: draft.closesAt };
    if (target.status === "closed" && values.mode !== "multiple" && !target.outcome) throw new Error("Choose a result for a closed vote.");
    const patch = {};
    for (const field of REPAIRABLE) if (Object.hasOwn(decision.conflicts, field) || (Object.hasOwn(values, field) && values[field] !== target[field])) patch[field] = target[field];
    this.busy = true;
    this.refresh();
    try {
      await this.plugin.repairVote(this.id, { expectedHeads: decision.heads, actor: this.actor, patch });
      this.repairDraft = null;
      report(this.ownerStatus, t("Conflict resolved."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // After an edit of the vote: the same choices cast again, so the ballot no longer predates the edit.
  async recastBallot() {
    if (!this.canEdit || !this.actor || this.busy) return;
    const actor = this.actor, expected = this.ownRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No new ballot was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || hasConflicts(decision)) throw new Error("The decision is missing or conflicted. Refresh before voting.");
      const own = api.get("ballot", `${this.id}--${actor}`);
      if (!own || hasConflicts(own) || own.values.withdrawn || revision(own) !== expected) throw new Error("Your saved ballot changed during this action. Review the refreshed ballot, then save again.");
      const { choices, otherText } = own.values;
      await api.mutate("ballot", own.id, { decisionId: this.id, choices: [...choices], otherText, withdrawn: false }, { expectedHeads: own.heads });
      this.drafts.delete(actor);
      report(this.ballotStatus, t("Your vote was saved."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // A decision that newer ones supersede says so first, with a link to the newer one.
  renderSuperseded(incoming) {
    const by = incoming.filter(entry => entry.relation === "supersedes"), first = by[0]?.record || null;
    this.supersededEl.hidden = !first;
    const key = first ? JSON.stringify([first.id, first.values?.title, by.length, language()]) : "";
    if (this.supersededKey === key) return;
    this.supersededKey = key;
    this.supersededEl.replaceChildren();
    if (!first) return;
    if (typeof setIcon === "function") setIcon(element(this.supersededEl, "span", undefined, "orbit-decisions-glyph"), "replace");
    const text = element(this.supersededEl, "div", undefined, "orbit-decisions-superseded-text");
    const link = element(text, "button", plainLabel(first.values?.title || t("Untitled decision"), 80), "orbit-decisions-inline-link");
    link.type = "button";
    link.addEventListener("click", () => this.plugin.guard(() => this.openOtherDecision(first.id), this.ownerStatus));
    sentence(text, by.length > 1 ? "Superseded by {title} and {count} more" : "Superseded by {title}", "title", link, { count: by.length - 1 });
  }

  openOtherDecision(id) {
    this.closeDialog?.();
    return this.plugin.openDecision(id);
  }

  // One link as the dialog lists it: its kind or relation, the target's title and state, and how to open it.
  linkRow(link, api, incoming = false, record = null) {
    const app = this.plugin.app, row = { kind: link.kind, target: link.target, relation: link.relation, incoming };
    if (link.kind === "task") {
      const task = api?.get?.("task", link.target), board = boardProvider(app);
      Object.assign(row, { label: "Task", tone: LINK_TONES.task, title: task ? taskItem(task).title : t("Unavailable task"), missing: !task, status: task ? statusChip(task) : null });
      if (task && board) row.open = () => board.openTask(link.target);
    } else if (link.kind === "page") {
      // A page that moved since it was linked shows and opens where it lives now; its row removes that link.
      const target = row.target = followPage(api, link.target), file = app.vault?.getAbstractFileByPath?.(target), slash = target.lastIndexOf("/");
      Object.assign(row, { label: "Page", tone: LINK_TONES.page, title: target.slice(slash + 1).replace(/\.md$/i, ""), meta: slash > 0 ? target.slice(0, slash) : "",
        missing: !(file instanceof TFile) });
      if (file instanceof TFile) row.open = async () => { await this.plugin.openPage(target); this.closeDialog?.(); };
    } else {
      const other = record || api?.get?.("decision", link.target);
      Object.assign(row, { label: incoming ? REVERSE_LABELS[link.relation] || "Related" : LINK_LABELS[link.relation] || "Related", tone: LINK_TONES[link.relation] || "gray",
        title: other ? plainLabel(other.values?.title || t("Untitled decision"), 120) : t("Unavailable decision"), missing: !other, status: other ? decisionChip(other, api) : null });
      if (other) row.open = () => this.openOtherDecision(link.target);
    }
    return row;
  }

  // Links: the tasks (taskId first), pages and decisions this decision links, then the decisions that link to it
  // (superseded by, follow-ups, related). Its owner adds links through the shared pickers and removes them with ×; the
  // other side's links are changed there.
  renderLinks(values, decision, api, incoming, writable) {
    const editable = writable && Boolean(this.format2) && Boolean(this.manages) && !this.archived && !this.review && !this.busy;
    const rows = [...outgoingLinks(values).map(link => this.linkRow(link, api)),
      ...incoming.map(entry => this.linkRow({ kind: "decision", target: entry.record.id, relation: entry.relation }, api, true, entry.record))];
    const show = rows.length > 0 || editable;
    this.linksEl.hidden = !show;
    const key = show ? JSON.stringify([rows, editable, language()]) : "";
    if (this.linksKey === key) return;
    this.linksKey = key;
    this.linksBody.replaceChildren();
    if (!show) return;
    const head = element(this.linksBody, "div", undefined, "orbit-decisions-section-header");
    element(head, "h3", t("Links"), "orbit-ui-modal-section-title");
    if (rows.length) element(head, "span", String(rows.length), "orbit-ui-count");
    if (editable) {
      const add = kitButton(head, "Add link", event => this.openLinkMenu(event, add), { icon: "plus", mods: ["quiet", "small"] });
      add.classList.add("orbit-decisions-link-add");
      add.setAttribute("aria-haspopup", "menu");
    }
    const list = element(this.linksBody, "div", undefined, "orbit-decisions-link-rows");
    if (!rows.length) element(list, "p", t("No links yet. Link the tasks, pages and decisions this vote belongs with."), "orbit-decisions-empty");
    for (const row of rows) {
      const line = element(list, "div", undefined, "orbit-decisions-link-row");
      line.dataset.kind = row.kind;
      chip(line, t(row.label), row.tone, "orbit-decisions-link-kind");
      const title = element(line, row.open ? "button" : "span", row.title, `orbit-decisions-link-title${row.missing ? " is-missing" : ""}`);
      if (row.open) { title.type = "button"; title.addEventListener("click", () => this.plugin.guard(row.open, this.linksStatus)); }
      if (row.meta) element(line, "span", row.meta, "orbit-decisions-link-meta");
      if (row.status) chip(line, row.status.text, row.status.tone, "orbit-decisions-link-status");
      if (editable && !row.incoming) iconButton(line, "x", t("Remove {name}", { name: row.title }),
        () => this.plugin.guard(() => this.changeLinks({ remove: [{ kind: row.kind, target: row.target }] }), this.linksStatus), "orbit-decisions-link-remove");
      // The other side's links keep the column of the remove buttons, so every state chip lines up.
      else if (editable) element(line, "span", undefined, "orbit-decisions-link-spacer");
    }
  }

  openLinkMenu(event, anchor) {
    if (typeof Menu !== "function") return;
    const menu = new Menu();
    const add = (title, icon, action) => menu.addItem(item => { item.setTitle(t(title)); item.setIcon?.(icon); item.onClick(() => { void this.plugin.guard(action, this.linksStatus); }); });
    add("Task…", "list-checks", () => this.pickLinkedTasks());
    add("Page…", "file-text", () => this.pickLinkedPages());
    menu.addSeparator();
    add("Supersedes a decision…", "replace", () => this.pickLinkedDecision("supersedes"));
    add("Follows a decision…", "corner-down-right", () => this.pickLinkedDecision("follows"));
    add("Related decision…", "link-2", () => this.pickLinkedDecision("related"));
    const box = anchor?.getBoundingClientRect?.();
    if (event && event.detail !== 0 && (event.clientX || event.clientY)) menu.showAtMouseEvent(event);
    else if (box) menu.showAtPosition({ x: box.left, y: box.bottom + 4 }, anchor.ownerDocument);
  }

  // The shared pickers; a refused write shows in the picker, which stays open.
  pickLinkedTasks() {
    const api = provider(this.plugin.app), linked = outgoingLinks(this.lastDecision?.values).filter(link => link.kind === "task").map(link => link.target);
    pickTasks(this.plugin.app, { tasks: safeList(api, "task").filter(task => !hasConflicts(task)), exclude: linked, multiple: true, title: t("Link tasks"), applyLabel: t("Link"),
      onApply: ids => this.changeLinks({ add: ids.map(target => ({ kind: "task", target, relation: "link" })) }) });
  }
  pickLinkedPages() {
    const linked = outgoingLinks(followedLinks(provider(this.plugin.app), this.lastDecision?.values)).filter(link => link.kind === "page").map(link => link.target);
    pickNotes(this.plugin.app, { exclude: linked, title: t("Link pages"),
      onApply: paths => this.changeLinks({ add: paths.map(target => ({ kind: "page", target, relation: "link" })) }) });
  }
  pickLinkedDecision(relation) {
    const api = provider(this.plugin.app), same = new Set(outgoingLinks(this.lastDecision?.values).filter(link => link.kind === "decision" && link.relation === relation).map(link => link.target));
    // A decision linked with another relation takes this one.
    pickDecision(this.plugin.app, { title: t(PICK_TITLES[relation]), decisions: safeList(api, "decision").filter(record => record.id !== this.id && !same.has(record.id)),
      onApply: id => this.changeLinks({ add: [{ kind: "decision", target: id, relation }] }) });
  }

  // Adds or removes links against the displayed revision (owner, decision format 2); taskId stays the first linked task.
  async changeLinks(change) {
    if (!this.canManage || this.busy) throw new Error("Only the owner can update a conflict-free decision.");
    const actor = this.actor, expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      if (teamOf(api).decisionFormat < 2) throw new Error(EDITING_OFF);
      // Against the pages' current paths, so a moved page's link is removed by its row and stored at its new path.
      const next = applyLinkChanges(followedLinks(api, decision.values), change, { taskExists: id => { const task = api.get("task", id); return Boolean(task) && !hasConflicts(task); } });
      if (next.links.length > MAX_LINKS) throw new Error("A decision links at most 50 tasks, pages and decisions.");
      const patch = linkPatch(decision.values, next);
      if (patch.taskId) checkTask(api, patch.taskId);
      if (Object.keys(patch).length) await queued(this.plugin, () => api.mutate("decision", this.id, patch, { expectedHeads: decision.heads }));
      report(this.linksStatus, t(change.remove?.length ? "Link removed." : "Linked."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // ----- Editing the vote -----
  // The owner's edit of a draft or open vote: the question in the header, then the options (a kept row keeps its option's
  // ID; drag a row by its handle, or press Alt+↑/↓ in it, to reorder), the rules and the voters, and what saving does to
  // the ballots cast. Saved as one patch of the changed fields against the revision shown when the edit began.
  startEdit() {
    if (!this.canEditDefinition || this.busy || this.editing || !this.lastDecision) return;
    if (this.editingContext) this.editContext(false);
    this.choosing = false;
    const decision = this.lastDecision;
    this.editing = { heads: [...decision.heads], revision: this.decisionRevision, rows: [] };
    this.buildEditForm(decision);
    this.holdKeys();
    this.refresh();
    this.titleInput.focus?.();
  }

  buildEditForm(decision) {
    const values = decision.values, editing = this.editing, app = this.plugin.app, form = this.editEl;
    this.titleInput.value = values.title || "";
    form.replaceChildren();
    const options = element(form, "div", undefined, "orbit-ui-field orbit-decisions-option-editor");
    const head = element(options, "div", undefined, "orbit-decisions-section-header");
    element(head, "span", t("Options"), "orbit-ui-field-label");
    element(head, "span", t("Drag to reorder, or press Alt+↑/↓"), "orbit-decisions-ballot-help");
    editing.list = element(options, "div", undefined, "orbit-decisions-option-rows is-sortable");
    for (const item of values.options || []) this.addEditRow(item.label, item.id);
    editing.addButton = kitButton(options, "Add option", () => this.addEditRow("", "")?.input.focus(), { icon: "plus", mods: ["quiet", "small", "flush"] });
    const grid = element(form, "div", undefined, "orbit-ui-form-grid orbit-decisions-create-grid");
    editing.mode = field(grid, "Voting mode", undefined, "select");
    option(editing.mode, "single", t("Single choice"));
    option(editing.mode, "multiple", t("Multiple choices"));
    editing.mode.value = values.mode === "multiple" ? "multiple" : "single";
    editing.mode.addEventListener("change", () => this.syncEditRows());
    // Deadline: a day from the date picker and, optionally, a time (the end of that day by default).
    const deadline = element(grid, "div", undefined, "orbit-ui-field orbit-decisions-field orbit-decisions-deadline-field");
    element(deadline, "span", t("Deadline"), "orbit-ui-field-label");
    const when = element(deadline, "div", undefined, "orbit-decisions-deadline-row");
    editing.deadline = dateField(when, { value: localDate(values.closesAt), placeholder: t("No deadline"), label: t("Deadline"),
      onChange: () => { editing.time.disabled = !editing.deadline.value; this.renderEditEffects(); } });
    editing.time = element(when, "input", undefined, "orbit-decisions-time-input");
    editing.time.type = "time";
    editing.time.value = localTime(values.closesAt) || "23:59";
    editing.time.setAttribute("aria-label", t("Time"));
    editing.time.disabled = !editing.deadline.value;
    editing.time.addEventListener("change", () => this.renderEditEffects());
    editing.quorum = field(grid, "Quorum", "Minimum counted voters before the vote can end. Zero means no minimum.");
    editing.quorum.type = "number";
    editing.quorum.min = "0";
    editing.quorum.step = "1";
    editing.quorum.value = String(values.quorum ?? 1);
    editing.quorum.addEventListener("input", () => this.renderEditEffects());
    editing.eligible = [...(values.eligible || [])];
    const voters = element(grid, "div", undefined, "orbit-ui-field is-wide orbit-decisions-participants");
    element(voters, "span", t("Eligible voters"), "orbit-ui-field-label");
    const people = element(voters, "div", undefined, "orbit-decisions-voter-picker");
    const renderVoters = () => {
      people.replaceChildren();
      const api = provider(app);
      for (const login of editing.eligible) person(people, api, login);
      if (!editing.eligible.length) element(people, "span", t("All identified members can vote"), "orbit-decisions-voter-hint");
      kitButton(people, editing.eligible.length ? "Change" : "Choose voters", () => api?.pickMembers?.(editing.eligible, selected => {
        editing.eligible = [...new Set(selected)];
        renderVoters();
        this.renderEditEffects();
      }), { icon: "users", mods: ["small"] });
    };
    renderVoters();
    editing.other = checkbox(form, "Allow Other with a written answer", values.allowOther !== false);
    editing.other.addEventListener("change", () => this.renderEditEffects());
    // What saving does to the ballots already cast, kept current while editing.
    editing.effects = element(form, "div", undefined, "orbit-decisions-edit-effects");
    editing.effects.setAttribute("role", "status");
    editing.status = feedbackLine(form);
    this.syncEditRows();
  }

  addEditRow(label, id, after = null) {
    const editing = this.editing;
    if (!editing || editing.rows.length >= 20) return null;
    const row = element(editing.list, "div", undefined, "orbit-decisions-option-row");
    const grip = element(row, "span", undefined, "orbit-decisions-drag");
    grip.setAttribute("aria-hidden", "true");
    grip.title = t("Drag to reorder");
    if (typeof setIcon === "function") setIcon(grip, "grip-vertical");
    element(row, "span", undefined, "orbit-decisions-option-mark");
    const input = element(row, "input");
    input.type = "text";
    input.value = label;
    const entry = { id, row, input };
    entry.remove = iconButton(row, "x", "Remove option", () => this.removeEditRow(entry));
    entry.remove.tabIndex = -1;
    input.addEventListener("input", () => this.renderEditEffects());
    input.addEventListener("keydown", event => {
      if (event.isComposing) return;
      if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) { event.preventDefault(); this.moveEditRow(entry, event.key === "ArrowUp" ? -1 : 1); }
      else if (event.key === "Enter" && !(event.metaKey || event.ctrlKey)) { event.preventDefault(); this.addEditRow("", "", entry)?.input.focus(); }
      else if (event.key === "Backspace" && !input.value && editing.rows.length > 2) { event.preventDefault(); this.removeEditRow(entry); }
    });
    // Drag and drop: a row drags only from its handle, so selecting text in its field keeps working.
    grip.addEventListener("pointerdown", () => { row.draggable = true; });
    grip.addEventListener("pointerup", () => { row.draggable = false; });
    row.addEventListener("dragstart", event => {
      editing.dragging = entry;
      row.classList.add("is-dragging");
      if (event.dataTransfer) { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", input.value); }
    });
    row.addEventListener("dragend", () => {
      row.draggable = false;
      row.classList.remove("is-dragging");
      editing.dragging = null;
      for (const item of editing.rows) delete item.row.dataset.drop;
    });
    row.addEventListener("dragover", event => {
      if (!editing.dragging || editing.dragging === entry) return;
      event.preventDefault();
      const box = row.getBoundingClientRect?.(), place = box && event.clientY > box.top + box.height / 2 ? "after" : "before";
      if (row.dataset.drop !== place) row.dataset.drop = place;
    });
    row.addEventListener("dragleave", () => { delete row.dataset.drop; });
    row.addEventListener("drop", event => {
      event.preventDefault();
      const moving = editing.dragging, place = row.dataset.drop;
      delete row.dataset.drop;
      if (!moving || moving === entry) return;
      editing.rows.splice(editing.rows.indexOf(moving), 1);
      editing.rows.splice(editing.rows.indexOf(entry) + (place === "after" ? 1 : 0), 0, moving);
      this.syncEditRows();
      moving.input.focus();
    });
    editing.rows.splice(after ? editing.rows.indexOf(after) + 1 : editing.rows.length, 0, entry);
    this.syncEditRows();
    return entry;
  }

  removeEditRow(entry) {
    const editing = this.editing;
    if (!editing || editing.rows.length <= 2) return;
    const index = editing.rows.indexOf(entry);
    editing.rows.splice(index, 1);
    entry.row.remove();
    this.syncEditRows();
    editing.rows[Math.max(0, index - 1)]?.input.focus();
  }

  moveEditRow(entry, step) {
    const rows = this.editing?.rows, index = rows ? rows.indexOf(entry) : -1, next = index + step;
    if (index < 0 || next < 0 || next >= rows.length) return;
    rows.splice(index, 1);
    rows.splice(next, 0, entry);
    this.syncEditRows();
    entry.input.focus();
  }

  // The rows in their order, numbered, with the marks of the voting mode, removal down to two and adding up to twenty.
  syncEditRows() {
    const editing = this.editing;
    if (!editing?.list) return;
    const shown = [...editing.list.children];
    if (shown.length !== editing.rows.length || editing.rows.some((entry, index) => shown[index] !== entry.row)) for (const entry of editing.rows) editing.list.appendChild(entry.row);
    editing.list.classList.toggle("is-multiple", editing.mode?.value === "multiple");
    editing.rows.forEach((entry, index) => {
      entry.input.placeholder = t("Option {number}", { number: index + 1 });
      entry.input.setAttribute("aria-label", t("Option {number}", { number: index + 1 }));
      entry.remove.disabled = editing.rows.length <= 2;
    });
    if (editing.addButton) editing.addButton.disabled = editing.rows.length >= 20;
    this.renderEditEffects();
  }

  // The edited definition, checked like a new decision's; options without an ID get IDs this decision never used. A
  // deadline shown to the minute keeps its stored value.
  editValues(decision = this.lastDecision) {
    const editing = this.editing, values = decision.values;
    const title = this.titleInput.value.trim();
    const rows = editing.rows.map(entry => ({ id: entry.id || undefined, label: entry.input.value.replace(/\s+/g, " ").trim() })).filter(row => row.label);
    const problem = checkVote(title, rows.map(row => row.label));
    if (problem) throw new Error(problem);
    const eligible = [...new Set(editing.eligible)];
    if (eligible.some(login => !validLogin(login))) throw new Error("Use valid GitHub logins for eligibility, not names or email addresses.");
    const quorum = Number(editing.quorum.value);
    if (!String(editing.quorum.value).trim() || !Number.isSafeInteger(quorum) || quorum < 0 || quorum > 10000) throw new Error("Quorum must be a nonnegative whole number.");
    checkQuorum(provider(this.plugin.app), quorum, eligible);
    const original = values.closesAt || "";
    let closesAt = deadlineIso(editing.deadline.value, editing.time.value);
    if (original && closesAt && Math.floor(Date.parse(original) / 60000) === Math.floor(Date.parse(closesAt) / 60000)) closesAt = original;
    if (closesAt !== original && closesAt && Date.parse(closesAt) <= Date.now()) throw new Error("Choose a deadline in the future.");
    return { title, options: assignOptionIds(decision, rows), mode: editing.mode.value === "multiple" ? "multiple" : "single", allowOther: editing.other.checked, eligible, quorum, closesAt };
  }

  // What saving does, kept current while editing: the ballots it voids (who and why), whether the voters are asked to
  // check their vote again, or that cast votes stay as they are.
  renderEditEffects() {
    const editing = this.editing, decision = this.lastDecision;
    if (!editing?.effects || !decision) return;
    const api = provider(this.plugin.app), box = editing.effects;
    let patch = null;
    try { patch = definitionChanges(decision.values, this.editValues(decision)); } catch (_) { patch = null; }
    const changed = Boolean(patch) && Object.keys(patch).length > 0, lines = [];
    // An invalid draft keeps Save available, so saving names the problem.
    this.editSaveButton.disabled = this.busy || (Boolean(patch) && !changed);
    if (changed) {
      const effects = editEffects(decision, safeList(api, "ballot"), patch);
      for (const reason of Object.keys(VOID_EFFECTS)) {
        const actors = effects.voided.filter(entry => entry.reason === reason).map(entry => entry.actor);
        if (actors.length) lines.push([t(VOID_EFFECTS[reason], { names: namesOf(api, actors) }), "warning"]);
      }
      if (effects.recheck && effects.counted.length) lines.push([t("The question, options, voting mode or Other change: everyone who voted ({count}) is asked to check their vote again.", { count: effects.counted.length }), ""]);
      if (effects.restored.length) lines.push([t("{names}: their votes count again.", { names: namesOf(api, effects.restored.map(entry => entry.actor)) }), ""]);
      if (!lines.length) lines.push([t("Votes already cast stay as they are."), ""]);
    } else if (patch) lines.push([t("Nothing has changed yet."), "muted"]);
    box.replaceChildren();
    const stale = editing.revision !== this.decisionRevision;
    box.hidden = !lines.length && !stale;
    if (lines.length) {
      element(box, "div", t("When you save"), "orbit-decisions-edit-effects-title");
      const list = element(box, "ul", undefined, "orbit-decisions-edit-effects-list");
      for (const [text, tone] of lines) { const item = element(list, "li", text); if (tone) item.dataset.tone = tone; }
    }
    // Another device changed the vote meanwhile: saving is refused, and the edit stays here until cancelled.
    if (stale) element(box, "p", t("This vote changed elsewhere since you started editing. Cancel and edit again to keep the newer version."), "orbit-decisions-edit-stale");
  }

  // Edit mode replaces the dialog's sections and footer (.is-editing); a vote that can no longer be edited (closed,
  // archived, or editing switched off) ends it with a note.
  renderEditMode(values, decision, unavailable) {
    if (this.editing && !this.busy && (!this.canEditDefinition || unavailable)) {
      this.editing = null;
      if (!this.editingContext) this.releaseKeys();
      report(this.ownerStatus, t("Editing stopped: this vote can no longer be edited."), "error");
    }
    const editing = Boolean(this.editing);
    this.root.classList.toggle("is-editing", editing);
    this.editEl.hidden = !editing;
    this.titleInput.hidden = !editing;
    this.titleEl.hidden = editing;
    this.editActions.hidden = !editing;
    if (!editing) { if (this.editEl.children.length) this.editEl.replaceChildren(); return; }
    this.renderEditEffects();
  }

  // An admin on another member's decision: whose decision a change goes to.
  renderAdminHint(values, api, writable) {
    const show = Boolean(this.asAdmin) && writable && !this.review;
    this.adminHint.hidden = !show;
    if (!show) return;
    const name = personName(api, values.owner);
    const text = this.editing || this.editingContext ? t("You are changing {name}'s decision as an admin.", { name })
      : t("As an admin, you can change {name}'s decision.", { name });
    if (this.adminHint.textContent !== text) this.adminHint.textContent = text;
  }

  cancelEdit() {
    if (!this.editing || this.busy) return;
    this.endEdit();
    this.editButton?.focus?.();
  }

  endEdit() {
    this.editing = null;
    if (!this.editingContext) this.releaseKeys();
    this.refresh();
  }

  async saveEdit() {
    const editing = this.editing;
    if (!editing || this.busy) return;
    if (!this.canManage) throw new Error("Only the owner can update a conflict-free decision.");
    const actor = this.actor;
    // The draft is checked first, so a problem leaves the form as it is.
    this.editValues();
    this.busy = true;
    this.editSaveButton.setAttribute("aria-busy", "true");
    this.refresh();
    let saved = null;
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (decision.archived || pageDeleted(this.plugin.app, decision)) throw new Error("This decision is archived. Restore it before changing it, voting or commenting.");
      if (!["draft", "open"].includes(decision.values.status)) throw new Error("Only a draft or an open vote can change. Reopen voting first.");
      if (teamOf(api).decisionFormat < 2) throw new Error(EDITING_OFF);
      if (!sameHeads(decision.heads, editing.heads)) throw new Error("This vote changed elsewhere since you started editing. Cancel and edit again to keep the newer version.");
      const patch = definitionChanges(decision.values, this.editValues(decision));
      if (Object.keys(patch).length) Object.assign(patch, withMovedLinks(api, decision.values, patch));
      if (Object.keys(patch).length) await queued(this.plugin, () => api.mutate("decision", this.id, patch, { expectedHeads: decision.heads }));
      saved = patch;
    } finally {
      this.busy = false;
      this.editSaveButton.removeAttribute("aria-busy");
      if (saved && this.editing === editing) this.endEdit(); else this.refresh();
    }
    report(this.ownerStatus, t(RECHECK.some(name => Object.hasOwn(saved, name)) ? "Saved. Everyone who voted is asked to check their vote again." : "Saved."));
    this.editButton?.focus?.();
  }
}

// A linked decision's state as a chip, from its computed state: Draft, Voting, Closed (also ended at its deadline),
// Conflict or Archived.
function decisionChip(record, api) {
  const state = record?.archived ? { label: "Archived", tone: "gray" } : stateLabel(voteState(api, record));
  return { text: t(state.label), tone: state.tone };
}

// The decision block inside a note: a compact card (status, question, counts, Vote and Open details). A decision that
// no longer exists leaves one muted line.
class DecisionCardChild extends MarkdownRenderChild {
  constructor(containerEl, plugin, id, sourcePath = "") {
    super(containerEl);
    this.plugin = plugin;
    this.id = id;
    this.sourcePath = sourcePath;
    this.discussionDrafts = new Map();
    this.alive = false;
  }

  onload() {
    this.alive = true;
    this.plugin.renderers.add(this);
    this.register(() => {
      this.alive = false;
      this.plugin.renderers.delete(this);
      clearTimeout(this.deadlineTimer);
      this.closeDiscussion();
      clearMarkdown(this, this.root);
      for (const node of [this.root, this.missingEl, this.discussionEl]) node?.remove();
    });
    this.buildShell();
    const soon = this.refreshSoon = frameBatched(() => this.refresh(), () => this.root?.ownerDocument?.defaultView);
    this.register(() => soon.cancel());
    for (const event of ["orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-language:changed", "orbit-identity:lifecycle"]) {
      this.registerEvent(this.plugin.app.workspace.on(event, soon));
    }
    this.refresh();
  }

  buildShell() {
    this.shellLanguage = language();
    this.titleId ||= uniqueId("orbit-decision-title");
    this.root = element(this.containerEl, "section", undefined, "orbit-ui-card orbit-decisions-card");
    this.root.setAttribute("aria-labelledby", this.titleId);
    const header = element(this.root, "div", undefined, "orbit-ui-card-header");
    this.statusEl = chip(header, "", "gray", "orbit-decisions-status");
    const heading = element(header, "div", undefined, "orbit-ui-card-heading");
    this.titleEl = element(heading, "div", t("Loading decision"), "orbit-ui-card-title orbit-decisions-question");
    this.titleEl.id = this.titleId;
    this.titleEl.setAttribute("role", "heading");
    this.titleEl.setAttribute("aria-level", "3");
    this.metaEl = element(heading, "div", undefined, "orbit-ui-meta orbit-decisions-card-meta");
    this.headerActions = element(header, "div", undefined, "orbit-ui-card-actions");
    const footer = element(this.root, "div", undefined, "orbit-decisions-card-footer");
    this.voteButton = kitButton(footer, "Vote", () => this.open({ ballot: true }), { icon: "vote", mods: ["primary", "small"] });
    this.detailsButton = kitButton(footer, "Open details", () => this.open(), { icon: "panel-right-open", mods: ["quiet", "small"] });
    this.missingEl = element(this.containerEl, "p", "", "orbit-decisions-missing");
    this.missingEl.hidden = true;
    // The thread and composer open inline, directly under the card.
    this.discussionEl = element(this.containerEl, "section", undefined, "orbit-decisions-discussion");
    this.mountDiscussion(true);
  }

  open(options = {}) {
    return this.plugin.guard(() => this.plugin.openDecision(this.id, options));
  }

  mountDiscussion(force = false) {
    if (!this.discussionEl) return;
    const api = commentsApi(this.plugin.app);
    if (!force && api === this.discussionApi) return;
    this.closeDiscussion();
    this.discussionEl.replaceChildren();
    this.discussionApi = api;
    if (!api) return;
    this.discussionCleanup = api.renderDiscussion(this.discussionEl, {
      app: this.plugin.app, owner: this, topicKind: "decision", topicId: this.id,
      sourcePath: this.sourcePath, drafts: this.discussionDrafts, notify: () => this.refresh(),
    });
    if (this.discussionCleanup?.toggle) this.headerActions.appendChild(this.discussionCleanup.toggle);
  }

  closeDiscussion() {
    this.discussionCleanup?.();
    this.discussionCleanup = null;
  }

  refresh() {
    if (!this.alive) return;
    if (this.shellLanguage !== language()) {
      this.closeDiscussion();
      clearMarkdown(this, this.root);
      for (const node of [this.root, this.missingEl, this.discussionEl]) node.remove();
      this.buildShell();
    }
    const app = this.plugin.app, api = provider(app);
    let decision = null, ballots = [];
    try { decision = effective(app, api?.get("decision", this.id)) || null; ballots = decision ? api.list("ballot") : []; } catch (_) { decision = null; }
    this.root.hidden = this.discussionEl.hidden = !decision;
    this.missingEl.hidden = Boolean(decision);
    if (!decision) {
      // A settled decision in a history pack loads in the background; the change event renders it.
      const cold = Boolean(api) && !api.errors().length && coldDecision(api, this.id), warmError = cold ? this.plugin.warmErrors?.get?.(this.id) : "";
      if (cold && !warmError) this.plugin.warmDecision?.(this.id);
      this.missingEl.classList.toggle("is-loading", cold && !warmError);
      this.missingEl.textContent = warmError ? t("This decision's older history could not be loaded: {message}", { message: warmError })
        : t(!api ? "Enable Orbit Identity to show this decision." : api.errors().length ? "Decision unavailable" : cold ? "Loading decision" : "This decision was deleted.");
      return;
    }
    const values = decision.values, conflict = hasConflicts(decision), archived = Boolean(decision.archived);
    // The vote as every device computes it now: a vote past its effective deadline reads as closed, with its result.
    const vote = voteState(api, decision), shown = shownValues(values, vote), tally = !conflict ? vote?.tally || null : null;
    const state = archived ? { state: "archived", label: "Archived", tone: "gray" } : stateLabel(vote);
    renderMarkdown(this, this.titleEl, values.title || t("Decision"), app, this.sourcePath);
    this.statusEl.textContent = t(state.label);
    this.statusEl.dataset.tone = state.tone;
    this.statusEl.dataset.state = state.state;
    this.root.dataset.state = state.state;
    // An archived decision reads like the dialog: results and the thread stay, without vote or comment controls.
    this.root.dataset.archived = this.discussionEl.dataset.archived = String(archived);
    this.root.classList.toggle("is-muted", shown.status === "closed" || archived);
    this.metaEl.replaceChildren();
    if (archived) element(this.metaEl, "span", archivedText(api, decision.archived), "orbit-decisions-archived-note");
    const note = archived ? null : stateNote(vote, api, decision);
    if (note) chip(this.metaEl, note.text, note.tone);
    else if (vote?.deadline && ["draft", "voting", "ended"].includes(vote.phase)) element(this.metaEl, "span", t(vote.phase === "ended" ? "Ended {date}" : "Closes {date}", { date: dateLabel(vote.deadline) }));
    if (tally && shown.status !== "draft") {
      const total = values.eligible?.length || 0;
      element(this.metaEl, "span", total ? t("{count} of {total} voted", { count: tally.voters, total }) : t("{count} voted", { count: tally.voters }));
    }
    if (shown.status === "closed" && shown.outcome) {
      const label = values.options?.find(item => item.id === shown.outcome)?.label || t(shown.outcome === "other" ? "Other" : "Unavailable outcome");
      chip(this.metaEl, t("Outcome: {label}", { label }), "green");
    } else if (shown.status === "closed" && values.mode === "multiple" && tally) {
      // A multiple-choice vote's result is its final counts.
      chip(this.metaEl, t("Result: {counts}", { counts: countsLine(values, tally) }), "green");
    } else if (vote?.phase === "voting" && tally && voteResult(values, tally).tied?.length) chip(this.metaEl, t("Tied"), "orange");
    // A newer decision supersedes this one (decision format 2).
    const superseded = linksTo(safeList(api, "decision"), this.id).find(entry => entry.relation === "supersedes");
    if (superseded) element(this.metaEl, "span", t("Superseded by {title}", { title: plainLabel(superseded.record.values?.title || t("Untitled decision"), 60) }), "orbit-decisions-superseded-note");
    const priority = priorityOf(values);
    if (priority !== "none" && shown.status !== "closed") chip(this.metaEl, t(PRIORITY_LABELS[priority]), PRIORITY_TONES[priority]);
    const actor = api.getActor(), own = actor ? api.get("ballot", `${this.id}--${actor}`) : null;
    const canVote = !archived && Boolean(tally) && vote?.phase === "voting" && Boolean(actor) && !api.errors().length && (!values.eligible?.length || values.eligible.includes(actor));
    this.voteButton.hidden = !canVote;
    // Only a vote still to cast is the card's primary action; after an edit of the vote, so is a ballot that it voids
    // or that predates it (decision format 2).
    const voted = Boolean(own) && !own.values.withdrawn;
    const recheck = Boolean(actor) && Boolean(tally) && ((tally.void || []).some(entry => entry.actor === actor) || (tally.ballots || []).some(ballot => ballot.actor === actor && ballot.preEdit));
    setLabel(this.voteButton, t(recheck ? "Check your vote" : voted ? "Change vote" : "Vote"));
    this.voteButton.classList.toggle("mod-primary", !voted || recheck);
    this.mountDiscussion();
    this.discussionCleanup?.refresh?.();
    // The card follows the vote at its effective deadline (a moved deadline is computed again then).
    clearTimeout(this.deadlineTimer);
    const remaining = Date.parse(vote?.deadline || "") - Date.now();
    if (vote?.phase === "voting" && remaining > 0) this.deadlineTimer = setTimeout(() => this.refresh(), Math.min(remaining + 25, 2147483647));
  }
}

// commentId: the dialog opens with its discussion scrolled to that comment and flashed (navigation from Notify, Board
// and Comments).
class DecisionModal extends Modal {
  constructor(plugin, id, { discussion = false, ballot = false, commentId = "" } = {}) {
    super(plugin.app);
    this.plugin = plugin;
    this.id = id;
    this.discussion = discussion;
    this.ballot = ballot;
    this.commentId = typeof commentId === "string" ? commentId : "";
  }

  onOpen() {
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "mod-wide", "orbit-decisions-modal", "orbit-decisions-reader-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    this.contentEl.classList.add("orbit-decisions-dialog");
    this.child = new DecisionRenderChild(this.contentEl, this.plugin, this.id, "", { dialog: true, close: () => this.close() });
    this.child.load();
    // Named by the visible question. Comments stay inline in this dialog.
    if (this.child.titleId) this.modalEl.setAttribute("aria-labelledby", this.child.titleId);
    if (this.commentId) this.child.focusComment?.(this.commentId);
    else if (this.discussion) this.child.discussionCleanup?.open?.({ scroll: true });
    if (this.ballot && !this.commentId) this.child.focusBallot?.();
    // Key names are identifiers, not UI text.
    if (typeof this.scope?.register === "function") this.scope.register(["Mod"], "Enter", () => { this.child?.runPrimary?.(); return false; });
  }

  onClose() {
    this.child?.unload();
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

// Browse decisions: active and closed groups of rows; a row opens the decision. Opening by pasted reference stays secondary.
class OpenDecisionModal extends Modal {
  constructor(plugin, initial = "") {
    super(plugin.app);
    this.plugin = plugin;
    this.initial = initial;
  }

  onOpen() {
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "orbit-decisions-modal", "orbit-decisions-list-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    const hero = element(this.contentEl, "header", undefined, "orbit-ui-modal-hero");
    element(hero, "h2", t("Decisions"), "orbit-decisions-dialog-title");
    this.countEl = element(hero, "p", "", "orbit-ui-meta");
    this.markdownOwner = new Component();
    this.markdownOwner.load();
    this.feedback = feedbackLine(this.contentEl);
    this.listEl = element(this.contentEl, "div", undefined, "orbit-decisions-list");
    // Pasting a reference stays available but secondary; the list never fills in raw IDs.
    const advanced = advancedSection(this.contentEl, "Open by reference");
    advanced.open = Boolean(this.initial);
    const input = field(advanced, "Decision ID or reference", "Paste a UUID, the JSON reference, or a complete orbit-decision fence.", "textarea");
    input.rows = 3;
    input.value = this.initial;
    kitButton(advanced, "Open decision", () => this.plugin.guard(() => {
      const id = referenceId(input.value);
      this.close();
      this.plugin.openDecision(id);
    }, this.feedback), { mods: ["small"] });
    this.refs = ["orbit-collab:changed", "orbit-identity:changed", "orbit-language:changed", "orbit-identity:lifecycle"]
      .map((name) => this.app.workspace?.on?.(name, () => this.renderList())).filter(Boolean);
    this.renderList();
    if (this.initial) input.focus();
  }

  // Active (draft and voting) and closed groups, one level, counted; closed starts folded. Settled decisions that wait in
  // history packs load on request from one quiet row at the end, as on the Board.
  renderList() {
    if (!this.listEl) return;
    const api = provider(this.app);
    let records = [];
    try { records = api ? api.list("decision").map(record => effective(this.app, record)) : []; } catch (error) { report(this.feedback, errorMessage(error), "error"); }
    const older = olderDecisions(api);
    const signature = JSON.stringify([language(), Boolean(api), older, Boolean(this.loadingOlder), records.map((record) => [record.id, record.heads, record.values, hasConflicts(record), Boolean(record.archived), record.archived?.derived || ""])]);
    if (signature === this.signature) return;
    this.signature = signature;
    clearMarkdown(this.markdownOwner, this.listEl);
    this.listEl.replaceChildren();
    this.countEl.textContent = api ? t("{count} decisions", { count: records.length }) : "";
    if (!api) { element(this.listEl, "p", t("Enable Orbit Identity with API v1, then refresh this decision."), "orbit-decisions-empty"); return; }
    if (!records.length && !older) { element(this.listEl, "p", t("No decisions yet. Type /decision in a note to start one."), "orbit-decisions-empty"); return; }
    if (records.length) this.renderGroups(records, api);
    if (older) this.olderRow(older, api);
  }

  renderGroups(records, api) {
    // Archived decisions are listed apart, in their own group that starts folded.
    const live = records.filter(record => !record.archived), archived = records.filter(record => record.archived);
    // From the computed state: a vote that ended at its deadline is closed like one its owner ended.
    this.votes = new Map(live.map(record => [record.id, voteState(api, record)]));
    const ended = record => ["ended", "closed"].includes(this.votes.get(record.id)?.phase) && !hasConflicts(record);
    const active = live.filter(record => !ended(record)), closed = live.filter(ended);
    // Newest first (0.1.0): active decisions by priority, then the latest change; closed ones by when voting ended;
    // archived ones by when they were archived. The title breaks ties.
    const time = value => { const at = Date.parse(value || ""); return Number.isFinite(at) ? at : 0; };
    const changedAt = record => Math.max(0, ...(Array.isArray(record.history) ? record.history : []).map(event => time(event?.at)));
    const endedAt = record => {
      const closes = (Array.isArray(record.history) ? record.history : []).filter(event => event?.patch && Object.hasOwn(event.patch, "status")).map(event => time(event.at));
      if (record.values?.status === "closed" && closes.length) return Math.max(...closes);
      return time(this.votes.get(record.id)?.deadline) || changedAt(record);
    };
    const archivedAt = record => time(record.archived?.at) || changedAt(record);
    const byTitle = (left, right) => String(left.values?.title || "").localeCompare(String(right.values?.title || ""));
    const orders = {
      active: (left, right) => PRIORITY_RANK[priorityOf(left.values)] - PRIORITY_RANK[priorityOf(right.values)] || changedAt(right) - changedAt(left) || byTitle(left, right),
      closed: (left, right) => endedAt(right) - endedAt(left) || byTitle(left, right),
      archived: (left, right) => archivedAt(right) - archivedAt(left) || byTitle(left, right),
    };
    const state = this.plugin.listState ||= new Map();
    this.reviews = reviewsByDecision(this.app);
    for (const [key, label, list, defaultOpen] of [["active", "Active decisions", active, true], ["closed", "Closed", closed, false], ...(archived.length ? [["archived", "Archived", archived, false]] : [])]) {
      const details = element(this.listEl, "details", undefined, "orbit-ui-section orbit-decisions-group");
      details.open = state.has(key) ? state.get(key) : defaultOpen;
      details.addEventListener("toggle", () => state.set(key, details.open));
      const summary = element(details, "summary", undefined, "orbit-ui-section-header");
      element(summary, "span", t(label), "orbit-ui-section-title");
      element(summary, "span", String(list.length), "orbit-ui-count");
      const rows = element(details, "div", undefined, "orbit-decisions-rows");
      for (const record of list.sort(orders[key])) this.renderRow(rows, record, api);
      if (!list.length) element(rows, "p", t(key === "active" ? "No active decisions." : "No closed decisions yet."), "orbit-decisions-empty");
    }
  }

  // One quiet full-width row loads the packed decisions for this session; the list re-renders from the change event.
  olderRow(count, api) {
    const row = element(this.listEl, "button", undefined, "orbit-ui-btn mod-quiet orbit-decisions-older");
    row.type = "button";
    if (typeof setIcon === "function") setIcon(element(row, "span", undefined, "orbit-decisions-glyph"), this.loadingOlder ? "loader" : "history");
    element(row, "span", t(this.loadingOlder ? "Loading…" : "Show {count} older decisions", { count }), "orbit-decisions-button-label");
    row.setAttribute("aria-busy", String(Boolean(this.loadingOlder)));
    if (this.loadingOlder) row.setAttribute("aria-disabled", "true");
    row.addEventListener("click", () => {
      if (this.loadingOlder) return;
      this.loadingOlder = true;
      this.renderList();
      void this.plugin.guard(async () => {
        if (typeof api.thaw !== "function") throw new Error("Update Orbit Identity to load older decisions.");
        try { await api.thaw({ kind: "decision" }); } finally { this.loadingOlder = false; this.renderList(); }
      }, this.feedback);
    });
  }

  // Row: status chip | title | priority | people | quiet actions. The whole row opens the decision.
  renderRow(parent, record, api) {
    const values = record.values || {};
    const vote = this.votes?.get(record.id) ?? voteState(api, record);
    const state = record.archived ? { state: "archived", label: "Archived", tone: "gray" } : stateLabel(vote);
    const note = record.archived ? null : stateNote(vote, api, record);
    const review = this.reviews?.get(record.id) || null;
    const row = element(parent, "div", undefined, "orbit-decisions-row");
    row.dataset.state = state.state;
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    chip(row, t(state.label), state.tone, "orbit-decisions-status");
    if (note) chip(row, note.text, note.tone, "orbit-decisions-state-note");
    if (review) chip(row, t("Page review"), "cyan", "orbit-decisions-review-chip");
    const title = element(row, "div", undefined, "orbit-decisions-row-title");
    // Rendered links must not act inside the row; the row and its icons own interaction.
    title.setAttribute("inert", "");
    renderMarkdown(this.markdownOwner, title, values.title || t("Conflicted decision"), this.app);
    const priority = priorityOf(values);
    if (priority !== "none" && state.state !== "closed") chip(row, t(PRIORITY_LABELS[priority]), PRIORITY_TONES[priority], "orbit-decisions-priority");
    const people = element(row, "div", undefined, "orbit-decisions-people");
    const logins = [...new Set([values.owner, ...(values.eligible || [])].filter(Boolean))];
    for (const login of logins.slice(0, 3)) api.renderPerson?.(people, login);
    if (logins.length > 3) element(people, "span", `+${logins.length - 3}`, "orbit-decisions-more");
    const actions = element(row, "div", undefined, "orbit-decisions-row-actions");
    const open = (options) => this.plugin.guard(() => { this.close(); this.plugin.openDecision(record.id, options); }, this.feedback);
    // History: a review decision's is its page's review trajectory, any other decision's its change history.
    if (review) iconButton(actions, "git-graph", "Review trajectory", () => this.plugin.guard(() => { this.close(); return openTrajectory(this.app, review.path); }, this.feedback));
    else iconButton(actions, "git-graph", "Change history", () => this.plugin.guard(async () => { this.close(); this.plugin.track?.(await openDecisionHistory(this.app, record.id)); }, this.feedback));
    iconButton(actions, "message-square", "Discussion", () => open({ discussion: true }));
    iconButton(actions, "copy", "Copy reference", () => this.plugin.guard(async () => {
      await this.plugin.copy(decisionBlock(record.id));
      report(this.feedback, t("Copied decision reference."));
    }, this.feedback));
    row.addEventListener("click", () => open());
    row.addEventListener("keydown", (event) => { if ((event.key === "Enter" || event.key === " ") && event.target === row) { event.preventDefault(); open(); } });
  }

  onClose() {
    for (const ref of this.refs || []) this.app.workspace?.offref?.(ref);
    this.refs = [];
    this.markdownOwner?.unload();
    this.listEl = null;
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

// The note and editor a new vote goes into. `range` replaces those lines instead of the selection (a selected list
// becomes the vote, `replace: true`); every later insertion checks that the note and its text are still the same.
function captureSource(app, editor, context, { range = null, replace = false } = {}) {
  const file = context.file;
  if (file && (!safePath(file.path) || archivedPath(file.path, app))) throw new Error("Protected or unsafe note paths cannot receive collaboration blocks.");
  if (!file || file.extension !== "md") throw new Error("Open a Markdown note before inserting a decision.");
  const source = {
    editor, context, file, path: file.path, text: editor.getValue(), replace,
    from: { ...(range?.from || editor.getCursor("from")) }, to: { ...(range?.to || editor.getCursor("to")) },
  };
  source.assertCurrent = () => {
    if (context.file !== file || file.path !== source.path || context.editor !== editor ||
        app.vault.getAbstractFileByPath(source.path) !== file || editor.getValue() !== source.text ||
        !app.workspace.getLeavesOfType("markdown").some((leaf) => leaf.view.editor === editor && leaf.view.file === file)) {
      throw new Error("The original note or editor changed. Nothing was inserted into another note.");
    }
  };
  return source;
}

// Where a command puts a new vote: on the cursor's line when it is empty, else below the cursor's line, or below a
// selection (the selected text stays): never inside a line and never over selected text. Like the slash menu, never in
// front matter, a code block or a comment.
function commandSource(app, editor, context) {
  const from = editor.getCursor("from"), to = editor.getCursor("to");
  const selected = from.line !== to.line || from.ch !== to.ch;
  // A selection that ends at the start of a line ends on the line before it.
  const line = selected ? (to.ch === 0 && to.line > from.line ? to.line - 1 : to.line) : from.line;
  const text = editor.getLine(line), empty = !selected && !text.trim();
  const at = empty ? { line, ch: 0 } : { line, ch: text.length };
  if (blockedAt(editor.getRange({ line: 0, ch: 0 }, at))) throw new Error("A vote cannot go into front matter, a code block or a comment. Move the cursor and try again.");
  return captureSource(app, editor, context, { range: { from: at, to: at } });
}

// The block goes in with one editor change (Cmd+Z restores what it replaced, but the vote stays), then the cursor moves
// below it so the card renders. Returns where it went, so Undo in the notice can take it out again: {path, block,
// inserted, replaced} with the exact text inserted and the text it replaced.
function insertBlock(source, id) {
  source.assertCurrent();
  const editor = source.editor, block = decisionBlock(id);
  // A list replaced at the end of the note gets a line below it, so the cursor can leave the block and the card renders.
  const last = source.replace && source.to.line >= (editor.lineCount?.() ?? Infinity) - 1;
  // On an empty line that already follows a blank line (or the top), the block needs no blank line of its own above it.
  const line = source.from.line, spaced = !source.replace && source.from.ch === 0 && !editor.getLine(line).trim() && (line === 0 || !editor.getLine(line - 1).trim());
  const text = source.replace ? `${block}${last ? "\n" : ""}` : `${spaced ? "" : "\n"}${block}\n`;
  let replaced = "";
  try { replaced = editor.getRange?.(source.from, source.to) ?? ""; } catch (_) { replaced = ""; }
  editor.replaceRange(text, source.from, source.to);
  try {
    const below = source.from.line + (source.replace || spaced ? 3 : 4);
    editor.setCursor({ line: Math.min(below, Math.max(0, (editor.lineCount?.() ?? below + 1) - 1)), ch: 0 });
    editor.focus?.();
  } catch (_) { /* The block is in; only the cursor stayed. */ }
  return { path: source.path, block, inserted: text, replaced };
}

// Takes a vote's block out of its note again, restoring the text it replaced (a list that became the vote): in the note's
// open editor when there is one (editor undo brings it back), else in the file. The block names its vote's ID, so its
// text is unique; when the text around it changed, only the block goes.
async function removePlacement(app, placement) {
  const { path, block, inserted, replaced } = placement;
  const tries = [[inserted, replaced], [`${block}\n`, ""], [block, ""]];
  const view = app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).find(item => item?.file?.path === path && item.editor);
  if (view) {
    const editor = view.editor, text = editor.getValue();
    for (const [needle, replacement] of tries) {
      const index = text.indexOf(needle);
      if (index < 0 || text.indexOf(needle, index + 1) >= 0) continue;
      editor.replaceRange(replacement, editor.offsetToPos(index), editor.offsetToPos(index + needle.length));
      return;
    }
    throw new Error("The vote's block is no longer in the note.");
  }
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error("The note is no longer there.");
  let removed = false;
  await app.vault.process(file, text => {
    for (const [needle, replacement] of tries) {
      const index = text.indexOf(needle);
      if (index < 0) continue;
      removed = true;
      return text.slice(0, index) + replacement + text.slice(index + needle.length);
    }
    return text;
  });
  if (!removed) throw new Error("The vote's block is no longer in the note.");
}

// Back to the editor as it was: focus and the original cursor or selection.
function restoreEditor(source) {
  try { source.editor.focus?.(); source.editor.setSelection?.(source.from, source.to); } catch (_) { /* The note closed. */ }
}

// The screen rectangle of a position in Obsidian's CodeMirror editor (editor.cm), else near the editor's top.
function cursorRect(editor, pos) {
  try {
    const view = editor?.cm, rect = view?.coordsAtPos?.(editor.posToOffset(pos));
    if (rect) return rect;
    const box = view?.contentDOM?.getBoundingClientRect?.();
    if (box) return { left: box.left + 24, top: box.top + 24, bottom: box.top + 24 };
  } catch (_) { /* Fall back to the window. */ }
  return null;
}

// The slash menu at the start of a line: /投票 or /vote starts a quick vote in place, /决策 or /decision opens the full
// dialog; a bare "/" offers both.
const SLASH_COMMANDS = Object.freeze([
  Object.freeze({ id: "vote", names: ["vote", "投票"], title: "Start a vote", note: "Question and options, right here", icon: "vote" }),
  Object.freeze({ id: "decision", names: ["decision", "决策"], title: "New decision…", note: "Every setting in one dialog", icon: "scale" }),
]);
const slashMatches = query => SLASH_COMMANDS.filter(command => command.names.some(name => name.startsWith(String(query || "").toLowerCase())));

class DecisionSlashSuggest extends EditorSuggest {
  constructor(app, plugin) { super(app); this.plugin = plugin; }
  onTrigger(cursor, editor, file) {
    if (!file || !safePath(file.path) || archivedPath(file.path, this.app)) return null;
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    const match = /^\s*\/([^\s/]{0,12})$/.exec(before);
    if (!match || !slashMatches(match[1]).length) return null;
    // The block takes this line: never inside front matter, a code block or a comment (HTML or %%).
    if (blockedAt(editor.getRange({ line: 0, ch: 0 }, { line: cursor.line, ch: 0 }))) return null;
    return { start: { line: cursor.line, ch: before.indexOf("/") }, end: cursor, query: match[1] || "" };
  }
  getSuggestions(context) { return slashMatches(context?.query); }
  renderSuggestion(command, el) {
    el.addClass?.("orbit-decisions-suggestion");
    const icon = element(el, "span", undefined, "orbit-decisions-suggestion-icon");
    if (typeof setIcon === "function") setIcon(icon, command.icon);
    const text = element(el, "div", undefined, "orbit-decisions-suggestion-text");
    element(text, "div", t(command.title), "orbit-decisions-suggestion-title");
    element(text, "small", t(command.note), "orbit-decisions-suggestion-note");
  }
  selectSuggestion(command) {
    const context = this.context; if (!context) return;
    void this.plugin.guard(() => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view || view.editor !== context.editor) throw new Error("Return to the original Markdown editor.");
      const api = requireIdentity(this.app);
      context.editor.replaceRange("", context.start, context.end); context.editor.setCursor(context.start);
      const source = captureSource(this.app, context.editor, view);
      this.close();
      if (command?.id === "vote") this.plugin.quickVote(source);
      else new CreateDecisionModal(this.plugin, source, api.getActor()).open();
    });
  }
}

// A compact confirm dialog that states exactly which task field changes.
class ApplyOutcomeModal extends Modal {
  constructor(plugin, id) { super(plugin.app); this.plugin = plugin; this.id = id; }
  onOpen() {
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "mod-narrow", "orbit-decisions-modal", "orbit-decisions-apply-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    this.markdownOwner = new Component(); this.markdownOwner.load();
    const hero = element(this.contentEl, "header", undefined, "orbit-ui-modal-hero");
    element(hero, "h2", t("Apply the outcome to the task"), "orbit-decisions-dialog-title");
    const api = provider(this.app), decision = api?.get("decision", this.id), task = api?.get("task", decision?.values.taskId);
    if (!decision || !task) { element(this.contentEl, "p", t("Linked task unavailable; refresh before applying anything."), "orbit-decisions-empty"); return; }
    // The result to apply: the one its owner recorded, or the one the votes (or a tie-break) gave at the deadline.
    const result = voteState(api, decision)?.outcome || decision.values.outcome || "";
    const card = element(this.contentEl, "div", undefined, "orbit-decisions-outcome");
    const head = element(card, "div", undefined, "orbit-decisions-outcome-head");
    element(head, "strong", t("Outcome"));
    const outcome = decision.values.options?.find(option => option.id === result)?.label || t(result === "other" ? "Other" : "Unavailable outcome");
    renderMarkdown(this.markdownOwner, element(card, "div", undefined, "orbit-decisions-outcome-label"), outcome, this.app);
    if (outcomeRationale(decision)) renderMarkdown(this.markdownOwner, element(card, "div", undefined, "orbit-decisions-outcome-rationale"), decision.values.rationale, this.app);
    const section = element(this.contentEl, "section", undefined, "orbit-decisions-apply");
    element(section, "h3", t("Task"), "orbit-ui-modal-section-title");
    element(section, "p", task.values.title, "orbit-decisions-apply-task");
    const status = field(section, "New status", undefined, "select");
    for (const value of Object.keys(STATUS_LABELS)) option(status, value, t(STATUS_LABELS[value]));
    status.value = task.values.status;
    const change = element(section, "p", "", "orbit-decisions-change");
    element(section, "p", t("Voting and quorum never move work automatically. The change and its history are shared with the team."), "orbit-ui-field-help");
    const feedback = feedbackLine(this.contentEl);
    const footer = element(this.contentEl, "footer", undefined, "orbit-ui-modal-footer");
    element(footer, "span", undefined, "orbit-ui-spacer");
    kitButton(footer, "Cancel", () => this.close(), { mods: ["quiet"] });
    const confirm = kitButton(footer, "Update the task", () => this.plugin.guard(async () => {
      if (status.value === task.values.status) throw new Error("Choose a different status, or cancel without changing the task.");
      await this.plugin.request({ operation: "decision.apply", id: this.id, confirmed: true, patch: { status: status.value }, expectedHeads: decision.heads, expectedTaskHeads: task.heads });
      this.close();
    }, feedback), { mods: ["primary"] });
    // The exact change, stated before confirming.
    const describe = () => {
      const same = status.value === task.values.status;
      change.textContent = same ? t("Choose the task's new status.") : t("Status: {from} → {to}", { from: t(STATUS_LABELS[task.values.status] || task.values.status), to: t(STATUS_LABELS[status.value]) });
      change.classList.toggle("is-change", !same);
      confirm.disabled = same;
    };
    status.addEventListener("change", describe);
    describe();
  }
  onClose() { this.markdownOwner?.unload(); this.plugin.modals.delete(this); this.contentEl.replaceChildren(); }
}

// New decision on one page: the question and the option rows; everything else (voting mode, deadline, voters, priority,
// quorum, linked task, permission, Other, context) waits under More settings, whose header names what differs from the
// defaults (everyone eligible, no deadline, single choice, Other allowed). Start voting creates and opens it.
class CreateDecisionModal extends Modal {
  constructor(plugin, source, actor, defaults = {}) {
    super(plugin.app);
    this.plugin = plugin;
    this.source = source;
    this.actor = actor;
    this.defaults = defaults;
  }

  onOpen() {
    this.opened = true;
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "orbit-decisions-modal", "orbit-decisions-create-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    const defaults = this.defaults;
    const hero = element(this.contentEl, "header", undefined, "orbit-ui-modal-hero");
    element(hero, "h2", t(defaults.taskId ? "Propose a decision" : "New decision"), "orbit-decisions-dialog-title");
    const where = this.source?.path ? t(this.source.replace ? "Replaces the selected list in {path}" : "Inserted into {path}", { path: this.source.path.replace(/\.md$/i, "") })
      : defaults.taskId ? t("Linked to the task “{title}”", { title: defaults.title || t("Untitled task") }) : "";
    if (where) element(hero, "p", where, "orbit-ui-meta");
    // A non-blocking note, for example a source line that could not be pinned.
    if (defaults.note) element(hero, "div", defaults.note, "orbit-ui-banner orbit-decisions-create-note").dataset.tone = "warning";
    const form = this.form = element(this.contentEl, "form", undefined, "orbit-decisions-form");
    this.titleInput = element(form, "input", undefined, "orbit-decisions-title-input");
    this.titleInput.type = "text";
    this.titleInput.setAttribute("aria-label", t("Question"));
    this.titleInput.placeholder = t("What needs to be decided?");
    this.titleInput.value = defaults.title || "";
    // Enter moves on to the options instead of creating a decision with the default ones.
    this.titleInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing && !(event.metaKey || event.ctrlKey)) { event.preventDefault(); this.rows[0]?.focus(); }
    });
    this.buildOptions(form);
    const advanced = this.advanced = advancedSection(form, "More settings");
    advanced.open = Boolean(defaults.expand);
    this.summaryEl = element(advanced.querySelector(".orbit-ui-section-header") || advanced, "span", "", "orbit-decisions-settings-summary");
    const summarize = () => this.summarize();
    const grid = element(advanced, "div", undefined, "orbit-ui-form-grid orbit-decisions-create-grid");
    this.modeInput = field(grid, "Voting mode", undefined, "select");
    option(this.modeInput, "single", t("Single choice"));
    option(this.modeInput, "multiple", t("Multiple choices"));
    this.modeInput.value = defaults.mode === "multiple" ? "multiple" : "single";
    this.modeInput.addEventListener("change", () => { this.markOptions(); summarize(); });
    // Deadline: a day from the date picker and, optionally, a time (the end of that day by default).
    const deadline = element(grid, "div", undefined, "orbit-ui-field orbit-decisions-field orbit-decisions-deadline-field");
    element(deadline, "span", t("Deadline"), "orbit-ui-field-label");
    const when = element(deadline, "div", undefined, "orbit-decisions-deadline-row");
    this.deadlineInput = dateField(when, { value: localDate(defaults.closesAt), placeholder: t("No deadline"), label: t("Deadline"),
      onChange: () => { this.deadlineTime.disabled = !this.deadlineInput.value; summarize(); } });
    this.deadlineTime = element(when, "input", undefined, "orbit-decisions-time-input");
    this.deadlineTime.type = "time";
    this.deadlineTime.value = localTime(defaults.closesAt) || "23:59";
    this.deadlineTime.setAttribute("aria-label", t("Time"));
    this.deadlineTime.disabled = !this.deadlineInput.value;
    element(deadline, "span", t("Optional. Reopening never extends it."), "orbit-ui-field-help");
    this.priorityInput = field(grid, "Priority", undefined, "select");
    for (const priority of PRIORITY_ORDER) option(this.priorityInput, priority, t(PRIORITY_LABELS[priority]));
    this.priorityInput.value = defaults.priority || "none";
    this.priorityInput.addEventListener("change", summarize);
    this.quorumInput = field(grid, "Quorum", "Minimum counted voters before the vote can end. Zero means no minimum.");
    this.quorumInput.type = "number";
    this.quorumInput.min = "0";
    this.quorumInput.step = "1";
    this.quorumInput.value = String(Number.isSafeInteger(defaults.quorum) ? defaults.quorum : 1);
    this.quorumInput.addEventListener("input", summarize);
    // Linked task: the shared task picker (search, status shown) as one removable chip.
    this.taskInput = { value: defaults.taskId || "" };
    const taskBox = this.taskBox = fieldBlock(grid, "Linked task", wrap => element(wrap, "div", undefined, "orbit-decisions-task-picker"), "Linking does not change the task.");
    const renderTask = () => taskChooser(this.app, taskBox, { taskId: this.taskInput.value, choose: id => { this.taskInput.value = id; renderTask(); summarize(); } });
    renderTask();
    this.permissionInput = field(grid, "Permission", undefined, "select");
    for (const [permission, label] of Object.entries(PERMISSION_LABELS)) option(this.permissionInput, permission, t(label));
    this.permissionInput.value = defaults.permission || "team";
    this.permissionInput.addEventListener("change", summarize);
    this.eligible = [...(defaults.eligible || [])];
    const voters = element(grid, "div", undefined, "orbit-ui-field is-wide orbit-decisions-participants");
    element(voters, "span", t("Eligible voters"), "orbit-ui-field-label");
    const people = element(voters, "div", undefined, "orbit-decisions-voter-picker");
    const renderParticipants = () => {
      people.replaceChildren();
      const api = provider(this.app);
      const pick = () => api?.pickMembers?.(this.eligible, selected => { this.eligible = selected; renderParticipants(); summarize(); });
      for (const login of this.eligible) person(people, api, login);
      if (!this.eligible.length) element(people, "span", t("All identified members can vote"), "orbit-decisions-voter-hint");
      kitButton(people, this.eligible.length ? "Change" : "Choose voters", pick, { icon: "users", mods: ["small"] });
    };
    renderParticipants();
    this.otherInput = checkbox(advanced, "Allow Other with a written answer", defaults.allowOther !== false);
    this.otherInput.addEventListener("change", () => { this.markOptions(); summarize(); });
    // Context in Live Preview; Mod+Enter starts voting like the rest of the dialog.
    this.editorOwner = new Component(); this.editorOwner.load();
    this.rationaleInput = fieldBlock(advanced, "Context", wrap => liveField(this.app, this.editorOwner, wrap, { value: defaults.context || "", className: "orbit-decisions-create-context",
      sourcePath: () => this.source?.path || "", placeholder: t("Why this decision, and what each option means"), onChange: summarize, onSubmit: () => this.submit(true), onEscape: () => this.close() }),
      "Optional. Background that helps people vote; Markdown is supported.");
    // Decision format 2 lets the owner change them later; before it they are fixed.
    element(advanced, "p", t(teamOf(provider(this.app)).decisionFormat >= 2 ? "You can change the question, options and voting rules later; voters are then asked to check their vote."
      : "The question, options and voting rules cannot change after creation."), "orbit-ui-field-help");
    this.feedback = feedbackLine(form);
    const footer = element(form, "footer", undefined, "orbit-ui-modal-footer");
    element(footer, "span", undefined, "orbit-ui-spacer");
    kitButton(footer, "Cancel", () => this.close(), { mods: ["quiet"] });
    this.createButton = kitButton(footer, "Save as draft", () => this.submit(false));
    this.openButton = kitButton(footer, "Start voting", null, { mods: ["primary"] });
    this.openButton.type = "submit";
    form.addEventListener("submit", (event) => { event.preventDefault(); this.submit(true); });
    if (typeof this.scope?.register === "function") this.scope.register(["Mod"], "Enter", () => { this.submit(true); return false; });
    this.summarize();
    this.titleInput.focus();
  }

  // The More settings header names what differs from the defaults, so nothing set there goes unnoticed while folded.
  summarize() {
    if (!this.summaryEl) return;
    const parts = [];
    if (this.modeInput?.value === "multiple") parts.push(t("Multiple choices"));
    try { if (this.deadlineInput?.value) parts.push(t("Closes {date}", { date: dateLabel(deadlineIso(this.deadlineInput.value, this.deadlineTime?.value)) })); } catch (_) { /* Shown on create. */ }
    if (this.eligible?.length) parts.push(t("{count} can vote", { count: this.eligible.length }));
    const priority = this.priorityInput?.value;
    if (priority && priority !== "none") parts.push(t(PRIORITY_LABELS[priority]));
    if (this.quorumInput && this.quorumInput.value.trim() !== "1") parts.push(t("Quorum: {count}", { count: this.quorumInput.value.trim() || "0" }));
    if (this.taskInput?.value) parts.push(t("Linked task"));
    if (this.permissionInput?.value && this.permissionInput.value !== "team") parts.push(t(PERMISSION_LABELS[this.permissionInput.value] || this.permissionInput.value));
    if (this.otherInput && !this.otherInput.checked) parts.push(t("No Other"));
    if (this.rationaleInput?.value?.trim()) parts.push(t("Context"));
    this.summaryEl.textContent = parts.join(" · ");
    this.summaryEl.hidden = !parts.length;
  }

  // Option rows: Enter adds a row below, Backspace in an empty row removes it; presets replace all rows.
  buildOptions(form) {
    const section = element(form, "div", undefined, "orbit-ui-field orbit-decisions-option-editor");
    const head = element(section, "div", undefined, "orbit-decisions-section-header");
    element(head, "span", t("Options"), "orbit-ui-field-label");
    element(head, "span", undefined, "orbit-ui-spacer");
    const presets = element(head, "div", undefined, "orbit-decisions-presets");
    this.optionList = element(section, "div", undefined, "orbit-decisions-option-rows");
    this.addOptionButton = kitButton(section, "Add option", () => { this.addRow(""); this.rows.at(-1)?.focus(); }, { icon: "plus", mods: ["quiet", "small", "flush"] });
    this.rows = [];
    this.presetInput = { value: "yesno" };
    const self = this;
    // definition() reads the rows as newline-separated text, the format the earlier textarea used.
    this.optionsInput = {
      get value() { return self.rows.map(row => row.value).join("\n"); },
      set value(text) { self.setRows(String(text).split(/\r?\n/)); },
    };
    for (const [name, label] of [["yesno", "Yes / No"], ["abcd", "A / B / C / D"]]) {
      kitButton(presets, label, () => { this.presetInput.value = name; this.setRows(PRESETS[name].labels.map(text => t(text))); this.rows[0]?.focus(); }, { mods: ["quiet", "small"] });
    }
    // Options handed over from the quick vote or a selected list; otherwise the Yes / No preset.
    if (this.defaults?.options?.length) { this.presetInput.value = "custom"; this.setRows(this.defaults.options.map(label => String(label))); }
    else this.setRows(PRESETS.yesno.labels.map(text => t(text)));
  }

  setRows(labels) {
    this.optionList.replaceChildren();
    this.rows = [];
    for (const label of labels.length ? labels : ["", ""]) this.addRow(label);
  }

  addRow(value, after = null) {
    if (this.rows.length >= 20) return null;
    const row = element(this.optionList, "div", undefined, "orbit-decisions-option-row");
    element(row, "span", undefined, "orbit-decisions-option-mark");
    const input = element(row, "input");
    input.type = "text";
    input.value = value;
    const remove = iconButton(row, "x", "Remove option", () => {
      if (this.rows.length <= 2) return;
      const index = this.rows.indexOf(input);
      this.rows.splice(index, 1); row.remove();
      this.rows[Math.max(0, index - 1)]?.focus();
      this.markOptions();
    });
    remove.tabIndex = -1;
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing && !(event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        this.addRow("", input)?.focus();
      } else if (event.key === "Backspace" && !input.value && this.rows.length > 2) {
        event.preventDefault();
        remove.click();
      }
    });
    if (after && after.parentNode?.nextSibling) this.optionList.insertBefore(row, after.parentNode.nextSibling);
    const index = after ? this.rows.indexOf(after) + 1 : this.rows.length;
    this.rows.splice(index, 0, input);
    this.markOptions();
    return input;
  }

  // Row placeholders, the radio/checkbox marks and the add button follow the current rules.
  markOptions() {
    const multiple = this.modeInput?.value === "multiple";
    this.optionList?.classList.toggle("is-multiple", multiple);
    this.rows.forEach((input, index) => {
      input.placeholder = t("Option {number}", { number: index + 1 });
      input.setAttribute("aria-label", t("Option {number}", { number: index + 1 }));
      input.parentNode.querySelector?.(".orbit-decisions-icon")?.toggleAttribute?.("disabled", this.rows.length <= 2);
    });
    if (this.addOptionButton) this.addOptionButton.disabled = this.rows.length >= 20;
  }

  definition() {
    const labels = this.optionsInput.value.split(/\r?\n/).map((label) => label.trim()).filter(Boolean);
    if (labels.length < 2 || labels.length > 20) throw new Error("A decision needs 2–20 option labels.");
    if (new Set(labels.map(label => label.toLocaleLowerCase())).size !== labels.length) throw new Error("Each option needs its own wording.");
    // Preset IDs apply while the preset's option count is unchanged; otherwise options are numbered.
    const preset = PRESETS[this.presetInput?.value] || PRESETS.custom;
    const ids = preset.ids && labels.length === preset.ids.length ? preset.ids : null;
    const title = this.titleInput.value.trim();
    if (!title) throw new Error("Enter a decision title.");
    const eligible = [...new Set(this.eligible)];
    if (eligible.some((login) => !validLogin(login))) throw new Error("Use valid GitHub logins for eligibility, not names or email addresses.");
    const quorum = Number(this.quorumInput.value);
    if (!this.quorumInput.value.trim() || !Number.isSafeInteger(quorum) || quorum < 0) throw new Error("Quorum must be a nonnegative whole number.");
    checkQuorum(provider(this.plugin?.app || {}), quorum, eligible);
    const closesAt = deadlineIso(this.deadlineInput.value, this.deadlineTime?.value);
    const status = this.openNow ? "open" : this.draftInput ? (this.draftInput.checked ? "draft" : "open") : "draft";
    if (status === "open" && closesAt && Date.parse(closesAt) <= Date.now()) throw new Error("Choose a deadline in the future.");
    return {
      title,
      options: labels.map((label, index) => ({ id: ids?.[index] || `option-${index + 1}`, label })),
      mode: this.modeInput.value,
      allowOther: this.otherInput.checked,
      eligible, quorum, closesAt, priority: this.priorityInput?.value ?? "none", permission: this.permissionInput?.value ?? "team",
      status, outcome: "", rationale: this.rationaleInput?.value?.trim?.() || "", taskId: this.taskInput.value,
    };
  }

  submit(open) {
    if (this.busy || this.createdId) return;
    this.openNow = open;
    void this.plugin.guard(() => this.create(), this.feedback);
  }

  async create() {
    if (this.busy || this.createdId) return;
    const definition = this.definition();
    this.source?.assertCurrent();
    this.busy = true;
    const controls = [...this.contentEl.querySelectorAll("input, textarea, select, button")].filter(control => !control.disabled);
    for (const control of controls) control.disabled = true;
    const busy = this.openNow ? this.openButton : this.createButton;
    busy.setAttribute("aria-busy", "true");
    try {
      const api = await freshIdentity(this.app, this.actor);
      if (!this.opened || !this.plugin.active) return;
      this.source?.assertCurrent();
      checkTask(api, definition.taskId);
      const id = newId();
      await queued(this.plugin, () => api.mutate("decision", id, definition));
      this.createdId = id;
      if (!this.opened || !this.plugin.active) {
        new Notice(t("Decision saved. The dialog closed, so no block was inserted. Find it under Browse decisions; do not create a duplicate."));
        return;
      }
      if (!this.source) {
        try { await this.plugin.saveReference(id); this.close(); this.plugin.openDecision(id); }
        catch (error) { this.showCreatedReference(id, error); }
        return;
      }
      try {
        const placement = insertBlock(this.source, id);
        this.close();
        // A list that became the vote through More settings… gets the same Undo as the quick vote.
        if (this.source.replace) this.plugin.offerStartUndo?.(id, placement);
      } catch (error) {
        this.showCreatedReference(id, error);
      }
    } finally {
      this.busy = false;
      busy.removeAttribute?.("aria-busy");
      if (this.opened && !this.createdId) for (const control of controls) control.disabled = false;
    }
  }

  showCreatedReference(id, error) {
    this.contentEl.replaceChildren();
    const hero = element(this.contentEl, "header", undefined, "orbit-ui-modal-hero");
    element(hero, "h2", t("Decision created"), "orbit-decisions-dialog-title");
    const banner = element(this.contentEl, "p", t("Decision created successfully. {message} Copy this reference into the intended note; do not create a duplicate.", { message: errorMessage(error) }), "orbit-ui-banner");
    banner.dataset.tone = "warning";
    const feedback = feedbackLine(this.contentEl);
    // The raw block stays collapsed; it is only for manual copying when the clipboard fails.
    const advanced = advancedSection(this.contentEl, "Reference");
    const block = field(advanced, "Created decision reference", "Only the reference belongs in Markdown. The immutable definition is already in the journal.", "textarea");
    block.rows = 4;
    block.readOnly = true;
    block.value = decisionBlock(id);
    const footer = element(this.contentEl, "footer", undefined, "orbit-ui-modal-footer");
    element(footer, "span", undefined, "orbit-ui-spacer");
    kitButton(footer, "Close", () => this.close(), { mods: ["quiet"] });
    kitButton(footer, "Open decision", () => this.plugin.guard(() => { this.close(); this.plugin.openDecision(id); }, feedback));
    const copy = kitButton(footer, "Copy block", () => this.plugin.guard(async () => {
      try { await this.plugin.copy(decisionBlock(id)); } catch (failure) { advanced.open = true; throw failure; }
      report(feedback, t("Copied decision reference."));
    }, feedback), { icon: "copy", mods: ["primary"] });
    copy.focus();
  }

  onClose() {
    this.opened = false;
    this.editorOwner?.unload();
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

const sameHeads = (left, right) => Array.isArray(left) && Array.isArray(right) && JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
// The time of a record's latest event (ISO), for "newest first".
const latestAt = record => (record?.history || []).reduce((latest, event) => event.at > latest ? event.at : latest, "");
// Why a selected list cannot become a vote (parseListSelection codes), for the disabled menu item.
const LIST_REASONS = Object.freeze({ few: "it needs at least two items", nesting: "the list levels are unclear", outside: "other text is selected" });

// decision.create values: title and options (labels or {id, label}) and optional mode, allowOther, eligible, quorum,
// closesAt (ISO, or YYYY-MM-DD for the end of that day), priority, context and taskId. Unknown keys are refused, so a
// misspelled field never silently takes its default.
const CREATE_KEYS = Object.freeze(["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt", "priority", "context", "taskId"]);
function createValues(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw coded("invalid", "values must be an object with title and options.");
  const unknown = Object.keys(input).filter(key => !CREATE_KEYS.includes(key));
  if (unknown.length) throw coded("invalid", "Unknown values: {keys}. Use {allowed}.", { keys: unknown.join(", "), allowed: CREATE_KEYS.join(", ") });
  if (!Array.isArray(input.options)) throw coded("invalid", "values.options must list the options, as labels or {id, label}.");
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const labels = input.options.map(item => typeof item === "string" ? item.trim() : item && typeof item === "object" && typeof item.label === "string" ? item.label.trim() : null);
  if (labels.some(label => label === null)) throw coded("invalid", "Each option is a label or {id, label}.");
  const problem = checkVote(title, labels);
  if (problem) throw coded("invalid", problem);
  const given = new Set(input.options.filter(item => item && typeof item === "object" && typeof item.id === "string").map(item => item.id));
  let next = 1;
  const options = input.options.map((item, index) => {
    if (item && typeof item === "object" && item.id !== undefined) {
      if (Object.keys(item).some(key => !["id", "label"].includes(key)) || typeof item.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(item.id) || item.id === "other") {
        throw coded("invalid", "Option IDs use a-z, 0-9 and \"-\" (at most 32, never \"other\"): {id}.", { id: String(item.id) });
      }
      return { id: item.id, label: labels[index] };
    }
    while (given.has(`option-${next}`)) next++;
    return { id: `option-${next++}`, label: labels[index] };
  });
  if (new Set(options.map(item => item.id)).size !== options.length) throw coded("invalid", "Option IDs must differ.");
  const mode = input.mode ?? "single", allowOther = input.allowOther ?? true, quorum = input.quorum ?? 1, priority = input.priority ?? "none";
  const context = input.context ?? "", taskId = input.taskId ?? "", eligible = input.eligible ?? [];
  if (!["single", "multiple"].includes(mode)) throw coded("invalid", "mode must be single or multiple.");
  if (typeof allowOther !== "boolean") throw coded("invalid", "allowOther must be true or false.");
  if (!Array.isArray(eligible)) throw coded("invalid", "eligible must list GitHub logins; [] lets every member vote.");
  const logins = [...new Set(eligible.map(login => String(login).trim().replace(/^@/, "").toLowerCase()))];
  if (logins.some(login => !validLogin(login))) throw coded("invalid", "eligible must list GitHub logins; [] lets every member vote.");
  if (!Number.isSafeInteger(quorum) || quorum < 0 || quorum > 10000) throw coded("invalid", "quorum must be a whole number from 0 to 10000.");
  if (!PRIORITIES.includes(priority)) throw coded("invalid", "priority must be one of {priorities}.", { priorities: PRIORITIES.join(", ") });
  if (typeof context !== "string" || context.length > 10000) throw coded("invalid", "context must be Markdown text of at most 10000 characters.");
  if (typeof taskId !== "string") throw coded("invalid", "taskId must be a task ID or \"\".");
  let closesAt = "";
  if (input.closesAt !== undefined && input.closesAt !== "") {
    const value = typeof input.closesAt === "string" ? input.closesAt.trim() : "";
    try { closesAt = /^\d{4}-\d\d-\d\d$/.test(value) ? deadlineIso(value) : value ? new Date(value).toISOString() : ""; } catch (_) { closesAt = ""; }
    if (!closesAt) throw coded("invalid", "closesAt must be an ISO time or a YYYY-MM-DD date.");
  }
  return { title, options, mode, allowOther, eligible: logins, quorum, closesAt, priority, permission: "team", outcome: "", rationale: context.trim(), taskId };
}

// decision.edit: the fields an agent changes, the definition (title, options, mode, allowOther, eligible, quorum,
// closesAt; decision format 2) and the context and priority. Options are labels or {id, label}: a label alone keeps the
// ID of the current option with that wording, {id, label} keeps (or rewords) that option, and a new option gets an ID
// the decision never used. Returns the patch of the fields that differ.
const EDIT_KEYS = Object.freeze(["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt", "context", "priority"]);
function editPatch(decision, input, now = Date.now()) {
  if (!input || typeof input !== "object" || Array.isArray(input) || !Object.keys(input).length) throw coded("invalid", "patch must be an object with the fields to change: {allowed}.", { allowed: EDIT_KEYS.join(", ") });
  const unknown = Object.keys(input).filter(key => !EDIT_KEYS.includes(key));
  if (unknown.length) throw coded("invalid", "Unknown patch fields: {keys}. Use {allowed}.", { keys: unknown.join(", "), allowed: EDIT_KEYS.join(", ") });
  const values = decision.values, draft = {}, given = key => Object.hasOwn(input, key);
  if (given("title")) {
    if (typeof input.title !== "string") throw coded("invalid", "title must be text.");
    draft.title = input.title.trim();
  }
  if (given("options")) {
    if (!Array.isArray(input.options)) throw coded("invalid", "values.options must list the options, as labels or {id, label}.");
    const rows = input.options.map(item => typeof item === "string" ? { label: item.replace(/\s+/g, " ").trim() }
      : item && typeof item === "object" && !Array.isArray(item) && typeof item.label === "string" && Object.keys(item).every(key => ["id", "label"].includes(key))
        ? { id: item.id, label: item.label.replace(/\s+/g, " ").trim() } : null);
    if (rows.some(row => row === null)) throw coded("invalid", "Each option is a label or {id, label}.");
    if (rows.some(row => !row.label)) throw coded("invalid", "Each option needs a label.");
    for (const row of rows) if (row.id !== undefined && (typeof row.id !== "string" || !OPTION_ID.test(row.id) || row.id === "other")) {
      throw coded("invalid", "Option IDs use a-z, 0-9 and \"-\" (at most 32, never \"other\"): {id}.", { id: String(row.id) });
    }
    for (const row of rows) if (row.id === undefined) row.id = (values.options || []).find(item => item.label.trim() === row.label)?.id;
    const problem = checkVote(draft.title ?? values.title, rows.map(row => row.label));
    if (problem) throw coded("invalid", problem);
    const ids = rows.map(row => row.id).filter(Boolean);
    if (new Set(ids).size !== ids.length) throw coded("invalid", "Option IDs must differ.");
    try { draft.options = assignOptionIds(decision, rows); } catch (error) { throw coded("invalid", error.message); }
  } else if (given("title")) {
    const problem = checkVote(draft.title, (values.options || []).map(item => item.label));
    if (problem) throw coded("invalid", problem);
  }
  if (given("mode")) {
    if (!["single", "multiple"].includes(input.mode)) throw coded("invalid", "mode must be single or multiple.");
    draft.mode = input.mode;
  }
  if (given("allowOther")) {
    if (typeof input.allowOther !== "boolean") throw coded("invalid", "allowOther must be true or false.");
    draft.allowOther = input.allowOther;
  }
  if (given("eligible")) {
    const logins = Array.isArray(input.eligible) ? [...new Set(input.eligible.map(login => String(login).trim().replace(/^@/, "").toLowerCase()))] : null;
    if (!logins || logins.some(login => !validLogin(login))) throw coded("invalid", "eligible must list GitHub logins; [] lets every member vote.");
    draft.eligible = logins;
  }
  if (given("quorum")) {
    if (!Number.isSafeInteger(input.quorum) || input.quorum < 0 || input.quorum > 10000) throw coded("invalid", "quorum must be a whole number from 0 to 10000.");
    draft.quorum = input.quorum;
  }
  if (given("closesAt")) {
    const value = typeof input.closesAt === "string" ? input.closesAt.trim() : null;
    let closesAt = "";
    if (value) { try { closesAt = /^\d{4}-\d\d-\d\d$/.test(value) ? deadlineIso(value) : new Date(value).toISOString(); } catch (_) { closesAt = ""; } }
    if (value === null || (value && !closesAt)) throw coded("invalid", "closesAt must be an ISO time or a YYYY-MM-DD date.");
    if (closesAt && closesAt !== values.closesAt && Date.parse(closesAt) <= now) throw coded("invalid", "closesAt must be in the future.");
    draft.closesAt = closesAt;
  }
  const patch = definitionChanges(values, draft);
  if (given("context")) {
    if (typeof input.context !== "string" || input.context.length > 10000) throw coded("invalid", "context must be Markdown text of at most 10000 characters.");
    if (input.context.trim() !== (values.rationale || "")) patch.rationale = input.context.trim();
  }
  if (given("priority")) {
    if (!PRIORITIES.includes(input.priority)) throw coded("invalid", "priority must be one of {priorities}.", { priorities: PRIORITIES.join(", ") });
    if (input.priority !== priorityOf(values)) patch.priority = input.priority;
  }
  return patch;
}

// decision.link: add and remove list links {kind, target, relation}; relation defaults to "link" for tasks and pages
// and is supersedes, follows or related for decisions (a removal matches kind and target only).
function linkItems(list, name, { remove = false } = {}) {
  if (list === undefined) return [];
  const shape = item => item && typeof item === "object" && !Array.isArray(item) && Object.keys(item).every(key => ["kind", "target", "relation"].includes(key));
  if (!Array.isArray(list) || !list.every(shape)) throw coded("invalid", "{name} must list links {kind, target, relation}.", { name });
  return list.map(item => {
    const kind = item.kind, target = typeof item.target === "string" ? item.target.trim() : "";
    if (!Object.hasOwn(RELATIONS, kind) || !target) throw coded("invalid", "A link needs kind task, page or decision and a target.");
    const relation = item.relation ?? (kind === "decision" ? "" : "link");
    if (!remove && !RELATIONS[kind].includes(relation)) throw coded("invalid", kind === "decision" ? "A decision link needs the relation supersedes, follows or related." : "Task and page links use the relation link.");
    return { kind, target, relation };
  });
}

// After a quick vote was created but its block could not go into the note: the reference to copy, never a duplicate.
class CreatedModal extends Modal {
  constructor(plugin, id, error) { super(plugin.app); this.plugin = plugin; this.id = id; this.error = error; }
  onOpen() {
    this.opened = true;
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "orbit-decisions-modal", "orbit-decisions-create-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    CreateDecisionModal.prototype.showCreatedReference.call(this, this.id, this.error);
  }
  onClose() { this.opened = false; this.plugin.modals.delete(this); this.contentEl.replaceChildren(); }
}

module.exports = class OrbitDecisionsPlugin extends Plugin {
  onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-decisions", build: this.manifest?.version });
    if (typeof permissions.configurePermissions === "function") permissions.configurePermissions({ isAdmin: login => { try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(login) === true; } catch { return false; } } });
    configureI18n(() => this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language || "zh-CN");
    this.active = true;
    // Decision reference notes live in the store layout's decisions folder.
    void followLayout(this);
    this.renderers = new Set();
    this.modals = new Set();
    this.api = {
      version: 1,
      openDecision: (id, options) => this.guard(() => this.openDecision(id, options)),
      openDiscussion: (id, options) => this.openDiscussion(id, options),
      proposeFromTask: id => this.proposeFromTask(id),
      // New decision without a note; it gets a reference note like a proposal.
      create: defaults => this.create(defaults),
      // The note that holds a decision ({ path, line }) or null.
      locate: id => this.locate(id),
      // One-click ballot outside the dialog (Notify's To-do): vote(id, choices) resolves { decisionId, choices }.
      vote: (id, choices) => this.vote(id, choices),
      // A decision whose every block placement was in notes that are deleted now and that has no other home: {path, at,
      // by, commit} of the newest deletion, else null (0.1.0; synchronous, never throws). Board, Notify and the reminder
      // service archive such a decision by derivation (notifications.js boundDecision).
      documentBound: id => { try { return this.homes?.bound(id) || null; } catch { return null; } },
      query: () => provider(this.app)?.list("decision") || [],
      request: request => this.request(request),
    };
    // A ready or unloading Comments instance replaces every rendered decision thread.
    this.registerEvent(this.app.workspace.on("orbit-comments:ready", () => this.commentsChanged(false)));
    this.registerEvent(this.app.workspace.on("orbit-comments:unload", () => this.commentsChanged(true)));
    this.watchHomes();
    this.registerEditorSuggest(new DecisionSlashSuggest(this.app, this));
    this.registerMarkdownCodeBlockProcessor("orbit-decision", (source, container, context) => {
      try {
        const id = blockId(source);
        if (archivedPath(context.sourcePath, this.app)) { renderArchivedBlock(container, provider(this.app)?.get("decision", id)); return; }
        context.addChild(new DecisionCardChild(container, this, id, context.sourcePath));
      } catch (error) {
        element(container, "p", t("Invalid orbit-decision block: {message}", { message: errorMessage(error) }), "orbit-decisions-missing");
      }
    });
    // The commands place a vote like the slash menu does (commandSource): never in front matter, a code block or a
    // comment, never inside a line and never over a selection.
    this.addCommand({
      id: "insert-decision",
      name: t("Insert a new decision"),
      editorCallback: (editor, context) => this.guard(() => {
        const api = requireIdentity(this.app);
        const source = commandSource(this.app, editor, context);
        new CreateDecisionModal(this, source, api.getActor()).open();
      }),
    });
    // Quick creation: the vote popover at the cursor, and a selected Markdown list turned into a vote (editor menu, or
    // this command over a selected list: the popover then says that the list becomes the vote).
    this.addCommand({
      id: "start-vote",
      name: t("Start a vote at the cursor"),
      editorCallback: (editor, context) => this.guard(() => {
        requireIdentity(this.app);
        const offer = this.listOffer(editor, context);
        if (offer?.parsed.ok) { this.listToVote(editor, context, offer); return; }
        this.quickVote(commandSource(this.app, editor, context));
      }),
    });
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, info) => this.offerListVote(menu, editor, info)));
    // The quick vote belongs to its note: switching away closes it (nothing was written yet).
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => openQuickVote()?.close()));
    // Nothing is written when a deadline passes: every view computes the vote from the records (decisionState), and the
    // dialog and the cards refresh at a vote's effective deadline.
    this.addCommand({
      id: "open-decision",
      name: t("Browse decisions or open the selected reference"),
      callback: () => this.guard(() => {
        const selection = this.app.workspace.getActiveViewOfType(MarkdownView)?.editor.getSelection().trim() || "";
        if (selection) {
          try { this.openDecision(referenceId(selection)); return; } catch (_) { /* Let the user repair the selected reference. */ }
        }
        new OpenDecisionModal(this, selection).open();
      }),
    });
  }

  // Where decision blocks live (homes.js): built at layout ready, kept current by edits and renames; a deleted note keeps
  // its entry. A lifecycle change reads notes deleted before this device indexed them from Git, once each, and the views
  // follow; other plugins hear of new placements through orbit-collab:changed.
  watchHomes() {
    this.homes = new DecisionHomes(this);
    const cache = this.app.metadataCache, vault = this.app.vault;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", file => { void this.homes?.index(file).then(changed => { if (changed) this.refreshViews(); }); }));
    if (typeof vault?.on === "function") this.registerEvent(vault.on("rename", (file, previous) => this.homes?.rename(file, previous)));
    const learn = () => {
      void this.homes?.fromGit().then(learned => { if (!this.active) return; if (learned) this.app.workspace.trigger("orbit-collab:changed"); this.refreshViews(); });
    };
    this.registerEvent(this.app.workspace.on("orbit-identity:lifecycle", learn));
    this.app.workspace.onLayoutReady?.(() => { if (this.active) void this.homes?.scan().then(learn, learn); });
  }

  // One write at a time from this plugin, so two actions on the same device never race.
  enqueue(action) {
    const run = (this.writes || Promise.resolve()).then(action);
    this.writes = run.catch(() => {});
    return run;
  }

  refreshViews() { for (const renderer of [...(this.renderers || [])]) renderer.refresh?.(); }

  // A dialog this plugin opened from a shared module (the change history): it closes with the plugin.
  track(modal) {
    if (!modal || typeof modal.onClose !== "function") return modal;
    this.modals.add(modal);
    const close = modal.onClose.bind(modal);
    modal.onClose = () => { this.modals.delete(modal); close(); };
    return modal;
  }

  // A packed (cold) decision loads for this session; views re-render from Identity's change event. A failure shows on
  // the view and is tried again a minute later, so a missing pack is not read again on every render.
  warmDecision(id) {
    const api = provider(this.app);
    if (!api || typeof api.thaw !== "function" || (this.warmErrors?.has(id) && Date.now() - (this.warmFailedAt?.get(id) || 0) < 60000)) return null;
    this.warming ||= new Map();
    if (this.warming.has(id)) return this.warming.get(id);
    const run = Promise.resolve().then(() => api.thaw({ keys: [`decision/${id}`] })).then(() => { this.warming.delete(id); this.warmErrors?.delete(id); },
      error => { this.warming.delete(id); (this.warmErrors ||= new Map()).set(id, errorMessage(error)); (this.warmFailedAt ||= new Map()).set(id, Date.now()); this.refreshViews(); });
    this.warming.set(id, run);
    return run;
  }
  // A ballot cast outside the dialog (Notify's To-do option buttons) for the current actor: the dialog's checks (a fresh
  // identity without diagnostics, a conflict-free decision that is voting now and not archived, an eligible voter, the
  // current options and mode, a conflict-free own ballot; Other needs the dialog's written answer and a review decision
  // its page's verdict), then the journal's (deadline, also under decision format 2). Errors are translated.
  async vote(id, choices) {
    try {
      const actor = provider(this.app)?.getActor?.() || "";
      const api = await freshIdentity(this.app, actor);
      if (!this.active) throw new Error("The decision view closed before saving. No new ballot was submitted.");
      if (typeof id === "string" && id) await this.thawDecision(api, id);
      const decision = typeof id === "string" && id ? api.get("decision", id) : null;
      if (!decision || hasConflicts(decision)) throw new Error("The decision is missing or conflicted. Refresh before voting.");
      if (decision.archived || pageDeleted(this.app, decision)) throw new Error("This decision is archived. Unarchive it to vote again.");
      if (reviewsByDecision(this.app).has(id)) throw new Error("Answer a review on its page: approve it or request changes.");
      const values = decision.values, vote = voteState(api, decision);
      if (vote?.phase !== "voting") throw new Error(vote?.phase === "draft" ? "Voting has not started yet." : "Voting has ended.");
      if (values.eligible?.length && !values.eligible.includes(actor)) throw new Error("This identity is not eligible for this decision.");
      const list = [...new Set(Array.isArray(choices) ? choices : [choices])], allowed = new Set((values.options || []).map(item => item.id));
      if (list.includes("other")) throw new Error("Type your Other response before saving.");
      if (!list.length || !list.every(choice => typeof choice === "string" && allowed.has(choice))) throw new Error("Unknown ballot option.");
      if (values.mode !== "multiple" && list.length !== 1) throw new Error("Choose the required number of options.");
      const own = api.get("ballot", `${id}--${actor}`);
      if (hasConflicts(own)) throw new Error("Your ballot has conflicts. Review More before saving.");
      await api.mutate("ballot", `${id}--${actor}`, { decisionId: id, choices: list, otherText: "", withdrawn: false }, own ? { expectedHeads: own.heads } : {});
      this.refreshViews();
      return { decisionId: id, choices: list };
    } catch (error) { throw new Error(errorMessage(error)); }
  }

  // Request operations load a packed decision before they read it.
  async thawDecision(api, id) {
    if (coldDecision(api, id) && typeof api.thaw === "function") await api.thaw({ keys: [`decision/${id}`] });
  }

  // Ends a vote under the decided rules (results.js) for the dialog and decision.end, from its computed state at the
  // moment of writing: before its effective deadline the owner's close (a running tie that someone else breaks stops
  // voting now under decision format 2, and waits for their choice); after it only the owner who breaks a tie closes it
  // with `choice`. Nothing else is written for a deadline. expectedHeads guards the decision; `choice` is refused when
  // the votes no longer tie.
  endVote(id, { expectedHeads, choice = "", actor } = {}) {
    return this.enqueue(async () => {
      const api = await freshIdentity(this.app, actor);
      await this.thawDecision(api, id);
      const decision = api.get("decision", id), me = api.getActor();
      if (!decision) throw coded("not-found", "Decision unavailable.");
      if (!manages(api, decision, me)) throw coded("not-owner", "Only the decision owner can end the vote.");
      if (!sameHeads(expectedHeads, decision.heads)) throw coded("stale", "The decision changed during this action. Review the refreshed record and try again.");
      const now = Date.now();
      const plan = endPlan(effective(this.app, decision), voteState(api, decision, now), { actor: me, tieBreaker: tieBreakerOf(api), choice, review: reviewsByDecision(this.app).has(id),
        stopTie: teamOf(api).decisionFormat >= 2, admin: decision.values.owner !== me, now });
      if (!plan.ok) throw endRefusal(plan, api);
      if (choice && !plan.choice) throw coded("stale", "The votes changed while you chose. Review them and end the vote again.");
      return api.mutate("decision", id, plan.patch, { expectedHeads: decision.heads });
    });
  }

  // Resolves a conflict that two of the owner's devices left in a vote's status, outcome or deadline (the dialog's
  // Resolve conflicts step; nothing repairs one by itself): one write that names every conflicting field (resolve),
  // against the heads the choice was made on. The kept state must be one a vote can have: a closed single-choice vote
  // with a result among its options, an open one without a result.
  repairVote(id, { expectedHeads, actor, patch } = {}) {
    return this.enqueue(async () => {
      const api = await freshIdentity(this.app, actor);
      await this.thawDecision(api, id);
      const decision = api.get("decision", id), me = api.getActor();
      if (!decision) throw coded("not-found", "Decision unavailable.");
      if (decision.values.owner !== me) throw coded("not-owner", "Only the decision owner can resolve its conflict.");
      if (!sameHeads(expectedHeads, decision.heads)) throw coded("stale", "The decision changed during this action. Review the refreshed record and try again.");
      if (!repairable(decision)) throw coded("conflict", "Only a conflict in the status, result or deadline can be resolved here.");
      const fields = Object.keys(patch || {});
      if (fields.some(field => !REPAIRABLE.includes(field)) || Object.keys(decision.conflicts).some(field => !fields.includes(field))) {
        throw coded("invalid", "Choose a value for every conflicting field: {fields}.", { fields: Object.keys(decision.conflicts).join(", ") });
      }
      const kept = { ...decision.values, ...patch }, ids = [...(kept.options || []).map(item => item.id), ...(kept.allowOther ? ["other"] : [])];
      if (kept.status === "closed" && kept.mode !== "multiple" && !ids.includes(kept.outcome)) throw coded("invalid", "Choose a result for a closed vote.");
      if (kept.status !== "closed" && kept.outcome) throw coded("invalid", "An open vote has no result: choose Closed, or no result.");
      return api.mutate("decision", id, patch, { expectedHeads: decision.heads, resolve: true });
    });
  }

  // The quick vote at the cursor, or over a selected list (source.replace): Start voting creates and opens the vote and
  // puts its block in place with one editor change; More settings… continues in the full dialog; Escape returns to the
  // editor unchanged.
  quickVote(source, { title = "", options = [] } = {}) {
    const actor = requireIdentity(this.app).getActor();
    return new QuickVote(this.app, {
      title, options, replace: source.replace, anchor: () => cursorRect(source.editor, source.from),
      onSubmit: values => this.createInPlace(source, actor, values),
      onMore: values => new CreateDecisionModal(this, source, actor, { title: values.title, options: values.labels, closesAt: values.closesAt, expand: true }).open(),
      onCancel: () => restoreEditor(source),
    }).open();
  }

  async createInPlace(source, actor, values) {
    if (values.closesAt && Date.parse(values.closesAt) <= Date.now()) throw new Error("Choose a deadline in the future.");
    source.assertCurrent();
    const api = await freshIdentity(this.app, actor);
    if (!this.active) throw new Error("Orbit Decisions is disabled. Enable it and try again.");
    source.assertCurrent();
    const id = newId();
    await this.enqueue(() => api.mutate("decision", id, { title: values.title, options: values.labels.map((label, index) => ({ id: `option-${index + 1}`, label })),
      mode: "single", allowOther: true, eligible: [], quorum: 1, closesAt: values.closesAt || "", status: "open", outcome: "", rationale: "", taskId: "", priority: "none", permission: "team" }));
    // Created: the block goes in and a notice offers Undo, or the dialog shows the reference to copy (never a second
    // decision).
    let placement = null;
    try { placement = insertBlock(source, id); } catch (error) { new CreatedModal(this, id, error).open(); }
    if (placement) this.offerStartUndo(id, placement);
  }

  // After a quick vote or a list turned into a vote: one notice, "Vote started · Undo". Undo deletes the vote (with any
  // ballots and discussion; Identity keeps a receipt) and takes its block out of the note, restoring a list that became
  // the vote. The editor's own undo only takes the block out: the vote stays (Browse decisions finds it).
  offerStartUndo(id, placement) {
    const doc = globalThis.activeDocument || globalThis.document;
    if (!doc?.createDocumentFragment) { new Notice(t("Vote started")); return; }
    const fragment = doc.createDocumentFragment(), line = doc.createElement("span");
    line.className = "orbit-decisions-undo-notice";
    line.append(doc.createTextNode(`${t("Vote started")} · `));
    const undo = doc.createElement("button");
    undo.type = "button"; undo.className = "orbit-decisions-undo"; undo.textContent = t("Undo");
    undo.setAttribute("aria-label", t("Undo: delete this vote and take it out of the note"));
    line.append(undo); fragment.append(line);
    const notice = new Notice(fragment, 10000);
    undo.addEventListener("click", event => {
      event.stopPropagation(); undo.disabled = true;
      void this.guard(async () => { notice.hide?.(); await this.undoStart(id, placement); });
    });
    return notice;
  }

  async undoStart(id, placement) {
    const api = requireIdentity(this.app), decision = api.get("decision", id);
    if (!decision) throw new Error("This vote is no longer available.");
    await this.enqueue(() => this.deleteDecision(id, decision.heads, { notice: false }));
    try { await removePlacement(this.app, placement); new Notice(t("Vote removed.")); }
    catch (error) { new Notice(t("The vote was deleted, but its block could not be taken out of the note: {message}", { message: errorMessage(error) })); }
  }

  // "Turn into a vote" in the editor menu when the selection holds a Markdown list; disabled, with the reason, when the
  // list cannot become options as selected.
  offerListVote(menu, editor, info) {
    const offer = this.listOffer(editor, info);
    if (!offer) return;
    menu.addItem(item => {
      item.setTitle(offer.parsed.ok ? t("Turn into a vote") : t("Turn into a vote: {reason}", { reason: t(LIST_REASONS[offer.parsed.code] || "the list cannot become options") }));
      item.setIcon?.("vote");
      if (!offer.parsed.ok) { item.setDisabled?.(true); return; }
      item.onClick(() => { void this.guard(() => this.listToVote(editor, info, offer)); });
    });
  }
  listOffer(editor, info) {
    const file = info?.file;
    if (!this.active || !file || file.extension !== "md" || !safePath(file.path) || archivedPath(file.path, this.app) || !editor?.somethingSelected?.()) return null;
    const from = editor.getCursor("from"), to = editor.getCursor("to");
    // A selection that ends at the start of a line does not take that line.
    const last = to.ch === 0 && to.line > from.line ? to.line - 1 : to.line, lines = [];
    for (let line = from.line; line <= last; line++) lines.push(editor.getLine(line));
    if (!lines.some(line => listItem(line))) return null;
    if (blockedAt(editor.getRange({ line: 0, ch: 0 }, { line: from.line, ch: 0 }))) return null;
    const parsed = parseListSelection(lines, from.line > 0 ? editor.getLine(from.line - 1) : "");
    return parsed.code === "no-list" ? null : { parsed, start: from.line };
  }
  listToVote(editor, info, { parsed, start }) {
    requireIdentity(this.app);
    const last = start + parsed.to;
    const range = { from: { line: start + parsed.from, ch: 0 }, to: { line: last, ch: editor.getLine(last).length } };
    this.quickVote(captureSource(this.app, editor, info, { range, replace: true }), { title: parsed.question, options: parsed.options });
  }

  async saveReference(id) {
    const api = requireIdentity(this.app); await api.workspace.ensureStore();
    const path = `${place("decisions")}/${id}.md`;
    if (await this.app.vault.adapter.exists(path)) return path;
    await api.workspace.createDocument(path, `---\nworkspace: agent\n---\n\n${REFERENCE_HEADING}\n\n${decisionBlock(id)}\n`);
    return path;
  }

  async create(defaults = {}) {
    const api = await freshIdentity(this.app);
    new CreateDecisionModal(this, null, api.getActor(), defaults).open();
  }

  // A review decision's page; else the decision's generated reference note, else the first note outside archives that
  // embeds its block.
  async locate(id) {
    const review = reviewsByDecision(this.app).get(id);
    if (review && this.app.vault.getAbstractFileByPath(review.path) instanceof TFile) return { path: review.path, line: 0 };
    const reference = `${place("decisions")}/${id}.md`;
    if (this.app.vault.getAbstractFileByPath(reference) instanceof TFile) return { path: reference, line: 0 };
    const needle = JSON.stringify({ id });
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (!safePath(file.path) || archivedPath(file.path, this.app)) continue;
      // Only notes with code blocks can hold a decision block; the metadata cache spares reading the rest.
      const sections = this.app.metadataCache.getFileCache(file)?.sections;
      if (sections && !sections.some(section => section.type === "code")) continue;
      const text = await this.app.vault.cachedRead(file);
      const index = text.indexOf(needle);
      // The line of the fence opener, just above the JSON reference.
      if (index >= 0) return { path: file.path, line: Math.max(0, text.slice(0, index).split("\n").length - 2) };
    }
    return null;
  }

  async openPage(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || file.extension !== "md") throw new Error("This page is not available for review.");
    await this.app.workspace.getLeaf(false).openFile(file);
  }

  async openDocument(id) {
    const found = await this.locate(id);
    const file = found && this.app.vault.getAbstractFileByPath(found.path);
    if (!(file instanceof TFile)) return false;
    await this.app.workspace.getLeaf(false).openFile(file, found.line > 0 ? { eState: { line: found.line } } : {});
    return true;
  }

  // Deletes the actor's own decision with its ballots and discussion from every view (Identity purge hides them; the
  // events stay), then its generated reference note goes to the trash. A user note that merely embeds the block is never
  // touched. One notice offers to undo it (agents get the receipt instead: notice false).
  async deleteDecision(id, expectedHeads, { notice = true } = {}) {
    const api = requireIdentity(this.app);
    if (typeof api.purge !== "function") throw new Error("Update Orbit Identity to delete decisions.");
    const keys = await api.purge("decision", id, { expectedHeads });
    const file = this.app.vault.getAbstractFileByPath(`${place("decisions")}/${id}.md`);
    if (file instanceof TFile) {
      try { if (generatedReference(await this.app.vault.read(file), id)) await this.app.fileManager.trashFile(file); }
      catch (error) { if (notice) new Notice(t("The decision was deleted, but its note could not be moved to the trash: {message}", { message: errorMessage(error) })); }
    }
    if (notice) this.offerUndo(id);
    return keys;
  }

  // The dialog closes after a deletion, so a short notice carries "Undo" (Identity restores the decision, its ballots,
  // its discussion and its generated note).
  offerUndo(id) {
    const api = provider(this.app);
    let receipt = "";
    try { receipt = api?.hidden?.("decision", id)?.receipt || ""; } catch (_) { receipt = ""; }
    if (!receipt || typeof api.restore !== "function") { new Notice(t("Decision deleted.")); return; }
    const doc = globalThis.activeDocument || globalThis.document;
    const fragment = doc.createDocumentFragment(), line = doc.createElement("span");
    line.className = "orbit-decisions-undo-notice";
    line.append(doc.createTextNode(t("Decision deleted.")));
    const undo = doc.createElement("button");
    undo.type = "button"; undo.className = "orbit-decisions-undo"; undo.textContent = t("Undo");
    line.append(undo); fragment.append(line);
    const notice = new Notice(fragment, 10000);
    undo.addEventListener("click", event => {
      event.stopPropagation(); undo.disabled = true;
      void this.guard(async () => { await api.restore(receipt); notice.hide?.(); new Notice(t("Decision restored.")); });
    });
  }

  async proposeFromTask(id) {
    const api = await freshIdentity(this.app);
    let task = api.get("task", id);
    if (!task || hasConflicts(task)) throw new Error("Refresh the source task or request before proposing a decision.");
    // An unpinned mention or request gets a block ID on its source line first, so the candidate ID that the decision
    // keeps in taskId survives later edits of its text. Without permission it stays unpinned and the dialog says so.
    let note = "";
    if (["mention", "request"].includes(task.nativeKind) && task.source && !task.source.managed && !task.source.stable && typeof api.workspace?.pinTask === "function") {
      try { task = await api.workspace.pinTask(id, { expectedHeads: task.heads }) || api.get("task", id) || task; }
      catch (error) { note = t("The source line was not pinned, so editing its text later may unlink this decision: {message}", { message: errorMessage(error) }); }
    }
    new CreateDecisionModal(this, null, api.getActor(), { title: task.values.title, taskId: id, eligible: task.assignees || (task.values.assignee ? [task.values.assignee] : []), draft: true, priority: priorityOf(task.values), note }).open();
  }

  // Agent requests (CONTRACT "Agent query/write interface"). By-ID operations take a full ID or a unique prefix of at
  // least 8 characters and load a packed decision first. Refusals carry a code (error.code) next to the English message
  // with its placeholders filled; the CLI bridge prints them as "[code] message".
  async request(request) {
    try { return await this.handle(request); } catch (error) { throw agentError(error); }
  }

  async handle(request) {
    if (!this.active || !request || typeof request !== "object") throw new Error("Provide a JSON request to an enabled Decisions plugin.");
    const operation = request.operation;
    if (operation === "decision.query") {
      const api = provider(this.app);
      if (!api) throw new Error("Enable Orbit Identity with API v1, then refresh this decision.");
      return this.queryDecisions(api, request);
    }
    const api = await freshIdentity(this.app); const actor = api.getActor();
    if (operation === "decision.get") {
      const id = await this.resolveDecision(api, request.id), record = api.get("decision", id);
      if (!record) throw coded("not-found", "No decision matches {id}.", { id });
      return this.describeDecision(api, record, { reference: (await this.locate(id))?.path || "" });
    }
    if (operation === "decision.create") return this.createVote(api, request);
    if (operation === "decision.end") {
      const id = await this.resolveDecision(api, request.id);
      if (request.choice !== undefined && typeof request.choice !== "string") throw coded("invalid", "choice must be the ID of one of the tied options.");
      // After its effective deadline the votes decide and there is nothing to end: the owner gets the computed state, not
      // an error. Only an owner who breaks a tie that waits closes it here, with `choice`.
      const record = api.get("decision", id), state = voteState(api, record);
      const breaks = Boolean(request.choice) && state?.phase === "ended" && state.waiting === "tiebreak" && (tieBreakerOf(api) || record?.values.owner) === actor;
      if (manages(api, record, actor) && !hasConflicts(record) && ["ended", "closed"].includes(state?.phase) && !breaks) {
        const described = this.describeDecision(api, record, { reference: (await this.locate(id))?.path || "" });
        return { decision: described, state: described.state, ended: true };
      }
      const ended = await this.endVote(id, { expectedHeads: request.expectedHeads, choice: request.choice || "", actor });
      // Still open: a tie someone else breaks stopped voting (decision format 2); `decider` breaks it.
      const stopped = ended?.values?.status === "open" ? { stopped: true, decider: tieBreakerOf(api) || ended.values.owner } : {};
      return { decision: this.describeDecision(api, ended, { reference: (await this.locate(id))?.path || "" }), ...stopped };
    }
    // Decision format 2: the owner changes a vote in place, or its links; the tie-breaker breaks another member's tie.
    if (operation === "decision.edit") return this.editVote(api, request, actor);
    if (operation === "decision.link") return this.linkVote(api, request, actor);
    if (operation === "decision.tiebreak") return this.tiebreakVote(api, request, actor);
    if (operation === "decision.delete") {
      const id = await this.resolveDecision(api, request.id), decision = api.get("decision", id);
      if (!decision) throw coded("not-found", "No decision matches {id}.", { id });
      if (!manages(api, decision, actor)) throw coded("not-owner", "Only the owner can delete this decision.");
      if (!sameHeads(request.expectedHeads, decision.heads)) throw coded("stale", "The decision changed. Query it again and pass its current expectedHeads.");
      const keys = await this.enqueue(() => this.deleteDecision(id, decision.heads, { notice: false }));
      let receipt = "";
      try { receipt = api.hidden?.("decision", id)?.receipt || ""; } catch (_) { receipt = ""; }
      return { receipt, keys };
    }
    if (operation === "decision.propose") {
      const id = newId(); const input = request.values || {};
      const task = input.taskId ? api.get("task", input.taskId) : null;
      const values = { options: [{ id: "yes", label: t("Yes") }, { id: "no", label: t("No") }], mode: "single", allowOther: true, eligible: task?.assignees || [], quorum: 1, closesAt: "", outcome: "", rationale: "", taskId: "", priority: "none", ...input, status: "draft" };
      checkQuorum(api, values.quorum, values.eligible);
      await this.enqueue(() => api.mutate("decision", id, values));
      try { await this.saveReference(id); }
      catch (error) { throw new Error(t("The draft was saved, but its note could not be created: {message}. Find it under Browse decisions; do not create a duplicate.", { message: errorMessage(error) })); }
      return api.get("decision", id);
    }
    if (!["decision.open", "decision.conclude", "decision.apply"].includes(operation)) throw new Error("Unknown Decisions request operation.");
    const decisionId = await this.resolveDecision(api, request.id), decision = api.get("decision", decisionId);
    if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the decision owner can perform this action on a conflict-free record.");
    if (!sameHeads(request.expectedHeads, decision.heads)) throw new Error("Provide the current decision expectedHeads after reviewing it.");
    // Reopening starts a draft, or opens a closed vote again without its outcome, so its result follows from the votes
    // again. A vote whose effective deadline passed needs a new one (closesAt, decision format 2), since ballots count
    // only until the deadline; under format 1 a closed vote reopens with its ballots closed, and an ended one cannot.
    if (operation === "decision.open") return this.reopenVote(api, decision, request);
    if (operation === "decision.conclude") return this.enqueue(() => api.mutate("decision", decisionId, { status: "closed", outcome: request.outcome, rationale: request.rationale || "" }, { expectedHeads: decision.heads }));
    // The result to apply: one its owner recorded, or one the votes (or a tie-break) gave at the deadline.
    const settled = vote => ["ended", "closed"].includes(vote?.phase) && Boolean(vote.outcome);
    const state = voteState(api, decision);
    if (request.confirmed !== true || !settled(state) || !decision.values.taskId) throw new Error("Explicit confirmation, a result of an ended vote and a linked task are required.");
    if (!request.patch || Object.keys(request.patch).some(key => !["status", "assignee", "assignees"].includes(key)) || !Array.isArray(request.expectedTaskHeads)) throw new Error("Supply only the reviewed task status/people patch and current expectedTaskHeads.");
    const beforeWrite = () => {
      if (!this.active || requireIdentity(this.app, actor) !== api) throw new Error("Decision or Identity provider changed before application.");
      const current = api.get("decision", decision.id), now = voteState(api, current);
      if (!current || hasConflicts(current) || !manages(api, current, actor) || !settled(now) || now.outcome !== state.outcome || !sameHeads(current.heads, decision.heads)) {
        throw new Error("Decision changed before task application. Review the current outcome again.");
      }
    };
    const intent = await api.workspace.audit({ action: "apply-decision-intent", actor, decisionId: decision.id, taskId: decision.values.taskId, outcome: state.outcome, patch: request.patch });
    beforeWrite();
    const task = await api.mutate("task", decision.values.taskId, request.patch, { expectedHeads: request.expectedTaskHeads, beforeWrite });
    await api.workspace.audit({ action: "apply-decision-completed", actor, intent, decisionId: decision.id, taskId: decision.values.taskId });
    return task;
  }

  // A decision ID from a full UUID or a unique prefix of at least 8 characters, among loaded and packed decisions.
  async resolveDecision(api, value) {
    const text = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (!/^[0-9a-f-]{8,36}$/.test(text)) throw coded("invalid", "id must be a decision ID or a unique prefix of at least 8 characters.");
    const ids = new Set(api.list("decision").map(record => record.id));
    try { for (const topic of api.coldTopics?.({ kind: "decision" })?.topics || []) ids.add(topic.id); } catch (_) { /* Builds before storage tiers. */ }
    const matches = text.length === 36 ? (ids.has(text) || coldDecision(api, text) ? [text] : []) : [...ids].filter(id => id.startsWith(text));
    if (!matches.length) {
      let hidden = null;
      try { hidden = text.length === 36 ? api.hidden?.("decision", text) : null; } catch (_) { hidden = null; }
      if (hidden) throw coded("deleted", "This decision was deleted; journal.restore with receipt {receipt} brings it back.", { receipt: hidden.receipt });
      throw coded("not-found", "No decision matches {id}.", { id: text });
    }
    if (matches.length > 1) throw coded("ambiguous", "{count} decisions match {id}; use more characters.", { id: text, count: matches.length });
    await this.thawDecision(api, matches[0]);
    return matches[0];
  }

  // A decision for agents: definition, stored status, the vote's computed state (`state`: phase, effective deadline,
  // the outcome the votes or a tie-break give, who must act), context, result, counts with each ballot (up to the
  // effective deadline), and where its block is.
  describeDecision(api, record, { reference = "" } = {}) {
    const values = record?.values || {}, conflicts = Object.keys(record?.conflicts || {});
    const ballots = api.list("ballot").filter(ballot => ballot.values.decisionId === record.id || ballot.id.startsWith(`${record.id}--`));
    const vote = voteState(api, record), tally = conflicts.length ? null : vote?.tally || null;
    const castAt = actor => latestAt(ballots.find(ballot => ballot.values.owner === actor));
    const label = id => id === "other" ? "Other" : values.options?.find(item => item.id === id)?.label || "";
    return {
      state: vote && { phase: vote.phase, deadline: vote.deadline, extensions: vote.extensions, unanswered: vote.unanswered, outcome: vote.outcome,
        outcomeLabel: vote.outcome ? label(vote.outcome) : "", decidedBy: vote.decidedBy, waiting: vote.waiting, conflicted: vote.conflicted },
      id: record.id, title: values.title, options: values.options, mode: values.mode, allowOther: values.allowOther, eligible: values.eligible, quorum: values.quorum,
      closesAt: values.closesAt, priority: priorityOf(values), owner: values.owner, status: values.status, context: values.rationale || "",
      outcome: values.outcome || "", outcomeLabel: values.outcome ? label(values.outcome) : "", taskId: values.taskId || "", links: followedLinks(api, values).links || [], reference,
      heads: record.heads, archived: Boolean(record.archived) || pageDeleted(this.app, record), ...deletedPage(this.app, record), review: reviewsByDecision(this.app).has(record.id) || reviewShape(values),
      tally: tally && { counts: tally.counts, voters: tally.voters, quorumMet: tally.quorumMet, excluded: tally.excluded,
        ballots: tally.ballots.map(ballot => ({ actor: ballot.actor, choices: ballot.choices, otherText: ballot.otherText,
          at: typeof ballot.at === "number" ? new Date(ballot.at).toISOString() : ballot.at || castAt(ballot.actor), ...(ballot.preEdit !== undefined ? { preEdit: ballot.preEdit } : {}) })),
        ...(Array.isArray(tally.void) ? { void: tally.void } : {}) },
      result: tally ? voteResult(values, tally) : null,
      // Decision format 2: the tie-breaker's recorded choice while the vote is open, and the decisions that link here.
      tiebreak: record.tiebreak ? { choice: record.tiebreak.choice, label: label(record.tiebreak.choice), actor: record.tiebreak.actor, at: record.tiebreak.at } : null,
      linkedFrom: linksTo(api.list("decision"), record.id).map(entry => ({ id: entry.record.id, title: entry.record.values?.title || "", relation: entry.relation })),
      comments: api.list("comment").filter(comment => comment.values.decisionId === record.id && !comment.values.deleted).length,
      ...(conflicts.length ? { conflicts } : {}),
    };
  }

  // decision.edit and decision.link: the owner's conflict-free, unarchived, non-review decision at the expected heads.
  ownerRecord(api, id, expectedHeads, actor) {
    const decision = api.get("decision", id);
    if (!decision) throw coded("not-found", "No decision matches {id}.", { id });
    if (!manages(api, decision, actor)) throw coded("not-owner", "Only the decision owner can change it.");
    if (hasConflicts(decision)) throw coded("conflict", "Resolve the decision's conflicts first.");
    if (decision.archived || pageDeleted(this.app, decision)) throw coded("archived", "This decision is archived. Unarchive it before changing it.");
    if (reviewsByDecision(this.app).has(id) || reviewShape(decision.values)) throw coded("review", "A review decision follows its page's review; it is not edited here.");
    if (!sameHeads(expectedHeads, decision.heads)) throw coded("stale", "The decision changed. Query it again and pass its current expectedHeads.");
    return decision;
  }

  // decision.edit {id, expectedHeads, patch}: the changed fields only, in one write. A definition change needs decision
  // format 2 and a draft or open vote; it returns which ballots it voids and whether the voters are asked to check again.
  async editVote(api, request, actor) {
    const id = await this.resolveDecision(api, request.id), decision = this.ownerRecord(api, id, request.expectedHeads, actor);
    const patch = editPatch(decision, request.patch), definition = Object.keys(patch).filter(field => DEFINITION.includes(field));
    if (definition.length) {
      if (teamOf(api).decisionFormat < 2) throw coded("format", EDITING_OFF);
      if (!["draft", "open"].includes(decision.values.status)) throw coded("not-editable", "Only a draft or an open vote can change its question, options or rules. Reopen voting first.");
    }
    if (Object.hasOwn(patch, "quorum") || Object.hasOwn(patch, "eligible")) checkQuorum(api, patch.quorum ?? decision.values.quorum, patch.eligible ?? decision.values.eligible);
    const reference = (await this.locate(id))?.path || "";
    if (!Object.keys(patch).length) return { decision: this.describeDecision(api, decision, { reference }), changed: [], recheck: false, voided: [] };
    const effects = definition.length ? editEffects(decision, api.list("ballot"), patch) : { recheck: false, voided: [] };
    const record = await this.enqueue(() => api.mutate("decision", id, withMovedLinks(api, decision.values, patch), { expectedHeads: decision.heads }));
    return { decision: this.describeDecision(api, record, { reference }), changed: Object.keys(patch).map(field => field === "rationale" ? "context" : field),
      recheck: effects.recheck, voided: effects.voided.map(({ actor: voter, choices, reason }) => ({ actor: voter, choices, reason })) };
  }

  // decision.link {id, expectedHeads, add?, remove?} (decision format 2): links to existing tasks, pages and decisions
  // (a decision by full ID or unique prefix); taskId stays the first linked task.
  async linkVote(api, request, actor) {
    const id = await this.resolveDecision(api, request.id), decision = this.ownerRecord(api, id, request.expectedHeads, actor);
    if (teamOf(api).decisionFormat < 2) throw coded("format", EDITING_OFF);
    const add = linkItems(request.add, "add"), remove = linkItems(request.remove, "remove", { remove: true });
    if (!add.length && !remove.length) throw coded("invalid", "Pass add, remove or both.");
    for (const link of add) {
      if (link.kind === "decision") {
        link.target = await this.resolveDecision(api, link.target);
        if (link.target === id) throw coded("invalid", "A decision cannot link to itself.");
      } else if (link.kind === "task") {
        if (!api.get("task", link.target)) throw coded("not-found", "No task matches {id}.", { id: link.target });
      } else {
        const file = this.app.vault.getAbstractFileByPath(link.target);
        if (!safeNotePath(link.target) || !safePath(link.target) || archivedPath(link.target, this.app) || inStore(link.target) || !(file instanceof TFile) || file.extension !== "md") {
          throw coded("path", "A page link needs an existing Markdown page outside archive, private and hidden folders and outside the Orbit store.");
        }
      }
    }
    // A removal names a linked decision by its full ID or a prefix of the links it has.
    for (const link of remove) if (link.kind === "decision" && link.target.length < 36) {
      const matches = (decision.values.links || []).filter(item => item.kind === "decision" && item.target.startsWith(link.target.toLowerCase()));
      if (matches.length === 1) link.target = matches[0].target;
    }
    // Pages at their current paths: a removal may name the stored or the current path; a moved page's link is stored anew.
    for (const link of remove) if (link.kind === "page") link.target = followPage(api, link.target);
    const next = applyLinkChanges(followedLinks(api, decision.values), { add, remove }, { taskExists: target => { const task = api.get("task", target); return Boolean(task) && !hasConflicts(task); } });
    if (next.links.length > MAX_LINKS) throw coded("invalid", "A decision links at most 50 tasks, pages and decisions.");
    const patch = linkPatch(decision.values, next), reference = (await this.locate(id))?.path || "";
    if (!Object.keys(patch).length) return { decision: this.describeDecision(api, decision, { reference }), changed: [] };
    const record = await this.enqueue(() => api.mutate("decision", id, patch, { expectedHeads: decision.heads }));
    return { decision: this.describeDecision(api, record, { reference }), changed: Object.keys(patch) };
  }

  // decision.tiebreak {id, choice} (decision format 2): the team's tie-breaker's choice for another member's vote that
  // ended tied at its effective deadline; every device reads it as the vote's result. On their own vote the tie-breaker
  // uses decision.end with choice.
  async tiebreakVote(api, request, actor) {
    const id = await this.resolveDecision(api, request.id), decision = api.get("decision", id), team = teamOf(api);
    if (!decision) throw coded("not-found", "No decision matches {id}.", { id });
    if (typeof request.choice !== "string" || !request.choice) throw coded("invalid", "choice must be the ID of one of the tied options.");
    if (team.decisionFormat < 2) throw coded("format", EDITING_OFF);
    if (typeof api.tiebreak !== "function") throw coded("format", "Update Orbit Identity to break ties.");
    if (!team.tieBreaker || team.tieBreaker !== actor) throw coded("not-tiebreaker", "Only the team's tie-breaker records a tie-break for another member's vote; the owner ends a tie with decision.end and choice.");
    if (decision.values.owner === actor) throw coded("owner", "This is your own vote: end it with decision.end and choice.");
    if (hasConflicts(decision)) throw coded("conflict", "Resolve the decision's conflicts first.");
    if (decision.archived || pageDeleted(this.app, decision)) throw coded("archived", "This decision is archived. Unarchive it before ending the vote.");
    const state = voteState(api, decision), result = state?.result || {};
    if (state?.phase === "closed" || state?.phase === "draft") throw coded("not-open", "Only an open vote can end.");
    if (state?.phase !== "ended") throw coded("running", "Voting is still running. Break the tie after its deadline, or once its owner ends voting.");
    if (result.kind !== "single" || !(result.tied || []).length) throw coded("not-tied", "This vote is not tied.");
    // A ballot cast just before the deadline on another device can still arrive.
    if (!tiebreakReady(state)) throw coded("running", "Voting stopped less than two minutes ago, and a vote cast on another device may still arrive. Break the tie from {time}.",
      { time: new Date(Date.parse(state.deadline) + GRACE_MS).toISOString() });
    // A tie-break that counts decides the vote; one that no longer counts (Identity drops it) lets the tie be broken again.
    if (state.waiting !== "tiebreak") throw coded("decided", "This tie is already broken.");
    if (!result.tied.includes(request.choice)) throw coded("choice", "Choose one of the tied options: {options}.", { options: result.tied.join(", ") });
    const record = await api.tiebreak(id, request.choice);
    return { decision: this.describeDecision(api, record || api.get("decision", id), { reference: (await this.locate(id))?.path || "" }) };
  }

  // decision.open {id, expectedHeads, closesAt?}: starts a draft, or reopens a closed vote without its outcome. After the
  // effective deadline a vote needs a new deadline to take ballots again: `closesAt` (decision format 2), refused with
  // `deadline` without one; under format 1 a closed vote reopens with its ballots closed, and an ended one cannot reopen.
  async reopenVote(api, decision, request) {
    const state = voteState(api, decision), format2 = teamOf(api).decisionFormat >= 2, values = decision.values;
    let closesAt = "";
    if (request.closesAt !== undefined && request.closesAt !== "") {
      if (!format2) throw coded("format", EDITING_OFF);
      const value = typeof request.closesAt === "string" ? request.closesAt.trim() : "";
      try { closesAt = /^\d{4}-\d\d-\d\d$/.test(value) ? deadlineIso(value) : value ? new Date(value).toISOString() : ""; } catch (_) { closesAt = ""; }
      if (!closesAt) throw coded("invalid", "closesAt must be an ISO time or a YYYY-MM-DD date.");
      if (Date.parse(closesAt) <= Date.now()) throw coded("invalid", "closesAt must be in the future.");
    }
    const past = state?.phase !== "draft" && Boolean(state?.deadline) && Date.parse(state.deadline) <= Date.now();
    if (past && !closesAt) {
      if (format2) throw coded("deadline", "The deadline has passed: pass a new closesAt in the future to reopen voting.");
      if (values.status === "open") throw coded("format", "The deadline has passed, and only decision format 2 can move it.");
    }
    const patch = { ...(values.status !== "open" ? { status: "open" } : {}), ...(values.outcome ? { outcome: "" } : {}), ...(closesAt ? { closesAt } : {}) };
    if (!Object.keys(patch).length) return decision;
    return this.enqueue(() => api.mutate("decision", decision.id, patch, { expectedHeads: decision.heads }));
  }

  // decision.query: summaries, newest change first; tallies and results with results: true; includeOlder loads every
  // packed decision first. older counts packed decisions still not loaded.
  async queryDecisions(api, request) {
    const { status, owner, text, eligible, linked, includeOlder = false, results = false, limit = 50 } = request;
    if (status !== undefined && !["draft", "open", "closed"].includes(status)) throw coded("invalid", "status must be draft, open or closed.");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw coded("invalid", "limit must be a whole number from 1 to 500.");
    for (const [name, value] of Object.entries({ owner, text, eligible, linked })) if (value !== undefined && typeof value !== "string") throw coded("invalid", "{name} must be a string.", { name });
    if (includeOlder === true && olderDecisions(api)) await api.thaw({ kind: "decision" });
    const me = api.getActor(), who = value => value === "@me" ? me : String(value).trim().replace(/^@/, "").toLowerCase();
    const needle = (text || "").trim().toLocaleLowerCase();
    // `status` filters by the computed phase: open is still voting, closed ended at its deadline or by its owner.
    const votes = new Map(api.list("decision").map(record => [record.id, voteState(api, record)]));
    const phases = { draft: ["draft"], open: ["voting"], closed: ["ended", "closed"] };
    const matches = api.list("decision").filter(record => {
      const values = record.values || {};
      if (status && !(phases[status] || []).includes(votes.get(record.id)?.phase)) return false;
      if (owner && values.owner !== who(owner)) return false;
      if (eligible && values.eligible?.length && !values.eligible.includes(who(eligible))) return false;
      if (linked && values.taskId !== linked && !(values.links || []).some(link => link?.target === linked || (link?.kind === "page" && followPage(api, link.target) === linked))) return false;
      return !needle || [values.title, values.rationale, ...(values.options || []).map(item => item.label)].some(value => String(value || "").toLocaleLowerCase().includes(needle));
    }).sort((a, b) => latestAt(b).localeCompare(latestAt(a)) || a.id.localeCompare(b.id));
    const reviews = reviewsByDecision(this.app);
    const decisions = matches.slice(0, limit).map(record => {
      const values = record.values || {}, vote = votes.get(record.id);
      // `status` and `closesAt` are stored; `phase`, `deadline`, `outcome` and `waiting` are the vote as computed now.
      const summary = { id: record.id, title: values.title, status: values.status, phase: vote?.phase || "", archived: Boolean(record.archived) || pageDeleted(this.app, record), ...deletedPage(this.app, record), owner: values.owner, mode: values.mode,
        closesAt: values.closesAt, deadline: vote?.deadline ?? values.closesAt, priority: priorityOf(values), eligible: values.eligible, quorum: values.quorum,
        outcome: vote ? vote.outcome : values.outcome || "", waiting: vote?.waiting || "", taskId: values.taskId || "",
        links: followedLinks(api, values).links || [], review: reviews.has(record.id) || reviewShape(values), heads: record.heads, updated: latestAt(record) };
      if (results && !hasConflicts(record) && vote?.tally) {
        Object.assign(summary, { tally: { counts: vote.tally.counts, voters: vote.tally.voters, quorumMet: vote.tally.quorumMet }, result: vote.result });
      }
      return summary;
    });
    return { count: matches.length, older: olderDecisions(api), decisions };
  }

  // The page an agent's vote goes into: an existing Markdown note where collaboration blocks may go (not archived,
  // private, hidden, excluded or inside the Orbit store, in either layout).
  insertTarget(insert) {
    if (!insert || typeof insert !== "object" || Array.isArray(insert)) throw coded("invalid", "insert must be {path} with at most one of line, after or heading.");
    const unknown = Object.keys(insert).filter(key => !["path", "line", "after", "heading"].includes(key));
    if (unknown.length) throw coded("invalid", "Unknown insert fields: {keys}.", { keys: unknown.join(", ") });
    const path = insert.path;
    if (typeof path !== "string" || !safePath(path) || archivedPath(path, this.app) || inStore(path)) {
      throw coded("path", "insert.path must be a Markdown page outside archive, private and hidden folders and outside the Orbit store.");
    }
    try { this.app.plugins?.plugins?.["orbit-identity"]?.validateNotePath?.(path); } catch (error) { throw coded("path", error.message); }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || file.extension !== "md") throw coded("path", "insert.path must name an existing Markdown page.");
    return file;
  }

  // The @ line above an agent's vote: "@所有人" for everyone, or "@alice @bob" (fixed text in shared pages).
  mentionLine(mention) {
    if (mention === undefined || mention === null) return "";
    if (mention === "all") return "@所有人";
    if (!Array.isArray(mention) || !mention.length) throw coded("invalid", "mention must be \"all\" or a list of GitHub logins.");
    const logins = [...new Set(mention.map(login => String(login).trim().replace(/^@/, "").toLowerCase()))];
    if (logins.some(login => !validLogin(login))) throw coded("invalid", "mention must be \"all\" or a list of GitHub logins.");
    return logins.map(login => `@${login}`).join(" ");
  }

  // decision.create: validates everything (values, page, place, mention) before writing, creates and (unless start is
  // false) starts the vote, then puts the block (and the @ line) into the page, or saves its reference note when there
  // is no insert. Returns {decision, path, line} with the 1-based line of the block's fence.
  async createVote(api, request) {
    const values = createValues(request.values);
    checkQuorum(api, values.quorum, values.eligible);
    if (request.start !== undefined && typeof request.start !== "boolean") throw coded("invalid", "start must be true or false.");
    const start = request.start !== false;
    if (start && values.closesAt && Date.parse(values.closesAt) <= Date.now()) throw coded("invalid", "closesAt must be in the future.");
    try { checkTask(api, values.taskId); } catch (error) { throw coded("invalid", error.message); }
    let file = null, mention = "";
    if (request.insert !== undefined) {
      file = this.insertTarget(request.insert);
      mention = this.mentionLine(request.mention);
      placeBlock(await this.app.vault.read(file), request.insert, { block: decisionBlock(newId()), mention });
    } else if (request.mention !== undefined) throw coded("invalid", "mention needs insert: the @ line goes into the page, right above the block.");
    const id = newId();
    await this.enqueue(() => api.mutate("decision", id, { ...values, status: start ? "open" : "draft" }));
    if (!file) {
      let path = "";
      try { path = await this.saveReference(id); }
      catch (error) { throw coded("note-failed", "The vote {id} was created, but its reference note could not be written: {message} Do not create a duplicate.", { id, message: error.message }); }
      let line = 0;
      try { const raw = await this.app.vault.adapter.read(path), index = raw.indexOf(JSON.stringify({ id })); line = index >= 0 ? raw.slice(0, index).split("\n").length - 1 : 0; } catch (_) { line = 0; }
      return { decision: this.describeDecision(api, api.get("decision", id), { reference: path }), path, line };
    }
    let line = 0;
    try {
      await this.app.vault.process(file, text => { const placed = placeBlock(text, request.insert, { block: decisionBlock(id), mention }); line = placed.line; return placed.text; });
    } catch (error) {
      let reference = "";
      try { reference = await this.saveReference(id); } catch (_) { reference = ""; }
      throw coded("insert-failed", reference ? "The vote {id} was created, but its block could not go into {path}: {message} It is in its reference note {reference}; do not create a duplicate."
        : "The vote {id} was created, but its block could not go into {path}: {message} Do not create a duplicate.", { id, path: file.path, message: error.message, reference });
    }
    return { decision: this.describeDecision(api, api.get("decision", id), { reference: file.path }), path: file.path, line };
  }

  // Dispose the threads of the previous Comments instance first, then remount every rendered decision.
  commentsChanged(unloading) {
    if (unloading) retireComments(this.app);
    for (const renderer of [...this.renderers]) renderer.mountDiscussion(true);
  }

  // Decision comments always open inline under a decision card: the caller's card or row
  // (the shared module reuses a section already rendered there), a visible rendered decision
  // block, or else the decision dialog with its thread expanded. Never a separate comment card.
  openDiscussion(id, { anchor = null } = {}) {
    if (!this.active || !provider(this.app)?.get("decision", id)) throw new Error("Decision unavailable.");
    const comments = commentsApi(this.app);
    if (typeof comments?.openDiscussion !== "function") throw new Error(t(COMMENTS_MISSING));
    const shown = child => child.id === id && child.alive && child.root?.isConnected !== false
      && (typeof child.root?.isShown !== "function" || child.root.isShown());
    const renderer = [...this.renderers].find(shown);
    if (anchor) {
      this.commentDrafts ||= new Map();
      try {
        return comments.openDiscussion({ app: this.app, owner: this, anchor, drafts: this.commentDrafts, topicKind: "decision", topicId: id, sourcePath: renderer?.sourcePath || "" });
      } catch (_) { /* No usable inline host at the anchor; fall through to the decision itself. */ }
    }
    if (renderer?.discussionCleanup?.open) {
      renderer.discussionCleanup.open({ scroll: true });
      return true;
    }
    return this.openDecision(id, { discussion: true });
  }

  openDecision(id, options = {}) {
    if (!this.active) throw new Error("Orbit Decisions is disabled. Enable it and try again.");
    new DecisionModal(this, blockId(JSON.stringify({ id })), { discussion: options?.discussion === true, ballot: options?.ballot === true, commentId: options?.commentId || "" }).open();
    return true;
  }

  async copy(text) {
    if (!globalThis.navigator?.clipboard?.writeText) throw new Error("Clipboard access is unavailable. Select and copy the reference manually.");
    await globalThis.navigator.clipboard.writeText(text);
    return true;
  }

  // Explicit-action errors go to the caller's inline status line. A Notice is only the
  // fallback for commands with no view (or a view that closed during the action).
  async guard(action, feedback = null) {
    report(feedback, "");
    try { return await action(); } catch (error) {
      if (feedback && feedback.isConnected !== false) report(feedback, errorMessage(error), "error");
      else notifyError(error);
      return false;
    }
  }

  onunload() {
    this.active = false;
    void this.logger?.dispose().catch(() => {});
    this.api = undefined;
    this.homes?.dispose();
    openQuickVote()?.close();
    for (const modal of [...this.modals]) modal.close();
    for (const renderer of [...this.renderers]) renderer.unload();
  }
};
