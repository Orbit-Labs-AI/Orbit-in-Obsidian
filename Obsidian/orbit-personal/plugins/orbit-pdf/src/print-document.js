"use strict";
const obs = require("obsidian");
const { MarkdownRenderer, MarkdownView, Component, Platform } = obs;
const fs = require("fs"), zlib = require("zlib");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { plainIdeographs } = require("./cjk-text");

const PAPER = {
  A3: [297, 420], A4: [210, 297], A5: [148, 210], B5: [176, 250], Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8] };
const MARGINS = { normal: [20, 18, 20, 18], narrow: [12.7, 12.7, 12.7, 12.7], wide: [25.4, 31.8, 25.4, 31.8], none: [0, 0, 0, 0] };
const PX = 96 / 25.4, PRINTED_LINE_PX = 1, MAX_PAGE_MM = 5000, PLUGIN_KEYS = ["replaceBuiltin", "customCss", "lastDir"];
const DEFAULT_SETTINGS = {
  replaceBuiltin: true, pageSize: "A4", customWidth: 210, customHeight: 297, landscape: false,
  margin: "normal", marginTop: 20, marginRight: 18, marginBottom: 20, marginLeft: 18,
  zoomMode: "manual", scale: 100, theme: "light", pageBackground: true, includeTitle: true,
  showProperties: false, outline: true, expandCallouts: true, wrapCode: true, fitWide: true,
  avoidBreaks: true, breakBefore: "none", headerLeft: "", headerCenter: "", headerRight: "",
  footerLeft: "", footerCenter: "{{page}} / {{pages}}", footerRight: "", hfFontSize: 9,
  fontFamily: "", cjkFont: "", fontSize: 0, internalLinks: "obsidian", usePrintStyles: false,
  customCss: "", openAfterExport: true, multiMode: "merge", lastDir: "",
};
const CJK_RE = /[\u2E80-\u2FDF\u3000-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7FF\uF900-\uFAFF\uFE10-\uFE1F\uFE30-\uFE4F\uFF00-\uFFEF]|[\uD840-\uD88F][\uDC00-\uDFFF]/;
const MAC_CJK = ['"PingFang SC"', '"PingFang TC"', '"Hiragino Sans"', '"Apple SD Gothic Neo"'];
const FONTS = [
  ..."PingFang SC|苹方,Songti SC|宋体,Heiti SC|黑体,Kaiti SC|楷体,STFangsong|仿宋,Source Han Sans SC|思源黑体,Source Han Serif SC|思源宋体,Noto Sans CJK SC,Noto Serif CJK SC,LXGW WenKai|霞鹜文楷,Microsoft YaHei|微软雅黑,SimSun|宋体,SimHei|黑体,KaiTi|楷体,FangSong|仿宋,PingFang TC|蘋方,Hiragino Sans,Hiragino Mincho ProN,Yu Gothic,Apple SD Gothic Neo,Malgun Gothic"
    .split(",").map(s => { const [f, n] = s.split("|"); return [f, n ? `${f} (${n})` : f, 1]; }),
  ..."Times New Roman,Georgia,Palatino,Charter,Helvetica Neue,Avenir Next,Arial,Segoe UI".split(",").map(f => [f, f, 0]),
];
const MATH_SEL = "span.math, div.math, mjx-container";
const PENDING = 'span.math:not(.is-loaded),div.math:not(.is-loaded),.internal-embed:not(.is-loaded),pre:not(.frontmatter)>code[class*="language-"]:not(.is-loaded)';
const ICONS = {
  text: "text", multitext: "list", number: "binary", checkbox: "check-square", date: "calendar", datetime: "clock", tags: "tags", aliases: "forward" };
const ESC = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
const TOK = String.raw`\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`;
const SCAFFOLD = ["app-container", "horizontal-main-container", "workspace", "workspace-split mod-vertical mod-root",
  "workspace-tabs mod-active mod-top", "workspace-tab-container", "workspace-leaf mod-active"]
  .map((c, i) => `<div${i ? "" : ' id="p"'} class="${c} pw">`).join("")
  + '<div class="workspace-leaf-content pw" data-type="markdown" data-mode="preview"><div class="view-content pw"></div></div>' + "</div>".repeat(7);
const BASE_CSS = [
  "html,body,.pw,#p .pv{height:auto;min-height:0;width:auto;margin:0;padding:0;overflow:visible;contain:none;position:static;background:none}",
  "html,body,.pw,#p .markdown-preview-sizer{max-width:none;width:auto;min-height:0;margin:0;padding:0}",
  "body{print-color-adjust:exact}*,*::before,*::after{animation:none;transition:none}::-webkit-scrollbar{display:none}",
  ".pw,#p :is(.pv,.markdown-preview-sizer){display:block}.pw,#p .pv{max-height:none;border:0}",
  ".pw{min-width:0;outline:0;box-shadow:none;transform:none;filter:none;opacity:1;flex:none;visibility:visible;clip-path:none;mask-image:none}",
  "#p{&.pw{display:flow-root;overflow-x:clip;overflow-y:visible;overflow-clip-margin:1px}.pv{scrollbar-gutter:auto}",
  ":is(.copy-code-button,.heading-collapse-indicator,.list-collapse-indicator,.markdown-embed-link,.file-embed-link,.edit-block-button,.mod-footer,.metadata-add-button,.metadata-property-warning-icon,.multi-select-pill-remove-button,.multi-select-input,.table-col-drag-handle,.table-row-drag-handle,.table-col-btn,.table-row-btn,.bases-toolbar-item:not(.bases-toolbar-views-menu,.bases-toolbar-result-count),pre.frontmatter,.pp .collapse-indicator),&.nt .pt,&.np .pp{display:none}",
  ".el-table{display:flow-root}:is(.el-table,.table-wrapper){overflow:visible;mask-image:none}:is(pre,.markdown-embed,.markdown-embed-content,.callout-content,.math-block,.mermaid){overflow:visible;max-height:none}",
  ".markdown-embed-content>.markdown-preview-view{overflow:visible;height:auto}.mermaid>svg{height:auto;max-width:100%}&.wc :is(pre,pre>code){white-space:pre-wrap;overflow-wrap:anywhere}",
  ".pp .multi-select-pill-content{margin-inline-end:var(--pill-padding-x)}:is(img,video){max-width:100%}:is(h1,h2,h3,h4,h5,h6,.el-h1,.el-h2,.el-h3,.el-h4,.el-h5,.el-h6,.mod-header){break-after:avoid}",
  "&.sg .pd+.pd{margin-top:3em}&.bhr:not(.sg) .markdown-preview-sizer>.el-hr{height:0;margin:0;padding:0;overflow:hidden;visibility:hidden}}",
].join("").replace(/([^;}])([;}])/g, "$1!important$2") + `
#p{img:not([height]){height:auto}:is(p,li){orphans:2;widows:2}:is(h1,h2,h3,h4,h5,h6,.inline-title),&.av :is(img,video,canvas,figure,tr,pre,.callout,.math-block,.mermaid,.image-embed){break-inside:avoid}&:not(.sg){.pd+.pd{break-before:page}:is(.page-break,.pagebreak,.pdf-page-break){break-after:page}}&.bh1:not(.sg) .markdown-preview-sizer>.el-h1:not(.pf),&.bh2:not(.sg) .markdown-preview-sizer>.el-h2:not(.pf){break-before:page}&.bhr:not(.sg) .markdown-preview-sizer>.el-hr{break-after:page}}`;

