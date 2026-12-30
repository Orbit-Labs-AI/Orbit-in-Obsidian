import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { agentModule } from "../../../src/contracts/agent.ts";
import { authModule, connecting, keyEntry, type KeyEntry } from "../../../src/contracts/auth.ts";
import { openSettings } from "../../../src/contracts/config.ts";
import { connectProgram, disconnectProgram, listPrograms, ownPi, piModel, programPaths, programs, scanPrograms, type OwnPi, type PiAccount } from "../../../src/contracts/crew.ts";
import { modelDoor, type ModelDoor } from "../../../src/contracts/door.ts";
import { accountsPart, choose, choosing, createConsent, exchanges, listAccounts, listModels, modelModule, reading, reserveRequest, settingUp, status } from "../../../src/contracts/model.ts";
import { net, processes, secrets, workers, type Processes } from "../../../src/contracts/services.ts";
import { contract, give, implement, offer, Orbit, settingsParts, type AnyOperation, type Line, type Module, type Of, type Press, type Screen, type Stay, type Words } from "../../../src/kernel/index.ts";
import { modules as own } from "../../../src/modules/index.ts";
import { picker, reader } from "../../../src/modules/model/dialogs.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { sampleKeys, StandInProviders } from "../../kit/accounts.ts";
import { listsModels, modelHost } from "../../kit/models.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";

const PI_MODEL = piModel(1, "openai-codex/gpt-5");
const PI_TEXT_ONLY = piModel(1, "openai-codex/gpt-text");
const PI_ACCOUNT = "account:pi-notice-1" as const;
const PI_NOTICE: Words = {
  zh: "你的问题和 Orbit 为回答而读到的笔记会随提问发送；选用它的模型时，AlphainO 也用这个登录回答你，对话、你写给 AlphainO 的说明和附上的图片会一起发送。\n内容发给 OpenAI，经由 Pi，在这台电脑上运行，由你在 Pi 中登录的 ChatGPT (Codex) 订阅承担，不计入每月费用上限。如需停止，请在“设置 → Agent”的“这台电脑上的 Agent 程序”中断开 Pi。\n它在一个空文件夹里运行。它只有 Orbit 的工具，可以在它的 Agent 权限内查阅 Orbit，读不到这台电脑上的其他文件。AlphainO 仍按自己的权限查阅和修改 Orbit。",
  en: "Your questions and the notes that Orbit reads for them are sent. When you choose one of its models, AlphainO answers you with this sign-in too, sending the chat, your instructions and attached pictures.\nThey go to OpenAI, via Pi on this computer, covered by the ChatGPT (Codex) subscription you have signed in to in Pi, outside the monthly limit. To stop, disconnect Pi under Agent programs on this computer in Settings → Agents.\nIt runs in an empty folder. It has only the tools of Orbit: it can look things up in Orbit as far as its agent may, and can’t read other files on this computer. AlphainO still reads and changes Orbit within its own permissions.",
};
const PI_RECEIVES: Words = { zh: "OpenAI，经由 Pi", en: "OpenAI, via Pi" };
const PHONE_BLOCKED: Words = {
  zh: "你在 Pi 中登录的订阅只能在电脑上使用，手机上无法调用；如需在手机上提问，请改选 API 模型。",
  en: "The subscription signed in to Pi only works on a computer, not on a phone. Choose an API model to ask from a phone.",
};

interface FakePiState {
  blocked: Words | null;
  accounts: readonly PiAccount[];
  whyNot: { readonly why: string; readonly says: Words } | null;
}

function makePiAccount(overrides: Partial<PiAccount> = {}): PiAccount {
  return {
    slot: 1,
    provider: "pi-1",
    account: PI_ACCOUNT,
    label: "ChatGPT (Codex)",
    receives: PI_RECEIVES,
    notice: PI_NOTICE,
    models: [
      { model: PI_MODEL, name: "gpt-5", levels: ["low", "medium", "high"], blocked: null, sees: true },
      { model: PI_TEXT_ONLY, name: "gpt-text", levels: ["off"], blocked: null, sees: false },
    ],
    blocked: null,
    ...overrides,
  };
}

