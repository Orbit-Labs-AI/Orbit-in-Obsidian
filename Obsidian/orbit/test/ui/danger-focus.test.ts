import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement, render as renderPreact } from "preact";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { imports } from "../../scripts/imports.ts";
import { deleteAccount, listAccounts, type AccountKey } from "../../src/contracts/auth.ts";
import { ensureFile } from "../../src/contracts/document.ts";
import { deleteNote, impact, lifecycleModule, listFinds, settle } from "../../src/contracts/lifecycle.ts";
import { createServer, deleteServer, servers } from "../../src/contracts/model.ts";
import { createTask, deleteTask, type TaskKey } from "../../src/contracts/task.ts";
import { approvals, chooseSteps, planDialog, plans, type Approval, type Plan, type Step } from "../../src/contracts/tool.ts";
import { type AnyOperation, type Context, type Draw, type Screen, type Stay } from "../../src/kernel/index.ts";
import { drawRemove } from "../../src/modules/auth/dialogs.ts";
import { ChosenBar } from "../../src/modules/board/view/chosen.ts";
import { show } from "../../src/modules/lifecycle/dialog.ts";
import { showFinds } from "../../src/modules/lifecycle/finds-dialog.ts";
import { serverView } from "../../src/modules/model/dialogs.ts";
import { mountPaneManager } from "../../src/modules/split/view.ts";
import { drawPlanDialog } from "../../src/modules/tool/view/question.ts";
import { Standing, state } from "../../src/ui/component.ts";
import { Button, confirm, h, Native, openDialog, screens } from "../../src/ui/index.ts";
import { focusDialog, type Layer } from "../../src/ui/layers.ts";
import { World } from "../kit/world/world.ts";
import { VaultDevice } from "../modules/document/harness.ts";
import { openOwn } from "../modules/model/own.ts";
import { taskModules } from "../modules/task/fixture.ts";
import { domHost } from "./dom-host.ts";

const orbit = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (file: string) => readFileSync(join(orbit, file), "utf8");
const list = (pattern: string) => globSync(pattern, { cwd: orbit }).map(file => file.replaceAll("\\", "/")).sort();

const DANGER_SELECTOR = '[data-tone="danger"], .mod-warning, .mod-destructive';
const lifecycle = { of: lifecycleModule, load: () => import("../../src/modules/lifecycle/index.ts") };

function hasDangerToneInNode(root: ts.Node, dangerVarNames: ReadonlySet<string>): boolean {
  let found = false;
  const containsDangerLiteral = (node: ts.Node): boolean => {
    if (ts.isStringLiteral(node) && node.text === "danger") return true;
    let hit = false;
    node.forEachChild(child => { if (!hit && containsDangerLiteral(child)) hit = true; return undefined; });
    return hit;
  };
  const isNewsObject = (obj: ts.ObjectLiteralExpression): boolean =>
    obj.properties.some(prop => ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && (prop.name.text === "answers" || prop.name.text === "text"));
  const walk = (node: ts.Node) => {
    if (found) return;
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === "tone") {
      const parent = node.parent;
      if (ts.isObjectLiteralExpression(parent) && isNewsObject(parent)) return;
      if (containsDangerLiteral(node.initializer) || (ts.isIdentifier(node.initializer) && dangerVarNames.has(node.initializer.text))) {
        found = true;
        return;
      }
    }
    if (ts.isShorthandPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === "tone" && dangerVarNames.has("tone")) {
      found = true;
      return;
    }
    node.forEachChild(child => { walk(child); return undefined; });
  };
  walk(root);
  return found;
}

function dangerVarsOf(sourceFile: ts.SourceFile): Set<string> {
  const vars = new Set<string>();
  const containsDangerLiteral = (node: ts.Node): boolean => {
    if (ts.isStringLiteral(node) && node.text === "danger") return true;
    let hit = false;
    node.forEachChild(child => { if (!hit && containsDangerLiteral(child)) hit = true; return undefined; });
    return hit;
  };
  const scan = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && containsDangerLiteral(node.initializer)) {
      vars.add(node.name.text);
    }
    if (node.kind === ts.SyntaxKind.Parameter) {
      const param = node as ts.ParameterDeclaration;
      if (ts.isIdentifier(param.name) && ((param.type && containsDangerLiteral(param.type)) || (param.initializer && containsDangerLiteral(param.initializer)))) {
        vars.add(param.name.text);
      }
    }
    node.forEachChild(child => { scan(child); return undefined; });
  };
  scan(sourceFile);
  return vars;
}

