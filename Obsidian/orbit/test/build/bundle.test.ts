import assert from "node:assert/strict";
import { Blob, resolveObjectURL } from "node:buffer";
import { cpSync, existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { gunzipSync, gzipSync } from "node:zlib";
import { compressedBytes } from "../../src/shared/compressed-bytes.ts";
import { buildPlugin, buildWorkers, compileBundle, measureParts, packWorker, workerShims, writePlugin } from "../../scripts/build.ts";
import { packGuide } from "../../scripts/guide-pack.ts";
import { fixture, linkDependencies, pluginManifest } from "./fixture.ts";
import { isEntryPoint } from "../../scripts/entry.ts";

const workerFiles = {
  "src/platform/worker.ts": readFileSync(new URL("../../src/platform/worker.ts", import.meta.url), "utf8"),
  "src/shared/compressed-bytes.ts": readFileSync(new URL("../../src/shared/compressed-bytes.ts", import.meta.url), "utf8"),
};

test("the bundled page helpers preserve note text and byte-order marks across saves", { tags: ["runtime.staged-startup"] }, async t => {
  const root = fixture(t, {
    "manifest.json": pluginManifest,
    "src/platform/pages/text.ts": readFileSync(new URL("../../src/platform/pages/text.ts", import.meta.url), "utf8"),
    "src/shared/diff.ts": readFileSync(new URL("../../src/shared/diff.ts", import.meta.url), "utf8"),
    "src/main.ts": 'export { bare, plain, inStyle, styleOf } from "./platform/pages/text.ts";',
  });
  linkDependencies(root);
  const code = (await buildPlugin(root)).get("main.js")!.toString();
  const module = { exports: {} as typeof import("../../src/platform/pages/text.ts") };
  runInNewContext(code, { module, require: createRequire(import.meta.url) },
    { contextCodeGeneration: { strings: false, wasm: false } });
  const { bare, plain, inStyle, styleOf } = module.exports;
  for (const original of ["# Untitled\n正文🌍", "甲", "\uFEFF", "\uFEFFabc", "\uFEFF\uFEFFabc", "\uFEFFline\r\nnext", ""]) {
    assert.equal(bare(original), original.replace(/^\uFEFF/, ""));
    let raw = original;
    for (let i = 0; i < 5; i++) raw = inStyle(plain(raw), styleOf(raw));
    assert.equal(raw, original);
  }
});

test("printable byte pairs preserve the exact gzip stream at every final bit offset", () => {
  const offsets = new Set<number>();
  const source = Array.from({ length: 900 }, (_, i) => `中文\\${i}/${(i * 313) % 701}`).join("\n");
  for (let end = source.length; end > source.length - 100 && offsets.size < 13; end--) {
    const value = source.slice(0, end), data = gzipSync(value, { level: 9 }), packed = packWorker(value);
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

test("the bundle rejects a missing or blank skill in either language or the MIT collection", { tags: ["system.bundle-build", "tool.skills"] }, t => {
  const root = fixture(t, {});
  const skills = join(root, "Obsidian", "orbit", "skills");
  cpSync(new URL("../../skills/", import.meta.url), skills, { recursive: true });
  for (const name of ["orbit.md", "orbit.zh-CN.md", "obsidian-skills/json-canvas/SKILL.md"]) {
    const path = join(skills, name);
    const original = readFileSync(path);
    unlinkSync(path);
    assert.throws(() => packGuide(root), { code: "ENOENT", path });
    writeFileSync(path, "  \n");
    assert.throws(() => packGuide(root), { message: `Empty skill: ${path}` });
    writeFileSync(path, original);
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
  const workers = (await buildWorkers()).sources;
  assert.ok(workers.alphaino);
  const guide = packGuide(resolve(import.meta.dirname, "../../../.."), { usage: false });
  const payloads = [...mainText.matchAll(/["'](H4sI[A-Za-z0-9+/]+=*|~[01]!#[^"']+)["']/g)].map(match => match[1]!);
  assert.ok(payloads.includes(guide.skills), "main.js must contain the packed skills");
  assert.equal(payloads.length, Object.keys(workers).length + 3, "only complete workers, the guide and skills are compressed");
  assert.ok(payloads.includes(guide.meta), "main.js must contain the packed guide metadata");
  assert.ok(payloads.includes(guide.body), "main.js must contain the packed guide body");
  const decoded = payloads.map(data => gunzipSync(compressedBytes(data, atob)));
  for (const [name, source] of Object.entries(workers)) {
    const bytes = Buffer.from(source);
    const matches = payloads.filter((_, i) => decoded[i]!.equals(bytes));
    assert.equal(matches.length, 1, `main.js must contain one exact gzip copy of the ${name} worker`);
    if (name === "alphaino") assert.match(matches[0]!.slice(0, 4), /^~[01]!#$/, "large worker payloads use printable byte pairs");
  }
  assert.match(mainText, /UNICODE LICENSE V3/);
  assert.match(mainText, /Apache License/);
  assert.doesNotMatch(mainText, /Notify listeners when watched paths change\./);
  assert.throws(() => writePlugin(dir, first), /empty/);
});

test("bundling the shared matcher carries verbatim third-party licence notices", async t => {
  const matchDir = new URL("../../src/shared/match/", import.meta.url);
  const matchFiles: Record<string, string> = {};
  for (const name of readdirSync(matchDir)) {
    if (name.endsWith(".ts")) matchFiles[`src/shared/match/${name}`] = readFileSync(new URL(name, matchDir), "utf8");
  }
  const root = fixture(t, {
    "manifest.json": pluginManifest,
    "THIRD_PARTY_NOTICES.txt": readFileSync(new URL("../../THIRD_PARTY_NOTICES.txt", import.meta.url), "utf8"),
    "src/main.ts": 'export { createMatchIndex } from "./shared/match/index.ts";',
    "src/shared/memo.ts": readFileSync(new URL("../memo.ts", matchDir), "utf8"),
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
