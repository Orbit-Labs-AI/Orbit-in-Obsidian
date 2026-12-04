"use strict";

const { TFile } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { safePath, archivedPath, safeNotePath } = require("../../orbit-core/storage/vault-paths");
const { inStore } = require("../../orbit-core/collab/store-layout");
const { newId } = require("../../orbit-core/runtime/ids");
const { validLogin } = require("../../orbit-core/runtime/login");
const { reviewsByDecision, journalListing, decisionRecords } = require("../../orbit-core/collab/trajectory");
const { placeBlock } = require("../../orbit-core/collab/placement");
const V = require("./vote-view");
const P = require("./providers");
const { decisionBlock, editRefusal } = require("./blocks");

const { has, hasConflicts, voteState, teamOf, sameHeads, checkTask, checkQuorum } = V;
const { provider, manages, followPage, followedLinks, coded, need } = P;

const EVERYONE_MENTION = "@所有人";
const RESERVED = new Set(["all", "everyone"]);
const CREATE_KEYS = ["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt", "priority", "context", "taskId"];
const PROPOSE_KEYS = [...CREATE_KEYS, "links"];
const EDIT_KEYS = ["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt", "context", "priority"];
const DEFAULT_OPTS = [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }];
const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
const latestAt = r => (r?.history || []).reduce((m, e) => (e.at > m ? e.at : m), "");

function checkKeys(obj, allowed, msg) {
  const unknown = Object.keys(obj).filter(k => !allowed.includes(k));
  need(!unknown.length, "invalid", msg, { keys: unknown.join(", "), allowed: allowed.join(", ") });
}

function parseRawOptions(raw, { collapse = false } = {}) {
  need(Array.isArray(raw), "invalid", "values.options must list the options, as labels or {id, label}.");
  const clean = s => (collapse ? s.replace(/\s+/g, " ").trim() : s.trim());
  const rows = raw.map(x => (
    typeof x === "string" ? { label: clean(x) }
      : isObj(x) && typeof x.label === "string" && Object.keys(x).every(k => k === "id" || k === "label")
        ? { id: x.id, label: clean(x.label) } : null
  ));
  need(!rows.some(r => r === null), "invalid", "Each option is a label or {id, label}.");
  for (const r of rows) {
    need(
      r.id === undefined || (typeof r.id === "string" && V.OPTION_ID.test(r.id) && r.id !== "other"),
      "invalid", "Option IDs use a-z, 0-9 and \"-\" (at most 32, never \"other\"): {id}.", { id: String(r.id) },
    );
  }
  return rows;
}

function checkExtra(input, target) {
  if (has(input, "context")) {
    need(typeof input.context === "string" && input.context.length <= 10000, "invalid", "context must be Markdown text of at most 10000 characters.");
    target.rationale = input.context.trim();
  }
  if (has(input, "priority")) {
    need(V.PRIORITIES.includes(input.priority), "invalid", "priority must be one of {priorities}.", { priorities: V.PRIORITIES.join(", ") });
    target.priority = input.priority;
  }
}

function createValues(input, { draft = false } = {}) {
  need(isObj(input), "invalid", "values must be an object with title and options.");
  checkKeys(input, draft ? PROPOSE_KEYS : CREATE_KEYS, "Unknown values: {keys}. Use {allowed}.");
  const rows = parseRawOptions(draft && input.options === undefined ? DEFAULT_OPTS : input.options);
  const valid = V.validateDecisionInput({
    title: typeof input.title === "string" ? input.title.trim() : "", labels: rows.map(r => r.label),
    mode: input.mode ?? "single", allowOther: input.allowOther ?? true, eligible: input.eligible ?? [],
    quorum: input.quorum ?? 1, closesAt: V.parseClosesAt(input.closesAt), cleanLogins: true, strictQuorum: true,
  });
  const options = V.assignOptionIds(null, rows);
  need(new Set(options.map(o => o.id)).size === options.length, "invalid", "Option IDs must differ.");
  const extra = { priority: "none", rationale: "" };
  checkExtra({ priority: input.priority ?? "none", context: input.context ?? "" }, extra);
  const taskId = input.taskId ?? "";
  need(typeof taskId === "string", "invalid", "taskId must be a task ID or \"\".");
  return V.newDecisionValues({ ...valid, options, ...extra, taskId });
}

