import type { Axis, Clip, ElementRule } from "./reach.ts";

export type { Axis, ElementRule };

export interface RectBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface Bounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface NodeRef {
  readonly selector: string;
  readonly tag: string;
  readonly role?: string;
  readonly rect: RectBox;
}

export type OverflowRule =
  | string
  | ((element: Element, axis: Axis) => boolean);

export interface InspectContext {
  readonly doc: Document;
  readonly view: Window;
  readonly rootEl: Element;
  readonly scrollRoot: Element;
  readonly isDocRoot: boolean;
  readonly pannable: ((el: Element) => boolean) | null;
  readonly styles: Map<Element, CSSStyleDeclaration>;
  readonly rects: Map<Element, Bounds>;
  readonly hiddenCache: Map<Element, boolean>;
  readonly srHiddenCache: Map<Element, boolean>;
  readonly clipCache: Map<Element, Clip | null>;
  readonly boxCache: Map<Element, Element | null>;
  windowPlayClip: Clip | undefined;
  windowFixedClip: Clip | undefined;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const NON_RENDERED_TAGS = "script,style,noscript,template,title,desc,metadata,defs,marker,symbol,clipPath,mask,pattern,option";
const MODAL_SELECTOR = "[role='dialog'][aria-modal='true'],[data-kind='dialog'],dialog[open]";
const OVERLAY_ROLE_SELECTOR = "[role='menu'],[role='listbox'],[role='tooltip'],[role='alertdialog']";
const BACKDROP_SELECTOR = ".modal-bg,.orbit-dialog-cover,[data-modal-backdrop]";
const SAFE_ORBIT_TOKEN = /^orbit-[a-z0-9][a-z0-9-]{0,31}$/;

const KNOWN_ARIA_ROLES: ReadonlySet<string> = new Set([
  "alert", "alertdialog", "application", "article", "banner", "blockquote", "button",
  "caption", "cell", "checkbox", "code", "columnheader", "combobox", "complementary",
  "contentinfo", "definition", "deletion", "dialog", "directory", "docu" + "ment",
  "emphasis", "feed", "figure", "form", "generic", "grid", "gridcell", "group",
  "heading", "img", "insertion", "link", "list", "listbox", "listitem", "log", "main",
  "mark", "marquee", "math", "menu", "menubar", "menuitem", "menuitemcheckbox",
  "menuitemradio", "meter", "navigation", "none", "note", "option", "paragraph",
  "presentation", "progressbar", "radio", "radiogroup", "region", "row", "rowgroup",
  "rowheader", "scrollbar", "search", "searchbox", "separator", "slider", "spinbutton",
  "status", "strong", "subscript", "superscript", "switch", "tab", "table", "tablist",
  "tabpanel", "term", "textbox", "time", "timer", "toolbar", "tooltip", "tree",
  "treegrid", "treeitem",
]);

export function makeElementRule(rule: ElementRule | undefined): ((el: Element) => boolean) | null {
  if (rule === undefined) return null;
  if (typeof rule === "function") return rule;
  return el => safeMatches(el, rule);
}

export function isDocumentNode(value: Element | Document): value is Document {
  return value.nodeType === 9;
}

export function createContext(root: Element | Document, pannable?: ElementRule): InspectContext {
  const isDoc = isDocumentNode(root);
  const doc = isDoc ? root : root.ownerDocument;
  if (!doc) throw new Error("inspect: the root belongs to no page");
  const view = doc.defaultView;
  if (!view) throw new Error("inspect: the page has no view");
  const rootEl = isDoc ? (root.body ?? root.documentElement) : root;
  if (!rootEl || rootEl.nodeType !== 1) throw new Error("inspect: the page has no element to measure");
  if (rootEl.isConnected === false) throw new Error("inspect: the root is not attached to its page");
  const scrollRoot = isDoc ? (doc.scrollingElement ?? doc.documentElement ?? rootEl) : rootEl;
  return {
    doc,
    view,
    rootEl,
    scrollRoot,
    isDocRoot: isDoc,
    pannable: makeElementRule(pannable),
    styles: new Map(),
    rects: new Map(),
    hiddenCache: new Map(),
    srHiddenCache: new Map(),
    clipCache: new Map(),
    boxCache: new Map(),
    windowPlayClip: undefined,
    windowFixedClip: undefined,
  };
}

export function isSvg(el: Element): boolean {
  return el.namespaceURI === SVG_NS;
}

export function styleOf(el: Element, ctx: InspectContext): CSSStyleDeclaration {
  const cached = ctx.styles.get(el);
  if (cached) return cached;
  const computed = ctx.view.getComputedStyle(el);
  ctx.styles.set(el, computed);
  return computed;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function rectOf(el: Element, ctx?: InspectContext): Bounds {
  const cached = ctx?.rects.get(el);
  if (cached) return cached;
  const r = el.getBoundingClientRect();
  const bounds: Bounds = {
    left: r.left,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  };
  ctx?.rects.set(el, bounds);
  return bounds;
}

export function scaleOf(el: Element, bounds: Bounds): readonly [number, number] {
  const sized = el as Element & { readonly offsetWidth?: number; readonly offsetHeight?: number };
  const offsetW = sized.offsetWidth ?? 0;
  const offsetH = sized.offsetHeight ?? 0;
  const rawX = offsetW > 0 ? bounds.width / offsetW : 1;
  const rawY = offsetH > 0 ? bounds.height / offsetH : 1;
  return [
    Number.isFinite(rawX) && rawX > 0 ? rawX : 1,
    Number.isFinite(rawY) && rawY > 0 ? rawY : 1,
  ];
}

export function innerRectOf(el: Element, cs: CSSStyleDeclaration, ctx?: InspectContext): Bounds {
  const b = rectOf(el, ctx);
  if (isSvg(el) || cs.display === "inline") return b;
  const [scaleX, scaleY] = scaleOf(el, b);
  const left = b.left + (el.clientLeft || 0) * scaleX;
  const top = b.top + (el.clientTop || 0) * scaleY;
  const borderX = ((Number.parseFloat(cs.borderLeftWidth) || 0) + (Number.parseFloat(cs.borderRightWidth) || 0)) * scaleX;
  const borderY = ((Number.parseFloat(cs.borderTopWidth) || 0) + (Number.parseFloat(cs.borderBottomWidth) || 0)) * scaleY;
  const scaledClientW = el.clientWidth * scaleX;
  const scaledClientH = el.clientHeight * scaleY;
  const width = el.clientWidth > 0 || borderX >= b.width - 0.5 ? scaledClientW : Math.max(0, b.width - borderX);
  const height = el.clientHeight > 0 || borderY >= b.height - 0.5 ? scaledClientH : Math.max(0, b.height - borderY);
  return { left, top, right: left + width, bottom: top + height, width, height };
}

export function intersectBounds(a: Bounds, b: Bounds): Bounds | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return null;
  return { left, top, right, bottom, width, height };
}

export function safeMatches(el: Element, selector: string): boolean {
  try {
    return typeof el.matches === "function" && el.matches(selector);
  } catch {
    return false;
  }
}

export function safeClosest(el: Element, selector: string): Element | null {
  try {
    return typeof el.closest === "function" ? el.closest(selector) : null;
  } catch {
    return null;
  }
}

function isZeroAreaClipPath(clipPath: string): boolean {
  const match = /^inset\(([^)]+)\)/.exec(clipPath.trim());
  if (!match) return false;
  const body = match[1]!.split(/\bround\b/i)[0]!.trim();
  if (!body) return false;
  const parts = body.split(/\s+/).map(token => {
    const pct = /^(-?[0-9.]+)%$/.exec(token);
    return pct ? Number.parseFloat(pct[1]!) : 0;
  });
  if (parts.length === 0 || parts.length > 4) return false;
  const top = parts[0]!;
  const right = parts[1] ?? top;
  const bottom = parts[2] ?? top;
  const left = parts[3] ?? right;
  return top + bottom >= 100 || left + right >= 100;
}

