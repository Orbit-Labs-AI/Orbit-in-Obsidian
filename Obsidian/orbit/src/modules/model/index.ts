import { choices, choose, chooseAccount, consents, createConsent, modelModule, monthLimit, longestAnswer, payers, supplies, theChoice, type Supply } from "../../contracts/model.ts";
import { deviceSettings, digest, implement, personSettings, Refusal, settings, type Item, type Look, type Words } from "../../kernel/index.ts";
import { termsOf, withheld } from "./consent.ts";
import { lister } from "./listing.ts";
import type { CatalogueSnapshot } from "../../shared/model/catalogue.ts";
import { accountsOf, accountsOff, blockedBy, selection } from "./selection.ts";

export default implement(modelModule, async context => {
  let items: readonly Item<Record<never, never>, Supply>[] = [];
  await new Promise<void>(ready => { context.items(supplies, all => { items = all; ready(); }); });
  const list = lister(context);
  const sources = (): Promise<readonly Supply[]> => Promise.all(items.map(item => item.code ?? item.load()));
  const accountsFrom = (all: readonly Supply[], look: Look) => {
    const known = all.filter(one => one.accounts);
    return known.length ? known.flatMap(one => one.accounts!(look)) : null;
  };

  const factsFrom = (look: Look, all: readonly Supply[], catalogue: CatalogueSnapshot) => {
    for (const row of ["model", personSettings("model", context.workspace.kind === "solo", context.me)]) if (row) look.get(settings, row);
    look.get(deviceSettings, "model");
    return { catalogue, accounts: accountsFrom(all, look), choice: look.get(choices, theChoice), payers: [...look.all(payers)], longest: context.setting(longestAnswer) };
  };
  const monthFrom = (look: Look, all: readonly Supply[]) => {
    const here = look.get(deviceSettings, "model")?.values[monthLimit.id], said = context.setting(monthLimit), { normal } = monthLimit;
    const known = all.filter(one => one.used);
    return {
      limit: here !== undefined ? said : said === 0 ? normal : Math.min(said, normal),
      used: known.length ? known.reduce((sum, one) => sum + one.used!(look), 0) : null,
    };
  };
  const catalogueOr = async () => {
    try { return await list(); }
    catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return blockedBy("catalogue-off", error.says.zh, error.says.en);
    }
  };
  const need = async () => {
    const [all, catalogue] = await Promise.all([sources(), catalogueOr()]);
    if ("why" in catalogue) throw new Refusal("unready", choose.refuses.unready);
    return { all, catalogue };
  };
  const refuse = (code: string, says: Words): never => { throw new Refusal(code, says); };

  return {
    operations: {
      async status({ seal, ...wanted }, eye) {
        const row = eye.get(choices, theChoice), choice = row ? { model: row.model, name: row.name, level: row.level ?? null } : null;
        const all = await sources();
        if (!accountsFrom(all, eye)) return { choice, terms: null, blocked: accountsOff };
        const catalogue = await catalogueOr();
        if ("why" in catalogue) return { choice, terms: null, blocked: catalogue };
        const plan = selection(factsFrom(eye, all, catalogue)).plan(wanted);
        if ("why" in plan) return { choice, terms: null, blocked: plan };
        const terms = termsOf(plan, monthFrom(eye, all));
        return { choice, terms, blocked: withheld(terms, [...eye.all(consents)], seal) };
      },
      async listModels({ find }, eye) {
        const [all, catalogue] = await Promise.all([sources(), catalogueOr()]);
        return "why" in catalogue ? { models: [], blocked: catalogue } : { models: selection(factsFrom(eye, all, catalogue)).models(find), blocked: null };
      },
      async listAccounts({ provider }, eye) {
        const accounts = accountsFrom(await sources(), eye);
        if (!accounts) return { accounts: [], blocked: accountsOff };
        return { accounts: accountsOf(accounts, [...eye.all(payers)]).filter(one => provider === undefined || one.provider === provider), blocked: null };
      },
      choose: {
        look: need,
        do(tx, { model, level }, { all, catalogue }) {
          const found = selection(factsFrom(tx, all, catalogue)).models().find(one => one.model === model) ?? refuse("gone", choose.refuses.gone);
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
          const found = accountsFrom(all, tx)?.find(one => one.account === account) ?? refuse("gone", chooseAccount.refuses.gone);
          const key = `payer:${found.provider}` as const, { provider, label } = found;
          if (tx.get(payers, key)) tx.change(payers, key, { account, label });
          else tx.create(payers, { provider, account, label }, { key });
        },
      },
      createConsent: {
        look: need,
        do(tx, { account, model, notice }, { all, catalogue }) {
          const chosen = selection(factsFrom(tx, all, catalogue)), level = chosen.models().find(one => one.model === model)?.levels[0];
          const plan = chosen.plan({ model, level });
          if ("why" in plan) return refuse(plan.why, plan.says);
          if (plan.payer.account !== account || termsOf(plan, monthFrom(tx, all)).notice !== notice) return refuse("changed", createConsent.refuses.changed);
          const key = `consent:${digest(JSON.stringify([account, model]))}` as const;
          if (tx.get(consents, key)) tx.change(consents, key, { notice });
          else tx.create(consents, { account, model, notice }, { key });
        },
      },
      deleteConsent(tx, { account }) {
        for (const row of [...tx.all(consents)]) if (row.account === account) tx.change(consents, row.key, { notice: "" });
      },
    },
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
