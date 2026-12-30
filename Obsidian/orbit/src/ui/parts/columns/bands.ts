import { createElement } from "preact";
import type { Child, State, Ui } from "../../component.ts";
import { drawCell, isNothing, type Fact, type Row, type Verdict } from "../../entries.ts";
import { Icon } from "../../icon.ts";
import { inLanguage, type Language, type Words } from "../../words.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import type { Lane } from "./columns.ts";
import type { Card, Part } from "./layout.ts";

export interface BandMoving {
  readonly id: string;
  readonly from: string;
  readonly fromBand: string | null;
  readonly to: string | null;
  readonly toBand: string | null;
  readonly verdict: Verdict | null;
}

export interface BandViewProps {
  readonly at: Ui<{}, {}>["at"];
  readonly say: (words: Words) => string;
  readonly language: Language;
  readonly single: boolean;
  readonly openLanes: readonly Lane[];
  readonly bands: readonly Lane[];
  readonly bandOf: (row: Row) => string;
  readonly cardsIn: (laneId: string) => readonly Card<Row>[];
  readonly folds: ReadonlyMap<string, boolean>;
  readonly toggleBand: (bandId: string) => void;
  readonly name: (row: Row) => string;
  readonly sign?: ((row: Row) => Child) | undefined;
  readonly facts: readonly Fact<Row>[];
  readonly chosen?: State<ReadonlySet<string>> | undefined;
  readonly moving: BandMoving | null;
  readonly canAct: boolean;
  readonly moreLabel: Words;
  readonly onOpen?: ((row: Row, beside: boolean) => unknown) | undefined;
  readonly onMenu: (id: string) => void;
  readonly onToggleChosen?: ((id: string, shift: boolean) => void) | undefined;
}

const isRefused = (verdict: Verdict): verdict is { readonly refused: Words } => !Array.isArray(verdict);
export const bandKey = (id: string) => "band\n" + id;

function renderBandPart({ row, id }: Part<Row>, props: BandViewProps): Child {
  const isChosen = props.chosen?.value.has(id) ?? false;
  const isLifted = props.moving?.id === id;
  const shownFacts = props.facts.slice(-2).map(fact => [fact, fact.draw(row)] as const).filter(([, cell]) => !isNothing(cell));

  return createElement("div", { ...props.at("card"), key: id },
    createElement("div", {
      ...props.at("entry", { lifted: isLifted, chosen: isChosen }),
      "data-id": id,
      role: "row",
      tabIndex: 0,
      onClick: (event: MouseEvent) => {
        if ((event.target as Element).closest("button")) return;
        if (props.chosen && (event.shiftKey || props.chosen.peek().size > 0)) {
          event.preventDefault();
          props.onToggleChosen?.(id, event.shiftKey);
          return;
        }
        props.onOpen?.(row, event.metaKey || event.ctrlKey);
      },
    },
      createElement("div", props.at("line"),
        props.sign && createElement("span", props.at("sign"), props.sign(row)),
        createElement("span", props.at("name"), props.name(row)),
        props.canAct && createElement(UnfoldingAction, {
          icon: "ellipsis",
          label: props.moreLabel,
          words: "icon",
          toward: "start",
          onPress: () => props.onMenu(id),
        }),
      ),
      shownFacts.length > 0 && createElement("div", props.at("main"),
        shownFacts.map(([fact, cell]) => createElement("span", { ...props.at("fact", { end: fact.end === true }), key: fact.id }, drawCell(w => inLanguage(w, props.language), cell))),
      ),
    ),
  );
}

