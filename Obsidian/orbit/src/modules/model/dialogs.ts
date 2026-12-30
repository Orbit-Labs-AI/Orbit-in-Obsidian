import { piCompany, piModelOf, piProvider } from "../../contracts/crew.ts";
import { choose, chooseAccount, consents, createConsent, createServer, deleteConsent, deleteServer, listAccounts, listModels, listUsage, localInfo, manageLocal, serverSetup, spending, status, updateServer, type Blocked, type Spent, type Terms, type Work } from "../../contracts/model.ts";
import { Refusal, type Draw, type Look, type Of, type Rec, type Screen, type Stay, type Words } from "../../kernel/index.ts";
import {
  AlertBar, asWritten, Button, component, derived, Disclosure, fill, h, ItemLink, LoadingState, toast, mount, pair, PickerList, PlainField, s, Segmented, SettingIntro, SettingItemRow, SettingSheet, state, Switch, type Child, type PickerOption,
} from "../../ui/index.ts";
import { levelName } from "../../shared/model/levels.ts";
import { openai } from "../../shared/model/routes.ts";
import { onlyPayer } from "./next.ts";
import { localId, storageBlocked } from "./local.ts";
import type { Server } from "./own.ts";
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
const plainParagraphs = ({ zh, en }: Words): Child => { const other = en.split("\n"); return zh.split("\n").map((one, at) => h(SettingIntro, { key: at, text: [one, other[at] ?? ""] })); };

/** What only an account is missing for may be chosen: the page then asks for the account. */
const lacksAccount = (blocked: Blocked) => /^(no-account|which-account|account-|accounts-)/.test(blocked.why);
const isPlan = (one: Pick<Option, "model" | "inPlan">): boolean => !!one.inPlan || !!piModelOf(one.model);
/** First what can answer (with Pi sign-ins ahead of API accounts), then the models of a provider at which he has an account, then those that need one, and last what can't be chosen. */
const rank = (one: Option, mine: ReadonlySet<string>) => !one.blocked ? (isPlan(one) ? 0 : 1) : !lacksAccount(one.blocked) ? 4 : mine.has(one.provider) ? 2 : 3;
const priceOf = (one: Pick<Option, "model" | "inPlan" | "price" | "dearest">): Words => isPlan(one) ? { zh: "包含在订阅中", en: "Included in your plan" }
  : !one.dearest.read && !one.dearest.written ? { zh: "价格未知", en: "price unknown" }
  : { zh: `每 100 万个 Token，读约 ${one.price.read} 美元，写约 ${one.price.written} 美元`, en: `about $${one.price.read} to read and $${one.price.written} to write a million tokens` };

type Approvals = (look: Look) => readonly Rec<typeof consents>[];
const purposeOf = (screen: Screen) => (screen.input as { work?: Work } | null)?.work ?? "answers";
type Continue = (work: Work) => Promise<void>;

