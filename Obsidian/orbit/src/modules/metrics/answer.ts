import {
  days, histories, limits, listMetrics, noteKey,
  type Answer, type Asked, type Coverage, type Metric, type MetricId, type Standing,
} from "../../contracts/metrics.ts";
import { files, Refusal, type Context, type Day, type Eye, type Name } from "../../kernel/index.ts";
import { addDays, dateWords, localDay, weekday } from "../../shared/day.ts";
import { keywords } from "../../shared/writing/terms.ts";
import { activity, onDay, Related, total, type Activity } from "./activity.ts";
import type { Here, HereDays } from "./here.ts";
import { byMemberAllowed, population, scored, teamFigures, writingConsent } from "./population.ts";
import type { Sources, Told } from "./sources.ts";
import { writingOf } from "./writing.ts";

function refuse(code: string): never { throw new Refusal(code, listMetrics.refuses![code]!); }

const shift = (day: Day, n: number) => addDays(day, n) as Day;
const sumAgents = (rows: Activity[], metric: MetricId) => rows.reduce((n, row) => n + (row.agents[metric] ?? 0), 0);

function coverage(rows: Activity[], from: Day | null, here: HereDays | undefined, unavailable: boolean, want: Asked["also"]): Coverage {
  const missing = rows.filter(row => !row.covered).map(row => row.day), estimated = rows.filter(row => row.estimated).map(row => row.day);
  const history = here?.history ?? "none", says: Name[] = [];
  if (missing.length === rows.length) says.push({ zh: "这段时间还没有统计写作。", en: "Writing wasn’t counted in this time." });
  else if (missing.length) {
    if (from && missing.every(day => day < from)) {
      const [zh, en] = dateWords(from, { base: rows.at(-1)!.day });
      says.push({ zh: `写作从 ${zh} 开始统计。`, en: `Writing has been counted since ${en}.` });
    } else says.push({ zh: `有 ${missing.length} 天没有统计写作。`, en: `Writing wasn’t counted on ${missing.length} ${missing.length === 1 ? "day" : "days"}.` });
  }
  if (estimated.length) says.push({ zh: `有 ${estimated.length} 天按文件时间估算，没有字数。`, en: `Note counts on ${estimated.length} ${estimated.length === 1 ? "day are" : "days are"} estimated from file times. There are no word counts for those dates.` });
  if (here?.memory) says.push({ zh: "写作统计暂存在内存中，关闭后会丢失未保存的数字。", en: "Writing counts are in memory. Unsaved counts will be lost when you close Orbit." });
  if (here?.incomplete) says.push({ zh: "有些笔记暂时无法读取，写作统计还不完整。", en: "Writing counts are incomplete because some notes could not be read." });
  if (history === "failed") says.push(histories.failed);
  if (history === "reading") says.push({ zh: "正在统计 Git 历史，数字还不完整。", en: "Counts are incomplete while Git’s history is being read." });
  if (history === "unread") says.push({ zh: "还没有统计 Git 历史。", en: "Git’s history hasn’t been counted yet." });
  if (unavailable) says.push({ zh: "部分记录暂时无法读取，统计结果可能不完整。", en: "Some records couldn’t be read, so the counts may be incomplete." });
  const local = here ? (["hours", "keywords"] as const).filter(part => want?.includes(part)) : [];
  if (local.length) says.push({ zh: "时段和关键词只统计这台设备上的写作。", en: "Hours and keywords cover only writing counted on this device." });
  return { from, missing, estimated, history, here: local, people: null, says };
}

function hours(days: Day[], here: HereDays) {
  const result = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const day of days) {
    const row = result[weekday(day) - 1]!;
    here.hours.get(day)?.forEach((n, i) => { row[i] = row[i]! + n; });
  }
  return result;
}

function standing(told: Told, want: MetricId[], vault?: Here["vault"]) {
  const known = new Map<string, Standing>(told.now.map(one => [one.metric, one]));
  if (vault) {
    known.set("metrics.vault-notes", { metric: "metrics.vault-notes", n: vault.notes });
    known.set("metrics.vault-words", { metric: "metrics.vault-words", n: vault.words });
  }
  return want.flatMap(metric => {
    const one = known.get(metric);
    return one ? [{ metric, n: one.n, parts: (one.parts ?? []).map(({ id, name, n }) => ({ id, name: { en: name.en, zh: name.zh }, n })) }] : [];
  });
}

function figuresOf(metrics: MetricId[], rows: Activity[], previous: Activity[] | null, daily: boolean, missing: Set<string>) {
  return metrics.map(metric => {
    const failed = missing.has(metric);
    return {
      metric, value: failed ? null : total(metric, rows), before: previous && !failed ? total(metric, previous) : null,
      agents: failed || metric.startsWith("metrics.") && metric !== "metrics.mentions" && metric !== "metrics.requests" ? null : sumAgents(rows, metric),
      ...daily && { days: rows.map(row => failed ? null : onDay(metric, row)) },
    };
  });
}

