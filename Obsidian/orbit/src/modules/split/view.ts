import {
  createInPane, createSnapshot, deviceRules, deviceState, dialogHistory, dialogPaneManager, expandAll,
  inspectPath, listHistory, markKind, openHistory, panes, places, restoreSnapshot, scopePane, setSort,
  settingLayout, snapshots, switchSection, toggleKindVisibility, togglePane, toggleUnified,
  undoDeviceChange, updatePane, vaultRules,
  type PaneConfig, type PaneId, type SortOrder,
} from "../../contracts/split.ts";
import type { Line, Lines, Screen, Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, Chip, component, derived, Disclosure, EmptyState, fill, FilterChip,
  FootLine, h, list, menu, mount, Native, Page, PlainField, s, screens, sentence, state, toast, Toolbar,
  type Child, type Fact, type State, type Surface, type ToolbarAction, type Words,
} from "../../ui/index.ts";
import type { SplitEngine } from "./engine.ts";
import { keyboardResizeDelta, moveBoundary, outermostPaths, toPercentWeights, visiblePaneSizes } from "./panes.ts";
import type { PaneListing, SplitTreeRow } from "./tree.ts";

const W = {
  title: ["分栏文件列表", "Split file explorer"],
  search: ["筛选文件或文件夹", "Filter files or folders"],
  clearFilter: ["清除筛选", "Clear filter"],
  unified: ["统一视图", "Unified view"],
  split: ["分栏视图", "Split view"],
  managePanes: ["管理分栏", "Manage panes"],
  history: ["操作历史", "History"],
  toolsLabel: ["分栏工具栏", "Split view tools"],
  paneToolsLabel: ["分栏操作", "Pane actions"],
  batchLabel: ["批量操作", "Batch actions"],
  switcherLabel: ["文件夹切换", "Folder switcher"],
  newNote: ["新建笔记", "New note"],
  newFolder: ["新建文件夹", "New folder"],
  switchAgent: ["切换到 Agent 分区", "Switch to Agent section"],
  switchHuman: ["切换到人工分区", "Switch to Human section"],
  markLog: ["设为或取消 Agent 日志", "Toggle Agent log"],
  markNote: ["设为或取消 Agent 笔记", "Toggle Agent note"],
  inspect: ["检查分区归属", "Inspect section"],
  showLogs: ["显示 Agent 日志（{n}）", "Show Agent logs ({n})"],
  hideLogs: ["收起 Agent 日志", "Hide Agent logs"],
  showNotes: ["显示 Agent 笔记（{n}）", "Show Agent notes ({n})"],
  hideNotes: ["收起 Agent 笔记", "Hide Agent notes"],
  allFolders: ["全部", "All"],
  moreFolders: ["+{n}", "+{n}"],
  emptyPane: ["此栏当前没有可显示的文件", "No files in this pane"],
  emptySearch: ["没有匹配“{q}”的文件", "No files match “{q}”"],
  filesOff: ["Obsidian 的“文件列表”核心插件已关闭，分栏视图无法挂接侧边树。", "Obsidian's Files core plugin is off; split view cannot attach to the native tree."],
  hookDegraded: ["部分内部文件树钩子不可用，已安全退回到独立分栏列表。", "Some native explorer hooks are unavailable; running with standalone split panes."],
  forcedCatchAll: ["所有人工栏均被隐藏，系统已自动显示此栏以确保没有文件消失。", "All Human panes were hidden; this pane stays visible so no files disappear."],
  selectedCount: ["已选 {n} 项", "{n} selected"],
  clearSelection: ["取消选择", "Clear selection"],
  paneOptions: ["分栏选项", "Pane options"],
  sortAlpha: ["按名称 A–Z", "Name A–Z"],
  sortAlphaRev: ["按名称 Z–A", "Name Z–A"],
  sortMod: ["按修改时间（最新在前）", "Modified (newest)"],
  sortModRev: ["按修改时间（最旧在前）", "Modified (oldest)"],
  expandAll: ["展开全部", "Expand all"],
  collapseAll: ["收起全部", "Collapse all"],
  dividerLabel: ["调整分栏高度", "Resize pane divider"],
  dividerMoved: ["分栏高度已调整为 {a}% / {b}%", "Pane heights adjusted to {a}% / {b}%"],
  kindLog: ["日志", "Log"],
  kindNote: ["Agent 笔记", "Agent note"],
  typeFact: ["类型", "Kind"],
  countItems: ["{n} 项", "{n}"],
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
  historyNote: ["仓库规则撤销会保留他人同时修改的路径并予以说明；并发发布的分栏布局会并列显示为冲突。", "Vault undo leaves a place alone where somebody else set it too and names it; concurrent pane layouts stay as rival values for conflict resolution."],
  statsLine: ["人工区 {h} · Agent 区 {a} · 日志 {l} · Agent 笔记 {n} · 已隐藏 {x}", "Human {h} · Agent {a} · Logs {l} · Agent notes {n} · Hidden {x}"],
} as const satisfies Record<string, Words>;

