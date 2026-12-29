import { deepStrictEqual, doesNotMatch, match, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { BUILT_IN } from "../../../src/contracts/agent.ts";
import { commentOf, comments, createComment, deleteComment, replyTo, threads } from "../../../src/contracts/comment.ts";
import { readDiscussion } from "../../../src/contracts/context.ts";
import { TRIGGER, noWish, type Sending } from "../../../src/contracts/mention.ts";
import { contract, implement, type Key } from "../../../src/kernel/index.ts";
import { sendFrom } from "../../../src/modules/mention/box.ts";
import { replyIn, startOn, type Asks } from "../../../src/modules/comment/window/sending.ts";
import { Offers } from "../../../src/modules/mention/offers.ts";
import { Asking } from "../../../src/modules/mention/ask.ts";
import { harbour, taskIn } from "./harbour.ts";

const WORDS = "@AlphainO Which paint?", KEY = "fresh", SOURCE = commentOf(KEY);
type Meanwhile = "a reply in the same thread" | "a reply in another thread" | "the question deleted" | "the right to read withdrawn";

/** Sends from the comment window, with the ports as they are. At the press, after the comment is posted, the terms are looked at once more: `meanwhile` happens just then. */
async function sendWhile(meanwhile: Meanwhile, isFirst: boolean) {
  let denies = false;
  const of = contract({ id: "access", guards: true });
  const lab = await harbour([{ of, load: async () => ({ default: implement(of, () => ({ guard: { sees: () => true, may: ({ operation }) => denies && operation.id === readDiscussion.id ? { yes: false, code: "not-allowed", says: { zh: "不可读取", en: "Not readable" } } : { yes: true } } })) }) }]);
  const { me } = lab.orbit, task = await taskIn(lab), start = async (text: string) => (await lab.soon(me.call(createComment, { on: { item: task }, text }))).out.thread;
  const other = await start("Elsewhere"), thread = isFirst ? null : await start("Old paint");
  let stored: readonly Sending[] = [], looks = 0;
  const offers = new Offers({ offer: request => lab.port().offer(request), me: () => me.me, now: () => lab.world.now, report: error => { throw error; } });
  offers.of({ person: me.me, agent: BUILT_IN }, noWish);
  await lab.pass();
  const asker = new Asking(
    { terms: () => offers.now(), isShown: (ask, offer, terms) => offers.isShown(ask, offer, terms), ...lab.port(), me: () => me.me, shares: () => true, stands: () => true, watch: () => {}, outside: () => null, question: async () => true, made: (key: Key) => me.get(comments, key as typeof SOURCE) ? "here" : "never" },
    { sendings: () => stored, store: async one => { stored = [...stored, one]; }, settle: async key => { stored = stored.filter(one => one.key !== key); } },
  );
  const { terms } = lab.door;
  lab.door.terms = async (...input) => {
    if (++looks === 2) switch (meanwhile) {
      case "a reply in the same thread": await me.call(replyTo, { thread: thread!, text: "LATE" }); break;
      case "a reply in another thread": await me.call(replyTo, { thread: other, text: "LATE" }); break;
      case "the question deleted": await me.call(deleteComment, { comment: SOURCE }, { expect: [me.get(comments, SOURCE)!.$.revision, me.get(threads, me.get(comments, SOURCE)!.thread!)!.$.revision] }); break;
      case "the right to read withdrawn": denies = true;
    }
    return terms(...input);
  };
  const fileOf = async (): Promise<never> => { throw new Error("no notes here"); };
  const asks: Asks = { fileOf, bind: field => sendFrom(me, field, {
    asker, fileOf, signal: me.signal, now: () => lab.world.now, press: () => ({ press: lab.orbit.press(), terms: offers.now() }),
  }) };
  const pick = { id: "p", trigger: TRIGGER, text: "@AlphainO", from: 0, to: 9, value: JSON.stringify({ target: { to: "agent", person: me.me, agent: BUILT_IN }, wish: { model: null, thinking: null }, ask: true }) };
  const out = await lab.soon((thread ? replyIn(me, thread, asks) : startOn(me, task, () => {}, asks)).send(WORDS, { key: KEY, picks: [pick], lapsed: [], base: undefined, action: "send", question: "none" }));
  deepStrictEqual([out, looks, (await lab.soon(asker.unfinished())).length], [{ done: true, made: SOURCE }, 2, 0]);
  await lab.until("the end", () => lab.rows().every(({ state }) => state !== "working" && state !== "publishing"));
  await lab.pass();
  const [row] = lab.rows();
  return { lab, is: [row!.state, row!.why ?? null, row!.unread ?? 0] };
}

for (const meanwhile of ["a reply in the same thread", "a reply in another thread"] as const) test(`with ${meanwhile} between Send and the request, one press asks once and the reply is counted`, { tags: ["agent.offer", "mention.ask"] }, async () => {
  const { lab, is } = await sendWhile(meanwhile, false);
  strictEqual(lab.door.sent.length, 1);
  const body = lab.door.sent[0]!.event.body;
  match(body, /Which paint\?/);
  match(body, /Old paint/);
  doesNotMatch(body, /LATE/);
  deepStrictEqual(is, ["answered", null, 1]);
});
for (const meanwhile of ["the question deleted", "the right to read withdrawn"] as const) for (const isFirst of [true, false]) test(`with ${meanwhile} between Send and the request, a ${isFirst ? "first comment" : "reply"} isn't sent`, { tags: ["agent.offer", "agent.once"] }, async () => {
  const { lab, is } = await sendWhile(meanwhile, isFirst);
  deepStrictEqual(is.slice(0, 2), ["failed", "changed"]);
  strictEqual(lab.door.sent.length, 0);
});
