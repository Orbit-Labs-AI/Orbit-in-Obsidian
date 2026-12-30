import { test } from "node:test";
import { taskRead } from "../../../src/modules/decision/proposal.ts";
import assert from "node:assert/strict";
import { rowOf } from "../../../scripts/settings/all.ts";
import {
  applyDecision, archiveDecision, conclude, correctWording, createDecision, decisions, objectToDecision, reopenDecision, reword,
  defaultTieBreaker, setTieBreaker, startVote, turned, updateDecision, vote, withdraw,
} from "../../../src/contracts/decision.ts";
import { items, type ItemCode, type ItemNow } from "../../../src/contracts/detail.ts";
import { createTask, tasks } from "../../../src/contracts/task.ts";
import { members, type Member, type Members } from "../../../src/contracts/identity.ts";
import { contract, give, implement, resolveConflict, updateSettings } from "../../../src/kernel/index.ts";
import { ballotWriter } from "../../../src/modules/decision/ballots.ts";
import { only } from "../task/fixture.ts";
import { asks, desk, roster } from "./fixture.ts";

test("the released team default and its setter keep their keys while team.json stores tieBreaker", { tags: ["decision.tie-breaker"] }, () => {
  assert.deepEqual(defaultTieBreaker.replaces, [{ key: "team/orbit-identity/setting/team.tieBreaker" }]);
  assert.deepEqual(rowOf(defaultTieBreaker).replaces, [{ edition: "team", plugin: "orbit-identity", key: "tieBreaker" }]);
  assert.deepEqual(setTieBreaker.replaces, ["team/orbit-identity/operation/team.set"]);
});

test("a maintained team default is captured only on new decisions and never replaces the draft's own choice", { tags: ["decision.tie-breaker"] }, async t => {
  const ann: Member = { key: "ann", name: "Ann", also: [], ids: ["ann"], hue: 0, me: false, left: false, stands: "confirmed" };
  const bob: Member = { key: "bob", name: "Bobby", also: ["B"], ids: ["bob", "earlier"], hue: 0, me: false, left: false, stands: "confirmed" };
  let roster: Member[] = [ann, bob];
  const directory: Members = {
    list: () => roster, of: id => roster.find(person => person.ids.includes(id)) ?? null,
    groups: () => [], folder: () => null,
  };
  const of = contract({ id: "identity", points: [members], gives: [give(members, { id: "identity.members", feature: "identity.members", data: {} })] });
  const { a, b, ask, meet, decision, world } = await desk({}, [{ of, load: async () => ({ default: implement(of, () => ({ gives: { "identity.members": directory } })) }) }]);
  t.after(async () => { await a.device.close(); await b.device.close(); });
  const set = (tieBreaker: string) => a.call(setTieBreaker, { tieBreaker });
  const agent = a.orbit.as({ person: a.me.me, agent: { id: "helper" } }, "agent");
  const team = (value: string) => ({ for: "team" as const, set: { [defaultTieBreaker.id]: value } });
  await assert.rejects(b.call(setTieBreaker, { tieBreaker: "bob" }));
  await assert.rejects(b.call(updateSettings, team("bob")));
  a.orbit.setRole("maintainer");
  await assert.rejects(world.finish(agent.call(setTieBreaker, { tieBreaker: "bob" })), only("person-only"));
  for (const id of ["Bobby", "B", "earlier", "me", "missing"]) await assert.rejects(set(id), only("voting-rules"));
  await set("bob");
  assert.equal(a.me.setting(defaultTieBreaker), "bob");
  assert.equal((await a.get(decision)).poll?.tieBreaker, "ann");
  const captured = await ask({ open: true }), custom = await ask({ tieBreaker: "ann" });
  await meet();
  assert.equal(b.me.setting(defaultTieBreaker), "bob");
  const byMember = (await b.call(createDecision, { question: "Where next?" })).out.decisions[0]!;
  assert.equal(b.me.get(decisions, byMember)?.tieBreaker, "bob");
  assert.equal((await b.get(captured)).poll?.tieBreaker, "bob");
  assert.equal((await b.get(custom)).poll?.tieBreaker, "ann");
  await assert.rejects(b.call(updateSettings, { for: "person", set: team("ann").set }));
  roster = [ann, { ...bob, left: true }];
  assert.equal((await a.get(await ask())).poll?.tieBreaker, "ann");
  roster = [ann, { ...bob, stands: "disputed" }];
  await assert.rejects(set("bob"), only("voting-rules"));
  roster = [ann, bob, { ...bob, key: "other", ids: ["other", "bob"] }];
  await assert.rejects(set("bob"), only("voting-rules"));
  await set("");
  assert.equal((await a.get(await ask())).poll?.tieBreaker, "ann");
  assert.equal((await a.get(captured)).poll?.tieBreaker, "bob");
  roster = [ann, bob];
  await a.call(updateSettings, team("Bobby"));
  assert.equal((await a.get(await ask())).poll?.tieBreaker, "ann");
  assert.equal((await a.get(await ask({ tieBreaker: "ann" }))).poll?.tieBreaker, "ann");
  await a.call(updateSettings, team("bob"));
  assert.equal((await a.get(await ask())).poll?.tieBreaker, "bob");
});

