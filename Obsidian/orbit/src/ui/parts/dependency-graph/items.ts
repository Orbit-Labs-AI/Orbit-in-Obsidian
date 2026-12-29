import { createElement, createRef } from "preact";
import type { Beside } from "../../causes.ts";
import { component, derived, state, type Child, type Live, type Ui } from "../../component.ts";
import { drawCell, isNothing, type Entries, type Fact, type Row } from "../../entries.ts";
import { isCut } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { named } from "../../named.ts";
import { byKeys } from "../../press.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";

/** What every item asks of the whole picture; it stays the same object, so an item is drawn again only for a reason of its own. */
export interface Doing {
  readonly at: Ui<{}, {}>["at"];
  /** The one that Tab leads to. */
  readonly here: Live<string | null>;
  readonly chosen: Live<string | null>;
  /** Changes with the width of the steps: then a name has to be looked at again, whether it is cut off. */
  readonly widths: Live<string>;
  /** On the way of the chosen one; null while nothing is chosen. */
  readonly near: Live<ReadonlySet<string> | null>;
}
export type How = Pick<Entries<Row>, "name" | "title" | "sign" | "after" | "more" | "belongs" | "facts" | "unread" | "done">;
/** A card has its name and facts, a mark only its sign, a head is the first line of a frame, and a signpost stands for what lies outside of the view. */
export type Look = "card" | "mark" | "named" | "head" | "before" | "after";

export const WORDS = {
  whole: ["全文", "Full name"], unread: ["未读", "Unread"], outside: ["不在这个视图里", "Not in this view"], late: ["截止日期早于它等待的内容", "Due before what it waits for"],
  fold: ["收起它的子任务", "Collapse its parts"], unfold: ["展开它的子任务", "Show its parts"], closed: ["已结束的 {count} 项", "{count} that have ended"],
} as const satisfies Record<string, Words>;

/** Name and facts of one task, or its mark where there is no room for a name. It keeps its element when it becomes the other, and with it the focus. */
export const Item = component({
  id: "dependency-graph-item", name: ["依赖图里的一项", "Item of the dependency graph"], purpose: ["依赖图里的一张卡片、一个标记或一个框的标题。", "A card, a mark or the head of a frame in the dependency graph."], role: "row", keys: [], words: WORDS, states: {},
  props: {
    id: s.text(), row: s.own<Row | undefined>(), beside: s.own<Beside | null>(), look: s.own<Look>(), step: s.number(), depth: s.number(), how: s.own<How>(), doing: s.own<Doing>(),
    /** On the chain that decides an end. */
    chain: s.flag(), late: s.flag(), apart: s.flag(), collapsed: s.optional(s.flag()), closed: s.number(), facts: s.own<readonly Fact<Row>[]>(), port: s.flag(),
  },
}, ui => {
  const { doing } = ui.props.peek(), id = derived(() => ui.props.value.id), title = createRef<HTMLElement>(), whole = state(false), cut = state(false);
  const stop = derived(() => doing.here.value === id.value), chosen = derived(() => doing.chosen.value === id.value), near = derived(() => doing.near.value?.has(id.value) ?? null);
  /** A name is folded only when that saves two lines at least: the word that unfolds it takes one itself. */
  ui.drawn(() => {
    const at = title.current;
    if (!at || whole.peek()) return;
    if (isCut(at) && at.scrollHeight - at.clientHeight < 1.5 * parseFloat(ui.ground.win.peek().getComputedStyle(at).lineHeight)) whole.value = true; else cut.value = isCut(at);
  });
  const { at } = doing;
  return ({ id, row, beside, look, step, depth, how, chain, late, apart, collapsed, closed, facts, port }) => {
    const say = (words: Words) => ui.say(words), known = row !== undefined, mark = look === "mark", post = look === "before" || look === "after", unread = known && how.unread?.(row) === true;
    const sign = known ? how.sign?.(row) : beside?.sign, text = known ? how.name(row) : beside?.name ?? "", opens = known || beside?.onOpen !== undefined;
    const about = {
      ...at("item", { look, chain, chosen: chosen.value, near: near.value === true, off: near.value === false && !chosen.value, unread, done: known && Boolean(how.done?.(row)) }),
      role: "row", tabIndex: stop.value ? 0 : -1, "data-id": id, "aria-level": depth + 1, "aria-selected": chosen.value, "aria-expanded": collapsed === undefined ? undefined : !collapsed,
    }, dot = createElement("i", at("dot"));
    if (mark) return createElement("div", { ...about, "data-mark": id, "aria-label": late ? `${text}, ${ui.say("late")}` : text }, createElement("div", { ...at("cell"), role: "gridcell", "aria-colindex": step + 1 }, sign ?? dot, late && createElement("span", at("late"), createElement(Icon, { name: "circle-alert" }))));
    doing.widths.value;
    const said = known ? facts.map(fact => [fact, fact.draw(row)] as const).filter(([, cell]) => !isNothing(cell)) : [], belongs = known ? how.belongs?.(row, apart) : null, more = known && look === "card" ? how.more?.(row) : null;
    const line = (part: string, ...kids: unknown[]) => createElement("div", at(part), ...kids as Child[]);
    return createElement("div", about, createElement("div", { ...at("cell"), role: "gridcell", "aria-colindex": step + 1 },
      !isNothing(belongs) && line("belongs", drawCell(say, belongs)),
      line("title",
        createElement("span", at("sign"), post && createElement(Icon, { name: look === "before" ? "arrow-left" : "arrow-right" }), sign ?? (post ? null : dot)),
        createElement("span", { ...at("name", { whole: whole.value }), ref: title, ...opens && { "data-open": "" } }, unread && createElement("span", { class: "orbit", "data-unseen": "" }, ui.say("unread"), " "), ...known ? named(how, row, say, at("after")) as Child[] : [text]),
        collapsed !== undefined && createElement("span", { ...at("fold"), "data-fold": id, "aria-hidden": "true" }, createElement(Icon, { name: collapsed ? "chevron-right" : "chevron-down" })),
        closed > 0 && createElement("span", { ...at("closed"), role: "button", tabIndex: 0, "data-closed": id, "aria-label": ui.say(WORDS.closed).replace("{count}", String(closed)) }, createElement(Icon, { name: "circle-check" }), closed)),
      cut.value && !whole.value && line("quiet", createElement("span", { ...at("whole"), role: "button", tabIndex: 0, "data-whole": "", onClick: () => { whole.value = true; }, onKeyDown: byKeys(() => { whole.value = true; }) }, ui.say("whole"))),
      post && line("quiet", ui.say("outside")),
      said.length > 0 && line("facts", said.map(([fact, cell]) => createElement("span", { ...at("fact"), key: fact.id }, createElement("span", { ...at("fact-name"), "data-unseen": fact.named ? undefined : "" }, say(fact.name), " "), drawCell(say, cell)))),
      !isNothing(more) && line("quiet", drawCell(say, more)),
      late && createElement("span", at("late"), createElement(Icon, { name: "circle-alert" }), ui.say("late"))),
    port && createElement("i", { ...at("port"), "data-port": id, "aria-hidden": "true" }));
  };
});
