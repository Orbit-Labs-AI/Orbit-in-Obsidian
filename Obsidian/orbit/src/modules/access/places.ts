import {
  enforceRules, localRights, placeRules, places, refusals, touches, type About, type AccessReads, type Place, type PlaceMay, type PlaceRule, type Touch, type Why,
} from "../../contracts/access.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { identityChanged, identityReads, known, personOfLogin, type IdentityReads } from "../../contracts/identity.ts";
import { changed as propertiesChanged, propertyReads } from "../../contracts/property.ts";
import { maintainers } from "../../contracts/maintainers.ts";
import { tasks, type Home, type TaskKey } from "../../contracts/task.ts";
import { settings, type Asked, type By, type Context, type Files, type Item, type May, type Point, type Stamp } from "../../kernel/index.ts";
import { authorOf, isOpaqueId, nameAuthor } from "../../shared/author.ts";
import { identities } from "../../shared/held.ts";
import { cleaned, folderKey } from "../../shared/home.ts";
import { portableFileName } from "../../shared/path.ts";
import { parentOf } from "../../shared/paths.ts";
import { ownsVote, uncertain, voteChange, voteOnly } from "./exceptions.ts";
import { Judge, type Facts, type People, type Word, type Writer } from "./judge.ts";

export interface Located { readonly row: Place; readonly path: string }
export interface Places {
  readonly reads: AccessReads;
  before(touch: Touch, by: By, prior: People): PlaceMay;
  maintains(person: string): boolean;
  /** Null: it can't be proven. */
  maintained(stamp: Stamp): boolean | null;
  maintainersList(): readonly string[];
  identity(): IdentityReads | null | undefined;
  readonly nameOf: Facts["nameOf"];
  contacts(): ReadonlyMap<string, string>;
  /** Where something is that is named by its path or by its lasting key. */
  placed(path: string): string | "not-ready" | "outside";
  /** Whether the others may learn that there is such a place. Unknown, it goes into no shared record. */
  scope(path: string, isFolder: boolean): ReturnType<FileRegister["privacy"]>;
  /** Whether an operation may do to files what it says that it does. */
  asked(asked: Asked): May;
  /** Who may say what holds for a place. In a private folder everybody does it for himself. */
  sets(path: string, isFolder: boolean, by: By): PlaceMay;
  /** The records of one folder or file, those with nothing set among them; two if both came to the same path. Null: not known yet. */
  at(path: string, isFolder: boolean): readonly Located[] | null;
  all(): readonly Located[] | null;
  /** Whether names from an older version stand in a record that nobody has confirmed. */
  waits(row: Place): boolean;
  enforced(): boolean;
  /** Whether this device knows by now who signed the rules and who looks after the team. Until then a rule that seems not to count may count. */
  isProven(): boolean;
}

const yes: PlaceMay = { yes: true };
const no = (code: "not-ready" | "outside"): PlaceMay & Why => ({ yes: false, code, says: refusals[code], ask: [], from: null });
export const isSet = (row: Place) => row.locked || !!(row.agents || row.edits || row.priority || row.duty || row.owners.length || row.editors.length);

