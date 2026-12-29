import assert from "node:assert/strict";
import type { Finding } from "../../kit/visual/inspect.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench & { wear(theme: string, size: string): void };
interface KnownGeometry {
  readonly finding: string;
  readonly code: Finding["code"];
  readonly target: string;
  readonly widths?: readonly number[];
  readonly group?: "lists" | "the rest";
  readonly language?: "zh" | "en";
  readonly size?: "16" | "20";
}
const KNOWN_GEOMETRY: readonly KnownGeometry[] = [
  { finding: "ui-132", code: "truncated-without-reveal", target: "span.orbit-thread-passage-text", widths: [360], group: "the rest" },
  { finding: "ui-132", code: "target-too-small", target: "button.orbit-metric-open", widths: [360], group: "the rest" },
  { finding: "ui-132", code: "target-too-small", target: "button.orbit-heatmap-nav-btn", widths: [360], group: "the rest" },
  { finding: "ui-133", code: "target-too-small", target: "span.orbit-columns-full-word", widths: [360], group: "lists" },
  { finding: "ui-133", code: "element-clipped", target: "div.orbit-table-empty>button.orbit-button", widths: [760, 1100, 1440], group: "lists" },
  { finding: "ui-135", code: "element-clipped", target: "button.orbit-failed-state-toggle", group: "the rest" },
  { finding: "ui-135", code: "control-overlap", target: "button.orbit-segmented-option", group: "the rest" },
  { finding: "ui-135", code: "target-too-small", target: "button.orbit-chart-grid-tile-btn", widths: [360], group: "the rest" },
  { finding: "ui-135", code: "control-overlap", target: "button.orbit-unfolding-action", widths: [360], group: "the rest" },
  { finding: "ui-135", code: "control-overlap", target: "button.orbit-thread-passage-btn", widths: [360], group: "the rest" },
  { finding: "ui-135", code: "text-overlap", target: "span.orbit-state-mark-words", widths: [360], group: "the rest", size: "20" },
  { finding: "ui-135", code: "target-too-small", target: "button.orbit-answers-names", widths: [360], group: "the rest" },
  { finding: "ui-135", code: "target-too-small", target: "span.orbit-sentence-pattern-place>span.orbit-editable-word", widths: [360], group: "the rest" },
  { finding: "ui-135", code: "root-horizontal-spill", target: "div", widths: [360], group: "the rest", language: "en", size: "20" },
  { finding: "ui-136", code: "element-horizontal-spill", target: "div.orbit-list-cell>time.orbit-time", widths: [760, 1100, 1440], group: "lists", language: "en" },
  { finding: "ui-136", code: "root-horizontal-spill", target: "div", widths: [760, 1100, 1440], group: "lists", language: "en" },
  { finding: "ui-136", code: "truncated-without-reveal", target: "span.orbit-columns-name", widths: [760, 1100, 1440], group: "lists" },
  { finding: "ui-136", code: "control-overlap", target: "span.orbit-property-list-part>span.orbit-item-link", widths: [360], group: "lists" },
  { finding: "ui-136", code: "element-clipped", target: "span.orbit-dependency-graph-leads", group: "lists" },
  { finding: "ui-136", code: "element-clipped", target: "div.orbit-dependency-graph-foot>button.orbit-button", widths: [360, 760, 1100], group: "lists" },
  { finding: "ui-136", code: "element-clipped", target: "span.orbit-dependency-graph-change", widths: [360], group: "lists" },
  { finding: "ui-136", code: "control-overlap", target: "span.orbit-dependency-graph-leads", widths: [360], group: "lists" },
  { finding: "ui-136", code: "control-overlap", target: "span.orbit-dependency-graph-name", widths: [360], group: "lists" },
  { finding: "ui-136", code: "text-overlap", target: "span.orbit-dependency-graph-name", widths: [360], group: "lists" },
  { finding: "ui-136", code: "text-overlap", target: "div.orbit-dependency-graph-rows>ol>li>span", widths: [360], group: "lists" },
];
function isKnownGeometry(
  finding: { readonly code: Finding["code"]; readonly target: string },
  width: number,
  group: "lists" | "the rest",
  language: "zh" | "en",
  size: "16" | "20",
): boolean {
  return KNOWN_GEOMETRY.some(rule =>
    rule.code === finding.code
    && (rule.target === "div" ? finding.target === "div" : finding.target.endsWith(rule.target))
    && (!rule.widths || rule.widths.includes(width))
    && (!rule.group || rule.group === group)
    && (!rule.language || rule.language === language)
    && (!rule.size || rule.size === size));
}
/** The sessions of the layers and of the data views bring their own parts here. */
const LATER = ["text-field", "dialog", "tree-table"];
/** What scrolls sideways on purpose and shows a cut cell in full; its own proofs say how far. */
const ASIDE = ".orbit-table-view, .orbit-columns-tabs, .orbit-schedule-axis, .orbit-heatmap-scroll, .orbit-heatmap-table-wrap, .orbit-diagram-viewport, .orbit-bar-chart-plot, .orbit-trend-chart-table-wrap, .orbit-bar-chart-table-wrap";
const THEMES = ["default", "minimal", "blue-topaz", "orbit"].flatMap(name => [`${name}-light`, `${name}-dark`]);

