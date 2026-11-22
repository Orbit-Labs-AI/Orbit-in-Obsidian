import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { canStepReview, STATES, MOVES } = require("../collab/review-state.js");

const ACTORS = ["rita", "andy", "quinn", "eve"];
const ROSTERS = [
  { reviewers: ["rita"], authors: ["andy"] },
  { reviewers: ["rita"], authors: [] },
  { reviewers: ["rita", "andy"], authors: ["andy"] },
];
function expected(info, to, actor, { requester, canEditPage }) {
  if (!MOVES[info.state].includes(to)) return false;
  if (info.state === "approved" && to === "pending") return info.reviewers.includes(actor) || info.authors.includes(actor) || (!info.authors.length && Boolean(requester) && requester === actor) || canEditPage;
  if (info.state === "changes-requested" && to === "revised") return info.authors.includes(actor) || (!info.authors.length && (requester ? requester === actor : canEditPage));
  return info.reviewers.includes(actor);
}

describe("review steps", () => {
  it("one rule decides every step: reviewers give verdicts, writers report revisions, and an approved page reopens for its people", () => {
    let checked = 0;
    for (const roster of ROSTERS) for (const state of STATES) for (const to of STATES) for (const actor of ACTORS) for (const requester of ["", "quinn"]) for (const canEditPage of [false, true]) {
      const info = { state, ...roster };
      assert.equal(canStepReview(info, to, actor, { requester, canEditPage }), expected(info, to, actor, { requester, canEditPage }), JSON.stringify({ state, to, actor, requester, canEditPage, roster }));
      checked++;
    }
    assert.equal(checked, ROSTERS.length * STATES.length * STATES.length * ACTORS.length * 4);
    assert.equal(canStepReview(null, "approved", "rita"), false);
    assert.equal(canStepReview({ state: "pending", reviewers: ["rita"], authors: [] }, "approved", ""), false);
  });
});