function editPatch(d, input, now = Date.now()) {
  need(isObj(input) && Object.keys(input).length > 0, "invalid", "patch must be an object with the fields to change: {allowed}.", { allowed: EDIT_KEYS.join(", ") });
  checkKeys(input, EDIT_KEYS, "Unknown patch fields: {keys}. Use {allowed}.");
  const v = d.values, given = k => has(input, k);
  need(!given("title") || typeof input.title === "string", "invalid", "title must be text.");
  let rows = null;
  if (given("options")) {
    rows = parseRawOptions(input.options, { collapse: true });
    need(!rows.some(r => !r.label), "invalid", "Each option needs a label.");
    for (const r of rows) if (r.id === undefined) r.id = (v.options || []).find(o => o.label.trim() === r.label)?.id;
    const ids = rows.map(r => r.id).filter(Boolean);
    need(new Set(ids).size === ids.length, "invalid", "Option IDs must differ.");
  }
  const iso = given("closesAt") ? V.parseClosesAt(input.closesAt) : v.closesAt;
  need(!given("closesAt") || !iso || iso === v.closesAt || Date.parse(iso) > now, "invalid", "closesAt must be in the future.");
  const fields = ["title", "mode", "allowOther", "eligible", "quorum", "closesAt"];
  const valid = V.validateDecisionInput({
    ...v, ...input, title: given("title") ? input.title.trim() : v.title,
    labels: rows ? rows.map(r => r.label) : (v.options || []).map(o => o.label),
    closesAt: iso, cleanLogins: true, strictQuorum: true,
  });
  const draft = {};
  for (const k of fields) if (given(k)) draft[k] = valid[k];
  if (rows) { try { draft.options = V.assignOptionIds(d, rows); } catch (e) { throw coded("invalid", e.message); } }
  const patch = V.definitionChanges(v, draft), extra = {};
  checkExtra(input, extra);
  if (has(extra, "rationale") && extra.rationale !== (v.rationale || "")) patch.rationale = extra.rationale;
  if (has(extra, "priority") && extra.priority !== V.priorityOf(v)) patch.priority = extra.priority;
  return patch;
}

function linkItems(list, name, { remove = false } = {}) {
  if (list === undefined) return [];
  need(
    Array.isArray(list) && list.every(x => isObj(x) && Object.keys(x).every(k => k === "kind" || k === "target" || k === "relation")),
    "invalid", "{name} must list links {kind, target, relation}.", { name },
  );
  return list.map(x => {
    const kind = x.kind, target = typeof x.target === "string" ? x.target.trim() : "";
    need(has(V.RELATIONS, kind) && target, "invalid", "A link needs kind task, page or decision and a target.");
    const relation = x.relation ?? (kind === "decision" ? "" : "link");
    need(
      remove || V.RELATIONS[kind].includes(relation), "invalid",
      kind === "decision" ? "A decision link needs the relation supersedes, follows or related." : "Task and page links use the relation link.",
    );
    return { kind, target, relation };
  });
}

class DecisionRequests {
  async request(req) {
    try { return await this.handle(req); }
    catch (error) { throw require("../../orbit-core/runtime/request-errors").requestError(P.agentError(error)); }
  }

  async handle(req) {
    need(this.active && req && typeof req === "object", "invalid", "Provide a JSON request to an enabled Decisions plugin.");
    const operation = req.operation, { DECISIONS_REQUEST_FIELDS } = require("./request-fields");
    const fields = has(DECISIONS_REQUEST_FIELDS, operation) ? DECISIONS_REQUEST_FIELDS[operation] : null;
    need(fields, "UNKNOWN_OPERATION", "Unknown Decisions request operation.");
    const unknown = Object.keys(req).filter(k => !fields.includes(k));
    need(!unknown.length, "invalid", "Unknown {operation} fields: {fields}. It takes {accepted}.", {
      operation, fields: unknown.join(", "), accepted: fields.filter(k => k !== "operation").join(", ") || "no parameters",
    });
    if (operation === "decision.query") {
      const api = provider(this.app);
      need(api, "NOT_READY", P.NO_IDENTITY);
      return this.queryDecisions(api, req);
    }
    const api = await P.refreshedIdentity(this.app), actor = api.getActor();
    switch (operation) {
      case "decision.get": return this.describeWithRef(api, await this.getRecord(api, req.id));
      case "decision.create": return this.createVote(api, req);
      case "decision.propose": return this.proposeVote(api, req);
      case "decision.edit": return this.editVote(api, req, actor);
      case "decision.link": return this.linkVote(api, req, actor);
      case "decision.end": return this.endRequest(api, req, actor);
      case "decision.tiebreak": return this.tiebreakVote(api, req, actor);
      case "decision.delete": return this.deleteRequest(api, req, actor);
      case "decision.open": case "decision.conclude": case "decision.apply": return this.ownerAction(api, operation, req, actor);
    }
  }

