import { agents, comments, limits, reviews, type Matter, type Pace } from "../../contracts/notify.ts";

export function restUntil(choice: "none" | "free" | "night", at: Date): string | null {
  if (choice === "none") return null;
  const free = choice === "free", start = free ? 19 : 22, end = free ? 9 : 8;
  const weekend = (date: Date) => free && (date.getDay() === 0 || date.getDay() === 6);
  if (!weekend(at) && at.getHours() >= end && at.getHours() < start) return null;
  const next = new Date(at);
  if (at.getHours() >= start) next.setDate(next.getDate() + 1);
  next.setHours(end, 0, 0, 0);
  while (weekend(next)) next.setDate(next.getDate() + 1);
  return next.toISOString();
}

const chunks = (all: readonly Matter[]) => {
  const result: Matter[][] = [];
  for (let i = 0; i < all.length; i += limits.atOnce) result.push(all.slice(i, i + limits.atOnce));
  return result;
};

export const pace: Pace = (fresh, told, now, { minutes, rest }) => {
  const time = Date.parse(now), end = rest ? Date.parse(rest) : 0;
  if (fresh.length && end > time) return { banners: [], quiet: [], next: rest };
  const afterRest = !!rest && end <= time;
  const quiet: Matter[] = [], ready: Matter[] = [], held: Matter[] = [];
  let next = Infinity;
  const reports = new Set<string>();
  for (const one of fresh) {
    const at = one.from ? Date.parse(one.from) : time;
    if (at > time) { next = Math.min(next, at); continue; }
    const past = told(one.group);
    const elapsed = past ? time - Date.parse(past) : Infinity;
    if (!one.single && elapsed >= 0 && elapsed < (one.kind === comments ? limits.threadMinutes : minutes) * 60_000) {
      quiet.push(one);
      continue;
    }
    if (one.kind === reviews && one.agent && !afterRest) { held.push(one); continue; }
    const gathered = at + limits.gatherSeconds * 1000;
    if (one.from && !afterRest && gathered > time) { next = Math.min(next, gathered); continue; }
    if (one.agent && (one.kind === agents || one.report)) reports.add(one.agent);
    ready.push(one);
  }
  for (const one of held) {
    const until = one.from ? Date.parse(one.from) + limits.reviewSeconds * 1000 : time;
    if (until > time && !reports.has(one.agent!)) next = Math.min(next, until);
    else ready.push(one);
  }
  const groups = new Map<string, Matter[]>();
  for (const one of ready) {
    const id = one.single ? one.matter : one.agent && reports.has(one.agent) && (one.kind === reviews || one.kind === agents || one.report)
      ? "report:" + one.agent : one.group;
    const group = groups.get(id);
    if (group) group.push(one);
    else groups.set(id, [one]);
  }
  return {
    banners: afterRest || groups.size > 3 ? chunks(ready) : [...groups.values()].flatMap(chunks),
    quiet, next: Number.isFinite(next) ? new Date(next).toISOString() : null,
  };
};