export function isSrHidden(el: Element, ctx: InspectContext): boolean {
  const cached = ctx.srHiddenCache.get(el);
  if (cached !== undefined) return cached;
  let hidden = false;
  for (let cur: Element | null = el; cur && cur.nodeType === 1 && cur !== ctx.doc.body && cur !== ctx.doc.documentElement; cur = cur.parentElement) {
    const cs = styleOf(cur, ctx);
    const positioned = cs.position === "absolute" || cs.position === "fixed";
    if (positioned && cs.clip && cs.clip !== "auto" && cs.clip !== "none") {
      hidden = true;
      break;
    }
    if (cs.clipPath && isZeroAreaClipPath(cs.clipPath)) {
      hidden = true;
      break;
    }
  }
  ctx.srHiddenCache.set(el, hidden);
  return hidden;
}

export function isHidden(el: Element, ctx: InspectContext): boolean {
  const cached = ctx.hiddenCache.get(el);
  if (cached !== undefined) return cached;
  let hidden = false;
  if (safeClosest(el, NON_RENDERED_TAGS)) {
    hidden = true;
  } else {
    const ownStyle = styleOf(el, ctx);
    if (ownStyle.display === "none" || ownStyle.visibility === "hidden" || ownStyle.visibility === "collapse") {
      hidden = true;
    } else if (ownStyle.display !== "contents") {
      const checkVis = (el as Element & { checkVisibility?: (opts?: Record<string, boolean>) => boolean }).checkVisibility;
      if (typeof checkVis === "function" && !checkVis.call(el, { opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) {
        hidden = true;
      }
    }
    if (!hidden) {
      let effectiveOpacity = 1;
      for (let cur: Element | null = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        if (cur.hasAttribute("hidden")) {
          hidden = true;
          break;
        }
        const cs = styleOf(cur, ctx);
        if (cs.display === "none") {
          hidden = true;
          break;
        }
        const op = Number.parseFloat(cs.opacity);
        if (Number.isFinite(op)) effectiveOpacity *= op;
        if (effectiveOpacity <= 0.01) {
          hidden = true;
          break;
        }
      }
    }
    if (!hidden && isSrHidden(el, ctx)) hidden = true;
    if (!hidden && ownStyle.display !== "contents" && el !== ctx.rootEl) {
      const r = rectOf(el, ctx);
      if (r.width < 0.5 || r.height < 0.5) hidden = true;
    }
  }
  ctx.hiddenCache.set(el, hidden);
  return hidden;
}

function hasVisibleBoxEdge(cs: CSSStyleDeclaration): boolean {
  if (cs.boxShadow && cs.boxShadow !== "none") return true;
  if (cs.backgroundImage && cs.backgroundImage !== "none") return true;
  const sides: readonly [string, string][] = [
    [cs.borderTopWidth, cs.borderTopStyle],
    [cs.borderRightWidth, cs.borderRightStyle],
    [cs.borderBottomWidth, cs.borderBottomStyle],
    [cs.borderLeftWidth, cs.borderLeftStyle],
  ];
  return sides.some(([w, s]) => (Number.parseFloat(w) || 0) > 0 && s !== "none" && s !== "hidden");
}

function hasPaintedBackground(cs: CSSStyleDeclaration): boolean {
  const bg = cs.backgroundColor;
  if (!bg || bg === "transparent" || bg === "rgba(0, 0, 0, 0)") return false;
  const alphaMatch = /rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\s*\)/i.exec(bg);
  if (alphaMatch) return Number.parseFloat(alphaMatch[1] ?? "0") > 0.05;
  const slash = /\/\s*([0-9.]+)(%?)\s*\)/.exec(bg);
  if (slash) {
    const val = Number.parseFloat(slash[1] ?? "0");
    return (slash[2] === "%" ? val / 100 : val) > 0.05;
  }
  return true;
}

