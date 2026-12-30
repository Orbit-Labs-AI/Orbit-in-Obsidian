import { openItem } from "../../../contracts/detail.ts";
import { openPlace, type Found, type ItemSource, type Place } from "../../../contracts/search.ts";
import type { AnyCollection, Key, Of, Stay } from "../../../kernel/index.ts";
import type { RecordProof } from "../../../contracts/identity.ts";
import { asWritten, Chip, fill, h, list, Native, needsUnprovenSign, pair, ProofMark, sentence, type From, type Words } from "../../../ui/index.ts";

export type Row = { id: string; parent: string | null; found: Found; place?: Place | undefined };
export type Kind = { readonly name: Words; readonly icon: string };
type Kinds = Readonly<Record<string, Kind>>;

const FILES: Readonly<Record<string, Kind>> = {
  note: { name: ["笔记", "Note"], icon: "file-text" },
  file: { name: ["附件", "Attachment"], icon: "paperclip" },
  canvas: { name: ["画布", "Canvas"], icon: "layout-dashboard" },
};
const byMeaning: Words = ["按意思匹配", "By meaning"];
const said = (parts: readonly Words[]): Words => [parts.map(one => one[0]).join(" · "), parts.map(one => one[1]).join(" · ")];

function kindOf({ found }: Row, kinds: Kinds): Kind {
  if (found.kind === "file" && /\.canvas$/i.test(found.file ?? "")) return FILES.canvas!;
  return kinds[found.kind] ?? FILES[found.kind] ?? { name: asWritten(found.kind), icon: "file-text" };
}

/** What the sign before the name doesn't say already. */
function factOf({ found, place }: Row): Words | null {
  const at = place?.at;
  const page = at && found.file && /\.pdf$/i.test(found.file) && /^page=[1-9]\d{0,6}$/.test(at) ? Number(at.slice(5)) : null;
  const parts = [...page === null ? [] : [fill(["第 {page} 页", "Page {page}"], { page })], ...found.matches === 0 && !found.reached ? [byMeaning] : []];
  return parts.length ? said(parts) : null;
}

const sameMarks = (a: Place["marks"], b: Place["marks"]) =>
  a.length === b.length && a.every((mark, index) => mark.from === b[index]!.from && mark.to === b[index]!.to);

function shownPlaces(places: readonly Place[]): { place: Place; index: number }[] {
  const used = new Set<number>();
  const shown: { place: Place; index: number }[] = [];
  for (const [index, place] of places.entries()) {
    if (used.has(index)) continue;
    used.add(index);
    if (place.in !== "name") {
      shown.push({ place, index });
      continue;
    }
    const twin = places.findIndex((other, at) =>
      !used.has(at) && other.in === "text" && other.excerpt === place.excerpt && sameMarks(other.marks, place.marks));
    if (twin >= 0) {
      used.add(twin);
      shown.push({ place: { ...place, at: places[twin]!.at }, index });
    } else shown.push({ place, index });
  }
  return shown;
}

export function findRows(found: readonly Found[]): Row[] {
  return found.flatMap(one => {
    const id = JSON.stringify([one.kind, one.item ?? one.file]);
    const places = shownPlaces(one.places);
    const rows: Row[] = [{ id, parent: null, found: one, place: places[0]?.place }];
    for (const { place, index } of places.slice(1)) {
      rows.push({ id: JSON.stringify([id, place.at, index]), parent: id, found: one, place });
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
    key: JSON.stringify([place.in, place.excerpt, place.marks]),
    mount(text) {
      text.classList.add("orbit-search-excerpt");
      const letters = place.excerpt.split("");
      if (place.in === "text") {
        // Empty slots preserve the UTF-16 offsets of matches after Markdown prefixes.
        for (const prefix of place.excerpt.matchAll(/^[ \t]*(?:(?:#{1,6}|[-+*>]|\d{1,9}[.)])[ \t]+)+(?:\[[ xX]\][ \t]+)?(?=\S)/gm)) {
          letters.fill("", prefix.index, prefix.index + prefix[0].length);
        }
      }
      let start = 0;
      for (const { from, to } of place.marks) {
        if (to <= start) continue;
        const mark = text.ownerDocument.createElement("mark");
        mark.textContent = letters.slice(Math.max(start, from), to).join("");
        text.append(letters.slice(start, from).join(""), mark);
        start = to;
      }
      text.append(letters.slice(start).join(""));
    },
  });
}

/** A module that can't load costs only the signs of its own finds. */
export async function tablesOf(sources: readonly { load(): Promise<ItemSource> }[]): Promise<readonly AnyCollection[]> {
  const loaded = await Promise.allSettled(sources.map(source => source.load()));
  return [...new Set(loaded.flatMap(one => one.status === "fulfilled" ? one.value.tables : []))];
}

const name = ({ found }: Row) => found.title || found.file || found.item || found.kind;
const label: Words = ["搜索结果", "Search results"];

export function finds(rows: readonly Row[], onOpen: (row: Row, beside: boolean, from?: From) => void, kinds: Kinds, proofOf: (item: Key) => RecordProof | null = () => null) {
  return list<Row>({
    label, place: "search.main", rows, id: row => row.id, parent: row => row.parent,
    name, title: row => {
      if (row.parent) return h(Native, {
        key: name(row),
        mount(el) {
          el.dataset.unseen = "";
          el.textContent = name(row);
        },
      });
      return row.place?.in === "name" && row.place.excerpt === name(row) ? excerpt(row.place) : asWritten(name(row));
    },
    after: ({ found, parent }) => {
      if (parent) return null;
      const state = found.reached ? pair(found.reached) : found.state && pair(found.state), proof = found.item ? proofOf(found.item) : null;
      return proof && needsUnprovenSign(proof)
        ? sentence(["{state}{sign}", "{state}{sign}"], { state: state ?? null, sign: h(ProofMark, { key: "proof", proof, mode: "icon" }) }) : state;
    },
    sign: row => {
      if (row.parent) return null;
      const kind = kindOf(row, kinds);
      return h(Chip, { icon: kind.icon, label: kind.name, words: "hidden" });
    },
    facts: [{ id: "search.place", name: ["位置", "Place"], width: 144, end: true, draw: factOf }],
    belongs: ({ place, found, parent }) => {
      if (parent) return null;
      const where = [found.where, ...place?.under ?? []].filter(part => part && part !== found.title).join(" › ");
      return where ? asWritten(where) : null;
    },
    more: row => row.place && (row.parent || row.place.in !== "name" || row.place.excerpt !== name(row)) ? excerpt(row.place) : null,
    empty: label, onOpen,
    actions: row => [
      { id: "search.open", icon: "arrow-up-right", label: ["打开", "Open"], onPress: from => onOpen(row, false, from) },
      ...row.found.item ? [] : [{ id: "search.tab", icon: "square-plus", label: ["在新标签页打开", "Open in a new tab"] as Words, onPress: (from: From) => onOpen(row, true, from) }],
    ],
  });
}