const PickModel = component({
  id: "model-pick", name: ["选择模型", "Choose a model"], purpose: ["从目录里选回答用的模型和思考档位，选不了的写明原因。", "Chooses the model that answers and its thinking level; one that can't be chosen says why."], props: { ...parts, goOn: s.own<Continue>(), approvals: s.own<Approvals>() }, ...quiet,
}, ui => {
  const { screen, stay, goOn, approvals } = ui.props.peek(), work = purposeOf(screen), listed = state<readonly Option[]>([]), accounts = state<Of<typeof listAccounts.output>["accounts"] | null>(null), closed = state<Words | null>(null), query = state(""), picked = state(""), level = state(""), { act, trouble } = trying(ui);
  const levelFor = ({ levels }: Option) => levels.find(one => one === level.peek()) ?? levels.find(one => one === "medium") ?? levels[0] ?? "";
  const pick = (one: Option) => { level.value = levelFor(one); picked.value = one.model; };
  const mine = derived(() => accounts.value && new Set(accounts.value.filter(one => one.state === "ready").map(one => one.provider)));
  const all = derived(() => { const own = mine.value; return own ? listed.value.toSorted((a, b) => rank(a, own) - rank(b, own)) : []; });
  const payerOf = (one: Option) => accounts.value?.find(({ account }) => account === onlyPayer(one.blocked, one.provider, accounts.value ?? [], account => approvals(stay).some(row => row.account === account)));
  let begun = false;
  const loaded = state(false);
  /** Who chooses for the first time finds the usual model of his own account marked. */
  const offer = () => { const [first] = all.peek(); if (begun && !picked.peek() && first && rank(first, mine.peek()!) < 3) pick(first); };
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
    const { model, name, providerName, blocked } = one, plan = isPlan(one), refused = blocked && !lacksAccount(blocked) ? pair(blocked.says) : undefined;
    const group: readonly [string, string] = plan ? (providerName === "Pi" ? ["Pi 订阅", "Pi subscription"] : [`${providerName} · Pi 订阅`, `${providerName} · Pi subscription`]) : asWritten(providerName);
    const parsed = piModelOf(model), company = parsed && piCompany(piProvider(parsed.model));
    const keywords = plan ? [model, providerName, ...(company ? [company] : []), "pi", "订阅", "subscription", "plan"] : [model, providerName];
    return { id: model, label: asWritten(name), group, keywords, ...(refused ? { refused } : { note: pair(priceOf(one)) }) };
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
        h(SettingIntro, { text: isPlan(one)
          ? ["思考越多，回答越慢，占用订阅额度越多。", "More thinking makes answers slower and uses more of your plan."]
          : ["思考越多，回答越慢，写出的 Token 也越多，费用随之增加。", "More thinking makes answers slower and writes more tokens, which cost more."] }),
      ],
    }] }),
    one && isPlan(one) && h(SettingIntro, { text: one.providerName === "Pi"
      ? ["由你在 Pi 中的登录承担，不计入每月费用上限。", "Covered by your sign-in in Pi. It doesn't count towards the monthly limit."]
      : [`由你在 Pi 中登录的 ${one.providerName} 订阅承担，不计入每月费用上限。`, `Covered by the ${one.providerName} subscription you have signed in to in Pi. It doesn't count towards the monthly limit.`] }),
    one && !isPlan(one) && payer && h(SettingIntro, { text: pair(pays(one.providerName, payer.label)) }),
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
  id: "model-terms", name: ["同意发送", "Agree to send"], purpose: ["说清内容发给谁、由谁付费、多少钱，然后才能同意；也在这里收回同意。", "Says who receives what, who pays and at which price before one agrees; the yes is taken back here too."], props: { ...parts, approvals: s.own<Approvals>() }, ...quiet,
}, ui => {
  const { screen, stay, approvals } = ui.props.peek(), now = state<Of<typeof status.output> | null>(null), plan = state<{ readonly notice: string; readonly seal: string } | null>(null), before = state<Words | null>(null), { act, trouble } = trying(ui);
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
    const old = approvals(stay).find(one => one.account === terms.account && one.model === terms.model && (one.work ?? "answers") === work && one.notice !== terms.notice);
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
    const { terms, blocked, signIn } = now.value ?? {}, said = trouble.value && h(AlertBar, { tone: "crit", text: pair(trouble.value) });
    if (!now.value) return said || h(LoadingState, { kind: "line" });
    if (!terms) {
      if (signIn) return [plainParagraphs(signIn.notice), said];
      return h(AlertBar, { tone: "warn", text: pair(blocked!.says) });
    }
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
  id: "model-month", name: pair(spending.name), purpose: ["按模型和账号列出本月估算的费用。", "Lists estimated cost this month by model and account."], props: parts, ...quiet,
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

type Inventory = Of<typeof localInfo.output>;
export const localPanel = (person: () => Stay) => ({
  person, info: state<Inventory | null>(null), seen: state<Of<typeof manageLocal.output>>(null),
  progress: state<{ received: number; signal: AbortSignal; stop(): void } | null>(null), failed: state<Words | null>(null),
});
export type LocalPanel = ReturnType<typeof localPanel>;
export const modelSize = (n: number) => n < 1_000_000 ? `${count(n)} B` : `${(n / 1_000_000).toFixed(1)} MB`;

const ServerForm = component({
  id: "model-server", name: ["模型服务", "Model server"], purpose: ["保存或移除这台设备上的模型服务地址。", "Save or remove a model server address on this device."],
  props: { ...parts, ownServers: s.own<(look: Look) => readonly Server[]>() }, ...quiet,
}, ui => {
  const { screen, stay, ownServers } = ui.props.peek(), { server, remove } = screen.input as Of<typeof serverSetup.input>;
  const row = server && ownServers(stay).find(one => one.key === server);
  if ((server || remove) && !row) return () => h(AlertBar, { tone: "crit", text: pair(updateServer.refuses.gone) });
  const address = state(row?.address ?? ""), name = state(row?.name ?? ""), keyed = state(row?.keyed ?? false), { act, trouble } = trying(ui);
  const title = remove ? { zh: "移除模型服务", en: "Remove model server" }
    : row ? { zh: "编辑模型服务", en: "Edit model server" } : { zh: "添加模型服务", en: "Add model server" };
  ui.life.effect(() => { screen.title(title[ui.ground.host.language.value]); });
  const submit = (event: Event) => act(async () => {
    const press = screen.pressed(event);
    if (remove && row) await stay.call(deleteServer, { server: row.key }, { press, expect: row.$.revision });
    else {
      const input = { address: address.peek().trim(), name: name.peek().trim(), keyed: keyed.peek() };
      if (!input.address) throw new Refusal("address", createServer.refuses.address);
      if (row) await stay.call(updateServer, { server: row.key, ...input }, { press, expect: row.$.revision });
      else await stay.call(createServer, input, { press });
    }
    screen.close();
  });
  return () => h(SettingSheet, {
    act: h(Button, { label: remove ? ["移除", "Remove"] : ["保存", "Save"], tone: remove ? "danger" : "main", onPress: ({ event }) => submit(event) }),
    beside: h(Button, { label: ["取消", "Cancel"], onPress: () => screen.close() }),
  },
  remove && row ? h(SettingIntro, { text: [
    `从这台设备上的 Orbit 移除“${row.name}”（${row.address}）？服务本身仍会运行。`,
    `Remove “${row.name}” (${row.address}) from Orbit on this device? The server itself will keep running.`,
  ] }) : [
    h(PlainField, { key: "address", label: ["服务地址", "Server address"], kind: "url", value: address, first: true,
      placeholder: asWritten("http://localhost:11434"), note: row
        ? ["更改地址后，需要重新同意才能发送内容。原密钥不能用于新地址。", "Changing the address requires new consent to send content. The old key stays tied to the original address."]
        : fill(["请填写兼容 {provider} 的服务地址，不要填写密钥。", "Use an {provider}-compatible server address without an API key."], { provider: openai.name }),
    }),
    h(PlainField, { key: "name", label: ["名称（可选）", "Name (optional)"], kind: "words", value: name }),
    h(Switch, { key: "keyed", label: ["需要 API 密钥", "Requires an API key"], on: keyed,
      ...keyed.value && { note: ["保存后，在连接账号时选择此服务并填写密钥。", "After saving, select this server when connecting an account to enter the key."] },
    }),
  ],
  trouble.value && h(AlertBar, { tone: "crit", text: pair(trouble.value) }));
});

const LocalSearch = component({
  id: "model-local-search", name: ["本地按意思查找", "Find by meaning on this device"], purpose: ["查看模型许可和所需空间，再决定是否下载。", "Review the licence and space before downloading."], props: { ...parts, panel: s.own<LocalPanel>() }, ...quiet,
}, ui => {
  const { screen, stay, panel } = ui.props.peek(), { info, progress, failed: trouble, seen } = panel;
  const active = state(false);
  const refresh = async () => {
    const person = panel.person();
    info.value = (await person.call(localInfo, {})).out;
    active.value = (await person.call(status, { work: "vectors" })).out.terms?.model === localId;
  };
  const report = (error: unknown) => {
    if (!(error instanceof Refusal)) ui.ground.report(error);
    trouble.value = error instanceof Refusal && typeof error.says === "object" ? error.says : failed;
  };
  ui.life.after(0, () => { void refresh().catch(report); });
  const manage = async (input: Of<typeof manageLocal.input>, event: Event) => {
    if (progress.peek()) return;
    const controller = new AbortController(), { signal } = controller;
    const person = panel.person(), call = person.call(manageLocal, input, { press: screen.pressed(event) });
    const done = Promise.resolve(call);
    done.catch(() => {});
    const stop = () => {
      controller.abort();
      if (input.action !== "install") call.cancel();
    };
    trouble.value = null;
    progress.value = { received: 0, signal, stop };
    try {
      for await (const received of call) progress.value = { received, signal, stop };
      seen.value = (await done).out;
      await refresh();
      if (input.action === "install" && active.peek()) toast(ui.ground, { text: ["EmbeddingGemma 2 已就绪，正在建立索引。", "EmbeddingGemma 2 is ready. Indexing is under way."] });
    } catch (error) {
      seen.value = null;
      if (error instanceof Refusal && error.code === "checksum") trouble.value = { zh: "校验失败，已删除下载的文件。", en: "Verification failed. The downloaded file was deleted." };
      else if (!signal.aborted) report(error);
      await refresh().catch(report);
    } finally { progress.value = null; }
  };
  return () => {
    const now = info.value, offer = seen.value, current = progress.value, whole = offer ? offer.bytes + (offer.program?.bytes ?? 0) : 0;
    const said = trouble.value && h(AlertBar, { tone: "crit", text: pair(trouble.value) });
    if (!now) return said || h(LoadingState, { kind: "line" });
    const lack = offer ? Math.max(0, offer.bytes + offer.reserve - offer.free) : 0;
    const primary = current ? h(Button, { key: "stop", label: ["停止", "Stop"], onPress: current.stop })
      : now.sha && now.supported && !active.value ? h(Button, { key: "enable", label: ["启用本地查找", "Use local search"], onPress: async () => {
        try { await stay.call(choose, { work: "vectors", model: localId }); await refresh(); } catch (error) { report(error); }
      } })
      : now.sha || !now.supported ? null : offer ? h(Button, {
        key: "install", label: [`同意并下载 ${modelSize(whole)}`, `Agree and download ${modelSize(whole)}`], tone: "main",
        blocked: lack ? [`空间不足，还差 ${modelSize(lack)}`, `Free another ${modelSize(lack)} first`] : undefined,
        onPress: ({ event }) => manage({ action: "install", ticket: offer.ticket }, event),
      }) : h(Button, { key: "review", label: trouble.value ? ["重试", "Retry"] : ["到 Hugging Face 查看大小", "Check size on Hugging Face"], tone: "main", onPress: ({ event }) => manage({ action: "review" }, event) });
    return h(SettingSheet, { act: [primary, !current && h(Button, { label: primary ? ["取消", "Cancel"] : ["关闭", "Close"], tone: "quiet", onPress: () => screen.close() })] },
      h(SettingIntro, { lead: true, text: ["EmbeddingGemma 2 能找到措辞不同、意思相近的内容。只在本机处理搜索词和允许查找的非私密段落。", "EmbeddingGemma 2 finds the same idea in different words. Your queries and permitted, non-private passages stay on this computer."] }),
      !now.supported && h(AlertBar, { tone: "warn", text: now.storageBlocked ? pair(storageBlocked) : ["这台电脑没有 llama.cpp，也没有适用于这个系统的官方构建，本机模型无法运行。现在仍可按文字查找。", "This computer has no llama.cpp and there is no official build for this system, so the local model cannot run. Search by words still works."] }),
      now.sha ? h(SettingIntro, { text: now.usedByOthers
        ? [`模型占用 ${modelSize(now.bytes)}，可用 ${modelSize(now.free)}。其他成员仍在这台设备上使用它；在设置行的菜单中移除只会清除你的选择，模型文件和 llama.cpp 构建保留。`, `Model: ${modelSize(now.bytes)}. Free: ${modelSize(now.free)}. Another member on this device still uses it; removing it from the settings row menu only clears your choice and keeps the model file and llama.cpp build.`]
        : [`模型占用 ${modelSize(now.bytes)}，可用 ${modelSize(now.free)}。在设置行的菜单中移除会删除这台电脑上的模型文件以及 Orbit 下载的 llama.cpp 构建，笔记会保留。`, `Model: ${modelSize(now.bytes)}. Free: ${modelSize(now.free)}. Removing it from the settings row menu deletes the model file and any llama.cpp build Orbit downloaded on this computer and keeps your notes.`] })
        : !now.storageBlocked && h(SettingIntro, { text: [`下载 ${offer ? modelSize(offer.bytes) : "约 310 MB"}，可用 ${modelSize(offer?.free ?? now.free)}。模型保存在库外，不同步。`, `Download: ${offer ? modelSize(offer.bytes) : "about 310 MB"}. Free: ${modelSize(offer?.free ?? now.free)}. Stored outside the vault, not synced.`] }),
      offer && h(SettingIntro, { text: [`另需预留 ${modelSize(offer.reserve)}。点击下载即表示同意许可并启用本地索引。`, `Keep another ${modelSize(offer.reserve)} free. Downloading accepts the licence and enables local indexing.`] }),
      offer?.program && h(SettingIntro, { text: [`这台电脑没有 llama.cpp：会同时下载 ${offer.program.name}（${offer.program.licence}，${modelSize(offer.program.bytes)}），来自 ${new URL(offer.program.url).host}，下载后验证 SHA-256，保存在库外 Orbit 的缓存文件夹，不会自行更新；移除本地模型时会一并删除。`, `This computer has no llama.cpp: ${offer.program.name} (${offer.program.licence}, ${modelSize(offer.program.bytes)}) is downloaded with it from ${new URL(offer.program.url).host}, checked against its SHA-256 and kept in Orbit’s cache outside the vault. It never updates itself; removing the local model deletes it too.`] }),
      offer?.program && h(ItemLink, { title: "MIT", to: "web", onOpen: () => { ui.ground.win.peek().open("https://opensource.org/license/mit", "_blank", "noopener,noreferrer"); } }),
      h(SettingIntro, { text: ["Google 的文本模型，由 ggml-org 转为 Q8 GGUF。从 Hugging Face 下载后验证 SHA-256。", "Google’s text model, converted to Q8 GGUF by ggml-org. Orbit verifies the SHA-256 after downloading from Hugging Face."] }),
      h(ItemLink, { title: "Apache 2.0", to: "web", onOpen: () => { ui.ground.win.peek().open("https://www.apache.org/licenses/LICENSE-2.0", "_blank", "noopener,noreferrer"); } }),
      current && offer && h(LoadingState, { kind: "line", progress: current.received / whole, delay: 0, deadline: 0, label: ["正在下载", "Downloading"] }),
      current && offer && h(SettingIntro, { text: [`${modelSize(current.received)} / ${modelSize(whole)} · 停止后删除未下完的文件。`, `${modelSize(current.received)} / ${modelSize(whole)} · Stopping discards the partial file.`] }),
      !!lack && h(AlertBar, { tone: "warn", text: [`空间不足，还差 ${modelSize(lack)}。请先释放空间。`, `Free another ${modelSize(lack)} to download.`], exits: [{ label: ["再检查一次", "Check again"], onPress: ({ event }) => manage({ action: "review" }, event) }] }),
      said);
  };
});

export const serverView = (ownServers: (look: Look) => readonly Server[]): Draw => (screen, stay) => {
  if (stay.deviceKind !== "computer" || stay.by.agent || stay.by.person !== stay.me) return screen.close();
  mount(screen, stay, () => h(ServerForm, { screen, stay, ownServers }));
};
export const localView = (panel: LocalPanel): Draw => (screen, stay) => { mount(screen, stay, () => h(LocalSearch, { screen, stay, panel })); };
export const picker = (goOn: Continue, approvals: Approvals): Draw => (screen, stay) => { mount(screen, stay, () => h(PickModel, { screen, stay, goOn, approvals })); };
export const reader = (approvals: Approvals): Draw => (screen, stay) => { mount(screen, stay, () => h(ReadTerms, { screen, stay, approvals })); };
export const spendingView: Draw = (screen, stay) => { mount(screen, stay, () => h(MonthUse, { screen, stay })); };
