import { createElement } from "preact";
import type { Child, Example } from "../../../../src/ui/component.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";

const nothing = () => {};
const line = (width: string, ...kids: Child[]) => createElement("div", { class: "orbit", style: { display: "flex", flexWrap: "wrap", gap: "6px", width } }, kids);

export const examples: readonly Example[] = [
  { name: ["写完一项决策：一个主要按钮，一条退路", "A decision is written: one main button, one way out"], shows: ["main", "rest"], draw: () => line("100%",
    createElement(Button, { label: ["发起投票", "Start the vote"], tone: "main", onPress: nothing }),
    createElement(Button, { label: ["先存为草稿", "Keep as a draft"], onPress: nothing })) },
  { name: ["确认删除", "Confirming a deletion"], shows: ["danger"], draw: () => line("100%",
    createElement(Button, { label: ["删除 3 条评论", "Delete 3 comments"], tone: "danger", onPress: nothing }),
    createElement(Button, { label: ["留着", "Keep them"], onPress: nothing })) },
  { name: ["正在保存，宽度不变", "Saving, as wide as before"], shows: ["busy"], press: true, draw: () => line("100%",
    createElement(Button, { label: ["保存", "Save"], tone: "main", onPress: () => new Promise(() => {}) })) },
  { name: ["还缺东西", "Something is missing"], shows: ["blocked"], draw: () => line("100%",
    createElement(Button, { label: ["发起投票", "Start the vote"], tone: "main", blocked: ["至少写两个选项", "Write at least two options"], onPress: nothing })) },
  { name: ["窄处的长文字", "Long words in a narrow place"], shows: ["long"], draw: () => line("190px",
    createElement(Button, { icon: "refresh-cw", label: ["用昨天 23:40 的备份恢复整个文件夹", "Restore the whole folder from yesterday’s backup of 23:40"], onPress: nothing })) },
];
