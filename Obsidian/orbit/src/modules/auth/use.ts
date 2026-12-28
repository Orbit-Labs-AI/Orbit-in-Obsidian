import { accounts, checkAccount, type AccountKey, type Keys } from "../../contracts/auth.ts";
import { Refusal, type Context } from "../../kernel/index.ts";
import type { Keychain } from "./keychain.ts";
import { providerAt, takes } from "./providers.ts";
import { changed, elsewhere, standingOf, troubleWith } from "./words.ts";

export function keysFor(context: Context, chain: Keychain): Keys {
  return {
    async use({ account, revision, address }, send, signal) {
      const fit = () => {
        const row = context.get(accounts, account);
        if (!row || row.state === "leaving") throw new Refusal("gone", checkAccount.refuses.gone);
        if (row.revision !== revision) throw new Refusal("changed", changed(row.label));
        const { blocked } = standingOf(row);
        if (blocked) throw new Refusal(blocked.why, blocked.says);
        return row;
      };
      const row = fit(), provider = providerAt(row.provider);
      if (!provider || !takes(provider, address)) throw new Refusal("elsewhere", elsewhere(row.label));
      const kept = await chain.read(account, revision);
      fit();
      if (kept?.is !== "key") {
        context.work.once(`check:${account}`, "now", async caller => { await caller.call(checkAccount, { account }); });
        const { why, says } = kept ? standingOf({ ...row, state: "missing" }).blocked! : troubleWith(row, "keychain");
        throw new Refusal(why, says);
      }
      const ended = new AbortController(), until = AbortSignal.any([signal, context.signal, ended.signal]);
      const stop = context.live(accounts, { where: one => one.key === account }, rows => {
        if (!rows.some(one => one.revision === revision && one.state === "ready")) ended.abort(new Refusal("changed", changed(row.label)));
      });
      try {
        until.throwIfAborted();
        return await send(provider.signIn(kept.key), until);
      } finally { stop(); }
    },
  };
}
