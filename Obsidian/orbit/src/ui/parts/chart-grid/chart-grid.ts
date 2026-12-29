import { createElement, createRef } from "preact";
import { toCsv } from "../../charts.ts";
import { component, derived, state, type Child, type Ground, type State } from "../../component.ts";
import { drag, type Drag } from "../../drag.ts";
import { Icon } from "../../icon.ts";
import type { End, Win } from "../../life.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import { EmptyState } from "../empty-state/empty-state.ts";
import { menu } from "../menu/menu.ts";
import { PlainField } from "../plain-field/plain-field.ts";
import { popover } from "../popover/popover.ts";
import { toast } from "../toast/toast.ts";
import { Toolbar, type ToolbarAction } from "../toolbar/toolbar.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import { arrangementOf, inOrder, isShown, moved, untouched, wideOf, widened, type Arrangement, type Wide } from "./arrangement.ts";

type Rows = readonly (readonly (string | number | null)[])[];
const FOUR_COLUMNS_PX = 680;
export type ChartTile = {
  readonly id: string;
  readonly title: Words;
  /** What it shows and how that is counted, a paragraph on each line: behind the info mark. The first one also stands where somebody adds it. */
  readonly about: Words;
  /** What stands there instead of the title, such as a sentence with a word to change; false where the drawing brings its own heading and its own info mark. */
  readonly heading?: Child;
  /** How many columns of six it takes on a wide page. A single number takes one, and two of them stand side by side on a phone. */
  readonly wide?: Wide;
  /** Nobody sees it until he adds it, also if he has an arrangement of his own. */
  readonly starts?: "hidden";
  /** The words under which it is offered then. */
  readonly group?: Words;
  /** Its head and its rows, for Copy as CSV. What was not measured is null. */
  readonly rows?: () => Rows;
  readonly draw: () => Child;
};

const WORDS = {
  about: ["说明", "What this shows"], more: ["更多", "More"], arrange: ["布置“{title}”", "Arrange “{title}”"],
  drag: ["拖动可以移动", "Drag to move it"], earlier: ["前移", "Move earlier"], later: ["后移", "Move later"], first: ["已经在最前面", "It stands first already"], last: ["已经在最后面", "It stands last already"],
  narrower: ["变窄", "Narrower"], wider: ["变宽", "Wider"], least: ["不能再窄了", "It can’t get narrower"], most: ["不能再宽了", "It can’t get wider"],
  hide: ["隐藏", "Hide"], hidden: ["已隐藏“{title}”。", "“{title}” is hidden."], undo: ["撤销", "Undo"],
  offered: ["可以添加", "To add"], every: ["全部都已显示。", "Everything is shown."], reset: ["恢复默认布局", "Restore the first layout"], isReset: ["已恢复默认布局。", "The first layout is back."],
  place: ["“{title}”现在是第 {n} 个，共 {count} 个", "“{title}” is now {n} of {count}"], none: ["这里没有显示任何内容。", "Nothing is shown here."],
  copy: ["复制为 CSV", "Copy as CSV"], copied: ["已复制，可以粘贴到表格里。", "Copied. It can be pasted into a spreadsheet."],
  uncopied: ["没能写入剪贴板。点按下面的文字，全选后自己复制。", "The clipboard could not be written. Click the text below, select all of it and copy it yourself."], csv: ["CSV 文字", "The CSV text"],
} as const satisfies Record<string, Words>;

const safe = (cell: string | number | null) => String(cell ?? "").replace(/[&<>]/g, sign => `&#${sign.charCodeAt(0)};`);
export async function copyChartRows(ground: Ground, key: string, rows: Rows) {
  const csv = toCsv(rows);
  try {
    await copy(ground.win.peek() as Win & typeof globalThis, rows, csv);
  } catch {
    return state(csv);
  }
  toast(ground, { key, text: WORDS.copied });
  return null;
}

export const uncopiedRows = (value: State<string>) => createElement(PlainField, { label: WORDS.csv, note: WORDS.uncopied, value, kind: "code" });

/** As text for an editor and as a table for a spreadsheet, which would put a pasted CSV into a single column. */
async function copy(win: Win & typeof globalThis, rows: Rows, csv: string) {
  const { clipboard } = win.navigator, { ClipboardItem: Item, Blob: Part } = win;
  if (typeof Item !== "function") return clipboard.writeText(csv);
  const table = `<table>${rows.map(row => `<tr>${row.map(cell => `<td>${safe(cell)}</td>`).join("")}</tr>`).join("")}</table>`;
  return clipboard.write([new Item({ "text/plain": new Part([csv], { type: "text/plain" }), "text/html": new Part([table], { type: "text/html" }) })]);
}