test("offline votes merge once under their own names, survive restart, and only the named voter breaks a tie", { tags: ["decision.vote","decision.state","decision.tie","decision.tie-breaker","decision.start-end"] }, async () => {
  const { a, b, decision, world, meet, open, start } = await desk({ tieBreaker: "bob", quorum: 2 }, [roster]);
  assert.equal((await a.get()).state, "draft");
  await assert.rejects(b.call(startVote, { decision }), only("not-owner"));
  await start();
  const seen = await a.get();
  await a.cast(0);
  await assert.rejects(a.end(), only("too-few"));
  await b.cast(1);
  await meet();
  await assert.rejects(a.cast(1, seen), only("changed"));
  await a.device.close();
  const again = await open("ann", a.device);
  const counted = await again.get();
  assert.deepEqual(counted.poll!.ballots.map(v => [v.voter, v.options]), [["ann", [seen.options[0]!.id]], ["bob", [seen.options[1]!.id]]]);
  assert.deepEqual(counted.poll!.missing, []);
  await again.end();
  assert.equal((await again.get()).state, "counting");
  await meet(again, b);
  await world.run(world.now + 120_000);
  assert.equal((await b.get()).state, "tie");
  await assert.rejects(again.end(0), only("tied"));
  await b.end(1);
  await meet(again, b);
  const done = await again.get();
  assert.equal(done.state, "decided");
  assert.equal(done.outcome!.by.person, "bob");
  assert.equal(done.reason, "Faster");
  assert.equal(done.again, "2027-12-31");
  await again.call(objectToDecision, { decision, wording: done.wording, review: done.revision, words: "B is expensive" }, { expect: done.revision });
  await meet(again, b);
  assert.equal((await b.get()).poll!.objections[0]!.person, "ann");
});

test("a current own entry and seen wording matter, not concurrent votes by others; withdrawal, correction, asking anew and offline re-vote", { tags: ["decision.withdraw","decision.wording","decision.reminders","decision.voters"] }, async () => {
  const { a, b, decision, meet, start } = await desk();
  await start();
  const before = await b.get();
  await a.cast(0);
  await meet();
  await b.cast(0, before);
  const cast = await b.get();
  await b.call(withdraw, { decision, wording: cast.wording }, { expect: cast.revision });
  assert.deepEqual((await b.get()).poll!.missing, ["bob"]);
  await a.call(correctWording, { decision, wording: before.wording, question: "Which printer?" });
  await b.cast(1);
  await meet();
  const corrected = await a.get();
  assert.equal(corrected.poll!.ballots.length, 2);
  await assert.rejects(b.cast(1, cast), only("reworded"));
  await a.call(reword, { decision, wording: corrected.wording, question: "Which one is nearer?" });
  await b.cast(0);
  await meet();
  const changed = await b.get();
  assert.equal(changed.poll!.ballots.length, 0);
  assert.deepEqual(changed.poll!.revote, ["ann", "bob"]);
  assert.equal(changed.poll!.reminder, "revote");
  await b.cast(1);
  assert.deepEqual((await b.get()).poll!.revote, ["ann"]);
});