function fakePiModule(state: FakePiState, hooks: { emitSetUp?: (stay: Stay) => void }): Module {
  const of = contract({
    id: "agent",
    collections: [programs],
    gives: [give(ownPi, { id: "agent.own-pi-here", feature: "agent.programs", data: {} })],
  });
  return {
    of,
    load: async () => ({
      default: implement(of, context => {
        hooks.emitSetUp = stay => { context.emit(settingUp, null, stay); };
        const api: OwnPi = {
          get blocked() { return state.blocked; },
          accounts(seen) {
            seen.get(programs, "program:pi");
            return state.blocked ? [] : state.accounts;
          },
          whyNot(seen, { model, level, pictures }) {
            seen.get(programs, "program:pi");
            if (state.blocked) return { why: "program-desktop-only", says: state.blocked };
            if (state.whyNot) return state.whyNot;
            const account = state.accounts.find(one => one.models.some(m => m.model === model));
            const found = account?.models.find(m => m.model === model);
            if (!found) return { why: "program-model-gone", says: { zh: "所选模型已不在当前 Pi 登录中。", en: "The chosen model is no longer in this Pi sign-in." } };
            if (level && !found.levels.includes(level)) return { why: "no-level", says: { zh: "不支持该思考档位。", en: "Unsupported thinking level." } };
            if (pictures && pictures > 0 && !found.sees) return { why: "pictures", says: { zh: "这个 Pi 模型不能读取图片。", en: "This Pi model can’t read pictures." } };
            return null;
          },
          terms() { throw new Error("not used in model tests"); },
          async answer() { throw new Error("not used in model tests"); },
        };
        return { gives: { "agent.own-pi-here": api } };
      }),
    }),
  };
}

async function open(options: {
  readonly form?: "computer" | "phone";
  readonly withAuth?: boolean;
  readonly pi?: Partial<FakePiState>;
  readonly opened?: { dialogs: Array<{ id: string; input: unknown }>; settings: unknown[] };
} = {}) {
  const { form = "computer", withAuth = true, pi = {} } = options;
  const piState: FakePiState = {
    blocked: form === "computer" ? null : PHONE_BLOCKED,
    accounts: form === "computer" ? [makePiAccount()] : [],
    whyNot: null,
    ...pi,
  };
  const baseModules = own.filter(({ of }) => of === modelModule || (withAuth && of === authModule));
  const opened = options.opened ?? { dialogs: [], settings: [] };
  const fakeConfig = contract({ id: "config", operations: { open: openSettings } });
  const configMod: Module = {
    of: fakeConfig,
    load: async () => ({
      default: implement(fakeConfig, () => ({
        operations: { open: input => { opened.settings.push(input); } },
      })),
    }),
  };
  const hooks: { emitSetUp?: (stay: Stay) => void } = {};
  const modules = [...baseModules, fakePiModule(piState, hooks), configMod];
  const world = new World(13), here = new Device(world, modules), end = new AbortController();
  const providers = new StandInProviders(), raw = new Map<string, string>();
  const web = createFakeNet({ signal: end.signal, handler: (request, signal) => providers.answer(request, signal) });
  const fake = createFakeWorkers({ signal: end.signal });
  fake.register("alphaino", listsModels);
  const keychain = {
    get: async (name: string) => raw.get(name),
    set: async (name: string, value: string | null) => { if (value === null) raw.delete(name); else raw.set(name, value); },
  };
  let stayRef: Stay | undefined;
  const fakeScreens = {
    host: {} as Screens["host"],
    note: { value: null, peek: () => null, subscribe: () => () => {} },
    stay: () => stayRef!,
    lines: () => [],
    pressed: () => undefined,
    open: async (dialog: { id: string }, input: unknown) => { opened.dialogs.push({ id: dialog.id, input }); },
  } as unknown as Screens;
  const services = [
    offer(net, web.service),
    offer(secrets, keychain),
    offer(workers, fake.service),
    offer(screens, fakeScreens),
    modelHost(end.signal, form),
  ];
  const orbit = here.orbit = await world.finish(Orbit.open(here.host(), modules, {
    ...here.setup(),
    environment: { device: form },
    services,
  }));
  await world.finish(orbit.caughtUp());
  stayRef = orbit.stay(orbit.me, end.signal);
  let lines: readonly Line[] = [], door: ModelDoor | undefined, entry: KeyEntry | undefined;
  const settle = async () => { for (let turn = 0; turn < 20; turn++) { await world.run(); await new Promise(setImmediate); } };
  stayRef.items(modelDoor, ([item]) => { void item?.load().then(one => { door = one; }); });
  stayRef.items(keyEntry, ([item]) => { void item?.load().then(one => { entry = one; }); });
  stayRef.items(settingsParts, items => {
    void items.find(one => one.id === accountsPart.id)?.load().then(draw => { draw(stayRef!, next => { lines = next; }); });
  });
  await settle();
  const press = async <I, O>(operation: AnyOperation & { readonly input: { check(value: unknown, path?: string): I }; readonly output?: { check(value: unknown, path?: string): O } }, input: NoInfer<I>) => {
    const out = await world.finish(orbit.me.call(operation, input, { press: orbit.press() }));
    await settle();
    return out;
  };
  const ask = async (input: Of<typeof status.input> = {}) => (await world.finish(orbit.me.call(status, input))).out;
  const stateLine = () => { const line = lines.find(one => one.kind === "state"); return line?.kind === "state" ? line : undefined; };
  const ways = () => { const now = stateLine(); return now ? [...now.act ? [now.act] : [], ...now.or ?? []] : []; };
  const connectGoogle = async (label = "Work") => {
    const made = await world.finish(entry!.connect({ provider: "google", label, key: sampleKeys.google }, { caller: orbit.me, press: orbit.press() }));
    await settle();
    return made.account;
  };
  return { world, orbit, end, fake, piState, opened, hooks, stay: stayRef, press, ask, lines: () => lines, stateLine, ways, door: () => door!, settle, connectGoogle };
}

