import { test } from "node:test";
import assert from "node:assert/strict";
import type { PersonState, ReviewCheckOutput, ReviewState } from "../../../src/contracts/review.ts";
import type { Seen } from "../../../src/contracts/detail.ts";
import type { AnyOperation } from "../../../src/kernel/index.ts";
import { comparedWith } from "../../../src/modules/review/diff.ts";
import { onlyProperties } from "../../../src/modules/review/properties.ts";
import { offeredOf } from "../../../src/modules/review/steps.ts";
import { answersOf, talkOf } from "../../../src/modules/review/parts.ts";
import { peopleOf, toldOf, type Looker } from "../../../src/modules/review/told.ts";
import { fill } from "../../../src/ui/words.ts";

const names: Record<string, string> = { alice: "Alice", bob: "Bob", carol: "Carol", wang: "王小明" };
const both = (name: string) => ({ zh: name, en: name });
const looker = (me: string, solo = false): Looker => ({ me, solo, today: "2026-12-29", nameOf: person => both(names[person] ?? person), agentOf: (person, agent) => agent !== "alphaino" ? both("Agent") : person === me ? both("AlphainO") : { zh: `${names[person]}的 AlphainO`, en: `${names[person]}’s AlphainO` } });
const people = (all: Record<string, PersonState>) => Object.entries(all).map(([person, is]) => ({ person, is, at: null, reason: "", version: null }));
type Stands = Parameters<typeof toldOf>[0] & { readonly review: "review:x"; readonly can: ReviewCheckOutput["can"]; readonly enough: "one" | "every"; readonly currentVersion: string };
const stands = (state: ReviewState, all: Record<string, PersonState>, turn: readonly string[], more: Partial<Stands> = {}): Stands => ({
  state, people: people(all), turn, askedBy: { person: "alice", agent: null }, due: null, approvedVersion: "v1", reason: "", review: "review:x", can: [], enough: "one", currentVersion: "v2", ...more,
});
const says = (now: Stands, by: Looker, more?: { readonly reason: boolean }) => { const told = toldOf(now, by, more); return told && fill([told.words.zh, told.words.en], told.with).map(one => one.trim()); };

test("the same review says something else to whoever is asked, to whoever asked and to somebody else", { tags: ["review.line"] }, () => {
  const waiting = stands("waiting", { bob: "waiting", carol: "waiting" }, ["bob", "carol"], { due: "2026-12-30" });
  assert.deepEqual(says(waiting, looker("bob")), ["Alice 请你审阅，明天截止。", "Alice asks you to review this by tomorrow."]);
  assert.deepEqual(says(waiting, looker("alice")), ["等待 Bob、Carol 审阅，明天截止。", "Waiting for Bob and Carol to review this by tomorrow."]);
  assert.match(says({ ...waiting, due: "2026-12-28" }, looker("bob"))![1]!, /by Mon 28 Dec/, "a day that has passed keeps its date");
  const partly = stands("waiting", { bob: "approved", carol: "waiting" }, ["carol"], { enough: "every" });
  assert.deepEqual(says(partly, looker("wang")), ["等待 Carol 审阅，已由 Bob 通过。", "Waiting for Carol, approved by Bob."]);
  assert.deepEqual(says(partly, looker("bob")), ["等待 Carol 审阅，已由你通过。", "Waiting for Carol, approved by you."]);
});

test("a request for changes names who asked for it, whose turn it is and why, and of several people no single reason", { tags: ["review.line"] }, () => {
  const back = stands("sent-back", { bob: "waiting", carol: "sent-back" }, ["alice"], { reason: "The fees are {wrong}" });
  assert.deepEqual(says(back, looker("alice")), ["Carol 要求修改，等你处理：The fees are {wrong}", "Changes requested by Carol, waiting for you: The fees are {wrong}"]);
  assert.deepEqual(says(back, looker("carol")), ["你要求修改，等 Alice 处理：The fees are {wrong}", "Changes requested by you, waiting for Alice: The fees are {wrong}"]);
  assert.deepEqual(says(back, looker("alice"), { reason: false }), ["Carol 要求修改，等你处理。", "Changes requested by Carol, waiting for you."]);
  assert.deepEqual(says(stands("sent-back", { bob: "sent-back", carol: "sent-back" }, ["alice"], { reason: "Why" }), looker("alice")), ["Bob、Carol 要求修改，等你处理。", "Changes requested by Bob and Carol, waiting for you."]);
});