const Body = component({
  id: "chart-grid-body", name: ["一块的内容", "What a tile holds"], purpose: ["一块画不出来时，其余照常。", "One that cannot be drawn leaves the others alone."],
  props: { draw: s.own<() => Child>() }, words: {}, role: "none", keys: [], states: {},
}, () => ({ draw }) => draw());

type Doing = { acts(tile: ChartTile): readonly ToolbarAction[]; copy(tile: ChartTile): Promise<void>; carry(id: string): Drag };

const Tile = component({
  id: "chart-grid-tile", name: ["一块", "A tile"], purpose: ["一个数字、一张图或一张表，带标题、说明和菜单。", "A number, a chart or a table, with its heading, what it shows and its menu."],
  props: {
    tile: s.own<ChartTile>(), wide: s.own<Wide>(), arranging: s.flag(), narrow: s.flag(), drop: s.optional(s.choice("before", "after")), uncopied: s.optional(s.own<State<string>>()), doing: s.own<Doing>(),
  },
  words: {}, role: "region", keys: [], states: {},
}, ui => {
  const grip = createRef<HTMLElement>(), now = () => ui.props.value;
  let held: HTMLElement | null = null, letGo: End | null = null;
  ui.drawn(() => {
    if (grip.current === held) return;
    letGo?.();
    held = grip.current;
    letGo = held && drag(ui.ground, ui.life, held, () => { const { tile, doing } = ui.props.peek(); return doing.carry(tile.id); });
  });
  const about = (head: "heard" | "shown") => popover({ title: WORDS.about, head, draw: () => ui.say(now().tile.about).split("\n").map(words => createElement("p", { ...ui.at("about"), key: words }, words)) });
  const more = menu(() => {
    const { tile, narrow, doing } = now();
    return [
      ...narrow ? [{ id: "about", icon: "info", label: WORDS.about, section: "open" as const, onPress: about("shown") }] : [],
      ...tile.rows ? [{ id: "copy", icon: "copy", label: WORDS.copy, section: "share" as const, onPress: () => doing.copy(tile) }] : [],
      ...doing.acts(tile).map(act => ({ ...act, section: "change" as const })),
    ];
  }, { label: WORDS.more });
  return ({ tile, wide, arranging, narrow, drop, uncopied, doing }) => {
    const { heading, title } = tile, bare = heading === false;
    const trigger = createElement("span", ui.at("more"), createElement(UnfoldingAction, { icon: "ellipsis", label: WORDS.more, words: "icon", toward: "start", onPress: more }));
    return createElement("article", { ...ui.at(undefined, { wide, arranging, drop, bare }), "data-tile": tile.id, role: "region", tabIndex: -1, "aria-labelledby": ui.id("title") },
      bare && createElement("span", { class: "orbit", id: ui.id("title"), hidden: true }, ui.say(title)),
      !bare && createElement("header", ui.at("head"),
        createElement("h3", { ...ui.at("title"), id: ui.id("title") }, heading ?? ui.say(title)),
        !narrow && createElement(UnfoldingAction, { icon: "info", label: WORDS.about, words: "icon", onPress: about("heard") }),
        (!arranging || narrow) && trigger),
      arranging && createElement("div", ui.at("tools"),
        createElement("span", { ...ui.at("grip"), ref: grip, title: ui.say(WORDS.drag), "aria-hidden": "true" }, createElement(Icon, { name: "grip-vertical" })),
        narrow ? bare && trigger : createElement("div", ui.at("acts"), createElement(Toolbar, { label: fill(WORDS.arrange, { title }), actions: doing.acts(tile), edge: "start" }))),
      uncopied && createElement("div", { ...ui.at("uncopied"), role: "alert" }, uncopiedRows(uncopied)),
      createElement("div", ui.at("body"), createElement(Body, { draw: tile.draw })));
  };
});

