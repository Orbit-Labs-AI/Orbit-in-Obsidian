import { signal } from "@preact/signals";
import { createElement, render } from "preact";
import { Standing, type Child, type Ground } from "./component.ts";
import { Guard } from "./guard.ts";
import type { Host } from "./host.ts";
import { Life, type End, type Win } from "./life.ts";
import { place, px, type Align, type Box, type Side } from "./place.ts";

export type Kind = "dialog" | "popover" | "menu" | "hint" | "message";
export type Reason = "done" | "closed" | "escape" | "outside" | "anchor" | "replaced" | "owner" | "window";

export type LayerOptions = {
  readonly kind: Kind;
  readonly draw: (layer: Layer) => Child;
  /** What it lies beside, and where the focus returns to. */
  readonly anchor?: Element;
  readonly side?: Side;
  readonly align?: Align;
  /** Where the focus goes when what had it is gone. */
  readonly back?: () => HTMLElement | null;
  readonly onClose?: (reason: Reason) => void;
  /** The focus stays where it is, as in a field with suggestions below it. */
  readonly beside?: true;
};

const GAP_PX = 4, EDGE_PX = 8, LEAVE_MS = 250;
const TABBABLE = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';
const ROLES: Record<Kind, string> = { dialog: "dialog", popover: "group", menu: "menu", hint: "tooltip", message: "status" };

/** The Escape and the Enter with which somebody picks Chinese characters belong to the input method. */
export const composing = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;

/** What can be seen of a window: on a phone the keyboard takes its part away. */
export function roomOf(win: Win): Box {
  const seen = win.visualViewport;
  return seen ? { left: seen.offsetLeft, top: seen.offsetTop, width: seen.width, height: seen.height } : { left: 0, top: 0, width: win.innerWidth, height: win.innerHeight };
}

const visible = (element: Element) => element.isConnected && element.getClientRects().length > 0 && element.ownerDocument.defaultView?.getComputedStyle(element).visibility === "visible";
const canFocus = (element: Element) => visible(element) && !element.closest("[inert]") && !(element as HTMLButtonElement).disabled;
export const tabbable = (within: Element) => [...within.querySelectorAll<HTMLElement>(TABBABLE)].filter(element => element.tabIndex >= 0 && canFocus(element));

/** All layers of one window, of every view and module: one order, one Escape, one press outside. */
class Stack {
  readonly layers: Layer[] = [];
  readonly claims: ((event: KeyboardEvent) => boolean)[] = [];
  readonly host: Host;
  readonly win: Win;
  readonly #life: Life;
  #keys: { alone: boolean; end: End } | null = null;

  constructor(host: Host, win: Win) {
    this.host = host;
    this.win = win;
    this.#life = new Life({ win: signal(win), clock: host.clock, report: error => host.report(error) });
    this.#life.on(win, "pointerdown", event => this.#press(event), { capture: true });
    this.#life.on(win, "scroll", event => this.#lay(event.target), { capture: true, passive: true });
    this.#life.on(win, "resize", () => this.#lay(null));
    this.#life.on(win, "pagehide", () => { for (const layer of [...this.layers].reverse()) layer.close("window"); });
    this.#life.on(win, "blur", () => { if (win.document.activeElement?.tagName === "IFRAME") this.#outside(win.document.activeElement); });
    this.#life.on(win.document, "focusin", event => this.#keepFocus(event.target as Element));
    if (win.visualViewport) for (const type of ["resize", "scroll"]) this.#life.on(win.visualViewport as EventTarget, type, () => this.#lay(null));
  }

  /** Listens only while there is something to listen for. */
  settle() {
    if (!this.layers.length && !this.claims.length) {
      this.#keys?.end();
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
    const top = this.#top("message");
    if (!top) return false;
    if (event.key === "Escape") { top.close("escape"); return true; }
    const dialog = this.#top("message", "hint");
    return event.key === "Tab" && dialog?.kind === "dialog" && this.#cycle(dialog.element, event.shiftKey);
  }

  #cycle(within: HTMLElement, back: boolean): boolean {
    const stops = tabbable(within), active = this.win.document.activeElement, at = stops.indexOf(active as HTMLElement);
    if (stops.length && at >= 0 && at !== (back ? 0 : stops.length - 1)) return false;
    (stops.at(back ? -1 : 0) ?? within).focus();
    return true;
  }

