import type { PdfSettings } from "../../../platform/export-adapter.ts";
import { MARGINS, MAX_PAGE_MM, PAPER, clamp, isMarginPreset, isPaperPreset } from "./settings.ts";

export const PX = 96 / 25.4;
export const PRINTED_LINE_PX = 1;

export const CJK_RE = /[\u2E80-\u2FDF\u3000-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7FF\uF900-\uFAFF\uFE10-\uFE1F\uFE30-\uFE4F\uFF00-\uFFEF]|[\uD840-\uD88F][\uDC00-\uDFFF]/;

export const MAC_CJK: readonly string[] = Object.freeze([
  '"PingFang SC"',
  '"PingFang TC"',
  '"Hiragino Sans"',
  '"Apple SD Gothic Neo"',
]);

export type FontEntry = readonly [family: string, label: string, cjk: 0 | 1];

export const FONTS: readonly FontEntry[] = Object.freeze([
  ..."PingFang SC|苹方,Songti SC|宋体,Heiti SC|黑体,Kaiti SC|楷体,STFangsong|仿宋,Source Han Sans SC|思源黑体,Source Han Serif SC|思源宋体,Noto Sans CJK SC,Noto Serif CJK SC,LXGW WenKai|霞鹜文楷,Microsoft YaHei|微软雅黑,SimSun|宋体,SimHei|黑体,KaiTi|楷体,FangSong|仿宋,PingFang TC|蘋方,Hiragino Sans,Hiragino Mincho ProN,Yu Gothic,Apple SD Gothic Neo,Malgun Gothic"
    .split(",")
    .map((entry): FontEntry => {
      const [family = "", label = ""] = entry.split("|");
      return [family, label ? family + " (" + label + ")" : family, 1];
    }),
  ..."Times New Roman,Georgia,Palatino,Charter,Helvetica Neue,Avenir Next,Arial,Segoe UI"
    .split(",")
    .map((family): FontEntry => [family, family, 0]),
]);

export const MATH_SEL = "span.math, div.math, mjx-container";
export const PENDING = 'span.math:not(.is-loaded),div.math:not(.is-loaded),.internal-embed:not(.is-loaded),pre:not(.frontmatter)>code[class*="language-"]:not(.is-loaded)';

export const ICONS: Readonly<Record<string, string>> = Object.freeze({
  text: "text",
  multitext: "list",
  number: "binary",
  checkbox: "check-square",
  date: "calendar",
  datetime: "clock",
  tags: "tags",
  aliases: "forward",
});

const TOK = String.raw`\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`;

export const SCAFFOLD = [
  "app-container",
  "horizontal-main-container",
  "workspace",
  "workspace-split mod-vertical mod-root",
  "workspace-tabs mod-active mod-top",
  "workspace-tab-container",
  "workspace-leaf mod-active",
]
  .map((cls, i) => "<div" + (i ? "" : ' id="p"') + ' class="' + cls + ' pw">')
  .join("")
  + '<div class="workspace-leaf-content pw" data-type="markdown" data-mode="preview"><div class="view-content pw"></div></div>'
  + "</div>".repeat(7);