export function drawBands(props: BandViewProps): Child {
  const { at, say, single, openLanes, bands, bandOf, cardsIn, folds, toggleBand, moving } = props;
  const lanes = (single ? openLanes.slice(0, 1) : openLanes).map(lane => {
    const parts = cardsIn(lane.id).flatMap(card => card.parts);
    return { lane, count: parts.length, byBand: Map.groupBy(parts, part => bandOf(part.row)) };
  });
  const foldedBand = (band: Lane) => {
    const stored = folds.get(bandKey(band.id));
    return stored === undefined ? Boolean(band.folded) : !stored;
  };

  const heading = (band: Lane, folded: boolean, total: number) =>
    createElement("div", {
      ...at("band-head"),
      role: "button",
      tabIndex: 0,
      "aria-expanded": !folded,
      onClick: () => toggleBand(band.id),
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          toggleBand(band.id);
        }
      },
    },
      createElement("span", at("fold"), createElement(Icon, { name: folded ? "chevron-right" : "chevron-down" })),
      band.sign && createElement("span", at("sign"), band.sign),
      createElement("span", at("title"), say(band.name)),
      createElement("span", at("count"), total),
      !single && !isNothing(band.more) && createElement("span", at("late"), drawCell(say, band.more)),
    );

  const cellTarget = (laneId: string, bandId: string): "yes" | "no" | null => {
    if (!moving || moving.verdict === null) return null;
    if (moving.to !== laneId || moving.toBand !== bandId) return null;
    if (moving.from === laneId && moving.fromBand === bandId) return null;
    return isRefused(moving.verdict) ? "no" : "yes";
  };

  if (single) {
    const first = lanes[0];
    if (!first) return null;
    const { lane, byBand } = first;
    return createElement("div", { ...at("band-single"), "data-lane": lane.id },
      bands.map(band => {
        const folded = foldedBand(band);
        const parts = byBand.get(band.id) ?? [];
        const target = cellTarget(lane.id, band.id);
        return createElement("section", {
          ...at("band", { folded, target }),
          key: band.id,
          "data-lane": lane.id,
          "data-band": band.id,
        },
          heading(band, folded, parts.length),
          !folded && parts.length > 0 && createElement("div", at("band-cards"),
            parts.map(part => renderBandPart(part, props)),
          ),
        );
      }),
    );
  }

  const style = { gridTemplateColumns: "repeat(" + Math.max(1, lanes.length) + ", minmax(12em, 1fr))" };
  return createElement("div", at("bands"),
    createElement("div", { ...at("band-columns"), style },
      lanes.map(({ lane, count }) => createElement("div", { ...at("band-col-head"), key: lane.id, "data-lane": lane.id },
        lane.sign && createElement("span", at("sign"), lane.sign),
        createElement("span", at("title"), say(lane.name)),
        createElement("span", at("count"), count),
      )),
    ),
    bands.map(band => {
      const folded = foldedBand(band);
      const total = lanes.reduce((sum, { byBand }) => sum + (byBand.get(band.id)?.length ?? 0), 0);
      return createElement("section", { ...at("band", { folded }), key: band.id, "data-band": band.id },
        heading(band, folded, total),
        !folded && createElement("div", { ...at("band-cells"), style },
          lanes.map(({ lane, byBand }) => {
            const parts = byBand.get(band.id) ?? [];
            const target = cellTarget(lane.id, band.id);
            return createElement("div", {
              ...at("band-cell", { empty: parts.length === 0, target }),
              key: lane.id,
              "data-lane": lane.id,
              "data-band": band.id,
            }, parts.map(part => renderBandPart(part, props)));
          }),
        ),
      );
    }),
  );
}

export function toggleChosenSet(
  chosen: State<ReadonlySet<string>>,
  orderedIds: readonly string[],
  id: string,
  lastId: string | null,
  shift: boolean,
): string {
  const next = new Set(chosen.peek());
  if (shift && lastId && orderedIds.includes(lastId) && orderedIds.includes(id)) {
    const a = orderedIds.indexOf(lastId);
    const b = orderedIds.indexOf(id);
    const [from, to] = a <= b ? [a, b] : [b, a];
    for (let i = from; i <= to; i += 1) next.add(orderedIds[i]!);
  } else if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  chosen.value = next;
  return id;
}
