import type { Menu, Plugin } from "obsidian";
import type { AnyOperation, DialogData, Gesture, Json, Item, Orbit, Way } from "../../kernel/index.ts";
import type { Line, Section } from "../parts/menu/lines.ts";
import { inLanguage, type Language } from "../words.ts";
import type { Pressed } from "./press.ts";
import { pair } from "./refusal.ts";
import { taken, type Declared } from "./stage.ts";

export type AnyWay = Item<Way, never>;
type Go = (press: Gesture | undefined) => Promise<unknown>;
export type Offers = {
  readonly orbit: Orbit;
  /** The path of the open note. */
  readonly note?: string | null | undefined;
  readonly dialogs: readonly Declared[];
  open(dialog: Declared, input: unknown): Promise<void>;
};

const SECTIONS: Record<NonNullable<Way["group"]>, Section> = { open: "open", change: "change", copy: "share", danger: "danger" };
const isObject = (value: unknown): value is Readonly<Record<string, Json>> => typeof value === "object" && value !== null && !Array.isArray(value);
const over = (fixed: Json | undefined, about: Json | undefined) => isObject(fixed) && isObject(about) ? { ...fixed, ...about } : about ?? fixed;

/** What a press on this way does: the operation itself, or the dialog that asks for what it still needs. null where there is neither. */
export function goes({ orbit, dialogs, open }: Offers, { data: { invokes, input } }: AnyWay, about?: Json): Go | null {
  if (!orbit.me.may(invokes).yes) return null;
  const given = over(input, about), whole = [given, ...given === undefined ? [{}, null] : []].find(one => invokes.input.check(one).ok);
  if (whole !== undefined || invokes.input.check(undefined).ok) return async press => { await orbit.me.call(invokes as AnyOperation, whole, { press }); };
  const dialog = dialogs.find(({ what }) => (what.data as DialogData).main === invokes);
  if (!dialog) return null;
  const type = (dialog.what.data as DialogData).input, start = [taken(type, given), taken(type, undefined)].find(({ ok }) => ok);
  return start?.ok ? () => open(dialog, start.value) : null;
}

/** The same for a command, which belongs to the open note if it needs one. */
export function runs(offers: Offers, way: AnyWay): Go | null {
  if (way.data.needs !== "note") return goes(offers, way);
  return offers.note ? goes(offers, way, { path: offers.note }) ?? goes(offers, way) : null;
}

/** The lines of all modules for the menu of one place, or all `commands` that can work now. `about` is what the menu belongs to; it is laid over the input of the way. */
export function linesOf(offers: Offers, ways: readonly AnyWay[], at: string, about: Json | undefined, pressed: Pressed): readonly Line[] {
  return ways.flatMap((way): Line[] => {
    const { data } = way, go = at === "commands" ? data.kind === "command" ? runs(offers, way) : null : data.kind === "menu" && data.at === at ? goes(offers, way, about) : null;
    return go ? [{
      id: way.id, label: pair(data.name ?? data.invokes.name), icon: data.icon, order: data.order,
      section: data.group && SECTIONS[data.group], onPress: ({ event }) => go(pressed(event)),
    }] : [];
  });
}

/** A menu of Obsidian gets the same lines, in one group of its own. */
export function intoMenu(menu: Menu, lines: readonly (readonly Line[])[], language: Language, press: (line: Line, event: Event) => void) {
  for (const line of lines.flat()) menu.addItem(item => {
    item.setSection("orbit").setTitle(inLanguage(line.label, language)).onClick(event => press(line, event));
    if (line.icon) item.setIcon(line.icon);
    if (line.section === "danger") item.setWarning(true);
  });
}

type Known = { readonly item: AnyWay; end(): void };
type Inside = {
  readonly commands: { readonly commands: Readonly<Record<string, unknown>> };
  readonly hotkeyManager: { readonly customKeys?: Readonly<Record<string, Hotkey[] | undefined>> };
  readonly workspace: { readonly leftRibbon: { removeRibbonAction(id: string): void } };
};

/** `team/orbit-board/command/new-task` is `orbit-board:new-task` for Obsidian. */
export const oldCommand = (key: string) => /^[^/]+\/([^/]+)\/command\/(.+)$/.exec(key)?.slice(1).join(":");

type Hotkey = { modifiers: import("obsidian").Modifier[]; key: string };
/** What the person has set for the old commands, even if that is none; else the one it is declared with. Nothing while an old command still stands there. */
export function hotkeysOf({ data }: AnyWay, known: Readonly<Record<string, unknown>>, custom: Readonly<Record<string, Hotkey[] | undefined>> = {}): Hotkey[] {
  const old = [...new Set([...data.replaces ?? [], ...data.invokes.replaces ?? []].flatMap(key => oldCommand(key) ?? []))], mine = old.flatMap(id => custom[id] ? [id] : []);
  if (mine.length) return mine.filter(id => !Object.hasOwn(known, id)).flatMap(id => custom[id]!);
  if (!data.hotkey || old.some(id => Object.hasOwn(known, id))) return [];
  const parts = data.hotkey.split("+");
  return [{ modifiers: parts.slice(0, -1) as Hotkey["modifiers"], key: parts.at(-1)! }];
}

/** The commands and the signs in the ribbon that stand in Obsidian now, following what the modules declare. */
export class Ways {
  readonly #known = new Map<string, Known>();
  readonly #plugin: Plugin;
  readonly #language: Language;
  readonly #run: (way: AnyWay, event: unknown) => void;
  readonly #ready: (way: AnyWay) => boolean;

  constructor(plugin: Plugin, language: Language, ready: (way: AnyWay) => boolean, run: (way: AnyWay, event: unknown) => void) {
    this.#plugin = plugin;
    this.#language = language;
    this.#ready = ready;
    this.#run = run;
  }

  show(ways: readonly AnyWay[]) {
    const wanted = new Map(ways.filter(({ data }) => data.kind === "command" || data.kind === "ribbon").map(way => [`${way.data.kind}:${way.id}`, way]));
    for (const [key, { item, end }] of this.#known) if (wanted.get(key)?.data !== item.data) { end(); this.#known.delete(key); }
    for (const [key, item] of wanted) if (!this.#known.has(key)) this.#known.set(key, { item, end: item.data.kind === "command" ? this.#command(item) : this.#sign(item) });
  }

  #name({ data }: AnyWay) { return inLanguage(pair(data.name ?? data.invokes.name), this.#language); }

  #command(way: AnyWay) {
    const { app } = this.#plugin, { commands, hotkeyManager } = app as unknown as Inside;
    const hotkeys = hotkeysOf(way, commands.commands, hotkeyManager.customKeys);
    this.#plugin.addCommand({
      id: way.id, name: this.#name(way), ...way.data.icon ? { icon: way.data.icon } : {}, ...hotkeys.length ? { hotkeys } : {},
      checkCallback: asks => {
        const ready = this.#ready(way);
        if (ready && !asks) this.#run(way, app.lastEvent);
        return ready;
      },
    });
    return () => this.#plugin.removeCommand(way.id);
  }

  #sign(way: AnyWay) {
    const { app, manifest } = this.#plugin, name = this.#name(way), sign = this.#plugin.addRibbonIcon(way.data.icon ?? "circle", name, event => this.#run(way, event));
    return () => {
      sign.detach();
      (app as unknown as Inside).workspace.leftRibbon.removeRibbonAction(`${manifest.id}:${name}`);
    };
  }
}
