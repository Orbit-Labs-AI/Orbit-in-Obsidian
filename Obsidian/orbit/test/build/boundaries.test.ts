import assert from "node:assert/strict";
import { test } from "node:test";
import { boundaryErrors } from "../../scripts/boundaries.ts";
import { fixture } from "./fixture.ts";

test("each forbidden edge names the importer, import and broken rule, including type-only and dynamic edges", t => {
  const violations: [string, string, string, string][] = [
    ["shared/host", 'import type { Plugin } from "obsidian"', "obsidian", "shared"],
    ["shared/out", 'import "../kernel/x.ts"', "../kernel/x.ts", "shared"],
    ["shared/dom", 'export const body: HTMLElement = document.body', "document", "shared"],
    ["shared/node", "export const pid = process.pid", "process", "shared"],
    ["kernel/ui", 'type T = import("../ui/view.ts").T', "../ui/view.ts", "kernel"],
    ["kernel/pkg", 'export * from "obsidian"', "obsidian", "kernel"],
    ["platform/ui", 'import("../ui/view.ts")', "../ui/view.ts", "platform"],
    ["platform/fs", 'import fs from "node:fs"', "node:fs", "desktop"],
    ["platform/shell", 'export { shell } from "electron"', "electron", "desktop"],
    ["platform/eager", 'import "./desktop/os.ts"', "./desktop/os.ts", "dynamic"],
    ["ui/store", 'import type { Store } from "../platform/store.ts"', "../platform/store.ts", "ui"],
    ["ui/node", 'import("path")', "path", "desktop"],
    ["modules/a/nested/b", 'export type { B } from "../../b/api.ts"', "../../b/api.ts", "another module"],
    ["modules/a/peer", 'import(`../b/api.ts`)', "../b/api.ts", "another module"],
    ["modules/a/host", 'import { api } from "../../platform/api.ts"', "../../platform/api.ts", "type"],
    ["modules/a/process", 'import type { Stats } from "node:fs"', "node:fs", "desktop"],
    ["modules/a/obsidian", 'import "obsidian"', "obsidian", "modules"],
    ["workers/host", 'export type { Plugin } from "obsidian"', "obsidian", "workers"],
    ["workers/child", 'import("node:worker_threads")', "node:worker_threads", "desktop"],
    ["workers/ui", 'import "../ui/view.ts"', "../ui/view.ts", "workers"],
    ["platform/variable", 'import(name)', "import", "literal"],
    ["platform/require", 'require("electron")', "electron", "ES module"],
    ["ui/old", 'import "../../../orbit-core/a.ts"', "../../../orbit-core/a.ts", "outside"],
    ["ui/suffix", 'import "./component.js"', "./component.js", ".ts"],
    ["main", 'import("./platform/desktop/os.ts")', "./platform/desktop/os.ts", "platform"],
  ];
  const root = fixture(t, Object.fromEntries(violations.map(([file, source]) => [`src/${file}.ts`, source])));
  const errors = boundaryErrors(root);
  for (const [file, , name, rule] of violations) {
    assert.ok(errors.some(error => error.includes(`src/${file}.ts`) && error.includes(name) && error.includes(rule)),
      `Missing diagnostic for ${file}, ${name}, ${rule}: ${errors.filter(e => e.includes(file))}`);
  }
});

test("the host, a module and its own files, worker and desktop adapter can use their public dependencies", t => {
  const root = fixture(t, {
    "src/main.ts": 'import "obsidian"; import "./platform/api.ts"; import "./modules/a/main.ts";',
    "src/shared/string.ts": 'export const label = (document: string) => new Map([[document, document.trim()]])',
    "src/kernel/port.ts": 'export * from "../shared/string.ts"',
    "src/ui/view.ts": 'import "obsidian"; import "../kernel/port.ts"',
    "src/modules/a/main.ts": 'import "./own.ts"; import "../../ui/view.ts"; import type { Api } from "../../platform/api.ts"',
    "src/modules/a/own.ts": 'export const example = \'import("../b/main.ts")\'',
    "src/platform/api.ts": 'export type Api = string; import "obsidian"; import("./desktop/os.ts")',
    "src/platform/desktop/os.ts": 'import "node:fs"; import "electron"; import "./util.ts"',
    "src/platform/desktop/util.ts": 'import "os"',
    "src/workers/task.ts": 'import "../shared/string.ts"; import "../kernel/port.ts"',
  });
  assert.deepEqual(boundaryErrors(root), []);
});
