import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { choose, chooseAccount, createConsent, deleteConsent, listAccounts, listModels, modelModule, status, type Blocked } from "../../../src/contracts/model.ts";
import { workers } from "../../../src/contracts/services.ts";
import { offer, Orbit, updateSettings, type AnyOperation, type Module, type Of } from "../../../src/kernel/index.ts";
import { listsModels, putAccount, removeAccount, sampleAccounts, spend } from "../../kit/models.ts";
import { createFakeWorkers, type FakeWorkerBehavior } from "../../kit/services/workers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { opus, own, work } from "./pi.ts";

const model: Module = { of: modelModule, load: () => import("../../../src/modules/model/index.ts") };
interface Setting { readonly modules?: readonly Module[]; readonly worker?: FakeWorkerBehavior; readonly device?: "computer" | "phone"; readonly on?: Device }

async function open({ modules = [model, sampleAccounts], worker = listsModels, device = "computer", on }: Setting = {}) {
  const here = on ?? new Device(new World(7), modules), { world } = here, end = new AbortController();
  const fake = createFakeWorkers({ signal: end.signal });
  fake.register("alphaino", worker);
  const orbit = await world.finish(Orbit.open(here.host(), modules, { ...here.setup(), environment: { device }, services: [offer(workers, fake.service)] }));
  here.orbit = orbit;
  const press = <I, O>(operation: AnyOperation & { readonly input: { check(value: unknown, path?: string): I }; readonly output?: { check(value: unknown, path?: string): O } }, input: NoInfer<I>) =>
    world.finish(orbit.me.call(operation, input, { press: orbit.press() }));
  const ask = async (input: Of<typeof status.input> = {}) => (await world.finish(orbit.me.call(status, input))).out;
  const ready = async () => {
    const { terms } = await ask();
    ok(terms);
    await press(createConsent, { account: terms.account, model: terms.model, notice: terms.notice });
    return terms;
  };
  return { here, world, orbit, fake, press, ask, ready };
}
const put = ({ method: _, ...one }: typeof work) => one;
async function agreed(setting?: Setting) {
  const it = await open(setting);
  for (const one of [work, own]) await it.press(putAccount, put(one));
  await it.press(choose, { model: opus.model, level: opus.level });
  await it.press(chooseAccount, { account: work.account });
  return { ...it, terms: await it.ready() };
}
const why = (answer: { readonly blocked: Blocked | null }) => answer.blocked?.why ?? null;
const code = (wanted: string) => (error: unknown) => (error as { readonly code?: string }).code === wanted;

test("a package without accounts says so and starts no worker", { tags: ["model.why-not"] }, async () => {
  const { ask, fake, world, orbit } = await open({ modules: [model] });
  deepStrictEqual(await ask(), { choice: null, terms: null, blocked: { why: "accounts-off", says: { zh: "这个版本还不能连接模型账号。", en: "This version can't connect model accounts yet." } } });
  strictEqual(why((await world.finish(orbit.me.call(listAccounts, {}))).out), "accounts-off");
  deepStrictEqual(fake.started, []);
  const { out } = await world.finish(orbit.me.call(listModels, { find: "opus 5.6" }));
  deepStrictEqual(out.models.map(one => [one.model, why(one)]), [[opus.model, "accounts-off"]]);
});

test("a person goes from nothing chosen to agreed terms, one named step at a time", { tags: ["model.choose"] }, async () => {
  const { ask, press, ready } = await open();
  await press(putAccount, put(work));
  strictEqual(why(await ask()), "no-choice");
  await press(choose, { model: opus.model, level: "high" });
  strictEqual(why(await ask()), "which-account");
  await press(chooseAccount, { account: work.account });
  const before = await ask();
  strictEqual(why(before), "consent");
  strictEqual(before.terms?.accountLabel, "Work key");
  await ready();
  strictEqual(why(await ask()), null);
});

test("after the account in use is removed nothing pays, and the other key does only after a choice and a yes of its own", { tags: ["model.account-in-use"] }, async () => {
  const { world, orbit, press, ask, ready, terms } = await agreed();
  await press(removeAccount, { account: work.account });
  const gone = await ask();
  deepStrictEqual([why(gone), gone.terms, gone.choice], ["account-gone", null, opus]);
  const { out } = await world.finish(orbit.me.call(listAccounts, { provider: "anthropic" }));
  deepStrictEqual(out.accounts.map(({ label, inUse, blocked }) => ({ label, inUse, blocked })), [{ label: "My own key", inUse: false, blocked: null }]);
  strictEqual(why(await ask({ seal: terms.seal })), "account-gone");
  await press(chooseAccount, { account: own.account });
  strictEqual(why(await ask()), "consent");
  strictEqual(why(await ask({ seal: terms.seal })), "changed");
  strictEqual((await ready()).account, own.account);
  await press(putAccount, put(work));
  strictEqual((await ask()).terms?.account, own.account);
});

