import type { AccountKey } from "../../contracts/auth.ts";
import type { Secrets } from "../../contracts/services.ts";
import { digest } from "../../kernel/index.ts";
import { loginMaterial } from "./providers.ts";

export type Kept = { readonly is: "key"; readonly key: string } | { readonly is: "none" | "another" };

const nameOf = (account: AccountKey) => `auth/${account}`;
const sealOf = (account: AccountKey, revision: number, key: string) => digest(JSON.stringify([account, revision, key]));

function opened(text: string, account: AccountKey, revision: number): string | undefined {
  let parts: unknown;
  try { parts = JSON.parse(text); } catch { return undefined; }
  if (!Array.isArray(parts)) return undefined;
  const [seal, key] = parts as readonly unknown[];
  return typeof key === "string" && !loginMaterial(key) && seal === sealOf(account, revision, key) ? key : undefined;
}

export const keychain = (secrets: () => Secrets) => ({
  turnOf: (account: AccountKey) => `key:${account}`,
  async keep(account: AccountKey, revision: number, key: string): Promise<boolean> {
    try { await secrets().set(nameOf(account), JSON.stringify([sealOf(account, revision, key), key])); return true; } catch { return false; }
  },
  async read(account: AccountKey, revision: number): Promise<Kept | null> {
    let text: string | undefined;
    try { text = await secrets().get(nameOf(account)); } catch { return null; }
    if (text === undefined) return { is: "none" };
    const key = opened(text, account, revision);
    return key === undefined ? { is: "another" } : { is: "key", key };
  },
  async drop(account: AccountKey): Promise<boolean> {
    try { await secrets().set(nameOf(account), null); return true; } catch { return false; }
  },
  async isGone(account: AccountKey): Promise<boolean> {
    try { return await secrets().get(nameOf(account)) === undefined; } catch { return false; }
  },
});
export type Keychain = ReturnType<typeof keychain>;
