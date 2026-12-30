import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { choices, choose, chooseAccount, consents, createConsent, deleteConsent, listAccounts, listModels, longestAnswer, modelModule, monthLimit, status, supplies, theChoice, type Blocked, type Supply, type SupplyRole } from "../../../src/contracts/model.ts";
import { workers } from "../../../src/contracts/services.ts";
import { contract, give, implement, offer, Orbit, undo, updateSettings, type AnyOperation, type Module, type Of } from "../../../src/kernel/index.ts";
import { modelHost, listsModels, putAccount, removeAccount, sampleAccounts, spend } from "../../kit/models.ts";
import { createFakeWorkers, type FakeWorkerBehavior } from "../../kit/services/workers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { googleOwn as own, googleWork as work, neon } from "./pi.ts";

const model: Module = { of: modelModule, load: () => import("../../../src/modules/model/index.ts") };
interface Setting { readonly modules?: readonly Module[]; readonly worker?: FakeWorkerBehavior; readonly device?: "computer" | "phone"; readonly on?: Device; readonly maxActive?: number }

async function open({ modules = [model, sampleAccounts], worker = listsModels, device = "computer", on, maxActive }: Setting = {}) {
  const here = on ?? new Device(new World(7), modules), { world } = here, end = new AbortController();
  const fake = createFakeWorkers({ signal: end.signal, ...(maxActive !== undefined && { maxActive }) });
  fake.register("alphaino", worker);
  const orbit = await world.finish(Orbit.open(here.host(), modules, { ...here.setup(), environment: { device }, services: [offer(workers, fake.service), modelHost(end.signal, device)] }));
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
  await it.press(choose, { model: neon.model, level: neon.level });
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
  const { out } = await world.finish(orbit.me.call(listModels, { find: "gemini 4 neon" }));
  deepStrictEqual(out.models.map(one => [one.model, why(one)]), [[neon.model, "accounts-off"], ["openrouter/" + neon.model, "accounts-off"]]);
});

test("a person goes from nothing chosen to agreed terms, one named step at a time", { tags: ["model.choose"] }, async () => {
  const { ask, press, ready } = await open();
  await press(putAccount, put(work));
  strictEqual(why(await ask()), "no-choice");
  await press(choose, { model: neon.model, level: "high" });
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
  deepStrictEqual([why(gone), gone.terms, gone.choice], ["account-gone", null, neon]);
  const { out } = await world.finish(orbit.me.call(listAccounts, { provider: "google" }));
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
  await rejects(world.finish(orbit.me.call(createConsent, { account: work.account, model: neon.model, notice: terms.notice }, { dry: true })), code("changed"));
  await ready();
  strictEqual(why(await ask()), null);
});

test("agents read, but only a person’s press chooses who pays or permits sending", { tags: ["model.disclosure"] }, async () => {
  const { world, orbit, terms } = await agreed(), agent = orbit.as({ person: "me", agent: { id: "alphaino", name: "AlphainO" } } as never, "tool");
  strictEqual((await world.finish(agent.call(status, {}))).out.terms?.name, "Gemini 4 Neon");
  const consentInput = { account: work.account, model: neon.model, notice: terms.notice };
  const preview = await world.finish(orbit.me.call(createConsent, consentInput, { dry: true }));
  ok(preview.plan?.seal);
  const calls = [
    [chooseAccount, { account: own.account }, {}],
    [createConsent, consentInput, { plan: preview.plan.seal }],
  ] as const;
  for (const [operation, input, options] of calls) {
    await rejects(world.finish(agent.call(operation as AnyOperation, input, options)), code("person-only"));
    await rejects(world.finish(orbit.me.call(operation as AnyOperation, input, options)), code("person-only"));
  }
});

test("Undo restores no choice after the agent’s first selection and leaves the model selectable", { tags: ["model.choose"] }, async () => {
  const { world, orbit, ask } = await open();
  const agent = orbit.as({ person: orbit.me.by.person, agent: { id: "alphaino" } }, "tool");
  const input = { model: neon.model, level: neon.level };
  const chosen = await world.finish(agent.call(choose, input));
  await world.finish(orbit.me.call(choose, chosen.out.back));
  strictEqual(why(await ask()), "no-choice");
  await world.finish(orbit.me.call(choose, input));
  deepStrictEqual((await ask()).choice, neon);
});

