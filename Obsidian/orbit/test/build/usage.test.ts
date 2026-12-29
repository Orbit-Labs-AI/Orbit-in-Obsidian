import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { compileBundle, writeUsage } from "../../scripts/build.ts";
import { mapProblem, Places } from "../../server/telemetry/source.ts";
import { isBuild } from "../../server/telemetry/store.ts";
import { modules } from "../../src/modules/index.ts";
import { own } from "../../src/kernel/own.ts";
import { pagesPart } from "../../src/platform/pages/clash.ts";
import { createSignalBridge } from "../../src/platform/services/bridge.ts";
import { telemetryModule } from "../../src/contracts/telemetry.ts";
import { framesOf, type Build } from "../../src/shared/usage.ts";
import { fixture } from "./fixture.ts";


test("the default bundle contains no sender, consent sentence, receiver or source map", { tags: ["telemetry.community-build"] }, async () => {
  const { files, metafiles } = await compileBundle();
  const code = files.get("main.js")!.toString();
  ok(!code.includes("127.0.0.1:8411") && !code.includes("sends its makers") && !code.includes("/v1/days") && !code.includes("telemetry.send"));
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
  strictEqual(code[0], "\n");
  ok(code.includes("127.0.0.1:8411") && code.includes("sends its makers") && code.includes("/v1/days"));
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

test("a planted error points back to its source even with Obsidian text before line one", { tags: ["telemetry.community-build"] }, async t => {
  const root = fixture(t, {
    "manifest.json": JSON.stringify({ version: "0.1.0-dev.71" }),
    "src/main.ts": 'const title = "private";\nthrow new Error(title);',
  });
  const { files, usage } = await compileBundle(root, true);
  ok(usage);
  const folder = fixture(t, {});
  writeUsage(folder, usage);
  const places = new Places(folder);
  await places.open("0.1.0-dev.71");
  let stack = "";
  try { runInNewContext("(function(require) {" + files.get("main.js") + "})()", {}, { filename: "plugin:orbit" }); }
  catch (error) { stack = String((error as Error).stack); }
  const [where] = framesOf(stack);
  ok(where);
  strictEqual(places.of("0.1.0-dev.71", where), "src/main.ts throw new Error(title);");
});
