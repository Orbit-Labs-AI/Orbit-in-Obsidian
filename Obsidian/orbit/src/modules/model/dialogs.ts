import { choose, chooseAccount, consents, createConsent, deleteConsent, listAccounts, listModels, listUsage, status, type Blocked, type Spent, type Terms, type Work } from "../../contracts/model.ts";
import { Refusal, type Draw, type Of, type Screen, type Stay, type Words } from "../../kernel/index.ts";
import {
  AlertBar, asWritten, Button, component, derived, Disclosure, fill, h, LoadingState, mount, pair, PickerList, s, Segmented, SettingIntro, SettingItemRow, SettingSheet, state, type Child, type PickerOption,
} from "../../ui/index.ts";
import { levelName } from "../../shared/model/levels.ts";
import type { belongsTo } from "../../shared/model/profiles.ts";
import { onlyPayer } from "./next.ts";
import { money, pays } from "./words.ts";

type Option = Of<typeof listModels.output>["models"][number];
type Usage = Of<typeof listUsage.output>;
const parts = { screen: s.own<Screen>(), stay: s.own<Stay>() };
const quiet = { words: {}, role: "group", keys: [], states: { rest: ["平时", "At rest"] } } as const;
const failed: Words = { zh: "没有完成，可以再试一次。", en: "That did not work. You can try again." };
const count = (n: number) => n.toLocaleString("en-US");

/** Does something and says why it did not work. */
const trying = (ui: { readonly ground: { report(error: unknown): void } }) => {
  const trouble = state<Words | null>(null);
  const act = async (work: () => Promise<unknown>) => {
    trouble.value = null;
    try { await work(); } catch (error) {
      const says = error instanceof Refusal ? error.says as Words | undefined : undefined;
      if (!says) ui.ground.report(error);
      trouble.value = says ?? failed;
    }
  };
  return { act, trouble };
};

/** The first paragraph says it, the others give the facts. */
const paragraphs = ({ zh, en }: Words): Child => { const other = en.split("\n"); return zh.split("\n").map((one, at) => h(SettingIntro, { key: at, lead: at === 0, text: [one, other[at] ?? ""] })); };

/** What only an account is missing for may be chosen: the page then asks for the account. */
const lacksAccount = (blocked: Blocked) => /^(no-account|which-account|account-|accounts-)/.test(blocked.why);
/** First what can answer, then the models of a provider at which he has an account, then those that need one, and last what can't be chosen. */
const rank = ({ blocked, provider }: Option, mine: ReadonlySet<string>) => !blocked ? 0 : !lacksAccount(blocked) ? 3 : mine.has(provider) ? 1 : 2;
const priceOf = ({ price, dearest }: Pick<Option, "price" | "dearest">): Words => !dearest.read && !dearest.written ? { zh: "价格未知", en: "price unknown" }
  : { zh: `每 100 万个 Token，读约 ${price.read} 美元，写约 ${price.written} 美元`, en: `about $${price.read} to read and $${price.written} to write a million tokens` };

type Owned = ReturnType<typeof belongsTo>;
const purposeOf = (screen: Screen) => (screen.input as { work?: Work } | null)?.work ?? "answers";
type Continue = (work: Work) => Promise<void>;

