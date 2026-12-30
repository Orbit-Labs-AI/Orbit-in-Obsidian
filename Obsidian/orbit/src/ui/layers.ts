import { signal } from "@preact/signals";
import { createElement, render, type ComponentChildren } from "preact";
import { Standing, type Ground } from "./component.ts";
import { Guard } from "./guard.ts";
import { sheetIn, standsAs, type Steps } from "./frame.ts";
import { pullDown } from "./pull.ts";
import type { Host } from "./host.ts";
import { Life, type End, type Win } from "./life.ts";
import { place, px, type Align, type Box, type Placed, type Side } from "./place.ts";

export type Kind = "dialog" | "popover" | "menu" | "hint" | "message";
export type Reason = "done" | "closed" | "escape" | "back" | "outside" | "anchor" | "replaced" | "owner" | "window";

export type Spot = { readonly x: number; readonly y: number };

export type LayerOptions = {
  readonly kind: Kind;
  readonly draw: (layer: Layer) => ComponentChildren;
  /** What it lies beside, and where the focus returns to. */
  readonly anchor?: Element;
  /** A point of the window within the anchor, such as that of a right click: the layer stands there and still moves with the anchor. */
  readonly spot?: Spot | undefined;
  readonly side?: Side;
  readonly align?: Align;
  /** Where the focus goes when what had it is gone. */
  readonly back?: () => HTMLElement | null;
  readonly onClose?: (reason: Reason) => void;
  /** A press outside applies the ticks, Escape and Cancel do not, and a refusal keeps the slip open with its reason until `go`. */
  readonly holds?: ((go: () => void, reason: "closed" | "escape" | "back" | "outside", event?: PointerEvent) => boolean) | undefined;
  /** The dialog to which this one belongs: a press in one is no press outside the other, and Tab goes through both. */
  readonly partner?: Layer | undefined;
  /** The focus stays where it is, as in a field with suggestions below it. */
  readonly beside?: true;
  /** It speaks of the place beside it. What opens elsewhere leaves it open, and Escape belongs to the place in which the focus is. */
  readonly stays?: true;
  /** Does not take the keyboard away from a field that already has it. */
  readonly quiet?: true;
};

const GAP_PX = 4, EDGE_PX = 8, LEAVE_MS = 250;
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta"]);
const TABBABLE = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]';
export const FIELD = 'input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), textarea, select, [contenteditable="true"]';
const FILLED = 'button[data-tone="main"]:not([data-blocked]):not([aria-disabled="true"]), :is(.orbit-composer, .orbit-writing-bar) button.mod-cta:not(:disabled)';
const DANGER = '[data-tone="danger"], .mod-warning, .mod-destructive';
const ROLES: Record<Kind, string> = { dialog: "dialog", popover: "group", menu: "menu", hint: "tooltip", message: "region" };
const coversChrome = (kind: Kind) => kind === "dialog" || kind === "popover" || kind === "menu";
const sheetLayer = (layer: Layer) => layer.kind === "dialog" || layer.element.dataset.stands === "sheet";

const modalities = new WeakMap<Host, WeakMap<Win, { byKey: boolean }>>();
/** Tracks whether the most recent user act in this window was by keyboard or pointer, ending its listeners with the window. */
export function watchInput(host: Host, win: Win, typed?: () => void): { byKey: boolean } {
  let perHost = modalities.get(host);
  if (!perHost) modalities.set(host, perHost = new WeakMap());
  let entry = perHost.get(win);
  if (entry) return entry;
  entry = { byKey: false };
  perHost.set(win, entry);
  const life = host.life.child();
  life.own(() => { perHost!.delete(win); });
  life.on(win, "keydown", event => {
    if (!MODIFIERS.has((event as KeyboardEvent).key)) {
      entry!.byKey = true;
      if (!composing(event as KeyboardEvent)) typed?.();
    }
  }, { capture: true, passive: true });
  life.on(win, "pointerdown", () => { entry!.byKey = false; }, { capture: true, passive: true });
  life.on(win, "pagehide", () => { life.end(); });
  return entry;
}

/** The Escape and the Enter with which somebody picks Chinese characters belong to the input method. */
export const composing = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;

const PLAIN_PX = /^\s*(-?\d+(?:\.\d+)?)(?:px)?\s*$/i;
const roomProbes = new WeakMap<Document, HTMLElement>();

function parsePx(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const match = PLAIN_PX.exec(raw);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? Math.max(0, value) : null;
}

function readVar(win: Win, name: string): string {
  const { documentElement, body } = win.document;
  for (const el of [body, documentElement]) {
    const inline = el?.style?.getPropertyValue(name)?.trim();
    if (inline) return inline;
  }
  for (const el of [body, documentElement]) {
    if (!el) continue;
    try {
      const computed = win.getComputedStyle(el).getPropertyValue(name).trim();
      if (computed) return computed;
    } catch {}
  }
  return "";
}

function probeStyle(win: Win): CSSStyleDeclaration | null {
  const doc = win.document;
  if (!doc.body) return null;
  let el = roomProbes.get(doc);
  if (!el || !el.isConnected) {
    el = doc.createElement("div");
    el.setAttribute("aria-hidden", "true");
    el.inert = true;
    el.style.cssText = [
      "position:fixed",
      "inset:0 auto auto 0",
      "width:0",
      "height:0",
      "visibility:hidden",
      "pointer-events:none",
      ...["top", "right", "bottom", "left"].map(side =>
        `padding-${side}:var(--safe-area-inset-${side}, env(safe-area-inset-${side}, 0px))`),
      "margin-top:var(--window-inset-top, 0px)",
      "margin-right:var(--orbit-navbar, 0px)",
      "margin-bottom:var(--keyboard-height, 0px)",
      "margin-left:var(--mobile-toolbar-height, 0px)",
    ].join(";");
    doc.body.append(el);
    roomProbes.set(doc, el);
  }
  try { return win.getComputedStyle(el); } catch { return null; }
}

