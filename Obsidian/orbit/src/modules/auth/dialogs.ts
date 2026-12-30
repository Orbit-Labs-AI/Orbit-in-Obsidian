import {
  checkAccount, deleteAccount, listAccounts, listWays, otherWays, updateAccount, type AccountKey, type AccountLine, type Blocked, type Connected, type ConnectWay, type KeyEntry, type OtherWay, type Pressed,
} from "../../contracts/auth.ts";
import { Refusal, type Draw, type Look, type Screen, type Speaker, type Stay, type Words } from "../../kernel/index.ts";
import { AlertBar, asWritten, Button, component, Disclosure, h, mount, pair, PlainField, s, Segmented, SettingIntro, SettingSheet, state, UnfoldingAction, type Child, type Life } from "../../ui/index.ts";
import { ownerOf, providerAt } from "./providers.ts";

const failed: Blocked = { why: "failed", says: { zh: "没有完成，可以再试一次。", en: "That did not work. You can try again." } };
/** The key is in the keychain, and only the answer about it is missing. */
const waits: ReadonlySet<string> = new Set(["offline", "silent", "busy", "turned-away", "keychain", "not-noted", "unchecked"]);
const parts = { screen: s.own<Screen>(), stay: s.own<Stay>() };
const quiet = { words: {}, role: "group", keys: [], states: { rest: ["平时", "At rest"] } } as const;

/** One act at a time, with what is said if it did not work. Nothing of an unknown error is shown or reported, because nobody can tell whether it repeats a key. */
function acting(ui: { readonly ground: { report(error: unknown): void } }, { screen }: { readonly screen: Screen }, done?: () => void) {
  const busy = state(false), trouble = state<Blocked | null>(null);
  const act = async (event: Event, work: (press: Pressed["press"]) => Promise<Blocked | null>): Promise<void> => {
    if (busy.peek()) return;
    busy.value = true;
    trouble.value = null;
    try {
      const press = screen.pressed(event), left = await work(press);
      if (left) trouble.value = left;
      else { screen.close(); done?.(); }
    } catch (error) {
      const says = error instanceof Refusal ? error.says as Words | undefined : undefined;
      if (!says) ui.ground.report(new Error("A dialog of the accounts did not finish"));
      trouble.value = error instanceof Refusal && says ? { why: error.code, says } : failed;
    } finally { busy.value = false; }
  };
  return { act, trouble };
}

const onEnter = (ui: { readonly life: Life }, { el }: Screen, run: (event: Event) => void): void => {
  ui.life.on(el, "keydown", (event: KeyboardEvent) => { if (event.key === "Enter" && !event.isComposing && (event.target as HTMLElement).matches("input")) run(event); });
};

