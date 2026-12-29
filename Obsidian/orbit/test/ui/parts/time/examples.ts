import { createElement } from "preact";
import type { Child, Example } from "../../../../src/ui/component.ts";
import { Time } from "../../../../src/ui/parts/time/time.ts";

const line = (...kids: Child[]) => createElement("div", { class: "orbit", style: { display: "flex", flexWrap: "wrap", gap: "6px 26px" } }, kids);
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const inDays = (days: number) => { const date = new Date(); date.setDate(date.getDate() + days); return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, "0")).join("-"); };

export const examples: readonly Example[] = [
  { name: ["评论是什么时候写的", "When a comment was written"], shows: ["ago"], draw: () => line(...[0, 7, 26 * 60, 5 * 1440, 400 * 1440].map(minutes => createElement(Time, { key: minutes, at: minutesAgo(minutes) }))) },
  { name: ["什么时候截止", "When it is due"], shows: ["due", "near"], draw: () => line(...[1, 5, 31].map(days => createElement(Time, { key: days, at: inDays(days), as: "due" }))) },
  { name: ["还剩多久，在日期会挤掉正事的行里", "How long is left, in a row where the day would crowd out the matter"], shows: ["left"], draw: () => line(...[-2, 0, 1, 5].map(days => createElement(Time, { key: days, at: inDays(days), as: "left" }))) },
  { name: ["逾期，和已经完成的同一天", "Overdue, and the same day once it is done"], shows: ["overdue", "closed"], draw: () => line(createElement(Time, { at: inDays(-2), as: "due" }), createElement(Time, { at: inDays(-2), as: "due", closed: true })) },
];
