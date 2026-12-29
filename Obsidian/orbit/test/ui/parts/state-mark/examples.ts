import { createElement } from "preact";
import type { Child, Example } from "../../../../src/ui/component.ts";
import { StateMark } from "../../../../src/ui/parts/state-mark/state-mark.ts";

const line = (...kids: Child[]) => createElement("div", { class: "orbit", style: { display: "flex", flexWrap: "wrap", gap: "6px 22px" } }, kids);

export const examples: readonly Example[] = [
  { name: ["一项任务从想到做到验收", "A task from the idea to its acceptance"], shows: ["task"], draw: () => line(...(["backlog", "todo", "in-progress", "in-review", "done", "canceled"] as const).map(state => createElement(StateMark, { key: state, state }))) },
  { name: ["28 个物种页完成了 3、12 和 27 个", "3, 12 and 27 of 28 species pages are done"], shows: ["share"], draw: () => line(...[3, 12, 27].map(done => createElement(StateMark, { key: done, state: "in-progress", share: done / 28, label: [`${done}/28`, `${done}/28`] }))) },
  { name: ["需要有人处理", "Needs somebody"], shows: ["attention"], draw: () => line(createElement(StateMark, { state: "overdue", label: ["逾期 2 天", "2 days overdue"] }), createElement(StateMark, { state: "waiting", label: ["等待 2 项前置", "Waiting for 2 prerequisites"] }), createElement(StateMark, { state: "failed", label: ["备份没有成功", "The backup failed"] })) },
  { name: ["一切正常", "In order"], shows: ["quiet"], draw: () => line(createElement(StateMark, { state: "synced" }), createElement(StateMark, { state: "ready" }), createElement(StateMark, { state: "locked", label: ["由维护者锁定", "Locked by a maintainer"] })) },
  { name: ["AlphainO 正在做", "AlphainO is at work"], shows: ["agent"], draw: () => line(createElement(StateMark, { state: "running", label: ["AlphainO 正在写第 9 页，共 28 页", "AlphainO is writing page 9 of 28"] })) },
];
