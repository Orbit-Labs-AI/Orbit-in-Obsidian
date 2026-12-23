"use strict";

const { TFile } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { safePath, archivedPath, safeNotePath } = require("../../orbit-core/storage/vault-paths");
const { inStore } = require("../../orbit-core/collab/store-layout");
const { newId } = require("../../orbit-core/runtime/ids");
const { validLogin } = require("../../orbit-core/runtime/login");
const { reviewsByDecision } = require("../../orbit-core/collab/trajectory");
const { journalListing, decisionRecords } = require("../../orbit-core/collab/journal-listing");
const { placeBlock } = require("../../orbit-core/collab/placement");
const V = require("./vote-view");
const P = require("./providers");
const { decisionBlock, checkPlacement } = require("./blocks");
const { saveOpenNote, OPEN_NOTE_CHANGED } = require("../../orbit-core/storage/open-editor");
const { needActor, needLive, ownerGate, writeTiebreak, writeOwner, writeNewDecision, EXPIRED_DRAFT } = require("./owner-gate");

const { has, hasConflicts, voteState, teamOf, sameHeads, checkTask, checkQuorum } = V;
const { provider, manages, followPage, followedLinks, coded, need } = P;
const ok = (c, m, p) => need(c, "invalid", m, p);
const needF2 = api => need(teamOf(api).decisionFormat >= 2, "format", V.EDITING_OFF);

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
  ok(!unknown.length, msg, { keys: unknown.join(", "), allowed: allowed.join(", ") });
}

function parseRawOptions(raw, current = []) {
  ok(Array.isArray(raw), "values.options must list the options, as labels or {id, label}.");
  return raw.map(x => {
    const r = typeof x === "string" ? { label: x } : x;
    ok(isObj(r) && typeof r.label === "string" && Object.keys(r).every(k => k === "id" || k === "label"), "Each option is a label or {id, label}.");
    ok(
      r.id === undefined || (typeof r.id === "string" && V.OPTION_ID.test(r.id) && r.id !== "other"),
      "Option IDs use a-z, 0-9 and \"-\" (at most 32, never \"other\"): {id}.", { id: String(r.id) },
    );
    return V.optionRow(current, r.id ?? V.matchOptionId(current, r.label), r.label);
  });
}

function checkExtra(input, target) {
  if (has(input, "context")) {
    ok(typeof input.context === "string" && input.context.length <= 10000, "context must be Markdown text of at most 10000 characters.");
    target.rationale = input.context.trim();
  }
  if (has(input, "priority")) {
    ok(V.PRIORITIES.includes(input.priority), "priority must be one of {priorities}.", { priorities: V.PRIORITIES.join(", ") });
    target.priority = input.priority;
  }
}

function createValues(input, { draft = false } = {}) {
  ok(isObj(input), "values must be an object with title and options.");
  checkKeys(input, draft ? PROPOSE_KEYS : CREATE_KEYS, "Unknown values: {keys}. Use {allowed}.");
  const rows = parseRawOptions(draft && input.options === undefined ? DEFAULT_OPTS : input.options);
  const valid = V.validateDecisionInput({
    title: typeof input.title === "string" ? input.title.trim() : "", labels: rows.map(r => r.label),
    mode: input.mode ?? "single", allowOther: input.allowOther ?? true, eligible: input.eligible ?? [],
    quorum: input.quorum ?? 1, closesAt: V.parseClosesAt(input.closesAt), cleanLogins: true, strictQuorum: true,
  });
  const options = V.assignOptionIds(null, rows);
  ok(new Set(options.map(o => o.id)).size === options.length, "Option IDs must differ.");
  const extra = { priority: "none", rationale: "" };
  checkExtra({ priority: input.priority ?? "none", context: input.context ?? "" }, extra);
  const taskId = input.taskId ?? "";
  ok(typeof taskId === "string", "taskId must be a task ID or \"\".");
  return V.newDecisionValues({ ...valid, options, ...extra, taskId });
}