const MAX_SWITCHER_CHIPS = 6;

const KIND_FACT: Fact<SplitTreeRow> = {
  id: "kind",
  name: W.typeFact,
  width: 68,
  draw: row => {
    if (row.kind === "record") return W.kindLog;
    if (row.kind === "audit") return W.kindNote;
    return null;
  },
};

function rowActions(
  row: SplitTreeRow,
  stay: Stay,
  hasAgentPane: boolean,
  onInspect: (path: string) => void,
): readonly ToolbarAction[] {
  const actions: ToolbarAction[] = [];
  if (row.folder) {
    actions.push(
      { id: "new-note", icon: "file-plus", label: W.newNote, onPress: () => { void stay.call(createInPane, { kind: "note", folder: row.path, pane: row.pane }); } },
      { id: "new-folder", icon: "folder-plus", label: W.newFolder, onPress: () => { void stay.call(createInPane, { kind: "folder", folder: row.path, pane: row.pane }); } },
    );
  }
  if (row.section === "human" && hasAgentPane) {
    actions.push({ id: "to-agent", icon: "bot", label: W.switchAgent, onPress: () => { void stay.call(switchSection, { paths: [row.path], section: "agent" }); } });
  } else if (row.section === "agent") {
    actions.push({ id: "to-human", icon: "user", label: W.switchHuman, onPress: () => { void stay.call(switchSection, { paths: [row.path], section: "human" }); } });
  }
  if (hasAgentPane) {
    actions.push(
      { id: "mark-log", icon: "scroll-text", label: W.markLog, onPress: () => { void stay.call(markKind, { paths: [row.path], kind: "record", marked: row.kind !== "record" }); } },
      { id: "mark-note", icon: "bot-message-square", label: W.markNote, onPress: () => { void stay.call(markKind, { paths: [row.path], kind: "audit", marked: row.kind !== "audit" }); } },
    );
  }
  actions.push({ id: "inspect", icon: "info", label: W.inspect, onPress: () => onInspect(row.path) });
  return actions;
}

