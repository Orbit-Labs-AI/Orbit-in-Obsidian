import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { craft, renew, type Rule } from "../../scripts/craft.ts";
import { fixture } from "./fixture.ts";

const main = (...files: string[]) => files.map((file, i) => `import * as part${i} from "./${file}"; void part${i};`).join("\n");
const spots = (root: string, rule: Rule) => craft(root).spots[rule].map(one => `${one.file.slice(4)}:${one.line} ${one.what}`);
const code = (...lines: string[]) => lines.join("\n");

test("a file is dead when only tests or dead files come to it, and lives through an entry, a contract, a worker or its shim", t => {
  const root = fixture(t, {
    "src/main.ts": 'import "./modules/index.ts"; void import("./platform/late.ts");',
    "src/modules/index.ts": 'import { live } from "./a/index.ts"; live();',
    "src/modules/a/index.ts": 'export { live } from "./part.ts"; export { unasked } from "./unasked.ts";',
    "src/modules/a/part.ts": "export function live() {}",
    "src/modules/a/unasked.ts": "export const unasked = 1;",
    "src/modules/a/features.ts": "export const features = [];",
    "src/modules/a/tested.ts": 'import { below } from "./below.ts"; export const tested = below;',
    "src/modules/a/below.ts": "export const below = 1;",
    "src/platform/late.ts": "export const late = 1;",
    "src/contracts/coming.ts": 'import type { Shape } from "../shared/shape.ts"; export type Coming = Shape;',
    "src/shared/shape.ts": "export type Shape = string;",
    "src/workers/alphaino.ts": "export {};",
    "src/workers/alphaino/shims/openai-sdk.ts": 'import "./http.ts";',
    "src/workers/alphaino/shims/http.ts": "export {};",
    "src/workers/alphaino/shims/unused.ts": "export {};",
    "test/a.test.ts": 'import { tested } from "../src/modules/a/tested.ts"; void tested;',
  });
  assert.deepEqual(spots(root, "unreached"), [
    "modules/a/below.ts:1 the whole file", "modules/a/tested.ts:1 the whole file", "modules/a/unasked.ts:1 the whole file",
    "workers/alphaino/shims/unused.ts:1 the whole file",
  ]);
});

test("an export is dead when no file of the product takes it and its own file does not need it", t => {
  const root = fixture(t, {
    "src/main.ts": 'import { used, type Taken } from "./shared/a.ts"; import { kept } from "./shared/barrel.ts"; used(); kept(); export type T = Taken;',
    "src/shared/barrel.ts": 'export * from "./b.ts";',
    "src/shared/b.ts": "export function kept() {}\nexport function passedOn() {}",
    "src/shared/a.ts": code(
      "export type Taken = string;", "export type Left = string;", "export function used() { return own(); }", "export function own() { return 1; }",
      "export function itself(): unknown { return itself(); }", "export const { one, two } = { one: 1, two: 2 }, three = two;", "const four = 4; export { four as five };",
    ),
    "test/a.test.ts": 'import { itself } from "../src/shared/a.ts"; itself();',
  });
  assert.deepEqual(spots(root, "unreached"), [
    "shared/a.ts:2 Left", "shared/a.ts:5 itself", "shared/a.ts:6 one", "shared/a.ts:6 three", "shared/a.ts:7 five", "shared/b.ts:2 passedOn",
  ]);
});

const steps = (name: string, count = 12) => Array.from({ length: count }, (_, i) => `  const ${name}${i} = Math.max(${name}.length, ${i}) + ${i} * 2;`);
const work = (name: string, count?: number) => code(`export function ${name}(${name}: string) {`, ...steps(name, count), "}");

test("twelve lines that differ only in names and words are one copy too many; fewer, and lists of one kind, are not", t => {
  const root = fixture(t, {
    "src/shared/a.ts": code('import "./x.ts";', work("first")),
    "src/shared/b.ts": code("// Another comment.", "", work("second").replace("{\n", "{\n\n")),
    "src/shared/c.ts": work("third", 10),
    "src/shared/d.ts": code(...Array.from({ length: 30 }, (_, i) => `export const label${i} = { zh: "${i}", en: "${i}" };`)),
    "src/shared/e.ts": code(...Array.from({ length: 30 }, (_, i) => `export const word${i} = { zh: "${i}", en: "${i}" };`)),
  });
  assert.deepEqual(spots(root, "copies"), ["shared/a.ts:2 13 lines as in src/shared/b.ts:3", "shared/b.ts:3 13 lines as in src/shared/a.ts:2"]);
  writeFileSync(join(root, "src/shared/b.ts"), "export {};");
  writeFileSync(join(root, "src/shared/a.ts"), code(work("first"), work("again")));
  assert.deepEqual(spots(root, "copies"), ["shared/a.ts:1 13 lines as in src/shared/a.ts:15", "shared/a.ts:15 13 lines as in src/shared/a.ts:1"]);
});

