import {
  dialogPaneManager, expandAll, KIND_ICONS, scopePane, setSort, settingDeviceRules, settingHiddenExceptions, settingHiddenExtensions,
  settingHiddenSection, settingLayout, settingNewestFirst, settingSectionProperty, settingShowHidden, settingShowRecords, splitChangedSignal, toggleKindVisibility, togglePane, toggleUnified,
  type AgentItemKind, type NativeLists, type PaneConfig, type PaneId, type SplitHostAdapter,
} from "../../contracts/split.ts";
import type { Stay } from "../../kernel/index.ts";
import { parentOf } from "../../shared/paths.ts";
import { h, mount, state, toast, type IconChoice, type Line, type Screens, type Words } from "../../ui/index.ts";
import type { SplitEngine } from "./engine.ts";
import { hearsOf } from "./hears.ts";
import { revealKey, visibilityOf } from "./hidden.ts";
import { membership } from "./membership.ts";
import { dateKey } from "./newest.ts";
import { keyboardResizeDelta, moveBoundary, toPercentWeights } from "./panes.ts";
import { foldersOf, PaneHead, sortMenu, type HeadShows } from "./strip.ts";
import { WaitingMoves } from "./waiting.ts";

type Layout = ReturnType<SplitEngine["readDeviceState"]>;
type Lists = ReturnType<NativeLists["attach"]>;
type Includes = Parameters<NativeLists["attach"]>[2];

const SHOW_KIND: Readonly<Record<AgentItemKind, Words>> = {
  record: ["显示 Agent 日志", "Show Agent logs"], audit: ["显示 Agent 笔记", "Show Agent notes"],
};

