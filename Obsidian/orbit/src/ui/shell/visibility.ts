export type WatchableElement = {
  readonly ownerDocument?: (EventTarget & {
    readonly hidden?: boolean;
    readonly defaultView?: { readonly ResizeObserver?: typeof ResizeObserver } | null;
  }) | null;
  isShown?(): boolean;
  onWindowMigrated?(run: () => void): (() => void) | void;
};

export type WatchableWorkspace = {
  on?(name: string, run: () => void): unknown;
  offref?(ref: unknown): void;
};

const VISIBILITY_EVENTS = ["layout-change", "active-leaf-change", "resize"] as const;
const shownNow = (el: WatchableElement) =>
  el.ownerDocument?.hidden !== true && (typeof el.isShown !== "function" || el.isShown() !== false);

export function whenTabVisible(
  el: WatchableElement,
  workspace: WatchableWorkspace | undefined,
  run: () => void,
): () => void {
  if (shownNow(el)) {
    run();
    return () => {};
  }
  let done = false;
  let unbindWindow: (() => void) | null = null;
  const detach: (() => void)[] = [];
  const stop = () => {
    if (done) return;
    done = true;
    unbindWindow?.();
    unbindWindow = null;
    for (const off of detach.splice(0)) off();
  };
  const check = () => {
    if (done || !shownNow(el)) return;
    stop();
    run();
  };
  const bindWindow = () => {
    unbindWindow?.();
    const parts: (() => void)[] = [];
    const doc = el.ownerDocument;
    if (doc && typeof doc.addEventListener === "function") {
      doc.addEventListener("visibilitychange", check);
      parts.push(() => doc.removeEventListener("visibilitychange", check));
    }
    const RO = doc?.defaultView?.ResizeObserver;
    if (typeof RO === "function") {
      const watch = new RO(check);
      watch.observe(el as Element);
      parts.push(() => watch.disconnect());
    }
    unbindWindow = () => { for (const off of parts.splice(0)) off(); };
  };
  if (typeof workspace?.on === "function") {
    for (const name of VISIBILITY_EVENTS) {
      const ref = workspace.on(name, check);
      detach.push(() => workspace.offref?.(ref));
    }
  }
  if (typeof el.onWindowMigrated === "function") {
    const release = el.onWindowMigrated(() => {
      if (done) return;
      bindWindow();
      check();
    });
    if (typeof release === "function") detach.push(release);
  }
  bindWindow();
  return stop;
}