test("Pi sign-in models list first with inPlan, choose without starting the catalogue worker, and refuse API door/reserve", { tags: ["model.choose", "model.why-not", "model.cost-limit"] }, async () => {
  const it = await open();
  strictEqual(it.door().chosen(), null);
  const { out: listed } = await it.world.finish(it.orbit.me.call(listModels, {}));
  ok(listed.models.length >= 2);
  strictEqual(listed.models[0]!.model, PI_MODEL);
  strictEqual(listed.models[0]!.inPlan, true);
  strictEqual(listed.models[0]!.provider, "pi-1");
  strictEqual(listed.models[0]!.providerName, "ChatGPT (Codex)");
  strictEqual(listed.models[0]!.seesPictures, true);
  deepStrictEqual(listed.models[0]!.price, { read: 0, written: 0 });
  deepStrictEqual(listed.models[0]!.dearest, { read: 0, written: 0 });
  strictEqual(listed.models[0]!.blocked, null);
  strictEqual(listed.models[1]!.model, PI_TEXT_ONLY);
  strictEqual(listed.models[1]!.seesPictures, false);

  const byPlan = (await it.world.finish(it.orbit.me.call(listModels, { find: "订阅" }))).out.models;
  deepStrictEqual(byPlan.map(m => m.model), [PI_MODEL, PI_TEXT_ONLY]);
  const byCompany = (await it.world.finish(it.orbit.me.call(listModels, { find: "OpenAI" }))).out.models;
  ok(byCompany.some(m => m.model === PI_MODEL), "searching by known company matches the Pi plan model");
  for (const work of ["vectors", "ranking"] as const) {
    const searchListed = (await it.world.finish(it.orbit.me.call(listModels, { work }))).out.models;
    ok(!searchListed.some(m => m.inPlan), `${work} must never include Pi sign-in models`);
    await rejects(it.press(choose, { work, model: PI_MODEL }), { code: "gone" });
  }

  const payers = (await it.world.finish(it.orbit.me.call(listAccounts, {}))).out.accounts;
  deepStrictEqual(payers, [{
    account: PI_ACCOUNT, provider: "pi-1", label: "ChatGPT (Codex)", state: "ready", inUse: true, blocked: null, usedUp: false,
  }]);

  const startedBefore = it.fake.started.length;
  await rejects(it.press(choose, { model: PI_MODEL, level: "enormous" }), { code: "level" });
  const chosen = await it.press(choose, { model: PI_MODEL, level: "medium" });
  strictEqual(it.fake.started.length, startedBefore, "choosing a Pi model does not start the catalogue worker");
  deepStrictEqual(chosen.out.back, { model: null });
  deepStrictEqual(it.door().chosen(), { model: PI_MODEL, level: "medium" });

  const now = await it.ask();
  strictEqual(it.fake.started.length, startedBefore, "status for a Pi model does not start the catalogue worker");
  deepStrictEqual(now, {
    choice: { model: PI_MODEL, name: "gpt-5", level: "medium" },
    terms: null,
    signIn: { account: PI_ACCOUNT, label: "ChatGPT (Codex)", notice: PI_NOTICE, receives: PI_RECEIVES },
    blocked: null,
  });
  strictEqual((await it.ask({ pictures: 1 })).blocked, null);
  strictEqual((await it.ask({ model: PI_TEXT_ONLY, pictures: 1 })).blocked?.why, "pictures");
  strictEqual((await it.ask({ seal: "stale-seal" })).blocked?.why, "changed");

  await rejects(it.world.finish(it.door().terms({}, it.end.signal)), { code: "unsupported-provider" });
  await rejects(it.world.finish(it.door().open({ request: "request:pi-1", seal: "s", signal: it.end.signal, reply() {} })), { code: "unsupported-provider" });
  await rejects(it.press(reserveRequest, { request: "request:pi-1", exchange: "ex-1", model: PI_MODEL, level: "medium", seal: "s", bytes: 100, asked: 100 }), { code: "unsupported-provider" });
  await rejects(it.world.finish(it.orbit.me.call(createConsent, { account: PI_ACCOUNT, model: PI_MODEL, notice: "n" }, { dry: true })), { code: "unsupported-provider" });
  strictEqual([...it.orbit.me.all(exchanges)].length, 0, "no Pi request ever books against monthly API usage");

  await it.press(choose, chosen.out.back);
  strictEqual(it.door().chosen(), null);
  it.end.abort();
});

