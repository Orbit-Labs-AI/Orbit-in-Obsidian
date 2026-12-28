import assert from "node:assert/strict";
import { readFileSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { mobileErrors } from "../../scripts/mobile.ts";
import { fixture } from "./fixture.ts";

test("a dynamic desktop adapter does not expose Node globals to the UI or modules", t => {
  const root = fixture(t, {
    "tsconfig.json": readFileSync(new URL("../../tsconfig.json", import.meta.url), "utf8"),
    "tsconfig.mobile.json": readFileSync(new URL("../../tsconfig.mobile.json", import.meta.url), "utf8"),
    "package.json": '{"type":"module"}',
    "src/platform/adapter.ts": 'export const load = () => import("./desktop/process.ts")',
    "src/platform/desktop/process.ts": 'import "node:fs"; export const pid = process.pid',
    "src/ui/os.ts": 'export const host = process.platform;',
    "src/modules/x/tool.ts": 'export const bytes = Buffer.from("x"); require("electron");',
  });
  symlinkSync(resolve(import.meta.dirname, "../../../../node_modules"), join(root, "node_modules"), "junction");
  const errors = mobileErrors(root);
  for (const name of ["process", "Buffer", "require"]) assert.ok(errors.includes(`'${name}'`), errors);
  assert.ok(!errors.includes("desktop"), errors);
});
