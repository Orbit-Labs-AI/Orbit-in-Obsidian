import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { hostSkip, sdkPath } from "./host.mjs";

const exec = promisify(execFile);
const source = fileURLToPath(new URL("..", import.meta.url));
const shipped = ["package.json", "index.ts", "metrics.ts", "footer.ts", "agents.ts", "agent-bridge.ts", "translator.ts",
  "LICENSE", "README.md", "README.zh-CN.md", "CHANGELOG.md", "CHANGELOG.zh-CN.md"].sort();
const peers = { "@earendil-works/pi-coding-agent": "*", "@earendil-works/pi-ai": "*", "@earendil-works/pi-tui": "*" };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "pi-metrics-package-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home"), workspace = join(root, "workspace"), agent = join(root, "agent");
  for (const path of [home, workspace, agent]) mkdirSync(path);
  const userconfig = join(root, "user.npmrc"), globalconfig = join(root, "global.npmrc");
  writeFileSync(userconfig, ""); writeFileSync(globalconfig, "");
  // Never inherit registry credentials, provider keys, personal settings or Node loader hooks.
  const env = { PATH: process.env.PATH, HOME: home, LANG: "en_US.UTF-8", PI_OFFLINE: "1",
    PI_CODING_AGENT_DIR: agent, PI_CODING_AGENT_SESSION_DIR: join(root, "sessions"),
    npm_config_userconfig: userconfig, npm_config_globalconfig: globalconfig,
    npm_config_cache: join(root, "npm-cache"), npm_config_offline: "true", npm_config_audit: "false", npm_config_fund: "false" };
  const run = (command, args, cwd = workspace) => exec(command, args, { cwd, env, timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
  const pack = async dry => {
    const { stdout } = await run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", root, ...(dry ? ["--dry-run"] : [])], source);
    const reports = JSON.parse(stdout);
    assert.equal(reports.length, 1);
    const [report] = reports;
    assert.equal(report.name, "@orbit-labs-ai/pi-metrics");
    assert.equal(report.version, JSON.parse(readFileSync(join(source, "package.json"), "utf8")).version);
    assert.deepEqual(report.files.map(file => file.path).sort(), shipped, "only explicitly reviewed runtime, bilingual guides and license ship");
    assert.deepEqual(report.bundled, [], "Pi and other dependencies are never bundled");
    return { report, tarball: join(root, report.filename) };
  };
  return { root, workspace, agent, run, pack };
}

function checkManifest(directory) {
  const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  assert.equal(manifest.private, undefined, "remove the private publication barrier");
  assert.deepEqual(manifest.publishConfig, { access: "public" });
  assert.equal(manifest.license, "MIT");
  assert.deepEqual([...manifest.files].sort(), shipped.filter(file => file !== "package.json"));
  assert.deepEqual(manifest.pi, { extensions: ["./index.ts"] });
  assert.deepEqual(manifest.peerDependencies, peers);
  assert.deepEqual(manifest.peerDependenciesMeta, Object.fromEntries(Object.keys(peers).map(name => [name, { optional: true }])));
  assert.equal(manifest.dependencies, undefined);
  assert.equal(manifest.bundledDependencies, undefined);
  assert.equal(manifest.bundleDependencies, undefined);
  assert.equal(readFileSync(join(directory, "LICENSE"), "utf8"), readFileSync(join(source, "../../LICENSE"), "utf8"));
}

test("npm pack dry-run: exact public runtime allowlist, local MIT license and host-only peers", { timeout: 30000 }, async t => {
  const f = fixture(t);
  checkManifest(source);
  const { tarball, report } = await f.pack(true);
  assert.equal(existsSync(tarball), false, "dry-run does not create a tarball");
  t.diagnostic(`${report.name}@${report.version}: ${report.files.length} allowlisted files, no bundled dependencies`);
});

test("packed npm tarball: official SDK loads the isolated package and Translator commands without a provider call", {
  skip: hostSkip, timeout: 60000,
}, async t => {
  const f = fixture(t), { tarball, report } = await f.pack(false);
  const { stdout: listing } = await f.run("tar", ["-tzf", tarball]);
  assert.deepEqual(listing.trim().split("\n").sort(), shipped.map(file => `package/${file}`).sort());
  const unpack = join(f.root, "unpacked with spaces");
  mkdirSync(unpack);
  await f.run("tar", ["-xzf", tarball, "-C", unpack]);
  const directory = join(unpack, "package");
  assert.deepEqual(readdirSync(directory).sort(), shipped);
  checkManifest(directory);
  const loader = join(f.workspace, "package-loader.mjs");
  copyFileSync(new URL("./package-loader.mjs", import.meta.url), loader);
  const { stdout, stderr } = await f.run(process.execPath, [loader, sdkPath, directory]);
  assert.equal(stderr, "");
  const result = JSON.parse(stdout);
  assert.equal(result.extensions, 1);
  assert.equal(result.commands, 2);
  assert.equal(result.providerCalls, 0);
  assert.equal(result.networkCalls, 0);
  assert.equal(existsSync(join(f.agent, "settings.json")), false, "loading does not register an installation");
  t.diagnostic(`${report.name}@${report.version}: packed package loaded by Pi ${result.sdkVersion}; 2 read-only commands, no provider/network calls`);
});
