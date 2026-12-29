import { clipOf, outerClipOf, paintedNow, showsCut } from "./clips.ts";
import {
  collectElements,
  createContext,
  flowNested,
  innerRectOf,
  intersectBounds,
  isAllowedExpectedOverflow,
  isHidden,
  isModalBackdrop,
  isSvg,
  makeElementRule,
  nearestPaintedBox,
  paintsBox,
  nodeRefOf,
  normalizeRules,
  overlayLayerOf,
  rectOf,
  round1,
  safeClosest,
  safeMatches,
  scrolledStickyOf,
  styleOf,
  type Axis,
  type Bounds,
  type Collected,
  type ElementRule,
  type InspectContext,
  type NodeRef,
  type OverflowRule,
  type RectBox,
} from "./dom.ts";
import { reach, type Box, type Cut } from "./reach.ts";

export type { Axis, ElementRule, NodeRef, OverflowRule, RectBox };

export type Severity = "error" | "warn";

export type GeometryKind =
  | "overlap"
  | "horizontal-spill"
  | "unreachable-clipping"
  | "small-target"
  | "scan";

export type FindingCode =
  | "control-overlap"
  | "text-overlap"
  | "control-occluded"
  | "root-horizontal-spill"
  | "element-horizontal-spill"
  | "container-horizontal-spill"
  | "text-clipped"
  | "element-clipped"
  | "truncated-without-reveal"
  | "placeholder-clipped"
  | "target-too-small"
  | "scan-truncated";

export interface Finding {
  readonly kind: GeometryKind;
  readonly severity: Severity;
  readonly code: FindingCode;
  readonly target: NodeRef;
  readonly related?: NodeRef;
  readonly metrics: Readonly<Record<string, number>>;
  readonly message: string;
}

export interface InspectOptions {
  readonly checks?: readonly GeometryKind[];
  readonly mode?: "desktop" | "touch" | "auto";
  readonly minTargetPx?: number;
  readonly tolerancePx?: number;
  readonly overlapPx?: number;
  readonly overlapAreaPx?: number;
  readonly maxFindings?: number;
  readonly maxPerCode?: number;
  readonly maxElements?: number;
  readonly allowOverflow?: OverflowRule | readonly OverflowRule[];
  readonly fullTextOf?: (element: Element) => string | null;
  readonly pannable?: ElementRule;
  readonly ignore?: ElementRule;
  readonly checkOcclusion?: boolean;
}

interface TextRun {
  readonly owner: Element;
  readonly text: string;
  readonly rects: readonly Bounds[];
}

interface IndexedBox {
  readonly index: number;
  readonly box: Bounds;
}

const ALL_CHECKS: readonly GeometryKind[] = [
  "overlap",
  "horizontal-spill",
  "unreachable-clipping",
  "small-target",
];

const CONTROL_SELECTOR = [
  "a[href]", "button", "input:not([type='hidden'])", "select", "textarea", "summary",
  "[role='button']", "[role='tab']", "[role='switch']", "[role='checkbox']", "[role='radio']",
  "[role='menuitem']", "[role='option']", "[role='combobox']", "[role='slider']",
  "[role='spinbutton']", "[tabindex]:not([tabindex='-1'])",
].join(",");

const CONTAINER_ROLES = new Set([
  "dialog", "treegrid", "grid", "listbox", "menu", "tablist", "toolbar", "region", "row",
]);

const NATIVE_CONTROL_TAGS = new Set(["a", "button", "input", "select", "textarea", "summary"]);
const WIDGET_ROLES = new Set([
  "button", "link", "tab", "switch", "checkbox", "radio", "menuitem", "menuitemcheckbox",
  "menuitemradio", "option", "combobox", "slider", "spinbutton", "textbox", "searchbox", "treeitem",
]);

const TEXT_INPUT_EXCLUDED = new Set([
  "hidden", "checkbox", "radio", "range", "color", "button", "submit", "reset", "image", "file",
]);

const FORMULA_SELECTOR = ".katex,mjx-container";

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function isControlElement(el: Element): boolean {
  if (!safeMatches(el, CONTROL_SELECTOR)) return false;
  const role = el.getAttribute("role");
  return !role || !CONTAINER_ROLES.has(role.toLowerCase());
}

function isTouchViewport(ctx: InspectContext): boolean {
  const mm = ctx.view.matchMedia;
  if (typeof mm !== "function") return false;
  try {
    return mm.call(ctx.view, "(hover: none), (pointer: coarse)").matches;
  } catch {
    return false;
  }
}

function isIgnoredTree(el: Element, rootEl: Element, ignore: ((el: Element) => boolean) | null): boolean {
  if (!ignore) return false;
  for (let cur: Element | null = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
    if (ignore(cur)) return true;
    if (cur === rootEl) break;
  }
  return false;
}

