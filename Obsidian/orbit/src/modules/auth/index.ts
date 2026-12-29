import {
  accounts, authModule, checkAccount, connected, createAccount, deleteAccount, finishRemoval, keyUsers, otherWays, updateAccount, type AccountKey, type OtherWay, type Standing,
} from "../../contracts/auth.ts";
import { programsHere, type ProgramsHere } from "../../contracts/crew.ts";
import { net, secrets } from "../../contracts/services.ts";
import { implement, Refusal, type Look } from "../../kernel/index.ts";
import { belongsTo } from "../../shared/model/profiles.ts";
import { screens } from "../../ui/host.ts";
import { drawKeyEntry, drawRemove, drawRename } from "./dialogs.ts";
import { keyEntryFor } from "./entry.ts";
import { keychain } from "./keychain.ts";
import { programWays } from "./programs.ts";
import { ask, looksLikeKey, otherWay, ownServer, providerAt, waysOf, type Answer, type Provider } from "./providers.ts";
import { keyGuardFor } from "./use.ts";
import { noKeychain, standingOf, troubleWith, type Account } from "./words.ts";

const once = <T>(make: () => T) => { let made: T | undefined; return () => made ??= make(); };
const MOST = 100;
const PATIENCE = 20_000;
type Found = Answer | "missing" | "another" | "keychain";

