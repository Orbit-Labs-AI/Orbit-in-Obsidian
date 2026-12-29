import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { choose, chooseAccount, createConsent, deleteConsent, forgetGone, listAccounts, listModels, longestAnswer, modelModule, monthLimit, status, supplies, type Blocked, type Supply, type SupplyRole } from "../../../src/contracts/model.ts";
import { workers } from "../../../src/contracts/services.ts";
import { contract, give, implement, offer, Orbit, updateSettings, type AnyOperation, type Module, type Of } from "../../../src/kernel/index.ts";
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
    const input = { account: terms.account, model: terms.model, notice: terms.notice };
    const preview = await world.finish(orbit.me.call(createConsent, input, { dry: true }));
    ok(preview.plan?.seal);
    await world.finish(orbit.me.call(createConsent, input, { press: orbit.press(), plan: preview.plan.seal }));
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
  const { world, orbit, press, ask, ready, terms } = await agreed();
  strictEqual(why(await ask({ seal: terms.seal })), null);
  await press(putAccount, put({ ...work, revision: 2 }));
  strictEqual(why(await ask()), "consent");
  strictEqual(why(await ask({ seal: terms.seal })), "changed");
  await rejects(world.finish(orbit.me.call(createConsent, { account: work.account, model: opus.model, notice: terms.notice }, { dry: true })), code("changed"));
  await ready();
  strictEqual(why(await ask()), null);
});

