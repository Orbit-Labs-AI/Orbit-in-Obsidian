import {
  clipRectToAncestors,
  collectElements,
  createContext,
  flowNested,
  innerRectOf,
  intersectBounds,
  isAllowedExpectedOverflow,
  isHidden,
  isModalBackdrop,
  isSvg,
  modalLayerOf,
  nearestPaintedBox,
  nodeRefOf,
  normalizeRules,
  rectOf,
  round1,
  safeClosest,
  safeMatches,
  styleOf,
  visibleBoundsOf,
  type Axis,
  type Bounds,
  type InspectContext,
  type NodeRef,
  type OverflowRule,
  type RectBox,
  type RevealRule,
} from "./dom.ts";

export type { Axis, NodeRef, OverflowRule, RectBox, RevealRule };

export type Severity = "error" | "warn";

export type GeometryKind =
  | "overlap"
  | "horizontal-spill"
  | "unreachable-clipping"
  | "small-target";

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
  | "target-too-small";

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
  readonly canRevealText?: RevealRule | readonly RevealRule[];
  readonly ignore?: string | ((element: Element) => boolean);
  readonly checkOcclusion?: boolean;
}

interface TextRun {
  readonly owner: Element;
  readonly rects: readonly Bounds[];
  readonly fontSize: number;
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
  "a[href]",
  "button",
  "input:not([type='hidden'])",
  "select",
  "textarea",
  "summary",
  "[role='button']",
  "[role='tab']",
  "[role='switch']",
  "[role='checkbox']",
  "[role='radio']",
  "[role='menuitem']",
  "[role='option']",
  "[role='combobox']",
  "[role='slider']",
  "[role='spinbutton']",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

const CONTAINER_ROLES = new Set([
  "dialog",
  "treegrid",
  "grid",
  "listbox",
  "menu",
  "tablist",
  "toolbar",
  "region",
  "row",
]);

const TEXT_INPUT_EXCLUDED = new Set([
  "hidden",
  "checkbox",
  "radio",
  "range",
  "color",
  "button",
  "submit",
  "reset",
  "image",
  "file",
]);

const FORMULA_SELECTOR = ".katex,mjx-container";

function makeIgnore(ignore: InspectOptions["ignore"]): ((el: Element) => boolean) | null {
  if (ignore === undefined) return null;
  if (typeof ignore === "function") return ignore;
  return el => safeMatches(el, ignore);
}

function isControlElement(el: Element): boolean {
  if (!safeMatches(el, CONTROL_SELECTOR)) return false;
  const role = el.getAttribute("role");
  if (role && CONTAINER_ROLES.has(role.toLowerCase())) return false;
  return true;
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

function collectTextRuns(
  ctx: InspectContext,
  maxElements: number,
  ignore: ((el: Element) => boolean) | null,
): TextRun[] {
  const runs: TextRun[] = [];
  if (typeof ctx.doc.createTreeWalker !== "function") return runs;
  const walker = ctx.doc.createTreeWalker(ctx.rootEl, 4);
  const range = typeof ctx.doc.createRange === "function" ? ctx.doc.createRange() : null;
  const seenSvgText = new Set<Element>();

  for (let node = walker.nextNode(); node && runs.length < maxElements; node = walker.nextNode()) {
    const text = node.nodeValue;
    if (!text || !text.trim()) continue;
    const parent = node.parentElement;
    if (!parent || (ignore && ignore(parent)) || isHidden(parent, ctx)) continue;

    const cs = styleOf(parent, ctx);
    const fontSize = Number.parseFloat(cs.fontSize) || 14;

    if (isSvg(parent)) {
      const textEl = safeClosest(parent, "text");
      if (!textEl || seenSvgText.has(textEl) || isHidden(textEl, ctx)) continue;
      seenSvgText.add(textEl);
      const r = rectOf(textEl);
      if (r.width >= 1 && r.height >= 1) {
        runs.push({ owner: textEl, rects: [r], fontSize });
      }
      continue;
    }

    let rects: Bounds[] = [];
    if (range) {
      try {
        range.selectNodeContents(node);
        const raw = Array.from(range.getClientRects());
        rects = raw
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
    }
    if (rects.length === 0) {
      const pr = rectOf(parent);
      if (pr.width >= 1 && pr.height >= 1) rects = [pr];
    }
    if (rects.length > 0) {
      runs.push({ owner: parent, rects, fontSize });
    }
  }
  return runs;
}

function pairKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function createCollector(maxFindings: number, maxPerCode: number) {
  const findings: Finding[] = [];
  const counts = new Map<FindingCode, number>();
  const add = (finding: Finding): boolean => {
    if (findings.length >= maxFindings) return false;
    const count = counts.get(finding.code) ?? 0;
    if (count >= maxPerCode) return false;
    counts.set(finding.code, count + 1);
    findings.push(finding);
    return true;
  };
  return { findings, add };
}

function checkOverlap(
  ctx: InspectContext,
  controls: readonly Element[],
  textRuns: readonly TextRun[],
  overlapPx: number,
  overlapAreaPx: number,
  checkOcclusion: boolean,
  add: (finding: Finding) => boolean,
): void {
  const controlBoxes: IndexedBox[] = [];
  const controlIndex = new Map<Element, number>();
  for (let i = 0; i < controls.length; i += 1) {
    const el = controls[i]!;
    controlIndex.set(el, i);
    const vis = visibleBoundsOf(el, ctx);
    if (vis && vis.width >= 1 && vis.height >= 1) {
      controlBoxes.push({ index: i, box: vis });
    }
  }

  controlBoxes.sort((a, b) => a.box.left - b.box.left || a.box.top - b.box.top);
  const overlappingControls = new Set<string>();

  for (let i = 0; i < controlBoxes.length; i += 1) {
    const a = controlBoxes[i]!;
    const elA = controls[a.index]!;
    const layerA = modalLayerOf(elA, ctx.rootEl);
    for (let j = i + 1; j < controlBoxes.length; j += 1) {
      const b = controlBoxes[j]!;
      if (b.box.left >= a.box.right - overlapPx) break;
      const hit = intersectBounds(a.box, b.box);
      if (!hit || hit.width <= overlapPx || hit.height <= overlapPx) continue;
      const area = hit.width * hit.height;
      if (area <= overlapAreaPx) continue;
      const elB = controls[b.index]!;
      if (elA.contains(elB) || elB.contains(elA)) continue;
      if (layerA !== modalLayerOf(elB, ctx.rootEl)) continue;
      const key = pairKey(a.index, b.index);
      if (overlappingControls.has(key)) continue;
      overlappingControls.add(key);
      const refA = nodeRefOf(elA, ctx.rootEl);
      const refB = nodeRefOf(elB, ctx.rootEl);
      add({
        kind: "overlap",
        severity: "error",
        code: "control-overlap",
        target: refA,
        related: refB,
        metrics: {
          overlapWidth: round1(hit.width),
          overlapHeight: round1(hit.height),
          overlapArea: round1(area),
        },
        message: `Controls overlap by ${round1(hit.width)}x${round1(hit.height)} px (${refA.selector} and ${refB.selector})`,
      });
    }
  }

  const textBoxes: IndexedBox[] = [];
  for (let i = 0; i < textRuns.length; i += 1) {
    const run = textRuns[i]!;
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
      const clipped = clipRectToAncestors(trimmed, run.owner, ctx);
      if (clipped) textBoxes.push({ index: i, box: clipped });
    }
  }

  textBoxes.sort((a, b) => a.box.left - b.box.left || a.box.top - b.box.top);
  const textPairs = new Set<string>();

  for (let i = 0; i < textBoxes.length; i += 1) {
    const a = textBoxes[i]!;
    const runA = textRuns[a.index]!;
    const layerA = modalLayerOf(runA.owner, ctx.rootEl);
    const formulaA = safeClosest(runA.owner, FORMULA_SELECTOR);
    for (let j = i + 1; j < textBoxes.length; j += 1) {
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
      if (layerA !== modalLayerOf(runB.owner, ctx.rootEl)) continue;
      if (formulaA && formulaA === safeClosest(runB.owner, FORMULA_SELECTOR)) continue;
      const ctrlA = controlIndex.get(runA.owner);
      const ctrlB = controlIndex.get(runB.owner);
      if (ctrlA !== undefined && ctrlB !== undefined && overlappingControls.has(pairKey(ctrlA, ctrlB))) continue;
      const key = pairKey(a.index, b.index);
      if (textPairs.has(key)) continue;
      textPairs.add(key);
      const refA = nodeRefOf(runA.owner, ctx.rootEl);
      const refB = nodeRefOf(runB.owner, ctx.rootEl);
      add({
        kind: "overlap",
        severity: "error",
        code: "text-overlap",
        target: refA,
        related: refB,
        metrics: {
          overlapWidth: round1(hit.width),
          overlapHeight: round1(hit.height),
          overlapArea: round1(area),
        },
        message: `Text boxes overlap by ${round1(hit.width)}x${round1(hit.height)} px (${refA.selector} and ${refB.selector})`,
      });
    }
  }

  if (!checkOcclusion || typeof ctx.doc.elementFromPoint !== "function") return;
  const vw = ctx.view.innerWidth || ctx.doc.documentElement?.clientWidth || 0;
  const vh = ctx.view.innerHeight || ctx.doc.documentElement?.clientHeight || 0;
  if (vw <= 0 || vh <= 0) return;

  for (let i = 0; i < controls.length; i += 1) {
    const el = controls[i]!;
    const cs = styleOf(el, ctx);
    if (cs.pointerEvents === "none") continue;
    if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true" || safeClosest(el, "[inert]")) continue;
    const layer = modalLayerOf(el, ctx.rootEl);
    const vis = visibleBoundsOf(el, ctx);
    if (!vis || vis.width < 2 || vis.height < 2) continue;
    const cx = vis.left + vis.width / 2;
    const cy = vis.top + vis.height / 2;
    if (cx < 0 || cy < 0 || cx >= vw || cy >= vh) continue;
    const hit = ctx.doc.elementFromPoint(cx, cy);
    if (!hit || !ctx.rootEl.contains(hit)) continue;
    if (hit === el || el.contains(hit) || hit.contains(el)) continue;
    if ((hit.localName || hit.tagName.toLowerCase()) === "label" && el.id && (hit as HTMLLabelElement).htmlFor === el.id) continue;
    if (layer === null && isModalBackdrop(hit, ctx.rootEl)) continue;
    if (layer !== null && layer !== modalLayerOf(hit, ctx.rootEl)) continue;
    const hitCtrl = controlIndex.get(hit);
    if (hitCtrl !== undefined && overlappingControls.has(pairKey(i, hitCtrl))) continue;
    const refTarget = nodeRefOf(el, ctx.rootEl);
    const refHit = nodeRefOf(hit, ctx.rootEl);
    add({
      kind: "overlap",
      severity: "error",
      code: "control-occluded",
      target: refTarget,
      related: refHit,
      metrics: {
        hitX: round1(cx),
        hitY: round1(cy),
      },
      message: `Control center is occluded by ${refHit.selector} (${refTarget.selector})`,
    });
  }
}

function hasHorizontalBoundaryBetween(el: Element, boundary: Element, ctx: InspectContext): boolean {
  for (let cur = el.parentElement; cur && cur !== boundary; cur = cur.parentElement) {
    const cs = styleOf(cur, ctx);
    if (cs.overflowX !== "visible") return true;
  }
  return false;
}

function checkHorizontalSpill(
  ctx: InspectContext,
  elements: readonly Element[],
  tolerancePx: number,
  overflowRules: readonly OverflowRule[],
  add: (finding: Finding) => boolean,
): void {
  const rootCs = styleOf(ctx.rootEl, ctx);
  const rootInner = innerRectOf(ctx.rootEl, rootCs);
  const rootAllowsX = isAllowedExpectedOverflow(ctx.rootEl, "x", ctx, overflowRules);

  if (ctx.rootEl.clientWidth > 0 && ctx.rootEl.scrollWidth > ctx.rootEl.clientWidth + tolerancePx && !rootAllowsX) {
    let culprit: Element | null = null;
    let maxRight = rootInner.right + tolerancePx;
    for (const el of elements) {
      if (el === ctx.rootEl || isHidden(el, ctx)) continue;
      if (hasHorizontalBoundaryBetween(el, ctx.rootEl, ctx)) continue;
      const r = rectOf(el);
      if (r.right > maxRight) {
        maxRight = r.right;
        culprit = el;
      }
    }
    const refRoot = nodeRefOf(ctx.rootEl, ctx.rootEl);
    const overflowPx = round1(ctx.rootEl.scrollWidth - ctx.rootEl.clientWidth);
    const base: Finding = {
      kind: "horizontal-spill",
      severity: "error",
      code: "root-horizontal-spill",
      target: refRoot,
      metrics: {
        overflowPx,
        scrollWidth: round1(ctx.rootEl.scrollWidth),
        clientWidth: round1(ctx.rootEl.clientWidth),
      },
      message: `Root overflows horizontally by ${overflowPx} px (${refRoot.selector})`,
    };
    add(culprit ? { ...base, related: nodeRefOf(culprit, ctx.rootEl) } : base);
  }

  for (const el of elements) {
    if (el === ctx.rootEl || isHidden(el, ctx) || isSvg(el)) continue;
    const tag = el.localName || el.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") continue;
    const cs = styleOf(el, ctx);
    if ((cs.overflowX === "auto" || cs.overflowX === "scroll") && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + tolerancePx) {
      if (isAllowedExpectedOverflow(el, "x", ctx, overflowRules)) continue;
      const ref = nodeRefOf(el, ctx.rootEl);
      const overflowPx = round1(el.scrollWidth - el.clientWidth);
      add({
        kind: "horizontal-spill",
        severity: "error",
        code: "container-horizontal-spill",
        target: ref,
        metrics: {
          overflowPx,
          scrollWidth: round1(el.scrollWidth),
          clientWidth: round1(el.clientWidth),
        },
        message: `Container triggers unexpected horizontal scroll of ${overflowPx} px (${ref.selector})`,
      });
    }
  }

  const spilling = new Set<Element>();
  const spillAmount = new Map<Element, { readonly box: Element; readonly overflowPx: number; readonly r: Bounds; readonly b: Bounds }>();

  for (const el of elements) {
    if (el === ctx.rootEl || isHidden(el, ctx)) continue;
    if (isSvg(el) && el.parentElement && isSvg(el.parentElement)) continue;
    const cs = styleOf(el, ctx);
    if (cs.display === "contents") continue;
    const r = rectOf(el);
    if (r.width < 1 || r.height < 1) continue;

    const painted = nearestPaintedBox(el, ctx);
    if (painted && !hasHorizontalBoundaryBetween(el, painted, ctx)) {
      const pcs = styleOf(painted, ctx);
      if (pcs.overflowX === "visible") {
        const pb = rectOf(painted);
        const overRight = r.right - pb.right;
        const overLeft = r.right > pb.left ? pb.left - r.left : 0;
        const over = Math.max(overRight, overLeft);
        if (over > tolerancePx) {
          spilling.add(el);
          spillAmount.set(el, { box: painted, overflowPx: over, r, b: pb });
          continue;
        }
      }
    }

    if (!rootAllowsX && !hasHorizontalBoundaryBetween(el, ctx.rootEl, ctx)) {
      const overRight = r.right - rootInner.right;
      const overLeft = r.right > rootInner.left ? rootInner.left - r.left : 0;
      const over = Math.max(overRight, overLeft);
      if (over > tolerancePx) {
        spilling.add(el);
        spillAmount.set(el, { box: ctx.rootEl, overflowPx: over, r, b: rootInner });
      }
    }
  }

  for (const el of spilling) {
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
    const refEl = nodeRefOf(el, ctx.rootEl);
    const refBox = nodeRefOf(info.box, ctx.rootEl);
    const overflowPx = round1(info.overflowPx);
    add({
      kind: "horizontal-spill",
      severity: "error",
      code: "element-horizontal-spill",
      target: refEl,
      related: refBox,
      metrics: {
        overflowPx,
        elementRight: round1(info.r.right),
        containerRight: round1(info.b.right),
      },
      message: `Element spills ${overflowPx} px beyond ${refBox.selector} (${refEl.selector})`,
    });
  }
}

function isTruncated(el: Element, clippedX: boolean, clippedY: boolean, ctx: InspectContext): boolean {
  const cs = styleOf(el, ctx);
  const hasEllipsis = cs.textOverflow === "ellipsis";
  const clampProp = (cs as CSSStyleDeclaration & { webkitLineClamp?: string }).webkitLineClamp
    ?? (typeof cs.getPropertyValue === "function" ? cs.getPropertyValue("-webkit-line-clamp") : "");
  const clampNum = Number.parseInt(clampProp, 10);
  const hasClamp = Number.isFinite(clampNum) && clampNum > 0;
  if (clippedX && !clippedY) return hasEllipsis || hasClamp;
  if (clippedY && !clippedX) return hasClamp;
  if (clippedX && clippedY) return hasClamp && hasEllipsis;
  return false;
}

function hasReferencedText(doc: Document, idsAttr: string | null): boolean {
  if (!idsAttr) return false;
  for (const id of idsAttr.trim().split(/\s+/)) {
    if (!id) continue;
    const target = doc.getElementById(id);
    if (target && (target.textContent ?? "").trim().length > 0) return true;
  }
  return false;
}

function hasFullTextReveal(
  el: Element,
  clipper: Element,
  ctx: InspectContext,
  revealRules: readonly RevealRule[],
): boolean {
  for (let cur: Element | null = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
    const title = cur.getAttribute("title");
    if (title && title.trim().length > 0) return true;
    if (hasReferencedText(ctx.doc, cur.getAttribute("aria-describedby"))) return true;
    if (hasReferencedText(ctx.doc, cur.getAttribute("aria-details"))) return true;
    for (const attr of ["data-tooltip", "data-orbit-full-text", "data-orbit-reveal"]) {
      const value = cur.getAttribute(attr);
      if (value && value.trim().length > 0) return true;
    }
    if (cur.getAttribute("aria-expanded") === "false") return true;
    if ((cur.localName || cur.tagName.toLowerCase()) === "summary" && safeClosest(cur, "details")) return true;
    for (const rule of revealRules) {
      if (typeof rule === "string") {
        if (safeMatches(cur, rule)) return true;
      } else if (rule(cur, clipper)) {
        return true;
      }
    }
    if (cur === clipper) break;
  }
  return false;
}

function nearestAxisClip(el: Element, ctx: InspectContext): { readonly x: Element | null; readonly y: Element | null } {
  let x: Element | null = null;
  let y: Element | null = null;
  let xStopped = false;
  let yStopped = false;
  for (let cur: Element | null = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
    const cs = styleOf(cur, ctx);
    if (!xStopped && cs.overflowX !== "visible") {
      xStopped = true;
      if (cs.overflowX === "hidden" || cs.overflowX === "clip") x = cur;
    }
    if (!yStopped && cs.overflowY !== "visible") {
      yStopped = true;
      if (cs.overflowY === "hidden" || cs.overflowY === "clip") y = cur;
    }
    if (xStopped && yStopped) break;
    if (cur === ctx.rootEl) break;
  }
  return { x, y };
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

function checkUnreachableClipping(
  ctx: InspectContext,
  elements: readonly Element[],
  controls: readonly Element[],
  textRuns: readonly TextRun[],
  tolerancePx: number,
  revealRules: readonly RevealRule[],
  add: (finding: Finding) => boolean,
): void {
  const clippedControls = new Set<Element>();
  const containersWithClippedControl = new Set<Element>();

  for (const ctrl of controls) {
    const parent = ctrl.parentElement;
    if (!parent) continue;
    const clip = nearestAxisClip(parent, ctx);
    if (!clip.x && !clip.y) continue;
    const r = rectOf(ctrl);
    let clipper: Element | null = null;
    let overX = 0;
    let overY = 0;
    if (clip.x) {
      const inner = innerRectOf(clip.x, styleOf(clip.x, ctx));
      overX = Math.max(inner.left - r.left, r.right - inner.right);
      if (overX > tolerancePx) clipper = clip.x;
    }
    if (!clipper && clip.y) {
      const inner = innerRectOf(clip.y, styleOf(clip.y, ctx));
      overY = Math.max(inner.top - r.top, r.bottom - inner.bottom);
      if (overY > tolerancePx) clipper = clip.y;
    }
    if (clipper) {
      clippedControls.add(ctrl);
      containersWithClippedControl.add(clipper);
      const refCtrl = nodeRefOf(ctrl, ctx.rootEl);
      const refClip = nodeRefOf(clipper, ctx.rootEl);
      add({
        kind: "unreachable-clipping",
        severity: "error",
        code: "element-clipped",
        target: refCtrl,
        related: refClip,
        metrics: {
          overflowX: round1(Math.max(0, overX)),
          overflowY: round1(Math.max(0, overY)),
        },
        message: `Control is clipped by ${refClip.selector} without scroll (${refCtrl.selector})`,
      });
    }
  }

  for (const el of elements) {
    if (isHidden(el, ctx)) continue;
    const tag = el.localName || el.tagName.toLowerCase();
    if (tag !== "input") continue;
    const input = el as HTMLInputElement;
    if (TEXT_INPUT_EXCLUDED.has((input.type || "text").toLowerCase())) continue;
    const cs = styleOf(el, ctx);
    const fs = Number.parseFloat(cs.fontSize) || 14;
    if (el.clientHeight > 0 && el.clientHeight < fs * 0.9) {
      const ref = nodeRefOf(el, ctx.rootEl);
      add({
        kind: "unreachable-clipping",
        severity: "error",
        code: "element-clipped",
        target: ref,
        metrics: {
          clientHeight: round1(el.clientHeight),
          fontSize: round1(fs),
        },
        message: `Input height ${round1(el.clientHeight)} px clips ${round1(fs)} px text (${ref.selector})`,
      });
      continue;
    }
    if (!input.value && input.placeholder && input.placeholder.trim().length > 0 && el.clientWidth > 0) {
      const measured = measureTextWidth(ctx, cs.font || `${fs}px sans-serif`, input.placeholder);
      const padX = (Number.parseFloat(cs.paddingLeft) || 0) + (Number.parseFloat(cs.paddingRight) || 0);
      const avail = el.clientWidth - padX;
      if (measured !== null && avail > 0 && measured > avail + tolerancePx) {
        const ref = nodeRefOf(el, ctx.rootEl);
        add({
          kind: "unreachable-clipping",
          severity: "error",
          code: "placeholder-clipped",
          target: ref,
          metrics: {
            overflowX: round1(measured - avail),
            availableWidth: round1(avail),
          },
          message: `Input placeholder overflows available width by ${round1(measured - avail)} px (${ref.selector})`,
        });
      }
    }
  }

  const reportedClippers = new Set<Element>();

  for (const el of elements) {
    if (isHidden(el, ctx) || isSvg(el)) continue;
    const tag = el.localName || el.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") continue;
    if (containersWithClippedControl.has(el)) continue;
    if (!(el.textContent ?? "").trim()) continue;
    const cs = styleOf(el, ctx);
    const clipsX = cs.overflowX === "hidden" || cs.overflowX === "clip";
    const clipsY = cs.overflowY === "hidden" || cs.overflowY === "clip";
    if (!clipsX && !clipsY) continue;
    const fs = Number.parseFloat(cs.fontSize) || 14;
    const tolY = Math.max(tolerancePx, Math.round(fs * 0.15));
    const overX = clipsX && el.clientWidth > 0 ? el.scrollWidth - el.clientWidth : 0;
    const overY = clipsY && el.clientHeight > 0 ? el.scrollHeight - el.clientHeight : 0;
    const clippedX = overX > tolerancePx;
    const clippedY = overY > tolY;
    if (!clippedX && !clippedY) continue;

    reportedClippers.add(el);
    const truncated = isTruncated(el, clippedX, clippedY, ctx);
    if (truncated && hasFullTextReveal(el, el, ctx, revealRules)) continue;
    const ref = nodeRefOf(el, ctx.rootEl);
    const code: FindingCode = truncated ? "truncated-without-reveal" : "text-clipped";
    add({
      kind: "unreachable-clipping",
      severity: "error",
      code,
      target: ref,
      metrics: {
        overflowX: round1(Math.max(0, overX)),
        overflowY: round1(Math.max(0, overY)),
        scrollWidth: round1(el.scrollWidth),
        clientWidth: round1(el.clientWidth),
        scrollHeight: round1(el.scrollHeight),
        clientHeight: round1(el.clientHeight),
      },
      message: truncated
        ? `Text is truncated without an available way to view full text (${ref.selector})`
        : `Text is clipped without scroll or truncation reveal (${ref.selector})`,
    });
  }

  const insideClippedControl = (el: Element): boolean => {
    for (const ctrl of clippedControls) {
      if (ctrl === el || ctrl.contains(el)) return true;
    }
    return false;
  };
  const reportedOwners = new Set<Element>();
  for (const run of textRuns) {
    if (reportedOwners.has(run.owner) || reportedClippers.has(run.owner) || insideClippedControl(run.owner)) continue;
    const clip = nearestAxisClip(run.owner, ctx);
    if (!clip.x && !clip.y) continue;
    const tolY = Math.max(tolerancePx, Math.round(run.fontSize * 0.15));
    for (const r of run.rects) {
      let clipper: Element | null = null;
      let overX = 0;
      let overY = 0;
      let clippedX = false;
      let clippedY = false;
      if (clip.x && !reportedClippers.has(clip.x)) {
        const inner = innerRectOf(clip.x, styleOf(clip.x, ctx));
        overX = Math.max(inner.left - r.left, r.right - inner.right);
        if (overX > tolerancePx) {
          clippedX = true;
          clipper = clip.x;
        }
      }
      if (clip.y && !reportedClippers.has(clip.y)) {
        const inner = innerRectOf(clip.y, styleOf(clip.y, ctx));
        overY = Math.max(inner.top - r.top, r.bottom - inner.bottom);
        if (overY > tolY) {
          clippedY = true;
          if (!clipper) clipper = clip.y;
        }
      }
      if (!clipper) continue;
      reportedOwners.add(run.owner);
      const truncated = isTruncated(clipper, clippedX, clippedY, ctx) || isTruncated(run.owner, clippedX, clippedY, ctx);
      if (truncated && hasFullTextReveal(run.owner, clipper, ctx, revealRules)) break;
      const refOwner = nodeRefOf(run.owner, ctx.rootEl);
      const refClip = nodeRefOf(clipper, ctx.rootEl);
      const code: FindingCode = truncated ? "truncated-without-reveal" : "text-clipped";
      add({
        kind: "unreachable-clipping",
        severity: "error",
        code,
        target: refOwner,
        related: refClip,
        metrics: {
          overflowX: round1(Math.max(0, overX)),
          overflowY: round1(Math.max(0, overY)),
        },
        message: truncated
          ? `Text is truncated by ${refClip.selector} without a full-text reveal (${refOwner.selector})`
          : `Text is clipped by ${refClip.selector} without scroll (${refOwner.selector})`,
      });
      break;
    }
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
  add: (finding: Finding) => boolean,
): void {
  const floor = minSize - 0.5;
  for (const el of controls) {
    const cs = styleOf(el, ctx);
    if (cs.pointerEvents === "none") continue;
    const tag = el.localName || el.tagName.toLowerCase();
    if (tag === "a" && cs.display === "inline") continue;
    if (tag === "input") {
      const type = ((el as HTMLInputElement).type || "").toLowerCase();
      if (type === "checkbox" || type === "radio") {
        const label = associatedLabel(el, ctx);
        if (label && !isHidden(label, ctx)) {
          const lr = rectOf(label);
          if (lr.width >= floor && lr.height >= floor) continue;
        }
      }
    }
    const r = rectOf(el);
    if (r.width >= floor && r.height >= floor) continue;
    const ref = nodeRefOf(el, ctx.rootEl);
    add({
      kind: "small-target",
      severity: "error",
      code: "target-too-small",
      target: ref,
      metrics: {
        width: round1(r.width),
        height: round1(r.height),
        minSize,
      },
      message: `Interactive target ${round1(r.width)}x${round1(r.height)} px is smaller than ${minSize} px (${ref.selector})`,
    });
  }
}

export function inspect(root: Element | Document, options: InspectOptions = {}): Finding[] {
  const ctx = createContext(root);
  if (!ctx) return [];
  if (isHidden(ctx.rootEl, ctx)) return [];

  const activeChecks = new Set<GeometryKind>(options.checks ?? ALL_CHECKS);
  const tolerancePx = options.tolerancePx ?? 1;
  const overlapPx = options.overlapPx ?? 1;
  const overlapAreaPx = options.overlapAreaPx ?? 16;
  const maxFindings = options.maxFindings ?? 100;
  const maxPerCode = options.maxPerCode ?? 20;
  const maxElements = options.maxElements ?? 4000;
  const mode = options.mode ?? "auto";
  const minTargetPx = options.minTargetPx ?? (mode === "touch" ? 44 : mode === "desktop" ? 24 : isTouchViewport(ctx) ? 44 : 24);
  const overflowRules = normalizeRules(options.allowOverflow);
  const revealRules = normalizeRules(options.canRevealText);
  const ignore = makeIgnore(options.ignore);
  const checkOcclusion = options.checkOcclusion ?? true;

  const elements = collectElements(ctx.rootEl, maxElements, ignore);
  const controls = elements.filter(el => el !== ctx.rootEl && !isHidden(el, ctx) && isControlElement(el));
  const needsText = activeChecks.has("overlap") || activeChecks.has("unreachable-clipping");
  const textRuns = needsText ? collectTextRuns(ctx, maxElements, ignore) : [];

  const { findings, add } = createCollector(maxFindings, maxPerCode);

  if (activeChecks.has("overlap")) {
    checkOverlap(ctx, controls, textRuns, overlapPx, overlapAreaPx, checkOcclusion, add);
  }
  if (activeChecks.has("horizontal-spill")) {
    checkHorizontalSpill(ctx, elements, tolerancePx, overflowRules, add);
  }
  if (activeChecks.has("unreachable-clipping")) {
    checkUnreachableClipping(ctx, elements, controls, textRuns, tolerancePx, revealRules, add);
  }
  if (activeChecks.has("small-target")) {
    checkSmallTargets(ctx, controls, minTargetPx, add);
  }

  return findings;
}
