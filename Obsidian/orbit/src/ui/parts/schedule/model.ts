import { addDays, addMonths, daysBetween, isDay, localDay, weekday, type Day, type Weekday } from "../../../shared/day.ts";
import { giveWay } from "../../widths.ts";
import { fill, type Language, type Words } from "../../words.ts";
import {
  formatDay, formatMonthTitle, formatSpokenDay, inRange, monthStart, type DayMark,
} from "../date-field/calendar.ts";

export const MIN_DAY: Day = "2000-01-01";
export const MAX_DAY: Day = "2100-12-31";

export function todayDay(): Day {
  return localDay(Date.now());
}

export function parseIsoParts(day: Day): { readonly year: number; readonly month: number; readonly day: number } | null {
  if (!isDay(day)) return null;
  return { year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)), day: Number(day.slice(8)) };
}

export {
  addDays, addMonths, daysBetween, formatDay, formatMonthTitle, formatSpokenDay,
  inRange, isDay, monthStart,
  type Day, type DayMark, type Weekday,
};

export type ScheduleMode = "month" | "week" | "timeline";
export type TimelineScale = "day" | "week";
export type ScheduleItemKind = "task" | "decision" | "reminder" | "milestone" | "note";
export type ScheduleItemState =
  | "backlog" | "todo" | "in-progress" | "in-review" | "done" | "canceled"
  | "ready" | "waiting" | "overdue" | "failed" | "locked" | "running" | "synced";

export type ScheduleOwner = {
  readonly name: string;
  readonly kind?: "person" | "me" | "agent" | undefined;
  readonly behalf?: string | undefined;
  readonly model?: string | undefined;
};

export type ScheduleItem = {
  readonly id: string;
  readonly title: string;
  readonly kind?: ScheduleItemKind | undefined;
  readonly icon?: string | undefined;
  readonly under?: string | undefined;
  readonly number?: string | undefined;
  readonly day?: Day | null | undefined;
  readonly start?: Day | null | undefined;
  readonly due?: Day | null | undefined;
  readonly at?: Day | null | undefined;
  readonly time?: string | undefined;
  readonly state?: ScheduleItemState | undefined;
  readonly share?: number | undefined;
  readonly done?: boolean | undefined;
  readonly group?: string | undefined;
  readonly parent?: string | undefined;
  readonly dependsOn?: readonly string[] | undefined;
  readonly conflict?: Words | undefined;
  readonly owner?: ScheduleOwner | undefined;
  readonly recurring?: boolean | undefined;
  readonly locked?: Words | undefined;
  readonly meta?: Words | undefined;
};

export type ScheduleGroup = {
  readonly id: string;
  readonly name: Words;
};

export type ScheduleMoveKind = "move" | "resize-start" | "resize-end" | "schedule";

export type ScheduleMove = {
  readonly kind: ScheduleMoveKind;
  readonly to: Day;
  readonly start?: Day | undefined;
  readonly due?: Day | undefined;
  readonly at?: Day | undefined;
  readonly deltaDays: number;
};

export type ScheduleCanMove = true | Words;

export type ScheduleMoveOutcome =
  | boolean
  | Words
  | { readonly ok: true; readonly message?: Words | undefined; readonly undo?: (() => unknown) | undefined }
  | { readonly ok: false; readonly reason?: Words | undefined }
  | void;

export type ScheduleEntry = {
  readonly item: ScheduleItem;
  readonly start: Day | null;
  readonly end: Day | null;
  readonly span: boolean;
  readonly done: boolean;
  readonly overdue: boolean;
  readonly conflict: Words | null;
  readonly roleOnDay?: "single" | "start" | "middle" | "end" | undefined;
};

export type ScheduleIndex = {
  readonly byId: ReadonlyMap<string, ScheduleEntry>;
  readonly byDay: ReadonlyMap<Day, readonly ScheduleEntry[]>;
  readonly overdue: readonly ScheduleEntry[];
  readonly undated: readonly ScheduleEntry[];
  readonly dated: readonly ScheduleEntry[];
};

