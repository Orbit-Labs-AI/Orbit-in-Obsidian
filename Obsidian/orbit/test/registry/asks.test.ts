import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as ts from "typescript/ast";
import { dialogs, ways, type DialogData, type Way } from "../../src/kernel/index.ts";
import { modules } from "../../src/modules/index.ts";
import { ActiveWorld, Device } from "../kit/world/world.ts";
import { API } from "typescript/sync";
import {
  ASK_RULES, ASK_ZONES, countByZone, goes, goesByZone, stays, staysByZone,
  type AskList, type AskRule, type AskZone, type GoesAsk, type OperationGate, type StaysAsk,
} from "../../registry/asks.ts";

const orbitDir = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const repoRoot = resolve(orbitDir, "../..");
const realSrcDir = fileURLToPath(new URL("../../src/", import.meta.url));
const VALID_RULES = new Set<string>(ASK_RULES);
const VALID_ZONES = new Set<string>(ASK_ZONES);
const WINDOW_RECEIVERS = new Set(["window", "globalThis", "self", "activeWindow"]);
const CONFIRM_SOURCES = new Set(["src/ui/parts/confirm/confirm", "src/ui/index", "src/ui"]);
const OPERATION_SOURCES = new Set(["src/kernel/declare", "src/kernel/index", "src/kernel"]);
const OLD_WRITER_SOURCES = new Set(["src/contracts/old-records"]);

export interface DiscoveredOperation {
  readonly kind: "operation";
  readonly id: string;
  readonly gate: OperationGate;
  readonly silentDeviceWrite?: boolean;
  readonly file: string;
}

export interface DiscoveredConfirm {
  readonly kind: "confirm";
  readonly id: string;
  readonly file: string;
  readonly via: string;
}

export interface DiscoveredSetting {
  readonly kind: "setting";
  readonly id: string;
  readonly agent: unknown;
  readonly file: string;
}

export interface ScanResult {
  readonly operations: readonly DiscoveredOperation[];
  readonly confirms: readonly DiscoveredConfirm[];
  readonly settings: readonly DiscoveredSetting[];
  readonly errors: readonly string[];
}

export interface CheckOptions {
  readonly baselineGoes?: readonly string[];
  readonly checkGit?: boolean;
  readonly repoRoot?: string;
  readonly cacheBust?: string;
}

function normalizeTarget(fromRel: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const normalized = posix.normalize(posix.join(posix.dirname(fromRel), specifier));
  return normalized.replace(/\.[cm]?[jt]s$/, "");
}

function unwrapExpr(node: ts.Expression): ts.Expression {
  let cur = node;
  for (;;) {
    if (ts.isParenthesizedExpression(cur)) cur = cur.expression;
    else if (ts.isAsExpression(cur)) cur = cur.expression;
    else if (ts.isSatisfiesExpression(cur)) cur = cur.expression;
    else if (ts.isTypeAssertion(cur)) cur = cur.expression;
    else return cur;
  }
}

function stringValue(node: ts.Expression): string | null {
  const inner = unwrapExpr(node);
  if (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) return inner.text;
  return null;
}

function propNameText(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  return null;
}

function bindingNames(name: ts.BindingName, out: Set<string>): void {
  if (ts.isIdentifier(name)) {
    out.add(name.text);
    return;
  }
  for (const el of name.elements) {
    if (!ts.isOmittedExpression(el) && el.name) bindingNames(el.name, out);
  }
}

function collectLocalDeclarations(root: ts.SourceFile): Set<string> {
  const locals = new Set<string>();
  const walk = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name) locals.add(node.name.text);
    else if (ts.isClassDeclaration(node) && node.name) locals.add(node.name.text);
    else if (ts.isVariableDeclaration(node)) bindingNames(node.name, locals);
    else if (ts.isParameterDeclaration(node)) bindingNames(node.name, locals);
    node.forEachChild(child => {
      walk(child);
      return undefined;
    });
  };
  walk(root);
  return locals;
}

function enclosingSymbol(parents: readonly ts.Node[]): string {
  const names: string[] = [];
  for (const cur of parents) {
    if (ts.isFunctionDeclaration(cur) && cur.name) names.push(cur.name.text);
    else if (ts.isClassDeclaration(cur) && cur.name) names.push(cur.name.text);
    else if (ts.isMethodDeclaration(cur) && cur.name && ts.isIdentifier(cur.name)) names.push(cur.name.text);
    else if (ts.isVariableDeclaration(cur) && ts.isIdentifier(cur.name)) names.push(cur.name.text);
  }
  return names.join(".") || "top";
}

