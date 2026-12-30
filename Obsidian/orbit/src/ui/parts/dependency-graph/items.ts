import { createElement, createRef } from "preact";
import type { Beside } from "../../causes.ts";
import { component, derived, state, type Child, type Live, type Ui } from "../../component.ts";
import { drawCell, isNothing, type Entries, type Row } from "../../entries.ts";
import { isCut } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { named } from "../../named.ts";
import { byKeys } from "../../press.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";

/** What every card asks of the whole picture; it stays the same object, so a card is drawn again only for a reason of its own. */
export interface Doing {
  readonly at: Ui<{}, {}>["at"];
  /** The one that Tab leads to. */
  readonly here: Live<string | null>;
  readonly chosen: Live<string | null>;
  /** Changes with the width of the columns: then a name has to be looked at again, whether it is cut off. */
  readonly widths: Live<string>;
  /** On the way of the chosen one; null while nothing is chosen. */
  readonly near: Live<ReadonlySet<string> | null>;
}
export type How = Pick<Entries<Row>, "name" | "title" | "sign" | "after" | "belongs" | "facts" | "unread" | "done"> & { readonly day: string };
/** A task, a parent that one can go into, one card for several tasks in any order, or the goal at the end. */
export type Look = "task" | "parent" | "more" | "goal";

export const WORDS = {
  whole: ["全文", "Full name"], unread: ["未读", "Unread"], late: ["早于它等待的内容或自己的子任务", "before something it waits for or a subtask of its own"],
  parts: ["{count} 个子任务", "{count} subtasks"], part: ["1 个子任务", "1 subtask"], more: ["{count} 项，不分先后", "{count} tasks, in any order"], outside: ["筛选没有包括它", "Left out by the filter"],
} as const satisfies Record<string, Words>;

/** The name of one task with the sign of its state. Who and when stand on it when it can be done now or is chosen, and a day that contradicts another one always. */
export const Item = component({
  id: "dependency-graph-item", name: ["依赖图里的一张卡片", "Card of the dependency graph"], purpose: ["依赖图里的一项任务、一个可以走进去的父任务、几项不分先后的任务，或者终点。", "A task, a parent that one can go into, several tasks in any order, or the goal."], role: "row", keys: [], words: WORDS, states: {},
  props: {
    id: s.text(), row: s.own<Row | undefined>(), beside: s.own<Beside | null>(), look: s.own<Look>(), column: s.number(), how: s.own<How>(), doing: s.own<Doing>(),
    /** How many are open in a parent, or for how many a card stands. */
    count: s.number(),
    now: s.flag(), outside: s.flag(), port: s.flag(),
    /** Its day contradicts another one; of all of them it is what has to be settled first, and no line says so. */
    late: s.flag(), first: s.flag(),
    /** It is part of something else than the goal; the chosen one says of what. */
    apart: s.flag(),
  },
}, ui => {
  const { doing } = ui.props.peek(), id = derived(() => ui.props.value.id), title = createRef<HTMLElement>(), whole = state(false), cut = state(false);
  const stop = derived(() => doing.here.value === id.value), chosen = derived(() => doing.chosen.value === id.value), near = derived(() => doing.near.value?.has(id.value) ?? null);
  /** A name is folded only when that saves two lines at least: the word that unfolds it takes one itself. */
  const measure = () => {
    const at = title.current;
    if (!at || whole.peek()) return;
    const cs = ui.ground.win.peek().getComputedStyle(at), lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.4;
    if (isCut(at) && at.scrollHeight - at.clientHeight < 1.5 * lh) whole.value = true; else cut.value = isCut(at);
  };
  let observed: HTMLElement | null = null, stopSize: (() => void) | null = null;
  ui.drawn(() => {
    const at = title.current;
    if (at !== observed) {
      stopSize?.();
      observed = at;
      stopSize = at ? ui.life.size(at, measure) : null;
    }
    measure();
  });
  const { at } = doing;
  return ({ id, row, beside, look, column, how, count, now, late, first, outside, port, apart }) => {
    const say = (words: Words) => ui.say(words), known = row !== undefined, mine = chosen.value, unread = known && how.unread?.(row) === true, several = look === "more";
    const sign = known ? how.sign?.(row) : beside?.sign, opens = !several && (known || beside?.onOpen !== undefined), name = several ? [say(fill(WORDS.more, { count }))] : known ? named({ ...how, ...!mine && { after: undefined } }, row, say, at("after")) as Child[] : [beside?.name ?? ""];
    const facts = !known ? [] : (now || mine ? how.facts : late && look !== "goal" ? how.facts.filter(fact => fact.id === how.day) : []).map(fact => [fact, fact.draw(row)] as const).filter(([, cell]) => !isNothing(cell)), belongs = known && mine ? how.belongs?.(row, apart) : null;
    const full = look === "goal" || whole.value;
    const line = (part: string, ...kids: unknown[]) => createElement("div", { ...at(part), "data-inline-facts": part === "facts" ? "card" : undefined }, ...kids as Child[]);
    doing.widths.value;
    return createElement("div", {
      ...at("item", { look, now, chosen: mine, near: near.value === true, off: near.value === false && !mine, outside, unread, done: known && Boolean(how.done?.(row)) }), role: "row", tabIndex: stop.value ? 0 : -1, "data-id": id, "aria-selected": mine,
    }, createElement("div", { ...at("cell"), role: "gridcell", "aria-colindex": column + 1 },
      line("title",
        createElement("span", at("sign"), several ? createElement(Icon, { name: "layers" }) : sign ?? createElement("i", at("dot"))),
        createElement("span", { ...at("name", { whole: full }), ref: full ? null : title, ...opens && { "data-open": "" } }, unread && createElement("span", { class: "orbit", "data-unseen": "" }, ui.say("unread"), " "), ...name)),
      cut.value && !full && line("quiet", createElement("span", { ...at("whole"), role: "button", tabIndex: 0, "data-whole": "", onClick: () => { whole.value = true; }, onKeyDown: byKeys(() => { whole.value = true; }) }, ui.say("whole"))),
      !isNothing(belongs) && line("quiet", drawCell(say, belongs)),
      facts.length > 0 && line("facts", facts.map(([fact, cell]) => { const wrong = late && fact.id === how.day; return createElement("span", { ...at("fact", { end: fact.id === how.day || fact.end === true, late: wrong, first: wrong && first }), key: fact.id }, wrong && createElement(Icon, { name: "circle-alert" }), createElement("span", { ...at("fact-name"), "data-unseen": fact.named ? undefined : "" }, say(fact.name), " "), drawCell(say, cell), wrong && createElement("span", { class: "orbit", "data-unseen": "" }, ", ", ui.say("late"))); })),
      look === "parent" && count > 0 && line("quiet", createElement("span", { ...at("into"), role: "button", "data-into": id }, ui.say(count === 1 ? "part" : fill(WORDS.parts, { count })), createElement(Icon, { name: "chevron-right" }))),
      mine && outside && line("quiet", ui.say("outside"))),
    port && createElement("i", { ...at("port"), "data-port": id, "aria-hidden": "true" }));
  };
});
