import { createElement } from "preact";
import type { Day } from "../../../../src/shared/day.ts";
import { state, type Example } from "../../../../src/ui/component.ts";
import { CN_HOLIDAYS } from "../../../../src/ui/parts/date-field/calendar.ts";
import { Schedule, type ScheduleGroup, type ScheduleItem, type ScheduleMove, type ScheduleMoveOutcome } from "../../../../src/ui/parts/schedule/schedule.ts";

const GROUPS: readonly ScheduleGroup[] = [
  { id: "guide", name: ["候鸟手册", "Guide to migratory birds"] },
  { id: "rings", name: ["环志数据库", "Ring database"] },
  { id: "tidelog", name: ["TideLog Client", "TideLog Client"] },
  { id: "water-lab", name: ["水质理化实验室", "Estuary water lab"] },
];

const INITIAL_ITEMS: readonly ScheduleItem[] = [
  {
    id: "U-123",
    number: "U-123",
    title: "复核 2026 年秋季全部 18 个潮间带观测断面的原始记录表、电子称重校准日志与无人机正射影像坐标偏差",
    due: "2026-12-24",
    state: "in-progress",
    group: "guide",
    under: "候鸟手册",
    owner: { name: "林澈", kind: "me" },
  },
  {
    id: "U-005",
    number: "U-005",
    title: "核对 2024–2026 年如东滩涂 14 条勺嘴鹬幼鸟实测环志记录",
    due: "2026-12-27",
    state: "in-review",
    group: "rings",
    under: "环志数据库",
    owner: { name: "周牧远", kind: "person" },
  },
  {
    id: "U-131",
    number: "U-131",
    title: "排查超长无空格标识符_estuary_salinity_conductivity_temperature_depth_profile_calibration_2026Q4_v12.json 导入截断",
    due: "2026-12-29",
    state: "todo",
    group: "tidelog",
    under: "TideLog Client",
    owner: { name: "沈以宁", kind: "person" },
  },
  {
    id: "U-001",
    number: "U-001",
    title: "候鸟手册第一版跨季审校与印前统筹",
    start: "2026-12-22",
    due: "2027-01-12",
    state: "in-progress",
    share: 0.65,
    group: "guide",
    under: "候鸟手册",
    owner: { name: "林澈", kind: "me" },
  },
  {
    id: "U-056",
    number: "U-056",
    title: "Freeze TideLog SQLite schema v4 migration contract",
    start: "2026-12-30",
    due: "2027-01-05",
    state: "in-progress",
    group: "tidelog",
    under: "TideLog Client",
    owner: { name: "AlphainO", kind: "agent", model: "Claude" },
  },
  {
    id: "U-058",
    number: "U-058",
    title: "适配桌面端批量导入工具的 schema v4 字段映射",
    start: "2027-01-02",
    due: "2027-01-06",
    dependsOn: ["U-056"],
    state: "todo",
    group: "tidelog",
    under: "TideLog Client",
    owner: { name: "沈以宁", kind: "person" },
  },
  {
    id: "D-12",
    number: "D-12",
    kind: "decision",
    icon: "check-check",
    title: "选定封面：涨潮时的黑腹滨鹬群，还是退潮后的脚印",
    day: "2026-12-29",
    time: "18:00",
    group: "guide",
    under: "候鸟手册",
  },
  {
    id: "R-01",
    kind: "reminder",
    icon: "bell",
    title: "周二例会：同步崇明东滩潮沟测绘进度",
    at: "2026-12-29",
    time: "10:00",
    recurring: true,
    group: "guide",
    meta: ["每周二", "Every Tue"],
  },
  {
    id: "U-009",
    number: "U-009",
    title: "Unify measurements in all species pages: wing length in mm, weight in g, one decimal, and name the season",
    due: "2026-12-29",
    state: "in-progress",
    group: "guide",
    parent: "U-001",
    owner: { name: "AlphainO", kind: "agent" },
  },
  {
    id: "U-012",
    number: "U-012",
    title: "校对附录里的鸟类中文名与拉丁学名",
    due: "2026-12-29",
    state: "done",
    done: true,
    group: "guide",
    parent: "U-001",
  },
  {
    id: "U-091",
    number: "U-091",
    title: "Measure dissolved oxygen (mg/L) and turbidity (NTU) for winter batch",
    start: "2026-12-30",
    due: "2027-01-03",
    state: "todo",
    group: "water-lab",
    owner: { name: "Marta Okafor", kind: "person" },
  },
  {
    id: "U-043",
    number: "U-043",
    title: "流苏鹬物种页：改为偶见记录附录卡片（不占正文章节）",
    day: null,
    state: "backlog",
    group: "guide",
  },
  {
    id: "U-046",
    number: "U-046",
    title: "Eurasian Oystercatcher species sheet: drop duplicate inset map",
    day: null,
    state: "backlog",
    group: "guide",
  },
];

const cnMark = (day: Day) => CN_HOLIDAYS[day];

function applyScheduleMove(list: readonly ScheduleItem[], id: string, change: ScheduleMove): readonly ScheduleItem[] {
  return list.map(item => {
    if (item.id !== id) return item;
    if (change.kind === "schedule") {
      return change.at ? { ...item, at: change.at, day: undefined } : { ...item, due: change.due, day: undefined };
    }
    return {
      ...item,
      ...(change.start !== undefined ? { start: change.start } : {}),
      ...(change.due !== undefined ? { due: change.due, day: undefined } : {}),
      ...(change.at !== undefined ? { at: change.at } : {}),
    };
  });
}

