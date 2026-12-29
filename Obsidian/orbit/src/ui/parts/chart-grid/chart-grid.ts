import { createElement, createRef } from "preact";
import { toCsv } from "../../charts.ts";
import { component, state, type Child, type State } from "../../component.ts";
import { drag } from "../../drag.ts";
import { composing } from "../../layers.ts";
import { s } from "../../schema.ts";
import { inLanguage, type Words } from "../../words.ts";
import { Segmented, type Option } from "../segmented/segmented.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export type ChartTile = {
  readonly id: string;
  readonly title: Words;
  readonly span?: 1 | 2;
  readonly teamOnly?: boolean;
  readonly draw: (period: string) => Child;
};

type SavedLayout = {
  readonly order?: readonly string[];
  readonly hidden?: readonly string[];
  readonly spans?: Readonly<Record<string, 1 | 2>>;
};

const DEFAULT_PERIODS: readonly Option[] = [
  { id: "7d", label: ["7 天", "7d"] },
  { id: "30d", label: ["30 天", "30d"] },
  { id: "90d", label: ["90 天", "90d"] },
  { id: "all", label: ["全部", "All"] },
];

const WORDS = {
  period: ["统计范围", "Time period"],
  customize: ["自定义布局", "Customize widgets"],
  done: ["完成自定义", "Done customizing"],
  copyCsv: ["复制为 CSV", "Copy as CSV"],
  copied: ["已复制 CSV", "Copied CSV"],
  reset: ["重置布局", "Reset layout"],
  moveEarlier: ["前移", "Move earlier"],
  moveLater: ["后移", "Move later"],
  wide: ["占两列", "2 cols"],
  narrow: ["占一列", "1 col"],
  hide: ["隐藏", "Hide"],
  show: ["恢复显示", "Show"],
  hiddenTitle: ["已隐藏的小组件", "Hidden widgets"],
  empty: ["继续撰写笔记与完成任务后，统计数据会在这里逐步呈现。", "Statistics will appear here as notes and tasks are worked on."],
} as const satisfies Record<string, Words>;

function isSavedLayout(value: unknown): value is SavedLayout {
  return typeof value === "object" && value !== null;
}

