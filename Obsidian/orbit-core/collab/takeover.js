"use strict";

/**
 * Vault takeover marker helpers shared across Orbit Sync and Orbit Identity.
 */

const fs = require("node:fs");
const paths = require("node:path");

const NAME = "orbit-sync.takeover";
const MAX_AGE_MS = 15 * 60000;

function readTakeover(gitDir) {
  const file = paths.join(gitDir, NAME);
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 4096) return null;
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const age = Date.now() - Number(data.at);
    return typeof data.head === "string" && Number.isFinite(age) && age >= 0 && age <= MAX_AGE_MS ? data : null;
  } catch {
    return null;
  }
}

function clearTakeover(gitDir) {
  try {
    fs.rmSync(paths.join(gitDir, NAME), { force: true });
  } catch { /* Best effort. */ }
}

function writeTakeover(gitDir, data) {
  const file = paths.join(gitDir, NAME);
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(gitDir, { recursive: true });
  fs.writeFileSync(temporary, `${JSON.stringify({ head: data.head, origin: data.origin || "", by: data.by || "", at: Number.isFinite(data.at) ? data.at : Date.now() }, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  fs.renameSync(temporary, file);
}

function takeoverApplies(data, head) {
  return Boolean(data && typeof data.head === "string" && data.head === head);
}

module.exports = { NAME, MAX_AGE_MS, readTakeover, clearTakeover, writeTakeover, takeoverApplies };
