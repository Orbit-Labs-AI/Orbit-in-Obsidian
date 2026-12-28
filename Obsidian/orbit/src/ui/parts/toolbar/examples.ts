import { createElement } from "preact";
import { state, type Example } from "../../component.ts";
import { Toolbar, type ToolbarAction } from "./toolbar.ts";

const follows = state(false), nothing = () => {};
/** What one can do with a task, the most frequent first. */
export const taskActions = (): readonly ToolbarAction[] => [
  { id: "comment", icon: "message-square", label: ["写评论", "Comment"], onPress: nothing },
  { id: "link", icon: "link", label: ["复制链接", "Copy link"], onPress: nothing },
  { id: "note", icon: "file-text", label: ["打开笔记", "Open the note"], onPress: nothing },
  { id: "follow", icon: "bell", label: ["关注", "Follow"], pressed: follows.value, onPress: () => { follows.value = !follows.peek(); } },
  { id: "history", icon: "history", label: ["查看修改记录", "See the edit history"], onPress: nothing },
  { id: "archive", icon: "archive", label: ["归档", "Archive"], tone: "danger", onPress: nothing },
];
const label = ["任务的操作", "Actions of the task"] as const;
const wide = (width: string, edge: "start" | "end") => createElement("div", { class: "orbit", style: { display: "flex", width } }, createElement(Toolbar, { label, edge, actions: taskActions() }));

export const examples: readonly Example[] = [
  { name: ["靠右的一行：文字出现在左边留好的地方", "A row at the right edge: the words appear in the place kept on the left"], shows: ["rest"], draw: () => wide("100%", "end") },
  { name: ["靠左的一行", "A row at the left edge"], shows: ["rest"], draw: () => wide("100%", "start") },
  { name: ["只有 200 像素宽", "Only 200 pixels wide"], shows: ["folded"], draw: () => wide("200px", "start") },
  { name: ["任务旁边的一列", "The column beside a task"], shows: ["column"], draw: () => createElement("div", { class: "orbit", style: { display: "flex", justifyContent: "flex-end", width: "min(320px, 100%)" } }, createElement(Toolbar, { label, along: "column", actions: taskActions() })) },
  { name: ["菜单里的一列", "The column in a menu"], shows: ["shown"], draw: () => createElement(Toolbar, { label, along: "column", edge: "start", words: "shown", actions: taskActions() }) },
];
