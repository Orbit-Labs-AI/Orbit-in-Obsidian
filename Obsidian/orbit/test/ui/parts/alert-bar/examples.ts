import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { AlertBar } from "../../../../src/ui/parts/alert-bar/alert-bar.ts";

const nothing = () => {};

export const examples: readonly Example[] = [
  { name: ["新来的评论在下面", "New comments further down"], shows: ["rest"], draw: () =>
    createElement(AlertBar, { icon: "message-square", text: ["又来了 2 条评论。", "2 more comments have come in."], exits: [{ label: ["看最新的", "Go to the latest"], onPress: nothing }] }) },
  { name: ["同步少了一项设置", "A setting of the sync is off"], shows: ["warn"], draw: () =>
    createElement(AlertBar, { tone: "warn", text: ["Obsidian Sync 不会带上任务和评论，因为这台设备没有打开“同步所有其他类型的文件”。", "Obsidian Sync leaves out tasks and comments, because “Sync all other types” is off on this device."], exits: [{ label: ["打开同步设置", "Open the sync settings"], onPress: nothing }] }) },
  { name: ["决策建好了，链接没有写进笔记", "The decision exists, but its link is not in the note"], shows: ["crit"], draw: () =>
    createElement(AlertBar, { tone: "crit", text: ["决策已经建好，但链接没能写进笔记“鸻鹬类年度计数”。不用再建一次。", "The decision is there, but its link could not be written into the note 鸻鹬类年度计数. Do not create it again."], exits: [{ label: ["再写一次", "Write it again"], onPress: nothing }, { label: ["复制链接", "Copy the link"], onPress: nothing }] }) },
  { name: ["Agent 正在改这一页", "An agent is changing this page"], shows: ["ai"], draw: () =>
    createElement(AlertBar, { tone: "ai", icon: "pencil", text: ["AlphainO 正在补全 28 个物种页的图注。", "AlphainO is adding the captions of 28 species pages."], exits: [{ label: ["让它停下", "Stop it"], onPress: nothing }] }) },
  { name: ["有新版本", "A new version"], shows: ["dismissed"], draw: () =>
    createElement(AlertBar, { icon: "download", text: ["Orbit 有新版本，下次启动时会换上。", "There is a new version of Orbit. It is used from the next start on."], onDismiss: nothing }) },
];
