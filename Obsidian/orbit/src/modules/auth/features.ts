import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"auth.api-key","zh":"用 API 密钥连接模型账号","en":"Connect a model account with an API key","what":"Only the member who added an account on this device can select or use it. API keys go to the keychain and their own provider, never to another member. Another key ends every yes given for the old one.","platforms":"all"},
  {"id":"auth.key-check","zh":"检查密钥能不能用","en":"See whether a key works","what":"Orbit checks the provider’s model list or OpenRouter’s current key record without requesting an answer. On a phone or tablet, only Anthropic also gets its required direct-browser header. Until it has said yes an account is not called ready, and the reason stands beside it.","platforms":"all"},
  {"id":"auth.remove-account","zh":"移除账号和它的密钥","en":"Remove an account and its key","what":"The person disables the account; no other takes its place. An agent may finish removal only after the key is gone. A key that the keychain won't let go of is named until it is gone.","platforms":"all"},
  {"id":"auth.ways","zh":"看有哪些连接方式","en":"See which ways to connect are open","what":"Lists API keys including MiniMax M Plan, own servers, installed programs and blocked sign-ins, with the action or reason for each.","platforms":"all"},
] as const satisfies readonly Feature<"auth">[];
