import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
type Bed = { width: { value: number }; count: { value: number | null }; here: { value: string }; pages: { value: number }; opened: string[] };
declare global { interface Window { bed: Bed } }

const stand = (font: number, language: "zh" | "en") => {
  const width = orbit.state(1440), count = orbit.state<number | null>(null), here = orbit.state("board"), pages = orbit.state(6), opened: string[] = [];
  window.bed = { width, count, here, pages, opened };
  document.body.style.setProperty("--font-text-size", `${font}px`);
  orbit.speak(language);
  orbit.stand("places", () => {
    const tell = (all: readonly import("../../../src/ui/parts/places/places.ts").Place[]) => all.map(one => ({ ...one, onOpen: () => { opened.push(one.id); } }));
    return orbit.createElement("div", { class: "orbit", style: { width: `${width.value}px` } }, orbit.createElement(orbit.Places, { pages: tell(orbit.placesSample.pages.slice(0, pages.value)), beside: tell(orbit.placesSample.sides(count.value)), here: here.value, open: new Set<string>(), more: orbit.placesSample.more }));
  });
};
/** What stands in the row: names and boxes, what sticks out or lies above another one, and the stops of the keyboard. */
const look = () => {
  const row = document.querySelector<HTMLElement>("#places .orbit-places-row")!, all = [...row.querySelectorAll<HTMLElement>("button")], edge = row.getBoundingClientRect();
  const boxes = all.map(one => one.getBoundingClientRect()), wrong: string[] = [];
  for (const [at, one] of all.entries()) {
    const box = boxes[at]!, next = boxes[at + 1], found = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest("button");
    if (box.left < edge.left - 0.5 || box.right > edge.right + 0.5) wrong.push(`${one.innerText} sticks out`);
    if (next && next.left < box.right - 0.5) wrong.push(`${one.innerText} lies below the next`);
    if (found !== one) wrong.push(`the middle of ${one.innerText} is not its own`);
  }
  return { names: all.map(one => one.dataset.place ?? "more"), lefts: boxes.map(box => Math.round(box.left)), rights: boxes.map(box => Math.round(box.right)), least: Math.min(...boxes.flatMap(box => [box.width, box.height])), wrong, stops: all.filter(one => one.tabIndex === 0).length };
};
type Look = ReturnType<typeof look>;
const wide = async (screen: Screen, width: number) => { await screen.run((width: number) => { window.bed.width.value = width; }, width); await screen.rest(25); };
const away = async (screen: Screen) => { await screen.move({ x: 700, y: 600 }); await screen.rest(40); };

const roomy = (name: string, font: number, language: "zh" | "en", touch: boolean): Proof => ({ name, async run({ screen }) {
  await screen.size(1500, 700, touch);
  await screen.run(stand, font, language);
  const all = await screen.run(async (source: string) => {
    const look = new Function(`return (${source})()`) as () => Look;
    const found: (Look & { readonly here: string; readonly count: number | null; readonly width: number })[] = [], { bed } = window;
    for (const here of ["board", "messages", "statistics", "projects"]) for (const count of [null, 120]) for (const width of [1440, 1100, 860, 760, 640, 520, 459, 360, 300, 220, 160]) {
      orbit.together(() => { bed.here.value = here; bed.count.value = count; bed.width.value = width; });
      for (let frame = 0; frame < 3; frame += 1) await new Promise(done => requestAnimationFrame(done));
      found.push({ here, count, width, ...look() });
    }
    return found;
  }, String(look));
  const wrong: unknown[] = [], seen = new Set<string>();
  assert.equal(all.length, 88);
  for (const now of all) {
    const { here, names } = now;
    seen.add(now.names.includes("inbox") ? now.names.includes("more") && now.names.length < 9 ? "folded" : "whole" : "menu");
    if (now.wrong.length || now.stops !== 1 || (touch && now.least < 44) || (here !== "projects" && names.includes("inbox") && !names.includes(here))) wrong.push(now);
  }
  assert.deepEqual(wrong.slice(0, 3), []);
  assert.deepEqual([...seen].sort(), ["folded", "menu", "whole"]);
} });

