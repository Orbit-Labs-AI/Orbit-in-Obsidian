import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parseCsv, writeSentence, type RegisterSetting } from "../check-settings.ts";
import { findExportedContracts } from "../registry/repo.ts";
import type { Feature, ModuleEntry, Old, Platform, PlatformKey, WordEntry } from "../registry/types.ts";
import { boldSites, codeOf, inlineCode, markdown, normalizeNewlines, pairOf, pairSites } from "./pairs.ts";
import type { DocFault, PagesBook } from "./types.ts";

const rootDir = resolve(import.meta.dirname, "../../../..");

type Lang = "en" | "zh";
type Words = { readonly en: string; readonly zh: string };

type WhenSpec = {
  readonly workspace?: "solo" | "team";
  readonly device?: "computer" | "phone";
  readonly carrier?: "git" | "obsidian-sync";
  readonly role?: "maintainer";
  readonly module?: { readonly id: string };
  readonly alone?: { readonly id: string };
};

type SchemaJson = Readonly<Record<string, unknown>>;

type TypeLike = {
  readonly json?: SchemaJson;
  readonly says?: Words;
  readonly optional?: boolean;
  readonly maybe?: boolean;
  readonly fields?: Readonly<Record<string, TypeLike>>;
  readonly options?: Readonly<Record<string, Words>>;
  readonly either?: readonly TypeLike[];
  readonly keys?: readonly string[];
  readonly of?: TypeLike;
  readonly kind?: "flag" | "whole" | "text" | "one" | "list" | "folder-templates";
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly unit?: Words;
};

type OperationLike = {
  readonly kind?: "operation";
  readonly id: string;
  readonly feature: string;
  readonly does: "read" | "write" | "reach";
  readonly agent: "may" | "asks" | "never";
  readonly catalogue?: "internal";
  readonly silent?: true;
  readonly shown?: true;
  readonly inNotes?: true;
  readonly resumes?: true;
  readonly name: Words;
  readonly what: Words;
  readonly input?: TypeLike;
  readonly output?: TypeLike;
  readonly when?: WhenSpec;
  readonly uses?: readonly { readonly id: string; readonly missing?: Words }[];
  readonly with?: readonly { readonly id: string }[];
  readonly refuses?: Readonly<Record<string, Words>>;
  readonly replaces?: readonly (string | { readonly key: string })[];
  readonly example?: { readonly input: unknown; readonly output?: unknown };
};

type SettingLike = {
  readonly kind?: "setting";
  readonly id: string;
  readonly feature?: string;
  readonly name?: Words;
  readonly words?: Words | readonly Words[];
  readonly what?: Words;
  readonly type?: TypeLike;
  readonly normal?: unknown;
  readonly for?: "team" | "person" | "device";
  readonly level?: "main" | "advanced";
  readonly says?: Readonly<Record<string, Words | undefined>>;
  readonly when?: WhenSpec;
  readonly optionWhen?: Readonly<Record<string, WhenSpec>>;
  readonly restarts?: boolean;
  readonly replaces?: readonly (string | { readonly key: string })[];
};

type GiveLike = {
  readonly kind?: string;
  readonly id: string;
  readonly feature?: string;
  readonly name?: Words;
  readonly when?: WhenSpec;
  readonly replaces?: readonly (string | { readonly key: string })[];
  readonly data?: {
    readonly kind?: string;
    readonly invokes?: OperationLike;
    readonly hotkey?: string;
    readonly needs?: "note";
    readonly name?: Words;
    readonly when?: WhenSpec;
    readonly replaces?: readonly (string | { readonly key: string })[];
  };
};

type RuntimeContract = {
  readonly id: string;
  readonly name?: Words;
  readonly words?: Words;
  readonly what?: Words;
  readonly fixed?: true;
  readonly when?: WhenSpec;
  readonly needs?: readonly { readonly id: string }[];
  readonly collections?: readonly { readonly id: string; readonly feature?: string; readonly replaces?: readonly (string | { readonly key: string })[] }[];
  readonly operations?: Readonly<Record<string, OperationLike>>;
  readonly events?: readonly { readonly id: string; readonly replaces?: readonly (string | { readonly key: string })[] }[];
  readonly signals?: readonly { readonly id: string; readonly replaces?: readonly (string | { readonly key: string })[] }[];
  readonly properties?: readonly { readonly id: string; readonly replaces?: readonly (string | { readonly key: string })[] }[];
  readonly settings?: readonly SettingLike[] | Readonly<Record<string, SettingLike>>;
  readonly gives?: readonly GiveLike[];
  readonly skill?: string | Words;
  readonly platforms?: Readonly<Record<string, Partial<Record<PlatformKey, Words>>>>;
};

type LoadedContract = {
  readonly file: string;
  readonly contract: RuntimeContract;
  readonly retired: readonly { readonly key: string; readonly why: string }[];
  readonly plannedIds: readonly string[];
};

type CommandRegisterRow = {
  readonly id?: string;
  readonly old?: string;
  readonly name?: Words;
  readonly when?: string;
  readonly replaces?: readonly string[];
  readonly fate?: string;
  readonly says?: Words;
};

type NormalizedCommand = {
  readonly id: string;
  readonly module: string;
  readonly name: Words;
  readonly feature?: string;
  readonly hotkey?: string;
  readonly invokes?: string;
  readonly when?: WhenSpec;
  readonly needs?: "note";
  readonly replaces: readonly string[];
};

type NormalizedSetting = {
  readonly id: string;
  readonly module: string;
  readonly feature?: string;
  readonly name: Words;
  readonly what?: Words;
  readonly typeKind: "flag" | "whole" | "number" | "text" | "one" | "list" | "folder-templates" | "unknown";
  readonly nullable: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly maxLength?: number;
  readonly maxItems?: number;
  readonly unit?: Words;
  readonly options?: Readonly<Record<string, Words>>;
  readonly itemType?: string;
  readonly normal: unknown;
  readonly forScope?: "team" | "person" | "device";
  readonly level?: "main" | "advanced";
  readonly says?: Readonly<Record<string, Words>>;
  readonly when?: WhenSpec;
  readonly restarts: boolean;
  readonly replaces: readonly string[];
};

type RenamedRow = {
  readonly oldKey: string;
  readonly kind: string;
  readonly targetId: string | null;
  readonly targetModule: string | null;
  readonly note?: Words;
};

type PlatformExceptionRow = {
  readonly featureId: string;
  readonly featureName: Words;
  readonly module: string;
  readonly platformKeys: readonly Platform[];
  readonly support: "another-way" | "no";
  readonly sentenceEn: string | null;
  readonly sentenceZh: string | null;
};

export type ReferenceMissing = {
  readonly platformsUnsaidByModule: ReadonlyMap<string, readonly string[]>;
  readonly platformSentencesMissingZh: readonly string[];
  readonly plainFeaturesWithoutDeclaration: readonly string[];
  readonly operationFieldsWithoutSays: readonly string[];
  readonly operationsWithoutExample: readonly string[];
  readonly settingsWithoutSays: readonly string[];
  readonly kernelRefusalsWithoutBilingualText: readonly string[];
  readonly modulesWithoutContract: readonly string[];
};

export type ReferenceResult = {
  readonly files: ReadonlyMap<string, string>;
  readonly missing: ReferenceMissing;
  readonly summary: {
    readonly files: number;
    readonly modules: number;
    readonly operations: number;
    readonly commands: number;
    readonly settings: number;
    readonly words: number;
    readonly refusals: number;
    readonly renamed: number;
    readonly platformsUnsaid: number;
  };
};

type LoadedData = {
  readonly rootDir: string;
  readonly modules: readonly ModuleEntry[];
  readonly moduleMap: ReadonlyMap<string, ModuleEntry>;
  readonly words: readonly WordEntry[];
  readonly contracts: ReadonlyMap<string, LoadedContract>;
  readonly allLoadedContracts: readonly LoadedContract[];
  readonly featuresByModule: ReadonlyMap<string, readonly Feature[]>;
  readonly featureById: ReadonlyMap<string, Feature & { readonly module: string }>;
  readonly plainFeatures: ReadonlySet<string>;
  readonly operationsByModule: ReadonlyMap<string, readonly OperationLike[]>;
  readonly commandsByModule: ReadonlyMap<string, readonly NormalizedCommand[]>;
  readonly settingsByModule: ReadonlyMap<string, readonly NormalizedSetting[]>;
  readonly allOperations: ReadonlyMap<string, { readonly module: string; readonly op: OperationLike }>;
  readonly allCommands: ReadonlyMap<string, NormalizedCommand>;
  readonly allSettings: ReadonlyMap<string, NormalizedSetting>;
  readonly allEvents: ReadonlySet<string>;
  readonly allCollections: ReadonlySet<string>;
  readonly kernelRefusals: ReadonlyMap<string, Words | null>;
  readonly renamedDeclarations: readonly RenamedRow[];
  readonly oldFeatureMappings: readonly Old[];
  readonly droppedSettings: readonly Record<string, string>[];
  readonly pageModules: ReadonlySet<string>;
};

const FILE_EXTENSIONS = new Set([
  "md", "zh", "en", "ts", "mts", "cts", "js", "mjs", "cjs", "json", "jsonl",
  "css", "svg", "html", "pdf", "docx", "ics", "csv", "txt", "yaml", "yml",
  "png", "jpg", "jpeg", "webp", "zip", "sh", "ps1", "cmd", "command", "base", "canvas",
]);