function liveSchedule(place: string, seed: readonly ScheduleItem[] = INITIAL_ITEMS) {
  const items = state<readonly ScheduleItem[]>(seed);
  const onMove = (item: ScheduleItem, change: ScheduleMove): ScheduleMoveOutcome => {
    const prev = items.peek();
    items.value = applyScheduleMove(prev, item.id, change);
    return {
      ok: true,
      message: [`已将“${item.title}”改期至 ${change.to}`, `Rescheduled “${item.title}” to ${change.to}`],
      undo: () => { items.value = prev; },
    };
  };
  return { items, onMove, place };
}

/** What the month view shows with its overdue items; the other views do not need them. */
const current = INITIAL_ITEMS.filter(item => item.id !== "U-123" && item.id !== "U-005");
const monthLive = liveSchedule("gallery-schedule-month");
const weekLive = liveSchedule("gallery-schedule-week", current);
const timelineLive = liveSchedule("gallery-schedule-timeline");
const narrowLive = liveSchedule("gallery-schedule-narrow", current);
const overdueOnly = state(false);

const LOCKED_ITEMS: readonly ScheduleItem[] = current.slice(0, 6).map(item => ({
  ...item,
  locked: ["仅项目维护者可更改发布排期", "Only project maintainers may reschedule this release"],
}));

export const examples: readonly Example[] = [
  {
    name: ["月视图：中国节假日、逾期置顶、跨月任务、+N 项浮卡与无日期折叠", "Month view: Chinese holidays, overdue first, multi-month span, +N more popover, undated disclosure"],
    shows: ["month", "conflict"],
    draw: () => createElement(Schedule, {
      label: ["项目日程", "Project schedule"],
      place: monthLive.place,
      items: overdueOnly.value ? monthLive.items.value.filter(i => (i.due ?? i.day ?? i.at ?? "9999-12-31") < "2026-12-29" && !i.done && i.state !== "done") : monthLive.items.value,
      groups: GROUPS,
      today: "2026-12-29",
      initialMode: "month",
      mark: cnMark,
      filters: [{ id: "overdue", label: ["仅看逾期", "Overdue only"], count: 2, on: overdueOnly, tone: "crit" }],
      onMove: monthLive.onMove,
      onOpen: () => {},
      onAdd: () => {},
    }),
  },
  {
    name: ["周视图：周日起始、时间与负责人详情", "Week view: Sunday start with times and assignees"],
    shows: ["week"],
    draw: () => createElement(Schedule, {
      label: ["本周日程", "This week"],
      place: weekLive.place,
      items: weekLive.items.value,
      groups: GROUPS,
      today: "2026-12-29",
      initialMode: "week",
      weekStart: 7,
      mark: cnMark,
      onMove: weekLive.onMove,
      onOpen: () => {},
      onAdd: () => {},
    }),
  },
  {
    name: ["时间轴：可调左栏、时长条、手柄与前置冲突连线", "Timeline: resizable hierarchy, duration bars, handles, and conflict connectors"],
    shows: ["timeline"],
    draw: () => createElement(Schedule, {
      label: ["项目时间轴", "Project timeline"],
      place: timelineLive.place,
      items: timelineLive.items.value,
      groups: GROUPS,
      today: "2026-12-29",
      initialMode: "timeline",
      mark: cnMark,
      onMove: timelineLive.onMove,
      onOpen: () => {},
    }),
  },
  {
    name: ["窄屏 360px（个人空间，无同事名）：顶部七日条与按日列表", "Narrow 360 px (solo workspace): compact 7-day strip and day agenda list"],
    shows: ["narrow"],
    draw: () => createElement("div", { class: "orbit", style: { inlineSize: "min(360px, 100%)" } },
      createElement(Schedule, {
        label: ["个人日程", "Personal schedule"],
        place: narrowLive.place,
        items: narrowLive.items.value,
        today: "2026-12-29",
        solo: true,
        mark: cnMark,
        onMove: narrowLive.onMove,
        onOpen: () => {},
        onAdd: () => {},
      })),
  },
  {
    name: ["无权移动：锁定原因明确提示", "Locked items: refusal reasons shown clearly"],
    shows: ["locked"],
    draw: () => createElement(Schedule, {
      label: ["只读排期", "Locked schedule"],
      place: "gallery-schedule-locked",
      items: LOCKED_ITEMS,
      today: "2026-12-29",
      initialMode: "week",
      modes: ["month", "week"],
      mark: cnMark,
      onMove: () => ["没有权限修改日期", "No permission to change dates"],
      onOpen: () => {},
    }),
  },
  {
    name: ["空时间段：日历网格保持可点击新建", "Empty range: interactive calendar grid ready to add"],
    shows: ["empty"],
    draw: () => createElement(Schedule, {
      label: ["空白日程", "Empty schedule"],
      place: "gallery-schedule-empty",
      items: [],
      today: "2026-12-29",
      modes: ["month", "week"],
      mark: cnMark,
      onAdd: () => {},
    }),
  },
];
