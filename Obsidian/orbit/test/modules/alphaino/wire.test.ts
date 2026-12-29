import { deepStrictEqual, doesNotMatch, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { stopRequest } from "../../../src/contracts/agent.ts";
import { sendQuestion } from "../../../src/contracts/alphaino.ts";
import { authModule, deleteAccount, keyEntry, updateAccount, type AccountKey } from "../../../src/contracts/auth.ts";
import { commentOf, comments, createComment, deleteComment, deleteThread, replyTo, threads, type CommentKey } from "../../../src/contracts/comment.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { choose, chooseAccount, createConsent, deleteConsent, exchanges, modelModule, status } from "../../../src/contracts/model.ts";
import { net, secrets, type Net } from "../../../src/contracts/services.ts";
import { collection, contract, implement, key, offer, one, operation, shape, text, updateSettings, writes, type Module, type Operation, type Tx } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { sampleKeys, StandInProviders } from "../../kit/accounts.ts";
import { modelHost } from "../../kit/models.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import type { Device } from "../../kit/world/world.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { about, here, NOTE, NOW, parts } from "./harbour.ts";
import { Lab } from "./lab.ts";

const WORDS = "@AlphainO MY_WORDS_768", OLD = "The old paint peels.", FRAME = 500, PLACES = 6, ELSEWHERE = "https://elsewhere.example/";

const who = one(["agent", "person"]), rules = collection({ id: "access.rules", feature: "access.rules", key: { rule: key("rule") }, fields: { who, what: text(400) } });
const forbid = operation({
  id: "access.forbid", feature: "access.rules", does: "write", agent: "asks", name: { zh: "加规则", en: "Add a rule" },
  what: { zh: "不许某人使用一个操作，或不让 Agent 看到一条记录。", en: "Keeps an operation from somebody, or a record from the agent." },
  input: shape({ who, what: text(400) }), writes: [writes(rules, { create: true })], says: () => "rule",
});
const guarded = contract({ id: "test-access", guards: true, collections: [rules], operations: { forbid } });
const access: Module = { of: guarded, load: async () => ({ default: implement(guarded, context => {
  const isKept = (from: "agent" | "person", what: string): boolean => [...context.all(rules)].some(rule => rule.who === from && rule.what === what);
  return {
    guard: {
      may: ({ by, operation }) => isKept(by.agent ? "agent" : "person", operation.id) ? { yes: false, code: "not-allowed", says: { zh: "有规则不允许", en: "A rule doesn’t allow it" } } : { yes: true },
      sees: (by, _, id) => !by.agent || !isKept("agent", id),
    },
    operations: { forbid(tx: Tx, rule) { tx.create(rules, rule); } },
  };
}) }) };

const moments = { "while the key is asked for": "key", "while the note is read for the last time": "read", "while it waits for a free place in the net": "queued" } as const;
type Moment = (typeof moments)[keyof typeof moments];

/**
 * The real door with the real accounts, worker and packer; only the provider and the key ring are played. From the moment the key is asked for
 * a frame takes so long that nobody can learn in time from a notification what has changed.
 */
async function wired(form: "computer" | "phone" = "computer") {
  const notes = new MemoryPages(), lab = new Lab({ notes, more: [...parts, access] }), { device, world } = lab, end = new AbortController(), providers = new StandInProviders(), ring = new Map<string, string>(), free = Promise.withResolvers<void>();
  notes.files.set(NOTE, NOW);
  (device as { modules: Device["modules"] }).modules = [...device.modules.filter(({ of }) => of.id !== "standindoor"), ...modules.filter(({ of }) => of === authModule || of === modelModule)];
  let plan: { readonly moment: Moment; readonly sending: number; happens(): unknown } | undefined, isLast = false, changed = 0, reached: number | undefined;
  const web = createFakeNet({ signal: end.signal, maxConcurrent: PLACES, handler: async (request, signal) => {
    if (request.url === ELSEWHERE) { await free.promise; return { status: 204, headers: {}, body: new Uint8Array() }; }
    if (isLast) reached ??= world.now;
    return providers.answer(request, signal);
  } });
  const happen = async (moment: Moment): Promise<void> => {
    if (!isLast || plan?.moment !== moment) return;
    const { happens } = plan;
    plan = undefined;
    await happens();
    changed = world.now;
  };
  const service = Object.assign(Object.create(web.service) as Net, { open: (...asked: Parameters<Net["open"]>) => {
    const answer = web.service.open(...asked);
    if (isLast) void happen("queued").then(free.resolve);
    return answer;
  } });
  const keys = {
    async get(name: string) {
      if (plan && lab.heard.filter(kind => kind === "send").length === plan.sending) {
        const { moment } = plan;
        isLast = true;
        await happen("key");
        if (moment === "queued") for (let place = 0; place < PLACES; place++) void web.service.open({ url: ELSEWHERE, most: 1, why: "test" }, end.signal);
      }
      return ring.get(name) ?? null;
    },
    async set(name: string, value: string | null) { if (value === null) ring.delete(name); else ring.set(name, value); },
  };
  const setup = device.setup.bind(device), host = device.host.bind(device), turn = notes.turn.bind(notes);
  device.setup = () => { const base = setup(); return { ...base, environment: { device: form }, services: [...base.services!.filter(([one]) => one !== net), offer(net, service), offer(secrets, keys as never), modelHost(end.signal, form)] }; };
  device.host = () => { const it = host(); return { ...it, clock: { ...it.clock, frame: () => isLast ? world.pause(FRAME) : it.clock.frame() } }; };
  notes.turn = async (...args) => { await happen("read"); return turn(...args); };
  await lab.open();
  const { me } = lab.orbit, press = () => lab.orbit.press()!;
  const act = <I, O>(operation: Operation<I, O, any>, input: NoInfer<I>, more = {}) => me.call(operation, input, { press: press(), ...more });
  const call = async <I, O>(operation: Operation<I, O, any>, input: NoInfer<I>, more = {}): Promise<O> => (await world.finish(act(operation, input, more))).out;
  let entry: { connect(given: object, by: object): Promise<{ account: AccountKey }> } | undefined;
  me.items(keyEntry, ([item]) => { if (item) void item.load().then(code => { entry = code as never; }); });
  await lab.until("the accounts", () => !!entry);
  const { account } = await world.finish(entry!.connect({ provider: "google", label: "Test", key: sampleKeys.google }, { caller: me, press: press() })), model = "google/gemini-4-neon";
  await call(choose, { model, level: "high" });
  await call(chooseAccount, { account });
  const consent = { account, model, notice: (await call(status, {})).terms!.notice };
  await call(createConsent, consent, { plan: (await world.finish(me.call(createConsent, consent, { dry: true }))).plan!.seal });
  const { file } = await call(ensureFile, { path: NOTE }), { thread, comment: old } = await call(createComment, { on: { item: file }, text: OLD }), asking = commentOf("asking");
  await call(replyTo, { thread, text: WORDS, comment: asking });
  const request = lab.request({ key: asking, words: WORDS, about: [about(asking), here({ to: "file", file })] });
  return {
    act, account, old, asking, notes, request: request.ask.request,
    removeThread: () => me.call(deleteThread, { thread }, { expect: [me.get(threads, thread)!, ...[old, asking].map(one => me.get(comments, one)!)].map(({ $ }) => $.revision) }),
    remove: (comment: CommentKey) => me.call(deleteComment, { comment }, { expect: [me.get(comments, comment)!.$.revision, me.get(threads, thread)!.$.revision] }),
    /** Asks, and lets something happen at that moment of the first sending, or of the second, after the model has asked for a tool. `waited`: how long after it the question reached the provider. */
    async ask(moment: Moment, happens: () => unknown, sending = 1) {
      plan = { moment, sending, happens };
      await lab.send(request);
      for (let nth = 1; nth <= sending; nth++) {
        await lab.until("it is sent or ends", () => providers.answers.length === nth || lab.state(request)[0] !== "working", 9_000);
        if (nth < sending) { providers.answers[0]!.call("comment.list", {}); providers.answers[0]!.end(); }
      }
      for (const answer of providers.answers.slice(sending - 1)) { answer.say("Blue."); answer.end(); }
      await lab.ends(request, 9_000);
      await lab.pass();
      ok(isLast && !plan, "it has happened");
      const is = lab.state(request), paid = [...me.all(exchanges)].filter(({ cost, counted }) => cost > 0 || !counted).length;
      await device.close();
      end.abort();
      return { is, sent: providers.answers.map(({ parsed }) => JSON.stringify(parsed)), paid, waited: reached === undefined ? null : reached - changed };
    },
  };
}
type Wired = Awaited<ReturnType<typeof wired>>;

const nothing = (...is: readonly [string, string | null]) => ({ is, sent: [], paid: 0, waited: null });
const grown = (bytes: number) => `# Harbour\n\n${"x".repeat(bytes)}\n`;
const withdrawals: Record<string, readonly [is: readonly [string, string | null], happens: (at: Wired) => unknown]> = {
  "the question is deleted": [["failed", "changed"], at => at.remove(at.asking)],
  "the thread of the question is deleted": [["failed", "changed"], at => at.removeThread()],
  "the agent may no longer see the question": [["failed", "changed"], at => at.act(forbid, { who: "agent", what: at.asking })],
  "the agent may no longer send it": [["failed", "rule"], at => at.act(forbid, { who: "agent", what: sendQuestion.id })],
  "the person may no longer send it": [["failed", "rule"], at => at.act(forbid, { who: "person", what: sendQuestion.id })],
  "the person stops it": [["stopped", null], at => at.act(stopRequest, { request: at.request })],
  "the consent is withdrawn": [["failed", "changed"], at => at.act(deleteConsent, { account: at.account })],
  "the account is removed": [["failed", "changed"], at => at.act(deleteAccount, { account: at.account })],
  "the account gets another key": [["failed", "changed"], at => at.act(updateAccount, { account: at.account, newKey: true })],
  "the longest answer gets shorter": [["failed", "changed"], at => at.act(updateSettings, { for: "person", set: { "model.longest-answer": 2_000 } })],
};
for (const [when, moment] of Object.entries(moments)) for (const [what, [is, happens]] of Object.entries(withdrawals)) {
  for (const form of ["computer", "phone"] as const) test(`on a ${form}, when ${what} ${when}, nothing reaches the provider and nothing is paid`, { tags: ["agent.once", "agent.offer", "model.cost-limit", "model.disclosure"] }, async () => {
    const at = await wired(form);
    deepStrictEqual(await at.ask(moment, () => happens(at)), nothing(...is));
  });
}

test("a question that is stopped before the model is asked a second time isn't sent again", { tags: ["agent.stop", "model.cost-limit"] }, async () => {
  const at = await wired(), { is, sent, paid } = await at.ask("queued", () => at.act(stopRequest, { request: at.request }), 2);
  deepStrictEqual([is, sent.length, paid], [["stopped", null], 1, 1]);
});
test("a note may grow a little while its question waits, but not beyond what was reserved for it", { tags: ["model.cost-limit", "agent.offer"] }, async () => {
  const small = await wired(), { is, sent } = await small.ask("queued", () => small.notes.files.set(NOTE, grown(3_500)));
  deepStrictEqual([is, sent.length], [["answered", null], 1]);
  match(sent[0]!, /x{3500}/);
  const large = await wired();
  deepStrictEqual(await large.ask("queued", () => large.notes.files.set(NOTE, grown(4_500))), nothing("failed", "changed"));
});

const beside: Record<string, readonly [gone: RegExp, happens: (at: Wired) => unknown]> = {
  "a line beside the question is deleted": [/old paint/, at => at.remove(at.old)],
  "the agent may no longer see a line beside the question": [/old paint/, at => at.act(forbid, { who: "agent", what: at.old })],
  "the note is rewritten": [/typed later/, at => at.notes.files.set(NOTE, "# Harbour\n\nRewritten.\n")],
};
for (const [when, moment] of Object.entries(moments)) for (const [what, [gone, happens]] of Object.entries(beside)) {
  test(`when ${what} ${when}, the question goes out once, without it`, { tags: ["agent.offer", "context.freshness"] }, async () => {
    const at = await wired(), { is, sent, paid } = await at.ask(moment, () => happens(at));
    deepStrictEqual([is, sent.length, paid], [["answered", null], 1, 1]);
    match(sent[0]!, /MY_WORDS_768/);
    doesNotMatch(sent[0]!, gone);
  });
}

for (const [when, moment] of Object.entries(moments)) test(`what the question doesn't rest on may change ${when}: it goes out once, with all of its sources and before the next frame`, { tags: ["alphaino.program", "model.cost-limit"] }, async () => {
  const at = await wired(), { is, sent, paid, waited } = await at.ask(moment, () => at.act(forbid, { who: "agent", what: "comment:another" }));
  deepStrictEqual([is, sent.length, paid], [["answered", null], 1, 1]);
  match(sent[0]!, /old paint[^]*typed later[^]*MY_WORDS_768/);
  ok(waited! < FRAME, `it waited ${waited} ms`);
});
