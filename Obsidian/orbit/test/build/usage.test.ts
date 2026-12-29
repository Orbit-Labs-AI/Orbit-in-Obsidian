import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { gunzipSync } from "node:zlib";
import { compileBundle, writeUsage } from "../../scripts/build.ts";
import { mapProblem, Places } from "../../server/telemetry/source.ts";
import { isBuild } from "../../server/telemetry/store.ts";
import { modules } from "../../src/modules/index.ts";
import { own } from "../../src/kernel/own.ts";
import { pagesPart } from "../../src/platform/pages/clash.ts";
import { createSignalBridge } from "../../src/platform/services/bridge.ts";
import { telemetryModule } from "../../src/contracts/telemetry.ts";
import { framesOf, type Build } from "../../src/shared/usage.ts";
import { fixture, linkDependencies } from "./fixture.ts";

function decodePackedBytes(data: string): Buffer {
  if (data[0] !== "~") return Buffer.from(data, "base64");
  const extra = data.charCodeAt(1) - 48, alphabet = data.slice(2, 93), body = data.slice(93);
  const reverse = new Int16Array(128).fill(-1);
  for (let i = 0; i < alphabet.length; i++) reverse[alphabet.charCodeAt(i)] = i;
  const out = new Uint8Array(Math.floor(body.length / 2 * 13 / 8) - extra);
  let value = 0, bits = 0, at = 0;
  for (let i = 0; i < body.length; i += 2) {
    value |= (reverse[body.charCodeAt(i)]! + reverse[body.charCodeAt(i + 1)]! * 91) << bits;
    bits += 13;
    while (bits >= 8 && at < out.length) {
      out[at++] = value & 255;
      value >>>= 8;
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function unpackStrings(code: string) {
  const chunks: string[] = [code];
  for (const [, data] of code.matchAll(/["'](H4sI[A-Za-z0-9+/]+=*)["']/g)) {
    chunks.push(gunzipSync(Buffer.from(data!, "base64")).toString("utf8"));
  }
  for (const [, data] of code.matchAll(/["'](~[01]!#[^"'\\]+)["']/g)) {
    chunks.push(gunzipSync(decodePackedBytes(data!)).toString("utf8"));
  }
  return chunks.join("\n");
}

test("the default bundle contains no sender, consent sentence, receiver or source map", { tags: ["telemetry.community-build"] }, async () => {
  const { files, metafiles } = await compileBundle();
  const text = unpackStrings(files.get("main.js")!.toString());
  ok(!text.includes("127.0.0.1:8411") && !text.includes("sends its makers") && !text.includes("/v1/days") && !text.includes("telemetry.send"));
  deepStrictEqual(metafiles.flatMap(meta => Object.keys(meta.inputs).filter(file => /^src\/(?:modules\/telemetry\/|contracts\/telemetry\.ts$|(?:modules|shared)\/usage\.ts$)/.test(file))), []);
  ok(!files.has("main.js.map"));
});

test("--usage keeps its map outside the plugin and describes every operation including undo", { tags: ["telemetry.community-build"] }, async t => {
  const { files, metafiles, usage } = await compileBundle(undefined, true);
  const inputs = metafiles[0]!.outputs["dist/main.js"]!.inputs;
  const sender = Object.entries(inputs).filter(([name]) => /^src\/modules\/(telemetry\/|usage\.ts$)/.test(name))
    .reduce((bytes, [, file]) => bytes + file.bytesInOutput, 0);
  ok(sender > 0 && sender <= 12 * 1024, "Usage module: " + sender + " bytes");
  ok(usage);
  const code = files.get("main.js")!.toString();
  const text = unpackStrings(code);
  strictEqual(code[0], "\n");
  ok(text.includes("127.0.0.1:8411") && text.includes("sends its makers") && text.includes("/v1/days"));
  ok(!files.has("main.js.map"));
  const folder = fixture(t, {});
  writeUsage(folder, usage);
  const version = JSON.parse(files.get("manifest.json")!.toString()).version;
  const build = JSON.parse(readFileSync(join(folder, version + ".json"), "utf8")) as Build;
  ok(isBuild(build));
  strictEqual(build.version, version);
  ok(build.modules.includes("host") && build.modules.includes("pages") && build.operations.includes("pages.both-versions"));
  const list = [own, createSignalBridge().module.of, pagesPart, ...modules.map(m => m.of), telemetryModule];
  deepStrictEqual(build.operations, list.flatMap(of => Object.values(of.operations ?? {}).map(op => op.id)).sort());
  ok(build.operations.includes("ops.undo"));
  strictEqual(mapProblem(JSON.parse(readFileSync(join(folder, version + ".map"), "utf8"))), undefined);
});

test("a planted error points back to its source even with Obsidian text before line one and packed text tables", { tags: ["telemetry.community-build"] }, async t => {
  const root = fixture(t, {
    "manifest.json": JSON.stringify({ version: "0.1.0-dev.71" }),
    "src/main.ts": [
      'export const banner = { zh: "这是会被打包进压缩字符串表的长文本，用来验证列号重映射。", en: "A long packed string literal before the throw so column offsets shift." };',
      'const title = "private";',
      'throw new Error(title + banner.en.slice(0, 0));',
    ].join("\n"),
    "src/shared/compressed-bytes.ts": readFileSync(new URL("../../src/shared/compressed-bytes.ts", import.meta.url), "utf8"),
    "src/platform/worker.ts": readFileSync(new URL("../../src/platform/worker.ts", import.meta.url), "utf8"),
    "src/platform/text-table.ts": readFileSync(new URL("../../src/platform/text-table.ts", import.meta.url), "utf8"),
  });
  linkDependencies(root);
  const { files, usage } = await compileBundle(root, true);
  ok(usage);
  const folder = fixture(t, {});
  writeUsage(folder, usage);
  const places = new Places(folder);
  await places.open("0.1.0-dev.71");
  let stack = "";
  const mainJs = files.get("main.js")!.toString();
  ok(!mainJs.includes("A long packed string literal before the throw"), "banner string should be packed into text table");
  const mod = { exports: {} };
  try {
    runInNewContext(
      "(function(require, module, exports) {" + mainJs + "})(undefined, mod, mod.exports)",
      { atob, TextDecoder, Uint8Array, mod },
      { filename: "plugin:orbit" },
    );
  } catch (error) { stack = String((error as Error).stack); }
  ok(stack.includes("Error: private"), stack);
  const [where] = framesOf(stack);
  ok(where);
  strictEqual(places.of("0.1.0-dev.71", where), "src/main.ts throw new Error(title + banner.en.slice(0, 0));");
});
