import assert from "node:assert/strict";
import { globSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { test } from "node:test";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { stock } from "../../src/ui/stock.ts";
import { styles } from "./kit/serve.ts";

const orbit = resolve(import.meta.dirname, "../..");
const read = (file: string) => readFileSync(join(orbit, file), "utf8");
const list = (pattern: string) => globSync(pattern, { cwd: orbit }).map(file => file.replaceAll("\\", "/")).sort();

/** Things of one window. Taken by their bare name they are always those of the first window. */
const GLOBALS = new Set(["window", "document", "self", "globalThis", "activeWindow", "activeDocument", "navigator", "localStorage", "setTimeout", "setInterval", "clearTimeout", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback", "queueMicrotask", "ResizeObserver", "IntersectionObserver", "MutationObserver", "getComputedStyle", "matchMedia", "customElements", "HTMLElement", "Event"]);
/** Starting something that somebody has to end. */
const STARTS = new Set(["addEventListener", "setInterval", "setTimeout", "requestAnimationFrame", "ResizeObserver", "IntersectionObserver", "MutationObserver", "innerHTML", "outerHTML", "insertAdjacentHTML", "dangerouslySetInnerHTML"]);
/** The only places where such a name may stand, and base.md says why. An exception that nothing needs any more fails as well. */
const allowed: Record<string, readonly string[]> = {
  "src/ui/life.ts": ["addEventListener", "requestAnimationFrame", "ResizeObserver", "IntersectionObserver"],
  "src/ui/obsidian.ts": ["activeWindow", "addEventListener"],
  "src/ui/mount.ts": ["window", "document", "customElements", "HTMLElement", "Event"],
};

/** What a source takes from the wrong window, starts beside its life, or tells Obsidian to show as a hint. */
export function offences(api: API, name: string, text: string): string[] {
  const lease = api.createSourceFile(name, text), found: string[] = [], free = allowed[name] ?? [], used = new Set<string>();
  const walk = (node: ts.Node, parent: ts.Node | null) => {
    if (ts.isIdentifier(node)) {
      const member = parent !== null && (ts.isPropertyAccessExpression(parent) || ts.isQualifiedName(parent) || ts.isPropertyAssignment(parent) || parent.kind === ts.SyntaxKind.PropertySignature) && (parent as { name?: ts.Node }).name === node;
      const type = parent !== null && (ts.isTypeReferenceNode(parent) || ts.isTypeQueryNode(parent));
      if (member ? STARTS.has(node.text) : !type && (GLOBALS.has(node.text) || STARTS.has(node.text))) { if (free.includes(node.text)) used.add(node.text); else found.push(`${name}: ${node.text}`); }
    }
    if (ts.isStringLiteral(node) && node.text === "aria-label") found.push(`${name}: aria-label`);
    if (ts.isImportDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
    node.forEachChild(child => { walk(child, node); return undefined; });
  };
  try { walk(lease.sourceFile, null); return [...found, ...free.filter(one => !used.has(one)).map(one => `${name}: needs no ${one}`)]; } finally { lease.dispose(); }
}

test("no source of the interface or of a module takes a window by its bare name or starts what nobody ends", () => {
  const api = new API();
  try {
    assert.deepEqual([...list("src/ui/**/*.ts"), ...list("src/modules/**/*.ts")].flatMap(file => offences(api, file, read(file))), []);
    const wrong = 'const a = document.createElement("p"); setTimeout(run, 5); el.addEventListener("x", run); new ResizeObserver(run); p.innerHTML = x; const b = { "aria-label": "x" }; const right = win.document.body;';
    assert.deepEqual(offences(api, "wrong.ts", wrong), ["document", "setTimeout", "addEventListener", "ResizeObserver", "innerHTML", "aria-label"].map(name => `wrong.ts: ${name}`));
  } finally { api.close(); }
});

/** All that a source makes the program load, whatever the form: only `import type` and `export type` leave nothing behind. */
function loads(api: API, name: string, text: string): string[] {
  const lease = api.createSourceFile(name, text), found: string[] = [];
  const add = (node: ts.Node | undefined) => found.push(node && ts.isStringLiteralLikeNode(node) ? node.text : "a name that is only known when it runs");
  const walk = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) { if (node.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword) add(node.moduleSpecifier); }
    else if (ts.isExportDeclaration(node)) { if (node.moduleSpecifier && !node.isTypeOnly) add(node.moduleSpecifier); }
    else if (ts.isExternalModuleReference(node)) add(node.expression);
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || /(^|\W)(require|getBuiltinModule)$/.test(node.expression.getText(lease.sourceFile)))) add(node.arguments[0]);
    node.forEachChild(child => { walk(child); return undefined; });
  };
  try { walk(lease.sourceFile); return found; } finally { lease.dispose(); }
}

