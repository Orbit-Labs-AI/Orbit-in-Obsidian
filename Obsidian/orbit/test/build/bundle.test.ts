import assert from "node:assert/strict";
import { Blob, resolveObjectURL } from "node:buffer";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { gunzipSync, gzipSync } from "node:zlib";
import { compressedBytes } from "../../src/shared/compressed-bytes.ts";
import { packBytes } from "../../scripts/pack-text.ts";
import { buildPlugin, buildWorkers, checkPartCaps, checkSize, compileBundle, measureParts, workerShims, writePlugin } from "../../scripts/build.ts";
import { partCaps } from "../../scripts/bundle-caps.ts";
import { fixture, linkDependencies, pluginManifest } from "./fixture.ts";
import { isEntryPoint } from "../../scripts/entry.ts";

const workerFiles = {
  "src/platform/worker.ts": readFileSync(new URL("../../src/platform/worker.ts", import.meta.url), "utf8"),
  "src/shared/compressed-bytes.ts": readFileSync(new URL("../../src/shared/compressed-bytes.ts", import.meta.url), "utf8"),
};

test("the shipped text table preserves bilingual data, object identity, escapes and tagged literals without evaluating code", { tags: ["runtime.staged-startup"] }, async t => {
  const words = { zh: "离线编辑后，先核对团队维护者。🌎", en: "Verify team maintainers after offline changes.\nUse \"Review\"." };
  const tag = "a long tagged template with \\n and escaped words";
  const root = fixture(t, {
    "manifest.json": "{}",
    "src/main.ts": `export function read() { return ${JSON.stringify(words)}; }
      export const keyed = {"a long property name": "not a directive"};
      export function mixed() { return { flag: true, items: [null, 12, false, "Another long string passed through the dictionary"] }; }
      export const tagged = String.raw\`${tag}\`;
      export const other = ${JSON.stringify(Array.from({ length: 350 }, (_, i) => "Review changes on the local device before sync: " + i))};`,
    ...workerFiles,
    "src/platform/text-table.ts": readFileSync(new URL("../../src/platform/text-table.ts", import.meta.url), "utf8"),
  });
  linkDependencies(root);
  const { files, metafiles } = await compileBundle(root);
  const main = files.get("main.js")!;
  assert.equal(metafiles[0]!.outputs["dist/main.js"]!.bytes, main.length);
  const exports = {} as { read(): typeof words; mixed(): { flag: boolean; items: unknown[] }; keyed: Record<string, string>; tagged: string; other: string[] };
  const module = { exports };
  runInNewContext(main.toString(), { module, atob, TextDecoder, Uint8Array }, { contextCodeGeneration: { strings: false, wasm: false } });
  assert.equal(JSON.stringify(module.exports.read()), JSON.stringify(words));
  assert.notEqual(module.exports.read(), module.exports.read());
  const mixed = module.exports.mixed();
  assert.equal(mixed.flag, true);
  assert.deepEqual([...mixed.items], [null, 12, false, "Another long string passed through the dictionary"]);
  assert.notEqual(mixed.items, module.exports.mixed().items);
  assert.equal(module.exports.keyed["a long property name"], "not a directive");
  assert.equal(module.exports.tagged, tag);
  assert.equal(module.exports.other[349], "Review changes on the local device before sync: 349");
  assert.ok(main.length < 12_000, "repeated static text should be packed once");
});

