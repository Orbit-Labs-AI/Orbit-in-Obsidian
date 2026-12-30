import {
  PluginSettingTab,
  setIcon,
  type App,
  type Plugin,
  type Setting,
  type SettingDefinitionGroup,
  type SettingDefinitionItem,
  type SettingDefinitionPage,
  type SettingDefinitionRender,
  type SettingGroup,
  type SettingGroupItem,
} from "obsidian";
import type { SettingsTab, TabGroup, TabPage, TabRow } from "../../contracts/config.ts";
import type { GuideHelp } from "../../shared/guide/index.ts";

type SettingManager = {
  open(): void;
  openTabById(id: string): void;
  openPagePath?(tabId: string, path: readonly string[], keepTab?: boolean): unknown;
  scrollToDefinition?(tab: PluginSettingTab, def: unknown): void;
  removeSettingTab?(tab: PluginSettingTab): void;
  readonly containerEl?: HTMLElement;
  pageStack?: readonly { readonly page?: {
    title: string;
    readonly tab: PluginSettingTab;
    readonly pagePath: readonly string[];
    readonly containerEl: HTMLElement;
    readonly titlebarEl: HTMLElement;
  } }[];
};

type ExtendedRenderDef = SettingDefinitionRender & { id?: string };
type ExtendedPageDef = SettingDefinitionPage & { id?: string; icon?: string };
type ExtendedGroupDef = SettingDefinitionGroup & { id?: string };

export interface SettingsTabController extends SettingsTab {
  readonly tab: PluginSettingTab;
  readonly activeCount: () => number;
  dispose(): void;
}

const isPage = (row: TabRow | TabPage): row is TabPage => "groups" in row;

type RenderedItem = { readonly type?: string; readonly def?: ExtendedPageDef; readonly setting?: Setting & { setIcon?(name: string): void } };
type RenderedGroup = { readonly children?: readonly RenderedItem[] };

function isRenderedItem(value: unknown): value is RenderedItem {
  if (typeof value !== "object" || value === null) return false;
  return (!("type" in value) || typeof value.type === "string")
    && (!("def" in value) || typeof value.def === "object" && value.def !== null)
    && (!("setting" in value) || typeof value.setting === "object" && value.setting !== null);
}

function isRenderedGroup(value: unknown): value is RenderedGroup {
  if (typeof value !== "object" || value === null) return false;
  return !("children" in value) || Array.isArray(value.children) && value.children.every(isRenderedItem);
}

/** What Obsidian drew of the definitions it read, in a field its typings leave out. */
function renderedGroupsOf(tab: object): readonly RenderedGroup[] {
  const items: unknown = Reflect.get(tab, "renderedItems");
  return Array.isArray(items) ? items.filter(isRenderedGroup) : [];
}

function containingPage(groups: readonly TabGroup[], target: string, path: readonly string[] = []): readonly string[] | undefined {
  for (const group of groups) for (const item of group.rows) {
    if (item.id === target) return path;
    if (!isPage(item)) continue;
    const found = containingPage(item.groups, target, [...path, item.id]);
    if (found) return found;
  }
}

