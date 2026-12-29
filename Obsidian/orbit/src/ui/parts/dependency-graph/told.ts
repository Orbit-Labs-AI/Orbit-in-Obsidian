import { createElement } from "preact";
import type { MapFault, Tie } from "../../../shared/graph/map.ts";
import type { DependencyGraphProps } from "../../causes.ts";
import { component, derived, type Child, type Live, type Ui } from "../../component.ts";
import type { Row } from "../../entries.ts";
import { byKeys, type Opens } from "../../press.ts";
import { s } from "../../schema.ts";
import { asWritten, fill, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { list } from "../list/list.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import { WORDS as ITEM } from "./items.ts";

const WORDS = {
  close: ["关闭说明", "Close the explanation"], actions: ["可以做什么", "What one can do"], none: ["没有", "Nothing"], ended: ["已结束 {count} 项", "{count} finished"],
  faults: ["有 {count} 处要先处理", "{count} things have to be settled first"], loop: ["{count} 项互相等待，谁都无法开始", "{count} tasks wait for each other, so none can begin"],
  duplicate: ["有两份内容不同的记录用了同一个编号", "Two different records have the same ID"], conflicted: ["记录有冲突，打开它来处理", "Its record is in conflict; open it and settle that"], unknownState: ["状态读不出来", "Its status can't be read"],
  waitsFor: ["等待", "waits for"], partOf: ["属于", "is part of"], contains: ["包含", "contains"], related: ["相关的是", "is related to"], cut: ["让“{a}”不再等“{b}”", "“{a}” no longer waits for “{b}”"], cutPart: ["把“{a}”移出“{b}”", "Take “{a}” out of “{b}”"],
} as const satisfies Record<string, Words>;

export const endedWords = (count: number): Words => fill(WORDS.ended, { count });
export const faultWords = (faults: readonly MapFault[]): Words | null => {
  const [first] = faults;
  return first === undefined ? null : faults.length > 1 ? fill(WORDS.faults, { count: faults.length }) : first.is === "loop" ? fill(WORDS.loop, { count: new Set(first.path).size }) : WORDS[first.is];
};

/** What can be told beside the way: the chosen task, the tasks of one card, what has ended, or what has to be settled first. */
export type Telling = { readonly is: "task" | "more"; readonly id: string } | { readonly is: "ended" } | { readonly is: "faults" };
export interface Tells {
  readonly at: Ui<{}, {}>["at"];
  rowOf(id: string): Row | undefined;
  nameOf(id: string): string;
  openIt(id: string, beside: boolean): void;
  /** What one can do with a task; null where that is nothing. */
  menuOf(id: string): Opens | null;
  close(): void;
}

export const Told = component({
  id: "dependency-graph-told", name: ["依赖图旁边的说明", "Explanation beside the dependency graph"], role: "complementary", states: {}, words: WORDS, keys: [{ press: "Escape", does: ["收起说明", "Closes the explanation"] }],
  purpose: ["选中的任务的前因后果，或者一张卡片里的几项任务、已结束的任务、要先处理的问题。", "What comes before and after the chosen task, or the tasks of one card, those that have ended, or what has to be settled first."],
  props: { what: s.own<Telling>(), of: s.own<Live<DependencyGraphProps<Row>>>(), doing: s.own<Tells>() },
}, ui => {
  const { of, doing } = ui.props.peek(), { at, rowOf, nameOf, openIt } = doing;
  const name = (id: string) => createElement("span", { ...at("name"), role: "button", tabIndex: 0, "data-open": "", onClick: (event: MouseEvent) => openIt(id, event.metaKey || event.ctrlKey), onKeyDown: byKeys(() => openIt(id, false)) }, nameOf(id));
  /** Tasks one below the other, with the same functions of their owner as on their cards. */
  const inList = { id: (id: string) => id, name: nameOf, sign: (id: string) => { const { sign, other } = of.value, row = rowOf(id); return row === undefined ? other(id).sign ?? null : sign?.(row) ?? null; }, onOpen: openIt, actions: (id: string) => { const row = rowOf(id); return row === undefined ? [] : of.value.actions?.(row) ?? []; } };
  const facts = derived(() => of.value.facts.map(fact => ({ ...fact, draw: (id: string) => { const row = rowOf(id); return row === undefined ? null : fact.draw(row); } })));
  const listed = (is: string, label: Words, ids: readonly string[]) => list<string>({ ...inList, label, place: `${of.value.place} ${is}`, rows: ids, facts: facts.value, empty: WORDS.none });

  const repair = (cut: Tie | null) => {
    const { ties } = of.value;
    if (!cut || !ties) return null;
    const may = ties.mayRemove(cut), [a, b] = cut.kind === "blocks" ? [cut.to, cut.from] : [cut.from, cut.to];
    return createElement(Button, { label: fill(cut.kind === "parent" ? WORDS.cutPart : WORDS.cut, { a: nameOf(a), b: nameOf(b) }), icon: "x", ...may !== true && { blocked: may }, onPress: ({ event }) => ties.remove(cut, event) });
  };
  const line = (key: string | number, ...kids: unknown[]) => createElement("p", { class: "orbit", key }, ...kids as Child[]);
  const fault = (fault: MapFault, index: number) => createElement("div", { ...at("fault"), key: index }, fault.is === "loop"
    ? [fault.path.map((task, step) => line(step, step > 0 && [ui.say(fault.via[step - 1] ?? "waitsFor"), " "], fault.path.indexOf(task) === step ? name(task) : `“${nameOf(task)}”`)), repair(fault.cut)]
    : [line("name", name(fault.task)), line("says", ui.say(fault.is))]);

  const told = (what: Telling): readonly [Words, unknown] => {
    const { map, explains } = of.value;
    if (what.is === "task") return [asWritten(nameOf(what.id)), explains(what.id)];
    if (what.is === "ended") { const closed = map?.closed ?? [], label = endedWords(closed.length); return [label, listed("ended", label, closed)]; }
    if (what.is === "faults") return [faultWords(map?.faults ?? []) ?? WORDS.none, map?.faults.map(fault)];
    const card = map?.items.find(item => item.key === what.id), ids = card?.is === "more" ? card.tasks : [], label = fill(ITEM.more, { count: ids.length });
    return [label, listed("more", label, ids)];
  };
  return ({ what }) => {
    const [label, says] = told(what), menu = what.is === "task" ? doing.menuOf(what.id) : null;
    return createElement("aside", { ...at("explains"), "aria-labelledby": ui.id("about"), onKeyDown: (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); doing.close(); } } },
      createElement("div", at("top"), createElement("h4", { ...at("about"), id: ui.id("about") }, what.is === "task" ? name(what.id) : ui.say(label)), createElement("div", at("close"), createElement(UnfoldingAction, { icon: "x", label: WORDS.close, words: "icon", toward: "start", onPress: doing.close }))),
      createElement("div", at("told"), says as Child),
      menu && createElement("div", at("foot"), createElement(Button, { label: WORDS.actions, icon: "ellipsis", onPress: menu })));
  };
});
