import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { ActionRow } from "../../../../src/ui/parts/action-row/action-row.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";
import { Diff } from "../../../../src/ui/parts/diff/diff.ts";
import { Pair } from "../../../../src/ui/parts/pair/pair.ts";

const before = "周二上午 10 点在图书馆集合，带上十二月的计数表。", after = "周三下午 2 点在图书馆集合，带上十二月的计数表。", nothing = () => {};
const said = (text: string) => createElement("p", { class: "orbit", style: { margin: 0 } }, text);
const take = (label: readonly [string, string]) => createElement(ActionRow, { label }, createElement(Button, { label, onPress: nothing }));

export const examples: readonly Example[] = [
  { name: ["两台设备改了同一处", "Two devices changed one passage"], shows: ["rest"], beside: true, draw: () => createElement(Pair, {
    label: ["两个版本", "Two versions"],
    first: { head: said("平板 · 今天 14:02"), body: createElement(Diff, { before, after, alone: "before" }), act: take(["采用平板的版本", "Use Tablet's version"]) },
    second: { head: said("手机 · 今天 14:05"), body: createElement(Diff, { before, after, alone: "after" }), act: take(["采用手机的版本", "Use Phone's version"]) },
  }) },
  { name: ["只能看", "Only to be read"], shows: ["read"], draw: () => createElement("div", { class: "orbit", style: { width: "min(340px, 100%)" } }, createElement(Pair, {
    label: ["两个版本", "Two versions"], first: { head: said("平板"), body: said(before) }, second: { head: said("手机"), body: said(after) },
  })) },
];
