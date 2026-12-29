import assert from "node:assert/strict";
import { posix } from "node:path";
import { test } from "node:test";
import { API } from "typescript/sync";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { boundaryErrors } from "../../scripts/boundaries.ts";
import { deadCodeErrors } from "../../scripts/dead-exports.ts";
import { imports } from "../../scripts/imports.ts";
import { layer, violation } from "../../scripts/policy.ts";
import { fixture } from "./fixture.ts";

test("each forbidden edge names the importer, import and broken rule, including type-only and dynamic edges", t => {
  const violations: [string, string, string, string][] = [
    ["shared/host", 'import type { Plugin } from "obsidian"', "obsidian", "shared"],
    ["shared/out", 'import "../kernel/x.ts"', "../kernel/x.ts", "shared"],
    ["shared/contract-value", 'import { task } from "../contracts/task.ts"', "../contracts/task.ts", "type"],
    ["shared/dom", 'export const body: HTMLElement = document.body', "document", "shared"],
    ["shared/node", "export const pid = process.pid", "process", "shared"],
    ["shared/ref-dom", '/// <reference lib="dom" />\nexport const d = document.title', "dom", "shared"],
    ["shared/ref-node", '/// <reference types="node" />\nexport const p = process.pid', "node", "shared"],
    ["shared/ref-path", '/// <reference path="./ambient.d.ts" />\nexport const x = 1', "ambient.d.ts", "shared"],
    ["kernel/ui", 'type T = import("../ui/view.ts").T', "../ui/view.ts", "kernel"],
    ["kernel/contract", 'import type { T } from "../contracts/task.ts"', "../contracts/task.ts", "kernel"],
    ["kernel/pkg", 'export * from "obsidian"', "obsidian", "kernel"],
    ["contracts/shared", 'import "../shared/x.ts"', "../shared/x.ts", "contracts"],
    ["contracts/host", 'import type { Plugin } from "obsidian"', "obsidian", "contracts"],
    ["contracts/module", 'import "../modules/a/main.ts"', "../modules/a/main.ts", "contracts"],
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
    ["workers/contract-value", 'import { task } from "../contracts/task.ts"', "../contracts/task.ts", "type"],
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
    ["main", "src/main.ts", "kernel contracts platform ui shared registry host"],
    ["registry", "src/modules/index.ts", "kernel contracts modules other"],
    ["shared", "src/shared/from.ts", "shared contracts:type yaml"],
    ["contracts", "src/contracts/from.ts", "contracts kernel"],
    ["kernel", "src/kernel/from.ts", "kernel shared"],
    ["platform", "src/platform/from.ts", "platform kernel contracts shared host desktop:dynamic"],
    ["desktop", "src/platform/desktop/from.ts", "desktop platform kernel contracts shared host node electron"],
    ["ui", "src/ui/from.ts", "ui kernel contracts shared host drawing"],
    ["modules", "src/modules/a/from.ts", "modules kernel contracts ui shared platform:type"],
    ["workers", "src/workers/from.ts", "workers kernel shared contracts:type pi"],
  ] as const;
  const targets = [
    ...rows.map(([layer, file]) => [layer, file.replace("/from.ts", "/to.ts")] as const),
    ["other", "src/modules/b/to.ts"], ["outside", "test/kit.ts"],
    ["host", "obsidian"], ["host", "@codemirror/view"], ["host", "@lezer/common"],
    ["node", "node:fs"], ["node", "path"], ["electron", "electron"], ["npm", "some-package"], ["yaml", "yaml"],
    ["drawing", "preact"], ["drawing", "@preact/signals"], ["npm", "@preact/signals-core"], ["npm", "preact/hooks"],
    ["pi", "@earendil-works/pi-durable"], ["pi", "@earendil-works/pi-durable/storage/indexeddb"],
    ["pi", "@earendil-works/pi-ai"], ["pi", "@earendil-works/pi-ai/utils/event-stream"],
    ["pi", "@earendil-works/pi-schema"], ["pi", "@earendil-works/chord"], ["pi", "@earendil-works/chord/context"],
    ["npm", "@earendil-works/pi-durable-other"], ["npm", "@another/pi-durable"], ["npm", "@earendil-works/pi-coding-agent"],
    ["npm", "@earendil-works/pi-ai/../pi-coding-agent"], ["npm", "@earendil-works/pi-ai/..\\\\pi-coding-agent"],
    ["npm", "@earendil-works/chord//context"], ["npm", "@earendil-works/chord/./context"],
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
    "src/main.ts": 'import "obsidian"; import "./contracts/task.ts"; import "./platform/api.ts"; import "./modules/index.ts";',
    "src/modules/index.ts": 'import "../contracts/task.ts"; import "./a/main.ts"; import("./b/code.ts")',
    "src/shared/string.ts": 'import type { Task } from "../contracts/task.ts"; export const label = (document: string): Task => ({ id: document.trim() })',
    "src/kernel/port.ts": 'export * from "../shared/string.ts"',
    "src/contracts/common.ts": 'export type Id = string',
    "src/contracts/task.ts": 'import "../kernel/port.ts"; import type { Id } from "./common.ts"; export type Task = { id: Id }; export const taskName = "task"',
    "src/ui/view.ts": 'import "obsidian"; import "../kernel/port.ts"; import "../contracts/task.ts"',
    "src/modules/a/main.ts": 'import { call, example, role, role2 } from "./own.ts"; import "../../contracts/task.ts"; import "../../ui/view.ts"; import type { Api } from "../../platform/api.ts"; void [call, example, role, role2]',
    "src/modules/a/own.ts": 'export const example = \'import("../b/main.ts")\'; export const call = (obj: { require(name: string): void }) => obj.require("x"); const policy = { window: { require: (s: string) => s } }; export const role = policy.window.require("role"); const { require: localReq } = policy.window; export const role2 = localReq("role");',
    "src/platform/api.ts": 'export type Api = string; import "obsidian"; import "../contracts/task.ts"; import("./desktop/os.ts")',
    "src/platform/desktop/os.ts": 'import "node:fs"; import "electron"; import "../../contracts/task.ts"; import "./util.ts"',
    "src/platform/desktop/util.ts": 'import "os"',
    "src/workers/task.ts": 'import type { Task } from "../contracts/task.ts"; import "../shared/string.ts"; import "../kernel/port.ts"; export type W = Task',
  });
  assert.deepEqual(boundaryErrors(root), []);
});