export type WeekSpanBar = {
  readonly entry: ScheduleEntry;
  readonly startCol: number;
  readonly endCol: number;
  readonly spanCols: number;
  readonly lane: number;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
};

export type WeekRowLayout = {
  readonly bars: readonly WeekSpanBar[];
  readonly laneCount: number;
  readonly visibleByCol: readonly number[];
  readonly hiddenByCol: readonly number[];
};

export type TimelineLeftBounds = {
  readonly widthPx: number;
  readonly minPx: number;
  readonly maxPx: number;
};

export type TimelineRow =
  | { readonly kind: "group"; readonly id: string; readonly name: Words; readonly count: number; readonly folded: boolean }
  | { readonly kind: "item"; readonly entry: ScheduleEntry; readonly depth: number; readonly hasChildren: boolean; readonly folded: boolean };

export type TimelineConnector = {
  readonly fromId: string;
  readonly toId: string;
  readonly fromRow: number;
  readonly toRow: number;
  readonly fromDay: Day;
  readonly toDay: Day;
  readonly conflict: boolean;
};

export type MoveRequest =
  | { readonly kind: "move" | "resize-start" | "resize-end"; readonly deltaDays: number }
  | { readonly kind: "schedule"; readonly targetDay: Day };

export type MovePlan =
  | { readonly change: ScheduleMove; readonly verdict: Words }
  | { readonly refused: Words };

const ZH_WD_SHORT = ["一", "二", "三", "四", "五", "六", "日"] as const;
const EN_WD_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const EN_MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

const RANGE_REFUSED: Words = ["日期超出 2000 至 2100 年范围", "Date is outside 2000–2100"];
const SAME_DAY_NOTE: Words = ["保持在同一天", "Stays on the same day"];
const NO_DATE_REFUSED: Words = ["该条目尚无日期", "This item has no date yet"];

export function weekdayOf(day: Day): Weekday {
  return weekday(day);
}

export function normalizeWeekStart(weekStart?: number): Weekday {
  if (weekStart && Number.isSafeInteger(weekStart) && weekStart >= 1 && weekStart <= 7) return weekStart as Weekday;
  return 1;
}

export function weekdayOrder(weekStart: Weekday = 1): readonly Weekday[] {
  const first = normalizeWeekStart(weekStart);
  return Array.from({ length: 7 }, (_, i) => (((first - 1 + i) % 7) + 1) as Weekday);
}

export function weekdayHeader(wd: Weekday, lang: Language): string {
  return lang === "zh" ? ZH_WD_SHORT[wd - 1]! : EN_WD_SHORT[wd - 1]!;
}

export function isWeekend(day: Day): boolean {
  const wd = weekdayOf(day);
  return wd === 6 || wd === 7;
}

export function clampDay(day: Day): Day {
  if (day < MIN_DAY) return MIN_DAY;
  if (day > MAX_DAY) return MAX_DAY;
  return day;
}

