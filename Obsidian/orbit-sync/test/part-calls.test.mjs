import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { createTeam, build, LIST, SYNC, syncFile } from "./held-device.mjs";

const ENGINE = ["engine.js", "engine-access.js", "engine-commit.js", "engine-pull.js"], CONFIG = ["config-sync.js"], HELD_FILES = ["held-files.js"];
const CALLS = [
  ["engine", "this", ENGINE], ["config", "this", CONFIG], ["heldFiles", "this", HELD_FILES], ["held", "this", ["held-config.js"]],
  ["config", "this.config", HELD_FILES], ["heldFiles", "this.heldFiles", CONFIG], ["held", "this.held", [...CONFIG, ...HELD_FILES]],
  ["engine", "this.engine", ["plugin.js"]], ["config", "this.configSync", ["plugin.js"]],
];
const source = name => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
const called = (on, name) => [...source(name).matchAll(new RegExp(`\\b${on.replace(".", "\\.")}\\??\\.([A-Za-z_$][\\w$]*)\\(`, "g"))].map(match => match[1]);

test("every method that the parts of Orbit Sync call on themselves and on each other exists", t => {
  const team = createTeam({ [SYNC]: syncFile(["maint"]), [LIST]: JSON.stringify(["orbit-sync"]), ...build("orbit-sync", "v1").files });
  t.after(() => team.cleanup());
  const { config, engine } = team.device("bob"), parts = { engine, config, heldFiles: config.heldFiles, held: config.held }, missing = [];
  for (const [part, on, files] of CALLS) for (const file of files) {
    const names = new Set(called(on, file));
    assert.ok(names.size, `${file} calls ${part}`);
    for (const name of names) if (typeof parts[part][name] !== "function") missing.push(`${file}: ${on}.${name}()`);
  }
  assert.deepEqual(missing, []);
});
