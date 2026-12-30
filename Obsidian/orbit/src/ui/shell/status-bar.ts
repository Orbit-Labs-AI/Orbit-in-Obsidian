import {
  DEFAULT_STATUS_MAX_VISIBLE, settingStatusBarEntries, statusSign,
  type LayoutHost, type RenderedStatusEntry, type StatusBarOptions,
} from "../../contracts/layout.ts";
import { statusItems, type Item, type StatusData, type Stay, type Way } from "../../kernel/index.ts";
import type { Screens } from "../host.ts";
import type { Line } from "../parts/menu/lines.ts";
import { menu } from "../parts/menu/menu.ts";

type StatusHandler = (stay: Stay, show: (state: { readonly words: string; readonly tone?: "quiet" | "attention" }) => void) => unknown;
export type StatusItem = Item<StatusData, StatusHandler>;
type StatusBarSnapshot = ReturnType<NonNullable<LayoutHost["statusBar"]>["snapshot"]>;
interface LiveEntry {
  readonly item: StatusItem;
  readonly controller: AbortController;
  words: string;
  tone: "quiet" | "attention";
  cleanup?: () => void;
}

const norm = (value: string) => value.trim().toLowerCase();

export function isStatusItemHidden(item: Pick<StatusItem, "id" | "data">, hidden: readonly string[]): boolean {
  if (!hidden.length) return false;
  const set = new Set(hidden.map(norm).filter(Boolean));
  return set.size > 0 && (set.has(norm(item.id)) || set.has(norm(item.data.name.en)) || set.has(norm(item.data.name.zh)));
}

export function planStatusBar(
  entries: readonly { readonly item: StatusItem; readonly words: string; readonly tone: "quiet" | "attention"; readonly clickable: boolean; readonly sign?: boolean }[],
  capacity: number,
  customOrder: readonly string[] = [],
): { readonly visible: readonly RenderedStatusEntry[]; readonly overflow: readonly RenderedStatusEntry[] } {
  const rank = new Map(customOrder.map((id, index) => [id, index]));
  const active = entries
    .filter(entry => entry.words.trim().length > 0)
    .map(entry => ({ entry, custom: rank.get(entry.item.id), order: entry.item.order ?? 50 }))
    .sort((a, b) => {
      if (a.custom !== undefined || b.custom !== undefined) return a.custom === undefined ? 1 : b.custom === undefined ? -1 : a.custom - b.custom;
      return (a.order - b.order) || (a.entry.item.id < b.entry.item.id ? -1 : a.entry.item.id > b.entry.item.id ? 1 : 0);
    })
    .map(({ entry }): RenderedStatusEntry => ({
      id: entry.item.id, name: entry.item.data.name, icon: entry.item.data.icon,
      words: entry.words.trim(), tone: entry.tone, clickable: entry.clickable, sign: entry.sign ?? false,
    }));
  const limit = Math.max(1, capacity);
  return active.length <= limit ? { visible: active, overflow: [] } : { visible: active.slice(0, limit), overflow: active.slice(limit) };
}

export class WindowStatusBar {
  #options: StatusBarOptions | undefined;
  #bar: ReturnType<typeof mountBar> | undefined;

