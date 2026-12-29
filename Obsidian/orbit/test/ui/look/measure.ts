// Measures Orbit's look in Chrome over the style sheet of the installed Obsidian: node test/ui/look/measure.ts [values|snippets|accents|faults]… [--numbers]
// The parts don't depend on each other; without a name all of them run one after the other.
import { readFileSync } from "node:fs";
import { contrast, distance, over, parse, without, type Color } from "../../../scripts/look/color.ts";
import { make, modes, readMap, readRecorded, type Look, type LookMap, type Mode } from "../../../scripts/look/make.ts";
import { bareObsidian, type Bare } from "./browser.ts";

const { appVersion, numbers, asked } = { appVersion: readRecorded().version, numbers: process.argv.includes("--numbers"), asked: process.argv.slice(2).filter(one => !one.startsWith("--")) };
const bodyClass = (mode: Mode, more = "") => `theme-${mode} mod-macos is-hidden-frameless is-focused obsidian-app${more}`;
const refsIn = (raw: string) => [...raw.matchAll(/var\(\s*(--[\w-]+)\s*(,)?/g)].filter(([, , other]) => !other).map(([, name]) => name!);

/** Which property of CSS has to take a value, so that a variable of this name can be used. */
function propertyFor(name: string): string | RegExp | null {
  if (name.endsWith("-rgb") || /-rgb-\d+$/.test(name)) return /^\d{1,3}, \d{1,3}, \d{1,3}$/;
  if (name === "--accent-h" || name.endsWith("-weight") || name === "--bold-modifier") return /^-?[\d.]+$/;
  if (name === "--accent-s" || name === "--accent-l") return /^[\d.]+%$/;
  if (name.includes("shadow")) return "box-shadow";
  if (name.includes("radius")) return "border-radius";
  if (/-(size|thickness|width)$/.test(name)) return "border-width";
  if (name.startsWith("--line-height-")) return "line-height";
  if (name.startsWith("--font-")) return "font-family";
  if (name.startsWith("--anim-motion-")) return "transition-timing-function";
  return name === "--embed-border-start" ? "border-left" : null;
}

interface Seen { readonly values: Readonly<Record<string, string>>; readonly colors: Readonly<Record<string, string>>; readonly refused: readonly string[] }
/** What the variables are on the body, or on an element of this kind below it, and which of them the property that they are made for doesn't take. */
const see = ({ page }: Bare, classes: string, names: readonly string[], fits: Readonly<Record<string, string>> = {}, selector = "") => page.run((classes, names, fits, selector): Seen => {
  document.body.className = classes;
  let place: HTMLElement = document.body;
  for (const part of selector.split(/\s+/).filter(Boolean)) {
    const one = document.createElement(/^[a-z][\w-]*/.exec(part)?.[0] ?? "div");
    for (const [, name] of part.matchAll(/\.([\w-]+)/g)) one.classList.add(name!);
    place = place.appendChild(one);
  }
  const probe = document.body.appendChild(document.createElement("i")), seen = getComputedStyle(place), values: Record<string, string> = {}, colors: Record<string, string> = {}, refused: string[] = [];
  for (const name of names) {
    const value = values[name] = seen.getPropertyValue(name).trim();
    if (fits[name] && !CSS.supports(fits[name], value) && !(fits[name] === "border-width" && CSS.supports("font-size", value))) refused.push(name);
    if (!value || !CSS.supports("color", value)) continue;
    probe.style.color = "";
    probe.style.color = `color-mix(in srgb, ${value}, ${value})`;
    const { color } = getComputedStyle(probe);
    if (/^rgba?\(|^color\(srgb /.test(color)) colors[name] = color;
  }
  return { values, colors, refused };
}, classes, names, fits, selector);

const colorNames = /^--(color|text|orbit|callout|highlight|sync-avatar|code|mono|interactive|canvas|graph|background)-|-(color|background|bg|fill|stroke)$/;
const noColor = /-rgb(-\d+)?$|-shadow|-size$|-weight$|--text-on-accent-inverted-none|--background-modifier-(?:border-)?width|--graph-(?:text|font)|--code-size/;

async function values(bare: Bare, look: Look, map: LookMap): Promise<string[]> {
  const wrong: string[] = [], { names, css, scopes, fill } = look;
  const recorded = JSON.parse(readFileSync(new URL("../host/themes.json", import.meta.url), "utf8")) as Record<string, Record<string, string>>;
  const rules = Object.fromEntries(names.map(name => [name, propertyFor(name)]));
  const fits = Object.fromEntries(Object.entries(rules).filter((one): one is [string, string] => typeof one[1] === "string"));
  for (const mode of modes) {
    await bare.wear("");
    const plain = await see(bare, bodyClass(mode), names), isColor = (name: string) => Boolean(plain.colors[name]) || !rules[name] && colorNames.test(name) && !noColor.test(name);
    await bare.wear(css);
    const all = [...new Set([...names, ...names.flatMap(name => refsIn(look.values[mode][name]!)), ...Object.keys(recorded[`orbit-${mode}`]!)])];
    const seen = await see(bare, bodyClass(mode), all, fits), phone = await see(bare, bodyClass(mode, " is-mobile is-phone"), names);
    for (const name of names) {
      const value = seen.values[name]!, rule = rules[name];
      if (!value || /var\(|\{|undefined|NaN/.test(value)) { wrong.push(`${name} has no value in ${mode}`); continue; }
      for (const ref of refsIn(look.values[mode][name]!)) if (!seen.values[ref]) wrong.push(`${name} references missing ${ref} in ${mode}`);
      if (isColor(name) && !seen.colors[name]) wrong.push(`${name} is not a valid color in ${mode}: ${value}`);
      if (rule instanceof RegExp && !rule.test(value) || seen.refused.includes(name)) wrong.push(`${name} has invalid syntax in ${mode}: ${value}`);
      if (phone.values[name] !== value && !map.phone.keeps.includes(name)) wrong.push(`${name} is something else on a phone in ${mode}: ${phone.values[name]} instead of ${value}`);
      const base = name === "--mono-rgb-100" ? "--mono-100" : name.replace(/-rgb$/, "");
      if (base !== name && seen.colors[base] && parse(seen.colors[base]).rgb.map(c => Math.round(c * 255)).join(", ") !== value) wrong.push(`${name} (${value}) does not match ${base} in ${mode}`);
    }
    for (const { selector, names, raw } of scopes) {
      const refs = names.flatMap(name => refsIn(raw[mode][name]!)), there = await see(bare, bodyClass(mode), [...names, ...refs], {}, selector);
      for (const name of names) {
        for (const ref of refsIn(raw[mode][name]!)) if (!there.values[ref]) wrong.push(`${name} on ${selector} references missing ${ref} in ${mode}`);
        if (!there.values[name] || /var\(|undefined|NaN/.test(there.values[name])) wrong.push(`${name} on ${selector} has no value in ${mode}`);
        else if (isColor(name) && !there.colors[name]) wrong.push(`${name} on ${selector} is not a valid color in ${mode}: ${there.values[name]}`);
      }
    }
    if (wrong.length) continue;

    /** The components are proven in the recorded look, so it has to be this one. */
    const flat = (value: string) => value.replace(/\s+/g, " ").trim(), old = Object.entries(recorded[`orbit-${mode}`]!).filter(([name, value]) => name.startsWith("--") && seen.values[name] && flat(seen.values[name]) !== flat(value));
    if (old.length) wrong.push(`test/ui/host/themes.json has another orbit-${mode}: ${old.slice(0, 3).map(([name, value]) => `${name} ${value}, now ${seen.values[name]}`).join("; ")}`);
    const color = (name: string): Color => parse(name.startsWith("--") ? seen.colors[name] ?? "missing " + name : fill(name, mode));
    const ground = (name: string | readonly string[]) => [name].flat().reduceRight<Color | null>((below, one) => below ? over(color(one), below) : color(one), null)!;
    const { grounds, words, marks, lines, pairs, tones, people } = map.contrast, said: string[] = [];
    const reaches = (what: string, ink: string, on: string | readonly string[], least: number, known?: string) => {
      const value = contrast(color(ink), ground(on));
      said.push(`${value.toFixed(2).padStart(6)}  ${what}`);
      if (value < least - 0.005 && !known) wrong.push(`${what}: ${value.toFixed(2)} in ${mode}, ${least} is the least`);
    };
    for (const { least, inks } of [words, marks, lines]) for (const ink of inks) for (const [name, on] of Object.entries(grounds)) reaches(`${ink} on ${name}`, ink, on, least);
    for (const { name, ink, ground, least, known } of pairs) reaches(name, typeof ink === "string" ? ink : ink[mode], ground, least, known?.[mode]);
    if (numbers) {
      console.log(`${mode}:\n${said.join("\n")}`);
      const eyes: Record<string, (one: Color) => Color> = { everybody: one => one, "no green cones": one => without("green", one), "no red cones": one => without("red", one) };
      const closest = (list: readonly string[]) => Object.entries(eyes).map(([who, look]) => `${who} ${Math.min(...list.flatMap((one, at) => list.slice(at + 1).map(two => distance(look(color(one)), look(color(two)))))).toFixed(1)}`).join(", ");
      console.log(`closest tones: ${closest(Object.values(tones))}\nclosest people: ${closest(people)}`);
    }
  }
  return wrong;
}

/** A snippet that would win against Obsidian wins against the look, on the body and below it. */
async function snippets(bare: Bare, { names, css, scopes }: Look): Promise<string[]> {
  const wrong: string[] = [];
  for (const mode of modes) {
    const reached = async (sheet: string, selector: string) => {
      await bare.wear(`${sheet}\n${selector} { ${names.map(name => `${name}: own${name};`).join(" ")} }`);
      const { values } = await see(bare, bodyClass(mode), names);
      return names.filter(name => values[name] === "own" + name);
    };
    for (const selector of ["body", ".theme-" + mode]) {
      const ours = new Set(await reached(css, selector));
      for (const name of await reached("", selector)) if (!ours.has(name)) wrong.push(`a snippet that sets ${name} on ${selector} has no effect in ${mode}`);
    }
    await bare.wear(`${css}\nbody { --toggle-thumb-color: #117733; --h1-size: 3em; } .theme-${mode} { --text-on-accent: #223344; }`);
    for (const below of ["div.checkbox-container.is-enabled", "div.checkbox-container", "button.mod-cta"]) {
      const { values } = await see(bare, bodyClass(mode), ["--toggle-thumb-color", "--text-on-accent", "--h1-size"], {}, below);
      if (Object.values(values).join() !== "#117733,#223344,3em") wrong.push(`a snippet doesn't reach ${below} in ${mode}: ${Object.values(values).join()}`);
    }
    for (const { selector, names } of scopes) {
      await bare.wear(`${css}\n${selector} { ${names.map(name => `${name}: #123456;`).join(" ")} }`);
      const { values } = await see(bare, bodyClass(mode), names, {}, selector);
      for (const name of names) if (values[name] !== "#123456") wrong.push(`a snippet on ${selector} doesn't change ${name} in ${mode}: ${values[name]}`);
    }
  }
  return wrong;
}

/** Words on any accent that a person may choose stay readable, at rest and under the pointer. Obsidian sets the accent on the body itself. */
async function accents(bare: Bare, { css }: Look): Promise<string[]> {
  const wrong: string[] = [], circle = Array.from({ length: 24 }, (_, at) => `hsl(${at * 15}, 80%, 50%)`);
  await bare.wear(css);
  for (const mode of modes) {
    const seen = await bare.page.run((classes, samples) => {
      document.body.className = classes;
      const probe = document.body.appendChild(document.createElement("i")), read = (value: string) => { probe.style.color = ""; probe.style.color = `color-mix(in srgb, ${value}, ${value})`; return getComputedStyle(probe).color; };
      const byte = (value: string) => { probe.style.color = value; return getComputedStyle(probe).color.match(/[\d.]+/g)!.map(Number) as [number, number, number]; };
      return samples.map(accent => {
        const [r, g, b] = byte(accent), [x, y, z] = [r / 255, g / 255, b / 255], max = Math.max(x, y, z), min = Math.min(x, y, z), d = max - min, l = (max + min) / 2;
        const h = !d ? 0 : max === x ? ((y - z) / d + 6) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4, s = !d ? 0 : d / (1 - Math.abs(2 * l - 1)), { style } = document.body;
        style.setProperty("--accent-h", String(Math.round(h * 60)));
        style.setProperty("--accent-s", Math.round(s * 100) + "%");
        style.setProperty("--accent-l", Math.round(l * 100) + "%");
        if ((r * 299 + g * 587 + b * 114) / 1000 >= 150) style.setProperty("--text-on-accent", "var(--text-on-accent-inverted)"); else style.removeProperty("--text-on-accent");
        return { accent, word: read("var(--text-on-accent)"), rest: read("var(--interactive-accent)"), hover: read("var(--interactive-accent-hover)") };
      });
    }, bodyClass(mode), ["#7852ee", "#1381ff", "#777777", "#ff0000", "#009900", "#ffff00", "#3080dd", "#1d4ed8", "#ffd338", "#000000", "#ffffff", "#5d60ff", "#217bb7", ...circle]);
    for (const { accent, word, rest, hover } of seen) for (const [where, ground] of [["at rest", rest], ["under the pointer", hover]] as const) {
      const value = contrast(parse(word), parse(ground));
      if (value < 4.495) wrong.push(`words on the accent ${accent} ${where} in ${mode}: ${value.toFixed(2)}, 4.5 is the least`);
    }
  }
  return wrong;
}

/** A map with a mistake has to be refused. */
async function faults(bare: Bare, _: Look, map: LookMap): Promise<string[]> {
  const broken = async (name: string, spoil: (map: any) => void) => {
    const copy = structuredClone(map);
    spoil(copy);
    return (await values(bare, make(copy, readRecorded()), copy)).length ? [] : [`${name} was not noticed`];
  };
  const keyword = (value: string) => (map: any) => { map.groups.find((group: any) => "--code-keyword" in group.set).set["--code-keyword"] = value; };
  return [
    ...await broken("a missing variable in a scope", map => { const [scope] = map.scopes; scope.set[Object.keys(scope.set)[0]!] = "var(--missing)"; }),
    ...await broken("a missing variable on the body", keyword("var(--missing)")),
    ...await broken("a word that is no color", keyword("bogus")),
    ...await broken("ink that can't be read", map => { map.groups.find((group: any) => "--text-faint" in group.set).set["--text-faint"] = { light: "#b9b7b0", dark: "#4a4a50" }; }),
  ];
}

const parts = { values, snippets, accents, faults };
const map = readMap(), look = make(map, readRecorded()), bare = await bareObsidian();
try {
  if (bare.version !== appVersion) console.log(`! recorded for Obsidian ${appVersion}, installed is ${bare.version}: run test/ui/look/record.ts`);
  for (const [name, part] of Object.entries(parts)) {
    if (asked.length && !asked.includes(name)) continue;
    const began = Date.now(), wrong = [...look.problems, ...await part(bare, look, map)];
    console.log(`${wrong.length ? "✖" : "✔"} ${name} (${Date.now() - began} ms)${wrong.slice(0, 20).map(one => "\n    " + one).join("")}`);
    if (wrong.length) process.exitCode = 1;
  }
} finally { await bare.close(); }
