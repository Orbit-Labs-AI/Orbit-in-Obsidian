import type { ConnectWay } from "../../contracts/auth.ts";
import type { Net } from "../../contracts/services.ts";
import type { Words } from "../../kernel/index.ts";

export interface Provider {
  readonly id: string;
  readonly name: string;
  readonly host: string;
  readonly begins: readonly string[];
  /** The page on which a person makes a key; looked up on 29 December 2026. */
  readonly keys: string;
  readonly list: { readonly path: string; readonly holds: string; readonly headers?: Readonly<Record<string, string>> };
  readonly plan: { readonly name: Words; readonly why: string; readonly says: Words };
  signIn(key: string, web: boolean): Readonly<Record<string, string>>;
  refuses(status: number, body: string): boolean;
}

const plan = (zh: string, en: string, why: string, says: Words) => ({ name: { zh, en }, why, says });
const notRegistered = (name: string): Words => ({
  zh: `Orbit 还没有在 ${name} 登记，暂时不能用订阅登录。可以改用 API 密钥。`,
  en: `Orbit isn't registered at ${name} yet, so signing in with a subscription isn't possible. An API key works.`,
});

export const providers: readonly Provider[] = [
  {
    id: "anthropic", name: "Anthropic", host: "api.anthropic.com", begins: ["sk-ant-"], keys: "https://console.anthropic.com/settings/keys",
    list: { path: "/v1/models?limit=1", holds: "data", headers: { "anthropic-version": "2023-06-01" } },
    signIn: (key, web) => ({ "x-api-key": key, ...web && { "anthropic-dangerous-direct-browser-access": "true" } }), refuses: status => status === 401,
    plan: plan("Claude 订阅", "Claude subscription", "not-allowed", {
      zh: "Anthropic 不允许别的程序用这种订阅登录。可以改用 API 密钥。",
      en: "Anthropic doesn't allow other programs to sign in with this subscription. An API key works.",
    }),
  },
  {
    id: "openai", name: "OpenAI", host: "api.openai.com", begins: ["sk-proj-", "sk-svcacct-", "sk-admin-"], keys: "https://platform.openai.com/api-keys",
    list: { path: "/v1/models", holds: "data" },
    signIn: key => ({ authorization: `Bearer ${key}` }), refuses: status => status === 401,
    plan: plan("ChatGPT 订阅", "ChatGPT subscription", "not-registered", notRegistered("OpenAI")),
  },
  {
    id: "google", name: "Google", host: "generativelanguage.googleapis.com", begins: ["AIza"], keys: "https://aistudio.google.com/apikey",
    list: { path: "/v1beta/models?pageSize=1", holds: "models" },
    signIn: key => ({ "x-goog-api-key": key }), refuses: (status, body) => status === 401 || status === 400 && body.includes("API_KEY_INVALID"),
    plan: plan("Google AI Ultra 订阅", "Google AI Ultra subscription", "not-registered", notRegistered("Google")),
  },
];
export const providerAt = (id: string): Provider | undefined => providers.find(one => one.id === id);
export const looksLikeKey = (text: string): boolean => /(?:^|\s)sk-/.test(text) || providers.some(({ begins }) => begins.some(start => text.includes(start)));
export const ownerOf = (key: string): Provider | undefined => providers.find(({ begins }) => begins.some(start => key.startsWith(start)));

export function takes({ host }: Provider, address: string): boolean {
  try {
    const url = new URL(address);
    return url.protocol === "https:" && url.host === host && !url.username && !url.password;
  } catch { return false; }
}

export const waysOf = (blocked: ConnectWay["blocked"]): readonly ConnectWay[] => providers.flatMap(({ id, name, plan }): ConnectWay[] => [
  { provider: id, providerName: name, method: "api-key", name: { zh: "API 密钥", en: "API key" }, blocked },
  { provider: id, providerName: name, method: "plan", name: plan.name, blocked: { why: plan.why, says: plan.says } },
]);

export type Answer = "ready" | "refused" | "offline" | "silent" | "busy" | "turned-away";
const lists = (body: string, holds: string): boolean => {
  try { return Array.isArray((JSON.parse(body) as Record<string, unknown> | null)?.[holds]); } catch { return false; }
};

export async function ask(provider: Provider, signIn: Readonly<Record<string, string>>, net: Net, signal: AbortSignal): Promise<Answer> {
  const { path, holds, headers } = provider.list;
  try {
    const { status, out } = await net.open({
      url: `https://${provider.host}${path}`, headers: { accept: "application/json", ...headers, ...signIn }, most: 2_000_000, why: "auth.check-account",
    }, signal);
    const decoder = new TextDecoder();
    let text = "";
    for await (const piece of out) text += decoder.decode(piece, { stream: true });
    if (provider.refuses(status, text)) return "refused";
    if (status === 403) return "turned-away";
    if (status === 429) return "busy";
    return status === 200 && lists(text, holds) ? "ready" : "silent";
  } catch { return net.online ? "silent" : "offline"; }
}
