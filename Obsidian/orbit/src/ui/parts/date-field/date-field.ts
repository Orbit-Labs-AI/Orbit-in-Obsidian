import { createElement, createRef } from "preact";
import { component, state } from "../../component.ts";
import { describedOf, Field, fieldIds, type ForeignEdit } from "../../field/field.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { claimKeys, composing, openLayer, type Layer } from "../../layers.ts";
import { s } from "../../schema.ts";
import { asWritten, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import {
  addDays, addMonths, CN_HOLIDAYS, daysInMonth, formatDay, formatIso, formatMonthTitle, formatRelativeOffset,
  formatRepeat, formatRepeatValue, formatSpokenDay, inRange, isDay, MAX_DAY, MIN_DAY, mondayIndex, monthStart, parseIsoParts,
  parseNaturalDate, parseRepeat, quickDateChoices, todayDay, type DateCue, type Day, type DayMark,
} from "./calendar.ts";

const LAST_MONTH: Day = "2100-12-01";
const REPEAT_PRESETS: readonly { readonly id: string; readonly label: Words }[] = [
  { id: "", label: ["不重复", "None"] },
  { id: "daily", label: ["每天", "Daily"] },
  { id: "weekdays", label: ["工作日", "Weekdays"] },
  { id: "weekly", label: ["每周", "Weekly"] },
  { id: "biweekly", label: ["每两周", "Every 2 wks"] },
  { id: "monthly", label: ["每月", "Monthly"] },
  { id: "every", label: ["自定义", "Custom"] },
];

export type DateSlipSpec = {
  readonly label: Words;
  readonly savedDate: Day;
  readonly savedTime: string;
  readonly savedRepeat: string;
  readonly today: Day;
  readonly withTime: boolean;
  readonly withRepeat: boolean;
  readonly clearable: boolean;
  readonly chineseHolidays: boolean;
  readonly dayMarks?: Readonly<Record<Day, DayMark>> | undefined;
  readonly mark?: ((day: Day) => DayMark | undefined) | undefined;
  readonly weekStart?: number | undefined;
  readonly cues: readonly DateCue[];
  readonly onCommit: (day: Day, time: string, repeat: string, event?: Event) => void;
  readonly onClear: (event?: Event) => void;
  readonly onClose: (reason?: "done" | "closed" | "escape") => void;
  readonly onBindCommit?: (commit: () => void) => void;
};

export const DateSlip = component({
  id: "date-field-slip",
  name: ["日期面板", "Date slip"],
  purpose: ["输入自然语言日期或从单月日历选择，可附带时间和重复规则。", "Natural-language date input and single-month calendar with optional time and repeat."],
  props: { spec: s.own<DateSlipSpec>() },
  words: {
    placeholder: ["明天、下周五、3 天后、next fri", "tomorrow, next fri, in 3 days"],
    prevMonth: ["上个月", "Previous month"],
    nextMonth: ["下个月", "Next month"],
    rangeError: ["请选择 2000 至 2100 年间的日期。", "Choose a date between 2000 and 2100."],
    unknownError: ["无法识别这个日期，试试“明天”或“2026-12-31”。", "Unrecognized date; try “tomorrow” or “2026-12-31”."],
    pressEnter: ["按 Enter 确认", "Press Enter to apply"],
    timeLabel: ["时间", "Time"],
    repeatLabel: ["重复", "Repeat"],
    intervalLabel: ["间隔", "Every"],
    unitLabel: ["单位", "Unit"],
    apply: ["应用", "Apply"],
    clear: ["清除日期", "Clear date"],
    holiday: ["休", "Off"],
    workday: ["班", "Work"],
    holidaySpoken: ["节假日", "Holiday"],
    workdaySpoken: ["调休上班", "Adjusted workday"],
    days: ["天", "days"],
    weeks: ["周", "weeks"],
    months: ["月", "months"],
  },
  role: "dialog",
  keys: [],
  states: { rest: ["日期浮卡", "Date slip"] },
}, ui => {
  const start = ui.props.peek().spec;
  const initialDay = isDay(start.savedDate) ? start.savedDate : start.today;
  const typed = state("");
  const pendingDay = state<Day>(isDay(start.savedDate) ? start.savedDate : "");
  const pendingTime = state(start.savedTime);
  const parsedRep = parseRepeat(start.savedRepeat);
  const rawRepeat = state(!parsedRep && start.savedRepeat.trim() ? start.savedRepeat : "");
  const pendingRepeatKind = state(parsedRep ? parsedRep.kind : rawRepeat.peek() ? "__raw__" : "");
  const customN = state(parsedRep?.kind === "every" ? String(parsedRep.n) : "2");
  const customUnit = state<"days" | "weeks" | "months">(parsedRep?.kind === "every" ? parsedRep.unit : "weeks");
  const activeDay = state<Day>(initialDay);
  const viewMonth = state<Day>(monthStart(initialDay));
  const inputRef = createRef<HTMLInputElement>();
  const gridRef = createRef<HTMLDivElement>();
  const touch = ui.ground.win.peek().matchMedia("(hover: none)").matches;
  let dayTouched = false, timeTouched = false, repeatTouched = false;
  let lastSavedDate = start.savedDate, lastSavedTime = start.savedTime, lastSavedRepeat = start.savedRepeat;

  ui.life.effect(() => {
    const cur = ui.props.value.spec;
    if (cur.savedDate !== lastSavedDate) {
      lastSavedDate = cur.savedDate;
      if (!dayTouched) {
        const nextDay = isDay(cur.savedDate) ? cur.savedDate : "";
        pendingDay.value = nextDay;
        if (nextDay) {
          activeDay.value = nextDay;
          viewMonth.value = monthStart(nextDay);
        }
      }
    }
    if (cur.savedTime !== lastSavedTime) {
      lastSavedTime = cur.savedTime;
      if (!timeTouched) pendingTime.value = cur.savedTime;
    }
    if (cur.savedRepeat !== lastSavedRepeat) {
      lastSavedRepeat = cur.savedRepeat;
      if (!repeatTouched) {
        const p = parseRepeat(cur.savedRepeat);
        const raw = !p && cur.savedRepeat.trim() ? cur.savedRepeat : "";
        rawRepeat.value = raw;
        pendingRepeatKind.value = p ? p.kind : raw ? "__raw__" : "";
        if (p?.kind === "every") {
          customN.value = String(p.n);
          customUnit.value = p.unit;
        }
      }
    }
  });

  const currentRepeatString = (): string => {
    const kind = pendingRepeatKind.peek();
    if (!kind) return "";
    if (kind === "__raw__") return rawRepeat.peek();
    if (kind !== "every") return kind;
    const n = Math.max(1, Math.min(365, Math.round(Number(customN.peek()) || 1)));
    return formatRepeatValue({ kind: "every", n, unit: customUnit.peek() });
  };

  claimKeys(ui.ground, ui.life, event => {
    if (event.key !== "Escape" || composing(event)) return false;
    if (typed.peek()) {
      typed.value = "";
      return true;
    }
    return false;
  });

  const focusDay = (day: Day) => {
    activeDay.value = day;
    const m = monthStart(day);
    if (viewMonth.peek() !== m) viewMonth.value = m;
    ui.life.frame(() => {
      gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${day}"]`)?.focus();
    });
  };

  const shiftMonth = (delta: number) => {
    const nextMonth = monthStart(viewMonth.peek(), delta);
    if (nextMonth < MIN_DAY || nextMonth > LAST_MONTH) return;
    viewMonth.value = nextMonth;
    const ap = parseIsoParts(activeDay.peek())!;
    const np = parseIsoParts(nextMonth)!;
    activeDay.value = formatIso(np.year, np.month, Math.min(ap.day, daysInMonth(np.year, np.month)));
  };

  const pickDay = (day: Day, event?: Event) => {
    if (!isDay(day) || !inRange(day)) return;
    const { withTime, withRepeat, onCommit, onClose } = ui.props.peek().spec;
    dayTouched = true;
    typed.value = "";
    pendingDay.value = day;
    activeDay.value = day;
    viewMonth.value = monthStart(day);
    if (!withTime && !withRepeat) {
      onCommit(day, pendingTime.peek(), currentRepeatString(), event);
      onClose("done");
    }
  };

  const commitPending = () => {
    const { today, onCommit } = ui.props.peek().spec;
    const parsed = parseNaturalDate(typed.peek(), today);
    const hasParsed = Boolean(parsed && "value" in parsed);
    if (!dayTouched && !timeTouched && !repeatTouched && !hasParsed) return;
    const chosen = hasParsed ? (parsed as { readonly value: Day }).value : pendingDay.peek();
    if (!chosen || !isDay(chosen) || !inRange(chosen)) return;
    onCommit(chosen, pendingTime.peek(), currentRepeatString());
  };

  ui.props.peek().spec.onBindCommit?.(commitPending);

  const applyAll = (event?: Event) => {
    const { today, onCommit, onClose } = ui.props.peek().spec;
    const parsed = parseNaturalDate(typed.peek(), today);
    const chosen = parsed && "value" in parsed ? parsed.value : pendingDay.peek();
    if (!chosen || !isDay(chosen) || !inRange(chosen)) return;
    onCommit(chosen, pendingTime.peek(), currentRepeatString(), event);
    onClose("done");
  };

  const weekOffset = (day: Day) => {
    const ws = ui.props.peek().spec.weekStart;
    const first = ws && Number.isSafeInteger(ws) && ws >= 1 && ws <= 7 ? ws - 1 : 0;
    return (mondayIndex(day) - first + 7) % 7;
  };

  const onInputKey = (event: KeyboardEvent) => {
    if (composing(event)) return;
    const { today, onClose } = ui.props.peek().spec;
    if (event.key === "Enter") {
      event.preventDefault();
      const raw = typed.peek().trim();
      if (!raw) {
        if (pendingDay.peek()) applyAll(event);
        else onClose("closed");
        return;
      }
      const parsed = parseNaturalDate(raw, today);
      if (parsed && "value" in parsed) {
        typed.value = "";
        pickDay(parsed.value, event);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${activeDay.peek()}"]`)?.focus();
    }
  };

  const onGridKey = (event: KeyboardEvent) => {
    if (composing(event)) return;
    const btn = (event.target as Element | null)?.closest<HTMLButtonElement>("[data-day]");
    const cur = btn?.dataset.day;
    if (!cur || !isDay(cur)) return;
    let next: Day | null = null;
    if (event.key === "ArrowLeft") next = addDays(cur, -1);
    else if (event.key === "ArrowRight") next = addDays(cur, 1);
    else if (event.key === "ArrowUp") next = addDays(cur, -7);
    else if (event.key === "ArrowDown") next = addDays(cur, 7);
    else if (event.key === "Home") next = addDays(cur, -weekOffset(cur));
    else if (event.key === "End") next = addDays(cur, 6 - weekOffset(cur));
    else if (event.key === "PageUp") next = addMonths(cur, event.shiftKey ? -12 : -1);
    else if (event.key === "PageDown") next = addMonths(cur, event.shiftKey ? 12 : 1);
    else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      pickDay(cur, event);
      return;
    } else return;
    event.preventDefault();
    if (next && inRange(next)) focusDay(next);
  };

  return ({ spec }) => {
    const lang = ui.host.language.value;
    const { today, withTime, withRepeat, chineseHolidays, dayMarks, cues, onClear, onClose } = spec;
    const parsed = parseNaturalDate(typed.value, today);
    const previewDay = parsed && "value" in parsed ? parsed.value : null;
    const marks: Readonly<Record<Day, DayMark>> = chineseHolidays
      ? (dayMarks ? { ...CN_HOLIDAYS, ...dayMarks } : CN_HOLIDAYS)
      : (dayMarks ?? {});
    const cueMap = new Map<Day, DateCue[]>();
    for (const cue of cues) cueMap.set(cue.day, [...(cueMap.get(cue.day) ?? []), cue]);

    const firstIdx = spec.weekStart && Number.isSafeInteger(spec.weekStart) && spec.weekStart >= 1 && spec.weekStart <= 7 ? spec.weekStart - 1 : 0;
    const shownMonth = previewDay ? monthStart(previewDay) : viewMonth.value;
    const monthP = parseIsoParts(shownMonth)!;
    const gridStart = addDays(shownMonth, -((mondayIndex(shownMonth) - firstIdx + 7) % 7));
    const weeks: Day[][] = [];
    for (let w = 0; w < 6; w += 1) {
      const row: Day[] = [];
      for (let i = 0; i < 7; i += 1) row.push(addDays(gridStart, w * 7 + i));
      weeks.push(row);
    }
    const baseHeaders = lang === "zh" ? ["一", "二", "三", "四", "五", "六", "日"] : ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
    const headers = Array.from({ length: 7 }, (_, i) => baseHeaders[(firstIdx + i) % 7]!);
    const quicks = quickDateChoices(today);
    const monthCues = cues.filter(c => c.day.startsWith(shownMonth.slice(0, 7)));

    return createElement("div", ui.at(),
      createElement("span", { class: "orbit", id: ui.id("slip-title"), "data-unseen": "" }, ui.say(spec.label)),
      createElement("div", ui.at("entry"),
        createElement("input", {
          ...ui.at("phrase"),
          ref: inputRef,
          type: "text",
          value: typed.value,
          placeholder: ui.say("placeholder"),
          autocomplete: "off",
          spellcheck: false,
          "data-first": touch ? undefined : "",
          "aria-labelledby": ui.id("slip-title"),
          "aria-invalid": parsed && "error" in parsed ? true : undefined,
          onInput: (event: InputEvent) => {
            const next = (event.currentTarget as HTMLInputElement).value;
            typed.value = next;
            const p = parseNaturalDate(next, today);
            if (p && "value" in p) {
              activeDay.value = p.value;
              viewMonth.value = monthStart(p.value);
            }
          },
          onKeyDown: onInputKey,
        }),
        createElement("div", { ...ui.at("preview", { wrong: Boolean(parsed && "error" in parsed) }), "aria-live": "polite" },
          previewDay
            ? [
              createElement("span", ui.at("preview-date"), formatDay(previewDay, lang, { relative: false, base: today })),
              createElement("span", ui.at("preview-rel"), formatRelativeOffset(previewDay, today, lang)),
              createElement("span", ui.at("preview-hint"), ui.say("pressEnter")),
            ]
            : parsed && "error" in parsed
              ? ui.say(parsed.error === "range" ? "rangeError" : "unknownError")
              : null)),
      createElement("div", { ...ui.at("quick"), role: "group", "aria-labelledby": ui.id("slip-title") },
        quicks.map(q => createElement("button", {
          ...ui.at("quick-btn", { on: pendingDay.value === q.day }),
          key: q.id,
          type: "button",
          onClick: (event: MouseEvent) => pickDay(q.day, event),
        }, ui.say(q.label)))),
      createElement("div", ui.at("cal"),
        createElement("div", ui.at("cal-head"),
          createElement(UnfoldingAction, { icon: "chevron-left", label: ui.words("prevMonth"), words: "icon", toward: "end", onPress: () => shiftMonth(-1) }),
          createElement("span", { ...ui.at("month"), id: ui.id("month") }, formatMonthTitle(shownMonth, lang)),
          createElement(UnfoldingAction, { icon: "chevron-right", label: ui.words("nextMonth"), words: "icon", toward: "start", onPress: () => shiftMonth(1) })),
        createElement("div", { ...ui.at("grid"), ref: gridRef, role: "grid", "aria-labelledby": ui.id("month"), onKeyDown: onGridKey },
          createElement("div", { ...ui.at("row"), role: "row" },
            headers.map(h => createElement("span", { ...ui.at("wd"), key: h, role: "columnheader" }, h))),
          weeks.map((week, wi) => createElement("div", { ...ui.at("row"), key: wi, role: "row" },
            week.map(day => {
              const dp = parseIsoParts(day)!;
              const outside = dp.month !== monthP.month;
              const isToday = day === today;
              const isSelected = day === pendingDay.value;
              const isPreview = day === previewDay && !isSelected;
              const isActive = day === activeDay.value;
              const mark = spec.mark ? spec.mark(day) : marks[day];
              const dayCues = cueMap.get(day);
              const disabled = !inRange(day);
              const spoken = [
                formatSpokenDay(day, lang),
                mark ? ui.say(mark.name ?? (mark.kind === "holiday" ? "holidaySpoken" : "workdaySpoken")) : "",
                ...(dayCues ? dayCues.map(c => ui.say(c.label)) : []),
              ].filter(Boolean).join(" · ");
              return createElement("button", {
                ...ui.at("day", { outside, today: isToday, selected: isSelected, preview: isPreview, holiday: mark?.kind === "holiday", workday: mark?.kind === "workday", cued: Boolean(dayCues) }),
                key: day,
                type: "button",
                role: "gridcell",
                "data-day": day,
                disabled,
                tabIndex: isActive ? 0 : -1,
                "aria-selected": isSelected,
                "aria-current": isToday ? "date" : undefined,
                onClick: (event: MouseEvent) => pickDay(day, event),
              },
              createElement("span", { class: "orbit", "data-unseen": "" }, spoken),
              createElement("span", { ...ui.at("day-num"), "aria-hidden": "true" }, dp.day),
              mark && createElement("span", { ...ui.at("day-mark"), "aria-hidden": "true" }, ui.say(mark.kind === "holiday" ? "holiday" : "workday")));
            }))))),
      monthCues.length > 0 && createElement("ul", ui.at("cues"),
        monthCues.map((cue, idx) => createElement("li", { ...ui.at("cue"), key: idx },
          createElement("span", ui.at("cue-day"), formatDay(cue.day, lang, { relative: false, base: today })),
          createElement("span", { class: "orbit" }, ui.say(cue.label))))),
      withTime && createElement("div", ui.at("extra"),
        createElement("label", { ...ui.at("extra-label"), for: ui.id("time") }, ui.say("timeLabel")),
        createElement("input", {
          ...ui.at("time"),
          id: ui.id("time"),
          type: "time",
          value: pendingTime.value,
          onInput: (event: InputEvent) => { timeTouched = true; pendingTime.value = (event.currentTarget as HTMLInputElement).value; },
        })),
      withRepeat && createElement("div", ui.at("extra-col"),
        createElement("span", { ...ui.at("extra-label"), id: ui.id("rep-label") }, ui.say("repeatLabel")),
        createElement("div", { ...ui.at("rep-chips"), role: "radiogroup", "aria-labelledby": ui.id("rep-label") },
          [...REPEAT_PRESETS, ...(rawRepeat.value ? [{ id: "__raw__", label: asWritten(rawRepeat.value.trim()) }] : [])].map(p => createElement("button", {
            ...ui.at("rep-btn", { on: pendingRepeatKind.value === p.id }),
            key: p.id || "none",
            type: "button",
            role: "radio",
            "aria-checked": pendingRepeatKind.value === p.id,
            onClick: () => { repeatTouched = true; pendingRepeatKind.value = p.id; },
          }, ui.say(p.label)))),
        pendingRepeatKind.value === "every" && createElement("div", ui.at("custom-rep"),
          createElement("label", { ...ui.at("extra-label"), for: ui.id("rep-n") }, ui.say("intervalLabel")),
          createElement("input", {
            ...ui.at("rep-num"),
            id: ui.id("rep-n"),
            type: "number",
            min: 1,
            max: 365,
            value: customN.value,
            onInput: (event: InputEvent) => { repeatTouched = true; customN.value = (event.currentTarget as HTMLInputElement).value; },
          }),
          createElement("div", { ...ui.at("rep-units"), role: "radiogroup", "aria-labelledby": ui.id("rep-label") },
            (["days", "weeks", "months"] as const).map(u => createElement("button", {
              ...ui.at("rep-btn", { on: customUnit.value === u }),
              key: u,
              type: "button",
              role: "radio",
              "aria-checked": customUnit.value === u,
              onClick: () => { repeatTouched = true; customUnit.value = u; },
            }, ui.say(u)))))),
      createElement("div", ui.at("foot"),
        spec.clearable && (pendingDay.value || spec.savedDate) && createElement(Button, { label: ui.words("clear"), onPress: from => { onClear(from.event); onClose("done"); } }),
        (withTime || withRepeat) && createElement(Button, { label: ui.words("apply"), tone: "main", onPress: from => applyAll(from.event) })));
  };
});

export type DateSlipOptions = {
  readonly label: Words;
  readonly value: Day;
  readonly today?: Day | undefined;
  readonly clearable?: boolean | undefined;
  readonly chineseHolidays?: boolean | undefined;
  readonly dayMarks?: Readonly<Record<Day, DayMark>> | undefined;
  readonly mark?: ((day: Day) => DayMark | undefined) | undefined;
  readonly weekStart?: number | undefined;
  readonly cues?: readonly DateCue[] | undefined;
  readonly onCommit: (day: Day, event?: Event) => void;
  readonly onClose: (reason?: "done" | "closed" | "escape") => void;
};

export const dateSlip = ({
  label, value, today = todayDay(), clearable = true, chineseHolidays = true, dayMarks, mark, weekStart, cues = [], onCommit, onClose,
}: DateSlipOptions) => createElement(DateSlip, {
  spec: {
    label,
    savedDate: value,
    savedTime: "",
    savedRepeat: "",
    today,
    withTime: false,
    withRepeat: false,
    clearable,
    chineseHolidays,
    dayMarks,
    mark,
    weekStart,
    cues,
    onCommit: (day, _t, _r, event) => onCommit(day, event),
    onClear: event => onCommit("", event),
    onClose,
  },
});

export const DateField = component({
  id: "date-field",
  name: ["日期与重复", "Date field"],
  purpose: ["用自然语言或单月日历选择日期、时间与重复规则，支持中国节假日、调休与前置截止提示。", "Natural-language and single-month calendar picker for dates, times and repeat rules, with Chinese holidays/workdays and prerequisite cues."],
  props: {
    label: s.words(),
    value: s.bound(s.text()),
    time: s.optional(s.bound(s.text())),
    repeat: s.optional(s.bound(s.text())),
    today: s.optional(s.text()),
    place: s.preset(s.choice("dialog", "settings", "cell"), "dialog"),
    placeholder: s.optional(s.words()),
    note: s.optional(s.words()),
    problem: s.optional(s.words()),
    locked: s.optional(s.words()),
    scope: s.optional(s.choice("team", "person", "device")),
    clearable: s.preset(s.flag(), true),
    chineseHolidays: s.preset(s.flag(), true),
    dayMarks: s.optional(s.own<Readonly<Record<Day, DayMark>>>()),
    cues: s.preset(s.own<readonly DateCue[]>(), []),
    onCommit: s.optional(s.act<[day: string, time: string, repeat: string]>()),
    onReset: s.optional(s.act()),
    changed: s.optional(s.own<ForeignEdit>()),
    first: s.preset(s.flag(), false),
  },
  words: {
    choose: ["选择日期", "Choose a date"],
    clear: ["清除日期", "Clear date"],
  },
  role: "button",
  keys: [
    { press: "Enter", does: ["打开日历或确认日期", "Opens calendar or confirms date"] },
    { press: "ArrowRight", does: ["在日历中按天移动", "Moves day by day in calendar"] },
    { press: "PageDown", does: ["切换下个月", "Switches to next month"] },
    { press: "Escape", does: ["取消编辑，保留原日期", "Closes without changing saved date"] },
  ],
  states: {
    rest: ["已有日期与前置提示", "Date set with prerequisite cues"],
    empty: ["尚未设置日期", "Empty date"],
    repeat: ["带时间与重复规则", "With time and repeat rule"],
    locked: ["已锁定，并说明原因", "Locked with visible reason"],
    wrong: ["日期有误，不移动邻居", "Invalid with zero layout shift"],
  },
}, ui => {
  const ids = fieldIds(ui);
  const triggerRef = createRef<HTMLButtonElement>();
  const open = state(false);
  let layer: Layer | null = null;
  let told = false;

  const openSlip = () => {
    const p = ui.props.peek();
    if (p.locked || !triggerRef.current) return;
    if (layer?.open) return layer.close("closed");
    const baseToday = p.today && isDay(p.today) ? p.today : todayDay();
    let commitPending: (() => void) | null = null;
    const opened = openLayer(ui.ground, ui.life, {
      kind: "popover",
      anchor: triggerRef.current,
      onClose: reason => {
        if (reason === "outside") commitPending?.();
        if (layer === opened) { layer = null; open.value = false; }
      },
      draw: l => {
        const cur = ui.props.value;
        return createElement(DateSlip, {
          spec: {
            label: cur.label,
            onBindCommit: fn => { commitPending = fn; },
            savedDate: cur.value.value,
            savedTime: cur.time?.value ?? "",
            savedRepeat: cur.repeat?.value ?? "",
            today: baseToday,
            withTime: Boolean(cur.time),
            withRepeat: Boolean(cur.repeat),
            clearable: cur.clearable,
            chineseHolidays: cur.chineseHolidays,
            dayMarks: cur.dayMarks,
            cues: cur.cues,
            onCommit: (day, t, r) => {
              cur.value.value = day;
              if (cur.time) cur.time.value = t;
              if (cur.repeat) cur.repeat.value = r;
              cur.onCommit?.(day, t, r);
            },
            onClear: () => {
              cur.value.value = "";
              if (cur.time) cur.time.value = "";
              if (cur.repeat) cur.repeat.value = "";
              cur.onCommit?.("", "", "");
            },
            onClose: reason => l.close(reason ?? "closed"),
          },
        });
      },
    });
    if (opened) {
      layer = opened;
      open.value = true;
    }
  };

  ui.drawn(() => {
    if (told || !triggerRef.current) return;
    told = true;
    hint(ui.ground, ui.life, triggerRef.current, {
      text: () => {
        const { locked } = ui.props.peek();
        return locked ? ui.say(locked) : null;
      },
    });
  });

  return props => {
    const lang = ui.host.language.value;
    const { label, value, time, repeat, today, place, placeholder, note, problem, locked, scope, clearable, onReset, changed, first } = props;
    const raw = value.value;
    const timeVal = time?.value ?? "";
    const repVal = repeat?.value ?? "";
    const baseToday = today && isDay(today) ? today : todayDay();
    const formatted = isDay(raw) ? formatDay(raw, lang, { relative: false, base: baseToday }) : raw;
    const repText = repVal ? formatRepeat(repVal, lang) : "";
    const summary = [formatted, timeVal, repText].filter(Boolean).join(" · ");
    const described = describedOf(ids, { note, locked, problem });

    return createElement("div", ui.at(undefined, { open: open.value }),
      createElement(Field, {
        label, place, note, problem, locked, scope, onReset, changed,
        framed: true,
        invalid: Boolean(problem),
        controlId: ids.control,
        labelId: ids.label,
        noteId: ids.note,
        lockedId: ids.locked,
        problemId: ids.problem,
      },
      createElement("div", ui.at("row"),
        createElement("button", {
          ...ui.at("trigger", { empty: !summary }),
          ref: triggerRef,
          id: ids.control,
          type: "button",
          "aria-expanded": open.value,
          "aria-haspopup": "dialog",
          "aria-labelledby": `${ids.label} ${ui.id("val")}`,
          "aria-describedby": described,
          "aria-disabled": locked ? true : undefined,
          "aria-invalid": problem ? true : undefined,
          "data-first": first ? "" : undefined,
          onClick: openSlip,
          onKeyDown: (event: KeyboardEvent) => {
            if (composing(event)) return;
            if (event.key === "ArrowDown" && !open.peek()) { event.preventDefault(); openSlip(); }
          },
        },
        createElement("span", ui.at("lead"), createElement(Icon, { name: "calendar" })),
        createElement("span", { ...ui.at("val"), id: ui.id("val") },
          summary || ui.say(placeholder ?? "choose")),
        repText && createElement("span", ui.at("rep-icon"), createElement(Icon, { name: "repeat" }))),
        clearable && !locked && Boolean(raw) && createElement(UnfoldingAction, {
          icon: "x",
          label: ui.words("clear"),
          words: "icon",
          toward: "start",
          onPress: () => {
            value.value = "";
            if (time) time.value = "";
            if (repeat) repeat.value = "";
            ui.props.peek().onCommit?.("", "", "");
            triggerRef.current?.focus();
          },
        }))));
  };
});
