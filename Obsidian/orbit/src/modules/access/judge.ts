import { refusals, type About, type Actor, type Edits, type Place, type PlaceCode, type PlaceMay, type Touch, type Why } from "../../contracts/access.ts";
import { cleaned, folderKey } from "../../shared/home.ts";

/** Who wrote a word of a rule, if this device can tell. `maintained`: he looked after the workspace when he wrote it. */
export interface Writer { readonly person: string; readonly maintained: boolean }
export interface Name { readonly person: string; readonly by: Writer | null }
/** What one record says, at the path where its folder or file is now. */
export interface Word {
  readonly path: string;
  readonly folder: boolean;
  readonly locked: boolean;
  readonly agents: Place["agents"];
  readonly edits: { readonly is: Edits; readonly by: Writer | null; readonly old: boolean } | null;
  readonly owners: readonly Name[];
  readonly editors: readonly Name[];
  readonly duty: string;
  readonly priority: Place["priority"];
  /** It has names from an older version that nobody has confirmed. */
  readonly waits: boolean;
}
/** What a note says about itself. An owner who can't be read is `unclear`, not nobody. */
export interface People { readonly owner: string | null; readonly unclear: boolean; readonly authors: readonly string[] }
export interface Facts {
  readonly enforced: boolean;
  people(path: string): People;
  /** Whom to ask where nobody is in charge. */
  maintainers(): readonly string[];
  nameOf(person: string): { readonly zh: string; readonly en: string };
}
export type Asker = Pick<Actor, "person" | "agent" | "solo" | "maintains">;

type Says = Edits | "closed" | null;
interface Rule extends Word { readonly key: string; readonly says: Says }
type Way = readonly (readonly Rule[])[];
interface Spot { readonly key: string; readonly path: string; readonly way: Way; readonly files: readonly Rule[]; readonly within: readonly Rule[]; readonly whole: boolean; readonly isNew: boolean }
type Counts = (by: Writer | null) => boolean;

const yes: PlaceMay = { yes: true };
const leaves = /(?:^|\/)\.\.?(?:\/|$)|^[a-z]:\/|\0/i, hasEmpty = /^\/|\/\/|\/$/;
const nameIn = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const byMaintainer: Counts = by => by?.maintained === true;
const named = (names: readonly Name[], person: string, counts: Counts) => names.some(one => one.person === person && counts(one.by));
/** What somebody without the right wrote only closes. An older version's "everyone" closed nothing, so it says nothing. */
const saysOf = ({ edits }: Word, counts: Counts): Says => !edits ? null : counts(edits.by) ? edits.is : edits.old && edits.is === "everyone" ? null : "closed";
const isCharged = (rule: Rule, person: string) => named(rule.owners, person, byMaintainer);
/** Of two records for one folder the stricter counts. */
const isInCharge = (way: Way, person: string) => way.some(here => here.some(rule => isCharged(rule, person)) && here.every(rule => rule.says === null || rule.says === "everyone" || isCharged(rule, person)));
const letsIn = (rule: Rule, person: string) => rule.says === null || rule.says === "everyone" || rule.says === "chosen" && named(rule.editors, person, byMaintainer);
const chargedOn = (way: Way) => way.toReversed().flatMap(here => here.flatMap(rule => rule.owners.filter(one => byMaintainer(one.by)).map(one => ({ person: one.person, from: rule.path }))));

/** The keys of a path: its own, and the one that Windows makes of it, where no name ends in a dot or a space. Null: not in the vault. */
export function keysOf(path: string): readonly string[] | null {
  const own = cleaned(path), stored = own.replace(/(?<![. ])[. ]+(?=\/|$)/g, "");
  if (leaves.test(own) || own && !stored || hasEmpty.test(stored)) return null;
  return stored === own ? [folderKey(own)] : [folderKey(own), folderKey(stored)];
}

/** Answers by the rules as they stand, at once. The first step that answers decides; the steps are those of the page of this module. */
export class Judge {
  readonly #folders = new Map<string, Rule[]>();
  readonly #files = new Map<string, Rule[]>();
  readonly #facts: Facts;