function controls(engine: SplitEngine, ui: Screens, actor: () => Stay, panes: readonly PaneConfig[], all: readonly PaneConfig[], primary: PaneId, source: NativeLists, lists: Lists, includes: Includes) {
  const { host } = ui, { context } = engine, { follows } = source;
  const items = lists.panes.map((list, i) => {
    const { head, body, show, unfoldAll } = list, pane = panes[i]!, { id } = pane;
    const shows = state<HeadShows>({ open: true, folders: [], scope: null, bare: false });
    const manager = () => ui.open(dialogPaneManager);
    const revealed = (kind: AgentItemKind, on: PaneId | null) => engine.readDeviceState(context).reveals.includes(revealKey(kind, on, null));
    const options = (): readonly Line[] => [
      { id: "sort", section: "open", label: ["排序方式", "Sort by"], icon: "arrow-up-down", onPress: sortMenu(() => list.order, order => actor().call(setSort, { pane: id, order })) },
      { id: "expand", section: "open", label: ["全部展开", "Expand all"], icon: "unfold-vertical", onPress: () => actor().call(expandAll, { pane: id, open: true }) },
      { id: "collapse", section: "open", label: ["全部收起", "Collapse all"], icon: "fold-vertical", onPress: () => actor().call(expandAll, { pane: id, open: false }) },
      ...follows ? [{ id: "follow", section: "open", label: ["自动定位当前文件", "Auto-reveal current file"], icon: "gallery-vertical", checked: follows.on, onPress: follows.toggle } as const] : [],
      ...pane.section === "human" && panes.some(p => p.section === "agent") ? (["record", "audit"] as const).map(kind => {
        const everywhere = revealed(kind, null), checked = everywhere || revealed(kind, id);
        return {
          id: kind, section: "change" as const, label: SHOW_KIND[kind], icon: KIND_ICONS[kind], checked,
          onPress: () => actor().call(toggleKindVisibility, { kind, visible: !checked, ...!everywhere && { pane: id } }),
        };
      }) : [],
      { id: "manage", label: ["管理分栏", "Manage panes"], icon: "panels-top-left", onPress: manager },
      { id: "unify", label: ["合为一个列表", "Use one list"], icon: "list", onPress: () => actor().call(toggleUnified, {}) },
    ];
    const title = mount(host, head, () => h(PaneHead, {
      name: [pane.name.zh, pane.name.en], shows: shows.value, options,
      onFold: open => actor().call(togglePane, { pane: id, collapsed: !open }),
      onScope: folder => actor().call(scopePane, { pane: id, folder }),
    }));
    const bar = head.ownerDocument.createElement("div");
    bar.setAttribute("role", "separator");
    head.id = "orbit-split-head-" + id;
    const toggle = title.element.querySelector("button");
    let stopTitle: (() => void) | undefined;
    if (toggle) {
      toggle.id ||= "orbit-split-toggle-" + id;
      bar.setAttribute("aria-labelledby", toggle.id);
      stopTitle = host.language.subscribe(lang => { toggle.title = lang === "zh" ? pane.name.zh : pane.name.en; });
    }
    bar.setAttribute("aria-orientation", "horizontal");
    bar.tabIndex = 0;
    const announcement = head.ownerDocument.createElement("span");
    announcement.setAttribute("aria-live", "polite");
    announcement.className = "orbit-split-height";
    head.before(bar, announcement);
    const resize = () => {
      const sizes = items.map(x => x.body.clientHeight), total = sizes.reduce((a, b) => a + b);
      const hidden = sizes.map(h => !h);
      return (delta: number, save: boolean) => {
        const next = moveBoundary({ sizes, folded: hidden, index: i - 1, delta, min: Math.min(80, total / (sizes.length + 1)) });
        const weights: Record<string, number> = {};
        toPercentWeights(next)?.forEach((weight, n) => {
          if (hidden[n]) return;
          items[n]!.body.style.setProperty("--orbit-share", String(weight));
          weights[panes[n]!.id] = weight;
        });
        const percent = Math.round(100 * next.slice(0, i).reduce((a, b) => a + b, 0) / total);
        bar.setAttribute("aria-valuenow", String(percent));
        if (save) {
          announcement.textContent = host.language.value === "zh" ? `上方占 ${percent}%` : `Above: ${percent}%`;
          void actor().call(togglePane, { pane: id, weights });
        }
      };
    };
    const blocked = () => host.front(head.ownerDocument.defaultView!).dialog;
    bar.onkeydown = e => {
      const delta = keyboardResizeDelta(e.key, e.shiftKey, head.parentElement!.clientHeight);
      if (!delta || blocked()) return;
      e.preventDefault();
      e.stopPropagation();
      resize()(delta, true);
    };
    bar.onpointerdown = e => {
      if (e.button || blocked()) return;
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      const drag = resize();
      bar.onpointermove = p => drag(p.clientY - e.clientY, false);
      bar.onpointerup = p => drag(p.clientY - e.clientY, true);
      bar.onpointercancel = () => drag(0, false);
      bar.onlostpointercapture = () => { bar.onpointermove = bar.onpointerup = bar.onpointercancel = null; };
    };
    return { title, stopTitle, shows, bar, head, body, show, unfoldAll };
  });
  const firstItem = items[0];
  const waitingHost = firstItem ? firstItem.head.ownerDocument.createElement("div") : null;
  if (waitingHost && firstItem) {
    waitingHost.className = "orbit-split-waiting";
    firstItem.bar.before(waitingHost);
  }
  const waiting = waitingHost ? mount(host, waitingHost, () => h(WaitingMoves, { watch: engine.context, actor, screens: ui })) : null;
  let folders: readonly (readonly IconChoice[])[] = [];
  return {
    update(layout: Layout, regroup: boolean) {
      if (regroup) folders = panes.map(pane => foldersOf(pane, all, source.root, includes));
      let first = true;
      items.forEach(({ bar, shows, head, body, show }, i) => {
        const { id } = panes[i]!, wanted = layout.scope[id], scope = folders[i]!.some(folder => folder.id === wanted) ? wanted! : null;
        show({ folder: scope, order: layout.sortOrder[id] ?? null });
        const folded = Boolean(layout.collapsed[id]), away = id !== primary && body.hasAttribute("data-empty"), open = !folded && !away;
        head.hidden = body.hidden = away;
        body.toggleAttribute("data-folded", folded);
        body.style.setProperty("--orbit-share", String(layout.weights[id] ?? 100 / panes.length));
        shows.value = { open, folders: folders[i]!, scope, bare: scope !== null && !source.find(scope)?.children?.some(item => includes(id, item)) };
        bar.hidden = first || !open;
        if (open) first = false;
      });
    },
    unfoldAll: (id: PaneId, open: boolean, breathe: () => Promise<boolean>) => items[panes.findIndex(p => p.id === id)]?.unfoldAll(open, breathe),
    close() { waiting?.end(); waitingHost?.remove(); for (const item of items) { item.stopTitle?.(); item.title.end(); } lists.close(); },
  };
}

