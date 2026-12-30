import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { buildOptions, compileBundle } from "../../scripts/build.ts";
import { checkDistribution } from "../../scripts/distribution.ts";
import { fixture } from "./fixture.ts";

const name = "Orbit in Obsidian";
const version = "0.1.0-dev.24";

function plugin(t: TestContext, files: Record<string, string> = {}) {
  return fixture(t, {
    "manifest.json": JSON.stringify({ name, version }),
    "src/main.ts": 'if (ORBIT_USAGE) import("./modules/usage.ts").then(m => m.start(ORBIT_USAGE));',
    "src/modules/usage.ts": 'export { start } from "./telemetry/index.ts";',
    "src/modules/telemetry/index.ts": 'export const start = options => console.log(options, "telemetry.send", "telemetry.sent");',
    "THIRD_PARTY_NOTICES.txt": "License notice\n",
    ...files,
  });
}

test("the default bundle omits usage, while a direct build keeps its version and receiver after a blank first line", async t => {
  const dir = plugin(t);
  const community = await compileBundle(dir);
  const code = community.files.get("main.js")!.toString();
  assert.ok(code.startsWith("/*!\nLicense notice\n*/"));
  assert.doesNotMatch(code, /ORBIT_USAGE|telemetry\.|fhxgs\.cc/);
  assert.ok(!community.metafiles.some(meta => Object.keys(meta.inputs).some(file => file.includes("modules/telemetry/"))));
  const receiver = "https://usage.example.invalid/metrics";
  const direct = await compileBundle(dir, buildOptions(["--distribution=direct", "--usage", `--receiver=${receiver}`]));
  const withUsage = direct.files.get("main.js")!.toString();
  assert.ok(withUsage.startsWith("\n/*!\nLicense notice\n*/"));
  assert.ok(withUsage.includes(version));
  assert.ok(withUsage.includes(receiver));
  assert.ok(!code.includes(receiver));
  assert.match(withUsage, /telemetry\.send/);
  assert.doesNotMatch(withUsage, /ORBIT_USAGE/);
});

test("Community is the default and only a direct release can opt into usage", () => {
  assert.equal(buildOptions([]).distribution, "community");
  assert.equal(buildOptions(["--distribution=community"]).usage, false);
  assert.equal(buildOptions(["--distribution=direct"]).usage, false);
  const address = "--receiver=https://usage.example.invalid/base/";
  for (const args of [["--usage"], [address], ["--usage", address], ["--distribution=direct", address], ["--distribution=direct", "--usage"]]) {
    assert.throws(() => buildOptions(args), /--distribution=direct --usage --receiver/);
  }
  const options = buildOptions(["--distribution=direct", "--usage", address]);
  assert.equal(options.usage, true);
  assert.equal(options.receiver, "https://usage.example.invalid/base");
  assert.equal(buildOptions([]).receiver, undefined);
  assert.throws(() => buildOptions(["--distribution=community", "--usage", address]), /direct/);
  assert.throws(() => buildOptions(["--distribution=community", "--usage"]), /direct/);
  assert.throws(() => buildOptions(["--distribution=unknown"]), /distribution/);
});

test("a receiver must be an HTTPS base without credentials, query or fragment", () => {
  for (const url of ["", "not a URL", "http://usage.example.invalid", "https:/usage.example.invalid", "https://name@usage.example.invalid", "https://usage.example.invalid/?v", "https://usage.example.invalid/#x"]) {
    assert.throws(() => buildOptions(["--distribution=direct", "--usage", "--receiver=" + url]), /--receiver/);
  }
});

test("direct output cannot double as its sibling usage folder", t => {
  const dir = fixture(t, {});
  const options = (out: string) => buildOptions(["--distribution=direct", "--usage", "--receiver=https://usage.example.invalid", "--out", out]);
  for (const path of ["usage", "Usage", "other/../usage/."]) {
    assert.throws(() => options(join(dir, path)), /usage folder/);
  }
  const plugin = join(dir, "plugin");
  mkdirSync(plugin);
  symlinkSync(plugin, join(dir, "usage"), "junction");
  assert.throws(() => options(plugin), /usage folder/);
});

test("both a wired sender and a package without one are safe by default", async t => {
  const bare = fixture(t, { "manifest.json": JSON.stringify({ name, version }), "src/main.ts": 'export const value = 1;' });
  for (const dir of [plugin(t), bare]) {
    const report = await checkDistribution(dir);
    assert.deepEqual(report.errors, []);
    assert.equal(report.ok, true);
  }
});

test("even a tree-shaken telemetry input is forbidden, and an unwired direct sender fails separately", async t => {
  const dir = plugin(t, {
    "src/main.ts": 'import "./modules/telemetry/empty.ts";',
    "src/modules/telemetry/empty.ts": "export const unused = 1;",
  });
  const report = await checkDistribution(dir);
  assert.equal(report.ok, false);
  assert.match(report.errors.join("\n"), /modules\/telemetry\/empty\.ts/);
  assert.match(report.errors.join("\n"), /--usage/);
});

test("the emitted Community script must not carry either setting or an upload URL, even outside the sender", async t => {
  for (const value of ["telemetry.send", "telemetry.sent", "https://pulse.fhxgs.cc", "https://sink.invalid/v1/days", "https://telemetry.invalid/upload"]) {
    const dir = plugin(t, { "src/main.ts": `console.log(${JSON.stringify(value)}); if (ORBIT_USAGE) import("./modules/usage.ts").then(m => m.start(ORBIT_USAGE));` });
    const report = await checkDistribution(dir);
    assert.equal(report.ok, false, value);
    assert.match(report.errors.join("\n"), /Community main\.js/, value);
  }
});

test("the package itself passes the distribution brand rule", async () => {
  const report = await checkDistribution();
  assert.deepEqual(report.errors, []);
  assert.equal(report.ok, true);
});

test("the manifest must match the kernel name and even an unbundled translated sentence must reuse it", async t => {
  const report = await checkDistribution(plugin(t, {
    "manifest.json": JSON.stringify({ name: "Other", version }),
    "src/kernel/brand.ts": `export const PRODUCT_NAME = "${name}";`,
    "src/modules/example/text.ts": `export const title = "打开 ${name}。";`,
  }));
  assert.equal(report.ok, false);
  const errors = report.errors.join("\n");
  assert.match(errors, /manifest\.json/);
  assert.match(errors, /src\/modules\/example\/text\.ts/);
  assert.doesNotMatch(errors, /src\/kernel\/brand\.ts/);
});