function readAstOperationSpec(arg: ts.Expression): { id: string | null; gate: OperationGate | null } {
  const inner = unwrapExpr(arg);
  if (!ts.isObjectLiteralExpression(inner)) return { id: null, gate: null };
  let id: string | null = null;
  let agent: string | null = null;
  let who: string | null = null;
  let shown = false;
  for (const prop of inner.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const key = propNameText(prop.name);
    if (!key) continue;
    if (key === "id") id = stringValue(prop.initializer);
    else if (key === "agent") agent = stringValue(prop.initializer);
    else if (key === "who") who = stringValue(prop.initializer);
    else if (key === "shown") shown = ts.isTrueLiteral(unwrapExpr(prop.initializer));
  }
  const gate: OperationGate | null = agent === "never" || who === "person"
    ? "never"
    : agent === "asks"
      ? "asks"
      : shown
        ? "shown"
        : null;
  return { id, gate };
}

function collectDeclared(
  value: unknown,
  file: string,
  visited: Set<object>,
  found: Map<string, DiscoveredOperation>,
  settings: Map<string, DiscoveredSetting>,
): void {
  if (!value || typeof value !== "object") return;
  if (visited.has(value)) return;
  visited.add(value);

  if (Array.isArray(value)) {
    for (const item of value) collectDeclared(item, file, visited, found, settings);
    return;
  }

  const record = value as Record<string, unknown>;
  if (record["kind"] === "setting" && typeof record["id"] === "string") {
    if (!settings.has(record["id"])) settings.set(record["id"], { kind: "setting", id: record["id"], agent: record["agent"], file });
    return;
  }
  if (record["kind"] === "operation" && typeof record["id"] === "string") {
    const gate: OperationGate | null = record["agent"] === "never" || record["who"] === "person"
      ? "never"
      : record["agent"] === "asks"
        ? "asks"
        : record["shown"] === true
          ? "shown"
          : null;
    if (gate && !found.has(record["id"])) {
      const writes = record["writes"];
      const silentDeviceWrite = record["agent"] === "never" && record["silent"] === true && record["does"] === "write"
        && Array.isArray(writes) && writes.length > 0 && writes.every(write => write.place === "device");
      found.set(record["id"], { kind: "operation", id: record["id"], gate, file, silentDeviceWrite });
    }
    return;
  }

  if (typeof record["kind"] === "string") return;
  for (const child of Object.values(record)) {
    if (child && typeof child === "object") collectDeclared(child, file, visited, found, settings);
  }
}

