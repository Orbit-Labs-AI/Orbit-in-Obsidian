import { DAY_MS, DEFAULT_WAKE_CAP_MS, MAX_CLOCK_AHEAD_MS, type BallotEvent, type EarlyCloseClockCheck } from "./types.ts";

function digit(s: string, i: number): number {
  const c = s.charCodeAt(i) - 48;
  return c >= 0 && c <= 9 ? c : -1;
}

function twoDigits(s: string, i: number): number {
  const a = digit(s, i);
  const b = digit(s, i + 1);
  return a >= 0 && b >= 0 ? a * 10 + b : -1;
}

function fourDigits(s: string, i: number): number {
  const a = twoDigits(s, i);
  const b = twoDigits(s, i + 2);
  return a >= 0 && b >= 0 ? a * 100 + b : -1;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 29 : 28;
  }
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function parseMoment(value: string | number | Date | null | undefined): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : NaN;
  if (typeof value !== "string") return NaN;
  const len = value.length;
  if (len < 17) return NaN;
  if (
    value.charCodeAt(4) !== 45 ||
    value.charCodeAt(7) !== 45 ||
    value.charCodeAt(10) !== 84 ||
    value.charCodeAt(13) !== 58
  ) {
    return NaN;
  }
  const year = fourDigits(value, 0);
  const month = twoDigits(value, 5);
  const day = twoDigits(value, 8);
  const hour = twoDigits(value, 11);
  const minute = twoDigits(value, 14);
  if (!isValidCalendarDate(year, month, day) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return NaN;
  }

  let pos = 16;
  let second = 0;
  let ms = 0;
  if (pos < len && value.charCodeAt(pos) === 58) {
    if (pos + 2 >= len) return NaN;
    second = twoDigits(value, pos + 1);
    if (second < 0 || second > 59) return NaN;
    pos += 3;
    if (pos < len && value.charCodeAt(pos) === 46) {
      pos++;
      let fracDigits = 0;
      let scale = 100;
      while (pos < len) {
        const d = digit(value, pos);
        if (d < 0) break;
        if (scale >= 1) {
          ms += d * scale;
          scale = Math.floor(scale / 10);
        }
        fracDigits++;
        pos++;
      }
      if (fracDigits === 0 || fracDigits > 9) return NaN;
    }
  }

  let tzOffsetMs = 0;
  if (pos === len - 1 && value.charCodeAt(pos) === 90) {
    tzOffsetMs = 0;
  } else if (pos === len - 6 && (value.charCodeAt(pos) === 43 || value.charCodeAt(pos) === 45) && value.charCodeAt(pos + 3) === 58) {
    const sign = value.charCodeAt(pos) === 43 ? 1 : -1;
    const tzH = twoDigits(value, pos + 1);
    const tzM = twoDigits(value, pos + 4);
    if (tzH < 0 || tzH > 23 || tzM < 0 || tzM > 59) return NaN;
    tzOffsetMs = sign * (tzH * 60 + tzM) * 60_000;
  } else {
    return NaN;
  }

  if (year < 100) {
    const d = new Date(0);
    d.setUTCFullYear(year, month - 1, day);
    d.setUTCHours(hour, minute, second, ms);
    return d.getTime() - tzOffsetMs;
  }
  return Date.UTC(year, month - 1, day, hour, minute, second, ms) - tzOffsetMs;
}