const long = (lines: number) => code(...Array.from({ length: lines }, () => "//"), "");

test("a file beyond 700 lines needs a reason, and a reason goes with its need", t => {
  const root = fixture(t, { "src/main.ts": main("shared/a.ts", "shared/b.ts"), "src/shared/a.ts": long(700), "src/shared/b.ts": long(701) });
  assert.deepEqual(spots(root, "long"), ["shared/b.ts:1 701 lines"]);
  assert.match(craft(root).errors.join("\n"), /^long: src\/shared\/b\.ts: 1, the list allows 0: .*craft-reasons\.json/);

  const reason = (rule: string, file: string) => writeFileSync(join(root, "scripts/craft-reasons.json"), JSON.stringify({ [rule]: { [file]: "one table" } }));
  fixtureFolder(root);
  reason("long", "src/shared/b.ts");
  assert.deepEqual(craft(root).errors, []);
  reason("long", "src/shared/a.ts");
  assert.match(craft(root).errors.join("\n"), /src\/shared\/a\.ts: the reason is no longer needed/);
  reason("types", "src/shared/a.ts");
  assert.match(craft(root).errors.join("\n"), /takes no reasons/);
});

test("a caller that lands later is named as a reason, for a file or for a folder", t => {
  const root = fixture(t, {
    "src/main.ts": "export {};", "src/shared/engine/a.ts": "export const a = 1;", "src/shared/engine/b.ts": "export const b = 1;",
    "scripts/craft-reasons.json": JSON.stringify({ unreached: { "src/shared/engine/": "content-7 draws with it" } }),
  });
  assert.deepEqual(craft(root).errors, []);
  writeFileSync(join(root, "src/main.ts"), 'import { a } from "./shared/engine/a.ts"; import { b } from "./shared/engine/b.ts"; void a; void b;');
  assert.match(craft(root).errors.join("\n"), /no longer needed/);
});

test("the end of a subscription, a timer, a listener or a process belongs to somebody", t => {
  const root = fixture(t, {
    "src/kernel/index.ts": code(
      "export type Stop = () => void;",
      "export interface Stay { live(of: string, show: () => void): Stop; call(): Promise<void>; leaving(last: Stop): void }",
      "export interface Context extends Stay { defer(undo: Stop): void }",
      "export interface Screen { title: string }",
      "export class Life { readonly ended = false; own(end: Stop): Stop { return end; } }",
      "export const implement = (start: (context: Context) => void) => start;",
      "export const hint = (life: Life, words: string): Stop => () => { void life; void words; };",
      "export const watch = (words: string): Stop | undefined => words ? () => {} : undefined;",
    ),
    "src/modules/a/kept.ts": code(
      'import { hint, implement, watch, type Context, type Life, type Screen, type Stay, type Stop } from "../../kernel/index.ts";',
      'export default implement(context => { context.live("a", () => {}); context.defer(context.live("a", () => {})); });',
      "class Held { constructor(context: Context) { context.live(\"a\", () => {}); } }",
      'export function draw(screen: Screen, stay: Stay) { stay.live(screen.title, () => {}); void stay.call(); }',
      'export function open(life: Life, made: () => Stay) { hint(life, "a"); life.own(watch("a")!); const stay = made(); stay.live("a", () => {}); return watch("b"); }',
      "export function hear(win: Window, button: HTMLElement, signal: AbortSignal, run: Stop) {",
      '  win.addEventListener("focus", run, { signal }); button.addEventListener("click", run); signal.addEventListener("abort", run, { once: true });',
      '  win.addEventListener("blur", run); const timer = setTimeout(run, 1); new Map([["a", 1]]).set("b", 2);',
      '  return () => { win.removeEventListener("blur", run); clearTimeout(timer); };',
      "}",
      "void Held;",
    ),
    "src/modules/a/lost.ts": code(
      'import { implement, watch, type Context, type Stay, type Stop } from "../../kernel/index.ts";',
      'export const requestsBy = (stay: Stay) => { stay.live("requests", () => {}); };',
      'export default implement(context => { context.live("a", () => { context.live("b", () => {}); }); });',
      'export function helper(on: boolean, context: Context) { if (on) watch("a"); on && watch("b"); void context; }',
      "export function wait(win: Window, run: Stop) {",
      "  setTimeout(run, 1);",
      "  win.setInterval(run, 1);",
      '  win.addEventListener("focus", run);',
      "  new MutationObserver(run);",
      "  return new Promise(done => setTimeout(done, 1));",
      "}",
    ),
  });
  assert.deepEqual(spots(root, "ends").sort(), [
    "modules/a/lost.ts:10 setTimeout", "modules/a/lost.ts:2 stay.live", "modules/a/lost.ts:3 context.live", "modules/a/lost.ts:4 watch", "modules/a/lost.ts:4 watch",
    "modules/a/lost.ts:6 setTimeout", "modules/a/lost.ts:7 setInterval", "modules/a/lost.ts:8 win.addEventListener", "modules/a/lost.ts:9 MutationObserver",
  ]);
});

