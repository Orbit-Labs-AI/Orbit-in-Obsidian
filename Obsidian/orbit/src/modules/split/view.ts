import {
  createSnapshot, deviceRules, deviceState, dialogHistory, dialogPaneManager, listHistory, moveDeviceRulesToVault,
  openFiles, panes, restoreSnapshot, snapshots, status, undoDeviceChange, updatePane, type PaneConfig,
} from "../../contracts/split.ts";
import type { Line, Lines, Screen, Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, Chip, component, EmptyState, h, mount, Picker, PlainField, state, UnfoldingAction, type Child, type Surface, type Words,
} from "../../ui/index.ts";
import type { SplitEngine } from "./engine.ts";

const W = {
  managePanes: ["管理分栏", "Manage panes"],
  history: ["操作历史", "History"],
  addPane: ["新增分栏", "Add pane"],
  hideLocal: ["本机隐藏", "Hide on this device"],
  showLocal: ["本机显示", "Show on this device"],
  hideVault: ["全部隐藏", "Hide everywhere"],
  showVault: ["全部显示", "Show everywhere"],
  setCatchAll: ["设为兜底栏", "Set as catch-all"],
  catchAllTag: ["兜底栏", "Catch-all"],
  removePane: ["删除分栏", "Remove pane"],
  saveSnapshot: ["保存当前快照", "Save snapshot"],
  snapshotName: ["快照名称", "Snapshot name"],
  restore: ["恢复", "Restore"],
  undoDevice: ["撤销本机修改", "Undo device change"],
  emptyHistory: ["暂无本机规则修改或快照记录。", "No device rule changes or snapshots yet."],
  historyNote: ["恢复快照会替换分栏和规则，不会更改文件、旧版 .split-explorer、设置或历史。", "Restoring replaces panes and rules. Files, .split-explorer, settings and history stay unchanged."],
} as const satisfies Record<string, Words>;

export function drawPaneManagerDialog(surface: Surface<Screen, Stay>, engine: SplitEngine): Child {
  surface.title(W.managePanes);
  const { stay } = surface;
  const panesLive = surface.live(panes);
  const stateLive = surface.live(deviceState);
  const editing = state<PaneConfig | "new" | null>(null), name = state(""), folders = state<readonly string[]>([]);
  const edit = (pane: PaneConfig | "new") => {
    editing.value = pane;
    name.value = pane === "new" ? "" : stay.say(pane.name);
    folders.value = pane === "new" ? [] : pane.folders.map(f => f.path);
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
        await stay.call(updatePane, {
          ...pane ? { action: "update", pane: pane.id } : { action: "create" },
          ...(!pane || label !== stay.say(pane.name)) && { name: { zh: label, en: label } },
          folders: folders.value.map(path => pane?.folders.find(f => f.path === path) ?? { path, icon: "folder" }),
        });
        editing.value = null;
      };
      return [
        h(PlainField, { label: ["栏名", "Pane name"], value: name, kind: "words" }),
        pane?.section !== "agent" && h(Picker, {
          label: ["顶层文件夹", "Top-level folders"], selected: folders, multiple: true, searchable: true,
          note: ["已分配的文件夹将改在这里显示。", "Folders already assigned will move to this pane."],
          options: () => engine.topFolders().map(id => ({ id, label: [id, id] as const, icon: "folder" })),
        }),
        h(ActionRow, { label: W.managePanes, end: [
          h(Button, { key: "cancel", label: ["取消", "Cancel"], onPress: () => { editing.value = null; } }),
          h(Button, { key: "save", label: ["保存", "Save"], tone: "main", onPress: save,
            ...(!name.value.trim() || name.value.trim().length > 80) && { blocked: ["请输入 1 到 80 个字符。", "Enter 1 to 80 characters."] } }),
        ] }),
      ];
    }
    const localHidden = engine.readDeviceState(engine.context).localHidden;
    return [
      !shared.yes && h(AlertBar, { tone: "ink", text: [shared.says.zh, shared.says.en] }),
      ...resolved.all.map((pane, index) => {
        const label: Words = [pane.name.zh, pane.name.en], local = localHidden[pane.id];
        const move = (by: number) => {
          const order = resolved.all.map(p => p.id);
          order.splice(index, 1);
          order.splice(index + by, 0, pane.id);
          return stay.call(updatePane, { action: "reorder", order });
        };
        const apply = (action: "show" | "hide" | "remove" | "set-catch-all", scope: "device" | "vault" = "vault") =>
          stay.call(updatePane, { action, scope, pane: pane.id });
        const visibility = !pane.hidden && h(Button, {
          label: local ? W.showLocal : W.hideLocal, onPress: () => apply(local ? "show" : "hide", "device"),
        });
        if (!shared.yes) return !pane.hidden && h(ActionRow, { key: pane.id, label }, [h(Chip, { label }), visibility]);
        return h(ActionRow, { key: pane.id, label }, [
          h(Button, { label, icon: "pencil", onPress: () => edit(pane) }),
          index > 0 && h(UnfoldingAction, { label: ["上移", "Move up"], icon: "arrow-up", onPress: () => move(-1) }),
          index + 1 < resolved.all.length && h(UnfoldingAction, { label: ["下移", "Move down"], icon: "arrow-down", onPress: () => move(1) }),
          pane.section === "human" && (resolved.catchAllId === pane.id ? h(Chip, { label: W.catchAllTag })
            : !local && !pane.hidden && h(Button, { label: W.setCatchAll, onPress: () => apply("set-catch-all") })),
          visibility,
          (pane.hidden || stay.workspace.kind === "team") && h(Button, {
            label: pane.hidden ? W.showVault : W.hideVault, onPress: () => apply(pane.hidden ? "show" : "hide"),
          }),
          !["upper", "middle", "agent"].includes(pane.id) && h(UnfoldingAction, {
            label: W.removePane, icon: "trash", tone: "danger", onPress: () => apply("remove"),
          }),
        ]);
      }),
      shared.yes && h(Button, { label: W.addPane, icon: "plus", onPress: () => edit("new") }),
    ];
  });

  return h(DialogBody, {});
}

