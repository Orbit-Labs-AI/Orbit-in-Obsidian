import type { Menu, MenuItem, Plugin } from "obsidian";
import { openNew } from "../../contracts/alphaino.ts";
import { ribbonRegistration } from "../../contracts/layout.ts";
import { Refusal, type AnyOperation, type DialogData, type Gesture, type Json, type Item, type Orbit, type ViewData, type Way } from "../../kernel/index.ts";
import type { Line, Section } from "../parts/menu/lines.ts";
import { h, type Ground } from "../component.ts";
import type { Host, Notes } from "../host.ts";
import { mount } from "../mount.ts";
import { LoadingState } from "../parts/loading-state/loading-state.ts";
import { noteSubjects } from "../selection.ts";
import { asWritten, inLanguage, pair, type Language, type Words } from "../words.ts";
import { absence, deviceRefusal, gone } from "./absence.ts";
import { taken, type Declared } from "./stage.ts";

export type AnyWay = Item<Way, never>;
type Go = (press: Gesture | undefined, ground?: Ground) => Promise<unknown>;
/** A press on a way: it is asked again then, and what is refused rejects. */
export type Press = (way: AnyWay, about: Json | undefined, event: unknown) => Promise<void>;
export type LinkSpot = { readonly path: string; readonly line: number };
export type Offers = {
  readonly orbit: Orbit;
  /** The path of the open note. */
  readonly note?: string | null | undefined;
  readonly notes?: Pick<Notes, "picked">;
  /** The standalone link line under the cursor in the open note, 1-based. */
  readonly link?: LinkSpot | null | undefined;
  readonly dialogs: readonly Declared[];
  open(dialog: Declared, input: unknown): Promise<void>;
};

const missing: Words = ["打开它还缺少内容：{what}", "Something is missing to open it: {what}"];
export const lacking = ({ zh, en }: { readonly zh: string; readonly en: string }) => new Refusal("invalid", { zh: missing[0].replace("{what}", zh), en: missing[1].replace("{what}", en) });
const unfit = ({ zh, en }: { readonly zh: string; readonly en: string }) => new Refusal("off", { zh: `当前内容不适用“${zh}”。`, en: `“${en}” does not apply here.` });

const SECTIONS: Record<NonNullable<Way["group"]>, Section> = { open: "open", change: "change", copy: "share", danger: "danger" };
const isObject = (value: unknown): value is Readonly<Record<string, Json>> => typeof value === "object" && value !== null && !Array.isArray(value);
const over = (fixed: Json | undefined, about: Json | undefined) => isObject(fixed) && isObject(about) ? { ...fixed, ...about } : about ?? fixed;
const atPlace = (wayAt: Way["at"], at: string) => Array.isArray(wayAt) ? wayAt.includes(at) : wayAt === at;
function fitAbout(invokes: AnyOperation, about: Json | undefined): Json | undefined {
  if (!isObject(about) || typeof about.path !== "string") return about;
  const fields = invokes.input.fields;
  if (!fields || fields.path) return about;
  const { path, ...rest } = about;
  if (fields.paths && !("paths" in about)) return { ...rest, paths: [path] };
  if (fields.folder && !("folder" in about)) return { ...rest, folder: path };
  return about;
}