export const places: readonly Proof[] = [
  roomy("at every width each name is whole, none lies on another, and one of them is the stop", 16, "zh", false),
  roomy("the same in English with large text", 20, "en", false),
  roomy("the same by finger, each target 44 pixels", 20, "en", true),
  { name: "text that grows or shrinks while the line stands is measured again", async run({ screen }) {
    await screen.size(360, 700, true);
    await screen.run(stand, 16, "en");
    await screen.run(() => { window.bed.count.value = 120; });
    await wide(screen, 332);
    for (const font of [20, 28, 16, 22]) {
      await screen.run((font: number) => { document.body.style.setProperty("--font-text-size", `${font}px`); }, font);
      await screen.rest(60);
      assert.deepEqual((await screen.run(look)).wrong, [], `${font} px`);
    }
  } },
  { name: "a number that comes, grows and goes moves nothing but the left edge of its own place", async run({ screen }) {
    await screen.size(1500, 700);
    await screen.run(stand, 16, "en");
    for (const width of [1100, 640, 459, 360]) {
      await wide(screen, width);
      const before = await screen.run(look);
      for (const count of [3, 45, 120, null]) {
        await screen.run((count: number | null) => { window.bed.count.value = count; }, count);
        await screen.rest(25);
        const now = await screen.run(look), other = (all: readonly number[]) => all.filter((_, at) => before.names[at] !== "inbox");
        assert.deepEqual([now.names, now.rights, other(now.lefts)], [before.names, before.rights, other(before.lefts)], `${width} px, ${count}`);
      }
    }
  } },
  { name: "what folds while the keyboard is on it hands its focus to More, and comes back only when the keyboard has left", async run({ screen }) {
    await screen.size(1500, 700);
    await screen.run(stand, 16, "en");
    await wide(screen, 1100);
    await screen.run(() => { document.querySelector<HTMLElement>("#places [data-place=statistics]")!.focus(); });
    await wide(screen, 459);
    const focus = () => { const at = document.activeElement as HTMLElement; return at.dataset.place ?? at.className; };
    assert.match(await screen.run(focus), /orbit-unfolding-action/);
    const narrow = (await screen.run(look)).names;
    await wide(screen, 1100);
    assert.deepEqual((await screen.run(look)).names, narrow);
    await screen.run(() => { (document.activeElement as HTMLElement).blur(); });
    await screen.rest(40);
    assert.equal((await screen.run(look)).names.length, 9);
  } },
  { name: "nothing comes back below a pointer that rests on the line", async run({ screen }) {
    await screen.size(1500, 700);
    await screen.run(stand, 16, "en");
    await wide(screen, 459);
    const narrow = await screen.run(look);
    await screen.move(await screen.at("#places [data-place=board]"));
    await wide(screen, 1100);
    assert.deepEqual((await screen.run(look)).names, narrow.names);
    await away(screen);
    assert.equal((await screen.run(look)).names.length, 9);
  } },
  { name: "by keyboard alone every place is reached, also when the present page is none of them", async run({ screen }) {
    await screen.size(1500, 700);
    await screen.run(stand, 16, "en");
    await screen.run(() => { window.bed.here.value = "projects"; });
    await wide(screen, 360);
    await screen.key("Tab");
    const focus = () => { const at = document.activeElement as HTMLElement; return at.dataset.place ?? at.innerText.trim(); }, line = (await screen.run(look)).names, walked = [await screen.run(focus)];
    for (let turn = 1; turn < line.length; turn += 1) { await screen.key("ArrowRight"); walked.push(await screen.run(focus)); }
    assert.equal(walked[0], "board");
    assert.equal(new Set(walked).size, line.length);
    await screen.key("Home");
    await screen.key("Enter");
    await screen.key("End");
    await screen.key("Enter");
    assert.deepEqual(await screen.run(() => window.bed.opened.splice(0)), ["board", "alphaino"]);
    await screen.run(() => { document.querySelector<HTMLElement>("#places .orbit-unfolding-action")!.focus(); });
    await screen.key("Enter");
    await screen.rest(120);
    const said = await screen.run(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].map(one => one.innerText.trim()));
    assert.equal(said.length, 6 - line.filter(one => ["board", "calendar", "decisions", "messages", "activity", "statistics"].includes(one)).length + 1);
    assert.equal(said.at(-1), "Open settings");
    await screen.key("Escape");
    await screen.rest(120);
  } },
  { name: "a place without its word still says its name, to the pointer and to a screen reader", async run({ screen }) {
    await screen.size(1500, 700);
    await screen.run(stand, 16, "en");
    await screen.run(() => { window.bed.count.value = 4; });
    await wide(screen, 459);
    assert.equal(await screen.run(() => document.querySelector("#places [data-place=inbox]")!.hasAttribute("data-bare")), true);
    assert.equal(await screen.run(() => document.querySelector("#places [data-place=inbox]")!.textContent), "Inbox4 4 waiting for you");
    await screen.move(await screen.at("#places [data-place=inbox]"));
    await screen.rest(620);
    assert.equal(await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-layer")].some(one => one.innerText.trim() === "Inbox")), true);
    await away(screen);
  } },
];
