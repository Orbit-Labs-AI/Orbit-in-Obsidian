import { computed } from "@preact/signals";
import type { Live } from "./component.ts";

const same = (a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>) => { const keys = Object.keys(a); return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key]); };

/** An object that follows from others and stays the same object while each of its values does, so whoever reads it is not drawn again. */
export function steady<T extends object>(work: () => T): Live<T> {
  let last: T | null = null;
  return computed(() => { const next = work(); return last !== null && same(last as Record<string, unknown>, next as Record<string, unknown>) ? last : last = next; });
}
