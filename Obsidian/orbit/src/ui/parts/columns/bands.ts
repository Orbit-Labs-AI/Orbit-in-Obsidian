import { createElement } from "preact";
import type { Child, State, Ui } from "../../component.ts";
import { drawCell, isNothing, type Fact, type Row, type Verdict } from "../../entries.ts";
import { Icon } from "../../icon.ts";
import { inLanguage, type Language, type Words } from "../../words.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import type { Lane } from "./columns.ts";
import type { Card } from "./layout.ts";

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

function renderBandCard(
  card: Card<Row>,
  props: BandViewProps,
): Child {
  const lead = card.parts[0];
  if (!lead) return null;
  const row = lead.row;
  const id = lead.id;
  const isChosen = props.chosen?.value.has(id) ?? false;
  const isLifted = props.moving?.id === id;
  const shownFacts = props.facts.slice(-2).map(fact => [fact, fact.draw(row)] as const).filter(([, cell]) => !isNothing(cell));

  return createElement("div", { ...props.at("card"), key: card.id },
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
  const laneList = openLanes;

  const cardsFor = (laneId: string, bandId: string): readonly Card<Row>[] =>
    cardsIn(laneId).filter(card => {
      const lead = card.parts[0];
      return lead !== undefined && bandOf(lead.row) === bandId;
    });

  const countBand = (bandId: string): number =>
    laneList.reduce((sum, lane) => sum + cardsFor(lane.id, bandId).reduce((n, c) => n + c.parts.length, 0), 0);

  const cellTarget = (laneId: string, bandId: string): "yes" | "no" | null => {
    if (!moving || moving.verdict === null) return null;
    if (moving.to !== laneId || moving.toBand !== bandId) return null;
    if (moving.from === laneId && moving.fromBand === bandId) return null;
    return isRefused(moving.verdict) ? "no" : "yes";
  };

  if (single) {
    const lane = laneList[0];
    if (!lane) return null;
    return createElement("div", { ...at("band-single"), "data-lane": lane.id },
      bands.map(band => {
        const stored = folds.get(bandKey(band.id));
        const folded = stored === undefined ? Boolean(band.folded) : !stored;
        const cards = cardsFor(lane.id, band.id);
        const count = cards.reduce((n, c) => n + c.parts.length, 0);
        const target = cellTarget(lane.id, band.id);
        return createElement("section", {
          ...at("band", { folded, target }),
          key: band.id,
          "data-lane": lane.id,
          "data-band": band.id,
        },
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
            createElement("span", at("count"), count),
          ),
          !folded && cards.length > 0 && createElement("div", at("band-cards"),
            cards.map(card => renderBandCard(card, props)),
          ),
        );
      }),
    );
  }

  return createElement("div", at("bands"),
    createElement("div", {
      ...at("band-columns"),
      style: { gridTemplateColumns: "repeat(" + Math.max(1, laneList.length) + ", minmax(12em, 1fr))" },
    },
      laneList.map(lane => createElement("div", { ...at("band-col-head"), key: lane.id, "data-lane": lane.id },
        lane.sign && createElement("span", at("sign"), lane.sign),
        createElement("span", at("title"), say(lane.name)),
        createElement("span", at("count"), cardsIn(lane.id).reduce((n, c) => n + c.parts.length, 0)),
      )),
    ),
    bands.map(band => {
      const stored = folds.get(bandKey(band.id));
      const folded = stored === undefined ? Boolean(band.folded) : !stored;
      const total = countBand(band.id);
      return createElement("section", { ...at("band", { folded }), key: band.id, "data-band": band.id },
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
          !isNothing(band.more) && createElement("span", at("late"), drawCell(say, band.more)),
        ),
        !folded && createElement("div", {
          ...at("band-cells"),
          style: { gridTemplateColumns: "repeat(" + Math.max(1, laneList.length) + ", minmax(12em, 1fr))" },
        },
          laneList.map(lane => {
            const cards = cardsFor(lane.id, band.id);
            const target = cellTarget(lane.id, band.id);
            return createElement("div", {
              ...at("band-cell", { empty: cards.length === 0, target }),
              key: lane.id,
              "data-lane": lane.id,
              "data-band": band.id,
            }, cards.map(card => renderBandCard(card, props)));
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
