import type { Unit } from "../../contracts/metrics.ts";
import { daysBetween } from "../../shared/day.ts";
import { fill, formatDay, formatValue, type Words } from "../../ui/index.ts";

const MILLION = 1_000_000, FEW = 20;
/** In full up to a million, so that nobody has to guess what was rounded. */
export const numberOf = (value: number): Words => {
  const how = { compact: Math.abs(value) >= MILLION };
  return [formatValue(value, "zh", how), formatValue(value, "en", how)];
};
export const amountOf = (value: number, unit: Unit): Words => fill(["{n} {unit}", "{n} {unit}"], { n: numberOf(value), unit: [unit.zh, Math.abs(value) === 1 ? unit.one : unit.en] });
export const dayOf = (day: string): Words => [formatDay(day, "zh", { relative: false }), formatDay(day, "en", { relative: false })];
/** After "the last" and before "before". */
export const spanOf = (days: number): Words => days === 365 ? ["一年", "year"] : days === 1 ? ["1 天", "day"] : [`${days} 天`, `${days} days`];

/** What has changed against the same time before. Small numbers are compared by how many, not by percent. */
export function changeOf(now: number, before: number, { from, to }: { readonly from: string; readonly to: string }): Words {
  const by = Math.abs(now - before), more = now > before, days = daysBetween(from, to) + 1, time: Words = [days === 365 ? "前一年" : days === 1 ? "前一天" : `前 ${spanOf(days)[0]}`, spanOf(days)[1]], say = (words: Words, n = by) => fill(words, { n: numberOf(n), time });
  if (by === 0) return say(["与{time}相同", "as many as in the {time} before"]);
  if (before === 0) return say(["{time}没有", "none in the {time} before"]);
  if (now === 0 || Math.max(now, before) < FEW) return say(more ? ["比{time}多 {n}", "{n} more than in the {time} before"] : ["比{time}少 {n}", "{n} fewer than in the {time} before"]);
  if (now >= before * 3) return say(["是{time}的 {n} 倍", "{n} times as many as in the {time} before"], Math.round(now / before * 10) / 10);
  const percent = Math.round(by / before * 100);
  if (percent === 0) return say(["与{time}几乎相同", "almost as many as in the {time} before"]);
  return say(more ? ["比{time}多 {n}%", "{n}% more than in the {time} before"] : ["比{time}少 {n}%", "{n}% less than in the {time} before"], percent);
}
/** Several short things about one number, in one line. */
export function lineOf(parts: readonly Words[]): Words {
  const en = parts.map(one => one[1]).join(", ");
  return [parts.map(one => one[0]).join("，"), en.charAt(0).toUpperCase() + en.slice(1)];
}
