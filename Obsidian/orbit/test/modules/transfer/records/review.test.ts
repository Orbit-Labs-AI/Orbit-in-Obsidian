import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { evaluateReview, reviews, type Review } from "../../../../src/contracts/review.ts";
import { setup } from "./work.ts";

const id = "40000000-0000-4000-8000-000000000009";
const line = "> [!success|orbit-review-" + id + "] Agent 撰写 · bob 已审阅通过";
const tagged = "---\nReviewer: [bob]\n---\n" + line + "\n";
const start = "2026-09-03T11:00:00.000Z", at = "2026-09-04T12:00:00.000Z";
const all = ["document", "review"];

test("a review follows the decision's page, not its copied green line; each vote is its reviewer's, never a confirmation of today's text", { tags: ["review.legacy"] }, async () => {
  const { files, device, orbit, run, tied } = await setup("team-dev23", undefined, "linwei", false, all);
  const page = "Docs/Book.md";
  files.set(page, Buffer.from(tagged));
  files.set("Docs/Copy.md", Buffer.from(tagged));
  const put = (name: string, actor: string, patch: object, parents: string[] = [], vote = false) => {
    const event = { schema: 1, id: name, actor, at: name === "open" ? start : at, parents, patch,
      entity: vote ? "ballot" : "decision", entityId: vote ? id + "--" + actor : id };
    files.set("Collaboration/log/events/2026-09/" + name + ".json", Buffer.from(JSON.stringify(event)));
  };
  put("open", "alice", { title: "审阅：Book", status: "open", eligible: ["bob"], owner: "alice", allowOther: false,
    options: [{ id: "approve" }, { id: "revise" }], rationale: "审阅 [[Docs/Book|Book]] · round:3:revised:" + start + " · @alice" });
  put("vote", "bob", { decisionId: id, choices: ["approve"], withdrawn: false }, [], true);
  put("close", "bob", { status: "closed", outcome: "approve" }, ["open"]);
  await run();
  const rows = (): Review[] => [...orbit.me.all(reviews)];
  const [row] = rows();
  ok(row); equal(rows().length, 1); equal(row.file, "file:" + page);
  const state = evaluateReview(row, "current");
  deepStrictEqual([state.state, state.round, state.holding?.by, state.holding?.at, state.holding?.version, state.approvedVersion], ["approved", 3, "bob", at, "", null]);
  equal(tied(row.review), "open", "earlier approval cannot satisfy a prerequisite on today’s version");
  await run(); equal(rows()[0]!.decisions.length, 1);
  await device.close();
});

test("a Personal note awaiting review needs no additional property and stays private on import", { tags: ["review.legacy"] }, async t => {
  const { files, device, orbit, run } = await setup("personal-0.0.12", undefined, "me", false, all);
  t.after(() => device.close());
  files.set("Waiting.md", Buffer.from("---\nstatus: review\n---\n"));
  await run();
  const row = [...orbit.me.all(reviews)].find(one => one.file === "file:Waiting.md");
  ok(row);
  equal(row.$.private, true);
  equal(evaluateReview(row).state, "waiting");
});

for (const closed of [false, true]) {
  test(closed ? "changing today's reviewer does not erase an earlier authorized ballot" : "a request for changes holds even if the close has not arrived", { tags: ["review.legacy"] }, async t => {
    const { files, device, orbit, run } = await setup("team-dev23", undefined, "linwei", false, all);
    t.after(() => device.close());
    files.set("Docs/Book.md", Buffer.from(closed ? tagged.replace("[bob]", "[alice]") : tagged));
    const common = { schema: 1, at, actor: "bob", parents: [] };
    const events = [
      { ...common, at: start, id: "ask", entity: "decision", entityId: id, patch: { title: "审阅：Book", rationale: "审阅 [[Docs/Book|Book]]", eligible: ["bob"], status: "open", options: [{ id: "approve" }, { id: "revise" }], allowOther: false } },
      { ...common, id: "vote", entity: "ballot", entityId: id + "--bob", patch: { decisionId: id, choices: [closed ? "approve" : "revise"] } },
      ...closed ? [{ ...common, id: "close", entity: "decision", entityId: id, parents: ["ask"], patch: { status: "closed", outcome: "approve" } }] : [],
    ];
    files.set("Collaboration/log/packs/events/round.json", Buffer.from(JSON.stringify({ schema: 1, events })));
    await run();
    const [row] = [...orbit.me.all(reviews)];
    ok(row);
    deepStrictEqual([row.decisions[0]?.kind, row.decisions[0]?.by, row.decisions[0]?.at], [closed ? "approve" : "send-back", "bob", at]);
    deepStrictEqual(row.asked, [closed ? "alice" : "bob"]);
  });
}