function collectTextRuns(
  ctx: InspectContext,
  maxElements: number,
  ignore: ((el: Element) => boolean) | null,
): Collected<TextRun> {
  const runs: TextRun[] = [];
  if (typeof ctx.doc.createTreeWalker !== "function") return { items: runs, truncated: false };
  const walker = ctx.doc.createTreeWalker(ctx.rootEl, 4);
  const range = typeof ctx.doc.createRange === "function" ? ctx.doc.createRange() : null;
  const seenSvgText = new Set<Element>();

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (runs.length >= maxElements) return { items: runs, truncated: true };
    const rawText = node.nodeValue;
    if (!rawText) continue;
    const text = normalizeText(rawText);
    if (!text) continue;
    const parent = node.parentElement;
    if (!parent || isIgnoredTree(parent, ctx.rootEl, ignore) || isHidden(parent, ctx)) continue;

    if (isSvg(parent)) {
      const textEl = safeClosest(parent, "text");
      if (!textEl || seenSvgText.has(textEl) || isHidden(textEl, ctx)) continue;
      seenSvgText.add(textEl);
      const r = rectOf(textEl, ctx);
      if (r.width >= 1 && r.height >= 1) {
        runs.push({ owner: textEl, text: normalizeText(textEl.textContent ?? text), rects: [r] });
      }
      continue;
    }

    if (!range) continue;
    let rects: Bounds[] = [];
    try {
      range.selectNodeContents(node);
      rects = Array.from(range.getClientRects())
        .filter(r => r.width >= 1 && r.height >= 1)
        .map(r => ({
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        }));
    } catch {
      rects = [];
    }
    if (rects.length > 0) runs.push({ owner: parent, text, rects });
  }
  return { items: runs, truncated: false };
}

function pairKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

interface Collector {
  readonly findings: Finding[];
  readonly add: (finding: Finding) => boolean;
  readonly isCapped: (code: FindingCode) => boolean;
}

function createCollector(maxFindings: number, maxPerCode: number): Collector {
  const findings: Finding[] = [];
  const counts = new Map<FindingCode, number>();
  const isCapped = (code: FindingCode): boolean =>
    findings.length >= maxFindings || (counts.get(code) ?? 0) >= maxPerCode;
  const add = (finding: Finding): boolean => {
    if (isCapped(finding.code)) return false;
    counts.set(finding.code, (counts.get(finding.code) ?? 0) + 1);
    findings.push(finding);
    return true;
  };
  return { findings, add, isCapped };
}

