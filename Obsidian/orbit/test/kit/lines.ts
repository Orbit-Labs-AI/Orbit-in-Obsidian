import type { Line, Press } from "../../src/kernel/index.ts";

/** What can be pressed in a line of the settings: the button of a row, the ways that a state or something to do offers, and what stands beside an entry. */
export function pressesOf(line: Line): readonly Press[] {
  switch (line.kind) {
    case "row": return line.control && "act" in line.control && line.control.act ? [line.control.act] : [];
    case "state": case "todo": return [...line.act ? [line.act] : [], ...line.or ?? []];
    case "item": return line.acts ?? [];
    case "section": return [];
  }
}
/** The operation, dialog or view behind it. */
export const pressedId = (press: Press): string => "opens" in press ? press.opens.id : press.by.id;