function insetPx(
  win: Win,
  name: string,
  field: "paddingTop" | "paddingRight" | "paddingBottom" | "paddingLeft" | "marginTop" | "marginRight" | "marginBottom" | "marginLeft",
  fallbackEnv: boolean,
): number {
  const raw = readVar(win, name);
  const direct = parsePx(raw);
  if (direct !== null) return direct;
  if (!raw && !fallbackEnv) return 0;
  const cs = probeStyle(win);
  if (!cs) return 0;
  const value = parseFloat(cs[field]);
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

const BAR_SELECTOR = ".mobile-navbar, .mobile-toolbar";

type BottomBar = { readonly navbar: boolean; readonly height: number; readonly top: number | null; readonly bottom: number | null; readonly covered?: true };

function visibleBottomBar(win: Win, bar: Element): BottomBar | null {
  let cs: CSSStyleDeclaration | null = null;
  try { cs = win.getComputedStyle(bar); } catch { cs = null; }
  if (cs && (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0)) return null;
  const rect = bar.getBoundingClientRect();
  const navbar = bar.matches(".mobile-navbar");
  const height = rect.height > 0 ? rect.height : navbar
    ? insetPx(win, "--orbit-navbar", "marginRight", false)
    : insetPx(win, "--mobile-toolbar-height", "marginLeft", false);
  if (height <= 0) return null;
  return rect.height > 0 ? { navbar, height, top: rect.top, bottom: rect.bottom } : { navbar, height, top: null, bottom: null };
}

/** Where something stands among all that covers the window: the outermost place on the way up decides. */
function levelOf(win: Win, element: Element): number {
  let level = 0;
  for (let at: Element | null = element; at && at !== win.document.body; at = at.parentElement) {
    const own = parseInt(win.getComputedStyle(at).zIndex, 10);
    if (Number.isFinite(own)) level = own;
  }
  return level;
}

function mobileBottomTop(win: Win, baseBottom: number, vBottom: number, winH: number, keyboard: number, level: number | null): number {
  const dock = Math.min(vBottom, winH - keyboard);
  const scale = win.visualViewport?.scale ?? 1;
  const ceiling = Math.min(winH - keyboard, scale > 1.01 ? winH : vBottom);
  const bars: BottomBar[] = [];
  let navbar = false;
  for (const bar of win.document.querySelectorAll(BAR_SELECTOR)) {
    if (bar.matches(".mobile-navbar")) navbar = true;
    const seen = visibleBottomBar(win, bar);
    if (!seen || (seen.top !== null && seen.top >= ceiling)) continue;
    bars.push(level !== null && levelOf(win, bar) < level ? { ...seen, covered: true } : seen);
  }
  let bottom = baseBottom;
  if (!navbar) {
    const height = insetPx(win, "--orbit-navbar", "marginRight", false);
    if (height > 0) bottom = Math.min(bottom, winH - height);
  }
  for (const bar of bars) {
    if (bar.covered) continue;
    const { top, bottom: foot } = bar;
    if (top === null || foot === null) {
      bottom = Math.min(bottom, bar.navbar ? winH - bar.height : dock - bar.height);
    } else if (bar.navbar) {
      if (top > 0 && foot > baseBottom / 2) bottom = Math.min(bottom, top);
    } else if (keyboard === 0 && foot <= baseBottom - bar.height && !bars.some(other => other !== bar && other.top !== null && Math.abs(other.top - foot) <= 1)) {
      bottom = Math.min(bottom, dock - bar.height);
    } else {
      bottom = Math.min(bottom, top, dock - bar.height);
    }
  }
  return bottom;
}

export function keyboardPx(win: Win): number {
  return insetPx(win, "--keyboard-height", "marginBottom", false);
}

export function keyboardRaised(win: Win): boolean {
  const view = win.visualViewport;
  return keyboardPx(win) > 0 || Boolean(view && view.offsetTop + view.height < win.innerHeight - 2);
}

/** What can be seen of a window: safe areas on all four sides, the keyboard, and Obsidian's mobile bars. A layer of ours `covers` a bar that stands below it, and has its room as well. */
export function roomOf(win: Win, covers = false): Box {
  const winW = win.innerWidth, winH = win.innerHeight;
  const seen = win.visualViewport;
  const vLeft = seen ? seen.offsetLeft : 0;
  const vTop = seen ? seen.offsetTop : 0;
  const vRight = seen ? seen.offsetLeft + seen.width : winW;
  const vBottom = seen ? seen.offsetTop + seen.height : winH;
  const body = win.document.body;
  const mobile = Boolean(body?.classList.contains("is-mobile") || body?.classList.contains("is-phone") || body?.classList.contains("is-tablet"));
  const safeTop = readVar(win, "--window-inset-top") !== ""
    ? insetPx(win, "--window-inset-top", "marginTop", false)
    : insetPx(win, "--safe-area-inset-top", "paddingTop", mobile);
  const safeRight = insetPx(win, "--safe-area-inset-right", "paddingRight", mobile);
  const safeBottom = insetPx(win, "--safe-area-inset-bottom", "paddingBottom", mobile);
  const safeLeft = insetPx(win, "--safe-area-inset-left", "paddingLeft", mobile);
  const keyboard = keyboardPx(win);
  const left = Math.max(vLeft, safeLeft);
  const top = Math.max(vTop, safeTop);
  const right = Math.min(vRight, winW - safeRight);
  const baseBottom = Math.min(vBottom, winH - safeBottom, winH - keyboard);
  const bottom = mobileBottomTop(win, baseBottom, vBottom, winH, keyboard, covers ? parsePx(readVar(win, "--layer-modal")) : null);
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

function sameBox(a: Box, b: Box): boolean {
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

/** Calls `onChange` whenever `roomOf(win, covers)` changes due to resize, viewport scroll, keyboard, safe-area vars, or a visible mobile bar. */
export function watchRoom(win: Win, life: Life, onChange: () => void, covers = false): End {
  let last = roomOf(win, covers);
  const check = () => {
    const next = roomOf(win, covers);
    if (sameBox(last, next)) return;
    last = next;
    onChange();
  };
  const roomLife = life.child();
  for (const type of ["resize", "keyboardWillShow", "keyboardDidShow", "keyboardWillHide", "keyboardDidHide"]) {
    roomLife.on(win as EventTarget, type, check);
  }
  if (win.visualViewport) {
    for (const type of ["resize", "scroll"]) roomLife.on(win.visualViewport as EventTarget, type, check);
  }
  const { documentElement, body } = win.document;
  const styleChanges = { attributes: true, attributeFilter: ["style", "class"] };
  const container = win.document.querySelector(".app-container");
  const barLives = new Map<Element, Life>();
  const wrappers = new Set<Element>();
  const isBar = (node: Node) => node.nodeType === 1 && ((node as Element).matches?.(BAR_SELECTOR) || Boolean((node as Element).querySelector?.(BAR_SELECTOR)));
  const watchBars = () => {
    const current = new Set(win.document.querySelectorAll(BAR_SELECTOR));
    for (const [bar, barLife] of barLives) if (!current.has(bar)) { barLife.end(); barLives.delete(bar); }
    for (const bar of current) {
      if (barLives.has(bar)) continue;
      const barLife = roomLife.child();
      barLife.observe(bar, styleChanges, check);
      barLife.size(bar, check);
      barLife.on(bar, "transitionend", check);
      barLife.on(bar, "animationend", check);
      const parent = bar.parentElement;
      if (parent && parent !== body && parent !== container && !wrappers.has(parent)) {
        wrappers.add(parent);
        roomLife.observe(parent, { childList: true }, barsChanged);
      }
      barLives.set(bar, barLife);
    }
  };
  const barsChanged = (records: readonly MutationRecord[]) => {
    if (!records.some(r => [...r.addedNodes].some(isBar) || [...r.removedNodes].some(isBar))) return;
    watchBars();
    check();
  };
  if (documentElement) roomLife.observe(documentElement, styleChanges, check);
  if (body) {
    roomLife.observe(body, styleChanges, check);
    roomLife.observe(body, { childList: true }, barsChanged);
  }
  if (container) roomLife.observe(container, { childList: true }, barsChanged);
  watchBars();
  return () => roomLife.end();
}

function applyRoomVars(element: HTMLElement, win: Win, room: Box) {
  const right = Math.max(0, win.innerWidth - room.left - room.width);
  const bottom = Math.max(0, win.innerHeight - room.top - room.height);
  const set = (side: string, value: number) => element.style.setProperty(`--orbit-room-${side}`, px(value));
  set("top", room.top);
  set("right", right);
  set("bottom", bottom);
  set("left", room.left);
}

export function caretRectOf(win: Win, active: HTMLElement): { readonly top: number; readonly bottom: number } {
  if (active.isContentEditable) {
    const sel = win.getSelection?.();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if (active.contains(range.startContainer)) {
        const rects = range.getClientRects?.();
        const first = rects && rects.length > 0 ? rects[0]! : range.getBoundingClientRect?.();
        if (first && (first.height > 0 || first.top > 0 || first.bottom > 0)) {
          const h = first.height || parseFloat(win.getComputedStyle(active).lineHeight) || 20;
          return { top: first.top, bottom: first.height > 0 ? first.bottom : first.top + h };
        }
        const node = range.startContainer.nodeType === 1 ? range.startContainer as Element : range.startContainer.parentElement;
        if (node && active.contains(node)) {
          const r = node.getBoundingClientRect();
          if (r.height > 0) return { top: r.top, bottom: r.bottom };
        }
      }
    }
  }
  const r = active.getBoundingClientRect();
  if (active.tagName === "TEXTAREA") {
    const ta = active as HTMLTextAreaElement;
    const cs = win.getComputedStyle(ta);
    const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.4;
    if (r.height > lh * 3 && typeof ta.selectionStart === "number") {
      const pt = parseFloat(cs.paddingTop) || 0;
      const lines = ta.value.slice(0, ta.selectionStart).split("\n").length - 1;
      const lineTop = r.top + pt + lines * lh - ta.scrollTop;
      const lineBottom = lineTop + lh;
      if (lineTop >= r.top && lineBottom <= r.bottom) return { top: lineTop, bottom: lineBottom };
    }
  }
  return { top: r.top, bottom: r.bottom };
}

export function isScrollableY(win: Win, el: HTMLElement): boolean {
  if (el.scrollHeight <= el.clientHeight + 1) return false;
  let style: CSSStyleDeclaration;
  try { style = win.getComputedStyle(el); }
  catch { style = el.style; }
  const overflow = style?.overflowY || style?.overflow;
  return overflow === "auto" || overflow === "scroll" || overflow === "overlay";
}

export function scrollableAncestors(win: Win, from: Element, limit: Element): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let el: Element | null = from.parentElement; el; el = el.parentElement) {
    const html = el as HTMLElement;
    if (typeof html.scrollHeight === "number" && isScrollableY(win, html)) out.push(html);
    if (el === limit) break;
  }
  return out;
}

