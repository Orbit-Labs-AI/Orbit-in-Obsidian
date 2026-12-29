import { createElement, createRef } from "preact";
import {
  clamp,
  isSafeImageHref,
  isSafeLinkHref,
  isolateSvgText,
  normalizeSvgForeignObjects,
  round1,
  sanitizeCssDeclarations,
  scopeSvgCss,
} from "../../charts.ts";
import { component, derived, state, type Ground, type Live } from "../../component.ts";
import { drag } from "../../drag.ts";
import { Icon } from "../../icon.ts";
import { composing, openLayer, type Layer } from "../../layers.ts";
import { px } from "../../place.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import { Dialog } from "../dialog/dialog.ts";
import { FailedState } from "../failed-state/failed-state.ts";
import type { Line } from "../menu/lines.ts";
import { menu } from "../menu/menu.ts";
import { toast } from "../toast/toast.ts";
import { Toolbar, type ToolbarAction } from "../toolbar/toolbar.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export type DiagramError = {
  readonly line?: number;
  readonly message: Words;
};

const MIN_ZOOM = 0.25, MAX_ZOOM = 4, PAN_STEP = 36, MIN_TEXT_PX = 10.5;
const WORDS = {
  zoomOut: ["缩小", "Zoom out"],
  zoomReset: ["适应窗口", "Fit to frame"],
  zoomIn: ["放大", "Zoom in"],
  fullView: ["全屏", "Open full view"],
  copyPng: ["复制图片", "Copy as PNG"],
  copied: ["已复制图片", "Copied PNG"],
  copyFailed: ["无法复制图片", "Could not copy PNG"],
  editSource: ["编辑源码", "Edit source"],
  viewSource: ["查看源码", "View source"],
  hideSource: ["返回示意图", "Back to diagram"],
  empty: ["空白示意图 — 点击编辑源码", "Empty diagram — edit source"],
  loading: ["正在绘制示意图…", "Rendering diagram…"],
  errorAt: ["第 {line} 行语法有误", "Syntax error on line {line}"],
  errorHead: ["示意图源码有误", "Diagram syntax error"],
  invalidSvg: ["无法读取示意图内容。", "Could not read this diagram."],
  controls: ["示意图操作", "Diagram actions"],
} as const satisfies Record<string, Words>;

const FORBIDDEN_ELEMENTS = new Set([
  "script", "iframe", "object", "embed", "applet", "audio", "video", "source", "track",
  "form", "input", "button", "textarea", "select", "option", "link", "meta", "base",
  "animate", "set", "animatemotion", "animatetransform", "handler", "listener", "canvas", "template", "portal",
]);

const SAFE_HTML_TAGS = new Set([
  "div", "span", "p", "br", "b", "strong", "i", "em", "u", "s", "del", "ins",
  "code", "pre", "sub", "sup", "small", "ul", "ol", "li", "dl", "dt", "dd",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "a", "hr", "wbr",
  "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "mark", "kbd", "abbr", "cite", "q",
]);

const UNSAFE_ATTRS = new Set(["src", "srcdoc", "srcset", "action", "formaction", "background", "poster", "ping", "dynsrc", "lowsrc"]);
const MERMAID_FLOWCHART = `
  .edgeLabel, .edgeLabel p, .edgeLabel .labelBkg { background-color: var(--orbit-ground); }
  .edgeLabel rect { fill: var(--orbit-ground); opacity: 1; }
  [data-look="neo"]:is(.node, .cluster) > :is(rect, polygon, circle, ellipse, path),
  [data-look="neo"].node .outer-path { stroke: var(--orbit-pen); filter: none; }
`;
const PAINT_URL_ATTRS = new Set(["fill", "stroke", "clip-path", "mask", "filter", "marker-start", "marker-mid", "marker-end", "cursor"]);
const XLINK_NS = "http://www.w3.org/1999/xlink";

type MountedSvg = {
  readonly svg: SVGSVGElement;
  readonly width: number;
  readonly height: number;
  readonly minFont: number;
};

function readHref(el: Element): string | null {
  return el.getAttribute("href") ?? el.getAttributeNS(XLINK_NS, "href") ?? el.getAttribute("xlink:href");
}