test("voters, owners and agents do not inherit each other's rights, including in the undo rule", { tags: ["decision.rights"] }, async () => {
  const { a, b, decision, world, start } = await desk({ voters: ["ann"] });
  await start();
  await assert.rejects(b.cast(0), only("not-a-voter"));
  await assert.rejects(b.call(updateDecision, { decision, set: { question: "No" } }), only("not-owner"));
  await assert.rejects(b.call(archiveDecision, { decisions: [decision] }), only("not-owner"));
  const by = { person: "ann", agent: { id: "alphaino" } }, may = asks(a.me, decision, world.now);
  const agent = a.orbit.as(by, "agent"), shown = await a.get();
  for (const field of ["ballots", "outcome", "same", "objections"] as const) assert.equal(may(by, field), false, field);
  await assert.rejects(world.finish(agent.call(vote, { decision, wording: shown.wording, options: [shown.options[0]!.id] }, { expect: shown.revision })), only("person-only"));
  await assert.rejects(world.finish(agent.call(conclude, { decision, wording: shown.wording, review: shown.revision })), only("person-only"));
  await assert.rejects(world.finish(agent.call(updateDecision, { decision, closes: "2028-01-01" }, { expect: shown.revision })), only("decided|not-voting"));
});

test("maintainers may archive another person's decision under their own name but may not replace a ballot", { tags: ["access.admin-work"] }, async () => {
  const { a, b, decision, start, meet, world } = await desk({ voters: ["ann"] });
  await start();
  await a.cast(0);
  await meet();
  b.orbit.setRole("maintainer");
  assert.equal(asks(b.me, decision, world.now)({ person: "bob", maintains: true }, "ballots", {}), false);
  await b.call(archiveDecision, { decisions: [decision] });
  assert.equal(b.me.get(decisions, decision)!.$.last.by?.person, "bob");
  assert.ok(b.me.get(decisions, decision)!.ballots.ann?.length);
});

test("undo cannot substitute another voter or let a maintainer decide for the tie-breaker", { tags: ["decision.rights","decision.tie-breaker"] }, async () => {
  const { a, b, start, meet, decision, world } = await desk({ tieBreaker: "bob" }, [roster]);
  await start();
  await a.cast(0);
  await b.cast(1);
  await meet();
  const before = a.me.get(decisions, decision)!;
  const rule = asks(a.me, decision, world.now), may = (person: string, field: "ballots" | "objections" | "outcome", value: unknown, maintains = false) => rule({ person, maintains }, field, value);
  assert.equal(may("ann", "ballots", { ann: before.ballots.ann }), false);
  assert.equal(may("bob", "ballots", { ann: before.ballots.ann }), false);
  assert.equal(may("bob", "objections", { ann: { words: "No", answer: "a" } }), false);
  const answer = { tie: true, options: [before.options[0]!.id], wording: (await a.get()).wording };
  assert.equal(may("bob", "outcome", answer), true);
  assert.equal(may("ann", "outcome", answer), false);
  assert.equal(may("carol", "outcome", answer, true), false);
  assert.equal(may("bob", "outcome", { ...answer, tie: false }), false);
  assert.equal(may("unknown", "objections", {}), false);
});

