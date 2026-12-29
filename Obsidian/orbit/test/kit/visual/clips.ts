import { innerRectOf, isSvg, rectOf, safeClosest, scaleOf, styleOf, type Bounds, type InspectContext } from "./dom.ts";
import type { Axis, Clip, ClipSide } from "./reach.ts";

const NO_OVERFLOW_DISPLAY = new Set([
  "inline", "contents", "table-row", "table-row-group",
  "table-header-group", "table-footer-group", "table-column", "table-column-group",
]);

const WILL_CHANGE_FIXED = new Set([
  "transform", "translate", "rotate", "scale", "perspective", "filter", "backdrop-filter", "contain",
]);

type ExtendedStyle = CSSStyleDeclaration & {
  readonly translate?: string;
  readonly rotate?: string;
  readonly scale?: string;
  readonly backdropFilter?: string;
  readonly contain?: string;
  readonly contentVisibility?: string;
  readonly willChange?: string;
  readonly webkitLineClamp?: string;
};

function prop(cs: ExtendedStyle, camel: keyof ExtendedStyle, cssName: string): string {
  const direct = cs[camel];
  if (typeof direct === "string" && direct) return direct;
  return typeof cs.getPropertyValue === "function" ? cs.getPropertyValue(cssName) : "";
}

function hasPaintContain(cs: ExtendedStyle): boolean {
  const contain = prop(cs, "contain", "contain");
  return /\b(?:paint|strict|content)\b/.test(contain);
}

export function holdsFixed(el: Element, ctx: InspectContext): boolean {
  const cs = styleOf(el, ctx) as ExtendedStyle;
  for (const [camel, cssName] of [
    ["transform", "transform"],
    ["translate", "translate"],
    ["rotate", "rotate"],
    ["scale", "scale"],
    ["perspective", "perspective"],
    ["filter", "filter"],
    ["backdropFilter", "backdrop-filter"],
  ] as const) {
    const val = prop(cs, camel, cssName);
    if (val && val !== "none") return true;
  }
  const contain = prop(cs, "contain", "contain");
  if (/\b(?:layout|paint|strict|content)\b/.test(contain)) return true;
  if (prop(cs, "contentVisibility", "content-visibility") === "auto") return true;
  const willChange = prop(cs, "willChange", "will-change");
  if (willChange && willChange !== "auto") {
    for (const token of willChange.split(/[\s,]+/)) {
      if (WILL_CHANGE_FIXED.has(token)) return true;
    }
  }
  return false;
}

export function containerOf(el: Element, ctx: InspectContext): Element | null {
  const docEl = ctx.doc.documentElement;
  if (el === docEl) return null;
  const pos = styleOf(el, ctx).position;
  if (pos === "fixed") {
    for (let cur = el.parentElement; cur && cur !== docEl; cur = cur.parentElement) {
      if (holdsFixed(cur, ctx)) return cur;
    }
    return null;
  }
  if (pos === "absolute") {
    if (!isSvg(el) && "offsetParent" in el) {
      const op = (el as Element & { readonly offsetParent: Element | null }).offsetParent;
      for (let cur = el.parentElement; cur && cur !== op && cur !== docEl; cur = cur.parentElement) {
        if (holdsFixed(cur, ctx)) return cur;
      }
      return op;
    }
    return el.parentElement;
  }
  return el.parentElement;
}

function scrollPlay(offset: number, scrollSize: number, clientSize: number, scale: number, reversed: boolean): readonly [number, number] {
  const max = Math.max(0, scrollSize - clientSize);
  if (max <= 0) return [0, 0];
  if (reversed) {
    const cur = Math.min(0, offset);
    return [cur * scale, (max + cur) * scale];
  }
  const cur = Math.max(0, offset);
  return [-(max - cur) * scale, cur * scale];
}

function isReversedAxis(cs: CSSStyleDeclaration, axis: Axis): boolean {
  const flex = cs.display === "flex" || cs.display === "inline-flex";
  if (axis === "y") return flex && cs.flexDirection === "column-reverse";
  const rtl = cs.direction === "rtl";
  const rowRev = flex && cs.flexDirection === "row-reverse";
  return rtl !== rowRev;
}

function windowOverflow(ctx: InspectContext): readonly [string, string, boolean] {
  const docEl = ctx.doc.documentElement;
  const body = ctx.doc.body;
  const docCs = docEl ? styleOf(docEl, ctx) : null;
  const bodyCs = body ? styleOf(body, ctx) : null;
  const htmlVisible = !docCs || (docCs.overflowX === "visible" && docCs.overflowY === "visible");
  const ovX = htmlVisible && bodyCs ? bodyCs.overflowX : (docCs?.overflowX ?? "visible");
  const ovY = htmlVisible && bodyCs ? bodyCs.overflowY : (docCs?.overflowY ?? "visible");
  return [ovX, ovY, htmlVisible];
}

