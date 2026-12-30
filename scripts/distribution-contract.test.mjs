import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { compileBundle } from "../Obsidian/orbit/scripts/build.ts";
import { PRODUCT_NAME } from "../Obsidian/orbit/src/kernel/brand.ts";
import { fixture } from "../Obsidian/orbit/test/build/fixture.ts";

const root = resolve(import.meta.dirname, "..");
const receiver = "https://usage.example.invalid";
const plugin = "Obsidian/orbit";
const manifest = { id: "orbit", name: PRODUCT_NAME, version: "0.1.0-dev.24" };
const telemetry = /telemetry\.(?:send|sent)|fhxgs\.cc|\/v1\/days|ORBIT_USAGE|fixture-direct-only|whether usage data is sent|是否发送使用数据/i;

function project(t, changes = {}) {
  const cwd = fixture(t, {
    [plugin + "/manifest.json"]: JSON.stringify(manifest),
    [plugin + "/src/main.ts"]: 'if (ORBIT_USAGE) import("./modules/telemetry/start.ts");',
    [plugin + "/src/modules/index.ts"]: "export const modules = [];",
    [plugin + "/src/modules/usage.ts"]: "export function usageBuild(_parts, version) { return { version }; }",
    [plugin + "/src/modules/telemetry/start.ts"]: 'console.log("fixture-direct-only", "telemetry.send", "telemetry.sent", ORBIT_USAGE.version, ORBIT_USAGE.to);',
    ...changes
  });
  for (const path of ["package.json", "package-lock.json", ".github/rulesets", "scripts/public-readiness.mjs",
    "scripts/rulesets.mjs", "scripts/provenance-guard.mjs", plugin + "/package.json", plugin + "/scripts", plugin + "/skills",
    plugin + "/THIRD_PARTY_NOTICES.txt", plugin + "/src/kernel/brand.ts",
    plugin + "/src/shared/usage.ts", plugin + "/src/shared/day.ts",
    plugin + "/src/shared/guide/book.ts",
    plugin + "/src/shared/match/pinyin-data.ts", plugin + "/src/shared/match/t2s-data.ts",
    plugin + "/src/shared/model/routes.ts"]) {
    cpSync(join(root, path), join(cwd, path), { recursive: true });
  }
  symlinkSync(join(root, "node_modules"), join(cwd, "node_modules"), "junction");
  return cwd;
}

function run(cwd, ...argv) {
  const child = spawnSync(process.execPath, argv, {
    cwd, encoding: "utf8", timeout: 30_000, env: { PATH: "" }
  });
  if (child.error) throw child.error;
  return { code: child.status, message: child.stdout + child.stderr };
}

function readiness(cwd, ...options) {
  return run(cwd, "scripts/public-readiness.mjs", "--check-public", ...options);
}

function expectGateFailure(cwd, diagnostic) {
  const { code, message } = readiness(cwd);
  assert.equal(code, 1, message);
  assert.match(message, diagnostic);
}

function settings(cwd) {
  const folder = join(cwd, ".github/rulesets");
  return readdirSync(folder).sort().map(name => [name, readFileSync(join(folder, name), "utf8")]);
}

test("the shipped default has the kernel name and neither direct wiring nor usage controls", async () => {
  const { files, metafiles } = await compileBundle();
  assert.equal(JSON.parse(files.get("manifest.json")).name, PRODUCT_NAME);
  for (const meta of metafiles) {
    for (const input of Object.keys(meta.inputs)) {
      assert.doesNotMatch(input.replaceAll("\\", "/"), /(^|\/)modules\/(telemetry\/|usage\.ts$)/);
    }
  }
  const js = files.get("main.js").toString();
  assert.ok(!telemetry.test(js) && !js.includes(receiver), "Community bundle contains direct-only code");
});

test("only explicit direct usage includes the sender, version, destination and empty banner line", t => {
  const cwd = join(project(t), plugin);
  for (const [target, flags] of [["direct", ["--distribution=direct", "--usage", `--receiver=${receiver}`]], ["default", []]]) {
    const { code, message } = run(cwd, "scripts/build.ts", "--out", target, ...flags);
    assert.equal(code, 0, message);
    assert.deepEqual(readdirSync(join(cwd, target)).sort(), ["main.js", "manifest.json"]);
    const js = readFileSync(join(cwd, target, "main.js"), "utf8");
    if (target === "default") assert.ok(!telemetry.test(js) && !js.includes(receiver));
    else {
      assert.ok(js.startsWith("\n"));
      assert.match(js, /fixture-direct-only/);
      assert.ok(js.includes(manifest.version));
      assert.ok(js.includes(receiver));
      assert.deepEqual(readdirSync(join(cwd, "usage")).sort(), [manifest.version + ".json", manifest.version + ".map"]);
    }
  }
});

test("public readiness accepts a clean project offline and rejects --apply without changing settings", t => {
  const cwd = project(t);
  const before = settings(cwd);
  const clean = readiness(cwd, "--json");
  assert.equal(clean.code, 0, clean.message);
  assert.deepEqual(JSON.parse(clean.message), { ok: true, errors: [] });
  assert.equal(readiness(cwd, "--apply").code, 2);
  assert.deepEqual(settings(cwd), before);
});

test("Community rejects a telemetry input even if the bundler drops every byte from it", t => {
  const cwd = project(t, {
    [plugin + "/src/main.ts"]: 'import "./modules/telemetry/quiet.ts";',
    [plugin + "/src/modules/telemetry/quiet.ts"]: "export const quiet = true;"
  });
  expectGateFailure(cwd, /telemetry[\\/]quiet\.ts/i);
});

test("Community rejects usage settings and an endpoint in an unrelated module", t => {
  const cwd = project(t, {
    [plugin + "/src/main.ts"]: 'export const panel = ["telemetry.send", "telemetry.sent", "https://usage.fhxgs.cc/report"];'
  });
  expectGateFailure(cwd, /telemetry|fhxgs\.cc/i);
});

test("public readiness identifies a second display name outside the current bundle", t => {
  const cwd = project(t, {
    [plugin + "/src/ui/heading.ts"]: "export const heading = " + JSON.stringify(PRODUCT_NAME) + ";"
  });
  expectGateFailure(cwd, /heading\.ts/);
});

test("the release name cannot drift from the kernel name", t => {
  const cwd = project(t, {
    [plugin + "/manifest.json"]: JSON.stringify({ ...manifest, name: "Old plugin name" })
  });
  expectGateFailure(cwd, /manifest\.json/i);
});

test("an invalid ruleset fails public readiness with a diagnostic and stays unchanged", t => {
  const cwd = project(t);
  const file = join(cwd, ".github/rulesets/main.json");
  const ruleset = JSON.parse(readFileSync(file));
  writeFileSync(file, JSON.stringify({ ...ruleset, rules: "invalid" }));
  const before = settings(cwd);
  expectGateFailure(cwd, /ruleset|main\.json/i);
  assert.deepEqual(settings(cwd), before);
});
