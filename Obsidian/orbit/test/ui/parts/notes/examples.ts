import { uiWords } from "../../../../src/contracts/ui.ts";
import { Button, h, notes, pair, popover, state, type Example } from "../../../../src/ui/index.ts";

const linked = state<readonly string[]>([]);
const label = uiWords.findNote;
export const examples: readonly Example[] = [{
  name: pair(label), shows: ["rest"], press: true,
  draw: () => h(Button, { label: pair(label), onPress: popover({ title: pair(label), head: "heard", draw: close =>
    notes({ label, linked: () => linked.value, onApply: paths => { linked.value = linked.peek().concat(paths); } }, close) }) }),
}];
