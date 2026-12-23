import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { createGitLab, environmentWithoutGit } from "../../orbit-testkit/git.mjs";

const SETS_UP = {
  "the settings fixtures": `const { scratch } = await import(${JSON.stringify(new URL("./config-fixtures.mjs", import.meta.url).href)}); scratch().cleanup(); process.exit(0);`,
  "the engine's repositories": `const { default: helpers } = await import(${JSON.stringify(new URL("./engine-helpers.cjs", import.meta.url).href)}); helpers.scratchRepos().cleanup();`,
  "the kit's Git lab": `const { createGitLab } = await import(${JSON.stringify(new URL("../../orbit-testkit/git.mjs", import.meta.url).href)}); const lab = createGitLab(null); lab.push("carol", { "a.md": "a\\n" }); lab.dispose();`,
};

for (const [name, script] of Object.entries(SETS_UP)) test(`${name} leave alone the repository that a Git hook was started for`, t => {
  const lab = createGitLab(t, { branch: "main" }), theirs = lab.clone("developer"), git = path.join(theirs, ".git");
  const state = () => [lab.git(theirs, "for-each-ref"), lab.git(lab.remote, "for-each-ref"), fs.readFileSync(path.join(git, "config"), "utf8"), fs.readFileSync(path.join(git, "index"), "hex"), lab.git(theirs, "count-objects")];
  const before = state(), hook = { GIT_DIR: git, GIT_INDEX_FILE: path.join(git, "index"), GIT_PREFIX: "", GIT_AUTHOR_NAME: "developer" };
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: theirs, env: { ...environmentWithoutGit(), ...hook }, encoding: "utf8" });
  assert.deepEqual(state(), before);
  assert.equal(run.status, 0, run.stderr);
});