function checkOverlap(
  ctx: InspectContext,
  controls: readonly Element[],
  textRuns: readonly TextRun[],
  overlapPx: number,
  overlapAreaPx: number,
  checkOcclusion: boolean,
  collector: Collector,
): void {
  const { add, isCapped } = collector;
  const controlBoxes: IndexedBox[] = [];
  const controlIndex = new Map<Element, number>();
  const controlRectsOf = (el: Element): readonly Bounds[] => {
    if (styleOf(el, ctx).display === "inline" && typeof el.getClientRects === "function") {
      const raw = Array.from(el.getClientRects())
        .filter(r => r.width >= 1 && r.height >= 1)
        .map(r => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }));
      if (raw.length > 0) return raw;
    }
    return [rectOf(el, ctx)];
  };

  for (let i = 0; i < controls.length; i += 1) {
    const el = controls[i]!;
    controlIndex.set(el, i);
    const clip = outerClipOf(el, ctx);
    for (const r of controlRectsOf(el)) {
      const vis = paintedNow(r, clip, ctx, el);
      if (vis && vis.width >= 1 && vis.height >= 1) controlBoxes.push({ index: i, box: vis });
    }
  }

  controlBoxes.sort((a, b) => a.box.left - b.box.left || a.box.top - b.box.top);
  const overlappingControls = new Set<string>();

  for (let i = 0; i < controlBoxes.length; i += 1) {
    if (isCapped("control-overlap")) break;
    const a = controlBoxes[i]!;
    const elA = controls[a.index]!;
    const layerA = overlayLayerOf(elA, ctx);
    const stickyA = scrolledStickyOf(elA, ctx);
    for (let j = i + 1; j < controlBoxes.length; j += 1) {
      if (isCapped("control-overlap")) break;
      const b = controlBoxes[j]!;
      if (b.box.left >= a.box.right - overlapPx) break;
      if (a.index === b.index) continue;
      const hit = intersectBounds(a.box, b.box);
      if (!hit || hit.width <= overlapPx || hit.height <= overlapPx) continue;
      const area = hit.width * hit.height;
      if (area <= overlapAreaPx) continue;
      const elB = controls[b.index]!;
      if (elA.contains(elB) || elB.contains(elA)) continue;
      if (layerA !== overlayLayerOf(elB, ctx)) continue;
      const stickyB = scrolledStickyOf(elB, ctx);
      if ((stickyA !== null || stickyB !== null) && stickyA !== stickyB) continue;
      const key = pairKey(a.index, b.index);
      if (overlappingControls.has(key)) continue;
      overlappingControls.add(key);
      const refA = nodeRefOf(elA, ctx.rootEl, ctx);
      const refB = nodeRefOf(elB, ctx.rootEl, ctx);
      add({
        kind: "overlap",
        severity: "error",
        code: "control-overlap",
        target: refA,
        related: refB,
        metrics: { overlapWidth: round1(hit.width), overlapHeight: round1(hit.height), overlapArea: round1(area) },
        message: `Controls overlap by ${round1(hit.width)}x${round1(hit.height)} px (${refA.selector} and ${refB.selector})`,
      });
    }
  }

  if (!isCapped("text-overlap")) {
    const textBoxes: IndexedBox[] = [];
    for (let i = 0; i < textRuns.length; i += 1) {
      const run = textRuns[i]!;
      const ownerClip = clipOf(run.owner, ctx);
      if (ownerClip?.closed) continue;
      for (const r of run.rects) {
        const padY = r.height * 0.12;
        const trimmed: Bounds = {
          left: r.left + 1,
          right: r.right - 1,
          top: r.top + padY,
          bottom: r.bottom - padY,
          width: r.width - 2,
          height: r.height - padY * 2,
        };
        if (trimmed.width <= 0 || trimmed.height <= 0) continue;
        const clipped = paintedNow(trimmed, ownerClip, ctx, run.owner);
        if (clipped) textBoxes.push({ index: i, box: clipped });
      }
    }

    textBoxes.sort((a, b) => a.box.left - b.box.left || a.box.top - b.box.top);
    const textPairs = new Set<string>();

    for (let i = 0; i < textBoxes.length; i += 1) {
      if (isCapped("text-overlap")) break;
      const a = textBoxes[i]!;
      const runA = textRuns[a.index]!;
      const layerA = overlayLayerOf(runA.owner, ctx);
      const stickyA = scrolledStickyOf(runA.owner, ctx);
      const formulaA = safeClosest(runA.owner, FORMULA_SELECTOR);
      for (let j = i + 1; j < textBoxes.length; j += 1) {
        if (isCapped("text-overlap")) break;
        const b = textBoxes[j]!;
        if (b.box.left >= a.box.right - overlapPx) break;
        if (a.index === b.index) continue;
        const hit = intersectBounds(a.box, b.box);
        if (!hit || hit.width <= overlapPx || hit.height <= overlapPx) continue;
        const area = hit.width * hit.height;
        if (area <= 4) continue;
        const runB = textRuns[b.index]!;
        if (runA.owner === runB.owner) continue;
        if (flowNested(runA.owner, runB.owner, ctx) || flowNested(runB.owner, runA.owner, ctx)) continue;
        if (layerA !== overlayLayerOf(runB.owner, ctx)) continue;
        const stickyB = scrolledStickyOf(runB.owner, ctx);
        if ((stickyA !== null || stickyB !== null) && stickyA !== stickyB) continue;
        if (formulaA && formulaA === safeClosest(runB.owner, FORMULA_SELECTOR)) continue;
        const ctrlA = controlIndex.get(runA.owner);
        const ctrlB = controlIndex.get(runB.owner);
        if (ctrlA !== undefined && ctrlB !== undefined && overlappingControls.has(pairKey(ctrlA, ctrlB))) continue;
        const key = pairKey(a.index, b.index);
        if (textPairs.has(key)) continue;
        textPairs.add(key);
        const refA = nodeRefOf(runA.owner, ctx.rootEl, ctx);
        const refB = nodeRefOf(runB.owner, ctx.rootEl, ctx);
        add({
          kind: "overlap",
          severity: "error",
          code: "text-overlap",
          target: refA,
          related: refB,
          metrics: { overlapWidth: round1(hit.width), overlapHeight: round1(hit.height), overlapArea: round1(area) },
          message: `Text boxes overlap by ${round1(hit.width)}x${round1(hit.height)} px (${refA.selector} and ${refB.selector})`,
        });
      }
    }
  }

  if (!checkOcclusion || isCapped("control-occluded") || typeof ctx.doc.elementFromPoint !== "function") return;
  const vw = ctx.view.innerWidth || ctx.doc.documentElement?.clientWidth || 0;
  const vh = ctx.view.innerHeight || ctx.doc.documentElement?.clientHeight || 0;
  if (vw <= 0 || vh <= 0) return;

  for (let i = 0; i < controls.length; i += 1) {
    if (isCapped("control-occluded")) break;
    const el = controls[i]!;
    const cs = styleOf(el, ctx);
    if (cs.pointerEvents === "none") continue;
    if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true" || safeClosest(el, "[inert]")) continue;
    const layer = overlayLayerOf(el, ctx);
    const clip = outerClipOf(el, ctx);
    let hitPoint: readonly [number, number] | null = null;
    let bestArea = 0;
    for (const r of controlRectsOf(el)) {
      const cand = paintedNow(r, clip, ctx, el);
      if (!cand || cand.width < 2 || cand.height < 2) continue;
      const rcx = r.left + r.width / 2;
      const rcy = r.top + r.height / 2;
      if (rcx < cand.left || rcx > cand.right || rcy < cand.top || rcy > cand.bottom) continue;
      const area = cand.width * cand.height;
      if (area > bestArea) {
        bestArea = area;
        hitPoint = [rcx, rcy];
      }
    }
    if (!hitPoint) continue;
    const [cx, cy] = hitPoint;
    if (cx < 0 || cy < 0 || cx >= vw || cy >= vh) continue;
    const hit = ctx.doc.elementFromPoint(cx, cy);
    if (!hit || !ctx.rootEl.contains(hit)) continue;
    if (hit === el || el.contains(hit) || hit.contains(el)) continue;
    if ((hit.localName || hit.tagName.toLowerCase()) === "label" && el.id && (hit as HTMLLabelElement).htmlFor === el.id) continue;
    if (layer === null && isModalBackdrop(hit, ctx)) continue;
    if (layer !== null && layer !== overlayLayerOf(hit, ctx)) continue;
    const stickyHit = scrolledStickyOf(hit, ctx);
    if (stickyHit !== null && stickyHit !== scrolledStickyOf(el, ctx)) continue;
    const hitCtrl = controlIndex.get(hit);
    if (hitCtrl !== undefined && overlappingControls.has(pairKey(i, hitCtrl))) continue;
    const refTarget = nodeRefOf(el, ctx.rootEl, ctx);
    const refHit = nodeRefOf(hit, ctx.rootEl, ctx);
    add({
      kind: "overlap",
      severity: "error",
      code: "control-occluded",
      target: refTarget,
      related: refHit,
      metrics: { hitX: round1(cx), hitY: round1(cy) },
      message: `Control center is occluded by ${refHit.selector} (${refTarget.selector})`,
    });
  }
}