export async function scanAsks(dir: string, cacheBust?: string): Promise<ScanResult> {
  const srcRoot = dir === orbitDir ? realSrcDir : join(dir, "src");
  const srcFiles = existsSync(srcRoot)
    ? globSync("**/*.ts", { cwd: srcRoot })
      .map(file => "src/" + file.replaceAll("\\", "/"))
      .filter(file => !file.endsWith(".d.ts"))
      .sort()
    : [];

  const runtimeCandidateFiles = new Set<string>(
    [
      "src/kernel/own.ts",
      "src/platform/pages/clash.ts",
      ...srcFiles.filter(f => /^src\/contracts\/[^/]+\.ts$/.test(f) || /^src\/modules\/[^/]+\/contract\.ts$/.test(f)),
    ].filter(file => existsSync(join(dir, file))),
  );

  const astOps: DiscoveredOperation[] = [];
  const rawConfirms: { file: string; sym: string; via: string }[] = [];
  const api = new API();

  try {
    for (const file of srcFiles) {
      const text = readFileSync(join(dir, file), "utf8");
      if (!/(confirm|Confirm|alertdialog|operation|oldWriter)/.test(text)) continue;

      const lease = api.createSourceFile(file, text);
      try {
        const sf = lease.sourceFile;
        const locals = collectLocalDeclarations(sf);
        const confirmFns = new Set<string>();
        const confirmComps = new Set<string>();
        const uiNamespaces = new Set<string>();
        const operationFns = new Set<string>();
        const oldWriterFns = new Set<string>();
        const skipConfirmScan = file === "src/ui/parts/confirm/confirm.ts" || file === "src/ui/index.ts";
        const skipOpScan = file === "src/kernel/declare.ts" || file === "src/contracts/old-records.ts";

        for (const stmt of sf.statements) {
          if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
          const target = normalizeTarget(file, stmt.moduleSpecifier.text);
          if (!target) continue;
          const nb = stmt.importClause?.namedBindings;
          if (!nb) continue;
          if (ts.isNamedImports(nb)) {
            for (const el of nb.elements) {
              const imported = el.propertyName ? el.propertyName.text : el.name.text;
              const local = el.name.text;
              if (CONFIRM_SOURCES.has(target)) {
                if (imported === "confirm") confirmFns.add(local);
                if (imported === "Confirm") confirmComps.add(local);
              }
              if (OPERATION_SOURCES.has(target) && imported === "operation") operationFns.add(local);
              if (OLD_WRITER_SOURCES.has(target) && imported === "oldWriter") oldWriterFns.add(local);
            }
          } else if (ts.isNamespaceImport(nb) && CONFIRM_SOURCES.has(target)) {
            uiNamespaces.add(nb.name.text);
          }
        }

        const parents: ts.Node[] = [];
        const walk = (node: ts.Node): void => {
          if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
            const init = unwrapExpr(node.initializer);
            if (ts.isIdentifier(init)) {
              if (confirmFns.has(init.text)) confirmFns.add(node.name.text);
              if (confirmComps.has(init.text)) confirmComps.add(node.name.text);
              if (operationFns.has(init.text)) operationFns.add(node.name.text);
            } else if (ts.isPropertyAccessExpression(init) && ts.isIdentifier(init.expression) && uiNamespaces.has(init.expression.text)) {
              if (init.name.text === "confirm") confirmFns.add(node.name.text);
              if (init.name.text === "Confirm") confirmComps.add(node.name.text);
            }
          }

          if (ts.isCallExpression(node)) {
            const expr = unwrapExpr(node.expression);
            if (ts.isIdentifier(expr)) {
              if (!skipOpScan && (operationFns.has(expr.text) || expr.text === "operation" || oldWriterFns.has(expr.text))) {
                runtimeCandidateFiles.add(file);
                if ((operationFns.has(expr.text) || expr.text === "operation") && node.arguments.length > 0) {
                  const spec = readAstOperationSpec(node.arguments[0]!);
                  if (spec.gate) {
                    const id = spec.id ?? `@dynamic:${file}#${enclosingSymbol(parents)}`;
                    astOps.push({ kind: "operation", id, gate: spec.gate, file });
                  }
                }
              }
              if (!skipConfirmScan) {
                if (confirmFns.has(expr.text)) {
                  rawConfirms.push({ file, sym: enclosingSymbol(parents), via: "confirm()" });
                } else if (expr.text === "confirm" && !locals.has("confirm")) {
                  rawConfirms.push({ file, sym: enclosingSymbol(parents), via: "global confirm()" });
                } else if ((expr.text === "h" || expr.text === "createElement") && node.arguments.length > 0) {
                  const first = unwrapExpr(node.arguments[0]!);
                  if (ts.isIdentifier(first) && confirmComps.has(first.text)) {
                    rawConfirms.push({ file, sym: enclosingSymbol(parents), via: "Confirm" });
                  } else if (
                    ts.isPropertyAccessExpression(first)
                    && ts.isIdentifier(first.expression)
                    && uiNamespaces.has(first.expression.text)
                    && first.name.text === "Confirm"
                  ) {
                    rawConfirms.push({ file, sym: enclosingSymbol(parents), via: "Confirm" });
                  }
                }
              }
            } else if (!skipConfirmScan && ts.isPropertyAccessExpression(expr) && expr.name.text === "confirm") {
              const obj = unwrapExpr(expr.expression);
              if (ts.isIdentifier(obj) && (WINDOW_RECEIVERS.has(obj.text) || uiNamespaces.has(obj.text))) {
                rawConfirms.push({ file, sym: enclosingSymbol(parents), via: `${obj.text}.confirm()` });
              }
            }
          }

          if (!skipConfirmScan && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && node.text === "alertdialog") {
            rawConfirms.push({ file, sym: enclosingSymbol(parents), via: "alertdialog" });
          }

          parents.push(node);
          node.forEachChild(child => {
            walk(child);
            return undefined;
          });
          parents.pop();
        };
        walk(sf);
      } finally {
        lease.dispose();
      }
    }
  } finally {
    api.close();
  }

  const runtimeOps = new Map<string, DiscoveredOperation>();
  const settings = new Map<string, DiscoveredSetting>();
  const errors: string[] = [];
  for (const file of [...runtimeCandidateFiles].sort()) {
    const abs = join(dir, file);
    if (!existsSync(abs)) continue;
    const href = pathToFileURL(abs).href + (cacheBust ? `?v=${cacheBust}` : "");
    try {
      const mod = await import(href) as Record<string, unknown>;
      const visited = new Set<object>();
      for (const value of Object.values(mod)) collectDeclared(value, file, visited, runtimeOps, settings);
    } catch (error) {
      errors.push(`cannot read the declarations of ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const planned = join(dir, "scripts/settings/register.jsonl");
  if (existsSync(planned)) for (const line of readFileSync(planned, "utf8").trim().split(/\r?\n/)) {
    const { id, agent } = JSON.parse(line) as { readonly id: string; readonly agent?: unknown };
    const inCode = settings.get(id);
    if (!inCode) settings.set(id, { kind: "setting", id, agent, file: "scripts/settings/register.jsonl" });
    else if (inCode.agent !== agent) errors.push(`setting:${id} says "${String(inCode.agent)}" in ${inCode.file} and "${String(agent)}" in scripts/settings/register.jsonl`);
  }

  for (const op of astOps) {
    if (!runtimeOps.has(op.id)) runtimeOps.set(op.id, op);
  }

  const symCounts = new Map<string, number>();
  const confirms: DiscoveredConfirm[] = rawConfirms.map(entry => {
    const base = `${entry.file}#${entry.sym}`;
    const count = (symCounts.get(base) ?? 0) + 1;
    symCounts.set(base, count);
    return {
      kind: "confirm",
      id: count === 1 ? base : `${base}#${count}`,
      file: entry.file,
      via: entry.via,
    };
  });

  return {
    operations: [...runtimeOps.values()].sort((a, b) => a.id.localeCompare(b.id)),
    confirms: confirms.sort((a, b) => a.id.localeCompare(b.id)),
    settings: [...settings.values()],
    errors,
  };
}

