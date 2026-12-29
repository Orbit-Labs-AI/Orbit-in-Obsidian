import { point, type AnyCollection, type Key, type KeyOf, type Look, type Name, type Rec, type Stay, type Stop } from "../kernel/index.ts";

/** What the owner of an item says about talking on it, to this reader and at this moment. Comment knows none of these rules. */
export type ItemTalk =
  | { readonly is: "open"; readonly private: boolean; readonly resolveAll?: boolean }
  /** It can be read; the words say why nothing can be added. */
  | { readonly is: "closed"; readonly private: boolean; readonly says: Name }
  /** `missing` also where the item isn't meant for this reader: he doesn't learn that it exists. */
  | { readonly is: "missing" | "deleted" };
/** The records as this reader may see them: `eye` in a read, `tx.visible` inside a write. `tx` itself also sees what isn't meant for him, therefore it doesn't fit here. */
export type ItemLook = Pick<Look, "by" | "get" | "all" | "fate" | "wrote"> & { readonly visible?: never };
export interface ItemRule {
  /** Answers at once and from records alone, because it is asked again inside the act that writes. */
  of(item: Key, look: ItemLook): ItemTalk;
  watch?(item: Key, stay: Stay, changed: () => void): Stop;
}

export function talkAbout<C extends AnyCollection>(records: C, rule: (row: Rec<C>, look: ItemLook) => ItemTalk): ItemRule {
  const key = Object.keys(records.key)[0]! as keyof Rec<C>;
  return {
    of(item, look) {
      const id = item as KeyOf<C>, row = look.get(records, id);
      if (!row) return { is: look.fate(records, id) === "deleted" ? "deleted" : "missing" };
      return rule(row, look);
    },
    watch: (item, stay, changed) => stay.live(records, { where: row => row[key] === item }, changed),
  };
}
/** Nobody starts because of this point. `load()` starts the owner, whose records are open only while it runs, so whoever asks awaits it first. Inside a write `code` answers; without it the item is missing. */
export const itemRules = point<{ readonly kind: string }, ItemRule>({
  id: "comment.items",
  feature: "comment.in-item",
  name: { zh: "谁能在条目里讨论", en: "Who may talk about an item" },
});