function hasHorizontalBoundaryBetween(el: Element, boundary: Element, ctx: InspectContext): boolean {
  for (let cur = el.parentElement; cur && cur !== boundary; cur = cur.parentElement) {
    if (styleOf(cur, ctx).overflowX !== "visible") return true;
  }
  return false;
}

function checkHorizontalSpill(
  ctx: InspectContext,
  elements: readonly Element[],
  tolerancePx: number,
  overflowRules: readonly OverflowRule[],
  collector: Collector,
): void {
  const { add, isCapped } = collector;
  const scrollRoot = ctx.scrollRoot;
  const rootInner = innerRectOf(scrollRoot, styleOf(scrollRoot, ctx), ctx);
  const rootAllowsX =
    isAllowedExpectedOverflow(ctx.rootEl, "x", ctx, overflowRules) ||
    (scrollRoot !== ctx.rootEl && isAllowedExpectedOverflow(scrollRoot, "x", ctx, overflowRules));

  const docEl = ctx.doc.documentElement;
  const vw = docEl?.clientWidth || ctx.view.innerWidth || Infinity;
  const docScrollsX = Boolean(docEl && docEl.clientWidth > 0 && docEl.scrollWidth > docEl.clientWidth + tolerancePx);
  const negMargins = (el: Element, bound: Element): readonly [number, number] => {
    let negL = 0;
    let negR = 0;
    for (let cur: Element | null = el; cur && cur !== bound; cur = cur.parentElement) {
      const cs = styleOf(cur, ctx);
      const ml = Number.parseFloat(cs.marginLeft) || 0;
      const mr = Number.parseFloat(cs.marginRight) || 0;
      if (ml < 0) negL += -ml;
      if (mr < 0) negR += -mr;
    }
    return [negL, negR];
  };

  const isInvisibleGrabStrip = (el: Element): boolean => {
    if (isControlElement(el) || isSvg(el)) return false;
    if (el.children.length > 0) return false;
    if ((el.textContent ?? "").trim().length > 0) return false;
    const cs = styleOf(el, ctx);
    return /-resize$/i.test(cs.cursor || "") && !paintsBox(cs);
  };

  if (scrollRoot.clientWidth > 0 && scrollRoot.scrollWidth > scrollRoot.clientWidth + tolerancePx && !rootAllowsX) {
    let culprit: Element | null = null;
    let exemptOnly = false;
    let maxRight = rootInner.right + tolerancePx;
    const visibleWrapper = !ctx.isDocRoot && !docScrollsX && styleOf(scrollRoot, ctx).overflowX === "visible";
    for (const el of elements) {
      if (el === ctx.rootEl || isHidden(el, ctx)) continue;
      if (hasHorizontalBoundaryBetween(el, ctx.rootEl, ctx)) continue;
      const r = rectOf(el, ctx);
      if (r.right > rootInner.right + tolerancePx) {
        if (isInvisibleGrabStrip(el)) {
          exemptOnly = true;
          continue;
        }
        if (visibleWrapper && r.right <= vw + tolerancePx) {
          const [, negR] = negMargins(el, scrollRoot);
          if (r.right - rootInner.right <= negR + tolerancePx) {
            exemptOnly = true;
            continue;
          }
        }
        if (r.right > maxRight) {
          maxRight = r.right;
          culprit = el;
        }
      }
    }
    if (culprit || !exemptOnly || ctx.isDocRoot) {
      const refRoot = nodeRefOf(scrollRoot, ctx.rootEl, ctx);
      const overflowPx = round1(scrollRoot.scrollWidth - scrollRoot.clientWidth);
      const base: Finding = {
        kind: "horizontal-spill",
        severity: "error",
        code: "root-horizontal-spill",
        target: refRoot,
        metrics: { overflowPx, scrollWidth: round1(scrollRoot.scrollWidth), clientWidth: round1(scrollRoot.clientWidth) },
        message: `Root overflows horizontally by ${overflowPx} px (${refRoot.selector})`,
      };
      add(culprit ? { ...base, related: nodeRefOf(culprit, ctx.rootEl, ctx) } : base);
    }
  }

  for (const el of elements) {
    if (isCapped("container-horizontal-spill")) break;
    if (el === ctx.rootEl || isHidden(el, ctx) || isSvg(el)) continue;
    const tag = el.localName || el.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") continue;
    const cs = styleOf(el, ctx);
    if ((cs.overflowX === "auto" || cs.overflowX === "scroll") && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + tolerancePx) {
      if (isAllowedExpectedOverflow(el, "x", ctx, overflowRules)) continue;
      const ref = nodeRefOf(el, ctx.rootEl, ctx);
      const overflowPx = round1(el.scrollWidth - el.clientWidth);
      add({
        kind: "horizontal-spill",
        severity: "error",
        code: "container-horizontal-spill",
        target: ref,
        metrics: { overflowPx, scrollWidth: round1(el.scrollWidth), clientWidth: round1(el.clientWidth) },
        message: `Container triggers unexpected horizontal scroll of ${overflowPx} px (${ref.selector})`,
      });
    }
  }
  const rotateOverhang = (el: Element, r: Bounds): number => {
    if (isControlElement(el) || (el.textContent ?? "").trim().length > 0) return 0;
    const cs = styleOf(el, ctx);
    if (!cs.transform || cs.transform === "none") return 0;
    const ow = (el as Element & { readonly offsetWidth?: number }).offsetWidth ?? 0;
    return ow > 0 && r.width > ow ? (r.width - ow) / 2 : 0;
  };
  const spillBeyond = (el: Element, r: Bounds, bound: Element, b: Bounds): number => {
    const rawR = r.right - b.right;
    const rawL = r.right > b.left ? b.left - r.left : 0;
    if (rawR <= tolerancePx && rawL <= tolerancePx) return 0;
    const [negL, negR] = negMargins(el, bound);
    const rot = rotateOverhang(el, r);
    const overR = rawR > tolerancePx && r.right <= vw + tolerancePx ? Math.max(0, rawR - negR - rot) : rawR;
    const overL = rawL > tolerancePx && r.left >= -tolerancePx ? Math.max(0, rawL - negL - rot) : rawL;
    return Math.max(overR, overL);
  };

  const spilling = new Set<Element>();
  const spillAmount = new Map<Element, { readonly box: Element; readonly overflowPx: number; readonly r: Bounds; readonly b: Bounds }>();

  for (const el of elements) {
    if (el === ctx.rootEl || isHidden(el, ctx)) continue;
    if (isSvg(el) && el.parentElement && isSvg(el.parentElement)) continue;
    if (styleOf(el, ctx).display === "contents") continue;
    if (isInvisibleGrabStrip(el)) continue;
    const r = rectOf(el, ctx);
    if (r.width < 1 || r.height < 1) continue;

    const painted = nearestPaintedBox(el, ctx);
    if (painted && !hasHorizontalBoundaryBetween(el, painted, ctx) && styleOf(painted, ctx).overflowX === "visible") {
      const pb = rectOf(painted, ctx);
      const over = spillBeyond(el, r, painted, pb);
      if (over > tolerancePx) {
        spilling.add(el);
        spillAmount.set(el, { box: painted, overflowPx: over, r, b: pb });
        continue;
      }
    }

    if (!rootAllowsX && !hasHorizontalBoundaryBetween(el, ctx.rootEl, ctx)) {
      const over = spillBeyond(el, r, ctx.rootEl, rootInner);
      if (over > tolerancePx) {
        spilling.add(el);
        spillAmount.set(el, { box: ctx.rootEl, overflowPx: over, r, b: rootInner });
      }
    }
  }

  for (const el of spilling) {
    if (isCapped("element-horizontal-spill")) break;
    const info = spillAmount.get(el)!;
    let shadowedByChild = false;
    for (const child of Array.from(el.children)) {
      const childInfo = spillAmount.get(child);
      if (childInfo && childInfo.box === info.box && childInfo.overflowPx >= info.overflowPx - tolerancePx) {
        shadowedByChild = true;
        break;
      }
    }
    if (shadowedByChild) continue;
    const refEl = nodeRefOf(el, ctx.rootEl, ctx);
    const refBox = nodeRefOf(info.box, ctx.rootEl, ctx);
    const overflowPx = round1(info.overflowPx);
    add({
      kind: "horizontal-spill",
      severity: "error",
      code: "element-horizontal-spill",
      target: refEl,
      related: refBox,
      metrics: { overflowPx, elementRight: round1(info.r.right), containerRight: round1(info.b.right) },
      message: `Element spills ${overflowPx} px beyond ${refBox.selector} (${refEl.selector})`,
    });
  }
}

