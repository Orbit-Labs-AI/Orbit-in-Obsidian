import {
  createSnapshot, deviceRules, deviceState, dialogHistory, dialogPaneManager, listHistory, moveDeviceRulesToVault,
  panes, restoreSnapshot, snapshots, status, undoDeviceChange, updatePane, type PaneConfig,
} from "../../contracts/split.ts";
import type { Line, Lines, Screen, Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, Chip, component, EmptyState, h, mount, PlainField, state, type Child, type Surface, type Words,
} from "../../ui/index.ts";
import type { SplitEngine } from "./engine.ts";

const W = {
  managePanes: ["管理分栏", "Manage panes"],
  history: ["操作历史", "History"],
  addPane: ["新增分栏", "Add pane"],
  paneName: ["新分栏名称", "New pane name"],
  hideLocal: ["本机隐藏", "Hide on this device"],
  showLocal: ["本机显示", "Show on this device"],
  hideVault: ["全部隐藏", "Hide everywhere"],
  showVault: ["全部显示", "Show everywhere"],
  setCatchAll: ["设为兜底栏", "Set as catch-all"],
  catchAllTag: ["兜底栏", "Catch-all"],
  agentTag: ["Agent 区", "Agent"],
  humanTag: ["人工区", "Human"],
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
  const newName = state("");

  const DialogBody = component({
    id: "split-pane-manager",
    name: W.managePanes,
    purpose: ["可视化管理分栏的创建、命名、隐藏与兜底设置。", "Visually create, rename, hide, and configure catch-all panes."],
    props: {},
    words: W,
    role: "none",
    keys: [],
    states: { rest: ["列表", "List"] },
  }, () => () => {
    void panesLive.value;
    void stateLive.value;
    const resolved = engine.resolve(engine.context);
    const localHidden = engine.readDeviceState(engine.context).localHidden;

    return [
      ...resolved.all.map((pane: PaneConfig) => {
        const isLocalHidden = Boolean(localHidden[pane.id]);
        const isCatchAll = resolved.catchAllId === pane.id;
        return h(ActionRow, { key: pane.id, label: [pane.name.zh, pane.name.en] }, [
          h(Chip, { label: [pane.name.zh, pane.name.en] }),
          h(Chip, { label: pane.section === "agent" ? W.agentTag : W.humanTag }),
          isCatchAll && h(Chip, { label: W.catchAllTag }),
          pane.section === "human" && !isCatchAll && h(Button, {
            label: W.setCatchAll,
            onPress: () => { void stay.call(updatePane, { action: "set-catch-all", pane: pane.id }); },
          }),
          h(Button, {
            label: isLocalHidden ? W.showLocal : W.hideLocal,
            onPress: () => { void stay.call(updatePane, { action: isLocalHidden ? "show" : "hide", pane: pane.id, scope: "device" }); },
          }),
          h(Button, {
            label: pane.hidden ? W.showVault : W.hideVault,
            onPress: () => { void stay.call(updatePane, { action: pane.hidden ? "show" : "hide", pane: pane.id, scope: "vault" }); },
          }),
          pane.id !== "upper" && pane.id !== "middle" && pane.id !== "agent" && h(Button, {
            label: W.removePane,
            tone: "danger",
            onPress: () => { void stay.call(updatePane, { action: "remove", pane: pane.id }); },
          }),
        ]);
      }),
      h(PlainField, { label: W.paneName, placeholder: W.paneName, value: newName, kind: "words" }),
      h(ActionRow, { label: W.addPane }, [
        h(Button, {
          label: W.addPane,
          tone: "main",
          onPress: () => {
            const label = newName.value.trim();
            if (!label) return;
            newName.value = "";
            void stay.call(updatePane, { action: "create", name: { zh: label, en: label }, section: "human" });
          },
        }),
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

export const statusSettingsLines: Lines = (stay, show) =>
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
    if ([...stay.all(deviceRules)].some(row => row.patterns.length || Object.keys(row.places).length)) {
      lines.push({ kind: "act", id: "split-promote", act: { by: moveDeviceRulesToVault, input: {}, icon: "upload" } });
    }
    show(lines);
  });

export function mountPaneManager(screen: Screen, stay: Stay, engine: SplitEngine): void {
  mount(screen, stay, surface => drawPaneManagerDialog(surface, engine));
}

export function mountHistoryDialog(screen: Screen, stay: Stay, engine: SplitEngine): void {
  mount(screen, stay, surface => drawHistoryDialog(surface, engine));
}
