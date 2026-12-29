import assert from "node:assert/strict";
import { Blob, resolveObjectURL } from "node:buffer";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { buildPlugin, checkSize, writePlugin } from "../../scripts/build.ts";
import { fixture } from "./fixture.ts";

test("the plugin is a reproducible, desktop and phone Obsidian plugin without sidecars", async t => {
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
  assert.match(mainText, /UNICODE LICENSE V3/);
  assert.match(mainText, /Apache License/);
  assert.doesNotMatch(mainText, /Notify listeners when watched paths change\./);
  assert.throws(() => writePlugin(dir, first), /empty/);
});

test("bundling features.ts strips builder-only what and platforms fields from main.js", async t => {
  const root = fixture(t, {
    "manifest.json": "{}",
    "src/main.ts": 'export { features } from "./modules/shelf/features.ts";',
    "src/shared/registry.ts": readFileSync(new URL("../../src/shared/registry.ts", import.meta.url), "utf8"),
    "src/modules/shelf/features.ts": `import type { Feature } from "../../shared/registry.ts";
export const features = [
  { id: "shelf.pin", zh: "置顶笔记", en: "Pin note", what: "BUILDER_ONLY_WHAT_PIN", platforms: "all" },
  {
    id: "shelf.run",
    zh: "外部运行",
    en: "Run external tool",
    what: "BUILDER_ONLY_WHAT_RUN",
    solo: "hidden",
    level: "advanced",
    platforms: { mobile: "no: BUILDER_ONLY_MOBILE_NO", linux: "another way: BUILDER_ONLY_LINUX_WAY" },
  },
] as const satisfies readonly Feature<"shelf">[];
`,
  });
  const code = (await buildPlugin(root)).get("main.js")!.toString("utf8");
  for (const secret of ["BUILDER_ONLY_WHAT_PIN", "BUILDER_ONLY_WHAT_RUN", "BUILDER_ONLY_MOBILE_NO", "BUILDER_ONLY_LINUX_WAY"]) {
    assert.doesNotMatch(code, new RegExp(secret));
  }
  assert.doesNotMatch(code, /\bplatforms\b/);
  const mod = { exports: {} as { features: readonly Record<string, unknown>[] } };
  runInNewContext(code, { module: mod, exports: mod.exports });
  assert.deepEqual(structuredClone(mod.exports.features), [
    { id: "shelf.pin", zh: "置顶笔记", en: "Pin note" },
    { id: "shelf.run", zh: "外部运行", en: "Run external tool", solo: "hidden", level: "advanced" },
  ]);
});

test("bundling the shared matcher stays within budget and carries verbatim third-party licence notices", async t => {
  const matchDir = new URL("../../src/shared/match/", import.meta.url);
  const matchFiles: Record<string, string> = {};
  for (const name of readdirSync(matchDir)) {
    if (name.endsWith(".ts")) matchFiles[`src/shared/match/${name}`] = readFileSync(new URL(name, matchDir), "utf8");
  }
  const root = fixture(t, {
    "manifest.json": "{}",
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

test("a desktop adapter and a worker that imports shared code need no extra files or Node on a phone", async t => {
  const root = fixture(t, {
    "manifest.json": "{}",
    "src/main.ts": `export { startWorker } from "./platform/worker.ts";
      export { desktop } from "./platform/host.ts";`,
    "src/platform/worker.ts": readFileSync(new URL("../../src/platform/worker.ts", import.meta.url), "utf8"),
    "src/platform/host.ts": 'export const desktop = () => import("./desktop/os.ts");',
    "src/platform/desktop/os.ts": 'export { platform } from "node:os";',
    "src/workers/math.ts": 'import { sum } from "../shared/sum.ts"; import { label } from "./math/label.ts"; postMessage([label, sum(14, 15)]);',
    "src/workers/math/label.ts": 'export const label = "求和";',
    "src/shared/sum.ts": 'export const sum = (a: number, b: number) => a + b;',
  });
  const files = await buildPlugin(root);
  assert.deepEqual([...files.keys()].sort(), ["main.js", "manifest.json"]);
  const context = {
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
  assert.match(code, /求和/);
  runInNewContext(code, context);
  const start = context.module.exports.startWorker;
  const worker = start("math");
  assert.equal(resolveObjectURL(worker.url), undefined);
  const messages: unknown[] = [];
  runInNewContext(await worker.source.text(), { postMessage: (value: unknown) => messages.push(value) });
  assert.deepEqual(Array.from(messages[0] as unknown[]), ["求和", 29]);
  assert.throws(() => start("math/label"), /math\/label/);
  assert.throws(() => start("missing"), /missing/);
});

test("desktop imports use the host loader only when requested, not native import() in the plugin window", async t => {
  const root = fixture(t, {
    "manifest.json": "{}",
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
    "manifest.json": "{}",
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
    "manifest.json": "{}",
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
      "manifest.json": "{}",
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
