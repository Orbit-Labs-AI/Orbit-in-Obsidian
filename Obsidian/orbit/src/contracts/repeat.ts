import { day, either, list, maybe, one, shape, whole, type Of } from "../kernel/index.ts";

const rule = shape({
  frequency: one(["daily", "weekly", "monthly", "yearly"]),
  interval: maybe(whole(1, 9999, { zh: "每隔几个单位，默认 1", en: "Number of days, weeks, months or years, normally 1" })),
  weekdays: maybe(list(whole(1, 7), 7, { zh: "仅按周重复可用，周一是 1，周日是 7", en: "Weekly only: Monday is 1, Sunday is 7" })),
  monthDay: maybe(either(whole(1, 31), whole(-1, -1)), { zh: "每月几日，-1 表示最后一天", en: "Day of the month, or -1 for its last day" }),
  onNonWorking: maybe(one(["none", "previous-working-day", "next-working-day", "skip"], {
    zh: "遇中国非工作日时照常、提前、顺延或跳过", en: "Keep, move before, move after or skip a non-working day in China",
  })),
  end: maybe(either(shape({ until: day() }), shape({ count: whole(1, 1_000_000) })), {
    zh: "截至当天，或含本次的总次数", en: "Through this day or this many occurrences including the current one",
  }),
});

export const repeat = shape({
  rule, from: one(["due", "done"], { zh: "从截止日或完成日算起；没有截止日就按完成日算", en: "From due date or completion; without a due date, use completion" }),
}, { zh: "重复", en: "Repeat" });
export type Repeat = Of<typeof repeat>;

export const storedRepeat = shape({
  ...repeat.fields,
  position: maybe(shape({ start: day(), scheduled: day(), due: day(), number: whole(2, 4_000_000) })),
}, repeat.says);
export type StoredRepeat = Of<typeof storedRepeat>;
