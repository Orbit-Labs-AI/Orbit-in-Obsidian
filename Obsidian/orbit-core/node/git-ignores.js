"use strict";

const { execFile } = require("node:child_process");
const { t } = require("../runtime/i18n");

const GIT_IGNORE_TIMEOUT_MS = 5000;
const GIT_IGNORE_OUTPUT_BYTES = 16 * 1048576;
const FIELDS = 4, PATTERN = 2;
const CANNOT_JUDGE = 128, ALWAYS_JUDGED = ".gitignore";
const NO_ANSWER = "Git could not say whether it ignores the history packs, so nothing was removed.";

function answersOf(base, paths, flags, { binary = null, timeoutMs = GIT_IGNORE_TIMEOUT_MS } = {}) {
  const { gitEnv, resolveGitShim } = require("./git-binary");
  return new Promise((resolve, reject) => {
    const child = execFile(binary || resolveGitShim("git"), ["-C", base, ...flags, "--verbose", "--non-matching", "-z", "--stdin"],
      { env: gitEnv(), timeout: timeoutMs, maxBuffer: GIT_IGNORE_OUTPUT_BYTES, windowsHide: true },
      (error, stdout) => {
        const answers = stdout.split("\0").slice(0, -1);
        if (error && error.code !== 1) reject(Object.assign(error, { answers })); else resolve(answers);
      });
    child.stdin?.on("error", () => {});
    child.stdin?.end(paths.map(p => `./${p}\0`).join(""));
  });
}

const isMatch = (answers, i) => /^[^!]/.test(answers[i * FIELDS + PATTERN]);

async function gitIgnores(base, paths, options) {
  let answers = [], cause;
  if (base && paths.length) try { answers = await answersOf(base, paths, ["check-ignore", "--no-index"], options); } catch (error) { cause = error; }
  if (!answers.length || answers.length !== paths.length * FIELDS) throw new Error(t(NO_ANSWER), { cause });
  return paths.some((_, i) => isMatch(answers, i));
}

async function judgedOf(base, paths, options) {
  let answers, stopped = false;
  try { answers = await answersOf(base, [ALWAYS_JUDGED, ...paths], ["-c", "core.excludesFile=", "check-ignore"], options); }
  catch (error) {
    stopped = error.code === CANNOT_JUDGE && error.answers.length >= FIELDS;
    if (!stopped) throw error;
    answers = error.answers;
  }
  const judged = answers.length / FIELDS - 1;
  if (stopped ? !(judged < paths.length) : judged !== paths.length) throw new Error("Git did not say which files it ignores.");
  return paths.slice(0, judged).map((_, i) => isMatch(answers, i + 1));
}

const foldersOf = path => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));

async function ignoredAmong(base, paths, options) {
  const ignored = new Set();
  for (let rest = paths; rest.length;) {
    const judged = await judgedOf(base, rest, options), stuck = rest[judged.length];
    rest.forEach((path, i) => { if (judged[i]) ignored.add(path); });
    if (stuck === undefined) break;
    const folders = foldersOf(stuck), open = await judgedOf(base, folders.map(folder => `${folder}/x`), options);
    const inside = `${folders[open.length] ?? stuck}/`;
    rest = rest.slice(judged.length).filter(path => {
      const isStuck = path === stuck || path.startsWith(inside);
      if (isStuck) ignored.add(path);
      return !isStuck;
    });
  }
  return paths.filter(path => ignored.has(path));
}

module.exports = {
  GIT_IGNORE_TIMEOUT_MS,
  gitIgnores,
  ignoredAmong,
};