function inheritedBackgroundOf(el: Element, ctx: InspectContext): string | null {
  for (let cur = el.parentElement; cur && cur.nodeType === 1; cur = cur.parentElement) {
    const cs = styleOf(cur, ctx);
    if (hasPaintedBackground(cs)) return cs.backgroundColor;
  }
  return null;
}

export function paintsBox(cs: CSSStyleDeclaration): boolean {
  return hasPaintedBackground(cs) || hasVisibleBoxEdge(cs);
}

export function nearestPaintedBox(el: Element, ctx: InspectContext): Element | null {
  const cached = ctx.boxCache.get(el);
  if (cached !== undefined) return cached;
  let found: Element | null = null;
  for (let cur = el.parentElement; cur && cur !== ctx.rootEl && cur !== ctx.doc.body && cur !== ctx.doc.documentElement; cur = cur.parentElement) {
    if (isSvg(cur)) break;
    const cs = styleOf(cur, ctx);
    if (cs.display === "inline" || cs.display === "contents") continue;
    if (hasVisibleBoxEdge(cs)) {
      found = cur;
      break;
    }
    if (hasPaintedBackground(cs)) {
      const behind = inheritedBackgroundOf(cur, ctx);
      if (behind === null || behind !== cs.backgroundColor) {
        found = cur;
        break;
      }
    }
  }
  ctx.boxCache.set(el, found);
  return found;
}

