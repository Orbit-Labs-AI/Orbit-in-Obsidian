import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { imports } from "../../scripts/imports.ts";
import { hostPackages } from "../../scripts/policy.ts";
import { stock } from "./stock.ts";
import { styles } from "./kit/serve.ts";

const uiDir = fileURLToPath(new URL("../../src/ui/", import.meta.url));
const modulesDir = fileURLToPath(new URL("../../src/modules/", import.meta.url));
const orbit = resolve(uiDir, "../..");
const read = (file: string) => readFileSync(join(orbit, file), "utf8");
const listModules = (pattern: string) => globSync(pattern, { cwd: modulesDir }).map(file => "src/modules/" + file.split(sep).join("/")).sort();
const list = (pattern: string) => globSync(pattern, { cwd: orbit }).map(file => file.replaceAll("\\", "/")).sort();

/** Things of one window. Taken by their bare name they are always those of the first window. */
const GLOBALS = new Set(["window", "document", "self", "globalThis", "activeWindow", "activeDocument", "navigator", "localStorage", "setTimeout", "setInterval", "clearTimeout", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback", "queueMicrotask", "ResizeObserver", "IntersectionObserver", "MutationObserver", "getComputedStyle", "matchMedia", "customElements", "HTMLElement", "Event"]);
/** Starting something that somebody has to end. */
const STARTS = new Set(["addEventListener", "setInterval", "setTimeout", "requestAnimationFrame", "ResizeObserver", "IntersectionObserver", "MutationObserver", "innerHTML", "outerHTML", "insertAdjacentHTML", "dangerouslySetInnerHTML"]);
/** The only places where such a name may stand, and base.md says why. An exception that nothing needs any more fails as well. */
const allowed: Record<string, readonly string[]> = {
  "src/ui/life.ts": ["addEventListener", "requestAnimationFrame", "ResizeObserver", "IntersectionObserver", "MutationObserver"],
  "src/ui/obsidian.ts": ["activeWindow", "addEventListener"],
  "src/ui/shell/shell.ts": ["window", "activeWindow", "setTimeout"],
  "src/ui/shell/press.ts": ["Event"],
  "src/ui/rich-field/plain.ts": ["addEventListener"],
  "src/modules/docmodel/draft.ts": ["addEventListener"],
  "src/modules/export/pdf/engine.ts": ["window", "globalThis", "setTimeout", "document", "innerHTML", "MutationObserver", "addEventListener"],
  "src/modules/export/pdf/layout.ts": ["document"],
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
    if (ts.isStringLiteral(node) && node.text === "aria-label") { if (free.includes(node.text)) used.add(node.text); else found.push(`${name}: aria-label`); }
    if (ts.isImportDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
    node.forEachChild(child => { walk(child, node); return undefined; });
  };
  try { walk(lease.sourceFile, null); return [...found, ...free.filter(one => !used.has(one)).map(one => `${name}: needs no ${one}`)]; } finally { lease.dispose(); }
}

const COUNTS = new Set(["length", "size", "count", "total"]);
/** A number before "&&" is drawn as "0" when there is nothing. */
export function drawnCounts(api: API, name: string, text: string): string[] {
  const lease = api.createSourceFile(name, text), found: string[] = [];
  const last = (node: ts.Node): ts.Node => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ? last(node.right) : ts.isParenthesizedExpression(node) ? last(node.expression) : node;
  const walk = (node: ts.Node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && ts.isCallExpression(node.right) && /(^|\.)(h|createElement)$/.test(node.right.expression.getText(lease.sourceFile))) {
      const counted = last(node.left);
      if (ts.isPropertyAccessExpression(counted) && COUNTS.has((counted.name as ts.Identifier).text)) found.push(`${name}: ${counted.getText(lease.sourceFile)}`);
    }
    node.forEachChild(child => { walk(child); return undefined; });
  };
  try { walk(lease.sourceFile); return found; } finally { lease.dispose(); }
}

test("no list that is empty is drawn as the number 0", () => {
  const api = new API();
  try {
    assert.deepEqual([...list("src/ui/**/*.ts"), ...listModules("**/*.ts")].flatMap(file => drawnCounts(api, file, read(file))), []);
    assert.deepEqual(drawnCounts(api, "wrong.ts", 'const a = [open && list?.length && h(Button, {}), !!list.length && h(Button, {}), all.total > 1 && createElement("p"), all.total && createElement("p")];'), ["wrong.ts: list?.length", "wrong.ts: all.total"]);
  } finally { api.close(); }
});

test("no source of the interface or of a module takes a window by its bare name or starts what nobody ends", () => {
  const api = new API();
  try {
    assert.deepEqual([...list("src/ui/**/*.ts"), ...listModules("**/*.ts")].flatMap(file => offences(api, file, read(file))), []);
    const wrong = 'const a = document.createElement("p"); setTimeout(run, 5); el.addEventListener("x", run); new ResizeObserver(run); p.innerHTML = x; const b = { "aria-label": "x" }; const right = win.document.body;';
    assert.deepEqual(offences(api, "wrong.ts", wrong), ["document", "setTimeout", "addEventListener", "ResizeObserver", "innerHTML", "aria-label"].map(name => `wrong.ts: ${name}`));
  } finally { api.close(); }
});

const RICH_FIELD_EXTERNALS = [
  "@codemirror/autocomplete",
  "@codemirror/commands",
  "@codemirror/language",
  "@codemirror/state",
  "@codemirror/view",
  "@lezer/highlight",
] as const;

test("the interface draws with two packages, and only its adapter, its shell and the text field know Obsidian", () => {
  const api = new API();
  try {
    const users = new Map<string, string[]>(), editorOutside: string[] = [];
    for (const file of list("src/ui/**/*.ts")) for (const { name, mode, target } of imports(api, orbit, file)) {
      if (/^@(codemirror|lezer)\//.test(name) && !/^src\/ui\/(?:rich-field|note-layer|shell\/(?:note|reveal)\.ts)/.test(file)) editorOutside.push(`${file}: ${name}`);
      if (!target && mode !== "type") users.set(name, [...users.get(name) ?? [], file]);
    }
    assert.deepEqual(editorOutside, []);
    assert.deepEqual([...users.keys()].sort(), [...RICH_FIELD_EXTERNALS, "@preact/signals", "obsidian", "preact"].sort());
    assert.deepEqual(users.get("obsidian"), ["src/ui/obsidian.ts", "src/ui/rich-field/internals.ts", "src/ui/shell/note.ts", "src/ui/shell/shell.ts", "src/ui/shell/view.ts"]);
    for (const pkg of RICH_FIELD_EXTERNALS) {
      assert.ok(hostPackages.includes(pkg), `${pkg} must be external in the build`);
    }
    const indexImports = imports(api, orbit, "src/ui/index.ts");
    for (const edge of indexImports) {
      assert.equal(RICH_FIELD_EXTERNALS.includes(edge.name as (typeof RICH_FIELD_EXTERNALS)[number]), false, edge.name);
      assert.equal(edge.target?.startsWith("src/ui/rich-field/"), false, edge.name);
    }
  } finally { api.close(); }
});

test("modules get components, not tags and not the library", { tags: ["ui.components"] }, async () => {
  const names = Object.keys(await import("../../src/ui/index.ts"));
  for (const name of ["createElement", "render", "Component", "signal", "effect", "openLayer", "EditorView", "EditorState"]) assert.equal(names.includes(name), false, name);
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

/** Later than the oldest system that the host lets in (iOS 17.4 or a WebView of that age), or not needed so far, by the tables of MDN. */
const LATER = /\b(anchor-name|position-anchor|position-try|anchor\(|interpolate-size|calc-size\(|field-sizing|text-autospace|corner-shape|reading-flow|animation-timeline|light-dark\(|oklch\(from|scrollbar-gutter|content-visibility|transition-behavior|text-wrap)\b|@starting-style|@scope|:popover-open|::backdrop|\bif\(/;

const ONE_SIDE_BORDER = /\bborder-(?:left|right|top|bottom|inline-start|inline-end|block-start|block-end)(?:-width)?\s*:\s*([0-9]+(?:\.[0-9]+)?)px/gi;
const INSET_SIDE_BAR = /\bbox-shadow\s*:[^;]*\binset\s+(-?[0-9]+(?:\.[0-9]+)?)(?:px)?\s+(-?[0-9]+(?:\.[0-9]+)?)(?:px)?\s+0(?:[a-z%]*)?(?:\s+0(?:[a-z%]*)?)?\b/gi;
const STRIP_SIZE = /(?:^|;)\s*(?:inline-size|block-size|width|height)\s*:\s*([0-9]+(?:\.[0-9]+)?)px/gi;

function hasEdgeBar(part: string | undefined, selector: string, body: string): boolean {
  const tabLine = part === "segmented" && /\.orbit-segmented-option(?:\[[^\]]+\])?::after\b/.test(selector);
  const wordLine = part === "editable-word", columnLine = part === "columns" && /\.orbit-columns-(?:edge|tab)\b[^,]*::after\b/.test(selector);
  if (tabLine || wordLine || columnLine) return false;
  for (const match of body.matchAll(ONE_SIDE_BORDER)) if (Number(match[1]) >= 2) return true;
  for (const match of body.matchAll(INSET_SIDE_BAR)) {
    const x = Math.abs(Number(match[1])), y = Math.abs(Number(match[2]));
    if ((x >= 2 && y === 0) || (y >= 2 && x === 0)) return true;
  }
  const isPseudo = /::(?:before|after)\b/.test(selector);
  const isSlow = (part === "button" || part === "switch") && /\[data-slow\].*::after\b/.test(selector);
  if (isPseudo && !isSlow && /\bposition\s*:\s*absolute\b/.test(body) && /\bbackground(?:-color)?\s*:/i.test(body) && !/\bbackground\s*:\s*none\b/i.test(body)) {
    const sizes = [...body.matchAll(STRIP_SIZE)].map(match => Number(match[1])), sign = sizes.length === 2 && sizes.every(size => size <= 16);
    if (!sign && sizes.some(size => size >= 2)) return true;
  }
  return false;
}

/** What a stylesheet may not hold. */
export function styleOffences(file: string, css: string): string[] {
  const part = /parts\/([a-z-]+)\//.exec(file)?.[1], found: string[] = [];
  for (const { selector, body, within } of rulesOf(css)) {
    const say = (what: string) => found.push(`${selector.replace(/\s+/g, " ").slice(0, 60)}: ${what}`);
    if (within.some(outer => !outer.startsWith("@"))) say("nested");
    if (!within[0]?.startsWith("@layer orbit.") && !body.startsWith("all: revert-layer;")) say("outside of our layers");
    if (within.some(outer => /@(media|container)[^{]*\b(width|height)/.test(outer) && outer.startsWith("@media"))) say("asks for the width of the window");
    if (part) for (const one of selector.split(/,(?![^()]*\))/)) if (!one.includes(`.orbit-${part}`) && !one.includes(`[data-kind="${part}"]`)) say("styles another component");
    if (/#[0-9a-f]{3,8}\b|\b(rgb|hsl|oklch|lab)a?\((?!from var\()/i.test(body)) say("a colour that no theme can change");
    if (LATER.test(`${selector}{${body}`) && !within.some(outer => outer.startsWith("@supports"))) say("newer than the oldest phone");
    if (hasEdgeBar(part, selector, body)) say("a bar of 2 px or more at one side");
  }
  return found;
}

test("styles stay in our layers, on their own component, with the colours of the theme, for the oldest phone we name", () => {
  assert.deepEqual(list("src/**/*.css").flatMap(file => styleOffences(file, read(file)).map(issue => `${file}: ${issue}`)), []);
  assert.deepEqual(styleOffences("src/ui/parts/dialog/x.css", "@layer orbit.parts { .orbit-dialog { color: #333; .orbit-dialog-x { top: 0 } } .orbit-icon { top: 0 } @media (max-width: 600px) { .orbit-dialog { anchor-name: --x } } } .orbit-dialog { top: 0 }").map(line => line.split(": ").at(-1)),
    ["nested", "a colour that no theme can change", "styles another component", "asks for the width of the window", "newer than the oldest phone", "outside of our layers"]);
  assert.deepEqual(styleOffences("src/ui/parts/thread/x.css", "@layer orbit.parts { .orbit-thread-a { border-inline-start: 2px solid var(--orbit-ai); } .orbit-thread-b::before { position: absolute; inset-inline-start: 0; inline-size: 3px; background: var(--orbit-here); } .orbit-thread-c { box-shadow: inset 3px 0 0 0 var(--orbit-warn); } }").map(line => line.split(": ").at(-1)),
    ["a bar of 2 px or more at one side", "a bar of 2 px or more at one side", "a bar of 2 px or more at one side"]);
  assert.deepEqual(styleOffences("src/ui/parts/segmented/x.css", "@layer orbit.parts { .orbit-segmented[data-along=\"row\"] > .orbit-segmented-option::after { position: absolute; block-size: 2px; background: var(--orbit-here); } }"), []);
  const strip = (selector: string, sizes: string) => `@layer orbit.parts { ${selector} { position: absolute; ${sizes} background: var(--orbit-here); } }`, bar = ["a bar of 2 px or more at one side"], columns = "src/ui/parts/columns/x.css", days = "src/ui/parts/date-field/x.css";
  const said = (file: string, css: string) => styleOffences(file, css).map(line => line.split(": ").at(-1));
  assert.deepEqual([said(columns, strip(".orbit-columns-edge:hover::after", "inline-size: 2px;")), said(columns, strip('.orbit-columns-tab[aria-selected="true"]::after', "block-size: 2px;")), said(days, strip(".orbit-date-field-slip-day[data-cued]::after", "inline-size: 14px; block-size: 2px;"))], [[], [], []], "a handle, the line of a tab and a small sign are no bars");
  assert.deepEqual([said(columns, strip(".orbit-columns-card::before", "inline-size: 3px;")), said(days, strip(".orbit-date-field-slip-day::before", "inline-size: 3px;")), said(days, strip(".orbit-date-field-slip-day::before", "inline-size: 3px; block-size: 40px;"))], [bar, bar, bar]);
});

test("the title field’s focus underline outranks its borderless resting style", () => {
  const rules = rulesOf(read("src/ui/parts/text-field/text-field.css"));
  const title = '.orbit-text-field[data-size="title"] > .orbit-text-field-input';
  const focused = rules.find(rule => rule.selector.split(",").some(part => part.trim() === title + ":focus-visible"));
  assert.match(focused?.body ?? "", /background:\s*linear-gradient\(var\(--orbit-here\).*1px no-repeat/);
  assert.ok(rules.some(rule => rule.selector === title && rule.body.includes("background: none")));
});

test("only a touch corner toast clears the navbar and home bar; a foot toast stays in the page flow", () => {
  const rules = rulesOf(read("src/ui/parts/toast/toast.css"));
  const lifted = rules.filter(rule => rule.body.includes("--orbit-navbar"));
  assert.deepEqual(lifted.map(rule => rule.selector), ['.orbit-toast[data-place="corner"]']);
  assert.ok(lifted[0]!.within.includes("@media (hover: none)"));
  assert.ok(lifted[0]!.body.includes("inset-block-end: calc(var(--orbit-navbar, 0px) + env(safe-area-inset-bottom, 0px) + 8px)"));
  assert.ok(rules.some(rule => rule.selector === '.orbit-toast[data-place="foot"]' && rule.body.includes("position: static")));
  const above = rules.find(rule => rule.selector === '.orbit-toast[data-corner^="above"]');
  assert.ok(above?.body.includes("inset-block: calc(var(--orbit-tabbar, 0px) + 56px) auto"));
});

test("every variable of Obsidian that we read exists in Obsidian and in all recorded themes", { tags: ["ui.window-styles"] }, () => {
  const themes = JSON.parse(read("test/ui/host/themes.json")) as Record<string, Record<string, string>>;
  const used = new Set([...styles().matchAll(/var\((--(?!orbit-)[a-z0-9-]+)/g)].map(match => match[1]!));
  for (const [theme, values] of Object.entries(themes)) assert.deepEqual([...used].filter(name => !(name in values)), [], theme);
  assert.ok(Object.keys(themes).length >= 12 && used.size > 10);
  const own = new Set([...styles().matchAll(/(--orbit-[a-z-]+):/g)].map(match => match[1]!)), inline = new Set(["--orbit-acts", "--orbit-columns", "--orbit-deepest", "--orbit-digits", "--orbit-export-ratio", "--orbit-export-wide", "--orbit-gutter", "--orbit-level", "--orbit-navbar", "--orbit-port", "--orbit-share", "--orbit-tabbar", "--orbit-toast-room"]);
  assert.deepEqual([...styles().matchAll(/var\((--orbit-[a-z-]+)/g)].map(match => match[1]!).filter(name => !own.has(name) && !inline.has(name)), []);
});

test("every component is in the stock, speaks both languages, and shows each of its states in an example", { tags: ["ui.components"] }, () => {
  assert.deepEqual(stock.map(({ declaration }) => declaration.id).sort(), readdirSync(join(orbit, "src/ui/parts")).sort());
  for (const { declaration, examples } of stock) {
    const shown = new Set(examples.flatMap(example => example.shows)), states = Object.keys(declaration.states);
    assert.deepEqual([...shown].sort(), [...states].sort(), declaration.id);
    const all = [declaration.name, declaration.purpose, ...Object.values(declaration.words), ...Object.values(declaration.states), ...declaration.keys.map(key => key.does), ...examples.map(example => example.name)];
    for (const [zh, en] of all) assert.ok(/\p{Script=Han}/u.test(zh) && en.trim() && !/\p{Script=Han}/u.test(en), `${declaration.id}: ${zh} | ${en}`);
  }
});

test("each file of proofs has its test file beside it, so that no run leaves one out; only what needs the real Obsidian is run by obsidian.mjs", () => {
  const alone = list("test/ui/proofs/*.ts").filter(file => !file.endsWith(".test.ts") && !existsSync(join(orbit, file.replace(/ts$/, "test.ts"))));
  assert.deepEqual(alone, ["test/ui/proofs/inside.ts"]);
});