function clearHref(el: Element) {
  el.removeAttribute("href");
  el.removeAttributeNS(XLINK_NS, "href");
  el.removeAttribute("xlink:href");
}

function sanitizeForeignSubtree(container: Element) {
  const walk = (parent: Element) => {
    for (const child of [...parent.children]) {
      const tag = child.localName.toLowerCase();
      if (FORBIDDEN_ELEMENTS.has(tag) || tag === "img" || tag === "style" || tag === "svg") {
        child.remove();
        continue;
      }
      if (!SAFE_HTML_TAGS.has(tag)) {
        walk(child);
        while (child.firstChild) parent.insertBefore(child.firstChild, child);
        child.remove();
        continue;
      }
      for (const attr of [...child.attributes]) {
        const name = attr.name.toLowerCase();
        if (name.startsWith("on") || UNSAFE_ATTRS.has(name)) { child.removeAttribute(attr.name); continue; }
        if (name === "style") {
          const clean = sanitizeCssDeclarations(attr.value);
          if (clean.trim()) child.setAttribute("style", clean);
          else child.removeAttribute("style");
          continue;
        }
        if (name === "href" || name === "xlink:href") {
          if (tag !== "a" || !isSafeLinkHref(attr.value)) child.removeAttribute(attr.name);
        }
      }
      if (tag === "a") {
        const href = readHref(child);
        if (href && /^https?:/i.test(href.trim())) child.setAttribute("rel", "noopener noreferrer");
      }
      walk(child);
    }
  };
  walk(container);
}

function parseIntrinsicSize(svg: SVGSVGElement): { readonly width: number; readonly height: number; readonly minFont: number } {
  let width = 0, height = 0;
  const vb = svg.getAttribute("viewBox");
  if (vb) {
    const nums = vb.trim().split(/[\s,]+/).map(Number);
    if (nums.length === 4 && Number.isFinite(nums[2]) && Number.isFinite(nums[3]) && nums[2]! > 0 && nums[3]! > 0) {
      width = nums[2]!;
      height = nums[3]!;
    }
  }
  if (width <= 0 || height <= 0) {
    const wAttr = parseFloat(svg.getAttribute("width") ?? "");
    const hAttr = parseFloat(svg.getAttribute("height") ?? "");
    if (Number.isFinite(wAttr) && wAttr > 0) width = wAttr;
    if (Number.isFinite(hAttr) && hAttr > 0) height = hAttr;
  }
  if (width <= 0) width = 600;
  if (height <= 0) height = 300;
  let minFont = Infinity;
  const rootFont = parseFloat(svg.getAttribute("font-size") ?? "");
  if (Number.isFinite(rootFont) && rootFont >= 8) minFont = Math.min(minFont, rootFont);
  for (const el of svg.querySelectorAll("text, tspan")) {
    const fs = parseFloat(el.getAttribute("font-size") ?? "");
    if (Number.isFinite(fs) && fs >= 8) minFont = Math.min(minFont, fs);
  }
  if (!Number.isFinite(minFont)) minFont = 14;
  return { width, height, minFont: clamp(minFont, 10, 24) };
}

