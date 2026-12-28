import { signal } from "@preact/signals";
import { createElement, render } from "preact";
import { Standing, type Child, type Ground } from "./component.ts";
import { isSupported, tooOld } from "./floor.ts";
import { Guard } from "./guard.ts";
import type { Host } from "./host.ts";
import { Life, type End, type Win } from "./life.ts";
import { inLanguage } from "./words.ts";

const TAG = "orbit-root", MOVED = "orbit-moved";

const windowOf = (node: Node): Win => {
  const win = node.ownerDocument?.defaultView;
  if (!win) throw new Error("mount() needs an element in a window");
  return win as Win;
};

/**
 * The element that carries a tree. The browser calls adoptedCallback in the moment in which it comes into another window,
 * so nobody has to ask. A tag cannot be taken back, so the class knows nothing and a newer build goes on using it.
 */
function rootElement(place: Element): HTMLElement {
  const view = place.ownerDocument, win = windowOf(place);
  if (!win.customElements.get(TAG)) win.customElements.define(TAG, class extends win.HTMLElement {
    adoptedCallback() {
      const now = this.ownerDocument?.defaultView;
      if (now) this.dispatchEvent(new now.Event(MOVED));
    }
  });
  return view.createElement(TAG);
}

export type Mounted = { readonly element: HTMLElement; readonly life: Life; end: End };

/** Draws a tree into a place of the program and follows it into other windows until it ends. */
export function mount(host: Host, place: Element, draw: () => Child): Mounted {
  const element = rootElement(place), win = signal(windowOf(place));
  element.className = "orbit orbit-root";
  const around = { win, clock: host.clock, report: (error: unknown) => host.report(error) };
  const life = new Life(around), ground: Ground = { ...around, host };
  place.append(element);
  life.own(() => { render(null, element); element.remove(); });
  life.on(element, MOVED as "change", () => { win.value = windowOf(element); });
  if (!isSupported(win.peek())) {
    life.effect(() => { element.textContent = inLanguage(tooOld, host.language.value); });
    return { element, life, end: () => life.end() };
  }
  const Tree = () => draw();
  render(createElement(Standing.Provider, { value: ground }, createElement(Guard, null, createElement(Tree, null))), element);
  return { element, life, end: () => life.end() };
}
