import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { WindowSketch, type SketchPanel } from "../../../../src/ui/parts/window-sketch/window-sketch.ts";

const files: SketchPanel = { name: ["文件列表", "Files"], icon: "folder" }, search: SketchPanel = { name: ["搜索", "Search"], icon: "search" };
const inbox: SketchPanel = { name: ["收件箱", "Inbox"], icon: "inbox" }, outline: SketchPanel = { name: ["大纲", "Outline"], icon: "list-tree" };
const notes: SketchPanel = { name: ["你开着的笔记", "Your open notes"] };

export const examples: readonly Example[] = [
  { name: ["现在的窗口", "The window as it is"], shows: ["rest"], draw: () => createElement(WindowSketch, {
    label: ["现在的窗口", "The window as it is"], left: { groups: [[files, search]] }, middle: { groups: [[notes]] }, right: { groups: [[inbox]] },
  }) },
  { name: ["写作时的窗口", "The window for writing"], shows: ["changed"], draw: () => createElement(WindowSketch, {
    label: ["写作时的窗口", "The window for writing"],
    left: { groups: [[files, { ...search, is: "new" }], [{ name: ["书签", "Bookmarks"], icon: "bookmark-plus", is: "gone" }]] },
    middle: { groups: [[notes, { name: ["第三章 鸻鹬类的迁徙路线", "Chapter 3: How waders migrate"], is: "new" }]] },
    right: { groups: [[inbox, { ...outline, is: "new" }]] },
  }) },
  { name: ["看板旁边的收件箱", "The inbox beside the board"], shows: ["groups"], draw: () => createElement(WindowSketch, {
    label: ["看板旁边的收件箱", "The inbox beside the board"],
    left: { groups: [[files]], folded: true }, middle: { groups: [[{ name: ["看板", "Board"], icon: "square-kanban", is: "new" }]] }, right: { groups: [[inbox], [outline, { name: ["标签", "Tags"], icon: "tag" }]] },
  }) },
  { name: ["另一台电脑上开着的笔记", "Notes open on another computer"], shows: ["middle"], draw: () => createElement(WindowSketch, {
    label: ["另一台电脑上开着的笔记", "Notes open on another computer"],
    middle: { groups: [[notes, { name: ["每周计划", "Weekly plan"], is: "new" }, { name: ["旧的观察记录", "Old field notes"], is: "missing" }]] },
  }) },
];