export const BASE_CSS = [
  "html,body,.pw,#p .pv{height:auto;min-height:0;width:auto;margin:0;padding:0;overflow:visible;contain:none;position:static;background:none}",
  "html,body,.pw,#p .markdown-preview-sizer{max-width:none;width:auto;min-height:0;margin:0;padding:0}",
  "body{print-color-adjust:exact}*,*::before,*::after{animation:none;transition:none}::-webkit-scrollbar{display:none}",
  ".pw,#p :is(.pv,.markdown-preview-sizer){display:block}.pw,#p .pv{max-height:none;border:0}",
  ".pw{min-width:0;outline:0;box-shadow:none;transform:none;filter:none;opacity:1;flex:none;visibility:visible;clip-path:none;mask-image:none}",
  "#p{&.pw{display:flow-root;overflow-x:clip;overflow-y:visible;overflow-clip-margin:1px}.pv{scrollbar-gutter:auto}",
  ":is(.copy-code-button,.heading-collapse-indicator,.list-collapse-indicator,.markdown-embed-link,.file-embed-link,.edit-block-button,.mod-footer,.metadata-add-button,.metadata-property-warning-icon,.multi-select-pill-remove-button,.multi-select-input,.table-col-drag-handle,.table-row-drag-handle,.table-col-btn,.table-row-btn,.bases-toolbar-item:not(.bases-toolbar-views-menu,.bases-toolbar-result-count),pre.frontmatter,.pp .collapse-indicator,.orbit-card__retry,.tweet-card__retry),&.nt .pt,&.np .pp{display:none}",
  ".el-table{display:flow-root}:is(.el-table,.table-wrapper){overflow:visible;mask-image:none}:is(pre,.markdown-embed,.markdown-embed-content,.callout-content,.math-block,.mermaid){overflow:visible;max-height:none}",
  ".markdown-embed-content>.markdown-preview-view{overflow:visible;height:auto}.mermaid>svg{height:auto;max-width:100%}&.wc :is(pre,pre>code){white-space:pre-wrap;overflow-wrap:anywhere}",
  ".pp .multi-select-pill-content{margin-inline-end:var(--pill-padding-x)}:is(img,video){max-width:100%}:is(h1,h2,h3,h4,h5,h6,.el-h1,.el-h2,.el-h3,.el-h4,.el-h5,.el-h6,.mod-header,.markdown-embed-title){break-after:avoid}",
  "&.sg .pd+.pd{margin-top:3em}&.bhr:not(.sg) .markdown-preview-sizer>.el-hr{height:0;margin:0;padding:0;overflow:hidden;visibility:hidden}}",
]
  .join("")
  .replace(/([^;}])([;}])/g, "$1!important$2")
  + "\n#p{img:not([height]){height:auto}:is(p,li){orphans:2;widows:2}:is(h1,h2,h3,h4,h5,h6,.inline-title,.markdown-embed-title),&.av :is(img,video,canvas,figure,tr,pre,.callout,.math-block,.mermaid,.image-embed){break-inside:avoid}&:not(.sg){.pd+.pd{break-before:page}:is(.page-break,.pagebreak,.pdf-page-break){break-after:page}}&.bh1:not(.sg) .markdown-preview-sizer>.el-h1:not(.pf),&.bh2:not(.sg) .markdown-preview-sizer>.el-h2:not(.pf){break-before:page}&.bhr:not(.sg) .markdown-preview-sizer>.el-hr{break-after:page}}";

