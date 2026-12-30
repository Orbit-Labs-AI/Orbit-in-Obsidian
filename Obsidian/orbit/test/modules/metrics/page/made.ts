import { scores } from "../../../../src/contracts/metrics.ts";
import { scoreOf, scoreSeries, type Amounts } from "../../../../src/modules/metrics/score.ts";
import type { Answer, Asked, History, MetricId } from "../../../../src/contracts/metrics.ts";
import type { Day } from "../../../../src/kernel/index.ts";
import { addDays, dateWords, daysBetween } from "../../../../src/shared/day.ts";

/** What a vault is like whose numbers are made by a rule: the same day always has the same. */
export interface Vault {
  /** The first day with numbers of writing. */
  readonly since: Day;
  readonly missing?: readonly Day[];
  /** Days without words of which only the notes are known. */
  readonly estimated?: readonly Day[];
  readonly history?: History;
  /** Nothing has happened there yet. */
  readonly empty?: true;
}
const most: Readonly<Record<string, number>> = {
  "metrics.words": 2_600, "metrics.words-cut": 700, "metrics.agent-words": 900, "metrics.outside-words": 1_400, "metrics.bulk-words": 21_000, "metrics.notes": 14, "metrics.new-notes": 4, "metrics.agent-notes": 5, "metrics.outside-notes": 6, "metrics.bulk-notes": 3,
  "metrics.changes": 31, "metrics.attachments": 3, "metrics.commits": 12, "metrics.requests": 4, "task.done": 4, "task.created": 6, "comment.written": 9, "comment.resolved": 2, "decision.decided": 2, "decision.started": 2, "review.approved": 2, "review.sent-back": 1, "review.requested": 2,
};
const writing = (metric: MetricId) => metric.startsWith("metrics.") && metric !== "metrics.requests" && metric !== "metrics.active-days";
const chance = (text: string) => { let sum = 2166136261; for (const sign of text) sum = Math.imul(sum ^ sign.charCodeAt(0), 16777619); sum = Math.imul(sum ^ sum >>> 15, 2246822507); return ((sum ^ sum >>> 13) >>> 0) / 4294967296; };

function on(metric: MetricId, day: Day, vault: Vault): number | null {
  const unknown = day < vault.since || vault.missing?.includes(day), rests = chance(`rest:${day}`) < 0.22;
  if (vault.empty) return writing(metric) && unknown ? null : 0;
  if (metric === "metrics.active-days") return Number(!rests && (!unknown || chance(`act:${day}`) < 0.3));
  if (!writing(metric)) return rests || day < addDays(vault.since, -60) ? 0 : Math.floor(chance(`${metric}:${day}`) ** 2 * (most[metric] ?? 3) * 1.4);
  if (vault.estimated?.includes(day)) return metric === "metrics.notes" ? 1 + Math.floor(chance(`${metric}:${day}`) * 9) : null;
  if (unknown) return null;
  return rests ? 0 : Math.floor(chance(`${metric}:${day}`) ** 2 * (most[metric] ?? 3));
}
const sum = (values: readonly (number | null)[]) => { const known = values.filter(value => value !== null); return known.length ? known.reduce((a, b) => a + b, 0) : null; };