const DOTTED_ID = /(?<![\w./:-])([a-z][a-z-]*\.[a-z][a-z0-9-]*)(?![\w(\/-])/g;
const CLI_ORBIT_OP = /\bobsidian\s+orbit:([a-z][a-z-]*\.[a-z][a-z0-9-]*)/g;

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function readJsonLines<T>(absPath: string): T[] {
  if (!existsSync(absPath)) return [];
  const raw = readFileSync(absPath, "utf8");
  const out: T[] = [];
  for (const [index, line] of raw.split(/\r?\n/).entries()) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed) as T);
    } catch (error) {
      throw new Error(`${absPath}:${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return out;
}

async function loadModuleFresh<T>(absPath: string): Promise<T> {
  const st = statSync(absPath);
  const url = `${pathToFileURL(absPath).href}?m=${Math.trunc(st.mtimeMs)}-${st.size}`;
  return await import(url) as T;
}

function replacesKeys(raw: readonly (string | { readonly key: string })[] | undefined): string[] {
  if (!raw?.length) return [];
  return raw.map(entry => typeof entry === "string" ? entry : entry.key).filter(Boolean);
}

function escCell(value: string): string {
  return value.replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim().replaceAll("|", "\\|").replace(/\]\(/g, "]\\(");
}

function numbersOf(text: string): string {
  return (text.replace(/\]\([^)]*\)/g, "]").match(/\d+(?:[.,:]\d+)*/g) ?? [])
    .map(n => n.replaceAll(",", ""))
    .sort()
    .join(" ");
}

function pairProse(en: string, zh: string): Words {
  let cleanEn = escCell(en);
  let cleanZh = escCell(zh).replace(/(\p{Script=Han})?智能体(\p{Script=Han})?/gu, (_, before, after) =>
    `${before ? before + " " : ""}Agent${after ? " " + after : ""}`,
  );
  const version = /\bv([1-9])\b/.exec(cleanEn)?.[1];
  if (version) cleanZh = cleanZh.replace(`第${"一二三四五六七八九"[Number(version) - 1]}版`, `第 ${version} 版`);
  const legacyBuild = /\b(?:legacy|from) (dev\.\d+)\b/.exec(cleanEn)?.[1];
  if (legacyBuild && !numbersOf(cleanZh) && numbersOf(cleanEn) === numbersOf(legacyBuild)) {
    cleanZh = cleanZh.replace(/旧版(?:团队版)?/, label => `${label}（${legacyBuild}）`);
  }
  const enCodes = JSON.stringify(codeOf(cleanEn).sort());
  const zhCodes = JSON.stringify(codeOf(cleanZh).sort());
  if (enCodes !== zhCodes) {
    cleanEn = cleanEn.replace(inlineCode, (_, _ticks: string, body: string) => body);
    cleanZh = cleanZh.replace(inlineCode, (_, _ticks: string, body: string) => body);
  }
  return { en: cleanEn, zh: cleanZh };
}

function cleanSentence(text: string): string {
  return text.replace(/\{([^{}]+)\}/g, "$1").trim();
}

function walkTsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsFiles(full));
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts") && !entry.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

const kernelMeanings = new Map<string, Words>([
  ["ask-first", { en: "Confirm the proposed action in Orbit before it runs.", zh: "请先在 Orbit 中确认要执行的操作。" }],
  ["cancelled", { en: "The request was cancelled before it started or while it was running.", zh: "请求在开始前或执行中被取消。" }],
  ["changed", { en: "The record or the selected version has changed since you reviewed it.", zh: "记录或所选版本在你查看后发生了变化。" }],
  ["deleted", { en: "The record has been deleted.", zh: "这条记录已删除。" }],
  ["erased", { en: "This record was erased for good and cannot be restored.", zh: "这条记录已彻底抹除，无法恢复。" }],
  ["mixed-scope", { en: "Only private records can be erased together in this operation.", zh: "批量彻底抹除时只能选择私密记录。" }],
  ["not-saved", { en: "Orbit could not save the change.", zh: "Orbit 未能保存这次修改。" }],
  ["on-its-way", { en: "The record or part of its content has not reached this device yet.", zh: "这条记录或其中的部分内容尚未同步到这台设备。" }],
  ["person", { en: "Only you can perform this action in Orbit, not an agent.", zh: "此操作只能由本人在 Orbit 中执行，不能由 Agent 代办。" }],
  ["read-only", { en: "The store is read-only, so Orbit cannot write the change.", zh: "存储处于只读状态，Orbit 无法写入这次修改。" }],
  ["reused", { en: "Another request already used this key.", zh: "另一个请求已使用此键。" }],
  ["stale", { en: "The action no longer matches the current state. Check the latest version and try again.", zh: "操作依据的状态已过期。请核对最新版本后重试。" }],
  ["stopped", { en: "The operation stopped before it finished.", zh: "操作尚未完成就已停止。" }],
  ["too-long", { en: "The operation exceeded its time limit.", zh: "操作超时。" }],
  ["unknown", { en: "Orbit cannot find the requested operation, view, part or collection.", zh: "Orbit 找不到请求的操作、视图、组件或集合。" }],
  ["unseen", { en: "Review the record or the conflicting versions before deciding.", zh: "请先查看记录或有冲突的版本，再做决定。" }],
]);

function loadKernelRefusals(orbitDir: string): Map<string, Words | null> {
  const out = new Map<string, Words | null>();
  const schemaPath = join(orbitDir, "src/kernel/store/schema.ts");
  if (existsSync(schemaPath)) {
    const raw = readFileSync(schemaPath, "utf8");
    const m = /export type Reason =([\s\S]*?);/.exec(raw);
    if (m) {
      for (const code of m[1]!.matchAll(/"([a-z0-9-]+)"/g)) {
        out.set(code[1]!, null);
      }
    }
  }
  const kernelDir = join(orbitDir, "src/kernel");
  const bilingualRefusal = /new Refusal\(\s*"([a-z0-9-]+)"\s*,\s*\{([\s\S]*?)\}/g;
  const anyRefusal = /new Refusal\(\s*"([a-z0-9-]+)"/g;
  for (const file of walkTsFiles(kernelDir)) {
    const raw = readFileSync(file, "utf8");
    for (const m of raw.matchAll(anyRefusal)) {
      if (!out.has(m[1]!)) out.set(m[1]!, null);
    }
    for (const m of raw.matchAll(bilingualRefusal)) {
      const code = m[1]!;
      const body = m[2]!;
      const enMatch = /\ben\s*:\s*"([^"\r\n]+)"/.exec(body);
      const zhMatch = /\bzh\s*:\s*"([^"\r\n]+)"/.exec(body);
      if (enMatch && zhMatch && !out.get(code)) {
        out.set(code, { en: enMatch[1]!, zh: zhMatch[1]! });
      }
    }
  }
  for (const [code, words] of kernelMeanings) {
    if (out.get(code) === null) out.set(code, words);
  }
  return new Map([...out.entries()].sort((a, b) => cmp(a[0], b[0])));
}

function extractRetired(exported: Record<string, unknown>): { key: string; why: string }[] {
  const raw = exported["retired"];
  if (!Array.isArray(raw)) return [];
  const out: { key: string; why: string }[] = [];
  for (const item of raw) {
    if (item && typeof item === "object" && typeof (item as { key?: unknown }).key === "string") {
      const rec = item as { key: string; why?: unknown };
      out.push({ key: rec.key, why: typeof rec.why === "string" ? rec.why : "" });
    }
  }
  return out;
}

/** Operations, settings and commands declared in a contract's `toBuild` pieces while the module lands step by step. */
function extractPlannedIds(exported: Record<string, unknown>, ownerId: string): string[] {
  const raw = exported["toBuild"];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const ids = new Set<string>();
  for (const piece of Object.values(raw as Record<string, unknown>)) {
    if (!piece || typeof piece !== "object") continue;
    const p = piece as Partial<RuntimeContract>;
    for (const op of Object.values(p.operations ?? {})) {
      if (op?.id) ids.add(op.id);
    }
    const sets: SettingLike[] = Array.isArray(p.settings)
      ? [...p.settings]
      : Object.entries(p.settings ?? {}).map(([k, v]) => ({ ...v, id: v.id ?? `${ownerId}.${k}` }));
    for (const s of sets) {
      if (s?.id) ids.add(s.id);
    }
    for (const g of p.gives ?? []) {
      const kind = g.kind ?? g.data?.kind;
      if ((kind === "command" || g.data?.kind === "command") && g.id) {
        ids.add(g.id);
      }
    }
    for (const col of p.collections ?? []) if (col?.id) ids.add(col.id);
    for (const ev of p.events ?? []) if (ev?.id) ids.add(ev.id);
  }
  return [...ids].sort(cmp);
}

function inferSettingType(
  rawType: TypeLike | undefined,
  regType: RegisterSetting["type"] | undefined,
): Pick<NormalizedSetting, "typeKind" | "nullable" | "min" | "max" | "step" | "maxLength" | "maxItems" | "unit" | "options" | "itemType"> {
  if (rawType?.kind) {
    return {
      typeKind: rawType.kind,
      nullable: false,
      ...(rawType.min !== undefined ? { min: rawType.min } : {}),
      ...(rawType.max !== undefined ? { max: rawType.max } : {}),
      ...(rawType.step !== undefined ? { step: rawType.step } : {}),
      ...(rawType.unit ? { unit: rawType.unit } : {}),
      ...(rawType.options ? { options: rawType.options } : {}),
    };
  }
  const json = rawType?.json;
  if (json) {
    let base: SchemaJson = json;
    let nullable = false;
    if (Array.isArray(json["anyOf"])) {
      const variants = json["anyOf"] as SchemaJson[];
      const nonNull = variants.filter(v => v["type"] !== "null");
      if (nonNull.length === 1 && variants.length === 2) {
        base = nonNull[0]!;
        nullable = true;
      }
    }
    const t = base["type"];
    if (t === "boolean") return { typeKind: "flag", nullable };
    if (t === "integer" || t === "number") {
      return {
        typeKind: t === "integer" ? "whole" : "number",
        nullable,
        ...(typeof base["minimum"] === "number" ? { min: base["minimum"] } : {}),
        ...(typeof base["maximum"] === "number" ? { max: base["maximum"] } : {}),
        ...(regType?.step !== undefined ? { step: regType.step } : {}),
        ...(regType?.unit ? { unit: regType.unit } : {}),
      };
    }
    if (t === "string") {
      if (Array.isArray(base["enum"]) || rawType?.options) {
        return {
          typeKind: "one",
          nullable,
          ...(rawType?.options ? { options: rawType.options } : regType?.options ? { options: regType.options } : {}),
        };
      }
      return {
        typeKind: "text",
        nullable,
        ...(typeof base["maxLength"] === "number" ? { maxLength: base["maxLength"] } : {}),
      };
    }
    if (t === "array") {
      const items = base["items"] as SchemaJson | undefined;
      return {
        typeKind: "list",
        nullable,
        ...(typeof base["maxItems"] === "number" ? { maxItems: base["maxItems"] } : {}),
        ...(typeof items?.["type"] === "string" ? { itemType: items["type"] } : {}),
      };
    }
  }
  if (regType) {
    return {
      typeKind: regType.kind,
      nullable: false,
      ...(regType.min !== undefined ? { min: regType.min } : {}),
      ...(regType.max !== undefined ? { max: regType.max } : {}),
      ...(regType.step !== undefined ? { step: regType.step } : {}),
      ...(regType.kind === "text" && regType.max !== undefined ? { maxLength: regType.max } : {}),
      ...(regType.kind === "list" && regType.max !== undefined ? { maxItems: regType.max } : {}),
      ...(regType.unit ? { unit: regType.unit } : {}),
      ...(regType.options ? { options: regType.options } : {}),
      ...(regType.of ? { itemType: regType.of.kind } : {}),
    };
  }
  return { typeKind: "unknown", nullable: false };
}

function normalizeSetting(
  fromContract: SettingLike | undefined,
  fromRegister: RegisterSetting | undefined,
): NormalizedSetting | null {
  const id = fromContract?.id ?? fromRegister?.id;
  if (!id) return null;
  const module = id.split(".")[0]!;
  const rawWords = fromContract?.words;
  const wordName = rawWords && !Array.isArray(rawWords) ? (rawWords as Words) : undefined;
  const name: Words | undefined = fromContract?.name ?? wordName ?? fromRegister?.name;
  if (!name?.en || !name?.zh) return null;
  const what = fromContract?.what ?? fromRegister?.what;
  const typeInfo = inferSettingType(fromContract?.type, fromRegister?.type);
  const rawSays = fromContract?.says ?? fromRegister?.says;
  const says: Record<string, Words> = {};
  if (rawSays) {
    for (const [k, v] of Object.entries(rawSays)) {
      if (v?.en && v?.zh) says[k] = { en: v.en, zh: v.zh };
    }
  }
  const contractReplaces = replacesKeys(fromContract?.replaces);
  const regReplaces = (fromRegister?.replaces ?? []).flatMap(r => {
    const eds = r.edition === "both" ? ["team", "personal"] : [r.edition];
    return eds.map(ed => `${ed}/${r.plugin}/setting/${r.key}`);
  });
  const replaces = [...new Set([...contractReplaces, ...regReplaces])].sort(cmp);

  return {
    id,
    module,
    ...(fromContract?.feature ? { feature: fromContract.feature } : fromRegister?.feature ? { feature: fromRegister.feature } : {}),
    name,
    ...(what?.en && what?.zh ? { what } : {}),
    ...typeInfo,
    normal: fromContract !== undefined && "normal" in fromContract ? fromContract.normal : fromRegister?.normal,
    ...(fromContract?.for ? { forScope: fromContract.for } : fromRegister?.for ? { forScope: fromRegister.for } : {}),
    ...(fromContract?.level ? { level: fromContract.level } : fromRegister?.level ? { level: fromRegister.level } : {}),
    ...(Object.keys(says).length ? { says } : {}),
    ...(fromContract?.when ? { when: fromContract.when } : fromRegister?.when ? { when: fromRegister.when as WhenSpec } : {}),
    restarts: Boolean(fromContract?.restarts ?? fromRegister?.restarts),
    replaces,
  };
}

function formatWhen(when: WhenSpec | undefined, lang: Lang): string {
  if (!when) return "—";
  const parts: string[] = [];
  if (when.workspace === "team") parts.push(lang === "en" ? "Team space" : "团队空间");
  else if (when.workspace === "solo") parts.push(lang === "en" ? "Personal space" : "个人空间");
  if (when.device === "computer") parts.push(lang === "en" ? "Computer only" : "仅电脑");
  else if (when.device === "phone") parts.push(lang === "en" ? "Phone only" : "仅手机");
  if (when.carrier === "git") parts.push("Git");
  else if (when.carrier === "obsidian-sync") parts.push("Obsidian Sync");
  if (when.role === "maintainer") parts.push(lang === "en" ? "Maintainer" : "维护者");
  if (when.module?.id) {
    parts.push(lang === "en" ? `Module \`${when.module.id}\` on` : `启用模块 \`${when.module.id}\``);
  }
  if (when.alone?.id) {
    parts.push(lang === "en" ? `Module \`${when.alone.id}\` off` : `未启用模块 \`${when.alone.id}\``);
  }
  return parts.length ? parts.join(lang === "en" ? "; " : "；") : "—";
}

