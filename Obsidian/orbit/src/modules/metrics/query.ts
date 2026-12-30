import {
  days, explainMetric as explainOp, forecastMetric as forecastOp, minTeamPeople, queryMetric as queryOp,
  type Answer, type MetricDefinition, type MetricId, type MetricState,
} from "../../contracts/metrics.ts";
import { comments, hiddenBy, orderByMade, threads, type Comment } from "../../contracts/comment.ts";
import { reviews } from "../../contracts/review.ts";
import { Refusal, type Context, type Day, type Eye, type Name, type Of } from "../../kernel/index.ts";
import { creditedAuthor, type CreditContext } from "../../shared/record-credit.ts";
import { addDays, daysBetween, localDay } from "../../shared/day.ts";
import { activity } from "./activity.ts";
import { answer } from "./answer.ts";
import { domainName, metricById } from "./catalog.ts";
import type { Here } from "./here.ts";
import { population, writingConsent } from "./population.ts";
import { writingOf } from "./writing.ts";
import type { Sources, Told } from "./sources.ts";

type QueryInput = Of<typeof queryOp.input>;
type ForecastInput = Of<typeof forecastOp.input>;

export interface Measured {
  readonly definition: MetricDefinition;
  readonly state: MetricState;
  readonly value: number | null;
  readonly numerator: number | null;
  readonly denominator: number | null;
  readonly who: "me" | "everyone";
  readonly from: Day;
  readonly to: Day;
  readonly bounds?: { readonly min: number | null; readonly max: number | null };
  readonly percentiles?: { readonly p50: number | null; readonly p85: number | null; readonly p90: number | null; readonly samples: number; readonly max: number | null; readonly waiting?: number; readonly unit: Name };
  readonly samples?: number;
  readonly missing: readonly Name[];
}

export interface ReviewLike {
  readonly requests: readonly { readonly kind: string; readonly round: number; readonly by: string; readonly at?: string }[];
  readonly decisions: readonly { readonly id: string; readonly kind: string; readonly round: number; readonly by: string; readonly at?: string; readonly supersedes: readonly string[] }[];
}

const teamTotals = new Set<MetricId>([
  "collab.networkStrength", "collab.threadResolutionRate", "flow.wipCount", "review.firstResponseP50P90", "review.roundsToApproveAvg",
]);
const baseOf: Partial<Record<MetricId, MetricId>> = {
  "writing.memberWords": "metrics.words", "writing.netWords": "metrics.words", "writing.agentWords": "metrics.agent-words",
  "writing.activePages": "metrics.notes", "collab.activityScore": "metrics.words", "collab.activeDaysRatio": "metrics.active-days",
  "collab.threadResolutionRate": "comment.written", "flow.throughput": "task.done", "flow.wipCount": "task.open",
  "review.firstResponseP50P90": "review.requested", "review.roundsToApproveAvg": "review.requested",
};

const said = {
  noMetric: queryOp.refuses!["no-metric"]!, noVersion: queryOp.refuses!["no-version"]!, onlySelf: queryOp.refuses!["only-self"]!,
  moduleOff: { zh: "来源模块没有开启。", en: "The source module is off." },
  tooFew: { zh: `可计入者少于 ${minTeamPeople} 人，团队合计不给出数字，以免用两次提问相减得到某个人的份额。`, en: `Fewer than ${minTeamPeople} people count, so no team total is given that could be subtracted into one person's share.` },
  sourceUnread: { zh: "部分来源暂时读不到。", en: "Some source could not be read." },
  noDays: { zh: "没有可计入的有效天数。", en: "There are no eligible days to divide by." },
  noCross: { zh: "个人空间里没有跨成员互动。", en: "A personal workspace has no cross-member interactions." },
  noThreads: { zh: "期内没有需要解决的讨论串。", en: "No threads needed resolution in the period." },
  noReviews: { zh: "期内没有已响应的审阅。", en: "No review was answered in the period." },
  noApproved: { zh: "期内没有获批的审阅。", en: "No review was approved in the period." },
  onlyThroughput: { zh: "完工预测只以交付吞吐量为样本。", en: "Completion forecasts sample delivery throughput only." },
};

const percent = (n: number, d: number) => n / d;

