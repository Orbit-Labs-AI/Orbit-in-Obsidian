import {
  dialogPaneManager, expandAll, settingDeviceRules, settingHiddenExceptions, settingHiddenExtensions, settingHiddenSection,
  settingLayout, settingSectionProperty, settingShowHidden, splitChangedSignal, toggleKindVisibility, togglePane, toggleUnified,
  type NativeLists, type PaneConfig, type PaneId, type SplitHostAdapter,
} from "../../contracts/split.ts";
import type { Stay } from "../../kernel/index.ts";
import { parentOf } from "../../shared/paths.ts";
import { Button, h, menu, mount, state, toast, UnfoldingAction, type Screens } from "../../ui/index.ts";
import type { SplitEngine } from "./engine.ts";
import { hearsOf } from "./hears.ts";
import { visibilityOf } from "./hidden.ts";
import { membership } from "./membership.ts";
import { keyboardResizeDelta, moveBoundary, toPercentWeights } from "./panes.ts";

type Layout = ReturnType<SplitEngine["readDeviceState"]>;
type Lists = ReturnType<NativeLists["attach"]>;

function controls(ui: Screens, actor: () => Stay, panes: readonly PaneConfig[], lists: Lists) {
  const { host } = ui;
  const items = lists.panes.map(({ head, body, show, unfoldAll }, i) => {
    const pane = panes[i]!, folded = state(false);
    const manager = () => ui.open(dialogPaneManager);
    const options = menu([
      { id: "manage", label: ["管理分栏", "Manage panes"], icon: "panels-top-left", onPress: manager },
      { id: "collapse", label: ["全部收起", "Collapse all"], icon: "fold-vertical", onPress: () => actor().call(expandAll, { pane: pane.id, open: false }) },
      ...pane.section === "human" && panes.some(p => p.section === "agent") ? (["record", "audit"] as const).map(kind => ({
        id: kind, label: (kind === "record" ? ["显示或收起 Agent 日志", "Show or hide Agent logs"] : ["显示或收起 Agent 笔记", "Show or hide Agent notes"]) as [string, string],
        onPress: () => actor().call(toggleKindVisibility, { kind, pane: pane.id }),
      })) : [],
      { id: "unify", label: ["合为一个列表", "Use one list"], icon: "list", onPress: () => actor().call(toggleUnified, {}) },
    ]);
    const title = mount(host, head, () => [
      h(Button, { label: [pane.name.zh, pane.name.en], icon: folded.value ? "chevron-right" : "chevron-down",
        onPress: () => body.hasAttribute("data-empty") ? manager() : actor().call(togglePane, { pane: pane.id }) }),
      h(UnfoldingAction, { label: ["分栏选项", "Pane options"], words: "icon", icon: "ellipsis", onPress: options }),
    ]);
    const bar = head.ownerDocument.createElement("div");
    bar.setAttribute("role", "separator");
    head.id = "orbit-split-head-" + pane.id;
    bar.setAttribute("aria-labelledby", head.id);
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
          void actor().call(togglePane, { pane: pane.id, weights });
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
    return { title, folded, bar, body, show, unfoldAll };
  });
  return {
    update(layout: Layout) {
      let first = true;
      items.forEach(({ bar, folded, body, show }, i) => {
        const id = panes[i]!.id;
        show({ folder: layout.scope[id] ?? null, order: layout.sortOrder[id] ?? null });
        folded.value = Boolean(layout.collapsed[id]);
        body.toggleAttribute("data-folded", folded.value);
        body.style.setProperty("--orbit-share", String(layout.weights[id] ?? 100 / panes.length));
        const open = !folded.value && !body.hasAttribute("data-empty");
        bar.hidden = first || !open;
        if (open) first = false;
      });
    },
    unfoldAll: (id: PaneId, open: boolean, breathe: () => Promise<boolean>) => items[panes.findIndex(p => p.id === id)]?.unfoldAll(open, breathe),
    close() { for (const item of items) item.title.end(); lists.close(); },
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
    settingDeviceRules, settingSectionProperty, settingShowHidden], () => refresh?.(true)));
  const hears = hearsOf(engine, person), unfolding = new Map<PaneId, object>();
  let active: ReturnType<typeof controls> | undefined;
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
        active?.close();
        active = lists = masks = undefined;
        return;
      }
      engine.syncClassifier(context);
      if (rebuild || !active || !masks || !lists || previous !== signature) {
        rebuild = false;
        previous = signature;
        changes.clear();
        const resolved = engine.resolve(context), vis = engine.visibility(context, resolved);
        const panes = resolved.visible;
        const ids = panes.map(p => p.id);
        let first: Set<string> | undefined = new Set([""]);
        const next = membership(ids, ({ path, children }) => {
          const folder = !!children, section = classifier.sectionOf(path, folder), kind = folder ? null : classifier.kindOf(path);
          if (!folder) classifier.forgetPath(path);
          const id = resolved.paneFor(path, section, folder);
          const owner = visibilityOf(path, folder, section, kind, id, vis).visible ? id : null;
          if (owner !== resolved.catchAllId) first?.add(parentOf(path));
          return owner;
        });
        if (!await next.scan(source.root, breathe) || ended) return;
        active?.close();
        masks = next;
        lists = source.attach(ids, resolved.catchAllId, next.includes, hears);
        active = controls(ui, person, panes, lists);
        lists.refresh(first);
        first = undefined;
      }
      if (changes.size) {
        const pending = changes;
        changes = new Map();
        const dirty = await masks.changed(pending, source.find, breathe);
        if (!dirty || ended) return;
        if (dirty.size) lists.refresh(dirty);
      }
      active.update(engine.readDeviceState(context));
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
    refresh(true);
    return () => { ended = true; refresh = undefined; active?.close(); active = undefined; };
  }, unavailable));
  return {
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