function selected(input: Asked, definitions: readonly Metric[]) {
  const known = new Map(definitions.map(metric => [metric.id, metric]));
  const metrics: MetricId[] = [], now: MetricId[] = [];
  for (const id of new Set(input.metrics ?? known.keys())) {
    const definition = known.get(id);
    if (!definition) refuse("no-metric");
    (definition.now ? now : metrics).push(id);
  }
  return { metrics, now };
}

function namesOf(context: Context) {
  const names = new Map<string, string>();
  if (context.has(files)) for (const { path } of context.use(files).all()) {
    if (path.endsWith(".md")) names.set(noteKey(path), path.split("/").slice(0, -1).slice(0, 2).join("/"));
  }
  return names;
}

export async function answer(context: Context, sources: Sources, input: Asked, look: Eye, here?: Here): Promise<Answer> {
  const team = context.workspace.kind === "team", me = look.by.person;
  const scope = team ? input.who ?? "everyone" : "me", who = scope === "me" ? me : scope;
  const byPerson = team && byMemberAllowed(look);
  if (who !== me && who !== "everyone" && !byPerson) refuse("not-by-member");
  const n = input.days ?? 30, to = input.to ?? localDay(context.now()) as Day, from = shift(to, 1 - n);
  const length = n + Math.max(n, 6), span = Array.from({ length }, (_, i) => shift(to, i + 1 - length));
  const { metrics, now } = selected(input, await sources.metrics());
  const own = who === me && look.readPrivate();
  const eye: Eye = own ? look : { ...look, all: of => look.all(of, "shared") };
  const [told, local] = await Promise.all([sources.read(eye), here?.read(shift(span[0]!, -7), to, look.signal)]);
  const personal = own ? local : undefined;
  const want = input.also ?? [], daily = want.includes("days"), terms = want.includes("keywords"), score = want.includes("score");
  const onDevice = who === "everyone" && terms && look.readPrivate() ? local : personal;
  const consent = writingConsent(eye);
  const writing = writingOf(eye.all(days), { credit: told.credit, me, device: context.device, who, private: own, consent, ...local && { here: local } });
  const roster = team ? population(context, eye, writing, told, consent) : null;
  const members = roster?.members ?? new Set([me]);
  const facts = who === "everyone" && roster?.withheld.size
    ? told.counted.filter(fact => !fact.by || !roster.withheld.has(fact.by.person)) : told.counted;
  if (who !== "everyone" && (!members.has(who) || who !== me && roster?.withheld.has(who))) refuse("no-person");
  const folders = want.includes("folders"), pairs = want.includes("pairs");
  const related = folders || pairs ? new Related(team, folders || !team ? namesOf(context) : new Map()) : undefined;
  const all = activity(span, writing, facts, { who, me, from, members, ...related && { related } });
  const rows = all.slice(-n), list = rows.map(row => row.day), preceding = all.slice(-2 * n, -n);
  const previous = preceding.every(row => row.covered && !row.estimated) ? preceding : null;
  const unavailable = new Set(told.unavailable);
  const showPeople = byPerson && want.includes("people");
  const group = who === "everyone" && roster && (score || showPeople)
    ? teamFigures(roster, writing, facts, span, n, !!previous, metrics, me, showPeople) : null;
  const covered = coverage(rows, writing.from, local, told.missing.length > 0, own ? want : onDevice && terms ? ["keywords"] : []);
  const people = who === "everyone" && roster ? roster.coverage : null;
  const says = people && people.of > people.counted ? [...covered.says, {
    zh: `共 ${people.of} 人，其中 ${people.counted} 人有写作统计。`,
    en: `Writing counts are available for ${people.counted} of ${people.of} people.`,
  }] : covered.says;
  return {
    from, to, who: scope, before: previous ? { from: previous[0]!.day, to: previous.at(-1)!.day } : null,
    figures: figuresOf(metrics, rows, previous, daily, unavailable),
    coverage: { ...covered, ...writing.hasGit && covered.history === "none" && { history: "elsewhere" as const }, people, says },
    ...showPeople && group && { people: group.people },
    ...daily && { days: list },
    ...want.includes("now") && { now: standing(told, now, own ? here?.vault : null) },
    ...score && { score: group?.score ?? scored(team, rows, previous, all, roster?.since.get(who)) },
    ...folders && related && { folders: related.rankedFolders() },
    ...pairs && related && { pairs: related.rankedPairs() },
    ...own && want.includes("hours") && { hours: personal ? hours(list, personal) : [] },
    ...(own || who === "everyone") && terms && { keywords: onDevice ? keywords(list.map(day => {
      const terms = (own ? onDevice.terms : onDevice.sharedTerms)?.get(day) ?? [];
      if (own) return terms;
      const shared = writing.days.get(day)?.get(me)?.notes;
      return terms.map(one => ({ ...one, notes: one.notes.filter(note => shared?.has(note)) }));
    }), { most: limits.keywords, titled: !team }) : [] },
  };
}
