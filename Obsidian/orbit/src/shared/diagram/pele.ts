import { hashDiagramKey } from "./svg.ts";

export const PELE_GLOBAL = "pele";
export const PELE_PRIVATE_VARS = ["--_r"] as const;
export const PELE_CLASSES = [
  "pele", "pele-error", "pele-zoom", "pele-cluster", "pele-section", "pele-title",
  "pele-activation", "pele-note", "pele-task", "pele-crit", "pele-node", "pele-marker", "pele-label", "pele-cluster-label",
] as const;

export interface PeleRenderResult { readonly svg?: string; readonly width?: number; readonly height?: number; readonly type?: string; readonly mermaidType?: string; readonly links?: readonly unknown[] }
export interface PeleHandle { readonly source: string; readonly result?: PeleRenderResult | undefined; readonly error?: unknown; readonly zoom?: unknown; update(text: string, options?: Record<string, unknown>): void; refresh(): void; destroy(): void }
export interface PeleEngine { mount(el: unknown, text: string, options?: Record<string, unknown>): PeleHandle; render(text: string, options?: Record<string, unknown>): PeleRenderResult }
export interface PeleProbe { readonly available: boolean; readonly canMount: boolean; readonly canRender: boolean; readonly canWrapGlobal: boolean; readonly missingClasses: readonly string[]; readonly missingVars: readonly string[]; readonly stylesDegraded: boolean }

export function isPeleEngine(v: unknown): v is PeleEngine {
  return Boolean(v && typeof v === "object" && typeof (v as Record<string, unknown>)["mount"] === "function" && typeof (v as Record<string, unknown>)["render"] === "function");
}

export function probePele(globalObj: Record<string, unknown>, css?: string): PeleProbe {
  const available = isPeleEngine(globalObj[PELE_GLOBAL]);
  const desc = Object.getOwnPropertyDescriptor(globalObj, PELE_GLOBAL);
  const canWrapGlobal = !desc || desc.writable === true || Boolean(desc.set);
  const missingClasses = css === undefined ? [] : PELE_CLASSES.filter(c => !css.includes(c));
  const missingVars = css === undefined ? [] : PELE_PRIVATE_VARS.filter(v => !css.includes(v));
  return { available, canMount: available, canRender: available, canWrapGlobal, missingClasses, missingVars, stylesDegraded: missingClasses.length > 0 || missingVars.length > 0 };
}

export function wrapPeleGlobal(
  globalObj: Record<string, unknown>,
  engine: PeleEngine,
  handlers: { readonly mount: PeleEngine["mount"]; readonly render: PeleEngine["render"] },
): { readonly wrapped: PeleEngine; readonly restore: () => void } | null {
  if (!probePele(globalObj).canWrapGlobal) return null;
  const wrapped = Object.create(engine, {
    mount: { value: handlers.mount, enumerable: true, writable: true, configurable: true },
    render: { value: handlers.render, enumerable: true, writable: true, configurable: true },
  }) as PeleEngine;
  globalObj[PELE_GLOBAL] = wrapped;
  return { wrapped, restore() { if (globalObj[PELE_GLOBAL] === wrapped) globalObj[PELE_GLOBAL] = engine; } };
}

export function watchPeleGlobal(globalObj: Record<string, unknown>, onArrive: (value: unknown) => void): (() => void) | null {
  if (Object.getOwnPropertyDescriptor(globalObj, PELE_GLOBAL)) return null;
  const trap: PropertyDescriptor = {
    configurable: true, enumerable: true,
    get() { return undefined; },
    set(value: unknown) {
      Object.defineProperty(globalObj, PELE_GLOBAL, { value, writable: true, configurable: true, enumerable: true });
      onArrive(value);
    },
  };
  try { Object.defineProperty(globalObj, PELE_GLOBAL, trap); } catch { return null; }
  return () => { if (Object.getOwnPropertyDescriptor(globalObj, PELE_GLOBAL)?.set === trap.set) delete globalObj[PELE_GLOBAL]; };
}

export function peleCacheKey(themeOn: boolean, text: string, options?: Record<string, unknown>): string | null {
  if (options?.["math"] || options?.["sanitize"] || /^\s*click\s/m.test(text)) return null;
  try {
    const serialized = JSON.stringify(options ?? {}, (_k, value: unknown) => {
      if (typeof value === "function" || typeof value === "symbol" || (typeof value === "number" && !Number.isFinite(value))) throw new TypeError();
      if (value && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) throw new TypeError();
      return value;
    });
    return hashDiagramKey(`p\0${Number(themeOn)}\0${serialized}\0${text}`);
  } catch { return null; }
}

export function peleErrorDetails(err: unknown): { readonly message: string; readonly line: number; readonly column: number } {
  const lines = (err instanceof Error ? err.message : String(err)).split("\n").map(l => l.trim()).filter(Boolean);
  const expect = lines.slice(1).find(l => /^Expecting\b/.test(l));
  const rec = err && typeof err === "object" ? err as Record<string, unknown> : null;
  return {
    message: expect ? `${lines[0]!} ${expect}` : (lines[0] ?? "Error"),
    line: typeof rec?.["line"] === "number" && Number.isInteger(rec["line"]) ? rec["line"] : 0,
    column: typeof rec?.["column"] === "number" && Number.isInteger(rec["column"]) ? rec["column"] : 0,
  };
}
