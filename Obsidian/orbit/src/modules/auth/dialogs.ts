import {
  accounts, checkAccount, deleteAccount, listAccounts, listWays, updateAccount, type AccountKey, type AccountLine, type Blocked, type Connected, type ConnectWay, type KeyEntry, type Pressed,
} from "../../contracts/auth.ts";
import { Refusal, type Draw, type Screen, type Speaker, type Stay, type Words } from "../../kernel/index.ts";
import { AlertBar, asWritten, Button, component, h, mount, pair, PlainField, s, Segmented, SettingIntro, SettingSheet, state, type Child } from "../../ui/index.ts";

const failed: Blocked = { why: "failed", says: { zh: "没有完成，可以再试一次。", en: "That did not work. You can try again." } };
/** The key is in the keychain, and only the answer about it is missing. */
const waits: ReadonlySet<string> = new Set(["offline", "silent", "busy", "turned-away", "keychain", "not-noted", "unchecked"]);
const parts = { screen: s.own<Screen>(), stay: s.own<Stay>() };
const quiet = { words: {}, role: "group", keys: [], states: { rest: ["平时", "At rest"] } } as const;

/** One act at a time, with what is said if it did not work. Nothing of an unknown error is shown or reported, because nobody can tell whether it repeats a key. */
function acting(ui: { readonly ground: { report(error: unknown): void } }, { screen }: { readonly screen: Screen }) {
  const busy = state(false), trouble = state<Blocked | null>(null);
  const act = async (event: Event, work: (press: Pressed["press"]) => Promise<Blocked | null>): Promise<void> => {
    if (busy.peek()) return;
    busy.value = true;
    trouble.value = null;
    try {
      const press = screen.pressed(event), left = await work(press);
      if (left) trouble.value = left; else screen.close();
    } catch (error) {
      const says = error instanceof Refusal ? error.says as Words | undefined : undefined;
      if (!says) ui.ground.report(new Error("A dialog of the accounts did not finish"));
      trouble.value = error instanceof Refusal && says ? { why: error.code, says } : failed;
    } finally { busy.value = false; }
  };
  return { act, trouble };
}

const onEnter = (ui: { readonly life: { on(target: EventTarget, type: string, hear: (event: any) => void): unknown } }, { el }: Screen, run: (event: Event) => void): void => {
  ui.life.on(el, "keydown", (event: KeyboardEvent) => { if (event.key === "Enter" && !event.isComposing && (event.target as HTMLElement).matches("input")) run(event); });
};

const EnterKey = component({
  id: "auth-enter-key",
  name: ["填写密钥", "Enter a key"],
  purpose: ["连接账号，或者给账号换一个密钥；说清密钥存在哪里、发给谁。", "Connects an account, or gives one another key, and says where the key is kept and who receives it."],
  props: { ...parts, entry: s.own<KeyEntry>(), person: s.own<() => Speaker>() },
  ...quiet,
}, ui => {
  const { screen, stay, entry, person } = ui.props.peek(), input = screen.input as { readonly provider?: string | null; readonly account?: AccountKey };
  const ways = state<readonly ConnectWay[]>([]), closed = state<Blocked | null>(null), kept = state<readonly AccountLine[]>([]);
  const provider = state(input.provider ?? ""), label = state(""), key = state(""), account = state<AccountKey | null>(input.account ?? null);
  const { act, trouble } = acting(ui, { screen });
  let offered = "";
  const nameOf = (id: string) => ways.peek().find(one => one.provider === id)?.providerName ?? id;
  const offerName = () => {
    if (!provider.peek() || label.peek() !== offered) return;
    const taken = new Set(kept.peek().filter(one => one.provider === provider.peek()).map(one => one.label)), name = nameOf(provider.peek());
    offered = name;
    for (let n = 2; taken.has(offered); n += 1) offered = `${name} ${n}`;
    label.value = offered;
  };
  ui.life.own(stay.answer(listWays, {}, answer => { ways.value = answer.ways; closed.value = answer.blocked; offerName(); }));
  ui.life.own(stay.answer(listAccounts, {}, answer => { kept.value = answer.accounts; if (!account.peek()) offerName(); }));
  ui.life.own(() => { key.value = ""; });
  const after = ({ account: made, blocked }: Connected): Blocked | null => {
    account.value = made;
    if (blocked?.why !== "not-kept") key.value = "";
    return blocked;
  };
  const send = (event: Event) => {
    if (missing()) return;
    const typed = key.peek(), known = account.peek();
    void act(event, async press => after(known
      ? await entry.replace({ account: known, key: typed }, { caller: person(), press })
      : await entry.connect({ provider: provider.peek(), label: label.peek(), key: typed }, { caller: person(), press })));
  };
  const missing = (): readonly [string, string] | undefined =>
    closed.value ? pair(closed.value.says)
    : !account.value && !provider.value ? ["先选择服务商", "Choose the provider first"]
    : !account.value && !label.value.trim() ? ["先给账号起个名字", "Give the account a name first"]
    : !key.value.trim() ? ["先填写密钥", "Enter the key first"] : undefined;
  onEnter(ui, screen, send);
  return () => {
    const one = kept.value.find(line => line.account === account.value), at = one?.provider ?? provider.value, name = one?.providerName ?? nameOf(at);
    const plan = ways.value.find(way => way.provider === at && way.method === "plan" && way.blocked), again = trouble.value && account.value && waits.has(trouble.value.why) ? account.value : null;
    return h(SettingSheet, { act: h(Button, { label: account.value ? ["保存并检查", "Save and check"] : ["连接", "Connect"], tone: "main", blocked: missing(), onPress: ({ event }) => send(event) }) },
      one ? h(SettingIntro, { text: [`${name} 的账号“${one.label}”。新密钥一保存，原来的马上失效。`, `The account “${one.label}” at ${name}. The present key ends as soon as another is saved.`] })
        : h(Segmented, {
          label: ["服务商", "Provider"], along: "column", value: provider, onPick: () => { key.value = ""; offerName(); },
          options: ways.value.filter(way => way.method === "api-key").map(way => ({ id: way.provider, label: asWritten(way.providerName), ...(way.blocked && { blocked: pair(way.blocked.says) }) })),
        }),
      plan?.blocked && h(SettingIntro, { text: pair(plan.blocked.says) }),
      !one && h(PlainField, { label: ["账号的名字", "Name of the account"], value: label, kind: "words", note: ["只为自己认得它，会显示在设置里", "For you to know it by; the settings show it"] }),
      h(PlainField, { label: ["API 密钥", "API key"], value: key, kind: "secret", first: Boolean(input.provider ?? input.account) }),
      h(SettingIntro, { text: at
        ? [`密钥只存进这台设备的钥匙串，不写进仓库，也不会同步。它只发给 ${name}；你提问时，问题和为它读到的内容也发给 ${name}，费用由这个账号付。检查密钥不花钱，但看不出账号里还有没有余额。`,
          `The key is kept only in the keychain of this device, never in the vault, and is not synced. It is sent to ${name} alone. When you ask, the question and what is read for it go to ${name} too, and this account pays. Checking the key costs nothing, but doesn't show whether the account has credit.`]
        : ["密钥只存进这台设备的钥匙串，不写进仓库，也不会同步。", "The key is kept only in the keychain of this device, never in the vault, and is not synced."] }),
      closed.value && h(AlertBar, { tone: "crit", text: pair(closed.value.says) }),
      trouble.value && h(AlertBar, {
        tone: "crit", text: pair(trouble.value.says),
        ...(again && { exits: [{ label: ["再检查一次", "Check again"], onPress: ({ event }) => act(event, async () => (await stay.call(checkAccount, { account: again })).out.blocked) }] as const }),
      }));
  };
});