  #keepFocus(target: Element) {
    const dialog = this.#top("popover", "menu", "hint", "message");
    if (!dialog || target === this.win.document.body || this.host.above(target, dialog.element)) return;
    if (this.layers.slice(this.layers.indexOf(dialog)).some(layer => layer.element.contains(target))) return;
    dialog.focus();
  }

  #press(event: PointerEvent) {
    const target = event.target as Element, top = this.#top();
    if (top && !this.host.above(target, top.element)) this.#outside(target);
  }

  #outside(target: Element) {
    for (const layer of [...this.layers].reverse()) {
      if (layer.holds(target) || layer.kind === "dialog") return;
      if (layer.kind !== "message") layer.close("outside");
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

export class Layer {
  readonly kind: Kind;
  readonly element: HTMLElement;
  readonly anchor: Element | null;
  readonly life: Life;
  readonly #stack: Stack;
  readonly #options: LayerOptions;
  readonly #before: (HTMLElement | null)[];
  readonly #release: End;
  #waits: End | null = null;

  constructor(stack: Stack, ground: Ground, owner: Life, options: LayerOptions) {
    const { win } = stack, view = win.document;
    this.kind = options.kind;
    this.anchor = options.anchor ?? null;
    this.#stack = stack;
    this.#options = options;
    const holders = stack.layers.filter(layer => options.anchor && layer.holds(options.anchor));
    this.#before = [view.activeElement as HTMLElement | null, options.anchor as HTMLElement ?? null, ...holders.reverse().map(layer => layer.anchor as HTMLElement | null)];
    this.#replace(holders);
    const around: Ground = { ...ground, win: signal(win) };
    this.life = new Life(around);
    this.element = view.createElement("div");
    this.element.className = "orbit orbit-layer";
    this.element.dataset.kind = this.kind;
    this.element.setAttribute("role", ROLES[this.kind]);
    if (this.kind === "dialog") this.element.setAttribute("aria-modal", "true");
    if (this.kind !== "hint" && this.kind !== "message") this.element.tabIndex = -1;
    stack.layers.push(this);
    stack.settle();
    view.body.append(this.element);
    this.#release = owner.own(() => this.close("owner"));
    const Content = () => options.draw(this);
    render(createElement(Standing.Provider, { value: around }, createElement(Guard, null, createElement(Content, null))), this.element);
    if (!this.open || !this.anchor) return;
    const sizes = this.life.sizes(() => this.lay());
    sizes.add(this.element);
    sizes.add(this.anchor);
    this.life.seen(this.anchor, seen => { if (!seen) this.close("anchor"); });
    this.#lay();
    if ((this.kind === "popover" || this.kind === "menu") && !options.beside) this.focus();
  }

  get open() { return this.#stack.layers.includes(this); }

  holds(target: Node): boolean {
    return this.element.contains(target) || Boolean(this.anchor?.contains(target));
  }

  /** Puts the focus into the layer: where the drawing asks for it, else on the first stop, else on the layer. */
  focus() {
    if (!this.element.contains(this.element.ownerDocument.activeElement)) (this.element.querySelector<HTMLElement>("[data-first]") ?? tabbable(this.element)[0] ?? this.element).focus({ preventScroll: true });
  }

  /** Finds its place before the next picture. */
  lay() {
    if (!this.anchor || !this.open) return;
    this.#waits ??= this.life.frame(() => { this.#waits = null; this.#lay(); });
  }

  close(reason: Reason = "done") {
    const { layers } = this.#stack;
    if (!this.open) return;
    for (const inner of [...layers].reverse()) if (inner !== this && inner.anchor && this.element.contains(inner.anchor)) inner.close(reason === "window" ? "window" : "owner");
    const view = this.element.ownerDocument, active = view.activeElement;
    const hadFocus = !active || active === view.body || this.element.contains(active);
    layers.splice(layers.indexOf(this), 1);
    this.#release();
    this.#leave(reason === "owner" || reason === "window");
    if (hadFocus && this.kind !== "hint" && this.kind !== "message" && reason !== "window" && reason !== "replaced") this.#focusBack();
    this.#stack.settle();
    try { this.#options.onClose?.(reason); } catch (error) { this.#stack.host.report(error); }
  }

  #replace(holders: readonly Layer[]) {
    if (this.kind === "message") return;
    for (const other of [...this.#stack.layers].reverse()) {
      if (holders.includes(other) || other.kind === "dialog" || other.kind === "message") continue;
      if (this.kind !== "hint" || other.kind === "hint") other.close("replaced");
    }
  }

  #lay() {
    const { anchor, element } = this;
    if (!anchor || !this.open) return;
    if (!visible(anchor)) return this.close("anchor");
    const room = roomOf(this.#stack.win), size = { width: element.offsetWidth, height: element.scrollHeight + element.offsetHeight - element.clientHeight };
    const at = place({ anchor: anchor.getBoundingClientRect(), size, room, side: this.#options.side ?? "below", align: this.#options.align ?? "start", gap: GAP_PX, edge: EDGE_PX });
    element.dataset.side = at.side;
    Object.assign(element.style, { left: px(at.left), top: px(at.top), maxHeight: px(Math.min(room.height - 2 * EDGE_PX, at.height < size.height ? at.height : Infinity)) });
  }

  /** The state is closed at once; the picture may fade, but not when its owner or its window is gone. */
  #leave(now: boolean) {
    const { element, life } = this;
    let left = false;
    const remove = () => { if (left) return; left = true; render(null, element); element.remove(); };
    life.end();
    element.inert = true;
    element.dataset.leaving = "";
    const fading = now ? [] : element.getAnimations({ subtree: true }).filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity);
    if (!fading.length) return remove();
    const clock = this.#stack.host.clock.after(LEAVE_MS, remove);
    void Promise.allSettled(fading.map(animation => animation.finished)).then(() => { clock(); remove(); });
  }

  #focusBack() {
    for (const target of [...this.#before.slice(0, 1), this.#options.back?.() ?? null, ...this.#before.slice(1)]) {
      if (!target || target === target.ownerDocument.body || !canFocus(target)) continue;
      target.focus({ preventScroll: true });
      if (target.ownerDocument.activeElement === target) return;
    }
  }
}

/** Opens a layer in the window in which `ground` stands now. It closes at the latest with its owner. */
export function openLayer(ground: Ground, owner: Life, options: LayerOptions): Layer | null {
  if (owner.ended) return null;
  return new Layer(stackOf(ground.host, ground.win.peek()), ground, owner, options);
}

/** Asks for keys before every layer, for as long as a gesture or an open list needs them. */
export function claimKeys(ground: Ground, owner: Life, take: (event: KeyboardEvent) => boolean): End {
  if (owner.ended) return () => {};
  const stack = stackOf(ground.host, ground.win.peek());
  stack.claims.push(take);
  stack.settle();
  return owner.own(() => { stack.claims.splice(stack.claims.indexOf(take), 1); stack.settle(); });
}