function formatJsonSchema(schema: SchemaJson | undefined, typeLike?: TypeLike, depth = 0): string {
  if (!schema || typeof schema !== "object") return "any";
  if (typeLike?.keys?.length) {
    return `key(${typeLike.keys.join(" | ")})`;
  }
  if (Array.isArray(schema["anyOf"])) {
    const variants = schema["anyOf"] as SchemaJson[];
    const nonNull = variants.filter(v => v["type"] !== "null");
    if (variants.length === 2 && nonNull.length === 1) {
      return `${formatJsonSchema(nonNull[0], typeLike?.of, depth + 1)} | null`;
    }
    if (depth < 2 && variants.length <= 3) {
      const rendered = variants.map((v, idx) => formatJsonSchema(v, typeLike?.either?.[idx], depth + 1));
      return [...new Set(rendered)].join(" | ");
    }
    return `union (${variants.length})`;
  }
  if (Array.isArray(schema["enum"])) {
    const vals = schema["enum"].map(v => String(v));
    if (vals.length <= 6) return `enum: ${vals.join(" | ")}`;
    return `enum (${vals.length})`;
  }
  const t = schema["type"];
  if (t === "null") return "null";
  if (t === "boolean") return "boolean";
  if (t === "string") {
    if (schema["format"] === "date") return "date";
    if (schema["format"] === "date-time") return "date-time";
    if (typeof schema["maxLength"] === "number") return `string (<= ${schema["maxLength"]})`;
    return "string";
  }
  if (t === "integer" || t === "number") {
    const min = typeof schema["minimum"] === "number" ? schema["minimum"] : undefined;
    const max = typeof schema["maximum"] === "number" ? schema["maximum"] : undefined;
    const bigMax = max !== undefined && max >= 1_000_000_000_000;
    const bigMin = min !== undefined && min <= -1_000_000_000_000;
    if (min !== undefined && max !== undefined && !bigMin && !bigMax) return `${t} (${min}..${max})`;
    if (min !== undefined && !bigMin) return `${t} (>= ${min})`;
    if (max !== undefined && !bigMax) return `${t} (<= ${max})`;
    return t;
  }
  if (t === "array") {
    const itemStr = depth < 2
      ? formatJsonSchema(schema["items"] as SchemaJson | undefined, typeLike?.of, depth + 1)
      : "any";
    const maxItems = typeof schema["maxItems"] === "number" ? ` (<= ${schema["maxItems"]})` : "";
    return `array<${itemStr}>${maxItems}`;
  }
  if (t === "object") {
    if (schema["additionalProperties"] && typeof schema["additionalProperties"] === "object" && !schema["properties"]) {
      const valStr = depth < 1
        ? formatJsonSchema(schema["additionalProperties"] as SchemaJson, typeLike?.of, depth + 1)
        : "any";
      return `record<string, ${valStr}>`;
    }
    return "object";
  }
  return "json";
}

function formatSettingNormal(setting: NormalizedSetting, lang: Lang): string {
  const val = setting.normal;
  if (val === undefined) return "—";
  if (setting.typeKind === "one" && typeof val === "string") {
    const label = setting.options?.[val]?.[lang];
    return label ? `\`${val}\` (${escCell(label)})` : `\`${val}\``;
  }
  if (setting.typeKind === "whole" && typeof val === "number" && setting.unit) {
    return `\`${val}\` ${escCell(setting.unit[lang])}`;
  }
  return `\`${JSON.stringify(val)}\``;
}

function formatSettingTypeAndLimits(setting: NormalizedSetting, lang: Lang): string {
  const nullSuffix = setting.nullable ? " \\| null" : "";
  switch (setting.typeKind) {
    case "flag":
      return `\`boolean${nullSuffix}\``;
    case "whole":
    case "number": {
      const base = setting.typeKind === "whole" ? "integer" : "number";
      const range = setting.min !== undefined && setting.max !== undefined
        ? ` (${setting.min}..${setting.max})`
        : setting.min !== undefined
          ? ` (>= ${setting.min})`
          : setting.max !== undefined
            ? ` (<= ${setting.max})`
            : "";
      const step = setting.step !== undefined ? `, step ${setting.step}` : "";
      const unit = setting.unit ? ` ${escCell(setting.unit[lang])}` : "";
      return `\`${base}${range}${step}${nullSuffix}\`${unit}`;
    }
    case "text": {
      const lim = setting.maxLength !== undefined ? ` (<= ${setting.maxLength})` : "";
      return `\`string${lim}${nullSuffix}\``;
    }
    case "one": {
      const opts = setting.options
        ? Object.entries(setting.options)
          .map(([k, v]) => `\`${k}\` (${escCell(v[lang])})`)
          .join(lang === "en" ? ", " : "、")
        : "";
      return opts || `\`enum${nullSuffix}\``;
    }
    case "folder-templates":
      return lang === "en" ? `Folder and template paths (up to ${setting.max} pairs)` : `文件夹路径和模板路径（最多 ${setting.max} 对）`;
    case "list": {
      const item = setting.itemType ?? "string";
      const lim = setting.maxItems !== undefined ? ` (<= ${setting.maxItems})` : "";
      return `\`array<${item}>${lim}${nullSuffix}\``;
    }
    default:
      return `\`json${nullSuffix}\``;
  }
}

function formatForScope(scope: NormalizedSetting["forScope"], lang: Lang): string {
  if (scope === "team") return lang === "en" ? "Team (maintainers)" : "团队（维护者）";
  if (scope === "person") return lang === "en" ? "Person (all devices)" : "个人（所有设备）";
  if (scope === "device") return lang === "en" ? "This device only" : "仅这台设备";
  return "—";
}

function renderSettingValueRows(setting: NormalizedSetting): readonly { readonly valueEn: string; readonly valueZh: string; readonly en: string; readonly zh: string }[] {
  if (!setting.says) return [];
  const rows: { valueEn: string; valueZh: string; en: string; zh: string }[] = [];
  const pushRow = (valueEn: string, valueZh: string, key: string, sample: unknown) => {
    const entry = setting.says?.[key];
    if (!entry) return;
    const rawEn = cleanSentence(writeSentence(entry.en, sample, "Mod"));
    const rawZh = cleanSentence(writeSentence(entry.zh, sample, "Mod"));
    const pair = pairProse(rawEn, rawZh);
    rows.push({ valueEn, valueZh, en: pair.en, zh: pair.zh });
  };

  if (setting.typeKind === "flag") {
    pushRow("`true`", "`true`", "on", true);
    pushRow("`false`", "`false`", "off", false);
    return rows;
  }
  if (setting.typeKind === "one") {
    const keys = setting.options ? Object.keys(setting.options) : Object.keys(setting.says);
    for (const k of keys) {
      const label = setting.options?.[k];
      const valEn = label ? `\`${k}\` (${escCell(label.en)})` : `\`${k}\``;
      const valZh = label ? `\`${k}\` (${escCell(label.zh)})` : `\`${k}\``;
      pushRow(valEn, valZh, k, k);
    }
    return rows;
  }
  if (setting.typeKind === "whole" || setting.typeKind === "number") {
    if (setting.says["none"]) pushRow("`0`", "`0`", "none", 0);
    if (setting.says["some"]) {
      const normalNum = typeof setting.normal === "number" && setting.normal !== 0 ? setting.normal : undefined;
      const sample = normalNum ?? (setting.min && setting.min > 0 ? setting.min : setting.max && setting.max > 0 ? Math.min(setting.max, 10) : 1);
      pushRow(`\`${sample}\``, `\`${sample}\``, "some", sample);
    }
    return rows;
  }
  if (setting.typeKind === "text") {
    if (setting.says["undecided"]) pushRow("`null`", "`null`", "undecided", null);
    if (setting.says["none"]) pushRow('`""`', '`""`', "none", "");
    if (setting.says["some"]) {
      const sample = typeof setting.normal === "string" && setting.normal.trim() ? setting.normal : "…";
      const valLabel = typeof setting.normal === "string" && setting.normal.trim() ? `\`${JSON.stringify(setting.normal)}\`` : null;
      pushRow(valLabel ?? "Text", valLabel ?? "文本", "some", sample);
    }
    return rows;
  }
  if (setting.typeKind === "list" || setting.typeKind === "folder-templates") {
    const empty = setting.typeKind === "list" ? "`[]`" : "`{}`";
    if (setting.says["none"]) pushRow(empty, empty, "none", []);
    if (setting.says["one"]) pushRow("1 item", "1 项", "one", ["A"]);
    if (setting.says["some"]) {
      const sample = ["A", "B", "C"];
      const rawEn = cleanSentence(writeSentence(setting.says["some"].en, sample, "Mod"));
      const rawZh = cleanSentence(writeSentence(setting.says["some"].zh, sample, "Mod"));
      if (numbersOf(rawEn) === numbersOf(rawZh)) {
        const pair = pairProse(rawEn, rawZh);
        rows.push({ valueEn: "Multiple items", valueZh: "多项", en: pair.en, zh: pair.zh });
      } else {
        const tmplEn = cleanSentence(setting.says["some"].en.replace(/<[^>]+>/g, "…"));
        const tmplZh = cleanSentence(setting.says["some"].zh.replace(/<[^>]+>/g, "…"));
        const pair = pairProse(tmplEn, tmplZh);
        rows.push({ valueEn: "Multiple items", valueZh: "多项", en: pair.en, zh: pair.zh });
      }
    }
    return rows;
  }
  for (const key of Object.keys(setting.says).sort(cmp)) {
    pushRow(`\`${key}\``, `\`${key}\``, key, key);
  }
  return rows;
}

