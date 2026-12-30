import type { Json, Name, Setting, SettingExplain, Topic, When, Workspace } from "../../contracts/config.ts";
import { same as equalValue } from "../../kernel/index.ts";
import { isOpaqueId } from "../../shared/author.ts";
import { readingsOf } from "../../shared/match/index.ts";
import { asWritten, type Language, type Words } from "../../ui/index.ts";
import { speaksOf } from "./speaks.ts";

export type SettingKind = "flag" | "one" | "whole" | "text" | "list" | "folder-templates";

export interface SettingEnv {
  readonly workspace: Workspace;
  readonly form: "computer" | "phone";
  readonly carrier?: "git" | "obsidian-sync" | null | undefined;
  readonly activeModules?: ReadonlySet<string> | undefined;
}

export const SCOPES: Readonly<Record<"device" | "person" | "team", Name>> = {
  device: { zh: "仅这台设备", en: "This device" },
  person: { zh: "你的所有设备", en: "All your devices" },
  team: { zh: "整个团队", en: "The whole team" },
};

export const toWords = (name: Name): Words => [name.zh, name.en];
export const sayName = (name: Name, language: Language): string => name[language];

export function settingKind(setting: Setting): SettingKind {
  const type = setting.type as { readonly kind?: SettingKind; readonly json?: { readonly type?: string; readonly enum?: readonly string[] } };
  if (type.kind) return type.kind;
  const schema = type.json;
  if (schema?.type === "boolean") return "flag";
  if (schema?.type === "string" && Array.isArray(schema.enum)) return "one";
  if (schema?.type === "integer" || schema?.type === "number") return "whole";
  if (schema?.type === "array") return "list";
  return "text";
}

export { equalValue };

export function isTemplateMap(value: Json): value is Readonly<Record<string, string>> {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.values(value).every(item => typeof item === "string");
}

export function writeSentence(template: string, value: Json, mod = "⌘"): string {
  const items = Array.isArray(value) ? value : [value];
  return template
    .replaceAll("<mod>", mod)
    .replace(/<(n|more|first|text)(?:\|([^|>]*)\|([^>]*))?>/g, (_, part: string, one?: string, many?: string) => {
      const said = part === "first"
        ? items[0]
        : part === "more"
          ? items.length - 1
          : Array.isArray(value)
            ? value.length
            : value;
      return one === undefined ? String(said ?? "") : `${said} ${said === 1 ? one : many}`;
    });
}

/** A value from an old version or another device may have a type or an option that no sentence was written for. */
function isSayable(setting: Setting, value: Json): boolean {
  const kind = settingKind(setting);
  const says = (setting.says ?? {}) as Readonly<Record<string, Name | undefined>>;
  if (kind === "flag") return typeof value === "boolean";
  if (kind === "whole") return typeof value === "number";
  if (kind === "folder-templates") return isTemplateMap(value);
  if (kind === "list") return Array.isArray(value) && value.every(entry => typeof entry === "string");
  return typeof value === "string" && (kind === "one" ? says[value] !== undefined : value.trim() !== "" || says.none !== undefined);
}

export function saysKeyOf(setting: Setting, value: Json): string {
  const kind = settingKind(setting);
  const says = (setting.says ?? {}) as Readonly<Record<string, Name | undefined>>;
  if (kind === "flag") return value ? "on" : "off";
  if (kind === "one") return String(value);
  if (kind === "list" || kind === "folder-templates") {
    const len = Array.isArray(value) ? value.length : isTemplateMap(value) ? Object.keys(value).length : 0;
    return len > 1 ? "some" : len === 1 ? "one" : "none";
  }
  if ((value === 0 || typeof value === "string" && !value.trim()) && says.none) return "none";
  return "some";
}

export interface SplitSentence {
  readonly template: readonly [`${string}{word}${string}`, `${string}{word}${string}`];
  readonly word: Words;
  readonly plain: Name;
}

function splitOne(raw: string, value: Json, mod: string): { readonly template: `${string}{word}${string}`; readonly word: string; readonly plain: string } {
  const start = raw.indexOf("{");
  const end = start >= 0 ? raw.indexOf("}", start + 1) : -1;
  if (start < 0 || end < 0) {
    const word = String(value ?? "");
    const written = writeSentence(raw, value, mod);
    return { template: `${written}{word}`, word, plain: `${written}${word}` };
  }
  const before = writeSentence(raw.slice(0, start), value, mod);
  const word = writeSentence(raw.slice(start + 1, end), value, mod);
  const after = writeSentence(raw.slice(end + 1), value, mod);
  return {
    template: `${before}{word}${after}`,
    word,
    plain: `${before}${word}${after}`,
  };
}

