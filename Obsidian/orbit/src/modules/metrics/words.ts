import type { Unit } from "../../contracts/metrics.ts";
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

/** What has changed against the time before, which the sentence of the page names. Small numbers are compared by how many, not by percent. */
export function changeOf(now: number, before: number): Words {
  const by = Math.abs(now - before), more = now > before;
  if (by === 0) return ["与之前相同", "as many as before"];
  if (before === 0) return ["之前没有", "none before"];
  if (now === 0 || Math.max(now, before) < FEW) return fill(more ? ["比之前多 {n}", "{n} more than before"] : ["比之前少 {n}", "{n} fewer than before"], { n: numberOf(by) });
  if (now >= before * 3) return fill(["是之前的 {n} 倍", "{n} times as many as before"], { n: numberOf(Math.round(now / before * 10) / 10) });
  const percent = Math.round(by / before * 100);
  if (percent === 0) return ["与之前几乎相同", "almost as many as before"];
  return fill(more ? ["比之前多 {n}%", "{n}% more than before"] : ["比之前少 {n}%", "{n}% less than before"], { n: percent });
}
/** Several short things about one number, in one line. */
export function lineOf(parts: readonly Words[]): Words {
  const en = parts.map(one => one[1]).join(", ");
  return [parts.map(one => one[0]).join("，"), en.charAt(0).toUpperCase() + en.slice(1)];
}
