import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { toast } from "../../../../src/ui/parts/toast/toast.ts";
import { FootLine } from "../../../../src/ui/parts/foot-line/foot-line.ts";

const sum = () => sentence(["200 项任务，8 项逾期，3 项在等别人。", "200 tasks, 8 overdue, 3 waiting for somebody."], {}, "side");

export const examples: readonly Example[] = [
  { name: ["看板的最后一行", "The last line of the board"], shows: ["rest"], draw: () => createElement(FootLine, {}, sum()) },
  { name: ["归档以后：说明和撤销在同一行", "After archiving: what happened and its Undo, in the same line"], shows: ["said"], press: true, draw: ground => [
    createElement(Button, { icon: "archive", label: ["归档这项任务", "Archive this task"], onPress: () => { toast(ground, { text: ["已归档“重画崇明东滩的潮沟地图”。", "Archived 重画崇明东滩的潮沟地图."], action: { label: ["撤销", "Undo"], onPress: () => {} } }); } }),
    createElement(FootLine, {}, sum()),
  ] },
];