test("a triple-slash reference in a contract type-imported by shared is rejected", t => {
  const root = fixture(t, {
    "src/contracts/dom.ts": '/// <reference lib="dom" />\nexport type T = string',
    "src/shared/user.ts": 'import type { T } from "../contracts/dom.ts"; export const d: T = document.title',
  });
  const errors = boundaryErrors(root);
  assert.ok(errors.some(error => error.includes("src/contracts/dom.ts") && error.includes("dom") && error.includes("shared")), String(errors));
});

test("discarded Stop handles are errors, not assignments, returns, Life ownership or unrelated calls", t => {
  const root = fixture(t, {
    "src/contracts/example.ts": [
      "type Stop = () => void;",
      "interface Watch { live(): Stop; }",
      "interface Stay extends Watch { on(): Stop; }",
      "declare const scope: Stay, life: { defer(stop: Stop): void };",
      "scope.live(); void scope.on();",
      "const stop = scope.live(); let end: Stop; end = scope.on();",
      "function subscribe() { return scope.live(); }",
      "life.defer(scope.live());",
      "declare const unrelated: { on(): Stop; live(): void };",
      "unrelated.on(); unrelated.live();",
      "interface Context extends Watch { on(): void; }",
      "declare const context: Context; context.on(); context.live();",
    ].join("\n"),
  });
  const errors = boundaryErrors(root).filter(error => error.includes("discarded Stop"));
  assert.equal(errors.length, 2);
  assert.match(errors[0]!, /live/);
  assert.match(errors[1]!, /on/);
});

