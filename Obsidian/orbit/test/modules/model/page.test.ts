import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { accounts, authModule, connecting, deleteAccount, keyEntry, newKey, type AccountKey, type KeyEntry } from "../../../src/contracts/auth.ts";
import { accountsPart, consents, choose, chooseAccount, choosing, createConsent, listAccounts, listModels, modelModule, reading, spending, status } from "../../../src/contracts/model.ts";
import { modelDoor, type ModelDoor } from "../../../src/contracts/door.ts";
import { net, secrets, workers } from "../../../src/contracts/services.ts";
import { offer, Orbit, settingsParts, type AnyOperation, type Line, type Press } from "../../../src/kernel/index.ts";
import { modules as own } from "../../../src/modules/index.ts";
import { dialogFor, onlyPayer } from "../../../src/modules/model/next.ts";
import { linesOf, localRemoveName, searchAction } from "../../../src/modules/model/page.ts";
import { sampleKeys, StandInProviders } from "../../kit/accounts.ts";
import { modelHost, listsModels } from "../../kit/models.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { neon } from "./pi.ts";

test("the monthly usage row, button and dialog carry one name in both languages", { tags: ["model.usage"] }, () => {
  const lines = linesOf({
    now: { choice: null, terms: null, blocked: null },
    kept: { accounts: [], blocked: null }, payers: { accounts: [], blocked: null }, models: { models: [], blocked: null },
    usage: { month: "2026-12", limit: 0, cost: 1, lines: [
      { model: neon.model, name: "Neon", account: null, label: null, requests: 1, read: 1, written: 1, cost: 1, atMost: 0 },
    ] },
  });
  const row = lines.find(one => one.id === "model.spent");
  ok(row?.kind === "row" && row.control && "act" in row.control && row.control.act);
  const action = row.control.act;
  ok("opens" in action && action.opens === spending);
  deepStrictEqual(row.name, { zh: "本月用量", en: "This month’s usage" });
  deepStrictEqual(action.name, row.name);
  deepStrictEqual(spending.name, row.name);
});

test("the local model removal action says before the press whether the file stays for another member or is freed, in both languages", { tags: ["model.search-models"] }, () => {
  const shared = localRemoveName(325_000_000, true), last = localRemoveName(325_000_000, false);
  match(shared.zh, /只移除我的选择.*模型文件留给其他成员/);
  match(shared.en, /Remove only my choice.*model file kept for another member/);
  match(last.zh, /移除本机模型.*释放 325\.0 MB/);
  match(last.en, /Remove local model.*free 325\.0 MB/);
});

const real = own.filter(({ of }) => of === authModule || of === modelModule), google: string = sampleKeys.google, second = "AIza-sample-0002-not-a-key";

