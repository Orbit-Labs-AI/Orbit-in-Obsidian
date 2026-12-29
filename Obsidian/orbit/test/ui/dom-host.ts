import { signal } from "@preact/signals";
import { createDom } from "../../../orbit-testkit/dom.mjs";
import type { Ground } from "../../src/ui/component.ts";
import type { Host } from "../../src/ui/host.ts";
import { Life, type Win } from "../../src/ui/life.ts";
import { fakeClock, fakeKeep, fakeFrame } from "./fakes.ts";

/** A window for components in a test without a browser. */
export function domHost() {
  const dom = createDom({ language: "en" });
  const win = dom.window as unknown as Win;
  const mutable = win as unknown as Record<string, unknown>;
  if (!mutable["customElements"]) {
    const registry = new Map<string, unknown>();
    mutable["customElements"] = { get: (name: string) => registry.get(name), define: (name: string, ctor: unknown) => { registry.set(name, ctor); } };
  }
  const frames = new Map<number, (t: number) => void>();
  let seq = 0;
  mutable["requestAnimationFrame"] = (fn: (t: number) => void) => { const id = ++seq; frames.set(id, fn); return id; };
  mutable["cancelAnimationFrame"] = (id: number) => { frames.delete(id); };
  if (!mutable["matchMedia"]) {
    mutable["matchMedia"] = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  }
  const flushFrames = () => {
    for (let i = 0; i < 10 && frames.size > 0; i += 1) {
      const batch = [...frames.entries()];
      frames.clear();
      for (const [, fn] of batch) fn(0);
    }
  };
  const clock = fakeClock(), keep = fakeKeep(), language = signal<"zh" | "en">("en");
  const keyHandlers = new Set<(event: KeyboardEvent) => boolean>();
  const errors: unknown[] = [];
  const around = { win: signal(win as unknown as Win), clock, report: (error: unknown) => { errors.push(error); } };
  const life = new Life(around);
  const host: Host = {
    ...fakeFrame(),
    get home() { return ground; },
    life,
    language,
    clock,
    keep,
    icon: () => null,
    keys: (_w, _alone, take) => {
      keyHandlers.add(take);
      return () => { keyHandlers.delete(take); };
    },
    front: () => ({ elements: [], presses: "", bars: [] }),
    above: () => false,
    report: error => { errors.push(error); },
  };
  const ground: Ground = { ...around, host, view: life };
  const pressKey = (key: string) => {
    const raw = { key, isComposing: false, keyCode: 0, defaultPrevented: false, shiftKey: false, preventDefault() { raw.defaultPrevented = true; } };
    const event = raw as unknown as KeyboardEvent;
    for (const take of [...keyHandlers]) if (take(event)) return true;
    return false;
  };
  const dispose = () => { life.end(); dom.dispose?.(); };
  return { dom, win, ground, host, life, clock, keep, errors, pressKey, flushFrames, dispose };
}