test("several choices and own words count once per voter; the owner settles an open answer and can reopen it", { tags: ["decision.own-answer","decision.outcome"] }, async () => {
  const { a, b, decision, world, meet, start } = await desk({ several: true, own: true });
  await start();
  const seen = await a.get();
  await a.call(vote, { decision, wording: seen.wording, options: seen.options.map(o => o.id) }, { expect: seen.revision });
  await b.call(vote, { decision, wording: seen.wording, options: [], words: "Third place" }, { expect: (await b.get()).revision });
  const stale = await a.get();
  await meet();
  await assert.rejects(a.end(undefined, stale), only("changed"));
  await a.end();
  await world.run(world.now + 120_000);
  const ended = await a.get();
  assert.equal(ended.poll!.ballots.length, 2);
  assert.equal(ended.state, "unanswered");
  await a.end(0);
  assert.equal((await a.get()).state, "decided");
  await a.call(reopenDecision, { decision, closes: "2027-12-31" });
  assert.equal((await a.get()).state, "open");
});

test("a timely ballot arriving after a tie was broken changes the answer on both devices, not the stored reason", { tags: ["decision.tie","decision.counted"] }, async () => {
  const { a, b, world, meet, start, open } = await desk({ voters: [], closes: "2026-12-30T00:00:00.000Z" });
  await start();
  const c = await open("cy");
  await meet(a, c);
  await a.cast(0);
  await b.cast(1);
  await c.cast(1);
  await meet();
  const events: string[] = [];
  a.me.on(turned, x => { events.push(x.state); });
  a.device.wake();
  a.device.wake();
  await world.run(Date.parse("2026-12-30T00:02:00.000Z") + 20);
  assert.deepEqual(events, ["counting", "tie"]);
  await a.end(0);
  await meet(a, c);
  const result = await a.get();
  assert.equal(result.outcome!.options[0], result.options[1]!.id);
  assert.equal(result.outcome!.by.person, null);
  assert.deepEqual(result.earlier!.words, ["A"]);
  assert.equal((await c.get()).outcome!.options[0], result.options[1]!.id);
});

test("a late offline change cannot replace the last ballot in time and the voter can see both", { tags: ["decision.counted"] }, async () => {
  const { a, b, world, start, meet } = await desk();
  await start();
  await b.cast(0);
  await meet();
  await a.end();
  await b.cast(1);
  await world.run(world.now + 120_000);
  await meet();
  const result = await b.get(), ballot = result.poll!.ballots[0]!;
  assert.deepEqual(ballot.options, [result.options[0]!.id]);
  assert.deepEqual(ballot.late?.options, [result.options[1]!.id]);
  assert.deepEqual(result.outcome!.options, ballot.options);
});

test("an extension seen by an offline voter still counts after enough earlier ballots arrive", { tags: ["decision.more-time","decision.counted"] }, async () => {
  const { a, b, world, start, meet } = await desk({ closes: "2026-12-30T00:00:00.000Z" });
  await start();
  await a.cast(0);
  await world.run(Date.parse("2026-12-30T00:03:00.000Z"));
  await b.cast(1);
  await meet();
  const merged = await a.get();
  assert.equal(merged.poll!.extensions, 1);
  assert.equal(merged.poll!.ballots.length, 2);
  assert.equal(merged.state, "open");
  await a.end();
  await world.run(world.now + 120_000);
  assert.equal((await a.get()).state, "tie");
});

test("two devices for one voter agree on one standing cast; after seeing it the voter can change it", { tags: ["decision.vote","decision.conflict"] }, async () => {
  const { a, start, meet, open } = await desk();
  await start();
  const other = await open("ann");
  await meet(a, other);
  await a.cast(0);
  await other.cast(1);
  await meet(a, other);
  const merged = await a.get(), ballot = merged.poll!.ballots[0]!;
  assert.deepEqual(merged.poll!.ballots.map(x => x.voter), ["ann"]);
  assert.deepEqual((await other.get()).poll!.ballots, [ballot]);
  assert.ok(ballot.at);
  const alternate = merged.options.findIndex(o => o.id !== ballot.options[0]);
  await other.cast(alternate);
  await meet(a, other);
  assert.deepEqual((await a.get()).poll!.ballots[0]!.options, [merged.options[alternate]!.id]);
});