function primaryScrollerOf(win: Win, layer: Layer, target: Element | null): HTMLElement | null {
  if (target && layer.element.contains(target)) {
    const hit = scrollableAncestors(win, target, layer.element)[0];
    if (hit) return hit;
  }
  for (const sel of [".orbit-dialog-body:not([inert])", ".orbit-dialog-inside", ".orbit-confirm"]) {
    const el = layer.element.querySelector<HTMLElement>(sel);
    if (el && isScrollableY(win, el)) return el;
  }
  return isScrollableY(win, layer.element) ? layer.element : null;
}

function scrollElementIntoRoom(win: Win, layer: Layer, active: HTMLElement, room: Box) {
  for (const scroller of scrollableAncestors(win, active, layer.element)) {
    const sRect = scroller.getBoundingClientRect(), padTop = parseFloat(win.getComputedStyle(scroller).scrollPaddingTop) || 0;
    const visTop = Math.max(sRect.top + padTop, room.top);
    const visBottom = Math.min(sRect.bottom, room.top + room.height);
    if (visBottom <= visTop) continue;
    const box = active.getBoundingClientRect(), span = visBottom - visTop;
    const caret = box.height > 0 && box.height <= span ? { top: box.top, bottom: box.bottom } : caretRectOf(win, active);
    const pad = Math.min(12, Math.max(0, (span - (caret.bottom - caret.top)) / 2));
    if (caret.bottom > visBottom - pad) {
      scroller.scrollTop += caret.bottom - (visBottom - pad);
    } else if (caret.top < visTop + pad) {
      scroller.scrollTop -= (visTop + pad) - caret.top;
    }
  }
}

const visible = (element: Element) => element.isConnected && element.getClientRects().length > 0 && element.ownerDocument.defaultView?.getComputedStyle(element).visibility === "visible";
const crosses = (a: Box, b: { readonly left: number; readonly top: number; readonly width: number; readonly height: number }) =>
  a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top;