test("everything that src/ui loads runs on a phone: two packages, Obsidian in its one adapter, and nothing of Node", () => {
  const api = new API();
  try {
    const reached = (...entries: string[]) => {
      const seen = new Set<string>(), packages = new Set<string>(), open = entries;
      for (let file = open.pop(); file; file = open.pop()) {
        if (seen.has(file)) continue;
        seen.add(file);
        for (const name of loads(api, file, read(file))) if (name.startsWith(".")) open.push(posix.join(dirname(file), name)); else packages.add(name);
      }
      return [...packages].sort();
    };
    assert.deepEqual(reached("src/ui/index.ts", "src/ui/stock.ts"), ["@preact/signals", "preact"]);
    assert.deepEqual(reached(...list("src/ui/**/*.ts")), ["@preact/signals", "obsidian", "preact"], "also what only the adapter or nobody loads yet");
    const forms = 'import "a"; import b from "b"; import { type C } from "c"; export * from "d"; export { e } from \'e\'; import("f"); require("g"); window.require("h"); process.getBuiltinModule("i"); import(name); import j = require("j"); import type { K } from "k"; export type { L } from "l"; type M = import("m").M;';
    assert.deepEqual(loads(api, "forms.ts", forms), ["a", "b", "c", "d", "e", "f", "g", "h", "i", "a name that is only known when it runs", "j"]);
  } finally { api.close(); }
});

test("modules get components, not tags and not the library", async () => {
  const names = Object.keys(await import("../../src/ui/index.ts"));
  for (const name of ["createElement", "render", "Component", "signal", "effect", "openLayer"]) assert.equal(names.includes(name), false, name);
});

