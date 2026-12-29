import { choices, choose, chooseAccount, consents, createConsent, forgetGone, listAccounts, modelModule, monthLimit, longestAnswer, payers, supplies, theChoice, type AccountFacts, type Blocked, type Supply, type SupplyRole } from "../../contracts/model.ts";
import { deviceSettings, digest, implement, personSettings, Refusal, settings, type Item, type Look, type Speaker, type Words } from "../../kernel/index.ts";
import { termsOf, withheld } from "./consent.ts";
import { doorOf, usedIn, type Standing } from "./door.ts";
import { lister } from "./listing.ts";
import type { CatalogueSnapshot } from "../../shared/model/catalogue.ts";
import { accountsFailed, accountsOf, accountsOff, accountsUnreadable, blockedBy, readAccounts, selection, type Choice, type Wanted } from "./selection.ts";

const catalogueOff = blockedBy("catalogue-off", "模型目录现在读不到，请稍后再试。", "The list of models can't be read now. Try again in a moment.");
const choiceOf = (row: Choice | undefined) => row ? { model: row.model, name: row.name, level: row.level ?? null } : null;
const TOMBSTONE_PREFIX = "consent:gone:";
const isTombstone = (rowKey: string) => rowKey.startsWith(TOMBSTONE_PREFIX);
const tombstoneKey = (payerKey: string) => `${TOMBSTONE_PREFIX}${digest(payerKey)}` as const;
const tombstoneModel = (payerKey: string, revision: string) => `${payerKey}@${digest(revision)}`;
const undeclared = (role: SupplyRole) => !role.accounts && !role.used;

interface LoadedSupply {
  readonly ok: boolean;
  readonly role: SupplyRole;
  readonly value: Supply | undefined;
}

