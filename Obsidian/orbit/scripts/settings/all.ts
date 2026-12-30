import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { JsonSchema, Setting } from "../../src/kernel/index.ts";
import { modules } from "../../src/modules/index.ts";
import { readTests } from "../registry/check.ts";
import { discoverTestFiles } from "../test-files.ts";
import type { RegisterSetting } from "../check-settings.ts";

export const installed = new Set(modules.map(({ of }) => of.id));
export const declared: readonly Setting[] = modules.flatMap(({ of }) => Array.isArray(of.settings) ? of.settings : []);
const root = resolve(import.meta.dirname, "../..");

let tested: ReadonlySet<string> | undefined;
export function testedFeatures() {
  if (!tested) {
    const files = discoverTestFiles(root).map(testFile => ({ testFile, source: readFileSync(resolve(root, testFile), "utf8") }));
    const { tests, errors } = readTests(files);
    if (errors.length) throw new Error(errors.join("\n"));
    tested = new Set(tests.keys());
  }
  return tested;
}

function describe(schema: JsonSchema, option: Setting): RegisterSetting["type"] {
  if (schema.type === "boolean") return { kind: "flag" };
  if (Array.isArray(schema.enum)) return { kind: "one", options: option.type.options ?? {} };
  if (schema.type === "integer") return { kind: "whole", min: Number(schema.minimum), max: Number(schema.maximum) };
  if (schema.type === "string") {
    const { multiline, placeholder } = option.type as Setting["type"] & Pick<RegisterSetting["type"], "multiline" | "placeholder">;
    return { kind: "text", max: Number(schema.maxLength), ...multiline && { multiline }, ...placeholder && { placeholder } };
  }
  if ("kind" in option.type && option.type.kind === "folder-templates") {
    return {
      kind: "folder-templates", max: Number(schema.maxProperties),
      names: describe(schema.propertyNames as JsonSchema, option), of: describe(schema.additionalProperties as JsonSchema, option),
    };
  }
  if (schema.type === "array") return { kind: "list", of: describe(schema.items as JsonSchema, option), max: Number(schema.maxItems) };
  if (Array.isArray(schema.anyOf) && schema.anyOf.length === 2 && schema.anyOf[0]?.type === "string" && schema.anyOf[1]?.type === "null") {
    return { ...describe(schema.anyOf[0], option), nullable: true };
  }
  throw new Error(`${option.id}: no settings control for ${JSON.stringify(schema)}`);
}

export function rowOf(option: Setting): RegisterSetting {
  const [page = "", group = ""] = (option.at ?? "").split("/");
  const replaces = (option.replaces ?? []).map(({ key }) => {
    const match = /^(team|personal)\/([^/]+)\/setting\/(.+)$/.exec(key);
    if (!match) throw new Error(`${option.id}: invalid old setting key ${key}`);
    const edition = match[1]!, plugin = match[2]!, field = match[3]!;
    if (key === "team/orbit-identity/setting/team.tieBreaker") return { edition, plugin, key: "tieBreaker" };
    const nested = plugin === "orbit-board" && field === "rosterSource" ||
      (plugin === "orbit-board" || plugin === "orbit-personal") && (field === "watchedFolders" || field === "excludedFolders");
    return { edition, plugin, key: nested ? "scope." + field : field };
  });
  return {
    ...option, page, group, replaces, type: describe(option.type.json, option),
    words: option.words ?? [],
    says: Object.fromEntries(Object.entries(option.says ?? {}).flatMap(([key, words]) => words ? [[key, words]] : [])),
  };
}

export function pendingSettings(): RegisterSetting[] {
  return readFileSync(resolve(import.meta.dirname, "register.jsonl"), "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line));
}

export const pageDeclared: readonly Setting[] = declared.filter(setting => setting.at !== undefined || setting.order !== undefined);

export function allSettings(): RegisterSetting[] {
  return [...pendingSettings(), ...pageDeclared.map(rowOf)];
}
