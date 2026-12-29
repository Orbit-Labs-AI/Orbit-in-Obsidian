declare module "*orbit-testkit/clock.mjs" {
  export interface VirtualClock {
    now(): number;
    advance(ms: number): Promise<void>;
    until<T>(promise: Promise<T>): Promise<T>;
    setTimeout(fn: (...args: unknown[]) => void, ms?: number): number;
    clearTimeout(id: number): void;
    install(t?: unknown): () => void;
    dispose?(): void;
  }
  export function createClock(options?: { now?: string; platform?: "darwin" | "win32" | "linux" }): VirtualClock;
}

declare module "*orbit-testkit/dom.mjs" {
  export interface VirtualDom {
    readonly window: Window & typeof globalThis & {
      activeWindow?: { electronWindow?: unknown };
      Event: typeof Event;
      MouseEvent: typeof MouseEvent;
      IntersectionObserver?: typeof IntersectionObserver;
      HTMLCanvasElement: { prototype: { getContext?: () => unknown } };
    };
    readonly document: Document;
    resize(size: { width: number; height: number }, window?: unknown): void;
    dispose?(): void;
  }
  export function createDom(options?: { clock?: unknown; dark?: boolean; language?: string; platform?: "darwin" | "win32" | "linux" }): VirtualDom;
}
