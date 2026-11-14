"use strict";

// Agent requests (CONTRACT "Agent query/write interface"): the request operations as methods of the plugin, and the
// checks of the values that decision.create, decision.edit and decision.link take.
const { TFile } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { manages } = require("./admin");
const { safePath, archivedPath } = require("../../orbit-core/collab/markdown");
const { inStore } = require("../../orbit-core/collab/store-layout");
const { newId } = require("../../orbit-core/runtime/ids");
const { validLogin } = require("../../orbit-core/runtime/login");
const { safeNotePath } = require("../../orbit-core/storage/vault-paths");
const { reviewsByDecision, journalListing, decisionRecords } = require("../../orbit-core/collab/trajectory");
const { voteResult, tieBreakerOf, tiebreakReady, reviewShape, GRACE_MS } = require("./results");
const { checkVote } = require("./lists");
const { placeBlock } = require("./placement");
const { DEFINITION, RELATIONS, MAX_LINKS, OPTION_ID, assignOptionIds, definitionChanges, editEffects, applyLinkChanges, linkPatch, linksTo } = require("./editing");
const { errorMessage, coded, agentError } = require("./errors");
const { PRIORITIES, priorityOf, hasConflicts, teamOf, EDITING_OFF, checkQuorum, deadlineIso, voteState, coldDecision, olderDecisions, pageDeleted, deletedPage, sameHeads } = require("./vote-view");
const { provider, followPage, followedLinks, withMovedLinks, requireIdentity, freshIdentity } = require("./providers");
const { checkTask } = require("./tasks");
const { decisionBlock } = require("./blocks");

// The time of a record's latest event (ISO), for "newest first".
const latestAt = record => (record?.history || []).reduce((latest, event) => event.at > latest ? event.at : latest, "");