/** The part as the page of the settings has it, on the real modules. */
async function open(form: "computer" | "phone" | "tablet" = "computer", withKeys = true) {
  const device = form === "computer" ? "computer" : "phone";
  const world = new World(11), here = new Device(world, real), end = new AbortController(), providers = new StandInProviders(), raw = new Map<string, string>();
  providers.accepted.add(second);
  const web = createFakeNet({ signal: end.signal, handler: (request, signal) => providers.answer(request, signal) }), fake = createFakeWorkers({ signal: end.signal });
  fake.register("alphaino", listsModels);
  const keychain = { get: async (name: string) => raw.get(name), set: async (name: string, value: string | null) => { if (value === null) raw.delete(name); else raw.set(name, value); } };
  const orbit = here.orbit = await world.finish(Orbit.open(here.host(), real, { ...here.setup(), environment: { device }, services: [offer(net, web.service), ...withKeys ? [offer(secrets, keychain)] : [], offer(workers, fake.service), modelHost(end.signal, form)] }));
  await world.finish(orbit.caughtUp());
  let lines: readonly Line[] = [], entry: KeyEntry | undefined, door: ModelDoor | undefined;
  const settle = async () => { for (let turn = 0; turn < 20; turn++) { await world.run(); await new Promise(setImmediate); } };
  const stay = orbit.stay(orbit.me, end.signal);
  stay.items(keyEntry, ([item]) => { void item?.load().then(one => { entry = one; }); });
  stay.items(modelDoor, ([item]) => { void item?.load().then(one => { door = one; }); });
  stay.items(settingsParts, items => { void items.find(one => one.id === accountsPart.id)?.load().then(draw => { draw(stay, next => { lines = next; }); }); });
  await settle();
  const press = async (operation: AnyOperation, input: unknown, more: object = {}) => { await world.finish(orbit.me.call(operation, input, { press: orbit.press(), ...more })); await settle(); };
  const state = () => { const line = lines.find(one => one.kind === "state"); return line?.kind === "state" ? line : undefined; }, next = () => { const now = state(); return now?.tone === "good" ? undefined : now; };
  const ways = () => { const now = next(); return now ? [...now.act ? [now.act] : [], ...now.or ?? []] : []; };
  return {
    world, orbit, web, providers, settle, press, next, ways,
    lines: () => lines,
    says: () => { const now = next(); return now ? `${now.name.en}. ${now.says!.en}` : null; },
    names: () => ways().map(({ name }) => name?.en),
    settings: () => lines.filter(one => one.kind === "row" && !["model.connect", "model.vectors", "model.ranking"].includes(one.id)).map(({ id }) => id),
    blocked: async () => (await world.finish(orbit.me.call(status, {}))).out.blocked,
    payers: async () => (await world.finish(orbit.me.call(listAccounts, {}))).out.accounts,
    rows: () => lines.flatMap(one => one.kind === "item" ? [[one.name.en, one.beside?.en]] : []),
    async take(way: Press) { if ("opens" in way) throw new Error("it opens a dialog"); await press(way.by, way.input); },
    async connect(label: string, key = google) { const made = await world.finish(entry!.connect({ provider: "google", label, key }, { caller: orbit.me, press: orbit.press() })); await settle(); return made.account; },
    ask: () => world.finish(door!.terms({}, end.signal)),
    remove: (account: AccountKey) => press(deleteAccount, { account }),
    async agree() {
      const { terms } = (await world.finish(orbit.me.call(status, {}))).out, input = { account: terms!.account, model: terms!.model, notice: terms!.notice };
      const { plan } = await world.finish(orbit.me.call(createConsent, input, { dry: true }));
      await press(createConsent, input, { plan: plan!.seal });
    },
  };
}

for (const form of ["computer", "phone", "tablet"] as const) test(`the page on a ${form} leads from nothing to an answer, one thing to do at a time`, { tags: ["model.why-not", "model.choose"] }, async () => {
  const it = await open(form);
  match(it.says()!, /No model account connected yet/);
  const [first] = it.ways();
  ok(first && "opens" in first && first.opens === connecting);
  strictEqual(it.lines().length, 1);
  await it.connect("Work");
  if (form !== "computer") {
    for (const [work, model] of [["vectors", "google/gemini-embedding-2"], ["ranking", "google/gemini-decision-1"]] as const) {
      ok(!it.lines().some(line => line.id === "model." + work));
      deepStrictEqual((await it.world.finish(it.orbit.me.call(listModels, { work }))).out.models, []);
      const { out } = await it.world.finish(it.orbit.me.call(status, { work, model }));
      strictEqual(out.blocked?.why, "not-on-phone");
      strictEqual(out.terms, null);
      await rejects(it.press(choose, { work, model }), { code: "gone" });
    }
  }
  deepStrictEqual([it.says(), it.names(), it.rows()], ["No model chosen yet. Your agents can answer once a model is chosen.", ["Choose a model"], [["Work", "Google, ready"]]]);
  await it.press(choose, { model: neon.model, level: neon.level });
  deepStrictEqual([it.names(), it.settings()], [["Pay with “Work”", "Choose a model"], ["model.answers", "model.thinks"]]);
  await it.take(it.ways()[0]!);
  const [read] = it.ways();
  ok(read && "opens" in read && read.opens === reading);
  await it.agree();
  deepStrictEqual([it.next(), it.settings(), it.rows()], [undefined, ["model.answers", "model.thinks", "model.pays", "model.receives"], [["Work", "Google, in use"]]]);
});