test("agents read, and only a person's press chooses or agrees", { tags: ["model.disclosure"] }, async () => {
  const { world, orbit, terms } = await agreed(), agent = orbit.as({ person: "me", agent: { id: "alphaino", name: "AlphainO" } } as never, "tool");
  strictEqual((await world.finish(agent.call(status, {}))).out.terms?.name, "Claude Opus 5.6");
  const consentInput = { account: work.account, model: opus.model, notice: terms.notice };
  const preview = await world.finish(orbit.me.call(createConsent, consentInput, { dry: true }));
  ok(preview.plan?.seal);
  const calls = [
    [choose, { model: "anthropic/claude-sonnet-5-6", level: "high" }, {}],
    [chooseAccount, { account: own.account }, {}],
    [deleteConsent, { account: work.account }, {}],
    [createConsent, consentInput, { plan: preview.plan.seal }],
  ] as const;
  for (const [operation, input, options] of calls) {
    await rejects(world.finish(agent.call(operation as AnyOperation, input, options)), code("person-only"));
    await rejects(world.finish(orbit.me.call(operation as AnyOperation, input, options)), code("person-only"));
  }
  await rejects(world.finish(agent.call(forgetGone, { what: "payers" })), code("person-only"));
  await rejects(world.finish(agent.call(forgetGone, { what: "consents" })), code("person-only"));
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

test("the two limits count at the next look, and the one for the month belongs to this device alone", { tags: ["model.cost-limit", "model.longest-answer"] }, async () => {
  const { press, ask, terms } = await agreed();
  const set = (values: Record<string, number>, layer: "device" | "person") => press(updateSettings, { for: layer, set: values });
  const month = async () => (await ask()).terms?.month.limit;
  strictEqual(await month(), 20);
  await rejects(set({ "model.month-limit": 500 }, "person"), code("invalid"));
  strictEqual(await month(), 20);
  await set({ "model.month-limit": 5 }, "device");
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
  strictEqual(/worker/i.test(broken.blocked!.says.en), false);
  strictEqual(/工作线程/.test(broken.blocked!.says.zh), false);
  match(broken.blocked!.says.en, /list of models can't be read now/i);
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

const supplyModule = (id: string, load: () => Promise<Supply>, role: SupplyRole = {}): Module => {
  const words = { en: id, zh: id };
  const of = contract({ id, name: words, what: words, gives: [give(supplies, { id: `${id}.supply`, feature: `${id}.give`, data: role })] });
  return { of, load: async () => ({ default: implement(of, async () => ({ gives: { [`${id}.supply`]: await load() } })) }) };
};

test("an unknown state or malformed row from an account source gives the same honest reason in list and status without crashing", { tags: ["model.why-not"] }, async () => {
  for (const bad of [
    [{ ...work, state: "leaving" }],
    [{ ...work, revision: 0 }],
    [{ ...work, revision: undefined }],
    [{ ...work, label: " A " }],
    [null],
  ]) {
    const custom = supplyModule("bad-accounts", async () => ({ accounts: () => bad as never, used: () => 0 }));
    const { world, orbit, ask, press } = await open({ modules: [model, custom] });
    await press(choose, { model: opus.model, level: opus.level });
    const listed = (await world.finish(orbit.me.call(listAccounts, {}))).out;
    const state = await ask();
    strictEqual(why(listed), "accounts-unreadable");
    strictEqual(why(state), "accounts-unreadable");
    deepStrictEqual(listed.blocked, state.blocked);
    deepStrictEqual(listed.accounts, []);
  }
});

test("a removed account clears its payer choice and consents so nothing revives when it returns under the same key and revision", { tags: ["model.account-in-use", "model.disclosure"] }, async () => {
  const { here, world, orbit, press, ask, ready } = await agreed();
  await press(removeAccount, { account: work.account });
  strictEqual(why(await ask()), "account-gone");
  await press(putAccount, put(work));
  strictEqual(why(await ask()), "account-gone");
  const listed = (await world.finish(orbit.me.call(listAccounts, { provider: "anthropic" }))).out;
  deepStrictEqual(listed.accounts.find(one => one.account === work.account)?.inUse, false);
  await press(chooseAccount, { account: work.account });
  strictEqual(why(await ask()), "consent");
  await here.close();
  const again = await open({ on: here });
  strictEqual(why(await again.ask()), "consent");
  await again.ready();
  await again.press(chooseAccount, { account: own.account });
  await again.press(removeAccount, { account: work.account });
  await again.press(putAccount, put(work));
  await again.press(chooseAccount, { account: work.account });
  strictEqual(why(await again.ask()), "consent");
  await again.ready();
  let broken = true;
  const flaky = supplyModule("flaky-accounts", async () => ({
    accounts: () => {
      if (broken) throw new Error("temporarily unavailable");
      return [work];
    },
    used: () => 0,
  }));
  await again.here.close();
  const duringOutage = await open({ modules: [model, flaky], on: again.here });
  strictEqual(why(await duringOutage.ask()), "accounts-off");
  broken = false;
  strictEqual(why(await duringOutage.ask()), null);
  void ready;
});

test("a failing usage source leaves accounts and settings working and refuses only sending, and the reverse refuses with accounts-off", { tags: ["model.why-not", "model.cost-limit"] }, async () => {
  const accountsOnly = supplyModule("only-accounts", async () => ({ accounts: () => [work, own] }), { accounts: true });
  const brokenUsageStart = supplyModule("broken-usage-start", async () => { throw new Error("usage module failed to start"); }, { used: true });
  const brokenUsageRead = supplyModule("broken-usage-read", async () => ({ used: () => { throw new Error("usage boom"); } }), { used: true });
  const brokenUsageNaN = supplyModule("broken-usage-nan", async () => ({ used: () => Number.NaN }), { used: true });
  for (const brokenUsage of [brokenUsageStart, brokenUsageRead, brokenUsageNaN]) {
    const { world, orbit, press, ask, ready } = await open({ modules: [model, accountsOnly, brokenUsage] });
    const listed = (await world.finish(orbit.me.call(listAccounts, {}))).out;
    strictEqual(why(listed), null);
    strictEqual(listed.accounts.length, 2);
    await press(choose, { model: opus.model, level: opus.level });
    await press(chooseAccount, { account: work.account });
    await ready();
    const blocked = await ask();
    strictEqual(why(blocked), "usage-off");
    strictEqual(blocked.terms?.month.used, null);
    strictEqual(/this version/i.test(blocked.blocked!.says.en), false);
    await press(updateSettings, { for: "device", set: { "model.month-limit": 0 } });
    strictEqual(why(await ask()), null);
  }

  const usageOnly = supplyModule("only-usage", async () => ({ used: () => 0 }), { used: true });
  const brokenAccountsStart = supplyModule("broken-accounts-start", async () => { throw new Error("accounts module failed to start"); }, { accounts: true });
  const brokenAccountsRead = supplyModule("broken-accounts-read", async () => ({ accounts: () => { throw new Error("accounts boom"); } }), { accounts: true });
  const stalledAccountsStart = supplyModule("stalled-accounts-start", () => new Promise<Supply>(() => {}), { accounts: true });
  for (const brokenAccounts of [brokenAccountsStart, brokenAccountsRead, stalledAccountsStart]) {
    const { world, orbit, press, ask } = await open({ modules: [model, usageOnly, brokenAccounts] });
    await press(updateSettings, { for: "device", set: { "model.month-limit": 30 } });
    await press(choose, { model: opus.model, level: opus.level });
    const listed = (await world.finish(orbit.me.call(listAccounts, {}))).out;
    const state = await ask();
    strictEqual(why(listed), "accounts-off");
    strictEqual(why(state), "accounts-off");
    strictEqual(/this version/i.test(state.blocked!.says.en), false);
    strictEqual(/这个版本/.test(state.blocked!.says.zh), false);
  }
});

test("setting longest-answer below 16 on OpenAI returns a plain bilingual message in status", { tags: ["model.longest-answer"] }, async () => {
  const { press, ask } = await open();
  const openaiKey = { ...work, account: "account:openai" as const, provider: "openai", label: "OpenAI key" };
  await press(putAccount, put(openaiKey));
  await press(choose, { model: "openai/gpt-5.4", level: "high" });
  await press(chooseAccount, { account: openaiKey.account });
  await press(updateSettings, { for: "person", set: { "model.longest-answer": 5 } });
  const blocked = await ask();
  strictEqual(why(blocked), "hard-output-limit-unsupported");
  match(blocked.blocked!.says.en, /Choose 0 or at least 16 tokens for this model/);
  strictEqual(/length guidance|route|cap/i.test(blocked.blocked!.says.en), false);
  match(blocked.blocked!.says.zh, /0.*16/);
  strictEqual(/路线|长度提示/.test(blocked.blocked!.says.zh), false);
});

test("createConsent refuses when the account differs from the paying account in use", { tags: ["model.disclosure"] }, async () => {
  const { world, orbit, press, ask } = await open();
  for (const one of [work, own]) await press(putAccount, put(one));
  await press(choose, { model: opus.model, level: opus.level });
  await press(chooseAccount, { account: work.account });
  const before = await ask();
  ok(before.terms);
  await rejects(world.finish(orbit.me.call(createConsent, { account: own.account, model: opus.model, notice: before.terms.notice }, { dry: true })), code("changed"));
  strictEqual(why(await ask()), "consent");
});

test("watching model.status sees a removed account go", { tags: ["model.why-not", "model.account-in-use"] }, async () => {
  const { world, orbit, press } = await agreed();
  const seen: (string | null)[] = [];
  const stop = orbit.me.answer(status, {}, answer => { seen.push(why(answer)); });
  await world.run();
  await press(removeAccount, { account: work.account });
  await world.run();
  stop();
  strictEqual(seen[0], null);
  strictEqual(seen.at(-1), "account-gone");
});

test("point 1: an observed removal revokes consent and payer even after a one-read or two-read gap, across restart", { tags: ["model.account-in-use", "model.disclosure"] }, async () => {
  for (const gap of [1, 2]) {
    let missingLeft = 0;
    const observed: number[] = [];
    let record = false;
    const blinking = supplyModule("blinking-accounts", async () => ({
      accounts: () => {
        const list = missingLeft > 0 ? (missingLeft -= 1, []) : [work];
        if (record) observed.push(list.length);
        return list;
      },
      used: () => 0,
    }), { accounts: true, used: true });
    const first = await open({ modules: [model, blinking] });
    await first.press(choose, { model: opus.model, level: opus.level });
    await first.press(chooseAccount, { account: work.account });
    const terms = await first.ready();
    strictEqual(why(await first.ask({ seal: terms.seal })), null);

    missingLeft = gap;
    record = true;
    strictEqual(why(await first.ask()), "account-gone");
    record = false;
    deepStrictEqual(observed.slice(0, gap + 1), gap === 1 ? [0, 1] : [0, 0, 1]);
    strictEqual(missingLeft, 0);
    strictEqual(why(await first.ask({ seal: terms.seal })), "account-gone");
    const listed = (await first.world.finish(first.orbit.me.call(listAccounts, {}))).out;
    strictEqual(listed.accounts.find(one => one.account === work.account)?.inUse, false);

    await first.press(chooseAccount, { account: work.account });
    strictEqual(why(await first.ask()), "consent");
    strictEqual(why(await first.ask({ seal: terms.seal })), "consent");

    await first.here.close();
    const reopened = await open({ modules: [model, blinking], on: first.here });
    strictEqual(why(await reopened.ask()), "consent");
    strictEqual(why(await reopened.ask({ seal: terms.seal })), "consent");
  }
});

test("point 1: consent revocation commits before payer cleanup and holds across a crash between the two commits without overwriting a newer choice", { tags: ["model.account-in-use", "model.disclosure"] }, async () => {
  let missingLeft = 0;
  const blinking = supplyModule("crash-accounts", async () => ({
    accounts: () => {
      if (missingLeft > 0) { missingLeft -= 1; return []; }
      return [work];
    },
    used: () => 0,
  }), { accounts: true, used: true });
  const first = await open({ modules: [model, blinking] });
  await first.press(choose, { model: opus.model, level: opus.level });
  await first.press(chooseAccount, { account: work.account });
  const terms = await first.ready();
  strictEqual(why(await first.ask({ seal: terms.seal })), null);

  const commits: string[] = [];
  const origRename = first.here.local.rename.bind(first.here.local);
  let crashed = false;
  first.here.local.rename = async (from: string, to: string) => {
    commits.push(to);
    await origRename(from, to);
    if (!crashed && to === "kernel/device.model.consents") {
      crashed = true;
      first.here.cut("killed");
    }
  };

  missingLeft = 1;
  strictEqual(why(await first.ask()), "account-gone");
  strictEqual(commits[0], "kernel/device.model.consents");
  strictEqual(commits.includes("kernel/device.model.payers"), false);

  const reopened = await open({ modules: [model, blinking], on: first.here });
  strictEqual(why(await reopened.ask({ seal: terms.seal })), "account-gone");
  const listed = (await reopened.world.finish(reopened.orbit.me.call(listAccounts, {}))).out;
  strictEqual(listed.accounts.find(one => one.account === work.account)?.inUse, false);
  await reopened.press(chooseAccount, { account: work.account });
  strictEqual(why(await reopened.ask()), "consent");
  await reopened.ready();
  strictEqual(why(await reopened.ask()), null);
});

test("point 2: cold status re-reads accounts after awaiting the worker and catches removal or key revision change during that wait", { tags: ["model.why-not", "model.disclosure"] }, async () => {
  for (const mode of ["remove", "rotate"] as const) {
    let current = [work];
    const changing = supplyModule("wait-accounts", async () => ({
      accounts: () => current,
      used: () => 0,
    }), { accounts: true, used: true });
    const first = await open({ modules: [model, changing] });
    await first.press(choose, { model: opus.model, level: opus.level });
    await first.press(chooseAccount, { account: work.account });
    const terms = await first.ready();
    await first.here.close();

    const reopened = await open({
      modules: [model, changing],
      on: first.here,
      worker: api => {
        let mutated = false;
        listsModels({
          ...api,
          post(message) {
            if (!mutated) {
              mutated = true;
              current = mode === "remove" ? [] : [{ ...work, revision: 2 }];
            }
            api.post(message);
          },
        });
      },
    });
    const cold = await reopened.ask({ seal: terms.seal });
    strictEqual(why(cold), mode === "remove" ? "account-gone" : "changed");
    if (mode === "remove") {
      current = [work];
      strictEqual(why(await reopened.ask({ seal: terms.seal })), "account-gone");
    }
  }
});

test("point 3: malformed worker reply is not cached and a silent worker returns catalogue-off with retry advice instead of too-long", { tags: ["model.choose", "model.why-not"] }, async () => {
  let step = 0;
  const sparseProviders: unknown[] = [];
  sparseProviders.length = 1;
  const { world, orbit, fake, ask } = await open({
    worker: api => {
      const turn = ++step;
      if (turn === 1) {
        api.onMessage(() => { api.post({ kind: "catalogue", snapshot: { providers: null } }); });
      } else if (turn === 2) {
        api.onMessage(() => { api.post({ kind: "catalogue", snapshot: { revision: 1, providers: sparseProviders } }); });
      } else if (turn === 3) {
        api.onMessage(() => {});
      } else {
        listsModels(api);
      }
    },
  });
  const listCall = async () => (await world.finish(orbit.me.call(listModels, {}))).out;

  const malformed = await listCall();
  strictEqual(why(malformed), "catalogue-off");
  match(malformed.blocked!.says.en, /try again/i);
  match(malformed.blocked!.says.zh, /请稍后再试/);

  const sparse = await listCall();
  strictEqual(why(sparse), "catalogue-off");

  const silent = await ask();
  strictEqual(why(silent), "catalogue-off");
  match(silent.blocked!.says.en, /try again/i);
  match(silent.blocked!.says.zh, /请稍后再试/);
  const accountsStillWork = (await world.finish(orbit.me.call(listAccounts, {}))).out;
  strictEqual(why(accountsStillWork), null);

  const recovered = await listCall();
  strictEqual(why(recovered), null);
  ok(recovered.models.length > 50);
  strictEqual(fake.started.length, 4);
  strictEqual(fake.terminated.length, 4);
});

test("point 4: failed account or usage sources are distinguished from absent ones and partial totals or rosters are never trusted", { tags: ["model.why-not", "model.cost-limit"] }, async () => {
  const accountsOnly = supplyModule("p4-accounts", async () => ({ accounts: () => [work, own] }), { accounts: true });
  const workingUsage = supplyModule("p4-usage-ok", async () => ({ used: () => 0 }), { used: true });
  const brokenUsageStart = supplyModule("p4-usage-fail", async () => { throw new Error("usage failed"); }, { used: true });

  const partial = await open({ modules: [model, accountsOnly, workingUsage, brokenUsageStart] });
  await partial.press(choose, { model: opus.model, level: opus.level });
  await partial.press(chooseAccount, { account: work.account });
  await partial.ready();
  const partialStatus = await partial.ask();
  strictEqual(why(partialStatus), "usage-off");
  strictEqual(partialStatus.terms?.month.used, null);
  strictEqual(/this version/i.test(partialStatus.blocked!.says.en), false);
  strictEqual(/这个版本/.test(partialStatus.blocked!.says.zh), false);
  match(partialStatus.blocked!.says.en, /try again/i);
  match(partialStatus.blocked!.says.zh, /再试/);

  if (!(modelModule as { readonly gives?: readonly { readonly id: string }[] }).gives?.some(one => one.id === "model.used")) {
    const absentUsage = await open({ modules: [model, accountsOnly] });
    await absentUsage.press(choose, { model: opus.model, level: opus.level });
    await absentUsage.press(chooseAccount, { account: work.account });
    await absentUsage.ready();
    const absentUsageStatus = await absentUsage.ask();
    strictEqual(why(absentUsageStatus), "usage-off");
    match(absentUsageStatus.blocked!.says.en, /this version/i);
    match(absentUsageStatus.blocked!.says.zh, /这个版本/);
  }

  const brokenAccounts = supplyModule("p4-accounts-fail", async () => { throw new Error("accounts failed"); }, { accounts: true });
  const failedAcc = await open({ modules: [model, workingUsage, brokenAccounts] });
  const failedAccStatus = await failedAcc.ask();
  strictEqual(why(failedAccStatus), "accounts-off");
  strictEqual(/this version/i.test(failedAccStatus.blocked!.says.en), false);
  strictEqual(/这个版本/.test(failedAccStatus.blocked!.says.zh), false);
  match(failedAccStatus.blocked!.says.en, /try again/i);
  match(failedAccStatus.blocked!.says.zh, /请稍后再试/);

  const partialAccountsA = supplyModule("p4-part-a", async () => ({ accounts: () => [work] }), { accounts: true });
  const partialAccountsB = supplyModule("p4-part-b", async () => { throw new Error("second source failed"); }, { accounts: true });
  const base = await agreed();
  await base.press(chooseAccount, { account: own.account });
  await base.ready();
  await base.here.close();
  const partialRoster = await open({ modules: [model, partialAccountsA, partialAccountsB, workingUsage], on: base.here });
  const rosterStatus = await partialRoster.ask();
  strictEqual(why(rosterStatus), "accounts-off");
  strictEqual(/this version/i.test(rosterStatus.blocked!.says.en), false);
  await partialRoster.here.close();
  const restored = await open({ on: base.here });
  strictEqual(why(await restored.ask()), null);
});

test("point 5: a historical shared monthly limit on disk can never lift this device's limit", { tags: ["model.cost-limit"] }, async () => {
  for (const [shared, expected] of [[500, 20], [0, 20], [5, 5]] as const) {
    const legacyLimit = { ...monthLimit, for: "person" as const };
    const legacyContract = contract({ id: "model", name: { zh: "模型", en: "Models" }, settings: [legacyLimit] });
    const legacyModel: Module = { of: legacyContract, load: async () => ({ default: implement(legacyContract, () => ({})) }) };
    const seeded = await open({ modules: [legacyModel, sampleAccounts] });
    await seeded.press(updateSettings, { for: "person", set: { "model.month-limit": shared } });
    await seeded.here.close();

    const reopened = await open({ on: seeded.here });
    for (const one of [work, own]) await reopened.press(putAccount, put(one));
    await reopened.press(choose, { model: opus.model, level: opus.level });
    await reopened.press(chooseAccount, { account: work.account });
    await reopened.ready();
    strictEqual((await reopened.ask()).terms?.month.limit, expected);
    await reopened.press(updateSettings, { for: "device", set: { "model.month-limit": 50 } });
    strictEqual((await reopened.ask()).terms?.month.limit, 50);
    await reopened.press(updateSettings, { for: "device", set: { "model.month-limit": null } });
    strictEqual((await reopened.ask()).terms?.month.limit, expected);
  }
});

test("point 6: duplicate account IDs or more than 100 accounts are refused as unreadable in both list and status", { tags: ["model.why-not"] }, async () => {
  const duplicate = supplyModule("dup-accounts", async () => ({
    accounts: () => [work, { ...work, state: "missing" }],
    used: () => 0,
  }), { accounts: true, used: true });
  const oversized = supplyModule("many-accounts", async () => ({
    accounts: () => Array.from({ length: 101 }, (_, i) => ({ ...work, account: `account:k${i}` as const, label: `Key ${i}` })),
    used: () => 0,
  }), { accounts: true, used: true });
  for (const bad of [duplicate, oversized]) {
    const { world, orbit, press, ask } = await open({ modules: [model, bad] });
    await press(choose, { model: opus.model, level: opus.level });
    const listed = (await world.finish(orbit.me.call(listAccounts, {}))).out;
    const state = await ask();
    strictEqual(why(listed), "accounts-unreadable");
    strictEqual(why(state), "accounts-unreadable");
    deepStrictEqual(listed.blocked, state.blocked);
    deepStrictEqual(listed.accounts, []);
  }
});

test("point 6: createConsent declares shown: true and succeeds through dry-run preview and plan confirmation", { tags: ["model.disclosure"] }, async () => {
  strictEqual((createConsent as { readonly shown?: unknown }).shown, true);
  const { world, orbit, press, ask } = await open();
  await press(putAccount, put(work));
  await press(choose, { model: opus.model, level: opus.level });
  await press(chooseAccount, { account: work.account });
  const before = await ask();
  ok(before.terms);
  const input = { account: before.terms.account, model: before.terms.model, notice: before.terms.notice };
  const preview = await world.finish(orbit.me.call(createConsent, input, { dry: true }));
  ok(preview.plan?.seal);
  await world.finish(orbit.me.call(createConsent, input, { press: orbit.press(), plan: preview.plan.seal }));
  strictEqual(why(await ask()), null);
});

test("point 1: an observed removal blocks immediately before cleanup commits and never overwrites a newer deliberate choice or consent", { tags: ["model.account-in-use", "model.disclosure"] }, async () => {
  let missingLeft = 0;
  const blinking = supplyModule("deliberate-accounts", async () => ({
    accounts: () => {
      if (missingLeft > 0) { missingLeft -= 1; return []; }
      return [work];
    },
    used: () => 0,
  }), { accounts: true, used: true });
  const first = await open({ modules: [model, blinking] });
  await first.press(choose, { model: opus.model, level: opus.level });
  await first.press(chooseAccount, { account: work.account });
  await first.ready();

  first.here.local.fails = 1;
  missingLeft = 1;
  const gone = (await first.orbit.me.call(status, {})).out;
  strictEqual(why(gone), "account-gone");
  strictEqual(why((await first.orbit.me.call(status, {})).out), "account-gone");
  await first.world.run();
  strictEqual(why(await first.ask()), "account-gone");

  await first.press(chooseAccount, { account: work.account });
  strictEqual(why(await first.ask()), "consent");
  await first.ready();
  await first.world.finish(first.orbit.me.call(forgetGone, { what: "consents" }));
  await first.world.finish(first.orbit.me.call(forgetGone, { what: "payers" }));
  strictEqual(why(await first.ask()), null);
  await first.here.close();
  const reopened = await open({ modules: [model, blinking], on: first.here });
  strictEqual(why(await reopened.ask()), null);
});

test("point 1: after a crash between commits, a deliberate re-choice before payer cleanup is preserved and still demands fresh consent", { tags: ["model.account-in-use", "model.disclosure"] }, async () => {
  let missingLeft = 0;
  const blinking = supplyModule("crash-rechoose", async () => ({
    accounts: () => {
      if (missingLeft > 0) { missingLeft -= 1; return []; }
      return [work];
    },
    used: () => 0,
  }), { accounts: true, used: true });
  const first = await open({ modules: [model, blinking] });
  await first.press(choose, { model: opus.model, level: opus.level });
  await first.press(chooseAccount, { account: work.account });
  await first.ready();

  const origRename = first.here.local.rename.bind(first.here.local);
  let crashed = false;
  first.here.local.rename = async (from: string, to: string) => {
    await origRename(from, to);
    if (!crashed && to === "kernel/device.model.consents") {
      crashed = true;
      first.here.cut("killed");
    }
  };
  missingLeft = 1;
  strictEqual(why(await first.ask()), "account-gone");

  const reopened = await open({ modules: [model, blinking], on: first.here });
  await reopened.press(chooseAccount, { account: work.account });
  await reopened.world.finish(reopened.orbit.me.call(forgetGone, { what: "payers" }));
  strictEqual(why(await reopened.ask()), "consent");
  await reopened.ready();
  strictEqual(why(await reopened.ask()), null);
});

test("point 3: repeated calls to a silent worker all return catalogue-off instead of too-long", { tags: ["model.why-not"] }, async () => {
  const { ask, fake } = await open({ worker: api => { api.onMessage(() => {}); } });
  const first = await ask();
  const second = await ask();
  strictEqual(why(first), "catalogue-off");
  strictEqual(why(second), "catalogue-off");
  match(first.blocked!.says.en, /try again/i);
  match(second.blocked!.says.zh, /请稍后再试/);
  strictEqual(fake.started.length, 2);
  strictEqual(fake.terminated.length, 2);
});

test("coord-agent-2 decision: model.longest-answer defaults to 16,000 tokens, explains tokens, cut and stopped counting, and 0 lets the model decide", { tags: ["model.longest-answer"] }, async () => {
  strictEqual(longestAnswer.normal, 16_000);
  match(longestAnswer.what.en, /small piece of text/i);
  match(longestAnswer.what.en, /cut/i);
  match(longestAnswer.what.en, /stopped/i);
  match(longestAnswer.what.en, /0.*decide/i);
  match(longestAnswer.what.zh, /一小段文字/);
  match(longestAnswer.what.zh, /截断/);
  match(longestAnswer.what.zh, /停止/);
  match(longestAnswer.what.zh, /0.*由模型决定/);

  const { press, ask } = await agreed();
  strictEqual((await ask()).terms?.answer, 16_000);
  await press(updateSettings, { for: "person", set: { "model.longest-answer": 0 } });
  strictEqual((await ask()).terms?.answer, null);
});