test("while the question or an option has two versions nobody votes, corrects, ends or decides; only the owner chooses, one version at a time, and the ballots given before still count", { tags: ["decision.conflict", "decision.wording", "decision.rights"] }, async () => {
  const { a, b, decision, meet, open, start, world } = await desk();
  const other = await open("ann");
  const all = async () => { for (let turn = 0; turn < 2; turn++) { await meet(a, other); await meet(a, b); } };
  const row = (at: typeof a) => at.me.get(decisions, decision)!;
  const clashes = (at: typeof a) => row(at).$.open.flatMap(one => one.is === "other-value" ? [one] : []);
  await start();
  await all();
  await b.cast(1);
  await all();
  const before = await a.get(), first = before.options[0]!.id, ballots = JSON.stringify(row(a).ballots);
  const correct = (at: typeof a, question: string, words: string) =>
    at.call(correctWording, { decision, wording: before.wording, question, options: [{ id: first, words }] }, { expect: before.revision });
  await correct(a, "Which press prints it?", "A, by the harbour");
  await correct(other, "Which press binds it?", "A, by the station");
  await all();

  for (const at of [a, b, other]) {
    assert.deepEqual(clashes(at).map(one => one.field).toSorted(), ["options/" + first, "question"]);
    assert.equal((await at.get()).state, "incomplete");
  }
  const refused = async () => {
    const mine = await a.get(), theirs = await b.get();
    await assert.rejects(b.cast(0, theirs), only("competing"));
    await assert.rejects(b.call(withdraw, { decision, wording: theirs.wording }, { expect: theirs.revision }), only("competing"));
    await assert.rejects(a.call(correctWording, { decision, wording: mine.wording, question: "A third one?" }, { expect: mine.revision }), only("competing"));
    await assert.rejects(a.end(undefined, mine), only("competing"));
    await assert.rejects(a.end(0, mine), only("competing"));
    assert.equal(JSON.stringify(row(a).ballots), ballots);
    assert.equal(row(a).outcome ?? null, null);
  };
  await refused();

  const choose = (at: typeof a, field: string, take: string, expect = row(at).$.revision) => {
    const [name, member] = field.split("/");
    return at.call(resolveConflict, { of: decisions.id, key: decision, field: name!, ...member && { member }, take }, { expect });
  };
  const question = clashes(a).find(one => one.field === "question")!, mine = a.me.wrote(decisions, decision, "question")!.act, reviewed = row(other).$.revision;
  await assert.rejects(choose(b, "question", question.wrote.act), only("not-owner"));
  await choose(a, "question", question.wrote.act);
  assert.equal(row(a).question, question.value);
  await all();
  assert.deepEqual(clashes(b).map(one => one.field), ["options/" + first], "one choice settles one field");
  await refused();
  await assert.rejects(choose(other, "question", mine, reviewed), only("changed"), "the other device chooses again only after seeing the choice made here");
  assert.equal(row(other).question, question.value);
  const kept = row(a).options.find(one => one.id === first)!.words;
  await choose(a, "options/" + first, "shown");
  await all();
  await world.run();

  for (const at of [a, b, other]) {
    const now = await at.get();
    assert.deepEqual([row(at).$.open, now.state, now.question, now.options.find(one => one.id === first)!.words], [[], "open", question.value, kept]);
    assert.deepEqual([now.poll!.ballots.map(one => [one.voter, one.labels]), now.poll!.excluded, now.poll!.revote], [[["bob", ["B"]]], [], []]);
  }
  await b.cast(0);
  await all();
  assert.deepEqual((await a.get()).poll!.ballots.map(one => [one.voter, one.labels]), [["bob", [kept]]]);
});

