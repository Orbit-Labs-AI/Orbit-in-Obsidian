import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
const seen = (screen: Screen) => screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-disclosure-body")].map(body => !body.hidden && body.getClientRects().length > 0));

export const folds: readonly Proof[] = [
  { name: "a fold opens by pointer and keyboard, holds nothing before it was open, and keeps what was typed when it is folded again", async run({ screen }) {
    await screen.run(() => { const text = orbit.state(""); orbit.stand("fold", () => orbit.createElement(orbit.Disclosure, { title: ["更多", "More"] }, orbit.createElement(orbit.TextField, { label: ["说明", "Note"], value: text }))); });
    const inside = () => screen.run(() => document.querySelectorAll("#fold input").length);
    assert.deepEqual([await seen(screen), await inside()], [[false], 0]);
    await screen.key("Tab");
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual([await seen(screen), await screen.run(() => document.activeElement!.getAttribute("aria-expanded"))], [[true], "true"]);
    await screen.key("Tab");
    await screen.type("留着");
    await screen.click(await screen.at(".orbit-disclosure-title"));
    await screen.rest(40);
    assert.deepEqual([await seen(screen), await screen.run(() => document.querySelector<HTMLInputElement>("#fold input")!.value)], [[false], "留着"]);
    await screen.key("Tab");
    assert.equal(await screen.run(() => document.activeElement!.closest(".orbit-disclosure-body")), null, "what is folded is no stop");
  } },
  { name: "it is remembered by its name while the program runs, and opens when the view says so", async run({ screen }) {
    const stand = () => screen.run(() => { const found = orbit.state(false); Object.assign(window, { found }); orbit.stand("page", () => [orbit.createElement(orbit.Disclosure, { title: ["甲", "A"], place: "proof:a" }, orbit.createElement(orbit.Chip, { label: ["里面", "Inside"] })), orbit.createElement(orbit.Advanced, { holds: ["乙的设置。", "Settings of B."], open: found }, orbit.createElement(orbit.Chip, { label: ["里面", "Inside"] }))]); });
    await stand();
    await screen.click(await screen.at(".orbit-disclosure-title"));
    await screen.run(() => { orbit.clear(); });
    await stand();
    assert.deepEqual(await seen(screen), [true, false]);
    await screen.run(() => { (window as unknown as { found: { value: boolean } }).found.value = true; });
    await screen.rest(40);
    assert.deepEqual(await seen(screen), [true, true]);
  } },
  { name: "Advanced stands on the lines of the page around it, counts what was changed, resets without folding, and isn't there when nothing is inside", async run({ screen }) {
    await screen.run(() => {
      const changed = orbit.state(2), { createElement: e, Advanced, Chip, sentence } = orbit;
      orbit.stand("settings", () => [sentence(["上面的一句。", "A sentence above."], {}), e(Advanced, { holds: ["隔多久看一次。", "How often it looks."], changed: changed.value, onReset: () => { changed.value = 0; }, place: "proof:reset" }, sentence(["里面的一句。", "A sentence inside."], {})), e(Advanced, { holds: ["空的。", "Empty."] }, null, false, [])], "padding:20px;width:600px");
    });
    await screen.click(await screen.at(".orbit-disclosure-title"));
    await screen.rest(40);
    const lefts = await screen.run(() => [...document.querySelectorAll("#settings .orbit-sentence-pattern, #settings .orbit-disclosure-title > span:first-child, #settings .orbit-disclosure-note")].map(element => { const range = document.createRange(); range.selectNodeContents(element); return Math.round(range.getBoundingClientRect().left); }));
    assert.deepEqual([lefts.length, new Set(lefts).size], [4, 1], "one left edge");
    const count = () => screen.run(() => [document.querySelectorAll(".orbit-disclosure").length, document.querySelector(".orbit-disclosure .orbit-chip")?.textContent ?? null]);
    assert.deepEqual(await count(), [1, "2 项改过"]);
    await screen.click(await screen.at(".orbit-disclosure-head > .orbit-unfolding-action"));
    await screen.rest(40);
    assert.deepEqual([await count(), await seen(screen)], [[1, null], [true]]);
  } },
  { name: "at 360 px a Disclosure keeps its heading, arrow and number on one line and puts a beside action below", async run({ screen }) {
    await screen.size(360, 640, true);
    await screen.run(() => {
      const { createElement: e, Disclosure, Button } = orbit;
      orbit.speak("en");
      orbit.stand("narrow-fold", () => e(Disclosure, {
        title: ["后续任务", "Dependent tasks"],
        summary: ["1", "1"],
        action: e(Button, { icon: "plus", label: ["添加后续任务", "Add a task that follows"], onPress: () => {} }),
      }, e("p", { class: "orbit" }, "Order the paper")), "width:320px;padding:20px");
    });
    await screen.rest(40);
    const narrow = await screen.run(() => {
      const head = document.querySelector<HTMLElement>("#narrow-fold .orbit-disclosure-head")!;
      const title = head.querySelector<HTMLElement>(".orbit-disclosure-title > span:first-child")!.getBoundingClientRect();
      const sign = head.querySelector<HTMLElement>(".orbit-disclosure-sign")!.getBoundingClientRect();
      const chip = head.querySelector<HTMLElement>(".orbit-chip")!.getBoundingClientRect();
      const action = head.querySelector<HTMLElement>(".orbit-button")!.getBoundingClientRect();
      const mid = (r: DOMRect) => r.top + r.height / 2;
      return {
        titleSignDelta: Math.round(Math.abs(mid(title) - mid(sign))),
        titleChipDelta: Math.round(Math.abs(mid(title) - mid(chip))),
        actionBelow: action.top >= Math.max(title.bottom, sign.bottom, chip.bottom) - 2,
        overflow: head.scrollWidth > head.clientWidth + 1,
      };
    });
    assert.ok(narrow.titleSignDelta <= 4, `heading and arrow stay on one line: ${JSON.stringify(narrow)}`);
    assert.ok(narrow.titleChipDelta <= 4, `heading and count stay on one line: ${JSON.stringify(narrow)}`);
    assert.equal(narrow.actionBelow, true, `action goes below at 360 px: ${JSON.stringify(narrow)}`);
    assert.equal(narrow.overflow, false, `no horizontal overflow: ${JSON.stringify(narrow)}`);

    await screen.size(1100, 760, false);
    await screen.run(() => { document.querySelector<HTMLElement>("#narrow-fold")!.style.width = "640px"; });
    await screen.rest(40);
    const wide = await screen.run(() => {
      const head = document.querySelector<HTMLElement>("#narrow-fold .orbit-disclosure-head")!;
      const title = head.querySelector<HTMLElement>(".orbit-disclosure-title > span:first-child")!.getBoundingClientRect();
      const action = head.querySelector<HTMLElement>(".orbit-button")!.getBoundingClientRect();
      const mid = (r: DOMRect) => r.top + r.height / 2;
      return { sameLine: Math.abs(mid(title) - mid(action)) <= 4 };
    });
    assert.equal(wide.sameLine, true, `wide layout keeps action beside heading: ${JSON.stringify(wide)}`);
  } },
  { name: "Advanced wraps its Reset action inside 328 px at phone width and 20 px English type without horizontal spill", async run({ screen }) {
    await screen.size(360, 760, true);
    await screen.run(() => {
      orbit.speak("en");
      document.body.style.setProperty("--font-text-size", "20px");
      const { createElement: e, Advanced, sentence } = orbit;
      orbit.stand("adv-narrow", () => e(Advanced, {
        holds: ["隔多久看一次。", "How often it checks for changes."],
        changed: 1,
        onReset: () => {},
      }, sentence(["里面的一句。", "A sentence inside."], {})), "width:328px");
    });
    await screen.rest(60);
    const geo = await screen.run(() => {
      const box = document.querySelector<HTMLElement>("#adv-narrow")!;
      const root = box.querySelector<HTMLElement>(".orbit-root")!;
      const action = box.querySelector<HTMLElement>(".orbit-disclosure-head > .orbit-unfolding-action")!;
      const br = box.getBoundingClientRect(), ar = action.getBoundingClientRect();
      return {
        rootSpill: Math.round(root.scrollWidth - box.clientWidth),
        actionRightOver: Math.round(ar.right - br.right),
        actionW: Math.round(ar.width),
        boxW: Math.round(br.width),
      };
    });
    await screen.run(() => { document.body.style.removeProperty("--font-text-size"); });
    assert.ok(geo.rootSpill <= 1 && geo.actionRightOver <= 1, `Advanced Reset must fit 328 px without spill: ${JSON.stringify(geo)}`);
  } },
];
