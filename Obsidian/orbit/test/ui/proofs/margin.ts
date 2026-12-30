import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
const stand = (screen: Screen, index: number, width: string) => screen.run((index: number, width: string) => {
  orbit.stand("strip", (ground, life) => orbit.stock.find(one => one.declaration.id === "margin")!.examples[index]!.draw(ground, life), `width:${width}`);
}, index, width);
/** Every card with the top of its line, its own top and bottom, all from the top of the pane; and where the text stands. */
const now = (screen: Screen) => screen.run(() => {
  const pane = document.querySelector<HTMLElement>("#strip .orbit-margin-ground")!, text = pane.firstElementChild as HTMLElement, box = text.getBoundingClientRect(), strip = pane.querySelector<HTMLElement>(".orbit-margin");
  const all = [...pane.querySelectorAll<HTMLElement>("[data-card^=c]")].map(one => { const { top, bottom, right } = one.getBoundingClientRect(); return { id: one.dataset.card!, top: top - pane.getBoundingClientRect().top + pane.scrollTop, bottom: bottom - pane.getBoundingClientRect().top + pane.scrollTop, inside: right <= pane.getBoundingClientRect().right }; });
  return { as: strip?.dataset.as, all: all.sort((a, b) => a.top - b.top), text: [box.left, box.width], over: (strip?.getBoundingClientRect().left ?? Infinity) < box.right, open: pane.querySelector<HTMLElement>(".orbit-margin [data-open]")?.dataset.card, at: (document.activeElement as HTMLElement).dataset.line ?? (document.activeElement as HTMLElement).dataset.card };
});
const ROW = 27;

export const margin: readonly Proof[] = [
  { name: "cards stand at their lines beside a text that stays where it was, and the one that is pressed opens exactly at its line", async run({ screen }) {
    await screen.size(1100, 800);
    await stand(screen, 0, "1000px");
    await screen.rest(120);
    const before = await now(screen);
    assert.deepEqual([before.as, before.all.map(({ id, top }) => [id, Math.round(top)]), before.over, before.all.every(one => one.inside)], ["cards", [["c0", ROW], ["c1", 8 * ROW], ["c2", 20 * ROW]], false, true]);
    await screen.click(await screen.at("#strip [data-line=c1]"));
    await screen.rest(80);
    const open = await now(screen);
    assert.deepEqual([open.open, open.at, Math.round(open.all[1]!.top), open.text], ["c1", "c1", 8 * ROW, before.text]);
    assert.ok(await screen.run(() => {
      const card = getComputedStyle(document.querySelector(".orbit-margin-card[data-open]")!);
      return card.boxShadow.includes("inset") && !card.boxShadow.includes("), ")
        && getComputedStyle(document.querySelector(".orbit-margin-text")!).unicodeBidi === "plaintext";
    }), "the open card has only an inset mark, and each passage follows its own direction");
    await screen.key("Escape");
    await screen.rest(80);
    const shut = await now(screen);
    assert.deepEqual([shut.open, shut.at], [undefined, "c1"], "the focus goes back to the card that was open");
    await screen.key("ArrowDown");
    assert.equal((await now(screen)).at, "c2");
    await screen.key("ArrowUp");
    await screen.key("Enter");
    await screen.rest(80);
    assert.equal((await now(screen)).open, "c1");
    await screen.click(await screen.at("#strip .orbit-margin-ground > div > p"));
    await screen.rest(80);
    assert.equal((await now(screen)).open, undefined, "a press in the text closes it");
  } },
  { name: "ten cards at neighbouring lines never cover each other, and the open one keeps its line while the others make room", async run({ screen }) {
    await screen.size(1100, 800);
    await stand(screen, 2, "1000px");
    await screen.rest(120);
    const apart = (all: Awaited<ReturnType<typeof now>>["all"]) => all.every((one, index) => !index || one.top >= all[index - 1]!.bottom);
    const found = await now(screen);
    assert.deepEqual([found.all.length, apart(found.all), Math.round(found.all[0]!.top)], [10, true, 2 * ROW]);
    await screen.click(await screen.at("#strip [data-line=c1]"));
    await screen.rest(80);
    const open = await now(screen);
    assert.deepEqual([apart(open.all), open.all.map(one => one.id)], [true, found.all.map(one => one.id)]);
  } },
  { name: "where there is no room only marks stand, the text is as wide as without them, and a press names its card", async run({ screen }) {
    for (const [width, touch] of [[480, false], [360, true]] as const) {
      await screen.size(width, 760, touch);
      await stand(screen, 3, "100%");
      await screen.rest(120);
      const { as, all, text } = await now(screen), pane = await screen.run(() => document.querySelector<HTMLElement>("#strip .orbit-margin-ground")!.clientWidth);
      assert.deepEqual([as, all.length, all.every((one, index) => !index || one.top >= all[index - 1]!.bottom), text[1]], ["marks", 3, true, Math.min(420, pane)]);
      if (touch) assert.ok(all.every(one => one.bottom - one.top >= 44), "a finger finds each mark");
      await screen.run(() => { orbit.clear(); });
    }
  } },
  { name: "on a phone the whole-note mark is a reachable target beside the title, not behind the app bar", async run({ screen }) {
    await screen.size(390, 844, true);
    await stand(screen, 4, "100%");
    await screen.run(() => {
      const pane = document.querySelector<HTMLElement>("#strip .orbit-margin-ground")!;
      pane.style.paddingBlockStart = "108px";
      const title = pane.ownerDocument.createElement("div");
      title.className = "inline-title";
      title.style.height = "36px";
      title.textContent = "Guide";
      pane.firstElementChild!.prepend(title);
    });
    await screen.rest(120);
    const mark = await screen.run(() => {
      const title = document.querySelector("#strip .inline-title")!.getBoundingClientRect();
      const box = document.querySelector("#strip .orbit-margin-mark")!.getBoundingClientRect();
      const pill = document.querySelector("#strip .orbit-margin-pill")!.getBoundingClientRect();
      return { touch: box.width >= 44 && box.height >= 44, beside: pill.top >= title.top && pill.bottom <= title.bottom };
    });
    assert.deepEqual(mark, { touch: true, beside: true });
  } },
  { name: "a short note keeps the table row visible below its toolbar and unfolds the original lines", async run({ screen }) {
    await screen.size(1100, 800);
    await stand(screen, 4, "1000px");
    await screen.rest(120);
    const read = () => screen.run(() => {
      const head = document.querySelector(".orbit-margin-head")!.getBoundingClientRect();
      const card = document.querySelector(".orbit-margin-card")!.getBoundingClientRect();
      const passage = document.querySelector<HTMLElement>(".orbit-thread-passage-text")!;
      return { clear: card.top > head.bottom, visible: passage.scrollHeight <= passage.clientHeight, text: passage.innerText };
    });
    assert.equal((await read()).clear, true);
    await screen.run(() => { document.querySelector<HTMLElement>("#strip .orbit-margin-ground")!.style.paddingBlockStart = "32px"; });
    await screen.rest(120);
    const folded = await read();
    assert.deepEqual(folded, { clear: true, visible: true, text: "Boat Fee Anna 40" });
    await screen.click(await screen.at(".orbit-thread-fold-btn"));
    assert.deepEqual(await read(), { clear: true, visible: true, text: "Boat\nFee\nAnna\n40" });
    await screen.click(await screen.at(".orbit-thread-fold-btn"));
    assert.deepEqual(await read(), folded);
    await screen.run(() => { orbit.clear(); });
  } },
];
