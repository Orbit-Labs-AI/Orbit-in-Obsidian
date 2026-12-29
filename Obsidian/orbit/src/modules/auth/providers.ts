import type { ConnectWay, OtherWay } from "../../contracts/auth.ts";
import type { Net } from "../../contracts/services.ts";
import type { Words } from "../../kernel/index.ts";
import { deepseek, groq, minimax, mistral, moonshotai, openrouter, xai, type ProviderRoute } from "../../shared/model/routes.ts";

export interface Provider {
  readonly id: string;
  readonly name: string;
  /** The key goes to nothing outside this address. */
  readonly address: string;
  readonly begins: readonly string[];
  readonly keys?: string;
  /** Where the models are listed, which shows whether a key works. A server of the person's own may not have it; then its first request shows it. */
  readonly list: { readonly path: string; readonly holds: string; readonly headers?: Readonly<Record<string, string>>; readonly missing?: true };
  readonly keyName?: Words;
  readonly plan?: { readonly name: Words; readonly why: string; readonly says: Words };
  signIn(key: string, web: boolean): Readonly<Record<string, string>>;
  refuses(status: number, body: string): boolean;
}

const plan = (zh: string, en: string, why: string, says: Words) => ({ name: { zh, en }, why, says });
const notRegistered = (name: string): Words => ({
  zh: `Orbit 尚未在 ${name} 登记，不能直接用订阅登录。请在电脑的“其他 Agent 程序”中通过 Pi 登录，或改用 API 密钥。`,
  en: `Orbit isn't registered for direct sign-in at ${name}. On a computer, sign in through Pi under Other agent programs, or use an API key.`,
});

const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
const hosted = ({ provider: id, name, address }: ProviderRoute, path: string, begins: readonly string[] = [], holds = "data"): Provider => ({
  id, name, address: new URL(address("")).origin, begins, list: { path, holds }, signIn: bearer, refuses: status => status === 401,
});

const kimiCode = {
  id: "kimi-coding", name: "Kimi Code",
  says: {
    zh: "Kimi Code 订阅仅限个人交互使用。Orbit 还不能排除自动请求，请改用 Moonshot AI 的 API 密钥。",
    en: "Kimi Code subscriptions are for personal interactive use only. Orbit can't exclude automated requests yet. Use a Moonshot AI API key instead.",
  },
};

