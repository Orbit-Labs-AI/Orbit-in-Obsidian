import type { From } from "../../press.ts";
import type { Words } from "../../words.ts";

/** The sections of every menu, in the order in which they always stand. What destroys stands by itself, before any navigation. */
export const SECTIONS = ["open", "change", "talk", "belongs", "share", "other", "danger", "places"] as const;
export type Section = typeof SECTIONS[number];

export type Line = {
  /** Its own name, such as `tasks.archive`, begun with that of its module. The same entry stands there once; two that call one operation with different input have two names. */
  readonly id: string;
  /** A verb with its object, or the name of what is chosen. */
  readonly label: Words;
  readonly icon?: string | undefined;
  /** Quiet words below the label: a folder, a state, what it leads to. */
  readonly note?: Words | undefined;
  /** Its shortcut, such as `Mod+Shift+C`. */
  readonly keys?: string | undefined;
  readonly section?: Section | undefined;
  /** Where it stands in its section, the smaller the earlier. Lines of one module without it stay as they are written. */
  readonly order?: number | undefined;
  /** For a line that switches something on and off. What is on has a check at its end, as what is chosen has; the sign stays what it is. */
  readonly checked?: boolean | undefined;
  /** One step in, as a note below its project. */
  readonly level?: 1 | undefined;
  /** What is chosen now, where one line leads to another view, place or value. */
  readonly current?: boolean | undefined;
  /** How many wait there. A page shows a place that counts as a tool of its own. */
  readonly count?: number | undefined;
  /** Why it cannot be used now: it stands below the label. */
  readonly blocked?: Words | undefined;
  /** What it does, or `menu(…)`, which makes it the head of a menu of its own. */
  readonly onPress: (from: From) => unknown;
};

const moduleOf = (id: string) => id.includes(".") ? id.slice(0, id.indexOf(".")) : "";
const text = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const inSection = (a: Line, b: Line) => SECTIONS.indexOf(a.section ?? "other") - SECTIONS.indexOf(b.section ?? "other") || (a.order ?? 0) - (b.order ?? 0);

/** The lines of all modules in one order that does not depend on who came first, each entry once. */
export function arrange(lines: readonly Line[]): readonly (readonly Line[])[] {
  const once = new Map<string, Line>();
  for (const line of lines) {
    const other = once.get(line.id);
    if (!other || (inSection(line, other) || text(line.label[1], other.label[1])) < 0) once.set(line.id, line);
  }
  const sorted = [...once.values()].sort((a, b) => inSection(a, b) || text(moduleOf(a.id), moduleOf(b.id)));
  return SECTIONS.map(section => sorted.filter(line => (line.section ?? "other") === section)).filter(section => section.length > 0);
}

const plain = (words: string) => words.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
const holds = ({ label, note }: Line, asked: string) => [...label, ...note ?? []].some(words => plain(words).includes(asked));

/** What is left of a menu when somebody types into its search field: found in both languages, in the same order. */
export function narrow(sections: readonly (readonly Line[])[], asked: string): readonly (readonly Line[])[] {
  const wanted = plain(asked);
  return wanted ? sections.map(lines => lines.filter(line => holds(line, wanted))).filter(lines => lines.length > 0) : sections;
}

/** The next line that begins with what was typed. One letter typed again goes on to the next one. */
export function startingWith(lines: readonly Line[], typed: string, from: number): Line | undefined {
  const same = new Set(typed).size === 1, wanted = plain(same ? typed[0]! : typed), begin = same ? from + 1 : Math.max(from, 0);
  return [...lines.slice(begin), ...lines.slice(0, begin)].find(({ label }) => label.some(words => plain(words).startsWith(wanted)));
}
