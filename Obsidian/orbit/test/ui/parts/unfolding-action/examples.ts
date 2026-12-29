import { createElement } from "preact";
import { state, type Child, type Example } from "../../../../src/ui/component.ts";
import type { Words } from "../../../../src/ui/words.ts";
import { UnfoldingAction } from "../../../../src/ui/parts/unfolding-action/unfolding-action.ts";

const link: Words = ["复制链接", "Copy link"], archive: Words = ["归档", "Archive"];
const nothing = () => {}, follows = state(true);
const line = (...kids: Child[]) => createElement("div", { class: "orbit", style: { display: "flex", gap: "4px" } }, kids);

export const examples: readonly Example[] = [
  { name: ["标题旁边的一个操作", "One action beside a title"], shows: ["rest"], draw: () => line(createElement(UnfoldingAction, { icon: "link", label: link, onPress: nothing })) },
  { name: ["地方宽敞时文字一直在", "Where there is room, the words stand there"], shows: ["shown", "pressed"], draw: () => line(
    createElement(UnfoldingAction, { icon: "plus", label: ["新建任务", "New task"], words: "shown", tone: "here", onPress: nothing }),
    createElement(UnfoldingAction, { icon: "bell", label: ["关注这项任务", "Follow this task"], words: "shown", pressed: follows.value, onPress: () => { follows.value = !follows.peek(); } })) },
  { name: ["正在备份", "The backup is running"], shows: ["busy"], press: true, draw: () => line(
    createElement(UnfoldingAction, { icon: "upload", label: ["现在备份", "Back up now"], words: "shown", onPress: () => new Promise(() => {}) })) },
  { name: ["还不能归档，原因在提示里", "Cannot be archived yet; the hint says why"], shows: ["blocked"], draw: () => line(
    createElement(UnfoldingAction, { icon: "archive", label: archive, blocked: ["还有 3 个子任务没有完成", "3 subtasks are not done yet"], onPress: nothing })) },
];
