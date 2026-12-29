import { createElement } from "preact";
import { state, type Child, type Example } from "../../../../src/ui/component.ts";
import type { Words } from "../../../../src/ui/words.ts";
import type { Line } from "../../../../src/ui/parts/menu/lines.ts";
import { Places, type Place } from "../../../../src/ui/parts/places/places.ts";

const here = state("board"), open = state<ReadonlySet<string>>(new Set());
const page = (id: string, icon: string, name: Words): Place => ({ id, icon, name, onOpen: () => { here.value = id; } });
const beside = (id: string, icon: string, name: Words, count?: number | null): Place => ({ id, icon, name, count, onOpen: () => { open.value = new Set(open.peek().has(id) ? [] : [id]); } });
export const pages: readonly Place[] = [
  page("board", "square-kanban", ["看板", "Board"]), page("calendar", "calendar", ["日历", "Calendar"]), page("decisions", "scale", ["决策", "Decisions"]),
  page("messages", "messages-square", ["消息板", "Message board"]), page("activity", "activity", ["动态", "Activity"]), page("statistics", "chart-column", ["统计", "Statistics"]),
];
export const sides = (count: number | null): readonly Place[] => [beside("inbox", "inbox", ["收件箱", "Inbox"], count), beside("alphaino", "bot", ["AlphainO", "AlphainO"])];
export const more: readonly Line[] = [{ id: "config.places", icon: "settings", label: ["打开设置", "Open settings"], onPress: () => {} }];
const line = (width: string, count: number | null, now = here.value): Child => createElement("div", { class: "orbit", style: { width } }, createElement(Places, { pages, beside: sides(count), here: now, open: open.value, more }));

export const examples: readonly Example[] = [
  { name: ["宽的页面，收件箱里有 3 项", "A wide page, with three things in the inbox"], shows: ["rest"], draw: () => line("100%", 3) },
  { name: ["700 像素", "700 pixels"], shows: ["icons"], draw: () => line("min(700px, 100%)", 12) },
  { name: ["360 像素", "360 pixels"], shows: ["folded"], draw: () => line("min(360px, 100%)", 120) },
  { name: ["160 像素", "160 pixels"], shows: ["menu"], draw: () => line("160px", null) },
  { name: ["当前页面已关闭", "The present page is switched off"], shows: ["elsewhere"], draw: () => line("100%", null, "projects") },
];