export function extractGoesKeysFromSource(source: string): string[] {
  const api = new API();
  try {
    const lease = api.createSourceFile("asks.ts", source);
    try {
      const keys: string[] = [];
      const walk = (node: ts.Node): void => {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "goes" && node.initializer) {
          const init = unwrapExpr(node.initializer);
          if (ts.isArrayLiteralExpression(init)) {
            for (const element of init.elements) {
              const obj = unwrapExpr(element);
              if (!ts.isObjectLiteralExpression(obj)) continue;
              let kind: string | null = null;
              let id: string | null = null;
              for (const prop of obj.properties) {
                if (!ts.isPropertyAssignment(prop)) continue;
                const key = propNameText(prop.name);
                if (key === "kind") kind = stringValue(prop.initializer);
                else if (key === "id") id = stringValue(prop.initializer);
              }
              if (kind && id) keys.push(`${kind}:${id}`);
            }
          }
          return;
        }
        node.forEachChild(child => {
          walk(child);
          return undefined;
        });
      };
      walk(lease.sourceFile);
      return keys;
    } finally {
      lease.dispose();
    }
  } finally {
    api.close();
  }
}

function gitText(cwd: string, args: readonly string[]): string | null {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 16 * 1024 * 1024 }).trim();
  } catch {
    return null;
  }
}

