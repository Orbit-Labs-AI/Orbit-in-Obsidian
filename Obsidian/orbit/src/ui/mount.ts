import { signal } from "@preact/signals";
import { Component, createElement, render } from "preact";
import { Standing, type Child, type Ground } from "./component.ts";
import { Guard } from "./guard.ts";
import type { Host } from "./host.ts";
import { watchInput } from "./layers.ts";
import { Life, type End, type Win } from "./life.ts";
import { watchSight } from "./sight.ts";
import { bindSurface, createSurface, isKernelScreen, type KernelScreen, type KernelStay, type Surface } from "./surface.ts";
import { SurfacePlace, type SurfacePlaceInfo } from "./surface-place.ts";

const TAG = "orbit-root", MOVED = "orbit-moved";

const windowOf = (node: Node): Win => {
  const win = node.ownerDocument?.defaultView;
  if (!win) throw new Error("mount() needs an element in a window");
  return win as Win;
};

/** Only a host without a disposable migration hook needs a permanently registered constructor. */
function rootElement(place: Element): HTMLElement {
  const view = place.ownerDocument, win = windowOf(place);
  if (typeof win.HTMLElement.prototype.onWindowMigrated !== "function" && !win.customElements.get(TAG)) win.customElements.define(TAG, class extends win.HTMLElement {
    adoptedCallback() {
      const now = this.ownerDocument?.defaultView;
      if (now) this.dispatchEvent(new now.Event(MOVED));
    }
  });
  return view.createElement(TAG);
}

export type Mounted = { readonly element: HTMLElement; readonly life: Life; end: End };
type SurfaceDraw<Sc extends KernelScreen, St extends KernelStay> = (surface: Surface<Sc, St>) => Child | (() => Child);

/** Runs a surface setup once inside the root Guard so setup errors stay isolated and reactive draws never re-subscribe. */
class SurfaceRoot<Sc extends KernelScreen, St extends KernelStay> extends Component<{ readonly surface: Surface<Sc, St>; readonly setup: SurfaceDraw<Sc, St> }> {
  #draw: (() => Child) | null = null;
  #ready = false;

  override render(): Child {
    if (!this.#ready) {
      const result = this.props.setup(this.props.surface);
      this.#draw = typeof result === "function" ? result : () => result;
      this.#ready = true;
    }
    return this.#draw!();
  }
}

/** Draws a tree into a place of the program, or mounts a kernel (screen, stay) surface until its screen or module ends. */
export function mount(host: Host, place: Element, draw: () => Child, places?: Ground["places"]): Mounted;
export function mount<Sc extends KernelScreen, St extends KernelStay>(screen: Sc, stay: St, draw: SurfaceDraw<Sc, St>): Mounted;
export function mount<Sc extends KernelScreen, St extends KernelStay>(host: Host, screen: Sc, stay: St, draw: SurfaceDraw<Sc, St>): Mounted;
export function mount(...args: unknown[]): Mounted {
  let host: Host, place: Element, screen: KernelScreen | null = null, stay: KernelStay | null = null;
  let plainDraw: (() => Child) | null = null, surfaceDraw: SurfaceDraw<KernelScreen, KernelStay> | null = null;
  if (isKernelScreen(args[0])) {
    screen = args[0];
    if (!screen.host) throw new Error("mount(screen, stay, draw) needs screen.host or mount(host, screen, stay, draw)");
    host = screen.host;
    place = screen.el;
    stay = args[1] as KernelStay;
    surfaceDraw = args[2] as SurfaceDraw<KernelScreen, KernelStay>;
  } else if (isKernelScreen(args[1])) {
    host = args[0] as Host;
    screen = args[1];
    place = screen.el;
    stay = args[2] as KernelStay;
    surfaceDraw = args[3] as SurfaceDraw<KernelScreen, KernelStay>;
  } else {
    host = args[0] as Host;
    place = args[1] as Element;
    plainDraw = args[2] as () => Child;
  }

  const element = rootElement(place), win = signal(windowOf(place));
  element.className = "orbit orbit-root";
  const around = { win, clock: host.clock, report: (error: unknown) => host.report(error) };
  const places = screen ? screen.places : args[3] as Ground["places"];
  const life = new Life(around), ground: Ground = { ...around, host, view: life, ...places && { places } };
  life.own(host.life.own(() => life.end()));
  if (screen && stay && !bindSurface(screen, stay, life)) {
    return { element, life, end: () => life.end() };
  }
  place.append(element);
  life.effect(() => { element.lang = host.language.value === "zh" ? "zh-CN" : "en"; });
  watchInput(host, win.peek());
  let stopSight = watchSight(host, win.peek());
  life.own(() => { stopSight(); render(null, element); element.remove(); });
  const moved = (next: Win) => {
    if (life.ended || next === win.peek()) return;
    win.value = next;
    watchInput(host, next);
    stopSight();
    stopSight = watchSight(host, next);
  };
  if (typeof element.onWindowMigrated === "function") life.own(element.onWindowMigrated(next => moved(next as Win)));
  else life.on(element, MOVED as "change", () => moved(windowOf(element)));
  const body = screen && stay && surfaceDraw
    ? createElement(SurfaceRoot, { surface: createSurface(screen, stay, ground, life), setup: surfaceDraw })
    : createElement(() => plainDraw!(), null);
  const surfaceEl = place.closest<HTMLElement>("[data-orbit-surface-feature]");
  const surfaceKind = surfaceEl?.dataset.orbitSurfaceKind;
  const surfaceFeatures = surfaceEl?.dataset.orbitSurfaceFeature?.split(",").filter(Boolean) ?? [];
  const surfaceInfo: SurfacePlaceInfo | null = (surfaceKind === "view" || surfaceKind === "dialog") && surfaceFeatures.length
    ? { kind: surfaceKind, features: surfaceFeatures }
    : null;
  const tree = surfaceInfo ? createElement(SurfacePlace.Provider, { value: surfaceInfo }, body) : body;
  render(createElement(Standing.Provider, { value: ground }, createElement(Guard, null, tree)), element);
  return { element, life, end: () => life.end() };
}
