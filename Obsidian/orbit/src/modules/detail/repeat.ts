import type { Repeat, StoredRepeat } from "../../contracts/repeat.ts";
import type { Day } from "../../kernel/index.ts";
import { isDay, localDay, weekday } from "../../shared/day.ts";
import { holidayWarning, previewRepeat, repeatKey, repeatWords } from "../../shared/days/repeat.ts";
import { ActionRow, Button, Checkbox, DateField, PlainField, PropertyList, Segmented, component, formatDay, h, s, sentence, state, type From, type Option, type Property, type State, type Words } from "../../ui/index.ts";

type Rule = Repeat["rule"];
const choices: readonly (Option & { rule?: Rule })[] = [
  { id: "daily", label: ["每天", "Daily"], rule: { frequency: "daily" } },
  { id: "weekdays", label: ["周一至周五", "Mon–Fri"], rule: { frequency: "weekly", weekdays: [1, 2, 3, 4, 5] } },
  { id: "working", label: ["每个工作日", "Every working day"], note: ["按中国节假日和调休安排", "Uses China’s holiday and workday schedule"], rule: { frequency: "daily", onNonWorking: "skip" } },
  { id: "weekly", label: ["每周", "Weekly"], rule: { frequency: "weekly" } },
  { id: "monthly", label: ["每月", "Monthly"], rule: { frequency: "monthly" } },
  { id: "custom", label: ["自定义", "Custom"] },
];
const week: readonly Words[] = [["周一", "Mon"], ["周二", "Tue"], ["周三", "Wed"], ["周四", "Thu"], ["周五", "Fri"], ["周六", "Sat"], ["周日", "Sun"]];
const words = {
  repeat: ["重复", "Repeat"], interval: ["间隔", "Every"], unit: ["单位", "Unit"], on: ["星期", "On"],
  monthDay: ["每月几日", "Day of month"], last: ["最后一天", "Last day"], from: ["从哪天算", "Count from"],
  adjust: ["中国非工作日", "Non-working days in China"], end: ["结束", "Ends"], until: ["截至", "Through"], count: ["含本次", "Including this one"],
  apply: ["应用", "Apply"], remove: ["不再重复", "Stop repeating"], presets: ["常用规则", "Presets"],
  dates: ["接下来：{days}", "Next: {days}"], none: ["按当前规则没有下一次。", "No further date under this rule."],
  noDue: ["没有截止日期，按完成日计算。", "No due date yet. Counting from completion."],
  invalid: ["请检查间隔、日期和次数。", "Check the interval, dates and count."], pickDay: ["请至少选择一天。", "Choose at least one weekday."],
} satisfies Record<string, Words>;

function choice(value: State<string>, label: Words, options: Record<string, Words>) {
  return h(Segmented, { value, label, options: Object.entries(options).map(([id, label]) => ({ id, label })) });
}
function number(value: State<string>, label: Words, max: number) {
  return h(PlainField, { label, value, kind: "number", place: "cell", min: 1, max });
}
const valid = (value: string, max: number) => Number.isInteger(+value) && +value > 0 && +value <= max;

