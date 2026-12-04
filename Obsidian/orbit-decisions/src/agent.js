"use strict";

const { TFile } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { safePath, archivedPath, safeNotePath } = require("../../orbit-core/storage/vault-paths");
const { inStore } = require("../../orbit-core/collab/store-layout");
const { newId } = require("../../orbit-core/runtime/ids");
const { validLogin } = require("../../orbit-core/runtime/login");
const { reviewsByDecision, journalListing, decisionRecords } = require("../../orbit-core/collab/trajectory");
const { placeBlock } = require("../../orbit-core/collab/placement");
const {
  voteResult, tieBreakerOf, tiebreakReady, reviewShape, GRACE_MS, DEFINITION, RELATIONS, MAX_LINKS, OPTION_ID,
  assignOptionIds, definitionChanges, editEffects, normalizeLogins, parseClosesAt, validateDecisionInput, applyLinkChanges, linkPatch, linksTo,
} = require("./results");
const { checkVote } = require("./lists");
const { errorMessage, coded, agentError } = require("./errors");
const {
  PRIORITIES, priorityOf, hasConflicts, teamOf, EDITING_OFF, checkQuorum, deadlineIso,
  voteState, heldBallotsFor, coldDecision, olderDecisions, pageDeleted, deletedPage, sameHeads,
} = require("./vote-view");
const { provider, manages, validateNotePath, followPage, followedLinks, withMovedLinks, requireIdentity, refreshedIdentity } = require("./providers");
const { checkTask } = require("./tasks");
const { decisionBlock, editRefusal } = require("./blocks");

const EVERYONE_MENTION = "@所有人";
const RESERVED_MENTIONS = new Set(["all", "everyone"]);
const CREATE_KEYS = ["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt", "priority", "context", "taskId"];
const PROPOSE_KEYS = [...CREATE_KEYS, "links"];
const EDIT_KEYS = ["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt", "context", "priority"];
const DEFAULT_PROPOSE_OPTIONS = [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }];
const latestAt = rec => (rec?.history || []).reduce((m, e) => (e.at > m ? e.at : m), "");

function parseRawOptions(raw, { collapse = false } = {}) {
  if (!Array.isArray(raw)) throw coded("invalid", "values.options must list the options, as labels or {id, label}.");
  const clean = s => (collapse ? s.replace(/\s+/g, " ").trim() : s.trim());
  const rows = raw.map(item => (typeof item === "string" ? { label: clean(item) }
    : item && typeof item === "object" && !Array.isArray(item) && typeof item.label === "string" && Object.keys(item).every(k => k === "id" || k === "label")
      ? { id: item.id, label: clean(item.label) } : null));
  if (rows.some(r => r === null)) throw coded("invalid", "Each option is a label or {id, label}.");
  for (const r of rows) {
    if (r.id !== undefined && (typeof r.id !== "string" || !OPTION_ID.test(r.id) || r.id === "other")) {
      throw coded("invalid", "Option IDs use a-z, 0-9 and \"-\" (at most 32, never \"other\"): {id}.", { id: String(r.id) });
    }
  }
  return rows;
}

function checkExtraFields(input, target) {
  if (Object.hasOwn(input, "context")) {
    if (typeof input.context !== "string" || input.context.length > 10000) throw coded("invalid", "context must be Markdown text of at most 10000 characters.");
    target.rationale = input.context.trim();
  }
  if (Object.hasOwn(input, "priority")) {
    if (!PRIORITIES.includes(input.priority)) throw coded("invalid", "priority must be one of {priorities}.", { priorities: PRIORITIES.join(", ") });
    target.priority = input.priority;
  }
}

function createValues(input, { draft = false } = {}) {
  const allowed = draft ? PROPOSE_KEYS : CREATE_KEYS;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw coded("invalid", "values must be an object with title and options.");
  const unknown = Object.keys(input).filter(k => !allowed.includes(k));
  if (unknown.length) throw coded("invalid", "Unknown values: {keys}. Use {allowed}.", { keys: unknown.join(", "), allowed: allowed.join(", ") });
  const rows = parseRawOptions(draft && input.options === undefined ? DEFAULT_PROPOSE_OPTIONS : input.options);
  const valid = validateDecisionInput({
    title: typeof input.title === "string" ? input.title.trim() : "", labels: rows.map(r => r.label), mode: input.mode ?? "single",
    allowOther: input.allowOther ?? true, eligible: input.eligible ?? [], quorum: input.quorum ?? 1, closesAt: parseClosesAt(input.closesAt, { deadlineIso }), cleanLogins: true, strictQuorum: true,
  });
  const given = new Set(rows.map(r => r.id).filter(Boolean));
  let next = 1;
  const options = rows.map(r => { if (r.id !== undefined) return { id: r.id, label: r.label }; while (given.has(`option-${next}`)) next++; return { id: `option-${next++}`, label: r.label }; });
  if (new Set(options.map(o => o.id)).size !== options.length) throw coded("invalid", "Option IDs must differ.");
  const extra = { priority: "none", rationale: "" };
  checkExtraFields({ priority: input.priority ?? "none", context: input.context ?? "" }, extra);
  const taskId = input.taskId ?? "";
  if (typeof taskId !== "string") throw coded("invalid", "taskId must be a task ID or \"\".");
  return { ...valid, options, ...extra, permission: "team", outcome: "", taskId };
}

