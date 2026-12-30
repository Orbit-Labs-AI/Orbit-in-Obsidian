import {
  createSnapshot, deviceRules, deviceState, dialogHistory, dialogPaneManager, listHistory, moveDeviceRulesToVault,
  openFiles, panes, restoreSnapshot, snapshots, status, undoDeviceChange, updatePane, type FolderEntry, type PaneConfig, type PaneId,
} from "../../contracts/split.ts";
import { moves, undoLast, undoMove } from "../../contracts/split-moves.ts";
import type { Line, Lines, Screen, Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, component, confirm, EditableWord, EmptyState, h, list, mount, Picker, PlainField, s, sentence, state, Time,
  UnfoldingAction, type Cell, type Child, type Fact, type From, type Moves, type PickerOption, type Spot, type Surface, type ToolbarAction, type Words,
} from "../../ui/index.ts";
import type { SplitEngine } from "./engine.ts";

const W = {
  managePanes: ["管理分栏", "Manage panes"],
  paneName: ["栏名", "Pane name"],
  paneRole: ["说明", "Role"],
  paneShown: ["显示", "Visibility"],
  history: ["操作历史", "History"],
  addPane: ["新增分栏", "Add pane"],
  editFolders: ["文件夹与图标…", "Folders and icons…"],
  folderIcon: ["文件夹图标", "Folder icon"],
  hideLocal: ["在这台设备上隐藏", "Hide on this device"],
  showLocal: ["在这台设备上显示", "Show on this device"],
  hideVault: ["对所有人隐藏", "Hide everywhere"],
  showVault: ["对所有人显示", "Show everywhere"],
  hiddenEverywhere: ["已对所有人隐藏", "Hidden everywhere"],
  setCatchAll: ["其余的都放在这里", "Put everything else here"],
  catchAllFact: ["其余的都放在这里", "Everything else goes here"],
  agentSection: ["Agent 分区", "Agent section"],
  noFolders: ["未指定文件夹", "No folders yet"],
  moveHere: ["移到这里", "Move here"],
  betweenOnly: ["只能排在两栏之间", "Drop between panes"],
  removePane: ["删除分栏", "Remove pane"],
  saveSnapshot: ["保存当前快照", "Save snapshot"],
  snapshotName: ["快照名称", "Snapshot name"],
  restore: ["恢复", "Restore"],
  undoDevice: ["撤销本机修改", "Undo device change"],
  undoMove: ["撤销移动", "Undo move"],
  revertTo: ["退回到此步之前", "Revert to before this step"],
  revertTitle: ["退回到这一步之前？", "Revert to before this step?"],
  emptyHistory: ["暂无文件移动、分区修改或快照记录。", "No file moves, section changes, or snapshots yet."],
  historyNote: ["恢复快照会替换分栏和规则，不会更改文件、旧版分栏规则文件、设置或历史。", "Restoring replaces panes and rules. Files, .split-explorer, settings and history stay unchanged."],
} as const satisfies Record<string, Words>;

const FOLDER_ICONS: readonly { readonly id: string; readonly label: Words }[] = [
  { id: "folder", label: ["默认文件夹", "Default folder"] },
  { id: "book", label: ["书本", "Book"] },
  { id: "briefcase", label: ["公文包", "Briefcase"] },
  { id: "building-2", label: ["公司", "Building"] },
  { id: "code", label: ["代码", "Code"] },
  { id: "file-text", label: ["文档", "Document"] },
  { id: "globe", label: ["全球", "Globe"] },
  { id: "heart", label: ["收藏", "Heart"] },
  { id: "home", label: ["主页", "Home"] },
  { id: "inbox", label: ["收件箱", "Inbox"] },
  { id: "layers", label: ["分层", "Layers"] },
  { id: "library", label: ["知识库", "Library"] },
  { id: "map-pin", label: ["图钉", "Pin"] },
  { id: "palette", label: ["设计", "Palette"] },
  { id: "pencil", label: ["草稿", "Pencil"] },
  { id: "rocket", label: ["发布", "Rocket"] },
  { id: "shield", label: ["保护", "Shield"] },
  { id: "sparkles", label: ["灵感", "Sparkles"] },
  { id: "star", label: ["星标", "Star"] },
  { id: "tag", label: ["标签", "Tag"] },
  { id: "terminal", label: ["终端", "Terminal"] },
  { id: "users", label: ["团队", "Team"] },
  { id: "wrench", label: ["工具", "Tools"] },
];

