import { command, contract, flag, implement, list, one, operation, setting, shape, text, view, way, whole, type Module, type Setting, type Type } from "../../../src/kernel/index.ts";
import { folderTemplates } from "../../../src/contracts/template.ts";
import { screens } from "../../../src/ui/host.ts";

const openTeamAccess = operation({ id: "fixture-access.open", feature: "fixture-access.open", name: { zh: "查看权限", en: "Open team access" }, what: { zh: "测试", en: "Test" }, does: "read", agent: "may", input: shape({}) });
const openRoster = operation({ id: "fixture-roster.open", feature: "fixture-roster.open", name: { zh: "查看名单", en: "Open roster" }, what: { zh: "测试", en: "Test" }, does: "read", agent: "may", input: shape({}) });
const teamAccess = contract({ id: "fixture-access", name: { zh: "权限", en: "Access" }, when: { workspace: "team" }, operations: { openTeamAccess }, gives: [command(openTeamAccess)] });
const roster = contract({ id: "fixture-roster", name: { zh: "名单", en: "Roster" }, needs: [teamAccess], operations: { openRoster }, gives: [command(openRoster)] });
export const teamModules: readonly Module[] = [
  { of: teamAccess, load: async () => ({ default: implement(teamAccess, () => ({ operations: { openTeamAccess: () => {} } })) }) },
  { of: roster, load: async () => ({ default: implement(roster, () => ({ operations: { openRoster: () => {} } })) }) },
];

type Row = { readonly id: string; readonly page: string; readonly group: string; readonly type: { readonly kind: string; readonly options?: any; readonly min?: number; readonly max?: number } } & Record<string, unknown>;
const typed = ({ kind, options, min = 0, max = 200 }: Row["type"]): Type<any> =>
  kind === "folder-templates" ? folderTemplates.type : kind === "flag" ? flag() : kind === "one" ? one(options) : kind === "whole" ? whole(min, max) : kind === "list" ? list(text(200), max) : text(max);
/** The settings of a module as the register holds them, declared with the kernel's own words. */
export const registered = (register: readonly unknown[], module: string): Setting[] => (register as readonly Row[]).filter(({ id }) => id.startsWith(module + "."))
    .map(({ replaces: _, page, group, ...row }) => setting({ ...row, at: `${page}/${group}`, type: typed(row.type) } as never) as Setting);


/** A module with the settings of the register, a view and a command, and one that needs it. */
const together = (rows: readonly Setting[], declared: readonly Setting[]) => [...rows, ...declared.filter(one => !rows.some(row => row.id === one.id))];
export function cards(register: readonly unknown[], declared: readonly Setting[] = []): readonly Module[] {
  const cardView = view({ id: "card.list", feature: "card.show", name: { zh: "卡片清单", en: "Cards" }, icon: "link", place: "main" });
  const refresh = operation({ id: "card.refresh", feature: "card.show", name: { zh: "打开卡片清单", en: "Open the cards" }, what: { zh: "测试", en: "Test" }, does: "read", agent: "may", input: shape({}) });
  const card = contract({
    id: "card", name: { zh: "链接卡片", en: "Link cards" }, what: { zh: "把链接显示成卡片", en: "Shows links as cards" },
    settings: together(registered(register, "card"), declared), operations: { refresh }, gives: [cardView, command(refresh)],
  });
  const showThumbs = operation({ id: "genui.show", feature: "genui.show", name: { zh: "查看缩略图", en: "Show thumbnails" }, what: { zh: "测试", en: "Test" }, does: "read", agent: "may", input: shape({}) });
  const thumbs = contract({ id: "genui", name: { zh: "缩略图", en: "Thumbnails" }, what: { zh: "卡片上的图", en: "The pictures of cards" }, needs: [card], operations: { showThumbs }, gives: [command(showThumbs)] });
  return [
    { of: card, load: async () => ({ default: implement(card, context => ({ operations: { refresh: () => context.use(screens).open(cardView) }, gives: { "card.list": screen => { screen.el.createDiv({ text: "cards stand here" }); } } })) }) },
    { of: thumbs, load: async () => ({ default: implement(thumbs, () => ({ operations: { showThumbs: () => {} } })) }) },
  ];
}

/** A module that holds nothing but its settings of the register. */
export function holds(register: readonly unknown[], id: string, name: string, declared: readonly Setting[] = []): Module {
  const of = contract({ id, name: { zh: name, en: name }, fixed: true, settings: together(registered(register, id), declared) });
  return { of, load: async () => ({ default: implement(of, () => ({})) }) };
}

/** So many views, each with its sign in the ribbon. */
export function signs(count: number): Module {
  const all = Array.from({ length: count }, (_, at) => {
    const name = { zh: `打开第 ${at + 1} 个样例视图`, en: `Open sample view ${at + 1}` }, place = view({ id: `signs.view-${at}`, feature: "signs.view", name, icon: "list", place: "main" });
    return { place, open: operation({ id: `signs.open-${at}`, feature: "signs.view", name, what: name, does: "read", agent: "may", input: shape({}) }) };
  });
  const of = contract({ id: "signs", name: { zh: "样例", en: "Samples" }, fixed: true, operations: Object.fromEntries(all.map(({ open }, at) => [`open${at}`, open])), gives: [...all.flatMap(({ place, open }) => [place, way("ribbon", open, { icon: "list" })]), way("menu", all.at(-1)!.open, { id: "signs.first-steps", at: "config.start", name: { zh: "第一步怎么走", en: "First steps" }, icon: "footprints" })] });
  return { of, load: async () => ({ default: async context => ({
    operations: Object.fromEntries(all.map(({ place }, at) => [`open${at}`, () => context.use(screens).open(place)])) as never,
    gives: Object.fromEntries(all.map(({ place }, at) => [place.id, (screen: { readonly el: HTMLElement }) => { screen.el.createDiv({ text: `sample view ${at + 1} stands` }); }])),
  }) }) };
}