test("Agents page follows every state of plan-models.md: empty desktop vs phone, Pi connected without model, Pi model active, and signed-out/phone refusals", { tags: ["model.why-not", "model.choose"] }, async () => {
  const emptyDesktop = await open({ pi: { accounts: [] } });
  const emptyState = emptyDesktop.stateLine()!;
  strictEqual(emptyState.name.en, "No model account connected yet");
  match(emptyState.says!.en, /subscription you have signed in to in Pi/);
  match(emptyState.says!.zh, /使用你在 Pi 中登录的订阅/);
  const desktopWays = emptyDesktop.ways();
  ok(desktopWays[0] && "opens" in desktopWays[0] && desktopWays[0].opens === connecting);
  ok(desktopWays[1] && "by" in desktopWays[1] && desktopWays[1].by === openSettings);
  deepStrictEqual(desktopWays[1].input, { page: "agents", setting: programPaths.id });
  strictEqual(desktopWays[1].name?.en, "Use a Pi subscription");
  strictEqual(desktopWays[1].name?.zh, "使用 Pi 订阅");
  emptyDesktop.end.abort();

  const emptyPhone = await open({ form: "phone" });
  const phoneState = emptyPhone.stateLine()!;
  strictEqual(phoneState.name.en, "No model account connected yet");
  ok(!phoneState.says!.en.includes("Pi"), "phone empty state has no word about Pi");
  strictEqual(emptyPhone.ways().length, 1);
  const phoneModels = (await emptyPhone.world.finish(emptyPhone.orbit.me.call(listModels, {}))).out.models;
  ok(!phoneModels.some(m => m.inPlan), "phone picker has no Pi group");
  await rejects(emptyPhone.press(choose, { model: PI_MODEL, level: "medium" }), { code: "gone" });
  const phoneStatus = await emptyPhone.ask({ model: PI_MODEL });
  strictEqual(phoneStatus.blocked?.why, "program-desktop-only");
  strictEqual(phoneStatus.terms, null);
  emptyPhone.end.abort();

  const connected = await open();
  strictEqual(connected.stateLine()?.name.en, "No model chosen yet");
  strictEqual(connected.stateLine()?.name.zh, "尚未选择模型");
  const pickWay = connected.ways()[0];
  ok(pickWay && "opens" in pickWay && pickWay.opens === choosing);

  await connected.world.finish(connected.orbit.me.call(choose, { model: PI_MODEL, level: "medium" }, { press: connected.orbit.press() }));
  await connected.settle();
  strictEqual(connected.stateLine()?.tone, "good");
  strictEqual(connected.stateLine()?.name.en, "Your agents can answer");
  const paysRow = connected.lines().find(one => one.id === "model.pays");
  ok(paysRow?.kind === "row");
  strictEqual(paysRow.name.en, "Subscription");
  strictEqual(paysRow.name.zh, "订阅");
  match(paysRow.what!.en, /only for your own questions on this computer/);
  ok(paysRow.control && "act" in paysRow.control && paysRow.control.act && "by" in paysRow.control.act && paysRow.control.act.by === openSettings);
  deepStrictEqual(paysRow.control.act.input, { page: "agents", setting: programPaths.id });
  const receivesRow = connected.lines().find(one => one.id === "model.receives");
  ok(receivesRow?.kind === "row");
  match(receivesRow.what?.en ?? "", /go to OpenAI through Pi on this computer/);
  match(receivesRow.what?.zh ?? "", /经这台电脑上的 Pi 发送给 OpenAI/);
  ok(receivesRow.control && "words" in receivesRow.control && receivesRow.control.words.en === "OpenAI, via Pi" && receivesRow.control.words.zh === "OpenAI，经由 Pi");
  ok(receivesRow.control && "act" in receivesRow.control && receivesRow.control.act && "opens" in receivesRow.control.act && receivesRow.control.act.opens === reading);
  ok(!connected.lines().some(one => one.id === "model.spent"), "no monthly API usage row when nothing spent on API");

  connected.piState.accounts = [];
  connected.piState.whyNot = { why: "program-signed-out", says: { zh: "Pi 已退出登录，请重新登录并检查。", en: "Pi is signed out. Sign in and check again." } };
  const signedOut = await connected.ask();
  strictEqual(signedOut.blocked?.why, "program-signed-out");
  strictEqual(signedOut.signIn, undefined);

  connected.hooks.emitSetUp!(connected.stay);
  await connected.settle();
  deepStrictEqual(connected.opened.settings.at(-1), { page: "agents", setting: programPaths.id });
  connected.end.abort();

  const noModelPi = await open();
  noModelPi.hooks.emitSetUp!(noModelPi.stay);
  await noModelPi.settle();
  strictEqual(noModelPi.opened.dialogs.at(-1)?.id, choosing.id, "settingUp opens model picker when Pi is connected and no model is chosen");
  noModelPi.end.abort();

  const signedOutUnchosen = await open({
    pi: {
      accounts: [makePiAccount({
        models: [],
        blocked: { why: "program-signed-out", says: { zh: "Pi 未登录。", en: "Pi is signed out." } },
      })],
    },
  });
  signedOutUnchosen.hooks.emitSetUp!(signedOutUnchosen.stay);
  await signedOutUnchosen.settle();
  strictEqual(signedOutUnchosen.opened.dialogs.length, 0, "signed-out Pi without a chosen model does not open an empty model picker");
  deepStrictEqual(signedOutUnchosen.opened.settings.at(-1), { page: "agents", setting: programPaths.id });
  signedOutUnchosen.end.abort();

  const gonePi = await open();
  await gonePi.press(choose, { model: PI_MODEL, level: "medium" });
  gonePi.piState.accounts = [makePiAccount({ models: [] })];
  gonePi.hooks.emitSetUp!(gonePi.stay);
  await gonePi.settle();
  strictEqual(gonePi.opened.dialogs.at(-1)?.id, choosing.id, "settingUp opens model picker when the chosen Pi model is gone");
  gonePi.end.abort();
});

