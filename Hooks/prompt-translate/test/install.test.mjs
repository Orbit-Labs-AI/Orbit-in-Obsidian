import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { applyPlan, atLeast, buildPlan, chooseAgents, discoverAgents, parseArgs } from "../scripts/install.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const found = { pi: { version: "1.0.4" }, claude: { version: "2.1.292" } };
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "translate install spaces-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, "home"), sourceRoot = join(dir, "checkout with spaces"), bin = join(dir, "bin");
  for (const path of [home, bin, ...["scripts", "shared", "pi", "claude-code/.claude-plugin"].map((p) => join(sourceRoot, p))]) mkdirSync(path, { recursive: true });
  for (const file of ["install.sh", "scripts/install.mjs", "shared/core.mjs", "config.example.json", "control.mjs"]) copyFileSync(join(root, file), join(sourceRoot, file));
  for (const file of ["pi/index.ts", "claude-code/bridge.mjs", "claude-code/.claude-plugin/plugin.json"]) writeFileSync(join(sourceRoot, file), "{}");
  const env = { HOME: home, PATH: bin };
  const options = { sourceRoot, home, env };
  const binary = (name, version = found[name].version, folder = bin) => {
    mkdirSync(folder, { recursive: true });
    const path = join(folder, name);
    writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' '${version}'\n`, { mode: 0o755 });
    return path;
  };
  const cli = (args = [], extra = {}) => spawnSync(process.execPath, [join(sourceRoot, "scripts/install.mjs"), ...args], {
    env: { ...env, ...extra }, encoding: "utf8", timeout: 10000,
  });
  return { dir, home, sourceRoot, bin, env, options, binary, cli };
}

for (const agents of [[], ["pi"], ["claude"], ["pi", "claude"]]) {
  test(`installer detection/automatic choice: ${agents.join("+") || "neither"}`, async (t) => {
    const f = fixture(t);
    agents.forEach((name) => f.binary(name));
    const detected = discoverAgents(f.options);
    assert.deepEqual(Object.keys(detected), agents);
    if (!agents.length) {
      await assert.rejects(chooseAgents(detected), /Neither Pi nor Claude/);
      const result = f.cli();
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Neither Pi nor Claude/);
      assert.deepEqual(readdirSync(f.home), []);
      assert.equal(existsSync(join(f.sourceRoot, "config.json")), false);
    } else if (agents.length === 1) {
      assert.deepEqual(await chooseAgents(detected), agents);
      const result = f.cli();
      assert.equal(result.status, 0, result.stderr);
      assert.equal(existsSync(join(f.home, ".pi/agent/settings.json")), agents.includes("pi"));
      assert.equal(existsSync(join(f.home, ".claude/skills/local-translation")), agents.includes("claude"));
    } else {
      await assert.rejects(chooseAgents(detected), /non-interactive/);
      assert.deepEqual(await chooseAgents(detected, { yes: true }), agents);
      const result = f.cli();
      assert.equal(result.status, 1);
      assert.deepEqual(readdirSync(f.home), []);
      assert.equal(f.cli(["--yes"]).status, 0);
    }
  });
}

for (const [answer, expected] of [["1", ["pi"]], ["2", ["claude"]], ["3", ["pi", "claude"]], ["0", []], [" both ", ["pi", "claude"]]]) {
  test(`interactive agent choice ${answer}`, async () => {
    assert.deepEqual(await chooseAgents(found, { ask: async () => answer }), expected);
  });
}

test("invalid choices, unavailable agents, unsupported versions, and malformed arguments fail", async () => {
  await assert.rejects(chooseAgents(found, { ask: async () => "wrong" }), /Invalid selection/);
  await assert.rejects(chooseAgents({ pi: found.pi }, { agent: "both" }), /claude is not installed/);
  for (const version of [null, "0.99.1"]) await assert.rejects(chooseAgents({ pi: { version } }), /required/);
  await assert.rejects(chooseAgents({ claude: { version: "2.1.100" } }), /required/);
  for (const args of [["--wat"], ["--agent"], ["--agent", "codex"], ["--pi-dir", "--yes"], ["--yes", "--yes"]]) assert.throws(() => parseArgs(args));
  assert.equal(atLeast("22.19.0", "22.19.0"), true);
  assert.equal(atLeast("22.18.9", "22.19.0"), false);
  assert.equal(atLeast("24.0.0", "22.19.0"), true);
});

test("managed paths, executability, and version probes are checked", (t) => {
  const f = fixture(t);
  writeFileSync(join(f.bin, "pi"), "not executable", { mode: 0o644 });
  f.binary("pi", "1.0.4", join(f.home, ".pi/agent/bin"));
  f.binary("claude", "2.1.292", join(f.home, ".local/bin"));
  assert.equal(discoverAgents(f.options).pi.version, "1.0.4");
  assert.equal(discoverAgents(f.options).claude.version, "2.1.292");
  f.binary("pi", "garbage");
  chmodSync(join(f.bin, "pi"), 0o755);
  assert.equal(discoverAgents(f.options).pi.version, null, "Do not silently bypass a broken PATH installation");
});