export function formatMoment(ms: number): string {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

export function compareMoments(aMs: number, bMs: number, aId = "", bId = ""): number {
  if (aMs !== bMs) {
    if (!Number.isFinite(aMs)) return -1;
    if (!Number.isFinite(bMs)) return 1;
    return aMs < bMs ? -1 : 1;
  }
  if (aId === bId) return 0;
  return aId < bId ? -1 : 1;
}

export function laterMoment(aMs: number, bMs: number): number {
  if (!Number.isFinite(aMs)) return bMs;
  if (!Number.isFinite(bMs)) return aMs;
  return aMs >= bMs ? aMs : bMs;
}

export function wakeDelay(nextChangeAt: number | null, now: number | Date | string, maxCapMs = DEFAULT_WAKE_CAP_MS): number | null {
  if (nextChangeAt === null || !Number.isFinite(nextChangeAt)) return null;
  const nowMs = parseMoment(now);
  if (!Number.isFinite(nowMs) || nextChangeAt <= nowMs) return null;
  const delta = nextChangeAt - nowMs;
  return maxCapMs > 0 && delta > maxCapMs ? maxCapMs : delta;
}

export function checkEarlyCloseClock(
  ballots: readonly BallotEvent[],
  closeAt: number | Date | string,
  maxAheadMs = MAX_CLOCK_AHEAD_MS,
): EarlyCloseClockCheck {
  const requestedMs = parseMoment(closeAt);
  if (!Number.isFinite(requestedMs)) {
    return { ok: false, closeAtMs: NaN, closeAt: "", aheadByMs: 0, reason: "invalid-time" };
  }
  let latestBallotMs = -Infinity;
  for (let i = 0; i < ballots.length; i++) {
    const b = ballots[i]!;
    if (b.by.agent !== undefined) continue;
    const ms = parseMoment(b.at);
    if (Number.isFinite(ms) && ms > latestBallotMs) latestBallotMs = ms;
  }
  if (!Number.isFinite(latestBallotMs) || latestBallotMs <= requestedMs) {
    return { ok: true, closeAtMs: requestedMs, closeAt: formatMoment(requestedMs), aheadByMs: 0 };
  }
  const aheadByMs = latestBallotMs - requestedMs;
  if (aheadByMs > maxAheadMs) {
    return {
      ok: false,
      closeAtMs: requestedMs,
      closeAt: formatMoment(requestedMs),
      aheadByMs,
      reason: "clock-ahead",
    };
  }
  const stampedMs = latestBallotMs + 1;
  return { ok: true, closeAtMs: stampedMs, closeAt: formatMoment(stampedMs), aheadByMs };
}

export interface DagEvent {
  readonly id: string;
  readonly at: string;
  readonly parents?: readonly string[] | undefined;
}

export interface OrderedDag<T extends DagEvent> {
  readonly ordered: readonly T[];
  readonly byId: ReadonlyMap<string, T>;
  readonly times: ReadonlyMap<string, number>;
  readonly children: ReadonlyMap<string, readonly T[]>;
}

export function sameStringList(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const al = a?.length ?? 0;
  const bl = b?.length ?? 0;
  if (al !== bl) return false;
  for (let i = 0; i < al; i++) {
    if (a![i] !== b![i]) return false;
  }
  return true;
}

export function orderDag<T extends DagEvent>(events: readonly T[]): OrderedDag<T> {
  const byId = new Map<string, T>();
  const times = new Map<string, number>();
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    byId.set(ev.id, ev);
    times.set(ev.id, parseMoment(ev.at));
  }

  const children = new Map<string, T[]>();
  const inDegree = new Map<string, number>();
  for (const ev of byId.values()) {
    let deg = 0;
    const parents = ev.parents ?? [];
    for (let i = 0; i < parents.length; i++) {
      const pid = parents[i]!;
      if (!byId.has(pid) || pid === ev.id) continue;
      deg++;
      let list = children.get(pid);
      if (!list) {
        list = [];
        children.set(pid, list);
      }
      list.push(ev);
    }
    inDegree.set(ev.id, deg);
  }

  const byOrder = (a: T, b: T) => compareMoments(times.get(a.id) ?? NaN, times.get(b.id) ?? NaN, a.id, b.id);
  const ready: T[] = [];
  for (const ev of byId.values()) {
    if ((inDegree.get(ev.id) ?? 0) === 0) ready.push(ev);
  }
  const ordered: T[] = [];
  while (ready.length > 0) {
    ready.sort(byOrder);
    const cur = ready.shift()!;
    ordered.push(cur);
    const nextList = children.get(cur.id);
    if (nextList) {
      for (let i = 0; i < nextList.length; i++) {
        const ch = nextList[i]!;
        const left = (inDegree.get(ch.id) ?? 1) - 1;
        inDegree.set(ch.id, left);
        if (left === 0) ready.push(ch);
      }
    }
  }
  if (ordered.length < byId.size) {
    const seen = new Set(ordered);
    const rest = [...byId.values()].filter(ev => !seen.has(ev)).sort(byOrder);
    ordered.push(...rest);
  }

  return { ordered, byId, times, children };
}

export { DAY_MS };
