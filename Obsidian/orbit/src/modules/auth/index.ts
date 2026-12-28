import {
  accounts, authModule, checkAccount, createAccount, deleteAccount, finishRemoval, keyUsers, updateAccount, type AccountKey, type Standing,
} from "../../contracts/auth.ts";
import { net, secrets } from "../../contracts/services.ts";
import { implement, Refusal, type Look } from "../../kernel/index.ts";
import { keyEntryFor } from "./entry.ts";
import { keychain } from "./keychain.ts";
import { ask, looksLikeKey, providerAt, waysOf, type Answer } from "./providers.ts";
import { keysFor } from "./use.ts";
import { nameOf, noKeychain, standingOf, troubleWith, type Account } from "./words.ts";

const MOST = 100;
const PATIENCE = 20_000;
type Found = Answer | "missing" | "another" | "keychain";

export default implement(authModule, context => {
  const chain = keychain(() => context.use(secrets));
  const blocked = () => context.has(secrets) ? null : noKeychain;
  const staying = (look: Look) => [...look.all(accounts)].filter(({ state }) => state !== "leaving");
  const gone = (): never => { throw new Refusal("gone", checkAccount.refuses.gone); };
  const present = (look: Look, account: AccountKey) => {
    const row = look.get(accounts, account);
    return row && row.state !== "leaving" ? row : gone();
  };
  const named = (look: Look, provider: string, typed: string, own?: AccountKey) => {
    const label = typed.trim(), refuse = (code: "no-name" | "name-taken" | "name-is-key"): never => { throw new Refusal(code, createAccount.refuses[code]); };
    if (!label) return refuse("no-name");
    if (looksLikeKey(label)) return refuse("name-is-key");
    if (staying(look).some(one => one.provider === provider && one.label === label && one.key !== own)) return refuse("name-taken");
    return label;
  };

  let serial = 0;
  const askWithin = async (row: Account, key: string, signal: AbortSignal): Promise<Answer> => {
    const late = new AbortController(), timer = `patience:${++serial}`;
    context.work.after(PATIENCE, timer, () => late.abort());
    try { return await ask(providerAt(row.provider)!, key, context.use(net), AbortSignal.any([signal, late.signal])); }
    finally { context.work.forget(timer); }
  };
  const find = async (row: Account, signal: AbortSignal): Promise<Found> => {
    const kept = await chain.read(row.key, row.revision);
    if (!kept) return "keychain";
    if (kept.is === "key") return askWithin(row, kept.key, signal);
    return kept.is === "none" ? "missing" : "another";
  };

  const leave = (account: AccountKey) => context.work.once(chain.turnOf(account), "now", async caller => {
    await chain.drop(account);
    const row = context.get(accounts, account);
    if (row) await caller.call(finishRemoval, { account }, { expect: row.$.revision });
  });
  let begun = false;
  context.live(accounts, { where: ({ state }) => state === "leaving" }, rows => {
    for (const { key, trouble } of rows) if (!begun || !trouble) leave(key);
    begun = true;
  });

  const keys = keysFor(context, chain), told = new WeakSet<object>();
  context.items(keyUsers, items => {
    for (const { module, code } of items) if (module === "model" && code && !told.has(code)) { told.add(code); code(keys); }
  });

  return {
    operations: {
      listWays: () => ({ ways: waysOf(blocked()), blocked: blocked() }),
      listAccounts: ({ provider }, eye) => ({
        accounts: [...eye.all(accounts)].filter(one => provider === undefined || one.provider === provider).map(row => ({
          account: row.key, provider: row.provider, providerName: nameOf(row.provider), label: row.label, method: row.method, checked: row.checked, ...standingOf(row),
        })),
        blocked: blocked(),
      }),
      createAccount(tx, { provider, label }) {
        if (!providerAt(provider)) throw new Refusal("provider", createAccount.refuses.provider);
        if ([...tx.all(accounts)].length >= MOST) throw new Refusal("too-many", createAccount.refuses["too-many"]);
        return { account: tx.create(accounts, { provider, label: named(tx, provider, label), method: "api-key", state: "missing", revision: 1 }) };
      },
      updateAccount(tx, { account, label, newKey }) {
        const row = present(tx, account);
        tx.change(accounts, account, {
          ...(label !== undefined && { label: named(tx, row.provider, label, account) }),
          ...(newKey && { state: "missing", revision: row.revision + 1, checked: null, trouble: null }),
        });
      },
      checkAccount: {
        async look({ account }, eye) {
          const row = present(eye, account);
          return { revision: row.revision, found: await find(row, eye.signal) };
        },
        do(tx, { account }, { revision, found }): Standing {
          const row = present(tx, account), now = () => standingOf(tx.get(accounts, account)!);
          if (row.revision !== revision) return now();
          if (found === "ready" || found === "refused") tx.change(accounts, account, { state: found, checked: tx.now, trouble: null });
          else if (found === "missing" || found === "another") {
            tx.change(accounts, account, { state: "missing", checked: null, trouble: null, ...(found === "another" && row.state !== "missing" && { revision: revision + 1 }) });
          } else if (found !== "keychain" && (row.state === "ready" || row.state === "refused")) return { state: row.state, blocked: troubleWith(row, found) };
          else tx.change(accounts, account, { state: "unchecked", trouble: found });
          return now();
        },
      },
      deleteAccount(tx, { account }) {
        if (!tx.get(accounts, account)) gone();
        tx.change(accounts, account, { state: "leaving", trouble: null });
      },
      finishRemoval: {
        look: ({ account }) => chain.isGone(account),
        do(tx, { account }, isGone) {
          if (tx.get(accounts, account)?.state !== "leaving") return gone();
          if (isGone) tx.delete(accounts, account);
          else tx.change(accounts, account, { trouble: "keychain" });
        },
      },
    },
    gives: {
      "auth.model-accounts": {
        accounts: look => staying(look).map(({ key: account, provider, label, method, state, revision }) => ({ account, provider, label, method, state: state as Exclude<typeof state, "leaving">, revision })),
      },
      "auth.keychain": keyEntryFor(context, chain),
    },
  };
});