const EnterKey = component({
  id: "auth-enter-key",
  name: ["填写密钥", "Enter a key"],
  purpose: ["连接账号，或者给账号换一个密钥；说清密钥存在哪里、发给谁。粘贴的密钥能看出是哪家时，服务商自己选好。", "Connects an account, or gives one another key, and says where the key is kept and who receives it. A key that shows whose it is chooses the provider by itself."],
  props: { ...parts, entry: s.own<KeyEntry>(), person: s.own<() => Speaker>(), tell: s.own<(account: AccountKey) => void>() },
  ...quiet,
}, ui => {
  const { screen, stay, entry, person, tell } = ui.props.peek(), input = screen.input as { readonly provider?: string | null; readonly account?: AccountKey };
  const ways = state<readonly ConnectWay[]>([]), closed = state<Blocked | null>(null), kept = state<readonly AccountLine[]>([]);
  const provider = state(input.provider ?? ""), label = state(""), key = state(""), account = state<AccountKey | null>(input.account ?? null);
  const { act, trouble } = acting(ui, { screen }, () => { if (account.peek()) tell(account.peek()!); });
  let offered = "";
  const ownServers = state<((look: Look) => readonly OtherWay[]) | undefined>(undefined);
  if (stay.deviceKind === "computer" && !stay.by.agent && stay.by.person === stay.me) {
    ui.life.own(stay.items(otherWays, items => { ownServers.value = items.find(one => one.module === "model")?.code; }));
  }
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
  ui.life.own(key.subscribe(typed => {
    const owner = !provider.peek() && !account.peek() && ownerOf(typed.trim());
    if (owner) { provider.value = owner.id; offerName(); }
  }));
  ui.life.own(() => { key.value = ""; });
  const after = (typed: string, { account: made, blocked }: Connected): Blocked | null => {
    account.value = made;
    if (blocked?.why !== "not-kept" && key.peek() === typed) key.value = "";
    return blocked;
  };
  const send = (event: Event) => {
    if (missing()) return;
    const typed = key.peek(), known = account.peek(), kept = () => { if (key.peek() === typed) key.value = ""; };
    void act(event, async press => after(typed, known
      ? await entry.replace({ account: known, key: typed }, { caller: person(), press, kept })
      : await entry.connect({ provider: provider.peek(), label: label.peek(), key: typed }, { caller: person(), press, kept })));
  };
  const missing = (): readonly [string, string] | undefined =>
    closed.value ? pair(closed.value.says)
    : !account.value && !provider.value ? ["先选择服务商", "Choose the provider first"]
    : !key.value.trim() ? ["先填写密钥", "Enter the key first"] : undefined;
  onEnter(ui, screen, send);
  return () => {
    const one = kept.value.find(line => line.account === account.value), at = one?.provider ?? provider.value, name = one?.providerName ?? nameOf(at);
    const keys = providerAt(at)?.keys, destinations = new Map(ownServers.value?.(stay).map(way => [way.provider, way.keyAt]));
    const plan = ways.value.find(way => way.provider === at && way.method === "plan" && way.blocked), again = trouble.value && account.value && waits.has(trouble.value.why) ? account.value : null;
    return h(SettingSheet, { act: h(Button, { label: account.value ? ["保存并检查", "Save and check"] : ["连接", "Connect"], tone: "main", blocked: missing(), onPress: ({ event }) => send(event) }) },
      one ? h(SettingIntro, { text: [`${name} 的账号“${one.label}”。保存新密钥后，原密钥将立即失效。`, `Account “${one.label}” at ${name}. The current key stops being used as soon as a new key is saved.`] })
        : h(Segmented, {
          label: ["服务商", "Provider"], along: "column", value: provider, onPick: () => { key.value = ""; offerName(); },
          options: ways.value.flatMap(way => {
            const option = { id: way.provider, label: asWritten(way.providerName), ...(way.blocked && { blocked: pair(way.blocked.says) }) };
            if (way.method === "api-key") return [option];
            const address = way.method === "server" && destinations.get(way.provider);
            return address ? [{ ...option, note: asWritten(address) }] : [];
          }),
        }),

      h(PlainField, { label: ["API 密钥", "API key"], value: key, kind: "secret", first: Boolean(input.provider ?? input.account) }),
      h(SettingIntro, { text: at
        ? [`密钥只存进这台设备的钥匙串，不写进仓库，也不会同步，只发给 ${name}。连接时检查一次，不花钱。提问时，你的问题和为它读到的内容也会发给 ${name}，费用由这个账号支付；第一次发送之前会先列出条件。`,
          `The key stays in the keychain of this device, never in the vault, isn't synced, and goes to ${name} alone. Connecting checks it once, which costs nothing. Your questions and what is read for them go to ${name} too, and this account pays; the terms are shown before anything is sent for the first time.`]
        : ["密钥只存进这台设备的钥匙串，不写进仓库，也不会同步。", "The key is kept only in the keychain of this device, never in the vault, and is not synced."] }),
      Boolean(at) && h(Disclosure, { label: ["没有密钥，或想用订阅", "No key yet, or a subscription instead"], place: "auth.connect", folds: [{ id: "help", says: ["没有密钥，或想用订阅？", "No key yet, or a subscription instead?"], draw: () => [
        !!keys && h(UnfoldingAction, { icon: "external-link", label: [`到 ${name} 的网站新建密钥`, `Make a key on the website of ${name}`], words: "shown", onPress: () => { ui.ground.win.peek().open(keys, "_blank", "noopener,noreferrer"); } }),
        plan?.blocked && h(SettingIntro, { text: pair(plan.blocked.says) }),
        h(SettingIntro, { text: ["检查密钥看不出账号里还有没有余额。", "A check can't show whether the account has credit."] }),
      ] }] }),
      closed.value && h(AlertBar, { tone: "crit", text: pair(closed.value.says) }),
      trouble.value && h(AlertBar, {
        tone: "crit", text: pair(trouble.value.says),
        ...(again && { exits: [{ label: ["重新检查", "Check again"], onPress: ({ event }) => act(event, async () => (await stay.call(checkAccount, { account: again })).out.blocked) }] as const }),
      }));
  };
});