function windowClip(ctx: InspectContext, withPlay: boolean): Clip {
  if (withPlay && ctx.windowPlayClip) return ctx.windowPlayClip;
  if (!withPlay && ctx.windowFixedClip) return ctx.windowFixedClip;
  const docEl = ctx.doc.documentElement;
  const vw = docEl?.clientWidth || ctx.view.innerWidth || 0;
  const vh = docEl?.clientHeight || ctx.view.innerHeight || 0;
  const [ovX, ovY] = windowOverflow(ctx);
  const scroller = ctx.doc.scrollingElement ?? docEl ?? ctx.doc.body;
  const scrollerCs = scroller ? styleOf(scroller, ctx) : null;
  const rtl = scrollerCs?.direction === "rtl";
  const playX: readonly [number, number] = withPlay && scroller && ovX !== "hidden" && ovX !== "clip"
    ? scrollPlay(scroller.scrollLeft, scroller.scrollWidth, vw, 1, Boolean(rtl))
    : [0, 0];
  const playY: readonly [number, number] = withPlay && scroller && ovY !== "hidden" && ovY !== "clip"
    ? scrollPlay(scroller.scrollTop, scroller.scrollHeight, vh, 1, false)
    : [0, 0];
  const clip: Clip = {
    by: null,
    x: { from: 0, to: vw, play: playX },
    y: { from: 0, to: vh, play: playY },
    outer: null,
    closed: vw < 2 || vh < 2,
  };
  if (withPlay) ctx.windowPlayClip = clip;
  else ctx.windowFixedClip = clip;
  return clip;
}

function sidePlay(el: Element, cs: CSSStyleDeclaration, axis: Axis, scale: number, ctx: InspectContext): readonly [number, number] {
  if (ctx.pannable && ctx.pannable(el)) return [-Infinity, Infinity];
  const ov = axis === "x" ? cs.overflowX : cs.overflowY;
  if (ov !== "auto" && ov !== "scroll") return [0, 0];
  if (cs.pointerEvents === "none" || safeClosest(el, "[inert]")) return [0, 0];
  const clientSize = axis === "x" ? el.clientWidth : el.clientHeight;
  if (clientSize <= 0) return [0, 0];
  const scrollSize = axis === "x" ? el.scrollWidth : el.scrollHeight;
  const offset = axis === "x" ? el.scrollLeft : el.scrollTop;
  return scrollPlay(offset, scrollSize, clientSize, scale, isReversedAxis(cs, axis));
}

export function outerClipOf(el: Element, ctx: InspectContext): Clip | null {
  const parent = containerOf(el, ctx);
  if (parent) return clipOf(parent, ctx);
  return windowClip(ctx, styleOf(el, ctx).position !== "fixed");
}

export function clipOf(el: Element | null, ctx: InspectContext): Clip | null {
  if (!el) return windowClip(ctx, true);
  if (ctx.clipCache.has(el)) return ctx.clipCache.get(el)!;
  const docEl = ctx.doc.documentElement;
  if (el === docEl) {
    const win = windowClip(ctx, true);
    ctx.clipCache.set(el, win);
    return win;
  }
  const outer = outerClipOf(el, ctx);
  if (el === ctx.doc.body) {
    const [, , htmlVisible] = windowOverflow(ctx);
    if (htmlVisible) {
      ctx.clipCache.set(el, outer);
      return outer;
    }
  }
  if (isSvg(el) && el.parentElement && isSvg(el.parentElement)) {
    ctx.clipCache.set(el, outer);
    return outer;
  }
  const cs = styleOf(el, ctx) as ExtendedStyle;
  const blockified = cs.position === "absolute" || cs.position === "fixed";
  if (NO_OVERFLOW_DISPLAY.has(cs.display) && !blockified) {
    ctx.clipCache.set(el, outer);
    return outer;
  }
  const paintContain = hasPaintContain(cs);
  const clipX = paintContain || cs.overflowX !== "visible";
  const clipY = paintContain || cs.overflowY !== "visible";
  if (!clipX && !clipY) {
    ctx.clipCache.set(el, outer);
    return outer;
  }
  const inner = innerRectOf(el, cs, ctx);
  const [scaleX, scaleY] = scaleOf(el, rectOf(el, ctx));
  const x: ClipSide | null = clipX
    ? { from: inner.left, to: inner.right, play: sidePlay(el, cs, "x", scaleX, ctx) }
    : null;
  const y: ClipSide | null = clipY
    ? { from: inner.top, to: inner.bottom, play: sidePlay(el, cs, "y", scaleY, ctx) }
    : null;
  const closed = Boolean(outer?.closed || (x && x.to - x.from < 2) || (y && y.to - y.from < 2));
  const clip: Clip = { by: el, x, y, outer, closed };
  ctx.clipCache.set(el, clip);
  return clip;
}