function iconOptions(current: string): readonly PickerOption[] {
  const base: PickerOption[] = FOLDER_ICONS.map(({ id, label }) => ({ id, label, icon: id }));
  if (current && !FOLDER_ICONS.some(item => item.id === current)) {
    base.unshift({ id: current, label: [current, current], icon: current });
  }
  return base;
}

const FolderIcon = component({
  id: "split-folder-icon", name: W.folderIcon, purpose: W.folderIcon,
  props: { path: s.text(), current: s.text(), pick: s.act<[icon: string]>() },
  words: {}, role: "none", keys: [], states: { rest: ["图标选择", "Icon choice"] },
}, ui => {
  const chosen = state(ui.props.peek().current);
  ui.life.effect(() => { chosen.value = ui.props.value.current; });
  return () => h(Picker, {
    label: [`${ui.props.value.path} 图标`, `${ui.props.value.path} icon`],
    value: chosen,
    searchable: true,
    options: () => iconOptions(chosen.value),
    onPick: option => ui.props.peek().pick(option.id),
  });
});

const PaneRename = component({
  id: "split-pane-rename", name: W.paneName, purpose: W.paneName,
  props: { initial: s.text(), onSave: s.act<[name: string]>(), onClose: s.act() },
  words: W, role: "none", keys: [], states: { rest: ["改名", "Rename"] },
}, ui => {
  const draft = state(ui.props.peek().initial);
  const commit = async () => {
    const trimmed = draft.value.trim();
    if (!trimmed || trimmed.length > 80) return;
    await ui.props.peek().onSave(trimmed);
    ui.props.peek().onClose();
  };
  return () => [
    h(PlainField, { label: W.paneName, value: draft, kind: "words", first: true }),
    h(ActionRow, { label: W.paneName, end: [
      h(Button, { key: "cancel", label: ["取消", "Cancel"], onPress: () => ui.props.peek().onClose() }),
      h(Button, {
        key: "save", label: ["保存", "Save"], tone: "main", onPress: commit,
        ...(!draft.value.trim() || draft.value.trim().length > 80) && { blocked: ["请输入 1 到 80 个字符。", "Enter 1 to 80 characters."] },
      }),
    ] }),
  ];
});

export function reorderPaneIds<T extends string>(ids: readonly T[], movingId: T, to: Spot): T[] | null {
  if (to.at !== "between") return null;
  const without = ids.filter(id => id !== movingId);
  const index = to.before !== null
    ? without.indexOf(to.before as T)
    : to.after !== null
      ? without.indexOf(to.after as T) + 1
      : without.length;
  const at = index < 0 ? without.length : index;
  without.splice(at, 0, movingId);
  return without;
}