function editPatch(decision, input, now = Date.now()) {
  if (!input || typeof input !== "object" || Array.isArray(input) || !Object.keys(input).length) throw coded("invalid", "patch must be an object with the fields to change: {allowed}.", { allowed: EDIT_KEYS.join(", ") });
  const unknown = Object.keys(input).filter(k => !EDIT_KEYS.includes(k));
  if (unknown.length) throw coded("invalid", "Unknown patch fields: {keys}. Use {allowed}.", { keys: unknown.join(", "), allowed: EDIT_KEYS.join(", ") });
  const values = decision.values, draft = {}, given = k => Object.hasOwn(input, k);
  if (given("title")) { if (typeof input.title !== "string") throw coded("invalid", "title must be text."); draft.title = input.title.trim(); }
  if (given("options")) {
    const rows = parseRawOptions(input.options, { collapse: true });
    if (rows.some(r => !r.label)) throw coded("invalid", "Each option needs a label.");
    for (const r of rows) if (r.id === undefined) r.id = (values.options || []).find(o => o.label.trim() === r.label)?.id;
    const problem = checkVote(draft.title ?? values.title, rows.map(r => r.label));
    if (problem) throw coded("invalid", problem);
    const ids = rows.map(r => r.id).filter(Boolean);
    if (new Set(ids).size !== ids.length) throw coded("invalid", "Option IDs must differ.");
    try { draft.options = assignOptionIds(decision, rows); } catch (e) { throw coded("invalid", e.message); }
  } else if (given("title")) {
    const problem = checkVote(draft.title, (values.options || []).map(o => o.label));
    if (problem) throw coded("invalid", problem);
  }
  if (given("mode")) { if (input.mode !== "single" && input.mode !== "multiple") throw coded("invalid", "mode must be single or multiple."); draft.mode = input.mode; }
  if (given("allowOther")) { if (typeof input.allowOther !== "boolean") throw coded("invalid", "allowOther must be true or false."); draft.allowOther = input.allowOther; }
  if (given("eligible")) draft.eligible = normalizeLogins(input.eligible, { clean: true, message: "eligible must list GitHub logins; [] lets every member vote." });
  if (given("quorum")) { if (!Number.isSafeInteger(input.quorum) || input.quorum < 0 || input.quorum > 10000) throw coded("invalid", "quorum must be a whole number from 0 to 10000."); draft.quorum = input.quorum; }
  if (given("closesAt")) {
    const iso = parseClosesAt(input.closesAt, { deadlineIso });
    if (iso && iso !== values.closesAt && Date.parse(iso) <= now) throw coded("invalid", "closesAt must be in the future.");
    draft.closesAt = iso;
  }
  const patch = definitionChanges(values, draft), extra = {};
  checkExtraFields(input, extra);
  if (Object.hasOwn(extra, "rationale") && extra.rationale !== (values.rationale || "")) patch.rationale = extra.rationale;
  if (Object.hasOwn(extra, "priority") && extra.priority !== priorityOf(values)) patch.priority = extra.priority;
  return patch;
}

function linkItems(list, name, { remove = false } = {}) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || !list.every(x => x && typeof x === "object" && !Array.isArray(x) && Object.keys(x).every(k => k === "kind" || k === "target" || k === "relation"))) {
    throw coded("invalid", "{name} must list links {kind, target, relation}.", { name });
  }
  return list.map(x => {
    const kind = x.kind, target = typeof x.target === "string" ? x.target.trim() : "";
    if (!Object.hasOwn(RELATIONS, kind) || !target) throw coded("invalid", "A link needs kind task, page or decision and a target.");
    const relation = x.relation ?? (kind === "decision" ? "" : "link");
    if (!remove && !RELATIONS[kind].includes(relation)) throw coded("invalid", kind === "decision" ? "A decision link needs the relation supersedes, follows or related." : "Task and page links use the relation link.");
    return { kind, target, relation };
  });
}