  attach(stay: Stay, host: LayoutHost, ui: Screens) {
    const bar = this.#bar = mountBar(stay, host, ui, () => this.#options);
    stay.leaving(() => {
      if (this.#bar === bar) this.#bar = undefined;
      bar.dispose();
    });
  }

  configure(options: StatusBarOptions) {
    this.#options = options;
    this.refresh();
    return () => {
      if (this.#options === options) { this.#options = undefined; this.refresh(); }
    };
  }

  refresh() { this.#bar?.refresh(); }
  snapshot(): StatusBarSnapshot { return this.#bar?.snapshot() ?? { visible: [], overflow: [], hiddenCount: 0 }; }
}

function mountBar(context: Stay, host: LayoutHost, ui: Screens, options: () => StatusBarOptions | undefined) {
  const { desktop } = host;
  const live = new Map<string, LiveEntry>();
  let declared: readonly StatusItem[] = [];
  let hiddenList: readonly string[] = context.setting(settingStatusBarEntries);
  let lastSnapshot: StatusBarSnapshot = { visible: [], overflow: [], hiddenCount: 0 };
  let disposed = false;

  const stopEntry = (id: string) => {
    const entry = live.get(id);
    if (!entry) return;
    live.delete(id);
    entry.controller.abort();
    try { entry.cleanup?.(); } catch (error) { ui.host.report(error); }
  };

  const openItem = (id: string, at: Element, event: Event) => {
    void (async () => {
      try {
        const width = options()?.actionFor(id);
        if (width) { width.open(at, event); return; }
        const target = live.get(id)?.item.data.opens;
        if (!target) return;
        if (target.kind === "command") {
          const { invokes, input } = target.data as Way;
          await ui.stay(context.signal).call(invokes, input ?? {}, { press: ui.pressed(event) });
        } else if (target.kind === "view" || target.kind === "dialog") await ui.open(target as Parameters<Screens["open"]>[0]);
      } catch (error) { ui.host.report(error, ui.here); }
    })();
  };

  const openMore = menu((): readonly Line[] =>
    lastSnapshot.overflow.map((entry, index): Line => ({
      id: `layout.status.${entry.id}`, icon: entry.icon, label: [entry.words, entry.words],
      section: entry.tone === "attention" ? "open" : "change", order: index,
      onPress: ({ at, event }) => { openItem(entry.id, at, event); },
    })),
  );

  const render = () => {
    if (disposed) return;
    if (!desktop) {
      lastSnapshot = { visible: [], overflow: [], hiddenCount: declared.length };
      host.clearStatusBar();
      return;
    }
    let hiddenCount = 0;
    const candidates: Parameters<typeof planStatusBar>[0][number][] = [];
    for (const item of declared) {
      if (isStatusItemHidden(item, hiddenList)) { hiddenCount += 1; continue; }
      const entry = live.get(item.id);
      if (!entry) continue;
      const action = options()?.actionFor(item.id);
      candidates.push({ item, words: entry.words, tone: entry.tone, clickable: Boolean(item.data.opens || action), sign: Boolean(action?.sign || statusSign(item.data)) });
    }
    const planned = planStatusBar(candidates, Math.min(DEFAULT_STATUS_MAX_VISIBLE, host.statusBarCapacity()), options()?.order() ?? []);
    lastSnapshot = { ...planned, hiddenCount };
    host.renderStatusBar(planned.visible, planned.overflow, {
      language: ui.host.language.peek(),
      onPress: openItem,
      onMore: (anchor, event) => { if (lastSnapshot.overflow.length) openMore({ at: anchor, ground: ui.here, life: ui.host.life, event }); },
    });
  };

  const startEntry = (item: StatusItem) => {
    const controller = new AbortController();
    const entry: LiveEntry = { item, controller, words: "", tone: "quiet" };
    live.set(item.id, entry);
    void (async () => {
      try {
        const handler = item.code ?? await item.load();
        if (disposed || controller.signal.aborted || live.get(item.id) !== entry || typeof handler !== "function") return;
        const stay = ui.stay(controller.signal);
        const cleanup = handler(stay, next => {
          if (disposed || controller.signal.aborted || live.get(item.id) !== entry) return;
          const words = typeof next?.words === "string" ? next.words.trim() : "";
          const tone = next?.tone === "attention" ? "attention" : "quiet";
          if (entry.words === words && entry.tone === tone) return;
          entry.words = words;
          entry.tone = tone;
          render();
        });
        if (typeof cleanup === "function") {
          if (disposed || controller.signal.aborted) { cleanup(); return; }
          entry.cleanup = cleanup as () => void;
        }
      } catch (error) { if (!disposed && !controller.signal.aborted) ui.host.report(error); }
    })();
  };

  const sync = () => {
    if (disposed) return;
    if (!desktop) { for (const id of [...live.keys()]) stopEntry(id); render(); return; }
    const wanted = new Map(declared.filter(item => !isStatusItemHidden(item, hiddenList)).map(item => [item.id, item]));
    for (const id of [...live.keys()]) if (live.get(id)?.item.data !== wanted.get(id)?.data) stopEntry(id);
    for (const [id, item] of wanted) if (!live.has(id)) startEntry(item);
    render();
  };

  const stopLanguage = ui?.host.language.subscribe(render);
  const stopItems = context.items(statusItems, items => { declared = items; sync(); });
  const stopSettings = context.settings([settingStatusBarEntries], () => { hiddenList = context.setting(settingStatusBarEntries); sync(); });

  return {
    snapshot: () => lastSnapshot,
    refresh: () => render(),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      stopItems();
      stopSettings();
      stopLanguage?.();
      for (const id of [...live.keys()]) stopEntry(id);
      lastSnapshot = { visible: [], overflow: [], hiddenCount: 0 };
      host.clearStatusBar();
    },
  };
}
