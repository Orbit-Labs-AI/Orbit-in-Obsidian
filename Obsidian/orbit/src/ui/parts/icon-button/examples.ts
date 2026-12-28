import { createElement } from "preact";
import type { Child, Example } from "../../component.ts";
import type { Words } from "../../words.ts";
import { IconButton } from "./icon-button.ts";

const comment: Words = ["写评论", "Comment"], link: Words = ["复制链接", "Copy link"], archive: Words = ["归档这个项目", "Archive this project"];
const nothing = () => {};
const line = (...kids: Child[]) => createElement("div", { class: "orbit", style: { display: "flex", gap: "4px" } }, kids);
const track = (...kids: Child[]) => createElement("div", { class: "orbit", style: { display: "grid", justifyItems: "end", gap: "4px" } }, kids);

export const examples: readonly Example[] = [
  { name: ["右侧一列，文字向左展开", "A column on the right; words unfold to the left"], shows: ["rest"], draw: () => track(
    createElement(IconButton, { icon: "message-square", label: comment, toward: "start", onPress: nothing }),
    createElement(IconButton, { icon: "link", label: link, toward: "start", onPress: nothing }),
    createElement(IconButton, { icon: "archive", label: archive, toward: "start", tone: "danger", onPress: nothing })) },
  { name: ["文字一直可见", "Words always shown"], shows: ["shown", "pressed"], draw: () => line(
    createElement(IconButton, { icon: "check", label: ["保存", "Save"], words: "shown", tone: "strong", onPress: nothing }),
    createElement(IconButton, { icon: "link", label: link, words: "shown", pressed: true, onPress: nothing })) },
  { name: ["正在执行", "Busy"], shows: ["busy"], press: true, draw: () => line(
    createElement(IconButton, { icon: "check", label: ["保存", "Save"], words: "shown", onPress: () => new Promise(() => {}) })) },
  { name: ["暂时不能用", "Not usable now"], shows: ["blocked"], draw: () => line(
    createElement(IconButton, { icon: "archive", label: archive, words: "shown", blocked: ["还有 3 个任务没有完成", "3 tasks are not done yet"], onPress: nothing })) },
];
