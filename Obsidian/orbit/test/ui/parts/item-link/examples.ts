import { createElement } from "preact";
import type { Child, Example } from "../../../../src/ui/component.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { StateMark } from "../../../../src/ui/parts/state-mark/state-mark.ts";
import { ItemLink } from "../../../../src/ui/parts/item-link/item-link.ts";

const nothing = () => {};
const lines = (width: string, ...kids: Child[]) => createElement("div", { class: "orbit", style: { display: "grid", justifyItems: "start", gap: "6px", width } }, kids);

export const examples: readonly Example[] = [
  { name: ["写在哪里", "Where it is written"], shows: ["rest"], draw: () => sentence(["写在{note}里，规则见{web}。", "Written in {note}; for the rules see {web}."], { note: createElement(ItemLink, { title: "第三章 鸻鹬类", to: "note", onOpen: nothing }), web: createElement(ItemLink, { title: "birdlife.org", to: "web", onOpen: nothing }) }) },
  { name: ["这项任务要等的", "What this task waits for"], shows: ["status"], draw: () => lines("100%",
    createElement(ItemLink, { title: "向保护区申请 2026 年的航拍底图", to: "task", number: "T-107", sign: createElement(StateMark, { state: "in-progress", words: "hidden" }), onOpen: nothing }),
    createElement(ItemLink, { title: "选定封面：涨潮时的黑腹滨鹬群，还是退潮后的脚印", to: "decision", number: "D-12", onOpen: nothing })) },
  { name: ["移除关联的笔记", "Unlink a note"], shows: ["removable"], draw: () => createElement(ItemLink, { title: "东滩潮沟地图", to: "note", onOpen: nothing, onRemove: nothing }) },
  { name: ["笔记已经删除", "The note was deleted"], shows: ["missing"], draw: () => lines("100%", createElement(ItemLink, { title: "物种页模板", to: "note", onOpen: nothing, missing: ["这篇笔记在 12月24日删除了，可以从回收站恢复", "This note was deleted on 24 Dec and can be restored from the trash"] })) },
  { name: ["窄处的长名字", "A long name in a narrow place"], shows: ["long"], draw: () => lines("min(280px, 100%)", createElement(ItemLink, { title: "核对 2026 年秋季环志数据里 312 条缺少环号的记录，能从照片认出的补上，不能确认的标成“待核”", to: "task", number: "T-103", sign: createElement(StateMark, { state: "in-review", words: "hidden" }), hang: true, onOpen: nothing })) },
];