function measureTextWidth(ctx: InspectContext, font: string, text: string): number | null {
  const CanvasCtor = (ctx.view as Window & { OffscreenCanvas?: new (w: number, h: number) => OffscreenCanvas }).OffscreenCanvas;
  if (typeof CanvasCtor !== "function") return null;
  try {
    const canvas = new CanvasCtor(1, 1);
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.font = font;
    return context.measureText(text).width;
  } catch {
    return null;
  }
}

function textBoxOf(rects: readonly Bounds[]): Box {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const r of rects) {
    const padY = r.height * 0.12;
    if (r.left < left) left = r.left;
    if (r.right > right) right = r.right;
    if (r.top + padY < top) top = r.top + padY;
    if (r.bottom - padY > bottom) bottom = r.bottom - padY;
  }
  return { left, top, right, bottom };
}

function wordsAt(
  owner: Element,
  cutText: string,
  isTouch: boolean,
  fullTextOf: ((element: Element) => string | null) | undefined,
  tolerancePx: number,
  ctx: InspectContext,
): boolean {
  let place: Element | null = null;
  for (let cur: Element | null = owner; cur && cur.nodeType === 1; cur = cur.parentElement) {
    if (styleOf(cur, ctx).pointerEvents === "none") continue;
    const seen = reach(rectOf(cur, ctx), outerClipOf(cur, ctx), () => true, tolerancePx);
    if (seen.gone) continue;
    place = cur;
    break;
  }
  if (!place) return false;
  if (fullTextOf) {
    const supplied = fullTextOf(place);
    if (supplied && normalizeText(supplied).includes(cutText)) return true;
  }
  if (!isTouch) {
    const titled = safeClosest(place, "[title]");
    const raw = titled?.getAttribute("title");
    if (raw && normalizeText(raw).includes(cutText)) return true;
  }
  return false;
}