export function percentile(sorted: readonly number[], q: number): number | null {
  if (!sorted.length) return null;
  const at = (sorted.length - 1) * q, low = Math.floor(at), high = Math.ceil(at);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (at - low);
}

export function reviewResponses(rows: readonly ReviewLike[], from: Day, to: Day) {
  const samples: number[] = [];
  let waiting = 0;
  const inWindow = (at: string) => { const d = localDay(Date.parse(at)) as Day; return d >= from && d <= to; };
  for (const row of rows) {
    for (const ask of row.requests) {
      if ((ask.kind !== "submit" && ask.kind !== "revise") || !ask.at) continue;
      const at = Date.parse(ask.at);
      if (!Number.isFinite(at)) continue;
      const answer = row.decisions
        .filter(one => one.round === ask.round && one.at && Date.parse(one.at) >= at)
        .sort((a, b) => Date.parse(a.at!) - Date.parse(b.at!))[0];
      if (answer) { if (inWindow(answer.at!)) samples.push((Date.parse(answer.at!) - at) / 3_600_000); }
      else if (inWindow(ask.at)) waiting += 1;
    }
  }
  return { samples: samples.sort((a, b) => a - b), waiting };
}

export function reviewRounds(rows: readonly ReviewLike[], from: Day, to: Day) {
  let sum = 0, count = 0;
  const inWindow = (at: string) => { const d = localDay(Date.parse(at)) as Day; return d >= from && d <= to; };
  for (const row of rows) {
    const over = new Set(row.decisions.flatMap(one => one.supersedes.filter(id => row.decisions.some(old => old.id === id && old.by === one.by))));
    const live = row.decisions.filter(one => !over.has(one.id) && one.at && Number.isFinite(Date.parse(one.at)));
    const approves = live.filter(one => one.kind === "approve" && inWindow(one.at!));
    if (!approves.length) continue;
    sum += Math.max(...approves.map(one => Math.max(1, one.round)));
    count += 1;
  }
  return { sum, count };
}

export function threadResolution(look: Eye, from: Day, to: Day, skip: ReadonlySet<string>, credit: CreditContext) {
  const byThread = Map.groupBy(look.all(comments), row => row.thread);
  let numerator = 0, denominator = 0, unknownResolved = 0, missingCreated = 0;
  for (const thread of look.all(threads)) {
    const visible = byThread.get(thread.thread) ?? [];
    if (hiddenBy(thread, visible)) continue;
    let start: Comment | undefined;
    for (const row of visible) if (!start || orderByMade(row, start) < 0) start = row;
    const made = start?.$.made.at ? Date.parse(start.$.made.at) : NaN;
    if (!Number.isFinite(made)) { missingCreated += 1; continue; }
    const maker = start && creditedAuthor(start.$.made, start.$.last, { ...credit, private: start.$.private })?.person;
    if (maker ? skip.has(maker) : credit.workspace === "team") continue;
    if ((localDay(made) as Day) > to) continue;
    const stamp = thread.resolved ? look.wrote(threads, thread.thread, "resolved")?.at : undefined;
    const resolved = stamp ? Date.parse(stamp) : NaN;
    if (Number.isFinite(resolved) && (localDay(resolved) as Day) < from) continue;
    denominator += 1;
    if (thread.resolved && Number.isFinite(resolved) && (localDay(resolved) as Day) <= to) numerator += 1;
    else if (thread.resolved && !Number.isFinite(resolved)) unknownResolved += 1;
  }
  return { numerator, denominator, unknownResolved, missingCreated };
}

interface TeamView { readonly told: Told; readonly roster: ReturnType<typeof population>; readonly writing: ReturnType<typeof writingOf>; readonly eye: Eye }

async function teamView(context: Context, sources: Sources, look: Eye): Promise<TeamView> {
  const eye: Eye = { ...look, all: (of, scope) => look.all(of, scope ?? "shared") };
  const consent = writingConsent(eye), told = await sources.read(eye);
  const writing = writingOf(eye.all(days), { credit: told.credit, me: look.by.person, device: context.device, who: "everyone", private: false, consent });
  const roster = population(context, eye, writing, told, consent);
  return { told, roster, writing, eye };
}

const empty = (definition: MetricDefinition, state: MetricState, from: Day, to: Day, who: "me" | "everyone", missing: readonly Name[]): Measured =>
  ({ definition, state, value: null, numerator: null, denominator: null, who, from, to, missing });

