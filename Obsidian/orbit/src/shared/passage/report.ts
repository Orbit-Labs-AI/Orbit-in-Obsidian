import type { Choice, Evidence, PassageRow, PassageWas, rivalChoices } from "../../contracts/anchor.ts";
import { authorOf, writtenAt } from "../author.ts";
import { sliceSafe } from "./rules.ts";

type Stamp = PassageRow["$"]["made"];

export function projectWas(row: PassageRow): PassageWas | null {
  const pointedBy = authorOf(row.$.made)?.person ?? "";
  const at = writtenAt(row.$.made);
  const time = at !== null ? { at } : {};
  if (row.read) {
    return {
      version: row.read.version, text: row.read.words, end: row.read.end, length: row.read.length,
      headings: [...row.read.headings], pointedBy, ...time,
    };
  }
  const old = row.old?.last ?? row.old?.first;
  if (!old) return null;
  return {
    version: old.text.slice(0, 80), text: old.quote, end: "", length: old.length,
    headings: [...old.headings], pointedBy, ...time,
  };
}

export function choicesOf(row: PassageRow, wrote: Stamp | null, rivals: ReturnType<typeof rivalChoices>): readonly Choice[] {
  const first = row.read?.words ?? (row.old?.last ?? row.old?.first)?.quote ?? "";
  const format = (take: string, value: Evidence | null, stamp: Stamp): Choice => {
    const at = writtenAt(stamp);
    return {
      take,
      original: !value,
      by: authorOf(stamp)?.person ?? "",
      ...(at !== null ? { at } : {}),
      text: sliceSafe(value?.words ?? first, 0, 400),
    };
  };
  return [
    ...(wrote ? [format("shown", row.chosen ?? null, wrote)] : []),
    ...rivals.map(({ value, wrote: rivalStamp }) => format(rivalStamp.act, value, rivalStamp)),
  ];
}
