import {
  dialogPaneManager, settingDeviceRules, settingHiddenExceptions, settingHiddenExtensions, settingHiddenSection,
  settingLayout, settingSectionProperty, settingShowHidden, splitChangedSignal, toggleKindVisibility, togglePane, toggleUnified,
  type NativeLists, type PaneConfig, type SplitHostAdapter,
} from "../../contracts/split.ts";
import type { Stay } from "../../kernel/index.ts";
import { parentOf } from "../../shared/paths.ts";
import { Button, h, menu, mount, state, toast, UnfoldingAction, type Screens } from "../../ui/index.ts";
import type { SplitEngine } from "./engine.ts";
import { visibilityOf } from "./hidden.ts";
import { membership } from "./membership.ts";
import { keyboardResizeDelta, moveBoundary, toPercentWeights } from "./panes.ts";

type Layout = ReturnType<SplitEngine["readDeviceState"]>;
type Lists = ReturnType<NativeLists["attach"]>;

function controls(ui: Screens, actor: () => Stay, panes: readonly PaneConfig[], lists: Lists) {
  const { host } = ui;
  const items = lists.panes.map(({ head, body, collapse }, i) => {
    const pane = panes[i]!, folded = state(false);
    const manager = () => ui.open(dialogPaneManager);
    const options = menu([
      { id: "manage", label: ["管理分栏", "Manage panes"], icon: "panels-top-left", onPress: manager },
      { id: "collapse", label: ["全部收起", "Collapse all"], icon: "fold-vertical", onPress: collapse },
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
    bar.setAttribute("aria-label", host.language.value === "zh" ? pane.name.zh : pane.name.en);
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
    return { title, folded, bar, body };
  });
  return {
    update(layout: Layout) {
      let first = true;
      items.forEach(({ bar, folded, body }, i) => {
        const id = panes[i]!.id;
        folded.value = Boolean(layout.collapsed[id]);
        body.toggleAttribute("data-folded", folded.value);
        body.style.setProperty("--orbit-share", String(layout.weights[id] ?? 100 / panes.length));
        const open = !folded.value && !body.hasAttribute("data-empty");
        bar.hidden = first || !open;
        if (open) first = false;
      });
    },
    close() { for (const item of items) item.title.end(); lists.close(); },
  };
}

export function mountSidebar(engine: SplitEngine, ui: Screens, explorer: NonNullable<SplitHostAdapter["explorer"]>) {
  const { context, classifier } = engine;
  let actor: Stay | undefined;
  const person = () => actor ??= ui.stay(context.signal);
  let refresh: ((all: boolean, paths?: readonly string[]) => void) | undefined, warned = false;
  const unavailable = (filesOff = false) => {
    if (!warned) toast(ui.here, { key: "split", tone: "warn", text: filesOff
      ? ["请先启用 Obsidian 的文件列表，再使用分栏。", "Enable Files in Obsidian to use split view."]
      : ["分栏不可用，已保留 Obsidian 的原有文件列表。", "Split view is unavailable, so Obsidian’s Files list is unchanged."] });
    warned = true;
  };
  context.hear(splitChangedSignal, ({ reason, paths }) =>
    refresh?.(reason !== "unified" && (reason !== "place" || paths === "all"), paths === "all" || reason === "unified" ? [] : paths));
  context.defer(context.settings([settingLayout, settingHiddenExtensions, settingHiddenExceptions, settingHiddenSection,
    settingDeviceRules, settingSectionProperty, settingShowHidden], () => refresh?.(true)));
  context.defer(explorer(source => {
    let active: ReturnType<typeof controls> | undefined, lists: Lists | undefined, masks: ReturnType<typeof membership> | undefined;
    let rebuild = true, previous = "", ended = false;
    const changes = new Set<string>();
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
        const panes = resolved.visible.filter(p => mode !== "lists" || p.id === resolved.catchAllId || p.id === resolved.agentPaneId);
        const ids = panes.map(p => p.id);
        const next = membership(ids, ({ path, children }) => {
          const folder = !!children, section = classifier.sectionOf(path, folder), kind = folder ? null : classifier.kindOf(path);
          if (!folder) classifier.forgetPath(path);
          const id = mode === "lists" ? (section === "agent" && resolved.agentPaneId || resolved.catchAllId) : resolved.paneFor(path, section, folder);
          return visibilityOf(path, folder, section, kind, id, vis).visible ? id : null;
        });
        if (!await next.scan(source.root, breathe) || ended) return;
        active?.close();
        masks = next;
        lists = source.attach(ids, next.includes);
        active = controls(ui, person, panes, lists);
        lists.refresh();
      }
      if (changes.size) {
        const dirty = new Set<string>();
        const pending = [...changes];
        changes.clear();
        for (const path of pending) {
          const item = source.find(path);
          if (item?.children) {
            if (!await masks.scan(item, breathe, dirty) || ended) return;
          } else if (item) masks.refresh(item);
          let parent = parentOf(path);
          dirty.add(parent);
          while (parent) {
            const folder = source.find(parent);
            if (folder && !masks.refresh(folder)) break;
            parent = parentOf(parent);
            dirty.add(parent);
          }
        }
        lists.refresh(dirty);
      }
      active.update(engine.readDeviceState(context));
    };
    refresh = (all, paths) => {
      rebuild ||= all;
      for (const path of paths ?? []) changes.add(path);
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
    return () => { ended = true; refresh = undefined; active?.close(); };
  }, unavailable));
}