export function drawPaneManagerDialog(surface: Surface<Screen, Stay>, engine: SplitEngine): Child {
  surface.title(W.managePanes);
  const { stay } = surface;
  const panesLive = surface.live(panes);
  const stateLive = surface.live(deviceState);
  const editing = state<PaneConfig | "new" | null>(null);
  const name = state("");
  const folders = state<readonly string[]>([]);
  const folderIcons = state<Readonly<Record<string, string>>>({});

  const edit = (pane: PaneConfig | "new") => {
    editing.value = pane;
    name.value = pane === "new" ? "" : stay.say(pane.name);
    folders.value = pane === "new" ? [] : pane.folders.map(f => f.path);
    folderIcons.value = pane === "new" ? {} : Object.fromEntries(pane.folders.map(f => [f.path, f.icon]));
  };

  const DialogBody = component({
    id: "split-pane-manager", name: W.managePanes, purpose: W.managePanes, props: {}, words: W,
    role: "none", keys: [], states: { rest: ["列表", "List"] },
  }, () => () => {
    void panesLive.value;
    void stateLive.value;
    const resolved = engine.resolve(engine.context), selected = editing.value;
    const shared = surface.may(updatePane, { action: "create" });

    if (selected && shared.yes) {
      const pane = selected === "new" ? null : selected;
      const save = async () => {
        const label = name.value.trim();
        const icons = folderIcons.peek();
        const nextFolders: FolderEntry[] = folders.value.map(path => ({
          path,
          icon: icons[path] || pane?.folders.find(f => f.path === path)?.icon || "folder",
        }));
        await stay.call(updatePane, {
          ...pane ? { action: "update", pane: pane.id } : { action: "create" },
          ...(!pane || label !== stay.say(pane.name)) && { name: { zh: label, en: label } },
          folders: nextFolders,
        });
        editing.value = null;
      };
      const iconPickers = pane?.section === "agent" ? [] : folders.value.map(folderPath => h(FolderIcon, {
        key: `icon:${folderPath}`,
        path: folderPath,
        current: folderIcons.value[folderPath] || pane?.folders.find(f => f.path === folderPath)?.icon || "folder",
        pick: icon => { folderIcons.value = { ...folderIcons.peek(), [folderPath]: icon }; },
      }));
      return [
        h(PlainField, { label: W.paneName, value: name, kind: "words" }),
        pane?.section !== "agent" && h(Picker, {
          label: ["顶层文件夹", "Top-level folders"], selected: folders, multiple: true, searchable: true,
          note: ["已分配的文件夹将改在这里显示。", "Folders already assigned will move to this pane."],
          options: () => engine.topFolders().map(id => ({ id, label: [id, id] as const, icon: folderIcons.value[id] || "folder" })),
        }),
        ...iconPickers,
        h(ActionRow, { label: W.managePanes, end: [
          h(Button, { key: "cancel", label: ["取消", "Cancel"], onPress: () => { editing.value = null; } }),
          h(Button, { key: "save", label: ["保存", "Save"], tone: "main", onPress: save,
            ...(!name.value.trim() || name.value.trim().length > 80) && { blocked: ["请输入 1 到 80 个字符。", "Enter 1 to 80 characters."] } }),
        ] }),
      ];
    }

    const localHidden = engine.readDeviceState(engine.context).localHidden;
    const rows = shared.yes ? resolved.all : resolved.all.filter(pane => !pane.hidden);
    const apply = (paneId: PaneId, action: "show" | "hide" | "remove" | "set-catch-all", scope: "device" | "vault" = "vault") =>
      stay.call(updatePane, { action, scope, pane: paneId });

    const roleText = (pane: PaneConfig): Words => {
      if (pane.section === "human" && resolved.catchAllId === pane.id) return W.catchAllFact;
      if (pane.section === "agent") return W.agentSection;
      if (pane.folders.length === 1) {
        const single = pane.folders[0]!.path;
        return [single, single];
      }
      if (pane.folders.length > 1) return [`${pane.folders.length} 个文件夹`, `${pane.folders.length} folders`];
      return W.noFolders;
    };

    const facts: readonly Fact<PaneConfig>[] = [
      { id: "role", name: W.paneRole, width: 190, draw: pane => roleText(pane) },
      {
        id: "shown",
        name: W.paneShown,
        width: 170,
        end: true,
        draw: pane => {
          if (pane.hidden) return W.hiddenEverywhere;
          const local = Boolean(localHidden[pane.id]);
          return h(UnfoldingAction, {
            key: `eye:${pane.id}`,
            icon: local ? "eye-off" : "eye",
            label: local ? W.showLocal : W.hideLocal,
            words: "unfold",
            toward: "start",
            onPress: () => apply(pane.id, local ? "show" : "hide", "device"),
          });
        },
      },
    ];

    const movesSpec: Moves<PaneConfig> | undefined = shared.yes ? {
      means: (_, to) => to.at === "between" ? W.moveHere : { refused: W.betweenOnly },
      onMove: (pane, to) => {
        const next = reorderPaneIds(resolved.all.map(p => p.id), pane.id, to);
        if (!next) return;
        return stay.call(updatePane, { action: "reorder", order: next });
      },
    } : undefined;

    const rowActions = (pane: PaneConfig): readonly ToolbarAction[] => {
      if (!shared.yes) return [];
      const local = Boolean(localHidden[pane.id]);
      const items: ToolbarAction[] = [
        { id: "folders", icon: "folder-cog", label: W.editFolders, onPress: () => edit(pane) },
      ];
      if (pane.section === "human" && resolved.catchAllId !== pane.id && !local && !pane.hidden) {
        items.push({ id: "catch-all", icon: "inbox", label: W.setCatchAll, onPress: () => apply(pane.id, "set-catch-all") });
      }
      if (pane.hidden || stay.workspace.kind === "team") {
        items.push({
          id: "vault-vis",
          icon: pane.hidden ? "eye" : "eye-off",
          label: pane.hidden ? W.showVault : W.hideVault,
          onPress: () => apply(pane.id, pane.hidden ? "show" : "hide"),
        });
      }
      if (!["upper", "middle", "agent"].includes(pane.id)) {
        items.push({ id: "remove", icon: "trash-2", label: W.removePane, tone: "danger", onPress: () => apply(pane.id, "remove") });
      }
      return items;
    };

    const inlineTitle = (pane: PaneConfig): Cell => {
      const label: Words = [pane.name.zh, pane.name.en];
      if (!shared.yes) return label;
      return sentence(["{name}", "{name}"], {
        name: h(EditableWord, {
          name: W.paneName,
          value: label,
          change: {
            slip: close => h(PaneRename, {
              initial: stay.say(pane.name),
              onSave: trimmed => stay.call(updatePane, { action: "update", pane: pane.id, name: { zh: trimmed, en: trimmed } }),
              onClose: close,
            }),
          },
        }),
      });
    };

    return [
      !shared.yes && h(AlertBar, { tone: "ink", text: [shared.says.zh, shared.says.en] }),
      list<PaneConfig>({
        label: W.managePanes,
        place: "split.manage-panes",
        rows,
        id: pane => pane.id,
        name: pane => stay.say(pane.name),
        title: inlineTitle,
        facts,
        empty: W.noFolders,
        ...movesSpec && { moves: movesSpec },
        ...shared.yes && { actions: rowActions },
      }),
      shared.yes && h(ActionRow, { label: W.addPane }, [
        h(Button, { key: "add", label: W.addPane, icon: "plus", onPress: () => edit("new") }),
      ]),
    ];
  });

  return h(DialogBody, {});
}

