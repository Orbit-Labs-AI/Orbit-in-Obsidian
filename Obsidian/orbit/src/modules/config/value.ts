import type { Json, Name, Setting } from "../../contracts/config.ts";
import type { PlainKind, Words } from "../../ui/index.ts";
import { settingKind } from "./sentence.ts";

type Limits = {
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly multiline?: boolean;
  readonly placeholder?: Name;
  readonly of?: { readonly max?: number };
  readonly json?: { readonly minimum?: number; readonly maximum?: number; readonly maxLength?: number; readonly maxItems?: number; readonly items?: { readonly maxLength?: number } };
};
const typeOf = (setting: Setting) => setting.type as Limits;

export const rangeOf = (setting: Setting) => {
  const { min, max, step, json } = typeOf(setting);
  const usual = Number(setting.normal) || 0;
  return { min: min ?? json?.minimum ?? 0, max: max ?? json?.maximum ?? 100, step: step ?? (usual >= 500 ? 50 : usual >= 100 ? 10 : usual >= 10 ? 5 : 1) };
};
/** The unit of a number, as the register writes it behind the number. */
export function unitOf(setting: Setting): { readonly many: Words; readonly one?: Words } | undefined {
  const { unit } = setting.type as { readonly unit?: Name };
  if (unit) return { many: [unit.zh, unit.en] };
  const some = (setting.says as { readonly some?: Name } | undefined)?.some;
  if (!some) return undefined;
  const after = (words: string) => /\{[^}]*?<n[^>]*>\s*([^}]*)\}\s*([^\s，。,.{]*)/.exec(words), zh = after(some.zh), words = /<n\|([^|>]+)\|([^>]+)>/.exec(some.en), en = after(some.en);
  const own = (zh?.[1] || /^(?:个文件|个|项|条|次|天|秒|分钟|小时|像素|行|字)/.exec(zh?.[2] ?? "")?.[0] || "").trim();
  if (!own) return undefined;
  return words ? { many: [own, words[2]!], one: [own, words[1]!] } : { many: [own, (en?.[1] || own).trim()] };
}
const lengthOf = (setting: Setting) => typeOf(setting).max ?? typeOf(setting).json?.maxLength ?? 2_000;
export const entriesOf = (setting: Setting) => {
  const { max, of, json } = typeOf(setting);
  return { max: max ?? json?.maxItems ?? 100, length: of?.max ?? json?.items?.maxLength ?? 200 };
};

/** The register says that a text may be empty by having a sentence for it. */
export const mayBeEmpty = (setting: Setting) => settingKind(setting) === "text" && Boolean((setting.says as { readonly none?: Name } | undefined)?.none);

export function textKindOf(setting: Setting): PlainKind {
  if (typeOf(setting).multiline) return setting.id.endsWith("-css") ? "code" : "multiline";
  if (/address|url/.test(setting.id)) return "url";
  return /path|program|folder|note/.test(setting.id) ? "path" : "literal";
}

/** What is stored when somebody has typed this. */
export function readTyped(setting: Setting, raw: string): Json {
  if (settingKind(setting) === "whole") return Number(raw);
  return typeOf(setting).multiline && raw.trim() ? raw : raw.trim();
}

/** Why it isn't saved, or nothing when it can be. */
export function problemOf(setting: Setting, raw: string): Words | undefined {
  if (settingKind(setting) === "whole") {
    const { min, max } = rangeOf(setting), value = Number(raw);
    if (!raw.trim()) return [`不能留空，请填 ${min} 到 ${max} 之间的整数。`, `This can't be empty. Enter a whole number from ${min} to ${max}.`];
    if (!Number.isInteger(value) || value < min || value > max) return [`请填 ${min} 到 ${max} 之间的整数。`, `Enter a whole number from ${min} to ${max}.`];
    return undefined;
  }
  const type = setting.type;
  if ("check" in type && type.says && !type.check(raw).ok) return [type.says.zh, type.says.en];
  const text = String(readTyped(setting, raw)), max = lengthOf(setting);
  if (!text && !mayBeEmpty(setting)) return ["不能留空，所以没有保存。", "This can't be empty, so it wasn't saved."];
  if (text.length > max) return [`最多 ${max} 个字符，现在有 ${text.length} 个，所以没有保存。`, `At most ${max} characters. This has ${text.length}, so it wasn't saved.`];
  return undefined;
}