async function loadAllData(root: string): Promise<LoadedData> {
  const orbitDir = join(root, "Obsidian", "orbit");
  const registryDir = join(orbitDir, "registry");
  const settingsDir = join(orbitDir, "scripts", "settings");

  const modules = readJsonLines<ModuleEntry>(join(registryDir, "modules.jsonl")).sort((a, b) => cmp(a.id, b.id));
  const moduleMap = new Map(modules.map(m => [m.id, m]));
  const words = readJsonLines<WordEntry>(join(registryDir, "words.jsonl")).sort((a, b) => cmp(a.id, b.id));

  const contracts = new Map<string, LoadedContract>();
  const allLoadedContracts: LoadedContract[] = [];

  const registerContractFile = async (absPath: string) => {
    const rel = relative(root, absPath).split(sep).join("/");
    const mod = await loadModuleFresh<Record<string, unknown>>(absPath);
    const retired = extractRetired(mod);
    const found = findExportedContracts(mod) as unknown as RuntimeContract[];
    for (const c of found) {
      const loaded: LoadedContract = { file: rel, contract: c, retired, plannedIds: extractPlannedIds(mod, c.id) };
      allLoadedContracts.push(loaded);
      if (c.id !== "orbit" && !contracts.has(c.id)) {
        contracts.set(c.id, loaded);
      }
    }
  };

  const contractsDir = join(orbitDir, "src", "contracts");
  if (existsSync(contractsDir)) {
    for (const entry of readdirSync(contractsDir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
      if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
        await registerContractFile(join(contractsDir, entry.name));
      }
    }
  }
  const modulesDir = join(orbitDir, "src", "modules");
  if (existsSync(modulesDir)) {
    for (const entry of readdirSync(modulesDir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
      if (!entry.isDirectory()) continue;
      const modContract = join(modulesDir, entry.name, "contract.ts");
      if (existsSync(modContract)) await registerContractFile(modContract);
    }
  }
  const ownPath = join(orbitDir, "src", "kernel", "own.ts");
  if (existsSync(ownPath)) {
    await registerContractFile(ownPath);
  }

  const featuresByModule = new Map<string, readonly Feature[]>();
  const featureById = new Map<string, Feature & { readonly module: string }>();
  if (existsSync(modulesDir)) {
    for (const entry of readdirSync(modulesDir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
      if (!entry.isDirectory()) continue;
      const fp = join(modulesDir, entry.name, "features.ts");
      if (!existsSync(fp)) continue;
      const imported = await loadModuleFresh<{ features?: unknown }>(fp);
      if (Array.isArray(imported.features)) {
        const list = (imported.features as Feature[]).filter(
          f => (f as Feature & { readonly fate?: string }).fate !== "drop",
        );
        featuresByModule.set(entry.name, list);
        for (const f of list) featureById.set(f.id, { ...f, module: entry.name });
      }
    }
  }

  const plainFeatures = new Set<string>();
  const pagesPath = join(root, "docs", "guide", "pages.json");
  if (existsSync(pagesPath)) {
    const book = JSON.parse(readFileSync(pagesPath, "utf8")) as PagesBook;
    for (const group of book.plain ?? []) {
      for (const id of group.features) plainFeatures.add(id);
    }
  }

  const regSettings = readJsonLines<RegisterSetting>(join(settingsDir, "register.jsonl"));
  const regSettingsById = new Map(regSettings.map(s => [s.id, s]));
  const regCommands = readJsonLines<CommandRegisterRow>(join(settingsDir, "commands.jsonl"));
  const droppedPath = join(settingsDir, "dropped.csv");
  const droppedSettings = existsSync(droppedPath) ? parseCsv(readFileSync(droppedPath, "utf8")) : [];

  const operationsByModule = new Map<string, OperationLike[]>();
  const allOperations = new Map<string, { readonly module: string; readonly op: OperationLike }>();
  const allEvents = new Set<string>();
  const allCollections = new Set<string>();
  const contractSettingsById = new Map<string, SettingLike>();
  const commandsById = new Map<string, NormalizedCommand>();
  const renamedMap = new Map<string, RenamedRow>();

  const addRenamed = (oldKey: string, kind: string, targetId: string | null, targetModule: string | null, note?: Words) => {
    const mapKey = `${oldKey}=>${targetId ?? "retired"}`;
    const prev = renamedMap.get(mapKey);
    if (!prev || (!prev.note && note)) {
      renamedMap.set(mapKey, { oldKey, kind, targetId, targetModule, ...(note ? { note } : {}) });
    }
  };

  for (const loaded of allLoadedContracts) {
    const c = loaded.contract;
    const ownerFor = (id: string): string => c.id === "orbit" ? id.split(".")[0]! : c.id;

    for (const op of Object.values(c.operations ?? {})) {
      const owner = ownerFor(op.id);
      if (!operationsByModule.has(owner)) operationsByModule.set(owner, []);
      operationsByModule.get(owner)!.push(op);
      allOperations.set(op.id, { module: owner, op });
      for (const oldKey of replacesKeys(op.replaces)) addRenamed(oldKey, "operation", op.id, owner);
    }

    const sets: SettingLike[] = Array.isArray(c.settings)
      ? [...c.settings]
      : Object.entries(c.settings ?? {}).map(([k, v]) => ({ ...v, id: v.id ?? `${c.id}.${k}` }));
    for (const s of sets) {
      contractSettingsById.set(s.id, s);
      for (const oldKey of replacesKeys(s.replaces)) addRenamed(oldKey, "setting", s.id, ownerFor(s.id));
    }

    for (const col of c.collections ?? []) {
      allCollections.add(col.id);
      for (const oldKey of replacesKeys(col.replaces)) addRenamed(oldKey, "record", col.id, ownerFor(col.id));
    }
    for (const ev of c.events ?? []) {
      allEvents.add(ev.id);
      for (const oldKey of replacesKeys(ev.replaces)) addRenamed(oldKey, "event", ev.id, ownerFor(ev.id));
    }
    for (const sig of c.signals ?? []) {
      for (const oldKey of replacesKeys(sig.replaces)) addRenamed(oldKey, "signal", sig.id, ownerFor(sig.id));
    }
    for (const prop of c.properties ?? []) {
      for (const oldKey of replacesKeys(prop.replaces)) addRenamed(oldKey, "property", prop.id, ownerFor(prop.id));
    }

    for (const g of c.gives ?? []) {
      const kind = g.kind ?? g.data?.kind ?? "contribution";
      const owner = ownerFor(g.id);
      const reps = [...new Set([...replacesKeys(g.replaces), ...replacesKeys(g.data?.replaces)])].sort(cmp);
      for (const oldKey of reps) addRenamed(oldKey, kind, g.id, owner);
      if (kind === "command" || g.data?.kind === "command") {
        const invokes = g.data?.invokes;
        const name = g.name ?? g.data?.name ?? invokes?.name;
        if (name?.en && name?.zh) {
          const feat = g.feature ?? invokes?.feature;
          const whenSpec = g.when ?? g.data?.when ?? invokes?.when;
          commandsById.set(g.id, {
            id: g.id,
            module: owner,
            name,
            ...(feat ? { feature: feat } : {}),
            ...(g.data?.hotkey ? { hotkey: g.data.hotkey } : {}),
            ...(invokes?.id ? { invokes: invokes.id } : {}),
            ...(whenSpec ? { when: whenSpec } : {}),
            ...(g.data?.needs ? { needs: g.data.needs } : {}),
            replaces: reps,
          });
        }
      }
    }

    for (const ret of loaded.retired) {
      addRenamed(ret.key, ret.key.split("/")[2] ?? "retired", null, null);
    }
  }

  for (const row of regCommands) {
    if (row.id && row.name?.en && row.name?.zh) {
      const mod = row.id.split(".")[0]!;
      const existing = commandsById.get(row.id);
      const reps = [...new Set([...(existing?.replaces ?? []), ...(row.replaces ?? [])])].sort(cmp);
      for (const oldKey of row.replaces ?? []) addRenamed(oldKey, "command", row.id, mod);
      if (!existing) {
        commandsById.set(row.id, { id: row.id, module: mod, name: row.name, replaces: reps });
      } else if (reps.length !== existing.replaces.length) {
        commandsById.set(row.id, { ...existing, replaces: reps });
      }
    } else if (row.old) {
      addRenamed(row.old, "command", null, null, row.says?.en && row.says?.zh ? row.says : undefined);
    }
  }

  const allSettingIds = [...new Set([...contractSettingsById.keys(), ...regSettingsById.keys()])].sort(cmp);
  const allSettings = new Map<string, NormalizedSetting>();
  const settingsByModule = new Map<string, NormalizedSetting[]>();
  for (const id of allSettingIds) {
    const norm = normalizeSetting(contractSettingsById.get(id), regSettingsById.get(id));
    if (!norm) continue;
    allSettings.set(id, norm);
    if (!settingsByModule.has(norm.module)) settingsByModule.set(norm.module, []);
    settingsByModule.get(norm.module)!.push(norm);
    for (const oldKey of norm.replaces) addRenamed(oldKey, "setting", norm.id, norm.module);
  }

  for (const list of operationsByModule.values()) list.sort((a, b) => cmp(a.id, b.id));
  for (const list of settingsByModule.values()) list.sort((a, b) => cmp(a.id, b.id));

  const commandsByModule = new Map<string, NormalizedCommand[]>();
  for (const cmd of [...commandsById.values()].sort((a, b) => cmp(a.id, b.id))) {
    if (!commandsByModule.has(cmd.module)) commandsByModule.set(cmd.module, []);
    commandsByModule.get(cmd.module)!.push(cmd);
  }

  const isReleasedOldKey = (key: string) => /^(?:team|personal|orbit)\/[^/]+\/[^/]+\/.+$/.test(key);
  const oldFeatureMappings: Old[] = [];
  const legacyOldPath = join(registryDir, "old.jsonl");
  if (existsSync(legacyOldPath)) oldFeatureMappings.push(...readJsonLines<Old>(legacyOldPath).filter(row => !isReleasedOldKey(row.old)));
  const oldDir = join(registryDir, "old");
  if (existsSync(oldDir)) {
    for (const entry of readdirSync(oldDir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
      if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        oldFeatureMappings.push(...readJsonLines<Old>(join(oldDir, entry.name)).filter(row => !isReleasedOldKey(row.old)));
      }
    }
  }
  oldFeatureMappings.sort((a, b) => cmp(a.old, b.old));

  const pageModules = new Set<string>();
  for (const id of contracts.keys()) pageModules.add(id);
  for (const id of operationsByModule.keys()) pageModules.add(id);
  for (const id of commandsByModule.keys()) pageModules.add(id);
  for (const id of settingsByModule.keys()) pageModules.add(id);

  const kernelRefusals = loadKernelRefusals(orbitDir);
  const renamedDeclarations = [...renamedMap.values()].sort((a, b) => cmp(a.oldKey, b.oldKey) || cmp(a.targetId ?? "", b.targetId ?? ""));

  return {
    rootDir: root,
    modules,
    moduleMap,
    words,
    contracts,
    allLoadedContracts,
    featuresByModule,
    featureById,
    plainFeatures,
    operationsByModule,
    commandsByModule,
    settingsByModule,
    allOperations,
    allCommands: commandsById,
    allSettings,
    allEvents,
    allCollections,
    kernelRefusals,
    renamedDeclarations,
    oldFeatureMappings,
    droppedSettings,
    pageModules,
  };
}

function moduleName(id: string, data: LoadedData): Words {
  const c = data.contracts.get(id)?.contract;
  const m = data.moduleMap.get(id);
  return {
    en: c?.name?.en ?? c?.words?.en ?? m?.en ?? id,
    zh: c?.name?.zh ?? c?.words?.zh ?? m?.zh ?? id,
  };
}

function moduleDescription(id: string, data: LoadedData): Words | null {
  const c = data.contracts.get(id)?.contract;
  if (c?.what?.en && c?.what?.zh) return pairProse(c.what.en, c.what.zh);
  const m = data.moduleMap.get(id);
  if (m?.duty && m?.zhDuty) return pairProse(m.duty, m.zhDuty);
  return null;
}

function moduleNeeds(id: string, data: LoadedData): string[] {
  const c = data.contracts.get(id)?.contract;
  const raw = c?.needs ? c.needs.map(n => n.id) : (data.moduleMap.get(id)?.needs ?? []);
  return [...new Set(raw)].sort(cmp);
}

function platformCounts(features: readonly Feature[]): { readonly all: number; readonly exceptions: number; readonly unsaid: number; readonly unsaidIds: string[] } {
  let all = 0;
  let exceptions = 0;
  const unsaidIds: string[] = [];
  for (const f of features) {
    if (f.platforms === "all") all++;
    else if (f.platforms && typeof f.platforms === "object") exceptions++;
    else unsaidIds.push(f.id);
  }
  return { all, exceptions, unsaid: unsaidIds.length, unsaidIds: unsaidIds.sort(cmp) };
}

function formatPlatformSummary(counts: { readonly all: number; readonly exceptions: number; readonly unsaid: number }, lang: Lang): string {
  const total = counts.all + counts.exceptions + counts.unsaid;
  if (total === 0) return "—";
  const parts: string[] = [];
  if (counts.all > 0) parts.push(lang === "en" ? `${counts.all} all` : `${counts.all} 全平台`);
  if (counts.exceptions > 0) parts.push(lang === "en" ? `${counts.exceptions} different` : `${counts.exceptions} 有差异`);
  if (counts.unsaid > 0) parts.push(lang === "en" ? `${counts.unsaid} not stated` : `${counts.unsaid} 未声明`);
  return parts.join(lang === "en" ? ", " : "，");
}

function platformLabel(p: Platform, lang: Lang): string {
  switch (p) {
    case "mac": return "macOS";
    case "windows": return "Windows";
    case "linux": return "Linux";
    case "tablet": return lang === "en" ? "Tablet" : "平板";
    case "phone": return lang === "en" ? "Phone" : "手机";
  }
}

function collectPlatformExceptions(data: LoadedData, missingZh: string[]): PlatformExceptionRow[] {
  const rows: PlatformExceptionRow[] = [];
  for (const [modId, features] of [...data.featuresByModule.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    const contractPlats = data.contracts.get(modId)?.contract.platforms;
    for (const f of [...features].sort((a, b) => cmp(a.id, b.id))) {
      if (!f.platforms || f.platforms === "all") continue;
      const contractFeatureNotes = contractPlats?.[f.id];
      const entries = Object.entries(f.platforms as Record<string, string | undefined>)
        .filter((e): e is [PlatformKey, string] => typeof e[1] === "string")
        .sort((a, b) => cmp(a[0], b[0]));

      for (const [key, note] of entries) {
        const support: "another-way" | "no" = note.startsWith("no: ") ? "no" : "another-way";
        const rawBuilderText = note.replace(/^(?:another way|no):\s*/, "").trim();
        const expanded: Platform[] = key === "mobile" ? ["tablet", "phone"] : [key as Platform];
        const bilingual = contractFeatureNotes?.[key];
        const featureZh = f.platformsZh?.[key];
        if (bilingual?.en && bilingual?.zh) {
          const safe = pairProse(bilingual.en, bilingual.zh);
          rows.push({
            featureId: f.id,
            featureName: pairProse(f.en, f.zh),
            module: modId,
            platformKeys: expanded,
            support,
            sentenceEn: safe.en,
            sentenceZh: safe.zh,
          });
        } else if (featureZh) {
          const safe = pairProse(rawBuilderText, featureZh);
          rows.push({
            featureId: f.id,
            featureName: pairProse(f.en, f.zh),
            module: modId,
            platformKeys: expanded,
            support,
            sentenceEn: safe.en,
            sentenceZh: safe.zh,
          });
        } else {
          missingZh.push(`${f.id}.${key}`);
          const safeEnglish = !/\d/.test(rawBuilderText) && !rawBuilderText.includes("`");
          rows.push({
            featureId: f.id,
            featureName: pairProse(f.en, f.zh),
            module: modId,
            platformKeys: expanded,
            support,
            sentenceEn: safeEnglish ? escCell(rawBuilderText) : null,
            sentenceZh: null,
          });
        }
      }
    }
  }
  return rows;
}

function modLink(id: string, data: LoadedData, lang: Lang): string {
  if (!data.pageModules.has(id)) return `\`${id}\``;
  return `[\`${id}\`](${id}${lang === "en" ? ".md" : ".zh-CN.md"})`;
}

function pageHeader(titleEn: string, titleZh: string, baseName: string, backToReadme: boolean): { en: string[]; zh: string[] } {
  const en = [
    `# ${titleEn}`,
    "",
    backToReadme
      ? `English | [简体中文](${baseName}.zh-CN.md) | [Reference index](README.md)`
      : `English | [简体中文](${baseName}.zh-CN.md)`,
    "",
  ];
  const zh = [
    `# ${titleZh}`,
    "",
    backToReadme
      ? `[English](${baseName}.md) | 简体中文 | [参考索引](README.zh-CN.md)`
      : `[English](${baseName}.md) | 简体中文`,
    "",
  ];
  return { en, zh };
}

function renderReadme(data: LoadedData): Words {
  const { en, zh } = pageHeader("Orbit reference", "Orbit 参考", "README", false);
  en.push("Generated from module contracts, feature lists, settings and glossary. Regenerate with `npm run docs:reference`. Do not edit by hand.", "");
  zh.push("由模块契约、功能列表、设置与术语表自动生成。请用 `npm run docs:reference` 重新生成，不要手工修改。", "");

  en.push("## Reference pages", "", "| Page | Contents |", "| --- | --- |");
  zh.push("## 参考页面", "", "| 页面 | 内容 |", "| --- | --- |");

  const topPages: readonly [string, string, string, string, string][] = [
    ["platforms", "What works where", "各平台支持情况", "Platform differences on macOS, Windows, Linux, tablet and phone, and features not yet stated.", "macOS、Windows、Linux、平板和手机上的支持差异，以及尚未声明平台的功能数量。"],
    ["errors", "Error codes", "错误码", "Kernel refusal codes and operation refusal codes declared in contracts.", "内核错误码与各模块操作契约中声明的拒绝码。"],
    ["renamed", "What is called differently", "更名与停用", "Former command, setting, operation, record, view, link and feature names and what replaced them.", "旧版命令、设置、操作、记录、视图、链接与功能的对应新名称或停用去向。"],
    ["words", "Words", "术语", "Shared interface and internal terms, their meanings, and words to avoid.", "共用的界面用语与内部术语、含义及避免使用的词。"],
  ];
  for (const [slug, tEn, tZh, dEn, dZh] of topPages) {
    en.push(`| [${tEn}](${slug}.md) | ${dEn} |`);
    zh.push(`| [${tZh}](${slug}.zh-CN.md) | ${dZh} |`);
  }
  en.push("");
  zh.push("");

  en.push("## Modules", "", "| Module | Name | What it does | Needs | Availability | Platforms |", "| --- | --- | --- | --- | --- | --- |");
  zh.push("## 模块", "", "| 模块 | 名称 | 职责 | 依赖 | 适用范围 | 平台 |", "| --- | --- | --- | --- | --- | --- |");

  const allModIds = [...new Set([...data.modules.map(m => m.id), ...data.pageModules])].sort(cmp);
  for (const id of allModIds) {
    const name = moduleName(id, data);
    const desc = moduleDescription(id, data);
    const needs = moduleNeeds(id, data);
    const needsEn = needs.length ? needs.map(n => modLink(n, data, "en")).join(", ") : "—";
    const needsZh = needs.length ? needs.map(n => modLink(n, data, "zh")).join("、") : "—";
    const c = data.contracts.get(id)?.contract;
    const availEn = c
      ? [c.fixed ? "Always on" : "Optional", ...(c.when ? [formatWhen(c.when, "en")] : [])].join("; ")
      : "—";
    const availZh = c
      ? [c.fixed ? "始终启用" : "可开关", ...(c.when ? [formatWhen(c.when, "zh")] : [])].join("；")
      : "—";
    const counts = platformCounts(data.featuresByModule.get(id) ?? []);
    en.push(`| ${modLink(id, data, "en")} | ${escCell(name.en)} | ${desc?.en ?? "—"} | ${needsEn} | ${availEn} | ${formatPlatformSummary(counts, "en")} |`);
    zh.push(`| ${modLink(id, data, "zh")} | ${escCell(name.zh)} | ${desc?.zh ?? "—"} | ${needsZh} | ${availZh} | ${formatPlatformSummary(counts, "zh")} |`);
  }
  en.push("");
  zh.push("");

  return { en: en.join("\n"), zh: zh.join("\n") };
}

function renderPlatforms(data: LoadedData, exceptions: readonly PlatformExceptionRow[]): Words {
  const { en, zh } = pageHeader("What works where", "各平台支持情况", "platforms", true);
  en.push("Generated from the `platforms` and `platformsZh` fields in `src/modules/*/features.ts` and bilingual platform sentences in contracts. Features whose row omits `platforms` are counted as not stated and are never claimed to work.", "");
  zh.push("由 `src/modules/*/features.ts` 中的 `platforms`、`platformsZh` 字段与模块契约中的双语平台说明生成。未填写 `platforms` 的功能按未声明计数，不宣称其可用。", "");

  en.push("## Summary by module", "", "| Module | Features | All platforms | Differences | Not stated |", "| --- | ---: | ---: | ---: | ---: |");
  zh.push("## 各模块平台覆盖概览", "", "| 模块 | 功能总数 | 全平台 | 有差异 | 未声明 |", "| --- | ---: | ---: | ---: | ---: |");

  let sumAll = 0;
  let sumExc = 0;
  let sumUnsaid = 0;
  for (const modId of [...data.featuresByModule.keys()].sort(cmp)) {
    const counts = platformCounts(data.featuresByModule.get(modId)!);
    const total = counts.all + counts.exceptions + counts.unsaid;
    sumAll += counts.all;
    sumExc += counts.exceptions;
    sumUnsaid += counts.unsaid;
    en.push(`| ${modLink(modId, data, "en")} | ${total} | ${counts.all} | ${counts.exceptions} | ${counts.unsaid} |`);
    zh.push(`| ${modLink(modId, data, "zh")} | ${total} | ${counts.all} | ${counts.exceptions} | ${counts.unsaid} |`);
  }
  const sumTotal = sumAll + sumExc + sumUnsaid;
  en.push(`| Total | ${sumTotal} | ${sumAll} | ${sumExc} | ${sumUnsaid} |`, "");
  zh.push(`| 合计 | ${sumTotal} | ${sumAll} | ${sumExc} | ${sumUnsaid} |`, "");

  en.push("## Differences by module", "");
  zh.push("## 各模块平台差异", "");

  const byMod = new Map<string, PlatformExceptionRow[]>();
  for (const row of exceptions) {
    if (!byMod.has(row.module)) byMod.set(row.module, []);
    byMod.get(row.module)!.push(row);
  }

  if (!byMod.size) {
    en.push("No platform differences are declared yet.", "");
    zh.push("当前尚未声明平台差异。", "");
  } else {
    for (const modId of [...byMod.keys()].sort(cmp)) {
      const name = moduleName(modId, data);
      en.push(`### ${escCell(name.en)} (\`${modId}\`)`, "", "| Feature | Name | Platforms | Support | How or why |", "| --- | --- | --- | --- | --- |");
      zh.push(`### ${escCell(name.zh)} (\`${modId}\`)`, "", "| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |", "| --- | --- | --- | --- | --- |");
      for (const row of byMod.get(modId)!) {
        const platEn = row.platformKeys.map(p => platformLabel(p, "en")).join(", ");
        const platZh = row.platformKeys.map(p => platformLabel(p, "zh")).join("、");
        const supEn = row.support === "no" ? "Not available" : "Another way";
        const supZh = row.support === "no" ? "不可用" : "换一种方式";
        en.push(`| \`${row.featureId}\` | ${row.featureName.en} | ${platEn} | ${supEn} | ${row.sentenceEn ?? "—"} |`);
        zh.push(`| \`${row.featureId}\` | ${row.featureName.zh} | ${platZh} | ${supZh} | ${row.sentenceZh ?? "—"} |`);
      }
      en.push("");
      zh.push("");
    }
  }

  return { en: en.join("\n"), zh: zh.join("\n") };
}

function renderErrors(data: LoadedData): Words {
  const { en, zh } = pageHeader("Error codes", "错误码", "errors", true);
  en.push("Refusal codes declared by the kernel and by module operations.", "");
  zh.push("内核与各模块操作声明的错误码与拒绝码。", "");

  const opsByCode = new Map<string, { readonly module: string; readonly opId: string; readonly words: Words }[]>();
  for (const [opId, { module, op }] of [...data.allOperations.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    for (const [code, words] of Object.entries(op.refuses ?? {}).sort((a, b) => cmp(a[0], b[0]))) {
      if (!opsByCode.has(code)) opsByCode.set(code, []);
      opsByCode.get(code)!.push({ module, opId, words: pairProse(words.en, words.zh) });
    }
  }

  en.push("## Kernel codes", "", "| Code | Meaning | Declared by operations |", "| --- | --- | ---: |");
  zh.push("## 内核错误码", "", "| 错误码 | 说明 | 同时声明的操作数 |", "| --- | --- | ---: |");
  for (const [code, words] of data.kernelRefusals) {
    const safe = words ? pairProse(words.en, words.zh) : null;
    const opCount = opsByCode.get(code)?.length ?? 0;
    en.push(`| \`${code}\` | ${safe?.en ?? "—"} | ${opCount} |`);
    zh.push(`| \`${code}\` | ${safe?.zh ?? "—"} | ${opCount} |`);
  }
  en.push("");
  zh.push("");

  en.push("## Operation refusal codes", "", "| Code | Operation | Meaning |", "| --- | --- | --- |");
  zh.push("## 操作拒绝码", "", "| 错误码 | 操作 | 说明 |", "| --- | --- | --- |");
  for (const code of [...opsByCode.keys()].sort(cmp)) {
    for (const item of opsByCode.get(code)!) {
      const opRefEn = data.pageModules.has(item.module) ? `[\`${item.opId}\`](${item.module}.md)` : `\`${item.opId}\``;
      const opRefZh = data.pageModules.has(item.module) ? `[\`${item.opId}\`](${item.module}.zh-CN.md)` : `\`${item.opId}\``;
      en.push(`| \`${code}\` | ${opRefEn} | ${item.words.en} |`);
      zh.push(`| \`${code}\` | ${opRefZh} | ${item.words.zh} |`);
    }
  }
  en.push("");
  zh.push("");

  return { en: en.join("\n"), zh: zh.join("\n") };
}

function formatKindLabel(kind: string, lang: Lang): string {
  const table: Record<string, Words> = {
    operation: { en: "Operation", zh: "操作" },
    command: { en: "Command", zh: "命令" },
    setting: { en: "Setting", zh: "设置" },
    record: { en: "Record", zh: "记录" },
    view: { en: "View", zh: "视图" },
    dialog: { en: "Dialog", zh: "弹窗" },
    link: { en: "Link", zh: "链接" },
    fence: { en: "Code block", zh: "代码块" },
    event: { en: "Event", zh: "事件" },
    signal: { en: "Signal", zh: "信号" },
    property: { en: "Property", zh: "属性" },
    menu: { en: "Menu", zh: "菜单" },
    ribbon: { en: "Ribbon", zh: "功能区" },
    button: { en: "Button", zh: "按钮" },
  };
  return table[kind]?.[lang] ?? kind;
}

function formatDropReason(reason: string, lang: Lang): string {
  if (reason.startsWith("merged-into:")) {
    const target = reason.slice("merged-into:".length);
    return lang === "en" ? `Merged into \`${target}\`` : `合并入 \`${target}\``;
  }
  const map: Record<string, Words> = {
    dead: { en: "Removed", zh: "已移除" },
    "decided-by-program": { en: "Decided by Orbit", zh: "由程序自动决定" },
    "state-not-setting": { en: "Stored as state", zh: "改为状态记录" },
    "view-or-dialog-memory": { en: "Remembered by view", zh: "由界面记住" },
    "remembered-instead": { en: "Remembered automatically", zh: "自动记住上次选择" },
    "record-not-setting": { en: "Stored as record", zh: "改为数据记录" },
  };
  return map[reason]?.[lang] ?? `\`${reason}\``;
}

function renderRenamed(data: LoadedData): Words {
  const { en, zh } = pageHeader("What is called differently", "更名与停用", "renamed", true);
  en.push("Mappings from earlier plugin commands, settings, operations, records, views, links and features to unified Orbit declarations.", "");
  zh.push("旧版插件的命令、设置、操作、记录、视图、链接与功能在统一版 Orbit 中的新名称或停用说明。", "");

  en.push("## Declarations", "", "| Previous key | Kind | Now | Note |", "| --- | --- | --- | --- |");
  zh.push("## 声明项变更", "", "| 旧键名 | 类型 | 现在 | 说明 |", "| --- | --- | --- | --- |");

  for (const row of data.renamedDeclarations) {
    const nowEn = row.targetId
      ? (row.targetModule && data.pageModules.has(row.targetModule)
        ? `[\`${row.targetId}\`](${row.targetModule}.md)`
        : `\`${row.targetId}\``)
      : "Retired";
    const nowZh = row.targetId
      ? (row.targetModule && data.pageModules.has(row.targetModule)
        ? `[\`${row.targetId}\`](${row.targetModule}.zh-CN.md)`
        : `\`${row.targetId}\``)
      : "已停用";
    const note = row.note ? pairProse(row.note.en, row.note.zh) : null;
    en.push(`| \`${escCell(row.oldKey)}\` | ${formatKindLabel(row.kind, "en")} | ${nowEn} | ${note?.en ?? "—"} |`);
    zh.push(`| \`${escCell(row.oldKey)}\` | ${formatKindLabel(row.kind, "zh")} | ${nowZh} | ${note?.zh ?? "—"} |`);
  }
  en.push("");
  zh.push("");

  if (data.droppedSettings.length) {
    en.push("## Retired settings", "", "| Edition | Plugin | Key | Fate |", "| --- | --- | --- | --- |");
    zh.push("## 已停用的旧设置", "", "| 旧版本 | 旧插件 | 旧键名 | 去向 |", "| --- | --- | --- | --- |");
    const sortedDropped = [...data.droppedSettings].sort((a, b) =>
      cmp(a["edition"] ?? "", b["edition"] ?? "")
      || cmp(a["plugin"] ?? "", b["plugin"] ?? "")
      || cmp(a["key"] ?? "", b["key"] ?? ""),
    );
    for (const row of sortedDropped) {
      const ed = row["edition"] ?? "";
      const edEn = ed === "both" ? "Team and Personal" : ed === "team" ? "Team" : ed === "personal" ? "Personal" : ed;
      const edZh = ed === "both" ? "团队版与个人版" : ed === "team" ? "团队版" : ed === "personal" ? "个人版" : ed;
      en.push(`| ${edEn} | \`${escCell(row["plugin"] ?? "")}\` | \`${escCell(row["key"] ?? "")}\` | ${formatDropReason(row["reason"] ?? "", "en")} |`);
      zh.push(`| ${edZh} | \`${escCell(row["plugin"] ?? "")}\` | \`${escCell(row["key"] ?? "")}\` | ${formatDropReason(row["reason"] ?? "", "zh")} |`);
    }
    en.push("");
    zh.push("");
  }

  if (data.oldFeatureMappings.length) {
    en.push("## Feature mappings", "", "| Previous origin | Now |", "| --- | --- |");
    zh.push("## 功能对应关系", "", "| 旧功能来源 | 现在 |", "| --- | --- |");
    for (const row of data.oldFeatureMappings) {
      const targets = row.to === undefined ? [] : Array.isArray(row.to) ? row.to : [row.to];
      const nowEn = targets.length
        ? targets.map(t => {
          const mod = t.split(".")[0]!;
          return data.pageModules.has(mod) ? `[\`${t}\`](${mod}.md)` : `\`${t}\``;
        }).join(", ")
        : "Retired";
      const nowZh = targets.length
        ? targets.map(t => {
          const mod = t.split(".")[0]!;
          return data.pageModules.has(mod) ? `[\`${t}\`](${mod}.zh-CN.md)` : `\`${t}\``;
        }).join("、")
        : "已停用";
      en.push(`| \`${escCell(row.old)}\` | ${nowEn} |`);
      zh.push(`| \`${escCell(row.old)}\` | ${nowZh} |`);
    }
    en.push("");
    zh.push("");
  }

  return { en: en.join("\n"), zh: zh.join("\n") };
}

function renderWords(data: LoadedData): Words {
  const { en, zh } = pageHeader("Words", "术语", "words", true);
  en.push("Shared glossary from `Obsidian/orbit/registry/words.jsonl`.", "");
  zh.push("来自 `Obsidian/orbit/registry/words.jsonl` 的统一术语表。", "");

  const renderGroup = (titleEn: string, titleZh: string, list: readonly WordEntry[]) => {
    en.push(`## ${titleEn}`, "", "| ID | English | Chinese | Meaning | Avoid | Scope |", "| --- | --- | --- | --- | --- | --- |");
    zh.push(`## ${titleZh}`, "", "| 标识 | 英文 | 中文 | 含义 | 避免使用 | 范围 |", "| --- | --- | --- | --- | --- | --- |");
    for (const w of list) {
      const meaning = pairProse(w.means, w.zhMeans);
      const avoid = (lang: Lang) => w.not.length ? escCell(w.not.map(term => {
        if (term === "智能体") return lang === "en" ? "Translating Agent into Chinese" : "将 Agent 译成中文";
        if (term === "内置智能体") return lang === "en" ? "Calling AlphainO just the built-in Agent" : "用“内置 Agent”代替 AlphainO";
        return term;
      }).join(", ")) : "—";
      const scopeEn = w.teamOnly ? "Team only" : "All";
      const scopeZh = w.teamOnly ? "仅团队" : "通用";
      en.push(`| \`${w.id}\` | ${escCell(w.en)} | ${escCell(w.zh)} | ${meaning.en} | ${avoid("en")} | ${scopeEn} |`);
      zh.push(`| \`${w.id}\` | ${escCell(w.en)} | ${escCell(w.zh)} | ${meaning.zh} | ${avoid("zh")} | ${scopeZh} |`);
    }
    en.push("");
    zh.push("");
  };

  renderGroup("Interface words", "界面用语", data.words.filter(w => w.shown));
  renderGroup("Internal words", "内部术语", data.words.filter(w => !w.shown));

  return { en: en.join("\n"), zh: zh.join("\n") };
}

function formatAgentRights(op: OperationLike, lang: Lang): string {
  const parts: string[] = [];
  if (op.catalogue === "internal") parts.push(lang === "en" ? "Automatic only" : "仅限自动运行");
  else if (op.agent === "may") parts.push(lang === "en" ? "Person or agent" : "本人或 Agent");
  else if (op.agent === "asks") parts.push(lang === "en" ? "Person, or agent after confirmation" : "本人，或经确认后的 Agent");
  else parts.push(lang === "en" ? "Person only" : "仅限本人");
  if (op.shown) parts.push(lang === "en" ? "preview required" : "需预演确认");
  if (op.inNotes) parts.push(lang === "en" ? "allowed in note buttons" : "可用于笔记按钮");
  if (op.when) parts.push(formatWhen(op.when, lang));
  if (op.uses?.length) {
    const names = op.uses.map(u => `\`${u.id}\``).join(lang === "en" ? ", " : "、");
    parts.push(lang === "en" ? `uses ${names}` : `依赖服务 ${names}`);
  }
  return parts.join(lang === "en" ? "; " : "；");
}

function formatOpKind(op: OperationLike, lang: Lang): string {
  if (op.does === "read") return lang === "en" ? "Read" : "读取";
  if (op.does === "reach") return lang === "en" ? "External action" : "外部操作";
  if (op.silent) return lang === "en" ? "Silent device write" : "静默本机写入";
  return lang === "en" ? "Write" : "写入";
}

function renderFieldsTable(
  opId: string,
  section: "input" | "output",
  typeLike: TypeLike | undefined,
  missingFields: string[],
): { en: string[]; zh: string[] } {
  const en: string[] = [];
  const zh: string[] = [];
  if (!typeLike || typeLike.json?.["type"] === "null") {
    en.push(section === "input" ? "No input." : "No output.", "");
    zh.push(section === "input" ? "无输入参数。" : "无返回值。", "");
    return { en, zh };
  }
  const fields = typeLike.fields;
  if (fields && Object.keys(fields).length > 0) {
    const required = new Set(Array.isArray(typeLike.json?.["required"]) ? typeLike.json!["required"] as string[] : []);
    en.push("| Field | Type | Required | Description |", "| --- | --- | --- | --- |");
    zh.push("| 字段 | 类型 | 必填 | 说明 |", "| --- | --- | --- | --- |");
    for (const fieldName of Object.keys(fields)) {
      const f = fields[fieldName]!;
      const isReq = required.size ? required.has(fieldName) : !f.optional;
      const typeStr = formatJsonSchema(f.json, f);
      let descEn = "—";
      let descZh = "—";
      if (f.says?.en && f.says?.zh) {
        const safe = pairProse(f.says.en, f.says.zh);
        descEn = safe.en;
        descZh = safe.zh;
      } else {
        missingFields.push(`${opId} ${section}.${fieldName}`);
      }
      en.push(`| \`${fieldName}\` | \`${escCell(typeStr)}\` | ${isReq ? "Yes" : "No"} | ${descEn} |`);
      zh.push(`| \`${fieldName}\` | \`${escCell(typeStr)}\` | ${isReq ? "是" : "否"} | ${descZh} |`);
    }
    en.push("");
    zh.push("");
    return { en, zh };
  }
  if (typeLike.json?.["type"] === "object" && Object.keys((typeLike.json["properties"] as Record<string, unknown> | undefined) ?? {}).length === 0) {
    en.push(section === "input" ? "No input." : "No output.", "");
    zh.push(section === "input" ? "无输入参数。" : "无返回值。", "");
    return { en, zh };
  }
  const summary = formatJsonSchema(typeLike.json, typeLike);
  en.push(`\`${summary}\``, "");
  zh.push(`\`${summary}\``, "");
  return { en, zh };
}

function renderModule(
  modId: string,
  data: LoadedData,
  missingFields: string[],
  missingExamples: string[],
  missingSettingsSays: string[],
  missingPlainDecls: string[],
): Words {
  const name = moduleName(modId, data);
  const { en, zh } = pageHeader(`${escCell(name.en)} (\`${modId}\`)`, `${escCell(name.zh)} (\`${modId}\`)`, modId, true);

  const desc = moduleDescription(modId, data);
  if (desc) {
    en.push(desc.en, "");
    zh.push(desc.zh, "");
  }

  const c = data.contracts.get(modId)?.contract;
  const needs = moduleNeeds(modId, data);
  const features = data.featuresByModule.get(modId) ?? [];
  const counts = platformCounts(features);
  const availEn = c
    ? [c.fixed ? "Always on" : "Can be switched off", ...(c.when ? [formatWhen(c.when, "en")] : [])].join("; ")
    : "—";
  const availZh = c
    ? [c.fixed ? "始终启用" : "可开关", ...(c.when ? [formatWhen(c.when, "zh")] : [])].join("；")
    : "—";

  en.push("| Property | Value |", "| --- | --- |");
  zh.push("| 属性 | 值 |", "| --- | --- |");
  en.push(`| Module | \`${modId}\` |`);
  zh.push(`| 模块 | \`${modId}\` |`);
  en.push(`| Needs | ${needs.length ? needs.map(n => modLink(n, data, "en")).join(", ") : "—"} |`);
  zh.push(`| 依赖 | ${needs.length ? needs.map(n => modLink(n, data, "zh")).join("、") : "—"} |`);
  en.push(`| Availability | ${availEn} |`);
  zh.push(`| 适用范围 | ${availZh} |`);
  const platEn = counts.exceptions > 0
    ? `${formatPlatformSummary(counts, "en")} ([details](platforms.md))`
    : formatPlatformSummary(counts, "en");
  const platZh = counts.exceptions > 0
    ? `${formatPlatformSummary(counts, "zh")}（[详情](platforms.zh-CN.md)）`
    : formatPlatformSummary(counts, "zh");
  en.push(`| Platforms | ${platEn} |`, "");
  zh.push(`| 平台 | ${platZh} |`, "");

  const commands = data.commandsByModule.get(modId) ?? [];
  if (commands.length) {
    en.push("## Commands", "", "| ID | Name | Shortcut | Operation | When |", "| --- | --- | --- | --- | --- |");
    zh.push("## 命令", "", "| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |", "| --- | --- | --- | --- | --- |");
    for (const cmd of commands) {
      const cname = pairProse(cmd.name.en, cmd.name.zh);
      const hotkey = cmd.hotkey ? `\`${escCell(cmd.hotkey)}\`` : "—";
      const inv = cmd.invokes ? `\`${cmd.invokes}\`` : "—";
      const whenPartsEn: string[] = [];
      const whenPartsZh: string[] = [];
      if (cmd.needs === "note") {
        whenPartsEn.push("A note is open");
        whenPartsZh.push("打开笔记时");
      }
      if (cmd.when) {
        const we = formatWhen(cmd.when, "en");
        const wz = formatWhen(cmd.when, "zh");
        if (we !== "—") { whenPartsEn.push(we); whenPartsZh.push(wz); }
      }
      en.push(`| \`${cmd.id}\` | ${cname.en} | ${hotkey} | ${inv} | ${whenPartsEn.join("; ") || "—"} |`);
      zh.push(`| \`${cmd.id}\` | ${cname.zh} | ${hotkey} | ${inv} | ${whenPartsZh.join("；") || "—"} |`);
    }
    en.push("");
    zh.push("");
  }

  const settings = data.settingsByModule.get(modId) ?? [];
  if (settings.length) {
    en.push("## Settings", "");
    zh.push("## 设置", "");
    for (const s of settings) {
      const sname = pairProse(s.name.en, s.name.zh);
      en.push(`### ${sname.en} (\`${s.id}\`)`, "");
      zh.push(`### ${sname.zh} (\`${s.id}\`)`, "");
      if (s.what) {
        const swhat = pairProse(s.what.en, s.what.zh);
        en.push(swhat.en, "");
        zh.push(swhat.zh, "");
      }
      en.push("| Property | Value |", "| --- | --- |");
      zh.push("| 属性 | 值 |", "| --- | --- |");
      en.push(`| Normal | ${formatSettingNormal(s, "en")} |`);
      zh.push(`| 默认值 | ${formatSettingNormal(s, "zh")} |`);
      en.push(`| Type and limits | ${formatSettingTypeAndLimits(s, "en")} |`);
      zh.push(`| 类型与范围 | ${formatSettingTypeAndLimits(s, "zh")} |`);
      en.push(`| Who may set it | ${formatForScope(s.forScope, "en")} |`);
      zh.push(`| 适用层级 | ${formatForScope(s.forScope, "zh")} |`);
      en.push(`| Level | ${s.level === "main" ? "Main" : s.level === "advanced" ? "Advanced" : "—"} |`);
      zh.push(`| 层级 | ${s.level === "main" ? "主要" : s.level === "advanced" ? "高级" : "—"} |`);
      if (s.when) {
        en.push(`| When | ${formatWhen(s.when, "en")} |`);
        zh.push(`| 条件 | ${formatWhen(s.when, "zh")} |`);
      }
      if (s.restarts) {
        en.push("| Restarts | Yes |");
        zh.push("| 需重启 | 是 |");
      }
      en.push("");
      zh.push("");

      const valRows = renderSettingValueRows(s);
      if (valRows.length) {
        en.push("| Value | Sentence |", "| --- | --- |");
        zh.push("| 取值 | 说明句 |", "| --- | --- |");
        for (const r of valRows) {
          en.push(`| ${r.valueEn} | ${r.en} |`);
          zh.push(`| ${r.valueZh} | ${r.zh} |`);
        }
        en.push("");
        zh.push("");
      } else {
        missingSettingsSays.push(s.id);
      }
    }
  }

  const operations = data.operationsByModule.get(modId) ?? [];
  if (operations.length) {
    en.push("## Operations", "");
    zh.push("## 操作", "");
    for (const op of operations) {
      const oname = pairProse(op.name.en, op.name.zh);
      const owhat = pairProse(op.what.en, op.what.zh);
      en.push(`### ${oname.en} (\`${op.id}\`)`, "", owhat.en, "");
      zh.push(`### ${oname.zh} (\`${op.id}\`)`, "", owhat.zh, "");

      en.push("| Property | Value |", "| --- | --- |");
      zh.push("| 属性 | 值 |", "| --- | --- |");
      en.push(`| Kind | ${formatOpKind(op, "en")} |`);
      zh.push(`| 类型 | ${formatOpKind(op, "zh")} |`);
      en.push(`| Rights | ${formatAgentRights(op, "en")} |`);
      zh.push(`| 权限 | ${formatAgentRights(op, "zh")} |`);
      en.push(`| Feature | \`${op.feature}\` |`, "");
      zh.push(`| 所属功能 | \`${op.feature}\` |`, "");

      en.push("#### Input", "");
      zh.push("#### 输入", "");
      const inTable = renderFieldsTable(op.id, "input", op.input, missingFields);
      en.push(...inTable.en);
      zh.push(...inTable.zh);

      en.push("#### Answer", "");
      zh.push("#### 返回", "");
      const outTable = renderFieldsTable(op.id, "output", op.output, missingFields);
      en.push(...outTable.en);
      zh.push(...outTable.zh);

      const refEntries = Object.entries(op.refuses ?? {}).sort((a, b) => cmp(a[0], b[0]));
      if (refEntries.length) {
        en.push("#### Refusals", "", "| Code | Meaning |", "| --- | --- |");
        zh.push("#### 拒绝情况", "", "| 错误码 | 说明 |", "| --- | --- |");
        for (const [code, words] of refEntries) {
          const safe = pairProse(words.en, words.zh);
          en.push(`| \`${code}\` | ${safe.en} |`);
          zh.push(`| \`${code}\` | ${safe.zh} |`);
        }
        en.push("");
        zh.push("");
      }

      if (op.example !== undefined) {
        en.push("#### Example", "");
        zh.push("#### 示例", "");
        const payload = op.example.output !== undefined
          ? { input: op.example.input, output: op.example.output }
          : { input: op.example.input };
        const jsonFence = ["```json", JSON.stringify(payload, null, 2), "```", ""];
        en.push(...jsonFence);
        zh.push(...jsonFence);
      } else {
        missingExamples.push(op.id);
      }
    }
  }

  const plainOfModule = features.filter(f => data.plainFeatures.has(f.id)).sort((a, b) => cmp(a.id, b.id));
  if (plainOfModule.length) {
    const declaredRows: { id: string; name: Words; decls: string[]; descEn: string; descZh: string }[] = [];
    for (const f of plainOfModule) {
      const declIds: string[] = [];
      const enParts: string[] = [];
      const zhParts: string[] = [];
      for (const s of settings.filter(x => x.feature === f.id && x.what)) {
        declIds.push(s.id);
        const p = pairProse(s.what!.en, s.what!.zh);
        enParts.push(p.en);
        zhParts.push(p.zh);
      }
      for (const op of operations.filter(x => x.feature === f.id)) {
        declIds.push(op.id);
        const p = pairProse(op.what.en, op.what.zh);
        enParts.push(p.en);
        zhParts.push(p.zh);
      }
      for (const cmd of commands.filter(x => x.feature === f.id && !declIds.includes(x.id))) {
        declIds.push(cmd.id);
        const p = pairProse(cmd.name.en, cmd.name.zh);
        enParts.push(p.en);
        zhParts.push(p.zh);
      }
      if (declIds.length) {
        const fname = pairProse(f.en, f.zh);
        declaredRows.push({
          id: f.id,
          name: fname,
          decls: declIds,
          descEn: enParts.join(" "),
          descZh: zhParts.join(" "),
        });
      } else {
        missingPlainDecls.push(f.id);
      }
    }
    if (declaredRows.length) {
      en.push("## Plain features", "", "| Feature | Name | Declarations | Description |", "| --- | --- | --- | --- |");
      zh.push("## 无需单独说明的功能", "", "| 功能 | 名称 | 声明项 | 说明 |", "| --- | --- | --- | --- |");
      for (const r of declaredRows) {
        const dEn = r.decls.map(d => `\`${d}\``).join(", ");
        const dZh = r.decls.map(d => `\`${d}\``).join("、");
        en.push(`| \`${r.id}\` | ${r.name.en} | ${dEn} | ${r.descEn} |`);
        zh.push(`| \`${r.id}\` | ${r.name.zh} | ${dZh} | ${r.descZh} |`);
      }
      en.push("");
      zh.push("");
    }
  }

  return { en: en.join("\n"), zh: zh.join("\n") };
}

export async function generateReference(root: string = rootDir): Promise<ReferenceResult> {
  const data = await loadAllData(root);
  const files = new Map<string, string>();
  const putPair = (baseName: string, pair: Words) => {
    files.set(`docs/reference/${baseName}.md`, pair.en);
    files.set(`docs/reference/${baseName}.zh-CN.md`, pair.zh);
  };

  const platformsUnsaidByModule = new Map<string, readonly string[]>();
  let platformsUnsaid = 0;
  for (const [modId, features] of [...data.featuresByModule.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    const counts = platformCounts(features);
    if (counts.unsaidIds.length) {
      platformsUnsaidByModule.set(modId, counts.unsaidIds);
      platformsUnsaid += counts.unsaidIds.length;
    }
  }

  const platformSentencesMissingZh: string[] = [];
  const exceptions = collectPlatformExceptions(data, platformSentencesMissingZh);

  const operationFieldsWithoutSays: string[] = [];
  const operationsWithoutExample: string[] = [];
  const settingsWithoutSays: string[] = [];
  const plainFeaturesWithoutDeclaration: string[] = [];

  putPair("README", renderReadme(data));
  putPair("platforms", renderPlatforms(data, exceptions));
  putPair("errors", renderErrors(data));
  putPair("renamed", renderRenamed(data));
  putPair("words", renderWords(data));

  for (const modId of [...data.pageModules].sort(cmp)) {
    putPair(
      modId,
      renderModule(
        modId,
        data,
        operationFieldsWithoutSays,
        operationsWithoutExample,
        settingsWithoutSays,
        plainFeaturesWithoutDeclaration,
      ),
    );
  }

  for (const plainId of [...data.plainFeatures].sort(cmp)) {
    const modId = plainId.split(".")[0]!;
    if (!data.pageModules.has(modId)) {
      plainFeaturesWithoutDeclaration.push(plainId);
    }
  }

  const kernelRefusalsWithoutBilingualText = [...data.kernelRefusals.entries()]
    .filter(([, words]) => !words)
    .map(([code]) => code)
    .sort(cmp);

  const modulesWithoutContract = data.modules
    .filter(m => !data.contracts.has(m.id))
    .map(m => m.id)
    .sort(cmp);

  const refusalCount = new Set([
    ...data.kernelRefusals.keys(),
    ...[...data.allOperations.values()].flatMap(({ op }) => Object.keys(op.refuses ?? {})),
  ]).size;

  const sortedFiles = new Map([...files.entries()].sort((a, b) => cmp(a[0], b[0])));

  return {
    files: sortedFiles,
    missing: {
      platformsUnsaidByModule,
      platformSentencesMissingZh: platformSentencesMissingZh.sort(cmp),
      plainFeaturesWithoutDeclaration: [...new Set(plainFeaturesWithoutDeclaration)].sort(cmp),
      operationFieldsWithoutSays: operationFieldsWithoutSays.sort(cmp),
      operationsWithoutExample: operationsWithoutExample.sort(cmp),
      settingsWithoutSays: settingsWithoutSays.sort(cmp),
      kernelRefusalsWithoutBilingualText,
      modulesWithoutContract,
    },
    summary: {
      files: sortedFiles.size,
      modules: data.pageModules.size,
      operations: data.allOperations.size,
      commands: data.allCommands.size,
      settings: data.allSettings.size,
      words: data.words.length,
      refusals: refusalCount,
      renamed: data.renamedDeclarations.length + data.droppedSettings.length + data.oldFeatureMappings.length,
      platformsUnsaid,
    },
  };
}

export async function syncReference(root: string = rootDir): Promise<{
  readonly written: readonly string[];
  readonly removed: readonly string[];
  readonly result: ReferenceResult;
}> {
  const result = await generateReference(root);
  const refDir = join(root, "docs", "reference");
  mkdirSync(refDir, { recursive: true });

  const written: string[] = [];
  const removed: string[] = [];

  for (const [rel, content] of result.files) {
    const abs = join(root, ...rel.split("/"));
    const prev = existsSync(abs) ? normalizeNewlines(readFileSync(abs, "utf8")) : null;
    if (prev !== content) {
      writeFileSync(abs, content, "utf8");
      written.push(rel);
    }
  }

  for (const entry of readdirSync(refDir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const rel = `docs/reference/${entry.name}`;
    if (!result.files.has(rel)) {
      rmSync(join(refDir, entry.name));
      removed.push(rel);
    }
  }

  return { written, removed, result };
}

function findLineNumber(fileText: string, needle: string, fallbackNeedle?: string): number {
  const lines = normalizeNewlines(fileText).split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.includes(needle)) return i + 1;
  }
  if (fallbackNeedle) {
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]!.includes(fallbackNeedle)) return i + 1;
    }
  }
  return 1;
}

function stripGuideNonNameText(line: string): string {
  return line
    .replace(/<!--.*?-->/g, " ")
    .replace(/\]\((?:[^()\s]|\([^()\s]*\))*\)/g, "]()")
    .replace(/https?:\/\/[^\s)]+/gi, " ");
}