export function splitSentence(setting: Setting, value: Json, mod = "⌘"): SplitSentence {
  const says = (setting.says ?? {}) as Readonly<Record<string, Name | undefined>>;
  const key = saysKeyOf(setting, value);
  const text = value === null ? says.undecided : isSayable(setting, value) ? says[key] : undefined;
  if (!text) {
    const raw = (typeof value === "string" ? value : value === null || value === undefined ? "" : JSON.stringify(value)).trim(), word: Words = raw ? [raw, raw] : ["（空）", "(empty)"];
    return {
      template: [`${setting.name.zh}：{word}。`, `${setting.name.en}: {word}.`],
      word,
      plain: { zh: `${setting.name.zh}：${word[0]}。`, en: `${setting.name.en}: ${word[1]}.` },
    };
  }
  const shown = settingKind(setting) === "folder-templates" && isTemplateMap(value) ? Object.keys(value) : value;
  const zh = splitOne(text.zh, shown, mod);
  const en = splitOne(text.en, shown, mod);
  return {
    template: [zh.template, en.template],
    word: [zh.word, en.word],
    plain: { zh: zh.plain, en: en.plain },
  };
}

function braceWord(raw: string): string {
  const start = raw.indexOf("{");
  const end = start >= 0 ? raw.indexOf("}", start + 1) : -1;
  return start >= 0 && end > start ? raw.slice(start + 1, end) : raw;
}

export interface ChoiceItem {
  readonly id: string;
  readonly label: Words;
  readonly isDefault: boolean;
}

const KEEP_CAP_EN = /^(?:Orbit|Obsidian|Git|GitHub|AlphainO|English|Simplified|Live|Reading|Agent|Human|\{word\})\b/;

function lowercaseLeadEn(text: string): string {
  if (!text || KEEP_CAP_EN.test(text)) return text;
  return text[0]!.toLowerCase() + text.slice(1);
}

export function splitPendingSentence(setting: Setting, value: Json, running?: Json, mod = "⌘"): SplitSentence {
  const split = splitSentence(setting, value, mod);
  if (running !== undefined) {
    const [runZh, runEn] = shortValueOf(setting, running, mod);
    const gap = /^[A-Za-z0-9/]/.test(runZh) ? " " : "";
    const zhTemplate = `当前为${gap}${runZh}，重新启动后${split.template[0]}` as `${string}{word}${string}`;
    const enTemplate = `Currently ${runEn}; after restarting, ${lowercaseLeadEn(split.template[1])}` as `${string}{word}${string}`;
    return {
      template: [zhTemplate, enTemplate],
      word: split.word,
      plain: {
        zh: `当前为${gap}${runZh}，重新启动后${split.plain.zh}`,
        en: `Currently ${runEn}; after restarting, ${lowercaseLeadEn(split.plain.en)}`,
      },
    };
  }
  const zhTemplate = `重新启动后，${split.template[0]}` as `${string}{word}${string}`;
  const enTemplate = `After restarting, ${lowercaseLeadEn(split.template[1])}` as `${string}{word}${string}`;
  return {
    template: [zhTemplate, enTemplate],
    word: split.word,
    plain: {
      zh: `重新启动后，${split.plain.zh}`,
      en: `After restarting, ${lowercaseLeadEn(split.plain.en)}`,
    },
  };
}

export function pendingShortValueOf(setting: Setting, value: Json, mod = "⌘"): Words {
  const [zh, en] = shortValueOf(setting, value, mod);
  return [`${zh}（重启后生效）`, `${en} (after restart)`];
}

export function optionsOf(setting: Setting, env?: SettingEnv): readonly ChoiceItem[] {
  const kind = settingKind(setting);
  const says = (setting.says ?? {}) as Readonly<Record<string, Name | undefined>>;
  if (kind === "flag") {
    const normalId = setting.normal ? "on" : "off";
    const sides = setting.optionWhat && normalId === "off" ? ["off", "on"] as const : ["on", "off"] as const;
    return sides.map(id => {
      const entry = says[id], own = setting.optionName?.[id];
      const label: Words = own ? toWords(own) : entry ? [braceWord(entry.zh), braceWord(entry.en)] : id === "on" ? ["开启", "On"] : ["关闭", "Off"];
      return { id, label, isDefault: id === normalId };
    });
  }
  if (kind === "one") {
    const type = setting.type as { readonly options?: Readonly<Record<string, Name>>; readonly json?: { readonly enum?: readonly string[] } };
    const rawKeys = type.options ? Object.keys(type.options) : (type.json?.enum ?? Object.keys(says));
    const keys = env
      ? rawKeys.filter(id => matchesWhen(setting.optionWhen?.[id], env))
      : rawKeys;
    return keys.map(id => {
      const opt = type.options?.[id];
      const entry = says[id];
      const label: Words = opt ? toWords(opt) : entry ? [braceWord(entry.zh), braceWord(entry.en)] : asWritten(id);
      return { id, label, isDefault: id === String(setting.normal) };
    });
  }
  return [];
}

