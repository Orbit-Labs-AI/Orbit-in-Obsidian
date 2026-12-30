import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readZipEntries } from "../Obsidian/orbit/test/modules/export/word/ooxml-validator.ts";
import { stageMainPackage } from "./stage-main-package.mjs";

const files = {
  "main.js": "module.exports = {};\n",
  "manifest.json": JSON.stringify({ id: "orbit", version: "0.1.0-dev.24" }),
  "styles.css": ".orbit {}\n",
  "THIRD_PARTY_NOTICES.txt": "Third-party notices © Orbit\n"
};

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "orbit main-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const from = join(root, "dist");
  const out = join(root, "stage");
  const notices = join(root, "THIRD_PARTY_NOTICES.txt");
  const output = join(root, "github-output");
  const env = { GITHUB_SHA: "A9FEF3178" + "0".repeat(31), GITHUB_OUTPUT: output };
  mkdirSync(from);
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(name === "THIRD_PARTY_NOTICES.txt" ? notices : join(from, name), text);
  }
  const stage = options => stageMainPackage({ out, from, notices, env, log() {}, ...options });
  return { root, from, out, notices, output, stage };
}

test("stage only the built Orbit files and notices, with identical ZIP contents and exact SHA256SUMS", t => {
  const { from, out, output, stage } = fixture(t);
  writeFileSync(join(from, "main.js.map"), "not for distribution");
  writeFileSync(output, "previous=value\n");
  const zip = "orbit-main-a9fef3178.zip";
  const names = [...Object.keys(files), zip].sort();
  stage();
  assert.deepEqual(readdirSync(out).sort(), [...names, "SHA256SUMS"].sort());
  const entries = readZipEntries(readFileSync(join(out, zip)));
  assert.deepEqual([...entries.keys()].sort(), ["orbit/", ...Object.keys(files).map(name => "orbit/" + name)].sort());
  for (const [name, text] of Object.entries(files)) {
    assert.equal(readFileSync(join(out, name), "utf8"), text);
    assert.equal(Buffer.from(entries.get("orbit/" + name)).toString("utf8"), text);
  }
  const sums = names.map(name => createHash("sha256").update(readFileSync(join(out, name))).digest("hex") + "  " + name + "\n");
  assert.equal(readFileSync(join(out, "SHA256SUMS"), "utf8"), sums.join(""));
  assert.equal(readFileSync(output, "utf8"), "previous=value\nshort_sha=a9fef3178\nartifact_name=orbit-main-a9fef3178\n");
});

test("the checkout installer verifies the staged checksums before copying Orbit into a vault", t => {
  const { root, out, stage } = fixture(t);
  stage();
  const vault = join(root, "Vault");
  mkdirSync(join(vault, ".obsidian"), { recursive: true });
  const install = () => execFileSync(process.execPath, [fileURLToPath(new URL("../Obsidian/orbit/install.mjs", import.meta.url)), vault, "--from", out, "--replace"], { stdio: "pipe", timeout: 15000 });
  install();
  const installed = join(vault, ".obsidian", "plugins", "orbit");
  assert.deepEqual(readdirSync(installed).sort(), ["main.js", "manifest.json", "styles.css"]);
  writeFileSync(join(out, "main.js"), "changed");
  assert.throws(install, /SHA256SUMS mismatch for main.js/);
  assert.equal(readFileSync(join(installed, "main.js"), "utf8"), files["main.js"]);
});

test("staging refuses a Git worktree even through an alias of a nested folder", t => {
  const { root, from, stage } = fixture(t);
  execFileSync("git", ["init", "-q", root], { timeout: 10000 });
  const alias = mkdtempSync(join(tmpdir(), "orbit alias-"));
  t.after(() => rmSync(alias, { recursive: true, force: true }));
  symlinkSync(from, join(alias, "dist"), "junction");
  for (const parent of [from, join(alias, "dist")]) {
    assert.throws(() => stage({ out: join(parent, "stage"), allowInsideRepo: false }), /inside the Git work tree/);
  }
  assert.equal(existsSync(join(from, "stage")), false);
});

test("staging never writes into a nonempty directory or through a linked output directory", t => {
  const { root, out, output, stage } = fixture(t);
  mkdirSync(out);
  writeFileSync(join(out, "keep"), "untouched");
  assert.throws(() => stage(), /empty staging folder/);
  assert.deepEqual(readdirSync(out), ["keep"]);
  const empty = join(root, "empty");
  mkdirSync(empty);
  const link = join(root, "link");
  symlinkSync(empty, link, "junction");
  assert.throws(() => stage({ out: link }), /staging folder/);
  assert.deepEqual(readdirSync(empty), []);
  assert.equal(existsSync(output), false);
});

test("missing, empty and linked built files or notices fail before staging", t => {
  const { from, notices, out, output, stage } = fixture(t);
  for (const [file, kind] of [[join(from, "main.js"), "built package"], [notices, "third-party notices"]]) {
    rmSync(file);
    assert.throws(() => stage(), new RegExp("Missing " + kind + " file"));
    writeFileSync(file, "");
    assert.throws(() => stage(), new RegExp("Empty " + kind + " file"));
    rmSync(file);
    symlinkSync(join(from, "styles.css"), file);
    assert.throws(() => stage(), new RegExp("Missing " + kind + " file"));
    rmSync(file);
    writeFileSync(file, "restored");
  }
  assert.equal(existsSync(out), false);
  assert.equal(existsSync(output), false);
});

test("invalid commit identifiers and non-Orbit manifest metadata cannot name a package", t => {
  const { from, out, output, stage } = fixture(t);
  for (const sha of ["123abc", "x".repeat(9), "a".repeat(41), "1234567\nother=value"]) {
    assert.throws(() => stage({ sha }), /Invalid commit SHA/);
  }
  const manifest = join(from, "manifest.json");
  writeFileSync(manifest, "{");
  assert.throws(() => stage(), SyntaxError);
  for (const value of [{ id: "other", version: "0.1.0" }, { id: "orbit" }, { id: "orbit", version: "not-a-version" }, null]) {
    writeFileSync(manifest, JSON.stringify(value));
    assert.throws(() => stage(), /Unexpected manifest metadata/);
  }
  assert.equal(existsSync(out), false);
  assert.equal(existsSync(output), false);
});
