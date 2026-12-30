import { parse } from "../markdown/parser.ts";

export const SVG_NS = "http://www.w3.org/2000/svg";
export const MAX_CACHE_BYTES = 4 * 1024 * 1024;
export const MAX_CACHE_ENTRY_BYTES = 400 * 1024;
export interface ViewBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export interface ExtractedDiagramBlock { readonly line: number; readonly lang: "mermaid" | "heatmap" | "orbit-folders"; readonly source: string; readonly lineCount: number }
type Block = ReturnType<typeof parse>["roots"][number];

const URL_REF_RE = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g;
const XML_ESC: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** The title that stands in the picture itself. */
export const titleIn = (svg: { querySelector(find: string): { readonly textContent: string | null } | null }): string => svg.querySelector(":scope > title, .pele-title, .orbit-diagrams-heat-title")?.textContent?.replace(/\s+/g, " ").trim() ?? "";

export const escapeXml = (text: string): string => String(text ?? "").replace(/[&<>"']/g, ch => XML_ESC[ch] ?? ch);

export function hashDiagramKey(input: string): string {
  const str = String(input ?? "");
  let a = 2166136261, b = 2654435769;
  for (let i = 0; i < str.length; i += 1) { const c = str.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ (c + i), 2246822519); }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}-${str.length}`;
}

export class ByteLruCache<T> {
  readonly #map = new Map<string, { readonly value: T; readonly bytes: number }>();
  readonly #maxBytes: number; readonly #maxEntry: number; #bytes = 0;
  constructor(maxBytes = MAX_CACHE_BYTES, maxEntry = MAX_CACHE_ENTRY_BYTES) { this.#maxBytes = maxBytes; this.#maxEntry = maxEntry; }
  get bytes(): number { return this.#bytes; }
  get size(): number { return this.#map.size; }
  get(key: string): T | undefined { const e = this.#map.get(key); if (!e) return undefined; this.#map.delete(key); this.#map.set(key, e); return e.value; }
  put(key: string, value: T, bytes: number): void {
    if (!Number.isFinite(bytes) || bytes <= 0 || bytes > this.#maxEntry) return;
    const prev = this.#map.get(key);
    if (prev) this.#bytes -= prev.bytes;
    this.#map.delete(key); this.#map.set(key, { value, bytes }); this.#bytes += bytes;
    for (const [k, v] of this.#map) { if (this.#bytes <= this.#maxBytes) break; this.#map.delete(k); this.#bytes -= v.bytes; }
  }
  clear(): void { this.#map.clear(); this.#bytes = 0; }
}

export function parseViewBox(raw: string | null | undefined): ViewBox | null {
  const p = String(raw ?? "").trim().split(/[\s,]+/).map(Number);
  return p.length === 4 && p.every(Number.isFinite) && p[2]! > 0 && p[3]! > 0 ? { x: p[0]!, y: p[1]!, w: p[2]!, h: p[3]! } : null;
}

const numDim = (v: string | undefined): number => { const s = String(v ?? "").trim(), n = !s || s.endsWith("%") ? 0 : Number.parseFloat(s); return Number.isFinite(n) && n > 0 ? n : 0; };

export function normalizeSvgMarkup(svgText: string): { readonly markup: string; readonly width: number; readonly height: number } {
  const raw = String(svgText ?? ""), open = /<svg(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(raw);
  if (!open) return { markup: raw, width: 0, height: 0 };
  let tag = open[0];
  const attrs = new Map<string, string>(), attrRe = /\s([^\s=/>]+)\s*=\s*("[^"]*"|'[^']*')/g;
  for (const m of tag.matchAll(attrRe)) attrs.set(m[1]!.toLowerCase(), m[2]!.slice(1, -1));
  const vb = parseViewBox(attrs.get("viewbox")), width = numDim(attrs.get("width")), height = numDim(attrs.get("height"));
  const w = width || vb?.w || 0, h = height || vb?.h || 0, add: string[] = [];
  if (!attrs.has("xmlns")) add.push(`xmlns="${SVG_NS}"`);
  if (w && !width) add.push(`width="${w}"`);
  if (h && !height) add.push(`height="${h}"`);
  if ((w && !width) || (h && !height)) tag = tag.replace(attrRe, (a, name: string) => { const k = name.toLowerCase(); return (k === "width" && w && !width) || (k === "height" && h && !height) ? "" : a; });
  if (add.length) { const i = tag.endsWith("/>") ? tag.length - 2 : tag.length - 1; tag = `${tag.slice(0, i)} ${add.join(" ")}${tag.slice(i)}`; }
  return { markup: raw.slice(0, open.index) + tag + raw.slice(open.index + open[0].length), width: w, height: h };
}

export function svgIsolator(prefix: string) {
  let serial = 0;
  return (svg: string, tag = `${prefix}${++serial}`) => isolate(svg, tag);
}

export const isolateSvgIds = svgIsolator("orbit-diagrams-c");

function isolate(svg: string, tag: string): string {
  const map = new Map<string, string>();
  const out = svg.replace(/(<[^>]*?\s)id=(["'])([^"']+)\2/g, (_m, pre: string, q: string, id: string) => {
    const next = id.startsWith(`${tag}-`) ? id : `${tag}-${id}`;
    map.set(id, next);
    return `${pre}id=${q}${next}${q}`;
  });
  if (!map.size) return svg;
  return out
    .replace(URL_REF_RE, (m, id: string) => (map.has(id) ? `url(#${map.get(id)!})` : m))
    .replace(/(\b(?:xlink:)?href=["'])#([^"']+)(["'])/g, (m, a: string, id: string, b: string) => (map.has(id) ? `${a}#${map.get(id)!}${b}` : m))
    .replace(/(\baria-(?:labelledby|describedby)=["'])([^"']+)(["'])/g, (_m, a: string, v: string, b: string) => `${a}${v.split(/\s+/).map(id => map.get(id) ?? id).join(" ")}${b}`)
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_m, a: string, css: string, b: string) => {
      let s = css;
      for (const [f, t] of map) if (f !== t) s = s.replace(new RegExp(`#${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "g"), `#${t}`);
      return `${a}${s}${b}`;
    });
}

export function extractDiagramBlocks(markdown: string): ExtractedDiagramBlock[] {
  const tree = parse(markdown), out: ExtractedDiagramBlock[] = [];
  const visit = (block: Block) => {
    if (block.kind === "code" && block.fence !== null) {
      const lang = block.info.trim().split(/\s+/)[0]?.toLowerCase() ?? "", prefix = tree.prefix(block);
      const rawLines = tree.source(block).replace(/\r\n?/g, "\n").split("\n").map(l => (prefix && l.startsWith(prefix) ? l.slice(prefix.length) : l));
      const source = rawLines.slice(1, block.closed && rawLines.length > 1 ? rawLines.length - 1 : rawLines.length).join("\n");
      const line = tree.locate(block).line + 1, lineCount = source ? source.split("\n").length : 0;
      if (lang === "mermaid" || lang === "heatmap" || lang === "orbit-folders") out.push({ line, lang, source, lineCount });
      else if (lang === "orbit") {
        const first = source.split("\n").find(l => l.trim() && !l.trim().startsWith("#"));
        if (first && /^folders(?:\s*[:：]|\s*$)/i.test(first.trim())) out.push({ line, lang: "orbit-folders", source, lineCount });
      }
    }
    for (const child of block.children) visit(child);
  };
  for (const root of tree.roots) visit(root);
  return out;
}
