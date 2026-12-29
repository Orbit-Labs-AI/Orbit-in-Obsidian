import { drivers, type DriverData } from "../../contracts/agent.ts";
import { limits } from "../../contracts/tool.ts";
import type { AnyOperation, Context, Contract, Eye, Language, ModuleState, Type, When } from "../../kernel/index.ts";
import { foldText } from "../../shared/match/fold.ts";

export interface Entry {
  readonly module: Contract;
  readonly operation: AnyOperation;
  readonly oldNames: readonly string[];
}

export type Permission = {
  readonly status: "alone" | "asks" | "no";
  readonly reason?: string;
};

export function oldNamesOf(operation: AnyOperation): readonly string[] {
  const out: string[] = [];
  for (const raw of operation.replaces ?? []) {
    const slash = raw.lastIndexOf("/");
    const tail = slash >= 0 ? raw.slice(slash + 1) : raw;
    if (tail && !out.includes(tail)) out.push(tail);
  }
  return out;
}

type OperationNameHit =
  | { readonly kind: "found"; readonly operation: AnyOperation }
  | { readonly kind: "ambiguous" }
  | { readonly kind: "unknown" };

function putAlias(map: Map<string, AnyOperation | null>, key: string, operation: AnyOperation): void {
  if (!map.has(key)) map.set(key, operation);
  else if (map.get(key) !== operation) map.set(key, null);
}

export class OperationNames {
  readonly #ids = new Map<string, AnyOperation>();
  readonly #foldedIds = new Map<string, AnyOperation>();
  readonly #aliases = new Map<string, AnyOperation | null>();
  readonly #foldedAliases = new Map<string, AnyOperation | null>();