export function placesOf(context: Context, vault: Files | undefined): Places {
  const folderOf = (path: string) => {
    const at = cleaned(path);
    const file = at && vault?.get(at);
    if (!file) return at;
    return file.folder ? file.path : parentOf(file.path);
  };
  const names = { folderOf, normalizeVaultPath: cleaned, portableFileName, nameOf: context.nameOf, say: context.say };
  const isTeam = context.workspace.kind === "team", who = identities(context.workspace.kind, context.me, context.device);
  const watching = new Set<() => void>();
  let isStale = true, newest: Stamp | undefined, located: readonly Located[] | null = null, judge: Judge | null = null;
  const changed = () => { isStale = true; for (const one of [...watching]) one(); };
  /** What another module gives, asked for from the first time that it is needed: whoever sets nothing starts nobody. Null: it is on its way. Undefined: nobody gives it, or he can't. */
  const once = <Data, Code>(point: Point<Data, Code>, watch?: (code: Code) => () => void) => {
    let given: Code | null | undefined, from: Item<Data, Code> | undefined, isAsked = false, stop = () => {};
    const take = (item: Item<Data, Code> | undefined, code: Code | null | undefined) => {
      if (item !== from) return;
      stop();
      stop = code && watch ? watch(code) : () => {};
      given = code;
      changed();
    };
    return () => {
      if (!isAsked) {
        isAsked = true;
        context.defer(context.items(point, ([item]) => {
          if (item === from && given !== undefined) return;
          from = item;
          take(item, item ? item.code ?? null : undefined);
          if (item && !given) void item.load().then(code => take(item, code), () => take(item, undefined));
        }));
        context.defer(() => stop());
      }
      return given;
    };
  };
  const register = once(fileRegister, code => code.watch(changed)), keepers = once(maintainers, code => code.watch(changed));
  const identity = once(identityReads), properties = once(propertyReads);
  if (isTeam) context.hear(propertiesChanged, changed);
  if (isTeam) context.hear(identityChanged, changed);
  let others: readonly Item<unknown, PlaceRule>[] = [];
  context.defer(context.items(placeRules, items => { others = items; changed(); }));
  context.defer(context.rights(() => { changed(); now(); }));
  context.defer(context.live(places, {}, changed));
  if (isTeam) context.defer(context.settings([enforceRules], changed));

  const said = new Map<string, NonNullable<typeof touches.data>>();
  let hasDirectory = false;
  context.modules(parts => {
    hasDirectory = parts.some(({ of }) => of.collections?.includes(known));
    for (const { of } of parts) for (const gift of of.gives ?? []) if (gift.to === touches && "data" in gift) {
      const one = gift.data as NonNullable<typeof touches.data>;
      if (Object.values(of.operations ?? {}).includes(one.of)) said.set(one.of.id, one);
    }
  })();

  let oldEnforced = false;
  const facts: Facts = {
    get enforced() {
      return isTeam && (context.setting(enforceRules) || oldEnforced && context.get(settings, "access")?.values[enforceRules.id] == null);
    },
    people(path) {
      const record = isTeam && properties()?.of(path);
      if (!record || !record.people || record.unclear.some(key => key === "Owner" || key === "orbit_owner" || key === "orbit_author")) return uncertain;
      const { owner, authors } = record.people;
      return { owner: owner ? personOfLogin(owner) : null, authors: authors?.map(personOfLogin) ?? [], unclear: false };
    },
    maintainers: () => isTeam ? keepers()?.people() ?? [] : [],
    nameOf(person) {
      const [zh, en] = nameAuthor({ person }, { me: context.me, workspace: context.workspace.kind, device: context.device, identity: identity(), nameOf: id => context.nameOf(id) }).name;
      return { zh, en };
    },
  };
  /** May he do it is a question for the role that the kernel holds. Whether somebody else's name counts, only the proof of the maintainers says: not known is no. */
  function writerOf(stamp: Stamp | null): Writer | null {
    if (stamp?.old) return null;
    const by = authorOf(stamp), person = stamp && by && who(by.person, stamp, "writer");
    return person ? { person, maintained: person === context.me && localRights(context, { ...by, person }).maintains || isTeam && keepers()?.maintained(stamp!) === true } : null;
  }
  function wordOf({ row, path }: Located): Word {
    const wrote = (field: "edits" | "owners" | "editors", member?: string) => context.wrote(places, row.place, field, member);
    const names = (field: "owners" | "editors") => row[field].map(id => ({ id, stamp: wrote(field, id) }));
    const known = (field: "owners" | "editors") => names(field).flatMap(({ id, stamp }) => { const person = stamp && who(id, stamp); return person ? [{ person, by: writerOf(stamp) }] : []; });
    const edits = row.edits && { is: row.edits, stamp: wrote("edits") };
    return {
      path, folder: !row.note, locked: row.locked, agents: row.agents, duty: row.duty, priority: row.priority, owners: known("owners"), editors: known("editors"),
      edits: edits && { is: edits.is, by: writerOf(edits.stamp), old: !!edits.stamp?.old },
      waits: !!edits?.stamp?.old || [...names("owners"), ...names("editors")].some(one => one.stamp?.old),
    };
  }
  /** Where a note is now. One that hasn't arrived here is taken for where it was when its rule was set; one that is deleted is nowhere. */
  function pathOf(row: Place, files: FileRegister | null | undefined): string | null {
    if (!row.note) return row.path;
    const known = [row.note, ...files!.keysOf(row.note, context)].map(key => files!.about(key, context)), here = known.find(one => one.is === "here");
    return here ? here.path : known.some(one => one.is === "unknown" || one.is === "on-its-way") ? row.path : null;
  }
  function now(): Judge | null {
    const last = context.newest(places);
    if (judge && !isStale && last === newest) return judge;
    const rows = [...context.all(places)], hasNotes = rows.some(row => row.note), files = hasNotes ? register() : undefined;
    oldEnforced = rows.some(row => row.oldEnforced);
    newest = last;
    isStale = false;
    if (hasNotes && !files || isTeam && rows.some(row => row.edits || row.owners.length || row.editors.length) && keepers() === null) return located = judge = null;
    located = rows.flatMap(row => { const path = pathOf(row, files); return path === null ? [] : [{ row, path }]; });
    return judge = new Judge(located.filter(one => isSet(one.row)).map(wordOf), facts);
  }
  const all = () => now() && located;
  const scope: Places["scope"] = (path, isFolder) => register()?.privacy(isFolder ? path + "/-" : path, context) ?? "unknown";

  /** A lasting key becomes the path at which its note is now. */
  function placed(path: string): string | "not-ready" | "outside" {
    if (!path.startsWith("file:")) return path;
    const files = register();
    if (!files) return "not-ready";
    return files.keysOf(path as FileKey, context).map(key => files.about(key, context)).find(one => one.is === "here")?.path ?? "outside";
  }
  function may(touch: Touch, by: By, prior?: People): PlaceMay {
    const rules = now();
    if (!rules) return no("not-ready");
    let real = touch;
    if (touch.does !== "look-after") {
      const path = rules.isEmpty && !others.length && touch.does !== "hand-over" && touch.path.startsWith("file:") ? "" : placed(touch.path);
      if (path === "not-ready" || path === "outside") return no(path);
      real = { ...touch, path };
    }
    const actor = { ...by, ...localRights(context, by), device: context.device, now: context.now(), restores: false }, own = rules.may(real, actor, prior);
    if (!own.yes && own.code === "outside") return own;
    let reminds = own.yes ? own.reminds : undefined;
    for (const { code } of others) {
      if (!code) return no("not-ready");
      const other = code(real, actor);
      if (other?.yes === false) return other;
      if (other) reminds ??= other.reminds;
    }
    if (!own.yes && (own.code === "in-charge" || own.code === "nobody") && real.does === "edit" && real.puts?.length) {
      const owns = ownsVote(context, by);
      if (real.puts.every(text => voteOnly(text, owns)) && (!real.change || voteChange(real.change.before, real.change.after, owns))) return yes;
    }
    return own.yes && reminds ? { yes: true, reminds } : own;
  }

  now();
  const setsPlace: Places["sets"] = (path, isFolder, by) => {
    const answer = now()?.sets(path, isFolder, { ...by, ...localRights(context, by) }) ?? no("not-ready");
    if (answer.yes || by.person !== context.me) return answer;
    return register() === null ? no("not-ready") : scope(path, isFolder) === "private" ? yes : answer;
  };
  return {
    before: may,
    maintains: person => keepers()?.maintains(person) === true,
    maintained: stamp => isTeam && (keepers()?.maintained(stamp) ?? null),
    maintainersList: facts.maintainers,
    identity,
    nameOf: facts.nameOf,
    contacts() {
      const found = new Map<string, string>();
      if (!isTeam) return found;
      const ids = new Set([context.me, ...facts.maintainers()]);
      if (hasDirectory) for (const row of context.all(known)) if (row.whose && !row.gone && row.answer === "yes") ids.add(row.whose);
      for (const { row } of all() ?? []) for (const id of [...row.owners, ...row.editors]) ids.add(id);
      const source = identity();
      for (const id of ids) {
        const line = source?.byline({ by: { person: id }, device: null });
        if (line && line.person === id && line.sure === "known" && !isOpaqueId(line.name, [id])) found.set(id, line.name);
        else if (id === context.me) found.set(id, context.say({ zh: "我", en: "Me" }));
      }
      return found;
    },
    all, placed, scope, waits: row => wordOf({ row, path: row.path }).waits, enforced: () => facts.enforced,
    isProven() {
      const signers = identity(), looksAfter = keepers();
      return !isTeam || !!signers && signers.isCurrent?.() !== false && !!looksAfter && looksAfter.maintains(context.me) !== null;
    },
    at: (path, isFolder) => { const key = folderKey(path); return all()?.filter(one => !one.row.note === isFolder && folderKey(one.path) === key) ?? null; },
    sets: setsPlace,
    asked({ operation, input, by, changes }) {
      now();
      const homes = new Set<string>();
      const include = (id: TaskKey) => {
        const task = context.get(tasks, id) ?? context.deleted(tasks, id);
        if (!task?.home) return;
        const file = task.home.file, state = register()?.about(file, context);
        if (state?.is === "deleted") {
          if (state.path) homes.add(state.path);
        } else homes.add(file);
      };
      if (!changes && operation.does === "write" && operation.id.startsWith("task.") && input) {
        const draft = input as { tasks?: readonly TaskKey[]; parent?: TaskKey; home?: Home; set?: { home?: Home } };
        if (Array.isArray(draft.tasks)) for (const key of draft.tasks) include(key);
        if (draft.parent) include(draft.parent);
        if (draft.home?.file) homes.add(draft.home.file);
        if (draft.set?.home?.file) homes.add(draft.set.home.file);
      }
      for (const change of changes ?? []) if (change.in === tasks.id && !change.old) {
        if (!change.made) include(change.id as TaskKey);
        const next = change.set.home as Home | null | undefined;
        if (next?.file) homes.add(next.file);
        if (typeof change.set.parent === "string") include(change.set.parent as TaskKey);
      }
      for (const path of homes) {
        const answer = may({ does: "edit", path }, by);
        if (!answer.yes) return answer;
      }
      const one = input === undefined ? undefined : said.get(operation.id);
      for (const touch of one?.places(input, names) ?? []) {
        const answer = may(touch, by);
        if (!answer.yes) return answer;
      }
      return { yes: true };
    },
    reads: {
      may,
      sets: setsPlace,
      nameOf: facts.nameOf,
      about(path): About | null {
        const rules = now(), real = rules && placed(path);
        return !real || real === "not-ready" || real === "outside" ? null : rules.about(real);
      },
      watch(changed) { watching.add(changed); return () => { watching.delete(changed); }; },
    },
  };
}