function windowed(definition: MetricDefinition, value: number | null, numerator: number | null, denominator: number | null, from: Day, to: Day, who: "me" | "everyone", bounds?: Measured["bounds"], percentiles?: Measured["percentiles"], samples?: number, missing: readonly Name[] = []): Measured {
  return {
    definition, state: "known", value, numerator, denominator, who, from, to, missing,
    ...(bounds ? { bounds } : {}), ...(percentiles ? { percentiles } : {}), ...(samples !== undefined ? { samples } : {}),
  };
}

const sumMetric = (ans: Answer, parts: readonly (readonly [MetricId, number])[], n: number) => {
  const arrays = parts.map(([id]) => ans.figures.find(one => one.metric === id)?.days ?? []);
  const positive = parts.every(([, sign]) => sign > 0);
  let knownDays = 0, knownSum = 0;
  for (let i = 0; i < n; i++) {
    const values = parts.map((_, j) => arrays[j]?.[i] ?? null);
    if (values.some(one => one === null)) continue;
    knownDays += 1;
    knownSum += parts.reduce((sum, [, sign], j) => sum + sign * values[j]!, 0);
  }
  return { knownDays, knownSum, missingDays: n - knownDays, positive };
};

export async function measure(context: Context, sources: Sources, input: QueryInput, look: Eye, here?: Here): Promise<Measured> {
  const definition = metricById.get(input.metric);
  if (!definition) throw new Refusal("no-metric", said.noMetric);
  if (input.metricVersion !== undefined && input.metricVersion !== definition.version) throw new Refusal("no-version", said.noVersion);
  const team = context.workspace.kind === "team", me = look.by.person, asked = input.who ?? "me";
  let who: "me" | "everyone";
  if (asked === "me" || asked === me) who = "me";
  else if (asked === "everyone") who = team ? "everyone" : "me";
  else throw new Refusal("only-self", said.onlySelf);
  const n = input.days ?? 30, to = input.to ?? localDay(context.now()) as Day, from = addDays(to, 1 - n) as Day;
  if (!definition.available) return empty(definition, "unknown", from, to, who, definition.needs ? [definition.needs] : []);
  const base = baseOf[definition.metric];
  if (base && !(await sources.provides(base))) return empty(definition, "module-off", from, to, who, [said.moduleOff]);
  const teamTotal = teamTotals.has(definition.metric);
  const needsTeam = team && (who === "everyone" || teamTotal);
  const viewed = needsTeam ? await teamView(context, sources, look) : null;
  if (viewed && viewed.roster.members.size - viewed.roster.withheld.size < minTeamPeople) return empty(definition, "unknown", from, to, teamTotal && team ? "everyone" : who, [said.tooFew]);
  const effective: "me" | "everyone" = teamTotal && team ? "everyone" : who;
  const outWho: "me" | "everyone" = effective === "everyone" && team ? "everyone" : "me";
  const scoped = team && viewed ? viewed.eye : look;
  const ask = (metrics: MetricId[], also: readonly ("days" | "now" | "score" | "pairs" | "people" | "hours" | "keywords" | "folders")[] = ["days"]) =>
    answer(context, sources, { days: n, to, who: effective, metrics, also: [...also] }, look, here);

  switch (definition.metric) {
    case "writing.memberWords":
    case "writing.agentWords":
    case "writing.activePages":
    case "flow.throughput":
    case "writing.netWords": {
      const parts: readonly (readonly [MetricId, number])[] = definition.metric === "writing.memberWords" ? [["metrics.words", 1]]
        : definition.metric === "writing.agentWords" ? [["metrics.agent-words", 1]]
        : definition.metric === "writing.activePages" ? [["metrics.notes", 1]]
        : definition.metric === "flow.throughput" ? [["task.done", 1]]
        : [["metrics.words", 1], ["metrics.words-cut", -1]];
      const ans = await ask([...new Set(parts.map(([id]) => id))], ["days"]);
      const { knownSum, missingDays, positive } = sumMetric(ans, parts, n);
      if (missingDays === 0) return windowed(definition, knownSum, knownSum, null, from, to, outWho);
      const missing: Name[] = [{ zh: `有 ${missingDays} 天没有统计。`, en: `${missingDays} ${missingDays === 1 ? "day has" : "days have"} no count.` }];
      if (ans.figures.some(one => one.value === null)) missing.push(said.sourceUnread);
      return { definition, state: "incomplete", value: null, numerator: knownSum, denominator: null, who: outWho, from, to, bounds: { min: positive ? knownSum : null, max: null }, missing };
    }
    case "flow.wipCount": {
      const ans = await ask(["task.open"], ["now"]);
      const one = ans.now?.find(row => row.metric === "task.open");
      if (!one) return { definition, state: "incomplete", value: null, numerator: null, denominator: null, who: outWho, from, to, bounds: { min: null, max: null }, missing: [said.sourceUnread] };
      const value = one.parts.filter(part => part.id === "in-progress" || part.id === "in-review").reduce((sum, part) => sum + part.n, 0);
      return windowed(definition, value, value, null, from, to, outWho);
    }
    case "collab.activityScore": {
      const ans = await ask([], ["score"]);
      const score = ans.score;
      if (!score) return empty(definition, "unknown", from, to, outWho, [said.sourceUnread]);
      const missingDays = ans.coverage.missing.length;
      if (missingDays > 0) return { definition, state: "incomplete", value: null, numerator: score.total, denominator: null, who: outWho, from, to, bounds: { min: 0, max: 100 }, missing: [{ zh: `有 ${missingDays} 天没有统计。`, en: `${missingDays} ${missingDays === 1 ? "day has" : "days have"} no count.` }] };
      return windowed(definition, score.total, score.total, null, from, to, outWho);
    }
    case "collab.activeDaysRatio": {
      if (effective === "everyone" && team && viewed) {
        const facts = viewed.roster.withheld.size ? viewed.told.counted.filter(fact => !fact.by || !viewed.roster.withheld.has(fact.by.person)) : viewed.told.counted;
        const span = Array.from({ length: n }, (_, i) => addDays(from, i) as Day);
        let numerator = 0, denominator = 0, missing = 0;
        for (const person of viewed.roster.members) {
          if (viewed.roster.withheld.has(person)) continue;
          const rows = activity(span, viewed.writing, facts, { who: person, me, from, members: viewed.roster.members });
          let started = false;
          for (const row of rows) {
            const active = row.values["metrics.active-days"] === 1;
            const known = row.covered || active;
            if (!started) { if (!known) continue; started = true; }
            if (!known) { missing += 1; denominator += 1; continue; }
            denominator += 1;
            if (active) numerator += 1;
          }
        }
        if (denominator === 0) return { definition, state: "no-denominator", value: null, numerator: null, denominator: 0, who: outWho, from, to, missing: [said.noDays] };
        const bounds = { min: percent(numerator, denominator), max: percent(numerator + missing, denominator) };
        return missing > 0 ? { definition, state: "incomplete", value: null, numerator, denominator, who: outWho, from, to, bounds, missing: [{ zh: `有 ${missing} 个有效日没有统计。`, en: `${missing} eligible ${missing === 1 ? "day has" : "days have"} no count.` }] }
          : windowed(definition, bounds.min, numerator, denominator, from, to, outWho);
      }
      const ans = await ask(["metrics.active-days"], ["days"]);
      const list = ans.figures.find(one => one.metric === "metrics.active-days")?.days ?? [];
      const missingDays = new Set(ans.coverage.missing), dayNames = ans.days ?? [];
      let started = false, numerator = 0, denominator = 0, missing = 0;
      for (let i = 0; i < n; i++) {
        const active = list[i] === 1, known = active || (dayNames[i] !== undefined && !missingDays.has(dayNames[i]!));
        if (!started) { if (!known) continue; started = true; }
        if (!known) { missing += 1; denominator += 1; continue; }
        denominator += 1;
        if (active) numerator += 1;
      }
      if (denominator === 0) return { definition, state: "no-denominator", value: null, numerator: null, denominator: 0, who: outWho, from, to, missing: [said.noDays] };
      const bounds = { min: percent(numerator, denominator), max: percent(numerator + missing, denominator) };
      return missing > 0 ? { definition, state: "incomplete", value: null, numerator, denominator, who: outWho, from, to, bounds, missing: [{ zh: `有 ${missing} 个有效日没有统计。`, en: `${missing} eligible ${missing === 1 ? "day has" : "days have"} no count.` }] }
        : windowed(definition, bounds.min, numerator, denominator, from, to, outWho);
    }
    case "collab.networkStrength": {
      if (!team) return { definition, state: "no-denominator", value: null, numerator: null, denominator: 0, who: outWho, from, to, missing: [said.noCross] };
      const ans = await ask([], ["pairs"]);
      const pairs = ans.pairs ?? [];
      const value = pairs.reduce((sum, one) => sum + one.weight, 0);
      return windowed(definition, value, value, null, from, to, outWho);
    }
    case "collab.threadResolutionRate": {
      const skip = team && viewed ? viewed.roster.withheld : new Set<string>();
      const result = threadResolution(scoped, from, to, skip, viewed?.told.credit ?? { workspace: context.workspace.kind });
      const total = result.denominator + result.missingCreated;
      if (total === 0) return { definition, state: "no-denominator", value: null, numerator: 0, denominator: 0, who: outWho, from, to, missing: [said.noThreads] };
      const unknown = result.unknownResolved + result.missingCreated;
      const bounds = { min: percent(result.numerator, total), max: percent(result.numerator + unknown, total) };
      return unknown > 0 ? { definition, state: "incomplete", value: null, numerator: result.numerator, denominator: total, who: outWho, from, to, bounds, missing: [{ zh: "有些讨论串的解决时间没有记录。", en: "Some threads have no recorded resolution time." }] }
        : windowed(definition, bounds.min, result.numerator, result.denominator, from, to, outWho);
    }
    case "review.firstResponseP50P90": {
      const skip = team && viewed ? viewed.roster.withheld : new Set<string>();
      const rows = [...scoped.all(reviews)].filter(row => {
        if (!skip.size) return true;
        const people = [...row.requests.map(one => one.by), ...row.decisions.map(one => one.by)];
        return !people.some(person => skip.has(person));
      });
      const { samples, waiting } = reviewResponses(rows, from, to);
      const unit = definition.unit;
      if (!samples.length) return { definition, state: "no-denominator", value: null, numerator: 0, denominator: 0, samples: 0, who: outWho, from, to, percentiles: { p50: null, p85: null, p90: null, samples: 0, max: null, waiting, unit }, missing: [said.noReviews] };
      const p50 = percentile(samples, 0.5), p90 = percentile(samples, 0.9);
      return windowed(definition, p50, null, null, from, to, outWho, undefined, { p50, p85: percentile(samples, 0.85), p90, samples: samples.length, max: samples.at(-1) ?? null, waiting, unit }, samples.length);
    }
    case "review.roundsToApproveAvg": {
      const skip = team && viewed ? viewed.roster.withheld : new Set<string>();
      const rows = [...scoped.all(reviews)].filter(row => {
        if (!skip.size) return true;
        const people = [...row.requests.map(one => one.by), ...row.decisions.map(one => one.by)];
        return !people.some(person => skip.has(person));
      });
      const { sum, count } = reviewRounds(rows, from, to);
      if (count === 0) return { definition, state: "no-denominator", value: null, numerator: 0, denominator: 0, who: outWho, from, to, missing: [said.noApproved] };
      return windowed(definition, percent(sum, count), sum, count, from, to, outWho);
    }
    default:
      return empty(definition, "unknown", from, to, who, [definition.needs ?? { zh: "这个指标还没有可以计算的数据。", en: "There is no data to compute this metric yet." }]);
  }
}