function hasDangerButtonInSource(api: API, file: string, text: string): boolean {
  if (file === "src/ui/parts/confirm/confirm.ts") return true;
  const lease = api.createSourceFile(file, text);
  try {
    return hasDangerToneInNode(lease.sourceFile, dangerVarsOf(lease.sourceFile));
  } finally {
    lease.dispose();
  }
}

function hasDangerButtonInOpenDialogCall(api: API, file: string, text: string): boolean {
  const lease = api.createSourceFile(file, text);
  let found = false;
  try {
    const dangerVars = dangerVarsOf(lease.sourceFile);
    const walk = (node: ts.Node) => {
      if (found) return;
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "openDialog") {
        if (hasDangerToneInNode(node, dangerVars)) { found = true; return; }
      }
      node.forEachChild(child => { walk(child); return undefined; });
    };
    walk(lease.sourceFile);
    return found;
  } finally {
    lease.dispose();
  }
}

/** Collects every dialog implementation in src/ that can render a red (danger) button, following dialog() declarations and direct openDialog() / Confirm usages. */
function collectRedButtonDialogs(): string[] {
  const api = new API();
  try {
    const dialogIds = new Set<string>();
    const contractDialogExports = new Map<string, Set<string>>();
    for (const file of list("src/contracts/**/*.ts")) {
      const lease = api.createSourceFile(file, read(file));
      const walk = (node: ts.Node) => {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isCallExpression(node.initializer)
          && ts.isIdentifier(node.initializer.expression) && node.initializer.expression.text === "dialog") {
          const names = contractDialogExports.get(file) ?? new Set<string>();
          names.add(node.name.text);
          contractDialogExports.set(file, names);
          const arg = node.initializer.arguments[0];
          if (arg && ts.isObjectLiteralExpression(arg)) {
            for (const prop of arg.properties) {
              if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === "id" && ts.isStringLiteral(prop.initializer)) {
                dialogIds.add(prop.initializer.text);
              }
            }
          }
        }
        node.forEachChild(child => { walk(child); return undefined; });
      };
      try { walk(lease.sourceFile); } finally { lease.dispose(); }
    }
    assert.ok(dialogIds.size > 0, "expected declared dialog surfaces in src/contracts");

    const dialogFiles = new Set<string>(["src/ui/parts/confirm/confirm.ts"]);
    const moduleDialogRoots = new Set<string>();
    for (const indexFile of list("src/modules/*/index.ts")) {
      const text = read(indexFile);
      const edges = imports(api, orbit, indexFile);
      const importedDialogSymbols = new Set<string>();
      for (const edge of edges) {
        if (!edge.target || !contractDialogExports.has(edge.target)) continue;
        for (const sym of contractDialogExports.get(edge.target)!) {
          if (text.includes(sym)) importedDialogSymbols.add(sym);
        }
      }
      const lease = api.createSourceFile(indexFile, text);
      const importBindings = new Map<string, string>();
      const drawerIds = new Set<string>();
      const resolveLocal = (spec: string) => {
        if (!spec.startsWith(".")) return null;
        return resolve(orbit, dirname(indexFile), spec).slice(orbit.length + 1).replaceAll("\\", "/");
      };
      const collectRefs = (n: ts.Node) => {
        if (ts.isIdentifier(n)) drawerIds.add(n.text);
        if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) {
          const target = resolveLocal(n.arguments[0].text);
          if (target?.startsWith("src/modules/")) moduleDialogRoots.add(target);
        }
        n.forEachChild(c => { collectRefs(c); return undefined; });
      };
      const walk = (node: ts.Node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const target = resolveLocal(node.moduleSpecifier.text);
          if (target) {
            const clause = node.importClause;
            if (clause?.name) importBindings.set(clause.name.text, target);
            if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
              for (const el of clause.namedBindings.elements) importBindings.set(el.name.text, target);
            }
          }
        }
        if (ts.isPropertyAssignment(node)) {
          const matchesId = (ts.isStringLiteral(node.name) && dialogIds.has(node.name.text))
            || (ts.isComputedPropertyName(node.name)
              && ts.isPropertyAccessExpression(node.name.expression)
              && ts.isIdentifier(node.name.expression.expression)
              && importedDialogSymbols.has(node.name.expression.expression.text)
              && node.name.expression.name.text === "id");
          if (matchesId) collectRefs(node.initializer);
        }
        node.forEachChild(child => { walk(child); return undefined; });
      };
      try { walk(lease.sourceFile); } finally { lease.dispose(); }
      for (const id of drawerIds) {
        const target = importBindings.get(id);
        if (target?.startsWith("src/modules/")) moduleDialogRoots.add(target);
      }
    }

    const queue = [...moduleDialogRoots];
    while (queue.length) {
      const file = queue.pop()!;
      if (dialogFiles.has(file)) continue;
      dialogFiles.add(file);
      for (const edge of imports(api, orbit, file)) {
        if (edge.target?.startsWith("src/modules/") && !dialogFiles.has(edge.target)) queue.push(edge.target);
      }
    }

    const found = new Set<string>(
      [...dialogFiles].filter(file => hasDangerButtonInSource(api, file, read(file))),
    );
    for (const file of list("src/modules/**/*.ts")) {
      const text = read(file);
      if (/\bopenDialog\s*\(/.test(text) && hasDangerButtonInOpenDialogCall(api, file, text)) {
        found.add(file);
      }
    }
    return [...found].sort();
  } finally {
    api.close();
  }
}

