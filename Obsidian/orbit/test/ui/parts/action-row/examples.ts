import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";
import { ActionRow } from "../../../../src/ui/parts/action-row/action-row.ts";

const quiet = () => {};
export const examples: readonly Example[] = [
  { name: ["一项任务现在能做的事", "What can be done with a task now"], shows: ["rest"], draw: () => createElement(ActionRow, { label: ["可以做的事", "What can be done"] },
    createElement(Button, { icon: "check", label: ["完成", "Done"], tone: "main", onPress: quiet }), createElement(Button, { icon: "send", label: ["提交验收", "Submit for acceptance"], onPress: quiet }), createElement(Button, { icon: "plus", label: ["添加", "Add"], onPress: quiet })) },
  { name: ["一段讨论的顶行", "The top line of a thread"], shows: ["end"], draw: () => createElement(ActionRow, { label: ["可以做的事", "What can be done"], end: createElement(Button, { icon: "check", label: ["解决", "Resolve"], onPress: quiet }) },
    createElement(Button, { icon: "arrow-left", label: ["回到这篇笔记的全部讨论", "All threads on this note"], onPress: quiet })) },
];