export function queryAnswer(measured: Measured) {
  return {
    metric: measured.definition.metric, version: measured.definition.version, unit: measured.definition.unit,
    state: measured.state, value: measured.value, from: measured.from, to: measured.to, who: measured.who,
    numerator: measured.numerator, denominator: measured.denominator, missing: measured.missing,
    ...(measured.bounds ? { bounds: measured.bounds } : {}),
    ...(measured.percentiles ? { percentiles: measured.percentiles } : {}),
    ...(measured.samples !== undefined ? { samples: measured.samples } : {}),
  };
}

export async function explain(context: Context, sources: Sources, input: QueryInput, look: Eye, here?: Here) {
  const measured = await measure(context, sources, input, look, here);
  const one = measured.definition;
  return {
    metric: one.metric, version: one.version, name: one.name, domain: domainName(one.domain), aggregation: one.aggregation,
    formula: one.formula, how: one.how, unit: one.unit, visibility: one.visibility, sources: one.sources,
    state: measured.state, value: measured.value, from: measured.from, to: measured.to, who: measured.who,
    numerator: measured.numerator, denominator: measured.denominator, missing: measured.missing,
    ...(measured.samples !== undefined ? { samples: measured.samples } : {}),
    ...(measured.bounds ? { bounds: measured.bounds } : {}),
    ...(measured.percentiles ? { percentiles: measured.percentiles } : {}),
  };
}

