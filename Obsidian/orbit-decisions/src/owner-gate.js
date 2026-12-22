"use strict";

const V = require("./vote-view");
const P = require("./providers");

const { need } = P;

function needLive(app, d, archived = "This decision is archived. Unarchive it before changing it.") {
  need(d.archived?.derived !== "document-deleted" && !V.pageDeleted(app, d), "archived", P.PAGE_DELETED);
  need(!d.archived, "archived", archived);
}

function ownerGate(plugin, api, id, actor, { heads = null, conflicted = false, reviewed = false, notOwner = "Only the decision owner can change it.", stale = P.STALE_DECISION } = {}) {
  return () => {
    need(plugin.active && P.requireIdentity(plugin.app, actor) === api, "stale", "Orbit Identity reloaded during this action. Review and try again.");
    const d = api.get("decision", id);
    need(d, "not-found", "Decision unavailable.");
    need(P.manages(api, d, actor), "not-owner", notOwner);
    need(conflicted || !V.hasConflicts(d), "conflict", P.END_ERRORS.conflict);
    needLive(plugin.app, d);
    need(reviewed || !V.isReviewDecision(plugin.app, d), "review", "A review decision follows its page's review; it is not edited here.");
    need(!heads || V.sameHeads(heads, d.heads), "stale", stale);
    return d;
  };
}

module.exports = { needLive, ownerGate };