function reportCut(
  code: "text-clipped" | "truncated-without-reveal" | "element-clipped",
  target: Element,
  cut: Cut,
  ctx: InspectContext,
  collector: Collector,
): void {
  if (collector.isCapped(code)) return;
  const refTarget = nodeRefOf(target, ctx.rootEl, ctx);
  const clipBy = cut.clip.by;
  const related = clipBy && clipBy !== target ? nodeRefOf(clipBy, ctx.rootEl, ctx) : undefined;
  const metrics = {
    overflowX: cut.axis === "x" ? round1(cut.px) : 0,
    overflowY: cut.axis === "y" ? round1(cut.px) : 0,
  };
  const byLabel = related ? ` by ${related.selector}` : "";
  const message =
    code === "element-clipped"
      ? `Control is clipped${byLabel} without scroll (${refTarget.selector})`
      : code === "truncated-without-reveal"
        ? `Text is truncated${byLabel} without a full-text reveal (${refTarget.selector})`
        : `Text is clipped${byLabel} without scroll (${refTarget.selector})`;
  collector.add(
    related
      ? { kind: "unreachable-clipping", severity: "error", code, target: refTarget, related, metrics, message }
      : { kind: "unreachable-clipping", severity: "error", code, target: refTarget, metrics, message },
  );
}