class DecisionRequests {
  async request(request) {
    try { return await this.handle(request); }
    catch (error) { throw require("../../orbit-core/runtime/request-errors").requestError(agentError(error)); }
  }

  async handle(request) {
    if (!this.active || !request || typeof request !== "object") throw coded("invalid", "Provide a JSON request to an enabled Decisions plugin.");
    const operation = request.operation, { DECISIONS_REQUEST_FIELDS } = require("./request-fields");
    const fields = Object.hasOwn(DECISIONS_REQUEST_FIELDS, operation) ? DECISIONS_REQUEST_FIELDS[operation] : null;
    if (!fields) throw Object.assign(new Error("Unknown Decisions request operation."), { code: "UNKNOWN_OPERATION" });
    const unknown = Object.keys(request).filter(k => !fields.includes(k));
    if (unknown.length) throw coded("invalid", "Unknown {operation} fields: {fields}. It takes {accepted}.", { operation, fields: unknown.join(", "), accepted: fields.filter(k => k !== "operation").join(", ") || "no parameters" });
    if (operation === "decision.query") {
      const api = provider(this.app);
      if (!api) throw Object.assign(new Error("Enable Orbit Identity with API v1, then refresh this decision."), { code: "NOT_READY" });
      return this.queryDecisions(api, request);
    }
    const api = await refreshedIdentity(this.app), actor = api.getActor();
    switch (operation) {
      case "decision.get": {
        const id = await this.resolveDecision(api, request.id), rec = api.get("decision", id);
        if (!rec) throw coded("not-found", "No decision matches {id}.", { id });
        return this.describeWithRef(api, rec);
      }
      case "decision.create": return this.createVote(api, request);
      case "decision.propose": return this.proposeVote(api, request);
      case "decision.edit": return this.editVote(api, request, actor);
      case "decision.link": return this.linkVote(api, request, actor);
      case "decision.end": return this.endRequest(api, request, actor);
      case "decision.tiebreak": return this.tiebreakVote(api, request, actor);
      case "decision.delete": return this.deleteRequest(api, request, actor);
      case "decision.open":
      case "decision.conclude":
      case "decision.apply": return this.ownerAction(api, operation, request, actor);
      default: throw Object.assign(new Error("Unknown Decisions request operation."), { code: "UNKNOWN_OPERATION" });
    }
  }

  async describeWithRef(api, record) { return this.describeDecision(api, record, { reference: (await this.locate(record.id))?.path || "" }); }

  async endRequest(api, request, actor) {
    const id = await this.resolveDecision(api, request.id);
    if (request.choice !== undefined && typeof request.choice !== "string") throw coded("invalid", "choice must be the ID of one of the tied options.");
    const rec = api.get("decision", id), state = voteState(api, rec);
    const breaks = Boolean(request.choice) && state?.phase === "ended" && ((state.waiting === "tiebreak" && (tieBreakerOf(api) || rec?.values.owner) === actor) || (state.waiting === "owner" && Boolean(state.result?.other)));
    if (manages(api, rec, actor) && !hasConflicts(rec) && (state?.phase === "ended" || state?.phase === "closed") && !breaks) {
      const described = await this.describeWithRef(api, rec);
      return { decision: described, state: described.state, ended: true };
    }
    const ended = await this.endVote(id, { expectedHeads: request.expectedHeads, choice: request.choice || "", actor });
    return { decision: await this.describeWithRef(api, ended), ...(ended?.values?.status === "open" ? { stopped: true, decider: tieBreakerOf(api) || ended.values.owner } : {}) };
  }

  async deleteRequest(api, request, actor) {
    const id = await this.resolveDecision(api, request.id), d = api.get("decision", id);
    if (!d) throw coded("not-found", "No decision matches {id}.", { id });
    if (!manages(api, d, actor)) throw coded("not-owner", "Only the owner can delete this decision.");
    if (!sameHeads(request.expectedHeads, d.heads)) throw coded("stale", "The decision changed. Query it again and pass its current expectedHeads.");
    const keys = await this.enqueue(() => this.deleteDecision(id, d.heads, { notice: false }));
    let receipt = "";
    try { receipt = api.hidden?.("decision", id)?.receipt || ""; } catch {}
    return { receipt, keys };
  }

