import {
  collection, contract, dialog, flag, give, key, list, maybe, moment, one, operation, orNull, point, shape, text, whole, writes, type Gesture, type Look, type Of, type Speaker,
} from "../kernel/index.ts";
import { supplies } from "./door.ts";
import { net, secrets, surroundings } from "./services.ts";

const account = key("account", { zh: "哪个账号", en: "Which account" });
const provider = text(80, { zh: "哪家服务商，如 anthropic", en: "Which provider, such as anthropic" });
const label = text(60, { zh: "自己认得的名字", en: "A name by which you know it" });
const words = shape({ zh: text(1_000), en: text(1_000) });

export const accountStates = {
  missing: { zh: "钥匙串里没有密钥", en: "No key in the keychain" },
  unchecked: { zh: "还没有检查过", en: "Not checked yet" },
  ready: { zh: "可用", en: "Ready" },
  refused: { zh: "服务商不接受这个密钥", en: "The provider refuses this key" },
  leaving: { zh: "正在移除", en: "Being removed" },
} as const;
export type AccountState = keyof typeof accountStates;
const state = one(accountStates);

export const troubles = ["offline", "silent", "busy", "turned-away", "keychain"] as const;

export const accounts = collection({
  id: "auth.accounts", feature: "auth.api-key", name: { zh: "模型账号", en: "Model accounts" }, key: { key: key("account") }, place: "device", shownAs: "label",
  fields: { provider, label, method: one(["api-key"]), state, revision: whole(1, Number.MAX_SAFE_INTEGER), checked: maybe(moment()), trouble: maybe(one(troubles)) },
  quiet: ["state", "revision", "checked", "trouble"],
});
export type AccountKey = `account:${string}`;

const blocked = orNull(shape({ why: text(60), says: words }));
export type Blocked = NonNullable<Of<typeof blocked>>;
const standing = shape({ state, blocked });
export type Standing = Of<typeof standing>;
const line = shape({ account, provider, providerName: text(80), label, method: one(["api-key"]), checked: orNull(moment()), ...standing.fields });
export type AccountLine = Of<typeof line>;
const way = shape({
  provider, providerName: text(80), name: words, blocked,
  method: one({
    "api-key": { zh: "服务商的 API 密钥", en: "An API key of a provider" }, server: { zh: "自己的模型服务", en: "A model server of one's own" },
    program: { zh: "已经安装的程序，用它自己的登录", en: "An installed program with its own sign-in" }, plan: { zh: "订阅", en: "A subscription" },
  }),
  says: { ...words, says: { zh: "它现在怎样，一句话", en: "How it stands now, in one sentence" } },
  act: orNull(one({
    connect: { zh: "填写密钥", en: "Enter a key" }, check: { zh: "再检查一次", en: "Check again" }, open: { zh: "打开它", en: "Open it" }, choose: { zh: "选择模型", en: "Choose a model" },
  }, { zh: "接下来可以做什么；null 表示现在什么也做不了", en: "What can be done next; null if nothing can be done now" })),
});
export type ConnectWay = Of<typeof way>;

const gone = { zh: "这台设备上没有这个账号了。", en: "This account is no longer on this device." };
const naming = {
  "no-name": { zh: "请给账号起一个名字。", en: "Give the account a name." },
  "name-taken": { zh: "这家服务商已经有一个同名的账号，请换一个名字。", en: "An account at this provider already has this name. Choose another." },
  "name-is-key": { zh: "名字里像是有一个密钥，名字会显示出来，请换一个。", en: "The name seems to contain a key, and names are shown. Choose another." },
};