test("an agent can choose a model and withdraw consent but the next question needs a fresh yes", { tags: ["model.choose", "model.disclosure"] }, async () => {
  const { world, orbit, ask, terms } = await agreed({ device: "phone" });
  const agent = orbit.as({ person: orbit.me.by.person, agent: { id: "alphaino" } }, "tool");
  const before = orbit.me.get(choices, theChoice)!;
  const change = await world.finish(agent.call(choose, { model: "google/gemini-2.5-flash", level: "high" }, { expect: before.$.revision }));
  strictEqual((await ask()).choice?.model, "google/gemini-2.5-flash");
  await world.finish(orbit.me.call(choose, change.out.back, { expect: orbit.me.get(choices, theChoice)!.$.revision }));
  strictEqual(why(await ask()), null);
  const row = [...orbit.me.all(consents)][0]!;
  await world.finish(agent.call(deleteConsent, { account: work.account }, { expect: row.$.revision }));
  strictEqual(why(await ask({ seal: terms.seal })), "consent");
  await rejects(world.finish(agent.call(undo, { act: orbit.me.get(consents, row.key)!.$.last.act })), code("missing"));
  strictEqual(why(await ask()), "consent");
});

test("an agent cannot restore a person's withdrawn consent through the grant or through Undo", { tags: ["model.disclosure"] }, async () => {
  const { world, orbit, press, ask, terms } = await agreed();
  const agent = orbit.as({ person: orbit.me.by.person, agent: { id: "alphaino" } }, "tool");
  await press(deleteConsent, { account: terms.account });
  const row = [...orbit.me.all(consents)][0]!;
  await rejects(world.finish(agent.call(undo, { act: row.$.last.act })), code("missing"));
  const input = { account: terms.account, model: terms.model, notice: terms.notice };
  const preview = await world.finish(orbit.me.call(createConsent, input, { dry: true }));
  await rejects(world.finish(agent.call(createConsent, input, { press: orbit.press(), plan: preview.plan!.seal })), code("person-only"));
  strictEqual(why(await ask()), "consent");
});

test("a model or level that is not offered cannot be chosen, and the old choice stays", { tags: ["model.choose"] }, async () => {
  const { press, ask } = await agreed();
  await rejects(press(choose, { model: "google/gemini-nowhere", level: "high" }), code("gone"));
  await rejects(press(choose, { model: "openai/gpt-5-decision" }), code("gone"));
  await rejects(press(choose, { model: neon.model, level: "off" }), code("level"));
  await rejects(press(choose, { model: neon.model }), code("level"));
  await rejects(press(chooseAccount, { account: "account:nobody" }), code("gone"));
  deepStrictEqual((await ask()).choice, neon);
});

test("the two limits count at the next look on this device", { tags: ["model.cost-limit", "model.longest-answer"] }, async () => {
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

test("on a phone the payer, consent and both limits govern the next request", { tags: ["model.why-not", "model.disclosure", "model.cost-limit", "model.longest-answer"] }, async () => {
  const { orbit, world, press, ask, terms } = await agreed({ device: "phone" });
  const { out } = await world.finish(orbit.me.call(listAccounts, { provider: "google" }));
  deepStrictEqual(out.accounts.filter(one => one.inUse).map(one => one.account), [terms.account]);
  await press(updateSettings, { for: "device", set: { "model.month-limit": 3 } });
  await press(updateSettings, { for: "person", set: { "model.longest-answer": 2_000 } });
  const now = await ask();
  deepStrictEqual([now.terms?.month.limit, now.terms?.answer, why(now)], [3, 2_000, null]);
  await press(deleteConsent, { account: terms.account });
  strictEqual(why(await ask()), "consent");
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
    await press(choose, { model: neon.model, level: neon.level });
    const listed = (await world.finish(orbit.me.call(listAccounts, {}))).out;
    const state = await ask();
    strictEqual(why(listed), "accounts-unreadable");
    strictEqual(why(state), "accounts-unreadable");
    deepStrictEqual(listed.blocked, state.blocked);
    deepStrictEqual(listed.accounts, []);
  }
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
    await press(choose, { model: neon.model, level: neon.level });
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
    await press(choose, { model: neon.model, level: neon.level });
    const listed = (await world.finish(orbit.me.call(listAccounts, {}))).out;
    const state = await ask();
    strictEqual(why(listed), "accounts-off");
    strictEqual(why(state), "accounts-off");
    strictEqual(/this version/i.test(state.blocked!.says.en), false);
    strictEqual(/这个版本/.test(state.blocked!.says.zh), false);
  }
});