export default implement(authModule, async context => {
  const chain = keychain(() => context.use(secrets));
  let programs: ProgramsHere | undefined;
  let others: (look: Look) => readonly OtherWay[] = () => [];
  const at = (id: string, look: Look = context): Provider | undefined => {
    const own = providerAt(id) ? undefined : others(look).find(one => one.provider === id), keyAt = own?.keyAt;
    return own && keyAt !== undefined ? ownServer({ ...own, keyAt }) : providerAt(id);
  };
  const nameOf = (id: string, look: Look = context) => at(id, look)?.name ?? id;
  const blocked = () => context.has(secrets) ? null : noKeychain;
  const mine = belongsTo(context), owned = (look: Look) => [...look.all(accounts)].filter(mine);
  const staying = (look: Look) => owned(look).filter(({ state }) => state !== "leaving");
  const gone = (): never => { throw new Refusal("gone", checkAccount.refuses.gone); };
  const neverUsed = (revision: number, now: string) => Math.max(revision + 1, Date.parse(now));
  const present = (look: Look, account: AccountKey) => {
    const row = look.get(accounts, account);
    return row && mine(row) && row.state !== "leaving" ? row : gone();
  };
  const named = (look: Look, provider: string, typed: string, own?: AccountKey) => {
    const label = typed.trim(), refuse = (code: "no-name" | "name-taken" | "name-is-key"): never => { throw new Refusal(code, createAccount.refuses[code]); };
    if (!label) return refuse("no-name");
    if (looksLikeKey(label)) return refuse("name-is-key");
    if (staying(look).some(one => one.provider === provider && one.label === label && one.key !== own)) return refuse("name-taken");
    return label;
  };

  const guard = keyGuardFor(context, chain, id => at(id)), told = new WeakSet<object>();
  let serial = 0, checkSerial = 0;
  const latest = new Map<AccountKey, number>();
  const askWithin = async (provider: Provider, signIn: Readonly<Record<string, string>>, signal: AbortSignal): Promise<Answer> => {
    const late = new AbortController(), timer = `patience:${++serial}`;
    context.work.after(PATIENCE, timer, () => late.abort());
    try { return await ask(provider, signIn, context.use(net), AbortSignal.any([signal, late.signal])); }
    finally { context.work.forget(timer); }
  };
  const find = async (row: Account, signal: AbortSignal): Promise<Found | "changed"> => {
    try {
      return await guard.check(
        row.key,
        row.revision,
        kept => !kept ? "keychain" : kept.is === "none" ? "missing" : "another",
        (provider, signIn, until) => askWithin(provider, signIn, until),
        signal,
      );
    } catch (error) {
      if (error instanceof Refusal && error.code === "changed") return "changed";
      throw error;
    }
  };

  const leave = (account: AccountKey) => context.work.once(chain.turnOf(account), "now", async caller => {
    await chain.drop(account);
    const row = context.get(accounts, account);
    if (row) await caller.call(finishRemoval, { account }, { expect: row.$.revision });
    if (!context.get(accounts, account)) latest.delete(account);
  });
  const entry = keyEntryFor(context, chain, id => nameOf(id)), person = once(() => context.use(screens).stay(context.signal)), drawEntry = drawKeyEntry(entry, person, account => { context.emit(connected, account, person()); });
  let begun = false;
  context.live(accounts, { where: row => mine(row) && row.state === "leaving" }, rows => {
    for (const { key, trouble } of rows) if (!begun || !trouble) leave(key);
    begun = true;
  });

  await new Promise<void>(ready => {
    context.items(otherWays, items => {
      const servers = items.find(one => one.module === "model")?.code;
      others = look => servers?.(look) ?? [];
      ready();
    });
  });
  context.items(programsHere, items => { programs = items.find(one => one.module === "agent")?.code; });
  context.items(keyUsers, items => {
    for (const { module, code } of items) if (module === "model" && code && !told.has(code)) { told.add(code); code(guard.keys); }
  });

  return {
    operations: {
      listWays(_, eye) {
        const rows = staying(eye), accountsAt = (provider: string) => rows.filter(one => one.provider === provider).length, closed = blocked();
        const hosted = waysOf(closed, accountsAt), local = programs ? programWays(programs.list(eye), hosted) : [];
        return { ways: [...hosted, ...local, ...others(eye).map(one => otherWay(one, closed, accountsAt))], blocked: closed };
      },
      listAccounts: ({ provider }, eye) => ({
        accounts: owned(eye).filter(one => provider === undefined || one.provider === provider).map(row => ({
          account: row.key, provider: row.provider, providerName: nameOf(row.provider, eye), label: row.label, method: row.method, checked: row.checked, ...standingOf(row, nameOf(row.provider, eye)),
        })),
        blocked: blocked(),
      }),
      createAccount(tx, { provider, label }) {
        if (!at(provider, tx)) throw new Refusal("provider", createAccount.refuses.provider);
        if (owned(tx).length >= MOST) throw new Refusal("too-many", createAccount.refuses["too-many"]);
        return { account: tx.create(accounts, { provider, label: named(tx, provider, label), method: "api-key", state: "missing", revision: 1 }) };
      },
      updateAccount(tx, { account, label, newKey }) {
        const row = present(tx, account);
        tx.change(accounts, account, {
          ...(label !== undefined && { label: named(tx, row.provider, label, account) }),
          ...(newKey && { state: "missing", revision: neverUsed(row.revision, tx.now), checked: null, trouble: null }),
        });
      },
      checkAccount: {
        async look({ account }, eye) {
          const row = present(eye, account), ticket = ++checkSerial;
          latest.set(account, ticket);
          return { revision: row.revision, ticket, found: await find(row, eye.signal) };
        },
        do(tx, { account }, { revision, ticket, found }): Standing {
          const row = present(tx, account), name = nameOf(row.provider, tx), now = () => standingOf(tx.get(accounts, account)!, name);
          if (found === "changed" || row.revision !== revision || latest.get(account) !== ticket) return now();
          if (found === "ready" || found === "refused") tx.change(accounts, account, { state: found, checked: tx.now, trouble: null });
          else if (found === "missing" || found === "another") {
            tx.change(accounts, account, { state: "missing", checked: null, trouble: null, ...(row.state !== "missing" && { revision: neverUsed(revision, tx.now) }) });
          } else if (found !== "keychain" && (row.state === "ready" || row.state === "refused")) return { state: row.state, blocked: troubleWith(row, found, name) };
          else tx.change(accounts, account, { state: "unchecked", trouble: found });
          return now();
        },
      },
      deleteAccount(tx, { account }) {
        const row = tx.get(accounts, account);
        if (!row || !mine(row)) gone();
        tx.change(accounts, account, { state: "leaving", trouble: null });
      },
      finishRemoval: {
        look: ({ account }, eye) => {
          const row = eye.get(accounts, account);
          if (!row || !mine(row) || row.state !== "leaving") return gone();
          return chain.isGone(account);
        },
        do(tx, { account }, isGone) {
          const row = tx.get(accounts, account);
          if (!row || !mine(row) || row.state !== "leaving") return gone();
          if (isGone) tx.delete(accounts, account);
          else tx.change(accounts, account, { trouble: "keychain" });
        },
      },
    },
    gives: {
      "auth.model-accounts": {
        accountsBlocked: blocked(),
        accounts: look => staying(look).map(({ key: account, provider, label, method, state, revision }) => ({ account, provider, label, method, state: state as Exclude<typeof state, "leaving">, revision })),
      },
      "auth.keychain": entry, "auth.connect": drawEntry, "auth.new-key": drawEntry, "auth.rename": drawRename, "auth.remove": drawRemove,
    },
  };
});