test("a plurality short of a requested strict majority waits for the owner", { tags: ["decision.voters"] }, async () => {
  const { a, b, decision, world, start, meet, open } = await desk({ voters: [], options: ["A", "B", "C"].map(words => ({ words })) });
  await a.call(updateDecision, { decision, rules: { majority: true } });
  await start();
  const c = await open("cy"), d = await open("di");
  await meet(a, c);
  await meet(a, d);
  await a.cast(0);
  await b.cast(0);
  await c.cast(1);
  await d.cast(2);
  await meet();
  await meet(a, c);
  await meet(a, d);
  await a.end();
  await world.run(world.now + 120_000);
  assert.equal((await a.get()).state, "unanswered");
  await a.end(1);
  assert.equal((await a.get()).state, "decided");
});

test("carrying out an answer binds the shown decision revision; failed task updates roll back the entire act", { tags: ["decision.apply"] }, async () => {
  const { a, decision, world, start } = await desk();
  await start();
  await a.cast(0);
  await a.end();
  await world.run(world.now + 120_000);
  const shown = await a.get();
  const task = (await a.call(createTask, { title: "Buy paper", related: [decision] })).out.tasks[0]!;
  const other = (await a.call(createTask, { title: "Unrelated" })).out.tasks[0]!;
  const dropped = (await a.call(createTask, { title: "Ask press B", prerequisites: [decision] })).out.tasks[0]!;
  const expected = { decision, review: shown.revision, checks: [task, dropped].map(key => taskRead(a.me.get(tasks, key)!)), start: [task], cancel: [dropped], assign: [{ task, add: [{ to: "person" as const, person: "bob" }] }], create: ["Order samples"] };
  await assert.rejects(a.call(applyDecision, { ...expected, review: a.me.get(tasks, other)!.$.revision }), only("changed"));
  await assert.rejects(a.call(applyDecision, { ...expected, cancel: [other] }, { dry: true }), only("unrelated"));
  await assert.rejects(a.call(applyDecision, { ...expected, create: ["Order samples", "  "] }, { dry: true }), only("untitled"));
  assert.equal([...a.me.all(tasks)].length, 3);
  assert.equal(a.me.get(tasks, task)!.status, "todo");
  const plan = (await a.call(applyDecision, expected, { dry: true })).plan!;
  assert.equal(a.me.get(tasks, task)!.status, "todo");
  assert.equal((await a.get()).state, "decided");
  await a.call(applyDecision, expected, { plan: plan.seal });
  assert.equal((await a.get()).state, "applied");
  assert.equal(a.me.get(tasks, task)!.status, "in-progress");
  assert.deepEqual(a.me.get(tasks, task)!.assignees, [{ to: "person", person: "bob" }]);
  assert.equal(a.me.get(tasks, dropped)!.status, "canceled");
  assert.equal([...a.me.all(tasks)].find(t => t.title === "Order samples")?.related[0], decision);
  const again = await a.get();
  await assert.rejects(a.call(applyDecision, { ...expected, review: again.revision }, { dry: true }), only("decided"));
});

test("the owner can record a reason and day after an automatic result but cannot substitute another answer", { tags: ["decision.outcome"] }, async () => {
  const { a, world, start } = await desk({ closes: "2026-12-30T00:00:00.000Z" });
  await start();
  await a.cast(0);
  await world.run(Date.parse("2026-12-30T00:02:00.000Z"));
  await assert.rejects(a.end(1), only("decided"));
  await a.end(0);
  const done = await a.get();
  assert.equal(done.reason, "Faster");
  assert.equal(done.again, "2027-12-31");
  assert.equal(done.earlier, null);
});

