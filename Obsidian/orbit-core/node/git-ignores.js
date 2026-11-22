"use strict";

const { execFile: runFile } = require("node:child_process");

const GIT_IGNORE_TIMEOUT_MS = 5000;
const GIT_IGNORE_OUTPUT_BYTES = 8192;

function gitIgnores(base, paths, { execFile = runFile, binary = null } = {}) {
  if (!base || !Array.isArray(paths) || !paths.length) return Promise.resolve(null);
  const { gitEnv, resolveGitShim } = require("./git-binary");
  return new Promise(resolve => execFile(binary || resolveGitShim("git"), ["-C", base, "check-ignore", "--no-index", "-q", "--", ...paths],
    { env: gitEnv(), timeout: GIT_IGNORE_TIMEOUT_MS, maxBuffer: GIT_IGNORE_OUTPUT_BYTES, windowsHide: true },
    error => resolve(!error ? true : error.code === 1 ? false : null)));
}

module.exports = {
  GIT_IGNORE_TIMEOUT_MS,
  gitIgnores,
};