const PickModel = component({
  id: "model-pick", name: ["选择模型", "Choose a model"], purpose: ["从目录里选回答用的模型和思考档位，选不了的写明原因。", "Chooses the model that answers and its thinking level; one that can't be chosen says why."], props: { ...parts, goOn: s.own<Continue>(), owns: s.own<Owned>() }, ...quiet,
}, ui => {
  const { screen, stay, goOn, owns } = ui.props.peek(), work = purposeOf(screen), listed = state<readonly Option[]>([]), accounts = state<Of<typeof listAccounts.output>["accounts"] | null>(null), closed = state<Words | null>(null), query = state(""), picked = state(""), level = state(""), { act, trouble } = trying(ui);
  const levelFor = ({ levels }: Option) => levels.find(one => one === level.peek()) ?? levels.find(one => one === "medium") ?? levels[0] ?? "";
  const pick = (one: Option) => { level.value = levelFor(one); picked.value = one.model; };
  const mine = derived(() => accounts.value && new Set(accounts.value.filter(one => one.state === "ready").map(one => one.provider)));
  const all = derived(() => { const own = mine.value; return own ? listed.value.toSorted((a, b) => rank(a, own) - rank(b, own)) : []; });
  const payerOf = (one: Option) => accounts.value?.find(({ account }) => account === onlyPayer(one.blocked, one.provider, accounts.value ?? [], account => [...stay.all(consents)].some(row => owns(row) && row.account === account && row.notice)));
  let begun = false;
  const loaded = state(false);
  /** Who chooses for the first time finds the usual model of his own account marked. */
  const offer = () => { const [first] = all.peek(); if (begun && !picked.peek() && first && rank(first, mine.peek()!) < 2) pick(first); };
  ui.life.own(stay.answer(listModels, { work }, ({ models, blocked }) => { loaded.value = true; listed.value = models; closed.value = blocked?.says ?? null; offer(); }, () => { closed.value = failed; }));
  ui.life.own(stay.answer(listAccounts, {}, answer => { accounts.value = answer.accounts; offer(); }, () => { closed.value = failed; }));
  ui.life.own(stay.answer(status, { work }, ({ choice }) => {
    if (begun) return;
    begun = true;
    if (choice && !picked.peek()) { picked.value = choice.model; level.value = choice.level ?? ""; }
    offer();
  }));
  const use = (one: Option, event: Event) => act(async () => {
    const press = screen.pressed(event), payer = payerOf(one);
    await stay.call(choose, { work, model: one.model, ...(one.levels.length && { level: level.peek() }) });
    if (payer) await stay.call(chooseAccount, { account: payer.account }, { press });
    screen.close();
    await goOn(work);
  });
  const optionOf = (one: Option): PickerOption => {
    const { model, name, providerName, blocked } = one, refused = blocked && !lacksAccount(blocked) ? pair(blocked.says) : undefined;
    return { id: model, label: asWritten(name), group: asWritten(providerName), keywords: [model, providerName], ...(refused ? { refused } : { note: pair(priceOf(one)) }) };
  };
  const spec = {
    label: ["模型", "Model"], options: () => all.value.map(optionOf), kind: "models", workspace: "personal", wakeableOnly: false, multiple: false, selectedIds: () => picked.value ? [picked.value] : [],
    query, showSearch: true, inline: false, onClose() {},
    onSelect: ({ id }: PickerOption) => pick(all.peek().find(({ model }) => model === id)!),
  } as const;
  return () => {
    const one = all.value.find(({ model }) => model === picked.value), payer = one && payerOf(one);
    if (closed.value) return h(AlertBar, { tone: "crit", text: pair(closed.value) });
    if (!all.value.length) return loaded.value && accounts.value
      ? h(AlertBar, { tone: "warn", text: ["请先连接可用的模型账号或本地模型服务。", "Connect a supported account or a local model server first."] })
      : h(LoadingState, { kind: "line" });
    return h(SettingSheet, { act: h(Button, {
      label: one ? [`用 ${one.name}`, `Use ${one.name}`] : ["使用这个模型", "Use this model"], tone: "main", blocked: one ? undefined : ["先选一个模型", "Choose a model first"],
      onPress: ({ event }) => one && use(one, event),
    }) },
    h(PickerList, { spec }),
    one && one.levels.length > 1 && h(Disclosure, { label: ["思考档位", "Thinking level"], place: "model.level", folds: [{
      id: "level", says: [`思考档位：${levelName(level.value).zh}`, `Thinking level: ${levelName(level.value).en}`], draw: () => [
        h(Segmented, { label: ["思考档位", "Thinking level"], value: level, options: one.levels.map(id => ({ id, label: pair(levelName(id)) })) }),
        h(SettingIntro, { text: ["思考越多，回答越慢，写出的 Token 也越多，费用随之增加。", "More thinking makes answers slower and writes more tokens, which cost more."] }),
      ],
    }] }),
    one && payer && h(SettingIntro, { text: pair(pays(one.providerName, payer.label === one.providerName ? "" : `“${payer.label}”`)) }),
    trouble.value && h(AlertBar, { tone: "crit", text: pair(trouble.value) }));
  };
});