test("connecting, choosing and agreeing follow each other, and only the one account there is pays without being chosen", { tags: ["model.why-not", "model.account-in-use", "model.disclosure"] }, async () => {
  const it = await open(), next = async () => dialogFor(await it.blocked()), payer = async () => onlyPayer(await it.blocked(), "google", await it.payers(), account => [...it.orbit.me.all(consents)].some(row => row.account === account && row.notice));
  const work = await it.connect("Work"), { models } = (await it.world.finish(it.orbit.me.call(listModels, {}))).out;
  const first = new Map(models.toReversed().map(({ provider, model }) => [provider, model]));
  deepStrictEqual(["anthropic", "google", "openai"].map(name => first.get(name)), ["anthropic/claude-opus-5-5", "google/gemini-4-argon", "openai/gpt-6.2-sol"], "the usual model of each provider comes first");
  ok(first.has("deepseek"), "additional providers remain selectable");
  deepStrictEqual([await next() === choosing, await payer()], [true, null]);
  await it.press(choose, { model: neon.model, level: neon.level });
  strictEqual(await payer(), work);
  const home = await it.connect("Home", second);
  strictEqual(await payer(), null, "between two the person chooses");
  await it.remove(home);
  const before = it.providers.asked.length;
  await it.press(chooseAccount, { account: work });
  strictEqual(await next(), reading);
  await rejects(it.ask(), { code: "consent" });
  deepStrictEqual([it.providers.asked.length, it.providers.answers.length], [before, 0], "nothing leaves the device before he agrees");
  await it.agree();
  strictEqual(await next(), null);
  strictEqual((await it.ask()).account, work);
  const other = await it.connect("Home", second);
  await it.remove(work);
  deepStrictEqual([await next(), await payer()], [null, other], "its terms are still to be read, and they name it");
  await it.press(chooseAccount, { account: other });
  await it.agree();
  const third = await it.connect("Work");
  await it.press(chooseAccount, { account: third });
  await it.remove(third);
  strictEqual(await payer(), null, "he agreed to it long ago, so nothing would tell him that it pays now");
});

test("semantic search and ranking have distinct settings and switching one off leaves chat unchanged", { tags: ["model.search-models", "model.disclosure"] }, async () => {
  const it = await open();
  const account = await it.connect("Search");
  await it.press(chooseAccount, { account });
  await it.press(choose, { model: neon.model, level: neon.level });
  const action = (id: string) => {
    const line = it.lines().find(one => one.id === id);
    ok(line?.kind === "row" && line.control && "act" in line.control && line.control.act);
    if (id === "model.vectors") deepStrictEqual(line.name, { zh: "语义搜索", en: "Semantic search" });
    return line.control.act;
  };
  for (const work of ["vectors", "ranking"]) {
    const select = action("model." + work);
    ok("opens" in select && select.opens === choosing);
    deepStrictEqual(select.input, { work });
  }
  await it.press(choose, { model: "google/gemini-embedding-2", work: "vectors" });
  const line = it.lines().find(one => one.id === "model.vectors");
  ok(line?.kind === "state" && line.tone === "warn");
  const review = line.act, off = line.or?.at(-1);
  ok(review && "opens" in review && review.opens === reading);
  deepStrictEqual(review.input, { work: "vectors" });
  const { out: selected } = await it.world.finish(it.orbit.me.call(status, { work: "vectors" }));
  const says = { zh: "已达到限额。", en: "Monthly limit reached." };
  const limited = searchAction("vectors", { ...selected, blocked: { why: "month-limit", says } });
  ok(limited.kind === "state" && limited.says === says);
  ok(![limited.act, ...limited.or ?? []].some(act => act && "opens" in act && act.opens === reading), "what it sends is no matter while the limit is reached");
  deepStrictEqual(limited.act?.input, { page: "agents", setting: "model.month-limit" });
  deepStrictEqual(limited.act?.name, { zh: "修改限额", en: "Change limit" });
  ok(off);
  await it.take(off);
  deepStrictEqual(action("model.vectors").input, { work: "vectors" });
  const { out } = await it.world.finish(it.orbit.me.call(status, {}));
  strictEqual(out.choice?.model, neon.model);
});