export function shortValueOf(setting: Setting, value: Json, mod = "⌘"): Words {
  const kind = settingKind(setting);
  if (kind === "flag") {
    const own = setting.optionName?.[value ? "on" : "off"];
    return own ? toWords(own) : value ? ["开", "On"] : ["关", "Off"];
  }
  if (kind === "one") {
    const type = setting.type as { readonly options?: Readonly<Record<string, Name>> };
    const opt = type.options?.[String(value)];
    if (opt) return toWords(opt);
  }
  return splitSentence(setting, value, mod).word;
}

export interface WriteTarget {
  readonly scope: "team" | "person" | "device";
  readonly writable: boolean;
  readonly words: Words;
  readonly readOnlyReason?: Words;
}

export function targetScopeOf(setting: Setting, workspace: Workspace): WriteTarget {
  if (setting.private) return { scope: "person", writable: true, words: ["仅自己可见", "Only you"] };
  if (setting.for === "device") {
    return { scope: "device", writable: true, words: ["只在这台设备上", "On this device only"] };
  }
  if (setting.for === "team" || (workspace.kind === "team" && setting.when?.role === "maintainer")) {
    if (workspace.kind === "team") {
      return {
        scope: "team",
        writable: workspace.role === "maintainer",
        words: ["对整个团队", "For the whole team"],
        ...(workspace.role === "maintainer"
          ? {}
          : { readOnlyReason: ["这项设置对整个团队生效，只能由维护者修改", "This setting counts for the whole team; only a maintainer can change it"] as Words }),
      };
    }
    return { scope: "team", writable: true, words: ["在你的所有设备上", "On all your devices"] };
  }
  return { scope: "person", writable: true, words: ["在你的所有设备上", "On all your devices"] };
}

export function scopeWords(setting: Setting, workspace: Workspace): Words {
  return targetScopeOf(setting, workspace).words;
}

function formatDay(at: number, language: Language): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return language === "zh" ? `${month} 月 ${day} 日` : `${day} ${months[month - 1]}`;
}

export { settingLockAllowed as canLockValue } from "../../kernel/index.ts";

export function lockWords(
  explain: SettingExplain,
  options?: { readonly canUnlock?: boolean; readonly value?: Words },
): Words | undefined {
  if (!explain.locked) return undefined;
  const wrote = explain.wrote;
  const raw = wrote?.by.name;
  const who = raw && !isOpaqueId(raw, [wrote.by.id, wrote.device]) ? raw : undefined;
  if (options?.canUnlock) {
    const val = options.value;
    if (who && val) {
      return [
        `维护者 ${who} 已为团队锁定为「${val[0]}」`,
        `Maintainer ${who} locked this for the team to “${val[1]}”`,
      ];
    }
    if (val) {
      return [
        `已为团队锁定为「${val[0]}」`,
        `Locked for the team to “${val[1]}”`,
      ];
    }
    if (who) {
      return [
        `维护者 ${who} 已为团队锁定这项设置`,
        `Maintainer ${who} locked this setting for the team`,
      ];
    }
    return ["这项设置已为团队锁定", "Locked for the team"];
  }
  if (who && wrote?.at) {
    return [
      `${who}在 ${formatDay(wrote.at, "zh")} 为整个团队定下，可以请对方修改`,
      `${who} set this for the whole team on ${formatDay(wrote.at, "en")}; ask them to change it`,
    ];
  }
  if (who) {
    return [
      `${who}为整个团队定下，可以请对方修改`,
      `${who} set this for the whole team; ask them to change it`,
    ];
  }
  return ["这项设置由团队定下，可以请维护者修改", "Set by the team; ask a maintainer to change it"];
}

export function teamSuggestionWords(setting: Setting, explain: SettingExplain, mod = "⌘"): Words | undefined {
  if (explain.locked || explain.team === undefined || equalValue(explain.team, explain.value)) return undefined;
  const suggested = shortValueOf(setting, explain.team, mod);
  return [`团队建议：${suggested[0]}`, `The team suggests: ${suggested[1]}`];
}

/** What the team layer holds of a setting that each person may still set for himself; nothing while it is locked, for then the lock is the team's word. */
export function teamValueOf(explain: SettingExplain): Json | undefined {
  return explain.locked ? undefined : explain.from === "team" ? explain.value : explain.team;
}

export function teamSetWords(setting: Setting, explain: SettingExplain, mod = "⌘"): Words {
  const value = shortValueOf(setting, explain.value, mod);
  return [`已为团队设定为「${value[0]}」`, `Set for the team to “${value[1]}”`];
}

