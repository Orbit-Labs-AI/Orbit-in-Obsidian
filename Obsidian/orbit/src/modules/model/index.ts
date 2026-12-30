import type { Keys } from "../../contracts/auth.ts";
import type { Catalogue } from "../../contracts/door.ts";
import { choiceFor, choices, choose, chooseAccount, choosing, consents, createConsent, listAccounts, listModels, modelModule, monthLimit, longestAnswer, payers, servers, settingUp, status, supplies, type AccountFacts, type Blocked, type Supply, type SupplyRole, type Work } from "../../contracts/model.ts";
import { connected, connecting } from "../../contracts/auth.ts";
import { openSettings } from "../../contracts/config.ts";
import { ownPi, piModelOf, programPaths, type OwnPi } from "../../contracts/crew.ts";
import { localEmbeddings, surroundings } from "../../contracts/services.ts";
import { deviceSettings, digest, implement, personSettings, Refusal, settings, type Item, type Look, type Rec, type Stay, type Words } from "../../kernel/index.ts";
import { belongsTo, ownerId } from "../../shared/model/profiles.ts";
import { watchItems } from "../../shared/points.ts";
import { readOf, termsOf, withheld } from "./consent.ts";
import { localPanel, localView, serverView, spendingView, reader, picker } from "./dialogs.ts";
import { doorOf, isUsedUp, type Standing } from "./door.ts";
import { lister } from "./listing.ts";
import { available, inventory, localId, localOperations, localOption, localStatus } from "./local.ts";
import { dialogFor } from "./next.ts";
import { drawAccounts } from "./page.ts";
import { routes } from "../../shared/model/routes.ts";
import { isOwn } from "../../shared/model/server.ts";
import { ownAccount } from "./own.ts";
import { piModels, piNotForApi, piPayers, piStatus } from "./pi.ts";
import { ranker } from "./rank.ts";
import { searchModels } from "./search-models.ts";
import { accountsFailed, accountsOf, accountsOff, accountsUnreadable, blockedBy, readAccounts, selection, type Choice, type Facts, type Wanted } from "./selection.ts";
import { serverOperations, serverWay } from "./servers.ts";
import { vectorMaker } from "./vectors.ts";
import { screens, type Screens } from "../../ui/host.ts";

const choiceMatches = (find: string) => find.toLowerCase().split(/\s+/).every(part => "local embeddinggemma 2 llama.cpp".includes(part));
const catalogueOff = blockedBy("catalogue-off", "暂时无法读取模型目录，请稍后再试。", "The list of models can't be read now. Try again in a moment.");
const choiceOf = (row: Rec<typeof choices> | undefined): Choice | null => row?.model ? { model: row.model, name: row.name, level: row.level } : null;
/** A server of the person's own describes its models itself, so nothing has to be listed, and no worker begins, to use one. */
const unlisted: Catalogue = { revision: 0, providers: [] };
const chooser = (facts: Facts, work: Work) => work === "answers" ? selection(facts) : searchModels(facts, work);
const undeclared = (role: SupplyRole) => !role.accounts && !role.used;

interface LoadedSupply {
  readonly ok: boolean;
  readonly role: SupplyRole;
  readonly value: Supply | undefined;
}