function checkUnreachableClipping(
  ctx: InspectContext,
  elements: readonly Element[],
  controls: readonly Element[],
  textRuns: readonly TextRun[],
  tolerancePx: number,
  isTouch: boolean,
  fullTextOf: ((element: Element) => string | null) | undefined,
  collector: Collector,
): void {
  const { add, isCapped } = collector;
  const clippedControls = new Set<Element>();

  for (const ctrl of controls) {
    const startClip = outerClipOf(ctrl, ctx);
    if (startClip?.closed) continue;
    const ctrlTag = ctrl.localName || ctrl.tagName.toLowerCase();
    const ctrlRole = ctrl.getAttribute("role")?.toLowerCase();
    const inlineLink = (ctrlTag === "a" || ctrlRole === "link") && /^inline(?:-|$)/.test(styleOf(ctrl, ctx).display);
    const result = reach(
      rectOf(ctrl, ctx),
      startClip,
      (clip, axis) => inlineLink && showsCut(ctrl, clip, axis, ctx),
      tolerancePx,
    );
    if (!result.cut) continue;
    if (inlineLink && result.cut.signed && !result.gone) continue;
    clippedControls.add(ctrl);
    reportCut("element-clipped", ctrl, result.cut, ctx, collector);
  }

  for (const el of elements) {
    if (isCapped("element-clipped") && isCapped("placeholder-clipped")) break;
    if (isHidden(el, ctx) || outerClipOf(el, ctx)?.closed) continue;
    const tag = el.localName || el.tagName.toLowerCase();
    if (tag !== "input") continue;
    const input = el as HTMLInputElement;
    if (TEXT_INPUT_EXCLUDED.has((input.type || "text").toLowerCase())) continue;
    const cs = styleOf(el, ctx);
    const fs = Number.parseFloat(cs.fontSize) || 14;
    if (el.clientHeight > 0 && el.clientHeight < fs * 0.9) {
      if (!isCapped("element-clipped")) {
        const ref = nodeRefOf(el, ctx.rootEl, ctx);
        add({
          kind: "unreachable-clipping",
          severity: "error",
          code: "element-clipped",
          target: ref,
          metrics: { clientHeight: round1(el.clientHeight), fontSize: round1(fs) },
          message: `Input height ${round1(el.clientHeight)} px clips ${round1(fs)} px text (${ref.selector})`,
        });
      }
      continue;
    }
    if (!isCapped("placeholder-clipped") && !input.value && input.placeholder && input.placeholder.trim().length > 0 && el.clientWidth > 0) {
      const measured = measureTextWidth(ctx, cs.font || `${fs}px sans-serif`, input.placeholder);
      const padX = (Number.parseFloat(cs.paddingLeft) || 0) + (Number.parseFloat(cs.paddingRight) || 0);
      const avail = el.clientWidth - padX;
      if (measured !== null && avail > 0 && measured > avail + tolerancePx) {
        const ref = nodeRefOf(el, ctx.rootEl, ctx);
        add({
          kind: "unreachable-clipping",
          severity: "error",
          code: "placeholder-clipped",
          target: ref,
          metrics: { overflowX: round1(measured - avail), availableWidth: round1(avail) },
          message: `Input placeholder overflows available width by ${round1(measured - avail)} px (${ref.selector})`,
        });
      }
    }
  }

  const insideClippedControl = (el: Element): boolean => {
    for (const ctrl of clippedControls) {
      if (ctrl === el || ctrl.contains(el)) return true;
    }
    return false;
  };
  const reportedOwners = new Set<Element>();

  for (const run of textRuns) {
    if (isCapped("text-clipped") && isCapped("truncated-without-reveal")) break;
    if (reportedOwners.has(run.owner) || insideClippedControl(run.owner)) continue;
    const tag = run.owner.localName || run.owner.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") continue;
    const startClip = clipOf(run.owner, ctx);
    if (startClip?.closed) continue;
    const result = reach(
      textBoxOf(run.rects),
      startClip,
      (clip, axis) => showsCut(run.owner, clip, axis, ctx),
      tolerancePx,
    );
    if (!result.cut) continue;
    if (result.cut.signed && wordsAt(run.owner, run.text, isTouch, fullTextOf, tolerancePx, ctx)) continue;
    reportedOwners.add(run.owner);
    reportCut(result.cut.signed ? "truncated-without-reveal" : "text-clipped", run.owner, result.cut, ctx, collector);
  }
}

function associatedLabel(el: Element, ctx: InspectContext): Element | null {
  const wrapping = safeClosest(el, "label");
  if (wrapping) return wrapping;
  if (!el.id) return null;
  for (const label of Array.from(ctx.doc.querySelectorAll("label"))) {
    if ((label as HTMLLabelElement).htmlFor === el.id) return label;
  }
  return null;
}

