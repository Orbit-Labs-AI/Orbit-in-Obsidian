import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { canStepReview, readCallout, withBanner, bannerLine, recolor, calloutRow, STATES, MOVES } = require("../collab/review-state.js");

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
  it("the review ballot keeps its two choices in protocol order", () => {
    const { OPTIONS } = require("../collab/review-options.js");
    assert.deepEqual(OPTIONS.map(o => [o.id, o.label]), [["approve", "通过"], ["revise", "需修改"]]);
  });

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

const HOOK = "3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b", OTHER = "11111111-2222-4333-8444-555555555555";
const FRONT = "---\nadded: 2026-12-20\nupdated: 2026-12-20\nAuthor:\n  - agent\nOwner: alice\nAgent: []\nReviewer:\n  - bob\nTypes: []\n---\n";
const HOOKED = bannerLine("pending", ["bob"], "", HOOK), PLAIN = "> [!danger] Agent 撰写 · 待 bob 审阅", APPROVED = bannerLine("approved", ["bob"], "bob", HOOK);
const page = (...body) => `${FRONT}\n${body.join("\n")}\n`;
const seen = text => { const callout = readCallout(text); return callout ? `${callout.state} ${callout.decisionId || "no hook"}` : "none"; };

describe("the review callout of a page", () => {
  it("with its hook it marks the review wherever it stands at the top level of the page, whatever a person did to its place, fold, title or type", () => {
    const pages = {
      "at the top": page(HOOKED, "", "Text"),
      "below a sentence": page("Numbers updated today.", "", HOOKED, "", "Text"),
      "right below a mention": page("@bob please look", HOOKED, "", "Text"),
      "below a title": page("# Report", "", HOOKED, "", "Text"),
      "at the end of a long page": page(...Array.from({ length: 60 }, (_, line) => `Line ${line}`), "", HOOKED),
      "folded": page(HOOKED.replace("]", "]-"), "", "Text"),
      "unfolded": page(HOOKED.replace("]", "]+"), "", "Text"),
      "with another title": page(HOOKED.replace(/Agent 撰写.*/, "请先看这里"), "", "Text"),
      "without a title": page(HOOKED.replace(/ Agent 撰写.*/, ""), "", "Text"),
      "with Windows line ends": page("# Report", "", HOOKED, "", "Text").replace(/\n/g, "\r\n"),
      "without front matter": `# Report\n\n${HOOKED}\n`,
    };
    for (const [where, text] of Object.entries(pages)) assert.equal(seen(text), `pending ${HOOK}`, where);
    assert.equal(seen(page(HOOKED.replace("!danger", "!success"))), `approved ${HOOK}`, "its color still shows a state while the decision cannot be read");
    assert.equal(seen(page(HOOKED.replace("!danger", "!note"))), `pending ${HOOK}`, "a color of its own shows no approval");
    assert.equal(seen(page("# Report", "", "Text")), "none");
  });

  it("a step rewrites the callout where it stands, keeps its fold and touches no other byte", () => {
    for (const [before, after] of [
      [page("# Report", "", HOOKED, "> More", "", "Text"), page("# Report", "", APPROVED, "> More", "", "Text")],
      [page("@bob please look", PLAIN, "", "Text"), page("@bob please look", APPROVED, "", "Text")],
      [page(HOOKED.replace("]", "]-"), "", "Text"), page(APPROVED.replace("]", "]-"), "", "Text")],
      [page("Text", "", HOOKED).replace(/\n/g, "\r\n"), page("Text", "", APPROVED).replace(/\n/g, "\r\n")],
    ]) {
      assert.equal(withBanner(before, APPROVED), after);
      assert.equal(withBanner(after, APPROVED), after, "a second time changes nothing");
    }
    assert.equal(withBanner(page("Text"), APPROVED), page(APPROVED, "", "Text"), "a page without the callout gets it at the top");
    assert.equal(recolor(page("# Report", "", HOOKED.replace("]", "]-"), "", "Text"), "approved", HOOK), page("# Report", "", HOOKED.replace("!danger", "!success").replace("]", "]-"), "", "Text"));
  });

  it("a line without a hook counts near the top of the page only, since a guide may show it as an example", () => {
    assert.equal(seen(page("# Report", "", "A first sentence.", "", PLAIN, "", "Text")), "pending no hook");
    assert.equal(seen(page(PLAIN.replace("]", "]-"))), "pending no hook");
    const guide = page(...Array.from({ length: 40 }, (_, line) => `Line ${line}`), "", PLAIN, "", "Text");
    assert.equal(seen(guide), "none");
    assert.equal(withBanner(guide, APPROVED), guide.replace(`${FRONT}\n`, `${FRONT}\n${APPROVED}\n\n`));
    assert.equal(seen(page(PLAIN.replace("!danger", "!note"))), "none", "without its hook only Orbit's own line counts");
  });

  it("a callout that is only shown marks nothing: in a code block, a comment, an indented line or a quote within a quote", () => {
    for (const lines of [["```md", HOOKED, "```"], ["~~~~", "~~~", HOOKED, "~~~~"], ["> ```", HOOKED, "> ```"], ["<!--", HOOKED, "-->"], ["%%", HOOKED, "%%"], [`    ${HOOKED}`], [`> ${HOOKED}`], [`- ${HOOKED}`]]) {
      assert.equal(seen(page("Example:", "", ...lines, "", "Text")), "none", lines.join(" / "));
      assert.equal(seen(page("Example:", "", ...lines, "", HOOKED)), `pending ${HOOK}`, "the real one below it counts");
    }
  });

  it("the first review callout counts, so a hook pasted further down brings no approval with it", () => {
    const pasted = APPROVED.replace(HOOK, OTHER);
    assert.equal(seen(page(HOOKED, "", "Text", "", pasted)), `pending ${HOOK}`);
    assert.equal(seen(page("# Report", "", PLAIN, "", "Text", "", pasted)), "pending no hook");
  });

  it("the row of the callout is found for a jump to it", () => {
    assert.equal(calloutRow(page("# Report", "", HOOKED)), 14);
    assert.equal(calloutRow(page("# Report", "", HOOKED).replace(/\n/g, "\r\n")), 14);
    assert.equal(calloutRow(page("Text")), undefined);
  });
});
