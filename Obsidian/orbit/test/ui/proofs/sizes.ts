import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench & { wear(theme: string, size: string): void };
/** The sessions of the layers and of the data views bring their own parts here. */
const LATER = ["text-field", "dialog", "tree-table"];
/** What scrolls sideways on purpose and shows a cut cell in full; its own proofs say how far. */
const ASIDE = ".orbit-table-view, .orbit-columns-tabs";
const THEMES = ["default", "minimal", "blue-topaz", "orbit"].flatMap(name => [`${name}-light`, `${name}-dark`]);

/** Everything stands in the page once; theme, language and size of text change while it stands there. */
export const sizes: readonly Proof[] = [1440, 1100, 760, 360].flatMap(width => ["lists", "the rest"].map((group): Proof => ({ name: `nothing is cut off, runs over or gets hard to read at ${width} px, in eight themes, two languages and two sizes of text: ${group}`, async run({ screen }) {
  await screen.size(width, 900, width === 360);
  const { wrong, looked } = await screen.run(async (LATER: string[], THEMES: string[], ASIDE: string, lists: boolean) => {
    const parts = orbit.stock.filter(one => (one.group === "lists") === lists).map(one => one.declaration.id).filter(id => !LATER.includes(id)), inner = innerWidth - 40;
    orbit.stand("whole", () => [...lists ? [] : [orbit.createElement(orbit.Sample, {}), orbit.createElement(orbit.Rules, {})], ...orbit.stock.filter(one => parts.includes(one.declaration.id)).flatMap(one => one.examples.map((example, index) => orbit.createElement("div", { key: one.declaration.id + index, class: "orbit", "data-from": one.declaration.id + " " + index }, orbit.createElement(orbit.component({ id: "shown", name: ["", ""], purpose: ["", ""], role: "group", props: {}, words: {}, keys: [], states: {} }, ui => () => example.draw(ui.ground, ui.life)), {}))))], `width:${inner}px;margin:0 20px`);
    const box = document.querySelector<HTMLElement>("#whole")!, wrong = new Set<string>();
    const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!, mixed = new Map<string, number[]>();
    const paint = (colours: string[]) => { const key = colours.join("|"); let rgb = mixed.get(key); if (!rgb) { for (const colour of colours) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); } mixed.set(key, rgb = [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3)); } return rgb; };
    const light = (rgb: number[]) => { const [r, g, b] = rgb.map(value => { const part = value / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const contrast = (a: number[], b: number[]) => { const [high, low] = [light(a), light(b)].sort((x, y) => y - x) as [number, number]; return (high + 0.05) / (low + 0.05); };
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
      for (const element of box.querySelectorAll<HTMLElement>(".orbit")) {
        const style = getComputedStyle(element);
        if (style.visibility !== "visible" || style.display === "none" || element.closest("[data-unseen], [hidden]") || element.parentElement!.closest("svg")) continue;
        looked += 1;
        const hidden = element.closest(".orbit-unfolding-action-words, .orbit-toolbar") && matchMedia("(hover: hover)").matches;
        const at = element.getBoundingClientRect(), aside = element.closest(ASIDE) !== null;
        if (!hidden && !aside && (at.right > edge.right + 12 || at.left < edge.left - 14)) say(element, `runs over by ${Math.round(Math.max(at.right - edge.right, edge.left - at.left))}`);
        if (!aside && style.overflowX !== "visible" && element.scrollWidth > element.clientWidth + 1) say(element, "cut off");
        if (![...element.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim())) continue;
        const grounds: string[] = [];
        let faded = false;
        for (let up: HTMLElement | null = element; up; up = up.parentElement) { const own = getComputedStyle(up); if (own.opacity !== "1") faded = true; if (own.backgroundColor !== "rgba(0, 0, 0, 0)") grounds.unshift(own.backgroundColor); }
        if (faded) continue;
        const ground = paint([page, ...grounds]), value = contrast(paint([page, ...grounds, style.color]), ground);
        if (value < 4.5) say(element, `contrast ${value.toFixed(2)}`);
      }
    } }
    return { wrong: [...wrong].slice(0, 30), looked };
  }, LATER, THEMES, ASIDE, group === "lists");
  assert.deepEqual(wrong, []);
  assert.ok(looked > 5000);
} })));