export const listWays = operation({
  id: "auth.list-ways", feature: "auth.ways", does: "read", agent: "may",
  name: { zh: "列出连接方式", en: "List ways to connect" },
  what: { zh: "列出能连接的模型服务商和方式，不能用的方式附原因。", en: "The model providers and ways to connect them, with the reason where one isn't open." },
  input: shape({}), output: shape({ ways: list(way, 100), blocked }),
  example: { input: {} },
});
export const listAccounts = operation({
  id: "auth.list-accounts", feature: "auth.api-key", does: "read", agent: "may",
  name: { zh: "列出模型账号", en: "List model accounts" },
  what: { zh: "列出这台设备上的模型账号和它们是否可用，不含密钥。", en: "The model accounts on this device and whether they work, never a key." },
  input: shape({ provider: maybe(provider) }), output: shape({ accounts: list(line, 100), blocked }),
  example: { input: { provider: "anthropic" } },
});
export const createAccount = operation({
  id: "auth.create-account", feature: "auth.api-key", does: "write", silent: true, agent: "never", uses: [secrets],
  name: { zh: "添加模型账号", en: "Add a model account" },
  what: { zh: "在这台设备上添加一个还没有密钥的账号。密钥只在窗口里填写。", en: "Adds an account without a key on this device. The key is only entered in the window." },
  input: shape({ provider, label }), output: shape({ account }),
  writes: [writes(accounts, { create: true })],
  refuses: {
    ...naming,
    provider: { zh: "Orbit 还不能用 API 密钥连接这家服务商。", en: "Orbit can't connect to this provider with an API key yet." },
    "too-many": { zh: "账号太多了，请先移除不用的。", en: "There are too many accounts. Remove one that you don't use first." },
  },
});
export const updateAccount = operation({
  id: "auth.update-account", feature: "auth.api-key", does: "write", silent: true, agent: "never", uses: [secrets],
  name: { zh: "修改模型账号", en: "Change a model account" },
  what: { zh: "改名字，或者让现在的密钥马上失效，好换一个新的。", en: "Changes its name, or ends the present key at once so that another can take its place." },
  input: shape({ account, label: maybe(label), newKey: maybe(flag({ zh: "换一个密钥", en: "Another key" })) }),
  writes: [writes(accounts, { fields: ["label", "state", "revision", "checked", "trouble"] })],
  refuses: { ...naming, gone },
});
export const checkAccount = operation({
  id: "auth.check-account", feature: "auth.key-check", does: "write", silent: true, agent: "may", uses: [secrets, net, surroundings],
  name: { zh: "检查模型账号", en: "Check a model account" },
  what: { zh: "看密钥还在不在，再问服务商它能不能用，不产生费用。", en: "Looks whether the key is still there and asks the provider whether it works, which costs nothing." },
  input: shape({ account }), output: standing,
  writes: [writes(accounts, { fields: ["state", "revision", "checked", "trouble"] })],
  refuses: { gone },
});
export const deleteAccount = operation({
  id: "auth.delete-account", feature: "auth.remove-account", does: "write", silent: true, agent: "never", uses: [secrets],
  name: { zh: "移除模型账号", en: "Remove a model account" },
  what: { zh: "账号马上停用，密钥随后从钥匙串删除。服务商那边的密钥仍然有效。", en: "The account ends at once, and its key is then deleted from the keychain. At the provider the key stays valid." },
  input: shape({ account }),
  writes: [writes(accounts, { fields: ["state", "revision", "trouble"] })],
  refuses: { gone },
});
export const finishRemoval = operation({
  id: "auth.finish-removal", feature: "auth.remove-account", does: "write", silent: true, agent: "may", uses: [secrets],
  name: { zh: "完成移除", en: "Finish a removal" },
  what: { zh: "密钥已经不在钥匙串里时，把正在移除的账号从列表去掉。", en: "Takes an account that is being removed off the list once its key has left the keychain." },
  input: shape({ account }),
  writes: [writes(accounts, { delete: true, fields: ["trouble"] })],
  refuses: { gone },
});

const forAccount = shape({ account });
export const connecting = dialog({
  id: "auth.connect", feature: "auth.api-key", name: { zh: "连接账号", en: "Connect an account" }, icon: "key-round", size: "medium",
  input: shape({ provider: maybe(provider) }),
});
export const newKey = dialog({
  id: "auth.new-key", feature: "auth.api-key", name: { zh: "换一个密钥", en: "Enter another key" }, icon: "key-round", size: "small", input: forAccount,
});
export const renaming = dialog({
  id: "auth.rename", feature: "auth.api-key", name: { zh: "给账号改名", en: "Rename the account" }, icon: "pencil", size: "small", input: forAccount,
});
export const removing = dialog({
  id: "auth.remove", feature: "auth.remove-account", name: { zh: "移除账号", en: "Remove the account" }, icon: "trash-2", size: "small", input: forAccount,
});

export interface Pressed { readonly caller: Speaker; readonly press: Gesture | undefined }
export interface Connected extends Standing { readonly account: AccountKey }
export interface KeyEntry {
  connect(typed: { readonly provider: string; readonly label: string; readonly key: string }, by: Pressed): Promise<Connected>;
  replace(typed: { readonly account: AccountKey; readonly key: string }, by: Pressed): Promise<Connected>;
}
export const keyEntry = point<Record<never, never>, KeyEntry>({
  id: "auth.key-entry", feature: "auth.api-key", name: { zh: "填写密钥", en: "Entering a key" },
});

export interface KeyUse { readonly account: AccountKey; readonly revision: number; readonly address: string }
export interface Keys {
  use<T>(of: KeyUse, send: (headers: Readonly<Record<string, string>>, signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T>;
}
export const keyUsers = point<Record<never, never>, (keys: Keys) => void>({
  id: "auth.key-users", feature: "auth.api-key", name: { zh: "用密钥发送请求", en: "Sending with a key" },
});

/** A way to a model that another module knows: a server of the person's own, or an installed program. With `keyAt` it takes a key, which goes to nothing outside that address. */
export interface OtherWay extends ConnectWay { readonly keyAt?: string }
export const otherWays = point<Record<never, never>, (look: Look) => readonly OtherWay[]>({
  id: "auth.other-ways", feature: "auth.ways", name: { zh: "其他连接方式", en: "Other ways to a model" },
});

export const authModule = contract({
  id: "auth", name: { zh: "账号", en: "Accounts" }, what: { zh: "连接模型服务商，把密钥保存在钥匙串里。", en: "Connects model providers and keeps the keys in the keychain." },
  collections: [accounts],
  operations: { checkAccount, createAccount, deleteAccount, finishRemoval, listAccounts, listWays, updateAccount },
  points: [keyEntry, keyUsers, otherWays],
  gives: [
    connecting,
    give(keyEntry, { id: "auth.keychain", feature: "auth.api-key", data: {} }),
    give(supplies, { id: "auth.model-accounts", feature: "auth.api-key", data: {} }),
    newKey, removing, renaming,
  ],
  skill: {
    zh: "账号和 API 密钥只由本人在 Orbit 的设置里填写。不要在对话里索要密钥；用 auth.list-accounts 说明哪里不能用。",
    en: "A person enters accounts and API keys in the settings of Orbit and nowhere else. Never ask for a key in a conversation; auth.list-accounts says what doesn't work.",
  },
});
