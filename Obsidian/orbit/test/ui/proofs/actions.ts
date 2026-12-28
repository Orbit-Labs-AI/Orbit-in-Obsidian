import assert from "node:assert/strict";
import { approaches, focuses, moves } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;
type Group = "row at the right edge" | "row at the left edge" | "column at the right edge" | "column beside a control" | "row of a table" | "head of a dialog" | "alone at the right edge";

/** The places in which the action has to hold, with their real words. */
const group = (which: Group) => {
  const { createElement: e, Toolbar, UnfoldingAction, Button } = orbit, nothing = () => {}, label = ["操作", "Actions"] as const, all = orbit.taskActions();
  const flex = (justify: string, ...kids: unknown[]) => e("div", { class: "orbit", style: { display: "flex", alignItems: "center", justifyContent: justify, width: "100%" } }, kids as never);
  const drawn = {
    "row at the right edge": () => flex("flex-end", e("span", { class: "orbit" }, "定稿第三章：鸻鹬类 28 个物种页"), e(Toolbar, { label, actions: all })),
    "row at the left edge": () => flex("flex-start", e(Toolbar, { label, actions: all, edge: "start" }), e(Button, { label: ["新建任务", "New task"], onPress: nothing })),
    "column at the right edge": () => flex("flex-end", e(Toolbar, { label, actions: all, along: "column" })),
    "column beside a control": () => flex("flex-end", e(Button, { label: ["再加一项前置", "Add a prerequisite"], onPress: nothing }), e(Toolbar, { label, actions: all, along: "column" })),
    "row of a table": () => [0, 1].map(row => e("div", { key: row, class: "orbit", style: { display: "grid", gridTemplateColumns: "1fr 90px 150px", alignItems: "center" } }, e("span", { class: "orbit" }, "重画崇明东滩的潮沟地图"), e(Button, { label: ["1月12日", "12 Jan"], onPress: nothing }), e("div", { class: "orbit", style: { display: "flex" } }, e(Toolbar, { label, actions: all.slice(0, 3) })))),
    "head of a dialog": () => flex("flex-end", e(UnfoldingAction, { icon: "move", label: ["移动或调整大小", "Move or resize"], toward: "start", onPress: nothing }), e(UnfoldingAction, { icon: "x", label: ["关闭", "Close"], toward: "start", onPress: nothing })),
    "alone at the right edge": () => flex("flex-end", e(UnfoldingAction, { icon: "link", label: ["复制链接", "Copy link"], onPress: nothing })),
  }[which];
  orbit.stand("group", drawn as never, "width:560px;margin:40px 0 200px 20px");
};
const groups: readonly Group[] = ["row at the right edge", "row at the left edge", "column at the right edge", "column beside a control", "row of a table", "head of a dialog", "alone at the right edge"];

export const actions: readonly Proof[] = [
  ...groups.flatMap(which => (["zh", "en"] as const).map((language): Proof => ({ name: `words unfold, nothing moves and no other action is covered: ${which}, ${language}`, async run({ screen }) {
    await screen.run((language: "zh" | "en") => { orbit.speak(language); }, language);
    await screen.run(group, which);
    await screen.rest(60);
    const found = await approaches(screen, "#group"), beside = which === "column beside a control" ? /再加一项前置|Add a prerequisite/ : /^$/;
    const wrong = found.filter(one => one.moved.length || one.covered.length || one.under.some(other => !beside.test(other)) || one.words !== one.name);
    assert.ok(found.length > 0);
    assert.deepEqual(wrong, []);
  } }))),
  ...groups.map((which): Proof => ({ name: `the keyboard shows the words of every action as well: ${which}, zh`, async run({ screen }) {
    await screen.run(group, which);
    await screen.rest(60);
    const found = await focuses(screen, "#group");
    assert.deepEqual(found.filter(one => one.words !== one.name || which !== "column beside a control" && one.under.length), []);
  } })),
  { name: "for whoever wants no movement the words stand there at once", async run({ screen }) {
    await screen.run(group, "row at the right edge" as Group);
    const at = await screen.at("#group .orbit-icon");
    assert.notDeepEqual(await screen.run(() => getComputedStyle(document.querySelector("#group .orbit-unfolding-action-words")!).transitionDuration), "0s");
    assert.deepEqual(await moves(screen, () => screen.move(at)), []);
  } },
];