function mountSafeSvg(holder: HTMLElement, svgText: string, tag: string): MountedSvg | null {
  const view = holder.ownerDocument, win = view.defaultView;
  if (!win || !svgText.trim()) { holder.replaceChildren(); return null; }
  const isolated = isolateSvgText(svgText, tag);
  const normalized = normalizeSvgForeignObjects(isolated);
  const parser = new win.DOMParser();
  const xmlDoc = parser.parseFromString(normalized, "image/svg+xml");
  let root: Element | null = xmlDoc.documentElement;
  if (!root || root.localName.toLowerCase() !== "svg" || xmlDoc.querySelector("parsererror")) {
    if (!/<svg\b/i.test(normalized)) { holder.replaceChildren(); return null; }
    const htmlDoc = parser.parseFromString(normalized, "text/html");
    const found = htmlDoc.querySelector("svg");
    if (!found || (found.childElementCount === 0 && !found.textContent?.trim())) {
      holder.replaceChildren();
      return null;
    }
    root = found;
  }

  const scopeSel = `[data-diagram-scope="${tag}"]`;
  const rootId = root.getAttribute("id") ?? "";
  root.setAttribute("data-diagram-scope", tag);

  const walkSvg = (parent: Element) => {
    for (const child of [...parent.children]) {
      const name = child.localName.toLowerCase();
      if (FORBIDDEN_ELEMENTS.has(name)) { child.remove(); continue; }
      if (name === "foreignobject") {
        sanitizeForeignSubtree(child);
        continue;
      }
      if (name === "style") {
        child.textContent = scopeSvgCss(child.textContent ?? "", scopeSel, rootId);
        continue;
      }
      if (name === "image" || name === "feimage") {
        const href = readHref(child);
        if (!isSafeImageHref(href)) { child.remove(); continue; }
      }
      if (name === "use") {
        const href = readHref(child);
        if (href && !href.trim().startsWith("#")) { child.remove(); continue; }
      }
      walkSvg(child);
    }
  };
  walkSvg(root);

  for (const el of [root, ...root.querySelectorAll("*")]) {
    if (el.closest("foreignObject")) continue;
    const tagName = el.localName.toLowerCase();
    for (const attr of [...el.attributes]) {
      const lower = attr.name.toLowerCase();
      if (lower.startsWith("on") || UNSAFE_ATTRS.has(lower)) { el.removeAttribute(attr.name); continue; }
      if (lower === "style") {
        const clean = sanitizeCssDeclarations(attr.value);
        if (clean.trim()) el.setAttribute("style", clean);
        else el.removeAttribute("style");
        continue;
      }
      if (PAINT_URL_ATTRS.has(lower) && /url\s*\(/i.test(attr.value)) {
        const clean = sanitizeCssDeclarations(attr.value);
        if (clean !== attr.value) el.setAttribute(attr.name, clean);
        continue;
      }
      if (lower === "href" || lower === "xlink:href") {
        if (tagName === "a") {
          if (!isSafeLinkHref(attr.value)) clearHref(el);
          else if (/^https?:/i.test(attr.value.trim())) el.setAttribute("rel", "noopener noreferrer");
        } else if (tagName === "image" || tagName === "feimage") {
          if (!isSafeImageHref(attr.value)) clearHref(el);
        } else if (!attr.value.trim().startsWith("#")) {
          clearHref(el);
        }
      }
    }
  }

  if (root.classList.contains("flowchart") && root.querySelector('[data-look="neo"]')) {
    const theme = view.createElementNS("http://www.w3.org/2000/svg", "style");
    theme.textContent = scopeSvgCss(MERMAID_FLOWCHART, scopeSel);
    root.append(theme);
  }
  const adopted = view.adoptNode(root) as unknown as SVGSVGElement;
  adopted.classList.add("orbit-diagram-svg");
  const size = parseIntrinsicSize(adopted);
  holder.replaceChildren(adopted);
  return { svg: adopted, ...size };
}

async function copySvgPng(ground: Ground, svg: SVGSVGElement): Promise<boolean> {
  const win = ground.win.peek(), doc = win.document;
  const rect = svg.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width || Number(svg.getAttribute("width")) || 600));
  const h = Math.max(1, Math.round(rect.height || Number(svg.getAttribute("height")) || 320));
  const xml = new win.XMLSerializer().serializeToString(svg);
  const blob = new win.Blob([xml], { type: "image/svg+xml;charset=utf-8" });
  const url = win.URL.createObjectURL(blob);
  try {
    const img = doc.createElement("img");
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("svg image decode failed"));
      img.src = url;
    });
    const canvas = doc.createElement("canvas");
    canvas.width = w * 2;
    canvas.height = h * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.scale(2, 2);
    ctx.drawImage(img, 0, 0, w, h);
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
    if (!png || !win.navigator.clipboard?.write || typeof win.ClipboardItem === "undefined") return false;
    await win.navigator.clipboard.write([new win.ClipboardItem({ "image/png": png })]);
    return true;
  } catch {
    return false;
  } finally {
    win.URL.revokeObjectURL(url);
  }
}