function readGitGoesBaselines(root: string): { readonly label: string; readonly keys: readonly string[] }[] {
  if (!existsSync(join(root, ".git"))) return [];
  const head = gitText(root, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (!head) return [];

  const trunkRefs = ["next", "origin/next", "core/noon-next", "core/noon"];
  let hasTrunkRef = false;
  let trunkHasAsks = false;
  const commits = new Map<string, string>();
  commits.set(head, "HEAD");

  for (const ref of trunkRefs) {
    const hasRef = gitText(root, ["rev-parse", "--verify", "--quiet", ref]);
    if (!hasRef) continue;
    hasTrunkRef = true;
    if (gitText(root, ["rev-parse", "--verify", "--quiet", `${ref}:Obsidian/orbit/registry/asks.ts`])) {
      trunkHasAsks = true;
    }
    const base = gitText(root, ["merge-base", "HEAD", ref]);
    if (base && !commits.has(base)) commits.set(base, `merge-base with ${ref}`);
  }

  if (!hasTrunkRef || trunkHasAsks) {
    const parentsLine = gitText(root, ["rev-list", "--parents", "-n", "1", "HEAD"]);
    const parents = parentsLine ? parentsLine.split(" ").slice(1) : [];
    for (const [index, sha] of parents.entries()) {
      if (sha && !commits.has(sha)) commits.set(sha, `HEAD^${index + 1}`);
    }
  }

  const byBlob = new Map<string, readonly string[]>();
  const out: { readonly label: string; readonly keys: readonly string[] }[] = [];
  for (const [sha, label] of commits) {
    const blob = gitText(root, ["rev-parse", "--verify", "--quiet", `${sha}:Obsidian/orbit/registry/asks.ts`]);
    if (!blob) continue;
    let keys = byBlob.get(blob);
    if (!keys) {
      const source = gitText(root, ["cat-file", "blob", blob]);
      if (!source) continue;
      keys = extractGoesKeysFromSource(source);
      byBlob.set(blob, keys);
    }
    out.push({ label, keys });
  }
  return out;
}

function rowKey(row: { readonly kind: string; readonly id: string }): string {
  return `${row.kind}:${row.id}`;
}

export async function checkAsks(dir: string, list: AskList, options: CheckOptions = {}): Promise<string[]> {
  const errors: string[] = [];
  const listed = new Map<string, { part: "stays" | "goes"; row: StaysAsk | GoesAsk }>();

  for (const row of list.stays) {
    const key = rowKey(row);
    if (listed.has(key)) errors.push(`duplicate entry: ${key}`);
    else listed.set(key, { part: "stays", row });
    if (row.rule === "internal" && row.kind !== "operation") errors.push(`only an operation can be internal: ${key}`);
    if (!VALID_RULES.has(row.rule)) errors.push(`stays ${key}: unknown rule "${row.rule}"`);
    if (!VALID_ZONES.has(row.zone)) errors.push(`stays ${key}: unknown zone "${row.zone}"`);
    if (!row.why.trim()) errors.push(`stays ${key}: missing reason`);
  }

  for (const row of list.goes) {
    const key = rowKey(row);
    if (listed.has(key)) errors.push(`duplicate entry: ${key}`);
    else listed.set(key, { part: "goes", row });
    if (!VALID_ZONES.has(row.zone)) errors.push(`goes ${key}: unknown zone "${row.zone}"`);
    if (!row.instead.trim()) errors.push(`goes ${key}: missing replacement`);
  }

  const scanned = await scanAsks(dir, options.cacheBust);
  errors.push(...scanned.errors);
  const discovered = new Map<string, DiscoveredOperation | DiscoveredConfirm | DiscoveredSetting>();

  for (const one of scanned.settings) {
    const key = rowKey(one);
    discovered.set(key, one);
    if (one.agent !== "asks" && one.agent !== "may") errors.push(`${key} doesn't say whether an agent may change it (${one.file})`);
    else if (one.agent === "asks" && !listed.has(key)) errors.push(`unlisted asking setting: ${key} (${one.file})`);
    else if (one.agent === "may" && listed.has(key)) errors.push(`an agent may now change ${key} without asking (${one.file}), but it is listed`);
  }

  for (const op of scanned.operations) {
    const key = rowKey(op);
    discovered.set(key, op);
    const entry = listed.get(key);
    if (!entry) {
      errors.push(`unlisted gated operation: ${key} (gate=${op.gate} in ${op.file})`);
    } else if ("rule" in entry.row && entry.row.rule === "internal" && !op.silentDeviceWrite) {
      errors.push(`internal operation must be a silent device write with agent never: ${key}`);
    } else if (entry.row.kind === "operation" && entry.row.gate !== op.gate) {
      errors.push(`gate mismatch for ${key}: listed "${entry.row.gate}", code declares "${op.gate}" (${op.file})`);
    }
  }

  for (const conf of scanned.confirms) {
    const key = rowKey(conf);
    discovered.set(key, conf);
    if (!listed.has(key)) {
      errors.push(`unlisted confirmation: ${key} (${conf.via})`);
    }
  }

  for (const [key, entry] of listed) {
    if (!discovered.has(key)) {
      errors.push(`stale ${entry.part} entry with nothing behind it: ${key}`);
    }
  }

  const currentGoesKeys = list.goes.map(rowKey);
  const baselines = options.baselineGoes !== undefined
    ? [{ label: "baseline", keys: options.baselineGoes }]
    : options.checkGit === false
      ? []
      : readGitGoesBaselines(options.repoRoot ?? resolve(dir, "../.."));

  for (const baseline of baselines) {
    const allowed = new Set(baseline.keys);
    const added = currentGoesKeys.filter(key => !allowed.has(key));
    if (added.length) {
      errors.push(`goes grew vs ${baseline.label}: added ${added.join(", ")}`);
    } else if (currentGoesKeys.length > baseline.keys.length) {
      errors.push(`goes grew vs ${baseline.label}: ${currentGoesKeys.length} > ${baseline.keys.length}`);
    }
  }

  return errors;
}

function makeFixture(files: Record<string, string>): { dir: string; clean: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "orbit-asks-"));
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(resolve(abs, ".."), { recursive: true });
    writeFileSync(abs, body);
  }
  return { dir, clean: () => rmSync(dir, { recursive: true, force: true }) };
}