const TileBody = component({
  id: "chart-grid-tile-body",
  name: ["小组件内容", "Widget body"],
  purpose: ["单独隔离每个统计小组件的绘制错误。", "Isolates render errors per widget tile."],
  props: {
    draw: s.own<(period: string) => Child>(),
    period: s.text(),
  },
  words: {},
  role: "none",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, () => ({ draw, period }) => draw(period));

export const ChartGrid = component({
  id: "chart-grid",
  name: ["统计图网格", "Chart grid"],
  purpose: ["用统一时间段筛选协调指标、趋势图、柱形图和热力图，支持自定义排序、列宽与复制 CSV。", "Coordinates Metrics, Trend, Bar, and Heatmap widgets under one period filter with optional reorder, span, hide, and CSV copy."],
  props: {
    title: s.optional(s.words()),
    place: s.optional(s.text()),
    period: s.optional(s.bound(s.text())),
    periods: s.optional(s.list(s.own<Option>())),
    workspace: s.preset(s.choice("team", "personal"), "team"),
    tiles: s.list(s.own<ChartTile>()),
    coverage: s.optional(s.words()),
    customizable: s.preset(s.flag(), true),
    initialCustomize: s.preset(s.flag(), false),
    csvRows: s.optional(s.own<(period: string) => readonly (readonly (string | number | null | undefined)[])[]>()),
    onCopyCsv: s.optional(s.act<[csv: string]>()),
    empty: s.optional(s.words()),
  },
  words: WORDS,
  role: "group",
  keys: [
    { press: "Alt+ArrowLeft", does: ["自定义模式下前移小组件", "Move widget earlier in customize mode"] },
    { press: "Alt+ArrowRight", does: ["自定义模式下后移小组件", "Move widget later in customize mode"] },
  ],
  states: {
    rest: ["团队统计网格", "Team statistics grid"],
    personal: ["个人空间与覆盖说明", "Personal workspace with coverage note"],
    customize: ["自定义排序与列宽", "Customize mode"],
    empty: ["空白状态", "Empty state"],
  },
}, ui => {
  const { place, initialCustomize } = ui.props.peek();
  const storageKey = place ? `ui.chartGrid.${place}` : null;
  const saved = storageKey ? ui.host.keep.read(storageKey) : null;
  const init = isSavedLayout(saved) ? saved : {};

  const localPeriod = state("30d");
  const customizing = state(Boolean(initialCustomize));
  const order = state<readonly string[]>(Array.isArray(init.order) ? init.order.filter((x): x is string => typeof x === "string") : []);
  const hidden = state<readonly string[]>(Array.isArray(init.hidden) ? init.hidden.filter((x): x is string => typeof x === "string") : []);
  const spans = state<Readonly<Record<string, 1 | 2>>>(init.spans && typeof init.spans === "object" ? init.spans : {});
  const notice = state<Words | null>(null);
  const gridRef = createRef<HTMLElement>();
  const boundHandles = new Map<HTMLElement, () => void>();

  const persist = () => {
    if (!storageKey) return;
    ui.host.keep.write(storageKey, { order: order.peek(), hidden: hidden.peek(), spans: spans.peek() });
  };

  const orderedIds = (tiles: readonly ChartTile[]): string[] => {
    const known = new Set(tiles.map(t => t.id));
    const head = order.peek().filter(id => known.has(id));
    const seen = new Set(head);
    const tail = tiles.map(t => t.id).filter(id => !seen.has(id));
    return [...head, ...tail];
  };

  const moveTile = (id: string, delta: -1 | 1, tiles: readonly ChartTile[]) => {
    const list = orderedIds(tiles).filter(item => !hidden.peek().includes(item));
    const from = list.indexOf(id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= list.length) return;
    const all = orderedIds(tiles);
    const a = all.indexOf(list[from]!), b = all.indexOf(list[to]!);
    const next = [...all];
    [next[a], next[b]] = [next[b]!, next[a]!];
    order.value = next;
    persist();
  };

  const toggleSpan = (id: string, current: 1 | 2) => {
    spans.value = { ...spans.peek(), [id]: current === 2 ? 1 : 2 };
    persist();
  };

  const hideTile = (id: string) => {
    if (!hidden.peek().includes(id)) {
      hidden.value = [...hidden.peek(), id];
      persist();
    }
  };

  const showTile = (id: string) => {
    hidden.value = hidden.peek().filter(item => item !== id);
    persist();
  };

  const resetLayout = () => {
    order.value = [];
    hidden.value = [];
    spans.value = {};
    persist();
  };

  ui.life.own(() => {
    for (const stop of boundHandles.values()) stop();
    boundHandles.clear();
  });

  ui.drawn(() => {
    const grid = gridRef.current;
    const active = new Set<HTMLElement>();
    if (grid && customizing.peek()) {
      for (const handle of grid.querySelectorAll<HTMLElement>("[data-drag-tile]")) {
        active.add(handle);
        if (boundHandles.has(handle)) continue;
        const tileId = handle.dataset.dragTile!;
        const stop = drag(ui.ground, ui.life, handle, () => {
          const allTiles = ui.props.peek().tiles.filter(t => ui.props.peek().workspace === "team" || !t.teamOnly);
          const beforeOrder = [...order.peek()];
          let lastTarget = tileId;
          return {
            move(_dx, _dy, event) {
              const hit = handle.ownerDocument.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-tile-id]");
              const targetId = hit?.dataset.tileId;
              if (!targetId || targetId === lastTarget) return;
              const all = orderedIds(allTiles);
              const from = all.indexOf(tileId), to = all.indexOf(targetId);
              if (from < 0 || to < 0) return;
              const next = [...all];
              next.splice(from, 1);
              next.splice(to, 0, tileId);
              order.value = next;
              lastTarget = targetId;
            },
            drop() { persist(); },
            cancel() { order.value = beforeOrder; },
          };
        }, { hold: true });
        boundHandles.set(handle, stop);
      }
    }
    for (const [el, stop] of [...boundHandles.entries()]) {
      if (!active.has(el)) { stop(); boundHandles.delete(el); }
    }
  });

  return ({ title, period, periods, workspace, tiles, coverage, customizable, csvRows, onCopyCsv, empty }) => {
    const lang = ui.host.language.value;
    const activePeriod: State<string> = period ?? localPeriod;
    const periodOptions = periods && periods.length > 0 ? periods : DEFAULT_PERIODS;
    const scoped = tiles.filter(tile => workspace === "team" || !tile.teamOnly);
    const byId = new Map(scoped.map(t => [t.id, t]));
    const fullOrder = orderedIds(scoped);
    const hiddenSet = new Set(hidden.value);
    const visibleTiles = fullOrder.filter(id => !hiddenSet.has(id)).map(id => byId.get(id)!).filter(Boolean);
    const hiddenTiles = scoped.filter(tile => hiddenSet.has(tile.id));
    const hasCustom = order.value.length > 0 || hidden.value.length > 0 || Object.keys(spans.value).length > 0;

    const doCopyCsv = async () => {
      if (!csvRows) return;
      const csv = toCsv(csvRows(activePeriod.peek()));
      if (onCopyCsv) { await onCopyCsv(csv); notice.value = WORDS.copied; return; }
      const win = ui.ground.win.peek();
      if (win.navigator.clipboard?.writeText) await win.navigator.clipboard.writeText(csv).catch(() => {});
      notice.value = WORDS.copied;
    };

    const onTileKey = (event: KeyboardEvent, tileId: string) => {
      if (composing(event) || !customizing.peek() || !event.altKey) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowUp") { event.preventDefault(); moveTile(tileId, -1, scoped); }
      else if (event.key === "ArrowRight" || event.key === "ArrowDown") { event.preventDefault(); moveTile(tileId, 1, scoped); }
    };

    return createElement("section", {
      ...ui.at(undefined, { workspace, customizing: customizing.value, empty: scoped.length === 0 }),
      role: "group",
      "aria-labelledby": title ? ui.id("title") : undefined,
    },
      createElement("header", ui.at("bar"),
        title && createElement("h2", { ...ui.at("title"), id: ui.id("title") }, ui.say(title)),
        scoped.length > 0 && createElement("div", ui.at("controls"),
          createElement(Segmented, { label: WORDS.period, value: activePeriod, options: periodOptions }),
          createElement("div", ui.at("actions"),
            csvRows && createElement(UnfoldingAction, { icon: "copy", label: WORDS.copyCsv, onPress: doCopyCsv }),
            customizable && createElement(UnfoldingAction, {
              icon: "settings-2",
              label: customizing.value ? WORDS.done : WORDS.customize,
              pressed: customizing.value,
              onPress: () => { customizing.value = !customizing.value; },
            }),
            customizing.value && hasCustom && createElement(UnfoldingAction, {
              icon: "undo-2",
              label: WORDS.reset,
              onPress: resetLayout,
            })),
          notice.value && createElement("span", { ...ui.at("notice"), role: "status" }, ui.say(notice.value)))),
      coverage && createElement("p", { ...ui.at("coverage"), role: "note" }, ui.say(coverage)),
      scoped.length === 0
        ? createElement("p", ui.at("empty"), ui.say(empty ?? WORDS.empty))
        : createElement("div", { ...ui.at("grid"), ref: gridRef },
            ...visibleTiles.map((tile, idx) => {
              const span: 1 | 2 = spans.value[tile.id] ?? tile.span ?? 1;
              return createElement("article", {
                key: tile.id,
                ...ui.at("tile", { span, customizing: customizing.value }),
                "data-tile-id": tile.id,
                role: "region",
                "aria-labelledby": ui.id(`tile-${tile.id}`),
                onKeyDown: (event: KeyboardEvent) => onTileKey(event, tile.id),
              },
                createElement("header", ui.at("tile-head"),
                  createElement("h3", { ...ui.at("tile-title"), id: ui.id(`tile-${tile.id}`) }, inLanguage(tile.title, lang)),
                  customizing.value && createElement("div", ui.at("tile-tools"),
                    createElement("button", {
                      type: "button",
                      ...ui.at("tile-btn"),
                      "data-drag-tile": tile.id,
                      disabled: idx === 0,
                      onClick: () => moveTile(tile.id, -1, scoped),
                    }, ui.say("moveEarlier")),
                    createElement("button", {
                      type: "button",
                      ...ui.at("tile-btn"),
                      disabled: idx === visibleTiles.length - 1,
                      onClick: () => moveTile(tile.id, 1, scoped),
                    }, ui.say("moveLater")),
                    createElement("button", {
                      type: "button",
                      ...ui.at("tile-btn"),
                      onClick: () => toggleSpan(tile.id, span),
                    }, ui.say(span === 2 ? "narrow" : "wide")),
                    createElement("button", {
                      type: "button",
                      ...ui.at("tile-btn"),
                      onClick: () => hideTile(tile.id),
                    }, ui.say("hide")))),
                createElement("div", ui.at("tile-body"),
                  createElement(TileBody, { draw: tile.draw, period: activePeriod.value })));
            })),
      customizing.value && hiddenTiles.length > 0 && createElement("div", ui.at("hidden"),
        createElement("span", ui.at("hidden-label"), ui.say("hiddenTitle")),
        ...hiddenTiles.map(tile => createElement("button", {
          key: tile.id,
          type: "button",
          ...ui.at("restore"),
          onClick: () => showTile(tile.id),
        }, `+ ${inLanguage(tile.title, lang)}`))));
  };
});
