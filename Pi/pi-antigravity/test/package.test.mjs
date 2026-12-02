import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

const exec = promisify(execFile);
const source = fileURLToPath(new URL("..", import.meta.url));

test("package manifest, bilingual docs, MIT attribution, and npm pack contents are valid", async (t) => {
  const pkg = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
  assert.equal(pkg.name, "@orbit-labs-ai/pi-antigravity");
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.repository.directory, "Pi/pi-antigravity");
  assert.deepEqual(pkg.pi.extensions, ["./extensions"]);

  // Verify required bilingual docs and upstream tracking doc exist with reciprocal links
  for (const rel of ["README.md", "README.zh-CN.md", "CHANGELOG.md", "CHANGELOG.zh-CN.md", "docs/upstream.md", "LICENSE"]) {
    assert.equal(existsSync(join(source, rel)), true, `Missing ${rel}`);
  }
  const enReadme = readFileSync(join(source, "README.md"), "utf8");
  const zhReadme = readFileSync(join(source, "README.zh-CN.md"), "utf8");
  assert.match(enReadme, /\((?:\.\/)?README\.zh-CN\.md\)/, "English README links to Chinese README");
  assert.match(zhReadme, /\((?:\.\/)?README\.md\)/, "Chinese README links to English README");
  assert.ok(enReadme.includes("docs/upstream.md"), "English README links to upstream tracking doc");
  assert.ok(zhReadme.includes("docs/upstream.md"), "Chinese README links to upstream tracking doc");

  const enChangelog = readFileSync(join(source, "CHANGELOG.md"), "utf8");
  const zhChangelog = readFileSync(join(source, "CHANGELOG.zh-CN.md"), "utf8");
  assert.match(enChangelog, /\((?:\.\/)?CHANGELOG\.zh-CN\.md\)/, "English changelog links to Chinese changelog");
  assert.match(zhChangelog, /\((?:\.\/)?CHANGELOG\.md\)/, "Chinese changelog links to English changelog");

  const license = readFileSync(join(source, "LICENSE"), "utf8");
  assert.ok(license.includes("Orbit Labs"), "LICENSE names Orbit Labs");
  assert.ok(license.includes("EstebanForge"), "LICENSE preserves upstream MIT attribution");

  // Dry-run npm pack in an isolated environment
  const root = mkdtempSync(join(tmpdir(), "pi-antigravity-pack-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const userconfig = join(root, "user.npmrc");
  const globalconfig = join(root, "global.npmrc");
  writeFileSync(userconfig, "");
  writeFileSync(globalconfig, "");
  mkdirSync(join(root, "cache"));
  const env = {
    PATH: process.env.PATH,
    HOME: root,
    npm_config_userconfig: userconfig,
    npm_config_globalconfig: globalconfig,
    npm_config_cache: join(root, "cache"),
    npm_config_offline: "true",
    npm_config_audit: "false",
    npm_config_fund: "false",
  };
  const { stdout } = await exec("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: source, env });
  const reports = JSON.parse(stdout);
  assert.equal(reports.length, 1);
  const packedFiles = reports[0].files.map((f) => f.path);
  assert.ok(packedFiles.includes("extensions/index.ts"));
  assert.ok(packedFiles.includes("src/provider.ts"));
  assert.ok(packedFiles.includes("src/version.ts"));
  assert.ok(packedFiles.includes("README.md"));
  assert.ok(packedFiles.includes("README.zh-CN.md"));
  assert.ok(packedFiles.includes("CHANGELOG.md"));
  assert.ok(packedFiles.includes("CHANGELOG.zh-CN.md"));
  assert.ok(packedFiles.includes("docs/upstream.md"));
  assert.ok(!packedFiles.some((p) => p.startsWith("test/") || p.startsWith("scripts/")), "tarball excludes tests and dev scripts");
});