test("a request is bound to Send, and internal device bookkeeping is never offered to agents or named by a window action", async () => {
  const rows: readonly StaysAsk[] = stays;
  assert.equal(rows.find(row => row.id === "agent.create-request")?.rule, "rights");
  const internal = new Set(rows.filter(row => row.rule === "internal").map(row => row.id));
  const device = new Device(new ActiveWorld(), modules);
  const orbit = await device.open();
  try {
    const offered = orbit.offered({ person: device.person, agent: { id: "alphaino" } }, "agent");
    assert.deepEqual(offered.filter(op => internal.has(op.id)).map(op => op.id), []);
    for (const { of } of modules) for (const gift of of.gives ?? []) {
      if (!("data" in gift)) continue;
      const op = gift.to === ways ? (gift.data as Way).invokes : gift.to === dialogs ? (gift.data as DialogData).main : undefined;
      if (op) assert.ok(!internal.has(op.id), `${of.id} exposes ${op.id} in ${gift.id}`);
    }
  } finally {
    await device.close();
  }
});

test("Obsidian/orbit matches registry/asks.ts with zero unlisted, stale, or growing asks", async () => {
  const errors = await checkAsks(orbitDir, { stays, goes }, { repoRoot });
  assert.deepEqual(errors, []);
  assert.deepEqual(staysByZone, countByZone(stays));
  assert.deepEqual(goesByZone, countByZone(goes));
  assert.equal(Object.values(goesByZone).reduce((sum, n) => sum + n, 0), goes.length);
  assert.equal(Object.values(staysByZone).reduce((sum, n) => sum + n, 0), stays.length);

  const parsedGoes = extractGoesKeysFromSource(readFileSync(join(orbitDir, "registry", "asks.ts"), "utf8"));
  assert.deepEqual(parsedGoes, goes.map(rowKey));
});

test("planting a new person-only, asks, or shown operation fails the check", async () => {
  const fx = makeFixture({
    "src/kernel/declare.ts": "export function operation(spec) { return { kind: 'operation', ...spec }; }\n",
    "src/contracts/demo.ts": `
import { operation } from "../kernel/declare.ts";
export const secret = operation({ id: "demo.secret", agent: "never" });
export const prompt = operation({ id: "demo.prompt", agent: "asks" });
export const planned = operation({ id: "demo.planned", agent: "may", shown: true });
`,
    "src/modules/demo/hidden.ts": `
import { operation as op } from "../../kernel/declare.ts";
function makeLocal() { return op({ id: "demo.local-never", agent: "never" }); }
export const ok = 1;
`,
  });
  try {
    const errors = await checkAsks(fx.dir, { stays: [], goes: [] }, { checkGit: false, cacheBust: "plant-ops" });
    assert.ok(errors.some(e => e.includes("unlisted gated operation: operation:demo.secret (gate=never")), errors.join("\n"));
    assert.ok(errors.some(e => e.includes("unlisted gated operation: operation:demo.prompt (gate=asks")), errors.join("\n"));
    assert.ok(errors.some(e => e.includes("unlisted gated operation: operation:demo.planned (gate=shown")), errors.join("\n"));
    assert.ok(errors.some(e => e.includes("unlisted gated operation: operation:demo.local-never (gate=never")), errors.join("\n"));
  } finally {
    fx.clean();
  }
});