test("PickModel lists Pi first, keeps a different plan model when reopened and shows its subscription terms", { tags: ["model.choose", "model.disclosure"] }, async t => {
  const it = await open();
  await it.connectGoogle("Work");
  const env = domHost();
  t.after(() => { env.dispose(); it.end.abort(); });

  const mountDialog = async (draw: ReturnType<typeof picker> | ReturnType<typeof reader>) => {
    const place = env.win.document.createElement("div");
    env.win.document.body.append(place);
    const ending = new AbortController();
    const screen: Screen = {
      el: place, input: {}, signal: ending.signal, host: env.host,
      title() {}, heading() {}, close() { ending.abort(); }, pressed: () => it.orbit.press(),
    };
    draw(screen, it.stay);
    for (let i = 0; i < 15; i += 1) {
      await it.world.run();
      env.flushFrames();
      await new Promise(done => setTimeout(done, 0));
    }
    return { place, end: () => { ending.abort(); place.remove(); } };
  };

  const pick = await mountDialog(picker(async () => {}, () => []));
  const textEn = pick.place.textContent ?? "";
  match(textEn, /ChatGPT \(Codex\) · Pi subscription/);
  match(textEn, /Included in your plan/);
  ok(!textEn.includes("price unknown"), "Pi plan models never say price unknown");
  match(textEn, /Covered by the ChatGPT \(Codex\) subscription you have signed in to in Pi. It doesn't count towards the monthly limit./);
  ok(textEn.indexOf("ChatGPT (Codex) · Pi subscription") < textEn.indexOf("Google"), "Pi subscription group stands before API groups");
  (env.host.language as { value: "zh" | "en" }).value = "zh";
  await new Promise(done => setTimeout(done, 0));
  env.flushFrames();
  const textZh = pick.place.textContent ?? "";
  match(textZh, /ChatGPT \(Codex\) · Pi 订阅/);
  match(textZh, /包含在订阅中/);
  match(textZh, /由你在 Pi 中登录的 ChatGPT \(Codex\) 订阅承担，不计入每月费用上限。/);
  (env.host.language as { value: "zh" | "en" }).value = "en";
  const other = pick.place.querySelector<HTMLElement>(`[data-opt="${PI_TEXT_ONLY}"]`);
  ok(other);
  other.click();
  await it.settle();
  const use = [...pick.place.querySelectorAll("button")].find(button => button.textContent === "Use gpt-text");
  ok(use);
  use.click();
  await it.settle();
  pick.end();
  deepStrictEqual(it.door().chosen(), { model: PI_TEXT_ONLY, level: "off" });
  const reopened = await mountDialog(picker(async () => {}, () => []));
  strictEqual(reopened.place.querySelector('[role="option"][aria-selected="true"]')?.getAttribute("data-opt"), PI_TEXT_ONLY);
  reopened.end();
  const termsDialog = await mountDialog(reader(() => []));
  const intros = [...termsDialog.place.querySelectorAll(".orbit-setting-intro")];
  strictEqual(intros.length, 3, "ReadTerms renders three short paragraphs for Pi");
  strictEqual(termsDialog.place.querySelectorAll("[data-lead]").length, 0, "ReadTerms uses normal weight with no bold lead paragraph");
  strictEqual(termsDialog.place.querySelectorAll("button").length, 0, "ReadTerms omits Close button beside the dialog ×");
  match(termsDialog.place.textContent ?? "", /OpenAI, via Pi/);
  match(termsDialog.place.textContent ?? "", /disconnect Pi under Agent programs on this computer/);
  termsDialog.end();
  deepStrictEqual(env.errors, []);
});

test("model.receives names OpenAI, GitHub, Google for known Pi providers and keeps general words for unknown providers", { tags: ["model.disclosure", "model.why-not"] }, async () => {
  for (const [provider, label, company] of [
    ["openai-codex", "ChatGPT (Codex)", "OpenAI"],
    ["github-copilot", "GitHub Copilot", "GitHub"],
    ["google-ai-ultra", "Google AI Ultra", "Google"],
  ] as const) {
    const model = piModel(1, `${provider}/m1`);
    const it = await open({
      pi: {
        accounts: [makePiAccount({
          label,
          models: [{ model, name: "m1", levels: ["medium"], blocked: null, sees: true }],
        })],
      },
    });
    await it.press(choose, { model, level: "medium" });
    const now = await it.ask();
    deepStrictEqual(now.signIn?.receives, { zh: `${company}，经由 Pi`, en: `${company}, via Pi` });
    const row = it.lines().find(one => one.id === "model.receives");
    ok(row?.kind === "row");
    match(row.what?.zh ?? "", new RegExp(`发送给 ${company}`));
    match(row.what?.en ?? "", new RegExp(`go to ${company} through Pi`));
    ok(row.control && "words" in row.control && row.control.words.zh === `${company}，经由 Pi` && row.control.words.en === `${company}, via Pi`);
    it.end.abort();
  }

  const unknownModel = piModel(0, "custom-gateway/my-model");
  const unknown = await open({
    pi: {
      accounts: [makePiAccount({
        slot: 0,
        provider: "pi-0",
        label: "Pi",
        receives: { zh: "Pi 中所选模型的服务商", en: "the provider of the model that Pi uses" },
        models: [{ model: unknownModel, name: "my-model", levels: ["medium"], blocked: null, sees: true }],
      })],
    },
  });
  await unknown.press(choose, { model: unknownModel, level: "medium" });
  const nowUnknown = await unknown.ask();
  deepStrictEqual(nowUnknown.signIn?.receives, { zh: "Pi 中所选模型的服务商", en: "the provider of the model that Pi uses" });
  const unknownRow = unknown.lines().find(one => one.id === "model.receives");
  ok(unknownRow?.kind === "row");
  match(unknownRow.what?.zh ?? "", /发送给所选模型的服务商/);
  match(unknownRow.what?.en ?? "", /to the provider of the model that Pi uses/);
  ok(unknownRow.control && "words" in unknownRow.control
    && unknownRow.control.words.zh === "Pi 中所选模型的服务商"
    && unknownRow.control.words.en === "The provider of the model that Pi uses");
  unknown.end.abort();
});

test("real agent + model modules wire ownPi end-to-end: scan, connect, live listModels, choose, status, and disconnect", { tags: ["model.choose", "model.why-not", "agent.programs"] }, async () => {
  const realMods = own.filter(({ of }) => of === agentModule || of === authModule || of === modelModule);
  const world = new World(19), here = new Device(world, realMods), end = new AbortController();
  const providers = new StandInProviders(), raw = new Map<string, string>();
  const web = createFakeNet({ signal: end.signal, handler: (request, signal) => providers.answer(request, signal) });
  const fake = createFakeWorkers({ signal: end.signal });
  fake.register("alphaino", listsModels);
  const keychain = {
    get: async (name: string) => raw.get(name),
    set: async (name: string, value: string | null) => { if (value === null) raw.delete(name); else raw.set(name, value); },
  };
  let signedIn = true;
  const encoder = new TextEncoder();
  const fakeProcs: Processes = {
    async run({ program, args }) {
      const joined = args.join(" ");
      if (joined.includes("--version")) return { code: 0, program, out: encoder.encode("1.12.0\n"), err: "" };
      if (joined.includes("auth check")) {
        return signedIn
          ? { code: 0, program, out: encoder.encode(JSON.stringify({ status: "ready", provider: "openai-codex", authType: "oauth" })), err: "" }
          : { code: 1, program, out: new Uint8Array(), err: "" };
      }
      if (joined.includes("--list-models")) {
        return {
          code: 0,
          program,
          out: encoder.encode("provider model context max-out thinking images\nopenai-codex gpt-5.3-codex 200k 16k yes yes\n"),
          err: "",
        };
      }
      return { code: 1, program, out: new Uint8Array(), err: "" };
    },
    open() { throw new Error("not used in scan/connect test"); },
  };
  const orbit = here.orbit = await world.finish(Orbit.open(here.host(), realMods, {
    ...here.setup(),
    environment: { device: "computer" },
    services: [
      offer(net, web.service),
      offer(secrets, keychain),
      offer(workers, fake.service),
      offer(processes, fakeProcs),
      modelHost(end.signal, "computer"),
    ],
  }));
  await world.finish(orbit.caughtUp());
  const stay = orbit.stay(orbit.me, end.signal);
  let lines: readonly Line[] = [], door: ModelDoor | undefined;
  const settle = async () => { for (let turn = 0; turn < 25; turn++) { await world.run(); await new Promise(setImmediate); } };
  stay.items(modelDoor, ([item]) => { void item?.load().then(one => { door = one; }); });
  stay.items(settingsParts, items => {
    void items.find(one => one.id === accountsPart.id)?.load().then(draw => { draw(stay, next => { lines = next; }); });
  });
  await settle();

  const press = async <I, O>(operation: AnyOperation & { readonly input: { check(value: unknown, path?: string): I }; readonly output?: { check(value: unknown, path?: string): O } }, input: NoInfer<I>) => {
    const out = await world.finish(orbit.me.call(operation, input, { press: orbit.press() }));
    await settle();
    return out;
  };
  const stateLine = () => { const line = lines.find(one => one.kind === "state"); return line?.kind === "state" ? line : undefined; };

  strictEqual(stateLine()?.name.en, "No model account connected yet");
  match(stateLine()?.says?.en ?? "", /Use a Pi|signed in to in Pi/i);

  await press(scanPrograms, { kinds: ["pi"], pi: { slot: 1, add: "openai-codex" } });
  const piBefore = (await world.finish(orbit.me.call(listPrograms, {}))).out.programs.find(one => one.kind === "pi")!;
  strictEqual(piBefore.status, "ready");
  await press(connectProgram, { kind: "pi", notice: piBefore.notice.id });

  strictEqual(stateLine()?.name.en, "No model chosen yet");
  const models = (await world.finish(orbit.me.call(listModels, {}))).out.models;
  const piEntry = models[0]!;
  strictEqual(piEntry.model, piModel(1, "openai-codex/gpt-5.3-codex"));
  strictEqual(piEntry.name, "gpt-5.3-codex");
  strictEqual(piEntry.inPlan, true);
  strictEqual(piEntry.providerName, "ChatGPT (Codex)");
  strictEqual(piEntry.seesPictures, true);

  await press(choose, { model: piEntry.model, level: "medium" });
  deepStrictEqual(door!.chosen(), { model: piEntry.model, level: "medium" });
  strictEqual(stateLine()?.tone, "good");
  const activeStatus = (await world.finish(orbit.me.call(status, {}))).out;
  strictEqual(activeStatus.terms, null);
  strictEqual(activeStatus.blocked, null);
  strictEqual(activeStatus.signIn?.label, "ChatGPT (Codex)");
  deepStrictEqual(activeStatus.signIn?.receives, { zh: "OpenAI，经由 Pi", en: "OpenAI, via Pi" });
  ok(activeStatus.signIn?.notice.en.includes("ChatGPT (Codex)"));
  ok(activeStatus.signIn?.notice.en.includes("OpenAI, via Pi"));
  strictEqual(activeStatus.signIn?.notice.en.split("\n").length, 3);

  // Adding a second sign-in of the same plan numbers both and invalidates the old consent
  await press(scanPrograms, { kinds: ["pi"], pi: { slot: 2, add: "openai-codex" } });
  const piSlot2 = (await world.finish(orbit.me.call(listPrograms, {}))).out.programs.find(one => one.kind === "pi")!;
  await press(connectProgram, { kind: "pi", notice: piSlot2.notice.id });
  const modelsSlot2 = (await world.finish(orbit.me.call(listModels, {}))).out.models;
  strictEqual(modelsSlot2[0]!.providerName, "ChatGPT (Codex) 2");
  await press(scanPrograms, { kinds: ["pi"], pi: { slot: 1 } });
  const piSlot1After = (await world.finish(orbit.me.call(listPrograms, {}))).out.programs.find(one => one.kind === "pi")!;
  strictEqual(piSlot1After.connected, false, "renumbered notice invalidates prior consent");
  await press(connectProgram, { kind: "pi", notice: piSlot1After.notice.id });
  const modelsSlot1 = (await world.finish(orbit.me.call(listModels, {}))).out.models;
  strictEqual(modelsSlot1[0]!.providerName, "ChatGPT (Codex) 1");

  await press(disconnectProgram, { kind: "pi" });
  const afterDisconnect = (await world.finish(orbit.me.call(status, {}))).out;
  strictEqual(afterDisconnect.blocked?.why, "program-disconnected");
  strictEqual(afterDisconnect.signIn, undefined);
  strictEqual(stateLine()?.tone, "warn");
  strictEqual(stateLine()?.name.en, "Pi subscription is not connected");

  signedIn = false;
  await press(scanPrograms, { kinds: ["pi"], pi: { slot: 1 } });
  const afterSignOut = (await world.finish(orbit.me.call(status, {}))).out;
  strictEqual(afterSignOut.blocked?.why, "program-signed-out");
  strictEqual(stateLine()?.name.en, "Pi subscription is signed out");
  end.abort();
});
