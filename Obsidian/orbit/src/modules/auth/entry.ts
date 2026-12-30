import { accounts, checkAccount, createAccount, updateAccount, type AccountKey, type Connected, type KeyEntry } from "../../contracts/auth.ts";
import { Refusal, type Context, type Speaker } from "../../kernel/index.ts";
import { belongsTo } from "../../shared/model/profiles.ts";
import type { Keychain } from "./keychain.ts";
import { loginMaterial, ownerOf } from "./providers.ts";
import { badKey, notKept, notNoted, othersKey } from "./words.ts";

const whole = /^[\x21-\x7e]{8,1000}$/;

function keyFor(provider: string, typed: string, nameOf: (provider: string) => string): string {
  const key = typed.trim(), owner = ownerOf(key);
  if (!whole.test(key) || loginMaterial(key)) throw new Refusal("bad-key", badKey);
  if (owner && owner.id !== provider) throw new Refusal("others-key", othersKey(owner.name, nameOf(provider)));
  return key;
}

export function keyEntryFor(context: Context, chain: Keychain, nameOf: (provider: string) => string): KeyEntry {
  const rowOf = (account: AccountKey) => {
    const row = context.get(accounts, account);
    if (!row || !belongsTo(context)(row) || row.state === "leaving") throw new Refusal("gone", checkAccount.refuses.gone);
    return row;
  };
  const take = async (account: AccountKey, revision: number, key: string, person: Speaker, kept?: () => void): Promise<Connected> => {
    const failed = await context.work.run({ keys: [chain.turnOf(account)], lane: "now" }, async () => {
      const { label, state } = rowOf(account);
      return await chain.keep(account, revision, key) ? null : { account, state, blocked: notKept(label) };
    });
    if (failed) return failed;
    kept?.();
    try { return await context.work.run({ lane: "now" }, async () => ({ account, ...(await person.call(checkAccount, { account })).out })); }
    catch {
      const { label, state } = rowOf(account);
      return { account, state, blocked: notNoted(label) };
    }
  };
  return {
    async connect({ provider, label, key: typed }, { caller, press, kept }) {
      const key = keyFor(provider, typed, nameOf);
      if (label.includes(key) || loginMaterial(label)) throw new Refusal("name-is-key", createAccount.refuses["name-is-key"]);
      const { account, revision } = await context.work.run({ keys: ["auth:admit"], lane: "now" }, async () => {
        const { out } = await caller.call(createAccount, { provider, label }, { press });
        return { account: out.account, revision: rowOf(out.account).revision };
      });
      return take(account, revision, key, caller, kept);
    },
    async replace({ account, key: typed }, { caller, press, kept }) {
      const key = keyFor(rowOf(account).provider, typed, nameOf);
      await caller.call(updateAccount, { account, newKey: true }, { press });
      return take(account, rowOf(account).revision, key, caller, kept);
    },
  };
}
