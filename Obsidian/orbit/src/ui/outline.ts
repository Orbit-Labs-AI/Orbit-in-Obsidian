import type { Entries, Group } from "./entries.ts";
import type { Words } from "./words.ts";
import { flatten } from "./tree.ts";

/** One line of an outline: a heading, a row, or the line that stands for finished rows. */
export type Line<T> = {
  readonly kind: "group" | "row" | "rest";
  readonly id: string;
  readonly row: T | null;
  readonly group: Group | null;
  /** How many rows a heading or a line for finished ones stands for, and how many of them are finished; a finished row says 1. */
  readonly count: number;
  readonly done: number;
  /** A row that is closed, whether it was finished or not. */
  readonly quiet: boolean;
  /** What the line for closed rows says of them when they weren't finished; null for finished ones. */
  readonly said: Words | null;
  /** The level for a screen reader, headings included. */
  readonly level: number;
  /** The level that one sees: how many rows it is a part of. */
  readonly depth: number;
  readonly parent: string | null;
  /** Null when nothing lies below it. */
  readonly open: boolean | null;
  readonly position: number;
  readonly of: number;
  /** It is a part of something that does not stand above it. */
  readonly apart: boolean;
};

export type Shape<T> = Pick<Entries<T>, "rows" | "id" | "parent" | "shut" | "group" | "groups" | "done">;
/** What a person has opened or collapsed himself; everything else follows its own rule. */
export type Folds = ReadonlyMap<string, boolean>;

/** Fewer finished rows of a level than this stay where they are. */
const GATHER = 3;
const OTHERS: Group = { id: "", name: ["其他", "Other"] };
export const groupKey = (id: string): string => `group\n${id}`;
const restKey = (parent: string | null, said: Words | null) => `rest\n${parent ?? ""}${said ? `\n${said[1]}` : ""}`;

/** A key of its own for every row, also when two have the same ID, so that none is lost. */
export function keysOf<T>(rows: readonly T[], id: (row: T) => string): readonly string[] {
  const used = new Set<string>();
  return rows.map(row => {
    const own = id(row);
    let key = own;
    for (let turn = 2; used.has(key); turn += 1) key = `${own}\n${turn}`;
    used.add(key);
    return key;
  });
}

type Node<T> = { readonly kind: Line<T>["kind"]; readonly key: string; readonly row: T | null; readonly group: Group | null; parent: string | null; count: number; done: number; quiet: boolean; readonly said: Words | null; readonly whole: string | null };

const KEYS = ["kind", "id", "row", "group", "count", "done", "quiet", "said", "level", "depth", "parent", "open", "position", "of", "apart"] as const;
const same = <T>(a: Line<T>, b: Line<T>) => KEYS.every(key => a[key] === b[key]);

