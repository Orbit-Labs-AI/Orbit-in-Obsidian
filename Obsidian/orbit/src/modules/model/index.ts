import { choices, choose, chooseAccount, consents, createConsent, listAccounts, listModels, modelModule, monthLimit, longestAnswer, payers, settingUp, status, supplies, theChoice, type AccountFacts, type Blocked, type Supply, type SupplyRole } from "../../contracts/model.ts";
import { connected, connecting } from "../../contracts/auth.ts";
import { openSettings } from "../../contracts/config.ts";
import { surroundings } from "../../contracts/services.ts";
import { deviceSettings, digest, implement, personSettings, Refusal, settings, type Item, type Look, type Rec, type Stay, type Words } from "../../kernel/index.ts";
import { readOf, termsOf, withheld } from "./consent.ts";
import { spendingView, reader, picker } from "./dialogs.ts";
import { doorOf, isUsedUp, type Standing } from "./door.ts";
import { lister } from "./listing.ts";
import { dialogFor } from "./next.ts";
import { drawAccounts } from "./page.ts";
import type { CatalogueSnapshot } from "../../shared/model/catalogue.ts";
import { SUPPORTED_WORKER_ROUTES } from "../../shared/model/exchange.ts";
import { screens, type Screens } from "../../ui/host.ts";
import { accountsFailed, accountsOf, accountsOff, accountsUnreadable, blockedBy, readAccounts, selection, type Choice, type Wanted } from "./selection.ts";

const catalogueOff = blockedBy("catalogue-off", "暂时无法读取模型目录，请稍后再试。", "The list of models can't be read now. Try again in a moment.");
const choiceOf = (row: Rec<typeof choices> | undefined): Choice | null => row?.model ? { model: row.model, name: row.name, level: row.level } : null;
const undeclared = (role: SupplyRole) => !role.accounts && !role.used;

interface LoadedSupply {
  readonly ok: boolean;
  readonly role: SupplyRole;
  readonly value: Supply | undefined;
}

