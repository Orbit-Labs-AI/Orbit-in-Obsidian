import { noteTitle as pageName, withoutMarkdownExtension } from "../../shared/path.ts";
import type { LayoutHost, StartupEntry } from "../../contracts/layout.ts";
import type { ViewData } from "../../kernel/index.ts";
import { viewType, type SketchPanel, type SketchSide, type Words } from "../../ui/index.ts";
import { isObj, leafType, walkTree } from "./workspace.ts";

export interface Panel {
  readonly type: string;
  /** What it calls itself; null where that would name the page it shows. */
  readonly title: string | null;
  readonly icon: string | null;
}
type Named = { readonly name: Words; readonly icon?: string | undefined };
export interface Naming {
  /** The panels of Orbit, by the type of their view. */
  readonly own: ReadonlyMap<string, Named>;
  /** What Obsidian calls a panel of its own, in the person's language. */
  readonly called: (type: string) => string | null;
  readonly has: (path: string) => boolean;
}

export function panelNames(views: readonly { readonly id: string; readonly data: ViewData }[], host?: LayoutHost): Naming {
  return {
    own: new Map(views.flatMap(view => typesOf(view).map(type => [type, { name: [view.data.name.zh, view.data.name.en] as Words, icon: view.data.icon }] as const))),
    called: type => host?.viewName?.(type) ?? null, has: path => host?.hasNote?.(path) ?? true,
  };
}

type Declared = { readonly id: string; readonly data: Pick<ViewData, "place" | "type" | "input"> };
export const typesOf = ({ id, data: { type } }: Declared): readonly string[] => [viewType(id), ...(type ? [type] : [])];
/** Orbit's own panels beside the notes. They belong to the person, whatever the team's layout says. */
const onSide = ({ data }: Declared) => data.place === "side";
export const sideTabs = (views: readonly Declared[]): readonly string[] => views.filter(onSide).flatMap(typesOf);
export const opensEmpty = (one: Declared) => !one.data.input || one.data.input.check({}).ok;
export const defaultSideTabs = (views: readonly Declared[]) => views.filter(one => onSide(one) && opensEmpty(one)).map(typesOf);

const read = (leaf: unknown): Panel => {
  const type = leafType(leaf)!, state = isObj(leaf) && isObj(leaf.state) ? leaf.state : {}, inner = isObj(state.state) ? state.state : {};
  const title = typeof state.title === "string" && state.title !== type && !inner.file ? state.title : null;
  return { type, title, icon: typeof state.icon === "string" ? state.icon : null };
};

/** The panels of a sidebar in their groups, from top to bottom. */
export function panelsOf(side: unknown): readonly (readonly Panel[])[] {
  const groups: Panel[][] = [];
  walkTree(side, node => {
    const leaves = Array.isArray(node.children) ? node.children.filter(child => leafType(child) !== null) : [];
    if (leaves.length) groups.push(leaves.map(read));
  });
  return groups;
}

const written = (text: string): Words => [text, text];

/** Draws both sidebars as they would be, beside what stands there now. */
export function sketchOf(now: { readonly left: unknown; readonly right: unknown }, then: { readonly left: unknown; readonly right: unknown }, naming: Naming): { readonly left: SketchSide; readonly right: SketchSide } {
  const mine = new Map([now.left, now.right].flatMap(side => panelsOf(side).flat()).map(one => [one.type, one]));
  const draw = (one: Panel, is?: SketchPanel["is"]): SketchPanel => {
    const known = naming.own.get(one.type), own = mine.get(one.type);
    const name = known?.name ?? written(naming.called(one.type) ?? own?.title ?? one.title ?? one.type.replace(/[-_.]+/g, " "));
    return { name, icon: known?.icon ?? own?.icon ?? one.icon ?? "app-window", ...(is ? { is } : {}) };
  };
  const side = (place: "left" | "right"): SketchSide => {
    const before = panelsOf(now[place]), after = panelsOf(then[place]), own = now[place];
    const had = new Set(before.flat().map(one => one.type)), stays = new Set(after.flat().map(one => one.type));
    const gone = before.flat().filter(one => !stays.has(one.type)).map(one => draw(one, "gone"));
    const groups = after.map(group => group.map(one => draw(one, had.has(one.type) ? undefined : "new")));
    return { groups: [...groups.slice(0, -1), [...groups.at(-1) ?? [], ...gone]], folded: isObj(own) && own.collapsed === true };
  };
  return { left: side("left"), right: side("right") };
}

/** Puts what opens with a layout where it opens: pages into the middle, a panel into its sidebar. What is open already doesn't come again. */
export function withStartup(sides: { readonly left: SketchSide; readonly right: SketchSide }, middle: readonly SketchPanel[], entries: readonly StartupEntry[], open: ReadonlySet<string>, naming: Naming) {
  const at = (place: StartupEntry["place"]) => entries.filter(entry => entry.place === place && !open.has(entry.target)).map((entry): SketchPanel => {
    if (entry.kind === "note") return { name: written(pageName(entry.target)), is: naming.has(entry.target) ? "new" : "missing" };
    const known = naming.own.get(entry.target);
    return { name: known?.name ?? written(naming.called(entry.target) ?? entry.target.replace(/[-_.]+/g, " ")), icon: known?.icon ?? "app-window", is: "new" };
  });
  const more = (side: SketchSide, panels: readonly SketchPanel[]): SketchSide => panels.length ? { ...side, groups: [[...side.groups[0] ?? [], ...panels], ...side.groups.slice(1)] } : side;
  return { left: more(sides.left, at("left")), right: more(sides.right, at("right")), middle: { groups: [[...middle, ...at("tab")]] } satisfies SketchSide };
}

const MOST_NOTES = 8;
/** Notes of another device beside those that are open here. */
export function notesOf(paths: readonly string[], open: ReadonlySet<string>, naming: Naming): readonly SketchPanel[] {
  const present = paths.filter(path => naming.has(path));
  const names = present.map(pageName), twice = new Set(names.filter((name, index) => names.indexOf(name) !== index));
  const rows = present.map((path, index): SketchPanel => ({
    name: written(twice.has(names[index]!) ? withoutMarkdownExtension(path) : names[index]!),
    ...(open.has(path) ? {} : { is: "new" as const }),
  }));
  const rest = rows.length - MOST_NOTES;
  return rest > 1 ? [...rows.slice(0, MOST_NOTES), { name: [`还有 ${rest} 篇`, `and ${rest} more`], icon: "ellipsis" }] : rows;
}

export const changes = (...sides: readonly SketchSide[]): boolean => sides.some(side => side.groups.some(group => group.some(one => one.is === "new" || one.is === "gone")));
