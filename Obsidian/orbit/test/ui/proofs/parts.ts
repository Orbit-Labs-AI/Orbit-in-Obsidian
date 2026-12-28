import assert from "node:assert/strict";
import { approaches, remains, unfolds } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import { openIt, view } from "./dialog.ts";

declare const orbit: Bench;

export const parts: readonly Proof[] = [
  { name: "the Close label leaves the Move control reachable", async run({ screen }) {
    await screen.run(view);
    await screen.run(() => orbit.speak("en"));
    await openIt(screen);
    assert.deepEqual((await approaches(screen, ".orbit-dialog-head")).filter(one => one.moved.length || one.covered.length || one.under.length || one.words !== one.name), []);
  } },
  { name: "a broken component leaves its siblings in the same mount usable", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("siblings", () => [
        orbit.h(orbit.IconButton, { icon: "link", label: ["链接", "Link"], onPress: () => {} }),
        orbit.h(orbit.broken.throwing, {}),
      ]);
    });
    await screen.rest(50);
    assert.deepEqual(await screen.run(() => orbit.errors.splice(0)), ["broken while drawing"]);
    assert.equal(await screen.run(() => document.querySelector("#siblings .orbit-icon-button")?.textContent), "链接");
  } },
  { name: "words unfold without moving a neighbour, cover no control, and a press on them is a press on their button", async run({ screen }) {
    await screen.run(() => { orbit.stand("column", (ground, life) => orbit.stock[0]!.examples[0]!.draw(ground, life), "width:400px;padding:20px"); });
    for (const index of [1, 2, 3]) assert.deepEqual(await unfolds(screen, "#column", `.orbit-icon-button:nth-of-type(${index})`, `.orbit-icon-button:nth-of-type(${index}) .orbit-icon-button-words`), []);
  } },
  { name: "a button does its work once however often it is pressed, says that it is busy, and tells why it cannot be used", async run({ screen }) {
    await screen.run(() => {
      Object.assign(window, { pressed: 0 });
      orbit.stand("once", () => [
        orbit.createElement(orbit.IconButton, { icon: "check", label: ["保存", "Save"], words: "shown", onPress: () => { (window as unknown as { pressed: number }).pressed += 1; return new Promise<void>(done => { Object.assign(window, { done }); }); } }),
        orbit.createElement(orbit.IconButton, { icon: "archive", label: ["归档", "Archive"], words: "shown", blocked: ["还有任务没有完成", "Tasks are open"], onPress: () => { (window as unknown as { pressed: number }).pressed += 100; } }),
      ], "padding:40px");
    });
    const at = await screen.at(".orbit-icon-button");
    await screen.click(at); await screen.click(at); await screen.click(at);
    assert.deepEqual(await screen.run(() => [(window as unknown as { pressed: number }).pressed, document.querySelector(".orbit-icon-button")!.getAttribute("aria-busy")]), [1, "true"]);
    await screen.run(() => { (window as unknown as { done(): void }).done(); });
    await screen.rest(30);
    await screen.click(at);
    assert.equal(await screen.run(() => (window as unknown as { pressed: number }).pressed), 2);
    await screen.run(() => { (window as unknown as { done(): void }).done(); });
    await screen.click(await screen.at(".orbit-icon-button", 1));
    await screen.move({ x: 2, y: 2 }); await screen.move(await screen.at(".orbit-icon-button", 1));
    await screen.rest(550);
    assert.deepEqual(await screen.run(() => [(window as unknown as { pressed: number }).pressed, document.querySelector(".orbit-layer[data-kind=hint]")?.textContent]), [2, "还有任务没有完成"]);
  } },
  { name: "a part that breaks leaves the others, and the language changes everywhere at once", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("whole", () => orbit.createElement(orbit.IconButton, { icon: "link", label: ["链接", "Link"], words: "shown", onPress: () => {} }));
      orbit.stand("half", () => orbit.createElement(orbit.broken.throwing, {}));
    });
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => [document.querySelector("#whole")!.textContent, document.querySelector("#half")!.textContent, orbit.errors.splice(0)]), ["链接", "这一部分没有显示出来。再试一次", ["broken while drawing"]]);
    await screen.run(() => { orbit.speak("en"); });
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => [document.querySelector("#whole")!.textContent, document.querySelector("#half")!.textContent]), ["Link", "This part could not be shown.Try again"]);
  } },
  { name: "on a system that is too old one plain sentence stands there, nothing is drawn and nothing is written", async run({ screen }) {
    const shown = await screen.run(async () => {
      const real = CSS.supports, drawn = { times: 0 }, rest = () => new Promise(done => setTimeout(done));
      CSS.supports = ((...asked: string[]) => !asked.join().includes("color-mix") && real.call(CSS, ...asked as [string])) as typeof CSS.supports;
      try {
        orbit.stand("old", () => { drawn.times += 1; return "drawn"; });
        const root = document.querySelector("#old orbit-root")!, first = root.textContent;
        orbit.speak("en");
        await rest();
        return { first, second: root.textContent, inside: root.childElementCount, times: drawn.times, kept: orbit.kept.has("draft:old") };
      } finally { CSS.supports = real; }
    });
    assert.deepEqual([shown.inside, shown.times, shown.kept], [0, 0, false]);
    assert.match(shown.first!, /^这台设备的系统太旧.*iOS 16\.2.*没有任何改动。$/);
    assert.match(shown.second!, /^The system of this device is too old.*iOS 16\.2.*not been touched\.$/);
  } },
  { name: "after fifty times open and closed the engine holds nothing more, for every example", async run({ screen }) {
    const once = () => screen.run(async () => {
      const gallery = orbit.openGallery(orbit.host, orbit.box("all", "width:800px"));
      const frame = () => new Promise(done => requestAnimationFrame(() => setTimeout(done)));
      await frame();
      for (const shelf of gallery.shelves) if (shelf.example.press && shelf.part === "dialog") { shelf.element.querySelector("button")!.click(); await frame(); document.querySelector<HTMLElement>(".orbit-dialog-head .orbit-unfolding-action:last-of-type")!.click(); await frame(); }
      gallery.end();
      orbit.clear();
    });
    assert.deepEqual(await remains(screen, once), []);
  } },
];
