"use strict";

const { execFile } = require("node:child_process");
const { t } = require("../runtime/i18n");

const GIT_IGNORE_TIMEOUT_MS = 5000;
const GIT_IGNORE_OUTPUT_BYTES = 16 * 1048576;
const FIELDS = 4, PATTERN = 2;
const NO_ANSWER = "Git could not say whether it ignores the history packs, so nothing was removed.";

function answersOf(base, paths, { binary = null, timeoutMs = GIT_IGNORE_TIMEOUT_MS } = {}) {
  const { gitEnv, resolveGitShim } = require("./git-binary");
  return new Promise((resolve, reject) => {
    const child = execFile(binary || resolveGitShim("git"), ["-C", base, "check-ignore", "--no-index", "--verbose", "--non-matching", "-z", "--stdin"],
      { env: gitEnv(), timeout: timeoutMs, maxBuffer: GIT_IGNORE_OUTPUT_BYTES, windowsHide: true },
      (error, stdout) => (error && error.code !== 1 ? reject(error) : resolve(stdout.split("\0").slice(0, -1))));
    child.stdin?.on("error", () => {}).end(paths.map(p => `./${p}\0`).join(""));
  });
}

async function gitIgnores(base, paths, options) {
  let answers = [], cause;
  if (base && paths.length) try { answers = await answersOf(base, paths, options); } catch (error) { cause = error; }
  if (!answers.length || answers.length !== paths.length * FIELDS) throw new Error(t(NO_ANSWER), { cause });
  return paths.some((_, i) => /^[^!]/.test(answers[i * FIELDS + PATTERN]));
}

module.exports = {
  GIT_IGNORE_TIMEOUT_MS,
  gitIgnores,
};