const pressKey = (env: ReturnType<typeof domHost>, key: string) => { (env.dom as unknown as { press(key: string): void }).press(key); };

async function flush(env: ReturnType<typeof domHost>, world?: World) {
  for (let round = 0; round < 6; round += 1) {
    if (world) await world.run();
    env.flushFrames();
    await new Promise(done => setTimeout(done, 0));
    env.flushFrames();
  }
}

function makeStay(signal: AbortSignal, overrides: Record<string, unknown> = {}): Stay {
  return {
    signal,
    workspace: { kind: "solo" },
    leaving: () => () => {},
    rights: () => () => {},
    may: () => ({ yes: true }),
    say: (words: string | { readonly en: string }) => typeof words === "string" ? words : words.en,
    live: (_collection: unknown, _query: unknown, onValue: (rows: readonly unknown[]) => void) => { onValue([]); return () => {}; },
    answer: () => () => {},
    modules: (onValue: (mods: readonly unknown[]) => void) => { onValue([]); return () => {}; },
    call: () => Promise.resolve({ out: {} }),
    ...overrides,
  } as unknown as Stay;
}

function openScreenDialog(
  env: ReturnType<typeof domHost>,
  draw: Draw,
  stay: Stay,
  options: { readonly key: string; readonly input?: unknown; readonly pressed?: () => unknown },
) {
  const ending = new AbortController();
  let layer: Layer | null = null;
  let drawDone: Promise<void> = Promise.resolve();
  layer = openDialog(env.ground, env.life, {
    key: options.key,
    title: ["对话框", "Dialog"],
    width: "medium",
    start: {},
    draw: () => h(Native, {
      mount: (place: HTMLElement) => {
        const screen: Screen = {
          el: place,
          input: options.input,
          signal: ending.signal,
          host: env.host,
          title() {},
          heading() {},
          close: () => layer?.close("done"),
          pressed: () => (options.pressed ? options.pressed() : undefined) as ReturnType<Screen["pressed"]>,
        };
        drawDone = Promise.resolve(draw(screen, stay)).then(() => {
          layer?.life.frame(() => {
            if (!layer) return;
            const { element, open } = layer;
            if (open && element.ownerDocument.activeElement === element) {
              focusDialog(layer, [".orbit-dialog-title", ".orbit-dialog-body"].map(part => element.querySelector(part)), { skipOnTouch: true });
            }
          });
        });
      },
    }),
    onClose: () => { ending.abort(); },
  });
  return { layer: layer!, ready: () => drawDone, close: () => layer?.close("closed") };
}