export const RepeatEditor = component({
  id: "detail-repeat", name: words.repeat, purpose: ["预览并设置重复规则，或结束重复。", "Preview and set a repeat rule, or stop repeating."],
  props: { saved: s.own<StoredRepeat | null>(), due: s.own<string | null>(), save: s.own<(value: Repeat | null, event: Event) => void>() },
  words, role: "group", keys: [], states: { rest: words.presets, custom: ["自定义", "Custom"] },
}, ui => {
  const { saved, due } = ui.props.peek();
  const today = localDay(ui.host.clock.now()), anchor = due || today;
  const rule = saved?.rule, end = rule?.end;
  const original = saved && repeatKey(saved);
  const preset = state(!saved ? "daily" : choices.find(one => one.rule && repeatKey({ from: "due", rule: one.rule }) === original)?.id ?? "custom");
  const section = state("pattern");
  const frequency = state<string>(rule?.frequency ?? "weekly"), interval = state(String(rule?.interval ?? 1));
  const days = week.map((_, i) => state((rule?.weekdays ?? [weekday(anchor)]).includes(i + 1)));
  const last = state(rule?.monthDay === -1), monthDay = state(String(rule?.monthDay && rule.monthDay > 0 ? rule.monthDay : Number(anchor.slice(-2))));
  const from = state<string>(saved?.from ?? "due"), adjust = state<string>(rule?.onNonWorking ?? "none");
  const ends = state(end ? "until" in end ? "until" : "count" : "never");
  const until = state(end && "until" in end ? String(end.until) : ""), count = state(end && "count" in end ? String(end.count) : "3");

  return ({ save }) => {
    const custom = preset.value === "custom", weekly = frequency.value === "weekly", monthly = frequency.value === "monthly";
    const weekdays = days.flatMap((day, i) => day.value ? [i + 1] : []);
    const problem = !custom ? undefined : weekly && !weekdays.length ? words.pickDay :
      !valid(interval.value, 9999) || monthly && !last.value && !valid(monthDay.value, 31)
      || ends.value === "until" && !isDay(until.value) || ends.value === "count" && !valid(count.value, 1_000_000) ? words.invalid : undefined;
    const value: Repeat = custom ? {
      from: from.value as Repeat["from"],
      rule: {
        frequency: frequency.value as Rule["frequency"],
        ...(+interval.value !== 1 && { interval: +interval.value }),
        ...(weekly && { weekdays }), ...(monthly && { monthDay: last.value ? -1 : +monthDay.value }),
        ...(adjust.value !== "none" && { onNonWorking: adjust.value as NonNullable<Rule["onNonWorking"]> }),
        ...(ends.value === "count" ? { end: { count: +count.value } } : ends.value === "until" ? { end: { until: until.value as Day } } : {}),
      },
    } : { from: "due", rule: choices.find(one => one.id === preset.value)!.rule! };
    const shown = !problem && saved && original === repeatKey(value) ? saved : value;
    const preview = problem ? null : previewRepeat(shown, due, today);
    const warning = preview && holidayWarning(preview.missingYears);
    const apply = h(Button, { tone: "main", label: words.apply, ...(problem && { blocked: problem }), onPress: ({ event }: From) => save(value, event) });
    const remove = saved && h(Button, { label: words.remove, onPress: ({ event }: From) => save(null, event) });
    const dates = (language: "zh" | "en") => preview?.days.map(day => formatDay(day, language, { relative: false, base: anchor })).join(" · ") ?? "";
    const properties: Property[] = !custom ? [] : section.value === "pattern" ? [
      { id: "interval", name: words.interval, draw: [
        number(interval, words.interval, 9999),
        choice(frequency, words.unit, { daily: ["天", "Days"], weekly: ["周", "Weeks"], monthly: ["个月", "Months"], yearly: ["年", "Years"] }),
      ] },
      ...weekly ? [{ id: "on", name: words.on, draw: h(ActionRow, { label: words.on }, week.map((label, i) => h(Checkbox, { key: i, label, checked: days[i]! }))) }] : [],
      ...monthly ? [{ id: "month", name: words.monthDay, draw: [h(Checkbox, { label: words.last, checked: last }), !last.value && number(monthDay, words.monthDay, 31)] }] : [],
    ] : [
      { id: "from", name: words.from, draw: choice(from, words.from, { due: ["截止日", "Due date"], done: ["完成日", "Completion"] }) },
      { id: "adjust", name: words.adjust, draw: choice(adjust, words.adjust, { none: ["照常", "Keep"], "previous-working-day": ["提前", "Before"], "next-working-day": ["顺延", "After"], skip: ["跳过", "Leave out"] }) },
      { id: "end", name: words.end, draw: choice(ends, words.end, { never: ["不限", "Never"], until: ["按日期", "By date"], count: ["按次数", "By count"] }) },
      ...ends.value === "until" ? [{ id: "until", name: words.until, draw: h(DateField, { label: words.until, value: until, place: "cell", today }) }] : [],
      ...ends.value === "count" ? [{ id: "count", name: words.count, draw: number(count, words.count, 1_000_000) }] : [],
    ];
    return [
      custom ? h(ActionRow, { label: words.repeat, end: apply }, h(Button, { label: words.presets, icon: "chevron-left", onPress: () => { preset.value = "daily"; } }), remove)
        : h(Segmented, { label: words.repeat, value: preset, options: choices, along: "column" }),
      problem ? sentence(problem, {}) : sentence(["{rule}", "{rule}"], { rule: [repeatWords(shown, "zh", due), repeatWords(shown, "en", due)] }),
      !due && value.from === "due" && sentence(words.noDue, {}, "side"),
      preview && (preview.days.length ? sentence(words.dates, { days: [dates("zh"), dates("en")] }, "side") : sentence(words.none, {}, "side")),
      warning && sentence([warning.zh, warning.en], {}, "side"),
      custom && choice(section, words.repeat, { pattern: ["重复频率", "Schedule"], timing: ["日期和结束", "Dates and end"] }),
      custom ? h(PropertyList, { label: words.repeat, properties }) : h(ActionRow, { label: words.repeat, end: apply }, remove),
    ];
  };
});