test("any, a cast through unknown and a silenced compiler count; unknown itself and a cast to a known type do not", t => {
  const root = fixture(t, {
    "src/shared/a.ts": code(
      "export const fine = (value: unknown) => typeof value === \"string\" ? value as string : (value as unknown);", 'export const words = "any // @ts";',
      "export const all: any[] = [];", "export const cast = 1 as unknown as string;", "export const held = (1 as unknown) as string;",
      "// @ts-expect-error: later", 'export const wrong: number = "";', "/* @ts-ignore */",
    ),
  });
  assert.deepEqual(spots(root, "types"), [
    "shared/a.ts:3 any", "shared/a.ts:4 a cast through unknown", "shared/a.ts:5 a cast through unknown", "shared/a.ts:6 @ts-expect-error", "shared/a.ts:8 @ts-ignore",
  ]);
});

test("a let at the top and a constant that a function changes are state; a table filled while loading, a field and a namesake are not", t => {
  const root = fixture(t, {
    "src/shared/a.ts": code(
      "let serial = 0;", "const seen = new Map<string, number>();", "const last = { at: 0 };", "const list: number[] = [];",
      "const table = new Map<string, number>();", 'for (const name of ["a"]) table.set(name, 1);', "const local = [1];",
      "export class Kept { static #all = new Set<string>(); add(name: string) { Kept.#all.add(name); return table.get(name); } }",
      "export function use(local: number[]) { serial++; seen.set(\"a\", 1); last.at = 1; list[0]!++; local.push(1); }", "void local;",
    ),
  });
  assert.deepEqual(spots(root, "state"), ["shared/a.ts:1 serial", "shared/a.ts:2 seen", "shared/a.ts:3 last", "shared/a.ts:4 list"]);
});

const loose = (count: number) => code(...Array.from({ length: count }, (_, i) => `export const loose${i}: any = ${i};`), "");

function fixtureFolder(root: string) {
  writeFileSync(join(root, "scripts/craft.json"), "{}");
}

function listed(t: TestContext, files: Record<string, string>) {
  const root = fixture(t, { "scripts/craft.json": "{}", "src/main.ts": main(...Object.keys(files).map(file => file.slice(4))), ...files });
  renew(root, craft(root).list);
  return root;
}

test("the list only gets shorter: more is red with its place and a way out, less renews it", t => {
  const root = listed(t, { "src/modules/a/x.ts": loose(3), "src/modules/b/x.ts": loose(1) });
  assert.deepEqual(craft(root).errors, []);
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "."], { cwd: root });
  execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b.c", "-c", "commit.gpgsign=false", "commit", "-qm", "a"], { cwd: root });

  writeFileSync(join(root, "src/modules/a/x.ts"), `${loose(3)}export const fresh: any = 1;\n`);
  assert.deepEqual(craft(root).errors.map(one => one.split(": ").slice(0, 3).join(": ")), ["types: src/modules/a/x.ts: 4, the list allows 3", "  src/modules/a/x.ts:4: any"]);

  writeFileSync(join(root, "src/modules/a/x.ts"), loose(1));
  const { errors, list, gone } = craft(root);
  assert.deepEqual([errors, gone], [[], 2]);
  renew(root, list);
  assert.deepEqual(JSON.parse(readFileSync(join(root, "scripts/craft.json"), "utf8")).types, { "src/modules/a/x.ts": 1, "src/modules/b/x.ts": 1 });
  writeFileSync(join(root, "src/modules/a/x.ts"), loose(2));
  assert.equal(craft(root).errors.length > 0, true);
});

test("code that moves takes its entry along, within a module or out of a file that is gone; one module does not pay for another", t => {
  const root = listed(t, { "src/modules/a/x.ts": loose(3), "src/modules/b/x.ts": loose(3), "src/modules/b/y.ts": loose(0) });
  const has = (file: string, count: number) => writeFileSync(join(root, "src/modules", file), loose(count));
  has("a/x.ts", 1);
  has("a/y.ts", 2);
  assert.deepEqual(craft(root).errors.filter(one => one.startsWith("types")), []);
  has("a/y.ts", 0);
  has("b/x.ts", 4);
  assert.match(craft(root).errors.join("\n"), /^types: src\/modules\/b\/x\.ts: 4, the list allows 3/m);
  has("b/x.ts", 3);
  renameSync(join(root, "src/modules/a/x.ts"), join(root, "src/shared.ts"));
  rmSync(join(root, "src/modules/a/y.ts"));
  assert.deepEqual(craft(root).errors.filter(one => one.startsWith("types")), []);
});