const PaneBlock = component({
  id: "split-pane",
  name: ["分栏", "Split pane"],
  purpose: ["展示一个可收起分栏的文件列表、文件夹切换条与操作菜单。", "Shows one collapsible split pane with folder switcher, virtualized file tree, and options."],
  props: {
    listing: s.own<PaneListing>(),
    collapsed: s.flag(),
    forcedVisible: s.flag(),
    hasAgentPane: s.flag(),
    activeScope: s.own<string | null>(),
    sortOrder: s.own<SortOrder>(),
    search: s.text(),
    chosen: s.own<State<ReadonlySet<string>>>(),
    stay: s.own<Stay>(),
    engine: s.own<SplitEngine>(),
    onClearSearch: s.act<[]>(),
    onInspect: s.act<[string]>(),
  },
  words: W,
  role: "region",
  keys: [],
  states: { rest: ["展开", "Expanded"], collapsed: ["收起", "Collapsed"] },
}, ui => {
  const showOverflow = state(false);
  const openState = state(!ui.props.peek().collapsed);
  let lastCollapsed = ui.props.peek().collapsed;
  let syncing = false;
  ui.life.own(openState.subscribe(isOpen => {
    if (syncing) return;
    const wantCollapsed = !isOpen;
    if (wantCollapsed !== lastCollapsed) {
      const { listing, stay } = ui.props.peek();
      lastCollapsed = wantCollapsed;
      void stay.call(togglePane, { pane: listing.pane.id, collapsed: wantCollapsed });
    }
  }));
  return ({ listing, collapsed, forcedVisible, hasAgentPane, activeScope, sortOrder, search, chosen, stay, engine, onClearSearch, onInspect }) => {
    const pane = listing.pane;
    const paneTitle: Words = [pane.name.zh, pane.name.en];
    const visibleFolders = showOverflow.value ? listing.topFolders : listing.topFolders.slice(0, MAX_SWITCHER_CHIPS);
    const overflowCount = Math.max(0, listing.topFolders.length - MAX_SWITCHER_CHIPS);

    if (collapsed !== lastCollapsed) {
      lastCollapsed = collapsed;
      syncing = true;
      openState.value = !collapsed;
      syncing = false;
    }

    const orders: readonly [SortOrder, Words][] = [
      ["alphabetical", W.sortAlpha],
      ["alphabeticalReverse", W.sortAlphaRev],
      ["byModifiedTime", W.sortMod],
      ["byModifiedTimeReverse", W.sortModRev],
    ];

    const paneMenu = menu(() => [
      ...orders.map(([ord, label]) => ({
        id: `sort-${ord}`,
        label,
        section: "change" as const,
        checked: sortOrder === ord,
        onPress: () => { void stay.call(setSort, { pane: pane.id, sortOrder: ord }); },
      })),
      { id: "expand-all", label: W.expandAll, section: "change" as const, onPress: () => { void stay.call(expandAll, { pane: pane.id, collapsed: false }); } },
      { id: "collapse-all", label: W.collapseAll, section: "change" as const, onPress: () => { void stay.call(expandAll, { pane: pane.id, collapsed: true }); } },
      ...(hasAgentPane ? [
        { id: "toggle-logs", label: listing.hiddenLogs > 0 ? fill(W.showLogs, { n: listing.hiddenLogs }) : W.hideLogs, section: "open" as const, onPress: () => { void stay.call(toggleKindVisibility, { kind: "record", pane: pane.id }); } },
        { id: "toggle-notes", label: listing.hiddenAgentNotes > 0 ? fill(W.showNotes, { n: listing.hiddenAgentNotes }) : W.hideNotes, section: "open" as const, onPress: () => { void stay.call(toggleKindVisibility, { kind: "audit", pane: pane.id }); } },
      ] : []),
    ]);

    const paneTools: readonly ToolbarAction[] = [
      { id: "new-note", icon: "file-plus", label: W.newNote, onPress: () => { void stay.call(createInPane, { kind: "note", pane: pane.id }); } },
      { id: "pane-options", icon: "ellipsis", label: W.paneOptions, onPress: paneMenu },
    ];

    const emptyView: Child = search.trim()
      ? h(EmptyState, { reason: fill(W.emptySearch, { q: search.trim() }), kind: "filtered", primary: { label: W.clearFilter, onPress: onClearSearch } })
      : h(EmptyState, { reason: W.emptyPane });



    const switcher: Child = listing.topFolders.length > 0
      ? h(ActionRow, { label: W.switcherLabel }, [
        h(Button, {
          label: W.allFolders,
          tone: activeScope === null ? "main" : "quiet",
          onPress: () => { void stay.call(scopePane, { pane: pane.id, folder: null }); },
        }),
        ...visibleFolders.map(folder => h(Button, {
          key: folder,
          label: [folder, folder],
          tone: activeScope === folder ? "main" : "quiet",
          onPress: () => { void stay.call(scopePane, { pane: pane.id, folder: activeScope === folder ? null : folder }); },
        })),
        overflowCount > 0 && !showOverflow.value && h(Button, {
          label: fill(W.moreFolders, { n: overflowCount }),
          tone: "quiet",
          onPress: () => { showOverflow.value = true; },
        }),
      ])
      : null;

    const kindFoot: Child = (listing.hiddenLogs > 0 || listing.hiddenAgentNotes > 0) && hasAgentPane
      ? h(FootLine, {}, [
        listing.hiddenLogs > 0 && h(Button, {
          label: fill(W.showLogs, { n: listing.hiddenLogs }),
          onPress: () => { void stay.call(toggleKindVisibility, { kind: "record", pane: pane.id, visible: true }); },
        }),
        listing.hiddenAgentNotes > 0 && h(Button, {
          label: fill(W.showNotes, { n: listing.hiddenAgentNotes }),
          onPress: () => { void stay.call(toggleKindVisibility, { kind: "audit", pane: pane.id, visible: true }); },
        }),
      ])
      : null;

    return h(Disclosure, {
      title: paneTitle,
      summary: fill(W.countItems, { n: listing.rows.length }),
      open: openState,
      action: h(Toolbar, { label: W.paneToolsLabel, actions: paneTools }),
    }, [
      forcedVisible && h(AlertBar, { tone: "warn", text: W.forcedCatchAll }),
      switcher,
      list<SplitTreeRow>({
        label: paneTitle,
        place: `split-pane-${pane.id}`,
        rows: listing.rows,
        id: row => row.path,
        name: row => row.name,
        parent: row => row.parentPath,
        facts: [KIND_FACT],
        chosen,
        onOpen: row => { if (!row.folder) void engine.host?.openFile?.(row.path); },
        actions: row => rowActions(row, stay, hasAgentPane, onInspect),
        empty: emptyView,
      }),
      kindFoot,
    ]);
  };
});

