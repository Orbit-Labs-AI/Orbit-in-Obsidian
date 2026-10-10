import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { resolveHostPackage } from "./host.mjs";

function tree(t) {
  const root = mkdtempSync(join(tmpdir(), "pi-metrics-host-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const entry = directory => {
    const file = join(directory, "dist/index.js");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "export {};\n");
    writeFileSync(join(directory, "package.json"), JSON.stringify({ type: "module", exports: { ".": { import: "./dist/index.js" } } }));
    return realpathSync(file);
  };
  const sdkDir = join(root, "node_modules/@earendil-works/pi-coding-agent");
  return { root, sdkDir, sdk: entry(sdkDir), entry };
}

test("host discovery supports the managed install's sibling import-only packages", t => {
  const f = tree(t);
  const expected = f.entry(join(f.root, "node_modules/@earendil-works/pi-tui"));
  assert.equal(resolveHostPackage(f.sdk, "pi-tui"), expected);
  assert.equal(resolveHostPackage(f.sdk, "pi-coding-agent"), f.sdk);
});

test("host discovery prefers npm's nested dependencies over unrelated hoisted versions", t => {
  const f = tree(t);
  f.entry(join(f.root, "node_modules/@earendil-works/pi-ai"));
  const expected = f.entry(join(f.sdkDir, "node_modules/@earendil-works/pi-ai"));
  assert.equal(resolveHostPackage(f.sdk, "pi-ai"), expected);
});

test("host discovery follows pnpm-style dependency symlinks", t => {
  const f = tree(t);
  const target = join(f.root, "store/pi-tui"), expected = f.entry(target);
  const link = join(f.sdkDir, "node_modules/@earendil-works/pi-tui");
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
  assert.equal(resolveHostPackage(f.sdk, "pi-tui"), expected);
});

test("host discovery resolves a symlinked SDK before looking up pnpm dependency siblings", t => {
  const f = tree(t);
  const virtualStore = join(f.root, "node_modules/.pnpm/pi-coding-agent@1.1.0/node_modules/@earendil-works");
  const realSdkDir = join(virtualStore, "pi-coding-agent");
  f.entry(realSdkDir);
  const expected = f.entry(join(virtualStore, "pi-ai"));
  const publicSdkDir = join(f.root, "public/node_modules/@earendil-works/pi-coding-agent");
  mkdirSync(dirname(publicSdkDir), { recursive: true });
  symlinkSync(realSdkDir, publicSdkDir, process.platform === "win32" ? "junction" : "dir");
  assert.equal(resolveHostPackage(join(publicSdkDir, "dist/index.js"), "pi-ai"), expected);
});

test("host discovery fails clearly instead of guessing a nonexistent dependency path", t => {
  const f = tree(t);
  assert.throws(() => resolveHostPackage(f.sdk, "pi-nonexistent-fixture"), /Cannot find.*Check PI_SDK_PATH/);
});
