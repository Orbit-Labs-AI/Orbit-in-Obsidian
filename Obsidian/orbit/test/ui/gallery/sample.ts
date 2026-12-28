import { createElement } from "preact";
import { component, state, type Child } from "../../../src/ui/component.ts";
import { Button, Chip, EditableWord, FilterChip, ItemLink, PersonMark, StateMark, Time, Toolbar, asWritten, sentence, type Option, type Words } from "../../../src/ui/index.ts";
import { taskActions } from "../../../src/ui/parts/toolbar/examples.ts";

const day = (days: number) => { const date = new Date(); date.setDate(date.getDate() + days); return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, "0")).join("-"); };
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const people: readonly Option[] = ["林澈", "沈以宁", "Marta Okafor", "周牧远"].map(name => ({ id: name, label: asWritten(name) }));
const statuses: readonly Option[] = [{ id: "todo", label: ["待处理", "Planned"] }, { id: "in-progress", label: ["进行中", "In progress"] }, { id: "in-review", label: ["待验收", "To accept"] }];
const priorities: readonly Option[] = [{ id: "high", label: ["高", "high"] }, { id: "medium", label: ["中", "medium"] }, { id: "low", label: ["低", "low"] }];
const nothing = () => {};

/** One task as it will stand in Orbit: nothing here but components of the stock and the lines on which they stand. */
export const Sample = component({ id: "gallery-sample", name: ["一项任务", "A task"], purpose: ["", ""], role: "group", props: {}, words: {}, keys: [], states: {} }, ui => {
  const who = state("沈以宁"), status = state("in-progress"), priority = state("high"), open = state(true);
  const pick = (name: Words, options: readonly Option[], value: typeof who, sign?: Child) => createElement(EditableWord, { name, sign, change: { options, value } });
  const e = (tag: string, name: string, ...kids: unknown[]) => createElement(tag, { class: `orbit gallery-${name}` }, ...kids as never[]);
  const subtask = (mark: "in-progress" | "todo" | "done", title: string, due: string, share?: number) => e("li", "line",
    e("span", "line-name", createElement(ItemLink, { title, to: "task", sign: createElement(StateMark, { state: mark, share, words: "hidden" }), hang: true, onOpen: nothing })), createElement(Time, { at: due, as: "due", closed: mark === "done" }));
  return () => e("article", "task",
    e("div", "task-text",
      e("h1", "title", "定稿第三章：鸻鹬类 28 个物种页"),
      sentence(["{who}负责，{status}，优先级{priority}。完成 12 页，共 28 页，写在{note}里。", "{who} is the assignee; {status}, priority {priority}. 12 of 28 pages are done, written in {note}."], {
        who: pick(["负责人", "Assignee"], people, who), status: pick(["状态", "Status"], statuses, status, createElement(StateMark, { state: status.value as "todo", share: 12 / 28, words: "none" })), priority: pick(["优先级", "Priority"], priorities, priority),
        note: createElement(ItemLink, { title: "第三章 鸻鹬类", to: "note", onOpen: nothing }),
      }),
      e("h2", "section", ui.say(["子任务", "Subtasks"]), " ", createElement(Chip, { label: ["4 项，完成 1 项", "4, 1 of them done"] })),
      e("ul", "lines",
        subtask("in-progress", "Unify measurements in all species pages: wing length in mm, weight in g", day(6), 9 / 28), subtask("in-progress", "黑尾塍鹬：补上繁殖羽与非繁殖羽的对比图", day(8), 0.5), subtask("todo", "向摄影者确认三张图片的授权", day(1)), subtask("done", "校对附录里的鸟类中文名", day(-5))),
      e("div", "ways", createElement(Button, { label: ["提交验收", "Hand in"], tone: "main", blocked: ["还有 3 项子任务没有完成", "3 subtasks are not done yet"], onPress: nothing }), createElement(Button, { label: ["添加子任务", "Add a subtask"], icon: "plus", onPress: nothing }))),
    e("aside", "task-side",
      e("section", "note", createElement(StateMark, { state: "waiting", label: ["要先等", "Waits for"] }),
        e("p", "note-line", createElement(ItemLink, { title: "核对 2026 年秋季环志数据里 312 条缺少环号的记录", to: "task", number: "T-103", hang: true, sign: createElement(StateMark, { state: "in-review", words: "hidden" }), onOpen: nothing })), e("p", "note-more", createElement(PersonMark, { name: "周牧远" }), " ", createElement(Time, { at: day(-2), as: "due" }))),
      e("section", "note", e("p", "note-more", createElement(PersonMark, { name: "AlphainO", kind: "agent" }), " ", createElement(Time, { at: ago(9) })),
        e("p", "note-line", ui.say(["受影响的有五种。勺嘴鹬只剩三个可用样本，平均值不可靠，建议逐只列出。", "Five species are affected. Only three samples of the spoon-billed sandpiper are left, so its mean is not reliable; better list each bird."]))),
      createElement(FilterChip, { label: ["只看没解决的讨论", "Unresolved threads only"], count: 2, on: open })),
    createElement(Toolbar, { label: ["任务的操作", "Actions of the task"], along: "column", actions: taskActions() }));
});