test("both installed supports each explicit selection without touching the other agent", (t) => {
  for (const agent of ["pi", "claude", "both"]) {
    const f = fixture(t);
    f.binary("pi"); f.binary("claude");
    const result = f.cli(["--agent", agent]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(f.home, ".pi")), agent !== "claude");
    assert.equal(existsSync(join(f.home, ".claude")), agent !== "pi");
  }
});

test("dry run and help never write, including config and backups", (t) => {
  const f = fixture(t);
  assert.equal(f.cli(["--help"]).status, 0);
  f.binary("pi"); f.binary("claude");
  const result = f.cli(["--agent", "both", "--dry-run"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No changes made/);
  assert.deepEqual(readdirSync(f.home), []);
  assert.equal(existsSync(join(f.sourceRoot, "config.json")), false);
});

test("installation is idempotent and preserves unknown settings, config, history, permissions, and backups", (t) => {
  const f = fixture(t);
  const settingsPath = join(f.home, ".pi/agent/settings.json");
  mkdirSync(dirname(settingsPath), { recursive: true });
  const old = '{ "defaultModel": "keep", "extensions": ["other.ts"], "custom": {"a": 1} }\n';
  writeFileSync(settingsPath, old, { mode: 0o640 });
  const config = '{"enabled":false,"customPreference":"keep"}\n';
  writeFileSync(join(f.sourceRoot, "config.json"), config);
  mkdirSync(join(f.sourceRoot, "history"));
  writeFileSync(join(f.sourceRoot, "history/input.jsonl"), "private history bytes");
  const plan = buildPlan(["pi", "claude"], f.options);
  applyPlan(plan);
  const settings = JSON.parse(readFileSync(settingsPath));
  assert.deepEqual(settings, { defaultModel: "keep", extensions: ["other.ts", join(f.home, ".agents/hooks/prompt-translate/pi/index.ts")], custom: { a: 1 } });
  const backup = plan.operations.find((op) => op.path === settingsPath).backup;
  assert.equal(readFileSync(backup, "utf8"), old);
  assert.equal(statSync(backup).mode & 0o777, 0o600);
  assert.equal(statSync(settingsPath).mode & 0o777, 0o640);
  assert.equal(readFileSync(join(f.sourceRoot, "config.json"), "utf8"), config);
  assert.equal(readFileSync(join(f.sourceRoot, "history/input.jsonl"), "utf8"), "private history bytes");
  assert.equal(realpathSync(join(f.home, ".claude/skills/local-translation")), realpathSync(join(f.sourceRoot, "claude-code")));
  assert.equal(realpathSync(join(f.home, ".local/bin/agent-translate")), realpathSync(join(f.sourceRoot, "control.mjs")));
  assert.deepEqual(buildPlan(["pi", "claude"], f.options).operations, []);
});

test("legacy Pi paths migrate and deduplicate without a root-level hook shim", (t) => {
  const f = fixture(t);
  const settingsPath = join(f.home, ".pi/agent/settings.json");
  mkdirSync(dirname(settingsPath), { recursive: true });
  writeFileSync(settingsPath, JSON.stringify({ extensions: ["~/.agents/hooks/prompt-translate/pi.ts", join(f.sourceRoot, "pi.ts"), join(f.sourceRoot, "pi/index.ts"), "+~/.agents/hooks/prompt-translate/pi", "unrelated.ts"] }));
  applyPlan(buildPlan(["pi"], f.options));
  assert.deepEqual(JSON.parse(readFileSync(settingsPath)).extensions, ["unrelated.ts", join(f.home, ".agents/hooks/prompt-translate/pi/index.ts")]);
  assert.equal(existsSync(join(f.sourceRoot, "pi.ts")), false);
});

test("custom config directories, shared skills symlinks, and symlinked settings are respected", (t) => {
  const f = fixture(t);
  const piDir = join(f.home, "custom pi"), claudeDir = join(f.home, "claude account two");
  const actualSettings = join(f.home, "dotfiles/pi.json"), actualSkills = join(f.home, "shared skills");
  for (const dir of [piDir, claudeDir, dirname(actualSettings), actualSkills]) mkdirSync(dir, { recursive: true });
  writeFileSync(actualSettings, '{"theme":"keep"}\n');
  symlinkSync(actualSettings, join(piDir, "settings.json"));
  symlinkSync(actualSkills, join(claudeDir, "skills"));
  const options = { ...f.options, env: { ...f.env, PI_CODING_AGENT_DIR: piDir, CLAUDE_CONFIG_DIR: claudeDir, AGENT_TRANSLATE_CONFIG: join(f.home, "custom/config.json") } };
  applyPlan(buildPlan(["pi", "claude"], options));
  assert.equal(lstatSync(join(piDir, "settings.json")).isSymbolicLink(), true);
  assert.equal(JSON.parse(readFileSync(actualSettings)).theme, "keep");
  assert.equal(existsSync(join(actualSkills, "local-translation")), true);
  assert.equal(existsSync(join(f.home, "custom/config.json")), true);
  assert.equal(existsSync(join(f.home, ".pi")), false);
  assert.equal(existsSync(join(f.home, ".claude")), false);
});

for (const conflict of [".agents/hooks/prompt-translate", ".local/bin/agent-translate", ".claude/skills/local-translation", ".claude/skills"]) {
  test(`preflight refuses conflicting path without partial installation: ${conflict}`, (t) => {
    const f = fixture(t), path = join(f.home, conflict);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "DO NOT REPLACE");
    assert.throws(() => buildPlan(["pi", "claude"], f.options), /Conflicting|not a directory|ENOTDIR/);
    assert.equal(readFileSync(path, "utf8"), "DO NOT REPLACE");
    assert.equal(existsSync(join(f.home, ".pi/agent/settings.json")), false);
    assert.equal(existsSync(join(f.sourceRoot, "config.json")), false);
  });
}

