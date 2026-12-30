import { signal } from "@preact/signals";
import type { Clock } from "../draft.ts";
import { Life, type Win } from "../life.ts";

export type WatchableElement = {
  readonly ownerDocument?: (EventTarget & { readonly hidden?: boolean; readonly defaultView?: unknown }) | null;
  isShown?(): boolean;
  onWindowMigrated?(run: () => void): (() => void) | void;
};

export type WatchableLeaf = {
  readonly view?: { readonly containerEl?: WatchableElement | null } | null;
};

export type LeafWorkspace = {
  getLeavesOfType(type: string): readonly WatchableLeaf[];
};

export type VisibilityAround = {
  readonly clock: Clock;
  report(error: unknown): void;
};

const shownNow = (el: WatchableElement) =>
  el.ownerDocument?.hidden !== true && (typeof el.isShown !== "function" || el.isShown() !== false);

export const anyLeafShown = (workspace: LeafWorkspace, types: readonly string[]): boolean =>
  types.some(type => workspace.getLeavesOfType(type).some(leaf => !!leaf.view?.containerEl && shownNow(leaf.view.containerEl)));

/** Waits until the element is on screen without reading layout in an event handler: Obsidian's shown test would lay out the whole page there. */
export function whenTabVisible(around: VisibilityAround, el: WatchableElement, run: () => void): () => void {
  if (shownNow(el)) {
    run();
    return () => {};
  }
  const win = signal((el.ownerDocument?.defaultView ?? {}) as Win);
  const life = new Life({ win, clock: around.clock, report: error => around.report(error) });
  let done = false;
  const stop = () => {
    if (done) return;
    done = true;
    life.end();
  };
  life.seen(el as Element, seen => {
    if (done || !seen) return;
    stop();
    run();
  });
  if (typeof el.onWindowMigrated === "function") {
    const release = el.onWindowMigrated(() => {
      if (!done) win.value = (el.ownerDocument?.defaultView ?? {}) as Win;
    });
    if (typeof release === "function") life.own(release);
  }
  return stop;
}
