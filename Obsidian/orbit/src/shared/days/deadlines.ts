import type { Day } from "../day.ts";
import { dayAt, dayToIndex, formatMoment, indexToDay, isMoment, isTimeZone, localMoment } from "./time.ts";
import type { LocalTime, Moment } from "./time.ts";
import { CN_WORK_CALENDAR, addWorkingDays } from "./workdays.ts";
import type { WorkCalendar } from "./workdays.ts";

export interface DayDeadline {
  readonly id: string;
  readonly kind: "day";
  readonly due: Day;
  readonly warnDays?: readonly number[];
  readonly warnAt?: LocalTime;
  readonly timeZone?: string;
  readonly workingDays?: boolean;
}

export interface MomentDeadline {
  readonly id: string;
  readonly kind: "moment";
  readonly at: Moment;
  readonly warnBeforeMs?: readonly number[];
}

export type Deadline = DayDeadline | MomentDeadline;
export type DeadlinePhase = "warning" | "due" | "overdue";

export interface DeadlineNotice {
  readonly id: string;
  readonly key: string;
  readonly phase: DeadlinePhase;
  readonly triggerAt: Moment;
  readonly seen: boolean;
  readonly warnDays?: number;
  readonly warnBeforeMs?: number;
}

export interface EvaluateDeadlinesOptions {
  readonly now: Moment;
  readonly timeZone: string;
  readonly calendar?: WorkCalendar;
  readonly seen?: ReadonlySet<string>;
}

export interface DeadlineReport {
  readonly notices: readonly DeadlineNotice[];
  readonly unseen: readonly DeadlineNotice[];
  readonly nextCheckAt: Moment | null;
  readonly missingYears: readonly number[];
}

interface DayStageSpec {
  readonly key: string;
  readonly phase: DeadlinePhase;
  readonly dayIdx: number;
  readonly hour: number;
  readonly minute: number;
  readonly warnDays?: number;
}

const MAX_DAY_INDEX = 2_932_896;

function assertValidTime(time: LocalTime | undefined): LocalTime {
  if (time === undefined) return { hour: 0, minute: 0 };
  if (!Number.isSafeInteger(time.hour) || time.hour < 0 || time.hour > 23) {
    throw new RangeError("Invalid warnAt hour: " + String(time.hour));
  }
  if (!Number.isSafeInteger(time.minute) || time.minute < 0 || time.minute > 59) {
    throw new RangeError("Invalid warnAt minute: " + String(time.minute));
  }
  return { hour: time.hour, minute: time.minute };
}

function normalizeDescending(values: readonly number[] | undefined, min: number, message: string): readonly number[] {
  if (!values || values.length === 0) return [];
  const unique = new Set<number>();
  for (const v of values) {
    if (!Number.isSafeInteger(v) || v < min) throw new RangeError(message);
    unique.add(v);
  }
  return [...unique].sort((a, b) => b - a);
}