test("starting from the draft applies only the rules and wording the owner saw", { tags: ["decision.start-end","decision.voters"] }, async () => {
  const { a, decision } = await desk({}, [roster]);
  const initial = await a.get();
  await a.call(updateDecision, { decision, set: { question: "Different press?" } });
  await assert.rejects(a.call(startVote, { decision, review: initial.revision }), only("changed"));
  const seen = await a.get();
  await a.call(startVote, { decision, review: seen.revision, rules: { voters: ["bob"], quorum: 1, several: true, own: true, tieBreaker: "bob" } });
  const info = (await a.get()).poll!;
  assert.equal(info.canVote, false);
  assert.equal(info.tieBreaker, "bob");
  assert.equal(info.several, true);
  assert.deepEqual(info.missing, ["bob"]);
});

test("quick choices during a save keep the last change, and do not replay it over a different vote from sync", { tags: ["decision.vote","decision.conflict"] }, async () => {
  const { a, start, open, meet, decision } = await desk();
  await start();
  const remote = await open("ann");
  await meet(a, remote);
  let confirm = Promise.withResolvers<void>();
  const cast = ballotWriter(a.me, async (step, event) => {
    await confirm.promise;
    return a.call(step.by, step.input, { ...step.expect && { expect: step.expect }, press: event as ReturnType<typeof a.orbit.press> });
  });
  const row = () => a.me.get(decisions, decision)!;
  const pick = (n: number) => cast(row(), { options: [row().options[n]!.id], words: "" }, a.orbit.press());
  const first = pick(1);
  await pick(0);
  await pick(1);
  confirm.resolve();
  await first;
  assert.equal(row().ballots.ann!.length, 1);
  confirm = Promise.withResolvers<void>();
  const second = pick(0);
  await pick(1);
  confirm.resolve();
  await second;
  assert.equal(row().ballots.ann!.length, 3);
  assert.equal(row().ballots.ann!.at(-1)!.options[0], row().options[1]!.id);
  await meet(a, remote);
  confirm = Promise.withResolvers<void>();
  const third = pick(0);
  await pick(1);
  await remote.cast(0);
  await meet(a, remote);
  confirm.resolve();
  await assert.rejects(third, only("changed"));
  assert.equal(row().ballots.ann!.at(-1)!.options[0], row().options[0]!.id);
});

test("the team dialog names the phase, shows automatic outcomes and reserves management for the owner", { tags: ["decision.details","decision.state"] }, async () => {
  const { a, b, decision, world, start } = await desk({ closes: "2026-12-30T00:00:00.000Z" });
  const watch = async (member: typeof a) => {
    let page: ItemCode | undefined;
    member.me.items(items, all => { page = all.find(item => item.id === "decision.item")?.code; });
    await world.run();
    const frames: ItemNow[] = [];
    page!.watch(decision, member.me, frame => frames.push(frame));
    await world.run();
    return () => {
      const shown = frames.at(-1)!;
      assert.ok(shown.fate === "here");
      return shown;
    };
  };
  const owner = await watch(a), voter = await watch(b);
  assert.equal(owner().state.words.en, "Draft");
  assert.equal(voter().steps.length, 0);
  assert.ok(voter().mayNot.includes("question"));
  await start();
  assert.equal(voter().state.words.en, "Voting");
  assert.ok(owner().mayNot.includes("question"));
  await a.cast(0);
  await world.run(Date.parse("2026-12-30T00:00:00.000Z") + 30);
  assert.equal(owner().state.words.en, "Counting");
  await world.run(world.now + 120_000);
  assert.equal(owner().state.words.en, "Decided");
  assert.deepEqual([owner().values["voted"], owner().values["closed"], owner().lines], [1, "2026-12-30", []]);
  const { by, input, expect } = owner().steps.find(step => step.id === "reopen")!.act({ words: "", along: [] });
  await a.call(by, input, { expect });
  await world.run();
  assert.equal(owner().state.words.en, "Voting");
  assert.equal(owner().values["closes"], "2027-01-02");
  assert.ok(!owner().mayNot.includes("closes"));
});