function editPatch(d, input, now = Date.now()) {
  ok(isObj(input) && Object.keys(input).length > 0, "patch must be an object with the fields to change: {allowed}.", { allowed: EDIT_KEYS.join(", ") });
  checkKeys(input, EDIT_KEYS, "Unknown patch fields: {keys}. Use {allowed}.");
  const v = d.values, given = k => has(input, k);
  ok(!given("title") || typeof input.title === "string", "title must be text.");
  let rows = null;
  if (given("options")) {
    rows = parseRawOptions(input.options, v.options);
    ok(!rows.some(r => !r.label), "Each option needs a label.");
    const ids = rows.map(r => r.id).filter(Boolean);
    ok(new Set(ids).size === ids.length, "Option IDs must differ.");
  }
  const iso = given("closesAt") ? V.parseClosesAt(input.closesAt) : v.closesAt;
  ok(!given("closesAt") || !iso || iso === v.closesAt || Date.parse(iso) > now, "closesAt must be in the future.");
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
  ok(
    Array.isArray(list) && list.every(x => isObj(x) && Object.keys(x).every(k => k === "kind" || k === "target" || k === "relation")),
    "{name} must list links {kind, target, relation}.", { name },
  );
  return list.map(x => {
    const kind = x.kind, target = typeof x.target === "string" ? x.target.trim() : "";
    ok(has(V.RELATIONS, kind) && target, "A link needs kind task, page or decision and a target.");
    const relation = x.relation ?? (kind === "decision" ? "" : "link");
    ok(
      remove || V.RELATIONS[kind].includes(relation),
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
    ok(this.active && req && typeof req === "object", "Provide a JSON request to an enabled Decisions plugin.");
    const operation = req.operation, { DECISIONS_REQUEST_FIELDS } = require("./request-fields");
    const fields = has(DECISIONS_REQUEST_FIELDS, operation) ? DECISIONS_REQUEST_FIELDS[operation] : null;
    need(fields, "UNKNOWN_OPERATION", "Unknown Decisions request operation.");
    const unknown = Object.keys(req).filter(k => !fields.includes(k));
    ok(!unknown.length, "Unknown {operation} fields: {fields}. It takes {accepted}.", {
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
    ok(req.choice === undefined || typeof req.choice === "string", "choice must be the ID of one of the tied options.");
    const rec = api.get("decision", id), state = voteState(api, rec);
    const breaks = !!req.choice && state?.phase === "ended"
      && ((state.waiting === "tiebreak" && (V.tieBreakerOf(api) || rec?.values.owner) === actor) || (state.waiting === "owner" && !!state.result?.other));
    if (manages(api, rec, actor) && !hasConflicts(rec) && (state?.phase === "ended" || state?.phase === "closed") && state.waiting !== "held" && !breaks) {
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
    const { d } = await this.ownerRecord(api, req.id, req.expectedHeads, actor, { conflicted: true, reviewed: true, notOwner: "Only the owner can delete this decision." });
    const keys = await this.enqueue(() => this.deleteDecision(d.id, d.heads, { api, actor, notice: false }));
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
    const { d, write } = await this.ownerRecord(api, req.id, req.expectedHeads, actor);
    if (op === "decision.open") return this.reopenVote(api, d, req, write);
    if (op === "decision.conclude") return write({ status: "closed", outcome: req.outcome, rationale: req.rationale || "" });
    const settled = v => (v?.phase === "ended" || v?.phase === "closed") && !!v.outcome, state = voteState(api, d);
    ok(req.confirmed === true && settled(state) && d.values.taskId, "Explicit confirmation, a result of an ended vote and a linked task are required.");
    ok(
      req.patch && !Object.keys(req.patch).some(k => k !== "status" && k !== "assignee" && k !== "assignees") && Array.isArray(req.expectedTaskHeads),
      "Supply only the reviewed task status/people patch and current expectedTaskHeads.",
    );
    const stale = "Decision changed before task application. Review the current outcome again.", gate = ownerGate(this, api, d.id, actor, { heads: d.heads, stale });
    const beforeWrite = () => {
      const now = voteState(api, gate());
      need(settled(now) && now.outcome === state.outcome, "stale", stale);
    };
    const intent = await api.workspace.audit({ action: "apply-decision-intent", actor, decisionId: d.id, taskId: d.values.taskId, outcome: state.outcome, patch: req.patch });
    beforeWrite();
    const task = await api.mutate("task", d.values.taskId, req.patch, { expectedHeads: req.expectedTaskHeads, beforeWrite });
    await api.workspace.audit({ action: "apply-decision-completed", actor, intent, decisionId: d.id, taskId: d.values.taskId });
    return task;
  }

  async resolveDecision(api, value) {
    const text = typeof value === "string" ? value.trim().toLowerCase() : "";
    ok(/^[0-9a-f-]{8,36}$/.test(text), "id must be a decision ID or a unique prefix of at least 8 characters.");
    const ids = V.heldDecisionIds(api);
    for (const r of api.list("decision")) ids.add(r.id);
    try { for (const x of api.coldTopics?.({ kind: "decision" })?.topics || []) ids.add(x.id); } catch {}
    const matches = text.length === 36 ? (ids.has(text) || V.coldDecision(api, text) ? [text] : []) : [...ids].filter(id => id.startsWith(text));
    if (!matches.length) {
      if (text.length === 36) V.needReadable(api, text);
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
      priority: V.priorityOf(v), owner: v.owner, status: v.status, taskId: v.taskId || "", links: followedLinks(api, r).links || [],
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
          ...(b.preEdit !== undefined ? { preEdit: b.preEdit } : {}), ...(b.late ? { late: b.late } : {}),
        })),
        ...(Array.isArray(tally.void) ? { void: tally.void } : {}),
      },
      result: tally ? V.voteResult(v, tally) : null,
      tiebreak: r.tiebreak && !vote?.result?.incomplete ? { choice: r.tiebreak.choice, label: label(r.tiebreak.choice), actor: r.tiebreak.actor, at: r.tiebreak.at } : null,
      linkedFrom: V.linksTo(journalListing(api, "decision"), r.id).map(e => ({ id: e.record.id, title: e.record.values?.title || "", relation: e.relation })),
      comments: decisionRecords(api, "comment", r.id).filter(c => !c.values.deleted).length,
      ...(conflicts.length ? { conflicts } : {}),
    };
  }

  async ownerRecord(api, rawId, expectedHeads, actor, rules = {}) {
    const { id } = await this.getRecord(api, rawId), gate = ownerGate(this, api, id, actor, rules), d = gate();
    need(sameHeads(expectedHeads, d.heads), "stale", "The decision changed. Query it again and pass its current expectedHeads.");
    return { d, write: patch => this.enqueue(() => writeOwner(api, d, patch, gate)) };
  }

  async editVote(api, req, actor) {
    const { d, write } = await this.ownerRecord(api, req.id, req.expectedHeads, actor);
    const patch = editPatch(d, req.patch), def = Object.keys(patch).filter(f => V.DEFINITION.includes(f));
    if (def.length) {
      needF2(api);
      need(d.values.status === "draft" || d.values.status === "open", "not-editable", "Only a draft or an open vote can change its question, options or rules. Reopen voting first.");
    }
    if (has(patch, "quorum") || has(patch, "eligible")) checkQuorum(api, patch.quorum ?? d.values.quorum, patch.eligible ?? d.values.eligible);
    if (!Object.keys(patch).length) return { decision: await this.describeWithRef(api, d), changed: [], recheck: false, voided: [] };
    const eff = def.length
      ? V.editEffects(api, d, patch)
      : { recheck: false, voided: [] };
    const rec = await write(await P.withMovedLinks(api, d, patch));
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
        ok(l.target !== id, "A decision cannot link to itself.");
      } else if (l.kind === "task") {
        const task = api.get("task", l.target);
        need(task, "not-found", "No task matches {id}.", { id: l.target });
        need(!hasConflicts(task), "conflict", "Choose an existing, conflict-free task, or remove the task link.");
      } else this.pageFile(l.target, "A page link needs an existing Markdown page outside archive, private and hidden folders and outside the Orbit store.");
    }
    return add;
  }

  async linkVote(api, req, actor) {
    const { d } = await this.ownerRecord(api, req.id, req.expectedHeads, actor);
    needF2(api);
    const add = linkItems(req.add, "add"), remove = linkItems(req.remove, "remove", { remove: true });
    ok(add.length || remove.length, "Pass add, remove or both.");
    await this.validateAddLinks(api, d.id, add);
    for (const l of remove) {
      if (l.kind === "decision" && l.target.length < 36) {
        const m = (d.values.links || []).filter(i => i.kind === "decision" && i.target.startsWith(l.target.toLowerCase()));
        if (m.length === 1) l.target = m[0].target;
      }
    }
    const storedIn = (record, links) => links.flatMap(l => (l.kind === "page" ? P.linksShownAs(api, record, l.target).map(target => ({ ...l, target })) : [l]));
    const isNamedAgain = storedIn(d, remove).some(l => l.kind === "page" && add.some(a => a.kind === "page" && a.target === l.target)), changed = new Set();
    let record = d;
    for (const change of isNamedAgain ? [{ add, remove: [] }, { add: [], remove }] : [{ add, remove }]) {
      const { d: now, write } = await this.ownerRecord(api, record.id, record.heads, actor), patch = await V.linkPatch(api, now, { add: change.add, remove: storedIn(now, change.remove) });
      if (Object.keys(patch).length) record = await write(patch);
      Object.keys(patch).forEach(field => changed.add(field));
    }
    return { decision: await this.describeWithRef(api, record), changed: [...changed] };
  }

  async tiebreakVote(api, req, actor) {
    const d = await this.getRecord(api, req.id), team = teamOf(api), E = P.END_ERRORS;
    ok(typeof req.choice === "string" && req.choice, "choice must be the ID of one of the tied options.");
    needF2(api);
    need(typeof api.tiebreak === "function", "format", "Update Orbit Identity to break ties.");
    need(team.tieBreaker && team.tieBreaker === actor, "not-tiebreaker", "Only the team's tie-breaker records a tie-break for another member's vote; the owner ends a tie with decision.end and choice.");
    need(d.values.owner !== actor, "owner", "This is your own vote: end it with decision.end and choice.");
    need(!hasConflicts(d), "conflict", E.conflict);
    needLive(this.app, d, E.archived);
    const state = voteState(api, d), result = state?.result || {};
    need(state?.phase !== "closed" && state?.phase !== "draft", "not-open", E["not-open"]);
    if (result.incomplete) throw P.endRefusal({ code: "held" }, api);
    need(state?.phase === "ended", "running", "Voting is still running. Break the tie after its deadline, or once its owner ends voting.");
    need(result.kind === "single" && (result.tied || []).length > 0, "not-tied", "This vote is not tied.");
    need(V.tiebreakReady(state), "running", E.running, { time: new Date(Date.parse(state.deadline) + V.GRACE_MS).toISOString() });
    need(state.waiting === "tiebreak", "decided", "This tie is already broken.");
    need(result.tied.includes(req.choice), "choice", E.choice, { options: result.tied.join(", ") });
    return { decision: await this.describeWithRef(api, (await writeTiebreak(this, api, d, actor, req.choice)) || api.get("decision", d.id)) };
  }

  async reopenVote(api, d, req, write) {
    const state = voteState(api, d), f2 = teamOf(api).decisionFormat >= 2, v = d.values;
    let closesAt = "";
    if (req.closesAt !== undefined && req.closesAt !== "") {
      need(f2, "format", v.status === "draft" && Date.parse(v.closesAt) <= Date.now() ? EXPIRED_DRAFT : V.EDITING_OFF);
      closesAt = V.parseClosesAt(req.closesAt, { now: Date.now() });
    }
    const past = state?.phase !== "draft" && !!state?.deadline && Date.parse(state.deadline) <= Date.now();
    if (past && !closesAt) {
      need(!f2, "deadline", "The deadline has passed: pass a new closesAt in the future to reopen voting.");
      need(v.status !== "open", "format", "The deadline has passed, and only decision format 2 can move it.");
    }
    const patch = { ...(v.status !== "open" ? { status: "open" } : {}), ...(v.outcome ? { outcome: "" } : {}), ...(closesAt ? { closesAt } : {}) };
    return Object.keys(patch).length ? write(patch) : d;
  }

  async queryDecisions(api, req) {
    const { status, owner, text, eligible, linked, includeOlder = false, results = false, limit = 50 } = req;
    ok(status === undefined || ["draft", "open", "closed"].includes(status), "status must be draft, open or closed.");
    ok(Number.isSafeInteger(limit) && limit >= 1 && limit <= 500, "limit must be a whole number from 1 to 500.");
    for (const [k, v] of Object.entries({ owner, text, eligible, linked })) ok(v === undefined || typeof v === "string", "{name} must be a string.", { name: k });
    if (includeOlder === true && V.olderDecisions(api)) await api.thaw({ kind: "decision" });
    const me = api.getActor(), who = v => (v === "@me" ? me : V.cleanLogin(v)), needle = (text || "").trim().toLocaleLowerCase();
    const records = journalListing(api, "decision"), votes = new Map(records.map(r => [r.id, voteState(api, r)]));
    const phases = { draft: ["draft"], open: ["voting"], closed: ["ended", "closed"] }, page = linked && followPage(api, linked);
    const matches = records.filter(r => {
      const v = r.values || {};
      if (status && !phases[status].includes(votes.get(r.id)?.phase)) return false;
      if (owner && v.owner !== who(owner)) return false;
      if (eligible && v.eligible?.length && !v.eligible.includes(who(eligible))) return false;
      if (linked && v.taskId !== linked && !(followedLinks(api, r).links || []).some(l => l.target === (l.kind === "page" ? page : linked))) return false;
      return !needle || [v.title, v.rationale, ...(v.options || []).map(o => o.label)].some(s => String(s || "").toLocaleLowerCase().includes(needle));
    }).sort((a, b) => latestAt(b).localeCompare(latestAt(a)) || a.id.localeCompare(b.id));
    const reviews = reviewsByDecision(this.app);
    return {
      count: matches.length, older: V.olderDecisions(api), held: V.heldDecisionIds(api).size,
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
    ok(isObj(insert), "insert must be {path} with at most one of line, after or heading.");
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
    ok(Array.isArray(mention) && mention.length > 0, "mention must be \"all\" or a list of GitHub logins.");
    return V.normalizeLogins(mention, { clean: true, message: "mention must be \"all\" or a list of GitHub logins." }).map(l => `@${l}`).join(" ");
  }

  async createVote(api, req) {
    const values = createValues(req.values);
    checkQuorum(api, values.quorum, values.eligible);
    ok(req.start === undefined || typeof req.start === "boolean", "start must be true or false.");
    const start = req.start !== false;
    ok(!start || !values.closesAt || Date.parse(values.closesAt) > Date.now(), "closesAt must be in the future.");
    try { checkTask(api, values.taskId); } catch (e) { throw coded("invalid", e.message); }
    const id = newId(), actor = api.getActor();
    let file = null, mention = "", placed;
    const saveNote = async () => need(await saveOpenNote(this.app, file) !== "changed", "stale", OPEN_NOTE_CHANGED);
    const check = () => {
      need(file.path === req.insert.path && this.insertTarget(req.insert) === file, "stale", OPEN_NOTE_CHANGED);
      checkPlacement(this.app, file.path, { exempt: this.mentionGoesOut(mention, placed) });
    };
    const place = text => placeBlock(text, req.insert, { block: decisionBlock(id), mention });
    if (req.insert !== undefined) {
      file = this.insertTarget(req.insert);
      mention = this.mentionLine(req.mention);
      checkPlacement(this.app, file.path, { exempt: true });
      await saveNote();
      placed = place(await this.app.vault.read(file));
    } else ok(req.mention === undefined, "mention needs insert: the @ line goes into the page, right above the block.");
    await writeNewDecision(this, api, actor, id, { ...values, status: start ? "open" : "draft" }, file ? check : null);
    if (!file) {
      let path = "", line = 0;
      try { path = await this.saveReference(id); }
      catch (err) { throw coded("note-failed", "The vote {id} was created, but its reference note could not be written: {message} Do not create a duplicate.", { id, message: err.message }); }
      try { const raw = await this.app.vault.adapter.read(path), idx = raw.indexOf(JSON.stringify({ id })); line = idx >= 0 ? raw.slice(0, idx).split("\n").length - 1 : 0; } catch {}
      return { decision: this.describeDecision(api, api.get("decision", id), { reference: path }), path, line };
    }
    let line = 0;
    try {
      await saveNote();
      await require("../../orbit-core/storage/note-text").processNote(this.app.vault, file, text => {
        needActor(this, api, actor);
        placed = place(text);
        check();
        line = placed.line;
        return placed.text;
      });
    } catch (err) {
      let reference = "";
      try { reference = await this.saveReference(id); } catch {}
      throw coded(
        "insert-failed",
        reference
          ? "The vote {id} was created, but its block could not go into {path}: {message} It is in its reference note {reference}; do not create a duplicate."
          : "The vote {id} was created, but its block could not go into {path}: {message} Do not create a duplicate.",
        { id, path: file.path, message: P.agentError(err).message, reference },
      );
    }
    return { decision: this.describeDecision(api, api.get("decision", id), { reference: file.path }), path: file.path, line };
  }
}

module.exports = { DecisionRequests };