const canFocus = (element: Element) => visible(element) && !element.closest("[inert]") && !(element as HTMLButtonElement).disabled;
const safeFocus = (element: Element) => canFocus(element) && !element.matches(DANGER);
export const tabbable = (within: Element) => [...within.querySelectorAll<HTMLElement>(TABBABLE)].filter(element =>
  (element.tabIndex >= 0 || !element.hasAttribute("tabindex") && element.isContentEditable && !element.parentElement?.isContentEditable) && canFocus(element));

/** All layers of one window, of every view and module: one order, one Escape, one press outside. */
class Stack {
  readonly layers: Layer[] = [];
  readonly claims: ((event: KeyboardEvent) => boolean)[] = [];
  readonly watchers = new Set<() => void>();
  readonly host: Host;
  readonly win: Win;
  readonly #life: Life;
  #keys: { alone: boolean; end: End } | null = null;
  #back: End | null = null;
  #lift: HTMLElement | null = null;
  #held = 0;
  #room: Box;
  #saved = new WeakMap<Layer, { readonly scroller: HTMLElement; readonly before: number; readonly baseHeight: number; userScrolled: boolean }>();
  #restores: Array<{ readonly layer: Layer; readonly scroller: HTMLElement; readonly before: number }> = [];
  #sightWait: End | null = null;

  constructor(host: Host, win: Win) {
    this.host = host;
    this.win = win;
    this.#room = roomOf(win, true);
    this.#life = new Life({ win: signal(win), clock: host.clock, report: error => host.report(error) });
    this.#life.on(win, "pointerdown", event => this.#press(event), { capture: true });
    this.#life.on(win, "scroll", event => this.#lay(event.target), { capture: true, passive: true });
    for (const type of ["wheel", "touchmove"] as const) {
      this.#life.on(win, type, event => this.#markUserScroll(event.target as Element | null), { capture: true, passive: true });
    }
    this.#life.on(win, "pagehide", () => { for (const layer of [...this.layers].reverse()) layer.close("window"); });
    this.#life.on(win, "blur", () => { if (win.document.activeElement?.tagName === "IFRAME") this.#outside(win.document.activeElement); });
    this.#life.on(win.document, "focusin", event => this.#onFocusIn(event.target as Element));
    watchRoom(win, this.#life, () => this.#onRoom(), true);
    watchRoom(win, this.#life, () => this.#onRoom());
  }

  /** Keeps the stack alive across atomic replacements so closing the last layer does not tear down listeners before its replacement joins. */
  hold<T>(run: () => T): T {
    this.#held += 1;
    try { return run(); } finally { this.#held -= 1; this.settle(); }
  }

  /** Listens only while there is something to listen for. */
  settle() {
    if (this.#held > 0) return;
    const needsLift = this.win.document.body.classList.contains("is-sidebar-web-view")
      && this.layers.some(layer => layer.kind === "dialog");
    if (needsLift && !this.#lift) {
      const lift = this.win.document.createElement("div");
      lift.className = "modal-container";
      lift.setAttribute("aria-hidden", "true");
      lift.inert = true;
      lift.style.display = "none";
      lift.style.pointerEvents = "none";
      this.win.document.body.append(lift);
      this.#lift = lift;
    } else if (!needsLift && this.#lift) {
      this.#lift.remove();
      this.#lift = null;
    }
    const takesBack = this.#top("hint", "message");
    if (takesBack && !this.#back) {
      this.#back = this.host.back(this.win, () => {
        const top = this.#top("hint", "message");
        if (top?.step) top.step();
        else top?.close("back");
      });
    } else if (!takesBack && this.#back) {
      this.#back();
      this.#back = null;
    }
    if (!this.layers.length && !this.claims.length && !this.watchers.size) {
      this.#keys?.end();
      this.#keys = null;
      this.#life.end();
      stacks.get(this.host)?.delete(this.win);
      return;
    }
    const alone = this.layers.some(layer => layer.kind === "dialog");
    if (this.#keys?.alone === alone) return;
    this.#keys?.end();
    this.#keys = { alone, end: this.host.keys(this.win, alone, event => this.#take(event)) };
  }

  #top(...without: Kind[]) {
    return [...this.layers].reverse().find(layer => !without.includes(layer.kind));
  }

  #take(event: KeyboardEvent): boolean {
    if (composing(event) || event.defaultPrevented) return false;
    for (const claim of [...this.claims].reverse()) if (claim(event)) return true;
    if (event.key === "Escape") {
      const { activeElement: at, body } = this.win.document;
      const hint = this.#top("message", "dialog", "popover", "menu");
      if (hint && !this.layers.some(layer => layer.kind === "dialog") && (!at || at === body || hint.holds(at))) {
        hint.close("escape");
        return true;
      }
      const top = this.#top("message", "hint");
      if (!top) return false;
      const under = top.stays && (!at || !top.element.contains(at))
        ? [...this.layers].reverse().find(layer => layer !== top && layer.kind !== "message" && layer.kind !== "hint" && !layer.stays)
        : undefined;
      if (under) {
        under.close("escape");
        return true;
      }
      if (top.stays && at && at !== body && !top.element.contains(at)) return false;
      top.close("escape");
      return true;
    }
    const dialog = this.#top("message", "hint");
    return event.key === "Tab" && dialog?.kind === "dialog" && this.#cycle(dialog, event.shiftKey);
  }

  /** The layer in which something stands, the one from which that was opened, and so on down to the page. */
  holding(from: Element | null): readonly Layer[] {
    const all: Layer[] = [];
    let at = from;
    for (const layer of [...this.layers].reverse()) if (at && layer.holds(at)) { all.push(layer); at = layer.anchor ?? at; }
    return all;
  }

  /** A dialog and the one that belongs to it, the first one first. */
  both(layer: Layer): readonly Layer[] {
    return layer.partner ? [layer.first ? layer : layer.partner, layer.first ? layer.partner : layer] : [layer];
  }

  /** The one that was used last is the one that Escape and a press outside close. */
  use(layer: Layer) {
    const { layers } = this, { partner } = layer, at = layers.indexOf(layer), other = partner ? layers.indexOf(partner) : -1;
    if (at >= 0 && other > at) [layers[at], layers[other]] = [layers[other]!, layers[at]!];
  }

  /** Brings the field in a layer back into view, such as after the room around it has changed. */
  keepSight() { this.#scheduleSight(); }

  #cycle(dialog: Layer, back: boolean): boolean {
    const within = dialog.element, layers = this.both(dialog), stops = layers.flatMap(({ element }) => tabbable(element)), active = this.win.document.activeElement as HTMLElement | null;
    if (!stops.length) { within.focus(); return true; }
    const at = active ? stops.indexOf(active) : -1;
    if (at >= 0) {
      if (at !== (back ? 0 : stops.length - 1)) return false;
      stops.at(back ? -1 : 0)!.focus();
      return true;
    }
    const holder = active && layers.find(({ element }) => element.contains(active));
    if (holder && active !== holder.element) {
      const own = tabbable(holder.element), mask = back ? 2 : 4;
      if (own.some(stop => (active.compareDocumentPosition(stop) & mask) !== 0)) return false;
      const next = layers[layers.indexOf(holder) + (back ? -1 : 1)];
      (next && tabbable(next.element).at(back ? -1 : 0) || stops.at(back ? -1 : 0))!.focus();
      return true;
    }
    stops.at(back ? -1 : 0)!.focus();
    return true;
  }

  #onFocusIn(target: Element) {
    this.#keepFocus(target);
    const holder = [...this.layers].reverse().find(layer => coversChrome(layer.kind) && layer.element.contains(target));
    if (!holder || !target.matches?.(FIELD)) return;
    if (!keyboardRaised(this.win) && !this.win.document.querySelector(".mobile-toolbar")) return;
    const room = roomOf(this.win, sheetLayer(holder));
    if (!this.#saved.has(holder)) {
      const scroller = primaryScrollerOf(this.win, holder, target);
      if (scroller) {
        const baseHeight = Math.max(this.#room.height, this.win.innerHeight - room.top);
        this.#saved.set(holder, { scroller, before: scroller.scrollTop, baseHeight, userScrolled: false });
      }
    }
    this.#scheduleSight();
  }

  #markUserScroll(target: Element | null) {
    if (!target) return;
    for (const layer of this.layers) {
      const entry = this.#saved.get(layer);
      if (entry && layer.element.contains(target)) entry.userScrolled = true;
    }
  }

