"use strict";

/**
 * Checks whether paths inside a Git repository are ignored without consulting the index (`PERF-03`).
 */

const { execFile } = require("node:child_process");

function gitIgnores(base, paths) {
  if (!base || !Array.isArray(paths) || !paths.length) return Promise.resolve(null);
  return new Promise((resolve) => execFile("git", ["-C", base, "check-ignore", "--no-index", "-q", "--", ...paths], { timeout: 5000, maxBuffer: 8192, windowsHide: true },
    (error) => resolve(!error ? true : error.code === 1 ? false : null)));
}

module.exports = {
  gitIgnores,
};