test("a revision, an approval that lapsed, one of an old Orbit and a review that nobody is left for each have their own words", { tags: ["review.line"] }, () => {
  assert.deepEqual(says(stands("revised", { bob: "waiting" }, ["bob"], { askedBy: { person: "alice", agent: "alphaino" } }), looker("bob")), ["Alice的 AlphainO 已修改，请你再看一次。", "Alice’s AlphainO has revised this and asks you to look again."]);
  assert.deepEqual(says(stands("changed", { bob: "changed" }, ["bob"]), looker("bob")), ["你通过之后，笔记有修改。", "Approved by you, changed since."]);
  assert.deepEqual(says(stands("changed", { wang: "changed" }, ["wang"]), looker("alice")), ["王小明通过之后，笔记有修改。", "Approved by 王小明, changed since."]);
  assert.deepEqual(says(stands("approved", { bob: "approved", carol: "waiting" }, []), looker("alice")), ["Bob 已通过。", "Approved by Bob."]);
  assert.deepEqual(says(stands("approved", { bob: "approved" }, [], { approvedVersion: null }), looker("alice")), ["Bob 在旧版 Orbit 中通过，没有记下是哪一版。", "Approved by Bob in an older Orbit, which didn’t note the version."]);
  assert.deepEqual(says(stands("waiting", { bob: "left" }, ["alice"]), looker("alice")), ["没有人可以审阅了，请另请一位。", "Nobody is left to review this. Ask somebody else."]);
  assert.deepEqual(says(stands("waiting", { bob: "left" }, ["alice"]), looker("carol")), ["没有人可以审阅了，等 Alice 另请一位。", "Nobody is left to review this until Alice asks somebody else."]);
  assert.equal(toldOf(stands("withdrawn", { bob: "waiting" }, []), looker("bob")), null);
});

test("alone the sentence speaks of you and your agent, never of anybody else", { tags: ["review.line"] }, () => {
  const me = looker("wang", true), agent = { person: "wang", agent: "alphaino" };
  const all = [
    [stands("waiting", {}, [], { askedBy: agent }), "AlphainO 请你审阅。", "AlphainO asks you to review this."], [stands("waiting", {}, [], { askedBy: { person: "wang", agent: "unknown" } }), "你的 Agent 请你审阅。", "Your agent asks you to review this."], [stands("waiting", {}, [], { askedBy: null }), "等你审阅。", "Waiting for your review."],
    [stands("revised", {}, [], { askedBy: agent }), "AlphainO 已修改，请你再看一次。", "AlphainO has revised this and asks you to look again."], [stands("revised", {}, [], { askedBy: null }), "已修改，等你再看一次。", "Revised, waiting for you to look again."],
    [stands("sent-back", {}, [], { reason: "Too long" }), "你要求修改：Too long", "Changes requested by you: Too long"], [stands("approved", {}, []), "你已通过。", "Approved by you."], [stands("changed", {}, []), "你通过之后，笔记有修改。", "Approved by you, changed since."],
  ] as const;
  for (const [now, zh, en] of all) assert.deepEqual(says(now, me), [zh, en]);
});

test("twelve people become two names and a number", { tags: ["review.line"] }, () => {
  const all = Array.from({ length: 12 }, (_, n) => `p${n}`);
  assert.deepEqual(peopleOf([...all, "bob"], looker("bob")), { zh: "你、p0 等 13 人", en: "you, p0 and 11 others" });
  assert.deepEqual(peopleOf(["bob", "carol", "wang"], looker("alice")).en, "Bob, Carol and 王小明");
});

