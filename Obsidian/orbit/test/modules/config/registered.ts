import { command, contract, flag, implement, list, one, operation, setting, shape, text, view, whole, type Module, type Setting, type Type } from "../../../src/kernel/index.ts";
import { screens } from "../../../src/ui/host.ts";

type Row = { readonly id: string; readonly page: string; readonly group: string; readonly type: { readonly kind: string; readonly options?: any; readonly min?: number; readonly max?: number } } & Record<string, unknown>;
const typed = ({ kind, options, min = 0, max = 200 }: Row["type"]): Type<any> =>
  kind === "flag" ? flag() : kind === "one" ? one(options) : kind === "whole" ? whole(min, max) : kind === "list" ? list(text(200), max) : text(max);
/** The settings of a module as the register holds them, declared with the kernel's own words. */
export const registered = (register: readonly unknown[], module: string): Setting[] => (register as readonly Row[]).filter(({ id }) => id.startsWith(module + "."))
    .map(({ replaces: _, page, group, ...row }) => setting({ ...row, at: `${page}/${group}`, type: typed(row.type) } as never) as Setting);


/** A module with the settings of the register, a view and a command, and one that needs it. */
export function cards(register: readonly unknown[]): readonly Module[] {
  const cardView = view({ id: "card.list", feature: "card.show", name: { zh: "卡片清单", en: "Cards" }, icon: "link", place: "main" });
  const refresh = operation({ id: "card.refresh", feature: "card.show", name: { zh: "打开卡片清单", en: "Open the cards" }, what: { zh: "测试", en: "Test" }, does: "read", agent: "may", input: shape({}) });
  const card = contract({
    id: "card", name: { zh: "链接卡片", en: "Link cards" }, what: { zh: "把链接显示成卡片", en: "Shows links as cards" },
    settings: registered(register, "card"), operations: { refresh }, gives: [cardView, command(refresh)],
  });
  const thumbs = contract({ id: "thumbs", name: { zh: "缩略图", en: "Thumbnails" }, what: { zh: "卡片上的图", en: "The pictures of cards" }, needs: [card] });
  return [
    { of: card, load: async () => ({ default: implement(card, context => ({ operations: { refresh: () => context.use(screens).open(cardView) }, gives: { "card.list": screen => { screen.el.createDiv({ text: "cards stand here" }); } } })) }) },
    { of: thumbs, load: async () => ({ default: implement(thumbs, () => ({})) }) },
  ];
}

/** A module that holds nothing but its settings of the register. */
export function holds(register: readonly unknown[], id: string, name: string): Module {
  const of = contract({ id, name: { zh: name, en: name }, fixed: true, settings: registered(register, id) });
  return { of, load: async () => ({ default: implement(of, () => ({})) }) };
}