/** The one question for every way: can it be offered here, now, to this person, with exactly this input? Then what a press does: the operation itself, or the dialog that takes this input and asks for the rest. Else why not. */
export function ask(offers: Offers, { data: { invokes, input, needs, at } }: AnyWay, about?: Json): Go | Refusal {
  const { orbit, note, dialogs, open } = offers;
  if (needs === "note" && !note) return new Refusal("missing", { zh: "先打开一篇笔记。", en: "Open a note first." });
  let spot: LinkSpot | null | undefined;
  if (needs === "link") {
    spot = isObject(about) && typeof about.path === "string" && typeof about.line === "number"
      ? { path: about.path, line: about.line }
      : offers.link;
    if (!spot) return new Refusal("missing", { zh: "先把光标放在链接所在的行。", en: "Put the cursor on a line with a link first." });
  }
  const fitted = fitAbout(invokes, about);
  const fields = invokes.input.fields;
  const active = needs === "note" && (fields?.path || fields?.paths) ? fitAbout(invokes, { path: note! }) : spot ? { ...fields?.path && { path: spot.path }, ...fields?.line && { line: spot.line } } : undefined;
  const given = over(input, over(active, fitted)), whole = (given === undefined ? [undefined, {}, null] : [given]).map(one => ({ one, found: invokes.input.check(one) })).find(({ found }) => found.ok);
  const may = orbit.me.may(invokes, whole?.found.ok ? whole.found.value : given);
  if (!may.yes) return new Refusal(may.code, may.says, may);
  if (whole) return async (press, ground) => {
    const target = whole.one;
    const question = invokes === openNew && offers.notes && isObject(target) && typeof target.path === "string" && !target.about
      ? { input: target, path: target.path, picked: at === "file" && target.path !== note ? null : offers.notes.picked() }
      : undefined;
    const progress = ground && mount(ground.host, ground.win.peek().document.body, () =>
      h(LoadingState, { kind: "inline", deadline: 0, status: pair(invokes.name) }));
    progress?.element.classList.add("orbit-way-progress");
    try {
      const request = question ? { ...question.input, about: await noteSubjects(orbit.me, question.path, question.picked) } : target;
      await orbit.me.call(invokes as AnyOperation, request, { press });
    } finally { progress?.end(); }
  };
  const dialog = dialogs.find(({ what }) => (what.data as DialogData).main === invokes), start = dialog && taken((dialog.what.data as DialogData).input, given);
  return dialog && start?.ok ? () => open(dialog, start.value) : lacking(invokes.name);
}
function givenOf({ note }: Offers, { data: { invokes, input, needs } }: AnyWay, about?: Json): Json | undefined {
  return over(input, needs === "note" && note && invokes.input.fields?.path ? over({ path: note }, about) : about);
}
function checkFits(offers: Offers, way: AnyWay, about?: Json): Refusal | undefined {
  const { fits, invokes, name } = way.data;
  if (!fits) return undefined;
  const given = givenOf(offers, way, about), look = offers.orbit.me;
  try {
    if (isObject(given) && Array.isArray(given.paths) && !("path" in given)) {
      if (!given.paths.length || !given.paths.every(one => typeof one === "string")) return unfit(name ?? invokes.name);
      const { paths, ...rest } = given;
      for (const path of paths) if (!fits({ ...rest, path, paths: [path] }, look)) return unfit(name ?? invokes.name);
      return undefined;
    }
    return fits(given, look) ? undefined : unfit(name ?? invokes.name);
  } catch (error) {
    offers.orbit.report(way.id, error);
    return unfit(name ?? invokes.name);
  }
}
/** The entry itself comes first: one that is withdrawn is refused without a word about it, whatever its operation would say. */
export function goes(offers: Offers, way: AnyWay, about?: Json): Go | Refusal {
  const found = absence(offers.orbit, way.module, way.data.when);
  if (found) return found.is === "elsewhere" && found.unmet === "device"
    ? deviceRefusal(pair(way.data.name ?? way.data.invokes.name), found.on ?? "computer", way.data.invokes.feature)
    : gone();
  const base = ask(offers, way, about);
  if (base instanceof Refusal) return base;
  return checkFits(offers, way, about) ?? base;
}
const offered = (offers: Offers, way: AnyWay, about?: Json) => !(goes(offers, way, about) instanceof Refusal);
const commandOffers = (offers: Offers, way: AnyWay) => way.data.fits
  ? !(absence(offers.orbit, way.module, way.data.when) ? gone() : ask(offers, way) instanceof Refusal)
  : offered(offers, way);
/** Obsidian keeps a command that only lacks what is open now or fails fits, so that its hotkey can be set and pressed at any time. */
function stands(offers: Offers, way: AnyWay) {
  const { data } = way;
  if (data.kind !== "command" || !(data.needs || data.fits)) return offered(offers, way);
  if (!data.fits && data.needs === "note" && offers.note) {
    const go = goes(offers, way);
    if (!(go instanceof Refusal)) return true;
    if (go.reason !== "unchanged") return false;
  }
  return !absence(offers.orbit, way.module, data.when) && offers.orbit.me.may(data.invokes, data.input).yes;
}

/** The one sign of this module that only shows something, which is where one chooses. With several nobody says which it is, so there is none. */
export function frontOf(offers: Offers, ways: readonly AnyWay[], module: string): AnyWay | undefined {
  const [front, ...more] = ways.filter(way => way.module === module && way.data.kind === "ribbon" && way.data.invokes.does === "read");
  return front && !more.length && offered(offers, front) ? front : undefined;
}

/** The lines of all modules for the menu of one place, or all `commands` or signs of the `ribbon` that can work now. `about` is what the menu belongs to; it is laid over the input of the way. */
type WayLine = Line & {
  readonly direct?: boolean | undefined;
  readonly menuGroup?: number | undefined;
  readonly menuOrder?: number | undefined;
};
type SubmenuItem = MenuItem & { setSubmenu(): Menu };
type SectionsMenu = Menu & { addSections?(sections: readonly string[], after?: string): unknown; sections?: string[] };