  #onRoom() {
    const prev = this.#room, next = roomOf(this.win, true);
    this.#room = next;
    for (const layer of this.layers) applyRoomVars(layer.element, this.win, sheetLayer(layer) ? next : roomOf(this.win));
    this.#lay(null);
    const active = this.win.document.activeElement as HTMLElement | null;
    const kb = keyboardPx(this.win);
    let needsSight = false;
    for (const layer of this.layers) {
      if (!coversChrome(layer.kind)) continue;
      const saved = this.#saved.get(layer);
      if (next.height < prev.height) {
        if (!saved) {
          const scroller = primaryScrollerOf(this.win, layer, active);
          if (scroller) this.#saved.set(layer, { scroller, before: scroller.scrollTop, baseHeight: prev.height, userScrolled: false });
        }
        needsSight = true;
      } else if (next.height > prev.height && saved) {
        if (kb === 0 && next.height >= saved.baseHeight - 2) {
          this.#saved.delete(layer);
          if (!saved.userScrolled) {
            this.#restores.push({ layer, scroller: saved.scroller, before: saved.before });
            needsSight = true;
          }
        } else {
          needsSight = true;
        }
      }
    }
    if (needsSight) this.#scheduleSight();
  }

  #scheduleSight() {
    this.#sightWait ??= this.#life.frame(() => {
      this.#sightWait = null;
      const restores = this.#restores.splice(0);
      for (const { layer, scroller, before } of restores) {
        if (!layer.open) continue;
        if (scroller.isConnected) scroller.scrollTop = before;
        const current = primaryScrollerOf(this.win, layer, this.win.document.activeElement);
        if (current && current !== scroller) current.scrollTop = before;
      }
      const active = this.win.document.activeElement as HTMLElement | null;
      if (!active || active === this.win.document.body) return;
      for (const layer of [...this.layers].reverse()) {
        if (!coversChrome(layer.kind) || !layer.element.contains(active)) continue;
        if (this.#saved.has(layer)) scrollElementIntoRoom(this.win, layer, active, roomOf(this.win, sheetLayer(layer)));
        break;
      }
    });
  }

  forgetScroll(layer: Layer) {
    this.#saved.delete(layer);
  }

  notify() {
    for (const hear of [...this.watchers]) hear();
  }

  #keepFocus(target: Element) {
    const dialog = this.#top("popover", "menu", "hint", "message");
    if (!dialog || target === this.win.document.body || this.host.above(target, dialog.element)) return;
    if (dialog.partner?.element.contains(target) || this.layers.slice(this.layers.indexOf(dialog)).some(layer => layer.element.contains(target))) return;
    dialog.focus();
  }

  #press(event: PointerEvent) {
    if (event.button === 3) return;
    const target = event.target as Element, top = this.#top();
    if (top && !this.host.above(target, top.element)) this.#outside(target, event);
  }

  #outside(target: Element, event?: PointerEvent) {
    for (const layer of [...this.layers].reverse()) {
      if (layer.holds(target) || layer.kind === "dialog") return;
      if (layer.kind === "message") continue;
      layer.close("outside", event);
      if (layer.open) return;
    }
  }

  #lay(moved: EventTarget | null) {
    for (const layer of this.layers) if (!moved || (moved as Node).contains?.(layer.anchor)) layer.lay();
  }
}

const stacks = new WeakMap<Host, Map<Win, Stack>>();

function stackOf(host: Host, win: Win) {
  let all = stacks.get(host);
  if (!all) stacks.set(host, all = new Map());
  let stack = all.get(win);
  if (!stack) all.set(win, stack = new Stack(host, win));
  return stack;
}