export function paintsOpaqueBackground(cs: CSSStyleDeclaration): boolean {
  const bg = cs.backgroundColor;
  if (!bg || bg === "transparent" || bg === "rgba(0, 0, 0, 0)") return false;
  const rgba = /rgba\(\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*([0-9.]+)\s*\)/i.exec(bg);
  if (rgba) return Number.parseFloat(rgba[1] ?? "0") >= 0.85;
  const slash = /\/\s*([0-9.]+)(%?)\s*\)/.exec(bg);
  if (slash) {
    const val = Number.parseFloat(slash[1] ?? "0");
    return (slash[2] === "%" ? val / 100 : val) >= 0.85;
  }
  return true;
}

export function overlayLayerOf(el: Element, ctx: InspectContext): Element | null {
  for (let cur: Element | null = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
    if (safeMatches(cur, MODAL_SELECTOR)) return cur;
    if (safeMatches(cur, OVERLAY_ROLE_SELECTOR)) {
      const cs = styleOf(cur, ctx);
      if ((cs.position === "absolute" || cs.position === "fixed") && paintsOpaqueBackground(cs)) return cur;
    }
    if (cur === ctx.rootEl) break;
  }
  return null;
}

export function scrolledStickyOf(el: Element, ctx: InspectContext): Element | null {
  let sticky: Element | null = null;
  let stickyStyle: CSSStyleDeclaration | null = null;
  let opaque = false;
  const docScroll = ctx.doc.scrollingElement ?? ctx.doc.documentElement;
  for (let cur: Element | null = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
    const cs = styleOf(cur, ctx);
    if (!sticky) {
      if (paintsOpaqueBackground(cs)) opaque = true;
      if (cs.position === "sticky" && opaque) {
        sticky = cur;
        stickyStyle = cs;
      }
      if (cur === ctx.rootEl) break;
    } else {
      const isDocScroller = cur === docScroll || cur === ctx.doc.documentElement;
      const canScrollY = isDocScroller || cs.overflowY === "auto" || cs.overflowY === "scroll";
      const canScrollX = isDocScroller || cs.overflowX === "auto" || cs.overflowX === "scroll";
      const sticksBottom = Boolean(stickyStyle && stickyStyle.bottom && stickyStyle.bottom !== "auto");
      const sticksRight = Boolean(stickyStyle && stickyStyle.right && stickyStyle.right !== "auto");
      const scrollsY = canScrollY && (cur.scrollTop > 0 || (sticksBottom && cur.clientHeight > 0 && cur.scrollTop + cur.clientHeight < cur.scrollHeight - 1));
      const scrollsX = canScrollX && (cur.scrollLeft > 0 || (sticksRight && cur.clientWidth > 0 && cur.scrollLeft + cur.clientWidth < cur.scrollWidth - 1));
      if (scrollsY || scrollsX) return sticky;
      if (canScrollY || canScrollX) return null;
    }
  }
  return null;
}

export function isModalBackdrop(el: Element, ctx: InspectContext): boolean {
  if (overlayLayerOf(el, ctx) !== null) return true;
  for (let cur: Element | null = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
    if (safeMatches(cur, BACKDROP_SELECTOR)) return true;
    if (cur === ctx.rootEl) break;
  }
  return false;
}

export function flowNested(outer: Element, inner: Element, ctx: InspectContext): boolean {
  if (!outer.contains(inner)) return false;
  for (let cur: Element | null = inner; cur && cur !== outer; cur = cur.parentElement) {
    const cs = styleOf(cur, ctx);
    if (cs.position === "absolute" || cs.position === "fixed") return false;
    if (cs.float && cs.float !== "none") return false;
    if (cs.transform && cs.transform !== "none") return false;
  }
  return true;
}