function extractModuleDottedIds(text: string, knownModules: ReadonlySet<string>): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(CLI_ORBIT_OP)) {
    const id = m[1]!;
    if (knownModules.has(id.split(".")[0]!)) found.add(id);
  }
  for (const m of text.matchAll(DOTTED_ID)) {
    const id = m[1]!;
    const [prefix, suffix] = id.split(".");
    if (!prefix || !suffix) continue;
    if (!knownModules.has(prefix)) continue;
    if (FILE_EXTENSIONS.has(suffix)) continue;
    found.add(id);
  }
  return [...found].sort(cmp);
}

async function packagedModules(root: string): Promise<ReadonlySet<string>> {
  const index = await loadModuleFresh<{ readonly modules: readonly { readonly of: { readonly id: string } }[] }>(
    join(root, "Obsidian", "orbit", "src", "modules", "index.ts"),
  );
  return new Set(index.modules.map(m => m.of.id));
}

/** A contract may land before its module or piece by piece via `toBuild`, so its skill is checked once packaged against both live declarations and its remaining `toBuild` pieces. */
export async function checkDeclaredNames(root: string = rootDir): Promise<readonly DocFault[]> {
  const [data, packaged] = await Promise.all([loadAllData(root), packagedModules(root)]);
  const faults: DocFault[] = [];

  const knownModules = new Set<string>([
    ...data.modules.map(m => m.id),
    ...data.contracts.keys(),
    "ops",
    "orbit",
  ]);
  const declared = new Set<string>([
    ...data.allOperations.keys(),
    ...data.allCommands.keys(),
    ...data.allSettings.keys(),
  ]);
  const explained = new Set<string>([...declared, ...data.allEvents, ...data.allCollections, ...data.featureById.keys()]);
  const planned = new Set<string>(data.allLoadedContracts.flatMap(loaded => loaded.plannedIds));

  for (const loaded of data.allLoadedContracts) {
    const skill = loaded.contract.skill;
    if (!skill || !packaged.has(loaded.contract.id)) continue;
    const rawFile = existsSync(join(root, ...loaded.file.split("/")))
      ? readFileSync(join(root, ...loaded.file.split("/")), "utf8")
      : "";
    const texts: readonly [string, string][] = typeof skill === "string"
      ? [["en", skill]]
      : [["en", skill.en], ["zh", skill.zh]];
    const reported = new Set<string>();
    for (const [lang, body] of texts) {
      for (const id of extractModuleDottedIds(body, knownModules)) {
        if (declared.has(id) || planned.has(id)) continue;
        const key = `${lang}:${id}`;
        if (reported.has(key)) continue;
        reported.add(key);
        faults.push({
          file: loaded.file,
          line: findLineNumber(rawFile, id, "skill:"),
          message: `module "${loaded.contract.id}" note (${lang}) names undeclared "${id}" (not a declared operation, command or setting)`,
          fix: `declare "${id}" or remove it from ${loaded.contract.id}.skill`,
        });
      }
    }
  }

  const checkMarkdownDir = (relDir: string, label: string, names: ReadonlySet<string>, kinds: string) => {
    const absDir = join(root, ...relDir.split("/"));
    if (!existsSync(absDir)) return;
    for (const entry of readdirSync(absDir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const rel = `${relDir}/${entry.name}`;
      const text = readFileSync(join(absDir, entry.name), "utf8");
      let agentCalls = false;
      for (const row of markdown(text)) {
        if (row.mark) continue;
        if (row.heading) agentCalls = /^(?:What an agent can do|Agent 能做什么)$/i.test(row.heading);
        const cleaned = stripGuideNonNameText(row.text);
        for (const id of extractModuleDottedIds(cleaned, knownModules)) {
          if (agentCalls && row.text.startsWith("|") && data.allOperations.get(id)?.op.agent === "never" && !/person only|仅本人/i.test(row.text)) {
            faults.push({
              file: rel,
              line: row.line,
              message: `${label} lists "${id}" among what an agent can do, but only a person may call it`,
              fix: `mark the row "(person only)" / "（仅本人）" or move the operation out of the table in ${rel}`,
            });
          }
          if ((agentCalls && row.text.startsWith("|") ? declared : names).has(id)) continue;
          faults.push({
            file: rel,
            line: row.line,
            message: `${label} names undeclared "${id}" (not a declared ${kinds})`,
            fix: `use a declared ${kinds} ID in ${rel}`,
          });
        }
      }
    }
  };

  checkMarkdownDir("docs/guide", "guide", declared, "operation, command or setting");
  checkMarkdownDir("docs/wiki", "wiki", explained, "operation, command, setting, event, collection or feature");
  checkMarkdownDir("Obsidian/orbit/skills", "skill", declared, "operation, command or setting");

  return faults;
}

export async function checkReferenceStale(root: string = rootDir): Promise<readonly DocFault[]> {
  const result = await generateReference(root);
  const faults: DocFault[] = [];
  const refDir = join(root, "docs", "reference");

  const actualFiles: string[] = [];
  const actualContents = new Map<string, string>();
  if (existsSync(refDir)) {
    for (const entry of readdirSync(refDir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const rel = `docs/reference/${entry.name}`;
      actualFiles.push(rel);
      actualContents.set(rel, readFileSync(join(refDir, entry.name), "utf8"));
    }
  }

  const actualSet = new Set(actualFiles);
  for (const [rel, expected] of result.files) {
    if (!actualSet.has(rel)) {
      const partner = pairOf(rel);
      const partnerNote = actualSet.has(partner) ? ` (partner of ${partner})` : "";
      faults.push({
        file: rel,
        line: 1,
        message: `missing generated reference page${partnerNote}`,
        fix: "run npm run docs:reference",
      });
      continue;
    }
    const current = normalizeNewlines(actualContents.get(rel)!);
    if (current !== expected) {
      const expectedLines = expected.split("\n");
      const currentLines = current.split("\n");
      let diffLine = 1;
      for (let i = 0; i < Math.max(expectedLines.length, currentLines.length); i++) {
        if (expectedLines[i] !== currentLines[i]) {
          diffLine = i + 1;
          break;
        }
      }
      faults.push({
        file: rel,
        line: diffLine,
        message: "generated reference page is stale compared with declarations",
        fix: "run npm run docs:reference",
      });
    }
  }

  for (const rel of actualFiles) {
    if (!result.files.has(rel)) {
      faults.push({
        file: rel,
        line: 1,
        message: "unexpected reference page not produced by declarations",
        fix: "run npm run docs:reference to remove stale files",
      });
    }
  }

  for (const site of pairSites(actualFiles, f => actualContents.get(f)!)) {
    if (site.key.startsWith("missing ") && faults.some(f => f.file === site.key.slice("missing ".length))) continue;
    faults.push({
      file: site.file,
      line: site.line === "end" ? 1 : site.line,
      message: site.note ? `${site.key} (${site.note})` : site.key,
      fix: "run npm run docs:reference",
    });
  }
  for (const rel of actualFiles) {
    for (const site of boldSites(rel, actualContents.get(rel)!)) {
      faults.push({
        file: site.file,
        line: site.line === "end" ? 1 : site.line,
        message: site.key,
        fix: site.note ?? "fix bold punctuation in reference renderer",
      });
    }
  }

  const nameFaults = await checkDeclaredNames(root);
  faults.push(...nameFaults);

  return faults;
}

function isEntryPoint(): boolean {
  if (typeof import.meta.main === "boolean") return import.meta.main;
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(import.meta.filename);
  } catch {
    return false;
  }
}

function printMissingReport(missing: ReferenceMissing): void {
  const unsaidTotal = [...missing.platformsUnsaidByModule.values()].reduce((n, list) => n + list.length, 0);
  console.log(`missing declarations:`);
  console.log(`  platforms not stated: ${unsaidTotal} feature(s) across ${missing.platformsUnsaidByModule.size} module(s)`);
  if (missing.platformsUnsaidByModule.size) {
    const breakdown = [...missing.platformsUnsaidByModule.entries()]
      .map(([mod, ids]) => `${mod}(${ids.length})`)
      .join(", ");
    console.log(`    by module: ${breakdown}`);
  }
  console.log(`  platform differences missing bilingual contract sentence: ${missing.platformSentencesMissingZh.length}`);
  if (missing.platformSentencesMissingZh.length) {
    console.log(`    ${missing.platformSentencesMissingZh.join(", ")}`);
  }
  console.log(`  plain features without bilingual declaration: ${missing.plainFeaturesWithoutDeclaration.length}`);
  console.log(`  operation input/output fields without says: ${missing.operationFieldsWithoutSays.length}`);
  console.log(`  operations without example: ${missing.operationsWithoutExample.length}`);
  console.log(`  settings without says: ${missing.settingsWithoutSays.length}`);
  if (missing.settingsWithoutSays.length) {
    console.log(`    ${missing.settingsWithoutSays.join(", ")}`);
  }
  console.log(`  kernel refusal codes without bilingual text: ${missing.kernelRefusalsWithoutBilingualText.length}`);
  if (missing.kernelRefusalsWithoutBilingualText.length) {
    console.log(`    ${missing.kernelRefusalsWithoutBilingualText.join(", ")}`);
  }
  console.log(`  registered modules without contract: ${missing.modulesWithoutContract.length}`);
}

async function main() {
  const { values } = parseArgs({
    options: {
      check: { type: "boolean", default: false },
      root: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    console.log(`Usage:
  node Obsidian/orbit/scripts/docs/reference.ts            generate docs/reference/*.md and *.zh-CN.md from declarations
  node Obsidian/orbit/scripts/docs/reference.ts --check    verify docs/reference matches declarations and declared names exist`);
    return;
  }
  const root = values.root ? resolve(values.root) : rootDir;
  if (values.check) {
    const faults = await checkReferenceStale(root);
    if (faults.length) {
      console.error(`docs:reference: ${faults.length} fault(s)`);
      for (const f of faults) console.error(`  ${f.file}:${f.line}  ${f.message} — ${f.fix}`);
      process.exitCode = 1;
    } else {
      console.log("docs:reference: ok");
    }
    return;
  }
  const started = performance.now();
  const { written, removed, result } = await syncReference(root);
  const ms = Math.round(performance.now() - started);
  const s = result.summary;
  console.log(
    `docs:reference: ${s.files} files (${s.modules} modules, ${s.operations} operations, ${s.commands} commands, ${s.settings} settings, ${s.words} words, ${s.refusals} error codes, ${s.renamed} renamed/retired) — wrote ${written.length}, removed ${removed.length} (${ms} ms)`,
  );
  printMissingReport(result.missing);
}

if (isEntryPoint()) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  });
}
