import type { RegisterSetting } from "../check-settings.ts";
import { pendingSettings } from "./all.ts";

function typeCode(type: RegisterSetting["type"]): string {
  switch (type.kind) {
    case "flag": return "flag()";
    case "one": return `one(${JSON.stringify(type.options)})`;
    case "whole": return `whole(${type.min}, ${type.max})`;
    case "text": return `text(${type.max})`;
    case "list": return `list(${typeCode(type.of!)}, ${type.max})`;
    case "folder-templates": return `{ ...named(${typeCode(type.of!)}, ${type.max}, ${typeCode(type.names!)}), kind: "folder-templates" as const, max: ${type.max} }`;
  }
}

export function declaration(row: RegisterSetting, order: number) {
  const { id, feature, page, group, type, replaces, fromOld, why, does, waits, ...fields } = row;
  const keys = replaces.flatMap(({ edition, plugin, key }) => (edition === "both" ? ["team", "personal"] : [edition])
    .map(line => ({ key: `${line}/${plugin}/setting/${key}` })));
  const spec = { id, feature, at: `${page}/${group}`, order, ...fields, ...keys.length && { replaces: keys } };
  return `setting({\n${Object.entries(spec).map(([key, value]) => `  ${key}: ${JSON.stringify(value)},`).join("\n")}\n  type: ${typeCode(type)},\n})`;
}

export function declarations(module: string, rows = pendingSettings()): string {
  const order = new Map<string, number>(), result: string[] = [];
  for (const row of rows) {
    const place = `${row.page}/${row.group}`, at = (order.get(place) ?? 0) + 10;
    order.set(place, at);
    if (row.id.startsWith(module + ".")) result.push(declaration(row, at));
  }
  if (!result.length) throw new Error(`No pending settings for ${module}`);
  return result.join(",\n");
}

if (import.meta.main) {
  if (!process.argv[2]) throw new Error("Use node scripts/settings/code.ts <module>");
  console.log(declarations(process.argv[2]));
}
