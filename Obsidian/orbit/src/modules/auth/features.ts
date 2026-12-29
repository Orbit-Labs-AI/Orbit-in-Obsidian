import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"auth.api-key","zh":"用 API 密钥连接模型账号","en":"Connect a model account with an API key","what":"The key is typed into the window, goes into the keychain of this device and to its own provider, and nowhere else. Another key ends every yes given for the old one.","platforms":"all"},
  {"id":"auth.key-check","zh":"检查密钥能不能用","en":"See whether a key works","what":"The provider is asked, which costs nothing. On a phone or tablet, only Anthropic also gets its required direct-browser header. Until it has said yes an account is not called ready, and the reason stands beside it.","platforms":"all"},
  {"id":"auth.remove-account","zh":"移除账号和它的密钥","en":"Remove an account and its key","what":"The person disables the account; no other takes its place. An agent may finish removal only after the key is gone. A key that the keychain won't let go of is named until it is gone.","platforms":"all"},
  {"id":"auth.ways","zh":"看有哪些连接方式","en":"See which ways to connect are open","what":"For each provider the ways that work, and the reason where one doesn't, such as a subscription that may not be used.","platforms":"all"},
] as const satisfies readonly Feature<"auth">[];