test("packing saves bytes on short repeated values and preserves nested copies, keys, receivers and literal text", { tags: ["runtime.staged-startup"] }, async t => {
  const special = "𠮷\u2028\u2029\u0000$& \` \\\\ \"\n离线同步\ud800";
  const data = { nested: [{ text: special, list: ["first", "second"] }], truth: true, none: null };
  const steps = Array.from({ length: 700 }, (_, i) =>
    `x.longCounter += x?.readCounter("small value", ${i}) ?? 0;`).join("\n");
  const input = {
    "manifest.json": "{}",
    "src/main.ts": `export function read(id) { return { id, data: ${JSON.stringify(data)}, other: ${JSON.stringify(JSON.stringify(data))} }; }
      export function add(x) { ${steps} return x.longCounter; }
      export function mixed(value) {
        [[], [], [], [], [], [], [], []] = value;
        return { value, label: { zh: "内容", en: "Contents" }, kind: "mixed", enabled: true, count: value.length };
      }
      export function classify(x) {
        switch (typeof x === "string" ? x : "") { case "small value": return \`untagged text with \\\\ and 𠮷\`; default: return ""; }
      }
      export function unusual() { return [{__proto__: {value: 2}}, [-0], [1,,3], {"a long property name": 1}]; }`,
  };
  const raw = fixture(t, input);
  const root = fixture(t, {
    ...input,
    ...workerFiles,
    "src/platform/text-table.ts": readFileSync(new URL("../../src/platform/text-table.ts", import.meta.url), "utf8"),
  });
  linkDependencies(root);
  const baseline = (await compileBundle(raw)).files.get("main.js")!.length;
  const { files, metafiles } = await compileBundle(root);
  const main = files.get("main.js")!;
  const charged = [...measureParts(metafiles[0]!).values()].reduce((total, part) => total + part.bytes, 0);
  assert.ok(charged <= main.length && main.length - charged < 1_000, `charged ${charged} for ${main.length} emitted bytes`);
  assert.deepEqual([...files.keys()].sort(), ["main.js", "manifest.json"]);
  const exports = {} as {
    read(id: number): { id: number; data: typeof data; other: string };
    add(x: unknown): number;
    mixed(value: unknown[]): { label: { zh: string; en: string }; count: number };
    classify(x: unknown): string;
    unusual(): [{ value: number }, [number], number[], Record<string, number>];
  };
  const module = { exports };
  let inflations = 0;
  const decoder = class extends TextDecoder {
    override decode(bytes?: AllowSharedBufferSource) {
      if (bytes?.byteLength) inflations++;
      return super.decode(bytes);
    }
  };
  runInNewContext(main.toString(), { module, atob, TextDecoder: decoder, Uint8Array }, { contextCodeGeneration: { strings: false, wasm: false } });
  assert.equal(inflations, 0, "unread data does not inflate on import");
  const api = module.exports;
  const rows = Array.from({ length: 8 }, () => []);
  api.mixed(rows).label.en = "Changed";
  const fresh = api.mixed(rows);
  assert.equal(fresh.label.en, "Contents");
  assert.equal(inflations, 1, "the same data inflates once");
  assert.equal(fresh.count, rows.length);
  assert.deepEqual(Object.keys(fresh), ["value", "label", "kind", "enabled", "count"]);
  const first = api.read(1);
  first.data.nested[0]!.list.push("changed");
  first.data.nested[0]!.text = "changed";
  assert.equal(JSON.stringify(api.read(2)), JSON.stringify({ id: 2, data, other: JSON.stringify(data) }));
  const counter = { longCounter: 0, readCounter(key: string, i: number) {
    assert.ok(this === counter);
    assert.equal(key, "small value");
    assert.equal(this.longCounter, i);
    return 1;
  } };
  assert.equal(api.add(counter), 700);
  assert.equal(api.classify("small value"), "untagged text with \\ and 𠮷");
  assert.equal(api.classify(null), "");
  const [proto, negative, hole, key] = api.unusual();
  assert.equal(proto.value, 2);
  assert.equal(Object.hasOwn(proto, "__proto__"), false);
  assert.ok(Object.is(negative[0], -0));
  assert.equal(1 in hole, false);
  assert.equal(key["a long property name"], 1);
  assert.ok(baseline - main.length >= 10_000, `Expected to save 10 kB; baseline ${baseline}, packed ${main.length}`);
});