test("a setting that asks stands on the list with its reason, and one on the list can't silently stop asking", async () => {
  const fx = makeFixture({
    "src/kernel/declare.ts": "export function setting(spec) { return { ...spec, kind: 'setting' }; }\n",
    "src/contracts/demo.ts": `
import { setting } from "../kernel/declare.ts";
export const calm = setting({ id: "demo.calm", agent: "may" });
export const sends = setting({ id: "demo.sends", agent: "asks" });
export const loosened = setting({ id: "demo.loosened", agent: "may" });
export const silent = { inside: [setting({ id: "demo.silent" })] };
export const apart = setting({ id: "demo.apart", agent: "asks" });
`,
    "src/contracts/broken.ts": 'throw new Error("no contract");\n',
    "scripts/settings/register.jsonl": '{"id":"demo.apart","agent":"may"}\n{"id":"demo.planned","agent":"asks"}\n',
  });
  const row = (id: string) => ({ kind: "setting", id, zone: "work", rule: "rights", why: "Demo." }) as const;
  try {
    const errors = await checkAsks(fx.dir, { stays: [row("demo.loosened"), row("demo.apart"), row("demo.gone")], goes: [] }, { checkGit: false, cacheBust: "settings" });
    assert.deepEqual(errors.sort(), [
      "an agent may now change setting:demo.loosened without asking (src/contracts/demo.ts), but it is listed",
      "cannot read the declarations of src/contracts/broken.ts: no contract",
      'setting:demo.apart says "asks" in src/contracts/demo.ts and "may" in scripts/settings/register.jsonl',
      "setting:demo.silent doesn't say whether an agent may change it (src/contracts/demo.ts)",
      "stale stays entry with nothing behind it: setting:demo.gone",
      "unlisted asking setting: setting:demo.planned (scripts/settings/register.jsonl)",
      "unlisted asking setting: setting:demo.sends (src/contracts/demo.ts)",
    ]);
  } finally {
    fx.clean();
  }
});

test("planting a new confirmation fails regardless of wording, import alias, component, alertdialog, or window.confirm", async () => {
  const fx = makeFixture({
    "src/ui/parts/confirm/confirm.ts": "export function confirm() {} export function Confirm() { return { role: 'alertdialog' }; }\n",
    "src/ui/index.ts": 'export { confirm, Confirm } from "./parts/confirm/confirm.ts";\n',
    "src/modules/demo/view.ts": `
import { confirm as askDifferently, Confirm as AskBox } from "../../ui/index.ts";
import * as ui from "../../ui/index.ts";
export function renamedCall() { return askDifferently({ title: ["完全无关的文案", "Totally unrelated copy"] }); }
export function componentCall(h) { return h(AskBox, {}); }
export function namespaceCall() { return ui.confirm({ title: ["x", "y"] }); }
export function customRole() { return { role: "alertdialog" }; }
export function nativeCall() { return window.confirm("ok?"); }
`,
    "src/platform/host/local.ts": `
export function helper() {
  function confirm() { return true; }
  return confirm();
}
`,
  });
  try {
    const errors = await checkAsks(fx.dir, { stays: [], goes: [] }, { checkGit: false, cacheBust: "plant-confirm" });
    assert.ok(errors.some(e => e.includes("unlisted confirmation: confirm:src/modules/demo/view.ts#renamedCall")), errors.join("\n"));
    assert.ok(errors.some(e => e.includes("unlisted confirmation: confirm:src/modules/demo/view.ts#componentCall")), errors.join("\n"));
    assert.ok(errors.some(e => e.includes("unlisted confirmation: confirm:src/modules/demo/view.ts#namespaceCall")), errors.join("\n"));
    assert.ok(errors.some(e => e.includes("unlisted confirmation: confirm:src/modules/demo/view.ts#customRole")), errors.join("\n"));
    assert.ok(errors.some(e => e.includes("unlisted confirmation: confirm:src/modules/demo/view.ts#nativeCall")), errors.join("\n"));
    assert.equal(errors.some(e => e.includes("src/platform/host/local.ts")), false, errors.join("\n"));
  } finally {
    fx.clean();
  }
});

test("stale rows, gate mismatches, invalid rules, and duplicate rows fail the check", async () => {
  const fx = makeFixture({
    "src/kernel/declare.ts": "export function operation(spec) { return { kind: 'operation', ...spec }; }\n",
    "src/contracts/demo.ts": `
import { operation } from "../kernel/declare.ts";
export const act = operation({ id: "demo.act", agent: "never" });
`,
  });
  try {
    const staleErrors = await checkAsks(
      fx.dir,
      {
        stays: [
          { kind: "operation", id: "demo.act", gate: "asks", zone: "work", rule: "bogus" as AskRule, why: "" },
          { kind: "operation", id: "demo.gone", gate: "never", zone: "work", rule: "final-acts", why: "Removed." },
        ],
        goes: [
          { kind: "operation", id: "demo.act", gate: "never", zone: "work", instead: "Dup." },
          { kind: "confirm", id: "src/modules/demo/gone.ts#ask", zone: "work", instead: "Removed." },
        ],
      },
      { checkGit: false, cacheBust: "stale-and-invalid" },
    );
    assert.ok(staleErrors.some(e => e.includes("stale stays entry with nothing behind it: operation:demo.gone")), staleErrors.join("\n"));
    assert.ok(staleErrors.some(e => e.includes("stale goes entry with nothing behind it: confirm:src/modules/demo/gone.ts#ask")), staleErrors.join("\n"));
    assert.ok(staleErrors.some(e => e.includes('gate mismatch for operation:demo.act: listed "asks", code declares "never"')), staleErrors.join("\n"));
    assert.ok(staleErrors.some(e => e.includes('unknown rule "bogus"')), staleErrors.join("\n"));
    assert.ok(staleErrors.some(e => e.includes("missing reason")), staleErrors.join("\n"));
    assert.ok(staleErrors.some(e => e.includes("duplicate entry: operation:demo.act")), staleErrors.join("\n"));
  } finally {
    fx.clean();
  }
});