export function createObsidianSettingsTab(
  app: App,
  plugin: Plugin,
  options: {
    readonly name?: string;
    readonly icon?: string;
    readonly device: SettingsTab["device"];
    readonly guide?: GuideHelp | undefined;
    readonly language?: (() => "zh" | "en") | undefined;
    /** The interface's own unfolding hint for a control that stands outside its tree; its stop is called when the tab is drawn again. */
    readonly hint?: ((element: HTMLElement, text: () => string) => () => void) | undefined;
    readonly whenShown?: ((open: boolean) => void) | undefined;
  },
): SettingsTabController {
  let currentGroups: readonly TabGroup[] = [];
  let registered = false;
  let disposed = false;
  let shown = false;
  const tellShown = (next: boolean) => {
    if (shown === next) return;
    shown = next;
    options.whenShown?.(next);
  };
  type Standing = { readonly draw: TabRow["draw"]; readonly nodes: readonly Node[]; readonly stop: () => void };
  const active = new Map<HTMLElement, Standing>(), hints = new Set<() => void>();
  let signNumber = 0;
  /** Obsidian empties every row before it draws it again. During an update a row that is drawn by the same `draw` gets its own elements back, with its state. */
  let left: Map<HTMLElement, Standing> | null = null;
  const defsById = new Map<string, ExtendedPageDef | ExtendedRenderDef>();

  const end = (stop: () => void) => {
    try { stop(); } catch (error) { console.error(error); }
  };

  const dropHints = () => {
    for (const stop of hints) end(stop);
    hints.clear();
  };

  const drainActive = () => {
    const all = [...active.values()];
    active.clear();
    for (const { stop } of all) end(stop);
  };

  const update = () => {
    if (left) return;
    dropHints();
    const doc = tab.containerEl.ownerDocument, focused = doc.activeElement;
    const open = (manager()?.pageStack ?? []).flatMap(({ page }) => page?.tab === tab ? [page] : []);
    const positions = [tab.containerEl, ...open.map(page => page.containerEl)].map(el => ({ el, top: el.scrollTop }));
    left = new Map();
    try {
      tab.update();
    } finally {
      const gone = left;
      left = null;
      for (const { stop } of gone.values()) end(stop);
    }
    if ((manager()?.pageStack?.length ?? 0) === 0) paintIcons();
    for (const page of open) {
      const id = page.pagePath.at(-1);
      const def = id && defsById.get(id);
      if (!def || !("type" in def) || def.type !== "page" || page.title === def.name) continue;
      page.title = def.name;
      const title = page.titlebarEl.querySelector<HTMLElement>(".setting-page-title");
      if (title) title.textContent = def.name;
    }
    for (const { el, top } of positions) if (el.scrollTop !== top) el.scrollTop = top;
    if (focused instanceof (doc.defaultView ?? window).HTMLElement && focused.isConnected && doc.activeElement !== focused) focused.focus({ preventScroll: true });
  };

  const paintIcons = () => {
    for (const group of renderedGroupsOf(tab)) {
      for (const child of group.children ?? []) {
        if (child.type === "def" && child.def?.type === "page" && child.def.icon && typeof child.setting?.setIcon === "function") {
          child.setting.setIcon(child.def.icon);
        }
      }
    }
  };

  /** The heading with what belongs to it. Obsidian itself takes only the words of a heading. */
  const head = (group: SettingGroup, { heading, says, scope }: TabGroup) => {
    if (!heading || !says && !scope) return;
    const view = group.listEl.ownerDocument, all = view.createDocumentFragment();
    for (const [name, words] of [["title", heading], ["scope", scope], ["says", says]] as const) {
      if (!words) continue;
      const one = view.createElement("span");
      one.className = "orbit-settings-heading-" + name;
      one.textContent = words;
      all.append(one);
    }
    group.setHeading(all);
  };

  let validatingIds = false;

  const toItem = (row: TabRow | TabPage, group?: TabGroup): SettingGroupItem => {
    if (isPage(row)) {
      let built: SettingDefinitionGroup[] | undefined;
      const def: ExtendedPageDef = {
        type: "page",
        id: row.id,
        ...(row.icon ? { icon: row.icon } : {}),
        name: row.name,
        desc: row.desc,
        displayValue: () => row.value(),
        status: () => (row.warns() ? "warning" : null),
        visible: () => row.shown(),
        get items(): SettingDefinitionItem[] {
          if (validatingIds) return [];
          return built ??= row.groups.map(one => toGroup(one));
        },
      };
      defsById.set(row.id, def);
      return def;
    }
    const def: ExtendedRenderDef = {
      id: row.id,
      name: row.name,
      desc: row.desc,
      aliases: [...row.aliases],
      searchable: row.searchable,
      visible: () => row.shown(),
      render: (setting: Setting, around: SettingGroup) => {
        if (group && around) head(around, group);
        const withNoInfo = setting as Setting & { setNoInfo?: () => Setting };
        if (typeof withNoInfo.setNoInfo === "function") withNoInfo.setNoInfo();
        else setting.infoEl.style.display = "none";
        setting.setClass("orbit-settings-row");
        setting.settingEl.classList.add("orbit");
        setting.controlEl.classList.add("orbit");
        const into = setting.controlEl, before = left?.get(into);
        let standing: Standing;
        if (before && before.draw === row.draw) {
          left!.delete(into);
          into.append(...before.nodes);
          standing = before;
        } else {
          standing = { draw: row.draw, nodes: [], stop: row.draw(into) };
        }
        active.set(into, standing);
        const cleanup = () => {
          if (active.get(into) !== standing) return;
          active.delete(into);
          if (left) left.set(into, { ...standing, nodes: [...into.childNodes] });
          else end(standing.stop);
        };
        return cleanup;
      },
    };
    defsById.set(row.id, def);
    return def;
  };

  const toGroup = (group: TabGroup): SettingDefinitionGroup => {
    const features = group.features;
    const def: ExtendedGroupDef = {
      type: "group",
      ...(group.id ? { id: group.id } : {}),
      ...(group.heading ? { heading: group.heading } : {}),
      cls: "orbit-settings" + (group.look ? " orbit-settings-" + group.look : ""),
      ...(group.heading && features?.length && options.guide ? {
        extraButtons: [btn => {
          const link = !disposed && options.guide!.find(features);
          if (!link) {
            btn.extraSettingsEl.remove();
            return;
          }
          const view = btn.extraSettingsEl.ownerDocument, button = view.createElement("button");
          button.type = "button";
          button.className = "clickable-icon orbit-guide-help";
          setIcon(button, "circle-help");
          const word = view.createElement("span"), id = `orbit-guide-help-${++signNumber}`;
          word.id = id;
          word.className = "orbit";
          word.hidden = true;
          word.textContent = (options.language?.() ?? "en") === "zh" ? "怎么用" : "How this works";
          button.setAttribute("aria-labelledby", id);
          button.append(word);
          btn.extraSettingsEl.replaceWith(button);
          if (options.hint) hints.add(options.hint(button, () => (options.language?.() ?? "en") === "zh" ? "怎么用" : "How this works"));
          button.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            (manager() as { close?(): void } | undefined)?.close?.();
            void options.guide!.open({ page: link.page, section: link.section }, event);
          });
        }],
      } : {}),
      items: group.rows.map((row, at) => toItem(row, at === 0 ? group : undefined)),
    };
    return def;
  };

  class OrbitSettingsTab extends PluginSettingTab {
    constructor() {
      super(app, plugin);
      if (options.name) (this as unknown as { name: string }).name = options.name;
      if (options.icon) this.icon = options.icon;
    }

    override getSettingDefinitions(): SettingDefinitionItem[] {
      defsById.clear();
      return currentGroups.map(one => toGroup(one));
    }

    loadSettingItems(): void {
      validatingIds = true;
      try {
        const proto = Object.getPrototypeOf(OrbitSettingsTab.prototype) as { loadSettingItems?: () => void };
        if (typeof proto.loadSettingItems === "function") proto.loadSettingItems.call(this);
        else this.settingItems = this.getSettingDefinitions();
      } finally {
        validatingIds = false;
      }
    }

    renderTab(): void {
      dropHints();
      const proto = Object.getPrototypeOf(OrbitSettingsTab.prototype) as { renderTab?: () => void };
      if (typeof proto.renderTab === "function") proto.renderTab.call(this);
      else super.display();
      paintIcons();
      tellShown(true);
    }

    override display(): void {
      dropHints();
      super.display();
      paintIcons();
      tellShown(true);
    }

    override hide(): void {
      tellShown(false);
      dropHints();
      drainActive();
      super.hide();
    }
  }

  const tab = new OrbitSettingsTab();
  plugin.addSettingTab(tab);
  registered = true;

  const manager = (): SettingManager | undefined =>
    (app as unknown as { setting?: SettingManager }).setting;

  /** Obsidian's Settings in a window of its own has no layout yet: a page opened then slides in at 64 px until the window lays out. */
  const laidOut = (setting: SettingManager): Promise<void> => new Promise(done => {
    const modalOf = (doc?: Document) => doc?.querySelector<HTMLElement>(".modal.mod-settings") ?? null;
    const own: HTMLElement | undefined = tab.containerEl;
    const box = modalOf((globalThis as { activeDocument?: Document }).activeDocument) ?? modalOf(own?.ownerDocument)
      ?? (typeof own?.closest === "function" ? own.closest<HTMLElement>(".modal.mod-settings") : null)
      ?? setting.containerEl ?? own;
    const win = box?.ownerDocument?.defaultView as (Window & typeof globalThis) | null | undefined;
    const wide = () => (box?.getBoundingClientRect?.().width ?? 0) > 0 || (box?.clientWidth ?? 0) > 0;
    if (!box || !win || wide() || typeof win.requestAnimationFrame !== "function") { done(); return; }
    let ended = false, frame = 0, left = 8, timer: number | undefined;
    const finish = () => {
      if (ended) return;
      ended = true;
      win.cancelAnimationFrame(frame);
      if (timer !== undefined) win.clearTimeout(timer);
      sizes?.disconnect();
      done();
    };
    const sizes = typeof win.ResizeObserver === "function" ? new win.ResizeObserver(() => { if (wide()) finish(); }) : null;
    sizes?.observe(box);
    const look = () => { if (wide() || --left <= 0) finish(); else if (!ended) frame = win.requestAnimationFrame(look); };
    frame = win.requestAnimationFrame(look);
    if (typeof win.setTimeout === "function") timer = win.setTimeout(finish, 250);
  });

  return {
    tab,
    device: options.device,
    activeCount: () => active.size,

    fill(groups) {
      if (disposed) return;
      currentGroups = groups;
      if (registered) update();
    },

    refresh() {
      if (disposed || !registered) return;
      const setting = manager();
      if ((setting?.pageStack?.length ?? 0) > 0) {
        tab.refreshDomState();
      } else {
        update();
      }
    },

    settle() { if (!disposed && registered) tab.refreshDomState(); },
    close() { (manager() as { close?(): void } | undefined)?.close?.(); },

    async open(path, row) {
      if (disposed) return;
      const setting = manager();
      if (!setting) return;
      setting.open();
      const tabId = (tab as unknown as { id?: string }).id ?? plugin.manifest.id;
      const pages = row ? containingPage(currentGroups, row) ?? path : path;
      let targetPath: readonly string[] = pages;
      if (pages.length > 0 && defsById.size > 0) {
        const valid: string[] = [];
        for (const segment of pages) {
          const def = defsById.get(segment);
          if (!def || !("type" in def) || def.type !== "page") break;
          valid.push(segment);
        }
        targetPath = valid;
      }
      await laidOut(setting);
      if (disposed) return;
      if (targetPath.length > 0 && setting.openPagePath) {
        setting.openPagePath(tabId, [...targetPath], true);
      } else {
        setting.openTabById(tabId);
      }
      if (row && setting.scrollToDefinition) {
        if (!defsById.has(row) && path.length > 0) {
          const pageDef = defsById.get(path[0]!) as ExtendedPageDef | undefined;
          void pageDef?.items;
        }
        const def = defsById.get(row);
        if (def) setting.scrollToDefinition(tab, def);
      }
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      tellShown(false);
      dropHints();
      drainActive();
      if (registered) {
        registered = false;
        manager()?.removeSettingTab?.(tab);
      }
    },
  };
}
