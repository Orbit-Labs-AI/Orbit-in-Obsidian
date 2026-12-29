import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { samples } from "../../../../src/modules/ui/theme.ts";
import { Segmented } from "../../../../src/ui/parts/segmented/segmented.ts";
import { WindowSample } from "../../../../src/ui/parts/window-sample/window-sample.ts";

const layout = state("contents"), week = state("mon"), sync = state("both"), search = state("words"), look = state("own");

export const examples: readonly Example[] = [
  { name: ["看板的布局", "The layout of the board"], shows: ["rest"], draw: () => createElement(Segmented, { label: ["布局", "Layout"], value: layout, options: [
    { id: "contents", label: ["目录", "Contents"], icon: "list-tree" }, { id: "table", label: ["表格", "Table"], icon: "table-2" }, { id: "columns", label: ["分列", "Columns"], icon: "columns-3" }, { id: "graph", label: ["依赖图", "Dependency graph"], icon: "workflow" },
  ] }) },
  { name: ["同步方式，每一项都说明后果", "The sync method, each with what follows from it"], shows: ["column"], draw: () => createElement(Segmented, { label: ["同步方式", "Sync method"], value: sync, along: "column", options: [
    { id: "both", label: ["Obsidian Sync 和 Git", "Obsidian Sync and Git"], note: ["设备之间由 Obsidian Sync 同步；Git 在后台把每次修改备份到 GitHub，并留下历史。", "Obsidian Sync keeps the devices in step; Git backs up every change to GitHub in the background and keeps the history."] },
    { id: "sync", label: ["只用 Obsidian Sync", "Obsidian Sync only"], note: ["旧版本也只在那里。", "Old versions are only there."] },
    { id: "git", label: ["只用 Git", "Git only"], note: ["设备之间经 GitHub 同步。", "The devices are kept in step through GitHub."] },
  ] }) },
  { name: ["设置里的两项选一", "One of two in the settings"], shows: ["well"], draw: () => createElement(Segmented, { label: ["一周的第一天", "First day of the week"], value: week, along: "well", options: [
    { id: "mon", label: ["周一", "Monday"] }, { id: "sun", label: ["周日", "Sunday"] },
  ] }) },
  { name: ["窗口用哪种外观", "Which look the window has"], shows: ["pictures"], draw: () => createElement(Segmented, { label: ["窗口的外观", "Look of the window"], value: look, along: "pictures", options: [
    { id: "own", label: ["我的主题“Minimal”", "My theme “Minimal”"], picture: createElement(WindowSample, {}) },
    { id: "orbit", label: ["Orbit 的外观，有浅色和深色", "Orbit's own look, light and dark"], picture: createElement(WindowSample, { colors: samples.light }) },
  ] }) },
  { name: ["语义搜索还没有准备好", "Semantic search is not ready yet"], shows: ["blocked"], draw: () => createElement(Segmented, { label: ["搜索方式", "Kind of search"], value: search, options: [
    { id: "words", label: ["原词", "Exact words"], count: 12 }, { id: "meaning", label: ["语义", "Meaning"], blocked: ["索引还在建立，大约还要 3 分钟", "The index is still being built, for about 3 minutes"] },
  ] }) },
];
