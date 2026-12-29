import assert from "node:assert/strict";
import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { mobileErrors } from "../../scripts/mobile.ts";
import { fixture } from "./fixture.ts";

function phonePackage(t: TestContext, files: Record<string, string>) {
  const own = ["tsconfig.json", "tsconfig.mobile.json", "scripts/phone/node.d.ts"].map((name): [string, string] =>
    [name, readFileSync(new URL(`../../${name}`, import.meta.url), "utf8")]);
  const all = [...own, ["package.json", '{"type":"module"}'] as const, ...Object.entries(files)];
  const root = fixture(t, Object.fromEntries(all.map(([name, source]) => [`Obsidian/orbit/${name}`, source])));
  symlinkSync(resolve(import.meta.dirname, "../../../../node_modules"), join(root, "node_modules"), "junction");
  return join(root, "Obsidian/orbit");
}

test("even a desktop package referencing Node types does not expose globals to the UI or modules", t => {
  const errors = mobileErrors(phonePackage(t, {
    "src/platform/adapter.ts": 'export const load = () => import("./desktop/process.ts")',
    "src/platform/desktop/process.ts": 'import "node:fs"; import "desktop-tool"; export const pid = process.pid',
    "src/platform/desktop/node_modules/desktop-tool/package.json": '{"types":"index.d.ts"}',
    "src/platform/desktop/node_modules/desktop-tool/index.d.ts": '/// <reference types="node" />\nexport declare const bytes: Buffer;',
    "src/ui/os.ts": 'export const host = process.platform;',
    "src/modules/x/tool.ts": 'export const bytes = Buffer.from("x"); require("electron");',
  }));
  for (const name of ["process", "Buffer", "require"]) assert.ok(errors.includes(`'${name}'`), errors);
  assert.ok(!errors.includes("desktop"), errors);
});

test("a second check starts from what the first one knew and still sees what a change does to a file nobody touched", t => {
  const dir = phonePackage(t, {
    "src/ui/name.ts": 'export const name = (): string => "x";',
    "src/ui/reader.ts": 'import { name } from "./name.ts";\nexport const size: number = name().length;',
  });
  assert.equal(mobileErrors(dir), "");
  assert.ok(existsSync(join(dir, "../../.cache/orbit-mobile.tsbuildinfo")));

  writeFileSync(join(dir, "src/ui/name.ts"), "export const name = (): number => 1;");
  assert.match(mobileErrors(dir), /^src\/ui\/reader\.ts\(2,\d+\): error TS2339/);
  assert.match(mobileErrors(dir), /^src\/ui\/reader\.ts\(2,\d+\): error TS2339/);

  writeFileSync(join(dir, "src/ui/name.ts"), 'export const name = (): string => "y";');
  assert.equal(mobileErrors(dir), "");
});

test("a check that cannot run says so instead of calling the phone good", t => {
  const dir = phonePackage(t, { "src/ui/name.ts": "export const name = 1;" });
  writeFileSync(join(dir, "tsconfig.mobile.json"), '{ "extends": "./missing.json", "include": ["src/**/*.ts"] }');
  assert.match(mobileErrors(dir), /missing\.json/);
});
