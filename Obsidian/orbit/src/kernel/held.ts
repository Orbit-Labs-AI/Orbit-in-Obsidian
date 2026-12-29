import type { Service } from "./declare.ts";

const isSignal = (value: unknown): value is AbortSignal =>
  typeof value === "object" && value !== null && "aborted" in value && "addEventListener" in value;

export function held<T extends object>(service: Service<T>, it: T, life: AbortSignal, check: () => void): T {
  const joined = (given: readonly unknown[]) => given.map(value => isSignal(value) ? AbortSignal.any([life, value]) : value);
  const begin = () => {
    try { check(); }
    catch (error) { throw Object.assign(error as Error, { sent: false }); }
  };
  const handle = {};
  for (const name of Object.keys(it) as (keyof T & string)[]) {
    const own = it[name];
    if (typeof own !== "function") {
      Object.defineProperty(handle, name, { enumerable: true, get() { check(); return it[name]; } });
      continue;
    }
    const value = service.now?.includes(name)
      ? (...given: unknown[]) => { begin(); return own.apply(it, joined(given)); }
      : async (...given: unknown[]) => { begin(); const out = await own.apply(it, joined(given)); check(); return out; };
    Object.defineProperty(handle, name, { enumerable: true, value });
  }
  return Object.freeze(handle) as T;
}
