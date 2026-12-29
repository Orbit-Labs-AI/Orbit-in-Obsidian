import { openItem } from "../../../contracts/detail.ts";
import { openPlace, type Found, type Place } from "../../../contracts/search.ts";
import type { Of, Stay } from "../../../kernel/index.ts";
import { asWritten, h, list, Native, pair, type From, type Words } from "../../../ui/index.ts";

export type Row = { id: string; parent: string | null; found: Found; place?: Place | undefined };

export function findRows(found: readonly Found[]): Row[] {
  return found.flatMap(one => {
    const id = JSON.stringify([one.kind, one.item ?? one.file]);
    const rows: Row[] = [{ id, parent: null, found: one, place: one.places[0] }];
    for (const [index, place] of one.places.entries()) {
      if (index) rows.push({ id: JSON.stringify([id, place.at, index]), parent: id, found: one, place });
    }
    return rows;
  });
}

export function openAt({ found, place }: Row, beside: boolean): Of<typeof openPlace.input> {
  const mark = place?.marks[0];
  return {
    file: found.file!, beside: beside ? "tab" : "here",
    ...(place?.at && { at: place.at }), ...(found.version && { version: found.version }),
    ...(mark && { mark: place!.excerpt.slice(mark.from, mark.to) }),
  };
}

export async function open(stay: Stay, row: Row, beside: boolean) {
  if (row.found.item) {
    const { out } = await stay.call(openItem, { item: row.found.item, ...(row.place?.at && { at: row.place.at }) });
    return out.shown === "dialog";
  }
  if (!row.found.file) return false;
  return (await stay.call(openPlace, openAt(row, beside))).out.shown === "here";
}

function excerpt(place: Place) {
  return h(Native, {
    key: JSON.stringify([place.excerpt, place.marks]),
    mount(el) {
      el.classList.add("orbit-search-excerpt");
      let start = 0;
      for (const { from, to } of place.marks) {
        if (to <= start) continue;
        const mark = el.ownerDocument.createElement("mark");
        mark.textContent = place.excerpt.slice(Math.max(start, from), to);
        el.append(place.excerpt.slice(start, from), mark);
        start = to;
      }
      el.append(place.excerpt.slice(start));
    },
  });
}

const name = ({ found }: Row) => found.title || found.file || found.item || found.kind;
const label: Words = ["搜索结果", "Search results"];

export function finds(rows: readonly Row[], onOpen: (row: Row, beside: boolean, from?: From) => void) {
  return list<Row>({
    label, place: "search.main", rows, id: row => row.id, parent: row => row.parent,
    name, title: row => row.place?.in === "name" && row.place.excerpt === name(row) ? excerpt(row.place) : asWritten(name(row)),
    after: ({ found }) => found.state && pair(found.state),
    facts: [],
    belongs: ({ place, found }) => {
      const where = [found.where, ...place?.under ?? []].filter(Boolean).join(" › ");
      return where ? asWritten(where) : null;
    },
    more: row => row.place && (row.place.in !== "name" || row.place.excerpt !== name(row)) ? excerpt(row.place) : null,
    empty: label, onOpen,
    actions: row => [
      { id: "search.open", icon: "arrow-up-right", label: ["打开", "Open"], onPress: from => onOpen(row, false, from) },
      ...row.found.item ? [] : [{ id: "search.tab", icon: "square-plus", label: ["在新标签页打开", "Open in a new tab"] as Words, onPress: (from: From) => onOpen(row, true, from) }],
    ],
  });
}
