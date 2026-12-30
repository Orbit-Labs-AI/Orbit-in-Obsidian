import { createElement } from "preact";
import type { Child, State, Ui } from "../../component.ts";
import { drawCell, isNothing, type Row, type Verdict } from "../../entries.ts";
import { Icon } from "../../icon.ts";
import type { Words } from "../../words.ts";
import type { Lane } from "./columns.ts";
import { STRIP, type Card } from "./layout.ts";

export interface BandMoving {
  readonly id: string;
  readonly from: string;
  readonly fromBand: string | null;
  readonly to: string | null;
  readonly toBand: string | null;
  readonly verdict: Verdict | null;
}

interface BandViewProps {
  readonly at: Ui<{}, {}>["at"];
  readonly say: (words: Words) => string;
  readonly single: boolean;
  readonly lanes: readonly Lane[];
  readonly bands: readonly Lane[];
  readonly open: readonly {
    readonly lane: Lane;
    readonly sections: readonly { readonly rows: number; readonly tracks: readonly (readonly Card<Row>[])[] }[];
  }[];
  readonly widths: readonly number[];
  readonly moving: BandMoving | null;
  readonly folded: (band: Lane) => boolean;
  readonly toggle: (band: Lane) => void;
  readonly header: (lane: Lane) => Child;
  readonly card: (card: Card<Row>) => Child;
  readonly column: (lane: Lane, track: number) => string;
}

export const bandKey = (id: string) => "band\n" + id;

export function drawBands({ at, say, single, lanes, bands, open, widths, moving, folded, toggle, header, card, column }: BandViewProps): Child {
  const positions = open.map(({ lane }) => single ? 1 : lanes.indexOf(lane) + 1);
  const gridTemplateColumns = single ? "minmax(0, 1fr)" : lanes.map((_, index) => {
    const order = positions.indexOf(index + 1);
    return order < 0 ? `${STRIP}em` : `minmax(0, ${widths[order]}fr)`;
  }).join(" ");
  return createElement("div", { ...at("bands"), style: { gridTemplateColumns, gridTemplateRows: single ? undefined : `auto repeat(${bands.length}, max-content) minmax(0, 1fr)` } },
    !single && lanes.map(header),
    open.length > 0 && bands.map((band, index) => {
      const closed = folded(band), tracks = open.map(({ sections }) => sections[index]!.tracks);
      const total = open.reduce((sum, lane) => sum + lane.sections[index]!.rows, 0);
      return createElement("section", {
        ...at("band", { folded: closed }), key: band.id, "data-band": band.id, "data-lane": single ? open[0]!.lane.id : undefined,
      }, createElement("div", {
        ...at("band-head"), style: { gridColumn: positions[0] }, role: "button", tabIndex: 0, "aria-expanded": !closed,
        onClick: () => toggle(band),
        onKeyDown: (event: KeyboardEvent) => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(band); }
        },
      }, createElement("span", at("fold"), createElement(Icon, { name: closed ? "chevron-right" : "chevron-down" })),
      band.sign && createElement("span", at("sign"), band.sign),
      createElement("span", at("title"), say(band.name)),
      createElement("span", at("count"), total),
      !isNothing(band.more) && createElement("span", at("late"), drawCell(say, band.more))),
      !closed && open.map(({ lane }, i) => {
        const lists = tracks[i]!, target = moving?.verdict && moving.to === lane.id && moving.toBand === band.id && (moving.from !== lane.id || moving.fromBand !== band.id) ? Array.isArray(moving.verdict) ? "yes" : "no" : null;
        return createElement("div", {
          ...at("band-cell", { target }), key: lane.id, "data-lane": lane.id, "data-band": band.id,
          style: { gridColumn: positions[i], gridRow: 2, gridTemplateColumns: `repeat(${lists.length}, minmax(0, 1fr))` },
        }, lists.map((list, track) => createElement("div", { ...at("track"), key: track, "data-column": column(lane, track) }, list.map(card))));
      }));
    }));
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