  async getRecord(api, rawId) {
    const id = await this.resolveDecision(api, rawId), d = api.get("decision", id);
    need(d, "not-found", P.NO_DECISION, { id });
    return d;
  }

  async describeWithRef(api, r) { return this.describeDecision(api, r, { reference: (await this.locate(r.id))?.path || "" }); }

  async endRequest(api, req, actor) {
    const id = await this.resolveDecision(api, req.id);
    need(req.choice === undefined || typeof req.choice === "string", "invalid", "choice must be the ID of one of the tied options.");
    const rec = api.get("decision", id), state = voteState(api, rec);
    const breaks = !!req.choice && state?.phase === "ended"
      && ((state.waiting === "tiebreak" && (V.tieBreakerOf(api) || rec?.values.owner) === actor) || (state.waiting === "owner" && !!state.result?.other));
    if (manages(api, rec, actor) && !hasConflicts(rec) && (state?.phase === "ended" || state?.phase === "closed") && !breaks) {
      const d = await this.describeWithRef(api, rec);
      return { decision: d, state: d.state, ended: true };
    }
    const ended = await this.endVote(id, { expectedHeads: req.expectedHeads, choice: req.choice || "", actor });
    return {
      decision: await this.describeWithRef(api, ended),
      ...(ended?.values?.status === "open" ? { stopped: true, decider: V.tieBreakerOf(api) || ended.values.owner } : {}),
    };
  }

  async deleteRequest(api, req, actor) {
    const d = await this.getRecord(api, req.id);
    need(manages(api, d, actor), "not-owner", "Only the owner can delete this decision.");
    need(sameHeads(req.expectedHeads, d.heads), "stale", "The decision changed. Query it again and pass its current expectedHeads.");
    const keys = await this.enqueue(() => this.deleteDecision(d.id, d.heads, { notice: false }));
    let receipt = "";
    try { receipt = api.hidden?.("decision", d.id)?.receipt || ""; } catch {}
    return { receipt, keys };
  }