test("packing keeps a leading BOM distinct from empty text across repeated page reads and writes", { tags: ["runtime.staged-startup"] }, async t => {
  const keys = Array.from({ length: 600 }, (_, i) => `x.sharedProperty${i}++;`).join("");
  const files = {
    "manifest.json": "{}",
    "src/platform/pages/text.ts": readFileSync(new URL("../../src/platform/pages/text.ts", import.meta.url), "utf8"),
    "src/shared/diff.ts": readFileSync(new URL("../../src/shared/diff.ts", import.meta.url), "utf8"),
    "src/main.ts": `export { bare, plain, inStyle, styleOf } from "./platform/pages/text.ts";
      export function useKeys(x) { ${keys} }
      export function read(x) {
        return ["\\uFEFF", "\\u{000feff}abc", "\uFEFF", \`\\uFEFF\`, "\\\\uFEFF", "","\\uFEFF\\uFEFF",
          { data: [{ "\\uFEFFa long name": "\\uFEFFa long string to pack" }] },
          { x, title: "\\uFEFFabc", kind: "mixed", shown: true },
          \`\\uFEFFa long template head\${x}\\uFEFFa long template tail\`];
      }`,
  };
  async function load(packed: boolean) {
    const root = fixture(t, packed ? {
      ...files, ...workerFiles,
      "src/platform/text-table.ts": readFileSync(new URL("../../src/platform/text-table.ts", import.meta.url), "utf8"),
    } : files);
    linkDependencies(root);
    const code = (await compileBundle(root)).files.get("main.js")!.toString();
    const module = { exports: {} as typeof import("../../src/platform/pages/text.ts") & { read(value: string): unknown[] } };
    runInNewContext(code, { module, require: createRequire(import.meta.url), atob, TextDecoder, Uint8Array },
      { contextCodeGeneration: { strings: false, wasm: false } });
    return module.exports;
  }
  const plain = await load(false), packed = await load(true);
  for (const original of ["# Untitled\n正文🌍", "甲", "\uFEFF", "\uFEFFabc", "\uFEFF\uFEFFabc", "\uFEFFline\r\nnext", ""]) {
    assert.equal(packed.bare(original), plain.bare(original));
    let raw = original;
    for (let i = 0; i < 5; i++) raw = packed.inStyle(packed.plain(raw), packed.styleOf(raw));
    assert.equal(raw, original);
  }
  assert.equal(JSON.stringify(packed.read("x")), JSON.stringify(plain.read("x")));
});

test("the injected table shares repeated field names after bootstrap without changing methods or receivers", { tags: ["runtime.staged-startup"] }, async t => {
  const keys = Array.from({ length: 600 }, (_, i) => "sharedRecordProperty" + i);
  const root = fixture(t, {
    "manifest.json": pluginManifest,
    ...workerFiles,
    "src/platform/text-table.ts": readFileSync(new URL("../../src/platform/text-table.ts", import.meta.url), "utf8"),
    "src/main.ts": `export function update(target) {
      ${keys.map(key => `target.${key}++;target.${key} += target.${key};`).join("\n")}
      return target;
    }
    export class Counter {
      constructor() { this.sharedRecordProperty2 = 3; }
      get sharedRecordProperty3() { return this.sharedRecordProperty2; }
      set sharedRecordProperty3(n) { this.sharedRecordProperty2 = n; }
      sharedRecordProperty1() { return this.sharedRecordProperty3; }
    }`,
  });
  linkDependencies(root);
  const code = (await buildPlugin(root)).get("main.js")!.toString();
  const module = { exports: {} as { update(target: Record<string, number>): Record<string, number>;
    Counter: new () => { sharedRecordProperty3: number; sharedRecordProperty1(): number } } };
  runInNewContext(code, { module, atob, Uint8Array, TextDecoder }, { contextCodeGeneration: { strings: false, wasm: false } });
  const counter = new module.exports.Counter();
  counter.sharedRecordProperty3 = 42;
  assert.equal(counter.sharedRecordProperty1(), 42);
  assert.equal(counter.sharedRecordProperty1.name, "sharedRecordProperty1");
  const target = Object.fromEntries(keys.map((key, i) => [key, i]));
  assert.ok(module.exports.update(target) === target);
  assert.ok(keys.every((key, i) => target[key] === (i + 1) * 2));
  assert.ok(Buffer.byteLength(code) < 28_000, `expected compact shared keys, got ${Buffer.byteLength(code)} bytes`);
});