test("another key in the same account ends the yes and every seal made with it", { tags: ["model.disclosure"] }, async () => {
  const { press, ask, ready, terms } = await agreed();
  strictEqual(why(await ask({ seal: terms.seal })), null);
  await press(putAccount, put({ ...work, revision: 2 }));
  strictEqual(why(await ask()), "consent");
  strictEqual(why(await ask({ seal: terms.seal })), "changed");
  await rejects(press(createConsent, { account: work.account, model: opus.model, notice: terms.notice }), code("changed"));
  await ready();
  strictEqual(why(await ask()), null);
});

test("agents read, and only a person's press chooses or agrees", { tags: ["model.disclosure"] }, async () => {
  const { world, orbit, terms } = await agreed(), agent = orbit.as({ person: "me", agent: { id: "alphaino", name: "AlphainO" } } as never, "tool");
  strictEqual((await world.finish(agent.call(status, {}))).out.terms?.name, "Claude Opus 5.6");
  const calls = [
    [choose, { model: "anthropic/claude-sonnet-5-6", level: "high" }], [chooseAccount, { account: own.account }], [deleteConsent, { account: work.account }],
    [createConsent, { account: work.account, model: opus.model, notice: terms.notice }],
  ] as const;
  for (const [operation, input] of calls) {
    await rejects(world.finish(agent.call(operation as AnyOperation, input)), code("person-only"));
    await rejects(world.finish(orbit.me.call(operation as AnyOperation, input)), code("person-only"));
  }
});

test("a model or level that is not offered cannot be chosen, and the old choice stays", { tags: ["model.choose"] }, async () => {
  const { press, ask } = await agreed();
  await rejects(press(choose, { model: "anthropic/claude-nowhere", level: "high" }), code("gone"));
  await rejects(press(choose, { model: "openai/gpt-5-decision" }), code("gone"));
  await rejects(press(choose, { model: opus.model, level: "off" }), code("level"));
  await rejects(press(choose, { model: opus.model }), code("level"));
  await rejects(press(chooseAccount, { account: "account:nobody" }), code("gone"));
  deepStrictEqual((await ask()).choice, opus);
});

test("the two limits count at the next look, and a shared value can only tighten the month", { tags: ["model.cost-limit"] }, async () => {
  const { press, ask, terms } = await agreed();
  const set = (values: Record<string, number>, layer: "device" | "person") => press(updateSettings, { for: layer, set: values });
  const month = async () => (await ask()).terms?.month.limit;
  strictEqual(await month(), 20);
  await set({ "model.month-limit": 500 }, "person");
  strictEqual(await month(), 20);
  await set({ "model.month-limit": 0 }, "person");
  strictEqual(await month(), 20);
  await set({ "model.month-limit": 5 }, "person");
  strictEqual(await month(), 5);
  await press(spend, { used: 6_000_000 });
  strictEqual(why(await ask()), "month-limit");
  await set({ "model.month-limit": 50 }, "device");
  const roomy = await ask();
  deepStrictEqual([roomy.terms?.month, why(roomy)], [{ limit: 50, used: 6_000_000 }, null]);
  await set({ "model.longest-answer": 2_000 }, "person");
  const shorter = await ask({ seal: terms.seal });
  deepStrictEqual([shorter.terms?.answer, shorter.terms?.notice === terms.notice, why(shorter)], [2_000, true, "changed"]);
});

test("the list comes from one worker that ends afterwards, and a failed one is asked again", { tags: ["model.choose"] }, async () => {
  let fails = true;
  const { world, orbit, fake } = await open({ worker: api => fails ? api.onMessage(() => { api.fail("broken"); }) : listsModels(api) });
  const all = async () => (await world.finish(orbit.me.call(listModels, {}))).out;
  const broken = await all();
  strictEqual(why(broken), "catalogue-off");
  match(broken.blocked!.says.en, /worker/);
  fails = false;
  strictEqual((await all()).models.length > 50, true);
  await Promise.all([all(), all()]);
  deepStrictEqual([fake.started.length, fake.terminated.length], [2, 2]);
});

test("choice, payer and yes stay on this device over a restart, and a taken back yes stays taken back", { tags: ["model.disclosure"] }, async () => {
  const first = await agreed();
  await first.here.close();
  const again = await open({ on: first.here });
  strictEqual(why(await again.ask({ seal: first.terms.seal })), null);
  await again.press(deleteConsent, { account: work.account });
  strictEqual(why(await again.ask()), "consent");
  await again.here.close();
  strictEqual(why(await (await open({ on: first.here })).ask()), "consent");
  strictEqual(first.here.disk.names("").some(path => first.here.disk.peek(path)?.includes(work.account)), false);
});

test("on a phone no operation answers as if a model could be used", { tags: ["model.why-not"] }, async () => {
  const { ask } = await open({ device: "phone" });
  await rejects(ask(), code("off"));
});
