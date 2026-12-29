import { signal } from "@preact/signals";
import { fakeFrame } from "../fakes.ts";
import { Life, type End, type Win } from "../../../src/ui/life.ts";
import type { Clock } from "../../../src/ui/draft.ts";
import type { Host } from "../../../src/ui/host.ts";
import type { Language } from "../../../src/ui/words.ts";
import { signs } from "../../../src/ui/brand.ts";
import icons from "./icons.json" with { type: "json" };

type Shapes = Readonly<Record<string, readonly (readonly [tag: string, values: Readonly<Record<string, string | number>>])[]>>;
/** Lucide, as Obsidian 1.16.2 carries it (ISC licence). */
const shapes = icons as unknown as Shapes;

/** An error that repeats without end must not fill the memory of whoever reads it. */
const MOST_ERRORS = 500;

/** A host whose memory, errors and running timers the proofs can read. */
export type Watched = {
  readonly host: Host;
  readonly kept: { has(key: string): boolean; clear(): void };
  readonly errors: string[];
  readonly waiting: { readonly size: number };
  speak(next: Language): void;
  bumpCss(): void;
  /** Where the proofs stand in a window. */
  stage(view: Document): HTMLElement;
};

/** The program around the gallery when Obsidian is not there. */
export function pageHost(language: Language = "zh", window: Win = globalThis.window): Watched {
  const { document, DOMParser } = window;
  const kept = new Map<string, string>(), errors: string[] = [], waiting = new Set<number>(), tongue = signal(language), css = signal(0);
  const clock: Clock = { now: () => Date.now(), after(ms, run) { const id = window.setTimeout(() => { waiting.delete(id); run(); }, ms); waiting.add(id); return () => { window.clearTimeout(id); waiting.delete(id); }; } };
  const first = { win: signal(window), clock, report: (error: unknown) => host.report(error) };
  const frame = fakeFrame(), touch = window.matchMedia("(hover: none)"), narrow = window.matchMedia("(max-width: 640px)");
  const refresh = () => { frame.hands.value = touch.matches ? { form: narrow.matches ? "phone" : "tablet", keyboard: "screen" } : { form: "computer", keyboard: "keys" }; };
  refresh();
  const host: Host = {
    ...frame,
    get home() { return { ...first, host, view: host.life }; },
    life: new Life(first),
    language: tongue,
    css,
    writing: signal(null),
    notes: () => [
      { path: "东滩/候鸟手册.md", changed: 30, also: ["Flyway"] },
      { path: "Field/Autumn census.md", changed: 20 },
      { path: "东滩/潮沟地图.md", changed: 10 },
    ],
    get mod() { return document.body.classList.contains("mod-macos") ? "⌘" : "Ctrl"; },
    clock,
    keep: { read: key => { const text = kept.get(key); return text === undefined ? null : JSON.parse(text) as unknown; }, write(key, value) { if (value === null) kept.delete(key); else kept.set(key, JSON.stringify(value)); return true; } },
    icon(name) {
      const drawn = shapes[name.replace(/^lucide-/, "")], svg = "http://www.w3.org/2000/svg", picture = document.createElementNS(svg, "svg");
      if (Object.hasOwn(signs, name)) {
        const drawing = new DOMParser().parseFromString(`<svg xmlns="${svg}" viewBox="0 0 100 100">${signs[name as keyof typeof signs]}</svg>`, "image/svg+xml");
        return drawing.documentElement as unknown as SVGSVGElement;
      }
      if (!drawn) { errors.push(`no icon ${name}`); return null; }
      picture.setAttribute("viewBox", "0 0 24 24");
      for (const [tag, values] of drawn) { const part = document.createElementNS(svg, tag); for (const [key, value] of Object.entries(values)) part.setAttribute(key, String(value)); picture.append(part); }
      return picture;
    },
    keys(win: Win, _alone, take): End {
      const listener = (event: KeyboardEvent) => { if (take(event)) { event.preventDefault(); event.stopPropagation(); } };
      win.addEventListener("keydown", listener, true);
      return () => win.removeEventListener("keydown", listener, true);
    },
    front: ({ document: view }) => ({ elements: [...view.querySelectorAll(".modal")], presses: ".clickable-icon", bars: [...view.querySelectorAll(".mobile-navbar")], main: view.querySelector(".mod-root"), dialog: view.querySelector(".modal") !== null }),
    above: target => target.closest(".above-ours") !== null,
    report: error => { if (errors.length < MOST_ERRORS) errors.push(error instanceof Error ? error.message : String(error)); },
  };
  host.life.on(touch, "change", refresh);
  host.life.on(narrow, "change", refresh);
  return { host, kept, errors, waiting, speak: (next: Language) => { tongue.value = next; }, bumpCss: () => { css.value = css.peek() + 1; }, stage: view => view.body };
}