test("quorum extends three times with a counting interval, then the owner is asked", { tags: ["decision.more-time","decision.counted"] }, async () => {
  const { a, world, start } = await desk({ closes: "2026-12-30T00:00:00.000Z", quorum: 2 });
  await start();
  await a.cast(1);
  await world.run(Date.parse("2026-12-30T00:02:00.000Z"));
  assert.equal((await a.get()).poll!.extensions, 1);
  await world.run(Date.parse("2027-01-08T00:02:00.000Z"));
  const ended = await a.get();
  assert.equal(ended.poll!.extensions, 3);
  assert.equal(ended.poll!.reminder, "decide");
});

test("concurrent wording corrections on two or three devices keep ballots on wordings that still stand, while reword still asks anew", { tags: ["decision.wording", "decision.vote"] }, async () => {
  const { a: a1, b, decision, meet, open, start, ask } = await desk({
    question: "Papar?", options: [{ words: "Apha" }, { words: "Beta" }, { words: "Gama" }], voters: ["ann", "bob", "carol"],
  });
  const a2 = await open("ann"), a3 = await open("ann"), c = await open("carol");
  const sync = async (peers: readonly (typeof a1)[]) => {
    for (let i = 0; i < 2; i++) for (const p of peers) if (p !== peers[0]) await meet(peers[0]!, p);
  };
  await start();
  await sync([a1, a2, a3, b, c]);

  const sB = await b.get();
  await b.cast(0, sB);
  const s1 = await a1.get(), s2 = await a2.get(), s3 = await a3.get();
  await a1.call(correctWording, { decision, wording: s1.wording, question: "Paper?" }, { expect: s1.revision });
  await a1.cast(0);
  await a2.call(correctWording, { decision, wording: s2.wording, options: [{ id: s2.options[0]!.id, words: "Alpha" }] }, { expect: s2.revision });
  await a3.call(correctWording, { decision, wording: s3.wording, options: [{ id: s3.options[2]!.id, words: "Gamma" }] }, { expect: s3.revision });

  await sync([a1, a2, c]);
  const mid = await c.get();
  assert.equal(mid.question, "Paper?");
  assert.deepEqual(mid.options.map(o => o.words), ["Alpha", "Beta", "Gama"]);
  await c.cast(1, mid);

  await sync([a1, a2, a3, b, c]);
  const joined = await a1.get();
  assert.equal(joined.question, "Paper?");
  assert.deepEqual(joined.options.map(o => o.words), ["Alpha", "Beta", "Gamma"]);
  assert.equal(joined.poll!.ballots.length, 3);
  assert.deepEqual(joined.poll!.excluded, []);
  assert.deepEqual(joined.poll!.revote, []);

  await a1.call(correctWording, { decision, wording: joined.wording, options: [{ id: joined.options[1]!.id, words: "Beta!" }] }, { expect: joined.revision });
  const afterThird = await a1.get();
  assert.equal(afterThird.poll!.ballots.length, 3);
  assert.deepEqual(afterThird.poll!.excluded, []);

  const second = await ask({ question: "Papar?", options: [{ words: "Apha" }, { words: "Beta" }], voters: ["ann", "bob"] });
  await a1.call(startVote, { decision: second });
  await sync([a1, a2, b]);
  const b2 = await b.get(second);
  await b.cast(0, b2);
  const d1 = await a1.get(second), d2 = await a2.get(second);
  await a1.call(correctWording, { decision: second, wording: d1.wording, options: [{ id: d1.options[0]!.id, words: "Alpha" }] }, { expect: d1.revision });
  await a2.call(reword, { decision: second, wording: d2.wording, question: "Stone?" }, { expect: d2.revision });
  await sync([a1, a2, b]);
  const reworded = await a1.get(second);
  assert.equal(reworded.poll!.ballots.length, 0);
  assert.deepEqual(reworded.poll!.revote, ["bob"]);
});
