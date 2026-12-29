import type { ExplorerItem, PaneConfig, PaneId, SortOrder } from "../../contracts/split.ts";
import { ActionRow, Button, component, EmptyState, fill, h, IconRow, menu, s, state, UnfoldingAction, type IconChoice, type Lines, type Words } from "../../ui/index.ts";

const names = new Intl.Collator(undefined, { numeric: true });

export function foldersOf(pane: PaneConfig, panes: readonly PaneConfig[], root: ExplorerItem, includes: (id: PaneId, item: ExplorerItem) => boolean): readonly IconChoice[] {
  const here = new Map((root.children ?? []).flatMap(item => item.children && includes(pane.id, item) ? [[item.path.toLowerCase(), item.path] as const] : []));
  const keyOf = (path: string) => path.split("/", 1)[0]!.toLowerCase();
  const icons = new Map(panes.flatMap(({ folders }) => folders.flatMap(({ path, icon }) => icon === "folder" ? [] : [[keyOf(path), icon] as const])));
  const choice = (path: string): IconChoice => {
    const icon = icons.get(path.toLowerCase());
    return { id: path, label: [path, path], ...icon && { icon } };
  };
  const own = pane.folders.flatMap(({ path }) => {
    const key = keyOf(path), at = here.get(key);
    here.delete(key);
    return at ? [choice(at)] : [];
  });
  return pane.section === "agent" ? own : [...own, ...[...here.values()].sort(names.compare).map(choice)];
}

const ORDERS: Readonly<Record<SortOrder, Words>> = {
  alphabetical: ["文件名（A 到 Z）", "File name (A to Z)"],
  alphabeticalReverse: ["文件名（Z 到 A）", "File name (Z to A)"],
  byModifiedTime: ["修改时间（从新到旧）", "Modified time (new to old)"],
  byModifiedTimeReverse: ["修改时间（从旧到新）", "Modified time (old to new)"],
  byCreatedTime: ["创建时间（从新到旧）", "Created time (new to old)"],
  byCreatedTimeReverse: ["创建时间（从旧到新）", "Created time (old to new)"],
};
export const sortMenu = (now: () => string, sort: (order: SortOrder) => unknown) => menu(() => (Object.keys(ORDERS) as SortOrder[]).map(order => ({
  id: order, label: ORDERS[order], checked: now() === order, onPress: () => sort(order),
})));

export interface HeadShows {
  readonly open: boolean;
  readonly folders: readonly IconChoice[];
  readonly scope: string | null;
  readonly bare: boolean;
}

export const PaneHead = component({
  id: "split-pane-head",
  name: ["分栏标题", "Pane head"],
  purpose: ["栏名、这一栏的文件夹图标和分栏选项。", "The name of a pane, its folders as icons, and its options."],
  props: {
    name: s.words(),
    shows: s.own<HeadShows>(),
    options: s.own<Lines>(),
    onFold: s.act<[open: boolean]>(),
    onScope: s.act<[folder: string | null]>(),
  },
  words: {
    options: ["分栏选项", "Pane options"], folders: ["“{name}”的文件夹", "Folders of “{name}”"],
    bare: ["这个文件夹里还没有文件。", "There are no files in this folder yet."],
  },
  role: "none", keys: [], states: { rest: ["展开", "Open"] },
}, ui => {
  const open = state(ui.props.peek().shows.open), settled = () => ui.props.peek().shows.open;
  ui.life.effect(() => { open.value = ui.props.value.shows.open; });
  ui.life.effect(() => {
    const wanted = open.value;
    if (wanted === settled()) return;
    void Promise.resolve(ui.props.peek().onFold(wanted)).catch(error => {
      open.value = settled();
      ui.host.report(error, ui.ground);
    });
  });
  return ({ name, shows, options, onScope }) => [
    h(ActionRow, {
      key: "head",
      label: name,
      end: [
        shows.open && shows.folders.length > 1 && h(IconRow, { key: "folders", label: fill(ui.words("folders"), { name }), choices: shows.folders, chosen: shows.scope, onChoose: onScope }),
        h(UnfoldingAction, { key: "options", label: ui.words("options"), words: "icon", icon: "ellipsis", onPress: menu(options) }),
      ],
    }, [
      h(Button, { key: "toggle", label: name, icon: open.value ? "chevron-down" : "chevron-right", onPress: () => { open.value = !open.value; } }),
    ]),
    shows.open && shows.bare && h(EmptyState, { key: "bare", density: "inline", reason: ui.words("bare") }),
  ];
});
