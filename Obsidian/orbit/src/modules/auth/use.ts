import { accounts, checkAccount, type AccountKey, type Keys } from "../../contracts/auth.ts";
import { surroundings } from "../../contracts/services.ts";
import { Refusal, type Context } from "../../kernel/index.ts";
import { belongsTo } from "../../shared/model/profiles.ts";
import type { Keychain, Kept } from "./keychain.ts";
import { takes, type Provider } from "./providers.ts";
import { changed, elsewhere, standingOf, troubleWith, type Account } from "./words.ts";

export interface KeyGuard {
  readonly keys: Keys;
  check<T>(
    account: AccountKey,
    revision: number,
    onMissing: (kept: Kept | null) => T,
    send: (provider: Provider, headers: Readonly<Record<string, string>>, signal: AbortSignal) => Promise<T>,
    signal: AbortSignal,
  ): Promise<T>;
}

export function keyGuardFor(context: Context, chain: Keychain, providerAt: (id: string) => Provider | undefined): KeyGuard {
  async function guarded<T>(
    of: { readonly account: AccountKey; readonly revision: number; readonly readyOnly: boolean; readonly address?: string },
    onMissing: (kept: Kept | null, row: Account) => T,
    send: (provider: Provider, headers: Readonly<Record<string, string>>, signal: AbortSignal) => Promise<T>,
    signal: AbortSignal,
  ): Promise<T> {
    const still = (row: Account) =>
      row.revision === of.revision && (of.readyOnly ? row.state === "ready" : row.state !== "leaving");
    const fit = () => {
      const row = context.get(accounts, of.account);
      if (!row || !belongsTo(context)(row) || row.state === "leaving") throw new Refusal("gone", checkAccount.refuses.gone);
      if (row.revision !== of.revision) throw new Refusal("changed", changed(row.label));
      if (of.readyOnly) {
        const { blocked } = standingOf(row);
        if (blocked) throw new Refusal(blocked.why, blocked.says);
      }
      return row;
    };
    const row = fit(), provider = providerAt(row.provider);
    if (!provider || (of.address !== undefined && !takes(provider, of.address))) {
      throw new Refusal("elsewhere", elsewhere(row.label));
    }
    const kept = await chain.read(of.account, of.revision);
    fit();
    if (kept?.is !== "key") return onMissing(kept, row);
    const ended = new AbortController(), until = AbortSignal.any([signal, context.signal, ended.signal]);
    const stop = context.live(accounts, { where: one => one.key === of.account }, rows => {
      if (!rows.some(still)) ended.abort(new Refusal("changed", changed(row.label)));
    });
    try {
      until.throwIfAborted();
      return await send(provider, provider.signIn(kept.key, context.use(surroundings).form !== "computer"), until);
    } finally { stop(); }
  }

  return {
    keys: {
      use: ({ account, revision, address }, send, signal) => guarded(
        { account, revision, readyOnly: true, address },
        (kept, row) => {
          context.work.once(`check:${account}`, "now", async caller => { await caller.call(checkAccount, { account }); });
          const at = providerAt(row.provider)?.name, { why, says } = kept ? standingOf({ ...row, state: "missing" }, at).blocked! : troubleWith(row, "keychain", at);
          throw new Refusal(why, says);
        },
        (_provider, headers, until) => send(headers, until),
        signal,
      ),
    },
    check: (account, revision, onMissing, send, signal) => guarded(
      { account, revision, readyOnly: false },
      kept => onMissing(kept),
      send,
      signal,
    ),
  };
}