// decision.create values: title and options (labels or {id, label}) and optional mode, allowOther, eligible, quorum,
// closesAt (ISO, or YYYY-MM-DD for the end of that day), priority, context and taskId. Unknown keys are refused, so a
// misspelled field never silently takes its default.
const CREATE_KEYS = Object.freeze(["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt", "priority", "context", "taskId"]);
const PROPOSE_KEYS = Object.freeze([...CREATE_KEYS, "links"]);
const DEFAULT_PROPOSE_OPTIONS = Object.freeze([{ id: "yes", label: "Yes" }, { id: "no", label: "No" }]);
function createValues(input, { draft = false } = {}) {
  const allowedKeys = draft ? PROPOSE_KEYS : CREATE_KEYS;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw coded("invalid", "values must be an object with title and options.");
  const unknown = Object.keys(input).filter(key => !allowedKeys.includes(key));
  if (unknown.length) throw coded("invalid", "Unknown values: {keys}. Use {allowed}.", { keys: unknown.join(", "), allowed: allowedKeys.join(", ") });
  const rawOptions = draft && input.options === undefined ? DEFAULT_PROPOSE_OPTIONS : input.options;
  if (!Array.isArray(rawOptions)) throw coded("invalid", "values.options must list the options, as labels or {id, label}.");
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const labels = rawOptions.map(item => typeof item === "string" ? item.trim() : item && typeof item === "object" && typeof item.label === "string" ? item.label.trim() : null);
  if (labels.some(label => label === null)) throw coded("invalid", "Each option is a label or {id, label}.");
  const problem = checkVote(title, labels);
  if (problem) throw coded("invalid", problem);
  const given = new Set(rawOptions.filter(item => item && typeof item === "object" && typeof item.id === "string").map(item => item.id));
  let next = 1;
  const options = rawOptions.map((item, index) => {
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

class DecisionRequests {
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
      // an error. Only an owner who breaks a tie that waits closes it here, with `choice`, and (decision format 2) the owner
      // of a vote that "Other" leads, with the option they choose.
      const record = api.get("decision", id), state = voteState(api, record);
      const breaks = Boolean(request.choice) && state?.phase === "ended" && ((state.waiting === "tiebreak" && (tieBreakerOf(api) || record?.values.owner) === actor)
        || (state.waiting === "owner" && Boolean(state.result?.other)));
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
      const input = request.values;
      const values = createValues(input, { draft: true });
      try { checkTask(api, values.taskId); } catch (error) { throw coded("invalid", error.message); }
      const task = values.taskId ? api.get("task", values.taskId) : null;
      if (input.eligible === undefined && task) {
        const assignees = [...new Set((task.assignees?.length ? task.assignees : task.values?.assignee ? [task.values.assignee] : [])
          .map(login => String(login).trim().replace(/^@/, "").toLowerCase()).filter(login => validLogin(login)))];
        values.eligible = assignees;
      }
      checkQuorum(api, values.quorum, values.eligible);
      const id = newId();
      if (input.links !== undefined) {
        const parsedLinks = await this.validateAddLinks(api, id, linkItems(input.links, "links"));
        const next = applyLinkChanges({ taskId: values.taskId, links: [] }, { add: parsedLinks }, { taskExists: target => { const row = api.get("task", target); return Boolean(row) && !hasConflicts(row); } });
        if (next.links.length > MAX_LINKS) throw coded("invalid", "A decision links at most 50 tasks, pages and decisions.");
        values.taskId = next.taskId;
        if (next.links.length) values.links = next.links;
      }
      await this.enqueue(() => api.mutate("decision", id, { ...values, status: "draft" }));
      if (values.taskId) {
        const liveTask = api.get("task", values.taskId);
        if (liveTask && !hasConflicts(liveTask) && !liveTask.values?.decisionId && (!liveTask.source || liveTask.source.managed || liveTask.source.documentTask)) {
          try { await this.enqueue(() => api.mutate("task", values.taskId, { decisionId: id }, { expectedHeads: liveTask.heads })); }
          catch (_) { /* Inline or read-only tasks keep the decision-side link only. */ }
        }
      }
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
    const ballots = decisionRecords(api, "ballot", record.id);
    const vote = voteState(api, record), tally = conflicts.length ? null : vote?.tally || null;
    const castAt = actor => latestAt(ballots.find(ballot => ballot.values.owner === actor));
    const label = id => id === "other" ? "Other" : values.options?.find(item => item.id === id)?.label || "";
    return {
      state: vote && { phase: vote.phase, deadline: vote.deadline, extensions: vote.extensions, unanswered: vote.unanswered, outcome: vote.outcome,
        outcomeLabel: vote.outcome ? label(vote.outcome) : "", decidedBy: vote.decidedBy, waiting: vote.waiting, counting: Boolean(vote.counting), conflicted: vote.conflicted },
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
      linkedFrom: linksTo(journalListing(api, "decision"), record.id).map(entry => ({ id: entry.record.id, title: entry.record.values?.title || "", relation: entry.relation })),
      comments: decisionRecords(api, "comment", record.id).filter(comment => !comment.values.deleted).length,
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
    const effects = definition.length ? editEffects(decision, decisionRecords(api, "ballot", decision.id), patch, Date.now(), { format: teamOf(api).decisionFormat }) : { recheck: false, voided: [] };
    const record = await this.enqueue(() => api.mutate("decision", id, withMovedLinks(api, decision.values, patch), { expectedHeads: decision.heads }));
    return { decision: this.describeDecision(api, record, { reference }), changed: Object.keys(patch).map(field => field === "rationale" ? "context" : field),
      recheck: effects.recheck, voided: effects.voided.map(({ actor: voter, choices, reason }) => ({ actor: voter, choices, reason })) };
  }

  async validateAddLinks(api, id, add) {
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
    return add;
  }

  // decision.link {id, expectedHeads, add?, remove?} (decision format 2): links to existing tasks, pages and decisions
  // (a decision by full ID or unique prefix); taskId stays the first linked task.
  async linkVote(api, request, actor) {
    const id = await this.resolveDecision(api, request.id), decision = this.ownerRecord(api, id, request.expectedHeads, actor);
    if (teamOf(api).decisionFormat < 2) throw coded("format", EDITING_OFF);
    const add = linkItems(request.add, "add"), remove = linkItems(request.remove, "remove", { remove: true });
    if (!add.length && !remove.length) throw coded("invalid", "Pass add, remove or both.");
    await this.validateAddLinks(api, id, add);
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
    const records = journalListing(api, "decision"), votes = new Map(records.map(record => [record.id, voteState(api, record)]));
    const phases = { draft: ["draft"], open: ["voting"], closed: ["ended", "closed"] };
    const matches = records.filter(record => {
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
    if (typeof path !== "string" || !safeNotePath(path) || !safePath(path) || archivedPath(path, this.app) || inStore(path)) {
      throw coded("path", "insert.path must be a Markdown page outside archive, private and hidden folders and outside the Orbit store.");
    }
    try {
      const validate = provider(this.app)?.validateNotePath || this.app.plugins?.plugins?.["orbit-identity"]?.validateNotePath;
      validate?.call(this.app.plugins?.plugins?.["orbit-identity"], path);
    } catch (error) { throw coded("path", error.message); }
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
}

module.exports = { DecisionRequests };