/** Every row once, under its heading and its whole. A line that has not changed is the same object as `before`, so that only what changed is drawn again. */
export function outline<T>({ rows, id, parent, shut: closes, group, groups = [], done }: Shape<T>, folds: Folds, before: ReadonlyMap<string, Line<T>> = new Map()): Line<T>[] {
  const keys = keysOf(rows, id), nodes = new Map<string, Node<T>>(keys.map((key, at) => [key, { kind: "row", key, row: rows[at]!, group: null, parent: null, count: 0, done: 0, quiet: false, said: null, whole: parent?.(rows[at]!) ?? null }]));
  for (const key of keys) { const node = nodes.get(key)!; node.parent = node.whole !== null && node.whole !== key && nodes.has(node.whole) ? node.whole : null; }

  const closed = new Map<string, Words | null>();
  if (done) for (const key of keys) {
    const node = nodes.get(key)!, how = done(node.row!);
    if (!how) continue;
    closed.set(key, how === true ? null : how);
    node.quiet = true;
    node.done = how === true ? 1 : 0;
  }
  if (closed.size && closed.size < keys.length) {
    const live = new Set<string>(), gathered = new Map<string, { readonly at: string | null; readonly said: Words | null; readonly list: string[] }>();
    for (const key of keys) if (!closed.has(key)) for (let up: string | null = key; up !== null && !live.has(up); up = nodes.get(up)!.parent) live.add(up);
    const headed = new Map<string | null, string>();
    if (group) for (const key of keys) { const node = nodes.get(key)!; if (node.parent === null) headed.set(key, group(node.row!) ?? ""); }
    for (const key of keys) {
      if (live.has(key)) continue;
      const { parent } = nodes.get(key)!, at = parent ?? (group ? groupKey(headed.get(key)!) : null), said = closed.get(key)!, rest = restKey(at, said), found = gathered.get(rest);
      if (found) found.list.push(key); else gathered.set(rest, { at, said, list: [key] });
    }
    for (const [rest, { at, said, list }] of [...gathered].sort(([, a], [, b]) => Number(a.said !== null) - Number(b.said !== null))) {
      if (list.length < GATHER) continue;
      nodes.set(rest, { kind: "rest", key: rest, row: null, group: null, parent: at, count: list.length, done: said ? 0 : list.length, quiet: false, said, whole: null });
      for (const key of list) nodes.get(key)!.parent = rest;
    }
  }

  const heads: Node<T>[] = [];
  if (group) {
    const known = new Map([...groups, ...groups.some(one => one.id === "") ? [] : [OTHERS]].map(one => [groupKey(one.id), one]));
    const head = new Map([...known].map(([key, one]) => [key, { kind: "group" as const, key, row: null, group: one, parent: null, count: 0, done: 0, quiet: false, said: null, whole: null } satisfies Node<T>]));
    const roots = new Map<string, string>();
    /** The heading over a row, by way of everything that it is a part of. */
    const over = (key: string): string => {
      const way: string[] = [];
      let at = key, found = roots.get(at);
      while (found === undefined) {
        way.push(at);
        const node = nodes.get(at)!;
        if (node.kind === "rest" && node.parent !== null && head.has(node.parent)) found = node.parent;
        else if (node.parent === null || way.length > nodes.size) { const own = groupKey(node.row === null ? "" : group(node.row) ?? ""); found = head.has(own) ? own : groupKey(""); }
        else if (!nodes.has(node.parent)) found = head.has(node.parent) ? node.parent : groupKey("");
        else { at = node.parent; found = roots.get(at); }
      }
      for (const one of way) roots.set(one, found);
      return found;
    };
    for (const node of [...nodes.values()]) {
      const top = over(node.key), heading = head.get(top)!;
      if (node.kind === "row") { heading.count += 1; heading.done += node.done; }
      if (node.parent === null || !nodes.has(node.parent)) node.parent = top;
    }
    for (const [key, one] of head) if (one.count) { heads.push(one); nodes.set(key, one); }
  }

  const all = [...heads, ...[...nodes.values()].filter(node => node.kind !== "group")], shut = new Set<string>();
  for (const { key, kind, group, row } of all) if (!(folds.get(key) ?? (kind === "row" ? !closes?.(row!) : kind === "group" && !group!.folded))) shut.add(key);
  if (heads.length && heads.every(head => shut.has(head.key))) {
    const first = heads.find(head => !folds.has(head.key));
    if (first) shut.delete(first.key);
  }
  const depths = new Map<string, number>();
  return flatten(all, node => node.key, node => node.parent, shut).map(({ row: node, id: key, level, parent, open, position, of }) => {
    const above = parent === null ? null : nodes.get(parent)!, depth = above === null ? 0 : depths.get(parent!)! + (above.kind === "row" ? 1 : 0);
    depths.set(key, depth);
    const line: Line<T> = { kind: node.kind, id: key, row: node.row, group: node.group, count: node.count, done: node.done, quiet: node.quiet, said: node.said, level, depth, parent, open, position, of, apart: node.whole !== null && depth === 0 };
    const old = before.get(key);
    return old && same(old, line) ? old : line;
  });
}

/** The names of everything a line is a part of, from the heading down. */
export function pathOf<T>(lines: readonly Line<T>[], index: (id: string) => number, line: Line<T>): Line<T>[] {
  const path: Line<T>[] = [];
  for (let at = line.parent; at !== null;) {
    const above = lines[index(at)];
    if (!above) break;
    if (above.kind !== "rest") path.unshift(above);
    at = above.parent;
  }
  return path;
}

/** How many facts have a column of their own beside a name that stays readable: the last ones stay longest. Widths are those at a text of 16. */
export function standing(widths: readonly number[], room: number, least: number, gap: number): number {
  let left = room - least, count = 0;
  while (count < widths.length && left >= widths[widths.length - 1 - count]! + gap) { left -= widths[widths.length - 1 - count]! + gap; count += 1; }
  return count;
}