test("createConsent refuses when the account differs from the paying account in use", { tags: ["model.disclosure"] }, async () => {
  const { world, orbit, press, ask } = await open();
  for (const one of [work, own]) await press(putAccount, put(one));
  await press(choose, { model: neon.model, level: neon.level });
  await press(chooseAccount, { account: work.account });
  const before = await ask();
  ok(before.terms);
  await rejects(world.finish(orbit.me.call(createConsent, { account: own.account, model: neon.model, notice: before.terms.notice }, { dry: true })), code("changed"));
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

test("a list of accounts that reads empty for a moment refuses then, writes nothing and ends no yes", { tags: ["model.account-in-use", "model.disclosure"] }, async () => {
  const ways: Record<string, (it: Awaited<ReturnType<typeof open>>, notice: string) => Promise<unknown>> = {
    status: async it => why(await it.ask()),
    listAccounts: async it => (await it.world.finish(it.orbit.me.call(listAccounts, {}))).out.accounts.length || "account-gone",
    listModels: async it => why((await it.world.finish(it.orbit.me.call(listModels, { find: "gemini 4 neon" }))).out.models[0]!),
    chooseAccount: it => it.press(chooseAccount, { account: work.account }),
    preview: (it, notice) => it.world.finish(it.orbit.me.call(createConsent, { account: work.account, model: neon.model, notice }, { dry: true })),
  };
  for (const [way, look] of Object.entries(ways)) for (const gap of [1, 2]) {
    let missing = 0;
    const blinking = supplyModule("blinking-accounts", async () => ({ accounts: () => missing > 0 ? (missing -= 1, []) : [work], used: () => 0 }), { accounts: true, used: true });
    const it = await open({ modules: [model, blinking] });
    await it.press(choose, { model: neon.model, level: neon.level });
    await it.press(chooseAccount, { account: work.account });
    const terms = await it.ready(), writes = it.here.local.count.write;
    missing = gap;
    const said = await look(it, terms.notice).catch((error: { readonly code: string }) => error.code);
    if (way !== "status" || gap === 2) ok(said === "account-gone" || said === "gone", `${way} ${gap}: ${String(said)}`);
    missing = 0;
    await it.world.run();
    strictEqual(it.here.local.count.write, writes, way);
    strictEqual(why(await it.ask({ seal: terms.seal })), null, way);
    it.here.cut("killed");
    strictEqual(why(await (await open({ modules: [model, blinking], on: it.here })).ask({ seal: terms.seal })), null, way);
  }
});

test("rows of earlier builds are read: a yes with a turn holds, one that was cleared or stands for a removed payer doesn't", { tags: ["model.disclosure"] }, async () => {
  type Image = { rows: [string, number, number, number[], [string, [number, { value: unknown }][]][], ...unknown[]][] };
  for (const cleared of [false, true]) {
    const { here, terms } = await agreed();
    await here.close();
    const old = (name: string, change: (image: Image) => void) => {
      const prefix = `kernel/device.model.${name}/`;
      let first = true;
      for (const path of here.local.names(prefix)) {
        const image = JSON.parse(here.local.peek(path)!) as Image;
        for (const row of image.rows) row[4].push(["turn", [[row[2], { value: 3 }]]]);
        if (!first) { here.local.put(path, JSON.stringify(image)); continue; }
        first = false;
        change(image);
        const rows = image.rows;
        here.local.put(path, JSON.stringify({ ...image, rows: [rows[0]!] }));
        for (const row of rows.slice(1)) here.local.put(prefix + String(row[0]), JSON.stringify({ ...image, rows: [row] }));
      }
    };
    old("payers", () => {});
    old("consents", ({ rows }) => {
      const gone = structuredClone(rows[0]!), said: Record<string, unknown> = { account: null, model: "payer:google@0123456789", notice: "" };
      gone[0] = "consent:gone:payer";
      gone[4] = gone[4].map(([name, heads]) => [name, heads.map(([at, head]) => [at, { ...head, value: name in said ? said[name] : head.value }])]);
      if (cleared) rows[0]![4] = rows[0]![4].map(([name, heads]) => [name, heads.map(([at, head]) => [at, name === "notice" ? { ...head, value: "" } : head])]);
      rows.push(gone);
    });
    const again = await open({ on: here });
    strictEqual(why(await again.ask({ seal: terms.seal })), cleared ? "consent" : null);
    strictEqual([...again.orbit.me.all(consents)].length, 2);
    if (cleared) strictEqual((await again.ready()).notice, terms.notice);
    await again.press(deleteConsent, { account: work.account });
    strictEqual(why(await again.ask()), "consent");
    deepStrictEqual(again.orbit.problems, []);
  }
});

test("a list that the operation itself couldn't return isn't kept, and the next look asks again", { tags: ["model.choose"] }, async () => {
  let starts = 0;
  const { world, orbit } = await open({ worker: api => listsModels({ ...api, post(message) {
    const copy = structuredClone(message) as { snapshot: { providers: { models: { name: string }[] }[] } };
    if (++starts === 1) copy.snapshot.providers[0]!.models[0]!.name = "L".repeat(201);
    api.post(copy);
  } }) });
  const all = async () => (await world.finish(orbit.me.call(listModels, {}))).out;
  strictEqual(why(await all()), "catalogue-off");
  const second = await all();
  deepStrictEqual([why(second), second.models.length > 50, starts], [null, true, 2]);
});

test("cold status re-reads accounts after awaiting the worker and catches removal or key revision change during that wait", { tags: ["model.why-not", "model.disclosure"] }, async () => {
  for (const mode of ["remove", "rotate"] as const) {
    let current = [work];
    const changing = supplyModule("wait-accounts", async () => ({
      accounts: () => current,
      used: () => 0,
    }), { accounts: true, used: true });
    const first = await open({ modules: [model, changing] });
    await first.press(choose, { model: neon.model, level: neon.level });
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
      strictEqual(why(await reopened.ask({ seal: terms.seal })), null);
    }
  }
});

test("malformed worker reply is not cached and a silent worker returns catalogue-off with retry advice instead of too-long", { tags: ["model.choose", "model.why-not"] }, async () => {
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

test("failed account or usage sources are distinguished from absent ones and partial totals or rosters are never trusted", { tags: ["model.why-not", "model.cost-limit"] }, async () => {
  const accountsOnly = supplyModule("p4-accounts", async () => ({ accounts: () => [work, own] }), { accounts: true });
  const workingUsage = supplyModule("p4-usage-ok", async () => ({ used: () => 0 }), { used: true });
  const brokenUsageStart = supplyModule("p4-usage-fail", async () => { throw new Error("usage failed"); }, { used: true });

  const partial = await open({ modules: [model, accountsOnly, workingUsage, brokenUsageStart] });
  await partial.press(choose, { model: neon.model, level: neon.level });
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
    await absentUsage.press(choose, { model: neon.model, level: neon.level });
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

test("a historical shared monthly limit on disk can never lift this device's limit", { tags: ["model.cost-limit"] }, async () => {
  for (const [shared, expected] of [[500, 20], [0, 20], [5, 5]] as const) {
    const legacyLimit = { ...monthLimit, for: "person" as const };
    const legacyContract = contract({ id: "model", name: { zh: "模型", en: "Models" }, settings: [legacyLimit] });
    const legacyModel: Module = { of: legacyContract, load: async () => ({ default: implement(legacyContract, () => ({})) }) };
    const seeded = await open({ modules: [legacyModel, sampleAccounts] });
    await seeded.press(updateSettings, { for: "person", set: { "model.month-limit": shared } });
    await seeded.here.close();

    const reopened = await open({ on: seeded.here });
    for (const one of [work, own]) await reopened.press(putAccount, put(one));
    await reopened.press(choose, { model: neon.model, level: neon.level });
    await reopened.press(chooseAccount, { account: work.account });
    await reopened.ready();
    strictEqual((await reopened.ask()).terms?.month.limit, expected);
    await reopened.press(updateSettings, { for: "device", set: { "model.month-limit": 50 } });
    strictEqual((await reopened.ask()).terms?.month.limit, 50);
    await reopened.press(updateSettings, { for: "device", set: { "model.month-limit": null } });
    strictEqual((await reopened.ask()).terms?.month.limit, expected);
  }
});

test("duplicate account IDs or more than 100 accounts are refused as unreadable in both list and status", { tags: ["model.why-not"] }, async () => {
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
    await press(choose, { model: neon.model, level: neon.level });
    const listed = (await world.finish(orbit.me.call(listAccounts, {}))).out;
    const state = await ask();
    strictEqual(why(listed), "accounts-unreadable");
    strictEqual(why(state), "accounts-unreadable");
    deepStrictEqual(listed.blocked, state.blocked);
    deepStrictEqual(listed.accounts, []);
  }
});

test("createConsent declares shown: true and succeeds through dry-run preview and plan confirmation", { tags: ["model.disclosure"] }, async () => {
  strictEqual((createConsent as { readonly shown?: unknown }).shown, true);
  const { world, orbit, press, ask } = await open();
  await press(putAccount, put(work));
  await press(choose, { model: neon.model, level: neon.level });
  await press(chooseAccount, { account: work.account });
  const before = await ask();
  ok(before.terms);
  const input = { account: before.terms.account, model: before.terms.model, notice: before.terms.notice };
  const preview = await world.finish(orbit.me.call(createConsent, input, { dry: true }));
  ok(preview.plan?.seal);
  await world.finish(orbit.me.call(createConsent, input, { press: orbit.press(), plan: preview.plan.seal }));
  strictEqual(why(await ask()), null);
});

test("repeated calls to a silent worker all return catalogue-off instead of too-long", { tags: ["model.why-not"] }, async () => {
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

test("a full pool holds the list until a worker is free, and then it is read once", { tags: ["model.choose", "model.why-not"] }, async () => {
  const { world, orbit, fake } = await open({ maxActive: 1 });
  fake.register("held", () => {});
  const hold = new AbortController();
  fake.service.start("held", hold.signal);
  let done = false;
  const pending = orbit.me.call(listModels, {});
  pending.then(() => { done = true; }, () => { done = true; });
  await world.run(world.now + 500);
  strictEqual(done, false, "the list waits while the pool is full");
  deepStrictEqual(fake.started, ["held"]);
  hold.abort();
  const listed = await world.finish(pending);
  strictEqual(why(listed.out), null);
  ok(listed.out.models.length > 50);
  deepStrictEqual(fake.started, ["held", "alphaino"]);
});

test("a wait for a worker has an end and then says the list cannot be read", { tags: ["model.why-not"] }, async () => {
  const { world, orbit, fake } = await open({ maxActive: 1 });
  fake.register("held", () => {});
  const hold = new AbortController();
  fake.service.start("held", hold.signal);
  const at = world.now;
  const listed = await world.finish(orbit.me.call(listModels, {}));
  strictEqual(why(listed.out), "catalogue-off");
  match(listed.out.blocked!.says.en, /try again/i);
  match(listed.out.blocked!.says.zh, /请稍后再试/);
  ok(world.now >= at + 30_000, "the wait ends");
  deepStrictEqual(fake.started, ["held"]);
});

test("cancelling a wait for the list ends it and starts no worker", { tags: ["model.choose", "model.why-not"] }, async () => {
  const { world, orbit, fake } = await open({ maxActive: 1 });
  fake.register("held", () => {});
  const hold = new AbortController();
  fake.service.start("held", hold.signal);
  const stop = new AbortController();
  let done = false;
  const call = orbit.me.call(listModels, {}, { signal: stop.signal });
  call.then(() => { done = true; }, () => { done = true; });
  await world.run(world.now + 100);
  strictEqual(done, false, "the list waits while the pool is full");
  stop.abort();
  await rejects(world.finish(call));
  hold.abort();
  await world.run(world.now + 1_000);
  deepStrictEqual(fake.started, ["held"]);
});

test("the longest answer is 16,000 tokens unless said otherwise, and its help names tokens, thinking, the cut and a smaller limit of the model", { tags: ["model.longest-answer"] }, async () => {
  strictEqual(longestAnswer.normal, 16_000);
  for (const said of [/tokens|small pieces of text/i, /reasoning|thinking/i, /truncat|cut/i, /model-specific caps|model allows fewer/i, /0 to let the model decide|0 lets the model decide/i]) match(longestAnswer.what.en, said);
  for (const said of [/Token|一小段文字/, /思考/, /截断/, /模型自身上限更低|模型自己的上限更小/, /0 表示交由模型自行决定|0 则由模型决定/]) match(longestAnswer.what.zh, said);
  const { press, ask } = await agreed();
  strictEqual((await ask()).terms?.answer, 16_000);
  await press(updateSettings, { for: "person", set: { "model.longest-answer": 0 } });
  strictEqual((await ask()).terms?.answer, null);
});