  async proposeVote(api, request) {
    const input = request.values, values = createValues(input, { draft: true });
    try { checkTask(api, values.taskId); } catch (e) { throw coded("invalid", e.message); }
    const task = values.taskId ? api.get("task", values.taskId) : null;
    if (input.eligible === undefined && task) {
      const raw = task.assignees?.length ? task.assignees : task.values?.assignee ? [task.values.assignee] : [];
      values.eligible = [...new Set(raw.map(l => String(l).trim().replace(/^@/, "").toLowerCase()).filter(validLogin))];
    }
    checkQuorum(api, values.quorum, values.eligible);
    const id = newId();
    if (input.links !== undefined) {
      const parsed = await this.validateAddLinks(api, id, linkItems(input.links, "links"));
      const next = applyLinkChanges({ taskId: values.taskId, links: [] }, { add: parsed }, { taskExists: k => { const r = api.get("task", k); return Boolean(r) && !hasConflicts(r); } });
      if (next.links.length > MAX_LINKS) throw coded("invalid", "A decision links at most 50 tasks, pages and decisions.");
      values.taskId = next.taskId;
      if (next.links.length) values.links = next.links;
    }
    await this.enqueue(() => api.mutate("decision", id, { ...values, status: "draft" }));
    if (values.taskId) {
      const live = api.get("task", values.taskId);
      if (live && !hasConflicts(live) && !live.values?.decisionId && (!live.source || live.source.managed || live.source.documentTask)) {
        try { await this.enqueue(() => api.mutate("task", values.taskId, { decisionId: id }, { expectedHeads: live.heads })); }
        catch (err) { this.logger?.warn?.("decisions.propose-task-link-failed", { error: err?.message || "Error" }); }
      }
    }
    try { await this.saveReference(id); }
    catch (err) { throw new Error(t("The draft was saved, but its note could not be created: {message}. Find it under Browse decisions; do not create a duplicate.", { message: errorMessage(err) })); }
    return api.get("decision", id);
  }

  async ownerAction(api, operation, request, actor) {
    const id = await this.resolveDecision(api, request.id), d = api.get("decision", id);
    if (!d || !manages(api, d, actor) || hasConflicts(d)) throw coded(d ? "not-owner" : "not-found", "Only the decision owner can perform this action on a conflict-free record.");
    if (!sameHeads(request.expectedHeads, d.heads)) throw coded("stale", "Provide the current decision expectedHeads after reviewing it.");
    if (operation === "decision.open") return this.reopenVote(api, d, request);
    if (operation === "decision.conclude") return this.enqueue(() => api.mutate("decision", id, { status: "closed", outcome: request.outcome, rationale: request.rationale || "" }, { expectedHeads: d.heads }));
    const settled = v => (v?.phase === "ended" || v?.phase === "closed") && Boolean(v.outcome), state = voteState(api, d);
    if (request.confirmed !== true || !settled(state) || !d.values.taskId) throw coded("invalid", "Explicit confirmation, a result of an ended vote and a linked task are required.");
    if (!request.patch || Object.keys(request.patch).some(k => k !== "status" && k !== "assignee" && k !== "assignees") || !Array.isArray(request.expectedTaskHeads)) {
      throw coded("invalid", "Supply only the reviewed task status/people patch and current expectedTaskHeads.");
    }
    const beforeWrite = () => {
      if (!this.active || requireIdentity(this.app, actor) !== api) throw coded("stale", "Decision or Identity provider changed before application.");
      const cur = api.get("decision", d.id), now = voteState(api, cur);
      if (!cur || hasConflicts(cur) || !manages(api, cur, actor) || !settled(now) || now.outcome !== state.outcome || !sameHeads(cur.heads, d.heads)) {
        throw coded("stale", "Decision changed before task application. Review the current outcome again.");
      }
    };
    const intent = await api.workspace.audit({ action: "apply-decision-intent", actor, decisionId: d.id, taskId: d.values.taskId, outcome: state.outcome, patch: request.patch });
    beforeWrite();
    const task = await api.mutate("task", d.values.taskId, request.patch, { expectedHeads: request.expectedTaskHeads, beforeWrite });
    await api.workspace.audit({ action: "apply-decision-completed", actor, intent, decisionId: d.id, taskId: d.values.taskId });
    return task;
  }