test("goes may only shrink: adding or swapping a row fails while removing one passes", async () => {
  const fx = makeFixture({
    "src/kernel/declare.ts": "export function operation(spec) { return { kind: 'operation', ...spec }; }\n",
    "src/contracts/demo.ts": `
import { operation } from "../kernel/declare.ts";
export const oldOne = operation({ id: "demo.old-one", agent: "asks" });
export const newOne = operation({ id: "demo.new-one", agent: "asks" });
`,
  });
  try {
    const baseline = ["operation:demo.old-one", "operation:demo.removed"];

    const grew = await checkAsks(
      fx.dir,
      {
        stays: [],
        goes: [
          { kind: "operation", id: "demo.old-one", gate: "asks", zone: "work", instead: "Undo." },
          { kind: "operation", id: "demo.new-one", gate: "asks", zone: "work", instead: "Undo." },
        ],
      },
      { baselineGoes: baseline, cacheBust: "goes-grew" },
    );
    assert.ok(grew.some(e => e.includes("goes grew vs baseline: added operation:demo.new-one")), grew.join("\n"));

    writeFileSync(
      join(fx.dir, "src/contracts/demo.ts"),
      `import { operation } from "../kernel/declare.ts";\nexport const oldOne = operation({ id: "demo.old-one", agent: "asks" });\n`,
    );
    const shrunk = await checkAsks(
      fx.dir,
      {
        stays: [],
        goes: [
          { kind: "operation", id: "demo.old-one", gate: "asks", zone: "work", instead: "Undo." },
        ],
      },
      { baselineGoes: baseline, cacheBust: "goes-shrunk" },
    );
    assert.deepEqual(shrunk, []);
  } finally {
    fx.clean();
  }
});

test("git baseline ratchet rejects adding a row to goes relative to HEAD", async () => {
  const root = mkdtempSync(join(tmpdir(), "orbit-asks-git-"));
  const orbit = join(root, "Obsidian", "orbit");
  const put = (rel: string, body: string) => {
    const abs = join(orbit, rel);
    mkdirSync(resolve(abs, ".."), { recursive: true });
    writeFileSync(abs, body);
  };
  try {
    put("src/kernel/declare.ts", "export function operation(spec) { return { kind: 'operation', ...spec }; }\n");
    put("src/contracts/demo.ts", 'import { operation } from "../kernel/declare.ts";\nexport const oldOne = operation({ id: "demo.old-one", agent: "asks" });\n');
    put("registry/asks.ts", 'export const goes = [{ kind: "operation", id: "demo.old-one", gate: "asks", zone: "work", instead: "Undo." }] as const;\n');
    const git = (args: readonly string[]) => execFileSync("git", args, {
      cwd: root,
      stdio: "ignore",
      env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
    });
    git(["init", "-q"]);
    git(["add", "."]);
    git(["commit", "-q", "-m", "baseline"]);

    put("src/contracts/demo.ts", 'import { operation } from "../kernel/declare.ts";\nexport const oldOne = operation({ id: "demo.old-one", agent: "asks" });\nexport const added = operation({ id: "demo.added", agent: "asks" });\n');
    const errors = await checkAsks(
      orbit,
      {
        stays: [],
        goes: [
          { kind: "operation", id: "demo.old-one", gate: "asks", zone: "work", instead: "Undo." },
          { kind: "operation", id: "demo.added", gate: "asks", zone: "work", instead: "Undo." },
        ],
      },
      { repoRoot: root, cacheBust: "git-ratchet" },
    );
    assert.ok(errors.some(e => e.includes("goes grew vs HEAD: added operation:demo.added")), errors.join("\n"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
