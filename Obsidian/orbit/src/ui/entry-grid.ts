import { createElement } from "preact";
import type { Child, Live, Ui } from "./component.ts";
import type { Host } from "./host.ts";
import { written } from "./written.ts";
import { drawCell, isWords, type Cell, type Entries, type Fact, type Row } from "./entries.ts";
import type { Line } from "./outline.ts";
import type { ToolbarAction } from "./parts/toolbar/toolbar.ts";
import { UnfoldingAction } from "./parts/unfolding-action/unfolding-action.ts";
import type { Rowset } from "./rowset.ts";
import { stemming } from "./stem.ts";
import { fill, type Language, type Words } from "./words.ts";

export const entryWords = {
  title: ["标题", "Title"], count: ["{count} 项", "{count}"], counts: ["{count} 项，已完成 {done} 项", "{count}, {done} finished"], rest: ["已完成 {count} 项", "{count} finished"], more: ["更多", "More"], unread: ["未读", "Unread"],
} as const satisfies Record<string, Words>;

export type EntryLayout = Pick<Entries<Row>, "name" | "title" | "sign" | "after" | "belongs" | "facts" | "unread" | "actions" | "formatted"> & {
  readonly picks: boolean;
};

type Doing = Pick<Rowset, "fold" | "heading" | "actions"> & {
  readonly at: Ui<{}, {}>["at"];
  readonly language: Live<Language>;
  readonly host: Host;
};

export type EntryCells<H extends EntryLayout> = {
  readonly line: Line<Row>;
  readonly chosen: boolean | null;
  readonly asked: boolean;
  readonly how: H;
  readonly doing: Doing;
};

type Say = (words: Words) => string;

export function groupCount(line: Line<Row>, say: Say) {
  const { count, done, group } = line;
  return group!.more !== undefined ? drawCell(say, group!.more) : say(fill(done ? entryWords.counts : entryWords.count, { count, done }));
}

export function drawnName(cell: Cell, formatted: boolean | undefined, say: Say, host: Host) {
  return formatted && (typeof cell === "string" || isWords(cell)) ? written(typeof cell === "string" ? cell : say(cell), host) : drawCell(say, cell);
}

export function entryName(row: Row, how: EntryLayout, say: Say, host: Host) {
  return [
    how.unread?.(row) && createElement("span", { class: "orbit", "data-unseen": "" }, say(entryWords.unread), " "),
    drawnName(how.title ? how.title(row) : how.name(row), how.formatted, say, host),
  ];
}

export function inlineFact(at: Doing["at"], say: Say, fact: Fact<Row>, cell: Cell, end = false) {
  return createElement("span", { ...at("fact", { end }), key: fact.id },
    createElement("span", { ...at("fact-name"), "data-unseen": fact.named ? undefined : "" }, say(fact.name), " "),
    drawCell(say, cell));
}

export function factCell(at: Doing["at"], fact: Fact<Row>, content: Child | string | number, column?: number) {
  return createElement("div", { ...at("cell", { end: fact.end === true }), key: fact.id, role: "gridcell", "data-fact": fact.id, hidden: column !== undefined && content === null, style: column ? { gridColumn: String(column) } : undefined }, content);
}

export function entryAction({ icon, label, onPress, tone, pressed, blocked }: ToolbarAction, key?: string) {
  return createElement(UnfoldingAction, { key, icon, label, onPress, tone, pressed, blocked, words: "icon", toward: "start" });
}

export function moreActions(doing: Doing, line: Line<Row>, asked: boolean, key?: string) {
  return createElement(UnfoldingAction, { key, icon: "ellipsis", label: entryWords.more, words: "icon", toward: "start", pressed: asked, onPress: () => doing.actions(line) });
}

export function entryGrid<H extends EntryLayout>(
  set: Rowset, at: Doing["at"], language: Live<Language>, layout: Live<H>,
  Cells: (props: EntryCells<H>) => Child, stemOnRow: boolean,
) {
  const { rows, steps, fold, actions, heading } = set;
  const doing = { at, language, fold, actions, heading, host: set.ground.host };
  type Outside = EntryCells<H> & { readonly index: number; readonly away: number | null; readonly stop: boolean };
  function LineView({ index, away, stop, ...inside }: Outside) {
    const { line, chosen, how } = inside;
    const unread = line.row !== null && how.unread?.(line.row) === true;
    const attrs = at("line", { kind: line.kind, away: away !== null, unread, done: line.quiet, chosen: chosen === true });
    return createElement("div", {
      ...stemOnRow ? stemming(attrs, "orbit-stem") : attrs, role: "row", tabIndex: stop ? 0 : -1, "data-id": line.id,
      "aria-level": line.level + 1, "aria-posinset": line.position, "aria-setsize": line.of, "aria-rowindex": index + 2, "aria-expanded": line.open ?? undefined, "aria-selected": chosen ?? undefined,
      style: { "--orbit-level": line.depth, insetBlockStart: away === null ? null : `${away}px` },
    }, createElement(Cells, inside));
  }
  return (chosen: Live<ReadonlySet<string>> | undefined, moves: Entries<Row>["moves"]) => {
    const list = set.lines.value, { above, below } = rows.span.value, here = steps.here();
    const guard = (ref: typeof steps.before) => createElement("i", { ...at("guard"), ref, tabIndex: list.length ? 0 : -1, "aria-hidden": "true", onFocus: steps.onGuard });
    const spacer = (place: "above" | "below", height: number) => createElement("i", {
      ...at("fill"), key: "\n" + place, ref: rows[place], "aria-hidden": "true", style: { blockSize: `${height}px` },
    });
    const body = createElement("div", { ...at("body"), ref: rows.body, role: "rowgroup" },
      spacer("above", above),
      set.drawn().map(({ index, away }) => {
        const line = list[index]!;
        return createElement(LineView, {
          key: line.id, line, index, away, stop: index === here, how: layout.value, doing,
          chosen: chosen && line.row !== null ? chosen.value.has(line.id) : null, asked: set.asked.value === line.id,
        });
      }),
      spacer("below", below),
      moves && createElement("i", { class: "orbit-stems-tail", "aria-hidden": "true" }));
    return { before: guard(steps.before), body, after: guard(steps.after) };
  };
}