export function drawHistoryDialog(surface: Surface<Screen, Stay>, engine: SplitEngine): Child {
  surface.title(W.history);
  const { stay } = surface;
  const rulesLive = surface.live(deviceRules);
  const snapsLive = surface.live(snapshots);
  const movesLive = surface.live(moves);
  const snapName = state("");
  const historyAns = surface.answer<{
    readonly entries: readonly { readonly id: string; readonly source: "device-rule" | "snapshot" | "move"; readonly at: number; readonly summary: string; readonly undoable: boolean }[];
  }>(listHistory, () => {
    void rulesLive.value;
    void snapsLive.value;
    void movesLive.value;
    return { limit: 100 };
  });

  const DialogBody = component({
    id: "split-history-dialog",
    name: W.history,
    purpose: ["查看本机移动、分区修改记录与快照，并支持撤销与恢复。", "View device file moves, section rule history and snapshots with undo and restore."],
    props: {},
    words: W,
    role: "none",
    keys: [],
    states: { rest: ["列表", "List"] },
  }, () => () => {
    const entries = historyAns.value.value?.entries ?? [];
    const undoableIndices = entries.flatMap((entry, index) => entry.source !== "snapshot" && entry.undoable ? [index] : []);
    const revertMulti = async (entryId: string, from: From) => {
      const preview = (await stay.call(undoLast, { to: entryId, dryRun: true })).out;
      const steps = preview.undid.length;
      const filesCount = preview.moved.length;
      confirm({
        title: W.revertTitle,
        says: [
          `将撤销最近的 ${steps} 步操作${filesCount ? `（移回 ${filesCount} 项文件或文件夹）` : ""}。`,
          `This will undo the last ${steps} step(s)${filesCount ? ` and move ${filesCount} item(s) back` : ""}.`,
        ],
        act: { label: W.revertTo, onPress: () => stay.call(undoLast, { to: entryId }) },
      })(from);
    };
    return [
      sentence(W.historyNote, {}, "side"),
      h(ActionRow, { label: W.saveSnapshot },
        h(PlainField, { label: W.snapshotName, value: snapName, kind: "words" }),
        h(Button, {
          label: W.saveSnapshot,
          onPress: () => {
            const name = snapName.value.trim();
            snapName.value = "";
            return stay.call(createSnapshot, name ? { name } : {});
          },
        })),
      entries.length === 0
        ? h(EmptyState, { reason: W.emptyHistory })
        : entries.map((entry, index) => {
            const multi = entry.source !== "snapshot" && entry.undoable && undoableIndices.indexOf(index) > 0;
            return h(ActionRow, { key: entry.id, label: asWritten(entry.summary), end: [
              sentence(asWritten("{at}"), { at: h(Time, { at: new Date(entry.at).toISOString() }) }, "side"),
              entry.source === "snapshot" && h(Button, {
                label: W.restore,
                onPress: () => { void stay.call(restoreSnapshot, { snapshot: entry.id as never }); },
              }),
              entry.source === "device-rule" && entry.undoable && h(Button, {
                label: W.undoDevice,
                onPress: () => { void stay.call(undoDeviceChange, { entryId: entry.id }); },
              }),
              entry.source === "move" && entry.undoable && h(Button, {
                label: W.undoMove,
                onPress: () => { void stay.call(undoMove, { move: entry.id as never }); },
              }),
              multi && h(Button, {
                label: W.revertTo,
                onPress: from => { void revertMulti(entry.id, from); },
              }),
            ] }, sentence(asWritten(entry.summary), {}));
          }),
    ];
  });

  return h(DialogBody, {});
}