  async resolveDecision(api, value) {
    const text = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (!/^[0-9a-f-]{8,36}$/.test(text)) throw coded("invalid", "id must be a decision ID or a unique prefix of at least 8 characters.");
    const ids = new Set(api.list("decision").map(r => r.id));
    try { for (const x of api.coldTopics?.({ kind: "decision" })?.topics || []) ids.add(x.id); } catch {}
    const matches = text.length === 36 ? (ids.has(text) || coldDecision(api, text) ? [text] : []) : [...ids].filter(id => id.startsWith(text));
    if (!matches.length) {
      let hidden = null;
      try { hidden = text.length === 36 ? api.hidden?.("decision", text) : null; } catch {}
      if (hidden) throw coded("deleted", "This decision was deleted; journal.restore with receipt {receipt} brings it back.", { receipt: hidden.receipt });
      throw coded("not-found", "No decision matches {id}.", { id: text });
    }
    if (matches.length > 1) throw coded("ambiguous", "{count} decisions match {id}; use more characters.", { id: text, count: matches.length });
    await this.thawDecision(api, matches[0]);
    return matches[0];
  }

  baseSummary(api, record, vote, reviews) {
    const v = record?.values || {};
    return {
      id: record.id, title: v.title, mode: v.mode, eligible: v.eligible, quorum: v.quorum, closesAt: v.closesAt,
      priority: priorityOf(v), owner: v.owner, status: v.status, taskId: v.taskId || "", links: followedLinks(api, v).links || [],
      heads: record.heads, archived: Boolean(record.archived) || pageDeleted(this.app, record), ...deletedPage(this.app, record),
      review: reviews.has(record.id) || reviewShape(v),
    };
  }

  describeDecision(api, record, { reference = "" } = {}) {
    const v = record?.values || {}, conflicts = Object.keys(record?.conflicts || {}), ballots = decisionRecords(api, "ballot", record.id);
    const vote = voteState(api, record), tally = conflicts.length ? null : vote?.tally || null;
    const castAt = actor => latestAt(ballots.find(b => b.values.owner === actor));
    const label = id => (id === "other" ? "Other" : v.options?.find(o => o.id === id)?.label || "");
    return {
      ...this.baseSummary(api, record, vote, reviewsByDecision(this.app)),
      state: vote && { phase: vote.phase, deadline: vote.deadline, extensions: vote.extensions, unanswered: vote.unanswered, outcome: vote.outcome, outcomeLabel: vote.outcome ? label(vote.outcome) : "", decidedBy: vote.decidedBy, waiting: vote.waiting, counting: Boolean(vote.counting), conflicted: vote.conflicted },
      options: v.options, allowOther: v.allowOther, context: v.rationale || "", outcome: v.outcome || "", outcomeLabel: v.outcome ? label(v.outcome) : "", reference,
      tally: tally && { counts: tally.counts, voters: tally.voters, quorumMet: tally.quorumMet, excluded: tally.excluded, ballots: tally.ballots.map(b => ({ actor: b.actor, choices: b.choices, otherText: b.otherText, at: typeof b.at === "number" ? new Date(b.at).toISOString() : b.at || castAt(b.actor), ...(b.preEdit !== undefined ? { preEdit: b.preEdit } : {}) })), ...(Array.isArray(tally.void) ? { void: tally.void } : {}) },
      result: tally ? voteResult(v, tally) : null,
      tiebreak: record.tiebreak ? { choice: record.tiebreak.choice, label: label(record.tiebreak.choice), actor: record.tiebreak.actor, at: record.tiebreak.at } : null,
      linkedFrom: linksTo(journalListing(api, "decision"), record.id).map(e => ({ id: e.record.id, title: e.record.values?.title || "", relation: e.relation })),
      comments: decisionRecords(api, "comment", record.id).filter(c => !c.values.deleted).length,
      ...(conflicts.length ? { conflicts } : {}),
    };
  }

  ownerRecord(api, id, expectedHeads, actor) {
    const d = api.get("decision", id);
    if (!d) throw coded("not-found", "No decision matches {id}.", { id });
    if (!manages(api, d, actor)) throw coded("not-owner", "Only the decision owner can change it.");
    if (hasConflicts(d)) throw coded("conflict", "Resolve the decision's conflicts first.");
    if (d.archived || pageDeleted(this.app, d)) throw coded("archived", "This decision is archived. Unarchive it before changing it.");
    if (reviewsByDecision(this.app).has(id) || reviewShape(d.values)) throw coded("review", "A review decision follows its page's review; it is not edited here.");
    if (!sameHeads(expectedHeads, d.heads)) throw coded("stale", "The decision changed. Query it again and pass its current expectedHeads.");
    return d;
  }

