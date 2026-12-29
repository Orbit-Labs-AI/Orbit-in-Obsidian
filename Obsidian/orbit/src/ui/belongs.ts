import type { Contract, Watch, When } from "../kernel/index.ts";

export type Known = (id: string) => Contract | undefined;

/** This module and what it, or this condition, stands on, the lowest first. What nobody knows is told and left out. */
export function standing(known: Known, module: string, when?: When, unknown?: (id: string) => void): Contract[] {
  const found = new Map<string, Contract>(), seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const of = known(id);
    if (!of) return unknown?.(id);
    for (const { id } of [...of.needs ?? [], ...of.when?.module ? [of.when.module] : []]) visit(id);
    found.set(id, of);
  };
  visit(module);
  if (when?.module) visit(when.module.id);
  return [...found.values()];
}

/**
 * The one question whether this module, or what it gives on this condition, is for a workspace of this kind, along all that it stands on.
 * Where it is not, or as long as nobody knows (undefined), the person hears nothing of it: no name, no sign, no reason.
 */
export function belongs(kind: Watch["workspace"]["kind"] | undefined, known: Known, module: string, when?: When): boolean | undefined {
  let open = false;
  const all = [when, ...standing(known, module, when, () => { open = true; }).map(of => of.when)], kinds = all.flatMap(one => one?.workspace ?? []);
  return kind ? kinds.every(one => one === kind) : kinds.length || open || all.some(one => one?.alone) ? undefined : true;
}