export class Layer implements Steps {
  step: Steps["step"] = null;
  get hands() { return this.#stack.host.hands; }
  readonly kind: Kind;
  /** Whether it was there before its partner. */
  readonly first: boolean;
  /** Whether a keyboard gesture opened this layer. */
  readonly byKey: boolean;
  readonly #partner = signal<Layer | null>(null);
  /** For a menu: what the button or the line that opened it does now. */
  readonly offer = signal<unknown>(null);
  readonly element: HTMLElement;
  readonly anchor: Element | null;
  readonly life: Life;
  #stack: Stack;
  readonly #options: LayerOptions;
  readonly beforeClose = new Set<NonNullable<LayerOptions["holds"]>>();
  #before: (HTMLElement | null)[] = [];
  #release: End = () => {};
  /** How far the spot lies within the anchor. */
  readonly #spot: Spot | null;
  readonly #width = signal(Infinity);
  #waits: End | null = null;
  #moved: { rearm(): void; readonly end: End } | null = null;
  #remove: End | null = null;
  /** What had the focus last in here. */
  #had: HTMLElement | null = null;

  constructor(stack: Stack, ground: Ground, owner: Life, options: LayerOptions) {
    const { win } = stack, view = win.document;
    this.kind = options.kind;
    this.anchor = options.anchor ?? null;
    this.#stack = stack;
    this.#options = {
      ...options, holds: (...args) => options.holds?.(...args) || [...this.beforeClose].some(check => check(...args)),
    };
    this.first = !options.partner;
    this.byKey = watchInput(stack.host, win).byKey;
    const box = options.spot && options.anchor?.getBoundingClientRect();
    this.#spot = box ? { x: options.spot!.x - box.left, y: options.spot!.y - box.top } : null;
    this.life = new Life(ground);
    this.element = view.createElement("div");
    this.element.className = "orbit orbit-layer";
    this.element.dataset.kind = this.kind;
    if (coversChrome(this.kind)) this.element.dataset.coversNativeChrome = "true";
    this.element.setAttribute("role", ROLES[this.kind]);
    if (this.kind === "dialog") this.element.setAttribute("aria-modal", "true");
    if (this.kind !== "hint" && this.kind !== "message") this.element.tabIndex = -1;
    this.life.on(this.element, "focusin", event => { this.#had = event.target as HTMLElement; });
    stack.hold(() => {
      const holders = stack.holding(options.anchor ?? (this.kind === "dialog" ? view.activeElement : null));
      this.#before = [view.activeElement as HTMLElement | null, options.anchor as HTMLElement ?? null, ...holders.map(layer => layer.anchor as HTMLElement | null)];
      this.#replace(holders);
      if (owner.ended) { this.life.end(); return; }
      if (this.kind === "dialog") {
        stack.host.clearDrawers?.(win);
        if (owner.ended) { this.life.end(); return; }
      }
      applyRoomVars(this.element, win, roomOf(win, this.kind === "dialog"));
      stack.layers.push(this);
      (this.anchor?.closest(".modal.mod-settings") ?? view.body).append(this.element);
      stack.notify();
      if (options.partner?.open) { this.#pair(options.partner); options.partner.#pair(this); }
      this.#release = owner.own(() => this.#endOwner());
      this.life.effect(() => {
        const next = ground.win.value;
        if (next === this.#stack.win || !this.open) return;
        this.#adopt(next);
      });
      const Content = () => options.draw(this);
      render(createElement(Standing.Provider, { value: ground }, createElement(Guard, null, createElement(Content, null))), this.element);
      this.life.effect(() => {
        this.element.lang = stack.host.language.value === "zh" ? "zh-CN" : "en";
        const content = this.element.querySelector("[data-slip-body]") ?? this.element;
        const stance = standsAs({
          kind: this.kind, form: this.hands.value.form, beside: Boolean(options.beside), width: this.#width.value,
          works: this.kind === "menu" || !!content.querySelector(TABBABLE),
        });
        this.element.dataset.stands = stance;
        applyRoomVars(this.element, this.#stack.win, roomOf(this.#stack.win, sheetLayer(this)));
        this.lay();
        if (stance === "sheet") return pullDown(this.life, this.element, () => this.close("closed"));
      });
    });
    if (!this.open || !this.anchor) return;
    const sizes = this.life.sizes(() => this.lay());
    sizes.add(this.element);
    sizes.add(this.anchor);
    let untilBlur: End | undefined;
    this.life.seen(this.anchor, seen => {
      untilBlur?.();
      if (seen) return;
      const active = this.element.ownerDocument.activeElement;
      if (!active?.matches(FIELD) || !this.element.contains(active) || !this.anchor || !visible(this.anchor) || !keyboardRaised(this.#stack.win)) return this.close("anchor");
      untilBlur = this.life.on(this.element, "focusout", event => {
        if (!this.element.contains(event.relatedTarget as Node | null)) this.close("anchor");
      });
    });
    this.#moved = this.life.moved(this.anchor, () => this.lay());
    this.#lay();
    if ((this.kind === "popover" || this.kind === "menu") && !options.beside && !options.quiet) this.focus();
  }

  /** The dialog beside it, as long as both are open. */
  get partner() { return this.#partner.peek(); }
  /** For the drawing: follows whether there is one. */
  get paired() { return this.#partner.value !== null; }

  /** Somebody works in it now, not in its partner. */
  use() { this.#stack.use(this); }

  /** Brings the field that is written in back into view, after what stands around it has changed size. */
  keepSight() { this.#stack.keepSight(); }

  /** A press outside of it and of its partner closes the one that was used last. */
  outside() {
    const { layers } = this.#stack, { partner } = this;
    (partner && layers.indexOf(partner) > layers.indexOf(this) ? partner : this).close("outside");
  }

  #pair(partner: Layer | null) {
    this.#partner.value = partner;
    if (this.kind === "dialog") this.element.setAttribute("aria-modal", String(!partner));
    this.element.style.pointerEvents = partner && !this.first ? "none" : "";
  }

  get open() { return this.#stack.layers.includes(this); }
  get stays() { return this.#options.stays === true; }

  holds(target: Node): boolean {
    return this.element.contains(target) || Boolean(this.anchor?.contains(target));
  }

  /** Puts the focus into the layer: back to where it was, else where the drawing asks for it, else on the first stop, else on the layer. */
  focus() {
    const { element } = this;
    if (element.contains(element.ownerDocument.activeElement)) return;
    const had = this.#had && element.contains(this.#had) && canFocus(this.#had) ? this.#had : null;
    const pick = this.kind === "dialog" ? safeFocus : canFocus;
    (had ?? [...element.querySelectorAll<HTMLElement>("[data-first]")].find(pick) ?? tabbable(element).find(pick) ?? element).focus({ preventScroll: true });
  }

  /** Finds its place before the next picture. */
  lay() {
    if (!this.anchor || !this.open) return;
    this.#waits ??= this.life.frame(() => { this.#waits = null; this.#lay(); });
  }

  close(reason: Reason = "done", event?: PointerEvent) {
    const stack = this.#stack, { layers } = stack;
    if (!this.open) return;
    if ((reason === "closed" || reason === "escape" || reason === "back" || reason === "outside") && this.#options.holds?.(() => { this.close(reason); }, reason, event)) return;
    for (const inner of [...layers].reverse()) if (inner !== this && inner.anchor && this.element.contains(inner.anchor)) inner.close(reason === "window" ? "window" : "owner");
    const view = this.element.ownerDocument, active = view.activeElement;
    const hadFocus = !active || active === view.body || this.element.contains(active);
    stack.forgetScroll(this);
    layers.splice(layers.indexOf(this), 1);
    stack.notify();
    const { partner } = this;
    if (partner) partner.#pair(null);
    this.#leave(reason === "owner" || reason === "window");
    if (hadFocus && this.kind !== "hint" && this.kind !== "message" && reason !== "window" && reason !== "replaced") this.#focusBack();
    stack.settle();
    try { this.#options.onClose?.(reason); } catch (error) { stack.host.report(error); }
  }

  #endOwner() {
    if (this.open) this.close("owner");
    else this.#remove?.();
  }

  /** Moves this open layer into the new window after its tree is adopted. */
  #adopt(next: Win) {
    if (this.anchor && (!this.anchor.isConnected || this.anchor.ownerDocument.defaultView !== next)) {
      this.close("anchor");
      return;
    }
    const prev = this.#stack, active = prev.win.document.activeElement as HTMLElement | null;
    const hadFocus = active !== null && this.element.contains(active);
    const at = prev.layers.indexOf(this);
    if (at >= 0) prev.layers.splice(at, 1);
    prev.notify();
    prev.settle();
    (this.anchor?.closest(".modal.mod-settings") ?? next.document.body).append(this.element);
    prev.forgetScroll(this);
    applyRoomVars(this.element, next, roomOf(next, sheetLayer(this)));
    const target = stackOf(prev.host, next);
    this.#stack = target;
    target.layers.push(this);
    target.notify();
    target.settle();
    if (hadFocus) {
      if (active && canFocus(active)) active.focus({ preventScroll: true });
      else this.focus();
    }
    if (this.anchor) this.#lay();
  }

  #replace(holders: readonly Layer[]) {
    if (this.kind === "message") return;
    for (const other of [...this.#stack.layers].reverse()) {
      if (other === this || holders.includes(other) || other.kind === "dialog" || other.kind === "message" || other.stays && !this.stays) continue;
      if (this.kind !== "hint" || other.kind === "hint") other.close("replaced");
    }
  }

  #lay() {
    const { anchor, element } = this;
    if (!anchor || !this.open) return;
    if (!visible(anchor)) return this.close("anchor");
    const room = roomOf(this.#stack.win, sheetLayer(this));
    this.#width.value = room.width;
    const maxH = Math.max(0, room.height - 2 * EDGE_PX);
    if (element.dataset.stands === "sheet") {
      const box = sheetIn(room, room.height, false);
      delete element.dataset.side;
      Object.assign(element.style, {
        left: px(box.left), top: "auto", bottom: px(this.#stack.win.innerHeight - room.top - room.height),
        width: px(box.width), maxWidth: px(box.width), maxBlockSize: px(box.height),
      });
      this.#moved?.rearm();
      return;
    }
    Object.assign(element.style, { bottom: "", width: "", maxWidth: "" });
    const { beside, side = "below", align = "start" } = this.#options;
    if (beside) applyRoomVars(element, this.#stack.win, room);
    const border = element.offsetHeight - element.clientHeight;
    const size = { width: element.offsetWidth, height: element.scrollHeight + border };
    const box = anchor.getBoundingClientRect();
    let target: Box = box;
    if (this.#spot) target = { left: box.left + this.#spot.x, top: box.top + this.#spot.y, width: 0, height: 0 };
    else if (beside && anchor.matches(FIELD)) {
      const caret = caretRectOf(this.#stack.win, anchor as HTMLElement);
      target = { left: box.left, width: box.width, top: caret.top, height: caret.bottom - caret.top };
    }
    const guide = this.#options.stays === true && !beside ? anchor.closest<HTMLElement>(".orbit-dialog") : null;
    let at: Placed | null = null, foot = false;
    if (guide) {
      const avoid = [box, ...tabbable(guide).map(one => one.getBoundingClientRect())].filter(rect => rect.width > 0 && rect.height > 0);
      const sides: readonly Side[] = [side, ...(["below", "after", "before"] as const).filter(one => one !== side)];
      for (const next of sides) {
        const fit = place({ anchor: target, size, room, side: next, align, gap: GAP_PX, edge: EDGE_PX });
        if (fit.width < size.width || fit.height < size.height || avoid.some(rect => crosses(fit, rect))) continue;
        at = fit;
        break;
      }
      if (!at) {
        const width = Math.min(size.width, room.width - 2 * EDGE_PX), height = Math.min(size.height, room.height - 2 * EDGE_PX);
        at = { left: room.left + (room.width - width) / 2, top: room.top + room.height - EDGE_PX - height, width, height, side: "below" };
        foot = true;
      }
    } else at = place({ anchor: target, size, room, side, align, gap: GAP_PX, edge: EDGE_PX });
    if (beside && at.height < size.height) {
      const style = this.#stack.win.getComputedStyle(element);
      const start = parseFloat(style.paddingTop) + element.clientTop;
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      applyRoomVars(element, this.#stack.win, { ...room, top: at.top + start, height: Math.max(0, at.height - border - padding) });
    }
    element.dataset.side = foot ? "foot" : at.side;
    Object.assign(element.style, {
      left: px(at.left), top: px(at.top),
      maxWidth: at.width < size.width ? px(at.width) : "",
      maxBlockSize: px(at.height < size.height ? at.height : maxH),
    });
    this.#moved?.rearm();
  }

  /** The state is closed at once; the picture may fade, but not when its owner or its window is gone. */
  #leave(now: boolean) {
    const { element, life } = this;
    let left = false;
    life.end();
    this.#waits = null;
    this.#moved = null;
    element.inert = true;
    element.dataset.leaving = "";
    if (coversChrome(this.kind)) delete element.dataset.coversNativeChrome;
    const fading = now ? [] : element.getAnimations({ subtree: true }).filter(animation => !("transitionProperty" in animation) && animation.effect?.getComputedTiming().iterations !== Infinity);
    if (!fading.length) {
      render(null, element);
      element.remove();
      this.#release();
      return;
    }
    if (coversChrome(this.kind)) element.classList.add("is-closing");
    const win = this.#stack.win, { clock, report } = this.#stack.host;
    const fade = new Life({ win: signal(win), clock, report: error => report(error) });
    const remove = () => {
      if (left) return;
      left = true;
      this.#remove = null;
      fade.end();
      render(null, element);
      element.remove();
      this.#release();
    };
    this.#remove = remove;
    fade.on(win, "pagehide", remove);
    fade.after(LEAVE_MS, remove);
    void Promise.allSettled(fading.map(animation => animation.finished)).then(remove);
  }

  #focusBack() {
    const doc = this.#stack.win.document;
    for (const target of [...this.#before.slice(0, 1), this.#options.back?.() ?? null, ...this.#before.slice(1)]) {
      if (!target || target.ownerDocument !== doc || target === doc.body || !canFocus(target)) continue;
      target.focus({ preventScroll: true });
      if (doc.activeElement === target) return;
    }
  }
}

function firstIn(scopes: readonly (Element | null | undefined)[], pick: (scope: Element) => HTMLElement | null | undefined): HTMLElement | null {
  for (const scope of scopes) {
    if (!scope) continue;
    const found = pick(scope);
    if (found) return found;
  }
  return null;
}

/** Places initial dialog focus by one rule: named first target, else explicit fallback target, else first field, else filled main button, else first non-destructive tabbable control; never a destructive act. */
export function focusDialog(layer: Layer, scopes: readonly (Element | null | undefined)[], options?: { readonly target?: HTMLElement | null | undefined; readonly skipOnTouch?: boolean | undefined }): void {
  const win = layer.element.ownerDocument.defaultView as Win | null;
  const touch = layer.hands.peek().keyboard === "screen";
  const chosen = firstIn(scopes, scope => [...scope.querySelectorAll<HTMLElement>("[data-first]")].find(safeFocus))
    ?? (options?.target && safeFocus(options.target) ? options.target : null)
    ?? firstIn(scopes, scope => [...scope.querySelectorAll<HTMLElement>(FIELD)].find(safeFocus))
      ?? firstIn(scopes, scope => [...scope.querySelectorAll<HTMLElement>(FILLED)].find(safeFocus))
      ?? firstIn(scopes, scope => tabbable(scope).find(safeFocus));
  const target = (touch && options?.skipOnTouch) || !chosen ? layer.element : chosen;
  if (target !== layer.element && !target.matches(FIELD)) {
    const filled = target.matches(FILLED);
    if (!filled || layer.byKey) {
      target.dataset.showFocus = "";
      const stopBlur = layer.life.on(target, "blur", () => { delete target.dataset.showFocus; stopBlur(); });
    } else if (win) {
      target.dataset.quietFocus = "";
      const clear = () => { delete target.dataset.quietFocus; delete target.dataset.showFocus; stopKey(); stopBlur(); };
      const stopKey = layer.life.on(win, "keydown", () => { delete target.dataset.quietFocus; target.dataset.showFocus = ""; stopKey(); }, { capture: true, passive: true });
      const stopBlur = layer.life.on(target, "blur", clear);
    }
  }
  target.focus({ preventScroll: true });
}

export function holdClose(ground: Ground, life: Life, element: HTMLElement, check: NonNullable<LayerOptions["holds"]>) {
  const layer = stackOf(ground.host, ground.win.peek()).layers.find(one => one.element === element);
  if (!layer) return;
  layer.beforeClose.add(check);
  life.own(() => { layer.beforeClose.delete(check); });
}

/** Opens a layer in the window in which `ground` stands now. It closes at the latest with its owner. */
export function openLayer(ground: Ground, owner: Life, options: LayerOptions): Layer | null {
  if (owner.ended) return null;
  return new Layer(stackOf(ground.host, ground.win.peek()), ground, owner, options);
}

/** Whether a dialog, ours or the program's, lies over the views of this window: what happens below it is not seen, and the keyboard does not get there. */
export const isCovered = ({ host, win }: Ground) => Boolean(host.front(win.peek()).dialog || stacks.get(host)?.get(win.peek())?.layers.some(layer => layer.kind === "dialog"));

/** What of ours stands in front of the views of this window and can be pressed. */
export const inFront = (ground: Ground): readonly Element[] => stacks.get(ground.host)?.get(ground.win.peek())?.layers.filter(({ kind }) => kind !== "hint" && kind !== "message").map(({ element }) => element) ?? [];

/** Closes the dialogs open in this window, newest first, as a person closes them by hand: what was typed is kept and a question comes first. */
export function closeDialogs(ground: Ground, reason: Reason = "closed"): void {
  const stack = stacks.get(ground.host)?.get(ground.win.peek());
  if (!stack) return;
  for (const layer of [...stack.layers].reverse()) if (layer.kind === "dialog" && layer.open) layer.close(reason);
}

/** Tells whoever watches what stands in front of the views in this window that something of ours came, went or changed beside the layers, such as an open card beside a note. */
export function frontsChanged(ground: Ground): void {
  stacks.get(ground.host)?.get(ground.win.peek())?.notify();
}

/** Calls `onChange` whenever a layer joins or leaves this window. */
export function watchLayers(ground: Ground, owner: Life, onChange: () => void): End {
  if (owner.ended) return () => {};
  return owner.effect(() => {
    const stack = stackOf(ground.host, ground.win.value);
    stack.watchers.add(onChange);
    return () => {
      stack.watchers.delete(onChange);
      stack.settle();
    };
  });
}

/** Asks for keys before every layer, for as long as a gesture or an open list needs them. */
export function claimKeys(ground: Ground, owner: Life, take: (event: KeyboardEvent) => boolean): End {
  if (owner.ended) return () => {};
  return owner.effect(() => {
    const stack = stackOf(ground.host, ground.win.value);
    stack.claims.push(take);
    stack.settle();
    return () => {
      const at = stack.claims.indexOf(take);
      if (at >= 0) stack.claims.splice(at, 1);
      stack.settle();
    };
  });
}
