import { signal } from "@preact/signals";
import { derived, type Live } from "./component.ts";
import type { Host } from "./host.ts";
import { groupKey, type Folds } from "./outline.ts";

/** Older choices than this are forgotten, so that rows long gone do not fill the memory of the device. */
const MOST = 1000;
const isChoices = (value: unknown): value is readonly (readonly [string, boolean])[] => Array.isArray(value) && value.every(one => Array.isArray(one) && typeof one[0] === "string" && typeof one[1] === "boolean");

export type Folding = { readonly folds: Live<Folds>; set(ids: string | readonly string[], open: boolean): void };
const EVERYWHERE = Symbol("orbit.everywhere");
declare module "./host.ts" {
  interface Host { [EVERYWHERE]?: Map<string, Folding> }
}

function begin(host: Host, key: string | null): Folding {
  const found = key && host.keep.read(key), folds = signal<Folds>(new Map(isChoices(found) ? found : []));
  return {
    folds,
    set(ids, open) {
      const next = new Map(folds.peek());
      for (const id of typeof ids === "string" ? [ids] : ids) { next.delete(id); next.set(id, open); }
      folds.value = next;
      if (key) host.keep.write(key, [...next].slice(-MOST));
    },
  };
}
/** What a person has opened and collapsed in this place; List, Table and Columns of the same place share it. */
export function folding(host: Host, place: string): Folding {
  if (place === "" || place.startsWith("visit:")) return begin(host, null);
  const places = host[EVERYWHERE] ?? new Map<string, Folding>(), found = places.get(place) ?? begin(host, `rows:${place}`);
  host[EVERYWHERE] = places.set(place, found);
  return found;
}
/** The same for a part whose place may change while it stands, such as a list that is grouped anew: it takes up what was collapsed there. */
export function foldingAt(host: Host, where: () => string): Folding {
  const place = derived(where), kept = derived(() => folding(host, place.value));
  return { folds: derived(() => kept.value.folds.value), set: (ids, open) => { kept.peek().set(ids, open); } };
}
/** For the More of a page: all its headings at once. They are `shut` while every one of them is collapsed. */
export function headings(host: Host, place: string, groups: readonly string[]): { readonly shut: boolean; turn(open: boolean): void } {
  const { folds, set } = folding(host, place), keys = groups.map(groupKey);
  return { shut: keys.length > 0 && keys.every(key => folds.peek().get(key) === false), turn: open => { set(keys, open); } };
}