export default implement(modelModule, async context => {
  let items: readonly Item<SupplyRole, Supply>[] = [];
  await new Promise<void>(ready => { context.items(supplies, all => { items = all; ready(); }); });
  let person: Stay | undefined;
  const me = (ui: Screens): Stay => person ??= ui.stay(context.signal);
  const goOn = async (): Promise<void> => {
    if (!context.has(screens)) return;
    const ui = context.use(screens), next = dialogFor((await me(ui).call(status, {})).out.blocked);
    if (next) await ui.open(next, {});
  };
  context.hear(connected, goOn);
  context.hear(settingUp, async () => {
    if (!context.has(screens)) return;
    const ui = context.use(screens), [{ out: { blocked } }, { out: { accounts } }] = await Promise.all([me(ui).call(status, {}), me(ui).call(listAccounts, {})]);
    const next = accounts.length ? dialogFor(blocked) : connecting;
    if (next) await ui.open(next, {}); else await me(ui).call(openSettings, { page: "agents" });
  });
  const catalogueFacts = (catalogue: CatalogueSnapshot) => ({ catalogue, routes: SUPPORTED_WORKER_ROUTES, form: context.use(surroundings).form });
  const list = lister(context, catalogue =>
    listModels.output.fields!.models!.check(selection({ ...catalogueFacts(catalogue), accounts: [], choice: undefined, payers: [], longest: 0 }).models()).ok);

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
      if (one.value?.accountsBlocked) return one.value.accountsBlocked;
      let got: unknown;
      try { got = one.value!.accounts!(look); }
      catch { return accountsFailed; }
      if (!Array.isArray(got)) return accountsUnreadable;
      raw.push(...got);
    }
    return readAccounts(raw);
  };
  const solo = context.workspace.kind === "solo";
  const sharedRows = [personSettings("model", solo, context.me), ...(!solo && context.keptSoloSettings ? ["model@me"] : []), "model"];
  const factsFrom = (look: Look, accounts: readonly AccountFacts[] | Blocked, catalogue: CatalogueSnapshot) => {
    for (const row of sharedRows) if (row) look.get(settings, row);
    look.get(deviceSettings, "model");
    return { ...catalogueFacts(catalogue), accounts, choice: choiceOf(look.get(choices, theChoice)) ?? undefined, payers: [...look.all(payers)], longest: context.setting(longestAnswer) };
  };
  const monthFrom = (look: Look, all: readonly LoadedSupply[]): { readonly limit: number; readonly used: number | null; readonly problem: "absent" | "failed" } => {
    const here = look.get(deviceSettings, "model")?.values[monthLimit.id];
    let limit = context.setting(monthLimit);
    if (here == null) for (const row of sharedRows) {
      const value = row && look.get(settings, row)?.values[monthLimit.id];
      if (typeof value === "number" && Number.isInteger(value) && value > 0) limit = Math.min(value, limit);
    }
    if (all.some(one => !one.ok && (one.role.used || undeclared(one.role)))) return { limit, used: null, problem: "failed" };
    if (all.some(one => one.ok && one.role.used && !one.value?.used)) return { limit, used: null, problem: "failed" };
    const known = all.filter(one => one.ok && one.value?.used);
    if (!known.length) return { limit, used: null, problem: "absent" };
    let used = 0;
    for (const one of known) {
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
  const stands = (look: Look, { all, catalogue }: Known, { seal, ...wanted }: Wanted & { readonly seal?: string | undefined }): Standing => {
    const plan = selection(factsFrom(look, accountsFrom(all, look), catalogue)).plan(wanted);
    if ("why" in plan) return { terms: null, plan: null, blocked: plan };
    const { problem, ...month } = monthFrom(look, all);
    const terms = termsOf(plan, month);
    return { terms, plan, blocked: withheld(terms, [...look.all(consents)], seal, problem) };
  };
  const { door, keyed, reserve, settle, spent, used } = doorOf(context, { known: need, stands });

  return {
    operations: {
      async status(wanted, eye) {
        const choice = choiceOf(eye.get(choices, theChoice)), before = accountsFrom(await sources(), eye);
        if ("why" in before) return { choice, terms: null, blocked: before };
        const catalogue = await catalogueOr();
        if ("why" in catalogue) return { choice, terms: null, blocked: catalogue };
        const { terms, blocked } = stands(eye, { all: await sources(), catalogue }, wanted);
        return { choice: choiceOf(eye.get(choices, theChoice)), terms, blocked };
      },
      async listModels({ find }, eye) {
        const catalogue = await catalogueOr();
        if ("why" in catalogue) return { models: [], blocked: catalogue };
        const models = selection(factsFrom(eye, accountsFrom(await sources(), eye), catalogue)).models(find), usual = new Set(catalogue.providers.map(({ id, defaultModelId }) => `${id}/${defaultModelId}`));
        return { models: catalogue.providers.flatMap(({ id }) => models.filter(({ provider }) => provider === id).sort((a, b) => Number(usual.has(b.model)) - Number(usual.has(a.model)))), blocked: null };
      },
      async listAccounts({ provider }, eye) {
        const accounts = accountsFrom(await sources(), eye);
        if ("why" in accounts) return { accounts: [], blocked: accounts };
        const all = accountsOf(accounts, [...eye.all(payers)]).filter(one => provider === undefined || one.provider === provider);
        return { accounts: all.map(one => ({ ...one, usedUp: isUsedUp(eye, one.account) })), blocked: null };
      },
      async listUsage(_, eye) {
        const [all, catalogue] = await Promise.all([sources(), catalogueOr()]), accounts = accountsFrom(all, eye), { month, lines } = spent(eye);
        const names = new Map<string, string>("why" in catalogue ? [] : catalogue.providers.flatMap(({ id, models }) => models.map(one => [`${id}/${one.id}`, one.name] as const)));
        const labels = new Map("why" in accounts ? [] : accounts.map(one => [one.account, one.label] as const));
        return {
          month, limit: monthFrom(eye, all).limit, cost: lines.reduce((sum, { cost }) => sum + cost, 0),
          lines: lines.slice(0, 500).map(one => ({ ...one, name: names.get(one.model) ?? one.model, label: one.account && labels.get(one.account) || null })),
        };
      },
      choose: {
        look: need,
        do(tx, { model, level }, { all, catalogue }) {
          const current = tx.get(choices, theChoice);
          const back = { model: current?.model ?? null, ...current?.level && { level: current.level } };
          if (model === null) {
            if (level !== undefined) return refuse("level", choose.refuses.level);
            if (current) tx.change(choices, theChoice, { model: null, level: null, name: "" });
            return { back };
          }
          const found = selection(factsFrom(tx, accountsFrom(all, tx), catalogue)).models().find(one => one.model === model) ?? refuse("gone", choose.refuses.gone);
          const chosen = level ?? (found.levels.length === 1 ? found.levels[0] : undefined);
          if (!chosen || !found.levels.some(one => one === chosen)) return refuse("level", choose.refuses.level);
          const next = { model, name: found.name, level: chosen };
          if (current) tx.change(choices, theChoice, next);
          else tx.create(choices, next, { key: theChoice });
          return { back };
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
          const { problem: _, ...month } = monthFrom(tx, all);
          const terms = termsOf(plan, month), read = readOf(terms);
          if (plan.payer.account !== account || terms.notice !== notice) return refuse("changed", createConsent.refuses.changed);
          const key = `consent:${digest(JSON.stringify([account, model]))}` as const;
          if (tx.get(consents, key)) tx.change(consents, key, { notice, read });
          else tx.create(consents, { account, model, notice, read }, { key });
        },
      },
      reserveRequest: reserve,
      settleRequest: settle,
      deleteConsent(tx, { account }) {
        for (const row of [...tx.all(consents)]) if (row.account === account && row.notice) tx.change(consents, row.key, { notice: "" });
      },
    },
    gives: { "model.accounts": drawAccounts, "model.pick": picker(goOn), "model.terms": reader, "model.month": spendingView, "model.here": door, "model.sends": keyed, "model.used": { used } },
  };
});