test("a ballot by a non-reviewer cannot back a green line", { tags: ["review.legacy"] }, async () => {
  const { files, device, orbit, run } = await setup("team-dev23", undefined, "linwei", false, all);
  files.set("Docs/Book.md", Buffer.from(tagged));
  const common = { schema: 1, at, actor: "eve", parents: [] };
  const events = [
    { ...common, id: "ask", entity: "decision", entityId: id, patch: { title: "审阅：Book", rationale: "审阅 [[Docs/Book|Book]]", eligible: ["bob"], status: "open", options: [{ id: "approve" }, { id: "revise" }], allowOther: false } },
    { ...common, id: "rogue", entity: "ballot", entityId: id + "--eve", patch: { decisionId: id, choices: ["approve"] } },
    { ...common, id: "close", entity: "decision", entityId: id, parents: ["ask"], patch: { status: "closed", outcome: "approve" } },
  ];
  files.set("Collaboration/log/packs/events/bad.json", Buffer.from(JSON.stringify({ schema: 1, events })));
  await run();
  equal([...orbit.me.all(reviews)].flatMap(row => row.decisions).length, 0);
  await device.close();
});

test("pre-dev.17 and unnumbered review lines keep rounds, names and missing dates without relying on file mtimes", { tags: ["review.legacy"] }, async () => {
  const { files, device, orbit, run } = await setup("team-dev23", undefined, "linwei", false, all);
  files.set("Legacy.md", Buffer.from("---\norigin: agent\norbit_reviewers: [bob]\norbit_review_round: 2\norbit_review: approved\norbit_reviewed: 2026-09-04\n---\n"));
  files.set("Bare.md", Buffer.from("---\nReviewer: [alice]\n---\n> [!warning] Agent 撰写 · alice 要求修改\n"));
  await run();
  const rows: Review[] = [...orbit.me.all(reviews)];
  const state = (path: string) => evaluateReview(rows.find(row => row.file === "file:" + path)!, "now");
  equal(rows.length, 2);
  deepStrictEqual([state("Legacy.md").round, state("Legacy.md").holding?.by, state("Legacy.md").holding?.at], [2, "bob", "2026-09-04T00:00:00.000Z"]);
  deepStrictEqual([state("Bare.md").state, state("Bare.md").holding?.by, state("Bare.md").holding?.at], ["sent-back", "alice", ""]);
  await device.close();
});

test("Personal's review and date stay personal with no list of reviewers", { tags: ["review.legacy"] }, async () => {
  const { device, files, orbit, run } = await setup("personal-0.0.12", undefined, "me", false, all);
  files.set("Done.md", Buffer.from("---\norbit_review: approved\norbit_reviewed: 2026-09-04\n---\n"));
  await run();
  const rows: Review[] = [...orbit.me.all(reviews)];
  equal(rows.length, 2);
  const done = rows.find(row => row.file === "file:Done.md")!;
  equal(evaluateReview(rows.find(row => row.file === "file:Docs/学习计划.md")!).state, "waiting");
  equal(done.asked.length, 0);
  deepStrictEqual([done.decisions[0]?.by, done.decisions[0]?.at, done.decisions[0]?.version], ["me", "2026-09-04T00:00:00.000Z", ""]);
  await device.close();
});
