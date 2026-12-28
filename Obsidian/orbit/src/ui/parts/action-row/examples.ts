import { createElement } from "preact";
import type { Example } from "../../component.ts";
import { Button } from "../button/button.ts";
import { ActionRow } from "./action-row.ts";

const quiet = () => {};
export const examples: readonly Example[] = [
  { name: ["一项任务现在能做的事", "What can be done with a task now"], shows: ["rest"], draw: () => createElement(ActionRow, { label: ["可以做的事", "What can be done"] },
    createElement(Button, { icon: "check", label: ["完成", "Done"], tone: "main", onPress: quiet }), createElement(Button, { icon: "send", label: ["提交验收", "Submit for acceptance"], onPress: quiet }), createElement(Button, { icon: "plus", label: ["添加", "Add"], onPress: quiet })) },
];