export function foreignEditWords(setting: Setting, explain: SettingExplain, mod = "⌘", me?: string): Words {
  const val = shortValueOf(setting, explain.value, mod);
  if (me && explain.wrote?.by.id === me) {
    return [`你在别处刚改成了：${val[0]}`, `You just changed this elsewhere to: ${val[1]}`];
  }
  const raw = explain.wrote?.by.name;
  const who = raw && !isOpaqueId(raw, [explain.wrote.by.id, explain.wrote.device]) ? raw : undefined;
  if (who) return [`${who}刚改成了：${val[0]}`, `${who} just changed this to: ${val[1]}`];
  return [`另一台设备刚改成了：${val[0]}`, `Another device just changed this to: ${val[1]}`];
}

export function canReset(setting: Setting, explain: SettingExplain): boolean {
  if (explain.locked) return false;
  if (explain.reset !== undefined) return true;
  if (explain.from === "person" || explain.from === "device") return true;
  if (explain.from === "team" && (setting.for === "team" || setting.when?.role === "maintainer")) return !equalValue(explain.value, setting.normal);
  return false;
}

export function isChanged(setting: Setting, explain: SettingExplain): boolean {
  if (explain.locked) return false;
  if (explain.from === "person" || explain.from === "device") {
    const inherited = explain.team !== undefined ? explain.team : setting.normal;
    return !equalValue(explain.value, inherited) || !equalValue(explain.value, setting.normal);
  }
  if (explain.from === "team" && (setting.for === "team" || setting.when?.role === "maintainer")) {
    return !equalValue(explain.value, setting.normal);
  }
  return false;
}

export function writeScopeOf(setting: Setting, workspace: Workspace): "team" | "person" | "device" {
  return targetScopeOf(setting, workspace).scope;
}

export function matchesWhen(when: When | undefined, env: SettingEnv): boolean {
  if (!when) return true;
  if (when.workspace && when.workspace !== env.workspace.kind) return false;
  if (when.device && when.device !== env.form) return false;
  if (when.carrier && env.carrier !== undefined && when.carrier !== env.carrier) return false;
  if (when.role === "maintainer" && (env.workspace.kind !== "team" || env.workspace.role !== "maintainer")) return false;
  if (when.module && env.activeModules && !env.activeModules.has(when.module.id)) return false;
  return true;
}

const COMMON_READING: Readonly<Record<string, string>> = {
  么: "me", 其: "qi", 区: "qu", 单: "dan", 南: "nan", 合: "he", 夹: "jia", 尺: "chi", 屏: "ping", 嵌: "qian",
  底: "di", 弹: "tan", 强: "qiang", 折: "zhe", 提: "ti", 期: "qi", 派: "pai", 浅: "qian", 粘: "zhan", 系: "xi",
  络: "luo", 缩: "suo", 行: "xing", 说: "shuo", 读: "du", 调: "tiao", 转: "zhuan", 适: "shi", 齐: "qi",
};
const ALT_READING: Readonly<Record<string, string>> = {
  行: "hang", 重: "zhong", 调: "diao", 长: "zhang", 弹: "dan", 省: "xing", 藏: "zang",
};

export function aliasesOf(setting: Pick<Setting, "name" | "words" | "replaces"> & { readonly what?: Name }): readonly string[] {
  const out = new Set([setting.what?.zh, setting.what?.en].filter((one): one is string => Boolean(one)));
  for (const { zh, en } of [setting.name, ...setting.words ?? []]) {
    if (zh) out.add(zh);
    if (en) out.add(en);
    for (const word of zh.match(/\p{Script=Han}+/gu) ?? []) {
      const chars = Array.from(word);
      const primary = chars.map(char => COMMON_READING[char] ?? readingsOf(char)[0] ?? char);
      out.add(primary.join(""));
      out.add(primary.map(one => one[0]).join(""));
      if (chars.some(char => char in ALT_READING)) {
        const alt = chars.map((char, i) => ALT_READING[char] ?? primary[i]!);
        out.add(alt.join(""));
        out.add(alt.map(one => one[0]).join(""));
      }
    }
  }
  for (const old of setting.replaces ?? []) {
    const tail = (typeof old === "string" ? old : old.key).split("/").at(-1);
    if (tail) out.add(tail);
  }
  return [...out];
}

/** One line from the topics of what stands there, in their order. */
export function lineOf(topics: readonly Topic[], here: readonly string[]): Name {
  const said = topics.filter(topic => !topic.of || here.some(id => speaksOf(topic, id)));
  if (!said.length) return { zh: "", en: "" };
  const joined = (words: readonly string[], comma: string, and: string) => words.length > 1 ? words.slice(0, -1).join(comma) + and + words.at(-1) : words[0]!;
  const en = joined(said.map(one => one.en), ", ", " and ");
  return { zh: joined(said.map(one => one.zh), "、", "和").replace(/和(?=\w)/, "和 ") + "。", en: en[0]!.toUpperCase() + en.slice(1) + "." };
}