export function num(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : parseFloat(String(value));
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function mm(value: number): string {
  return String(Math.round(value * 1000) / 1000) + "mm";
}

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

export function normH(value: unknown): string {
  return String(value || "").replace(/[#|^:%[\]]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

export function dirOf(url: unknown): string {
  const clean = String(url || "").split(/[?#]/)[0] ?? "";
  return clean.slice(0, clean.lastIndexOf("/") + 1);
}

export function rebaseUrls(css: string, base: string): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (full, _quote, rawUrl: string) => {
    if (/^(data:|blob:|https?:|app:|file:|capacitor:|about:|#)/i.test(rawUrl)) return full;
    try {
      return 'url("' + new URL(rawUrl, base).href + '")';
    } catch {
      return full;
    }
  });
}

export interface TemplateVars {
  readonly title: string;
  readonly date: string;
  readonly time: string;
  readonly vault: string;
}

export function tplContent(template: unknown, vars: TemplateVars): string | null {
  const source = String(template || "");
  if (!source.trim()) return null;
  const out: string[] = [];
  let cursor = 0;
  for (const match of source.matchAll(/\{\{\s*(page|pages|title|date|time|vault)\s*\}\}/gi)) {
    const idx = match.index ?? 0;
    if (idx > cursor) out.push(qStr(source.slice(cursor, idx)));
    const key = (match[1] ?? "").toLowerCase();
    if (key === "page" || key === "pages") {
      out.push("counter(" + key + ")");
    } else {
      const value = key === "title" ? vars.title : key === "date" ? vars.date : key === "time" ? vars.time : vars.vault;
      out.push(qStr(value));
    }
    cursor = idx + match[0].length;
  }
  if (cursor < source.length) out.push(qStr(source.slice(cursor)));
  return out.join(" ");
}

export interface PageRangeResult {
  readonly ok: boolean;
  readonly ranges: readonly (readonly [number, number])[];
  readonly text: string;
  readonly count: number;
}

export function parsePageRange(input: unknown, total: number): PageRangeResult {
  const bad: PageRangeResult = { ok: false, ranges: [], text: "", count: 0 };
  const text = String(input || "")
    .normalize("NFKC")
    .replace(/[、;]/g, ",")
    .replace(/[–—~〜至到]/g, "-")
    .replace(/\s+/g, "");
  if (!text) return { ok: true, ranges: [], text: "", count: total };

  const parsed: [number, number][] = [];
  for (const part of text.split(",")) {
    if (!part) continue;
    const match = /^(\d*)(-?)(\d*)$/.exec(part);
    if (!match || (!match[1] && !match[3])) return bad;
    const start = match[1] ? Number(match[1]) : 1;
    const end = match[2] ? (match[3] ? Number(match[3]) : total > 0 ? total : Infinity) : start;
    if (start < 1 || end < start || (total > 0 && start > total)) return bad;
    parsed.push([start, total > 0 ? Math.min(end, total) : end]);
  }
  if (!parsed.length) return { ok: true, ranges: [], text: "", count: total };

  parsed.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [parsed[0]!];
  for (const range of parsed.slice(1)) {
    const last = merged[merged.length - 1]!;
    if (range[0] <= last[1] + 1) last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
  }
  if (total > 0 && merged.length === 1 && merged[0]![0] === 1 && merged[0]![1] === total) {
    return { ok: true, ranges: [], text: "", count: total };
  }
  return {
    ok: true,
    ranges: merged,
    text: merged.map(([a, b]) => (a === b ? String(a) : Number.isFinite(b) ? a + "-" + b : a + "-")).join(", "),
    count: merged.some(([, b]) => !Number.isFinite(b)) ? 0 : merged.reduce((sum, [a, b]) => sum + b - a + 1, 0),
  };
}

export interface PageGeometry {
  readonly single: boolean;
  readonly width: number;
  readonly height: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
  readonly scale: number;
  readonly layoutWidth: number;
  pageHeight: number;
}

export function computeGeometry(settings: PdfSettings, noteWidth: number): PageGeometry {
  const single = settings.pageSize === "Single";
  const custom = settings.pageSize === "Custom" || single;
  const preset = isPaperPreset(settings.pageSize) ? PAPER[settings.pageSize] : PAPER.A4;
  let width = custom ? clamp(num(settings.customWidth, 210), 30, 3000) : preset[0];
  let height = custom ? clamp(num(settings.customHeight, 297), 30, MAX_PAGE_MM) : preset[1];
  if (!custom && settings.landscape) {
    const swap = width;
    width = height;
    height = swap;
  }
  const [mt, mr, mb, ml] = isMarginPreset(settings.margin)
    ? MARGINS[settings.margin]
    : [num(settings.marginTop, 20), num(settings.marginRight, 18), num(settings.marginBottom, 20), num(settings.marginLeft, 18)];
  const maxSide = Math.max(0, (width - 20) / 2);
  const maxEnd = Math.max(0, (height - 20) / 2);
  const top = clamp(mt, 0, maxEnd);
  const right = clamp(mr, 0, maxSide);
  const bottom = clamp(mb, 0, maxEnd);
  const left = clamp(ml, 0, maxSide);
  const contentPx = (width - left - right) * PX;
  const scale = clamp(
    settings.zoomMode === "match" && noteWidth > 0 ? contentPx / noteWidth : num(settings.scale, 100) / 100,
    0.1,
    2,
  );
  return {
    single,
    width,
    height,
    top,
    right,
    bottom,
    left,
    scale,
    layoutWidth: contentPx / scale,
    pageHeight: height,
  };
}

export function fitZoom(room: number, widthAt: (zoom: number) => number): number {
  let zoom = 1;
  for (let i = 0; i < 4 && zoom > 0.2; i++) {
    const width = widthAt(zoom);
    if (width <= room) break;
    zoom = Math.max(0.2, Math.floor((zoom * room) / width * 1000) / 1000);
  }
  widthAt(zoom);
  return zoom;
}

export function cjkFallbackFonts(custom: unknown, isMacOS: boolean, languages?: readonly string[]): string {
  const configured = fontList(custom);
  if (configured) return configured;
  if (!isMacOS) return "";
  let first = MAC_CJK[0]!;
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const langs = languages ?? (nav?.languages?.length ? nav.languages : [nav?.language || ""]);
  for (const lang of langs) {
    const code = String(lang).toLowerCase();
    const hit = /^zh-(tw|hant)/.test(code)
      ? MAC_CJK[1]!
      : /^zh-(hk|mo)/.test(code)
        ? '"PingFang HK"'
        : /^ja/.test(code)
          ? MAC_CJK[2]!
          : /^ko/.test(code)
            ? MAC_CJK[3]!
            : /^zh/.test(code)
              ? first
              : "";
    if (hit) {
      first = hit;
      break;
    }
  }
  return [first, ...MAC_CJK.filter(item => item !== first)].join(", ");
}

let cachedInstalledFonts: FontEntry[] | null = null;

export function resetInstalledFontCache(): void {
  cachedInstalledFonts = null;
}

export function fontChoices(cjkOnly: boolean, doc?: Document): [string, string][] {
  if (!cachedInstalledFonts) {
    cachedInstalledFonts = [];
    try {
      const targetDoc = doc ?? (typeof document !== "undefined" ? document : undefined);
      const ctx = targetDoc?.createElement("canvas").getContext("2d");
      if (ctx) {
        const widthOf = (font: string): number => {
          ctx.font = "72px " + font;
          return ctx.measureText("mmmmmmmmlli0123 中文字体測試あア한").width;
        };
        const baselines: [string, number][] = ["monospace", "serif"].map(base => [base, widthOf(base)]);
        for (const entry of FONTS) {
          if (baselines.some(([base, width]) => widthOf('"' + entry[0] + '",' + base) !== width)) {
            cachedInstalledFonts.push(entry);
          }
        }
      }
    } catch {
      cachedInstalledFonts = [];
    }
  }
  return cachedInstalledFonts.filter(entry => !cjkOnly || entry[2] === 1).map(([family, label]) => ['"' + family + '"', label]);
}

export function rewriteMedia(list: unknown, keepPrint: boolean): string | null {
  const parts: string[] = [];
  const source = String(list || "");
  for (let i = 0, depth = 0, start = 0; i <= source.length; i++) {
    const ch = source[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (i === source.length || (ch === "," && depth === 0)) {
      parts.push(source.slice(start, i));
      start = i + 1;
    }
  }
  const rewritten = parts
    .map(raw => {
      const trimmed = raw.trim();
      const lower = trimmed.toLowerCase();
      if (!trimmed || /^not\s+print\b/.test(lower)) return "all";
      if (/^(only\s+)?print\b/.test(lower)) return keepPrint ? trimmed : null;
      if (/^(only\s+)?screen\b/.test(lower)) return trimmed.replace(/^(only\s+)?screen\b/i, "all");
      if (/^not\s+screen\b/.test(lower)) return keepPrint ? trimmed : trimmed.replace(/^not\s+screen\b/i, "not all");
      return trimmed;
    })
    .filter((item): item is string => item !== null);
  if (!rewritten.length) return null;
  return rewritten.includes("all") ? "" : rewritten.join(", ");
}

export function rewriteCssText(css: string, keepPrint: boolean): string {
  const out: string[] = [];
  const mediaRe = new RegExp(TOK + "|@media(?![\\w-])([^{;]*)\\{", "gi");
  const braceRe = new RegExp(TOK + "|[{}]", "g");
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = mediaRe.exec(css))) {
    if (match[1] === undefined) continue;
    const rewritten = rewriteMedia(match[1].replace(/\/\*[\s\S]*?\*\//g, " "), keepPrint);
    out.push(css.slice(cursor, match.index));
    if (rewritten !== null) {
      out.push("@media " + (rewritten || "all") + "{");
      cursor = mediaRe.lastIndex;
      continue;
    }
    let depth = 1;
    let pos = mediaRe.lastIndex;
    braceRe.lastIndex = pos;
    let brace: RegExpExecArray | null;
    while (depth > 0 && (brace = braceRe.exec(css))) {
      if (brace[0] === "{") depth++;
      else if (brace[0] === "}") depth--;
      pos = braceRe.lastIndex;
    }
    mediaRe.lastIndex = cursor = pos;
  }
  out.push(css.slice(cursor));
  return out.join("");
}

export function flattenRules(rules: CSSRuleList | readonly CSSRule[], base: string): string {
  const out: string[] = [];
  const imports: string[] = [];
  for (const rule of Array.from(rules)) {
    if (typeof CSSImportRule !== "undefined" && rule instanceof CSSImportRule) {
      let nested: CSSRuleList | null = null;
      try {
        nested = rule.styleSheet?.cssRules ?? null;
      } catch {
      }
      if (!nested) {
        imports.push(rule.cssText);
        continue;
      }
      const href = rule.styleSheet?.href || base;
      let text = flattenRules(nested, href);
      if (dirOf(href) !== dirOf(base)) text = rebaseUrls(text, href);
      const importRule = rule as CSSImportRule & { supportsText?: string | null; layerName?: string | null };
      if (importRule.supportsText) text = "@supports (" + importRule.supportsText + "){" + text + "}";
      if (typeof importRule.layerName === "string") text = "@layer " + importRule.layerName + "{" + text + "}";
      out.push(rule.media?.mediaText ? "@media " + rule.media.mediaText + "{" + text + "}" : text);
    } else {
      out.push(rule.cssText);
    }
  }
  return imports.concat(out).join("\n");
}

export async function loadLinkedStyles(cache: Map<string, string | null>, doc?: Document): Promise<void> {
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : undefined);
  if (!targetDoc) return;
  for (const sheet of Array.from(targetDoc.styleSheets)) {
    if (!sheet.href || cache.has(sheet.href)) continue;
    if (!/^(app|file|capacitor):/i.test(sheet.href)) {
      cache.set(sheet.href, null);
      continue;
    }
    try {
      const response = await fetch(sheet.href);
      cache.set(sheet.href, response.ok ? await response.text() : null);
    } catch {
      cache.set(sheet.href, null);
    }
  }
}

export function sheetCss(
  sheet: CSSStyleSheet,
  keepPrint: boolean,
  docBase: string,
  cache: Map<string, string | null>,
): string {
  if (sheet.disabled) return "";
  const owner = sheet.ownerNode as (Element & { id?: string }) | null;
  const keep = keepPrint && !(sheet.href && /\/app\.css(?:[?#]|$)/.test(sheet.href));
  const cached = sheet.href ? cache.get(sheet.href) : undefined;
  let raw: string | null = typeof cached === "string" ? cached : null;
  if (raw === null && !sheet.href && owner?.nodeName === "STYLE") {
    const content = owner.textContent || "";
    if (content.includes("ͼ1")) return "";
    if (content.trim() && !/^MJX-/.test(owner.id || "")) raw = content;
  }
  if (raw === null) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      return sheet.href ? "@import url(" + JSON.stringify(sheet.href) + ");" : "";
    }
    raw = flattenRules(rules, sheet.href || docBase);
  }
  let css = rewriteCssText(raw, keep);
  if (sheet.href && dirOf(sheet.href) !== dirOf(docBase)) {
    css = rebaseUrls(css, sheet.href);
  }
  if (sheet.media?.mediaText) {
    const media = rewriteMedia(sheet.media.mediaText, keep);
    if (media === null) return "";
    if (media) css = "@media " + media + "{" + css + "}";
  }
  return css;
}
