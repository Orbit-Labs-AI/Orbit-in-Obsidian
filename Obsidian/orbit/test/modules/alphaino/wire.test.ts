import { deepStrictEqual, doesNotMatch, match, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { authModule, keyEntry } from "../../../src/contracts/auth.ts";
import { commentOf, comments, createComment, deleteComment, replyTo, threads, type CommentKey } from "../../../src/contracts/comment.ts";
import { readDiscussion } from "../../../src/contracts/context.ts";
import { choose, chooseAccount, createConsent, exchanges, modelModule, status } from "../../../src/contracts/model.ts";
import { net, secrets } from "../../../src/contracts/services.ts";
import { contract, implement, offer, type Key, type Operation } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { sampleKeys, StandInProviders } from "../../kit/accounts.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import type { Device } from "../../kit/world/world.ts";
import { Lab } from "./lab.ts";

const WORDS = "@AlphainO MY_WORDS_768", OLD = "The old paint peels.", STEP = 100;

/** The real door with the real accounts and worker; only the provider and the key ring are played. Each write to the disk takes a step from the moment the key is asked for. */
async function wired() {
  let isDenied = false, onKey: (() => void) | undefined;
  const access = contract({ id: "access", guards: true });
  const lab = new Lab({ more: [{ of: access, load: async () => ({ default: implement(access, () => ({ guard: { sees: () => true, may: ({ operation, by }) => isDenied && by.agent && operation.id === readDiscussion.id ? { yes: false, code: "not-allowed", says: { zh: "不可读取", en: "Not readable" } } : { yes: true } } })) }) }] });
  const { device, world } = lab, end = new AbortController(), providers = new StandInProviders(), ring = new Map<string, string>(), setup = device.setup.bind(device);
  (device as { modules: Device["modules"] }).modules = [...device.modules.filter(({ of }) => of.id !== "standindoor"), ...modules.filter(({ of }) => of === authModule || of === modelModule)];
  const web = createFakeNet({ signal: end.signal, handler: (request, signal) => providers.answer(request, signal) });
  const keys = {
    async get(name: string) { if (lab.heard.includes("send") && onKey) { const go = onKey; onKey = undefined; device.local.slow = STEP; go(); } return ring.get(name) ?? null; },
    async set(name: string, value: string | null) { if (value === null) ring.delete(name); else ring.set(name, value); },
  };
  device.setup = () => { const base = setup(); return { ...base, environment: { device: "computer" }, services: [...base.services!.filter(([service]) => service !== net), offer(net, web.service), offer(secrets, keys as never)] }; };
  await lab.open();
  const { me } = lab.orbit, press = () => lab.orbit.press()!, call = async <I, O>(operation: Operation<I, O, any>, input: I, more = {}): Promise<O> => (await world.finish(me.call(operation, input, { press: press(), ...more }))).out;
  let entry: { connect(given: object, by: object): Promise<{ account: Key }> } | undefined;
  me.items(keyEntry, ([item]) => { if (item) void item.load().then(code => { entry = code as never; }); });
  await lab.until("the accounts", () => !!entry);
  const { account } = await world.finish(entry!.connect({ provider: "google", label: "Test", key: sampleKeys.google }, { caller: me, press: press() })), model = "google/gemini-4-neon";
  await call(choose, { model, level: "high" } as never);
  await call(chooseAccount, { account } as never);
  const consent = { account, model, notice: ((await call(status, {} as never)) as { terms: { notice: string } }).terms.notice } as never;
  await call(createConsent, consent, { plan: (await world.finish(me.call(createConsent, consent, { dry: true }))).plan!.seal });
  const { thread, comment: old } = (await lab.soon(me.call(createComment, { on: { item: "project:labels" as Key }, text: OLD }))).out, asking = commentOf("asking");
  await lab.soon(me.call(replyTo, { thread, text: WORDS, comment: asking }));
  return {
    lab, providers, old, asking, deny: () => { isDenied = true; },
    remove: (comment: CommentKey) => { const row = me.get(comments, comment)!; void me.call(deleteComment, { comment }, { expect: [row.$.revision, me.get(threads, row.thread!)!.$.revision] }); },
    /** Asks; `meanwhile` happens so long after the key was asked for. */
    async ask(after: number, meanwhile: () => void) {
      const request = lab.on(asking);
      onKey = () => world.later(after, meanwhile);
      await lab.send(request);
      await lab.until("it is sent or ends", () => providers.answers.length > 0 || lab.state(request)[0] !== "working", 9_000);
      device.local.slow = 0;
      for (const answer of providers.answers) { answer.say("Blue."); answer.end(); }
      await lab.ends(request, 9_000);
      await lab.pass();
      const is = lab.state(request), spent = [...me.all(exchanges)].map(({ cost, counted }) => [cost > 0, counted]);
      await device.close();
      end.abort();
      return { is, sent: providers.answers.map(({ parsed }) => JSON.stringify(parsed)), spent };
    },
  };
}

test("through the real door the question goes out once and is answered", { tags: ["alphaino.program", "model.cost-limit"] }, async () => {
  const at = await wired(), { is, sent, spent } = await at.ask(0, () => undefined);
  deepStrictEqual([is, sent.length, spent], [["answered", null], 1, [[true, true]]]);
  match(sent[0]!, /MY_WORDS_768/);
  match(sent[0]!, /The old paint peels/);
});

const moments = { "while its cost is reserved": STEP / 2, "while it is marked as leaving": STEP * 1.5 };
for (const [when, after] of Object.entries(moments)) {
  test(`a question that is deleted ${when} doesn't reach the provider, and costs nothing`, { tags: ["agent.once", "agent.offer", "model.cost-limit"] }, async () => {
    const at = await wired();
    deepStrictEqual(await at.ask(after, () => at.remove(at.asking)), { is: ["failed", "changed"], sent: [], spent: [[false, true]] });
  });
  test(`a question that the agent may no longer read ${when} doesn't reach the provider, and costs nothing`, { tags: ["agent.once", "agent.offer", "model.cost-limit"] }, async () => {
    const at = await wired();
    deepStrictEqual(await at.ask(after, at.deny), { is: ["failed", "changed"], sent: [], spent: [[false, true]] });
  });
  test(`a line beside the question that is deleted ${when} doesn't reach the provider, and the question does`, { tags: ["agent.offer", "context.freshness"] }, async () => {
    const at = await wired(), { is, sent } = await at.ask(after, () => at.remove(at.old));
    deepStrictEqual([is, sent.length], [["answered", null], 1]);
    match(sent[0]!, /MY_WORDS_768/);
    doesNotMatch(sent[0]!, /old paint/);
  });
}