type Rule = { readonly selector: string; readonly body: string; readonly within: readonly string[] };
export function rulesOf(css: string): Rule[] {
  const rules: Rule[] = [], stack: { name: string; body: string }[] = [];
  let text = "";
  for (const sign of css.replace(/\/\*[\s\S]*?\*\//g, "")) {
    const inner = stack.at(-1);
    if (sign === ";") { if (inner) inner.body += `${text.trim()};`; text = ""; }
    else if (sign === "{") { stack.push({ name: text.trim(), body: "" }); text = ""; }
    else if (sign === "}" && inner) {
      stack.pop();
      const within = stack.map(outer => outer.name);
      if (!inner.name.startsWith("@") && !within.some(outer => outer.startsWith("@keyframes"))) rules.push({ selector: inner.name, body: inner.body + text.trim(), within });
      text = "";
    } else text += sign;
  }
  return rules;
}

/** Later than the oldest phone and desktop we name (iOS 16.2, Chromium 111), by the tables of MDN. */
const LATER = /\b(anchor-name|position-anchor|position-try|anchor\(|interpolate-size|calc-size\(|field-sizing|text-autospace|corner-shape|reading-flow|animation-timeline|light-dark\(|scrollbar-gutter|content-visibility|transition-behavior|text-wrap)\b|@starting-style|@scope|:popover-open|::backdrop|\bif\(/;

/** What a stylesheet may not hold. */
export function styleOffences(file: string, css: string): string[] {
  const part = /parts\/([a-z-]+)\//.exec(file)?.[1], found: string[] = [];
  for (const { selector, body, within } of rulesOf(css)) {
    const say = (what: string) => found.push(`${selector.replace(/\s+/g, " ").slice(0, 60)}: ${what}`);
    if (within.some(outer => !outer.startsWith("@"))) say("nested");
    if (!within[0]?.startsWith("@layer orbit.") && !body.startsWith("all: revert-layer;")) say("outside of our layers");
    if (within.some(outer => /@(media|container)[^{]*\b(width|height)/.test(outer) && outer.startsWith("@media"))) say("asks for the width of the window");
    if (part) for (const one of selector.split(/,(?![^()]*\))/)) if (!one.includes(`.orbit-${part}`) && !one.includes(`[data-kind="${part}"]`)) say("styles another component");
    if (/#[0-9a-f]{3,8}\b|\b(rgb|hsl|oklch|lab)a?\(/i.test(body)) say("a colour that no theme can change");
    if (LATER.test(`${selector}{${body}`) && !within.some(outer => outer.startsWith("@supports"))) say("newer than the oldest phone");
  }
  return found;
}

test("styles stay in our layers, on their own component, with the colours of the theme, for the oldest phone we name", () => {
  assert.deepEqual(list("src/ui/**/*.css").flatMap(file => styleOffences(file, read(file))), []);
  assert.deepEqual(styleOffences("src/ui/parts/dialog/x.css", "@layer orbit.parts { .orbit-dialog { color: #333; .orbit-dialog-x { top: 0 } } .orbit-icon { top: 0 } @media (max-width: 600px) { .orbit-dialog { anchor-name: --x } } } .orbit-dialog { top: 0 }").map(line => line.split(": ").at(-1)),
    ["nested", "a colour that no theme can change", "styles another component", "asks for the width of the window", "newer than the oldest phone", "outside of our layers"]);
});

test("every variable of Obsidian that we read exists in Obsidian and in all recorded themes", () => {
  const themes = JSON.parse(read("test/ui/host/themes.json")) as Record<string, Record<string, string>>;
  const used = new Set([...styles().matchAll(/var\((--(?!orbit-)[a-z0-9-]+)/g)].map(match => match[1]!));
  for (const [theme, values] of Object.entries(themes)) assert.deepEqual([...used].filter(name => !(name in values)), [], theme);
  assert.ok(Object.keys(themes).length >= 12 && used.size > 10);
  const own = new Set([...styles().matchAll(/(--orbit-[a-z-]+):/g)].map(match => match[1]!)), inline = new Set(["--orbit-columns", "--orbit-level"]);
  assert.deepEqual([...styles().matchAll(/var\((--orbit-[a-z-]+)/g)].map(match => match[1]!).filter(name => !own.has(name) && !inline.has(name)), []);
});

type Colour = readonly [red: number, green: number, blue: number];
/** The numbers of `hsl(232, calc(40% / 5), 21%)`: some themes let the browser calculate. */
function partsOf(text: string): number[] {
  const inner = text.slice(text.indexOf("(") + 1, text.lastIndexOf(")")).replace(/calc|%|deg/g, "");
  return inner.split(",").map(part => { if (!/^[\d\s.+*/()-]+$/.test(part)) throw new Error(`a colour that cannot be read: ${text}`); return Number(new Function(`return (${part})`)()); });
}
/** As the recorded themes write them: `#rrggbb`, `rgb()`, `hsl()` or a name. */
function colour(text: string): Colour {
  if (text === "white" || text === "black") return text === "white" ? [255, 255, 255] : [0, 0, 0];
  const hex = /^#([0-9a-f]{3,8})$/i.exec(text)?.[1], numbers = hex ? [] : partsOf(text);
  if (hex) { const full = hex.length < 6 ? [...hex].map(sign => sign + sign).join("") : hex; return [0, 2, 4].map(at => parseInt(full.slice(at, at + 2), 16)) as unknown as Colour; }
  if (text.startsWith("rgb") && numbers.length >= 3) return numbers.slice(0, 3) as unknown as Colour;
  if (text.startsWith("hsl") && numbers.length >= 3) { const [hue, full, light] = [numbers[0]!, Math.max(0, numbers[1]! / 100), numbers[2]! / 100], part = (n: number) => { const k = (n + hue / 30) % 12; return 255 * (light - full * Math.min(light, 1 - light) * Math.max(-1, Math.min(k - 3, 9 - k, 1))); }; return [part(0), part(8), part(4)]; }
  throw new Error(`a colour that cannot be read: ${text}`);
}
const mix = (a: Colour, share: number, b: Colour) => a.map((value, at) => value * share + b[at]! * (1 - share)) as unknown as Colour;
const light = (rgb: Colour) => { const [r, g, b] = rgb.map(value => { const part = value / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; }) as unknown as Colour; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: Colour, b: Colour) => { const [high, low] = [light(a), light(b)].sort((x, y) => y - x) as [number, number]; return (high + 0.05) / (low + 0.05); };

test("the text colours that we mix can be read on the ground of every recorded theme", () => {
  const share = (name: string) => Number(new RegExp(`--orbit-${name}: color-mix\\(in srgb, var\\(--text-[a-z]+\\) (\\d+)%`).exec(styles())![1]) / 100;
  const themes = JSON.parse(read("test/ui/host/themes.json")) as Record<string, Record<string, string>>, low: string[] = [];
  for (const [theme, values] of Object.entries(themes)) {
    const of = (name: string) => colour(values[name]!), ground = of("--background-primary"), ink = of("--text-normal");
    for (const [name, text] of Object.entries({ soft: mix(ink, share("soft"), ground), danger: mix(of("--text-error"), share("danger"), ink) })) if (contrast(text, ground) < 4.5) low.push(`${theme} ${name} ${contrast(text, ground).toFixed(2)}`);
  }
  assert.deepEqual(low, []);
});

test("the stylesheet keeps its budget in bytes and in rules", () => {
  const css = styles(), rules = rulesOf(css).length, bytes = Buffer.byteLength(css);
  assert.ok(bytes <= 14_000, `${bytes} bytes`);
  assert.ok(rules <= 90, `${rules} rules`);
});

test("every component is in the stock, speaks both languages, and shows each of its states in an example", () => {
  assert.deepEqual(stock.map(({ declaration }) => declaration.id).sort(), readdirSync(join(orbit, "src/ui/parts")).sort());
  for (const { declaration, examples } of stock) {
    const shown = new Set(examples.flatMap(example => example.shows)), states = Object.keys(declaration.states);
    assert.deepEqual([...shown].sort(), [...states].sort(), declaration.id);
    const all = [declaration.name, declaration.purpose, ...Object.values(declaration.words), ...Object.values(declaration.states), ...declaration.keys.map(key => key.does), ...examples.map(example => example.name)];
    for (const [zh, en] of all) assert.ok(/\p{Script=Han}/u.test(zh) && en.trim() && !/\p{Script=Han}/u.test(en), `${declaration.id}: ${zh} | ${en}`);
  }
});