function checkSmallTargets(
  ctx: InspectContext,
  controls: readonly Element[],
  minSize: number,
  collector: Collector,
): void {
  const { add, isCapped } = collector;
  const floor = minSize - 0.5;
  for (const el of controls) {
    if (isCapped("target-too-small")) break;
    if (outerClipOf(el, ctx)?.closed) continue;
    const cs = styleOf(el, ctx);
    if (cs.pointerEvents === "none") continue;
    const tag = el.localName || el.tagName.toLowerCase();
    const role = el.getAttribute("role")?.toLowerCase();
    if ((tag === "a" || role === "link" || role === "note") && cs.display === "inline") continue;
    if (!NATIVE_CONTROL_TAGS.has(tag) && (!role || !WIDGET_ROLES.has(role)) && cs.cursor !== "pointer") continue;
    if (tag === "input") {
      const type = ((el as HTMLInputElement).type || "").toLowerCase();
      const label = type === "checkbox" || type === "radio" ? associatedLabel(el, ctx) : safeClosest(el, "label");
      if (label && !isHidden(label, ctx)) {
        const lr = rectOf(label, ctx);
        if (lr.width >= floor && lr.height >= floor) continue;
      }
    }
    const r = rectOf(el, ctx);
    if (r.width >= floor && r.height >= floor) continue;
    const ref = nodeRefOf(el, ctx.rootEl, ctx);
    add({
      kind: "small-target",
      severity: "error",
      code: "target-too-small",
      target: ref,
      metrics: { width: round1(r.width), height: round1(r.height), minSize },
      message: `Interactive target ${round1(r.width)}x${round1(r.height)} px is smaller than ${minSize} px (${ref.selector})`,
    });
  }
}

export function inspect(root: Element | Document, options: InspectOptions = {}): Finding[] {
  const ctx = createContext(root, options.pannable);
  if (ctx.isDocRoot) {
    if (styleOf(ctx.rootEl, ctx).display === "none" || styleOf(ctx.scrollRoot, ctx).display === "none") return [];
  } else if (isHidden(ctx.rootEl, ctx)) {
    return [];
  }

  const activeChecks = new Set<GeometryKind>(options.checks ?? ALL_CHECKS);
  const tolerancePx = options.tolerancePx ?? 1;
  const overlapPx = options.overlapPx ?? 1;
  const overlapAreaPx = options.overlapAreaPx ?? 16;
  const maxFindings = options.maxFindings ?? 100;
  const maxPerCode = options.maxPerCode ?? 20;
  const maxElements = options.maxElements ?? 4000;
  const mode = options.mode ?? "auto";
  const isTouch = mode === "touch" ? true : mode === "desktop" ? false : isTouchViewport(ctx);
  const minTargetPx = options.minTargetPx ?? (isTouch ? 44 : 24);
  const overflowRules = normalizeRules(options.allowOverflow);
  const ignore = makeElementRule(options.ignore);
  const checkOcclusion = options.checkOcclusion ?? true;

  const elements = collectElements(ctx.rootEl, maxElements, ignore);
  const controls = elements.items.filter(el => el !== ctx.rootEl && !isHidden(el, ctx) && isControlElement(el));
  const needsText = activeChecks.has("overlap") || activeChecks.has("unreachable-clipping");
  const textRuns = needsText ? collectTextRuns(ctx, maxElements, ignore) : { items: [] as TextRun[], truncated: false };

  const collector = createCollector(maxFindings, maxPerCode);

  if (activeChecks.has("overlap")) {
    checkOverlap(ctx, controls, textRuns.items, overlapPx, overlapAreaPx, checkOcclusion, collector);
  }
  if (activeChecks.has("horizontal-spill")) {
    checkHorizontalSpill(ctx, elements.items, tolerancePx, overflowRules, collector);
  }
  if (activeChecks.has("unreachable-clipping")) {
    checkUnreachableClipping(ctx, elements.items, controls, textRuns.items, tolerancePx, isTouch, options.fullTextOf, collector);
  }
  if (activeChecks.has("small-target")) {
    checkSmallTargets(ctx, controls, minTargetPx, collector);
  }

  if (!elements.truncated && !textRuns.truncated) return collector.findings;
  const ref = nodeRefOf(ctx.rootEl, ctx.rootEl, ctx);
  return [{
    kind: "scan",
    severity: "error",
    code: "scan-truncated",
    target: ref,
    metrics: { maxElements },
    message: `Scan stopped at ${maxElements} elements; what lies beyond was not measured (${ref.selector})`,
  }, ...collector.findings];
}
