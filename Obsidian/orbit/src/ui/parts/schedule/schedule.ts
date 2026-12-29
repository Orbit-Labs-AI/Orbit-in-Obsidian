import { createElement, createRef } from "preact";
import { component, derived, state, type Child, type State } from "../../component.ts";
import { drag } from "../../drag.ts";
import { hint, isCut } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { claimKeys, composing, openLayer, type Layer } from "../../layers.ts";
import type { End } from "../../life.ts";
import { s } from "../../schema.ts";
import { asWritten, fill, inLanguage, type Language, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { dateSlip } from "../date-field/date-field.ts";
import { Disclosure } from "../disclosure/disclosure.ts";
import { FilterChip } from "../filter-chip/filter-chip.ts";
import { FootLine } from "../foot-line/foot-line.ts";
import { ItemLink } from "../item-link/item-link.ts";
import type { Line } from "../menu/lines.ts";
import { menu } from "../menu/menu.ts";
import { PersonMark } from "../person-mark/person-mark.ts";
import { Popover } from "../popover/popover.ts";
import { Segmented, type Option } from "../segmented/segmented.ts";
import { StateMark } from "../state-mark/state-mark.ts";
import { Time } from "../time/time.ts";
import { toast } from "../toast/toast.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import {
  addDays, buildMonthWeeks, buildTimelineDays, buildTimelineRows, buildWeekDays, clampDay,
  daysBetween, formatDay, formatRangeTitle, formatShortDay, formatSpokenDay, indexSchedule, inRange,
  isDay, isWeekend, layoutWeekSpans, monthStart, moveVerb, normalizeWeekStart, parseIsoParts, planMove, resolveTimelineLeft, stepAnchor, timelineConnectors,
  todayDay, weekdayHeader, weekdayOf, weekdayOrder,
  type Day, type DayMark, type MoveRequest, type ScheduleCanMove, type ScheduleEntry, type ScheduleGroup,
  type ScheduleItem, type ScheduleMode, type ScheduleMove, type ScheduleMoveOutcome, type TimelineRow,
  type TimelineScale, type Weekday, type WeekSpanBar,
} from "./model.ts";

export type {
  Day, DayMark, ScheduleCanMove, ScheduleEntry, ScheduleGroup, ScheduleItem, ScheduleMode,
  ScheduleMove, ScheduleMoveOutcome, TimelineScale, Weekday,
};

export type ScheduleFilter = {
  readonly id: string;
  readonly label: Words;
  readonly count?: number | undefined;
  readonly on: State<boolean>;
  readonly tone?: "ink" | "crit" | "warn" | "ai" | undefined;
};

type Kept = {
  readonly mode?: ScheduleMode;
  readonly scale?: TimelineScale;
  readonly left?: number;
  readonly folded?: readonly string[];
  readonly overdueOpen?: boolean;
};

type DragPreview = {
  readonly id: string;
  readonly kind: "move" | "resize-start" | "resize-end";
  readonly fromStart: Day | null;
  readonly fromEnd: Day | null;
  readonly targetDay: Day | null;
  readonly change: ScheduleMove | null;
  readonly refused: Words | null;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly keyboard: boolean;
};

const NARROW_PX = 520;
const MONTH_CAP = 3;
const WEEK_CAP = 12;
const LEFT_MIN = 160;
const LEFT_MAX = 640;
const DAY_COL_PX = 42;
const WEEK_COL_PX = 28;
const TIMELINE_ROW_PX = 36;
const TIMELINE_TOUCH_ROW_PX = 48;
const TIMELINE_HEAD_PX = 40;
const SWIPE_PX = 52;
const HOLD_MENU_MS = 450;
const HOLD_SLOP_PX = 8;

const DEFAULT_MODES: readonly ScheduleMode[] = ["month", "week", "timeline"];

const WORDS = {
  prev: ["上一周期", "Previous period"],
  next: ["下一周期", "Next period"],
  today: ["今天", "Today"],
  modeLabel: ["排期视图", "Schedule view"],
  month: ["按月", "Month"],
  week: ["按周", "Week"],
  timeline: ["时间轴", "Timeline"],
  scaleLabel: ["时间轴跨度", "Timeline span"],
  scaleDay: ["14 天", "14 days"],
  scaleWeek: ["28 天", "28 days"],
  overdueTitle: ["已逾期", "Overdue"],
  overdueCount: ["{count} 项已逾期", "{count} overdue"],
  undatedTitle: ["没有日期", "No date"],
  countItems: ["{count} 项", "{count} items"],
  moreItems: ["+{count} 项", "+{count} more"],
  dayItemsTitle: ["{day}（{count} 项）", "{day} ({count})"],
  addOnDay: ["在 {day} 新建", "Add on {day}"],
  emptyRange: ["当前时间段没有日程，点击任意一天即可新建。", "No items in this range — click any day to add."],
  emptyDay: ["这一天还没有日程。", "No items on this day."],
  openItem: ["打开", "Open"],
  reschedule: ["改期…", "Reschedule…"],
  schedule: ["排期…", "Schedule…"],
  itemActions: ["更多操作", "More actions"],
  holiday: ["休", "Off"],
  workday: ["班", "Work"],
  holidaySpoken: ["节假日", "Holiday"],
  workdaySpoken: ["调休上班", "Adjusted workday"],
  lift: ["拿起“{title}”。方向键选择日期，回车放下，Esc 取消。", "Picked up “{title}”. Use arrows to choose a day, Enter to drop, Escape to cancel."],
  canceled: ["已取消移动", "Move canceled"],
  changedOutside: ["内容已变更，没有移动", "Changed outside; not moved"],
  resizeLeft: ["调整左侧列宽", "Resize hierarchy column"],
  resizeStart: ["拖动调整开始日期", "Drag to change start date"],
  resizeEnd: ["拖动调整截止日期", "Drag to change due date"],
  fold: ["折叠或展开", "Collapse or expand"],
  continuesBefore: ["延续自更早日期", "Continues from earlier"],
  continuesAfter: ["延续至更晚日期", "Continues later"],
} as const satisfies Record<string, Words>;

function isWordsPair(value: unknown): value is Words {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && typeof value[1] === "string";
}

function readKept(raw: unknown): Kept {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  const mode = obj.mode === "month" || obj.mode === "week" || obj.mode === "timeline" ? obj.mode : undefined;
  const scale = obj.scale === "day" || obj.scale === "week" ? obj.scale : undefined;
  const left = typeof obj.left === "number" && Number.isFinite(obj.left) ? Math.max(LEFT_MIN, Math.min(LEFT_MAX, Math.round(obj.left))) : undefined;
  const folded = Array.isArray(obj.folded) && obj.folded.every(x => typeof x === "string") ? obj.folded as string[] : undefined;
  const overdueOpen = typeof obj.overdueOpen === "boolean" ? obj.overdueOpen : undefined;
  return { ...(mode ? { mode } : {}), ...(scale ? { scale } : {}), ...(left ? { left } : {}), ...(folded ? { folded } : {}), ...(overdueOpen !== undefined ? { overdueOpen } : {}) };
}

function itemLinkKind(kind: ScheduleItem["kind"]): "task" | "decision" | "note" | "message" {
  if (kind === "decision") return "decision";
  if (kind === "note") return "note";
  if (kind === "reminder") return "message";
  return "task";
}

function formatItemSpan(entry: ScheduleEntry, lang: Language, today: Day): string {
  if (!entry.start || !entry.end) return "";
  if (entry.start === entry.end) {
    const d = formatDay(entry.end, lang, { relative: false, base: today });
    return entry.item.time ? `${d} ${entry.item.time}` : d;
  }
  const s = formatDay(entry.start, lang, { relative: false, base: today });
  const e = formatDay(entry.end, lang, { relative: false, base: today });
  return `${s} – ${e}`;
}

function entrySign(entry: ScheduleEntry): Child {
  if (entry.overdue) return createElement(StateMark, { state: "overdue", words: "none" });
  if (entry.item.icon) return createElement(Icon, { name: entry.item.icon });
  if (entry.item.state) return createElement(StateMark, { state: entry.item.state, share: entry.item.share, words: "none" });
  if (entry.item.kind === "reminder") return createElement(Icon, { name: "bell" });
  if (entry.item.kind === "milestone") return createElement(Icon, { name: "target" });
  if (entry.item.kind === "decision") return createElement(Icon, { name: "check-check" });
  if (entry.item.kind === "note") return createElement(Icon, { name: "file-text" });
  return createElement(StateMark, { state: entry.done ? "done" : "todo", words: "none" });
}