export function mountSidebar(engine: SplitEngine, ui: Screens, explorer: NonNullable<SplitHostAdapter["explorer"]>) {
  const { context, classifier } = engine;
  let actor: Stay | undefined;
  const person = () => actor ??= ui.stay(context.signal);
  let refresh: ((all: boolean, paths?: readonly string[], metadata?: boolean) => void) | undefined, warned = false;
  const unavailable = (filesOff = false) => {
    if (!warned) toast(ui.here, { key: "split", tone: "warn", text: filesOff
      ? ["请先启用 Obsidian 的文件列表，再使用分栏。", "Enable Files in Obsidian to use split view."]
      : ["分栏不可用，已保留 Obsidian 的原有文件列表。", "Split view is unavailable, so Obsidian’s Files list is unchanged."] });
    warned = true;
  };
  context.hear(splitChangedSignal, ({ reason, paths }) =>
    refresh?.(reason !== "unified" && (paths === "all" || reason !== "place" && reason !== "kind"),
      paths === "all" || reason === "unified" ? [] : paths, reason === "kind"));
  context.defer(context.settings([settingLayout, settingHiddenExtensions, settingHiddenExceptions, settingHiddenSection,
    settingDeviceRules, settingNewestFirst, settingSectionProperty, settingShowHidden, settingShowRecords], () => refresh?.(true)));
  const hears = hearsOf(engine, person, ui), unfolding = new Map<PaneId, object>();
  let active: ReturnType<typeof controls> | undefined;
  let flushDraw: (() => Promise<void>) | undefined;
  context.defer(explorer(source => {
    let lists: Lists | undefined, masks: ReturnType<typeof membership> | undefined;
    let rebuild = true, previous = "", ended = false;
    let changes = new Map<string, boolean>();
    const breathe = async () => { await context.work.breathe(); return !ended && !rebuild; };
    const draw = async () => {
      if (ended) return;
      const layout = engine.readDeviceState(context), mode = context.setting(settingLayout);
      const signature = JSON.stringify([layout.localHidden, layout.reveals]);
      if (layout.unified || mode === "single") {
        ui.noticeSurface?.("split", "split.explorer", false);
        active?.close();
        active = lists = masks = undefined;
        return;
      }
      engine.syncClassifier(context);
      let regroup = false;
      if (rebuild || !active || !masks || !lists || previous !== signature) {
        rebuild = false;
        previous = signature;
        changes.clear();
        const resolved = engine.resolve(context), vis = engine.visibility(context, resolved);
        const panes = resolved.visible;
        const ids = panes.map(p => p.id);
        const byDate = context.setting(settingNewestFirst);
        let first: Set<string> | undefined = new Set([""]);
        const next = membership(ids, ({ path, children }) => {
          const folder = !!children, section = classifier.sectionOf(path, folder), kind = folder ? null : classifier.kindOf(path);
          if (!folder) classifier.forgetPath(path);
          const id = resolved.paneFor(path, section, folder);
          const owner = visibilityOf(path, folder, section, kind, id, vis).visible ? id : null;
          if (first && (owner !== resolved.catchAllId || byDate && dateKey(path.slice(path.lastIndexOf("/") + 1)))) first.add(parentOf(path));
          return owner;
        });
        if (!await next.scan(source.root, breathe) || ended) return;
        active?.close();
        masks = next;
        lists = source.attach(ids, resolved.catchAllId, next.includes, hears);
        active = controls(engine, ui, person, panes, resolved.all, resolved.catchAllId, source, lists, next.includes);
        lists.refresh(first);
        first = undefined;
        regroup = true;
      }
      if (changes.size) {
        const pending = changes;
        changes = new Map();
        const dirty = await masks.changed(pending, source.find, breathe);
        if (!dirty || ended) return;
        if (dirty.size) lists.refresh(dirty);
        regroup ||= dirty.has("");
      }
      active.update(engine.readDeviceState(context), regroup);
    };
    refresh = (all, paths, metadata = false) => {
      rebuild ||= all;
      for (const path of paths ?? []) changes.set(path, metadata && changes.get(path) !== false);
      context.work.once("sidebar", "soon", async () => {
        try { await draw(); }
        catch (error) {
          active?.close();
          lists?.close();
          active = lists = masks = undefined;
          ui.host.report(error);
          unavailable();
        }
      });
    };
    flushDraw = async () => {
      if (ended) return;
      rebuild = true;
      await draw();
    };
    refresh(true);
    return () => { ended = true; refresh = undefined; flushDraw = undefined; ui.noticeSurface?.("split", "split.explorer", false); active?.close(); active = undefined; };
  }, unavailable));
  return {
    async flush() {
      await flushDraw?.();
    },
    async unfoldAll(pane: PaneId, open: boolean) {
      const mine = {}, on = active;
      unfolding.set(pane, mine);
      return on?.unfoldAll(pane, open, async () => {
        await context.work.breathe();
        return active === on && unfolding.get(pane) === mine;
      });
    },
  };
}
