import assert from "node:assert/strict";
import { test } from "node:test";
import { createDecision, decisions, startVote, updateDecision } from "../../../src/contracts/decision.ts";
import { members, type Member, type Members } from "../../../src/contracts/identity.ts";
import { contract, give, implement } from "../../../src/kernel/index.ts";
import { only } from "../task/fixture.ts";
import { desk } from "./fixture.ts";

const ann: Member = { key: "ann", name: "Ann", also: [], ids: ["ann"], hue: 0, me: false, left: false, stands: "confirmed" };
const bob: Member = { key: "bob", name: "Bobby", also: ["B"], ids: ["bob", "earlier"], hue: 0, me: false, left: false, stands: "confirmed" };
const carl: Member = { key: "carl", name: "Carl", also: [], ids: ["carl"], hue: 0, me: false, left: false, stands: "confirmed" };

test("an explicit tie-breaker must be a confirmed member who is still here, in create, update and start", { tags: ["decision.tie-breaker"] }, async t => {
  let roster: Member[] = [ann, bob, carl];
  const directory: Members = {
    list: () => roster, of: id => roster.find(person => person.ids.includes(id)) ?? null,
    groups: () => [], folder: () => null,
  };
  const of = contract({ id: "identity", points: [members], gives: [give(members, { id: "identity.members", feature: "identity.members", data: {} })] });
  const { a, b, ask } = await desk({}, [{ of, load: async () => ({ default: implement(of, () => ({ gives: { "identity.members": directory } })) }) }]);
  t.after(async () => { await a.device.close(); await b.device.close(); });
  const question = "Which press?", options = [{ words: "A" }, { words: "B" }];
  const made = await ask({ tieBreaker: "bob" });
  assert.equal(a.me.get(decisions, made)!.tieBreaker, "bob");
  await a.call(updateDecision, { decision: made, rules: { tieBreaker: "carl" } });
  assert.equal(a.me.get(decisions, made)!.tieBreaker, "carl");
  await a.call(updateDecision, { decision: made, rules: { tieBreaker: null } });
  assert.equal(a.me.get(decisions, made)!.tieBreaker, null);
  const opened = await ask({ tieBreaker: "ann" });
  await a.call(updateDecision, { decision: opened, rules: { tieBreaker: "bob" } });
  await a.call(startVote, { decision: opened, rules: { tieBreaker: "carl" } });
  assert.equal((await a.get(opened)).poll!.tieBreaker, "carl");
  for (const [why, next, bad] of [
    ["departed", [ann, { ...bob, left: true }, carl], "bob"],
    ["unconfirmed", [ann, bob, { ...carl, stands: "says-so" as const }], "carl"],
    ["unknown", [ann, bob, carl], "ghost"],
  ] as const) {
    roster = [...next];
    const draft = await ask();
    await assert.rejects(a.call(createDecision, { question, options, tieBreaker: bad }), only("voting-rules"), why);
    await assert.rejects(a.call(updateDecision, { decision: draft, rules: { tieBreaker: bad } }), only("voting-rules"), why);
    await assert.rejects(a.call(startVote, { decision: draft, rules: { tieBreaker: bad } }), only("voting-rules"), why);
  }
});