export function isReachableScroll(el: Element, axis: Axis, ctx: InspectContext): boolean {
  const cs = styleOf(el, ctx);
  const ov = axis === "x" ? cs.overflowX : cs.overflowY;
  if (ov !== "auto" && ov !== "scroll") return false;
  if (el.clientWidth <= 0 || el.clientHeight <= 0) return false;
  if (cs.pointerEvents === "none") return false;
  if (safeClosest(el, "[inert]")) return false;
  return true;
}

export function normalizeRules<T>(value: T | readonly T[] | undefined): readonly T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value as T];
}

export function isDeclaredExpectedOverflow(el: Element, axis: Axis, rules: readonly OverflowRule[]): boolean {
  const attr = el.getAttribute("data-orbit-expected-overflow");
  if (attr) {
    const tokens = attr.trim().toLowerCase().split(/\s+/);
    if (tokens.includes("both") || tokens.includes(axis)) return true;
  }
  for (const rule of rules) {
    if (typeof rule === "string") {
      if (safeMatches(el, rule)) return true;
    } else if (rule(el, axis)) {
      return true;
    }
  }
  return false;
}

export function isAllowedExpectedOverflow(el: Element, axis: Axis, ctx: InspectContext, rules: readonly OverflowRule[]): boolean {
  return isDeclaredExpectedOverflow(el, axis, rules) && isReachableScroll(el, axis, ctx);
}

export function safeOrbitToken(raw: string): string | null {
  const trimmed = raw.trim();
  return SAFE_ORBIT_TOKEN.test(trimmed) ? trimmed : null;
}

export function safeAriaRole(raw: string): string | null {
  const lowered = raw.trim().toLowerCase();
  return KNOWN_ARIA_ROLES.has(lowered) ? lowered : null;
}

function nthOfType(el: Element): number {
  const parent = el.parentElement;
  if (!parent) return 1;
  const tag = el.localName || el.tagName.toLowerCase();
  let index = 0;
  for (const child of Array.from(parent.children)) {
    if ((child.localName || child.tagName.toLowerCase()) === tag) {
      index += 1;
      if (child === el) return index;
    }
  }
  return 1;
}

export function selectorOf(el: Element, rootEl: Element): string {
  const parts: string[] = [];
  for (let cur: Element | null = el, depth = 0; cur && cur.nodeType === 1 && depth < 4; cur = cur.parentElement, depth += 1) {
    const tag = cur.localName || cur.tagName.toLowerCase();
    const idToken = cur.id ? safeOrbitToken(cur.id) : null;
    if (idToken) {
      parts.unshift(`${tag}#${idToken}`);
      break;
    }
    const classes: string[] = [];
    for (const raw of Array.from(cur.classList)) {
      const token = safeOrbitToken(raw);
      if (token) {
        classes.push(token);
        if (classes.length === 2) break;
      }
    }
    if (classes.length > 0) {
      parts.unshift(`${tag}.${classes.join(".")}`);
    } else {
      const nth = nthOfType(cur);
      parts.unshift(nth > 1 ? `${tag}:nth-of-type(${nth})` : tag);
    }
    if (cur === rootEl) break;
  }
  const joined = parts.join(">");
  return joined.length > 96 ? joined.slice(joined.length - 96) : joined;
}

export function nodeRefOf(el: Element, rootEl: Element, ctx?: InspectContext): NodeRef {
  const r = rectOf(el, ctx);
  const role = el.getAttribute("role");
  const safeRole = role ? safeAriaRole(role) : null;
  const base: NodeRef = {
    selector: selectorOf(el, rootEl),
    tag: el.localName || el.tagName.toLowerCase(),
    rect: {
      left: round1(r.left),
      top: round1(r.top),
      width: round1(r.width),
      height: round1(r.height),
    },
  };
  return safeRole ? { ...base, role: safeRole } : base;
}

export interface Collected<T> {
  readonly items: readonly T[];
  readonly truncated: boolean;
}

export function collectElements(rootEl: Element, maxElements: number, ignore: ((el: Element) => boolean) | null): Collected<Element> {
  const result: Element[] = [];
  const stack: Element[] = [rootEl];
  while (stack.length > 0) {
    if (result.length >= maxElements) return { items: result, truncated: true };
    const current = stack.pop()!;
    if (ignore && ignore(current)) continue;
    result.push(current);
    const children = current.children;
    for (let i = children.length - 1; i >= 0; i -= 1) {
      const child = children[i];
      if (child) stack.push(child);
    }
  }
  return { items: result, truncated: false };
}
