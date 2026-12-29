import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench & { wear(theme: string, size: string): void };
/** The sessions of the layers and of the data views bring their own parts here. */
const LATER = ["text-field", "dialog", "tree-table"];
/** What scrolls sideways on purpose and shows a cut cell in full; its own proofs say how far. */
const ASIDE = ".orbit-table-view, .orbit-columns-tabs, .orbit-heatmap-scroll, .orbit-heatmap-table-wrap, .orbit-diagram-viewport, .orbit-bar-chart-plot, .orbit-trend-chart-table-wrap, .orbit-bar-chart-table-wrap";
const THEMES = ["default", "minimal", "blue-topaz", "orbit"].flatMap(name => [`${name}-light`, `${name}-dark`]);

/** Everything stands in the page once; theme, language and size of text change while it stands there. */
export const sizes: readonly Proof[] = [1440, 1100, 760, 360].flatMap(width => ["lists", "the rest"].map((group): Proof => ({ name: `nothing is cut off, runs over or gets hard to read at ${width} px, in eight themes, two languages and two sizes of text: ${group}`, async run({ screen }) {
  await screen.size(width, 900, width === 360);
  const { wrong, looked } = await screen.run(async (LATER: string[], THEMES: string[], ASIDE: string, lists: boolean) => {
    const parts = orbit.stock.filter(one => (one.group === "lists") === lists).map(one => one.declaration.id).filter(id => !LATER.includes(id)), inner = innerWidth - 40;
    orbit.stand("whole", () => [...lists ? [] : [orbit.createElement(orbit.Sample, {}), orbit.createElement(orbit.Rules, {})], ...orbit.stock.filter(one => parts.includes(one.declaration.id)).flatMap(one => one.examples.map((example, index) => orbit.createElement("div", { key: one.declaration.id + index, class: "orbit", "data-from": one.declaration.id + " " + index }, orbit.createElement(orbit.component({ id: "shown", name: ["", ""], purpose: ["", ""], role: "group", props: {}, words: {}, keys: [], states: {} }, ui => () => example.draw(ui.ground, ui.life)), {}))))], `width:${inner}px;margin:0 20px`);
    const box = document.querySelector<HTMLElement>("#whole")!, wrong = new Set<string>();
    let looked = 0;
    for (const language of ["zh", "en"] as const) { orbit.speak(language); for (const size of ["16", "20"]) for (const theme of THEMES) {
      orbit.wear(theme, size);
      await new Promise(done => requestAnimationFrame(() => setTimeout(done)));
      const edge = box.getBoundingClientRect(), page = getComputedStyle(document.body).getPropertyValue("--background-primary"), say = (element: Element, what: string) => wrong.add(`${theme} ${language} ${size}: ${what}: ${(element.closest("[data-from]") as HTMLElement | null)?.dataset.from ?? ""} ${element.getAttribute("class")?.replaceAll("orbit ", "")} ${element.textContent!.slice(0, 30)}`);
      if (document.documentElement.scrollWidth > innerWidth) wrong.add(`${theme} ${language} ${size}: the page can be scrolled sideways`);
      for (const place of box.querySelectorAll<HTMLElement>(".orbit-sentence-pattern")) {
        const pieces = [...place.querySelectorAll<HTMLElement>("[tabindex]")].flatMap(target => [...target.getClientRects()].map(at => ({ target, at })));
        for (const [index, { target, at }] of pieces.entries()) for (const other of pieces.slice(index + 1)) if (other.target !== target && Math.min(at.right, other.at.right) - Math.max(at.left, other.at.left) > 2 && Math.min(at.bottom, other.at.bottom) - Math.max(at.top, other.at.top) > 2) say(target, `lies over ${other.target.textContent}`);
      }
      const found = orbit.faults(box, { edge: { left: edge.left - 14, right: edge.right + 12 }, page, aside: ASIDE });
      looked += found.looked;
      for (const one of found.wrong) wrong.add(`${theme} ${language} ${size}: ${one}`);
    } }
    return { wrong: [...wrong].slice(0, 30), looked };
  }, LATER, THEMES, ASIDE, group === "lists");
  assert.deepEqual(wrong, []);
  assert.ok(looked > 5000);
} })));