  async editVote(api, request, actor) {
    const id = await this.resolveDecision(api, request.id), d = this.ownerRecord(api, id, request.expectedHeads, actor);
    const patch = editPatch(d, request.patch), def = Object.keys(patch).filter(f => DEFINITION.includes(f));
    if (def.length) {
      if (teamOf(api).decisionFormat < 2) throw coded("format", EDITING_OFF);
      if (d.values.status !== "draft" && d.values.status !== "open") throw coded("not-editable", "Only a draft or an open vote can change its question, options or rules. Reopen voting first.");
    }
    if (Object.hasOwn(patch, "quorum") || Object.hasOwn(patch, "eligible")) checkQuorum(api, patch.quorum ?? d.values.quorum, patch.eligible ?? d.values.eligible);
    if (!Object.keys(patch).length) return { decision: await this.describeWithRef(api, d), changed: [], recheck: false, voided: [] };
    const eff = def.length ? editEffects(d, decisionRecords(api, "ballot", d.id), patch, Date.now(), { format: teamOf(api).decisionFormat, held: heldBallotsFor(api)(d.id) }) : { recheck: false, voided: [] };
    const rec = await this.enqueue(() => api.mutate("decision", id, withMovedLinks(api, d.values, patch), { expectedHeads: d.heads }));
    return { decision: await this.describeWithRef(api, rec), changed: Object.keys(patch).map(f => (f === "rationale" ? "context" : f)), recheck: eff.recheck, voided: eff.voided.map(({ actor: voter, choices, reason }) => ({ actor: voter, choices, reason })) };
  }

  async validateAddLinks(api, id, add) {
    for (const link of add) {
      if (link.kind === "decision") {
        link.target = await this.resolveDecision(api, link.target);
        if (link.target === id) throw coded("invalid", "A decision cannot link to itself.");
      } else if (link.kind === "task") {
        const task = api.get("task", link.target);
        if (!task) throw coded("not-found", "No task matches {id}.", { id: link.target });
        if (hasConflicts(task)) throw coded("conflict", "Choose an existing, conflict-free task, or remove the task link.");
      } else {
        const file = this.app.vault.getAbstractFileByPath(link.target);
        if (!safeNotePath(link.target) || !safePath(link.target) || archivedPath(link.target, this.app) || inStore(link.target) || !(file instanceof TFile) || file.extension !== "md") {
          throw coded("path", "A page link needs an existing Markdown page outside archive, private and hidden folders and outside the Orbit store.");
        }
      }
    }
    return add;
  }

  async linkVote(api, request, actor) {
    const id = await this.resolveDecision(api, request.id), d = this.ownerRecord(api, id, request.expectedHeads, actor);
    if (teamOf(api).decisionFormat < 2) throw coded("format", EDITING_OFF);
    const add = linkItems(request.add, "add"), remove = linkItems(request.remove, "remove", { remove: true });
    if (!add.length && !remove.length) throw coded("invalid", "Pass add, remove or both.");
    await this.validateAddLinks(api, id, add);
    for (const l of remove) {
      if (l.kind === "decision" && l.target.length < 36) { const m = (d.values.links || []).filter(i => i.kind === "decision" && i.target.startsWith(l.target.toLowerCase())); if (m.length === 1) l.target = m[0].target; }
      else if (l.kind === "page") l.target = followPage(api, l.target);
    }
    const next = applyLinkChanges(followedLinks(api, d.values), { add, remove }, { taskExists: k => { const x = api.get("task", k); return Boolean(x) && !hasConflicts(x); } });
    if (next.links.length > MAX_LINKS) throw coded("invalid", "A decision links at most 50 tasks, pages and decisions.");
    const patch = linkPatch(d.values, next);
    if (!Object.keys(patch).length) return { decision: await this.describeWithRef(api, d), changed: [] };
    const rec = await this.enqueue(() => api.mutate("decision", id, patch, { expectedHeads: d.heads }));
    return { decision: await this.describeWithRef(api, rec), changed: Object.keys(patch) };
  }