async function runCopy(ground: Ground, key: string, svgEl: SVGSVGElement | null, custom?: (svg: SVGSVGElement) => unknown) {
  if (!svgEl) return;
  let ok = false;
  try {
    if (custom) {
      const result = await custom(svgEl);
      ok = result !== false;
    } else {
      ok = await copySvgPng(ground, svgEl);
    }
  } catch {
    ok = false;
  }
  toast(ground, { key, text: ok ? WORDS.copied : WORDS.copyFailed, ...(ok ? {} : { tone: "crit" as const }) });
}

const FullDiagram = component({
  id: "diagram-full",
  name: ["全屏示意图", "Full diagram"],
  purpose: ["在弹窗中平移和缩放示意图。", "Pans and zooms a diagram inside a dialog."],
  props: {
    title: s.own<Live<Words>>(),
    svg: s.own<Live<string | undefined>>(),
    onCopy: s.optional(s.own<Live<((svg: SVGSVGElement) => unknown) | undefined>>()),
  },
  words: WORDS,
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const stage = createRef<HTMLElement>(), canvas = createRef<HTMLElement>();
  const zoom = state(1), panX = state(0), panY = state(0), broken = state(false);
  let lastSvg = "", boundStage: HTMLElement | null = null, stopDrag: (() => void) | null = null;

  ui.drawn(() => {
    const hostEl = canvas.current, svgText = ui.props.peek().svg.peek() ?? "";
    if (hostEl && svgText !== lastSvg) {
      lastSvg = svgText;
      const mounted = mountSafeSvg(hostEl, svgText, ui.id("full"));
      broken.value = !mounted;
    }
    const stageEl = stage.current;
    if (stageEl && stageEl !== boundStage) {
      stopDrag?.();
      boundStage = stageEl;
      stopDrag = drag(ui.ground, ui.life, stageEl, () => {
        const startX = panX.peek(), startY = panY.peek();
        return {
          move(dx, dy) { panX.value = round1(startX + dx); panY.value = round1(startY + dy); },
          drop() {},
          cancel() { panX.value = startX; panY.value = startY; },
        };
      });
    }
  });

  const stepZoom = (factor: number) => { zoom.value = round1(clamp(zoom.peek() * factor, MIN_ZOOM, MAX_ZOOM)); };
  const reset = () => { zoom.value = 1; panX.value = 0; panY.value = 0; };

  const onKey = (event: KeyboardEvent) => {
    if (composing(event)) return;
    if (event.key === "+" || event.key === "=") { event.preventDefault(); stepZoom(1.25); }
    else if (event.key === "-" || event.key === "_") { event.preventDefault(); stepZoom(0.8); }
    else if (event.key === "0") { event.preventDefault(); reset(); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); panX.value -= PAN_STEP; }
    else if (event.key === "ArrowRight") { event.preventDefault(); panX.value += PAN_STEP; }
    else if (event.key === "ArrowUp") { event.preventDefault(); panY.value -= PAN_STEP; }
    else if (event.key === "ArrowDown") { event.preventDefault(); panY.value += PAN_STEP; }
  };

  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    stepZoom(event.deltaY < 0 ? 1.15 : 0.87);
  };

  const doCopy = async () => {
    const svgEl = canvas.current?.querySelector("svg") ?? null;
    await runCopy(ui.ground, ui.id("copy"), svgEl, ui.props.peek().onCopy?.peek());
  };

  return ({ title, svg }) => {
    const liveTitle = title.value;
    const liveSvg = svg.value ?? "";
    const actions: ToolbarAction[] = [
      { id: "zoom-out", icon: "minus", label: WORDS.zoomOut, onPress: () => stepZoom(0.8) },
      { id: "zoom-fit", icon: "target", label: WORDS.zoomReset, onPress: reset },
      { id: "zoom-in", icon: "plus", label: WORDS.zoomIn, onPress: () => stepZoom(1.25) },
      { id: "copy", icon: "copy", label: WORDS.copyPng, onPress: doCopy },
    ];
    return createElement("div", { ...ui.at(), "data-svg-len": String(liveSvg.length) },
      createElement("div", ui.at("bar"),
        createElement("span", ui.at("zoom-label"), `${Math.round(zoom.value * 100)}%`),
        createElement("div", ui.at("bar-tools"), createElement(Toolbar, { label: WORDS.controls, actions }))),
      broken.value
        ? createElement(FailedState, { cause: WORDS.invalidSvg, density: "inline", live: "alert" })
        : createElement("div", {
            ...ui.at("stage"),
            ref: stage,
            role: "img",
            tabIndex: 0,
            "aria-labelledby": ui.id("label"),
            onKeyDown: onKey,
            onWheel,
          },
          createElement("span", { ...ui.at("unseen", { unseen: true }), id: ui.id("label") }, ui.say(liveTitle)),
          createElement("div", {
            ...ui.at("canvas"),
            ref: canvas,
            style: { transform: `translate(${px(panX.value)}, ${px(panY.value)}) scale(${zoom.value})` },
          })));
  };
});