/** What a dialog about one account shows. It closes when the account has gone. */
const aboutOne = (ui: { readonly life: { own(end: () => void): unknown } }, { screen, stay }: { readonly screen: Screen; readonly stay: Stay }) => {
  const { account } = screen.input as { readonly account: AccountKey }, one = state<{ readonly label: string; readonly provider: string } | null>(null);
  ui.life.own(stay.answer(listAccounts, {}, answer => {
    const row = answer.accounts.find(row => row.account === account);
    if (row) one.value = row; else screen.close();
  }));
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
    h(PlainField, { label: ["账号名称", "Account name"], value: label, kind: "words", first: true, ...(trouble.value && { problem: pair(trouble.value.says) }) }));
});

const Remove = component({
  id: "auth-remove", name: ["移除账号", "Remove account"], purpose: ["移除之前说清密钥和正在进行的请求会怎样。", "Says what becomes of the key and of requests at work before an account is removed."], props: parts, ...quiet,
}, ui => {
  const { screen, stay } = ui.props.peek(), { account, one } = aboutOne(ui, { screen, stay }), { act, trouble } = acting(ui, { screen });
  return (): Child => one.value && h(SettingSheet, {
    act: h(Button, {
      label: [`移除“${one.value.label}”`, `Remove “${one.value.label}”`], tone: "danger",
      onPress: ({ event }) => act(event, async press => { await stay.call(deleteAccount, { account }, { press }); return null; }),
    }),
  },
  h(SettingIntro, { text: [
    `“${one.value.label}”将立即停用，其密钥会从这台设备的钥匙串中删除且无法撤销。正在使用该账号的请求会停止，其他账号不会自动接替，需要由你手动选择。`,
    `“${one.value.label}” will be disabled immediately and its key will be deleted from this device’s keychain. This cannot be undone. In-progress requests using it will stop, and no other account will take over automatically.`,
  ] }),
  h(SettingIntro, { text: ["密钥在服务商那里仍然有效。不再需要它，就到服务商的网站上删除。", "At the provider the key stays valid. If you no longer need it, delete it on the provider's website."] }),
  trouble.value && h(AlertBar, { tone: "crit", text: pair(trouble.value.says) }));
});

/** `person` outlives the dialog, so that the check of a key goes on when it is closed meanwhile. */
export const drawKeyEntry = (entry: KeyEntry, person: () => Speaker, tell: (account: AccountKey) => void): Draw => (screen, stay) => { mount(screen, stay, () => h(EnterKey, { screen, stay, entry, person, tell })); };
export const drawRename: Draw = (screen, stay) => { mount(screen, stay, () => h(Rename, { screen, stay })); };
export const drawRemove: Draw = (screen, stay) => { mount(screen, stay, () => h(Remove, { screen, stay })); };
