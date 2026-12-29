export const CJK_RE = /[\u2E80-\u2FDF\u3000-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7FF\uF900-\uFAFF\uFE10-\uFE1F\uFE30-\uFE4F\uFF00-\uFFEF]|[\uD840-\uD88F][\uDC00-\uDFFF]/;

const MAC_CJK = ["PingFang SC", "PingFang TC", "Hiragino Sans", "Apple SD Gothic Neo"] as const;
const CJK = [
  "PingFang SC|苹方", "Songti SC|宋体", "Heiti SC|黑体",
  "Kaiti SC|楷体", "STFangsong|仿宋", "Source Han Sans SC|思源黑体",
  "Source Han Serif SC|思源宋体", "Noto Sans CJK SC", "Noto Serif CJK SC",
  "Noto Sans SC", "WenQuanYi Micro Hei|文泉驿微米黑", "WenQuanYi Zen Hei|文泉驿正黑",
  "LXGW WenKai|霞鹜文楷", "Microsoft YaHei|微软雅黑", "SimSun|宋体",
  "SimHei|黑体", "KaiTi|楷体", "FangSong|仿宋",
  "PingFang TC|蘋方", "Hiragino Sans", "Hiragino Mincho ProN",
  "Yu Gothic", "Apple SD Gothic Neo", "Malgun Gothic",
];
const LATIN = ["Times New Roman", "Georgia", "Palatino", "Charter", "Helvetica Neue", "Avenir Next", "Arial", "Segoe UI"];
const installed = new WeakMap<Document, Set<string>>();

export function qStr(value: unknown): string {
  return '"' + String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "\\a ") + '"';
}

const FONT_KEYWORD = /^(serif|sans-serif|monospace|cursive|fantasy|math|emoji|system-ui|ui-[a-z-]+|-apple-system|BlinkMacSystemFont)$/i;

export function fontList(input: unknown): string {
  return String(input || "")
    .replace(/[;{}<>]/g, "")
    .split(",")
    .map(item => item.trim())
    .filter(Boolean)
    .map(item => (/^(['"]).*\1$/.test(item) || FONT_KEYWORD.test(item) ? item : qStr(item.replace(/["']/g, "").trim())))
    .join(", ");
}

function availableFonts(doc: Document): Set<string> {
  const cached = installed.get(doc);
  if (cached) return cached;
  const found = new Set<string>();
  const ctx = doc.createElement("canvas").getContext?.("2d");
  if (!ctx) return found;
  const width = (font: string) => {
    ctx.font = "72px " + font;
    return ctx.measureText("mmmmmmmmlli0123 中文字体測試あア한").width;
  };
  const bases = ["monospace", "serif"].map(base => ({ base, size: width(base) }));
  for (const entry of [...CJK, ...LATIN]) {
    const family = entry.split("|")[0]!;
    if (bases.some(({ base, size }) => width(qStr(family) + "," + base) !== size)) found.add(family);
  }
  installed.set(doc, found);
  return found;
}

export function fontChoices(cjkOnly: boolean, doc = globalThis.document): [string, string][] {
  if (!doc) return [];
  const found = availableFonts(doc);
  const choices: [string, string][] = [];
  for (const entry of cjkOnly ? CJK : [...CJK, ...LATIN]) {
    const [family = "", label] = entry.split("|");
    if (found.has(family)) choices.push([qStr(family), label ? family + " (" + label + ")" : family]);
  }
  return choices;
}

function macFamilies(languages: readonly string[]): string {
  const lang = languages.find(code => /^(zh|ja|ko)/i.test(code))?.toLowerCase() ?? "";
  const first = /^zh-(tw|hant)/.test(lang) ? "PingFang TC"
    : /^zh-(hk|mo)/.test(lang) ? "PingFang HK"
    : lang.startsWith("ja") ? "Hiragino Sans"
    : lang.startsWith("ko") ? "Apple SD Gothic Neo"
    : "PingFang SC";
  return [first, ...MAC_CJK.filter(item => item !== first)].map(qStr).join(", ");
}

export function cjkFallbackFonts(
  custom: unknown,
  isMacOS: boolean,
  languages = globalThis.navigator?.languages,
  doc = globalThis.document,
): string {
  const configured = fontList(custom);
  if (isMacOS) return configured || macFamilies(languages?.length ? languages : [globalThis.navigator?.language ?? ""]);
  const stack = new Set(configured ? configured.split(", ") : []);
  for (const [name] of fontChoices(true, doc)) stack.add(name);
  return [...stack].join(", ");
}
