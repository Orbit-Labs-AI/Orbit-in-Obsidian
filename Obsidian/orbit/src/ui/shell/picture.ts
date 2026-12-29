import { fromAccount, pictureLimits, type LastPicture } from "../../contracts/ui.ts";
import type { Stay } from "../../kernel/index.ts";
import type { Win } from "../life.ts";

const KEEP_TAGS = new Set([
  "div", "span", "p", "section", "article", "header", "footer", "main", "nav", "aside",
  "ul", "ol", "li", "dl", "dt", "dd", "h1", "h2", "h3", "h4", "h5", "h6",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td",
  "strong", "em", "b", "i", "small", "mark", "code", "pre", "time", "blockquote", "hr", "br",
]);
const SPAN_TAGS = new Set(["a", "button", "label", "summary"]);
const BOX_TAGS = new Set(["img", "video", "audio", "canvas"]);
const VOID_TAGS = new Set(["br", "hr"]);
const SAFE_DATA_ATTRS = new Set([
  "data-kind", "data-density", "data-state", "data-tone", "data-along", "data-level", "data-on", "data-open", "data-part",
]);
const SAFE_STYLE_PROPS = new Set([
  "width", "height", "min-width", "min-height", "max-width", "max-height",
  "inline-size", "block-size", "min-inline-size", "min-block-size", "max-inline-size", "max-block-size",
  "flex", "flex-basis", "grid-template-columns", "grid-template-rows", "grid-column", "grid-row",
  "gap", "row-gap", "column-gap",
  "padding", "padding-top", "padding-right", "padding-bottom", "padding-left", "padding-inline", "padding-block",
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left", "margin-inline", "margin-block",
  "display", "position", "top", "left", "right", "bottom", "inset", "transform",
  "--orbit-columns", "--orbit-level", "--orbit-port", "--orbit-share",
]);
const UNSAFE_STYLE_VALUE = /url\s*\(|expression\s*\(|@import|javascript:|data:|behavior:|[{};<>]/i;
const SAFE_TOKEN = /^[a-zA-Z0-9_-]{1,80}$/;
const SAFE_DATA_VALUE = /^[a-zA-Z0-9_-]{0,40}$/;

type VEl = { readonly tag: string; readonly attrs: readonly (readonly [string, string])[]; readonly children: readonly VNode[] };
type VNode = string | VEl;

function cleanClasses(raw: string | null): string {
  if (!raw) return "";
  return raw.split(/\s+/).filter(token => SAFE_TOKEN.test(token)).join(" ");
}

function cleanStyle(raw: string | null): string {
  if (!raw) return "";
  const kept: string[] = [];
  for (const part of raw.split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (!val || !SAFE_STYLE_PROPS.has(prop) || UNSAFE_STYLE_VALUE.test(val)) continue;
    kept.push(`${prop}:${val}`);
  }
  return kept.join(";");
}

function hiddenByStyle(el: Element): boolean {
  const style = el.getAttribute("style");
  if (!style) return false;
  return /(?:^|;)\s*display\s*:\s*none\b/i.test(style) || /(?:^|;)\s*visibility\s*:\s*hidden\b/i.test(style);
}

function boxSize(el: Element): string {
  let w = 0, h = 0;
  try {
    const rect = el.getBoundingClientRect?.();
    if (rect && rect.width > 0 && rect.height > 0) {
      w = Math.round(rect.width);
      h = Math.round(rect.height);
    }
  } catch {}
  if (!w) {
    const attrW = Number(el.getAttribute("width"));
    if (Number.isFinite(attrW) && attrW > 0) w = Math.round(attrW);
  }
  if (!h) {
    const attrH = Number(el.getAttribute("height"));
    if (Number.isFinite(attrH) && attrH > 0) h = Math.round(attrH);
  }
  const parts = ["display:inline-block"];
  if (w > 0) parts.push(`width:${w}px`);
  if (h > 0) parts.push(`height:${h}px`);
  return parts.join(";");
}

function collectElement(el: Element): VEl | null {
  if (el.hasAttribute(fromAccount) || el.hasAttribute("hidden") || hiddenByStyle(el)) return null;
  const rawTag = el.tagName.toLowerCase();
  if (BOX_TAGS.has(rawTag)) {
    return { tag: "span", attrs: [["class", "orbit orbit-picture-box"], ["style", boxSize(el)]], children: [] };
  }
  const tag = KEEP_TAGS.has(rawTag) ? rawTag : SPAN_TAGS.has(rawTag) ? "span" : null;
  if (!tag) return null;
  const attrs: [string, string][] = [];
  const cls = cleanClasses(el.getAttribute("class"));
  if (cls) attrs.push(["class", cls]);
  const style = cleanStyle(el.getAttribute("style"));
  if (style) attrs.push(["style", style]);
  for (const attr of [...el.attributes]) {
    const name = attr.name.toLowerCase();
    if (SAFE_DATA_ATTRS.has(name) && SAFE_DATA_VALUE.test(attr.value)) attrs.push([name, attr.value]);
  }
  const children: VNode[] = VOID_TAGS.has(tag) ? [] : collectChildren(el);
  return { tag, attrs, children };
}

function collectChildren(root: Element): VNode[] {
  const out: VNode[] = [];
  for (let node = root.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 3) {
      const text = node.nodeValue ?? "";
      if (text) out.push(text);
    } else if (node.nodeType === 1) {
      const child = collectElement(node as Element);
      if (child) out.push(child);
    }
  }
  return out;
}

const escText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (val: string) => escText(val).replace(/"/g, "&quot;");

function openTag(el: VEl): string {
  if (!el.attrs.length) return `<${el.tag}>`;
  return `<${el.tag} ${el.attrs.map(([k, v]) => `${k}="${escAttr(v)}"`).join(" ")}>`;
}

function serializeFull(node: VNode): string {
  if (typeof node === "string") return escText(node);
  const open = openTag(node);
  if (VOID_TAGS.has(node.tag)) return open;
  return `${open}${node.children.map(serializeFull).join("")}</${node.tag}>`;
}

function serializeBudget(nodes: readonly VNode[], budget: number): { readonly html: string; readonly cut: boolean } {
  let out = "";
  let left = budget;
  for (const node of nodes) {
    if (left <= 0) return { html: out, cut: true };
    if (typeof node === "string") {
      const encoded = escText(node);
      if (encoded.length <= left) {
        out += encoded;
        left -= encoded.length;
      } else {
        return { html: out, cut: true };
      }
      continue;
    }
    const whole = serializeFull(node);
    if (whole.length <= left) {
      out += whole;
      left -= whole.length;
      continue;
    }
    if (VOID_TAGS.has(node.tag) || !node.children.some(child => typeof child !== "string")) {
      return { html: out, cut: true };
    }
    const open = openTag(node);
    const close = `</${node.tag}>`;
    const shell = open.length + close.length;
    if (shell >= left) return { html: out, cut: true };
    const inner = serializeBudget(node.children, left - shell);
    if (inner.html) {
      out += open + inner.html + close;
      left -= shell + inner.html.length;
    }
    return { html: out, cut: true };
  }
  return { html: out, cut: false };
}

export function captureMarkup(root: Element, limit = pictureLimits.letters): string {
  const nodes = collectChildren(root);
  if (!nodes.length) return "";
  return serializeBudget(nodes, limit).html;
}

function buildInto(nodes: readonly VNode[], doc: Document, into: HTMLElement): boolean {
  let any = false;
  for (const node of nodes) {
    if (typeof node === "string") {
      into.append(doc.createTextNode(node));
      if (node.trim()) any = true;
    } else {
      const el = doc.createElement(node.tag);
      for (const [k, v] of node.attrs) el.setAttribute(k, v);
      const childAny = buildInto(node.children, doc, el);
      into.append(el);
      if (childAny || node.tag === "span" && el.classList.contains("orbit-picture-box")) any = true;
    }
  }
  return any;
}

export function drawPictureMarkup(win: Win, markup: string, into: HTMLElement): boolean {
  const parsed = new win.DOMParser().parseFromString(markup, "text/html");
  const clean = collectChildren(parsed.body);
  into.replaceChildren();
  return buildInto(clean, into.ownerDocument, into);
}

export function pictureMatches(
  picture: LastPicture,
  expected: { readonly of: string; readonly under: LastPicture["under"]; readonly width: number },
): boolean {
  if (picture.of !== expected.of) return false;
  if (picture.under.build !== expected.under.build) return false;
  if (picture.under.workspace !== expected.under.workspace) return false;
  if (picture.under.language !== expected.under.language) return false;
  if (!Number.isFinite(picture.width) || !Number.isFinite(expected.width)) return false;
  return Math.abs(picture.width - expected.width) <= pictureLimits.width;
}

export function widthOf(place: HTMLElement, win: Win): number {
  const rect = place.getBoundingClientRect?.();
  if (rect && rect.width > 0) return rect.width;
  if (place.clientWidth > 0) return place.clientWidth;
  const inline = parseFloat(place.style.width);
  if (Number.isFinite(inline) && inline > 0) return inline;
  try {
    const computed = parseFloat(win.getComputedStyle(place).width);
    if (Number.isFinite(computed) && computed > 0) return computed;
  } catch {}
  return 0;
}

export function isAtTop(place: HTMLElement, live: HTMLElement | null): boolean {
  if ((place.scrollTop ?? 0) > 2) return false;
  if (live && (live.scrollTop ?? 0) > 2) return false;
  const root = live ?? place;
  for (const el of root.querySelectorAll<HTMLElement>("*")) {
    if ((el.scrollTop ?? 0) > 2) return false;
  }
  return true;
}

export function watchStay(stay: Stay, onNews: () => void): Stay {
  const wrap = <Args extends unknown[]>(fn: (...args: Args) => void) => (...args: Args) => {
    onNews();
    fn(...args);
  };
  return {
    ...stay,
    live: ((of: unknown, query: unknown, show: (...args: unknown[]) => void) => stay.live(of as never, query as never, wrap(show) as never)) as Stay["live"],
    answer: ((op: unknown, input: unknown, show: (...args: unknown[]) => void, failed?: (error: unknown) => void) =>
      stay.answer(op as never, input as never, wrap(show) as never, failed)) as Stay["answer"],
    items: ((point: unknown, show: (...args: unknown[]) => void) => stay.items(point as never, wrap(show) as never)) as Stay["items"],
    settings: ((of: unknown, show: (...args: unknown[]) => void) => stay.settings(of as never, wrap(show) as never)) as Stay["settings"],
    rights: ((show: (...args: unknown[]) => void) => stay.rights(wrap(show) as never)) as Stay["rights"],
    modules: ((show: (...args: unknown[]) => void) => stay.modules(wrap(show) as never)) as Stay["modules"],
  };
}