test("a large character table is shared with the isolated worker without rewriting its source", { tags: ["runtime.staged-startup"] }, async t => {
  const table = readFileSync(new URL("../../src/shared/match/pinyin-data.ts", import.meta.url), "utf8");
  const root = fixture(t, {
    "manifest.json": pluginManifest,
    "src/shared/table.ts": table,
    ...workerFiles,
    "src/platform/text-table.ts": readFileSync(new URL("../../src/platform/text-table.ts", import.meta.url), "utf8"),
    "src/workers/index.ts": 'import { PINYIN_TABLE } from "../shared/table.ts"; postMessage([PINYIN_TABLE, "末尾"]);',
    "src/main.ts": 'export { PINYIN_TABLE } from "./shared/table.ts"; export { startWorker } from "./platform/worker.ts";',
  });
  linkDependencies(root);
  const main = (await buildPlugin(root)).get("main.js")!;
  const module = { exports: {} as { PINYIN_TABLE: string; startWorker(name: string): { source: Blob } } };
  runInNewContext(main.toString(), {
    module, atob, Blob, TextDecoder, Uint8Array, URL,
    Worker: class { source: Blob; constructor(url: string) { this.source = resolveObjectURL(url)!; } },
  }, { contextCodeGeneration: { strings: false, wasm: false } });
  const restored = await module.exports.startWorker("index").source.text();
  assert.ok(restored === (await buildWorkers(root)).sources.index);
  assert.ok(restored.includes(module.exports.PINYIN_TABLE));
  assert.ok(main.length < Buffer.byteLength(table) + 10_000, `table charged twice in ${main.length} bytes`);
});