  async tiebreakVote(api, request, actor) {
    const id = await this.resolveDecision(api, request.id), d = api.get("decision", id), team = teamOf(api);
    if (!d) throw coded("not-found", "No decision matches {id}.", { id });
    if (typeof request.choice !== "string" || !request.choice) throw coded("invalid", "choice must be the ID of one of the tied options.");
    if (team.decisionFormat < 2) throw coded("format", EDITING_OFF);
    if (typeof api.tiebreak !== "function") throw coded("format", "Update Orbit Identity to break ties.");
    if (!team.tieBreaker || team.tieBreaker !== actor) throw coded("not-tiebreaker", "Only the team's tie-breaker records a tie-break for another member's vote; the owner ends a tie with decision.end and choice.");
    if (d.values.owner === actor) throw coded("owner", "This is your own vote: end it with decision.end and choice.");
    if (hasConflicts(d)) throw coded("conflict", "Resolve the decision's conflicts first.");
    if (d.archived || pageDeleted(this.app, d)) throw coded("archived", "This decision is archived. Unarchive it before ending the vote.");
    const state = voteState(api, d), result = state?.result || {};
    if (state?.phase === "closed" || state?.phase === "draft") throw coded("not-open", "Only an open vote can end.");
    if (state?.phase !== "ended") throw coded("running", "Voting is still running. Break the tie after its deadline, or once its owner ends voting.");
    if (result.kind !== "single" || !(result.tied || []).length) throw coded("not-tied", "This vote is not tied.");
    if (!tiebreakReady(state)) throw coded("running", "Voting stopped less than two minutes ago, and a vote cast on another device may still arrive. Break the tie from {time}.", { time: new Date(Date.parse(state.deadline) + GRACE_MS).toISOString() });
    if (state.waiting !== "tiebreak") throw coded("decided", "This tie is already broken.");
    if (!result.tied.includes(request.choice)) throw coded("choice", "Choose one of the tied options: {options}.", { options: result.tied.join(", ") });
    return { decision: await this.describeWithRef(api, (await api.tiebreak(id, request.choice)) || api.get("decision", id)) };
  }

  async reopenVote(api, decision, request) {
    const state = voteState(api, decision), format2 = teamOf(api).decisionFormat >= 2, v = decision.values;
    let closesAt = "";
    if (request.closesAt !== undefined && request.closesAt !== "") {
      if (!format2) throw coded("format", EDITING_OFF);
      closesAt = parseClosesAt(request.closesAt, { deadlineIso, now: Date.now() });
    }
    const past = state?.phase !== "draft" && Boolean(state?.deadline) && Date.parse(state.deadline) <= Date.now();
    if (past && !closesAt) {
      if (format2) throw coded("deadline", "The deadline has passed: pass a new closesAt in the future to reopen voting.");
      if (v.status === "open") throw coded("format", "The deadline has passed, and only decision format 2 can move it.");
    }
    const patch = { ...(v.status !== "open" ? { status: "open" } : {}), ...(v.outcome ? { outcome: "" } : {}), ...(closesAt ? { closesAt } : {}) };
    return Object.keys(patch).length ? this.enqueue(() => api.mutate("decision", decision.id, patch, { expectedHeads: decision.heads })) : decision;
  }

  async queryDecisions(api, request) {
    const { status, owner, text, eligible, linked, includeOlder = false, results = false, limit = 50 } = request;
    if (status !== undefined && status !== "draft" && status !== "open" && status !== "closed") throw coded("invalid", "status must be draft, open or closed.");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw coded("invalid", "limit must be a whole number from 1 to 500.");
    for (const [k, v] of Object.entries({ owner, text, eligible, linked })) if (v !== undefined && typeof v !== "string") throw coded("invalid", "{name} must be a string.", { name: k });
    if (includeOlder === true && olderDecisions(api)) await api.thaw({ kind: "decision" });
    const me = api.getActor(), who = v => (v === "@me" ? me : String(v).trim().replace(/^@/, "").toLowerCase()), needle = (text || "").trim().toLocaleLowerCase();
    const records = journalListing(api, "decision"), votes = new Map(records.map(r => [r.id, voteState(api, r)])), phases = { draft: ["draft"], open: ["voting"], closed: ["ended", "closed"] };
    const matches = records.filter(r => {
      const v = r.values || {};
      if (status && !phases[status].includes(votes.get(r.id)?.phase)) return false;
      if (owner && v.owner !== who(owner)) return false;
      if (eligible && v.eligible?.length && !v.eligible.includes(who(eligible))) return false;
      if (linked && v.taskId !== linked && !(v.links || []).some(l => l?.target === linked || (l?.kind === "page" && followPage(api, l.target) === linked))) return false;
      return !needle || [v.title, v.rationale, ...(v.options || []).map(o => o.label)].some(s => String(s || "").toLocaleLowerCase().includes(needle));
    }).sort((a, b) => latestAt(b).localeCompare(latestAt(a)) || a.id.localeCompare(b.id));
    const reviews = reviewsByDecision(this.app);
    return {
      count: matches.length, older: olderDecisions(api),
      decisions: matches.slice(0, limit).map(r => {
        const v = r.values || {}, vote = votes.get(r.id);
        return {
          ...this.baseSummary(api, r, vote, reviews), phase: vote?.phase || "", deadline: vote?.deadline ?? v.closesAt,
          outcome: vote ? vote.outcome : v.outcome || "", waiting: vote?.waiting || "", updated: latestAt(r),
          ...(results && !hasConflicts(r) && vote?.tally ? { tally: { counts: vote.tally.counts, voters: vote.tally.voters, quorumMet: vote.tally.quorumMet }, result: vote.result } : {}),
        };
      }),
    };
  }

