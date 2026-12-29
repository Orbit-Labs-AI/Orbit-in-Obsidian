import type { Json } from "../../kernel/index.ts";
import type { Keep } from "../draft.ts";

const MOST = 200, INDEX = "looks", at = (key: string) => `look:${key}`;

/** The look of one page in one tab: its filter, its layout, whatever the page gives. */
export interface Look { readonly key: string | undefined; readonly value: unknown; keep(value: Json): void; end(): void }

/**
 * What the pages in the tabs of this device look like. The layout of Obsidian, which may travel with the vault, holds only the key.
 * Two pages never stand with one key: a copy of a tab begins with the same look and goes its own way.
 */
export class Looks {
  readonly #keep: Keep;
  readonly #standing = new Set<string>();
  constructor(keep: Keep) { this.#keep = keep; }

  open(known: string | undefined, renamed: () => void, onChange?: () => void): Look {
    const all = this, found = known === undefined ? null : this.#keep.read(at(known));
    let key = known;
    const begin = (value: unknown) => {
      key = crypto.randomUUID().slice(0, 13);
      this.#standing.add(key);
      this.#write(key, value);
      renamed();
    };
    if (known !== undefined && this.#standing.has(known)) { key = undefined; if (found !== null) begin(found); }
    else if (known !== undefined) { this.#standing.add(known); if (found !== null) this.#remember(known); }
    return {
      get key() { return key; },
      value: found ?? undefined,
      keep(value) { if (key === undefined) begin(value); else all.#write(key, value); onChange?.(); },
      end() { if (key !== undefined) all.#standing.delete(key); },
    };
  }

  #write(key: string, value: unknown) {
    this.#keep.write(at(key), value);
    this.#remember(key);
  }
  /** The one used last stands last; what has not been used for longest goes, but nothing that stands open. */
  #remember(key: string) {
    const read = this.#keep.read(INDEX), known = Array.isArray(read) ? read.filter(one => typeof one === "string") : [];
    if (known.at(-1) === key) return;
    const next = [...known.filter(one => one !== key), key], old = next.filter(one => !this.#standing.has(one)).slice(0, Math.max(0, next.length - MOST));
    for (const one of old) this.#keep.write(at(one), null);
    this.#keep.write(INDEX, next.filter(one => !old.includes(one)));
  }
}