export function drawSplitView(surface: Surface<Screen, Stay>, engine: SplitEngine, onlyPane?: PaneId): Child {
  surface.title(W.title);
  const { stay, ground, life } = surface;
  const search = state("");
  const chosen = state<ReadonlySet<string>>(new Set());
  const announce = state("");

  const panesLive = surface.live(panes);
  const placesLive = surface.live(places);
  const vaultRulesLive = surface.live(vaultRules);
  const deviceRulesLive = surface.live(deviceRules);
  const deviceStateLive = surface.live(deviceState);
  const layoutLive = surface.setting(settingLayout);

  const snap = derived(() => {
    void panesLive.value;
    void placesLive.value;
    void vaultRulesLive.value;
    void deviceRulesLive.value;
    void deviceStateLive.value;
    void layoutLive.value;
    return engine.snapshot(engine.context, search.value);
  });

  const handleInspect = async (path: string) => {
    const res = await stay.call(inspectPath, { path });
    const summary = res.out.summary;
    toast(ground, { key: `inspect:${path}`, text: [summary, summary] });
  };

  const openDialogSafe = (target: typeof dialogPaneManager | typeof dialogHistory) => {
    if (engine.context.has(screens)) {
      void engine.context.use(screens).open(target);
    } else if (target === dialogHistory) {
      void stay.call(openHistory, {});
    }
  };

  const Root = component({
    id: "split-root",
    name: W.title,
    purpose: ["分栏文件列表主界面：支持堆叠分栏、双列表、统一视图、虚拟滚动和键盘调整栏高。", "Main split view surface with stacked panes, two-list mode, unified view, virtualized tree, and keyboard resizing."],
    props: {},
    words: W,
    role: "none",
    keys: [],
    states: { rest: ["正常", "Normal"] },
  }, ui => () => {
    const current = snap.value;
    const listings = onlyPane ? current.listings.filter(item => item.pane.id === onlyPane) : current.listings;
    const selected = [...chosen.value];
    const outermost = outermostPaths(selected);

    const grows = listings.map(item => current.weights[item.pane.id] ?? (100 / Math.max(1, listings.length)));
    const folded = listings.map(item => Boolean(current.collapsed[item.pane.id]));
    const heads = listings.map(() => 36);
    const totalH = 600;
    const sizes = visiblePaneSizes({ grows, folded, heads, total: totalH });

    const resizeAt = (index: number, key: string, shiftKey: boolean) => {
      const delta = keyboardResizeDelta(key, shiftKey, totalH);
      if (!delta) return;
      const nextSizes = moveBoundary({ sizes, folded, index, delta });
      const nextWeights = toPercentWeights(nextSizes);
      if (!nextWeights) return;
      listings.forEach((item, idx) => {
        void stay.call(togglePane, { pane: item.pane.id, weight: Math.round(nextWeights[idx]! * 100) / 100 });
      });
      const a = Math.round(nextWeights[index] ?? 50);
      const b = Math.round(nextWeights[index + 1] ?? 50);
      announce.value = ui.say(fill(W.dividerMoved, { a, b }));
    };

    const degraded = (engine.host?.hookHealth ?? []).filter(h => h.status === "degraded");
    const filesOff = engine.host !== undefined && !engine.host.filesPluginEnabled;

    const tools: readonly ToolbarAction[] = [
      {
        id: "unified",
        icon: current.unified ? "rows-3" : "list-tree",
        label: current.unified ? W.split : W.unified,
        pressed: current.unified,
        onPress: () => { void stay.call(toggleUnified, { unified: !current.unified }); },
      },
      {
        id: "manage-panes",
        icon: "layout-panel-top",
        label: W.managePanes,
        onPress: () => openDialogSafe(dialogPaneManager),
      },
      {
        id: "history",
        icon: "history",
        label: W.history,
        onPress: () => openDialogSafe(dialogHistory),
      },
    ];

    const controls: Child[] = [
      h(PlainField, { label: W.search, placeholder: W.search, value: search, kind: "words" }),
    ];
    if (outermost.length > 0) {
      controls.push(
        h(ActionRow, { label: W.batchLabel }, [
          h(Chip, { label: fill(W.selectedCount, { n: outermost.length }) }),
          current.resolved.hasAgentPane && h(Button, {
            label: W.switchAgent,
            onPress: () => { void stay.call(switchSection, { paths: outermost, section: "agent" }); chosen.value = new Set(); },
          }),
          h(Button, {
            label: W.switchHuman,
            onPress: () => { void stay.call(switchSection, { paths: outermost, section: "human" }); chosen.value = new Set(); },
          }),
          current.resolved.hasAgentPane && h(Button, {
            label: W.markLog,
            onPress: () => { void stay.call(markKind, { paths: outermost, kind: "record", marked: true }); chosen.value = new Set(); },
          }),
          h(Button, {
            label: W.clearSelection,
            tone: "quiet",
            onPress: () => { chosen.value = new Set(); },
          }),
        ]),
      );
    }

    const bodyItems: Child[] = [];
    if (filesOff) bodyItems.push(h(AlertBar, { tone: "warn", text: W.filesOff }));
    if (degraded.length > 0) bodyItems.push(h(AlertBar, { tone: "ink", text: W.hookDegraded }));

    listings.forEach((listing, idx) => {
      bodyItems.push(
        h(PaneBlock, {
          key: listing.pane.id,
          listing,
          collapsed: folded[idx]!,
          forcedVisible: current.resolved.forcedVisible === listing.pane.id,
          hasAgentPane: current.resolved.hasAgentPane,
          activeScope: current.scope[listing.pane.id] ?? null,
          sortOrder: current.sortOrder[listing.pane.id] ?? "alphabetical",
          search: search.value,
          chosen,
          stay,
          engine,
          onClearSearch: () => { search.value = ""; },
          onInspect: path => { void handleInspect(path); },
        }),
      );
      if (idx < listings.length - 1 && !folded[idx] && !folded[idx + 1]) {
        const pct = Math.round(((sizes[idx] ?? 0) / Math.max(1, totalH)) * 100);
        bodyItems.push(
          h(Native, {
            key: `div-${listing.pane.id}`,
            mount: (hostEl: HTMLElement) => {
              const doc = ground.win.peek().document;
              const sep = doc.createElement("div");
              sep.className = "orbit-split-divider";
              sep.setAttribute("role", "separator");
              sep.setAttribute("aria-orientation", "horizontal");
              sep.setAttribute("aria-valuemin", "10");
              sep.setAttribute("aria-valuemax", "90");
              sep.setAttribute("aria-valuenow", String(pct));
              const sr = doc.createElement("span");
              sr.className = "orbit-split-sr-only";
              sr.id = `split-div-${listing.pane.id}`;
              sr.textContent = ui.say(W.dividerLabel);
              sep.setAttribute("aria-labelledby", sr.id);
              const line = doc.createElement("span");
              line.className = "orbit-split-divider-line";
              sep.append(sr, line);
              const syncInert = () => {
                const blocked = Boolean(doc.querySelector(".orbit-layer, .modal-container"));
                sep.tabIndex = blocked ? -1 : 0;
                sep.inert = blocked;
              };
              syncInert();
              const stopKey = life.on(sep, "keydown", (ev: KeyboardEvent) => {
                if (keyboardResizeDelta(ev.key, ev.shiftKey, totalH)) {
                  ev.preventDefault();
                  resizeAt(idx, ev.key, ev.shiftKey);
                }
              });
              hostEl.replaceChildren(sep);
              return () => {
                stopKey();
                sep.remove();
              };
            },
          }),
        );
      }
    });

    bodyItems.push(
      h(Native, {
        key: "split-live-region",
        mount: (hostEl: HTMLElement) => {
          const doc = ground.win.peek().document;
          const live = doc.createElement("span");
          live.className = "orbit-split-sr-only";
          live.setAttribute("role", "status");
          live.setAttribute("aria-live", "polite");
          live.textContent = announce.peek();
          const stopAnnounce = announce.subscribe(text => { live.textContent = text; });
          hostEl.replaceChildren(live);
          return () => {
            stopAnnounce();
            live.remove();
          };
        },
      }),
    );

    const stats = current.stats;
    const foot = h(FootLine, {}, [
      sentence(fill(W.statsLine, {
        h: stats.humanCount,
        a: stats.agentCount,
        l: stats.logCount,
        n: stats.agentNoteCount,
        x: stats.hiddenCount,
      }), {}),
    ]);

    return h(Page, {
      title: W.title,
      tools: h(Toolbar, { label: W.toolsLabel, actions: tools }),
      controls,
      foot,
    }, bodyItems);
  });

  return h(Root, {});
}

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

    return h(Page, { title: W.managePanes }, [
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
      h(ActionRow, { label: W.addPane }, [
        h(PlainField, { label: W.paneName, placeholder: W.paneName, value: newName, kind: "words" }),
        h(Button, {
          label: W.addPane,
          onPress: () => {
            const label = newName.value.trim();
            if (!label) return;
            newName.value = "";
            void stay.call(updatePane, { action: "create", name: { zh: label, en: label }, section: "human" });
          },
        }),
      ]),
    ]);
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
    return h(Page, { title: W.history }, [
      h(AlertBar, { tone: "ink", text: W.historyNote }),
      h(ActionRow, { label: W.saveSnapshot }, [
        h(PlainField, { label: W.snapshotName, placeholder: W.snapshotName, value: snapName, kind: "words" }),
        h(Button, {
          label: W.saveSnapshot,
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
    ]);
  });

  return h(DialogBody, {});
}

export function statusSettingsLines(engine: SplitEngine): Lines {
  return (stay, show) => {
    const emit = () => {
      const snap = engine.snapshot(engine.context);
      const { humanCount, agentCount, logCount, agentNoteCount, hiddenCount } = snap.stats;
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
      show(lines);
    };
    emit();
    const stops = [
      stay.live(panes, {}, emit),
      stay.live(places, {}, emit),
      stay.live(vaultRules, {}, emit),
      stay.live(deviceRules, {}, emit),
      stay.live(deviceState, {}, emit),
    ];
    return () => { for (const stop of stops) stop(); };
  };
}

export function mountSplitView(screen: Screen, stay: Stay, engine: SplitEngine, onlyPane?: PaneId): void {
  mount(screen, stay, surface => drawSplitView(surface, engine, onlyPane));
}

export function mountPaneManager(screen: Screen, stay: Stay, engine: SplitEngine): void {
  mount(screen, stay, surface => drawPaneManagerDialog(surface, engine));
}

export function mountHistoryDialog(screen: Screen, stay: Stay, engine: SplitEngine): void {
  mount(screen, stay, surface => drawHistoryDialog(surface, engine));
}