const G = () => (typeof window !== "undefined" ? window : globalThis);
const st = (f, ms) => G().setTimeout(f, ms), ct = id => G().clearTimeout(id), sleep = ms => new Promise(r => st(r, ms));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d) => { const n = typeof v === "number" ? v : parseFloat(v); return Number.isFinite(n) ? n : d; };
const mm = v => `${Math.round(v * 1e3) / 1e3}mm`;
const qStr = s => `"${`${s}`.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "\\a ")}"`;
const FONT_KEYWORD = /^(serif|sans-serif|monospace|cursive|fantasy|math|emoji|system-ui|ui-[a-z-]+|-apple-system|BlinkMacSystemFont)$/i;
const fontList = s => `${s || ""}`.replace(/[;{}<>]/g, "").split(",").map(x => x.trim()).filter(Boolean)
  .map(x => (/^(["']).*\1$/.test(x) || FONT_KEYWORD.test(x) ? x : qStr(x.replace(/["']/g, "").trim()))).join(", ");
const normH = s => `${s || ""}`.replace(/[#|^:%[\]]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
const settingsKey = ({ openAfterExport, multiMode, lastDir, replaceBuiltin, ...r }) => JSON.stringify(r);
const dirOf = u => { const c = `${u || ""}`.split(/[?#]/)[0]; return c.slice(0, c.lastIndexOf("/") + 1); };
const qs = (n, s) => n.querySelector(s), qsa = (n, s) => [...n.querySelectorAll(s)];
const ga = (n, k) => n.getAttribute(k), sa = (n, k, v) => n.setAttribute(k, v);
const sp = (n, k, v, p) => n.style.setProperty(k, v, p), rp = (n, k) => n.style.removeProperty(k);
const rebaseUrls = (css,
  base) => css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (a, _, u) => (/^(data:|blob:|https?:|app:|file:|capacitor:|about:|#)/i.test(u) ? a : (() => { try { return `url("${new URL(u,
  base).href}")`; } catch { return a; } })()));

function tplContent(tpl, vars) {
  const s = `${tpl || ""}`; if (!s.trim()) return null;
  const out = []; let i = 0;
  for (const m of s.matchAll(/\{\{\s*(page|pages|title|date|time|vault)\s*\}\}/gi)) {
    if (m.index > i) out.push(qStr(s.slice(i, m.index)));
    const k = m[1].toLowerCase();
    out.push(k === "page" || k === "pages" ? `counter(${k})` : qStr(vars[k] ?? ""));
    i = m.index + m[0].length;
  }
  if (i < s.length) out.push(qStr(s.slice(i)));
  return out.join(" ");
}

function parsePageRange(input, total) {
  const bad = { ok: false, ranges: [], text: "", count: 0 };
  const s = `${input || ""}`.normalize("NFKC").replace(/[、;]/g, ",").replace(/[–—~〜至到]/g, "-").replace(/\s+/g, "");
  if (!s) return { ok: true, ranges: [], text: "", count: total };
  const rs = [];
  for (const p of s.split(",")) {
    if (!p) continue;
    const m = /^(\d*)(-?)(\d*)$/.exec(p); if (!m || (!m[1] && !m[3])) return bad;
    const a = m[1] ? +m[1] : 1, b = m[2] ? (m[3] ? +m[3] : total > 0 ? total : Infinity) : a;
    if (a < 1 || b < a || (total > 0 && a > total)) return bad;
    rs.push([a, total > 0 ? Math.min(b, total) : b]);
  }
  if (!rs.length) return { ok: true, ranges: [], text: "", count: total };
  rs.sort((x, y) => x[0] - y[0]);
  const out = [rs[0]];
  for (const c of rs.slice(1)) { const l = out[out.length - 1]; if (c[0] <= l[1] + 1) l[1] = Math.max(l[1], c[1]); else out.push(c); }
  if (total > 0 && out.length === 1 && out[0][0] === 1 && out[0][1] === total) return { ok: true, ranges: [], text: "", count: total };
  return {
    ok: true, ranges: out,
    text: out.map(([a, b]) => (a === b ? `${a}` : Number.isFinite(b) ? `${a}-${b}` : `${a}-`)).join(", "),
    count: out.some(([, b]) => !Number.isFinite(b)) ? 0 : out.reduce((n, [a, b]) => n + b - a + 1, 0),
  };
}

function computeGeometry(s, noteW) {
  const single = s.pageSize === "Single", cus = s.pageSize === "Custom" || single;
  let [w, h] = cus ? [clamp(num(s.customWidth, 210), 30, 3e3), clamp(num(s.customHeight, 297), 30, MAX_PAGE_MM)] : (PAPER[s.pageSize] || PAPER.A4);
  if (!cus && s.landscape) [w, h] = [h, w];
  const [mt, mr, mb, ml] = MARGINS[s.margin] || [num(s.marginTop, 20), num(s.marginRight, 18), num(s.marginBottom, 20), num(s.marginLeft, 18)];
  const ms = Math.max(0, (w - 20) / 2), me = Math.max(0, (h - 20) / 2);
  const top = clamp(mt, 0, me), right = clamp(mr, 0, ms), bottom = clamp(mb, 0, me), left = clamp(ml, 0, ms);
  const cpx = (w - left - right) * PX, scale = clamp(s.zoomMode === "match" && noteW > 0 ? cpx / noteW : num(s.scale, 100) / 100, 0.1, 2);
  return { single, width: w, height: h, top, right, bottom, left, scale, layoutWidth: cpx / scale };
}

function fitZoom(room, widthAt) {
  let zoom = 1;
  for (let i = 0; i < 4 && zoom > 0.2; i++) {
    const width = widthAt(zoom); if (width <= room) break;
    zoom = Math.max(0.2, Math.floor(zoom * room / width * 1e3) / 1e3);
  }
  widthAt(zoom);
  return zoom;
}

function cjkFallbackFonts(custom) {
  const v = fontList(custom);
  if (v) return v;
  if (!Platform?.isMacOS) return "";
  let f = MAC_CJK[0];
  for (const l of (navigator.languages || [navigator.language || ""])) {
    const c = `${l}`.toLowerCase(), h = /^zh-(tw|hant)/.test(c) ? MAC_CJK[1] : /^zh-(hk|mo)/.test(c) ? '"PingFang HK"' : /^ja/.test(c)
      ? MAC_CJK[2] : /^ko/.test(c) ? MAC_CJK[3] : /^zh/.test(c) ? f : "";
    if (h) { f = h; break; }
  }
  return [f, ...MAC_CJK.filter(x => x !== f)].join(", ");
}

let installed = null;
function fontChoices(cjk) {
  if (!installed) {
    installed = [];
    try {
      const ctx = document.createElement("canvas").getContext("2d");
      const w = f => { ctx.font = `72px ${f}`; return ctx.measureText("mmmmmmmmlli0123 中文字体測試あア한").width; };
      const bs = ["monospace", "serif"].map(b => [b, w(b)]);
      for (const it of FONTS) if (bs.some(([b, p]) => w(`"${it[0]}",${b}`) !== p)) installed.push(it);
    } catch { installed = []; }
  }
  return installed.filter(f => !cjk || f[2]).map(([f, l]) => [`"${f}"`, l]);
}

function rewriteMedia(list, keep) {
  const ps = [], s = `${list || ""}`;
  for (let i = 0, d = 0, a = 0; i <= s.length; i++) {
    if (s[i] === "(") d++; else if (s[i] === ")") d--;
    else if (i === s.length || (s[i] === "," && !d)) { ps.push(s.slice(a, i)); a = i + 1; }
  }
  const q = ps.map(r => {
    const x = r.trim(), l = x.toLowerCase();
    if (!x || /^not\s+print\b/.test(l)) return "all";
    if (/^(only\s+)?print\b/.test(l)) return keep ? x : null;
    if (/^(only\s+)?screen\b/.test(l)) return x.replace(/^(only\s+)?screen\b/i, "all");
    return /^not\s+screen\b/.test(l) ? (keep ? x : x.replace(/^not\s+screen\b/i, "not all")) : x;
  }).filter(x => x !== null);
  return !q.length ? null : q.includes("all") ? "" : q.join(", ");
}

function rewriteCssText(css, keep) {
  const out = [], re = new RegExp(`${TOK}|@media(?![\\w-])([^{;]*)\\{`, "gi"), br = new RegExp(`${TOK}|[{}]`, "g");
  let cp = 0, m;
  while ((m = re.exec(css))) {
    if (m[1] === undefined) continue;
    const med = rewriteMedia(m[1].replace(/\/\*[\s\S]*?\*\//g, " "), keep);
    out.push(css.slice(cp, m.index));
    if (med !== null) { out.push(`@media ${med || "all"}{`); cp = re.lastIndex; continue; }
    let d = 1, p = re.lastIndex;
    for (br.lastIndex = p; d && (m = br.exec(css)); ) { if (m[0] === "{") d++; else if (m[0] === "}") d--; p = br.lastIndex; }
    re.lastIndex = cp = p;
  }
  return out.concat(css.slice(cp)).join("");
}

function flattenRules(rules, base) {
  const out = [], imps = [];
  for (const r of rules) {
    if (typeof CSSImportRule !== "undefined" && r instanceof CSSImportRule) {
      let kids = null; try { kids = r.styleSheet?.cssRules; } catch {}
      if (!kids) { imps.push(r.cssText); continue; }
      const hr = r.styleSheet.href || base; let c = flattenRules(kids, hr);
      if (dirOf(hr) !== dirOf(base)) c = rebaseUrls(c, hr);
      if (r.supportsText) c = `@supports (${r.supportsText}){${c}}`;
      if (typeof r.layerName === "string") c = `@layer ${r.layerName}{${c}}`;
      out.push(r.media?.mediaText ? `@media ${r.media.mediaText}{${c}}` : c);
    } else out.push(r.cssText);
  }
  return imps.concat(out).join("\n");
}

async function loadLinked(cache) {
  for (const s of document.styleSheets) {
    if (!s.href || cache.has(s.href)) continue;
    if (!/^(app|file|capacitor):/i.test(s.href)) { cache.set(s.href, null); continue; }
    try { const r = await fetch(s.href); cache.set(s.href, r.ok ? await r.text() : null); } catch { cache.set(s.href, null); }
  }
}

function sheetCss(sh, keepPrint, docBase, cache) {
  if (sh.disabled) return "";
  const own = sh.ownerNode, keep = keepPrint && !(sh.href && /\/app\.css(?:[?#]|$)/.test(sh.href));
  let raw = sh.href && typeof cache.get(sh.href) === "string" ? cache.get(sh.href) : null;
  if (raw === null && !sh.href && own?.nodeName === "STYLE") {
    const x = own.textContent || ""; if (x.includes("ͼ1")) return "";
    if (x.trim() && !/^MJX-/.test(own.id || "")) raw = x;
  }
  if (raw === null) {
    let rs; try { rs = sh.cssRules; } catch { return sh.href ? `@import url(${JSON.stringify(sh.href)});` : ""; }
    raw = flattenRules(rs, sh.href || docBase);
  }
  let css = rewriteCssText(raw, keep);
  if (sh.href && dirOf(sh.href) !== dirOf(docBase)) css = rebaseUrls(css, sh.href);
  if (sh.media?.mediaText) {
    const m = rewriteMedia(sh.media.mediaText, keep);
    if (m === null) return "";
    if (m) css = `@media ${m}{${css}}`; }
  return css;
}

const decPdf = b => (b.startsWith("\xFE\xFF") ? Buffer.from(b.slice(2), "latin1").swap16().toString("utf16le") : b);
function readPdfStr(s, i) {
  while (/\s/.test(s[i])) i++;
  if (s[i] === "(") {
    for (let j = i, d = 0, o = ""; j < s.length; j++) {
      const c = s[j];
      if (c === "\\") {
        const nx = s[++j], oc = /^[0-7]{1,3}/.exec(s.slice(j, j + 3));
        if (oc) { o += String.fromCharCode(parseInt(oc[0], 8) & 255); j += oc[0].length - 1; }
        else if (ESC[nx]) o += ESC[nx]; else if (nx !== "\n" && nx !== "\r") o += nx;
      } else if (c === "(") { if (d++ > 0) o += c; }
      else if (c === ")") { if (!--d) return { a: i, b: j + 1, v: decPdf(o) }; o += c; }
      else o += c;
    }
  } else if (s[i] === "<" && s[i + 1] !== "<") {
    const e = s.indexOf(">", i);
    if (e > 0) return { a: i, b: e + 1, v: decPdf(Buffer.from(s.slice(i + 1, e).replace(/\s+/g, ""), "hex").toString("latin1")) };
  }
  return null;
}

function fileStamp(fp) {
  try { const s = fs.statSync(fp, { bigint: true }); return s.size > 0n ? [s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":") : ""; } catch { return ""; }
}

async function repairPdf(fp, hs) {
  const data = await fs.promises.readFile(fp), txt = data.toString("latin1");
  const xAt = +(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(txt.slice(-2048))?.[1] ?? -1);
  if (xAt < 0 || !txt.startsWith("xref", xAt)) return false;
  const offs = new Map(); let pos = xAt + 4;
  for (let h; (h = /^\s*(\d+) (\d+)[ \r]*\n/.exec(txt.slice(pos, pos + 40))); ) {
    pos += h[0].length;
    for (let i = 0, a = +h[1], n = +h[2]; i < n; i++, pos += 20) if (txt[pos + 17] === "n") offs.set(a + i, +txt.slice(pos, pos + 10));
  }
  const tAt = txt.indexOf("trailer", pos); if (tAt < 0) return false;
  const tr = txt.slice(tAt, txt.indexOf("startxref", tAt));
  const sz = /\/Size (\d+)/.exec(tr)?.[1], rt = /\/Root (\d+) 0 R/.exec(tr)?.[1], inf = /\/Info (\d+) 0 R/.exec(tr)?.[1];
  if (!sz || !rt || /\/Prev\b/.test(tr)) return false;
  const obj = n => {
    const a = offs.get(n), e = a !== undefined && txt.startsWith(`${n} 0 obj`, a) ? txt.indexOf("endobj", a) : -1;
    return e < 0 ? null : txt.slice(a, e);
    };
  const ref = (s, k) => { const m = new RegExp(`/${k} (\\d+) 0 R`).exec(s || ""); return m ? +m[1] : null; };
  const chg = [], fontAt = at => {
    const dict = txt.slice(txt.lastIndexOf(" obj", at), txt.indexOf("endobj", at));
    return /\/BaseFont\s*\/([^\s/<>[\]()]+)/.exec(dict)?.[1] || /\/FontName\s*\/([^\s/<>[\]()]+)/.exec(obj(ref(dict, "FontDescriptor")))?.[1] || "";
  };
  for (const [n, at] of new Map([...txt.matchAll(/\/ToUnicode (\d+) 0 R/g)].map(m => [+m[1], m.index]))) {
    const a = offs.get(n), b = a === undefined ? -1 : txt.indexOf("stream", a), dict = b < 0 ? "" : txt.slice(a, b), len = /\/Length (\d+)(?! \d+ R)/.exec(dict)?.[1];
    if (!len || !/\/Filter\s*\/FlateDecode\b/.test(dict) || /\/DecodeParms\b/.test(dict)) continue;
    const from = b + (txt[b + 6] === "\r" ? 8 : 7), cmap = zlib.inflateSync(data.subarray(from, from + +len)).toString("latin1"), mended = plainIdeographs(cmap, fontAt(at));
    if (mended === cmap) continue;
    const z = zlib.deflateSync(Buffer.from(mended, "latin1")).toString("latin1");
    chg.push({ n, s: `${n} 0 obj\n<</Filter /FlateDecode\n/Length ${z.length}>> stream\n${z}\nendstream\n` });
  }
  const outs = hs.length ? obj(ref(obj(+rt), "Outlines")) : null, items = [], walk = (n, d) => {
    for (let cur = n, s; cur !== null && items.length < 5e4 && (s = obj(cur)); cur = ref(s, "Next")) {
      const ti = s.indexOf("/Title"); items.push({ n: cur, s, t: ti < 0 ? null : readPdfStr(s, ti + 6) });
      const ch = ref(s, "First"); if (ch !== null && d < 64) walk(ch, d + 1);
    }
  };
  if (outs) walk(ref(outs, "First"), 0);
  const sq = v => `${v}`.replace(/\s+/g, "");
  const enc = v => `<FEFF${Buffer.from(v, "utf16le").swap16().toString("hex").toUpperCase()}>`;
  for (let nx = 0, i = 0; i < items.length; i++) {
    const it = items[i]; if (!it.t) continue;
    for (let j = nx, w = sq(it.t.v); j < hs.length; j++) {
      if (sq(hs[j]) !== w) continue;
      nx = j + 1; if (hs[j] !== it.t.v) chg.push({ n: it.n, s: it.s.slice(0, it.t.a) + enc(hs[j]) + it.s.slice(it.t.b) });
      break;
    }
  }
  if (!chg.length) return false;
  chg.sort((a, b) => a.n - b.n);
  let body = txt.endsWith("\n") ? "" : "\n", tbl = "xref\n0 1\n0000000000 65535 f \n";
  for (const it of chg) { tbl += `${it.n} 1\n${`${data.length + body.length}`.padStart(10, "0")} 00000 n \n`; body += `${it.s}endobj\n`; }
  const addition = Buffer.from(`${body}${tbl}trailer\n<</Size ${sz}\n/Root ${rt} 0 R\n${inf
    ? `/Info ${inf} 0 R\n` : ""}/Prev ${xAt}>>\nstartxref\n${data.length + body.length}\n%%EOF\n`, "latin1");
  try { await fs.promises.appendFile(fp, addition); }
  catch (error) { await fs.promises.truncate(fp, data.length); throw error; }
  return true;
}

class PrintDocument {
  constructor(plugin, files, title) {
    Object.assign(this, {
      plugin, app: plugin.app, files, title, component: new Component(), win: null, doc: null, root: null, vc: null, sk: null,
      geom: null, docs: [], links: [], linkInfo: new WeakMap(), callouts: [], patches: [], baseFont: "sans-serif", noteW: 700,
      destroyed: false, ready: false, cancelPrint: null,
    });
  }
  dead() { return this.destroyed || !this.root; }
  el(p, tag, cls, attrs) {
    const n = this.doc.createElement(tag); if (cls) n.className = cls;
    if (attrs) for (const k in attrs) sa(n, k, attrs[k]);
    return p ? p.appendChild(n) : n;
  }
  cfg(k, fb) { try { return this.app.vault.getConfig(k) ?? fb; } catch { return fb; } }
  setTheme(s) {
    if (!this.doc) return;
    const dk = s.theme === "dark" || (s.theme === "app" && document.body.classList.contains("theme-dark"));
    this.doc.body.classList.toggle("theme-dark", dk); this.doc.body.classList.toggle("theme-light", !dk);
  }

  async build(s) {
    if (this.destroyed) return;
    const ft = obs.requireApiVersion?.("1.15.1") ? `token=${require("electron").ipcRenderer.sendSync("popup-token")}` : "popup,hide=true";
    const win = window.open("about:blank", "_blank", `${ft},width=900,height=900`);
    if (!win) throw new Error("The print window could not be opened.");
    if (this.destroyed) { try { win.close(); } catch {} return; }
    this.win = win; const doc = this.doc = win.document;
    doc.open();
    doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><base><style></style><style></style><style></style><style></style></head><body>${SCAFFOLD}</body></html>`);
    doc.close();
    if (typeof window.globalEnhance === "function") win.eval.call(win, `(${window.globalEnhance})()`);
    qs(doc, "base").href = location.href; doc.title = this.title;
    doc.documentElement.lang = document.documentElement.lang || ""; doc.documentElement.className = document.documentElement.className;
    for (const a of document.body.attributes) if (a.name !== "class" && a.name !== "style") sa(doc.body, a.name, a.value);
    doc.body.className = document.body.className; doc.body.style.cssText = document.body.style.cssText;
    doc.body.classList.add("pb", "show-inline-title"); this.setTheme(s);
    [this.baseS, this.optS, this.pageS, this.userS] = qsa(doc.head, "style");
    this.baseS.textContent = BASE_CSS; this.root = doc.getElementById("p"); this.vc = qs(this.root, ".view-content");

    await loadLinked(this.plugin.cssCache); if (this.dead()) return;
    this.root.classList.toggle("print", Boolean(s.usePrintStyles)); this.copyStyles(Boolean(s.usePrintStyles));
    this.component.load();
    const mv = this.app.workspace.getActiveViewOfType(MarkdownView), cw = e => parseFloat(getComputedStyle(e).getPropertyValue("--file-line-width"));
    let nw = 0;
    if (mv) {
      for (const q of [".markdown-reading-view .markdown-preview-sizer", ".markdown-source-view .cm-sizer"]) {
        const e = qs(mv.containerEl, q);
        if (e && e.offsetParent !== null) {
          const w = e.getBoundingClientRect().width;
          if (w > 100) {
            nw = w;
            break;
          }
        } }
      if (!nw && this.cfg("readableLineLength", true)) { const p = qs(mv.containerEl, ".markdown-preview-view"); if (p) nw = cw(p); }
    }
    this.noteW = nw > 100 ? nw : (cw(document.body) > 100 ? cw(document.body) : 700);
    for (let i = 0; i < this.files.length && !this.dead(); i++) await this.renderFile(this.files[i], i);
    await this.settle(); if (this.dead()) return;
    this.copyStyles(Boolean(s.usePrintStyles)); this.sk = `${Boolean(s.usePrintStyles)}:${this.plugin.cssVersion || 0}`;
    this.prepare();
    if (!this.dead()) this.ready = true;
  }

  async renderFile(file, idx) {
    const cls = ["markdown-preview-view", "markdown-rendered", "pv"];
    for (const [k, d, c] of [["readableLineLength", 1, "is-readable-line-width"], ["foldHeading", 1, "allow-fold-headings"], ["foldIndent", 1,
      "allow-fold-lists"], ["showIndentGuide", 1, "show-indentation-guide"], ["rightToLeft", 0, "rtl"]]) if (this.cfg(k, Boolean(d))) cls.push(c);
    if (this.cfg("propertiesInDocument", "visible") !== "hidden") cls.push("show-properties");
    const docEl = this.el(this.vc, "div", "markdown-reading-view pw pd", { id: `pd-${idx}` }), viewEl = this.el(docEl, "div", cls.join(" "));
    let md = this.markdownOverride?.has(file.path) ? this.markdownOverride.get(file.path) : null;
    if (md === null) {
      this.app.workspace.iterateAllLeaves(l => { if (md === null && l.view instanceof MarkdownView && l.view.file === file) md = l.view.getViewData?.() ?? null; });
      if (md === null) md = await this.app.vault.cachedRead(file);
    }
    if (this.dead()) return;
    let fm = null;
    try { const i = obs.getFrontMatterInfo(md), d = i?.exists ? obs.parseYaml(i.frontmatter) : null;
    if (d && typeof d === "object" && !Array.isArray(d)) fm = d;
    } catch {}
    if (fm) for (const k in fm) if (/^cssclass(es)?$/i.test(k)) for (const c of [].concat(fm[k]).filter(x => typeof x === "string").flatMap(x => x.split(/[\s,]+/))) if (/^[\w-]+$/.test(c)) viewEl.classList.add(c);
    const sz = this.el(viewEl, "div", "markdown-preview-sizer markdown-preview-section");
    Object.assign(this.el(sz, "div", "markdown-preview-pusher").style, { width: "1px", height: "0.1px" });
    const hdr = this.el(sz, "div", "mod-header mod-ui");
    this.el(hdr, "div", "inline-title pt", { role: "heading", "aria-level": "1" }).textContent = file.basename;
    if (fm) this.buildProps(hdr, fm);
    const prev = new Set(sz.childNodes);
    await MarkdownRenderer.render(this.app, md, sz, file.path, this.component);
    if (this.dead()) return;
    for (const ch of [...sz.childNodes]) {
      if (prev.has(ch) || (ch.nodeType === 3 && !ch.textContent.trim()) || (ch.nodeType === 1 && ch.tagName === "DIV" && /(^|\s)el-/.test(ch.className))) continue;
      const sec = this.el(null, "div", `el-${ch.nodeType === 1 ? ch.tagName.toLowerCase() : "p"}`);
      if (ch.nodeType === 1 && ch.matches("pre.frontmatter")) sec.classList.add("mod-frontmatter", "mod-ui");
      sz.insertBefore(sec, ch); sec.appendChild(ch);
    }
    this.el(sz, "div", "mod-footer mod-ui");
    this.docs.push({ file, idx, el: docEl, viewEl, sz });
  }

  buildProps(hdr, fm) {
    const ks = Object.keys(fm).filter(k => k !== "position"); if (!ks.length) return;
    const m = (p, c, g = "div", a) => this.el(p, g, `metadata-${c}`, a), tm = this.app.metadataTypeManager;
    const box = m(hdr, "container pp", "div", { "data-property-count": `${ks.length}` });
    m(m(box, "properties-heading"), "properties-title").textContent = t("Properties");
    const list = m(m(box, "content"), "properties");
    for (const k of ks) {
      const v = fm[k]; let tp = "", icon = "";
      try { const w = tm?.getTypeInfo?.(k, v)?.expected; if (typeof w?.type === "string") { tp = w.type; icon = w.icon; } } catch {}
      if (!tp) try { const w = tm?.getAssignedWidget?.(k); if (typeof w === "string") tp = w; } catch {}
      if (!tp) tp = k === "tags" || k === "aliases" ? k : Array.isArray(v) ? "multitext" : typeof v === "boolean" ? "checkbox" : typeof v === "number" ? "number" : "text";
      const row = m(list, "property", "div", { "data-property-key": k, "data-property-type": tp }), ke = m(row, "property-key"), ve = m(row, "property-value", "div", { "data-property-type": tp });
      try { obs.setIcon(m(ke, "property-icon", "span"), icon || `lucide-${ICONS[tp] || "text"}`); } catch {}
      m(ke, "property-key-input", "input", { type: "text", value: k, readonly: "" });
      if (Array.isArray(v)) {
        const ps = this.el(ve, "div", "multi-select-container");
        for (const x of v) this.propText(this.el(this.el(ps, "div", "multi-select-pill"), "div", "multi-select-pill-content"), x); }
      else if (typeof v === "boolean") m(ve, "input-checkbox", "input", v ? { type: "checkbox", checked: "" } : { type: "checkbox" });
      else this.propText(m(ve, "input-longtext"), v);
    }
  }

  propText(p, v) {
    const s = v && typeof v === "object" ? JSON.stringify(v) : `${v ?? ""}`, link = /^\s*\[\[([^[\]|]+)(?:\|([^[\]]+))?\]\]\s*$/.exec(s);
    if (link) this.el(p, "a", "internal-link", { "data-href": link[1].trim() }).textContent = (link[2] || link[1]).trim();
    else if (/^https?:\/\/\S+$/i.test(s)) this.el(p, "a", "external-link", { href: s }).textContent = s;
    else p.textContent = s;
  }

  async settle() {
    if (this.dead()) return;
    const t0 = Date.now(), quiet = () => new Promise(res => {
      let q = 0, done = false;
      const end = () => { if (!done) { done = true; mo.disconnect(); ct(q); ct(mx); res(); } };
      const mo = new MutationObserver(() => { ct(q); q = st(end, 200); });
      mo.observe(this.root, { childList: true, subtree: true, attributes: true, characterData: true });
      q = st(end, 200); const mx = st(end, 1500);
    });
    for (let last = -1, since = t0; !this.dead() && Date.now() - t0 < 12e3; ) {
      await quiet(); if (this.dead()) return;
      const n = this.root.querySelectorAll(PENDING).length;
      if (!n || (n === last && Date.now() - since > 1500)) break;
      if (n !== last) { last = n; since = Date.now(); }
    }
    if (this.dead()) return;
    if (qs(this.root,
      MATH_SEL) && typeof obs.finishRenderMath === "function") await Promise.race([Promise.resolve().then(() => obs.finishRenderMath()).catch(() => {}),
      sleep(3e3)]);
    if (this.dead()) return;
    const imgs = qsa(this.root, "img");
    for (const i of imgs) if (ga(i, "loading") === "lazy") sa(i, "loading", "eager");
    await Promise.race([Promise.all(imgs.map(i => (i.complete ? 0 : new Promise(r => { i.addEventListener("load", r,
      { once: true }); i.addEventListener("error", r, { once: true }); })))), sleep(1e4)]);
  }

  prepare() {
    const ancs = new Map();
    for (const d of this.docs) {
      const hs = new Map(); let n = 0;
      for (const h of qsa(d.sz, "h1,h2,h3,h4,h5,h6")) {
        if (h.closest(".markdown-embed,.internal-embed")) continue;
        if (!h.id) h.id = `ph-${d.idx}-${n++}`;
        const k = normH(ga(h, "data-heading") || h.textContent); if (k && !hs.has(k)) hs.set(k, h.id);
      }
      ancs.set(d.file.path, { doc: d.el.id, hs });
      [...d.sz.children].find(c => !c.classList.contains("mod-ui") && !c.classList.contains("markdown-preview-pusher"))?.classList.add("pf");
    }
    const split = lt => { try { return obs.parseLinktext(lt); } catch { return { path: lt, subpath: "" }; } };
    const target = (lk, from) => (lk.path ? this.app.metadataCache.getFirstLinkpathDest(lk.path, from.path) : from);
    const embedOf = n => n.parentElement?.closest(".markdown-embed[src]");
    const source = (n, d) => { const e = embedOf(n), from = e ? source(e, d) : d.file; return (e && target(split(ga(e, "src")), from)) || from; };
    for (const d of this.docs) for (const a of qsa(d.sz, "a.internal-link")) {
      const p = split(ga(a, "data-href") || ga(a, "href") || ""), from = source(a, d), dst = target(p, from), emb = embedOf(a);
      const inf = { path: dst?.path || "", sub: p.subpath || "", anc: "" }, kn = dst ? ancs.get(dst.path) : null;
      const key = inf.sub && !inf.sub.startsWith("#^") ? normH(inf.sub.split("#").filter(Boolean).pop()) : "";
      const near = key && emb && dst === from ? qsa(emb, "h1,h2,h3,h4,h5,h6").find(h => embedOf(h) === emb && normH(ga(h, "data-heading") || h.textContent) === key) : null;
      if (near) inf.anc = near.id ||= `pe-${this.links.length}`;
      else if (kn) inf.anc = (key && kn.hs.get(key)) || kn.doc;
      a.classList.toggle("is-unresolved", !dst);
      this.linkInfo.set(a, inf); this.links.push(a);
    }
    this.callouts = qsa(this.root, ".callout.is-collapsed");
    sp(this.root, "width", "700px", "important"); this.root.getBoundingClientRect(); rp(this.root, "width");
    this.baseFont = this.win.getComputedStyle(this.docs[0]?.viewEl || this.root).fontFamily || "sans-serif";
  }

  copyStyles(keep) {
    if (this.destroyed || !this.doc) return;
    for (const o of qsa(this.doc.head, "style[data-op]")) o.remove();
    for (const sh of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) {
      let css = ""; try { css = sheetCss(sh, keep, document.baseURI, this.plugin.cssCache); } catch (e) { console.error("Orbit PDF", e); }
      if (!css) continue;
      const s = this.el(null, "style", "", { "data-op": "" }); s.textContent = css;
      this.doc.head.insertBefore(s, this.baseS);
    }
  }

  async apply(s) {
    if (this.dead()) return;
    const { root: r, doc, win, app, plugin } = this, cs = e => win.getComputedStyle(e), main = this.docs[0]?.viewEl || doc.body;
    const probe = v => {
      const p = this.el(main, "span");
      p.style.cssText = `position:absolute;visibility:hidden;color:${v}`; const c = cs(p).color; p.remove(); return c; };
    this.setTheme(s);
    for (const [c, on] of [["print", s.usePrintStyles], ["nt", !s.includeTitle], ["np", !s.showProperties], ["wc", s.wrapCode], ["av", s.avoidBreaks],
      ["sg", s.pageSize === "Single"], ["bh1", s.breakBefore === "h1" || s.breakBefore === "h2"], ["bh2", s.breakBefore === "h2"], ["bhr",
      s.breakBefore === "hr"]]) r.classList.toggle(c, Boolean(on));
    for (const c of this.callouts) {
      c.classList.toggle("is-collapsed", !s.expandCallouts);
      const bd = qs(c, ":scope>.callout-content"); if (bd) bd.style.display = s.expandCallouts ? "" : "none";
      qs(c, ":scope>.callout-title>.callout-fold")?.classList.toggle("is-collapsed", !s.expandCallouts);
    }
    const sk = `${Boolean(s.usePrintStyles)}:${plugin.cssVersion || 0}`;
    if (this.sk !== sk) {
      if (plugin.cssCache && !plugin.cssCache.size) await loadLinked(plugin.cssCache);
      if (this.dead()) return;
      this.copyStyles(Boolean(s.usePrintStyles)); this.sk = sk;
    }
    this.userS.textContent = s.customCss || "";
    const fam = fontList(s.fontFamily), fsz = num(s.fontSize, 0);
    this.optS.textContent = (fam ? `body.pb{--font-text:${fam},${this.baseFont}!important}` : "") + (fsz > 0 ? `body.pb{--font-text-size:${clamp(fsz, 6, 72)}px!important}` : "");
    for (const p of this.patches) p.v ? sp(p.n, "font-family", p.v) : rp(p.n, "font-family");
    this.patches = [];
    const cjk = cjkFallbackFonts(s.cjkFont);
    if (cjk) {
      const mk = cjk.split(",")[0].replace(/["']/g, "").trim().toLowerCase(), has = x => x.toLowerCase().includes(mk), bs = cs(doc.body);
      const css = ["--font-text", "--font-interface", "--font-monospace",
        "--font-mermaid"].map(k => { const v = bs.getPropertyValue(k).trim(); return v && !has(v) ? `${k}:${v},${cjk}!important;` : ""; }).join("");
      if (css) this.optS.textContent += `body.pb{${css}}`;
      const wk = doc.createTreeWalker(r, NodeFilter.SHOW_TEXT), seen = new Set();
      for (let nd; (nd = wk.nextNode()); ) {
        const p = nd.parentElement; if (!p || seen.has(p) || !CJK_RE.test(nd.nodeValue)) continue; seen.add(p);
        const l = cs(p).fontFamily; if (!l || has(l)) continue;
        this.patches.push({ n: p, v: p.style.getPropertyValue("font-family") }); sp(p, "font-family", `${l},${cjk}`);
      }
    }
    const vn = encodeURIComponent(app.vault.getName());
    for (const a of this.links) {
      const i = this.linkInfo.get(a); if (!i) continue;
      if (i.anc) sa(a, "href", `#${i.anc}`);
      else if (i.path && s.internalLinks === "obsidian") sa(a, "href", `obsidian://open?vault=${vn}&file=${encodeURIComponent(i.path + i.sub)}`);
      else a.removeAttribute("href");
    }
    const g = computeGeometry(s, this.noteW), tw = Math.max(100, Math.round(g.layoutWidth));
    if (Math.abs(win.innerWidth - tw) > 2) await new Promise(res => {
      const end = () => { ct(tm); this.win?.removeEventListener("resize", end); res(); }, tm = st(end, 400);
      win.addEventListener("resize", end);
      try { win.resizeTo(tw, Math.max(100, Math.round((g.height - g.top - g.bottom) * PX / g.scale))); } catch { end(); }
    });
    if (this.dead()) return;
    sp(r, "width", `${g.layoutWidth}px`, "important"); r.getBoundingClientRect();
    try { await Promise.race([doc.fonts.ready, sleep(4e3)]); } catch {}
    if (this.dead()) return;
    for (const n of qsa(r, ".fit")) { rp(n, "zoom"); n.classList.remove("fit"); }
    if (s.fitWide) {
      const shrink = (n, room, width) => { fitZoom(room, z => { sp(n, "zoom", `${z}`); return width(); }); n.classList.add("fit"); };
      for (const e of qsa(r, "table")) {
        const p = e.parentElement, c = p && !p.closest(".fit") ? cs(p) : null, room = c ? p.clientWidth - num(c.paddingLeft, 0) - num(c.paddingRight, 0) : 0;
        if (!(room > 0 && e.offsetWidth > room + 1)) continue;
        const own = [e.style.getPropertyValue("width"), e.style.getPropertyPriority("width")], lines = 1 + Math.max(...[...e.rows].map(x => x.cells.length));
        sp(e, "width", "min-content", "important");
        shrink(e, room - lines * PRINTED_LINE_PX, () => e.getBoundingClientRect().width);
        sp(e, "width", ...own);
      }
      for (const e of qsa(r, s.wrapCode ? ".math-block" : ".math-block,pre:not(.frontmatter)")) {
        const room = e.clientWidth; if (!e.closest(".fit") && room > 0 && e.scrollWidth > room + 1) shrink(e, room, () => room * e.scrollWidth / e.clientWidth);
      }
    }
    g.pageHeight = g.single ? clamp(this.printedHeight(r) * g.scale / PX + g.top + g.bottom + 1, 20, MAX_PAGE_MM) : g.height;
    rp(r, "width");
    const now = window.moment?.(), vars = {
      title: this.title, date: now ? now.format("YYYY-MM-DD") : new Date().toISOString().slice(0, 10), time: now ? now.format("HH:mm") : "", vault: app.vault.getName() };
    const box = `font:400 ${Math.round(clamp(num(s.hfFontSize, 9), 5, 24) * 100) / 100}pt/1.3 ${cs(main).fontFamily || this.baseFont};color:${probe("var(--text-muted)")};`;
    let pcss = `@page{size:${mm(g.width)} ${mm(g.pageHeight)};margin:${[g.top, g.right, g.bottom, g.left].map(mm).join(" ")};${s.pageBackground
      ? `background:${probe("var(--background-primary)")};` : ""}`;
    for (const [e, px] of [["top", "header"], ["bottom", "footer"]]) for (const [al, sf] of [["left", "Left"], ["center", "Center"], ["right", "Right"]]) {
      const c = tplContent(s[px + sf], vars); if (c) pcss += `@${e}-${al}{content:${c};text-align:${al};${box}}`;
    }
    this.pageS.textContent = `${pcss}}`; this.geom = g;
  }

  printedHeight(r) {
    const lines = [];
    for (const table of qsa(r, "table.fit")) {
      const width = `${PRINTED_LINE_PX / num(table.style.getPropertyValue("zoom"), 1)}px`;
      for (const cell of qsa(table, "td,th")) {
        const now = this.win.getComputedStyle(cell);
        for (const side of ["top", "right", "bottom", "left"].map(s => `border-${s}-width`)) {
          if (num(now.getPropertyValue(side), 0) > 0) lines.push([cell, side, width, cell.style.getPropertyValue(side), cell.style.getPropertyPriority(side)]);
        }
      }
    }
    for (const [cell, side, width] of lines) sp(cell, side, width, "important");
    const { height } = r.getBoundingClientRect();
    for (const [cell, side, , ...own] of lines) sp(cell, side, ...own);
    return height;
  }

  print(filepath, s, open) {
    if (this.dead() || !this.win || !this.geom) return Promise.reject(new Error("The print window could not be opened."));
    const ipc = this.win.require("electron").ipcRenderer, before = fileStamp(filepath);
    const opts = {
      filepath, open: Boolean(open), printBackground: true, preferCSSPageSize: true, scale: this.geom.scale,
        generateDocumentOutline: Boolean(s.outline), generateTaggedPDF: Boolean(s.outline) };
    if (s.pageRange) {
      const rng = parsePageRange(s.pageRange, s.pageCount || 0);
      if (!rng.ok) return Promise.reject(new Error("The page range does not fit this document."));
      if (rng.text) opts.pageRanges = rng.text;
    }
    const hs = s.outline
      ? qsa(this.root, 'h1,h2,h3,h4,h5,h6,[role="heading"]').filter(n => n.getClientRects().length).map(n => n.textContent.replace(/\s+/g,
      " ").trim()).filter(Boolean) : [];
    return new Promise((res, rej) => {
      let settled = false;
      const clear = () => {
        ct(tm);
        try { ipc.removeListener("print-to-pdf", done); } catch {}
        if (this.cancelPrint === cancel) this.cancelPrint = null;
      };
      const cancel = () => {
        if (settled) return;
        settled = true;
        clear();
        rej(new Error("The print window could not be opened."));
      };
      const tm = st(() => {
        if (settled) return;
        settled = true;
        clear();
        rej(new Error("Printing took too long."));
      }, 18e4);
      const done = async () => {
        if (settled) return;
        settled = true;
        clear();
        const now = fileStamp(filepath);
        if (!now || now === before) {
          return rej(new Error(opts.pageRanges
            ? "The PDF file was not written. Check that the page range fits the document."
            : "The PDF file was not written."));
        }
        try { await repairPdf(filepath, hs); } catch (e) { console.error("Orbit PDF", e); }
        res(fs.statSync(filepath).size);
      };
      this.cancelPrint?.();
      this.cancelPrint = cancel;
      ipc.once("print-to-pdf", done);
      ipc.send("print-to-pdf", opts);
    });
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ready = false;
    const cancel = this.cancelPrint;
    this.cancelPrint = null;
    try { cancel?.(); } catch {}
    try { this.component.unload(); } catch {}
    try { this.win?.close(); } catch {}
    this.win = this.doc = this.root = this.vc = this.geom = null;
    this.docs = this.links = this.callouts = this.patches = [];
  }
}

module.exports = {
  PAPER, MAX_PAGE_MM, DEFAULT_SETTINGS, PLUGIN_KEYS, sleep, clamp, num, parsePageRange, settingsKey, computeGeometry, fitZoom, fontList, cjkFallbackFonts, fontChoices,
    PrintDocument, sheetCss, rewriteCssText };