test("dangling symlink conflicts are not overwritten", (t) => {
  const f = fixture(t), link = join(f.home, ".agents/hooks/prompt-translate");
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync("/missing/unrelated", link);
  assert.throws(() => buildPlan(["pi"], f.options), /Conflicting/);
  assert.equal(readlinkSync(link), "/missing/unrelated");
});

for (const value of ["{ broken", "[]", '{"extensions":"wrong"}', '{"extensions":[null]}']) {
  test(`invalid Pi settings are preserved: ${value}`, (t) => {
    const f = fixture(t), path = join(f.home, ".pi/agent/settings.json");
    mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, value);
    assert.throws(() => buildPlan(["pi", "claude"], f.options));
    assert.equal(readFileSync(path, "utf8"), value);
    assert.equal(existsSync(join(f.home, ".agents")), false);
  });
}

test("invalid translation config also fails before any writes", (t) => {
  const f = fixture(t);
  writeFileSync(join(f.sourceRoot, "config.json"), '{"enabled":"yes"}');
  assert.throws(() => buildPlan(["pi"], f.options), /boolean/);
  assert.deepEqual(readdirSync(f.home), []);
});

test("a late filesystem failure rolls back links, created files, directories and original settings", (t) => {
  const f = fixture(t), path = join(f.home, ".pi/agent/settings.json");
  mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, '{"theme":"preserve"}\n');
  const plan = buildPlan(["pi", "claude"], f.options);
  assert.throws(() => applyPlan(plan, { beforeOperation: (op) => { if (op.path.endsWith("skills/local-translation")) throw new Error("simulated disk failure"); } }), /rolled back/);
  assert.equal(readFileSync(path, "utf8"), '{"theme":"preserve"}\n');
  assert.deepEqual(readdirSync(dirname(path)), ["settings.json"]);
  assert.deepEqual(readdirSync(f.home), [".pi"]);
  assert.equal(existsSync(join(f.sourceRoot, "config.json")), false);
});

test("concurrent settings changes abort rather than overwriting the newer contents", (t) => {
  const f = fixture(t), path = join(f.home, ".pi/agent/settings.json");
  mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, '{}\n');
  const plan = buildPlan(["pi"], f.options);
  writeFileSync(path, '{"changed":true}\n');
  assert.throws(() => applyPlan(plan), /Path changed/);
  assert.equal(readFileSync(path, "utf8"), '{"changed":true}\n');
  assert.equal(existsSync(join(f.home, ".agents")), false);
});

test("one-click shell entry works from an unrelated directory with spaces and an explicit config directory", (t) => {
  const f = fixture(t);
  f.binary("pi");
  symlinkSync(process.execPath, join(f.bin, "node"));
  const piDir = join(f.home, "selected pi config");
  const result = spawnSync("/bin/bash", [join(f.sourceRoot, "install.sh"), "--pi-dir", piDir], {
    cwd: f.home, env: { ...f.env, PATH: f.bin + ":/usr/bin:/bin" }, encoding: "utf8", timeout: 10000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(existsSync(join(piDir, "settings.json")));
  assert.equal(existsSync(join(f.home, ".claude")), false);
  assert.equal(existsSync(join(f.home, ".pi")), false);
});

test("shell entry point reports missing Node without modifying the machine", (t) => {
  const f = fixture(t);
  const result = spawnSync("/bin/bash", [join(f.sourceRoot, "install.sh")], { env: f.env, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Node.js >=22.19/);
  assert.deepEqual(readdirSync(f.home), []);
});