test("printable byte pairs preserve the exact gzip stream at every final bit offset", () => {
  const offsets = new Set<number>();
  const source = Array.from({ length: 900 }, (_, i) => `中文\\${i}/${(i * 313) % 701}`).join("\n");
  for (let end = source.length; end > source.length - 100 && offsets.size < 13; end--) {
    const value = source.slice(0, end), data = gzipSync(value, { level: 9 }), packed = packBytes(value);
    assert.ok(!/[^!-~]|["'\\\\]/.test(packed));
    assert.ok(packed.length < data.toString("base64").length);
    assert.ok(data.equals(compressedBytes(packed, atob)));
    offsets.add(data.length * 8 % 13);
  }
  assert.equal(offsets.size, 13);
});

test("a script runs as the entry point even on Node without import.meta.main", () => {
  const filename = import.meta.filename;
  assert.equal(isEntryPoint({ filename }, filename), true);
  assert.equal(isEntryPoint({ filename }, join(import.meta.dirname, "fixture.ts")), false);
  assert.equal(isEntryPoint({ filename }, "[eval]"), false);
  assert.equal(isEntryPoint({ filename, main: false }, filename), false);
  assert.equal(isEntryPoint({ filename, main: true }, ""), true);
});

test("a default bundle rejects the wrong plugin identity and malformed release versions", { tags: ["system.bundle-build"] }, async t => {
  const manifest = JSON.parse(pluginManifest);
  for (const change of [{ id: "orbit-personal" }, { name: "Other" }, { version: "" }, { version: "0.1.0-dev.01" }, { version: "0.2.0" }]) {
    const dir = fixture(t, {
      "manifest.json": JSON.stringify({ ...manifest, ...change }),
      "src/main.ts": "export default 1",
    });
    await assert.rejects(buildPlugin(dir), /manifest\.json/, JSON.stringify(change));
  }
});

test("the plugin is a reproducible, desktop and phone Obsidian plugin without sidecars", { tags: ["system.bundle-build"] }, async t => {
  const dir = fixture(t, {});
  const first = await buildPlugin();
  writePlugin(dir, first);
  const expected = ["main.js", "manifest.json"];
  if (existsSync(new URL("../../src/ui/styles.css", import.meta.url))) expected.push("styles.css");
  assert.deepEqual(readdirSync(dir).sort(), expected);
  for (const [name, data] of await buildPlugin()) {
    assert.ok(readFileSync(join(dir, name)).equals(data), name);
  }
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  assert.equal(manifest.id, "orbit");
  assert.equal(manifest.name, "Orbit in Obsidian");
  assert.equal(manifest.version, "0.1.0-dev.24");
  assert.equal(manifest.minAppVersion, "1.15.0");
  assert.equal(manifest.isDesktopOnly, false);
  const mainText = readFileSync(join(dir, "main.js"), "utf8");
  const intended = (await buildWorkers()).sources.alphaino;
  assert.ok(intended);
  const payloads = [...mainText.matchAll(/["'](H4sI[A-Za-z0-9+/]+=*|~[01]!#[^"']+)["']/g)];
  const matches = payloads.filter(([, data]) => gunzipSync(compressedBytes(data!, atob)).equals(Buffer.from(intended)));
  assert.equal(matches.length, 1, "main.js must contain exactly one gzip copy of the built AlphainO worker");
  assert.match(matches[0]![1]!.slice(0, 4), /^~[01]!#$/, "large worker payloads use printable byte pairs");
  assert.match(mainText, /UNICODE LICENSE V3/);
  assert.match(mainText, /Apache License/);
  assert.doesNotMatch(mainText, /Notify listeners when watched paths change\./);
  assert.throws(() => writePlugin(dir, first), /empty/);
});

test("bundling the shared matcher stays within budget and carries verbatim third-party licence notices", async t => {
  const matchDir = new URL("../../src/shared/match/", import.meta.url);
  const matchFiles: Record<string, string> = {};
  for (const name of readdirSync(matchDir)) {
    if (name.endsWith(".ts")) matchFiles[`src/shared/match/${name}`] = readFileSync(new URL(name, matchDir), "utf8");
  }
  const root = fixture(t, {
    "manifest.json": pluginManifest,
    "THIRD_PARTY_NOTICES.txt": readFileSync(new URL("../../THIRD_PARTY_NOTICES.txt", import.meta.url), "utf8"),
    "src/main.ts": 'export { createMatchIndex } from "./shared/match/index.ts";',
    ...matchFiles,
  });
  const files = await buildPlugin(root);
  assert.deepEqual([...files.keys()].sort(), ["main.js", "manifest.json"]);
  const code = files.get("main.js")!.toString("utf8");
  assert.match(code, /UNICODE LICENSE V3/);
  assert.match(code, /opencc-data/);
  assert.ok(files.get("main.js")!.length > 90_000);
});

test("a desktop adapter and a worker that imports shared code need no extra files or Node on a phone", { tags: ["runtime.staged-startup"] }, async t => {
  const root = fixture(t, {
    "manifest.json": pluginManifest,
    "src/main.ts": `export { startWorker } from "./platform/worker.ts";
      export { desktop } from "./platform/host.ts";`,
    ...workerFiles,
    "src/platform/host.ts": 'export const desktop = () => import("./desktop/os.ts");',
    "src/platform/desktop/os.ts": 'export { platform } from "node:os";',
    "src/workers/math.ts": 'import { sum } from "../shared/sum.ts"; import { label } from "./math/label.ts"; postMessage([label, sum(14, 15)]);',
    "src/workers/math/label.ts": 'export const label = "求和";',
    "src/shared/sum.ts": 'export const sum = (a: number, b: number) => a + b;',
  });
  linkDependencies(root);
  const { files, metafiles } = await compileBundle(root);
  assert.deepEqual([...files.keys()].sort(), ["main.js", "manifest.json"]);
  const graph = metafiles[0]!;
  const payload = measureParts(graph).get("workers")!.files[0]!.file;
  const consumers = Object.entries(graph.inputs).filter(([, input]) => input.imports.some(edge => edge.path === payload));
  assert.deepEqual(consumers.map(([file]) => file), ["src/platform/worker.ts"]);
  let decodes = 0;
  const context = {
    atob(payload: string) {
      decodes++;
      const binary = atob(payload);
      assert.equal(binary.slice(0, 2), "\x1f\x8b");
      return binary;
    },
    module: { exports: {} as { startWorker: (id: string) => { source: Blob; url: string } } },
    Blob, URL,
    Worker: class {
      source: Blob;
      url: string;
      constructor(url: string, options: WorkerOptions) {
        assert.equal(options.type, "module");
        this.url = url;
        this.source = resolveObjectURL(url)!;
      }
    },
  };
  const code = files.get("main.js")!.toString();
  assert.doesNotMatch(code, /求和/);
  runInNewContext(code, context);
  const start = context.module.exports.startWorker;
  assert.equal(decodes, 0);
  const decode = context.atob;
  context.atob = () => "broken payload";
  assert.throws(() => start("math"), /gzip/i);
  context.atob = decode;
  const worker = start("math");
  assert.equal(decodes, 1);
  assert.equal(await worker.source.text(), (await buildWorkers(root)).sources.math);
  assert.equal(await start("math").source.text(), await worker.source.text());
  assert.equal(decodes, 1);
  assert.equal(resolveObjectURL(worker.url), undefined);
  const messages: unknown[] = [];
  runInNewContext(await worker.source.text(), { postMessage: (value: unknown) => messages.push(value) });
  assert.deepEqual(Array.from(messages[0] as unknown[]), ["求和", 29]);
  assert.throws(() => start("math/label"), /math\/label/);
  assert.throws(() => start("missing"), /missing/);
});

test("desktop imports use the host loader only when requested, not native import() in the plugin window", async t => {
  const root = fixture(t, {
    "manifest.json": pluginManifest,
    "src/main.ts": 'export { desktop } from "./platform/host.ts"',
    "src/platform/host.ts": 'export const desktop = () => import("./desktop/os.ts")',
    "src/platform/desktop/os.ts": 'export const os = async () => (await import("node:os")).platform()',
  });
  const code = (await buildPlugin(root)).get("main.js")!.toString();
  assert.doesNotMatch(code, /\bimport\s*\(/);
  const module = { exports: {} as { desktop(): Promise<{ os(): Promise<string> }> } };
  const loaded: string[] = [];
  const require = createRequire(import.meta.url);
  runInNewContext(code, { module, require: (name: string) => { loaded.push(name); return require(name); } });
  assert.deepEqual(loaded, []);
  assert.equal(await (await module.exports.desktop()).os(), process.platform);
  assert.deepEqual(loaded, ["node:os"]);
});

test("the editor uses the host copies of CodeMirror and Lezer, not bundled copies", async t => {
  const root = fixture(t, {
    "manifest.json": pluginManifest,
    "src/main.ts": 'import "@codemirror/view"; import "@lezer/common"',
    "node_modules/@codemirror/view/index.js": 'throw new Error("duplicate view")',
    "node_modules/@lezer/common/index.js": 'throw new Error("duplicate parser")',
  });
  const loaded: string[] = [];
  const files = await buildPlugin(root);
  runInNewContext(files.get("main.js")!.toString(), { require: (name: string) => loaded.push(name) });
  assert.deepEqual(loaded, ["@codemirror/view", "@lezer/common"]);
});

test("an optional UI stylesheet and its local imports become one syncable stylesheet", async t => {
  const root = fixture(t, {
    "manifest.json": pluginManifest,
    "src/main.ts": 'export default class Plugin {}',
    "src/ui/styles.css": '@import "./parts/button.css"; .orbit-tab { padding: 4px; }',
    "src/ui/parts/button.css": ".orbit-button { color: red; }",
  });
  const files = await buildPlugin(root);
  assert.deepEqual([...files.keys()].sort(), ["main.js", "manifest.json", "styles.css"]);
  const css = files.get("styles.css")!.toString();
  assert.match(css, /\.orbit-button/);
  assert.match(css, /\.orbit-tab/);
  assert.doesNotMatch(css, /@import/);
});

test("an npm dependency cannot smuggle a Node or Electron import into the phone bundle", async t => {
  for (const name of ["node:fs", "fs/promises", "electron"]) {
    const root = fixture(t, {
      "manifest.json": pluginManifest,
      "src/main.ts": 'import "outer";',
      "node_modules/outer/index.js": 'require("inner");',
      "node_modules/inner/index.js": `require("${name}");`,
    });
    await assert.rejects(buildPlugin(root), error => String(error).includes(name) && String(error).includes("inner"));
  }
});

test("the reviewed byte budget cannot remove the per-file sync limit", () => {
  assert.doesNotThrow(() => checkSize("main.js", 100, 100));
  assert.throws(() => checkSize("main.js", 101, 100), /main.js.*101.*100/);
  assert.throws(() => checkSize("main.js", 5_000_001, 6_000_000), /5000000/);
});

test("per-part bundle caps refuse only a changed part above its cap with its three largest files while another part passes", async t => {
  const keys = Object.keys(partCaps);
  assert.deepEqual(keys, [...keys].sort(), "scripts/bundle-caps.ts must stay sorted so zones do not collide");

  const dir = fixture(t, {
    "manifest.json": "{}",
    "src/main.ts": 'export * from "./modules/alpha/index.ts"; export * from "./modules/beta/index.ts";',
    "src/modules/alpha/index.ts": 'export { a1 } from "./one.ts"; export { a2 } from "./two.ts"; export { a3 } from "./three.ts"; export { a4 } from "./four.ts";',
    "src/modules/alpha/one.ts": `export const a1 = "${"a".repeat(500)}";`,
    "src/modules/alpha/two.ts": `export const a2 = "${"b".repeat(350)}";`,
    "src/modules/alpha/three.ts": `export const a3 = "${"c".repeat(200)}";`,
    "src/modules/alpha/four.ts": 'export const a4 = "d";',
    "src/modules/beta/index.ts": 'export const beta = "small";',
  });
  const { metafiles } = await compileBundle(dir);
  const metafile = metafiles[0]!;
  const measured = measureParts(metafile);
  const mainInputs = Object.values(metafile.outputs).find(output => output.entryPoint === "src/main.ts")!.inputs;
  const totalInputBytes = Object.values(mainInputs).reduce((sum, info) => sum + info.bytesInOutput, 0);
  const totalPartBytes = [...measured.values()].reduce((sum, bucket) => sum + bucket.bytes, 0);
  assert.equal(totalPartBytes, totalInputBytes, "every input must be charged exactly once");

  const caps = { glue: 10_000, "module:alpha": 400, "module:beta": 10_000 };
  assert.doesNotThrow(() => checkPartCaps(metafile, caps, ["src/modules/beta/index.ts"]));
  assert.throws(
    () => checkPartCaps(metafile, caps, ["src/modules/alpha/one.ts"]),
    error => {
      const text = String(error);
      return text.includes("module:alpha")
        && text.includes("src/modules/alpha/one.ts")
        && text.includes("src/modules/alpha/two.ts")
        && text.includes("src/modules/alpha/three.ts")
        && !text.includes("src/modules/alpha/four.ts");
    },
  );
  assert.throws(() => checkPartCaps(metafile, caps, null), /module:alpha/);
});

test("worker shims verify pinned package versions and fail closed on missing files, changed exports, unexpected importers or Node builtins", async t => {
  const repoRoot = new URL("../../../../", import.meta.url);
  for (const rule of workerShims) {
    const pkgJson = JSON.parse(readFileSync(new URL(`node_modules/${rule.pkg}/package.json`, repoRoot), "utf8")) as { version: string };
    assert.equal(pkgJson.version, rule.version, `pinned version drift for ${rule.pkg}`);
  }

  const baseFixture = (files: Record<string, string>) => fixture(t, {
    "manifest.json": pluginManifest,
    "src/main.ts": "export default class {}",
    ...files,
  });

  const missingTarget = baseFixture({
    "src/workers/w.ts": 'import { x } from "@earendil-works/pi-ai/dist/api/openai-responses.js"; console.log(x);',
    "node_modules/@earendil-works/pi-ai/package.json": JSON.stringify({ name: "@earendil-works/pi-ai", version: "1.12.0" }),
    "node_modules/@earendil-works/pi-ai/dist/api/openai-responses.js": 'import { getProviderEnvValue } from "../utils/provider-env.js"; export const x = getProviderEnvValue("K");',
  });
  await assert.rejects(buildWorkers(missingTarget), /upstream module not found/);

  const changedExport = baseFixture({
    "src/workers/w.ts": 'import { x } from "@earendil-works/pi-ai/dist/api/openai-responses.js"; console.log(x);',
    "node_modules/@earendil-works/pi-ai/package.json": JSON.stringify({ name: "@earendil-works/pi-ai", version: "1.12.0" }),
    "node_modules/@earendil-works/pi-ai/dist/utils/provider-env.js": "export function getProviderEnvValue() {} export function extra() {}",
    "node_modules/@earendil-works/pi-ai/dist/api/openai-responses.js": 'import { getProviderEnvValue } from "../utils/provider-env.js"; export const x = getProviderEnvValue("K");',
  });
  await assert.rejects(buildWorkers(changedExport), /upstream exports changed/);

  const wrongVersion = baseFixture({
    "src/workers/w.ts": 'import { x } from "@earendil-works/pi-ai/dist/api/openai-responses.js"; console.log(x);',
    "node_modules/@earendil-works/pi-ai/package.json": JSON.stringify({ name: "@earendil-works/pi-ai", version: "1.13.0" }),
    "node_modules/@earendil-works/pi-ai/dist/utils/provider-env.js": "export function getProviderEnvValue() {}",
    "node_modules/@earendil-works/pi-ai/dist/api/openai-responses.js": 'import { getProviderEnvValue } from "../utils/provider-env.js"; export const x = getProviderEnvValue("K");',
  });
  await assert.rejects(buildWorkers(wrongVersion), /version is 1.13.0, expected 1.12.0/);

  const unexpectedImporter = baseFixture({
    "src/workers/w.ts": 'import { x } from "@earendil-works/pi-ai/dist/api/other.js"; console.log(x);',
    "node_modules/@earendil-works/pi-ai/package.json": JSON.stringify({ name: "@earendil-works/pi-ai", version: "1.12.0" }),
    "node_modules/@earendil-works/pi-ai/dist/utils/provider-env.js": "export function getProviderEnvValue() {}",
    "node_modules/@earendil-works/pi-ai/dist/api/other.js": 'import { getProviderEnvValue } from "../utils/provider-env.js"; export const x = getProviderEnvValue("K");',
  });
  await assert.rejects(buildWorkers(unexpectedImporter), /unexpected importer/);

  const unexpectedSdkImport = baseFixture({
    "src/workers/w.ts": 'import { x } from "@earendil-works/pi-ai/dist/api/google-generative-ai.js"; console.log(x);',
    "node_modules/@earendil-works/pi-ai/package.json": JSON.stringify({ name: "@earendil-works/pi-ai", version: "1.12.0" }),
    "node_modules/@earendil-works/pi-ai/dist/api/google-generative-ai.js": 'import { GoogleGenAI, Live } from "@google/genai"; export const x = [GoogleGenAI, Live];',
    "node_modules/@google/genai/package.json": JSON.stringify({ name: "@google/genai", version: "3.6.1" }),
    "node_modules/@google/genai/dist/web/index.mjs": "export class GoogleGenAI {} export class Live {}",
  });
  await assert.rejects(buildWorkers(unexpectedSdkImport), /unexpected imports from @google\/genai/);

  const nodeBuiltin = baseFixture({
    "src/workers/w.ts": 'import fs from "node:fs"; console.log(fs);',
  });
  await assert.rejects(buildWorkers(nodeBuiltin), /cannot import Node builtin node:fs/);

  const goodShim = baseFixture({
    "src/workers/w.ts": 'import { x } from "@earendil-works/pi-ai/dist/api/openai-responses.js"; postMessage(x);',
    "node_modules/@earendil-works/pi-ai/package.json": JSON.stringify({ name: "@earendil-works/pi-ai", version: "1.12.0" }),
    "node_modules/@earendil-works/pi-ai/dist/utils/provider-env.js": 'export function getProviderEnvValue(n) { return require("node:fs").readFileSync(n); }',
    "node_modules/@earendil-works/pi-ai/dist/api/openai-responses.js": 'import { getProviderEnvValue } from "../utils/provider-env.js"; export const x = [getProviderEnvValue("K", { K: "ok" }), getProviderEnvValue("PATH")];',
  });
  const built = await buildWorkers(goodShim);
  assert.ok(built.matchedShims.has("@earendil-works/pi-ai/dist/utils/provider-env.js"));
  const received: unknown[] = [];
  runInNewContext(built.sources.w!, { postMessage: (v: unknown) => received.push(v), process: { env: { PATH: "secret" } } });
  assert.deepEqual(Array.from(received[0] as unknown[]), ["ok", undefined]);

  const realWorkers = await buildWorkers();
  for (const rule of workerShims) {
    assert.ok(realWorkers.matchedShims.has(rule.id), `real worker bundle must activate shim ${rule.id}`);
  }
});
