import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

/** Path and Property list: what says where a thing belongs and what is known of it. */
export const facts: readonly Proof[] = [
  { name: "a path keeps its project and its last steps, opens the middle in place, and each step leads there by key and press", async run({ screen }) {
    await screen.run(() => {
      const went: string[] = [];
      Object.assign(window, { went });
      orbit.stand("path", () => orbit.createElement(orbit.Path, { most: 1, steps: ["a", "b", "c", "d"].map(id => ({ id, name: [`第${id}级`, `Step ${id}`] as const, onOpen: (beside: boolean) => { went.push(id + (beside ? " beside" : "")); } })) }));
    });
    const said = () => [...document.querySelectorAll(".orbit-path-step")].map(step => step.textContent);
    assert.deepEqual(await screen.run(said), ["第a级", "第d级"]);
    await screen.key("Tab"); await screen.key("Enter"); await screen.key("Tab"); await screen.key("Enter");
    await screen.rest(20);
    assert.deepEqual(await screen.run(said), ["第a级", "第b级", "第c级", "第d级"]);
    await screen.click(await screen.at(".orbit-path-step", 2));
    assert.deepEqual(await screen.run(() => (window as unknown as { went: string[] }).went), ["a", "c"]);
  } },
  { name: "the focus is not lost when the middle of a path opens", async run({ screen }) {
    await screen.run(() => { orbit.stand("path", () => orbit.createElement(orbit.Path, { most: 1, steps: ["a", "b", "c"].map(id => ({ id, name: [`第${id}级`, `Step ${id}`] as const, onOpen: () => {} })) })); });
    await screen.run(() => document.querySelector<HTMLElement>(".orbit-path-more")!.focus());
    await screen.key("Enter");
    await screen.rest(30);
    assert.equal(await screen.run(() => document.activeElement!.textContent), "第b级");
  } },
  { name: "each property is read with its name, changed in place, and says without hovering why it cannot be changed", async run({ screen }) {
    await screen.run(() => {
      const who = orbit.state("a"), options = [{ id: "a", label: ["沈以宁", "Yining"] as const }, { id: "b", label: ["林澈", "Che"] as const }];
      orbit.stand("facts", () => orbit.createElement(orbit.PropertyList, { label: ["任务", "Task"], properties: [
        { id: "who", name: ["负责人", "Assignee"], change: { options, value: who } },
        { id: "often", name: ["频率", "How often"], value: ["每天", "Daily"], change: { turn: () => {} }, locked: ["团队规则定的", "Set by the team"] },
        { id: "none", name: ["评审", "Review"], draw: null },
      ] }));
    });
    const words = () => [...document.querySelectorAll("#facts [role=button]")].map(word => word.getAttribute("aria-labelledby")!.split(" ").map(id => document.getElementById(id)!.textContent).join(""));
    assert.deepEqual(await screen.run(words), ["负责人：沈以宁", "频率：每天"]);
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll("#facts dd")].map(value => (value as HTMLElement).innerText.trim().replace(/\n+/g, "\n"))), ["沈以宁", "每天\n团队规则定的", ""]);
    await screen.key("Tab"); await screen.key("Enter"); await screen.rest(30); await screen.key("ArrowDown"); await screen.key("Enter"); await screen.rest(300);
    assert.deepEqual([(await screen.run(words))[0], await screen.run(() => document.activeElement!.closest("#facts") !== null)], ["负责人：林澈", true]);
  } },
];