export default implement(modelModule, async context => {
  let items: readonly Item<SupplyRole, Supply>[] = [];
  await new Promise<void>(ready => { context.items(supplies, all => { items = all; ready(); }); });
  const list = lister(context);

  const pendingConsents = new Map<string, Set<string>>();
  const pendingPayers = new Map<string, Set<string>>();
  const mark = (bag: Map<string, Set<string>>, rowKey: string, revision: string) => {
    let set = bag.get(rowKey);
    if (!set) bag.set(rowKey, set = new Set());
    set.add(revision);
  };
  const hasMarked = (bag: Map<string, Set<string>>, rowKey: string, revision: string) =>
    bag.get(rowKey)?.has(revision) ?? false;
  const pruneMarked = (bag: Map<string, Set<string>>, liveRevision: (rowKey: string) => string | undefined) => {
    for (const [rowKey, revisions] of bag) {
      const current = liveRevision(rowKey);
      for (const rev of revisions) if (rev !== current) revisions.delete(rev);
      if (!revisions.size) bag.delete(rowKey);
    }
  };
  const tombstonesIn = (look: Look): ReadonlyMap<string, string> => {
    const map = new Map<string, string>();
    for (const row of look.all(consents)) {
      if (!isTombstone(row.key)) continue;
      const split = row.model.lastIndexOf("@");
      if (split > 0) map.set(row.model.slice(0, split), row.model.slice(split + 1));
    }
    return map;
  };
  const payerBlocked = (row: { readonly key: string; readonly account: string | null; readonly $: { readonly revision: string } }, tombstones: ReadonlyMap<string, string>) =>
    row.account !== null && (hasMarked(pendingPayers, row.key, row.$.revision) || tombstones.get(row.key) === digest(row.$.revision));
  const livePayers = (look: Look) => {
    const tombstones = tombstonesIn(look);
    return [...look.all(payers)].map(row => payerBlocked(row, tombstones) ? { ...row, account: null } : row);
  };
  const liveConsents = (look: Look) =>
    [...look.all(consents)].filter(row => !isTombstone(row.key)).map(row =>
      row.notice && hasMarked(pendingConsents, row.key, row.$.revision) ? { ...row, notice: "" } : row);

  const sources = async (): Promise<readonly LoadedSupply[]> => {
    const snapshot = items;
    const settled = await Promise.allSettled(snapshot.map(item => Promise.resolve(item.code ?? item.load())));
    return snapshot.map((item, index): LoadedSupply => {
      const one = settled[index]!;
      const ok = one.status === "fulfilled" && typeof one.value === "object" && one.value !== null;
      return { ok, role: item.data ?? {}, value: ok ? one.value : undefined };
    });
  };
  const accountsFrom = (all: readonly LoadedSupply[], look: Look): readonly AccountFacts[] | Blocked => {
    if (all.some(one => !one.ok && (one.role.accounts || undeclared(one.role)))) return accountsFailed;
    if (all.some(one => one.ok && one.role.accounts && !one.value?.accounts)) return accountsFailed;
    const known = all.filter(one => one.ok && one.value?.accounts);
    if (!known.length) return accountsOff;
    const raw: unknown[] = [];
    for (const one of known) {
      let got: unknown;
      try { got = one.value!.accounts!(look); }
      catch { return accountsFailed; }
      if (!Array.isArray(got)) return accountsUnreadable;
      raw.push(...got);
    }
    return readAccounts(raw);
  };
  const needsConsentsCommit = (look: Look) => {
    const tombstones = tombstonesIn(look);
    for (const row of look.all(consents)) {
      if (!isTombstone(row.key) && row.notice && hasMarked(pendingConsents, row.key, row.$.revision)) return true;
    }
    for (const row of look.all(payers)) {
      if (row.account && hasMarked(pendingPayers, row.key, row.$.revision) && tombstones.get(row.key) !== digest(row.$.revision)) return true;
    }
    return false;
  };
  const needsPayersCommit = (look: Look) => {
    const tombstones = tombstonesIn(look);
    for (const row of look.all(payers)) if (payerBlocked(row, tombstones)) return true;
    return false;
  };
  const pruneAll = () => {
    pruneMarked(pendingConsents, rowKey => {
      const row = context.get(consents, rowKey as `consent:${string}`);
      return row && row.notice ? row.$.revision : undefined;
    });
    pruneMarked(pendingPayers, rowKey => {
      const row = context.get(payers, rowKey as `payer:${string}`);
      return row && row.account ? row.$.revision : undefined;
    });
  };
  const scheduleForget = (accounts: readonly { readonly account: string }[], look: Look) => {
    const present = new Set(accounts.map(one => one.account));
    for (const row of look.all(consents)) {
      if (!isTombstone(row.key) && row.account && row.notice && !present.has(row.account)) {
        mark(pendingConsents, row.key, row.$.revision);
      }
    }
    for (const row of look.all(payers)) {
      if (row.account && !present.has(row.account)) {
        mark(pendingPayers, row.key, row.$.revision);
      }
    }
    if (context.signal.aborted) return;
    if (!needsConsentsCommit(look) && !needsPayersCommit(look)) return;
    const drain = async (speaker: Speaker) => {
      try {
        for (let step = 0; step < 16 && !context.signal.aborted; step++) {
          if (needsConsentsCommit(context)) {
            await speaker.call(forgetGone, { what: "consents" });
            pruneAll();
          } else if (needsPayersCommit(context)) {
            await speaker.call(forgetGone, { what: "payers" });
            pruneAll();
          } else {
            break;
          }
        }
      } catch (error) {
        if (!(error instanceof Refusal && error.code === "off")) throw error;
      }
    };
    context.work.once("forget-gone", "now", drain);
  };
  context.answer(listAccounts, {}, ({ accounts, blocked }) => {
    if (!blocked) scheduleForget(accounts, context);
  }, () => undefined);

  const factsFrom = (look: Look, accounts: readonly AccountFacts[] | Blocked, catalogue: CatalogueSnapshot) => {
    for (const row of ["model", personSettings("model", context.workspace.kind === "solo", context.me)]) if (row) look.get(settings, row);
    look.get(deviceSettings, "model");
    return { catalogue, accounts, choice: look.get(choices, theChoice), payers: livePayers(look), longest: context.setting(longestAnswer) };
  };
  const monthFrom = (look: Look, all: readonly LoadedSupply[]): { readonly limit: number; readonly used: number | null; readonly problem: "absent" | "failed" } => {
    const here = look.get(deviceSettings, "model")?.values[monthLimit.id], said = context.setting(monthLimit), { normal } = monthLimit;
    const limit = here !== undefined && here !== null ? said : said === 0 ? normal : Math.min(said, normal);
    if (all.some(one => !one.ok && (one.role.used || undeclared(one.role)))) return { limit, used: null, problem: "failed" };
    if (all.some(one => one.ok && one.role.used && !one.value?.used)) return { limit, used: null, problem: "failed" };
    const known = all.filter(one => one.ok && one.value?.used);
    if (!known.length) return { limit, used: null, problem: "absent" };
    let used = 0;
    for (const one of known) {
      if (used === null) break;
      try {
        const amount = one.value!.used!(look);
        if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(used + amount)) {
          return { limit, used: null, problem: "failed" };
        }
        used += amount;
      } catch {
        return { limit, used: null, problem: "failed" };
      }
    }
    return { limit, used, problem: "failed" };
  };
  const catalogueOr = async () => {
    try { return await list(); }
    catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return catalogueOff;
    }
  };
  const need = async () => {
    const [all, catalogue] = await Promise.all([sources(), catalogueOr()]);
    if ("why" in catalogue) throw new Refusal("unready", choose.refuses.unready);
    return { all, catalogue };
  };
  const refuse = (code: string, says: Words): never => { throw new Refusal(code, says); };
  type Known = Awaited<ReturnType<typeof need>>;
  const stands = (
    look: Look,
    { all, catalogue }: Known,
    { seal, ...wanted }: Wanted & { readonly seal?: string | undefined },
    prefetched?: readonly AccountFacts[] | Blocked,
  ): Standing => {
    const accounts = prefetched ?? accountsFrom(all, look);
    if (prefetched === undefined && !("why" in accounts)) scheduleForget(accounts, look);
    const plan = selection(factsFrom(look, accounts, catalogue)).plan(wanted);
    if ("why" in plan) return { terms: null, plan: null, blocked: plan };
    const { problem, ...month } = monthFrom(look, all);
    const terms = termsOf(plan, month);
    return { terms, plan, blocked: withheld(terms, liveConsents(look), seal, problem) };
  };
  const { door, keyed, reserve, settle } = doorOf(context, { known: need, stands });

  return {
    operations: {
      async status({ seal, ...wanted }, eye) {
        const cached = list.cached();
        const initial = await sources();
        const before = accountsFrom(initial, eye);
        if ("why" in before) return { choice: choiceOf(eye.get(choices, theChoice)), terms: null, blocked: before };
        scheduleForget(before, eye);
        if (cached) {
          const { terms, blocked } = stands(eye, { all: initial, catalogue: cached }, { seal, ...wanted }, before);
          return { choice: choiceOf(eye.get(choices, theChoice)), terms, blocked };
        }
        const catalogue = await catalogueOr();
        if ("why" in catalogue) return { choice: choiceOf(eye.get(choices, theChoice)), terms: null, blocked: catalogue };
        const all = await sources();
        const accounts = accountsFrom(all, eye);
        if (!("why" in accounts)) scheduleForget(accounts, eye);
        const { terms, blocked } = stands(eye, { all, catalogue }, { seal, ...wanted }, accounts);
        return { choice: choiceOf(eye.get(choices, theChoice)), terms, blocked };
      },
      async listModels({ find }, eye) {
        const [, catalogue] = await Promise.all([sources(), catalogueOr()]);
        if ("why" in catalogue) return { models: [], blocked: catalogue };
        const all = await sources();
        const accounts = accountsFrom(all, eye);
        if (!("why" in accounts)) scheduleForget(accounts, eye);
        return { models: selection(factsFrom(eye, accounts, catalogue)).models(find), blocked: null };
      },
      async listAccounts({ provider }, eye) {
        const accounts = accountsFrom(await sources(), eye);
        if ("why" in accounts) return { accounts: [], blocked: accounts };
        scheduleForget(accounts, eye);
        return { accounts: accountsOf(accounts, livePayers(eye)).filter(one => provider === undefined || one.provider === provider), blocked: null };
      },
      choose: {
        look: need,
        do(tx, { model, level }, { all, catalogue }) {
          const found = selection(factsFrom(tx, accountsFrom(all, tx), catalogue)).models().find(one => one.model === model) ?? refuse("gone", choose.refuses.gone);
          const chosen = level ?? (found.levels.length === 1 ? found.levels[0] : undefined);
          if (!chosen || !found.levels.some(one => one === chosen)) return refuse("level", choose.refuses.level);
          const next = { model, name: found.name, level: chosen };
          if (tx.get(choices, theChoice)) tx.change(choices, theChoice, next);
          else tx.create(choices, next, { key: theChoice });
        },
      },
      chooseAccount: {
        look: sources,
        do(tx, { account }, all) {
          const accounts = accountsFrom(all, tx);
          if ("why" in accounts) return refuse(accounts.why, accounts.says);
          const found = accounts.find(one => one.account === account) ?? refuse("gone", chooseAccount.refuses.gone);
          const key = `payer:${found.provider}` as const, { provider, label } = found;
          const existing = tx.get(payers, key), turn = (existing?.turn ?? 0) + 1;
          if (existing) tx.change(payers, key, { account, label, turn });
          else tx.create(payers, { provider, account, label, turn }, { key });
        },
      },
      createConsent: {
        look: need,
        do(tx, { account, model, notice }, { all, catalogue }) {
          const chosen = selection(factsFrom(tx, accountsFrom(all, tx), catalogue)), level = chosen.models().find(one => one.model === model)?.levels[0];
          const plan = chosen.plan({ model, level });
          if ("why" in plan) return refuse(plan.why, plan.says);
          const { problem: _, ...month } = monthFrom(tx, all);
          if (plan.payer.account !== account || termsOf(plan, month).notice !== notice) return refuse("changed", createConsent.refuses.changed);
          const key = `consent:${digest(JSON.stringify([account, model]))}` as const;
          const existing = tx.get(consents, key), turn = (existing?.turn ?? 0) + 1;
          if (existing) tx.change(consents, key, { notice, turn });
          else tx.create(consents, { account, model, notice, turn }, { key });
        },
      },
      reserveRequest: reserve,
      settleRequest: settle,
      deleteConsent(tx, { account }) {
        for (const row of [...tx.all(consents)]) if (!isTombstone(row.key) && row.account === account && row.notice) tx.change(consents, row.key, { notice: "" });
      },
      forgetGone: {
        look: sources,
        do(tx, { what }, all) {
          if (tx.by.agent) return refuse("person-only", { zh: "只有本人可以清理账号记录。", en: "Only the person can clear account records." });
          const accounts = accountsFrom(all, tx);
          const present = "why" in accounts ? null : new Set(accounts.map(one => one.account));
          const tombstones = tombstonesIn(tx);
          if (what === "consents") {
            for (const row of [...tx.all(consents)]) {
              if (isTombstone(row.key) || !row.account || !row.notice) continue;
              if (hasMarked(pendingConsents, row.key, row.$.revision) || (present !== null && !present.has(row.account))) {
                tx.change(consents, row.key, { notice: "" });
              }
            }
            for (const row of [...tx.all(payers)]) {
              if (!row.account) continue;
              if (hasMarked(pendingPayers, row.key, row.$.revision) || (present !== null && !present.has(row.account))) {
                const key = tombstoneKey(row.key), model = tombstoneModel(row.key, row.$.revision);
                if (tx.get(consents, key)) tx.change(consents, key, { account: null, model, notice: "" });
                else tx.create(consents, { account: null, model, notice: "" }, { key });
              }
            }
          } else {
            const activeConsentAccounts = new Set<string>();
            for (const row of tx.all(consents)) {
              if (!isTombstone(row.key) && row.account && row.notice) activeConsentAccounts.add(row.account);
            }
            for (const row of [...tx.all(payers)]) {
              if (!row.account) continue;
              const blocked = payerBlocked(row, tombstones) || (present !== null && !present.has(row.account));
              if (blocked && !activeConsentAccounts.has(row.account)) {
                tx.change(payers, row.key, { account: null });
              }
            }
          }
        },
      },
    },
    gives: { "model.here": door, "model.sends": keyed, "model.used": { used: (look: Look) => usedIn(look, context.now()) } },
  };
});

