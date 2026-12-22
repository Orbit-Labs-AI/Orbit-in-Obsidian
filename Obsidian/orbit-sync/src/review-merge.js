"use strict";

const { parse } = require("../../orbit-core/collab/properties");
const { bodyCallouts } = require("../../orbit-core/collab/review-callout");
const { bannerLine, legacyReview, reviewersOf } = require("../../orbit-core/collab/review-state");
const { CLOSED_STATES, compareStates } = require("../../orbit-core/collab/review-replay");

const verdicts = new Set(Object.values(CLOSED_STATES));

function generatedBanner(text) {
  const { span, frontmatter, refused } = parse(text);
  if (!span || refused || legacyReview(frontmatter)) return null;
  const reviewers = reviewersOf(frontmatter);
  if (!reviewers.length) return null;
  const rows = bodyCallouts(text, span.to), row = rows.next().value;
  if (!row?.decisionId || !rows.next().done) return null;
  const line = row.line.replace(/\][+-]/, "]"), actors = verdicts.has(row.state) ? reviewers : [""];
  return actors.some(actor => bannerLine(row.state, reviewers, actor, row.decisionId) === line) ? row : null;
}

function alignReviewBanners(texts) {
  const rows = texts.map(generatedBanner), [base, ours, theirs] = rows;
  if (!base || verdicts.has(base.state) || ![ours, theirs].every(r =>
    r && verdicts.has(r.state) && r.decisionId === base.decisionId && r.fold === base.fold)) return texts;
  const winner = compareStates(ours.state, theirs.state) < 0 ? theirs : ours;
  return texts.map((text, i) => text.slice(0, rows[i].at) + winner.line + text.slice(rows[i].at + rows[i].line.length));
}

module.exports = { alignReviewBanners };