export function buildWeekDays(anchor: Day, weekStart: Weekday = 1): readonly Day[] {
  const first = normalizeWeekStart(weekStart);
  const offset = (weekdayOf(anchor) - first + 7) % 7;
  const start = addDays(anchor, -offset);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function buildMonthWeeks(anchor: Day, weekStart: Weekday = 1): readonly (readonly Day[])[] {
  const first = normalizeWeekStart(weekStart);
  const mStart = monthStart(anchor);
  const dim = daysBetween(mStart, addMonths(mStart, 1));
  const lead = (weekdayOf(mStart) - first + 7) % 7;
  const rows = Math.ceil((lead + dim) / 7);
  const gridStart = addDays(mStart, -lead);
  const weeks: Day[][] = [];
  for (let w = 0; w < rows; w += 1) {
    const row: Day[] = [];
    for (let i = 0; i < 7; i += 1) row.push(addDays(gridStart, w * 7 + i));
    weeks.push(row);
  }
  return weeks;
}

export function buildTimelineDays(anchor: Day, count: number, weekStart: Weekday = 1): readonly Day[] {
  const start = buildWeekDays(anchor, weekStart)[0]!;
  return Array.from({ length: count }, (_, i) => addDays(start, i));
}

export function stepAnchor(anchor: Day, mode: ScheduleMode, delta: number): Day {
  if (delta === 0) return clampDay(anchor);
  const next = mode === "month"
    ? addMonths(anchor, delta)
    : mode === "week"
      ? addDays(anchor, delta * 7)
      : addDays(anchor, delta * 14);
  return clampDay(next);
}

export function formatRangeTitle(mode: ScheduleMode, from: Day, to: Day, lang: Language): string {
  if (mode === "month") return formatMonthTitle(from, lang);
  const a = parseIsoParts(from)!, b = parseIsoParts(to)!;
  if (lang === "zh") {
    if (a.year !== b.year) return `${a.year}年${a.month}月${a.day}日 – ${b.year}年${b.month}月${b.day}日`;
    if (a.month !== b.month) return `${a.year}年${a.month}月${a.day}日 – ${b.month}月${b.day}日`;
    return `${a.year}年${a.month}月${a.day}日 – ${b.day}日`;
  }
  if (a.year !== b.year) return `${EN_MONTH_SHORT[a.month - 1]} ${a.day}, ${a.year} – ${EN_MONTH_SHORT[b.month - 1]} ${b.day}, ${b.year}`;
  if (a.month !== b.month) return `${EN_MONTH_SHORT[a.month - 1]} ${a.day} – ${EN_MONTH_SHORT[b.month - 1]} ${b.day}, ${b.year}`;
  return `${EN_MONTH_SHORT[a.month - 1]} ${a.day}–${b.day}, ${b.year}`;
}

export function formatShortDay(day: Day, lang: Language): string {
  const p = parseIsoParts(day)!;
  return lang === "zh" ? `${p.month}/${p.day}` : `${EN_MONTH_SHORT[p.month - 1]} ${p.day}`;
}

function validDay(value: string | null | undefined): Day | null {
  return value && isDay(value) ? value : null;
}

function entrySortRank(a: ScheduleEntry, b: ScheduleEntry): number {
  if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
  if (a.done !== b.done) return a.done ? 1 : -1;
  if (a.span !== b.span) return a.span ? -1 : 1;
  const ta = a.item.time ?? "", tb = b.item.time ?? "";
  if (ta !== tb) {
    if (!ta) return 1;
    if (!tb) return -1;
    return ta < tb ? -1 : 1;
  }
  const ea = a.end ?? "", eb = b.end ?? "";
  if (ea !== eb) return ea < eb ? -1 : 1;
  return a.item.title.localeCompare(b.item.title);
}

export function indexSchedule(
  items: readonly ScheduleItem[],
  today: Day,
  rangeStart: Day,
  rangeEnd: Day,
): ScheduleIndex {
  const byId = new Map<string, ScheduleEntry>();
  const rawList: { item: ScheduleItem; start: Day | null; end: Day | null; reversed: boolean; done: boolean }[] = [];

  for (const item of items) {
    const sDay = validDay(item.start);
    const dDay = validDay(item.due ?? item.day);
    const aDay = validDay(item.at);
    const done = item.done ?? (item.state === "done" || item.state === "canceled");
    let start: Day | null = null;
    let end: Day | null = null;
    let reversed = false;
    if (sDay && dDay) {
      if (sDay > dDay) {
        start = dDay;
        end = sDay;
        reversed = true;
      } else {
        start = sDay;
        end = dDay;
      }
    } else {
      const single = dDay ?? aDay ?? sDay;
      start = single;
      end = single;
    }
    rawList.push({ item, start, end, reversed, done });
  }

  const endById = new Map<string, { title: string; end: Day }>();
  for (const r of rawList) {
    if (r.end) endById.set(r.item.id, { title: r.item.title, end: r.end });
  }

  const overdue: ScheduleEntry[] = [];
  const undated: ScheduleEntry[] = [];
  const dated: ScheduleEntry[] = [];
  const byDayMut = new Map<Day, ScheduleEntry[]>();

  for (const r of rawList) {
    let conflict: Words | null = r.item.conflict ?? null;
    if (!conflict && r.reversed) {
      conflict = ["开始日期晚于截止日期", "Start date is after due date"];
    }
    if (!conflict && r.start && r.item.dependsOn?.length) {
      for (const depId of r.item.dependsOn) {
        const dep = endById.get(depId);
        if (dep && dep.end > r.start) {
          conflict = fill(
            ["前置“{title}”截止于 {day}，晚于当前排期", "Prerequisite “{title}” is due {day}, later than this schedule"],
            { title: dep.title, day: dep.end },
          );
          break;
        }
      }
    }
    const isOverdue = !r.done && r.end !== null && r.end < today;
    const span = Boolean(r.start && r.end && r.start !== r.end);
    const entry: ScheduleEntry = { item: r.item, start: r.start, end: r.end, span, done: r.done, overdue: isOverdue, conflict };
    byId.set(r.item.id, entry);

    if (!r.start || !r.end) {
      undated.push(entry);
      continue;
    }
    dated.push(entry);
    if (isOverdue) overdue.push(entry);

    if (r.end < rangeStart || r.start > rangeEnd) continue;
    const lo = r.start < rangeStart ? rangeStart : r.start;
    const hi = r.end > rangeEnd ? rangeEnd : r.end;
    const days = daysBetween(lo, hi);
    for (let i = 0; i <= days; i += 1) {
      const day = addDays(lo, i);
      const roleOnDay: ScheduleEntry["roleOnDay"] = !span
        ? "single"
        : day === r.start
          ? "start"
          : day === r.end
            ? "end"
            : "middle";
      let bucket = byDayMut.get(day);
      if (!bucket) byDayMut.set(day, bucket = []);
      bucket.push({ ...entry, roleOnDay });
    }
  }

  overdue.sort((a, b) => {
    if (a.end !== b.end) return (a.end ?? "") < (b.end ?? "") ? -1 : 1;
    return entrySortRank(a, b);
  });
  for (const list of byDayMut.values()) list.sort(entrySortRank);
  dated.sort(entrySortRank);

  return { byId, byDay: byDayMut, overdue, undated, dated };
}

export function layoutWeekSpans(
  week: readonly Day[],
  index: ScheduleIndex,
  maxLanes: number,
): WeekRowLayout {
  const cols = week.length;
  const visibleByCol = Array.from({ length: cols }, () => 0);
  const hiddenByCol = Array.from({ length: cols }, () => 0);
  if (cols === 0) return { bars: [], laneCount: 0, visibleByCol, hiddenByCol };
  const weekStart = week[0]!;
  const weekEnd = week[cols - 1]!;

  type Candidate = {
    readonly entry: ScheduleEntry;
    readonly startCol: number;
    readonly endCol: number;
    readonly spanCols: number;
    readonly continuesBefore: boolean;
    readonly continuesAfter: boolean;
  };
  const candidates: Candidate[] = [];
  for (const entry of index.dated) {
    if (!entry.span || !entry.start || !entry.end) continue;
    if (entry.end < weekStart || entry.start > weekEnd) continue;
    const lo = entry.start < weekStart ? weekStart : entry.start;
    const hi = entry.end > weekEnd ? weekEnd : entry.end;
    const startCol = Math.max(0, Math.min(cols - 1, daysBetween(weekStart, lo)));
    const endCol = Math.max(startCol, Math.min(cols - 1, daysBetween(weekStart, hi)));
    candidates.push({
      entry,
      startCol,
      endCol,
      spanCols: endCol - startCol + 1,
      continuesBefore: entry.start < weekStart,
      continuesAfter: entry.end > weekEnd,
    });
  }

  candidates.sort((a, b) => {
    if (a.startCol !== b.startCol) return a.startCol - b.startCol;
    if (a.spanCols !== b.spanCols) return b.spanCols - a.spanCols;
    if (a.entry.overdue !== b.entry.overdue) return a.entry.overdue ? -1 : 1;
    if (a.entry.done !== b.entry.done) return a.entry.done ? 1 : -1;
    const titleCmp = a.entry.item.title.localeCompare(b.entry.item.title);
    if (titleCmp !== 0) return titleCmp;
    return a.entry.item.id.localeCompare(b.entry.item.id);
  });

  const occupancy: boolean[][] = [];
  const bars: WeekSpanBar[] = [];
  for (const cand of candidates) {
    let lane = 0;
    while (lane < occupancy.length) {
      let free = true;
      for (let c = cand.startCol; c <= cand.endCol; c += 1) {
        if (occupancy[lane]![c]) { free = false; break; }
      }
      if (free) break;
      lane += 1;
    }
    if (lane === occupancy.length) occupancy.push(Array.from({ length: cols }, () => false));
    for (let c = cand.startCol; c <= cand.endCol; c += 1) occupancy[lane]![c] = true;

    if (lane < maxLanes) {
      bars.push({ ...cand, lane });
      for (let c = cand.startCol; c <= cand.endCol; c += 1) visibleByCol[c] = visibleByCol[c]! + 1;
    } else {
      for (let c = cand.startCol; c <= cand.endCol; c += 1) hiddenByCol[c] = hiddenByCol[c]! + 1;
    }
  }

  return {
    bars,
    laneCount: Math.min(occupancy.length, maxLanes),
    visibleByCol,
    hiddenByCol,
  };
}

export function moveVerb(change: ScheduleMove, lang: Language, today: Day): string {
  const label = formatDay(change.to, lang, { relative: false, base: today });
  if (change.kind === "resize-start") return lang === "zh" ? `开始改至 ${label}` : `Start on ${label}`;
  if (change.kind === "resize-end") return lang === "zh" ? `截止改至 ${label}` : `End on ${label}`;
  if (change.kind === "schedule") return lang === "zh" ? `排期到 ${label}` : `Schedule for ${label}`;
  if (change.start && change.due && change.start !== change.due) {
    const s = formatDay(change.start, lang, { relative: false, base: today });
    const e = formatDay(change.due, lang, { relative: false, base: today });
    return lang === "zh" ? `移至 ${s} – ${e}` : `Move to ${s} – ${e}`;
  }
  return lang === "zh" ? `移至 ${label}` : `Move to ${label}`;
}

export function planMove(
  item: ScheduleItem,
  request: MoveRequest,
  canMove?: (item: ScheduleItem, change: ScheduleMove) => ScheduleCanMove,
): MovePlan {
  if (item.locked) return { refused: item.locked };

  let change: ScheduleMove;
  if (request.kind === "schedule") {
    if (!isDay(request.targetDay) || !inRange(request.targetDay)) return { refused: RANGE_REFUSED };
    const useAt = item.kind === "reminder" || item.kind === "milestone";
    change = useAt
      ? { kind: "schedule", to: request.targetDay, at: request.targetDay, deltaDays: 0 }
      : { kind: "schedule", to: request.targetDay, due: request.targetDay, deltaDays: 0 };
  } else {
    const sDay = validDay(item.start);
    const dDay = validDay(item.due ?? item.day);
    const aDay = validDay(item.at);
    if (!sDay && !dDay && !aDay) return { refused: NO_DATE_REFUSED };
    const delta = request.deltaDays;

    if (request.kind === "move") {
      const nextStart = sDay ? addDays(sDay, delta) : undefined;
      const nextDue = dDay ? addDays(dDay, delta) : undefined;
      const nextAt = aDay ? addDays(aDay, delta) : undefined;
      for (const d of [nextStart, nextDue, nextAt]) {
        if (d && !inRange(d)) return { refused: RANGE_REFUSED };
      }
      const to = (nextDue ?? nextAt ?? nextStart)!;
      change = {
        kind: "move",
        to,
        ...(nextStart ? { start: nextStart } : {}),
        ...(nextDue ? { due: nextDue } : {}),
        ...(nextAt ? { at: nextAt } : {}),
        deltaDays: delta,
      };
    } else if (request.kind === "resize-start") {
      const baseStart = sDay ?? dDay ?? aDay!;
      const capEnd = dDay ?? aDay ?? baseStart;
      let nextStart = addDays(baseStart, delta);
      if (nextStart > capEnd) nextStart = capEnd;
      if (!inRange(nextStart)) return { refused: RANGE_REFUSED };
      change = {
        kind: "resize-start",
        to: nextStart,
        start: nextStart,
        due: capEnd,
        deltaDays: daysBetween(baseStart, nextStart),
      };
    } else {
      const baseEnd = dDay ?? aDay ?? sDay!;
      const floorStart = sDay ?? baseEnd;
      let nextEnd = addDays(baseEnd, delta);
      if (nextEnd < floorStart) nextEnd = floorStart;
      if (!inRange(nextEnd)) return { refused: RANGE_REFUSED };
      change = {
        kind: "resize-end",
        to: nextEnd,
        start: floorStart,
        due: nextEnd,
        deltaDays: daysBetween(baseEnd, nextEnd),
      };
    }
  }

  if (canMove) {
    const verdict = canMove(item, change);
    if (verdict !== true) return { refused: verdict };
  }
  const verdict: Words = request.kind !== "schedule" && change.deltaDays === 0
    ? SAME_DAY_NOTE
    : [`移至 ${change.to}`, `Move to ${change.to}`];
  return { change, verdict };
}

export function buildTimelineRows(
  indexed: ScheduleIndex,
  groups: readonly ScheduleGroup[] | undefined,
  folded: ReadonlySet<string>,
): readonly TimelineRow[] {
  const dated = indexed.dated;
  if (!dated.length) return [];

  const childrenOf = new Map<string, ScheduleEntry[]>();
  const datedIds = new Set(dated.map(e => e.item.id));
  const parentOf = new Map<string, string>();
  const roots: ScheduleEntry[] = [];

  for (const entry of dated) {
    const p = entry.item.parent;
    if (p && p !== entry.item.id && datedIds.has(p)) parentOf.set(entry.item.id, p);
  }
  const brokenCycles = new Set<string>();
  const walkState = new Map<string, 1 | 2>();
  for (const entry of dated) {
    if (walkState.has(entry.item.id)) continue;
    const trail: string[] = [];
    let cur: string | undefined = entry.item.id;
    while (cur && !walkState.has(cur)) {
      walkState.set(cur, 1);
      trail.push(cur);
      cur = parentOf.get(cur);
    }
    if (cur && walkState.get(cur) === 1) brokenCycles.add(cur);
    for (const id of trail) walkState.set(id, 2);
  }

  for (const entry of dated) {
    const p = parentOf.get(entry.item.id);
    if (p && !brokenCycles.has(entry.item.id)) {
      let kids = childrenOf.get(p);
      if (!kids) childrenOf.set(p, kids = []);
      kids.push(entry);
    } else {
      roots.push(entry);
    }
  }

  const rows: TimelineRow[] = [];
  const visited = new Set<string>();

  const pushTree = (entry: ScheduleEntry, depth: number) => {
    if (visited.has(entry.item.id)) return;
    visited.add(entry.item.id);
    const kids = childrenOf.get(entry.item.id) ?? [];
    const key = `item:${entry.item.id}`;
    const isFolded = folded.has(key);
    rows.push({ kind: "item", entry, depth, hasChildren: kids.length > 0, folded: isFolded });
    if (!isFolded) {
      for (const kid of kids) pushTree(kid, depth + 1);
    }
  };

  if (!groups || groups.length === 0) {
    for (const root of roots) pushTree(root, 0);
    return rows;
  }

  const byGroup = new Map<string, ScheduleEntry[]>();
  const groupIds = new Set(groups.map(g => g.id));
  for (const root of roots) {
    const gid = root.item.group && groupIds.has(root.item.group) ? root.item.group : "";
    let list = byGroup.get(gid);
    if (!list) byGroup.set(gid, list = []);
    list.push(root);
  }

  const orderedGroups: readonly ScheduleGroup[] = [
    ...groups,
    ...(byGroup.has("") ? [{ id: "", name: ["其他", "Other"] as Words }] : []),
  ];

  for (const group of orderedGroups) {
    const list = byGroup.get(group.id);
    if (!list?.length) continue;
    const key = `group:${group.id}`;
    const isFolded = folded.has(key);
    const total = countSubtree(list, childrenOf);
    rows.push({ kind: "group", id: group.id, name: group.name, count: total, folded: isFolded });
    if (!isFolded) {
      for (const root of list) pushTree(root, 0);
    }
  }
  return rows;
}

function countSubtree(entries: readonly ScheduleEntry[], childrenOf: ReadonlyMap<string, readonly ScheduleEntry[]>): number {
  const seen = new Set<string>();
  const stack = [...entries];
  while (stack.length) {
    const cur = stack.pop()!;
    if (seen.has(cur.item.id)) continue;
    seen.add(cur.item.id);
    for (const kid of childrenOf.get(cur.item.id) ?? []) stack.push(kid);
  }
  return seen.size;
}

export function resolveTimelineLeft(
  roomPx: number,
  emPx: number,
  preferredPx: number | null,
  dayCount: number,
): TimelineLeftBounds {
  const em = emPx > 0 && Number.isFinite(emPx) ? emPx : 16;
  const leftLeastEm = 10;
  const leftDefaultEm = 14;
  const leftMaxEm = 36;
  const axisLeastEm = 16;
  const splitterPx = 8;
  const minPx = Math.round(leftLeastEm * em);
  const innerPx = roomPx > 0 ? Math.max(0, roomPx - splitterPx) : 0;
  const maxPx = innerPx > 0
    ? Math.max(minPx, Math.min(Math.round(leftMaxEm * em), innerPx - Math.round(axisLeastEm * em)))
    : Math.round(leftMaxEm * em);
  if (preferredPx !== null && Number.isFinite(preferredPx)) {
    return {
      widthPx: Math.max(minPx, Math.min(maxPx, Math.round(preferredPx))),
      minPx,
      maxPx,
    };
  }
  const roomEm = innerPx > 0 ? innerPx / em : leftDefaultEm + axisLeastEm;
  const axisNeedEm = Math.max(axisLeastEm, (dayCount * (dayCount <= 14 ? 42 : 28)) / em);
  const shared = giveWay(
    [{ need: leftDefaultEm, least: leftLeastEm }, { need: axisNeedEm, least: axisLeastEm }],
    roomEm,
  );
  const autoPx = shared ? Math.round(shared[0]! * em) : minPx;
  return {
    widthPx: Math.max(minPx, Math.min(maxPx, autoPx)),
    minPx,
    maxPx,
  };
}

export function timelineConnectors(
  rows: readonly TimelineRow[],
  rangeStart: Day,
  dayCount: number,
): readonly TimelineConnector[] {
  const rowIndex = new Map<string, { row: number; entry: ScheduleEntry }>();
  rows.forEach((r, idx) => {
    if (r.kind === "item") rowIndex.set(r.entry.item.id, { row: idx, entry: r.entry });
  });
  const rangeEnd = addDays(rangeStart, dayCount - 1);
  const edges: TimelineConnector[] = [];
  for (const { row: toRow, entry } of rowIndex.values()) {
    if (!entry.start || !entry.item.dependsOn?.length) continue;
    for (const depId of entry.item.dependsOn) {
      const from = rowIndex.get(depId);
      if (!from || !from.entry.end) continue;
      if (from.entry.end < rangeStart && entry.start < rangeStart) continue;
      if (from.entry.end > rangeEnd && entry.start > rangeEnd) continue;
      edges.push({
        fromId: depId,
        toId: entry.item.id,
        fromRow: from.row,
        toRow,
        fromDay: from.entry.end,
        toDay: entry.start,
        conflict: from.entry.end > entry.start,
      });
    }
  }
  return edges;
}
