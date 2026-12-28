import { choices, choose, chooseAccount, consents, createConsent, forgetGone, listAccounts, modelModule, monthLimit, longestAnswer, payers, supplies, theChoice, type AccountFacts, type Blocked, type Supply } from "../../contracts/model.ts";
import { deviceSettings, digest, implement, personSettings, Refusal, settings, type Item, type Look, type Words } from "../../kernel/index.ts";
import { termsOf, withheld } from "./consent.ts";
import { doorOf, usedIn, type Standing } from "./door.ts";
import { lister } from "./listing.ts";
import type { CatalogueSnapshot } from "../../shared/model/catalogue.ts";
import { accountsOf, accountsOff, accountsUnreadable, blockedBy, readAccounts, selection, type Choice, type Wanted } from "./selection.ts";

const catalogueOff = blockedBy("catalogue-off", "模型目录现在读不到，请稍后再试。", "The list of models can't be read now. Try again in a moment.");
const choiceOf = (row: Choice | undefined) => row ? { model: row.model, name: row.name, level: row.level ?? null } : null;

export default implement(modelModule, async context => {
  let items: readonly Item<Record<never, never>, Supply>[] = [];
  await new Promise<void>(ready => { context.items(supplies, all => { items = all; ready(); }); });
  const list = lister(context);
  const sources = async (): Promise<readonly Supply[]> => {
    const settled = await Promise.allSettled(items.map(item => Promise.resolve(item.code ?? item.load())));
    return settled.flatMap(one => one.status === "fulfilled" && one.value ? [one.value] : []);
  };
  const accountsFrom = (all: readonly Supply[], look: Look): readonly AccountFacts[] | Blocked => {
    const known = all.filter(one => one.accounts);
    if (!known.length) return accountsOff;
    const raw: unknown[] = [];
    for (const one of known) {
      let got: unknown;
      try { got = one.accounts!(look); }
      catch { return accountsOff; }
      if (!Array.isArray(got)) return accountsUnreadable;
      raw.push(...got);
    }
    return readAccounts(raw);
  };
  const staleKinds = (accounts: readonly { readonly account: string }[], look: Look) => {
    const present = new Set(accounts.map(one => one.account));
    let stalePayers = false, staleConsents = false;
    for (const row of look.all(payers)) if (row.account && !present.has(row.account)) { stalePayers = true; break; }
    for (const row of look.all(consents)) if (row.account && row.notice && !present.has(row.account)) { staleConsents = true; break; }
    return { stalePayers, staleConsents };
  };
  const scheduleForget = (accounts: readonly { readonly account: string }[], look: Look) => {
    if (context.signal.aborted) return;
    const { stalePayers, staleConsents } = staleKinds(accounts, look);
    if (!stalePayers && !staleConsents) return;
    context.work.once("forget-gone", "now", async speaker => {
      try {
        if (stalePayers) await speaker.call(forgetGone, { what: "payers" });
        if (staleConsents) await speaker.call(forgetGone, { what: "consents" });
      } catch (error) {
        if (!(error instanceof Refusal && error.code === "off")) throw error;
      }
    });
  };
  context.answer(listAccounts, {}, ({ accounts, blocked }) => {
    if (!blocked) scheduleForget(accounts, context);
  }, () => undefined);

  const factsFrom = (look: Look, accounts: readonly AccountFacts[] | Blocked, catalogue: CatalogueSnapshot) => {
    for (const row of ["model", personSettings("model", context.workspace.kind === "solo", context.me)]) if (row) look.get(settings, row);
    look.get(deviceSettings, "model");
    return { catalogue, accounts, choice: look.get(choices, theChoice), payers: [...look.all(payers)], longest: context.setting(longestAnswer) };
  };
  const monthFrom = (look: Look, all: readonly Supply[]) => {
    const here = look.get(deviceSettings, "model")?.values[monthLimit.id], said = context.setting(monthLimit), { normal } = monthLimit;
    const known = all.filter(one => one.used);
    let used: number | null = all.length === items.length ? 0 : null;
    for (const one of known) {
      if (used === null) break;
      try {
        const amount = one.used!(look);
        if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0) { used = null; break; }
        used += amount;
      } catch { used = null; break; }
    }
    return {
      limit: here !== undefined ? said : said === 0 ? normal : Math.min(said, normal),
      used,
    };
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
  const stands = (look: Look, { all, catalogue }: Known, { seal, ...wanted }: Wanted & { readonly seal?: string | undefined }): Standing => {
    const plan = selection(factsFrom(look, accountsFrom(all, look), catalogue)).plan(wanted);
    if ("why" in plan) return { terms: null, plan: null, blocked: plan };
    const terms = termsOf(plan, monthFrom(look, all));
    return { terms, plan, blocked: withheld(terms, [...look.all(consents)], seal) };
  };
  const { door, keyed, reserve, settle } = doorOf(context, { known: need, stands });

  return {
    operations: {
      async status({ seal, ...wanted }, eye) {
        const all = await sources();
        const accounts = accountsFrom(all, eye);
        if ("why" in accounts) return { choice: choiceOf(eye.get(choices, theChoice)), terms: null, blocked: accounts };
        scheduleForget(accounts, eye);
        const catalogue = await catalogueOr();
        if ("why" in catalogue) return { choice: choiceOf(eye.get(choices, theChoice)), terms: null, blocked: catalogue };
        const { terms, blocked } = stands(eye, { all, catalogue }, { seal, ...wanted });
        return { choice: choiceOf(eye.get(choices, theChoice)), terms, blocked };
      },
      async listModels({ find }, eye) {
        const [all, catalogue] = await Promise.all([sources(), catalogueOr()]);
        if ("why" in catalogue) return { models: [], blocked: catalogue };
        const accounts = accountsFrom(all, eye);
        if (!("why" in accounts)) scheduleForget(accounts, eye);
        return { models: selection(factsFrom(eye, accounts, catalogue)).models(find), blocked: null };
      },
      async listAccounts({ provider }, eye) {
        const accounts = accountsFrom(await sources(), eye);
        if ("why" in accounts) return { accounts: [], blocked: accounts };
        scheduleForget(accounts, eye);
        return { accounts: accountsOf(accounts, [...eye.all(payers)]).filter(one => provider === undefined || one.provider === provider), blocked: null };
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
          if (tx.get(payers, key)) tx.change(payers, key, { account, label });
          else tx.create(payers, { provider, account, label }, { key });
        },
      },
      createConsent: {
        look: need,
        do(tx, { account, model, notice }, { all, catalogue }) {
          const chosen = selection(factsFrom(tx, accountsFrom(all, tx), catalogue)), level = chosen.models().find(one => one.model === model)?.levels[0];
          const plan = chosen.plan({ model, level });
          if ("why" in plan) return refuse(plan.why, plan.says);
          if (plan.payer.account !== account || termsOf(plan, monthFrom(tx, all)).notice !== notice) return refuse("changed", createConsent.refuses.changed);
          const key = `consent:${digest(JSON.stringify([account, model]))}` as const;
          if (tx.get(consents, key)) tx.change(consents, key, { notice });
          else tx.create(consents, { account, model, notice }, { key });
        },
      },
      reserveRequest: reserve,
      settleRequest: settle,
      deleteConsent(tx, { account }) {
        for (const row of [...tx.all(consents)]) if (row.account === account) tx.change(consents, row.key, { notice: "" });
      },
      forgetGone: {
        look: sources,
        do(tx, { what }, all) {
          if (tx.by.agent) return refuse("person-only", { zh: "只有本人可以清理账号记录。", en: "Only the person can clear account records." });
          const accounts = accountsFrom(all, tx);
          if ("why" in accounts) return;
          const present = new Set(accounts.map(one => one.account));
          if (what === "payers") {
            for (const row of [...tx.all(payers)]) if (row.account && !present.has(row.account)) tx.change(payers, row.key, { account: null });
          } else {
            for (const row of [...tx.all(consents)]) if (row.account && row.notice && !present.has(row.account)) tx.change(consents, row.key, { notice: "" });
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