export const Diagram = component({
  id: "diagram",
  name: ["示意图", "Diagram"],
  purpose: ["在笔记与全屏弹窗中显示随主题同步的示意图，支持缩放平移、复制图片、源码报错和静态导出。", "Shows a theme-synced diagram inline and in a full-view Dialog with pan/zoom, PNG copy, source errors, and frozen export."],
  props: {
    title: s.words(),
    svg: s.optional(s.text()),
    source: s.optional(s.text()),
    error: s.optional(s.own<DiagramError>()),
    loading: s.preset(s.flag(), false),
    height: s.optional(s.number({ min: 80 })),
    frozen: s.preset(s.flag(), false),
    onEdit: s.optional(s.act()),
    onCopy: s.optional(s.act<[svg: SVGSVGElement]>()),
  },
  words: WORDS,
  role: "group",
  keys: [
    { press: "+", does: ["放大示意图", "Zoom in"] },
    { press: "-", does: ["缩小示意图", "Zoom out"] },
    { press: "0", does: ["恢复适应窗口", "Fit diagram to frame"] },
    { press: "Escape", does: ["关闭全屏弹窗", "Close full-view dialog"] },
  ],
  states: {
    rest: ["内联示意图", "Inline diagram"],
    full: ["全屏弹窗查看", "Full-view dialog"],
    error: ["源码语法报错", "Source syntax error"],
    empty: ["空白示意图", "Empty diagram"],
    loading: ["加载中", "Loading"],
    frozen: ["静态导出", "Frozen export"],
  },
}, ui => {
  const holder = createRef<HTMLElement>();
  const viewport = createRef<HTMLElement>();
  const zoom = state(1), showSource = state(false), parseFailed = state(false);
  const viewWidth = state(560);
  const isTouch = state(Boolean(ui.ground.win.peek().matchMedia?.("(hover: none)").matches));
  const liveTitle = derived(() => ui.props.value.title);
  const liveSvg = derived(() => ui.props.value.svg);
  const liveCopy = derived(() => ui.props.value.onCopy);
  let lastSvg = "", fullLayer: Layer | null = null;
  let intrinsic: { width: number; height: number; minFont: number } | null = null;
  let watchedViewport: Element | null = null;
  let stopSize: (() => void) | null = null;
  let watchedMedia: MediaQueryList | null = null;
  let stopMedia: (() => void) | null = null;

  const applyInlineSize = () => {
    const svgEl = holder.current?.querySelector("svg");
    if (!svgEl || !intrinsic) return;
    const vw = Math.max(160, viewWidth.peek());
    const minScale = clamp(MIN_TEXT_PX / intrinsic.minFont, 0.5, 1);
    const fitW = intrinsic.width <= vw ? intrinsic.width : Math.max(vw, Math.round(intrinsic.width * minScale));
    const displayW = Math.max(80, Math.round(fitW * zoom.peek()));
    const displayH = Math.max(40, Math.round((displayW / intrinsic.width) * intrinsic.height));
    svgEl.style.inlineSize = px(displayW);
    svgEl.style.blockSize = px(displayH);
    svgEl.style.maxInlineSize = "none";
    svgEl.style.maxWidth = "none";
  };

  ui.drawn(() => {
    const mq = ui.ground.win.peek().matchMedia?.("(hover: none)") ?? null;
    if (mq && mq !== watchedMedia) {
      stopMedia?.();
      watchedMedia = mq;
      isTouch.value = mq.matches;
      stopMedia = ui.life.on(mq, "change", () => { isTouch.value = mq.matches; });
    }
    const vp = viewport.current;
    if (vp && vp !== watchedViewport) {
      stopSize?.();
      watchedViewport = vp;
      const measured = Math.round(vp.clientWidth);
      if (measured > 0) viewWidth.value = measured;
      stopSize = ui.life.size(vp, size => {
        const next = Math.round(size.width);
        if (next > 0 && Math.abs(next - viewWidth.peek()) > 2) {
          viewWidth.value = next;
          applyInlineSize();
        }
      });
    }
    const el = holder.current, { svg, loading, error } = ui.props.peek();
    if (!el || loading || error || showSource.peek() || !svg || !svg.trim()) {
      lastSvg = "";
      intrinsic = null;
      if (!svg || !svg.trim() || loading || error) parseFailed.value = false;
      return;
    }
    if (svg !== lastSvg || el.childElementCount === 0) {
      lastSvg = svg;
      const mounted = mountSafeSvg(el, svg, ui.id("inline"));
      if (!mounted) {
        intrinsic = null;
        parseFailed.value = true;
        return;
      }
      intrinsic = { width: mounted.width, height: mounted.height, minFont: mounted.minFont };
      parseFailed.value = false;
    }
    applyInlineSize();
  });

  const openFull = () => {
    if (!ui.props.peek().svg) return;
    if (fullLayer?.open) return fullLayer.focus();
    fullLayer = openLayer(ui.ground, ui.life, {
      kind: "dialog",
      draw: layer => createElement(Dialog, {
        title: liveTitle.value,
        place: `diagram-${ui.id("full")}`,
        width: "large",
        layer,
        pages: [{ key: "full", body: createElement(FullDiagram, { title: liveTitle, svg: liveSvg, onCopy: liveCopy }), returns: null }],
      }),
      onClose: () => { fullLayer = null; },
    });
  };

  const doCopy = async () => {
    const svgEl = holder.current?.querySelector("svg") ?? null;
    await runCopy(ui.ground, ui.id("copy"), svgEl, ui.props.peek().onCopy);
  };

  const buildActions = (opts: {
    readonly hasSvg: boolean;
    readonly hasSource: boolean;
    readonly inError: boolean;
    readonly loading: boolean;
    readonly showingSource: boolean;
    readonly currentZoom: number;
    readonly onEdit?: (() => unknown) | undefined;
  }): ToolbarAction[] => {
    const list: ToolbarAction[] = [];
    if (opts.hasSvg && !opts.inError && !opts.loading && !opts.showingSource) {
      list.push(
        { id: "full", icon: "external-link", label: WORDS.fullView, onPress: openFull },
        { id: "copy", icon: "copy", label: WORDS.copyPng, onPress: doCopy },
        { id: "zoom-in", icon: "plus", label: WORDS.zoomIn, onPress: () => { zoom.value = round1(clamp(zoom.peek() * 1.25, MIN_ZOOM, MAX_ZOOM)); } },
      );
      if (opts.currentZoom !== 1) {
        list.push(
          { id: "zoom-out", icon: "minus", label: WORDS.zoomOut, onPress: () => { zoom.value = round1(clamp(zoom.peek() * 0.8, MIN_ZOOM, MAX_ZOOM)); } },
          { id: "zoom-fit", icon: "target", label: WORDS.zoomReset, onPress: () => { zoom.value = 1; } },
        );
      }
    }
    if (opts.hasSource && !opts.loading) {
      list.push({
        id: "source",
        icon: "file-text",
        label: opts.showingSource ? WORDS.hideSource : WORDS.viewSource,
        onPress: () => { showSource.value = !showSource.peek(); },
      });
    }
    if (opts.onEdit) {
      list.push({ id: "edit", icon: "pencil", label: WORDS.editSource, onPress: () => opts.onEdit!() });
    }
    return list;
  };

  const actionsMenu = menu((): readonly Line[] => {
    const { svg, source, error, loading, onEdit } = ui.props.peek();
    const hasSvg = Boolean(svg && svg.trim());
    const hasSource = Boolean(source && source.trim());
    const unreadable = hasSvg && !loading && !error && (parseFailed.peek() || !/<svg\b/i.test(svg!));
    return buildActions({
      hasSvg,
      hasSource,
      inError: Boolean(error) || unreadable,
      loading,
      showingSource: showSource.peek(),
      currentZoom: zoom.peek(),
      onEdit,
    }).map((action, index) => ({
      id: `diagram.${action.id}`,
      label: action.label,
      icon: action.icon,
      order: index,
      onPress: action.onPress,
    }));
  });

  return ({ title, svg, source, error, loading, height, frozen, onEdit }) => {
    const hasSvg = Boolean(svg && svg.trim());
    const hasSource = Boolean(source && source.trim());
    const unreadable = hasSvg && !loading && !error && (parseFailed.value || !/<svg\b/i.test(svg!));
    const inError = Boolean(error) || unreadable;
    const actions = buildActions({
      hasSvg,
      hasSource,
      inError,
      loading,
      showingSource: showSource.value,
      currentZoom: zoom.value,
      onEdit,
    });
    const singleTool = actions.length === 1 || isTouch.value;

    const errorCause: Words = error
      ? error.line
        ? [`${fill(WORDS.errorAt, { line: error.line })[0]}：${error.message[0]}`, `${fill(WORDS.errorAt, { line: error.line })[1]}: ${error.message[1]}`]
        : error.message
      : WORDS.invalidSvg;
    const errorDetails = hasSource ? { raw: source!, module: "diagram" } : error ? { raw: ui.say(error.message), module: "diagram" } : undefined;
    const baseHeight = intrinsic ? Math.round((Math.max(160, viewWidth.value) / intrinsic.width) * intrinsic.height) : 240;

    return createElement("figure", {
      ...ui.at(undefined, { loading, error: inError, empty: !loading && !inError && !hasSvg, frozen }),
      role: "group",
      "aria-labelledby": ui.id("title"),
    },
      createElement("figcaption", ui.at("head"),
        createElement("div", ui.at("titles"),
          createElement("h3", { ...ui.at("title"), id: ui.id("title") }, ui.say(title))),
        !frozen && actions.length > 0 && createElement("div", ui.at("tools", { single: singleTool }),
          actions.length === 1
            ? createElement(UnfoldingAction, {
                icon: actions[0]!.icon,
                label: actions[0]!.label,
                toward: "start",
                words: isTouch.value ? "icon" : "unfold",
                onPress: actions[0]!.onPress,
              })
            : isTouch.value
              ? createElement(UnfoldingAction, {
                  icon: "ellipsis",
                  label: WORDS.controls,
                  toward: "start",
                  words: "icon",
                  onPress: actionsMenu,
                })
              : [
                  createElement("div", ui.at("bar"),
                    createElement(Toolbar, { label: WORDS.controls, actions })),
                  createElement("span", { ...ui.at("cue"), "aria-hidden": "true" },
                    createElement(Icon, { name: "ellipsis" })),
                ])),
      loading
        ? createElement("div", {
            ...ui.at("loading"),
            role: "status",
            style: height ? { minBlockSize: px(height) } : undefined,
          }, ui.say("loading"))
        : inError
          ? [
              createElement(FailedState, {
                cause: errorCause,
                density: "inline",
                live: "alert",
                details: errorDetails,
                exits: onEdit ? [{ label: WORDS.editSource, icon: "pencil", onPress: () => onEdit() }] : undefined,
              }),
              showSource.value && hasSource && createElement("pre", ui.at("source"), source),
            ]
          : !hasSvg
            ? createElement("div", ui.at("empty"),
                onEdit
                  ? createElement("button", { type: "button", ...ui.at("empty-btn"), onClick: () => onEdit() }, ui.say("empty"))
                  : ui.say("empty"))
            : showSource.value && hasSource
              ? createElement("pre", ui.at("source"), source)
              : createElement("div", {
                  ...ui.at("viewport", { zoomed: zoom.value !== 1 }),
                  ref: viewport,
                  role: "img",
                  tabIndex: frozen ? undefined : 0,
                  "aria-labelledby": ui.id("title"),
                  style: zoom.value !== 1 ? { maxBlockSize: px(Math.max(220, Math.min(420, baseHeight + 32))) } : undefined,
                },
                  createElement("div", {
                    ...ui.at("holder"),
                    ref: holder,
                    "data-zoom": String(zoom.value),
                    "data-vw": String(viewWidth.value),
                  })));
  };
});
