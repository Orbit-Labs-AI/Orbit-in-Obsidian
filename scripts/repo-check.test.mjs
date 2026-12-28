import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { checkFile, checkMessage, checkTitle } from "./repo-check.mjs";
import { apply, rulesets } from "./rulesets.mjs";

test("subjects are conventional and exceptions apply only to real merge commits", () => {
  checkTitle("feat(core)!: move storage");
  checkMessage("Merge pull request", true);
  for (const title of ["Merge pull request", "fix: missing scope", "feat(UI): test", "docs(repo): 中文", "test(repo): " + "a".repeat(109)]) {
    assert.throws(() => checkMessage(title, false));
  }
});

test("scan changed data without exposing values, and distinguish existing bundles from new output", () => {
  checkFile(".env.example", true, "TOKEN=");
  checkFile("plugin/main.js", false, "bundle");
  for (const name of [".env.local", "test/.npmrc", "id_ed25519", "vault/.obsidian/data.json", "dist/x.js", "plugin/main.js", "build.zip"]) {
    assert.throws(() => checkFile(name, true, ""));
  }
  const credential = "ghp_" + "A".repeat(36);
  assert.throws(() => checkFile("demo.js", false, credential), { message: "Possible credential: demo.js" });
  assert.throws(() => checkMessage(credential, true), /credential/);
});

test("actual hooks read the index, block direct commits and catch a secret removed by a later commit", t => {
  const cwd = mkdtempSync(join(tmpdir(), "orbit-hooks-"));
  t.after(() => rmSync(cwd, { recursive: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  Object.assign(env, { GIT_CONFIG_GLOBAL: join(cwd, "empty"), GIT_CONFIG_NOSYSTEM: "1" });
  const run = (command, args, expected) => {
    const result = spawnSync(command, args, { cwd, encoding: "utf8", env, timeout: 15000 });
    if (expected) {
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, expected);
    } else assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const git = (...args) => run("git", args);
  const commit = (title, expected) => run("git", ["commit", "-m", title], expected);
  const write = contents => writeFileSync(join(cwd, "note"), contents);
  git("init", "-q", "-b", "next");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  mkdirSync(join(cwd, "scripts"));
  cpSync(new URL("../.githooks", import.meta.url), join(cwd, ".githooks"), { recursive: true });
  cpSync(new URL("repo-check.mjs", import.meta.url), join(cwd, "scripts/repo-check.mjs"));
  git("add", ".");
  commit("chore(repo): initial files");
  git("config", "core.hooksPath", ".githooks");
  write("safe");
  git("add", "note");
  commit("fix(core): update", /topic branch/);
  git("switch", "-c", "test/topic");
  commit("oops", /type\(scope\)/);
  commit("fix(core): update");
  const good = git("rev-parse", "HEAD");
  run(process.execPath, ["scripts/repo-check.mjs", "range", "next", good]);
  write("ghp_" + "B".repeat(36));
  git("add", "note");
  write("safe again");
  commit("fix(core): update", /credential: note/);
  git("config", "--unset", "core.hooksPath");
  commit("fix(core): unsafe fixture");
  git("add", "note");
  commit("fix(core): repair fixture");
  run(process.execPath, ["scripts/repo-check.mjs", "range", good, "HEAD"], /credential: note/);
});

test("public rules require reviewed merges and the integration check, never activate on private repositories", () => {
  const all = rulesets.find(row => row.rules.some(rule => rule.type === "pull_request"));
  assert.deepEqual(all.conditions.ref_name.include.sort(), ["main", "next", "orbit-collab", "orbit-personal"].map(name => "refs/heads/" + name));
  assert.deepEqual(all.rules.map(rule => rule.type), ["deletion", "non_fast_forward", "pull_request"]);
  const next = rulesets.find(row => row.name !== all.name);
  assert.deepEqual(next.conditions.ref_name.include, ["refs/heads/next"]);
  assert.equal(next.rules[0].parameters.required_status_checks[0].context, "Verify");
  assert.throws(() => apply(() => ({ visibility: "private", permissions: { admin: true } })), /only after/);
  const calls = [];
  apply((method, url) => {
    if (url === "") return { visibility: "public", permissions: { admin: true } };
    if (method === "GET") return [{ id: 12, name: all.name }, { id: 23, name: "Other" }];
    calls.push([method, url]);
  });
  assert.deepEqual(calls, [["PUT", "/rulesets/12"], ["POST", "/rulesets"]]);
});