test("a whole-Stay permit covers one lifetime subscription, not a second call or another target", t => {
  const root = fixture(t, {
    "src/modules/ui/look.ts": [
      "type Stop = () => void;",
      "interface Stay { live(target: string): Stop; on(): void; }",
      "declare const stay: Stay, looks: string, other: string;",
      "stay.live(looks); stay.live(looks); stay.live(other); stay.on();",
    ].join("\n"),
  });
  const errors = boundaryErrors(root).filter(error => error.includes("discarded Stop"));
  assert.equal(errors.length, 2);
  assert.match(errors[0]!, /live\(looks\)/);
  assert.match(errors[1]!, /live\(other\)/);
});

test("vault reads must go through the checked reader, even via aliases", t => {
  const root = fixture(t, {
    "src/modules/index.ts": 'import "./a/main.ts";',
    "src/modules/a/main.ts": [
      "vault.read(file); app?.vault?.cachedRead?.(file); app.vault.readBinary(file);",
      "vault.adapter.read(path); app.vault.adapter?.readBinary(path);",
      "const v = app.vault; const { cachedRead: load } = v; load(file);",
      "const { vault: { adapter: disk } } = app; disk['read'](path);",
      "const reader = v.read; reader(file);",
      "other.read(file);",
    ].join("\n"),
    "src/platform/services/files.ts": "app.vault.read(file);",
    "src/modules/docmodel/index.ts": "vault!.read(path); vault!.cachedRead(file);",
    "src/modules/lifecycle/index.ts": "function proof() { vault.read(path); } vault.read(path);",
    "src/platform/services/links.ts": "const readFileText = () => app.vault.cachedRead(file); app.vault.cachedRead(file);",
  });
  const errors = boundaryErrors(root).filter(error => error.includes("privacy-checked"));
  assert.equal(errors.filter(error => error.startsWith("src/modules/a/main.ts:")).length, 8);
  assert.ok(errors.some(error => error.startsWith("src/modules/docmodel/index.ts: vault.cachedRead:")));
  assert.equal(errors.filter(error => error.startsWith("src/modules/lifecycle/index.ts:")).length, 1);
  assert.equal(errors.filter(error => error.startsWith("src/platform/services/links.ts:")).length, 1);
  assert.equal(errors.length, 11);
});

test("unimported non-entry source files fail before import and pass once imported", t => {
  const root = fixture(t, {
    "src/main.ts": 'import "./modules/index.ts";',
    "src/modules/index.ts": 'import "./a/main.ts";',
    "src/modules/a/main.ts": "export default function start() { return 1; }",
    "src/modules/a/orphan.ts": "export function helper() { return 2; }",
    "src/shared/orphan.ts": "export const value = 3;",
  });
  const beforeDead = deadCodeErrors(root);
  assert.ok(beforeDead.some(error => error.includes("src/modules/a/orphan.ts") && error.includes("unimported")), String(beforeDead));
  assert.ok(beforeDead.some(error => error.includes("src/shared/orphan.ts") && error.includes("unimported")), String(beforeDead));
  const beforeBoundary = boundaryErrors(root);
  assert.ok(beforeBoundary.some(error => error.includes("src/modules/a/orphan.ts") && error.includes("unimported")), String(beforeBoundary));

  writeFileSync(join(root, "src/modules/a/main.ts"), 'import { helper } from "./orphan.ts"; import { value } from "../../shared/orphan.ts"; export default function start() { return helper() + value; }');
  assert.deepEqual(deadCodeErrors(root), []);
  assert.deepEqual(boundaryErrors(root), []);
});

test("only configured worker shims root their dependencies", t => {
  const root = fixture(t, {
    "src/workers/alphaino/shims/openai-sdk.ts": 'import "./http.ts";',
    "src/workers/alphaino/shims/http.ts": "export {};",
    "src/workers/alphaino/shims/unused.ts": "export {};",
  });
  assert.deepEqual(deadCodeErrors(root), ["src/workers/alphaino/shims/unused.ts: unimported source file"]);
});