function resolveInsetLength(token: string, span: number): number | null {
  const calc = /^calc\(\s*([0-9.]+)%\s*([+-])\s*([0-9.]+)px\s*\)$/.exec(token);
  if (calc) {
    const base = (Number.parseFloat(calc[1]!) / 100) * span;
    const delta = Number.parseFloat(calc[3]!);
    return calc[2] === "-" ? base - delta : base + delta;
  }
  const pct = /^(-?[0-9.]+)%$/.exec(token);
  if (pct) return (Number.parseFloat(pct[1]!) / 100) * span;
  const px = /^(-?[0-9.]+)(?:px)?$/.exec(token);
  if (px) return Number.parseFloat(px[1]!);
  return null;
}

function clipPathInsetBox(el: Element, cs: CSSStyleDeclaration, ctx: InspectContext): Bounds | null {
  const cp = cs.clipPath;
  if (!cp || cp === "none") return null;
  const match = /^inset\((.+)\)$/.exec(cp.trim());
  if (!match) return null;
  const body = match[1]!.split(/\bround\b/i)[0]!.trim();
  if (!body) return null;
  const tokens = body.match(/calc\([^)]+\)|\S+/g);
  if (!tokens || tokens.length === 0 || tokens.length > 4) return null;
  const r = rectOf(el, ctx);
  const vals = tokens.map((tok, i) => resolveInsetLength(tok, i % 2 === 0 ? r.height : r.width));
  if (vals.some(v => v === null)) return null;
  const topIn = vals[0]!;
  const rightIn = vals[1] ?? topIn;
  const bottomIn = vals[2] ?? topIn;
  const leftIn = vals[3] ?? rightIn;
  const left = r.left + leftIn;
  const top = r.top + topIn;
  const right = r.right - rightIn;
  const bottom = r.bottom - bottomIn;
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

export function paintedNow(box: Bounds, start: Clip | null, ctx: InspectContext, fromEl?: Element): Bounds | null {
  let { left, top, right, bottom } = box;
  for (let c = start; c && c.by; c = c.outer) {
    if (c.by !== ctx.rootEl && !ctx.rootEl.contains(c.by)) break;
    if (c.x) {
      left = Math.max(left, c.x.from);
      right = Math.min(right, c.x.to);
    }
    if (c.y) {
      top = Math.max(top, c.y.from);
      bottom = Math.min(bottom, c.y.to);
    }
    if (right <= left || bottom <= top) return null;
  }
  if (fromEl) {
    for (let cur: Element | null = fromEl; cur && cur.nodeType === 1; cur = cur.parentElement) {
      const inset = clipPathInsetBox(cur, styleOf(cur, ctx), ctx);
      if (inset) {
        left = Math.max(left, inset.left);
        top = Math.max(top, inset.top);
        right = Math.min(right, inset.right);
        bottom = Math.min(bottom, inset.bottom);
        if (right <= left || bottom <= top) return null;
      }
      if (cur === ctx.rootEl) break;
    }
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

export function showsCut(from: Element, clip: Clip, axis: Axis, ctx: InspectContext): boolean {
  const by = clip.by;
  if (!by) return false;
  const cs = styleOf(by, ctx) as ExtendedStyle;
  if (axis === "y") {
    const raw = prop(cs, "webkitLineClamp", "-webkit-line-clamp") || prop(cs, "webkitLineClamp", "line-clamp");
    const lines = Number.parseInt(raw, 10);
    return Number.isFinite(lines) && lines > 0;
  }
  if (!cs.textOverflow || cs.textOverflow === "clip") return false;
  if (/^(?:inline-)?(?:flex|grid)$/.test(cs.display)) return false;
  let cur: Element | null = from;
  while (cur && cur !== by) {
    const curCs = styleOf(cur, ctx);
    if (curCs.position === "absolute" || curCs.position === "fixed") return false;
    if (curCs.display !== "contents" && !/^inline(?:-|$)/.test(curCs.display)) {
      const parent: Element | null = cur.parentElement;
      if (!parent || parent === by || !/^inline-(?:flex|grid)$/.test(styleOf(parent, ctx).display)) return false;
    }
    cur = cur.parentElement;
  }
  return cur === by;
}