export const ChartGrid = component({
  id: "chart-grid",
  name: ["统计图网格", "Chart grid"],
  purpose: ["把数字、图和表排在共同的列上。每人在自己的设备上决定显示哪些、按什么顺序、多宽；每一块都能说明自己统计了什么。", "Sets numbers, charts and tables on shared columns. On his device everybody decides which of them stand there, in what order and how wide; each can say what it counts."],
  props: {
    /** What the tiles are about; read aloud, not shown. */
    label: s.words(),
    /** The name under which this device remembers the arrangement. */
    place: s.text(),
    tiles: s.own<readonly ChartTile[]>(),
    /** Whether they are being arranged now. Whoever shows the grid has the button for it, beside his other tools. */
    arranging: s.bound(s.flag()),
    /** Which tiles stand there, in their order: told at the beginning and at each change, so that nothing is worked out for the others. */
    onShown: s.optional(s.act<[ids: readonly string[]]>()),
  },
  words: WORDS,
  role: "group",
  keys: [
    { press: "Alt+ArrowLeft", does: ["布置时：把这一块往前移", "While arranging: moves the tile earlier"] },
    { press: "Alt+ArrowRight", does: ["布置时：把这一块往后移", "While arranging: moves the tile later"] },
  ],
  states: {
    rest: ["数字、图和表", "Numbers, charts and tables"],
    arranging: ["正在布置，下面是还能添加的", "Being arranged, with what can be added"],
    empty: ["全部隐藏了", "Everything is hidden"],
  },
}, ui => {
  const key = `chart-grid:${ui.props.peek().place}`, root = createRef<HTMLElement>();
  const own = state<Arrangement>(arrangementOf(ui.host.keep.read(key))), over = state<{ readonly id: string; readonly after: boolean } | null>(null), room = state(0);
  const told = state<Words | null>(null), uncopied = state<{ readonly id: string; readonly csv: State<string> } | null>(null);
  const standing = derived(() => {
    const all = inOrder(ui.props.value.tiles, own.value);
    return { shown: all.filter(tile => isShown(tile, own.value)), away: ui.props.value.tiles.filter(tile => !isShown(tile, own.value)) };
  });
  /** An element that is moved loses the focus. It gets it back when it stands in its new place, and whoever hides a tile goes on at the next one. */
  let focus: HTMLElement | { readonly tile: string } | null = null, before = "", watched = false;
  const set = (next: Arrangement, to?: { readonly tile: string }) => {
    const at = root.current?.ownerDocument.activeElement as HTMLElement | null | undefined;
    focus = to ?? (at && root.current!.contains(at) ? at : null);
    own.value = next;
    ui.host.keep.write(key, next === untouched ? null : next);
  };
  const move = (tile: ChartTile, beside: string, after: boolean) => {
    set(moved(ui.props.peek().tiles, own.peek(), tile.id, beside, after));
    const { shown } = standing.peek();
    told.value = fill(WORDS.place, { title: tile.title, n: shown.indexOf(tile) + 1, count: shown.length });
  };
  const show = (id: string, on: boolean, to: string | undefined) => { set({ ...own.peek(), shown: { ...own.peek().shown, [id]: on } }, to === undefined ? undefined : { tile: to }); };
  const hide = (tile: ChartTile) => {
    const { shown } = standing.peek(), at = shown.indexOf(tile);
    show(tile.id, false, (shown[at + 1] ?? shown[at - 1])?.id);
    toast(ui.ground, { key, text: fill(WORDS.hidden, { title: tile.title }), action: { label: WORDS.undo, onPress: () => show(tile.id, true, tile.id) } });
  };
  const reset = () => {
    const was = own.peek();
    set(untouched);
    toast(ui.ground, { key, text: WORDS.isReset, action: { label: WORDS.undo, onPress: () => set(was) } });
  };
  const step = (tile: ChartTile, by: -1 | 1) => { const { shown } = standing.peek(), beside = shown[shown.indexOf(tile) + by]; if (beside) move(tile, beside.id, by > 0); };
  const widen = (tile: ChartTile, by: -1 | 1): Pick<ToolbarAction, "onPress" | "blocked"> => {
    const next = widened(tile, own.value, by);
    return next === null ? { blocked: by < 0 ? WORDS.least : WORDS.most, onPress: () => {} } : { onPress: () => set({ ...own.peek(), wide: { ...own.peek().wide, [tile.id]: next } }) };
  };
  const doing: Doing = {
    acts(tile) {
      const { shown } = standing.value, at = shown.indexOf(tile);
      return [
        { id: "earlier", icon: "arrow-left", label: WORDS.earlier, onPress: () => step(tile, -1), ...at === 0 && { blocked: WORDS.first } },
        { id: "later", icon: "arrow-right", label: WORDS.later, onPress: () => step(tile, 1), ...at === shown.length - 1 && { blocked: WORDS.last } },
        { id: "narrower", icon: "fold-horizontal", label: WORDS.narrower, ...widen(tile, -1) },
        { id: "wider", icon: "unfold-horizontal", label: WORDS.wider, ...widen(tile, 1) },
        { id: "hide", icon: "eye-off", label: WORDS.hide, onPress: () => hide(tile) },
      ];
    },
    async copy({ id, rows }) {
      const csv = await copyChartRows(ui.ground, key, rows!());
      uncopied.value = csv ? { id, csv } : null;
    },
    carry(id) {
      return {
        move(_, __, { clientX, clientY }) {
          const at = root.current!.ownerDocument.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-tile]"), beside = at?.dataset.tile;
          if (!at || beside === undefined || beside === id || !root.current!.contains(at)) { over.value = null; return; }
          const { left, top, width, height } = at.getBoundingClientRect(), alone = width > root.current!.clientWidth * 0.9;
          const after = alone ? clientY > top + height / 2 : clientX > left + width / 2;
          if (over.peek()?.id !== beside || over.peek()!.after !== after) over.value = { id: beside, after };
        },
        drop() {
          const to = over.peek(), tile = standing.peek().shown.find(one => one.id === id);
          over.value = null;
          if (to && tile) move(tile, to.id, to.after);
        },
        cancel() { over.value = null; },
      };
    },
  };
  const byKey = (event: KeyboardEvent) => {
    const by = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0, id = (event.target as Element).closest<HTMLElement>("[data-tile]")?.dataset.tile;
    const tile = by && event.altKey && ui.props.peek().arranging.peek() ? standing.peek().shown.find(one => one.id === id) : undefined;
    if (!tile) return;
    event.preventDefault();
    event.stopPropagation();
    step(tile, by as -1 | 1);
  };
  ui.drawn(() => {
    if (root.current && !watched) { watched = true; ui.life.size(root.current.closest<HTMLElement>(".orbit-root") ?? root.current, ({ width }) => { room.value = width; }); }
    const to = focus instanceof ui.ground.win.peek().HTMLElement ? focus : focus && root.current?.querySelector<HTMLElement>(`[data-tile="${CSS.escape((focus as { readonly tile: string }).tile)}"]`), goes = to !== focus;
    focus = null;
    if (to?.isConnected && to.ownerDocument.activeElement !== to) to.focus({ preventScroll: true });
    if (to && goes) to.scrollIntoView({ block: "nearest" });
    const ids = standing.peek().shown.map(({ id }) => id), now = ids.join("\n");
    if (now === before) return;
    before = now;
    ui.props.peek().onShown?.(ids);
  });
  return ({ label, arranging }) => {
    const { shown, away } = standing.value, changed = own.value !== untouched, narrow = room.value > 0 && room.value < FOUR_COLUMNS_PX, groups = [...new Set(away.map(({ group }) => group))].sort((a, b) => Number(!!a) - Number(!!b));
    return createElement("section", { ...ui.at(undefined, { arranging: arranging.value }), ref: root, role: "group", "aria-labelledby": ui.id("label"), onKeyDown: byKey },
      createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
      createElement("span", { class: "orbit", role: "status", "data-unseen": "" }, told.value && ui.say(told.value)),
      arranging.value && createElement("div", ui.at("offers"),
        createElement("div", ui.at("line"),
          createElement("p", { ...ui.at("offered"), id: ui.id("offered"), role: "heading", "aria-level": 2 }, ui.say(away.length ? "offered" : "every")),
          changed && createElement(UnfoldingAction, { icon: "undo-2", label: WORDS.reset, words: "shown", onPress: reset })),
        groups.map(group => [
          group && createElement("p", { ...ui.at("group"), key: `${group[1]}:` }, ui.say(group)),
          createElement("ul", { ...ui.at("away"), key: group?.[1] ?? "", "aria-labelledby": ui.id("offered") }, away.filter(tile => tile.group === group).map(tile => createElement("li", { ...ui.at("offer"), key: tile.id, "data-offer": tile.id },
            createElement(UnfoldingAction, { icon: "plus", label: tile.title, words: "shown", onPress: () => show(tile.id, true, tile.id) }),
            createElement("p", ui.at("what"), ui.say(tile.about).split("\n")[0])))),
        ])),
      shown.length === 0
        ? !arranging.value && createElement(EmptyState, { reason: WORDS.none, primary: { label: WORDS.reset, onPress: reset } })
        : createElement("div", ui.at("tiles"), shown.map(tile => createElement(Tile, {
            key: tile.id, tile, wide: wideOf(tile, own.value), arranging: arranging.value, narrow, doing,
            drop: over.value?.id === tile.id ? over.value.after ? "after" : "before" : undefined, uncopied: uncopied.value?.id === tile.id ? uncopied.value.csv : undefined,
          }))));
  };
});
