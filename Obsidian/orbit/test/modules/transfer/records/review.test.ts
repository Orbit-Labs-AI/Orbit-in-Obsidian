import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { ensureFile, fileRegister, type FileRegister } from "../../../../src/contracts/document.ts";
import { createMember } from "../../../../src/contracts/identity.ts";
import { privateFolder } from "../../../../src/contracts/guard.ts";
import { approveReview, checkReview, evaluateReview, reopenReview, reviews, reviewKeyOf, reviseReview, sendBackReview, submitReview, versionOf, type Review } from "../../../../src/contracts/review.ts";
import { files as vaultFiles, offer, updateSettings, type Operation } from "../../../../src/kernel/index.ts";
import { World } from "../../../kit/world/world.ts";
import { VaultFiles } from "../../document/harness.ts";
import { setup } from "./work.ts";

const id = "40000000-0000-4000-8000-000000000009";
const line = "> [!success|orbit-review-" + id + "] Agent 撰写 · bob 已审阅通过";
const tagged = "---\nReviewer: [bob]\n---\n" + line + "\n";
const start = "2026-09-03T11:00:00.000Z", at = "2026-09-04T12:00:00.000Z";
const all = ["document", "review"];

test("a review follows the decision's page, not its copied green line; each vote is its reviewer's, never a confirmation of today's text", { tags: ["review.legacy"] }, async () => {
  const { files, device, orbit, run } = await setup("team-dev23", undefined, "linwei", false, all);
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
  await run(); equal(rows()[0]!.decisions.length, 1);
  await device.close();
});

async function importNotes(t: TestContext, team: boolean, notes: Record<string, string>) {
  const world = new World(), vault = new VaultFiles(() => world.now, () => {});
  for (const [path, text] of Object.entries(notes)) vault.seed(path, text);
  const person = team ? "gh-ada" : "owner";
  const { files, host, request, orbit, device, run, tied } = await setup(team ? "team-dev23" : "personal-0.0.12", world, person, false, team ? [...all, "guard", "identity"] : all, [offer(vaultFiles, vault.service)]);
  t.after(() => device.close());
  files.clear();
  const call = async <I, O>(op: Operation<I, O>, input: NoInfer<I>) => (await world.finish(orbit.me.call(op, input, { press: orbit.press() }))).out;
  if (team) {
    request.edition = "mixed";
    await world.finish(orbit.part("guard").start());
    await call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } });
    await call(createMember, { members: [{ name: "Ada", username: "ada" }, { name: "Bob", username: "bob" }] });
  }
  await world.finish(orbit.part("document").start());
  let register!: FileRegister;
  const stop = orbit.me.items(fileRegister, items => { if (items[0]?.code) register = items[0].code; });
  t.after(stop);
  await world.finish(orbit.still());
  for (const [path, text] of Object.entries(notes)) {
    files.set(path, Buffer.from(text));
    await call(ensureFile, { path });
  }
  host.file = path => register.keyOf(path, orbit.me) ?? null;
  host.private = path => register.privacy(path, orbit.me) !== "shared";
  host.person = login => login === "me" ? person : login;
  await run();
  const row = (path: string) => orbit.me.get(reviews, reviewKeyOf(host.file(path, "")!))!;
  return { world, orbit, call, row, tied, count: () => [...orbit.me.all(reviews)].length };
}

test("a solo vault can act on each imported Personal review without creating another review", { tags: ["review.legacy"] }, async t => {
  const waiting = "Docs/Waiting.md", sent = "Docs/Changes.md", approved = "Docs/Approved.md";
  const notes = {
    [waiting]: "---\nstatus: review\n---\nDraft",
    [sent]: "---\nstatus: review\norbit_review: changes-requested\n---\nReturned",
    [approved]: "---\norbit_review: approved\norbit_reviewed: 2026-09-04\n---\nEarlier version",
  };
  const { call, row, count, tied } = await importNotes(t, false, notes);
  equal(count(), 3);
  deepStrictEqual([waiting, sent, approved].map(path => evaluateReview(row(path)).state), ["waiting", "sent-back", "approved"]);
  equal(tied(row(approved).review), "open", "earlier approval cannot satisfy a prerequisite on today’s version");
  const version = versionOf(notes[waiting]);
  await t.test("approve", async () => {
    equal((await call(approveReview, { path: waiting, version })).state, "approved");
    equal((await call(checkReview, { path: waiting })).approvedVersion, version);
  });
  await t.test("send back", async () => {
    equal((await call(sendBackReview, { path: waiting, version, reason: "Adjust dates" })).state, "sent-back");
  });
  await t.test("submit", async () => {
    equal((await call(submitReview, { path: waiting })).state, "waiting");
  });
  await t.test("revise", async () => {
    equal((await call(reviseReview, { path: sent })).state, "revised");
  });
  await t.test("reopen", async () => {
    equal((await call(reopenReview, { path: approved })).state, "waiting");
  });
  equal(count(), 3);
});

test("with private storage enabled in a team, shared Personal notes keep live shared review keys and private notes stay private", { tags: ["review.legacy"] }, async t => {
  const path = "Docs/Personal.md", hidden = "Private/Own.md", text = "---\norbit_review: pending\n---\nDraft";
  const { world, orbit, call, row, count } = await importNotes(t, true, { [path]: text, [hidden]: text });
  equal(count(), 2);
  equal(row(hidden).$.private, true);
  const key = row(path).review;
  equal((await call(submitReview, { path, people: ["gh-bob"] })).review, key);
  const approved = await world.finish(orbit.as({ person: "gh-bob" }, "window").call(approveReview, { path, version: versionOf(text) }, { press: orbit.press() }));
  equal(approved.out.review, key);
  equal(row(path).$.private, false);
  equal((await call(checkReview, { path })).approved, true);
  equal(count(), 2);
});

test("a Personal note awaiting review needs no additional property and takes its storage scope from the note", { tags: ["review.legacy"] }, async t => {
  const { files, device, orbit, run } = await setup("personal-0.0.12", undefined, "me", false, all);
  t.after(() => device.close());
  files.set("Waiting.md", Buffer.from("---\nstatus: review\n---\n"));
  await run();
  const row = [...orbit.me.all(reviews)].find(one => one.file === "file:Waiting.md");
  ok(row);
  equal(row.$.private, false);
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

test("a Personal review keeps its date without a list of reviewers", { tags: ["review.legacy"] }, async () => {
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