export { createModelCapabilityAdapter } from "./adapter.ts";
export { checkAttachments, resolveAnswerLimit, validateThinkingLevel } from "./capabilities.ts";
export {
  evaluateProviderPolicy,
  excludesClassifierModelsForAuth,
  isBedrockProvider,
  isOAuthGranted,
  isProviderVerified,
  supportsHardOutputTokenLimit,
} from "./policy.ts";
export { isRefusalCode, reasonFor, refuse } from "./reasons.ts";
export type {
  AccountActionResult,
  AccountInput,
  AccountRegistryPort,
  AccountStatus,
  AccountSummary,
  AnswerLengthGuidance,
  AnswerLimitRequest,
  AnswerLimitResult,
  AttachmentCheckResult,
  AttachmentDescriptor,
  AuthMethodCapability,
  AuthMethodKind,
  BilingualText,
  ConnectApiKeyRequest,
  DeviceForm,
  FlowAvailability,
  HandleValidationResult,
  HostActionCapabilities,
  ListModelsOptions,
  ModelCapability,
  ModelCapabilityAdapter,
  ModelHostPort,
  ModelSelectionRequest,
  ProviderCapability,
  ProviderPolicyConfig,
  ProviderVerification,
  ReasonDetail,
  Refusal,
  RefusalCode,
  ResolvedAnswerLimit,
  ResolvedModelHandle,
  RevokeAccountResult,
  SecretStorageKind,
  SelectionResult,
  StartSignInRequest,
  ThinkingValidationResult,
} from "./types.ts";