  async proposeVote(api, req) {
    const input = req.values, values = createValues(input, { draft: true });
    try { checkTask(api, values.taskId); } catch (e) { throw coded("invalid", e.message); }
    const task = values.taskId ? api.get("task", values.taskId) : null;
    if (input.eligible === undefined && task) {
      const raw = task.assignees?.length ? task.assignees : task.values?.assignee ? [task.values.assignee] : [];
      values.eligible = [...new Set(raw.map(V.cleanLogin).filter(validLogin))];
    }
    checkQuorum(api, values.quorum, values.eligible);
    const id = newId();
    if (input.links !== undefined) {
      const next = V.computeLinks(api, { taskId: values.taskId, links: [] }, { add: await this.validateAddLinks(api, id, linkItems(input.links, "links")) });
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
    catch (err) {
      throw new Error(t("The draft was saved, but its note could not be created: {message}. Find it under Browse decisions; do not create a duplicate.", { message: P.errorMessage(err) }));
    }
    return api.get("decision", id);
  }

  async ownerAction(api, op, req, actor) {
    const id = await this.resolveDecision(api, req.id), d = api.get("decision", id);
    need(d && manages(api, d, actor) && !hasConflicts(d), d ? "not-owner" : "not-found", "Only the decision owner can perform this action on a conflict-free record.");
    need(sameHeads(req.expectedHeads, d.heads), "stale", "Provide the current decision expectedHeads after reviewing it.");
    if (op === "decision.open") return this.reopenVote(api, d, req);
    if (op === "decision.conclude") return this.enqueue(() => api.mutate("decision", id, { status: "closed", outcome: req.outcome, rationale: req.rationale || "" }, { expectedHeads: d.heads }));
    const settled = v => (v?.phase === "ended" || v?.phase === "closed") && !!v.outcome, state = voteState(api, d);
    need(req.confirmed === true && settled(state) && d.values.taskId, "invalid", "Explicit confirmation, a result of an ended vote and a linked task are required.");
    need(
      req.patch && !Object.keys(req.patch).some(k => k !== "status" && k !== "assignee" && k !== "assignees") && Array.isArray(req.expectedTaskHeads),
      "invalid", "Supply only the reviewed task status/people patch and current expectedTaskHeads.",
    );
    const beforeWrite = () => {
      need(this.active && P.requireIdentity(this.app, actor) === api, "stale", "Decision or Identity provider changed before application.");
      const cur = api.get("decision", d.id), now = voteState(api, cur);
      need(
        cur && !hasConflicts(cur) && manages(api, cur, actor) && settled(now) && now.outcome === state.outcome && sameHeads(cur.heads, d.heads),
        "stale", "Decision changed before task application. Review the current outcome again.",
      );
    };
    const intent = await api.workspace.audit({ action: "apply-decision-intent", actor, decisionId: d.id, taskId: d.values.taskId, outcome: state.outcome, patch: req.patch });
    beforeWrite();
    const task = await api.mutate("task", d.values.taskId, req.patch, { expectedHeads: req.expectedTaskHeads, beforeWrite });
    await api.workspace.audit({ action: "apply-decision-completed", actor, intent, decisionId: d.id, taskId: d.values.taskId });
    return task;
  }

  async resolveDecision(api, value) {
    const text = typeof value === "string" ? value.trim().toLowerCase() : "";
    need(/^[0-9a-f-]{8,36}$/.test(text), "invalid", "id must be a decision ID or a unique prefix of at least 8 characters.");
    const ids = new Set(api.list("decision").map(r => r.id));
    try { for (const x of api.coldTopics?.({ kind: "decision" })?.topics || []) ids.add(x.id); } catch {}
    const matches = text.length === 36 ? (ids.has(text) || V.coldDecision(api, text) ? [text] : []) : [...ids].filter(id => id.startsWith(text));
    if (!matches.length) {
      let hidden = null;
      try { hidden = text.length === 36 ? api.hidden?.("decision", text) : null; } catch {}
      need(!hidden, "deleted", "This decision was deleted; journal.restore with receipt {receipt} brings it back.", { receipt: hidden?.receipt });
      throw coded("not-found", P.NO_DECISION, { id: text });
    }
    need(matches.length === 1, "ambiguous", "{count} decisions match {id}; use more characters.", { id: text, count: matches.length });
    await this.thawDecision(api, matches[0]);
    return matches[0];
  }

  baseSummary(api, r, reviews) {
    const v = r?.values || {};
    return {
      id: r.id, title: v.title, mode: v.mode, eligible: v.eligible, quorum: v.quorum, closesAt: v.closesAt,
      priority: V.priorityOf(v), owner: v.owner, status: v.status, taskId: v.taskId || "", links: followedLinks(api, v).links || [],
      heads: r.heads, archived: !!r.archived || V.pageDeleted(this.app, r), ...V.deletedPage(this.app, r),
      review: reviews.has(r.id) || V.reviewShape(v),
    };
  }

  describeDecision(api, r, { reference = "" } = {}) {
    const v = r?.values || {}, conflicts = Object.keys(r?.conflicts || {}), ballots = decisionRecords(api, "ballot", r.id);
    const vote = voteState(api, r), tally = conflicts.length ? null : vote?.tally || null;
    const castAt = actor => latestAt(ballots.find(b => b.values.owner === actor));
    const label = id => (id === "other" ? "Other" : v.options?.find(o => o.id === id)?.label || "");
    return {
      ...this.baseSummary(api, r, reviewsByDecision(this.app)),
      state: vote && {
        phase: vote.phase, deadline: vote.deadline, extensions: vote.extensions, unanswered: vote.unanswered,
        outcome: vote.outcome, outcomeLabel: vote.outcome ? label(vote.outcome) : "", decidedBy: vote.decidedBy,
        waiting: vote.waiting, counting: !!vote.counting, conflicted: vote.conflicted,
      },
      options: v.options, allowOther: v.allowOther, context: v.rationale || "", outcome: v.outcome || "",
      outcomeLabel: v.outcome ? label(v.outcome) : "", reference,
      tally: tally && {
        counts: tally.counts, voters: tally.voters, quorumMet: tally.quorumMet, excluded: tally.excluded,
        ballots: tally.ballots.map(b => ({
          actor: b.actor, choices: b.choices, otherText: b.otherText,
          at: typeof b.at === "number" ? new Date(b.at).toISOString() : b.at || castAt(b.actor),
          ...(b.preEdit !== undefined ? { preEdit: b.preEdit } : {}),
        })),
        ...(Array.isArray(tally.void) ? { void: tally.void } : {}),
      },
      result: tally ? V.voteResult(v, tally) : null,
      tiebreak: r.tiebreak ? { choice: r.tiebreak.choice, label: label(r.tiebreak.choice), actor: r.tiebreak.actor, at: r.tiebreak.at } : null,
      linkedFrom: V.linksTo(journalListing(api, "decision"), r.id).map(e => ({ id: e.record.id, title: e.record.values?.title || "", relation: e.relation })),
      comments: decisionRecords(api, "comment", r.id).filter(c => !c.values.deleted).length,
      ...(conflicts.length ? { conflicts } : {}),
    };
  }

  async ownerRecord(api, rawId, expectedHeads, actor) {
    const d = await this.getRecord(api, rawId);
    need(manages(api, d, actor), "not-owner", "Only the decision owner can change it.");
    need(!hasConflicts(d), "conflict", P.END_ERRORS.conflict);
    need(!d.archived && !V.pageDeleted(this.app, d), "archived", "This decision is archived. Unarchive it before changing it.");
    need(!reviewsByDecision(this.app).has(d.id) && !V.reviewShape(d.values), "review", "A review decision follows its page's review; it is not edited here.");
    need(sameHeads(expectedHeads, d.heads), "stale", "The decision changed. Query it again and pass its current expectedHeads.");
    return d;
  }

  async editVote(api, req, actor) {
    const d = await this.ownerRecord(api, req.id, req.expectedHeads, actor);
    const patch = editPatch(d, req.patch), def = Object.keys(patch).filter(f => V.DEFINITION.includes(f));
    if (def.length) {
      need(teamOf(api).decisionFormat >= 2, "format", V.EDITING_OFF);
      need(d.values.status === "draft" || d.values.status === "open", "not-editable", "Only a draft or an open vote can change its question, options or rules. Reopen voting first.");
    }
    if (has(patch, "quorum") || has(patch, "eligible")) checkQuorum(api, patch.quorum ?? d.values.quorum, patch.eligible ?? d.values.eligible);
    if (!Object.keys(patch).length) return { decision: await this.describeWithRef(api, d), changed: [], recheck: false, voided: [] };
    const eff = def.length
      ? V.editEffects(d, decisionRecords(api, "ballot", d.id), patch, Date.now(), { format: teamOf(api).decisionFormat, held: V.heldBallotsFor(api)(d.id) })
      : { recheck: false, voided: [] };
    const rec = await this.enqueue(() => api.mutate("decision", d.id, P.withMovedLinks(api, d.values, patch), { expectedHeads: d.heads }));
    return {
      decision: await this.describeWithRef(api, rec),
      changed: Object.keys(patch).map(f => (f === "rationale" ? "context" : f)),
      recheck: eff.recheck,
      voided: eff.voided.map(({ actor: voter, choices, reason }) => ({ actor: voter, choices, reason })),
    };
  }

  pageFile(path, pathErr, missErr = pathErr) {
    need(typeof path === "string" && safeNotePath(path) && safePath(path) && !archivedPath(path, this.app) && !inStore(path), "path", pathErr);
    const file = this.app.vault.getAbstractFileByPath(path);
    need(file instanceof TFile && file.extension === "md", "path", missErr);
    return file;
  }

  async validateAddLinks(api, id, add) {
    for (const l of add) {
      if (l.kind === "decision") {
        l.target = await this.resolveDecision(api, l.target);
        need(l.target !== id, "invalid", "A decision cannot link to itself.");
      } else if (l.kind === "task") {
        const task = api.get("task", l.target);
        need(task, "not-found", "No task matches {id}.", { id: l.target });
        need(!hasConflicts(task), "conflict", "Choose an existing, conflict-free task, or remove the task link.");
      } else this.pageFile(l.target, "A page link needs an existing Markdown page outside archive, private and hidden folders and outside the Orbit store.");
    }
    return add;
  }

  async linkVote(api, req, actor) {
    const d = await this.ownerRecord(api, req.id, req.expectedHeads, actor);
    need(teamOf(api).decisionFormat >= 2, "format", V.EDITING_OFF);
    const add = linkItems(req.add, "add"), remove = linkItems(req.remove, "remove", { remove: true });
    need(add.length || remove.length, "invalid", "Pass add, remove or both.");
    await this.validateAddLinks(api, d.id, add);
    for (const l of remove) {
      if (l.kind === "decision" && l.target.length < 36) {
        const m = (d.values.links || []).filter(i => i.kind === "decision" && i.target.startsWith(l.target.toLowerCase()));
        if (m.length === 1) l.target = m[0].target;
      } else if (l.kind === "page") l.target = followPage(api, l.target);
    }
    const patch = V.linkPatch(d.values, V.computeLinks(api, followedLinks(api, d.values), { add, remove }));
    if (!Object.keys(patch).length) return { decision: await this.describeWithRef(api, d), changed: [] };
    return {
      decision: await this.describeWithRef(api, await this.enqueue(() => api.mutate("decision", d.id, patch, { expectedHeads: d.heads }))),
      changed: Object.keys(patch),
    };
  }

  async tiebreakVote(api, req, actor) {
    const d = await this.getRecord(api, req.id), team = teamOf(api), E = P.END_ERRORS;
    need(typeof req.choice === "string" && req.choice, "invalid", "choice must be the ID of one of the tied options.");
    need(team.decisionFormat >= 2, "format", V.EDITING_OFF);
    need(typeof api.tiebreak === "function", "format", "Update Orbit Identity to break ties.");
    need(team.tieBreaker && team.tieBreaker === actor, "not-tiebreaker", "Only the team's tie-breaker records a tie-break for another member's vote; the owner ends a tie with decision.end and choice.");
    need(d.values.owner !== actor, "owner", "This is your own vote: end it with decision.end and choice.");
    need(!hasConflicts(d), "conflict", E.conflict);
    need(!d.archived && !V.pageDeleted(this.app, d), "archived", E.archived);
    const state = voteState(api, d), result = state?.result || {};
    need(state?.phase !== "closed" && state?.phase !== "draft", "not-open", E["not-open"]);
    need(state?.phase === "ended", "running", "Voting is still running. Break the tie after its deadline, or once its owner ends voting.");
    need(result.kind === "single" && (result.tied || []).length > 0, "not-tied", "This vote is not tied.");
    need(V.tiebreakReady(state), "running", E.running, { time: new Date(Date.parse(state.deadline) + V.GRACE_MS).toISOString() });
    need(state.waiting === "tiebreak", "decided", "This tie is already broken.");
    need(result.tied.includes(req.choice), "choice", E.choice, { options: result.tied.join(", ") });
    return { decision: await this.describeWithRef(api, (await api.tiebreak(d.id, req.choice)) || api.get("decision", d.id)) };
  }

  async reopenVote(api, d, req) {
    const state = voteState(api, d), f2 = teamOf(api).decisionFormat >= 2, v = d.values;
    let closesAt = "";
    if (req.closesAt !== undefined && req.closesAt !== "") {
      need(f2, "format", V.EDITING_OFF);
      closesAt = V.parseClosesAt(req.closesAt, { now: Date.now() });
    }
    const past = state?.phase !== "draft" && !!state?.deadline && Date.parse(state.deadline) <= Date.now();
    if (past && !closesAt) {
      need(!f2, "deadline", "The deadline has passed: pass a new closesAt in the future to reopen voting.");
      need(v.status !== "open", "format", "The deadline has passed, and only decision format 2 can move it.");
    }
    const patch = { ...(v.status !== "open" ? { status: "open" } : {}), ...(v.outcome ? { outcome: "" } : {}), ...(closesAt ? { closesAt } : {}) };
    return Object.keys(patch).length ? this.enqueue(() => api.mutate("decision", d.id, patch, { expectedHeads: d.heads })) : d;
  }

  async queryDecisions(api, req) {
    const { status, owner, text, eligible, linked, includeOlder = false, results = false, limit = 50 } = req;
    need(status === undefined || ["draft", "open", "closed"].includes(status), "invalid", "status must be draft, open or closed.");
    need(Number.isSafeInteger(limit) && limit >= 1 && limit <= 500, "invalid", "limit must be a whole number from 1 to 500.");
    for (const [k, v] of Object.entries({ owner, text, eligible, linked })) need(v === undefined || typeof v === "string", "invalid", "{name} must be a string.", { name: k });
    if (includeOlder === true && V.olderDecisions(api)) await api.thaw({ kind: "decision" });
    const me = api.getActor(), who = v => (v === "@me" ? me : V.cleanLogin(v)), needle = (text || "").trim().toLocaleLowerCase();
    const records = journalListing(api, "decision"), votes = new Map(records.map(r => [r.id, voteState(api, r)]));
    const phases = { draft: ["draft"], open: ["voting"], closed: ["ended", "closed"] };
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
      count: matches.length, older: V.olderDecisions(api),
      decisions: matches.slice(0, limit).map(r => {
        const v = r.values || {}, vote = votes.get(r.id);
        return {
          ...this.baseSummary(api, r, reviews),
          phase: vote?.phase || "", deadline: vote?.deadline ?? v.closesAt,
          outcome: vote ? vote.outcome : v.outcome || "", waiting: vote?.waiting || "", updated: latestAt(r),
          ...(results && !hasConflicts(r) && vote?.tally ? { tally: { counts: vote.tally.counts, voters: vote.tally.voters, quorumMet: vote.tally.quorumMet }, result: vote.result } : {}),
        };
      }),
    };
  }

