import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { SOURCE_ROOTS, isName, isPunct, javaScriptOf, listFiles } from "./helpers/source-walk.mjs";

const GIT_ENVIRONMENT_RULE = "Git in a test works in the test's own repository, also when a Git hook, git rebase --exec or git bisect run started the test: every Git command gets an env, and that env comes from gitEnvironment() or environmentWithoutGit() of orbit-testkit/quiet-git.cjs, never from the whole process.env.";
const TEST_EXTENSIONS = Object.freeze([".js", ".cjs", ".mjs"]);
const THE_ONE_PLACE = "orbit-testkit/quiet-git.cjs";
const STARTERS = new Set(["execFile", "execFileSync", "spawn", "spawnSync"]);
const PROCESS_MODULES = new Set(["childProcess", "child_process", "cp"]);
const GIT_USERS = new Set(["createGit", "realGit"]);

function startersOf({ tokens }) {
  const names = new Set(STARTERS);
  tokens.forEach((token, index) => {
    if (isName(token, "promisify") && isPunct(tokens[index + 1], "(") && STARTERS.has(tokens[index + 2]?.value) && isPunct(tokens[index - 1], "=") && isName(tokens[index - 2])) names.add(tokens[index - 2].value);
  });
  return names;
}

const isGit = (tokens, at) => (tokens[at]?.type === "string" && tokens[at].value.slice(1, -1) === "git") || (isName(tokens[at], "realGit") && isPunct(tokens[at + 1], "("));

function givesEnv({ tokens, partner, enclosing }, open) {
  for (let index = open + 1; index < partner[open]; index += 1) {
    if (isName(tokens[index], "env") && isPunct(tokens[enclosing[index]], "{") && enclosing[enclosing[index]] === open && (isPunct(tokens[index - 1], "{") || isPunct(tokens[index - 1], ","))) return true;
  }
  return false;
}

export function strayGitEnvironments(model) {
  if (model.rel === THE_ONE_PLACE) return [];
  const { tokens } = model, starters = startersOf(model), sites = [];
  const add = (index, key) => sites.push({ file: model.rel, line: model.lineOf(index), key });
  let usesGit = false;
  tokens.forEach((token, index) => {
    if (!isName(token)) return;
    if (GIT_USERS.has(token.value) || (token.value.startsWith("GIT_") && isPunct(tokens[index + 1], ":"))) usesGit = true;
    if (!starters.has(token.value) || !isPunct(tokens[index + 1], "(") || !isGit(tokens, index + 2)) return;
    if (isPunct(tokens[index - 1], ".") && !PROCESS_MODULES.has(tokens[index - 2]?.value)) return;
    usesGit = true;
    if (!givesEnv(model, index + 1)) add(index, "Git without an env");
  });
  if (usesGit) {
    tokens.forEach((token, index) => {
      if (isName(token, "process") && isPunct(tokens[index + 1], ".") && isName(tokens[index + 2], "env") && ![".", "?.", "["].some(value => isPunct(tokens[index + 3], value))) add(index, "the whole process.env");
    });
  }
  return sites.sort((left, right) => left.line - right.line);
}

const testFiles = () => [...SOURCE_ROOTS.map(root => `${root}/test`), "orbit-collab-core/e2e", "orbit-testkit"]
  .flatMap(folder => listFiles(folder, { extensions: TEST_EXTENSIONS, skipFolders: new Set(["node_modules"]) }));

describe("Git in tests never works in the repository of whoever started them", () => {
  it("the check finds Git without an env and the caller's whole environment, and accepts the kit's", () => {
    const planted = javaScriptOf("orbit-board/test/planted.test.cjs", [
      "const run = promisify(execFile);",
      "execFileSync(\"git\", [\"init\"], { cwd: root });",
      "childProcess.execFileSync(\"git\", [\"init\"]);",
      "await run('git', args, { cwd, maxBuffer: 1 });",
      "execFileSync(\"git\", args, { cwd: root, env: { ...process.env, HOME: root } });",
      "const env = { ...process.env, GIT_TERMINAL_PROMPT: \"0\" };",
      "createGit({ execFile, cwd, binary: \"git\", env: process.env });",
      "execFileSync(\"git\", args, { cwd: root, env });",
      "spawn(realGit(), args, { env: { ...gitEnvironment(root), GIT_AUTHOR_NAME: \"t\" } });",
      "execFileSync(\"git\", args, { env: { PATH: process.env.PATH, HOME: root } });",
      "runner.execFile(\"git\", args, {}, done);",
      "execFileSync(\"ssh-keygen\", args, { stdio: \"pipe\" });",
    ].join("\n"));
    assert.deepEqual(strayGitEnvironments(planted).map(site => `${site.line} ${site.key}`), [
      "2 Git without an env", "3 Git without an env", "4 Git without an env", "5 the whole process.env", "6 the whole process.env", "7 the whole process.env",
    ]);
    const other = javaScriptOf("orbit-board/test/planted.test.cjs", "spawn(process.execPath, args, { env: { ...process.env, HOME: root } });");
    assert.deepEqual(strayGitEnvironments(other), [], "a file that starts no Git");
  });

  it("the scan reads the test folders of every root, the kit and the end-to-end harness", () => {
    const files = testFiles();
    for (const sample of ["orbit-sync/test/config-fixtures.mjs", "orbit-sync/test/engine-helpers.cjs", "orbit-collab-core/test/helpers/affected.mjs", "orbit-collab-core/e2e/env.mjs", "orbit-testkit/git.mjs"]) assert.ok(files.includes(sample), `${sample} is scanned`);
  });

  it(GIT_ENVIRONMENT_RULE, () => {
    const sites = testFiles().flatMap(rel => strayGitEnvironments(javaScriptOf(rel)));
    assert.equal(sites.map(site => `Obsidian/${site.file}:${site.line}  ${site.key}`).join("\n"), "");
  });
});