export function linesOf(offers: Offers, ways: readonly AnyWay[], at: string, about: Json | undefined, press: Press): readonly WayLine[] {
  const checked = new Map<AnyOperation, { module: string; yes: boolean }>();
  return ways.filter(way => {
    const { data } = way;
    if (!(at === "commands" ? data.kind === "command" : at === "ribbon" ? data.kind === "ribbon" : data.kind === "menu" && atPlace(data.at, at))) return false;
    if (data.input !== undefined || data.needs || data.fits || data.when) return offered(offers, way, about);
    const known = checked.get(data.invokes);
    if (known?.module === way.module) return known.yes;
    const yes = offered(offers, way, about);
    checked.set(data.invokes, { module: way.module, yes });
    return yes;
  }).map((way): WayLine => {
    const { data } = way;
    return {
      id: way.id, label: pair(data.name ?? data.invokes.name), icon: data.icon, order: data.order,
      section: data.group && SECTIONS[data.group], direct: data.direct, menuGroup: data.menuGroup, menuOrder: data.menuOrder,
      checked: data.checked?.(givenOf(offers, way, about), offers.orbit.me),
      onPress: ({ event }) => press(way, about, event),
    };
  });
}

const rankOf = ({ what }: Declared) => (what.data as ViewData).rank;
export const isSide = ({ what }: Declared) => (what.data as ViewData).place !== "main";
/** The views that are places, in their order, those beside the notes last; with `orbit` only those that are there now for this person, by the question that every way is asked. */
export const placesOf = (views: Iterable<Declared>, orbit?: Orbit) => [...views].filter(one => rankOf(one) !== undefined && !(orbit && absence(orbit, one.module, one.what.when))).sort((a, b) => Number(isSide(a)) - Number(isSide(b)) || rankOf(a)! - rankOf(b)!);

const inMenu = new WeakMap<Menu, Map<string, Set<string>>>();

