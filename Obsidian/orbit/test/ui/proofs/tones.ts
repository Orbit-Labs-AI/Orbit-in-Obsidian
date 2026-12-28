import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
const TEXT = ["ink", "soft", "here", "link", "crit", "warn", "good", "ai"];

/** The least contrast of every tone on the page, in a menu and in a dialog, at rest and below a pointer, as the engine itself mixes them. */
const measure = (screen: Screen, old: boolean) => screen.run(async (TEXT: string[], old: boolean) => {
  const themes = await (await fetch("/test/ui/host/themes.json")).json() as Record<string, Record<string, string>>, before = [document.body.className, document.body.style.cssText];
  const sheet = document.querySelector<HTMLLinkElement>("link[href='/styles.css']")!, plain = document.createElement("style");
  if (old) { plain.textContent = (await (await fetch("/styles.css")).text()).replaceAll("@supports (color: oklch(from red", "@supports (color: missing(from red"); sheet.disabled = true; document.head.append(plain); }
  const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
  const paint = (...colours: string[]) => { for (const colour of colours) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); } return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const light = (rgb: number[]) => { const [r, g, b] = rgb.map(value => { const part = value / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a: number[], b: number[]) => { const [high, low] = [light(a), light(b)].sort((x, y) => y - x) as [number, number]; return (high + 0.05) / (low + 0.05); };
  const surfaces = [["orbit orbit-root", ""], ["orbit orbit-layer", "popover"], ["orbit orbit-layer", "dialog"]].map(([name, kind]) => { const element = document.createElement("div"), probe = document.createElement("i"); element.className = name!; element.dataset.kind = kind!; element.append(probe); document.body.append(element); return { kind: kind || "page", element, probe }; });
  const low: string[] = [], least: Record<string, number> = {};
  for (const [theme, values] of Object.entries(themes)) {
    document.body.className = `theme-${theme.endsWith("-dark") ? "dark" : "light"} mod-macos`;
    document.body.style.cssText = Object.entries(values).map(([key, value]) => `${key}:${value}`).join(";");
    for (const { kind, probe } of surfaces) {
      const of = (value: string) => { probe.style.color = ""; probe.style.color = value; return getComputedStyle(probe).color; };
      const page = of("var(--background-primary)"), ground = paint(page, of("var(--orbit-ground)")), near = paint(page, of("var(--orbit-ground)"), of("var(--orbit-near)"));
      const told = (name: string, value: number, need: number) => { least[name] = Math.min(least[name] ?? 99, value); if (value < need) low.push(`${theme} ${kind} ${name} ${value.toFixed(2)}`); };
      for (const name of TEXT) { const tone = paint(of(`var(--orbit-${name})`)); told(name, contrast(tone, ground), 4.5); told(`${name} below a pointer`, contrast(tone, near), 4.5); }
      told("the line below a word", contrast(paint(of("var(--orbit-pen)")), ground), 3);
      told("focus", contrast(paint(page, of("var(--orbit-focus)")), ground), 3);
    }
  }
  for (const { element } of surfaces) element.remove();
  plain.remove(); sheet.disabled = false;
  [document.body.className, document.body.style.cssText] = before as [string, string];
  return { low, least: Object.fromEntries(Object.entries(least).map(([name, value]) => [name, value.toFixed(2)])), themes: Object.keys(themes).length };
}, TEXT, old);

export const tones: readonly Proof[] = [
  { name: "every tone can be read on every ground of all recorded themes, also below a pointer", async run({ screen }) {
    const { low, themes } = await measure(screen, false);
    assert.deepEqual(low, []);
    assert.ok(themes >= 14);
  } },
  { name: "every tone can be read where the engine can't limit its lightness", async run({ screen }) {
    assert.deepEqual((await measure(screen, true)).low, []);
  } },
];