export function evaluateDeadlines(deadlines: readonly Deadline[], options: EvaluateDeadlinesOptions): DeadlineReport {
  if (!isMoment(options.now)) throw new RangeError("Invalid now moment");
  if (!isTimeZone(options.timeZone)) throw new RangeError("Invalid time zone: " + String(options.timeZone));

  const { now, timeZone: defaultTz, seen: seenSet } = options;
  const calendar = options.calendar ?? CN_WORK_CALENDAR;
  const todayByZone = new Map<string, number>();
  const momentCache = new Map<string, Moment>();
  const minFutureDayByZone = new Map<string, number>();
  const seenIds = new Set<string>();
  const missingSet = new Set<number>();
  const notices: DeadlineNotice[] = [];
  const unseen: DeadlineNotice[] = [];
  let nextCheckAt = Infinity;

  const getTodayIdx = (tz: string): number => {
    let idx = todayByZone.get(tz);
    if (idx === undefined) {
      idx = dayToIndex(dayAt(now, tz));
      todayByZone.set(tz, idx);
    }
    return idx;
  };

  const resolveMoment = (dayIdx: number, hour: number, minute: number, tz: string): Moment => {
    const key = tz + "|" + dayIdx + "|" + hour + "|" + minute;
    let cached = momentCache.get(key);
    if (cached === undefined) {
      cached = localMoment(indexToDay(dayIdx), hour, minute, tz);
      momentCache.set(key, cached);
    }
    return cached;
  };

  for (const item of deadlines) {
    if (typeof item.id !== "string" || item.id.length === 0) throw new RangeError("Deadline id must be a non-empty string");
    if (seenIds.has(item.id)) throw new RangeError("Duplicate deadline id: " + item.id);
    seenIds.add(item.id);

    if (item.kind === "moment") {
      if (!isMoment(item.at)) throw new RangeError("Invalid deadline moment for " + item.id);
      const warns = normalizeDescending(item.warnBeforeMs, 1, "warnBeforeMs must contain positive whole milliseconds");
      const stamp = formatMoment(item.at);
      let active: DeadlineNotice | null = null;

      if (now >= item.at) {
        const key = item.id + "|" + stamp + "|overdue";
        active = { id: item.id, key, phase: "overdue", triggerAt: item.at, seen: seenSet ? seenSet.has(key) : false };
      } else {
        if (item.at < nextCheckAt) nextCheckAt = item.at;
        for (const lead of warns) {
          const trig = item.at - lead;
          if (trig <= now) {
            const key = item.id + "|" + stamp + "|warn|" + lead + "ms";
            active = { id: item.id, key, phase: "warning", triggerAt: trig, seen: seenSet ? seenSet.has(key) : false, warnBeforeMs: lead };
          } else if (trig < nextCheckAt) {
            nextCheckAt = trig;
          }
        }
      }

      if (active) {
        notices.push(active);
        if (!active.seen) unseen.push(active);
      }
      continue;
    }

    const dueIdx = dayToIndex(item.due);
    const tz = item.timeZone ?? defaultTz;
    if (item.timeZone !== undefined && !isTimeZone(tz)) throw new RangeError("Invalid time zone on deadline " + item.id);
    const warnAt = assertValidTime(item.warnAt);
    const warns = normalizeDescending(item.warnDays, 0, "warnDays must contain non-negative whole numbers");
    const todayIdx = getTodayIdx(tz);
    const prefix = item.id + "|" + item.due;

    const stages: DayStageSpec[] = [];
    for (const w of warns) {
      let targetIdx: number;
      if (w === 0) {
        targetIdx = dueIdx;
      } else if (item.workingDays) {
        const res = addWorkingDays(item.due, -w, calendar);
        for (const yr of res.missingYears) missingSet.add(yr);
        targetIdx = dayToIndex(res.day);
      } else {
        targetIdx = dueIdx - w;
      }
      stages.push({
        key: w === 0 ? prefix + "|due" : prefix + "|warn|" + w + "d",
        phase: w === 0 ? "due" : "warning",
        dayIdx: targetIdx,
        hour: warnAt.hour,
        minute: warnAt.minute,
        warnDays: w,
      });
    }
    if (dueIdx < MAX_DAY_INDEX) {
      stages.push({ key: prefix + "|overdue", phase: "overdue", dayIdx: dueIdx + 1, hour: 0, minute: 0 });
    }
    if (stages.length === 0) continue;

    const firstStage = stages[0]!;
    if (firstStage.dayIdx >= todayIdx + 2) {
      const prevMin = minFutureDayByZone.get(tz);
      if (prevMin === undefined || firstStage.dayIdx <= prevMin + 1) {
        const trig = resolveMoment(firstStage.dayIdx, firstStage.hour, firstStage.minute, tz);
        if (trig > now && trig < nextCheckAt) nextCheckAt = trig;
        if (prevMin === undefined || firstStage.dayIdx < prevMin) minFutureDayByZone.set(tz, firstStage.dayIdx);
      }
      continue;
    }

    let activeStage: DayStageSpec | null = null;
    let activeTrigger = -Infinity;
    let nextTriggerForItem = Infinity;

    for (let j = 0; j < stages.length; j++) {
      const s = stages[j]!;
      let trig: Moment;
      if (s.dayIdx <= todayIdx - 2) {
        const nextSpec = stages[j + 1];
        if (nextSpec && nextSpec.dayIdx <= todayIdx - 2) continue;
        trig = resolveMoment(s.dayIdx, s.hour, s.minute, tz);
      } else if (s.dayIdx >= todayIdx + 2) {
        const prevMin = minFutureDayByZone.get(tz);
        if (prevMin !== undefined && s.dayIdx > prevMin + 1) break;
        trig = resolveMoment(s.dayIdx, s.hour, s.minute, tz);
        if (prevMin === undefined || s.dayIdx < prevMin) minFutureDayByZone.set(tz, s.dayIdx);
      } else {
        trig = resolveMoment(s.dayIdx, s.hour, s.minute, tz);
      }

      if (trig <= now) {
        if (trig >= activeTrigger) {
          activeStage = s;
          activeTrigger = trig;
        }
      } else if (trig < nextTriggerForItem) {
        nextTriggerForItem = trig;
      }
    }

    if (nextTriggerForItem < nextCheckAt) nextCheckAt = nextTriggerForItem;
    if (activeStage !== null) {
      const isSeen = seenSet ? seenSet.has(activeStage.key) : false;
      const notice: DeadlineNotice = {
        id: item.id,
        key: activeStage.key,
        phase: activeStage.phase,
        triggerAt: activeTrigger,
        seen: isSeen,
        ...(activeStage.warnDays !== undefined ? { warnDays: activeStage.warnDays } : {}),
      };
      notices.push(notice);
      if (!isSeen) unseen.push(notice);
    }
  }

  return {
    notices,
    unseen,
    nextCheckAt: Number.isFinite(nextCheckAt) ? nextCheckAt : null,
    missingYears: [...missingSet].sort((a, b) => a - b),
  };
}
