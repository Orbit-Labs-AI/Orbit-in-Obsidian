import type { ModelAnswer, WorkerModelSend } from "../../src/contracts/door.ts";
import { supplies, type AccountFacts } from "../../src/contracts/model.ts";
import { surroundings, type Surroundings } from "../../src/contracts/services.ts";
import { collection, contract, flag, give, implement, key, maybe, offer, one, operation, shape, text, whole, writes, type Module } from "../../src/kernel/index.ts";
import { createWorker } from "../../src/workers/alphaino/owner.ts";
import type { FakeWorkerBehavior } from "./services/workers.ts";
import { createFakeSurroundings } from "./services/surroundings.ts";

export const modelHost = (signal: AbortSignal, form: Surroundings["form"]) =>
  offer(surroundings, createFakeSurroundings({ initial: { form }, emit: () => {}, signal }).service);

const words = (en: string) => ({ en, zh: en }), account = key("account");
const rows = collection({
  id: "sample-accounts.rows", feature: "sample-accounts.keep", key: { key: account }, place: "device",
  fields: { provider: text(80), label: text(60), state: one(["ready", "missing", "unchecked", "refused"]), revision: whole(1, 1_000_000), gone: flag() },
});
const spent = collection({ id: "sample-accounts.spent", feature: "sample-accounts.keep", key: { key: key("spent") }, place: "device", fields: { used: whole(0, 1_000_000_000) } });
const sample = { feature: "sample-accounts.keep", does: "write", silent: true, agent: "never" } as const;

export const putAccount = operation({
  ...sample, id: "sample-accounts.create", name: words("Put a sample account"), what: words("Adds or changes a sample account"),
  input: shape({ account, provider: text(80), label: text(60), state: one(["ready", "missing", "unchecked", "refused"]), revision: whole(1, 1_000_000) }),
  writes: [writes(rows, { create: true, fields: ["provider", "label", "state", "revision", "gone"] })],
});
export const removeAccount = operation({
  ...sample, id: "sample-accounts.delete", name: words("Remove a sample account"), what: words("Removes a sample account"),
  input: shape({ account }), writes: [writes(rows, { fields: ["gone"] })],
});
export const spend = operation({
  ...sample, id: "sample-accounts.spend", name: words("Spend"), what: words("Says what this month has used"),
  input: shape({ used: whole(0, 1_000_000_000), nothing: maybe(flag()) }), writes: [writes(spent, { create: true, fields: ["used"] })],
});
const sampleContract = contract({
  id: "sample-accounts", name: words("Sample accounts"), what: words("Accounts for tests, without a key or a network"),
  collections: [rows, spent], operations: { putAccount, removeAccount, spend },
  gives: [give(supplies, { id: "sample-accounts.supply", feature: "sample-accounts.keep", data: { accounts: true, used: true } })],
});

export const sampleAccounts: Module = { of: sampleContract, load: async () => ({ default: implement(sampleContract, () => ({
  operations: {
    putAccount(tx, { account, ...said }) {
      if (tx.get(rows, account)) tx.change(rows, account, { ...said, gone: false });
      else tx.create(rows, { ...said, gone: false }, { key: account });
    },
    removeAccount(tx, { account }) { tx.change(rows, account, { gone: true }); },
    spend(tx, { used }) {
      if (tx.get(spent, "spent:month")) tx.change(spent, "spent:month", { used });
      else tx.create(spent, { used }, { key: "spent:month" });
    },
  },
  gives: { "sample-accounts.supply": {
    accounts: look => [...look.all(rows)].filter(({ gone }) => !gone).map(({ key: account, provider, label, state, revision }): AccountFacts => ({ account, provider, label, method: "api-key", state, revision })),
    used: look => look.get(spent, "spent:month")?.used ?? 0,
  } },
})) }) };

export const listsModels: FakeWorkerBehavior = ({ post, onMessage }) => {
  const nothingOpens = () => Promise.reject(new Error("this worker only lists"));
  onMessage(createWorker({ send: post, open: nothingOpens, own: nothingOpens }) as (message: unknown) => void);
};

/** Hands an event to the door as the worker made it: what it holds is what leaves. */
export const passOn = (answer: Pick<ModelAnswer, "take">, event: Parameters<ModelAnswer["take"]>[0]): void => answer.take(event, async () => () => (event as WorkerModelSend).body);