export const historySettingsLines: Lines = (_, show) => show([
  {
    kind: "row",
    id: "split-open-history",
    name: dialogHistory.name,
    what: { zh: "列出这台设备上对文件分区的修改和保存的快照，可以逐项撤销或恢复。", en: "Lists the changes to file sections on this device and the saved snapshots, each of which can be undone or restored." },
    control: { words: { zh: "查看", en: "Show" }, act: { opens: dialogHistory, name: { zh: "查看分区操作历史与快照", en: "Open file section history and snapshots" } } },
  },
]);

export const statusSettingsLines = (dots: boolean): Lines => (stay, show) =>
  stay.answer(status, {}, ({ humanCount, agentCount, logCount, agentNoteCount, hiddenCount }) => {
    const counts = ([
      [humanCount, "人工区", "Human"], [agentCount, "Agent 区", "Agent"], [logCount, "Agent 日志", "Agent logs"],
      [agentNoteCount, "Agent 笔记", "Agent notes"], [hiddenCount, "已隐藏", "Hidden"],
    ] as const).filter(([count]) => count > 0);
    const lines: Line[] = [
      {
        kind: "row",
        id: "split-open-manager",
        name: { zh: "分栏的名称、顺序与显示", en: "Names, order and visibility of panes" },
        what: counts.length ? {
          zh: counts.map(([count, name]) => `${name} ${count} 项`).join("，") + "。",
          en: counts.map(([count, , name]) => `${name}: ${count}`).join(", ") + ".",
        } : { zh: "更改分栏的显示方式不会移动文件。", en: "Changing the pane layout does not move files." },
        control: { words: { zh: "管理", en: "Manage" }, act: { opens: dialogPaneManager, name: { zh: "管理分栏名称、顺序与显示", en: "Manage pane names, order, and visibility" } } },
        ...!dots && { note: { zh: "这里不能列出隐藏项，请在支持隐藏文件的桌面版 Obsidian 中打开。", en: "To list hidden files, use a desktop version of Obsidian that supports them." } },
      },
    ];
    if ([...stay.all(deviceRules)].some(row => row.patterns.length || Object.keys(row.places).length)) {
      lines.push({
        kind: "row", id: "split-promote", name: moveDeviceRulesToVault.name, what: moveDeviceRulesToVault.what,
        control: { words: { zh: "移入", en: "Move" }, act: { by: moveDeviceRulesToVault, input: {}, name: moveDeviceRulesToVault.name } },
      });
    }
    show(lines);
  });

export function previousTab(screen: Screen, stay: Stay, pane: "agent" | "middle") {
  const label: Words = ["打开文件列表", "Open Files"];
  mount(screen, stay, () => h(EmptyState, {
    icon: "folder-tree", density: "inline", reason: ["各栏现在都在 Obsidian 的文件列表里。", "Your panes are now together in Obsidian’s Files list."],
    primary: { label, onPress: () => stay.call(openFiles, { pane }) },
  }));
}

export function mountPaneManager(screen: Screen, stay: Stay, engine: SplitEngine): void {
  mount(screen, stay, surface => drawPaneManagerDialog(surface, engine));
}

export function mountHistoryDialog(screen: Screen, stay: Stay, engine: SplitEngine): void {
  mount(screen, stay, surface => drawHistoryDialog(surface, engine));
}
