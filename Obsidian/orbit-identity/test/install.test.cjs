"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const copyInstaller = require("../../orbit-collab-core/test/helpers/installer-fixture.cjs");

function fixture(t, built = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-identity-install-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  copyInstaller(root);
  const source = path.join(root, "orbit-identity");
  const vault = path.join(root, "test vault");
  const config = path.join(vault, ".obsidian");
  const target = path.join(config, "plugins/orbit-identity");
  fs.mkdirSync(source);
  fs.mkdirSync(config, { recursive: true });
  fs.copyFileSync(path.join(__dirname, "../install.sh"), path.join(source, "install.sh"));
  fs.writeFileSync(path.join(source, "manifest.json"), '{"id":"orbit-identity","version":"0.0.1"}\n');
  fs.writeFileSync(path.join(source, "styles.css"), "/* synthetic styles */\n");
  if (built) fs.writeFileSync(path.join(source, "main.js"), "// synthetic build fixture, not a release artifact\n");
  return {
    root, source, vault, config, target,
    run: (...args) => spawnSync("bash", [path.join(source, "install.sh"), ...args], { encoding: "utf8" }),
  };
}

test("installer copies only distribution files and preserves local data and unrelated files", (t) => {
  const setup = fixture(t);
  fs.mkdirSync(setup.target, { recursive: true });
  fs.writeFileSync(path.join(setup.target, "data.json"), '{"enableFolderAttribution":false}\n');
  fs.writeFileSync(path.join(setup.target, "keep.txt"), "Keep this file\n");
  fs.writeFileSync(path.join(setup.target, "main.js"), "// previous fixture\n");
  const result = setup.run(setup.vault);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(path.join(setup.target, "data.json"), "utf8"), '{"enableFolderAttribution":false}\n');
  assert.equal(fs.readFileSync(path.join(setup.target, "keep.txt"), "utf8"), "Keep this file\n");
  for (const file of ["main.js", "manifest.json", "styles.css"]) {
    assert.equal(fs.readFileSync(path.join(setup.target, file), "utf8"), fs.readFileSync(path.join(setup.source, file), "utf8"));
  }
});

test("installer refuses missing builds and missing vaults before writing", (t) => {
  const setup = fixture(t, false);
  let result = setup.run(setup.vault);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Missing regular build file/);
  assert.equal(fs.existsSync(path.join(setup.config, "plugins")), false);
  result = setup.run(path.join(setup.root, "missing vault"));
  assert.notEqual(result.status, 0);
  assert.equal(fs.existsSync(path.join(setup.root, "missing vault")), false);
});

test("installer preserves installation symlinks and never follows a destination file symlink", (t) => {
  const setup = fixture(t);
  fs.mkdirSync(path.dirname(setup.target), { recursive: true });
  const linked = path.join(setup.root, "linked-installation");
  fs.mkdirSync(linked);
  fs.symlinkSync(linked, setup.target);
  let result = setup.run(setup.vault);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /symlink/);
  assert.equal(fs.lstatSync(setup.target).isSymbolicLink(), true);
  assert.deepEqual(fs.readdirSync(linked), []);
  fs.unlinkSync(setup.target);
  fs.mkdirSync(setup.target);
  const outside = path.join(setup.root, "outside.js");
  fs.writeFileSync(outside, "// must remain untouched\n");
  fs.symlinkSync(outside, path.join(setup.target, "main.js"));
  result = setup.run(setup.vault);
  assert.notEqual(result.status, 0);
  assert.equal(fs.readFileSync(outside, "utf8"), "// must remain untouched\n");
  assert.equal(fs.existsSync(path.join(setup.target, "manifest.json")), false);
});

test("installer supports an existing custom config name and rejects path traversal", (t) => {
  const setup = fixture(t);
  const custom = path.join(setup.vault, ".custom-config");
  fs.mkdirSync(custom);
  const result = setup.run(setup.vault, ".custom-config");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(path.join(custom, "plugins/orbit-identity/main.js")), true);
  assert.equal(fs.existsSync(setup.target), false);
  assert.notEqual(setup.run(setup.vault, "../outside").status, 0);
  assert.notEqual(setup.run(setup.vault, ".").status, 0);
});