export const Schedule = component({
  id: "schedule",
  name: ["日程排期", "Schedule"],
  purpose: ["按月、周或时间轴查看与调整排期，支持中国节假日、逾期置顶、无日期折叠与键盘拖拽改期。", "Month, week, and timeline schedule with holiday/workday marks, overdue-first ordering, collapsible undated items, and keyboard/pointer rescheduling."],
  props: {
    label: s.words(),
    place: s.text(),
    items: s.own<readonly ScheduleItem[]>(),
    groups: s.optional(s.own<readonly ScheduleGroup[]>()),
    today: s.optional(s.text()),
    modes: s.preset(s.own<readonly ScheduleMode[]>(), DEFAULT_MODES),
    mode: s.optional(s.bound(s.choice("month", "week", "timeline"))),
    initialMode: s.preset(s.choice("month", "week", "timeline"), "month"),
    anchor: s.optional(s.bound(s.text())),
    weekStart: s.preset(s.number({ min: 1, max: 7 }), 1),
    mark: s.optional(s.own<(day: Day) => DayMark | undefined>()),
    solo: s.preset(s.flag(), false),
    filters: s.optional(s.own<readonly ScheduleFilter[]>()),
    empty: s.optional(s.own<Words | Child>()),
    canMove: s.optional(s.own<(item: ScheduleItem, change: ScheduleMove) => ScheduleCanMove>()),
    onMove: s.optional(s.act<[item: ScheduleItem, change: ScheduleMove, event: Event]>()),
    onOpen: s.optional(s.act<[item: ScheduleItem, event: Event, beside: boolean]>()),
    onAdd: s.optional(s.act<[day: Day, event: Event]>()),
    onRange: s.optional(s.act<[from: Day, to: Day]>()),
    actions: s.optional(s.own<(item: ScheduleItem) => readonly Line[]>()),
    foot: s.optional(s.slot()),
  },
  words: WORDS,
  role: "region",
  keys: [
    { press: "ArrowRight", does: ["移到下一天", "Moves to the next day"] },
    { press: "ArrowLeft", does: ["移到上一天", "Moves to the previous day"] },
    { press: "ArrowDown", does: ["移到下一周或下一行", "Moves to the next week or row"] },
    { press: "ArrowUp", does: ["移到上一周或上一行", "Moves to the previous week or row"] },
    { press: "t", does: ["跳回今天", "Jumps to Today"] },
    { press: "PageUp", does: ["上一周期", "Previous period"] },
    { press: "PageDown", does: ["下一周期", "Next period"] },
    { press: "Enter", does: ["打开日程或在空白日新建", "Opens the focused item or adds on an empty day"] },
    { press: "Alt+ArrowRight", does: ["延后一天", "Shifts the focused item one day later"] },
    { press: "Alt+ArrowLeft", does: ["提前一天", "Shifts the focused item one day earlier"] },
    { press: " ", does: ["拿起或放下以键盘改期", "Picks up or drops an item by keyboard"] },
  ],
  states: {
    month: ["月视图：节假日、逾期置顶、跨月与 +N 项浮卡", "Month grid with holidays, overdue first, spans, and +N more popover"],
    week: ["周视图：七日详情与时间", "Week grid with daily detail and times"],
    timeline: ["时间轴：可调左栏、时长条、手柄与前置连线", "Timeline with resizable hierarchy, duration bars, handles, and prerequisite connectors"],
    conflict: ["逾期与前置日期冲突", "Overdue and prerequisite date conflict cues"],
    narrow: ["窄屏 360px：顶部七日条与按日列表", "Narrow 360 px compact 7-day strip and day agenda list"],
    locked: ["无权移动与只读状态", "Locked items with visible refusal reasons"],
    empty: ["空时间段：网格仍可点击新建", "Empty range keeping the calendar grid interactive"],
  },
}, ui => {
  const init = ui.props.peek();
  const keepKey = `schedule:${init.place}`;
  const kept = readKept(ui.host.keep.read(keepKey));
  const initialToday = init.today && isDay(init.today) ? init.today : todayDay();
  const allowedModes = (list: readonly ScheduleMode[]) => (list.length ? list : DEFAULT_MODES);
  const pickInitialMode = (): ScheduleMode => {
    const list = allowedModes(init.modes);
    if (kept.mode && list.includes(kept.mode)) return kept.mode;
    if (list.includes(init.initialMode)) return init.initialMode;
    return list[0]!;
  };

  const ownMode = state<ScheduleMode>(pickInitialMode());
  const modeDisplay = state<string>(ownMode.peek());
  const ownAnchor = state<Day>(initialToday);
  const scale = state<string>(kept.scale ?? "day");
  const activeScale = derived<TimelineScale>(() => scale.value === "week" ? "week" : "day");
  const customLeft = state<number | null>(kept.left ?? null);
  const folded = state<ReadonlySet<string>>(new Set(kept.folded ?? []));
  const overdueOpen = state<boolean>(kept.overdueOpen ?? false);
  const width = state(0);
  const emPx = state(16);
  const dragging = state<DragPreview | null>(null);
  const said = state<string>("");

  const rootRef = createRef<HTMLElement>();
  const bodyRef = createRef<HTMLElement>();
  const axisRef = createRef<HTMLElement>();
  const splitterRef = createRef<HTMLElement>();

  let stopKeyboardLift: (() => void) | null = null;
  let stopPointerDrag: (() => void) | null = null;
  let dragEndedExternally = false;
  let lastRangeKey = "";
  let watched = false;
  let dayPopover: Layer | null = null;
  let dayPopoverAnchor: Element | null = null;

  const saveKept = () => {
    const p = ui.props.peek();
    const curMode = p.mode ? p.mode.peek() : ownMode.peek();
    ui.host.keep.write(keepKey, {
      mode: curMode,
      scale: activeScale.peek(),
      ...(customLeft.peek() !== null ? { left: customLeft.peek() } : {}),
      folded: [...folded.peek()].slice(-200),
      overdueOpen: overdueOpen.peek(),
    });
  };

  let savedOverdueOpen = overdueOpen.peek();
  ui.life.effect(() => {
    const cur = overdueOpen.value;
    if (cur !== savedOverdueOpen) {
      savedOverdueOpen = cur;
      saveKept();
    }
  });

  const activeMode = derived<ScheduleMode>(() => {
    const p = ui.props.value;
    const list = allowedModes(p.modes);
    const chosen = p.mode ? p.mode.value : ownMode.value;
    return list.includes(chosen) ? chosen : list[0]!;
  });

  ui.life.effect(() => {
    const cur = activeMode.value;
    if (modeDisplay.peek() !== cur) modeDisplay.value = cur;
  });

  const resolvedToday = derived<Day>(() => {
    const t = ui.props.value.today;
    return t && isDay(t) ? t : todayDay();
  });

  const activeAnchor = derived<Day>(() => {
    const p = ui.props.value;
    const raw = p.anchor ? p.anchor.value : ownAnchor.value;
    return isDay(raw) ? clampDay(raw) : resolvedToday.value;
  });

  const setAnchor = (day: Day) => {
    const next = clampDay(day);
    const p = ui.props.peek();
    if (p.anchor) p.anchor.value = next;
    else ownAnchor.value = next;
  };

  const setMode = (next: ScheduleMode) => {
    const p = ui.props.peek();
    if (p.mode) p.mode.value = next;
    else ownMode.value = next;
    saveKept();
  };

  const narrow = derived(() => width.value > 0 && width.value < NARROW_PX);

  const visibleRange = derived(() => {
    const m = activeMode.value;
    const a = activeAnchor.value;
    const ws = normalizeWeekStart(ui.props.value.weekStart);
    if (narrow.value || m === "week") {
      const days = buildWeekDays(a, ws);
      return { from: days[0]!, to: days[6]!, days, weeks: [days] as readonly (readonly Day[])[] };
    }
    if (m === "month") {
      const weeks = buildMonthWeeks(a, ws);
      const flat = weeks.flat();
      return { from: flat[0]!, to: flat.at(-1)!, days: flat, weeks };
    }
    const count = activeScale.value === "day" ? 14 : 28;
    const days = buildTimelineDays(a, count, ws);
    return { from: days[0]!, to: days.at(-1)!, days, weeks: [days] as readonly (readonly Day[])[] };
  });

  const indexed = derived(() => {
    const { items } = ui.props.value;
    const { from, to } = visibleRange.value;
    return indexSchedule(items, resolvedToday.value, from, to);
  });

  const timelineLeft = derived(() => {
    const count = activeScale.value === "day" ? 14 : 28;
    return resolveTimelineLeft(width.value, emPx.value, customLeft.value, count);
  });

  const timelineColPx = derived<number>(() => {
    const count = activeScale.value === "day" ? 14 : 28;
    const minPx = activeScale.value === "day" ? DAY_COL_PX : WEEK_COL_PX;
    const avail = Math.max(0, width.value - timelineLeft.value.widthPx - 8);
    return avail > 0 ? Math.max(minPx, Math.floor(avail / count)) : minPx;
  });

  const timelineRows = derived<readonly TimelineRow[]>(() => {
    if (activeMode.value !== "timeline" || narrow.value) return [];
    return buildTimelineRows(indexed.value, ui.props.value.groups, folded.value);
  });

  ui.life.effect(() => {
    const { from, to } = visibleRange.value;
    const key = `${from}..${to}`;
    if (key === lastRangeKey) return;
    lastRangeKey = key;
    ui.props.peek().onRange?.(from, to);
  });

  ui.life.effect(() => {
    const active = dragging.value;
    if (!active) return;
    const current = indexed.value.byId.get(active.id);
    if (
      !current ||
      current.item.locked ||
      current.start !== active.fromStart ||
      current.end !== active.fromEnd
    ) {
      dragEndedExternally = true;
      stopKeyboardLift?.();
      stopPointerDrag?.();
      dragging.value = null;
      said.value = ui.say("changedOutside");
      dragEndedExternally = false;
    }
  });

  const runMove = (item: ScheduleItem, change: ScheduleMove, event: Event) => {
    const p = ui.props.peek();
    const cur = indexed.peek().byId.get(item.id);
    if (!cur || !p.onMove) return;
    if (cur.item.locked) {
      said.value = ui.say(cur.item.locked);
      return;
    }
    if (p.canMove) {
      const check = p.canMove(cur.item, change);
      if (check !== true) {
        said.value = ui.say(check);
        return;
      }
    }
    const lang = ui.host.language.peek();
    said.value = moveVerb(change, lang, resolvedToday.peek());
    void Promise.resolve(p.onMove(cur.item, change, event)).then(
      (outcome: unknown) => {
        if (ui.life.ended) return;
        const result = outcome as ScheduleMoveOutcome;
        if (isWordsPair(result)) {
          said.value = ui.say(result);
        } else if (result && typeof result === "object") {
          if (result.ok) {
            if (result.message || result.undo) {
              toast(ui.ground, {
                key: `schedule:${cur.item.id}`,
                text: result.message ?? [moveVerb(change, "zh", resolvedToday.peek()), moveVerb(change, "en", resolvedToday.peek())],
                ...(result.undo ? { action: { label: ["撤销", "Undo"], onPress: () => result.undo!() } } : {}),
              });
            }
          } else if (result.reason) {
            said.value = ui.say(result.reason);
          }
        }
      },
      (error: unknown) => {
        ui.ground.report(error);
      },
    );
  };

  const shiftItemByKeys = (entry: ScheduleEntry, kind: "move" | "resize-end", deltaDays: number, event: KeyboardEvent) => {
    const p = ui.props.peek();
    if (!p.onMove) return;
    const plan = planMove(entry.item, { kind, deltaDays }, p.canMove);
    if ("refused" in plan) {
      said.value = ui.say(plan.refused);
      return;
    }
    runMove(entry.item, plan.change, event);
  };

  const openRescheduleSlip = (entry: ScheduleEntry, anchorEl: Element) => {
    const safeAnchor = anchorEl.isConnected && !anchorEl.closest(".orbit-layer") ? anchorEl : (dayPopoverAnchor ?? rootRef.current ?? anchorEl);
    const p = ui.props.peek();
    if (!p.onMove) return;
    if (entry.item.locked) {
      said.value = ui.say(entry.item.locked);
      return;
    }
    const baseToday = resolvedToday.peek();
    const curVal = entry.end ?? entry.start ?? "";
    const lang = ui.host.language.peek();
    const cues = (entry.item.dependsOn ?? [])
      .map(id => indexed.peek().byId.get(id))
      .filter((e): e is ScheduleEntry => Boolean(e?.end))
      .map(e => ({ day: e.end!, label: asWritten(e.item.title), kind: "prerequisite" as const }));

    openLayer(ui.ground, ui.life, {
      kind: "popover",
      anchor: safeAnchor,
      draw: layer => dateSlip({
        label: entry.start ? ui.words("reschedule") : ui.words("schedule"),
        value: curVal,
        today: baseToday,
        clearable: false,
        chineseHolidays: false,
        mark: p.mark,
        weekStart: normalizeWeekStart(p.weekStart),
        cues,
        onCommit: (day, commitEvent) => {
          if (!day || !isDay(day)) return;
          const live = indexed.peek().byId.get(entry.item.id);
          if (!live) return;
          const req: MoveRequest = live.end
            ? { kind: "move", deltaDays: daysBetween(live.end, day) }
            : { kind: "schedule", targetDay: day };
          const plan = planMove(live.item, req, ui.props.peek().canMove);
          if ("refused" in plan) {
            said.value = ui.say(plan.refused);
            return;
          }
          const ev = commitEvent ?? new (ui.ground.win.peek().Event)("click");
          if (dayPopover?.open) dayPopover.close("done");
          said.value = moveVerb(plan.change, lang, baseToday);
          runMove(live.item, plan.change, ev);
        },
        onClose: reason => layer.close(reason ?? "closed"),
      }),
    });
  };

  const itemMenuLines = (entry: ScheduleEntry, anchorEl: Element): readonly Line[] => {
    const p = ui.props.peek();
    const lines: Line[] = [];
    if (p.onOpen) {
      lines.push({
        id: "open",
        section: "open",
        icon: "external-link",
        label: ui.words("openItem"),
        onPress: from => {
          if (dayPopover?.open) dayPopover.close("done");
          ui.props.peek().onOpen?.(entry.item, from.event, false);
        },
      });
    }
    if (p.onMove) {
      lines.push({
        id: "reschedule",
        section: "change",
        icon: "calendar",
        label: entry.start ? ui.words("reschedule") : ui.words("schedule"),
        blocked: entry.item.locked,
        onPress: () => openRescheduleSlip(entry, anchorEl),
      });
    }
    const extra = p.actions?.(entry.item) ?? [];
    return [...lines, ...extra];
  };

  const openItemMenu = (entry: ScheduleEntry, anchorEl: Element, event: Event, spot?: { readonly x: number; readonly y: number }) => {
    const lines = itemMenuLines(entry, anchorEl);
    if (!lines.length) return;
    menu(lines, { label: asWritten(entry.item.title) })({ at: anchorEl, ground: ui.ground, life: ui.life, event, spot });
  };

  const startKeyboardLift = (entry: ScheduleEntry, originEl: HTMLElement) => {
    const p = ui.props.peek();
    if (!p.onMove || stopKeyboardLift || !entry.end) return;
    if (entry.item.locked) {
      said.value = ui.say(entry.item.locked);
      return;
    }
    const one = ui.life.child();
    stopKeyboardLift = () => one.end();
    one.own(() => {
      stopKeyboardLift = null;
      dragging.value = null;
    });
    const box = rootRef.current?.getBoundingClientRect();
    const rect = originEl.getBoundingClientRect();
    let delta = 0;
    const baseToday = resolvedToday.peek();
    const updatePreview = () => {
      const live = indexed.peek().byId.get(entry.item.id);
      if (!live || !live.end) { one.end(); return; }
      const plan = planMove(live.item, { kind: "move", deltaDays: delta }, ui.props.peek().canMove);
      const lang = ui.host.language.peek();
      const targetDay = "change" in plan ? plan.change.to : addDays(live.end, delta);
      const text = "refused" in plan ? inLanguage(plan.refused, lang) : moveVerb(plan.change, lang, baseToday);
      const cell = rootRef.current?.querySelector<HTMLElement>(`[data-day="${targetDay}"]`)?.getBoundingClientRect();
      dragging.value = {
        id: live.item.id,
        kind: "move",
        fromStart: live.start,
        fromEnd: live.end,
        targetDay,
        change: "change" in plan ? plan.change : null,
        refused: "refused" in plan ? plan.refused : null,
        text,
        x: (cell ? cell.left : rect.left) - (box?.left ?? 0) + 8,
        y: (cell ? cell.top : rect.top) - (box?.top ?? 0) + 8,
        keyboard: true,
      };
      said.value = text;
    };
    dragging.value = {
      id: entry.item.id,
      kind: "move",
      fromStart: entry.start,
      fromEnd: entry.end,
      targetDay: entry.end,
      change: null,
      refused: null,
      text: inLanguage(fill(WORDS.lift, { title: entry.item.title }), ui.host.language.peek()),
      x: rect.left - (box?.left ?? 0) + 8,
      y: rect.top - (box?.top ?? 0) + 8,
      keyboard: true,
    };
    said.value = dragging.peek()!.text;
    one.on(ui.ground.win.peek(), "pointerdown", () => one.end(), { capture: true });
    claimKeys(ui.ground, one, event => {
      if (composing(event)) return true;
      if (event.key === "ArrowLeft") { delta -= 1; updatePreview(); return true; }
      if (event.key === "ArrowRight") { delta += 1; updatePreview(); return true; }
      if (event.key === "ArrowUp") { delta -= 7; updatePreview(); return true; }
      if (event.key === "ArrowDown") { delta += 7; updatePreview(); return true; }
      if (event.key === "Escape" || event.key === "Tab") {
        one.end();
        said.value = ui.say("canceled");
        return true;
      }
      if (event.key === "Enter" || event.key === " ") {
        const snap = dragging.peek();
        one.end();
        if (snap?.change && snap.change.deltaDays !== 0) {
          const live = indexed.peek().byId.get(snap.id);
          if (live) runMove(live.item, snap.change, event);
        } else if (snap?.refused) {
          said.value = ui.say(snap.refused);
        } else {
          said.value = ui.say("canceled");
        }
        return true;
      }
      return true;
    });
  };

  const openDayPopover = (day: Day, anchorEl: HTMLElement) => {
    const lang = ui.host.language.peek();
    const list = indexed.peek().byDay.get(day) ?? [];
    const title = fill(WORDS.dayItemsTitle, { day: formatDay(day, lang, { relative: false, base: resolvedToday.peek() }), count: list.length });
    dayPopoverAnchor = anchorEl;
    const opened = openLayer(ui.ground, ui.life, {
      kind: "popover",
      anchor: anchorEl,
      onClose: () => { if (dayPopover === opened) { dayPopover = null; dayPopoverAnchor = null; } },
      draw: layer => createElement(Popover, { title, layer }, (() => {
        const curList = indexed.value.byDay.get(day) ?? [];
        const p = ui.props.value;
        const curLang = ui.host.language.value;
        const today = resolvedToday.value;
        return createElement("div", ui.at("day-pop"),
          curList.length === 0
            ? createElement("p", ui.at("empty-line"), ui.say("emptyDay"))
            : createElement("ul", ui.at("agenda-list"),
              curList.map(entry => renderAgendaRow(entry, curLang, today, p.solo, true))),
          p.onAdd && createElement("div", ui.at("day-pop-foot"),
            createElement(Button, {
              label: fill(WORDS.addOnDay, { day: formatShortDay(day, curLang) }),
              icon: "plus",
              onPress: from => {
                layer.close("done");
                ui.props.peek().onAdd?.(day, from.event);
              },
            })));
      })()),
    });
    if (opened) dayPopover = opened;
  };

  const focusDayCell = (day: Day) => {
    const clamped = clampDay(day);
    setAnchor(clamped);
    ui.life.frame(() => {
      rootRef.current?.querySelector<HTMLElement>(`[data-day-focus="${clamped}"]`)?.focus();
    });
  };

  const stepPeriod = (delta: number) => {
    const m = narrow.peek() ? "week" : activeMode.peek();
    setAnchor(stepAnchor(activeAnchor.peek(), m, delta));
  };

  const toggleFold = (key: string) => {
    const next = new Set(folded.peek());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    folded.value = next;
    saveKept();
  };

  const onGridKey = (event: KeyboardEvent) => {
    if (composing(event)) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.matches("input, textarea, select, [contenteditable]")) return;

    const itemEl = target.closest<HTMLElement>("[data-schedule-item]");
    const itemId = itemEl?.dataset.scheduleItem;
    const entry = itemId ? indexed.peek().byId.get(itemId) : undefined;

    if (entry) {
      if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault();
        const delta = event.key === "ArrowRight" ? 1 : -1;
        const kind = event.shiftKey && activeMode.peek() === "timeline" ? "resize-end" : "move";
        shiftItemByKeys(entry, kind, delta, event);
        return;
      }
      if (event.key === " " && !event.altKey && !event.ctrlKey && !event.metaKey) {
        if (ui.props.peek().onMove && entry.end) {
          event.preventDefault();
          startKeyboardLift(entry, itemEl!);
          return;
        }
      }
      if ((event.key === "F10" && event.shiftKey) || event.key === "m") {
        event.preventDefault();
        openItemMenu(entry, itemEl!, event);
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        ui.props.peek().onOpen?.(entry.item, event, event.metaKey || event.ctrlKey);
        return;
      }
    }

    if (event.key === "t" && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      focusDayCell(resolvedToday.peek());
      return;
    }
    if (event.key === "PageUp") {
      event.preventDefault();
      stepPeriod(event.shiftKey ? -12 : -1);
      return;
    }
    if (event.key === "PageDown") {
      event.preventDefault();
      stepPeriod(event.shiftKey ? 12 : 1);
      return;
    }

    const cellEl = target.closest<HTMLElement>("[data-day]");
    const curDay = cellEl?.dataset.day ?? itemEl?.dataset.spanDay;
    if (!curDay || !isDay(curDay)) return;
    const ws = normalizeWeekStart(ui.props.peek().weekStart);
    const offset = (weekdayOf(curDay) - ws + 7) % 7;

    let next: Day | null = null;
    if (event.key === "ArrowLeft") next = addDays(curDay, -1);
    else if (event.key === "ArrowRight") next = addDays(curDay, 1);
    else if (event.key === "ArrowUp") next = addDays(curDay, -7);
    else if (event.key === "ArrowDown") next = addDays(curDay, 7);
    else if (event.key === "Home") next = addDays(curDay, -offset);
    else if (event.key === "End") next = addDays(curDay, 6 - offset);
    else if (event.key === "Enter" && !itemEl) {
      event.preventDefault();
      ui.props.peek().onAdd?.(curDay, event);
      return;
    }
    if (next && inRange(next)) {
      event.preventDefault();
      focusDayCell(next);
    }
  };

  const fitRenderedLabels = () => {
    const rootEl = rootRef.current;
    if (!rootEl) return;
    const fs = Number.parseFloat(ui.ground.win.peek().getComputedStyle(rootEl).fontSize);
    if (Number.isFinite(fs) && fs > 0 && Math.abs(fs - emPx.peek()) > 0.25) emPx.value = fs;
    for (const bar of rootEl.querySelectorAll<HTMLElement>(".orbit-schedule-span-bar[data-detailed]")) {
      const meta = bar.querySelector<HTMLElement>("[data-span-meta]");
      const title = bar.querySelector<HTMLElement>(".orbit-schedule-span-title");
      if (!meta || !title) continue;
      meta.hidden = false;
      if (title.scrollWidth > title.clientWidth + 1 || title.scrollHeight > title.clientHeight + 1 || bar.scrollWidth > bar.clientWidth + 1) {
        meta.hidden = true;
      }
    }
    for (const bar of rootEl.querySelectorAll<HTMLElement>(".orbit-schedule-bar")) {
      const title = bar.querySelector<HTMLElement>(".orbit-schedule-bar-title");
      if (!title) continue;
      title.hidden = false;
      if (title.scrollWidth > title.clientWidth + 1) {
        title.hidden = true;
      }
    }
  };

  ui.drawn(() => {
    if (!rootRef.current) return;
    const rootEl = rootRef.current;
    if (watched) {
      fitRenderedLabels();
      return;
    }
    watched = true;
    width.value = rootEl.clientWidth;
    const fs = Number.parseFloat(ui.ground.win.peek().getComputedStyle(rootEl).fontSize);
    if (Number.isFinite(fs) && fs > 0) emPx.value = fs;
    ui.life.size(rootEl, box => { width.value = box.width; });

    hint(ui.ground, ui.life, rootEl, {
      at: target => target.closest<HTMLElement>("[data-schedule-tip]"),
      text: part => {
        const id = part.dataset.scheduleItem;
        const entry = id ? indexed.peek().byId.get(id) : undefined;
        const lang = ui.host.language.peek();
        if (entry) {
          const titleEl = part.querySelector<HTMLElement>(".orbit-schedule-chip-title, .orbit-schedule-span-title, .orbit-schedule-bar-title, .orbit-schedule-tree-text");
          const parts: string[] = [];
          if (!titleEl || titleEl.hidden || isCut(titleEl) || entry.span || entry.conflict || entry.item.locked) parts.push(entry.item.title);
          const spanText = formatItemSpan(entry, lang, resolvedToday.peek());
          if (spanText) parts.push(spanText);
          if (entry.conflict) parts.push(inLanguage(entry.conflict, lang));
          if (entry.item.locked) parts.push(inLanguage(entry.item.locked, lang));
          return parts.length ? parts.join(" · ") : null;
        }
        return part.dataset.scheduleTip || null;
      },
    });

    drag(ui.ground, ui.life, rootEl, (down, dragLife) => {
      const p = ui.props.peek();
      const target = down.target as Element | null;
      if (!target) return null;

      const splitter = target.closest<HTMLElement>(".orbit-schedule-splitter");
      if (splitter) {
        const startBounds = timelineLeft.peek();
        const startCustom = customLeft.peek();
        return {
          move(dx) {
            const bounds = timelineLeft.peek();
            customLeft.value = Math.max(bounds.minPx, Math.min(bounds.maxPx, Math.round(startBounds.widthPx + dx)));
          },
          drop() { saveKept(); },
          cancel() { customLeft.value = startCustom; },
        };
      }

      if (!p.onMove) return null;
      const resizeHandle = target.closest<HTMLElement>("[data-resize]");
      const itemEl = target.closest<HTMLElement>("[data-schedule-item]");
      const itemId = itemEl?.dataset.scheduleItem;
      if (!itemId) return null;
      const startEntry = indexed.peek().byId.get(itemId);
      if (!startEntry || !startEntry.end) return null;
      if (startEntry.item.locked) {
        said.value = ui.say(startEntry.item.locked);
        return null;
      }

      const kind: "move" | "resize-start" | "resize-end" = resizeHandle?.dataset.resize === "start"
        ? "resize-start"
        : resizeHandle?.dataset.resize === "end"
          ? "resize-end"
          : "move";

      let originDay = itemEl?.closest<HTMLElement>("[data-day]")?.dataset.day;
      if (!originDay && itemEl?.dataset.spanDay && isDay(itemEl.dataset.spanDay)) {
        const cols = Math.max(1, Number(itemEl.dataset.spanCols ?? "1"));
        const box = itemEl.getBoundingClientRect();
        const colIdx = Math.max(0, Math.min(cols - 1, Math.floor(((down.clientX - box.left) / Math.max(1, box.width)) * cols)));
        originDay = addDays(itemEl.dataset.spanDay, colIdx);
      }
      const colPx = timelineColPx.peek();
      const baseToday = resolvedToday.peek();
      const isTimeline = activeMode.peek() === "timeline" && !narrow.peek();

      const resolveDelta = (dx: number, event: PointerEvent): { delta: number; targetDay: Day | null } => {
        if (isTimeline) {
          const delta = Math.round(dx / colPx);
          const refDay = kind === "resize-start" ? (startEntry.start ?? startEntry.end!) : startEntry.end!;
          return { delta, targetDay: addDays(refDay, delta) };
        }
        const doc = rootEl.ownerDocument;
        const stack = doc.elementsFromPoint ? doc.elementsFromPoint(event.clientX, event.clientY) : [];
        let under: HTMLElement | null = null;
        for (const el of stack) {
          const found = el.closest<HTMLElement>("[data-day]");
          if (found) { under = found; break; }
        }
        if (!under) under = doc.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-day]") ?? null;
        const hoverDay = under?.dataset.day;
        if (hoverDay && isDay(hoverDay)) {
          const from = originDay && isDay(originDay) ? originDay : startEntry.end!;
          return { delta: daysBetween(from, hoverDay), targetDay: hoverDay };
        }
        return { delta: 0, targetDay: null };
      };

      const updateAt = (dx: number, event: PointerEvent) => {
        const live = indexed.peek().byId.get(itemId);
        if (!live || live.start !== startEntry.start || live.end !== startEntry.end || live.item.locked) {
          dragEndedExternally = true;
          dragLife.end();
          said.value = ui.say("changedOutside");
          dragEndedExternally = false;
          return;
        }
        const { delta, targetDay } = resolveDelta(dx, event);
        const box = rootEl.getBoundingClientRect();
        const lang = ui.host.language.peek();
        if (!targetDay) {
          dragging.value = {
            id: itemId, kind, fromStart: startEntry.start, fromEnd: startEntry.end,
            targetDay: null, change: null, refused: null, text: startEntry.item.title,
            x: event.clientX - box.left + 12, y: event.clientY - box.top + 12, keyboard: false,
          };
          return;
        }
        const plan = planMove(live.item, { kind, deltaDays: delta }, ui.props.peek().canMove);
        dragging.value = {
          id: itemId,
          kind,
          fromStart: startEntry.start,
          fromEnd: startEntry.end,
          targetDay: "change" in plan ? plan.change.to : targetDay,
          change: "change" in plan ? plan.change : null,
          refused: "refused" in plan ? plan.refused : null,
          text: "refused" in plan ? inLanguage(plan.refused, lang) : moveVerb(plan.change, lang, baseToday),
          x: event.clientX - box.left + 12,
          y: event.clientY - box.top + 12,
          keyboard: false,
        };
      };

      const endThis = () => dragLife.end();
      const isTouch = down.pointerType === "touch";
      let moved = !isTouch;
      let holdMenuTimer: End | null = null;
      stopPointerDrag = endThis;
      dragLife.own(() => {
        holdMenuTimer?.();
        holdMenuTimer = null;
        if (stopPointerDrag === endThis) stopPointerDrag = null;
      });
      if (isTouch) {
        holdMenuTimer = dragLife.after(200, () => {
          holdMenuTimer = null;
          if (moved || !itemEl?.isConnected) return;
          const live = indexed.peek().byId.get(itemId);
          dragEndedExternally = true;
          dragLife.end();
          dragEndedExternally = false;
          if (live) openItemMenu(live, itemEl, down, { x: down.clientX, y: down.clientY });
        });
      } else {
        updateAt(0, down);
      }
      return {
        move(dx, dy, event) {
          if (!moved && Math.hypot(dx, dy) < HOLD_SLOP_PX) return;
          if (!moved) {
            moved = true;
            holdMenuTimer?.();
            holdMenuTimer = null;
          }
          updateAt(dx, event);
        },
        drop(event) {
          holdMenuTimer?.();
          holdMenuTimer = null;
          const snap = dragging.peek();
          dragging.value = null;
          if (isTouch && !moved) {
            const live = indexed.peek().byId.get(itemId);
            if (live && itemEl?.isConnected) openItemMenu(live, itemEl, event, { x: down.clientX, y: down.clientY });
            return;
          }
          if (!snap) return;
          const live = indexed.peek().byId.get(itemId);
          if (!live || live.start !== startEntry.start || live.end !== startEntry.end || live.item.locked) {
            said.value = ui.say("changedOutside");
            return;
          }
          if (snap.refused) {
            said.value = ui.say(snap.refused);
            return;
          }
          if (snap.change && snap.change.deltaDays !== 0) {
            runMove(live.item, snap.change, event);
          }
        },
        cancel() {
          holdMenuTimer?.();
          holdMenuTimer = null;
          dragging.value = null;
          if (!dragEndedExternally && moved) said.value = ui.say("canceled");
        },
      };
    }, { hold: true });
    fitRenderedLabels();

    let touchHold: End | null = null;
    let touchStart: { id: number; x: number; y: number; target: HTMLElement | null } | null = null;
    const clearTouch = () => { touchHold?.(); touchHold = null; touchStart = null; };
    ui.life.on(rootEl, "pointerdown", event => {
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      clearTouch();
      const itemEl = (event.target as Element | null)?.closest<HTMLElement>("[data-schedule-item]") ?? null;
      touchStart = { id: event.pointerId, x: event.clientX, y: event.clientY, target: itemEl };
      if (itemEl?.dataset.scheduleItem) {
        const itemId = itemEl.dataset.scheduleItem;
        touchHold = ui.life.after(HOLD_MENU_MS, () => {
          touchHold = null;
          if (dragging.peek()) return;
          const entry = indexed.peek().byId.get(itemId);
          if (entry && itemEl.isConnected) {
            openItemMenu(entry, itemEl, event, { x: event.clientX, y: event.clientY });
          }
        });
      }
    });
    ui.life.on(rootEl, "pointermove", event => {
      if (!touchStart || event.pointerId !== touchStart.id) return;
      if (Math.hypot(event.clientX - touchStart.x, event.clientY - touchStart.y) > HOLD_SLOP_PX) {
        touchHold?.();
        touchHold = null;
      }
    });
    ui.life.on(rootEl, "pointerup", event => {
      if (!touchStart || event.pointerId !== touchStart.id) return;
      const dx = event.clientX - touchStart.x;
      const dy = event.clientY - touchStart.y;
      clearTouch();
      if (!dragging.peek() && Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) {
        stepPeriod(dx < 0 ? 1 : -1);
      }
    });
    ui.life.on(rootEl, "pointercancel", clearTouch);
  });

  const renderOwner = (item: ScheduleItem, solo: boolean): Child => {
    if (!item.owner) return null;
    if (solo && item.owner.kind !== "me" && item.owner.kind !== "agent") return null;
    return createElement(PersonMark, {
      name: item.owner.name,
      kind: item.owner.kind ?? "person",
      behalf: solo ? undefined : item.owner.behalf,
      model: item.owner.model,
    });
  };

  const renderAgendaRow = (entry: ScheduleEntry, lang: Language, today: Day, solo: boolean, inPopover = false) => {
    const p = ui.props.peek();
    const canAct = Boolean(p.onMove || p.actions);
    return createElement("li", {
      ...ui.at("agenda-item", { done: entry.done, overdue: entry.overdue, conflict: Boolean(entry.conflict), locked: Boolean(entry.item.locked) }),
      key: entry.item.id,
      "data-schedule-item": entry.item.id,
      "data-schedule-tip": "",
      tabIndex: 0,
      onKeyDown: (event: KeyboardEvent) => {
        if (composing(event)) return;
        if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
          event.preventDefault();
          event.stopPropagation();
          shiftItemByKeys(entry, "move", event.key === "ArrowRight" ? 1 : -1, event);
        }
      },
      onContextMenu: (event: MouseEvent) => {
        if (!canAct && !p.onOpen) return;
        event.preventDefault();
        openItemMenu(entry, event.currentTarget as HTMLElement, event, { x: event.clientX, y: event.clientY });
      },
    },
    createElement("div", ui.at("agenda-main"),
      createElement(ItemLink, {
        title: entry.item.title,
        to: itemLinkKind(entry.item.kind),
        number: entry.item.number,
        sign: entrySign(entry),
        hang: true,
        onOpen: (beside, event) => {
          if (inPopover && dayPopover?.open) dayPopover.close("done");
          ui.props.peek().onOpen?.(entry.item, event, beside);
        },
      }),
      createElement("div", ui.at("agenda-meta"),
        entry.item.under && createElement("span", ui.at("under"), entry.item.under),
        entry.item.time && createElement("span", ui.at("time-text"), entry.item.time),
        entry.end && createElement(Time, { at: entry.end, as: "due", closed: entry.done }),
        entry.item.recurring && createElement(Icon, { name: "repeat" }),
        renderOwner(entry.item, solo),
        entry.item.meta && createElement("span", ui.at("under"), ui.say(entry.item.meta)),
        entry.conflict && createElement("span", ui.at("conflict-text"),
          createElement(StateMark, { state: "waiting", label: entry.conflict })),
        entry.item.locked && createElement("span", ui.at("lock-text"),
          createElement(StateMark, { state: "locked", label: entry.item.locked })))),
    canAct && createElement(UnfoldingAction, {
      icon: "ellipsis",
      label: ui.words("itemActions"),
      words: "icon",
      toward: "start",
      onPress: from => openItemMenu(entry, from.at, from.event),
    }));
  };

  const renderCellEntry = (entry: ScheduleEntry, day: Day, lang: Language, today: Day, detailed: boolean, solo: boolean) => {
    const isDragged = dragging.value?.id === entry.item.id;
    const spokenParts = [
      entry.item.title,
      entry.overdue ? ui.say("overdueTitle") : "",
      formatItemSpan(entry, lang, today),
      entry.conflict ? inLanguage(entry.conflict, lang) : "",
      entry.item.locked ? inLanguage(entry.item.locked, lang) : "",
    ].filter(Boolean).join(" · ");

    return createElement("button", {
      ...ui.at("chip", {
        done: entry.done,
        overdue: entry.overdue,
        conflict: Boolean(entry.conflict),
        locked: Boolean(entry.item.locked),
        dragged: isDragged,
        detailed,
      }),
      key: `${day}-${entry.item.id}`,
      type: "button",
      "data-schedule-item": entry.item.id,
      "data-schedule-tip": "",
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        ui.props.peek().onOpen?.(entry.item, event, event.metaKey || event.ctrlKey);
      },
      onAuxClick: (event: MouseEvent) => {
        if (event.button === 1) {
          event.stopPropagation();
          ui.props.peek().onOpen?.(entry.item, event, true);
        }
      },
      onContextMenu: (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        openItemMenu(entry, event.currentTarget as HTMLElement, event, { x: event.clientX, y: event.clientY });
      },
    },
    createElement("span", { class: "orbit", "data-unseen": "" }, spokenParts),
    createElement("span", { ...ui.at("chip-head"), "aria-hidden": "true" },
      createElement("span", ui.at("chip-sign"), entrySign(entry)),
      createElement("span", ui.at("chip-title"), entry.item.title)),
    (entry.item.time || entry.conflict || entry.item.locked || (detailed && (entry.item.under || (!solo && entry.item.owner) || (solo && (entry.item.owner?.kind === "agent" || entry.item.owner?.kind === "me"))))) && createElement("span", { ...ui.at("chip-sub"), "aria-hidden": "true" },
      entry.item.time && createElement("span", ui.at("chip-time"), entry.item.time),
      entry.conflict && createElement("span", ui.at("chip-warn"), createElement(Icon, { name: "circle-alert" })),
      entry.item.locked && createElement("span", ui.at("chip-lock"), createElement(Icon, { name: "lock" })),
      detailed && entry.item.under && createElement("span", ui.at("under"), entry.item.under),
      detailed && renderOwner(entry.item, solo)));
  };

  const renderSpanBar = (
    bar: WeekSpanBar,
    week: readonly Day[],
    wi: number,
    lang: Language,
    today: Day,
    detailed: boolean,
    solo: boolean,
  ) => {
    const { entry } = bar;
    const isDragged = dragging.value?.id === entry.item.id;
    const ownerEl = detailed ? renderOwner(entry.item, solo) : null;
    const hasMeta = detailed && Boolean(entry.item.under || ownerEl);
    const spokenParts = [
      entry.item.title,
      entry.overdue ? ui.say("overdueTitle") : "",
      formatItemSpan(entry, lang, today),
      entry.conflict ? inLanguage(entry.conflict, lang) : "",
      entry.item.locked ? inLanguage(entry.item.locked, lang) : "",
    ].filter(Boolean).join(" · ");

    return createElement("button", {
      ...ui.at("span-bar", {
        done: entry.done,
        overdue: entry.overdue,
        conflict: Boolean(entry.conflict),
        locked: Boolean(entry.item.locked),
        dragged: isDragged,
        detailed,
        contStart: bar.continuesBefore,
        contEnd: bar.continuesAfter,
      }),
      key: `span-${wi}-${entry.item.id}`,
      type: "button",
      style: {
        gridColumn: `${bar.startCol + 1} / span ${bar.spanCols}`,
        gridRow: `${bar.lane + 2}`,
      },
      "data-schedule-item": entry.item.id,
      "data-schedule-tip": "",
      "data-span-day": week[bar.startCol]!,
      "data-span-cols": String(bar.spanCols),
      "data-span-lane": String(bar.lane),
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        ui.props.peek().onOpen?.(entry.item, event, event.metaKey || event.ctrlKey);
      },
      onAuxClick: (event: MouseEvent) => {
        if (event.button === 1) {
          event.stopPropagation();
          ui.props.peek().onOpen?.(entry.item, event, true);
        }
      },
      onContextMenu: (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        openItemMenu(entry, event.currentTarget as HTMLElement, event, { x: event.clientX, y: event.clientY });
      },
    },
    createElement("span", { class: "orbit", "data-unseen": "" }, spokenParts),
    createElement("span", { ...ui.at("span-sign"), "aria-hidden": "true" }, entrySign(entry)),
    createElement("span", { ...ui.at("span-title"), "aria-hidden": "true" }, entry.item.title),
    entry.conflict && createElement("span", { ...ui.at("chip-warn"), "aria-hidden": "true" }, createElement(Icon, { name: "circle-alert" })),
    entry.item.locked && createElement("span", { ...ui.at("chip-lock"), "aria-hidden": "true" }, createElement(Icon, { name: "lock" })),
    hasMeta && createElement("span", { ...ui.at("span-meta"), "data-span-meta": "", "aria-hidden": "true" },
      entry.item.under && createElement("span", ui.at("under"), entry.item.under),
      ownerEl));
  };

  const renderMonthOrWeek = (
    mode: "month" | "week",
    weeks: readonly (readonly Day[])[],
    anchor: Day,
    today: Day,
    ws: Weekday,
    lang: Language,
    idx: ReturnType<typeof indexSchedule>,
    mark: ((day: Day) => DayMark | undefined) | undefined,
    solo: boolean,
  ) => {
    const anchorParts = parseIsoParts(anchor)!;
    const cap = mode === "month" ? MONTH_CAP : WEEK_CAP;
    const headers = weekdayOrder(ws);
    const activeDrag = dragging.value;

    return createElement("div", {
      ...ui.at("grid", { week: mode === "week" }),
      role: "grid",
      "aria-labelledby": ui.id("range-title"),
    },
    createElement("div", { ...ui.at("wd-row"), role: "row" },
      headers.map(wd => createElement("span", {
        ...ui.at("wd", { weekend: wd === 6 || wd === 7 }),
        key: wd,
        role: "columnheader",
      }, weekdayHeader(wd, lang)))),
    weeks.map((week, wi) => {
      const spanLayout = layoutWeekSpans(week, idx, cap);
      const bodyRow = spanLayout.laneCount + 2;
      const rowTemplate = spanLayout.laneCount > 0 ? `auto repeat(${spanLayout.laneCount}, auto) 1fr` : "auto 1fr";
      return createElement("div", {
        ...ui.at("week-row"),
        key: `w-${wi}`,
        role: "row",
        style: { gridTemplateRows: rowTemplate },
      },
      week.map((day, ci) => {
        const dp = parseIsoParts(day)!;
        const outside = mode === "month" && dp.month !== anchorParts.month;
        const isToday = day === today;
        const isFocused = day === anchor;
        const dm = mark?.(day);
        const weekend = dm?.kind === "workday" ? false : (dm?.kind === "holiday" || isWeekend(day));
        const allEntries = idx.byDay.get(day) ?? [];
        const singleEntries = allEntries.filter(e => !e.span);
        const singleCap = Math.max(0, cap - spanLayout.visibleByCol[ci]!);
        const shown = singleEntries.slice(0, singleCap);
        const overflow = spanLayout.hiddenByCol[ci]! + (singleEntries.length - shown.length);
        const dropState = activeDrag && activeDrag.targetDay === day
          ? (activeDrag.refused ? "no" : "yes")
          : undefined;
        const dayText = dp.day === 1 || (mode === "week" && dp.day === parseIsoParts(week[0]!)!.day)
          ? formatShortDay(day, lang)
          : String(dp.day);
        const spokenDay = [
          formatSpokenDay(day, lang),
          dm ? ui.say(dm.name ?? (dm.kind === "holiday" ? "holidaySpoken" : "workdaySpoken")) : "",
          allEntries.length ? ui.say(fill(WORDS.countItems, { count: allEntries.length })) : "",
        ].filter(Boolean).join(" · ");

        return createElement("div", {
          ...ui.at("cell", {
            outside,
            today: isToday,
            weekend,
            holiday: dm?.kind === "holiday",
            workday: dm?.kind === "workday",
            drop: dropState,
          }),
          key: day,
          role: "gridcell",
          style: { gridColumn: String(ci + 1), gridRow: "1 / -1" },
          "data-day": day,
          "aria-current": isToday ? "date" : undefined,
          onClick: (event: MouseEvent) => {
            if ((event.target as Element).closest("button")) return;
            ui.props.peek().onAdd?.(day, event);
          },
        },
        createElement("div", { ...ui.at("cell-head"), style: { gridRow: "1" } },
          createElement("button", {
            ...ui.at("day-btn", { today: isToday }),
            type: "button",
            "data-day-focus": day,
            tabIndex: isFocused ? 0 : -1,
            onClick: (event: MouseEvent) => {
              event.stopPropagation();
              setAnchor(day);
              ui.props.peek().onAdd?.(day, event);
            },
          },
          createElement("span", { class: "orbit", "data-unseen": "" }, spokenDay),
          createElement("span", { ...ui.at("day-num"), "aria-hidden": "true" }, dayText)),
          dm && createElement("span", {
            ...ui.at("day-mark", { kind: dm.kind }),
            "data-schedule-tip": dm.name ? inLanguage(dm.name, lang) : ui.say(dm.kind === "holiday" ? "holidaySpoken" : "workdaySpoken"),
          }, ui.say(dm.kind === "holiday" ? "holiday" : "workday"))),
        createElement("div", { ...ui.at("cell-body"), style: { gridRow: String(bodyRow) } },
          createElement("div", ui.at("cell-items"),
            shown.map(entry => renderCellEntry(entry, day, lang, today, mode === "week", solo))),
          overflow > 0 && createElement("button", {
            ...ui.at("more-btn"),
            type: "button",
            onClick: (event: MouseEvent) => {
              event.stopPropagation();
              openDayPopover(day, event.currentTarget as HTMLElement);
            },
          }, ui.say(fill(WORDS.moreItems, { count: overflow })))));
      }),
      spanLayout.bars.map(bar => renderSpanBar(bar, week, wi, lang, today, mode === "week", solo)));
    }));
  };

  const renderNarrow = (
    days: readonly Day[],
    anchor: Day,
    today: Day,
    ws: Weekday,
    lang: Language,
    idx: ReturnType<typeof indexSchedule>,
    mark: ((day: Day) => DayMark | undefined) | undefined,
    solo: boolean,
  ) => {
    const headers = weekdayOrder(ws);
    const selectedEntries = idx.byDay.get(anchor) ?? [];
    const selectedMark = mark?.(anchor);
    return createElement("div", ui.at("narrow"),
      createElement("div", { ...ui.at("strip"), role: "grid", "aria-labelledby": ui.id("range-title") },
        createElement("div", { ...ui.at("strip-row"), role: "row" },
          headers.map(wd => createElement("span", { ...ui.at("wd"), key: wd, role: "columnheader" }, weekdayHeader(wd, lang)))),
        createElement("div", { ...ui.at("strip-row"), role: "row" },
          days.map(day => {
            const dp = parseIsoParts(day)!;
            const entries = idx.byDay.get(day) ?? [];
            const hasLate = entries.some(e => e.overdue);
            const dm = mark?.(day);
            const isToday = day === today;
            const isSelected = day === anchor;
            const spoken = [
              formatSpokenDay(day, lang),
              dm ? ui.say(dm.name ?? (dm.kind === "holiday" ? "holidaySpoken" : "workdaySpoken")) : "",
              entries.length ? ui.say(fill(WORDS.countItems, { count: entries.length })) : "",
            ].filter(Boolean).join(" · ");
            return createElement("button", {
              ...ui.at("strip-day", { today: isToday, selected: isSelected, holiday: dm?.kind === "holiday", workday: dm?.kind === "workday" }),
              key: day,
              type: "button",
              role: "gridcell",
              "data-day": day,
              "data-day-focus": day,
              tabIndex: isSelected ? 0 : -1,
              "aria-selected": isSelected,
              "aria-current": isToday ? "date" : undefined,
              onClick: () => setAnchor(day),
            },
            createElement("span", { class: "orbit", "data-unseen": "" }, spoken),
            createElement("span", { ...ui.at("strip-num"), "aria-hidden": "true" }, dp.day),
            dm && createElement("span", { ...ui.at("strip-mark", { kind: dm.kind }), "aria-hidden": "true" }, ui.say(dm.kind === "holiday" ? "holiday" : "workday")),
            entries.length > 0 && createElement("span", { ...ui.at("strip-dot", { overdue: hasLate }), "aria-hidden": "true" }));
          }))),
      createElement("section", ui.at("agenda"),
        createElement("div", ui.at("agenda-head"),
          createElement("h3", ui.at("agenda-day"),
            formatDay(anchor, lang, { relative: false, base: today }),
            selectedMark?.name && createElement("span", ui.at("agenda-mark"), " · ", ui.say(selectedMark.name))),
          ui.props.value.onAdd && createElement(UnfoldingAction, {
            icon: "plus",
            label: fill(WORDS.addOnDay, { day: formatShortDay(anchor, lang) }),
            words: "shown",
            onPress: from => ui.props.peek().onAdd?.(anchor, from.event),
          })),
        selectedEntries.length === 0
          ? createElement("p", ui.at("empty-line"), ui.say("emptyDay"))
          : createElement("ul", ui.at("agenda-list"),
            selectedEntries.map(entry => renderAgendaRow(entry, lang, today, solo)))));
  };

  const renderTimeline = (
    days: readonly Day[],
    today: Day,
    lang: Language,
    rows: readonly TimelineRow[],
    mark: ((day: Day) => DayMark | undefined) | undefined,
  ) => {
    const colPx = timelineColPx.value;
    const rowPx = ui.ground.win.value.matchMedia("(hover: none)").matches ? TIMELINE_TOUCH_ROW_PX : TIMELINE_ROW_PX;
    const trackWidth = days.length * colPx;
    const rangeStart = days[0]!;
    const rangeEnd = days.at(-1)!;
    const todayIndex = days.indexOf(today);
    const connectors = timelineConnectors(rows, rangeStart, days.length);
    const bodyHeight = Math.max(rowPx, rows.length * rowPx);
    const leftBounds = timelineLeft.value;
    const leftW = leftBounds.widthPx;
    const activeDrag = dragging.value;
    const canEdit = Boolean(ui.props.value.onMove);

    const dayIndexClamped = (d: Day) => Math.max(0, Math.min(days.length - 1, daysBetween(rangeStart, d)));

    return createElement("div", { ...ui.at("timeline"), style: { gridTemplateColumns: `${leftW}px 8px minmax(0, 1fr)` } },
      createElement("div", ui.at("tree"),
        createElement("div", { ...ui.at("tree-head"), style: { blockSize: `${TIMELINE_HEAD_PX}px` } }, ui.say(ui.props.value.label)),
        rows.map(row => {
          if (row.kind === "group") {
            const key = `group:${row.id}`;
            return createElement("div", { ...ui.at("tree-row", { group: true }), key, style: { blockSize: `${rowPx}px` } },
              createElement("button", {
                ...ui.at("fold-btn"),
                type: "button",
                "aria-expanded": !row.folded,
                onClick: () => toggleFold(key),
              },
              createElement(Icon, { name: row.folded ? "chevron-right" : "chevron-down" }),
              createElement("span", ui.at("tree-group-name"), ui.say(row.name)),
              createElement("span", ui.at("count"), row.count)));
          }
          const { entry, depth, hasChildren, folded: isFolded } = row;
          const key = `item:${entry.item.id}`;
          return createElement("div", {
            ...ui.at("tree-row", { done: entry.done }),
            key,
            style: { blockSize: `${rowPx}px`, paddingInlineStart: `${8 + Math.min(depth, 3) * 12}px` },
            "data-schedule-item": entry.item.id,
            "data-schedule-tip": "",
          },
          hasChildren
            ? createElement("button", {
              ...ui.at("fold-icon"),
              type: "button",
              "aria-expanded": !isFolded,
              onClick: () => toggleFold(key),
            },
            createElement("span", { class: "orbit", "data-unseen": "" }, ui.say("fold")),
            createElement(Icon, { name: isFolded ? "chevron-right" : "chevron-down" }))
            : createElement("span", ui.at("fold-gap")),
          createElement("span", ui.at("chip-sign"), entrySign(entry)),
          createElement("button", {
            ...ui.at("tree-title"),
            type: "button",
            onClick: (event: MouseEvent) => ui.props.peek().onOpen?.(entry.item, event, event.metaKey || event.ctrlKey),
          }, createElement("span", ui.at("tree-text"), entry.item.title)));
        })),
      createElement("div", {
        ...ui.at("splitter"),
        ref: splitterRef,
        role: "separator",
        "aria-orientation": "vertical",
        "aria-valuenow": leftW,
        "aria-valuemin": leftBounds.minPx,
        "aria-valuemax": leftBounds.maxPx,
        tabIndex: 0,
        onDblClick: () => {
          const tree = rootRef.current?.querySelector<HTMLElement>(".orbit-schedule-tree");
          if (!tree) return;
          let widest = leftBounds.minPx;
          for (const el of tree.querySelectorAll<HTMLElement>(".orbit-schedule-tree-text")) {
            const row = el.closest<HTMLElement>(".orbit-schedule-tree-row");
            const extra = row ? row.getBoundingClientRect().left - tree.getBoundingClientRect().left + 56 : 56;
            widest = Math.max(widest, Math.ceil(el.scrollWidth + extra));
          }
          customLeft.value = Math.max(leftBounds.minPx, Math.min(leftBounds.maxPx, widest));
          saveKept();
        },
        onKeyDown: (event: KeyboardEvent) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            const step = Math.round(emPx.peek());
            customLeft.value = Math.max(leftBounds.minPx, Math.min(leftBounds.maxPx, timelineLeft.peek().widthPx + (event.key === "ArrowRight" ? step : -step)));
            saveKept();
          }
        },
      },
      createElement("span", { class: "orbit", "data-unseen": "" }, ui.say("resizeLeft")),
      createElement("span", { ...ui.at("splitter-line"), "aria-hidden": "true" })),
      createElement("div", { ...ui.at("axis"), ref: axisRef },
        createElement("div", { ...ui.at("axis-inner"), style: { inlineSize: `${trackWidth}px` } },
          createElement("div", { ...ui.at("axis-head"), style: { blockSize: `${TIMELINE_HEAD_PX}px`, gridTemplateColumns: `repeat(${days.length}, ${colPx}px)` } },
            days.map(day => {
              const dp = parseIsoParts(day)!;
              const dm = mark?.(day);
              const weekend = dm?.kind === "workday" ? false : (dm?.kind === "holiday" || isWeekend(day));
              const isToday = day === today;
              return createElement("div", {
                ...ui.at("axis-day", { today: isToday, weekend, holiday: dm?.kind === "holiday", workday: dm?.kind === "workday" }),
                key: day,
                "data-day": day,
              },
              createElement("span", ui.at("axis-wd"), weekdayHeader(weekdayOf(day), lang)),
              createElement("span", ui.at("axis-num"), dp.day === 1 ? formatShortDay(day, lang) : String(dp.day)));
            })),
          createElement("div", { ...ui.at("axis-body"), style: { blockSize: `${bodyHeight}px` } },
            createElement("div", { ...ui.at("axis-cols"), style: { gridTemplateColumns: `repeat(${days.length}, ${colPx}px)` }, "aria-hidden": "true" },
              days.map(day => {
                const dm = mark?.(day);
                const weekend = dm?.kind === "workday" ? false : (dm?.kind === "holiday" || isWeekend(day));
                return createElement("span", { ...ui.at("axis-col", { weekend }), key: day });
              })),
            todayIndex >= 0 && createElement("span", {
              ...ui.at("today-line"),
              "aria-hidden": "true",
              style: { insetInlineStart: `${todayIndex * colPx + Math.floor(colPx / 2)}px` },
            }),
            connectors.length > 0 && createElement("svg", {
              class: "orbit orbit-schedule-links",
              width: String(trackWidth),
              height: String(bodyHeight),
              viewBox: `0 0 ${trackWidth} ${bodyHeight}`,
              "aria-hidden": "true",
            },
            connectors.map(edge => {
              const x1 = (dayIndexClamped(edge.fromDay) + 1) * colPx - 4;
              const y1 = edge.fromRow * rowPx + rowPx / 2;
              const x2 = dayIndexClamped(edge.toDay) * colPx + 4;
              const y2 = edge.toRow * rowPx + rowPx / 2;
              const midX = x1 + 10;
              const d = x2 >= x1 + 8
                ? `M ${x1} ${y1} H ${(x1 + x2) / 2} V ${y2} H ${x2}`
                : `M ${x1} ${y1} H ${midX} V ${(y1 + y2) / 2} H ${x2 - 10} V ${y2} H ${x2}`;
              return createElement("path", {
                key: `${edge.fromId}->${edge.toId}`,
                class: edge.conflict ? "orbit orbit-schedule-link-warn" : "orbit orbit-schedule-link",
                d,
              });
            })),
            rows.map((row, rowIdx) => {
              if (row.kind === "group") {
                return createElement("div", {
                  ...ui.at("axis-row", { group: true }),
                  key: `gr-${row.id}`,
                  style: { blockSize: `${rowPx}px`, insetBlockStart: `${rowIdx * rowPx}px` },
                });
              }
              const { entry } = row;
              if (!entry.start || !entry.end) return null;
              const isDragged = activeDrag?.id === entry.item.id;
              const previewStart = isDragged && activeDrag?.change?.start ? activeDrag.change.start : isDragged && activeDrag?.change?.to && !entry.span ? activeDrag.change.to : entry.start;
              const previewEnd = isDragged && activeDrag?.change?.due ? activeDrag.change.due : isDragged && activeDrag?.change?.to && !entry.span ? activeDrag.change.to : entry.end;
              const visible = previewEnd >= rangeStart && previewStart <= rangeEnd;
              const clampedStart = previewStart < rangeStart ? rangeStart : previewStart;
              const clampedEnd = previewEnd > rangeEnd ? rangeEnd : previewEnd;
              const colStart = daysBetween(rangeStart, clampedStart);
              const colSpan = Math.max(1, daysBetween(clampedStart, clampedEnd) + 1);
              const leftPx = colStart * colPx + 2;
              const barWidth = Math.max(colPx - 4, colSpan * colPx - 4);
              const contBefore = previewStart < rangeStart;
              const contAfter = previewEnd > rangeEnd;

              return createElement("div", {
                ...ui.at("axis-row"),
                key: `tr-${entry.item.id}`,
                style: { blockSize: `${rowPx}px`, insetBlockStart: `${rowIdx * rowPx}px` },
              },
              visible && createElement("div", {
                ...ui.at("bar", {
                  done: entry.done,
                  overdue: entry.overdue,
                  conflict: Boolean(entry.conflict),
                  point: !entry.span,
                  locked: Boolean(entry.item.locked),
                  dragged: isDragged,
                }),
                style: { insetInlineStart: `${leftPx}px`, inlineSize: `${barWidth}px` },
                "data-schedule-item": entry.item.id,
                "data-schedule-tip": "",
                role: "button",
                tabIndex: 0,
                onClick: (event: MouseEvent) => ui.props.peek().onOpen?.(entry.item, event, event.metaKey || event.ctrlKey),
                onContextMenu: (event: MouseEvent) => {
                  event.preventDefault();
                  openItemMenu(entry, event.currentTarget as HTMLElement, event, { x: event.clientX, y: event.clientY });
                },
              },
              createElement("span", { class: "orbit", "data-unseen": "" }, `${entry.item.title} · ${formatItemSpan(entry, lang, today)}`),
              canEdit && !entry.item.locked && createElement("span", { ...ui.at("handle", { side: "start" }), "data-resize": "start", "aria-hidden": "true" }),
              contBefore && createElement("span", { ...ui.at("cont"), "aria-hidden": "true" }, "←"),
              createElement("span", { ...ui.at("bar-title"), "aria-hidden": "true" }, entry.item.title),
              contAfter && createElement("span", { ...ui.at("cont"), "aria-hidden": "true" }, "→"),
              canEdit && !entry.item.locked && createElement("span", { ...ui.at("handle", { side: "end" }), "data-resize": "end", "aria-hidden": "true" })));
            })))));
  };

  return props => {
    const lang = ui.host.language.value;
    const m = activeMode.value;
    const isNarrow = narrow.value;
    const a = activeAnchor.value;
    const today = resolvedToday.value;
    const ws = normalizeWeekStart(props.weekStart);
    const range = visibleRange.value;
    const idx = indexed.value;
    const modesList = allowedModes(props.modes);
    const modeOptions: readonly Option[] = modesList.map(id => ({ id, label: WORDS[id] }));
    const onPickMode = (next: string) => {
      if (next === "month" || next === "week" || next === "timeline") setMode(next);
    };
    const onPickScale = () => { saveKept(); };

    const rangeTitle = formatRangeTitle(isNarrow ? "week" : m, m === "month" && !isNarrow ? monthStart(a) : range.from, range.to, lang);
    const hasVisibleItems = range.days.some(d => (idx.byDay.get(d)?.length ?? 0) > 0);
    const activeDrag = dragging.value;

    return createElement("section", {
      ...ui.at(undefined, { mode: isNarrow ? "narrow" : m, narrow: isNarrow, dragging: Boolean(activeDrag) }),
      ref: rootRef,
      "aria-labelledby": ui.id("label"),
      onKeyDown: onGridKey,
    },
    createElement("span", { class: "orbit", id: ui.id("label"), "data-unseen": "" }, ui.say(props.label)),
    createElement("div", { ...ui.at("said"), "aria-live": "polite", "data-unseen": "" }, said.value),

    createElement("header", ui.at("toolbar"),
      createElement("div", ui.at("nav"),
        createElement(UnfoldingAction, { icon: "chevron-left", label: ui.words("prev"), words: "icon", toward: "end", onPress: () => stepPeriod(-1) }),
        createElement(Button, { label: ui.words("today"), onPress: () => focusDayCell(today) }),
        createElement(UnfoldingAction, { icon: "chevron-right", label: ui.words("next"), words: "icon", toward: "start", onPress: () => stepPeriod(1) }),
        createElement("h2", { ...ui.at("range"), id: ui.id("range-title") }, rangeTitle)),
      createElement("div", ui.at("controls"),
        !isNarrow && m === "timeline" && createElement(Segmented, {
          label: ui.words("scaleLabel"),
          options: [{ id: "day", label: WORDS.scaleDay }, { id: "week", label: WORDS.scaleWeek }],
          value: scale,
          onPick: onPickScale,
        }),
        !isNarrow && m === "timeline" && modesList.length > 1 && createElement("span", { ...ui.at("controls-sep"), "aria-hidden": "true" }),
        !isNarrow && modesList.length > 1 && createElement(Segmented, {
          label: ui.words("modeLabel"),
          options: modeOptions,
          value: modeDisplay,
          onPick: onPickMode,
        }))),

    props.filters && props.filters.length > 0 && createElement("div", ui.at("filters"),
      props.filters.map(f => createElement(FilterChip, {
        key: f.id,
        label: f.label,
        count: f.count,
        on: f.on,
        tone: f.tone,
      }))),

    idx.overdue.length > 0 && createElement("div", ui.at("overdue"),
      createElement(Disclosure, {
        title: fill(WORDS.overdueCount, { count: idx.overdue.length }),
        open: overdueOpen,
      },
      createElement("ul", ui.at("agenda-list"),
        idx.overdue.map(entry => renderAgendaRow(entry, lang, today, props.solo))))),

    !hasVisibleItems && createElement("p", ui.at("empty-banner"),
      props.empty ? (isWordsPair(props.empty) ? ui.say(props.empty) : props.empty) : ui.say("emptyRange")),

    createElement("div", { ...ui.at("body"), ref: bodyRef },
      isNarrow
        ? renderNarrow(range.days, a, today, ws, lang, idx, props.mark, props.solo)
        : m === "timeline"
          ? renderTimeline(range.days, today, lang, timelineRows.value, props.mark)
          : renderMonthOrWeek(m, range.weeks, a, today, ws, lang, idx, props.mark, props.solo)),

    idx.undated.length > 0 && createElement("div", ui.at("undated"),
      createElement(Disclosure, {
        title: ui.words("undatedTitle"),
        summary: fill(WORDS.countItems, { count: idx.undated.length }),
        place: `schedule-undated:${props.place}`,
      },
      createElement("ul", ui.at("agenda-list"),
        idx.undated.map(entry => renderAgendaRow(entry, lang, today, props.solo))))),

    activeDrag && createElement("div", {
      ...ui.at("ghost", { refused: Boolean(activeDrag.refused) }),
      style: { insetInlineStart: `${activeDrag.x}px`, insetBlockStart: `${activeDrag.y}px` },
      "aria-hidden": "true",
    }, activeDrag.text),

    props.foot && createElement(FootLine, {}, props.foot));
  };
});