  constructor(operations: Iterable<AnyOperation>) {
    for (const operation of operations) {
      this.#ids.set(operation.id, operation);
      this.#foldedIds.set(operation.id.toLowerCase(), operation);
      for (const raw of operation.replaces ?? []) {
        if (typeof raw !== "string") continue;
        const full = raw.trim();
        if (full && (!full.includes("/") || full.includes("/operation/"))) {
          putAlias(this.#aliases, full, operation);
          putAlias(this.#foldedAliases, full.toLowerCase(), operation);
        }
      }
      for (const name of oldNamesOf(operation)) {
        putAlias(this.#aliases, name, operation);
        putAlias(this.#foldedAliases, name.toLowerCase(), operation);
      }
    }
  }

  find(query: string): OperationNameHit {
    const key = query.trim();
    if (!key) return { kind: "unknown" };
    const byId = this.#ids.get(key);
    if (byId) return { kind: "found", operation: byId };
    const byAlias = this.#aliases.get(key);
    if (byAlias === null) return { kind: "ambiguous" };
    if (byAlias) return { kind: "found", operation: byAlias };
    const folded = key.toLowerCase();
    const byFoldedId = this.#foldedIds.get(folded);
    if (byFoldedId) return { kind: "found", operation: byFoldedId };
    const byFoldedAlias = this.#foldedAliases.get(folded);
    if (byFoldedAlias === null) return { kind: "ambiguous" };
    if (byFoldedAlias) return { kind: "found", operation: byFoldedAlias };
    return { kind: "unknown" };
  }
}

function whenMatches(when: When | undefined, workspace: "solo" | "team", device: "computer" | "phone", role: When["role"]): boolean {
  if (!when) return true;
  if (when.workspace && when.workspace !== workspace) return false;
  if (when.device && when.device !== device) return false;
  if (when.role && when.role !== role) return false;
  return true;
}

export class Catalogue {
  readonly #context: Context;
  #modules: readonly ModuleState[] = [];
  #sends = new Set<string>();

  constructor(context: Context) {
    this.#context = context;
    context.defer(context.modules(parts => { this.#modules = parts; }));
    context.defer(context.items(drivers, items => {
      const next = new Set<string>();
      for (const item of items) {
        const data = item.data as DriverData | undefined;
        if (data?.sends?.id) next.add(data.sends.id);
      }
      this.#sends = next;
    }));
  }

  get deviceKind(): "computer" | "phone" {
    return this.#context.device === "phone" ? "phone" : "computer";
  }

  activeModules(): readonly Contract[] {
    const workspace = this.#context.workspace.kind;
    const role = this.#context.role();
    return this.#modules
      .filter(({ of, state }) => state !== "off" && state !== "failed" && this.#context.isOn(of) && whenMatches(of.when, workspace, this.deviceKind, role))
      .map(({ of }) => of)
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  isModuleOn(id: string): boolean {
    return this.activeModules().some(m => m.id === id);
  }

  moduleNote(id: string, language: Language): string | undefined {
    const note = this.activeModules().find(m => m.id === id)?.skill;
    return typeof note === "string" ? note : note?.[language];
  }

  isCallable(operation: AnyOperation): boolean {
    if (operation.agent === "never" || ("silent" in operation && operation.silent) || this.#sends.has(operation.id)) return false;
    return whenMatches(operation.when, this.#context.workspace.kind, this.deviceKind, this.#context.role());
  }

  callableEntries(): readonly Entry[] {
    const entries: Entry[] = [];
    for (const mod of this.activeModules()) {
      for (const op of Object.values(mod.operations ?? {})) {
        if (!this.isCallable(op)) continue;
        entries.push({ module: mod, operation: op, oldNames: oldNamesOf(op) });
      }
    }
    return entries.sort((a, b) => a.operation.id.localeCompare(b.operation.id));
  }

  findOperationByName(query: string): { readonly entry: Entry; readonly hidden: false } | { readonly operation: AnyOperation; readonly hidden: "person-only" } | null {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return null;
    for (const entry of this.callableEntries()) {
      if (entry.operation.id.toLowerCase() === normalized) return { entry, hidden: false };
      if (entry.oldNames.some(old => old.toLowerCase() === normalized)) return { entry, hidden: false };
    }
    for (const mod of this.activeModules()) {
      for (const op of Object.values(mod.operations ?? {})) {
        if (("silent" in op && op.silent) || this.#sends.has(op.id)) continue;
        if (!whenMatches(op.when, this.#context.workspace.kind, this.deviceKind, this.#context.role())) continue;
        const hit = op.id.toLowerCase() === normalized || oldNamesOf(op).some(old => old.toLowerCase() === normalized);
        if (hit && op.agent === "never") return { operation: op, hidden: "person-only" };
      }
    }
    return null;
  }

  findModule(query: string): Contract | null {
    const normalized = foldText(query).trim();
    if (!normalized) return null;
    for (const mod of this.activeModules()) {
      if (foldText(mod.id) === normalized) return mod;
      if (mod.name && (foldText(mod.name.en) === normalized || foldText(mod.name.zh) === normalized)) return mod;
    }
    return null;
  }

  search(query: string, limit = 5): readonly Entry[] {
    const folded = foldText(query).trim();
    if (!folded) return [];
    const tokens = folded.split(/\s+/).filter(Boolean);
    const scored: { readonly entry: Entry; readonly score: number }[] = [];
    for (const entry of this.callableEntries()) {
      const { operation: op, module: mod, oldNames } = entry;
      const idText = foldText(op.id);
      const oldText = oldNames.map(foldText);
      const nameText = foldText(`${op.name.en} ${op.name.zh}`);
      const whatText = foldText(`${op.what.en} ${op.what.zh}`);
      const modText = foldText(`${mod.id} ${mod.name?.en ?? ""} ${mod.name?.zh ?? ""}`);
      let score = 0;
      if (idText === folded || oldText.includes(folded)) score += 100;
      else if (idText.includes(folded) || oldText.some(o => o.includes(folded))) score += 45;
      if (nameText.includes(folded)) score += 35;
      if (whatText.includes(folded)) score += 20;
      for (const tok of tokens) {
        if (idText.includes(tok)) score += 16;
        if (oldText.some(o => o.includes(tok))) score += 14;
        if (nameText.includes(tok)) score += 12;
        if (whatText.includes(tok)) score += 6;
        if (modText.includes(tok)) score += 4;
      }
      if (score > 0) scored.push({ entry, score });
    }
    scored.sort((a, b) => b.score - a.score || a.entry.operation.id.localeCompare(b.entry.operation.id));
    return scored.slice(0, limit).map(s => s.entry);
  }

  permissionOf(operation: AnyOperation, eye: Eye, language: Language): Permission {
    const verdict = eye.may(operation);
    if (!verdict.yes) return { status: "no", reason: verdict.says[language] };
    if (operation.agent === "asks") return { status: "asks" };
    return { status: "alone" };
  }
}

export function permissionTag(permission: Permission, language: Language): string {
  if (permission.status === "alone") return language === "zh" ? "可直接调用" : "alone";
  if (permission.status === "asks") return language === "zh" ? "需本人同意" : "after a yes";
  return language === "zh"
    ? (permission.reason ? `不可调用：${permission.reason}` : "不可调用")
    : (permission.reason ? `not allowed: ${permission.reason}` : "not allowed");
}

function summarizeType(type: Type<unknown>, depth = 0): string {
  if (type.options) {
    const opts = Object.keys(type.options);
    return opts.length <= 6 ? opts.map(o => JSON.stringify(o)).join(" | ") : `enum(${opts.length})`;
  }
  if (type.prefix) return `${type.prefix}:<id>`;
  if (type.either) {
    if (depth >= 2) return "union";
    return type.either.map(branch => summarizeType(branch, depth + 1)).slice(0, 3).join(" | ");
  }
  if (type.fields) {
    if (depth >= 1) return "object";
    const names = Object.keys(type.fields).slice(0, 6);
    return `{${names.join(", ")}${Object.keys(type.fields).length > 6 ? ", …" : ""}}`;
  }
  if (type.of) return `${summarizeType(type.of, depth + 1)}[]`;
  const kind = type.json["type"];
  if (Array.isArray(kind)) return kind.join(" | ");
  if (typeof kind === "string") return kind;
  if (Array.isArray(type.json["enum"])) {
    const vals = type.json["enum"] as readonly unknown[];
    return vals.length <= 6 ? vals.map(v => JSON.stringify(v)).join(" | ") : `enum(${vals.length})`;
  }
  return "value";
}

export function formatFields(input: Type<unknown>, language: Language): readonly string[] {
  if (input.fields) {
    const lines: string[] = [];
    for (const [name, field] of Object.entries(input.fields)) {
      const opt = field.optional || field.maybe ? "?" : "";
      const desc = field.says?.[language] ? ` — ${field.says[language]}` : "";
      lines.push(`- ${name}${opt}: ${summarizeType(field)}${desc}`);
    }
    return lines;
  }
  if (input.either) {
    const lines: string[] = [];
    input.either.forEach((branch, index) => {
      const label = language === "zh" ? `形式 ${index + 1}` : `Form ${index + 1}`;
      lines.push(`${label}:`);
      for (const line of formatFields(branch, language)) lines.push(`  ${line}`);
    });
    return lines;
  }
  return [`- ${summarizeType(input)}`];
}

export function formatOperationShort(operation: AnyOperation, permission: Permission, language: Language): string {
  const fields = operation.input.fields
    ? Object.entries(operation.input.fields).map(([name, t]) => `${name}${t.optional || t.maybe ? "?" : ""}`).join(", ")
    : summarizeType(operation.input);
  return `- ${operation.id}(${fields}) [${permissionTag(permission, language)}] — ${operation.name[language]}`;
}

export function formatOperationDetail(operation: AnyOperation, permission: Permission, language: Language): string {
  const lines: string[] = [];
  lines.push(`${operation.id} — ${operation.name[language]} [${permissionTag(permission, language)}]`);
  lines.push(operation.what[language]);
  const oldNames = oldNamesOf(operation);
  if (oldNames.length) {
    lines.push(language === "zh" ? `原名：${oldNames.join("、")}` : `Replaces: ${oldNames.join(", ")}`);
  }
  const fields = formatFields(operation.input, language);
  if (fields.length) {
    lines.push(language === "zh" ? "输入字段：" : "Fields:");
    lines.push(...fields);
  }
  const refuses = Object.entries(operation.refuses ?? {});
  if (refuses.length) {
    lines.push(language === "zh" ? "可能拒绝：" : "Refuses:");
    for (const [code, words] of refuses) lines.push(`- ${code}: ${words[language]}`);
  }
  if (operation.example) {
    const exampleText = JSON.stringify(operation.example.input);
    lines.push(language === "zh" ? `示例：${exampleText}` : `Example: ${exampleText}`);
  }
  lines.push(language === "zh"
    ? "说明：上述权限基于当前运行概览，具体到单篇笔记或记录的规则会在实际调用时再次判断。"
    : "Note: permission shown above is general to this run; per-note and per-record rules are checked again at the call.");
  return lines.join("\n");
}

export function paginate(fullText: string, part = 1, maxChars: number = limits.help): { readonly text: string; readonly parts: number } {
  const normalized = fullText.trim();
  if (normalized.length <= maxChars) return { text: normalized, parts: 1 };
  const chunks: string[] = [];
  const lines = normalized.split("\n");
  let current = "";
  const flush = () => {
    if (current) { chunks.push(current); current = ""; }
  };
  for (const rawLine of lines) {
    if (rawLine.length > maxChars) {
      flush();
      for (let i = 0; i < rawLine.length; i += maxChars) chunks.push(rawLine.slice(i, i + maxChars));
      continue;
    }
    const candidate = current ? `${current}\n${rawLine}` : rawLine;
    if (candidate.length > maxChars) {
      flush();
      current = rawLine;
    } else {
      current = candidate;
    }
  }
  flush();
  const total = Math.max(1, Math.min(limits.parts, chunks.length));
  const index = Math.min(Math.max(1, part), total) - 1;
  return { text: chunks[index] ?? "", parts: total };
}