export function answerOf({ days = 30, to, metrics = [], also = [], who = "me" }: Asked, today: Day, vault: Vault): Answer {
  const last = to ?? today, from = addDays(last, 1 - days) as Day, list = Array.from({ length: days }, (_, at) => addDays(from, at) as Day), beforeFrom = addDays(from, -days) as Day;
  const [startZh, startEn] = dateWords(vault.since, { base: to ?? today });
  const covered = beforeFrom >= vault.since && !vault.missing?.some(day => day >= beforeFrom && day < from), missing = list.filter(day => day < vault.since || vault.missing?.includes(day)), estimated = list.filter(day => vault.estimated?.includes(day));
  const headline = "f".repeat(60);
  const work = list.map(day => Object.fromEntries(metrics.filter(id => !id.startsWith("metrics.vault")).map(id => [id, on(id, day, vault) ?? 0])) as Amounts);
  const standing: Readonly<Record<string, { n: number; parts?: readonly (readonly [string, string, string, number])[] }>> = vault.empty
    ? { "metrics.vault-notes": { n: 0 }, "metrics.vault-words": { n: 0 }, "task.open": { n: 0 }, "task.overdue": { n: 0 }, "review.waiting": { n: 0 }, "decision.open": { n: 0 } }
    : { "metrics.vault-notes": { n: 1_204 }, "metrics.vault-words": { n: 482_113 }, "task.open": { n: 34, parts: [["backlog", "待整理", "Backlog", 9], ["todo", "待办", "To do", 14], ["in-progress", "进行中", "In progress", 8], ["in-review", "待验收", "In review", 3], ["done", "已完成", "Done", 141], ["canceled", "已取消", "Canceled", 6]] }, "task.overdue": { n: 3 }, "review.waiting": { n: 2 }, "decision.open": { n: 1 } };
  return {
    from, to: last, before: covered ? { from: beforeFrom, to: addDays(from, -1) as Day } : null, who,
    figures: metrics.filter(metric => !(metric in standing)).map(metric => {
      const each = list.map(day => on(metric, day, vault));
      return { metric, value: sum(each), before: covered ? sum(list.map(day => on(metric, addDays(day, -days) as Day, vault))) : null, agents: metric.startsWith("metrics.") ? null : Math.floor((sum(each) ?? 0) / 5), ...also.includes("days") && { days: each } };
    }),
    ...also.includes("days") && { days: list },
    ...also.includes("people") && { people: [{ person: "p-robin", counted: true, since: from, score: 74, before: 50, figures: {}, parts: [{ id: "writing", points: 25 }] }] },
    ...also.includes("folders") && { folders: vault.empty ? [] : [{ folder: headline, notes: 3, own: days * 3, agent: 5, bulk: 0, outside: 1 }] },
    ...also.includes("keywords") && { keywords: vault.empty ? [] : [{ word: "harbour", notes: 3 }, { word: "sailing", notes: 8 }] },
    ...also.includes("pairs") && { pairs: vault.empty ? [] : [{ a: headline, b: "Notes", weight: days, by: { together: days } }] },
    ...also.includes("hours") && { hours: vault.empty ? [] : Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => d === 2 && h === 17 ? 7 : 0)) },
    ...also.includes("score") && { score: { ...scoreOf(work, scores.solo), ...scoreSeries(work, scores.solo, 0), before: covered ? 25 : null } },
    ...also.includes("now") && { now: metrics.filter(metric => metric in standing).map(metric => ({ metric, n: standing[metric]!.n, parts: (standing[metric]!.parts ?? []).map(([id, zh, en, n]) => ({ id, name: { zh, en }, n })) })) },
    coverage: {
      from: vault.since, missing, estimated, history: vault.history ?? "none", here: [], people: null,
      says: [
        ...missing.length && missing.length < days ? [{ zh: `写作从 ${startZh} 开始统计。`, en: `Writing has been counted since ${startEn}.` }] : missing.length ? [{ zh: "这段时间还没有统计写作。", en: "Writing wasn’t counted in this time." }] : [],
        ...estimated.length ? [{ zh: `有 ${estimated.length} 天按文件时间估算，没有字数。`, en: `${estimated.length} days are estimated from the times of files, without words.` }] : [],
        ...vault.history === "failed" ? [{ zh: "暂时无法读取 Git 历史，已有统计数据保持不变。", en: "Git history cannot be read right now. The existing figures stay unchanged." }] : [],
      ],
    },
  };
}
export const firstOf = (today: Day, days: number) => addDays(today, 1 - days) as Day;
export const spanTo = (day: Day, today: Day) => daysBetween(day, today) + 1;