export const providers: readonly Provider[] = [
  {
    id: "anthropic", name: "Anthropic", address: "https://api.anthropic.com", begins: ["sk-ant-"], keys: "https://console.anthropic.com/settings/keys",
    list: { path: "/v1/models?limit=1", holds: "data", headers: { "anthropic-version": "2023-06-01" } },
    signIn: (key, web) => ({ "x-api-key": key, ...web && { "anthropic-dangerous-direct-browser-access": "true" } }), refuses: status => status === 401,
    plan: plan("Claude 订阅", "Claude subscription", "not-allowed", {
      zh: "Anthropic 不允许别的程序用这种订阅登录。可以改用 API 密钥。",
      en: "Anthropic doesn't allow other programs to sign in with this subscription. An API key works.",
    }),
  },
  {
    id: "openai", name: "OpenAI", address: "https://api.openai.com", begins: ["sk-proj-", "sk-svcacct-", "sk-admin-"], keys: "https://platform.openai.com/api-keys",
    list: { path: "/v1/models", holds: "data" },
    signIn: key => ({ authorization: `Bearer ${key}` }), refuses: status => status === 401,
    plan: plan("ChatGPT 订阅", "ChatGPT subscription", "not-registered", notRegistered("OpenAI")),
  },
  {
    id: "google", name: "Google", address: "https://generativelanguage.googleapis.com", begins: ["AIza", "AQ."], keys: "https://aistudio.google.com/apikey",
    list: { path: "/v1beta/models?pageSize=1", holds: "models" },
    signIn: key => ({ "x-goog-api-key": key }), refuses: (status, body) => status === 401 || status === 400 && body.includes("API_KEY_INVALID"),
    plan: plan("Google AI Ultra 订阅", "Google AI Ultra subscription", "not-registered", notRegistered("Google")),
  },
  hosted(deepseek, "/models"),
  hosted(moonshotai, "/v1/models"),
  {
    ...hosted(minimax, "/anthropic/v1/models"),
    signIn: key => ({ "x-api-key": key }),
    keyName: { zh: "API 密钥或 M Plan 密钥", en: "API key or M Plan key" },
  },
  hosted(xai, "/v1/models", ["xai-"]),
  hosted(openrouter, "/api/v1/key", ["sk-or-"], "current-key"),
  hosted(groq, "/openai/v1/models", ["gsk_"]),
  hosted(mistral, "/v1/models"),
];
export const providerAt = (id: string): Provider | undefined => providers.find(one => one.id === id);
export const ownServer = ({ provider: id, providerName: name, keyAt: address }: OtherWay & { readonly keyAt: string }): Provider => ({
  id, name, address, begins: [], list: { path: "/models", holds: "data", missing: true },
  signIn: key => ({ authorization: `Bearer ${key}` }), refuses: status => status === 401,
});
function isJsonObject(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return false;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) && Object.keys(parsed).length > 0;
  } catch { return false; }
}
export const loginMaterial = (text: string): boolean =>
  /(?:sk-ant-o(?:at|rt)\d*-|gh[our]_|github_pat_|ya29\.|1\/\/|eyJ[\w-]+\.eyJ[\w-]+\.|\bBearer\s|(?:^|[\s"'=:,;])(?:rt_[A-Za-z0-9._-]{8,}|sess-[A-Za-z0-9._-]{8,})|(?:__Secure-|__Host-)[A-Za-z0-9._-]+=|\b(?:Set-)?Cookie\s*:|(?:^|[\s"'`])[A-Za-z0-9._-]+=[^;\s]+;\s*[A-Za-z0-9._-]+=[^;\s]+|"(?:access|refresh|access_token|refresh_token|session_token|id_token|oauth|cookies?|credentials|token)"\s*:)/i.test(text)
  || isJsonObject(text);
export const looksLikeKey = (text: string): boolean => loginMaterial(text) || /(?:^|\s)sk-/.test(text) || providers.some(({ begins }) => begins.some(start => text.includes(start)));
export const ownerOf = (key: string): Pick<Provider, "id" | "name"> | undefined => key.startsWith("sk-kimi-") ? kimiCode : providers.find(({ begins }) => begins.some(start => key.startsWith(start)));

export function takes({ address: base }: Provider, address: string): boolean {
  try {
    const url = new URL(address), { origin, pathname } = new URL(base);
    return url.origin === origin && url.pathname.startsWith(pathname.replace(/\/*$/, "/")) && !url.username && !url.password;
  } catch { return false; }
}

export const waysOf = (blocked: ConnectWay["blocked"], accountsAt: (provider: string) => number): readonly ConnectWay[] => [...providers.flatMap(({ id, name, plan, keyName }): ConnectWay[] => {
  const n = accountsAt(id), says = blocked?.says ?? (n
    ? { zh: `已保存 ${n} 个 ${name} 账号。`, en: `${n} ${n === 1 ? "account" : "accounts"} at ${name} ${n === 1 ? "is" : "are"} saved on this device.` }
    : { zh: `还没有连接 ${name} 的账号。`, en: `No account at ${name} is connected yet.` });
  return [
    { provider: id, providerName: name, method: "api-key", name: keyName ?? { zh: "API 密钥", en: "API key" }, says, act: blocked ? "none" : "connect", blocked },
    ...plan ? [{ provider: id, providerName: name, method: "plan" as const, name: plan.name, says: plan.says, act: "none" as const, blocked: { why: plan.why, says: plan.says } }] : [],
  ];
}), {
  provider: kimiCode.id, providerName: kimiCode.name, method: "plan", name: { zh: "Kimi Code 订阅", en: "Kimi Code subscription" },
  says: kimiCode.says, act: "none", blocked: { why: "interactive-only", says: kimiCode.says },
}];
/** What another module says about its way, and that the key is still missing where it takes one. */
export const otherWay = ({ keyAt, ...way }: OtherWay, blocked: ConnectWay["blocked"], accountsAt: (provider: string) => number): ConnectWay =>
  keyAt === undefined || accountsAt(way.provider) ? way
  : blocked ? { ...way, says: blocked.says, act: "none", blocked }
  : { ...way, says: { zh: `“${way.providerName}”还没有密钥。`, en: `“${way.providerName}” has no key yet.` }, act: "connect" };

export type Answer = "ready" | "refused" | "offline" | "silent" | "busy" | "turned-away";
const lists = (body: string, holds: string): boolean => {
  try {
    const reply = JSON.parse(body) as Record<string, unknown> | null;
    if (holds !== "current-key") return Array.isArray(reply?.[holds]);
    const data = reply?.data;
    return typeof data === "object" && data !== null && "label" in data && typeof data.label === "string"
      && !("disabled" in data && data.disabled) && !("is_management_key" in data && data.is_management_key)
      && !("is_provisioning_key" in data && data.is_provisioning_key);
  } catch { return false; }
};

export async function ask(provider: Provider, signIn: Readonly<Record<string, string>>, net: Net, signal: AbortSignal): Promise<Answer> {
  const { path, holds, headers, missing } = provider.list;
  try {
    const { status, out } = await net.open({
      url: provider.address + path, headers: { accept: "application/json", ...headers, ...signIn }, most: 2_000_000, why: "auth.check-account",
    }, signal);
    const decoder = new TextDecoder();
    let text = "";
    for await (const piece of out) text += decoder.decode(piece, { stream: true });
    if (provider.refuses(status, text)) return "refused";
    if (status === 403) return "turned-away";
    if (status === 429) return "busy";
    if (missing && (status === 404 || status === 405)) return "ready";
    return status === 200 && lists(text, holds) ? "ready" : "silent";
  } catch { return net.online ? "silent" : "offline"; }
}