test("after the account in use is removed the others are offered by name, and none pays by itself", { tags: ["auth.remove-account", "model.account-in-use"] }, async () => {
  const it = await open(), work = await it.connect("Work"), home = await it.connect("Home", second);
  await it.press(choose, { model: neon.model, level: neon.level });
  await it.take(it.ways()[0]!);
  await it.agree();
  await it.remove(work);
  match(it.says()!, /“Work” was removed\. Choose which account to use at Google/);
  deepStrictEqual([it.names(), it.rows()], [["Pay with “Home”", "Choose a model"], [["Home", "Google, ready"]]]);
  await it.take(it.ways()[0]!);
  match(it.says()!, /You have to agree first/);
  await it.remove(home);
  match(it.says()!, /“Home” was removed, and this device has no other account at Google/);
  deepStrictEqual([it.names(), it.rows()], [["Connect an account"], []]);
});

test("a refused key and a check without a network each say what to do next", { tags: ["auth.key-check", "model.why-not"] }, async () => {
  const it = await open(), work = await it.connect("Work");
  await it.press(choose, { model: neon.model, level: neon.level });
  await it.take(it.ways()[0]!);
  it.providers.accepted.delete(google);
  const row = it.lines().find(one => one.kind === "item"), check = row?.kind === "item" ? row.acts!.find(({ name }) => name?.en === "Check again") : undefined;
  await it.take(check!);
  match(it.says()!, /Google refuses the key of “Work”/);
  const [again] = it.ways();
  ok(again && "opens" in again && again.opens === newKey);
  deepStrictEqual(again.input, { account: work });
  const blind = await open();
  blind.web.setOnline(false);
  await blind.connect("Work");
  await blind.press(choose, { model: neon.model, level: neon.level });
  await blind.take(blind.ways()[0]!);
  match(blind.says()!, /can't use the network now, so “Work” couldn't be checked/);
  blind.web.setOnline(true);
  strictEqual(blind.names()[0], "Check again");
  await blind.take(blind.ways()[0]!);
  match(blind.says()!, /You have to agree first/);
});

test("no line of the page holds a key, and without secure storage the only line explains why", { tags: ["auth.api-key"] }, async () => {
  const it = await open();
  await it.connect("Work");
  strictEqual(it.orbit.me.all(accounts)[Symbol.iterator]().next().done, false);
  ok(!JSON.stringify(it.lines()).includes(google));
  const phone = await open("phone", false);
  match(phone.says()!, /can't keep a key safely/);
  deepStrictEqual([phone.lines().length, phone.names(), phone.providers.asked.length], [1, [], 0]);
});

test("the row of an account can be used by its name, and choosing a model opens its dialog", { tags: ["model.account-in-use"] }, async () => {
  const it = await open();
  await it.connect("Work");
  await it.connect("Home", second);
  await it.press(choose, { model: neon.model, level: neon.level });
  const row = it.lines().find(one => one.kind === "item" && one.name.en === "Home"), way = row?.kind === "item" ? row.acts!.find(({ name }) => name?.en === "Pay with “Home”") : undefined;
  await it.take(way!);
  deepStrictEqual(it.rows().sort(), [["Home", "Google, in use"], ["Work", "Google, ready"]]);
  const pays = it.lines().find(one => one.id === "model.pays"), answers = it.lines().find(one => one.id === "model.answers");
  ok(pays?.kind === "row" && pays.control && "choose" in pays.control && pays.control.choose.length === 2);
  ok(answers?.kind === "row" && answers.control && !("choose" in answers.control) && answers.control.act && "opens" in answers.control.act && answers.control.act.opens === choosing);
});
