import { digest, json, list, point, shape, text, whole, type AnyCollection, type Key, type KeyOf, type Look, type Name, type Of, type Rec, type Stay, type Stop } from "../kernel/index.ts";

export const longest = 20_000;

export const names = list(
  shape({ from: whole(0, longest), to: whole(0, longest), target: json(2_000) }),
  100,
  { zh: "文字中点到的人、Agent、笔记和条目；粘贴的名字不算", en: "Who and what the words name, as it was picked; a pasted name is only text" },
);

export const wording = text(longest, { zh: "评论的内容，Markdown", en: "The words, in Markdown" });

export const said = shape({ text: wording, names });
export type Said = Of<typeof said>;

const splits = (value: string, at: number) => /[\uD800-\uDBFF]/.test(value[at - 1] ?? "") && /[\uDC00-\uDFFF]/.test(value[at] ?? "");
export const namesFit = ({ text: value, names: picked }: Said): boolean => picked.every(({ from, to }) =>
  Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && from < to && to <= value.length && !splits(value, from) && !splits(value, to));

export const sourceOf = <K extends string>(kind: K, sending: string): Key<K> =>
  `${kind}:${digest(JSON.stringify([sending, kind]))}` as Key<K>;

export type ItemTalk =
  | { readonly is: "open"; readonly private: boolean; readonly resolveAll?: boolean }
  | { readonly is: "closed"; readonly private: boolean; readonly says: Name }
  | { readonly is: "missing" | "deleted" };
export type ItemLook = Pick<Look, "by" | "get" | "all" | "fate" | "wrote"> & { readonly visible?: never };
export interface ItemRule {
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
export const itemRules = point<{ readonly kind: string }, ItemRule>({
  id: "comment.items",
  feature: "comment.in-item",
  name: { zh: "谁能在条目里讨论", en: "Who may talk about an item" },
});
