import { signal } from "@preact/signals";
import type { Clock } from "../draft.ts";
import { Life, type Win } from "../life.ts";

export type WatchableElement = {
  readonly ownerDocument?: (EventTarget & { readonly hidden?: boolean; readonly defaultView?: unknown }) | null;
  isShown?(): boolean;
  onWindowMigrated?(run: () => void): (() => void) | void;
};

export type WatchableWorkspace = {
  on?(name: string, run: () => void): unknown;
  offref?(ref: unknown): void;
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

const VISIBILITY_EVENTS = ["layout-change", "active-leaf-change", "resize"] as const;
const shownNow = (el: WatchableElement) =>
  el.ownerDocument?.hidden !== true && (typeof el.isShown !== "function" || el.isShown() !== false);

export const anyLeafShown = (workspace: LeafWorkspace, types: readonly string[]): boolean =>
  types.some(type => workspace.getLeavesOfType(type).some(leaf => !!leaf.view?.containerEl && shownNow(leaf.view.containerEl)));

export function whenTabVisible(
  around: VisibilityAround,
  el: WatchableElement,
  workspace: WatchableWorkspace | undefined,
  run: () => void,
): () => void {
  if (shownNow(el)) {
    run();
    return () => {};
  }
  const win = signal((el.ownerDocument?.defaultView ?? {}) as Win);
  const life = new Life({ win, clock: around.clock, report: error => around.report(error) });
  let docLife: Life | null = null;
  let done = false;
  const stop = () => {
    if (done) return;
    done = true;
    docLife = null;
    life.end();
  };
  const check = () => {
    if (done || !shownNow(el)) return;
    stop();
    run();
  };
  const bindWindow = () => {
    docLife?.end();
    docLife = life.child();
    const doc = el.ownerDocument;
    if (doc) docLife.on(doc, "visibilitychange", check);
    win.value = (doc?.defaultView ?? {}) as Win;
  };
  if (typeof workspace?.on === "function") {
    for (const name of VISIBILITY_EVENTS) {
      const ref = workspace.on(name, check);
      life.own(() => workspace.offref?.(ref));
    }
  }
  if (typeof el.onWindowMigrated === "function") {
    const release = el.onWindowMigrated(() => {
      if (done) return;
      bindWindow();
      check();
    });
    if (typeof release === "function") life.own(release);
  }
  life.size(el as Element, check);
  bindWindow();
  return stop;
}
