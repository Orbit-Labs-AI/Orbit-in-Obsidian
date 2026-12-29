import { createElement } from "preact";
import { state, type Child, type Example } from "../../../../src/ui/component.ts";
import { asWritten } from "../../../../src/ui/words.ts";
import { EditableWord } from "../../../../src/ui/parts/editable-word/editable-word.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { Advanced } from "../../../../src/ui/parts/advanced/advanced.ts";

const minutes = state("5"), where = state("all"), nothing = () => {};
const often = () => sentence(["每 {every}看一次有没有新内容。", "Looks for something new every {every}."], { every: createElement(EditableWord, { name: ["间隔", "Interval"], change: { value: minutes, options: [{ id: "1", label: ["分钟", "minute"] }, { id: "5", label: ["5 分钟", "5 minutes"] }] } }) });
const skipped = () => sentence(["{which}都会同步，超过 {size} 的除外。", "{which} are synced, except those above {size}."], {
  which: createElement(EditableWord, { name: ["同步哪些文件", "Which files"], change: { value: where, options: [{ id: "all", label: ["所有文件", "All files"] }, { id: "notes", label: ["只有笔记", "Notes only"] }] } }),
  size: createElement(EditableWord, { name: ["最大的文件", "Largest file"], value: asWritten("50 MB"), change: { turn: nothing } }),
});
const page = (...parts: Child[]) => createElement("div", { class: "orbit", style: { display: "grid", gap: "14px" } }, sentence(["这个仓库由 {how} 保持同步。", "This vault is kept in sync by {how}."], { how: createElement(EditableWord, { name: ["同步方式", "Way of syncing"], value: asWritten("Obsidian Sync"), change: { turn: nothing } }) }), parts);
const holds = ["隔多久看一次，哪些文件不同步", "how often it looks, and which files stay out"] as const;

export const examples: readonly Example[] = [
  { name: ["同步的设置，高级收起", "The settings of the sync, with Advanced folded"], shows: ["folded"], draw: () => page(createElement(Advanced, { holds, place: "example:sync" }, often(), skipped())) },
  { name: ["有两项改过", "Two of them were changed"], shows: ["changed"], draw: () => page(createElement(Advanced, { holds, place: "example:changed", changed: 2, onReset: nothing }, often(), skipped())) },
  { name: ["打开：同一栏，同样的字", "Open: the same column, the same type"], shows: ["open"], draw: () => page(createElement(Advanced, { holds, place: "example:open-advanced", changed: 2, onReset: nothing }, often(), skipped())) },
];