  insertTarget(insert) {
    need(isObj(insert), "invalid", "insert must be {path} with at most one of line, after or heading.");
    checkKeys(insert, ["path", "line", "after", "heading"], "Unknown insert fields: {keys}.");
    try { provider(this.app)?.validateNotePath?.(insert.path); } catch (e) { throw coded("path", e.message); }
    return this.pageFile(
      insert.path,
      "insert.path must be a Markdown page outside archive, private and hidden folders and outside the Orbit store.",
      "insert.path must name an existing Markdown page.",
    );
  }

  mentionGoesOut(mention, placed) {
    if (!mention) return true;
    const lines = placed.text.split(/\r?\n/);
    if (lines[placed.line - 2] !== mention || lines[placed.line - 1] !== "```orbit-decision") return false;
    if (mention === EVERYONE_MENTION) return true;
    let roster = [];
    try { roster = provider(this.app)?.getMembers?.() || []; } catch {}
    const members = new Set(roster.map(m => m?.id).filter(id => typeof id === "string" && id));
    return mention.split(" ").every(w => !RESERVED.has(w.slice(1)) && members.has(w.slice(1)));
  }

  mentionLine(mention) {
    if (mention === undefined || mention === null) return "";
    if (mention === "all") return EVERYONE_MENTION;
    need(Array.isArray(mention) && mention.length > 0, "invalid", "mention must be \"all\" or a list of GitHub logins.");
    return V.normalizeLogins(mention, { clean: true, message: "mention must be \"all\" or a list of GitHub logins." }).map(l => `@${l}`).join(" ");
  }

