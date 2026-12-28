import assert from "node:assert/strict";
import { posix } from "node:path";
import { test } from "node:test";
import { API } from "typescript/sync";
import { boundaryErrors } from "../../scripts/boundaries.ts";
import { imports } from "../../scripts/imports.ts";
import { layer, violation } from "../../scripts/policy.ts";
import { fixture } from "./fixture.ts";

test("each forbidden edge names the importer, import and broken rule, including type-only and dynamic edges", t => {
  const violations: [string, string, string, string][] = [
    ["shared/host", 'import type { Plugin } from "obsidian"', "obsidian", "shared"],
    ["shared/out", 'import "../kernel/x.ts"', "../kernel/x.ts", "shared"],
    ["shared/dom", 'export const body: HTMLElement = document.body', "document", "shared"],
    ["shared/node", "export const pid = process.pid", "process", "shared"],
    ["shared/ref-dom", '/// <reference lib="dom" />\nexport const d = document.title', "dom", "shared"],
    ["shared/ref-node", '/// <reference types="node" />\nexport const p = process.pid', "node", "shared"],
    ["shared/ref-path", '/// <reference path="./ambient.d.ts" />\nexport const x = 1', "ambient.d.ts", "shared"],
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
    ["modules/a/window", '(window as any).require("node:fs")', "node:fs", "ES module"],
    ["modules/a/global", '(globalThis as any).require("electron")', "electron", "ES module"],
    ["modules/a/typed", 'declare global { interface Window { require(name: string): unknown } } window.require("electron")', "electron", "ES module"],
    ["modules/a/builtin", '(globalThis as any).process.getBuiltinModule("fs")', "fs", "ES module"],
    ["modules/a/bracket", '(window as any)["require"]!("node:fs")', "node:fs", "ES module"],
    ["modules/a/alias-req", 'const req = (window as any).require; export const fs = req("node:fs")', "require", "ES module"],
    ["modules/a/alias-builtin", 'const get = (globalThis as any).process?.getBuiltinModule; export const fs = get?.("fs")', "getBuiltinModule", "ES module"],
    ["modules/a/chain-req", '(globalThis as any).window.require("node:fs")', "node:fs", "ES module"],
    ["modules/a/call-req", '(window as any).require.call(window, "node:fs")', "require", "ES module"],
    ["modules/a/destruct-req", 'const { require: req } = window as any; export const fs = req("node:fs")', "require", "ES module"],
    ["modules/a/destruct-builtin", 'const { getBuiltinModule: get } = (globalThis as any).process; export const fs = get("fs")', "getBuiltinModule", "ES module"],
    ["modules/a/optional-bracket", '(window as any)?.["require"]?.("node:fs")', "node:fs", "ES module"],
    ["ui/reexport", 'export * from "obsidian"', "obsidian", "re-export"],
    ["platform/reexport", 'export type { Plugin } from "obsidian"', "obsidian", "re-export"],
    ["modules/misplaced", "export const x = 1", "misplaced", "outside"],
    ["extra/misplaced", "export const x = 1", "misplaced", "outside"],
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

test("every source layer enforces its row for each target and import form", t => {
  const rows = [
    ["main", "src/main.ts", "kernel platform ui shared modules other host"],
    ["shared", "src/shared/from.ts", "shared"],
    ["kernel", "src/kernel/from.ts", "kernel shared"],
    ["platform", "src/platform/from.ts", "platform kernel shared host desktop:dynamic"],
    ["desktop", "src/platform/desktop/from.ts", "desktop platform kernel shared host node electron"],
    ["ui", "src/ui/from.ts", "ui kernel shared host"],
    ["modules", "src/modules/a/from.ts", "modules kernel ui shared platform:type"],
    ["workers", "src/workers/from.ts", "workers kernel shared"],
  ] as const;
  const targets = [
    ...rows.map(([layer, file]) => [layer, file.replace("/from.ts", "/to.ts")] as const),
    ["other", "src/modules/b/to.ts"], ["outside", "test/kit.ts"],
    ["host", "obsidian"], ["host", "@codemirror/view"], ["host", "@lezer/common"],
    ["node", "node:fs"], ["node", "path"], ["electron", "electron"], ["npm", "some-package"],
  ] as const;
  const forms = [
    ["static", 'import { x } from "$"'], ["static", 'import "$"'],
    ["static", 'export * from "$"'], ["static", 'export { x } from "$"'],
    ["type", 'import type { X } from "$"'], ["type", 'export type { X } from "$"'],
    ["type", 'type Y = typeof import("$")'], ["dynamic", 'import("$")'],
    ["require", 'require("$")'], ["require", 'import x = require("$")'],
  ] as const;
  const cases = rows.map(([source, file, allowed]) => {
    const choices = allowed.split(" ");
    const checks = targets.flatMap(([target, path]) => {
      const local = path.endsWith(".ts");
      const name = local ? posix.relative(posix.dirname(file), path) : path;
      const specifier = local && !name.startsWith(".") ? "./" + name : name;
      return forms.map(([mode, form]) => ({
        statement: form.replace("$", specifier),
        permitted: mode !== "require" && (local || !form.startsWith("export"))
          && (choices.includes(target) || choices.includes(`${target}:${mode}`)),
      }));
    });
    return { source, file, checks };
  });
  const root = fixture(t, Object.fromEntries(cases.map(({ file, checks }) => [file, checks.map(c => c.statement).join(";\n")])));
  const api = new API();
  try {
    for (const { source, file, checks } of cases) {
      assert.equal(layer(file), source);
      const edges = imports(api, root, file);
      assert.equal(edges.length, checks.length, file);
      for (const [i, edge] of edges.entries()) {
        const { permitted, statement } = checks[i]!;
        assert.equal(violation(file, source, edge) === undefined, permitted, `${file}: ${statement}`);
      }
    }
  } finally {
    api.close();
  }
});

test("the host, a module and its own files, worker and desktop adapter can use their public dependencies", t => {
  const root = fixture(t, {
    "src/main.ts": 'import "obsidian"; import "./platform/api.ts"; import "./modules/a/main.ts";',
    "src/shared/string.ts": 'export const label = (document: string) => new Map([[document, document.trim()]])',
    "src/kernel/port.ts": 'export * from "../shared/string.ts"',
    "src/ui/view.ts": 'import "obsidian"; import "../kernel/port.ts"',
    "src/modules/a/main.ts": 'import "./own.ts"; import "../../ui/view.ts"; import type { Api } from "../../platform/api.ts"',
    "src/modules/a/own.ts": 'export const example = \'import("../b/main.ts")\'; export const call = (obj: { require(name: string): void }) => obj.require("x")',
    "src/platform/api.ts": 'export type Api = string; import "obsidian"; import("./desktop/os.ts")',
    "src/platform/desktop/os.ts": 'import "node:fs"; import "electron"; import "./util.ts"',
    "src/platform/desktop/util.ts": 'import "os"',
    "src/workers/task.ts": 'import "../shared/string.ts"; import "../kernel/port.ts"',
  });
  assert.deepEqual(boundaryErrors(root), []);
});