test("a step stands there only when he may take it, the one that everybody waits for first, and approving says what it settles", { tags: ["review.line", "review.people-decide"] }, () => {
  const item = { key: "review:x", title: "Plan", revision: "r" } as unknown as Seen, offered = (now: Stands, by: Looker, may: (by: AnyOperation) => boolean = () => true) => { const { steps, next } = offeredOf(now, item, by, may); return [steps.map(one => one.id), next]; };
  const asked = stands("waiting", { bob: "waiting" }, ["bob"], { can: ["submit", "approve", "send-back", "give-back"] });
  assert.deepEqual(offered(asked, looker("bob")), [["approve", "send-back", "give-back"], "approve"]);
  assert.deepEqual(offered(asked, looker("bob"), by => by.id !== "review.give-back"), [["approve", "send-back"], "approve"], "no button for what this Orbit can't do or refuses");
  assert.deepEqual(offered(stands("waiting", { bob: "waiting" }, ["bob"], { can: ["submit", "update", "withdraw"] }), looker("alice")), [["update", "withdraw"], undefined]);
  const mine = stands("sent-back", { bob: "sent-back" }, ["alice"], { can: ["revise", "withdraw"] });
  assert.deepEqual(offered(mine, looker("alice")), [["revise", "withdraw"], "revise"]);
  assert.deepEqual(offeredOf({ ...mine, can: ["revise", "approve", "send-back", "withdraw"] }, item, looker("alice"), () => true).steps.map(one => one.rare ?? false), [false, false, true, true], "two in the open at most, and taking the review back is never one of them");
  const block = stands("sent-back", { bob: "sent-back", carol: "waiting" }, ["alice"], { can: ["approve", "send-back"] }), settles = (by: string, now = block) => offeredOf(now, item, looker(by), () => true).steps.find(one => one.id === "approve")!.says;
  const needed = (hasRemarks: boolean) => offeredOf({ ...block, hasRemarks }, item, looker("carol"), () => true).steps.find(one => one.id === "send-back")!.words?.needed;
  assert.equal(needed(false), true);
  assert.ok(!needed(true));
  assert.match(JSON.stringify(settles("carol")), /settled.*Bob/);
  assert.equal(settles("bob"), undefined, "his own request falls with his approval, which needs no word");
  assert.equal(settles("carol", { ...block, enough: "every" }), undefined, "there it settles nothing");
  assert.equal(offeredOf(stands("changed", { bob: "changed" }, ["bob"], { can: ["approve"] }), item, looker("bob"), () => true).steps[0]!.name.en, "Approve again");
});

test("he compares with the version he answered last, else with the approved one, and properties alone are named", { tags: ["review.what-changed"] }, () => {
  assert.equal(comparedWith({ answered: "v1", approvedVersion: "v2", currentVersion: "v3" }), "v1");
  assert.equal(comparedWith({ answered: null, approvedVersion: "v2", currentVersion: "v3" }), "v2");
  assert.equal(comparedWith({ answered: "v3", approvedVersion: "v2", currentVersion: "v3" }), null, "nothing has changed for him");
  assert.equal(comparedWith({ answered: null, approvedVersion: null, currentVersion: "v3" }), null);
  const note = (front: string, body = "Text\n") => `---\n${front}\n---\n${body}`;
  assert.deepEqual(onlyProperties(note("Status: Draft\nTags: [a]\nOwner: x"), note("Status: Final\nTags: [a]\nDue: 2027-01-08")), ["Status", "Owner", "Due"]);
  assert.deepEqual(onlyProperties("Text\n", note("Status: Draft")), ["Status"]);
  assert.equal(onlyProperties(note("Status: Draft"), note("Status: Final", "Other\n")), null);
  assert.deepEqual(onlyProperties(note("Tags:\n- a\n- b\nNote: |\n  one\n  two\n\"A: B\": 1"), note("Tags:\n- a\nNote: |\n  one\n  three\n\"A: B\": 1")), ["Tags", "Note"], "with all the lines that belong to them");
  assert.equal(onlyProperties(note("Status: Draft\nno property at all"), note("Status: Final")), null, "what can't be read is compared as text");
});

test("a folded line says by itself what is in it", { tags: ["review.what-changed", "review.flow"] }, () => {
  assert.deepEqual(answersOf({ people: people({ bob: "approved", carol: "waiting", wang: "waiting" }), enough: "every" }), { zh: "1 人已通过，2 人还没有答复，每个人都要通过", en: "1 approved, 2 still to answer, everybody has to approve" });
  assert.equal(answersOf({ people: people({ bob: "sent-back" }), enough: "every" }).en, "1 requested changes", "one person alone needs no rule");
  assert.deepEqual([talkOf([{ resolved: false }, { resolved: true }]), talkOf([{ resolved: true }, { resolved: true }])], [{ zh: "1 段讨论未解决，1 段已解决", en: "1 open thread, 1 resolved" }, { zh: "2 段讨论已解决", en: "2 resolved threads" }]);
});
