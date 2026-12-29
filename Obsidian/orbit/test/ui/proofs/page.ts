import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

export const pages: readonly Proof[] = [
  { name: "a heading that is cut is a stop for the keys and says its whole name there; one that has room is none", async run({ screen }) {
    const name = "一个很长的名称".repeat(5), at = () => screen.run(() => [document.activeElement!.tagName, ...[...document.querySelectorAll(".orbit-layer")].map(one => one.textContent)]);
    await screen.run((name: string) => {
      const { createElement: e, Button, Page, state } = orbit, wide = state(500);
      Object.assign(window, { wide });
      orbit.stand("view", () => e("div", { style: { inlineSize: `${wide.value}px`, blockSize: "300px" } }, e(Page, { title: [name, name], tools: e(Button, { label: ["新建", "New"], onPress: () => {} }) })));
    }, name);
    await screen.rest(60);
    await screen.key("Tab");
    await screen.rest(160);
    assert.deepEqual(await at(), ["H2", name]);
    await screen.key("Tab");
    await screen.rest(160);
    assert.deepEqual(await at(), ["BUTTON"]);
    await screen.size(2200, 800);
    await screen.run(() => { (window as unknown as { wide: { value: number } }).wide.value = 2000; });
    await screen.rest(60);
    await screen.key("Shift+Tab");
    assert.notEqual((await at())[0], "H2");
  } },
];