function limitsOf({ work, answer, month: { limit } }: Terms): Words {
  if (work !== "answers") return limit
    ? { zh: `本机的模型费用月限额为 ${limit} 美元。`, en: `The monthly model budget on this device is $${limit}.` }
    : { zh: "本机未设置每月费用限额。", en: "This device has no monthly model budget." };
  const tokens = answer && count(answer);
  if (tokens && limit) return { zh: `一次回答最多 ${tokens} 个 Token，这台设备每月最多约 ${limit} 美元，都可以在设置里改。`, en: `An answer has at most ${tokens} tokens, and this device spends at most about $${limit} a month. Both can be changed in the settings.` };
  if (tokens) return { zh: `单次回答最多 ${tokens} 个 Token，每月费用未设限额。`, en: `An answer has at most ${tokens} tokens. No monthly limit is set.` };
  if (limit) return { zh: `这台设备每月最多约 ${limit} 美元，单次回答长度由模型决定。`, en: `This device spends at most about $${limit} a month. Answer length is up to the model.` };
  return { zh: "每月费用和单次回答长度均未设限额。", en: "No monthly spending limit or answer length limit is set." };
}

const ReadTerms = component({
  id: "model-terms", name: ["同意发送", "Agree to send"], purpose: ["说清内容发给谁、由谁付费、多少钱，然后才能同意；也在这里收回同意。", "Says who receives what, who pays and at which price before one agrees; the yes is taken back here too."], props: { ...parts, owns: s.own<Owned>() }, ...quiet,
}, ui => {
  const { screen, stay, owns } = ui.props.peek(), now = state<Of<typeof status.output> | null>(null), plan = state<{ readonly notice: string; readonly seal: string } | null>(null), before = state<Words | null>(null), { act, trouble } = trying(ui);
  const work = purposeOf(screen);
  const inputOf = ({ work, account, model, notice }: Terms) => ({ work, account, model, notice });
  const prepare = (terms: Terms) => act(async () => {
    const { plan: made } = await stay.call(createConsent, inputOf(terms), { dry: true });
    if (made && now.peek()?.terms?.notice === terms.notice) plan.value = { notice: terms.notice, seal: made.seal };
  });
  const asks = () => now.peek()?.blocked?.why === "consent";
  ui.life.own(stay.answer(status, { work }, answer => {
    now.value = answer;
    const { terms } = answer;
    if (!terms) return;
    if (asks() && plan.peek()?.notice !== terms.notice) ui.life.after(0, () => { void prepare(terms); });
    const old = [...stay.all(consents)].find(one => owns(one) && one.account === terms.account && one.model === terms.model && (one.work ?? "answers") === work && one.notice && one.notice !== terms.notice);
    before.value = old?.read?.disclosure ?? null;
  }, () => { trouble.value = failed; }));
  const agree = (terms: Terms, event: Event) => act(async () => {
    const seal = plan.peek()!.seal;
    plan.value = null;
    try { await stay.call(createConsent, inputOf(terms), { plan: seal, press: screen.pressed(event) }); } catch (error) {
      const fresh = now.peek()?.terms;
      if (fresh) await prepare(fresh);
      throw error;
    }
    screen.close();
  });
  return () => {
    const { terms, blocked } = now.value ?? {}, said = trouble.value && h(AlertBar, { tone: "crit", text: pair(trouble.value) });
    if (!now.value) return said || h(LoadingState, { kind: "line" });
    if (!terms) return h(AlertBar, { tone: "warn", text: pair(blocked!.says) });
    const open = blocked?.why === "consent", ready = plan.value?.notice === terms.notice;
    return h(SettingSheet, { act: open
      ? h(Button, { label: ["同意发送", "Agree"], tone: "main", blocked: ready ? undefined : ["正在准备…", "Getting ready…"], onPress: ({ event }) => agree(terms, event) })
      : h(Button, { label: ["不再发送", "Stop sending"], onPress: ({ event }) => act(async () => { await stay.call(deleteConsent, { account: terms.account, work }, { press: screen.pressed(event) }); screen.close(); }) }) },
    open && before.value !== null && h(AlertBar, { tone: "warn", text: pair(blocked.says) }),
    paragraphs(terms.disclosure),
    h(SettingIntro, { text: pair(limitsOf(terms)) }),
    !open && h(SettingIntro, { text: [`“不再发送”只撤销“${terms.accountLabel}”在此用途下的授权，不影响其他用途。`, `“Stop sending” revokes permission for this use of “${terms.accountLabel}” only. Other uses are unaffected.`] }),
    open && before.value && h(Disclosure, { label: ["上次同意时读到的", "What you read last time"], place: "model.before", folds: [{ id: "before", says: ["上次同意时读到的", "What you read last time"], draw: () => before.value && paragraphs(before.value) }] }),
    said);
  };
});