  insertTarget(insert) {
    if (!insert || typeof insert !== "object" || Array.isArray(insert)) throw coded("invalid", "insert must be {path} with at most one of line, after or heading.");
    const unknown = Object.keys(insert).filter(k => !["path", "line", "after", "heading"].includes(k));
    if (unknown.length) throw coded("invalid", "Unknown insert fields: {keys}.", { keys: unknown.join(", ") });
    const path = insert.path;
    if (typeof path !== "string" || !safeNotePath(path) || !safePath(path) || archivedPath(path, this.app) || inStore(path)) {
      throw coded("path", "insert.path must be a Markdown page outside archive, private and hidden folders and outside the Orbit store.");
    }
    try { validateNotePath(this.app, path); } catch (e) { throw coded("path", e.message); }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || file.extension !== "md") throw coded("path", "insert.path must name an existing Markdown page.");
    return file;
  }

  mentionGoesOut(mention, placed) {
    if (!mention) return true;
    const lines = placed.text.split(/\r?\n/);
    if (lines[placed.line - 2] !== mention || lines[placed.line - 1] !== "```orbit-decision") return false;
    if (mention === EVERYONE_MENTION) return true;
    let roster = [];
    try { roster = provider(this.app)?.getMembers?.() || []; } catch {}
    const members = new Set(roster.map(m => m?.id).filter(id => typeof id === "string" && id));
    return mention.split(" ").every(w => !RESERVED_MENTIONS.has(w.slice(1)) && members.has(w.slice(1)));
  }

  mentionLine(mention) {
    if (mention === undefined || mention === null) return "";
    if (mention === "all") return EVERYONE_MENTION;
    if (!Array.isArray(mention) || !mention.length) throw coded("invalid", "mention must be \"all\" or a list of GitHub logins.");
    return normalizeLogins(mention, { clean: true, message: "mention must be \"all\" or a list of GitHub logins." }).map(l => `@${l}`).join(" ");
  }

  async createVote(api, request) {
    const values = createValues(request.values);
    checkQuorum(api, values.quorum, values.eligible);
    if (request.start !== undefined && typeof request.start !== "boolean") throw coded("invalid", "start must be true or false.");
    const start = request.start !== false;
    if (start && values.closesAt && Date.parse(values.closesAt) <= Date.now()) throw coded("invalid", "closesAt must be in the future.");
    try { checkTask(api, values.taskId); } catch (e) { throw coded("invalid", e.message); }
    let file = null, mention = "";
    if (request.insert !== undefined) {
      file = this.insertTarget(request.insert);
      mention = this.mentionLine(request.mention);
      const placed = placeBlock(await this.app.vault.read(file), request.insert, { block: decisionBlock(newId()), mention });
      const refusal = this.mentionGoesOut(mention, placed) ? null : editRefusal(this.app, file.path);
      if (refusal) throw refusal;
    } else if (request.mention !== undefined) throw coded("invalid", "mention needs insert: the @ line goes into the page, right above the block.");
    const id = newId();
    await this.enqueue(() => api.mutate("decision", id, { ...values, status: start ? "open" : "draft" }));
    if (!file) {
      let path = "", line = 0;
      try { path = await this.saveReference(id); }
      catch (err) { throw coded("note-failed", "The vote {id} was created, but its reference note could not be written: {message} Do not create a duplicate.", { id, message: err.message }); }
      try { const raw = await this.app.vault.adapter.read(path), idx = raw.indexOf(JSON.stringify({ id })); line = idx >= 0 ? raw.slice(0, idx).split("\n").length - 1 : 0; } catch {}
      return { decision: this.describeDecision(api, api.get("decision", id), { reference: path }), path, line };
    }
    let line = 0;
    try { await this.app.vault.process(file, text => { const placed = placeBlock(text, request.insert, { block: decisionBlock(id), mention }); line = placed.line; return placed.text; }); }
    catch (err) {
      let reference = "";
      try { reference = await this.saveReference(id); } catch {}
      throw coded("insert-failed", reference ? "The vote {id} was created, but its block could not go into {path}: {message} It is in its reference note {reference}; do not create a duplicate."
        : "The vote {id} was created, but its block could not go into {path}: {message} Do not create a duplicate.", { id, path: file.path, message: err.message, reference });
    }
    return { decision: this.describeDecision(api, api.get("decision", id), { reference: file.path }), path: file.path, line };
  }
}

module.exports = { DecisionRequests };
