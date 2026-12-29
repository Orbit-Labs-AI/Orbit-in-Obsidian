import { state, type Live } from "./component.ts";
import type { Host } from "./host.ts";
import type { Folds } from "./outline.ts";

/** Older choices than this are forgotten, so that rows long gone do not fill the memory of the device. */
const MOST = 1000;
const isChoices = (value: unknown): value is readonly (readonly [string, boolean])[] => Array.isArray(value) && value.every(one => Array.isArray(one) && typeof one[0] === "string" && typeof one[1] === "boolean");

export type Folding = { readonly folds: Live<Folds>; set(id: string, open: boolean): void };

/** What a person has opened and collapsed in this place; List, Table and Columns of the same place share it. */
export function folding(host: Host, place: string): Folding {
  const ephemeral = place === "" || place.startsWith("visit:");
  const key = `rows:${place}`, found = ephemeral ? null : host.keep.read(key), folds = state<Folds>(new Map(isChoices(found) ? found : []));
  return {
    folds,
    set(id, open) {
      const next = new Map(folds.peek());
      next.delete(id);
      next.set(id, open);
      folds.value = next;
      if (!ephemeral) host.keep.write(key, [...next].slice(-MOST));
    },
  };
}
