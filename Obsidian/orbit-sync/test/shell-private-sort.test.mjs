import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { kindOf } = require("../src/private-sort");
const cases = JSON.parse(readFileSync(new URL("./fixtures/private-sort-kinds.json", import.meta.url), "utf8"));

test("Orbit Sync sorts every ignored path of the shared case table as the table says, the table that teamhub.py private follows too", () => {
  const wrong = cases.filter(([path, kind]) => kindOf(path) !== kind).map(([path, kind]) => `${path}: ${kindOf(path)}, expected ${kind}`);
  assert.deepEqual(wrong, []);
});

test("A dependency, build or virtualenv tree keeps everything in it, its system files included", () => {
  for (const tree of ["node_modules", "bower_components", "jspm_packages", "vendor", "venv", "virtualenv", "target", "dist", "build", "out", "pods", "carthage"]) {
    assert.equal(kindOf(`project/${tree}/file.js`), "stay", tree);
    assert.equal(kindOf(`project/${tree.toUpperCase()}/.DS_Store`), "stay", tree);
  }
});
