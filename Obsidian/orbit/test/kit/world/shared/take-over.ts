import type { Collection, Rec, Tx, Values } from "../../../../src/kernel/index.ts";

type WithOld = { readonly old: Readonly<Record<string, unknown>> };

// Records of an old store become acts. The record remembers the last old value of each field, so that only
// what an old device changed since then is taken again, and two devices that take over at once agree.
export function takeOver<C extends Collection<any>>(tx: Tx, of: C, id: string, values: Partial<Values<C>>, always: Partial<Values<C>> = {}): boolean {
  const had = tx.get(of, id) as (Rec<C> & WithOld) | undefined;
  if (!had) { tx.add(of, { ...always, ...values, old: values } as unknown as Parameters<typeof tx.add<C>>[1], id); return true; }
  const changed = Object.entries(values).filter(([name, value]) => JSON.stringify(had.old[name]) !== JSON.stringify(value));
  if (changed.length) tx.put(of, id, { ...Object.fromEntries(changed), old: { ...had.old, ...Object.fromEntries(changed) } } as any);
  return changed.length > 0;
}