function useOf({ cost, requests, read, written, atMost }: Spent) {
  const values = { cost: pair(money(cost)), requests, read: count(read), written: count(written), atMost };
  return fill(atMost
    ? ["{cost}，{requests} 次请求，读 {read}、写 {written} 个 Token；其中 {atMost} 次没有完整用量，按最高估算计入", "{cost}; requests: {requests}; tokens read: {read}, written: {written}. Without a complete count, so at the highest estimate: {atMost}"]
    : ["{cost}，{requests} 次请求，读 {read}、写 {written} 个 Token", "{cost}; requests: {requests}; tokens read: {read}, written: {written}"], values);
}

const MonthUse = component({
  id: "model-month", name: ["本月用量", "This month’s usage"], purpose: ["按模型和账号列出本月估算的费用。", "Lists estimated cost this month by model and account."], props: parts, ...quiet,
}, ui => {
  const { stay } = ui.props.peek(), usage = state<Usage | null>(null), trouble = state<Words | null>(null);
  ui.life.own(stay.answer(listUsage, {}, answer => { usage.value = answer; }, () => { trouble.value = failed; }));
  return (): Child => {
    if (trouble.value) return h(AlertBar, { tone: "crit", text: pair(trouble.value) });
    if (!usage.value) return h(LoadingState, { kind: "line" });
    const { cost, limit, lines } = usage.value, spent = money(cost);
    if (!lines.length) return h(SettingIntro, { lead: true, text: ["这台设备本月还没有向模型提问。", "This device has not asked a model this month."] });
    return [
      h(SettingIntro, { lead: true, text: limit
        ? [`这台设备本月目前${spent.zh}，每月限额 ${limit} 美元。`, `This device has spent ${spent.en} so far this month. The monthly limit is $${limit}.`]
        : [`这台设备本月目前${spent.zh}，未设每月限额。`, `This device has spent ${spent.en} so far this month. No monthly limit is set.`] }),
      ...lines.map(one => h(SettingItemRow, {
        key: `${one.model} ${one.account}`, icon: "sparkles", beside: useOf(one),
        name: one.label ? [`${one.name}，${one.label}`, `${one.name}, ${one.label}`] : [`${one.name}，已移除的账号`, `${one.name}, removed account`],
      })),
      h(SettingIntro, { text: ["费用由 Orbit 按公开价格估算，不是服务商的账单，也不包括别的设备。", "Orbit estimates the cost from published prices. It is not the provider's bill and leaves out your other devices."] }),
    ];
  };
});

export const picker = (goOn: Continue, owns: Owned): Draw => (screen, stay) => { mount(screen, stay, () => h(PickModel, { screen, stay, goOn, owns })); };
export const reader = (owns: Owned): Draw => (screen, stay) => { mount(screen, stay, () => h(ReadTerms, { screen, stay, owns })); };
export const spendingView: Draw = (screen, stay) => { mount(screen, stay, () => h(MonthUse, { screen, stay })); };
