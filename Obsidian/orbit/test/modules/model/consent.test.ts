import { match, notStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { readOf, termsOf, withheld } from "../../../src/modules/model/consent.ts";
import { selection, type Facts, type Wanted } from "../../../src/modules/model/selection.ts";
import { catalogue, facts, opus, own, work } from "./pi.ts";

const month = { limit: 20, used: 0 };
const terms = (more: Partial<Facts> = {}, wanted: Wanted = {}, spent: { limit: number; used: number | null } = month) => {
  const plan = selection(facts(more)).plan(wanted);
  if ("why" in plan) throw new Error(plan.says.en);
  return termsOf(plan, spent);
};
const yes = (to = terms()) => [{ account: to.account, model: to.model, notice: to.notice }];
const priced = (change: { output?: number; cacheWrite?: number }) => ({ catalogue: { ...catalogue, providers: catalogue.providers.map(one => ({
  ...one, models: one.models.map(model => ({ ...model, cost: { ...model.cost, ...change } })),
})) } });

test("nothing goes out before a person has agreed to exactly these terms", { tags: ["model.disclosure"] }, () => {
  strictEqual(withheld(terms(), [])?.why, "consent");
  strictEqual(withheld(terms(), yes()), null);
});

test("another key, account, price or model takes the yes away", { tags: ["model.disclosure"] }, () => {
  const changed = [
    terms({ accounts: [{ ...work, revision: 2 }] }),
    terms({ accounts: [own], payers: [{ provider: "anthropic", account: own.account, label: own.label }] }),
    terms(priced({ output: 999 })),
    terms(priced({ cacheWrite: 999 })),
    terms({}, { model: "anthropic/claude-sonnet-5-6", level: "high" }),
  ];
  for (const one of changed) {
    strictEqual(withheld(one, yes())?.why, "consent");
    notStrictEqual(one.seal, terms().seal);
  }
  strictEqual(new Set(changed.map(({ notice }) => notice)).size, changed.length);
});

test("two accounts of the same name are still two payers", { tags: ["model.account-in-use"] }, () => {
  const twin = { ...own, label: work.label }, other = terms({ accounts: [work, twin], payers: [{ provider: "anthropic", account: twin.account, label: twin.label }] });
  strictEqual(withheld(other, yes())?.why, "consent");
  strictEqual(withheld(other, yes(other), terms().seal)?.why, "changed");
});

test("a yes for one model or account cannot be moved to another by its record", { tags: ["model.disclosure"] }, () => {
  const { notice } = terms();
  strictEqual(withheld(terms(), [{ account: own.account, model: opus.model, notice }])?.why, "consent");
  strictEqual(withheld(terms(), [{ account: work.account, model: "anthropic/claude-sonnet-5-6", notice }])?.why, "consent");
});

test("another level, limit of an answer or input changes the seal but not the yes", { tags: ["model.disclosure"] }, () => {
  const { seal } = terms();
  for (const one of [terms({}, { level: "low" }), terms({ longest: 2_000 }), terms({}, { pictures: 1 }), terms({}, { bytes: 10 })]) {
    strictEqual(withheld(one, yes()), null);
    strictEqual(withheld(one, yes(), seal)?.why, "changed");
  }
  strictEqual(withheld(terms(), yes(), seal), null);
});

test("a changed key is told as a change to whoever holds the old seal, also after a new yes", { tags: ["model.disclosure"] }, () => {
  const { seal } = terms(), now = terms({ accounts: [{ ...work, revision: 2 }] });
  strictEqual(withheld(now, yes(now), seal)?.why, "changed");
});

test("without room in the month, or without knowing it, nothing is released", { tags: ["model.cost-limit"] }, () => {
  const at = (limit: number, used: number | null) => withheld(terms({}, {}, { limit, used }), yes())?.why ?? null;
  strictEqual(at(20, 19_999_999), null);
  strictEqual(at(20, 20_000_000), "month-limit");
  strictEqual(at(20, null), "usage-off");
  strictEqual(at(20, Number.NaN), "usage-off");
  strictEqual(at(20, -1), "usage-off");
  strictEqual(at(20, Number.POSITIVE_INFINITY), "usage-off");
  strictEqual(at(0, null), null);
});

test("changing only the displayed disclosure requires consent again; the original terms still match unless withdrawn", { tags: ["model.disclosure"] }, () => {
  const plan = selection(facts()).plan({});
  if ("why" in plan) throw new Error(plan.says.en);
  const first = termsOf(plan, month), given = [{ ...yes(first)[0]!, read: readOf(first) }];
  const revised = termsOf({ ...plan, providerName: `${plan.providerName} AI` }, month);
  strictEqual(withheld(revised, given, first.seal)?.why, "changed");
  const blocked = withheld(revised, given);
  strictEqual(blocked?.why, "consent");
  match(blocked!.says.en, /wording has changed/);
  match(blocked!.says.zh, /说明的文字变了/);
  strictEqual(withheld(termsOf(plan, month), given), null);
  strictEqual(withheld(first, [])?.why, "consent");
});

test("changing destination, route api, cached read price or tier step invalidates consent even when disclosure text is unchanged", { tags: ["model.disclosure"] }, () => {
  const basePlan = selection(facts()).plan({});
  if ("why" in basePlan) throw new Error(basePlan.says.en);
  const base = termsOf(basePlan, month);
  const sameTextScheme = termsOf({ ...basePlan, destination: basePlan.destination.replace("https://", "") }, month);
  strictEqual(sameTextScheme.disclosure.en, base.disclosure.en);
  notStrictEqual(sameTextScheme.notice, base.notice);
  strictEqual(withheld(sameTextScheme, yes(base))?.why, "consent");

  const otherHost = termsOf({ ...basePlan, destination: "https://other.example/v1/messages" }, month);
  notStrictEqual(otherHost.notice, base.notice);
  strictEqual(withheld(otherHost, yes(base))?.why, "consent");

  const otherApi = termsOf({ ...basePlan, model: { ...basePlan.model, api: "openai-responses" } }, month);
  strictEqual(otherApi.disclosure.en, base.disclosure.en);
  notStrictEqual(otherApi.notice, base.notice);
  strictEqual(withheld(otherApi, yes(base))?.why, "consent");

  const otherCacheRead = termsOf({ ...basePlan, model: { ...basePlan.model, cost: { ...basePlan.model.cost, cacheRead: basePlan.model.cost.cacheRead + 0.5 } } }, month);
  strictEqual(otherCacheRead.disclosure.en, base.disclosure.en);
  notStrictEqual(otherCacheRead.notice, base.notice);
  strictEqual(withheld(otherCacheRead, yes(base))?.why, "consent");

  const tieredModel = catalogue.providers.flatMap(p => p.models.map(m => ({ p, m }))).find(({ m }) => m.cost.tiers?.length)!;
  const tieredAccount = { ...work, provider: tieredModel.p.id };
  const tieredPlan = selection(facts({ accounts: [tieredAccount], payers: [{ provider: tieredModel.p.id, account: tieredAccount.account, label: tieredAccount.label }] })).plan({ model: `${tieredModel.p.id}/${tieredModel.m.id}`, level: tieredModel.m.supportedThinkingLevels[0] });
  if ("why" in tieredPlan) throw new Error(tieredPlan.says.en);
  const tieredBase = termsOf(tieredPlan, month);
  const movedStep = termsOf({
    ...tieredPlan,
    model: {
      ...tieredPlan.model,
      cost: {
        ...tieredPlan.model.cost,
        tiers: tieredPlan.model.cost.tiers!.map((tier, index) => index === 0 ? { ...tier, inputTokensAbove: tier.inputTokensAbove + 10_000 } : tier),
      },
    },
  }, month);
  strictEqual(movedStep.disclosure.en, tieredBase.disclosure.en);
  notStrictEqual(movedStep.notice, tieredBase.notice);
  strictEqual(withheld(movedStep, yes(tieredBase))?.why, "consent");
});

test("the words name recipient, address, payer and the highest price in both languages", { tags: ["model.disclosure"] }, () => {
  const { disclosure, dearest } = terms();
  for (const text of [disclosure.zh, disclosure.en]) for (const part of ["Anthropic", "api.anthropic.com/v1/messages", "Claude Opus 5.6", "Work key", String(dearest.written)]) ok(text.includes(part), part);
  match(disclosure.en, /Each token is a small piece of text\..*\$/);
  match(disclosure.zh, /每个 Token 是一小段文字。.*美元/);
});

test("unpriced hosted models do not add to the estimate but still stop at the monthly limit", { tags: ["model.disclosure", "model.cost-limit"] }, () => {
  const google = { accounts: [{ ...work, provider: "google" }], payers: [{ provider: "google", account: work.account, label: work.label }] };
  const at = (used: number) => terms(google, { model: "google/gemma-4-31b-it", level: "high" }, { limit: 3, used });
  const full = at(3_000_000);
  match(full.disclosure.en, /improve its products/);
  match(full.disclosure.en, /not included in the monthly estimate.*reaches your limit.*stops sending/);
  match(full.disclosure.zh, /不计入每月估算.*达到每月限额后.*停止.*发送/);
  strictEqual(withheld(at(2_999_999), yes(full)), null);
  strictEqual(withheld(full, yes(full))?.why, "month-limit");
});

test("changed and unreadable usage messages give plain next steps in both languages", { tags: ["model.disclosure", "model.cost-limit"] }, () => {
  const changed = withheld(terms(), yes(), "old-seal");
  strictEqual(changed?.why, "changed");
  match(changed!.says.en, /check the new terms/i);
  strictEqual(/look at what holds now/i.test(changed!.says.en), false);
  match(changed!.says.zh, /查看新的条件/);

  const unreadable = withheld(terms({}, {}, { limit: 20, used: null }), yes());
  strictEqual(unreadable?.why, "usage-off");
  match(unreadable!.says.en, /try again/i);
  strictEqual(/what this month has used/i.test(unreadable!.says.en), false);
  strictEqual(/this version/i.test(unreadable!.says.en), false);
  match(unreadable!.says.zh, /再试/);
  strictEqual(/这个版本/.test(unreadable!.says.zh), false);

  const absent = withheld(terms({}, {}, { limit: 20, used: null }), yes(), undefined, "absent");
  strictEqual(absent?.why, "usage-off");
  match(absent!.says.en, /this version/i);
  match(absent!.says.zh, /这个版本/);
});

test("whoever agreed before and is asked again reads what has changed since", { tags: ["model.disclosure"] }, () => {
  const had = terms(), given = [{ ...yes()[0]!, read: readOf(had) }], asks = (now: typeof had, before = given) => withheld(now, before)!.says.en;
  match(asks(terms(priced({ output: 999 }))), /You agreed before, but since then the price has changed/);
  match(asks(terms({ accounts: [{ ...work, revision: 2 }] })), /uses a different key/);
  match(asks({ ...had, notice: "other", disclosure: { zh: "新", en: "New" } }), /the wording has changed/);
  match(asks({ ...had, notice: "other", destination: "https://example.org/v1" }), /text now goes to example\.org/);
  match(asks({ ...had, notice: "other" }, [yes()[0]!] as never), /the address, price, key, or wording has changed/);
  match(asks(had, [{ ...given[0]!, notice: "" }]), /You have to agree first/);
});
