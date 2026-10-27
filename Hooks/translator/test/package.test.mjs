import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { defaultConfigPath } from "../shared/core.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

// A copy of the installer and the files it requires, placed where npm would put it.
function installedCopy(t, ...parts) {
  const dir = mkdtempSync(join(tmpdir(), "translate package-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, "home"), bin = join(dir, "bin"), sourceRoot = join(dir, ...parts);
  for (const path of [home, bin, ...["scripts", "shared", "pi", "claude-code/.claude-plugin", "claude-code/hooks"].map((p) => join(sourceRoot, p))]) mkdirSync(path, { recursive: true });
  for (const file of ["scripts/install.mjs", "shared/core.mjs", "shared/features.mjs", "shared/literals.mjs", "shared/recall.mjs", "shared/file-update.mjs", "claude-code/hooks/features.js", "claude-code/hooks/literals.js", "claude-code/hooks/recall.js", "config.example.json", "control.mjs"]) copyFileSync(join(root, file), join(sourceRoot, file));
  for (const file of ["pi/index.ts", "claude-code/bridge.mjs", "claude-code/SKILL.md", "claude-code/.claude-plugin/plugin.json"]) writeFileSync(join(sourceRoot, file), "{}");
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nprintf '%s\\n' '2.1.292'\n", { mode: 0o755 });
  const cli = (args) => spawnSync(process.execPath, [join(sourceRoot, "scripts/install.mjs"), ...args], {
    env: { HOME: home, PATH: bin }, encoding: "utf8", timeout: 10000,
  });
  return { dir, home, sourceRoot, cli };
}

test("a clone keeps runtime data beside the source; an npm copy keeps it outside the package", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "translate package-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, "home"), stable = join(home, ".agents", "translator", "config.json");
  const npmCopy = join(dir, "lib", "node_modules", "@orbit-labs-ai", "translator");
  mkdirSync(npmCopy, { recursive: true });
  symlinkSync(npmCopy, join(dir, "linked"), "dir");
  assert.equal(defaultConfigPath(root, home), join(root, "config.json"));
  assert.equal(defaultConfigPath(npmCopy, home), stable, "npm replaces the package directory on update");
  assert.equal(defaultConfigPath(join(dir, "linked"), home), stable, "A link into node_modules is judged by its target");
});

test("installing from an npm copy writes the config to the stable data directory", (t) => {
  const f = installedCopy(t, "lib", "node_modules", "@orbit-labs-ai", "translator");
  const result = f.cli(["--agent", "claude"]);
  assert.equal(result.status, 0, result.stderr);
  const config = join(f.home, ".agents", "translator", "config.json");
  assert.equal(readFileSync(config, "utf8"), readFileSync(join(root, "config.example.json"), "utf8"));
  assert.equal(statSync(config).mode & 0o777, 0o600);
  assert.equal(existsSync(join(f.sourceRoot, "config.json")), false, "Nothing personal is written into the package");
  assert.equal(readlinkSync(join(f.home, ".agents", "hooks", "translator")), realpathSync(f.sourceRoot));
  assert.match(f.cli(["--help"]).stdout, /translator install/);
});

test("the installer refuses to link into the temporary npx cache", (t) => {
  const f = installedCopy(t, ".npm", "_npx", "0123abcd", "node_modules", "@orbit-labs-ai", "translator");
  const result = f.cli(["--agent", "claude"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /npm install -g @orbit-labs-ai\/translator/);
  assert.equal(existsSync(join(f.home, ".agents")), false, "Nothing was installed");
});

test("the npm package ships the runtime and documentation, never tests or personal data", () => {
  const report = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: root, encoding: "utf8" }));
  // npm 11 and earlier print an array of packages; npm 12 prints an object keyed by package name.
  const [packed] = Array.isArray(report) ? report : Object.values(report);
  const paths = packed.files.map((file) => file.path);
  for (const required of ["LICENSE", "README.md", "README.zh-CN.md", "CHANGELOG.md", "CHANGELOG.zh-CN.md", "package.json", "install.sh", "scripts/install.mjs", "cli.mjs",
    "control.mjs", "import-history.mjs", "config.example.json", "shared/core.mjs", "shared/features.mjs", "shared/history.mjs", "shared/literals.mjs", "shared/recall.mjs", "shared/file-update.mjs", "pi/index.ts", "pi/settings.mjs", "pi/widget.mjs", "pi/subagents.mjs", "pi/handoff.mjs", "pi/usage.mjs", "scripts/sync-shared.mjs",
    "claude-code/bridge.mjs", "claude-code/SKILL.md", "claude-code/hooks/hooks.json", "claude-code/hooks/register.js", "claude-code/hooks/features.js", "claude-code/hooks/literals.js", "claude-code/hooks/recall.js", "claude-code/hooks/settings.js",
    "claude-code/.claude-plugin/plugin.json", "claude-code/types/index.d.ts", "docs/architecture.md"]) {
    assert.ok(paths.includes(required), `The package must include ${required}`);
  }
  assert.deepEqual(paths.filter((path) => /^(config\.json|history\/|claude-sessions\/|test\/|claude-code\/tests\/|claude-code\/\.claude-plugin\/types\/)/.test(path)), []);
  assert.equal(packed.version, pkg.version, "The packed release version matches the source manifest");
  assert.equal(pkg.license, "MIT");
  assert.equal(readFileSync(join(root, "LICENSE"), "utf8"), readFileSync(new URL("../../../LICENSE", import.meta.url), "utf8"), "The package ships the complete repository license");
  assert.equal(pkg.bin["translator"], "control.mjs");
  assert.match(readFileSync(join(root, pkg.bin["translator"]), "utf8"), /^#!\/usr\/bin\/env node\n/);
  assert.equal(JSON.parse(readFileSync(join(root, "claude-code/.claude-plugin/plugin.json"), "utf8")).version, pkg.version, "The mod and the package share one version");
});
