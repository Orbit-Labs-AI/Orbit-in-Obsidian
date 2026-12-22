"use strict";

const V = require("./vote-view");
const P = require("./providers");

const { need } = P;

function needLive(app, d, archived = "This decision is archived. Unarchive it before changing it.") {
  need(d.archived?.derived !== "document-deleted" && !V.pageDeleted(app, d), "archived", P.PAGE_DELETED);
  need(!d.archived, "archived", archived);
}

function needActor(plugin, api, actor) {
  need(plugin.active && P.requireIdentity(plugin.app, actor) === api, "stale", "Orbit Identity reloaded during this action. Review and try again.");
}

function currentDecision(plugin, api, id, actor) {
  needActor(plugin, api, actor);
  const d = api.get("decision", id);
  if (!d) V.needReadable(api, id);
  need(d, "not-found", "Decision unavailable.");
  return d;
}

function ballotGate(plugin, api, id, actor, wording) {
  return () => {
    const current = currentDecision(plugin, api, id, actor);
    needLive(plugin.app, current, P.ARCHIVED_VOTE);
    need(!V.hasConflicts(current), "conflict", P.MISSING_CONFLICT);
    need(V.ballotWording(current.values) === wording, "wording", P.BALLOT_CHANGED);
  };
}

function writeTiebreak(plugin, api, d, actor, choice) {
  need(d, "not-found", "Decision unavailable.");
  const beforeWrite = () => {
    const current = currentDecision(plugin, api, d.id, actor);
    needLive(plugin.app, current, P.END_ERRORS.archived);
    need(!V.isReviewDecision(plugin.app, current), "review", P.END_ERRORS.review);
    need(V.sameHeads(current.heads, d.heads), "stale", P.STALE_DECISION);
  };
  beforeWrite();
  return api.tiebreak(d.id, choice, { beforeWrite });
}

function ownerGate(plugin, api, id, actor, { heads = null, conflicted = false, reviewed = false, notOwner = "Only the decision owner can change it.", stale = P.STALE_DECISION } = {}) {
  return () => {
    const d = currentDecision(plugin, api, id, actor);
    need(P.manages(api, d, actor), "not-owner", notOwner);
    need(conflicted || !V.hasConflicts(d), "conflict", P.END_ERRORS.conflict);
    needLive(plugin.app, d);
    need(reviewed || !V.isReviewDecision(plugin.app, d), "review", "A review decision follows its page's review; it is not edited here.");
    need(!heads || V.sameHeads(heads, d.heads), "stale", stale);
    return d;
  };
}

const EXPIRED_DRAFT = "Your draft is saved, but its deadline has passed; create a new vote with a future deadline.";

function writeNewDecision(plugin, api, actor, id, values, checkPlacement) {
  const beforeWrite = () => {
    needActor(plugin, api, actor);
    need(values.status !== "open" || !values.closesAt || Date.parse(values.closesAt) > Date.now(), "deadline", "Choose a deadline in the future.");
    checkPlacement?.();
  };
  return P.queued(plugin, () => {
    beforeWrite();
    return api.mutate("decision", id, values, { expectedHeads: [], beforeWrite });
  });
}

function writeOwner(api, d, patch, gate) {
  const beforeWrite = () => {
    const live = gate();
    if (live.values.status !== "draft" || patch.status !== "open") return;
    const deadline = patch.closesAt || live.values.closesAt;
    if (!deadline || Date.parse(deadline) > Date.now()) return;
    need(V.teamOf(api).decisionFormat >= 2, "format", EXPIRED_DRAFT);
    throw P.coded("deadline", "Choose a deadline in the future.");
  };
  beforeWrite();
  return api.mutate("decision", d.id, patch, { expectedHeads: d.heads, beforeWrite });
}

module.exports = { needActor, needLive, ballotGate, ownerGate, writeTiebreak, writeOwner, writeNewDecision, EXPIRED_DRAFT };