export default implement(modelModule, async context => {
  const mine = belongsTo(context), owner = digest(JSON.stringify([context.device, ownerId(context)]));
  const paying = (look: Look) => [...look.all(payers)].filter(mine), ownServers = (look: Look) => [...look.all(servers)].filter(mine);
  const choiceKeyOf = (work: Work) => `${choiceFor(work)}-${owner}` as const;
  const choiceRow = (look: Look, work: Work = "answers") => {
    const own = look.get(choices, choiceKeyOf(work));
    if (own && mine(own)) return own;
    const legacy = look.get(choices, choiceFor(work));
    if (legacy && mine(legacy)) return legacy;
    const prefix = `${choiceFor(work)}-`;
    return [...look.all(choices)].find(row => mine(row) && row.key.startsWith(prefix));
  };
  const vectorChoice = (look: Look) => choiceRow(look, "vectors");
  const usingLocal = (look: Look) => vectorChoice(look)?.model === localId;
  const approvals = (look: Look) => [...look.all(consents)].filter(row => {
    if (!mine(row) || !row.notice) return false;
    if (!row.work || row.work === "answers") return true;
    const selected = choiceRow(look, row.work);
    return selected?.model === row.model && selected.$.last.n < row.$.last.n;
  });
  const standingOf = (look: Look, work: Work) => {
    const vectors = work === "ranking" ? vectorChoice(look) : undefined;
    return { choice: choiceRow(look, work)?.$.revision, ...(vectors && { finds: { revision: vectors.$.revision, local: vectors.model === localId } }) };
  };
  const items = watchItems<Item<SupplyRole, Supply>>(context.signal, show => context.items(supplies, show));
  await items.ready;
  const piItems = watchItems<Item<Record<never, never>, OwnPi>>(context.signal, show => context.items(ownPi, show));
  await piItems.ready;
  const piOf = async (): Promise<OwnPi | undefined> => {
    const [one, more] = piItems.now;
    if (!one || more) return undefined;
    return one.code ?? await one.load().catch(() => undefined);
  };
  const canUsePi = () => context.use(surroundings).form === "computer" && piItems.now.length === 1 && !piItems.now[0]!.code?.blocked;
  let person: Stay | undefined;
  const me = (ui: Screens): Stay => person ??= ui.stay(context.signal);
  const panel = localPanel(() => me(context.use(screens)));
  const goOn = async (work: Work = "answers"): Promise<void> => {
    if (!context.has(screens)) return;
    const ui = context.use(screens), next = dialogFor((await me(ui).call(status, { work })).out.blocked);
    if (next) await ui.open(next, work === "answers" ? {} : { work });
  };
  context.hear(connected, () => goOn());
  context.hear(settingUp, async () => {
    if (!context.has(screens)) return;
    const ui = context.use(screens), [{ out: { choice, blocked } }, { out: { accounts } }] = await Promise.all([me(ui).call(status, {}), me(ui).call(listAccounts, {})]);
    if (blocked && (piModelOf(choice?.model) || blocked.why.startsWith("program-"))) {
      if (blocked.why === "program-desktop-only" || blocked.why === "program-slot-changed" || blocked.why === "program-model-gone" || blocked.why === "program-model-blocked" || blocked.why === "no-level") {
        await ui.open(choosing, {});
      } else {
        await me(ui).call(openSettings, { page: "agents", setting: programPaths.id });
      }
      return;
    }
    const hasUsable = accounts.some(one => !one.provider.startsWith("pi-") || one.state === "ready");
    const hasBlockedPi = accounts.some(one => one.provider.startsWith("pi-") && one.state !== "ready");
    const next = hasUsable ? dialogFor(blocked) : hasBlockedPi ? null : connecting;
    if (next) await ui.open(next, {});
    else await me(ui).call(openSettings, { page: "agents", ...(hasBlockedPi && { setting: programPaths.id }) });
  });
  const catalogueFacts = (catalogue: Catalogue) => ({ catalogue, routes, form: context.use(surroundings).form });
  const list = lister(context, catalogue =>
    listModels.output.fields!.models!.check(selection({ ...catalogueFacts(catalogue), accounts: [], choice: undefined, payers: [], servers: [], longest: 0 }).models()).ok);

  const sources = async (): Promise<readonly LoadedSupply[]> => {
    const snapshot = items.now;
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
  const factsFrom = (look: Look, accounts: readonly AccountFacts[] | Blocked, catalogue: Catalogue, work: Work): Facts => {
    for (const row of sharedRows) if (row) look.get(settings, row);
    look.get(deviceSettings, "model");
    return { ...catalogueFacts(catalogue), accounts, choice: choiceOf(choiceRow(look, work)) ?? undefined, payers: paying(look), servers: ownServers(look), longest: context.setting(longestAnswer) };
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
  const catalogueOr = async (signal?: AbortSignal) => {
    try { return await list(signal); }
    catch (error) {
      if (!(error instanceof Refusal)) throw error;
      if (signal?.aborted) throw error;
      return catalogueOff;
    }
  };
  const asksPi = (look: Look, { work, model }: Wanted) => (!work || work === "answers") && !!piModelOf(model ?? choiceRow(look)?.model);
  const asksOwn = (look: Look, wanted: Wanted) => !!wanted.work && wanted.work !== "answers" || isOwn(wanted.model ?? choiceRow(look)?.model ?? "") || asksPi(look, wanted);
  const need = async (wanted: Wanted = {}, signal?: AbortSignal) => {
    const [all, catalogue] = await Promise.all([sources(), asksOwn(context, wanted) ? unlisted : catalogueOr(signal)]);
    if ("why" in catalogue) throw new Refusal("unready", choose.refuses.unready);
    return { all, catalogue };
  };
  const listed = async ({ work }: { readonly work?: Work | null | undefined }, signal?: AbortSignal) => {
    const [all, catalogue] = await Promise.all([sources(), work && work !== "answers" ? unlisted : catalogueOr(signal)]);
    return { all, catalogue: "why" in catalogue ? unlisted : catalogue, unread: "why" in catalogue ? catalogue : null };
  };
  const refuse = (code: string, says: Words): never => { throw new Refusal(code, says); };
  type Known = Awaited<ReturnType<typeof need>>;
  const stands = (look: Look, { all, catalogue }: Known, { seal, ...wanted }: Wanted & { readonly seal?: string | undefined }): Standing => {
    const work = wanted.work ?? "answers";
    if (work === "answers" && piModelOf(wanted.model ?? choiceRow(look, work)?.model)) return { terms: null, plan: null, blocked: piNotForApi };
    const plan = chooser(factsFrom(look, accountsFrom(all, look), catalogue, work), work).plan(wanted);
    if ("why" in plan) return { terms: null, plan: null, blocked: plan };
    const { problem, ...month } = monthFrom(look, all);
    const terms = termsOf(plan, month, standingOf(look, work));
    return { terms, plan, blocked: withheld(terms, approvals(look), seal, problem) };
  };
  let keys: Keys | undefined;
  const { door, reserve, settle, spent, used } = doorOf(context, { keys: () => keys, known: need, stands, choiceRow });
  const accounts = async (look: Look) => { const all = accountsFrom(await sources(), look); return "why" in all ? [] : all; };

  return {
    operations: {
      ...serverOperations(context, { keys: () => keys, accounts }),
      ...localOperations(context, vectorChoice, info => { panel.info.value = info; },
        ticket => panel.seen.peek()?.ticket === ticket ? panel.progress.peek()?.signal : undefined),
      async status(wanted, eye) {
        const work = wanted.work ?? "answers", selected = choiceRow(eye, work), choice = choiceOf(selected);
        if (wanted.work === "vectors" && ((wanted.model ?? choice?.model) === localId || !wanted.model && !selected && available(context))) {
          return localStatus(await inventory(context), choice?.model === localId, wanted.seal);
        }
        if (work === "answers" && piModelOf(wanted.model ?? choice?.model)) {
          return piStatus(await piOf(), eye, choice, wanted);
        }
        const [allSupplies, own] = await Promise.all([sources(), work === "answers" ? piOf() : Promise.resolve(undefined)]);
        const before = accountsFrom(allSupplies, eye), hasPi = work === "answers" && piPayers(own, eye).some(one => one.state === "ready"), ownWork = asksOwn(eye, wanted);
        if (hasPi && !wanted.model && !choice) return { choice, terms: null, blocked: blockedBy("no-choice", "还没有选择模型。", "No model has been chosen yet.") };
        if ("why" in before && !ownWork) return { choice, terms: null, blocked: before };
        const catalogue = ownWork ? unlisted : await catalogueOr(eye.signal);
        if ("why" in catalogue) return { choice, terms: null, blocked: catalogue };
        const { terms, blocked } = stands(eye, { all: await sources(), catalogue }, wanted);
        return { choice: choiceOf(choiceRow(eye, work)), terms, blocked };
      },
      async listModels({ work, find }, eye) {
        const [{ all, catalogue, unread }, own] = await Promise.all([listed({ work }, eye.signal), !work || work === "answers" ? piOf() : Promise.resolve(undefined)]);
        const wanted = work ?? "answers";
        const apiModels = chooser(factsFrom(eye, accountsFrom(all, eye), catalogue, wanted), wanted).models(find ?? undefined);
        const pi = wanted === "answers" ? piModels(own, eye, choiceOf(choiceRow(eye, wanted)), find ?? undefined) : [];
        const models = [...pi, ...apiModels];
        if (wanted === "vectors" && (!find || choiceMatches(find))) {
          const info = await inventory(context), current = vectorChoice(eye);
          if (info?.supported) return { models: [localOption(info, !current || current.model === localId), ...models], blocked: null };
        }
        return { models, blocked: models.length ? null : unread };
      },
      async listAccounts({ provider }, eye) {
        const [allSupplies, own] = await Promise.all([sources(), piOf()]);
        const accounts = accountsFrom(allSupplies, eye), pi = piPayers(own, eye, provider);
        if ("why" in accounts) return pi.length ? { accounts: pi, blocked: null } : { accounts: [], blocked: accounts };
        const all = accountsOf(accounts, paying(eye)).filter(one => provider === undefined || one.provider === provider);
        return { accounts: [...pi, ...all.map(one => ({ ...one, usedUp: isUsedUp(eye, one.account, mine) }))], blocked: null };
      },
      async listUsage(_, eye) {
        const [all, catalogue] = await Promise.all([sources(), catalogueOr(eye.signal)]), accounts = accountsFrom(all, eye), { month, lines } = spent(eye);
        const names = new Map<string, string>("why" in catalogue ? [] : catalogue.providers.flatMap(({ id, models }) => models.map(one => [`${id}/${one.id}`, one.name] as const)));
        const own = ownServers(eye), labels = new Map(["why" in accounts ? [] : accounts, own.map(ownAccount)].flat().map(one => [one.account, one.label] as const));
        for (const { key, models } of own) for (const { id } of models) names.set(`${key}/${id}`, id);
        return {
          month, limit: monthFrom(eye, all).limit, cost: lines.reduce((sum, { cost }) => sum + cost, 0),
          lines: lines.slice(0, 500).map(one => ({ ...one, name: names.get(one.model) ?? one.model, label: one.account && labels.get(one.account) || null })),
        };
      },
      choose: {
        look: async ({ work, model }, eye) => {
          const current = work === "vectors" && model === localId ? await inventory(context) : undefined;
          const isPi = (!work || work === "answers") && !!piModelOf(model);
          const [base, pi] = await Promise.all([need({ work, model: model ?? undefined }, eye.signal), isPi ? piOf() : Promise.resolve(undefined)]);
          return { ...base, local: current?.supported && !!current.sha, pi };
        },
        do(tx, { work: asked, model, level }, { all, catalogue, local, pi }) {
          const work = asked ?? "answers", current = choiceRow(tx, work), wasLocal = work === "vectors" && current?.model === localId;
          const leaving = () => { if (wasLocal && model !== localId && context.has(localEmbeddings)) context.use(localEmbeddings).stop(); };
          const back = { ...asked && { work }, model: current?.model ?? null, ...current?.level && { level: current.level } };
          if (model === null) {
            if (level !== undefined) return refuse("level", choose.refuses.level);
            if (current) tx.change(choices, current.key, { model: null, level: null, name: "" });
            leaving();
            return { back };
          }
          const found = local ? { levels: [], name: "EmbeddingGemma 2" }
            : work === "answers" && piModelOf(model)
              ? piModels(pi, tx, null).find(one => one.model === model && !one.blocked) ?? refuse("gone", choose.refuses.gone)
              : chooser(factsFrom(tx, accountsFrom(all, tx), catalogue, work), work).models().find(one => one.model === model) ?? refuse("gone", choose.refuses.gone);
          const levels: readonly string[] = found.levels, chosen = level ?? (levels.length === 1 ? levels[0] : undefined);
          if (levels.length ? !chosen || !levels.includes(chosen) : chosen) return refuse("level", choose.refuses.level);
          const next = { model, name: found.name, level: chosen ?? null };
          if (current) tx.change(choices, current.key, next);
          else tx.create(choices, next, { key: tx.get(choices, choiceFor(work)) ? choiceKeyOf(work) : choiceFor(work) });
          leaving();
          return { back };
        },
      },
      chooseAccount: {
        look: sources,
        do(tx, { account }, all) {
          const accounts = accountsFrom(all, tx);
          if ("why" in accounts) return refuse(accounts.why, accounts.says);
          const found = accounts.find(one => one.account === account) ?? refuse("gone", chooseAccount.refuses.gone);
          const { provider, label } = found, payer = paying(tx).find(one => one.provider === provider);
          if (payer) tx.change(payers, payer.key, { account, label });
          else tx.create(payers, { provider, account, label });
        },
      },
      createConsent: {
        look: (input, eye) => need(input, eye.signal),
        do(tx, { work: asked, account, model, notice }, { all, catalogue }) {
          const work = asked ?? "answers";
          if (work === "answers" && piModelOf(model)) return refuse("unsupported-provider", piNotForApi.says);
          const chosen = chooser(factsFrom(tx, accountsFrom(all, tx), catalogue, work), work), level = chosen.models().find(one => one.model === model)?.levels[0];
          const plan = chosen.plan({ model, level });
          if ("why" in plan) return refuse(plan.why, plan.says);
          const { problem: _, ...month } = monthFrom(tx, all);
          const terms = termsOf(plan, month, standingOf(tx, work)), read = readOf(terms);
          if (plan.payer.account !== account || terms.notice !== notice) return refuse("changed", createConsent.refuses.changed);
          const own = work === "answers" ? {} : { work }, base = `consent:${digest(JSON.stringify([account, model, ...Object.values(own)]))}` as const;
          const scoped = `consent:${digest(JSON.stringify([owner, account, model, ...Object.values(own)]))}` as const;
          const existing = tx.get(consents, scoped);
          if (existing && mine(existing)) tx.change(consents, scoped, { notice, read });
          else {
            const legacy = tx.get(consents, base);
            if (legacy && mine(legacy)) tx.change(consents, base, { notice, read });
            else tx.create(consents, { account, ...own, model, notice, read }, { key: legacy ? scoped : base });
          }
        },
      },
      reserveRequest: reserve,
      settleRequest: settle,
      deleteConsent(tx, { account, work }) {
        for (const row of [...tx.all(consents)]) {
          if (mine(row) && row.account === account && row.notice && (!work || (row.work ?? "answers") === work)) tx.change(consents, row.key, { notice: "" });
        }
      },
    },
    gives: { "model.accounts": drawAccounts(ownServers, available(context) ? panel : undefined, canUsePi), "model.server": serverView(ownServers), "model.local-search": localView(panel), "model.pick": picker(goOn, approvals), "model.terms": reader(approvals), "model.month": spendingView, "model.here": door,
      "model.sends": given => { keys = given; },
      "model.own-servers": look => ownServers(look).map(server => serverWay(server)),
      "model.ranker": ranker(() => door),
      "model.vectors": vectorMaker(() => door, () => available(context) && usingLocal(context) ? context.use(localEmbeddings) : undefined),
      "model.used": { used },
    },
  };
});