/** What a dialog about one account shows. It closes when the account has gone. */
const aboutOne = (ui: { readonly life: { own(end: () => void): unknown } }, { screen, stay }: { readonly screen: Screen; readonly stay: Stay }) => {
  const { account } = screen.input as { readonly account: AccountKey }, one = state<{ readonly label: string; readonly provider: string } | null>(null);
  ui.life.own(stay.live(accounts, { where: row => row.key === account }, ([row]) => { if (row) one.value = row; else screen.close(); }));
  return { account, one };
};

const Rename = component({
  id: "auth-rename", name: ["账号改名", "Rename an account"], purpose: ["改自己认得账号的名字。", "Changes the name by which one knows an account."], props: parts, ...quiet,
}, ui => {
  const { screen, stay } = ui.props.peek(), { account, one } = aboutOne(ui, { screen, stay }), label = state(one.peek()?.label ?? ""), { act, trouble } = acting(ui, { screen });
  ui.life.own(one.subscribe(now => { if (now && !label.peek()) label.value = now.label; }));
  const save = (event: Event) => { void act(event, async press => { await stay.call(updateAccount, { account, label: label.peek() }, { press }); return null; }); };
  onEnter(ui, screen, save);
  return (): Child => h(SettingSheet, { act: h(Button, { label: ["保存", "Save"], tone: "main", onPress: ({ event }) => save(event) }) },
    h(PlainField, { label: ["账号的名字", "Name of the account"], value: label, kind: "words", first: true, ...(trouble.value && { problem: pair(trouble.value.says) }) }));
});

const Remove = component({
  id: "auth-remove", name: ["移除账号", "Remove an account"], purpose: ["移除之前说清密钥和正在进行的请求会怎样。", "Says what becomes of the key and of requests at work before an account is removed."], props: parts, ...quiet,
}, ui => {
  const { screen, stay } = ui.props.peek(), { account, one } = aboutOne(ui, { screen, stay }), { act, trouble } = acting(ui, { screen });
  return (): Child => one.value && h(SettingSheet, {
    act: h(Button, {
      label: [`移除“${one.value.label}”`, `Remove “${one.value.label}”`], tone: "danger",
      onPress: ({ event }) => act(event, async press => { await stay.call(deleteAccount, { account }, { press }); return null; }),
    }),
  },
  h(SettingIntro, { text: [
    `“${one.value.label}”马上停用，它的密钥从这台设备的钥匙串删除，不能撤销。用它进行的请求会停下。别的账号不会自动顶替，要由你来选。`,
    `“${one.value.label}” is out of use at once, and its key is deleted from the keychain of this device. This can't be undone. Requests that use it stop. No other account steps in by itself; you choose one.`,
  ] }),
  h(SettingIntro, { text: ["密钥在服务商那里仍然有效。不再需要它，就到服务商的网站上删除。", "At the provider the key stays valid. If you no longer need it, delete it on the provider's website."] }),
  trouble.value && h(AlertBar, { tone: "crit", text: pair(trouble.value.says) }));
});

/** `person` outlives the dialog, so that the check of a key goes on when it is closed meanwhile. */
export const drawKeyEntry = (entry: KeyEntry, person: () => Speaker): Draw => (screen, stay) => { mount(screen, stay, () => h(EnterKey, { screen, stay, entry, person })); };
export const drawRename: Draw = (screen, stay) => { mount(screen, stay, () => h(Rename, { screen, stay })); };
export const drawRemove: Draw = (screen, stay) => { mount(screen, stay, () => h(Remove, { screen, stay })); };
