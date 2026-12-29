import type { accounts, Blocked, Standing } from "../../contracts/auth.ts";
import type { Rec, Words } from "../../kernel/index.ts";
import { providerAt } from "./providers.ts";

export type Account = Rec<typeof accounts>;
type Trouble = NonNullable<Account["trouble"]>;
type Say = (label: string, provider: string) => Words;

const states: Readonly<Record<Exclude<Account["state"], "ready">, Say>> = {
  missing: label => ({ zh: `钥匙串里没有“${label}”的密钥，请重新填写。`, en: `The keychain has no key for “${label}”. Enter it again.` }),
  unchecked: label => ({ zh: `还没有检查过“${label}”能不能用。`, en: `“${label}” hasn't been checked yet.` }),
  refused: (label, provider) => ({ zh: `${provider} 不接受“${label}”的密钥，它可能已被删除或过期。`, en: `${provider} refuses the key of “${label}”. It may have been deleted or have expired.` }),
  leaving: label => ({ zh: `“${label}”已经停用，正在从钥匙串删除它的密钥。`, en: `“${label}” has been disabled, and its key is being removed from the keychain.` }),
};
const troubles: Readonly<Record<Trouble, Say>> = {
  offline: label => ({ zh: `Orbit 现在不能联网，所以没能检查“${label}”。`, en: `Orbit can't use the network now, so “${label}” couldn't be checked.` }),
  silent: (label, provider) => ({ zh: `${provider} 没有返回可用响应，暂时无法确认“${label}”是否可用。`, en: `${provider} returned no usable response, so Orbit couldn’t verify whether “${label}” works.` }),
  busy: (label, provider) => ({ zh: `${provider} 当前请求过多，请稍后再检查“${label}”。`, en: `${provider} is temporarily rate-limiting requests. Try checking “${label}” again shortly.` }),
  "turned-away": (label, provider) => ({
    zh: `${provider} 拒绝了对“${label}”的检查：可能是密钥没有列出模型的权限，也可能是该服务不支持当前地区。`,
    en: `${provider} refused to check “${label}”: the key may lack permission to list models, or the provider doesn't serve this region.`,
  }),
  keychain: label => ({ zh: `现在读不到“${label}”在钥匙串里的密钥。`, en: `The key of “${label}” can't be read from the keychain now.` }),
};
const kept = (label: string): Words => ({ zh: `“${label}”已经停用，但它的密钥没能从钥匙串删除。请再移除一次。`, en: `“${label}” has been disabled, but its key couldn't be removed from the keychain. Try removing it again.` });

export const nameOf = (provider: string): string => providerAt(provider)?.name ?? provider;
/** `at` is what the provider is called; only a server of the person's own has a name that isn't known here. */
export function troubleWith({ label, provider }: Pick<Account, "label" | "provider">, trouble: Trouble, at = nameOf(provider)): Blocked {
  return { why: trouble, says: troubles[trouble](label, at) };
}
export function standingOf(row: Pick<Account, "label" | "provider" | "state" | "trouble">, at = nameOf(row.provider)): Standing {
  const { state, label, trouble } = row;
  if (state === "ready") return { state, blocked: null };
  if (state === "leaving") return { state, blocked: { why: trouble ?? state, says: trouble ? kept(label) : states.leaving(label, at) } };
  return { state, blocked: state === "unchecked" && trouble ? troubleWith(row, trouble, at) : { why: state, says: states[state](label, at) } };
}
export const noKeychain: Blocked = {
  why: "no-keychain", says: { zh: "这台设备不能安全地保存密钥，所以不能连接账号。", en: "This device can't keep a key safely, so no account can be connected." },
};
export const notKept = (label: string): Blocked => ({
  why: "not-kept", says: { zh: `“${label}”的密钥没能存进钥匙串，请再试一次。`, en: `The key of “${label}” couldn't be put into the keychain. Try again.` },
});
export const notNoted = (label: string): Blocked => ({
  why: "not-noted", says: { zh: `“${label}”的密钥已经存好，但没能记下检查结果。请再检查一次。`, en: `The key of “${label}” is stored, but the result of its check couldn't be saved. Check it again.` },
});
export const badKey: Words = { zh: "这不像一个完整的密钥，请重新复制。它不含空格，也不换行。", en: "This doesn't look like a whole key. Copy it again: it has no spaces and no line breaks." };
export const othersKey = (owner: string, provider: string): Words => ({
  zh: `这像是 ${owner} 的密钥，不会发给 ${provider}。请检查选的服务商。`, en: `This looks like a key of ${owner} and won't be sent to ${provider}. Check which provider is chosen.`,
});
export const changed = (label: string): Words => ({ zh: `“${label}”的账号或密钥刚刚变了，所以没有发送。`, en: `The account or key of “${label}” has just changed, so nothing was sent.` });
export const elsewhere = (label: string): Words => ({ zh: `“${label}”的密钥只发给它自己的服务商。`, en: `The key of “${label}” is only sent to its own provider.` });