/** Everything stands in the page once; theme, language and size of text change while it stands there, and each component is checked in its own bounded call. */
export const sizes: readonly Proof[] = [1440, 1100, 760, 360].flatMap(width => ["lists", "the rest"].map((group): Proof => ({ name: `nothing is cut off, runs over or gets hard to read at ${width} px, in eight themes, two languages and two sizes of text: ${group}`, async run({ screen }) {
  await screen.size(width, 900, width === 360);
  const parts = await screen.run((LATER: string[], lists: boolean) => {
    const ids = orbit.stock.filter(one => (one.group === "lists") === lists).map(one => one.declaration.id).filter(id => !LATER.includes(id)), inner = innerWidth - 40;
    orbit.stand("whole", () => [
      ...lists ? [] : [
        orbit.createElement("div", { key: "sample", "data-part": "sample", style: { display: "contents" } }, orbit.createElement(orbit.Sample, {})),
        orbit.createElement("div", { key: "rules", "data-part": "rules", style: { display: "contents" } }, orbit.createElement(orbit.Rules, {})),
      ],
      ...orbit.stock.filter(one => ids.includes(one.declaration.id)).map(one =>
        orbit.createElement("div", { key: one.declaration.id, "data-part": one.declaration.id, style: { display: "contents" } },
          one.examples.map((example, index) => orbit.createElement("div", { key: one.declaration.id + index, class: "orbit", "data-from": one.declaration.id + " " + index }, orbit.createElement(orbit.component({ id: "shown", name: ["", ""], purpose: ["", ""], role: "group", props: {}, words: {}, keys: [], states: {} }, ui => () => example.draw(ui.ground, ui.life)), {}))))),
    ], `width:${inner}px;margin:0 20px`);
    return lists ? ids : ["sample", "rules", ...ids];
  }, LATER, group === "lists");

  const wrong = new Set<string>();
  let looked = 0;
  let geomChecks = 0;
  let geomMs = 0;
  for (const language of ["zh", "en"] as const) for (const size of ["16", "20"] as const) for (const theme of THEMES) {
    let stage: {
      left: number;
      right: number;
      page: string;
      sideways: boolean;
      geomMs: number;
      geom: Array<{ code: Finding["code"]; target: string; from: string; message: string }>;
    };
    try {
      stage = await screen.run(async (language: "zh" | "en", theme: string, size: string, width: number, ASIDE: string) => {
        orbit.speak(language);
        orbit.wear(theme, size);
        await new Promise(done => requestAnimationFrame(() => setTimeout(done)));
        const whole = document.querySelector<HTMLElement>("#whole")!;
        const edge = whole.getBoundingClientRect();
        let ms = 0;
        const geom: Array<{ code: Finding["code"]; target: string; from: string; message: string }> = [];
        if (theme === "default-light") {
          const t0 = performance.now();
          const hits = orbit.inspect(whole, orbit.orbitInspectOptions({
            mode: width === 360 ? "touch" : "desktop",
            allowOverflow: ASIDE,
            maxElements: 10000,
            maxFindings: 100,
            maxPerCode: 25,
          }));
          ms = performance.now() - t0;
          const safeQ = (sel?: string) => {
            if (!sel) return null;
            try { return whole.querySelector(sel); } catch { return null; }
          };
          for (const hit of hits) {
            const el = safeQ(hit.target.selector) ?? safeQ(hit.related?.selector);
            const from = (el?.closest("[data-from]") as HTMLElement | null)?.dataset.from ?? "";
            geom.push({ code: hit.code, target: hit.target.selector, from, message: hit.message });
          }
        }
        return {
          left: edge.left,
          right: edge.right,
          page: getComputedStyle(document.body).getPropertyValue("--background-primary"),
          sideways: document.documentElement.scrollWidth > innerWidth,
          geomMs: ms,
          geom,
        };
      }, language, theme, size, width, ASIDE);
    } catch (error) {
      throw new Error(`sizes ${width} px (${group}) failed while applying ${theme} ${language} ${size}`, { cause: error });
    }
    if (theme === "default-light") {
      geomChecks += 1;
      geomMs += stage.geomMs;
      for (const hit of stage.geom) {
        if (isKnownGeometry(hit, width, group as "lists" | "the rest", language, size)) continue;
        wrong.add(`${theme} ${language} ${size}: geometry ${hit.code}${hit.from ? ` [${hit.from}]` : ""}: ${hit.message}`);
      }
    }
    if (stage.sideways) wrong.add(`${theme} ${language} ${size}: the page can be scrolled sideways`);
    for (const part of parts) {
      let found: { wrong: string[]; looked: number };
      try {
        found = await screen.run((part: string, left: number, right: number, page: string, ASIDE: string) => {
          const box = document.querySelector<HTMLElement>(`#whole [data-part="${part}"]`)!, issues = new Set<string>();
          const say = (element: Element, what: string) => issues.add(`${what}: ${(element.closest("[data-from]") as HTMLElement | null)?.dataset.from ?? ""} ${element.getAttribute("class")?.replaceAll("orbit ", "")} ${element.textContent!.slice(0, 30)}`);
          for (const place of box.querySelectorAll<HTMLElement>(".orbit-sentence-pattern")) {
            const pieces = [...place.querySelectorAll<HTMLElement>("[tabindex]")].flatMap(target => [...target.getClientRects()].map(at => ({ target, at })));
            for (const [index, { target, at }] of pieces.entries()) for (const other of pieces.slice(index + 1)) if (other.target !== target && Math.min(at.right, other.at.right) - Math.max(at.left, other.at.left) > 2 && Math.min(at.bottom, other.at.bottom) - Math.max(at.top, other.at.top) > 2) say(target, `lies over ${other.target.textContent}`);
          }
          const seen = orbit.faults(box, { edge: { left: left - 14, right: right + 12 }, page, aside: ASIDE });
          for (const one of seen.wrong) issues.add(one);
          return { wrong: [...issues], looked: seen.looked };
        }, part, stage.left, stage.right, stage.page, ASIDE);
      } catch (error) {
        throw new Error(`sizes ${width} px (${group}) failed at component ${part} (${theme} ${language} ${size})`, { cause: error });
      }
      looked += found.looked;
      for (const one of found.wrong) wrong.add(`${theme} ${language} ${size}: ${one}`);
    }
  }
  console.log(`sizes geometry (${width} px ${group}): ${geomChecks} checks, ${Math.round(geomMs)} ms added`);
  assert.deepEqual([...wrong].slice(0, 30), []);
  assert.ok(looked > 5000);
} })));
