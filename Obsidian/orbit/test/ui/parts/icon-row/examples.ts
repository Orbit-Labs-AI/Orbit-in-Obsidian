import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { IconRow, type IconChoice } from "../../../../src/ui/parts/icon-row/icon-row.ts";

/** The folders of a station that rings migratory birds. */
const folders: readonly IconChoice[] = [
  { id: "Stations", icon: "flag", label: ["站点", "Stations"] }, { id: "Species", icon: "star", label: ["鸟种档案", "Species"] },
  { id: "Rings", icon: "tag", label: ["环号", "Rings"] }, { id: "Weather", icon: "calendar", label: ["天气", "Weather"] },
  { id: "Volunteers", icon: "users", label: ["志愿者", "Volunteers"] }, { id: "Reports", icon: "file-text", label: ["年度报告", "Yearly reports"] },
  { id: "Photos", icon: "download", label: ["照片", "Photos"] }, { id: "Maps", icon: "globe", label: ["路线图", "Maps"] },
  { id: "Equipment", icon: "settings", label: ["器材", "Equipment"] }, { id: "Letters", icon: "inbox", label: ["来信", "Letters"] },
];
const plain = folders.slice(0, 5).map(({ id, label }) => ({ id, label }));
const none = state<string | null>(null), one = state<string | null>("Species"), wide = state<string | null>(null), narrow = state<string | null>(null);
const row = (choices: readonly IconChoice[], chosen: typeof none, width: string) => () => createElement("div", { class: "orbit", style: { display: "flex", width } },
  createElement(IconRow, { label: ["资料的文件夹", "Folders of the pane Files"], choices, chosen: chosen.value, onChoose: id => { chosen.value = id; } }));

export const examples: readonly Example[] = [
  { name: ["都放得下", "All have room"], shows: ["rest"], draw: row(folders.slice(0, 5), none, "100%") },
  { name: ["只看一个文件夹", "Only one folder is shown"], shows: ["chosen"], draw: row(folders.slice(0, 5), one, "100%") },
  { name: ["没有选过图标的文件夹", "Folders for which nobody has chosen an icon"], shows: ["letters"], draw: row(plain, wide, "100%") },
  { name: ["只有 200 像素宽", "Only 200 pixels wide"], shows: ["more"], draw: row(folders, narrow, "200px") },
];