const placeOf = (line: WayLine) => line.menuOrder ?? line.order ?? 100;
const byPlace = (a: WayLine, b: WayLine) => placeOf(a) - placeOf(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const groupOf = (line: WayLine) => line.menuGroup ?? (line.section === "open" ? 1 : line.section === "share" ? 5 : 2);

export function intoMenu(menu: Menu, lines: readonly (readonly WayLine[])[], language: Host["language"], press: (line: Line, event: Event) => void, paths: readonly string[] = []) {
  let selections = inMenu.get(menu);
  if (!selections) {
    inMenu.set(menu, selections = new Map());
    menu.onHide(() => { inMenu.delete(menu); });
  }
  const key = JSON.stringify(paths);
  let seen = selections.get(key);
  if (!seen) selections.set(key, seen = new Set());
  const fresh = lines.flat().filter(line => {
    if (seen.has(line.id)) return false;
    seen.add(line.id);
    return true;
  });
  const danger = fresh.filter(line => line.section === "danger");
  const body = fresh.filter(line => line.section !== "danger");
  const grouped = body.length > 6 && body.some(line => !line.direct);
  const drawItem = (target: Menu, line: WayLine, section: string | undefined, warning = false) => {
    target.addItem(item => {
      item.setTitle(inLanguage(line.label, language.value));
      item.onClick(event => press(line, event));
      menu.onHide(language.subscribe(now => { item.setTitle(inLanguage(line.label, now)); }));
      if (line.icon) item.setIcon(line.icon);
      if (line.checked) item.setChecked(true);
      if (section !== undefined) item.setSection(section);
      if (warning) item.setWarning(true);
    });
  };
  if (grouped) {
    const native = menu as SectionsMenu, sections = native.sections ?? [], dangerAt = sections.indexOf("danger");
    native.addSections?.(["orbit"], dangerAt > 0 ? sections.slice(0, dangerAt).filter(s => s !== "").at(-1) : undefined);
    for (const line of body.filter(line => line.direct).sort(byPlace)) drawItem(menu, line, "orbit");
    const byGroup = new Map<number, WayLine[]>();
    for (const line of body) {
      if (line.direct) continue;
      const group = groupOf(line), list = byGroup.get(group);
      if (list) list.push(line); else byGroup.set(group, [line]);
    }
    const order = [...byGroup.keys()].sort((a, b) => a - b);
    menu.addItem(parent => {
      parent.setTitle(inLanguage(asWritten("Orbit"), language.value));
      parent.setIcon("orbit-mark");
      parent.setSection("orbit");
      const sub = (parent as SubmenuItem).setSubmenu();
      order.forEach((group, index) => {
        for (const line of [...byGroup.get(group)!].sort(byPlace)) drawItem(sub, line, "orbit-menu-" + index);
      });
    });
  } else {
    for (const line of body) drawItem(menu, line, undefined);
  }
  for (const line of danger) drawItem(menu, line, "danger", true);
}

type Known = { readonly item: AnyWay; end(): void };
type Inside = {
  readonly commands: { readonly commands: Readonly<Record<string, unknown>> };
  readonly hotkeyManager: { readonly customKeys?: Hotkeys; readonly defaultKeys?: Hotkeys };
  readonly workspace: { readonly leftRibbon: { removeRibbonAction(id: string): void } };
};

/** `team/orbit-board/command/new-task` is `orbit-board:new-task` for Obsidian. */
export const oldCommand = (key: string) => /^[^/]+\/([^/]+)\/command\/(.+)$/.exec(key)?.slice(1).join(":");

type Hotkey = { modifiers: import("obsidian").Modifier[]; key: string };
type Hotkeys = Readonly<Record<string, Hotkey[] | undefined>>;
const pressedAs = ({ modifiers, key }: Hotkey) => [...[...modifiers].sort(), key.toLowerCase()].join("+");
/** What the person has set for the old commands, even if that is none; else the one it is declared with, unless he has given those keys to something. Nothing while an old command still stands there. */
export function hotkeysOf({ data }: AnyWay, known: Readonly<Record<string, unknown>>, custom: Hotkeys = {}, defaults: Hotkeys = {}): Hotkey[] {
  const old = [...new Set([...data.replaces ?? [], ...data.invokes.replaces ?? []].flatMap(key => oldCommand(key) ?? []))], mine = old.flatMap(id => custom[id] ? [id] : []);
  if (mine.length) return mine.filter(id => !Object.hasOwn(known, id)).flatMap(id => custom[id]!);
  if (!data.hotkey || old.some(id => Object.hasOwn(known, id))) return [];
  const parts = data.hotkey.split("+"), own: Hotkey = { modifiers: parts.slice(0, -1) as Hotkey["modifiers"], key: parts.at(-1)! };
  return Object.values({ ...defaults, ...custom }).some(keys => keys?.some(one => pressedAs(one) === pressedAs(own))) ? [] : [own];
}

/** The commands and the signs in the ribbon that stand in Obsidian now: those of the declared ones that are offered, and commands that wait for an open note. */
export class Ways {
  readonly #known = new Map<string, Known>();
  readonly #plugin: Plugin;
  #language: Language;
  readonly #run: (way: AnyWay, event: unknown) => void;
  readonly #offers: () => Offers | null;

  constructor(plugin: Plugin, language: Language, offers: () => Offers | null, run: (way: AnyWay, event: unknown) => void) {
    this.#plugin = plugin;
    this.#language = language;
    this.#offers = offers;
    this.#run = run;
  }

  #is(test: typeof stands, way: AnyWay) { const offers = this.#offers(); return offers !== null && test(offers, way); }

  show(ways: readonly AnyWay[], language = this.#language) {
    const changed = this.#language !== language;
    this.#language = language;
    const wanted = new Map(ways.filter(way => (way.data.kind === "command" || way.data.kind === "ribbon") && this.#is(stands, way)).map(way => [`${way.data.kind}:${way.id}`, way]));
    for (const [key, { item, end }] of this.#known) if (changed || wanted.get(key)?.data !== item.data) { end(); this.#known.delete(key); }
    for (const [key, item] of wanted) if (!this.#known.has(key)) this.#known.set(key, { item, end: item.data.kind === "command" ? this.#command(item) : this.#sign(item) });
  }

  #name({ data }: AnyWay) { return inLanguage(pair(data.name ?? data.invokes.name), this.#language); }

  #command(way: AnyWay) {
    const { app } = this.#plugin, { commands, hotkeyManager } = app as unknown as Inside;
    const hotkeys = hotkeysOf(way, commands.commands, hotkeyManager.customKeys, hotkeyManager.defaultKeys);
    this.#plugin.addCommand({
      id: way.id, name: this.#name(way), ...way.data.icon ? { icon: way.data.icon } : {}, ...hotkeys.length ? { hotkeys } : {},
      checkCallback: asks => {
        if (asks) return this.#is(commandOffers, way);
        this.#run(way, app.lastEvent);
        return true;
      },
    });
    return () => this.#plugin.removeCommand(way.id);
  }

  #sign(way: AnyWay) {
    const { app, manifest } = this.#plugin, name = this.#name(way), sign = this.#plugin.addRibbonIcon(way.data.icon ?? "circle", name, event => this.#run(way, event));
    if (sign.dataset) sign.dataset.orbitWay = way.id;
    ribbonRegistration.get(this.#plugin)?.(way.id, sign);
    return () => {
      sign.detach();
      (app as unknown as Inside).workspace.leftRibbon.removeRibbonAction(`${manifest.id}:${name}`);
    };
  }
}
