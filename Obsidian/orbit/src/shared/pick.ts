import type { PickedItem } from "../contracts/editor.ts";

type PickedSpan = Pick<PickedItem, "from" | "to" | "text"> & Partial<PickedItem>;

interface PickText {
  readonly length: number;
  sliceString(from: number, to: number): string;
}

const LONGER_NAME = /^[A-Za-z0-9_-]/;
const BEFORE_PICK = /[A-Za-z0-9_@/\\.+-]/;

const isWholeLink = (text: string): boolean =>
  (text.startsWith("[") && text.endsWith(")"))
  || (text.startsWith("[[") && text.endsWith("]]"));

function oddBackslashesBefore(doc: PickText, pos: number): boolean {
  let count = 0;
  let at = pos;
  while (at > 0 && doc.sliceString(at - 1, at) === "\\") {
    count++;
    at--;
  }
  return (count & 1) === 1;
}

export const pickIntact = (doc: PickText, { from, to, text }: PickedSpan): boolean =>
  from >= 0
  && from < to
  && to <= doc.length
  && doc.sliceString(from, to) === text;

export const pickStands = (doc: PickText, pick: PickedSpan): boolean => {
  if (!pickIntact(doc, pick)) return false;
  if (isWholeLink(pick.text)) {
    if (pick.from === 0) return true;
    const prev = doc.sliceString(pick.from - 1, pick.from);
    if (prev === "\\") return !oddBackslashesBefore(doc, pick.from);
    if (prev === "!") return oddBackslashesBefore(doc, pick.from - 1);
    return true;
  }
  return (
    (pick.from === 0 || !BEFORE_PICK.test(doc.sliceString(pick.from - 1, pick.from)))
    && !LONGER_NAME.test(doc.sliceString(pick.to, pick.to + 1))
  );
};
