import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { DateField } from "../../../../src/ui/parts/date-field/date-field.ts";

const due = state("2026-10-08");
const empty = state("");
const reminderDay = state("2026-10-09");
const reminderTime = state("09:30");
const reminderRepeat = state("weekly");
const lockedDay = state("2026-12-31");
const badDay = state("2026-10-02");

export const examples: readonly Example[] = [
  {
    name: ["带中国节假日与前置截止提示", "With Chinese holidays and prerequisite cues"],
    shows: ["rest"],
    press: true,
    draw: () => createElement(DateField, {
      label: ["截止日期", "Due date"],
      value: due,
      today: "2026-10-05",
      cues: [
        { day: "2026-10-12", label: ["前置：申请航拍底图", "Prerequisite: Request aerial map"], kind: "prerequisite" },
        { day: "2026-10-20", label: ["父任务：完成春季初稿", "Parent: Finish spring draft"], kind: "parent" },
      ],
    }),
  },
  {
    name: ["尚未设置日期", "Empty"],
    shows: ["empty"],
    draw: () => createElement(DateField, {
      label: ["计划开始", "Start date"],
      value: empty,
      today: "2026-10-05",
      note: ["可输入“明天”“下周五”“3 天后”或从日历点选。", "Type “tomorrow”, “next fri”, or “in 3 days”, or pick from the calendar."],
    }),
  },
  {
    name: ["提醒时间与重复", "Time and repeat"],
    shows: ["repeat"],
    press: true,
    draw: () => createElement(DateField, {
      label: ["周例会提醒", "Weekly check-in reminder"],
      value: reminderDay,
      time: reminderTime,
      repeat: reminderRepeat,
      today: "2026-10-05",
    }),
  },
  {
    name: ["已锁定", "Locked"],
    shows: ["locked"],
    draw: () => createElement(DateField, {
      label: ["季度封版日期", "Quarter freeze date"],
      value: lockedDay,
      today: "2026-10-05",
      scope: "team",
      locked: ["由发布里程碑统一控制，不可单独更改。", "Controlled by release milestone; cannot be edited separately."],
    }),
  },
  {
    name: ["早于前置截止", "Invalid date"],
    shows: ["wrong"],
    draw: () => createElement(DateField, {
      label: ["验收日期", "Acceptance date"],
      value: badDay,
      today: "2026-10-05",
      problem: ["验收日期不能早于前置任务截止日（10月12日）。", "Acceptance date must be on or after the prerequisite due date (Oct 12)."],
    }),
  },
];
