import { asWritten, fill, h, Heatmap, type Words } from "../../../ui/index.ts";
import type { Widget } from "../widget.ts";

const weekdays: Words[] = [["周一", "Mon"], ["周二", "Tue"], ["周三", "Wed"], ["周四", "Thu"], ["周五", "Fri"], ["周六", "Sat"], ["周日", "Sun"]];
const times = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0") + ":00");
const rows = weekdays.map((label, i) => ({ id: String(i), label }));
const columns = times.map(id => ({ id, label: asWritten(id), short: asWritten(id.slice(0, 2)) }));

export const hours: Widget = {
  id: "hours", title: ["活跃时段", "Active hours"], wide: 4, advanced: true,
  about: ["只统计本人在这台设备上的修改，按星期和本地时间分组。一篇笔记在一小时内改了多次只算一次。", "Only your own changes on this device, by weekday and local hour. A note counts once per hour, however often it changed."],
  needs: { metrics: [], also: ["hours"] },
  draw({ shown }) {
    const cells = (shown.hours ?? []).flatMap((day, row) => day.map((value, col) => ({ row, col, value })));
    const most = cells.reduce<typeof cells[number] | null>((best, one) => one.value > (best?.value ?? 0) ? one : best, null);
    const title: Words = most ? fill(["本机修改最多的时段：{day} {time}", "Most changes on this device: {day} at {time}"], {
      day: weekdays[most.row]!, time: asWritten(times[most.col]!),
    }) : ["本机还没有修改记录", "No changes counted on this device"];
    return h(Heatmap, { mode: "matrix", title, rows, columns, cells, unit: ["次", "changes"] });
  },
  rows: ({ shown }) => [[["星期", "Day"], ...times], ...(shown.hours ?? []).map((row, i) => [weekdays[i]!, ...row])],
};