const mulberry = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const HORIZON = 1_000;

export async function forecast(context: Context, sources: Sources, input: ForecastInput, look: Eye, here?: Here) {
  const metric = input.metric ?? "flow.throughput";
  const definition = metricById.get(metric);
  if (!definition) throw new Refusal("no-metric", said.noMetric);
  const team = context.workspace.kind === "team", me = look.by.person, asked = input.who ?? "me";
  let who: "me" | "everyone";
  if (asked === "me" || asked === me) who = "me";
  else if (asked === "everyone") who = team ? "everyone" : "me";
  else throw new Refusal("only-self", said.onlySelf);
  if (input.days !== 28 && input.days !== 56) throw new Refusal("no-window", forecastOp.refuses!["no-window"]!);
  const span = input.days, to = input.to ?? localDay(context.now()) as Day, from = addDays(to, 1 - span) as Day;
  const draws = input.draws ?? 5_000;
  const base = { metric, remaining: input.remaining, days: span, seed: input.seed, draws, completed: 0, samples: 0, from, to, who: who === "everyone" && team ? "everyone" as const : "me" as const, p50: null, p85: null, chance: null, histogram: [] as { day: Day; count: number }[], missing: [] as Name[] };
  const off = (missing: readonly Name[]) => ({ ...base, state: "unknown" as const, missing });
  if (metric !== "flow.throughput") return off(definition.available ? [said.onlyThroughput] : [definition.needs ?? said.onlyThroughput]);
  if (!(await sources.provides("task.done"))) return off([said.moduleOff]);
  if (team && who === "everyone") {
    const viewed = await teamView(context, sources, look);
    if (viewed.roster.members.size - viewed.roster.withheld.size < minTeamPeople) return off([said.tooFew]);
  }
  const ans = await answer(context, sources, { days: span, to, who, metrics: ["task.done"], also: ["days"] }, look, here);
  const samples = (ans.figures.find(one => one.metric === "task.done")?.days ?? []).filter((one): one is number => one !== null);
  if (!samples.length || samples.every(one => one <= 0)) throw new Refusal("no-samples", forecastOp.refuses!["no-samples"]!);
  const random = mulberry(input.seed), offsets: number[] = [];
  for (let draw = 0; draw < draws; draw++) {
    let need = input.remaining, step = 0;
    while (need > 0 && step < HORIZON) {
      need -= samples[Math.floor(random() * samples.length)]!;
      step += 1;
    }
    if (need <= 0) offsets.push(step);
  }
  offsets.sort((a, b) => a - b);
  const completed = offsets.length;
  const quantile = (q: number) => { const rank = Math.ceil(q * draws) - 1; return rank < completed ? addDays(to, offsets[rank]!) as Day : null; };
  const counts = new Map<number, number>();
  for (const offset of offsets) counts.set(offset, (counts.get(offset) ?? 0) + 1);
  const histogram = [...counts.entries()].sort((a, b) => a[0] - b[0]).slice(0, 1_000).map(([offset, count]) => ({ day: addDays(to, offset) as Day, count }));
  const chance = input.milestone === undefined ? null : (() => {
    const limit = daysBetween(to, input.milestone);
    if (limit < 0) return 0;
    return offsets.filter(one => one <= limit).length / draws;
  })();
  const missing: Name[] = [];
  if (completed === 0) missing.push({ zh: `在 ${HORIZON} 天内没有模拟完成的运行。`, en: `No simulated run finished within ${HORIZON} days.` });
  if (samples.length < span) missing.push({ zh: `采样窗里有 ${span - samples.length} 天没有统计。`, en: `${span - samples.length} ${span - samples.length === 1 ? "day has" : "days have"} no count in the sample window.` });
  return { ...base, state: completed > 0 ? "known" as const : "unknown" as const, completed, samples: samples.length, p50: quantile(0.5), p85: quantile(0.85), chance, histogram, missing };
}