test("a temporarily unimported file neither roots its dependencies nor exempts its exports once wired", t => {
  const root = fixture(t, {
    "src/main.ts": 'import "./modules/index.ts";',
    "src/modules/index.ts": 'import "./metrics/main.ts";',
    "src/modules/metrics/main.ts": "export {};",
    "src/modules/metrics/here.ts": 'import "./peer.ts"; export const stale = 1;',
    "src/modules/metrics/peer.ts": "export {};",
  });
  assert.deepEqual(deadCodeErrors(root), ["src/modules/metrics/peer.ts: unimported source file"]);

  writeFileSync(join(root, "src/modules/metrics/main.ts"), 'import "./here.ts";');
  assert.deepEqual(deadCodeErrors(root), ["src/modules/metrics/here.ts: stale: unused export"]);
});

test("unused value and function exports in active modules fail before use and pass once imported", t => {
  const root = fixture(t, {
    "src/main.ts": 'import "./modules/index.ts";',
    "src/modules/index.ts": 'import "./a/main.ts";',
    "src/modules/a/main.ts": 'import { used, usesLocal } from "./helper.ts"; export default function start() { return used() + usesLocal(); }',
    "src/modules/a/helper.ts": [
      "export type UnusedType = string;",
      "export function used() { return 1; }",
      "export function localOnly() { return 2; }",
      "export function usesLocal() { return localOnly(); }",
      "export function staleFn() { return 3; }",
      "export const staleConst = 4;",
    ].join("\n"),
  });
  const beforeDead = deadCodeErrors(root);
  assert.ok(beforeDead.some(error => error.includes("src/modules/a/helper.ts") && error.includes("staleFn") && error.includes("unused export")), String(beforeDead));
  assert.ok(beforeDead.some(error => error.includes("src/modules/a/helper.ts") && error.includes("staleConst") && error.includes("unused export")), String(beforeDead));
  assert.ok(!beforeDead.some(error => error.includes("UnusedType")), String(beforeDead));
  assert.ok(!beforeDead.some(error => error.includes("localOnly")), String(beforeDead));
  assert.ok(!beforeDead.some(error => error.includes("used:")), String(beforeDead));
  const beforeBoundary = boundaryErrors(root);
  assert.ok(beforeBoundary.some(error => error.includes("staleFn")), String(beforeBoundary));

  writeFileSync(join(root, "src/modules/a/main.ts"), 'import { staleConst, staleFn, used, usesLocal } from "./helper.ts"; export default function start() { return used() + usesLocal() + staleFn() + staleConst; }');
  assert.deepEqual(deadCodeErrors(root), []);
  assert.deepEqual(boundaryErrors(root), []);
});

test("roots, ambient declarations, test-imported files and valid pure barrels pass while dead barrels fail", t => {
  const root = fixture(t, {
    "src/main.ts": 'import "./modules/index.ts";',
    "src/modules/index.ts": 'import "./a/main.ts";',
    "src/modules/a/main.ts": 'import { live } from "./part.ts"; export default function start() { return live(); }',
    "src/modules/a/part.ts": "export function live() { return 1; }\nexport function facadeOnly() { return 2; }",
    "src/modules/a/index.ts": 'export { facadeOnly, live } from "./part.ts";',
    "src/modules/a/features.ts": "export const features = [];",
    "src/contracts/a.ts": "export const contractName = \"a\";",
    "src/workers/bg.ts": "export const worker = true;",
    "src/platform/desktop/env.d.ts": 'declare module "ambient-only" { export const x: number; }',
    "src/kernel/extra.ts": "export const kernelExtra = 1;",
    "test/extra.test.ts": 'import { kernelExtra } from "../src/kernel/extra.ts"; void kernelExtra;',
  });
  assert.deepEqual(deadCodeErrors(root), []);
  assert.deepEqual(boundaryErrors(root), []);

  writeFileSync(join(root, "src/modules/a/dead.ts"), "export const dead = 1;");
  writeFileSync(join(root, "src/modules/a/index.ts"), 'export { facadeOnly, live } from "./part.ts";\nexport { dead } from "./dead.ts";');
  const withDeadTarget = deadCodeErrors(root);
  assert.ok(withDeadTarget.some(error => error.includes("src/modules/a/dead.ts") && error.includes("unimported")), String(withDeadTarget));
  assert.ok(withDeadTarget.some(error => error.includes("src/modules/a/index.ts") && error.includes("unimported")), String(withDeadTarget));
});