  constructor(words: Iterable<Word>, facts: Facts) {
    this.#facts = facts;
    for (const word of words) {
      const key = folderKey(word.path), all = word.folder ? this.#folders : this.#files, here = all.get(key);
      const rule: Rule = { ...word, key, says: word.folder ? saysOf(word, byMaintainer) : null };
      if (here) here.push(rule); else all.set(key, [rule]);
    }
  }
  get isEmpty(): boolean { return !this.#folders.size && !this.#files.size; }

  may(touch: Touch, by: Asker, prior?: People): PlaceMay {
    const isFree = by.solo || by.maintains;
    if (touch.does === "look-after") return isFree ? yes : this.#no("maintainers", null, this.#facts.maintainers());
    const spots = this.#spots(touch);
    if (!spots) return this.#no("outside", null, []);
    for (const spot of spots) {
      const over = spot.whole ? spot.way.flat().filter(rule => rule.key !== spot.key) : [...spot.way.flat(), ...spot.files, ...spot.within], locked = over.find(rule => rule.locked);
      if (locked) return this.#no("locked", locked.path, []);
    }
    if (by.agent) for (const spot of spots) {
      const never = this.#nearest(spot, rule => rule.agents !== null)?.find(rule => rule.agents === "never") ?? spot.within.find(rule => rule.agents === "never");
      if (never) return this.#no("agents", never.path, []);
    }
    if (isFree) return yes;
    if (touch.does === "hand-over") return this.#handOver(touch.path, by.person);
    for (const spot of spots) for (const at of [spot, ...spot.within.filter(rule => rule.edits).map(rule => this.#spot(rule.key, rule.path))]) {
      const why = this.#closed(at, by.person, prior);
      if (why) return this.#facts.enforced ? { yes: false, ...why } : { yes: true, reminds: why };
    }
    return yes;
  }

  /** Who may say what holds for a folder or a file: lock it, keep agents out, name people. */
  sets(path: string, isFolder: boolean, by: Asker): PlaceMay {
    if (by.solo || by.maintains) return yes;
    if (isFolder) return this.#no("maintainers", path, this.#facts.maintainers());
    const { owner } = this.#facts.people(path), way = this.#way(folderKey(path));
    return owner === by.person || isInCharge(way, by.person) ? yes : this.#no("owner-only", path, [...owner ? [owner] : [], ...chargedOn(way).map(one => one.person)]);
  }

  about(path: string): About | null {
    const keys = keysOf(path);
    if (!keys) return null;
    const { way, files } = this.#spot(keys[0]!, path), { owner } = this.#facts.people(path), counts = this.#counts(way, owner);
    const said = files.map(rule => ({ rule, says: this.#opens(rule, way, counts) })).find(one => one.says)
      ?? way.findLast(here => here.some(rule => rule.says))?.map(rule => ({ rule, says: rule.says })).filter(one => one.says).sort((a, b) => Number(a.says === "everyone") - Number(b.says === "everyone"))[0];
    const near = [...files, ...way.toReversed().flat()], duty = near.find(rule => rule.duty), agents = this.#nearest({ way, files }, rule => rule.agents !== null), locked = [...way.flat(), ...files].find(rule => rule.locked);
    const never = agents?.find(rule => rule.agents === "never"), closed = said?.says === "closed";
    return {
      path: cleaned(path),
      owners: [...owner ? [{ person: owner, from: path }] : [], ...files.flatMap(rule => rule.owners.filter(one => counts(one.by)).map(one => ({ person: one.person, from: rule.path }))), ...chargedOn(way)],
      edits: { is: closed ? "owners" : said?.says as Edits | undefined ?? "everyone", from: said?.rule.path ?? null },
      editors: said?.says === "chosen" ? said.rule.editors.filter(one => (said.rule.folder ? byMaintainer : counts)(one.by)).map(one => one.person) : [],
      duty: duty ? { says: duty.duty, from: duty.path } : null,
      agents: { may: !never, from: (never ?? agents?.[0])?.path ?? null },
      locked: locked?.path ?? null, priority: files[0]?.priority ?? null,
      enforced: this.#facts.enforced, unconfirmed: closed || near.some(rule => rule.waits),
    };
  }

  /** The folders on the way to a place, from the top, with itself if it is one. */
  #way(key: string): Way {
    const found: Rule[][] = [];
    if (this.#folders.size) for (let end = key.indexOf("/"); ; end = key.indexOf("/", end + 1)) {
      const here = this.#folders.get(end < 0 ? key : key.slice(0, end));
      if (here) found.push(here);
      if (end < 0) break;
    }
    return found;
  }
  #within(key: string): readonly Rule[] {
    const inside = key && key + "/";
    return [this.#folders, this.#files].flatMap(all => [...all].flatMap(([at, rules]) => at !== key && at.startsWith(inside) ? rules : []));
  }
  #spot(key: string, path: string, { deep = false, whole = false, isNew = false } = {}): Spot {
    return { key, path, way: this.#way(key), files: this.#files.get(key) ?? [], within: deep ? this.#within(key) : [], whole, isNew };
  }
  /** All places that an act changes: a folder with what lies in it, and for a move or a copy where it goes, as for something new. */
  #spots(touch: Exclude<Touch, { readonly does: "look-after" }>): readonly Spot[] | null {
    const { does, path } = touch, keys = keysOf(path);
    if (!keys) return null;
    const here = does === "copy" ? [] : keys.map(key => this.#spot(key, path, { deep: does !== "create", whole: does === "move", isNew: does === "create" }));
    if (does !== "move" && does !== "copy") return here;
    const to = [cleaned(touch.into), nameIn(cleaned(path))].filter(Boolean).join("/"), into = keysOf(touch.into) && keysOf(to);
    if (!into) return null;
    return [...here, ...into.map(key => {
      const spot = this.#spot(key, to, { isNew: true });
      return keys.includes(key) ? { ...spot, way: spot.way.filter(rules => rules[0]!.key !== key), files: [] } : spot;
    })];
  }
  #nearest({ way, files }: Pick<Spot, "way" | "files">, has: (rule: Rule) => boolean): readonly Rule[] | undefined {
    return [files, ...way.toReversed()].map(here => here.filter(has)).find(here => here.length);
  }

  /** A name in a note's own rule counts if a maintainer, its present owner or somebody in charge of a folder above entered it. */
  #counts(way: Way, owner: string | null): Counts {
    return by => !!by && (by.maintained || by.person === owner || isInCharge(way, by.person));
  }
  /** What a note says itself. Its owner can't open it to everyone where the folder is closed. */
  #opens(rule: Rule, way: Way, counts: Counts): Says {
    const says = saysOf(rule, counts), { by } = rule.edits ?? {};
    return says !== "everyone" || by && (by.maintained || isInCharge(way, by.person)) ? says : null;
  }
  #file(rule: Rule, way: Way, person: string, owner: string | null): boolean | null {
    const counts = this.#counts(way, owner), says = this.#opens(rule, way, counts);
    if (person === owner || named(rule.owners, person, counts)) return true;
    if (says === "closed" || says === "owners") return false;
    if (named(rule.editors, person, counts)) return true;
    return says === "chosen" ? false : says === "everyone" ? true : null;
  }
  /** Something new gets nothing from a note that is open at the same place. */
  #closed({ way, files, path, isNew }: Spot, person: string, prior?: People): Why | null {
    if (isInCharge(way, person)) return null;
    const shut = way.findLast(here => here.some(rule => rule.says))?.find(rule => !letsIn(rule, person));
    if (!shut && !files.length) return null;
    if (shut && isNew) return this.#why(shut, way, []);
    const { owner } = prior ?? this.#facts.people(path), own = files.map(rule => this.#file(rule, way, person, owner)), no = files[own.indexOf(false)];
    if (no) return this.#why(no, way, [...owner ? [owner] : [], ...no.owners.filter(one => this.#counts(way, owner)(one.by)).map(one => one.person)]);
    return !shut || (files.length ? own.every(Boolean) : person === owner) ? null : this.#why(shut, way, []);
  }
  #handOver(path: string, person: string): PlaceMay {
    const { owner, unclear, authors } = this.#facts.people(path);
    return owner === person || owner === null && !unclear && authors.includes(person) ? yes : this.#no("hand-over", path, owner ? [owner] : this.#facts.maintainers());
  }

  #why(rule: Rule, way: Way, first: readonly string[]): Why {
    const ask = [...new Set([...first, ...chargedOn(way).map(one => one.person)])];
    return this.#says(ask.length ? "in-charge" : "nobody", rule.path, ask.length ? ask : this.#facts.maintainers());
  }
  #no(code: Exclude<PlaceCode, "protected">, from: string | null, ask: readonly string[]): PlaceMay { return { yes: false, ...this.#says(code, from, ask) }; }
  #says(code: Exclude<PlaceCode, "protected">, from: string | null, ask: readonly string[]): Why {
    const { zh, en } = refusals[code], who = ask[0] === undefined ? { zh: "", en: "" } : this.#facts.nameOf(ask[0]), at = from ?? "";
    return { code, says: { zh: zh.replace("{ask}", () => who.zh).replace("{from}", () => at), en: en.replace("{ask}", () => who.en).replace("{from}", () => at) }, ask, from };
  }
}