async function assertInitialFocusSafeAndKeysHarmless(
  label: string,
  env: ReturnType<typeof domHost>,
  layer: Layer,
  destructiveCount: () => number,
  options: { readonly expectSelf?: boolean | undefined; readonly expectText?: RegExp | undefined; readonly world?: World | undefined } = {},
) {
  assert.ok(layer.open, `${label}: dialog must be open`);
  const redButtons = [...layer.element.querySelectorAll<HTMLElement>(DANGER_SELECTOR)];
  assert.ok(redButtons.length > 0, `${label}: expected at least one red destructive button in dialog`);
  const active = env.win.document.activeElement as HTMLElement | null;
  assert.ok(active && layer.element.contains(active), `${label}: focus must be inside dialog`);
  assert.equal(
    active.matches(DANGER_SELECTOR),
    false,
    `${label}: initial focus must never land on destructive control (got <${active.tagName.toLowerCase()}> "${active.textContent?.trim()}")`,
  );
  if (options.expectSelf) {
    assert.equal(active, layer.element, `${label}: expected focus on the dialog itself when only destructive acts exist`);
  }
  if (options.expectText) {
    assert.match(active.textContent?.trim() ?? "", options.expectText, `${label}: unexpected initial focus target`);
  }
  assert.equal(destructiveCount(), 0, `${label}: opening alone must trigger no destructive act`);
}

