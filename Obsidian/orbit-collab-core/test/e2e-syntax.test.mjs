import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { globSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const E2E_FOLDER = path.resolve(import.meta.dirname, "../e2e");
const PARALLEL_CHECKS = 8;

async function syntaxErrors(files) {
  const errors = [];
  for (let start = 0; start < files.length; start += PARALLEL_CHECKS) {
    await Promise.all(files.slice(start, start + PARALLEL_CHECKS).map(async file => {
      try {
        await execFileAsync(process.execPath, ["--check", file]);
      } catch (error) {
        errors.push(`${path.basename(file)}: ${String(error.stderr || error.message).split("\n").find(line => /Error/.test(line)) ?? "does not parse"}`);
      }
    }));
  }
  return errors;
}

describe("the e2e harness", () => {
  it("the syntax check finds a module that does not parse", async t => {
    const folder = mkdtempSync(path.join(os.tmpdir(), "orbit-e2e-syntax-"));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    writeFileSync(path.join(folder, "broken.mjs"), "export const scenario = { run( };\n");
    writeFileSync(path.join(folder, "fine.mjs"), "export const scenario = { run() {} };\n");
    const errors = await syntaxErrors([path.join(folder, "broken.mjs"), path.join(folder, "fine.mjs")]);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^broken\.mjs: SyntaxError/);
  });

  it("every module of the e2e harness and its scenarios parses, so one broken scenario cannot stop every run", async () => {
    const files = globSync("**/*.{js,mjs,cjs}", { cwd: E2E_FOLDER }).filter(file => !file.split(path.sep).includes("node_modules")).map(file => path.join(E2E_FOLDER, file));
    assert.ok(files.some(file => file.endsWith(`${path.sep}run.mjs`)), "the harness entry point is checked");
    assert.deepEqual(await syntaxErrors(files), []);
  });
});