export function drawHistoryDialog(surface: Surface<Screen, Stay>, engine: SplitEngine): Child {
  surface.title(W.history);
  const { stay } = surface;
  const rulesLive = surface.live(deviceRules);
  const snapsLive = surface.live(snapshots);
  const snapName = state("");
  const historyAns = surface.answer<{ readonly entries: readonly { readonly id: string; readonly source: "device-rule" | "snapshot"; readonly at: number; readonly summary: string; readonly undoable: boolean }[] }>(listHistory, () => {
    void rulesLive.value;
    void snapsLive.value;
    return { limit: 100 };
  });

  const DialogBody = component({
    id: "split-history-dialog",
    name: W.history,
    purpose: ["查看本机分区修改记录与快照，并支持撤销与恢复。", "View device section rule history and snapshots with undo and restore."],
    props: {},
    words: W,
    role: "none",
    keys: [],
    states: { rest: ["列表", "List"] },
  }, () => () => {
    const entries = historyAns.value.value?.entries ?? [];
    return [
      h(AlertBar, { tone: "ink", text: W.historyNote }),
      h(PlainField, { label: W.snapshotName, placeholder: W.snapshotName, value: snapName, kind: "words" }),
      h(ActionRow, { label: W.saveSnapshot }, [
        h(Button, {
          label: W.saveSnapshot,
          tone: "main",
          onPress: () => {
            const name = snapName.value.trim() || `Snapshot ${new Date(engine.context.now()).toISOString().slice(0, 16)}`;
            snapName.value = "";
            void stay.call(createSnapshot, { name });
          },
        }),
      ]),
      entries.length === 0
        ? h(EmptyState, { reason: W.emptyHistory })
        : entries.map(entry => h(ActionRow, { key: entry.id, label: [entry.summary, entry.summary] }, [
            h(Chip, { label: [entry.summary, entry.summary] }),
            entry.source === "snapshot" && h(Button, {
              label: W.restore,
              onPress: () => { void stay.call(restoreSnapshot, { snapshot: entry.id as never }); },
            }),
            entry.source === "device-rule" && entry.undoable && h(Button, {
              label: W.undoDevice,
              onPress: () => { void stay.call(undoDeviceChange, { entryId: entry.id }); },
            }),
          ])),
    ];
  });

  return h(DialogBody, {});
}

export const statusSettingsLines = (dots: boolean): Lines => (stay, show) =>
  stay.answer(status, {}, ({ humanCount, agentCount, logCount, agentNoteCount, hiddenCount }) => {
    const lines: Line[] = [
      {
        kind: "says",
        id: "split-stats",
        says: {
          zh: `当前统计：人工区 ${humanCount} 项，Agent 区 ${agentCount} 项，Agent 日志 ${logCount} 项，Agent 笔记 ${agentNoteCount} 项，已隐藏 ${hiddenCount} 项。`,
          en: `Current counts: ${humanCount} Human, ${agentCount} Agent, ${logCount} Agent logs, ${agentNoteCount} Agent notes, ${hiddenCount} hidden.`,
        },
        places: {},
      },
      {
        kind: "act",
        id: "split-open-manager",
        act: { opens: dialogPaneManager, name: { zh: "管理分栏名称、顺序与显示", en: "Manage pane names, order, and visibility" }, icon: "layout-panel-top" },
      },
      {
        kind: "act",
        id: "split-open-history",
        act: { opens: dialogHistory, name: { zh: "查看分区操作历史与快照", en: "Open file section history and snapshots" }, icon: "history" },
      },
    ];
    if (!dots) lines.push({
      kind: "says", id: "split-dots-unavailable", places: {},
      says: { zh: "这里不能列出隐藏项，请在支持隐藏文件的桌面版 Obsidian 中打开。", en: "To list hidden files, use a desktop version of Obsidian that supports them." },
    });
    if ([...stay.all(deviceRules)].some(row => row.patterns.length || Object.keys(row.places).length)) {
      lines.push({ kind: "act", id: "split-promote", act: { by: moveDeviceRulesToVault, input: {}, icon: "upload" } });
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