test("every dialog in the codebase with a red button never focuses it on open, and immediate Enter or Space deletes nothing", async t => {
  const discovered = collectRedButtonDialogs();
  const covered: Record<string, () => Promise<void>> = {
    "src/modules/lifecycle/dialog.ts": async () => {
      for (const withLinked of [false, true]) {
        const label = withLinked ? "lifecycle/dialog (with linked items)" : "lifecycle/dialog (without linked items)";
        const world = new World(withLinked ? 41 : 42);
        const device = new VaultDevice(world, [...taskModules, lifecycle]);
        const env = domHost();
        try {
          const notePath = "Plans/Launch.md";
          device.vault.seed(notePath, withLinked ? "![[map.png]]" : "Solo note");
          if (withLinked) device.vault.seed("map.png", "image");
          const { me } = await device.open();
          const { out: { file } } = await world.finish(me.call(ensureFile, { path: notePath }));
          if (withLinked) await world.finish(me.call(createTask, { title: "Linked task", files: [file] }));

          for (const key of ["Enter", " "] as const) {
            let deleted = 0;
            const end = new AbortController();
            const baseStay = device.orbit.stay(me, end.signal);
            const stay = {
              ...baseStay,
              call(op: unknown, input: unknown, callOpts?: unknown) {
                if (op === deleteNote) deleted += 1;
                return baseStay.call(op as never, input as never, callOpts as never);
              },
            } as unknown as Stay;
            const opened = openScreenDialog(env, (screen, s) => show("delete", screen, s), stay, {
              key: `lifecycle.delete:${withLinked}:${key}`,
              input: { path: notePath },
              pressed: () => device.orbit.press(),
            });
            await flush(env, world);
            await opened.ready();
            await flush(env, world);
            await assertInitialFocusSafeAndKeysHarmless(`${label} [${key}]`, env, opened.layer, () => deleted, {
              expectText: withLinked ? undefined : /^Cancel$/,
              world,
            });
            pressKey(env, key);
            await flush(env, world);
            assert.equal(deleted, 0, `${label}: ${key} must not call deleteNote`);
            assert.equal(device.vault.has(notePath), true, `${label}: ${key} must leave note untouched in vault`);
            opened.close();
            end.abort();
            await flush(env, world);
          }
        } finally {
          env.dispose();
          await device.close();
        }
      }
    },

    "src/modules/auth/dialogs.ts": async () => {
      const env = domHost();
      try {
        for (const key of ["Enter", " "] as const) {
          let removed = 0;
          const end = new AbortController();
          const account = "acct:1" as AccountKey;
          const stay = makeStay(end.signal, {
            answer(op: unknown, _input: unknown, onValue: (value: unknown) => void) {
              if (op === listAccounts) onValue({ accounts: [{ account, label: "Work OpenAI", provider: "openai" }] });
              return () => {};
            },
            call(op: unknown) {
              if (op === deleteAccount) removed += 1;
              return Promise.resolve({ out: {} });
            },
          });
          const opened = openScreenDialog(env, drawRemove, stay, { key: `auth.remove:${key}`, input: { account } });
          await flush(env);
          await opened.ready();
          await flush(env);
          await assertInitialFocusSafeAndKeysHarmless(`auth/dialogs drawRemove [${key}]`, env, opened.layer, () => removed, {
            expectSelf: true,
          });
          pressKey(env, key);
          await flush(env);
          assert.equal(removed, 0, `auth/dialogs drawRemove: ${key} must not delete account`);
          opened.close();
          end.abort();
          await flush(env);
        }
      } finally {
        env.dispose();
      }
    },

    "src/modules/model/dialogs.ts": async () => {
      const it = await openOwn(t), env = domHost(), { orbit } = it.here;
      try {
        const { out: { server } } = await it.press(createServer, { address: it.server.origin });
        const draw = serverView(look => [...look.all(servers)]);
        for (const key of ["Enter", " "] as const) {
          const end = new AbortController();
          let removed = 0;
          const stay = orbit.stay(orbit.me, end.signal);
          const opened = openScreenDialog(env, draw, {
            ...stay,
            call(op, input, options) {
              if (op.id === deleteServer.id) removed++;
              return stay.call(op, input, options);
            },
          }, { key: `model.server:${key}`, input: { server, remove: true }, pressed: () => orbit.press() });
          await flush(env, it.world);
          await opened.ready();
          await flush(env, it.world);
          await assertInitialFocusSafeAndKeysHarmless(`Remove server [${key}]`, env, opened.layer, () => removed);
          pressKey(env, key);
          await flush(env, it.world);
          assert.equal(removed, 0);
          opened.close();
          end.abort();
          await flush(env, it.world);
        }
      } finally {
        env.dispose();
        await it.here.close();
      }
    },

    "src/modules/board/view/chosen.ts": async () => {
      const env = domHost();
      try {
        for (const key of ["Enter", " "] as const) {
          let deleted = 0;
          const taskKey = "task:T-1" as TaskKey;
          const taskRow = {
            key: taskKey,
            title: "Ship release",
            row: { $: { revision: "rev:1" }, status: "todo", archived: false },
          };
          const board = {
            chosen: state(new Set<string>([taskKey])),
            alone: true,
            people: false,
            today: state("2026-12-30"),
            projects: state([]),
            known: state([]),
            tasks: state({ byKey: new Map([[taskKey, taskRow]]) }),
            actor: () => "me",
            person: () => "Me",
            did() {},
            surface: {
              ground: env.ground,
              life: env.life,
              screen: { pressed: () => undefined },
            },
            stay: {
              workspace: { kind: "solo" },
              may: () => ({ yes: true }),
              call(op: unknown, _input: unknown, opts?: { readonly dry?: boolean }) {
                if (op === deleteTask && !opts?.dry) deleted += 1;
                return Promise.resolve({ out: {} });
              },
            },
          };
          const rows = { items: () => [{ key: taskKey, item: taskRow }] };
          const hostEl = env.win.document.createElement("div");
          env.win.document.body.appendChild(hostEl);
          renderPreact(createElement(Standing.Provider, { value: env.ground }, createElement(ChosenBar, { board: board as never, rows: rows as never })), hostEl);
          await flush(env);
          const deleteTrigger = [...hostEl.querySelectorAll<HTMLButtonElement>("button")].find(b => b.dataset.tone === "danger")!;
          assert.ok(deleteTrigger, "board/chosen: Delete button in ChosenBar");
          deleteTrigger.click();
          await flush(env);
          const dialogLayer = env.win.document.querySelector<HTMLElement>('.orbit-layer[data-kind="dialog"]');
          assert.ok(dialogLayer, "board/chosen: batch delete confirmation dialog opened");
          const fakeLayer = { element: dialogLayer, open: true } as unknown as Layer;
          await assertInitialFocusSafeAndKeysHarmless(`board/chosen batch delete [${key}]`, env, fakeLayer, () => deleted, {
            expectText: /^Cancel$/,
          });
          if (dialogLayer.isConnected) {
            pressKey(env, key);
            await flush(env);
          }
          assert.equal(deleted, 0, `board/chosen batch delete: ${key} must not delete tasks`);
          hostEl.remove();
          for (const left of env.win.document.querySelectorAll(".orbit-layer")) left.remove();
        }
      } finally {
        env.dispose();
      }
    },

    "src/modules/tool/view/question.ts": async () => {
      const env = domHost();
      try {
        for (const key of ["Enter", " "] as const) {
          let allowed = 0;
          const end = new AbortController();
          const step: Step = {
            operation: "lifecycle.delete",
            input: { path: "Plans/Launch.md" },
            says: { zh: "删除笔记", en: "Delete note" },
            texts: null,
            because: ["deletes"],
            question: null,
            shown: "digest-1",
            state: "next",
            why: null,
            act: null,
            out: null,
          };
          const plan: Plan = {
            plan: "plan:del-1",
            state: "waits",
            agent: { id: "alphaino", model: "claude-sonnet", session: "run:1" },
            steps: [step],
            session: "session-1",
            until: "2026-12-30T12:00:00.000Z",
            why: null,
            said: null,
            on: "request:req1",
            chosen: [1],
            asked: [1],
            question: "question:q1",
            $: {
              of: "tool.plans",
              open: [],
              made: { act: "act:1", at: "2026-12-29T12:00:00.000Z", by: { person: "me" }, device: "dev", n: 1 },
              last: { act: "act:1", at: "2026-12-29T12:00:00.000Z", by: { person: "me" }, device: "dev", n: 1 },
              revision: "rev:1",
              private: false,
            } as unknown as Plan["$"],
          };
          const context = {
            has: (cap: unknown) => cap === screens,
            use: () => ({ host: env.host }),
          } as unknown as Context;
          const stay = makeStay(end.signal, {
            live(collection: unknown, _query: unknown, onValue: (rows: readonly unknown[]) => void) {
              if (collection === plans) onValue([plan]);
              else if (collection === approvals) onValue([] as readonly Approval[]);
              return () => {};
            },
            call(op: unknown) {
              if (op === chooseSteps) allowed += 1;
              return Promise.resolve({ out: {} });
            },
          });
          const opened = openScreenDialog(env, drawPlanDialog(context, () => new Map<string, AnyOperation>()), stay, {
            key: `${planDialog.id}:${key}`,
            input: { plan: plan.plan },
          });
          await flush(env);
          await opened.ready();
          await flush(env);
          env.clock.pass(5000);
          await flush(env);
          await assertInitialFocusSafeAndKeysHarmless(`tool/question destructive plan [${key}]`, env, opened.layer, () => allowed, {
            expectText: /^Don[’']t allow$/,
          });
          pressKey(env, key);
          await flush(env);
          assert.equal(allowed, 0, `tool/question destructive plan: ${key} must not approve destructive step`);
          opened.close();
          end.abort();
          await flush(env);
        }
      } finally {
        env.dispose();
      }
    },

    "src/modules/lifecycle/finds-dialog.ts": async () => {
      const env = domHost();
      try {
        for (const key of ["Enter", " "] as const) {
          let settled = 0;
          const end = new AbortController();
          const stay = makeStay(end.signal, {
            call(op: unknown) {
              if (op === listFinds) {
                return Promise.resolve({
                  out: {
                    stamp: "stamp:1",
                    expect: "rev:1",
                    counts: [{ of: "loose", count: 1 }],
                    loose: [{
                      id: "task:T-1",
                      module: "task",
                      title: { zh: "孤立任务", en: "Loose task" },
                      files: [{ file: "file:1", path: "Gone.md" }],
                      choices: ["delete", "keep"],
                    }],
                    files: [],
                    waits: null,
                  },
                });
              }
              if (op === settle) settled += 1;
              return Promise.resolve({ out: {} });
            },
          });
          const opened = openScreenDialog(env, showFinds, stay, { key: `lifecycle.finds:${key}`, input: {} });
          await flush(env);
          await opened.ready();
          await flush(env);
          await assertInitialFocusSafeAndKeysHarmless(`lifecycle/finds-dialog [${key}]`, env, opened.layer, () => settled);
          pressKey(env, key);
          await flush(env);
          assert.equal(settled, 0, `lifecycle/finds-dialog: ${key} must not settle/delete a loose item`);
          opened.close();
          end.abort();
          await flush(env);
        }
      } finally {
        env.dispose();
      }
    },

    "src/modules/split/view.ts": async () => {
      const env = domHost();
      try {
        for (const key of ["Enter", " "] as const) {
          let removed = 0;
          const end = new AbortController();
          const pane = { id: "custom-1", section: "human", name: { zh: "自定义分栏", en: "Custom pane" }, folders: [], hidden: false };
          const engine = {
            context: {},
            readDeviceState: () => ({ localHidden: {} }),
            resolve: () => ({ all: [pane], catchAllId: "custom-1", localHidden: {} }),
            topFolders: () => [],
          };
          const stay = makeStay(end.signal, {
            call(_op: unknown, input: { readonly action?: string }) {
              if (input?.action === "remove") removed += 1;
              return Promise.resolve({ out: {} });
            },
          });
          const opened = openScreenDialog(env, (screen, s) => mountPaneManager(screen, s, engine as never), stay, {
            key: `split.pane-manager:${key}`,
            input: {},
          });
          await flush(env);
          await opened.ready();
          await flush(env);
          await assertInitialFocusSafeAndKeysHarmless(`split/view pane-manager [${key}]`, env, opened.layer, () => removed);
          pressKey(env, key);
          await flush(env);
          assert.equal(removed, 0, `split/view pane-manager: ${key} must not remove pane`);
          opened.close();
          end.abort();
          await flush(env);
        }
      } finally {
        env.dispose();
      }
    },

    "src/ui/parts/confirm/confirm.ts": async () => {
      const env = domHost();
      try {
        for (const key of ["Enter", " "] as const) {
          let destroyed = 0;
          const layer = confirm({
            title: ["永久删除？", "Delete permanently?"],
            says: ["删除后无法恢复。", "Cannot be undone."],
            tone: "danger",
            act: { label: ["删除", "Delete"], onPress: () => { destroyed += 1; } },
          })({ at: env.dom.document.body, ground: env.ground, life: env.life, event: new env.win.Event("click") })!;
          await flush(env);
          await assertInitialFocusSafeAndKeysHarmless(`confirm danger [${key}]`, env, layer, () => destroyed, {
            expectText: /^Cancel$/,
          });
          if (layer.open) {
            pressKey(env, key);
            await flush(env);
          }
          assert.equal(destroyed, 0, `confirm danger: ${key} must not run destructive act`);
        }
      } finally {
        env.dispose();
      }
    },
  };

  assert.deepEqual(
    discovered,
    Object.keys(covered).sort(),
    "discovered red-button dialogs in src/ must match the covered dialog suite — add a real mount case for any new red-button dialog",
  );

  for (const [file, runCase] of Object.entries(covered)) {
    await t.test(file, runCase);
  }

  await t.test("dialog whose only act is destructive focuses the dialog itself, and Enter or Space triggers nothing", async () => {
    const env = domHost();
    try {
      for (const mode of ["plain", "marked-first"] as const) {
        for (const key of ["Enter", " "] as const) {
          let destroyed = 0;
          const layer = openDialog(env.ground, env.life, {
            key: `only-danger:${mode}:${key}`,
            title: ["仅危险操作", "Destructive only"],
            width: "small",
            start: {},
            draw: () => mode === "plain"
              ? h(Button, { label: ["彻底删除", "Erase"], tone: "danger", onPress: () => { destroyed += 1; } })
              : createElement("button", { type: "button", "data-tone": "danger", "data-first": "", onClick: () => { destroyed += 1; } }, "Erase"),
          })!;
          await flush(env);
          await assertInitialFocusSafeAndKeysHarmless(`only-destructive (${mode}) [${key}]`, env, layer, () => destroyed, {
            expectSelf: true,
          });
          pressKey(env, key);
          await flush(env);
          assert.equal(destroyed, 0, `only-destructive (${mode}): ${key} must not trigger destructive button`);
          layer.close("closed");
          await flush(env);
        }
      }
    } finally {
      env.dispose();
    }
  });
});