  async createVote(api, req) {
    const values = createValues(req.values);
    checkQuorum(api, values.quorum, values.eligible);
    need(req.start === undefined || typeof req.start === "boolean", "invalid", "start must be true or false.");
    const start = req.start !== false;
    need(!start || !values.closesAt || Date.parse(values.closesAt) > Date.now(), "invalid", "closesAt must be in the future.");
    try { checkTask(api, values.taskId); } catch (e) { throw coded("invalid", e.message); }
    let file = null, mention = "";
    if (req.insert !== undefined) {
      file = this.insertTarget(req.insert);
      mention = this.mentionLine(req.mention);
      const placed = placeBlock(await this.app.vault.read(file), req.insert, { block: decisionBlock(newId()), mention });
      const refusal = this.mentionGoesOut(mention, placed) ? null : editRefusal(this.app, file.path);
      if (refusal) throw refusal;
    } else need(req.mention === undefined, "invalid", "mention needs insert: the @ line goes into the page, right above the block.");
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
    try { await this.app.vault.process(file, s => { const placed = placeBlock(s, req.insert, { block: decisionBlock(id), mention }); line = placed.line; return placed.text; }); }
    catch (err) {
      let reference = "";
      try { reference = await this.saveReference(id); } catch {}
      throw coded(
        "insert-failed",
        reference
          ? "The vote {id} was created, but its block could not go into {path}: {message} It is in its reference note {reference}; do not create a duplicate."
          : "The vote {id} was created, but its block could not go into {path}: {message} Do not create a duplicate.",
        { id, path: file.path, message: err.message, reference },
      );
    }
    return { decision: this.describeDecision(api, api.get("decision", id), { reference: file.path }), path: file.path, line };
  }
}

module.exports = { DecisionRequests };
