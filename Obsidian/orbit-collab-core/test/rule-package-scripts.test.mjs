import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import path from "node:path";

import { absolutePath } from "./helpers/source-walk.mjs";

const PACKAGE_SCRIPT_RULE = "Every file or pattern that a script of a package names is there: a script that names a folder that is gone stops before it has checked the rest.";
const NAMED_FILE = /(?<![\w./*-])[\w./*-]+\.(?:mjs|cjs|js|sh)(?![\w./*-])/g;

function missingFiles(folder, scripts = {}) {
  return Object.entries(scripts).flatMap(([name, command]) => (command.match(NAMED_FILE) || [])
    .filter(file => !globSync(file, { cwd: folder }).length)
    .map(file => `${name}: ${file}`));
}

describe("package scripts name files that are there", () => {
  it("the check finds a pattern or a file that is gone and passes those with files", () => {
    assert.deepEqual(missingFiles(absolutePath("orbit-projects"), {
      check: "for f in src/*.js src/data/*.js ../orbit-core/projects/*.js; do node --check \"$f\" || exit 1; done && bash -n install.sh",
      build: "node ../orbit-collab-core/build.mjs && node gone.mjs",
    }), ["check: src/data/*.js", "build: gone.mjs"]);
  });

  it(PACKAGE_SCRIPT_RULE, () => {
    const manifests = globSync("*/package.json", { cwd: absolutePath(".") });
    assert.ok(manifests.includes(path.join("orbit-projects", "package.json")));
    assert.deepEqual(manifests.flatMap(file => missingFiles(absolutePath(path.dirname(file)), JSON.parse(readFileSync(absolutePath(".") + path.sep + file, "utf8")).scripts)
      .map(missing => `${path.dirname(file)} ${missing}`)), []);
  });
});
