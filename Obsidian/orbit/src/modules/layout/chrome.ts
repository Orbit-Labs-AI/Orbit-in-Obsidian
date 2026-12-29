import { MENU_GROUP_ORDER, type HostMenuEntry, type MenuGroup, type MenuTarget } from "../../contracts/layout.ts";
import { type AnyOperation, type Item, type Json, type Way } from "../../kernel/index.ts";
import { canonicalRibbonKey } from "./workspace.ts";

export type DeclaredWay = Item<Way, never>;
const GROUP_RANK = new Map<MenuGroup, number>(MENU_GROUP_ORDER.map((group, index) => [group, index]));
const isObj = (v: unknown): v is Readonly<Record<string, Json>> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const mergeInput = (fixed: Json | undefined, about: Json | undefined): Json | undefined =>
  isObj(fixed) && isObj(about) ? { ...fixed, ...about } : about ?? fixed;

function fitAbout(invokes: AnyOperation, about: Json | undefined): Json | undefined {
  if (!isObj(about) || typeof about.path !== "string") return about;
  const fields = invokes.input.fields;
  if (!fields || fields.path) return about;
  const { path, ...rest } = about;
  if (fields.paths && !("paths" in about)) return { ...rest, paths: [path] };
  if (fields.folder && !("folder" in about)) return { ...rest, folder: path };
  return about;
}

const matchesTarget = (wayAt: Way["at"] | readonly string[] | undefined, target: MenuTarget): boolean =>
  Array.isArray(wayAt) ? wayAt.includes(target) : wayAt === target;

export function collectMenuEntries(options: {
  readonly ways: readonly DeclaredWay[];
  readonly target: MenuTarget;
  readonly about: Json;
  readonly may: (operation: AnyOperation, input: unknown) => { readonly yes: boolean };
  readonly invoke: (way: DeclaredWay, input: Json | undefined, event: Event) => void;
}): readonly HostMenuEntry[] {
  const { ways, target, about, may, invoke } = options;
  const matched: { readonly way: DeclaredWay; readonly group: MenuGroup; readonly order: number; readonly input: Json | undefined }[] = [];
  for (const way of ways) {
    if (way.data.kind !== "menu" || !matchesTarget(way.data.at, target)) continue;
    const input = mergeInput(way.data.input, fitAbout(way.data.invokes, about));
    const check = way.data.invokes.input.check(input === undefined ? {} : input);
    const candidate = check.ok ? check.value : input;
    if (!may(way.data.invokes, candidate).yes) continue;
    matched.push({ way, group: way.data.group ?? "change", order: way.data.order ?? way.order ?? 50, input: candidate as Json | undefined });
  }
  matched.sort((a, b) =>
    ((GROUP_RANK.get(a.group) ?? 9) - (GROUP_RANK.get(b.group) ?? 9))
    || (a.order - b.order)
    || (a.way.module < b.way.module ? -1 : a.way.module > b.way.module ? 1 : 0)
    || (a.way.id < b.way.id ? -1 : a.way.id > b.way.id ? 1 : 0),
  );
  return matched.map(({ way, group, input }): HostMenuEntry => ({
    id: way.id, group, icon: way.data.icon, title: way.data.name ?? way.data.invokes.name,
    onPress: event => invoke(way, input, event),
  }));
}

export function orderRibbonEntries(
  ways: readonly DeclaredWay[],
  order: readonly string[],
  hidden: Readonly<Record<string, boolean>>,
): readonly DeclaredWay[] {
  const hiddenNorm = new Set(Object.entries(hidden).filter(([, isHidden]) => isHidden).map(([key]) => canonicalRibbonKey(key)));
  const rank = new Map(order.map((id, index) => [canonicalRibbonKey(id), index]));
  return ways
    .filter(way => way.data.kind === "ribbon" && !hiddenNorm.has(canonicalRibbonKey(way.id)))
    .sort((a, b) => {
      const ra = rank.get(canonicalRibbonKey(a.id)), rb = rank.get(canonicalRibbonKey(b.id));
      if (ra !== undefined || rb !== undefined) return ra === undefined ? 1 : rb === undefined ? -1 : ra - rb;
      return ((a.data.order ?? a.order ?? 50) - (b.data.order ?? b.order ?? 50)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
}
