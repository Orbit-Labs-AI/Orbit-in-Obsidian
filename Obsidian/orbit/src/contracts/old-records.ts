import {
  digest, either, flag, json, list, maybe, named, one, operation, point, same, shape, text, whole, writes,
  type AnyCollection, type Feature, type FieldOf, type Key, type KeyOf, type Look, type Of, type OldRecord, type Tx, type Words,
} from "../kernel/index.ts";

export interface OldFile { readonly path: string; readonly text: string; readonly event?: string }
/** What the old version left on this device: files in its plugin folders and entries in Obsidian’s local storage. Nothing here is ever written or removed. */
export interface OldDevice {
  readonly edition: "team" | "personal" | "mixed";
  /** The login under which the old version knew the person here; null alone, and where it can’t be told. */
  readonly login: string | null;
  /** Its own IDs for this device, the main one first. */
  readonly ids: readonly string[];
  readonly activityDevice?: string | null;
  inventory?(): Promise<readonly { where: "storage" | "plugins"; name: string }[]>;
  /** Such as `file("orbit-notify", "delivery/<id>/state.json")`. */
  file(plugin: string, path: string): Promise<string | null>;
  list(plugin: string, folder: string): Promise<readonly string[]>;
  /** The entries whose key begins so, without the ID of the vault, parsed. */
  entries(prefix: string): Readonly<Record<string, unknown>>;
}
export interface OldSource {
  /** When this workspace moved. What an old Orbit has written later is late. Null during the first run. */
  readonly movedAt?: string | null;
  /** For the few records whose only copy lies on the device that runs the import. */
  readonly device?: OldDevice | null;
  readonly pair?: object;
  readonly edition: "team" | "personal";
  readonly roster: readonly { login: string; label?: string; alias?: string; aliases?: readonly string[] }[];
  readonly now?: () => number;
  readonly incompleteJournal?: boolean;
  readonly pendingDecisions?: ReadonlyMap<string, string>;
  files(accepts?: (path: string, event?: string) => boolean, missing?: (path: string) => void): AsyncIterable<OldFile>;
  isHere(path: string): boolean;
  retained?(key: string, place: string): boolean;
  imported?(key: string): boolean;
  ensure?(path: string, at: string): Promise<void>;
  file(path: string, at: string): Key<"file"> | null;
  person(login: string): string | null;
  project(text: string): Key<"project"> | null;
  private(path: string): boolean;
  pause(): Promise<void>;
}
export interface RecordHost extends Pick<OldSource, "private" | "pause" | "roster"> {
  person(login: string, edition: OldSource["edition"]): string | null;
  readonly device?: OldDevice | null;
  readonly movedAt?: string | null;
  now?(): number;
  readonly workspace: "solo" | "team";
  readonly maintainer: boolean;
  settled(): Promise<boolean>;
  paths(): AsyncIterable<string> | Iterable<string>;
  read(path: string): Promise<string | undefined>;
  file(path: string, at: string): Key<"file"> | null;
  ensure?(path: string): Promise<void>;
  hasMoves?(path: string): boolean;
  moved(path: string, at: string, stillHere?: boolean): string | null;
  progress(count: Readonly<ImportCount>): void;
  report(result: ImportReport): void;
}
export interface ImportCount {
  kind: string; seen: number; here: number; added: number; deleted: number; waiting: number; unread: number;
}
export interface ImportReport {
  readonly private?: ImportReport & { readonly keys: readonly string[]; readonly added: readonly string[] };
  readonly counts: readonly ImportCount[];
  readonly remarks: readonly OldRemark[];
  readonly later: ReadonlyMap<string, unknown>;
}
export interface OldRemark {
  readonly is: string; readonly says: Words; readonly words?: string; readonly id?: string;
  readonly path?: string; readonly line?: number; readonly endLine?: number; readonly field?: string;
}
export type Reading<C extends AnyCollection> =
  | { readonly key: KeyOf<C>; readonly record: OldRecord<C>; readonly hold?: boolean; readonly also?: readonly OldRecord<C>[]; readonly deletedAt?: string; readonly deletedRev?: number; readonly private?: boolean; readonly later?: unknown }
  | { readonly remark: OldRemark; readonly unread?: boolean; readonly waiting?: boolean; readonly private?: boolean };
export interface OldKind<C extends AnyCollection = AnyCollection> {
  readonly feature: Feature;
  readonly writer: OldWriter<C>;
  readonly before?: "privacy" | "files";
  accepts(path: string, event?: string): boolean;
  inspects?(path: string, event?: string): boolean;
  personalNote?(text: string): boolean;
  prepare?(source: OldSource, mention: (text: string) => void): Promise<OldKind<C>["read"]>;
  projects?(source: OldSource, texts: ReadonlySet<string>): Promise<OldSource["project"]>;
  read(source: OldSource): AsyncIterable<Reading<C>> | Iterable<Reading<C>>;
}
export type PersonalReports = (device: OldDevice) => Promise<readonly { readonly path: string; readonly text: string | null }[]>;
export const reportSources = point<{}, PersonalReports>({
  id: "message.report-sources", feature: "message.old-messages", name: { zh: "个人版的报告来源", en: "Personal report sources" },
});

export const oldKinds = point<{ feature: Feature }, OldKind>({
  id: "transfer.old-kinds", feature: "transfer.import-records", name: { en: "Old record readers", zh: "旧版记录读取器" },
});

const by = maybe(shape({ person: text(200), agent: maybe(shape({ id: text(200), model: maybe(text(200)), session: maybe(text(200)) })) }));
const signed = { by, at: maybe(text(100)) };
const input = shape({ key: text(200), private: maybe(flag()), hold: maybe(flag()), sum: maybe(text(20)), record: shape({
  from: text(200), bound: maybe(text(200)), rev: maybe(whole(1, Number.MAX_SAFE_INTEGER)), edition: maybe(one(["team", "personal"])), place: text(4096), ...signed, made: maybe(shape(signed)), marks: maybe(named(text(20), 200)), unresolved: maybe(list(text(100), 200)), previous: maybe(text(20)), values: json(),
}) });
const outcome = one(["taken", "nothing-new", "deleted-here", "already-deleted", "no-predecessor", "earlier", "review", "taken-review", "private-collision"]);
const output = either(outcome, shape({ key: text(200), outcome }));
export type OldWriter<C extends AnyCollection> = ReturnType<typeof oldWriter<C>>;

export function oldWriter<C extends AnyCollection>(of: C, feature: Feature) {
  if (!of.oldRights) throw new TypeError(`${of.id} must declare oldRights before importing records`);
  const name = of.name ?? { en: of.id, zh: of.id };
  const id = of.id.replace(".", ".import-"), type = Object.values(of.key)[0]!;
  const find = (view: Look, key: KeyOf<C>) => view.get(of, key) ?? view.deleted(of, key);
  function destination(view: Look, key: KeyOf<C>, from: string, mine: boolean): KeyOf<C> {
    const here = find(view, key);
    if (!here || !mine && here.$.private || here.$.private === mine && here.$.made.old) return key;
    const prefix = key.slice(0, key.indexOf(":") + 1);
    return type.check(prefix + digest(JSON.stringify([of.id, from, key, mine])), "key");
  }
  const spec = {
    feature, name, does: "write", imports: true, agent: "never", input, output, writes: [writes(of, {})],
    what: { en: "Keep the old source, author and date without editing the original.", zh: "保留旧记录的来源、作者和日期，不修改原文。" },
    says: ({ key }: Of<typeof input>, language: keyof Words) => name[language] + " " + key,
  } as const;
  return {
    of, destination,
    team: operation({ ...spec, id, name: { en: "Import from an older store: " + name.en, zh: "从旧版存储接管：" + name.zh }, when: { workspace: "team", role: "maintainer" } }),
    solo: operation({ ...spec, id: id + "-solo", name: { en: "Import into this personal vault: " + name.en, zh: "接管到此个人仓库：" + name.zh }, when: { workspace: "solo" } }),
    take(tx: Tx, item: Of<typeof input>): Of<typeof output> {
      if (item.hold) return "nothing-new";
      const record = item.record as OldRecord<C>, mine = !!item.private, view = tx.visible;
      const key = destination(view, type.check(item.key, "key"), record.from, mine), row = find(view, key);
      if (row && (row.$.private !== mine || !row.$.made.old)) return "private-collision";
      const resultOf = (state: Of<typeof outcome>): Of<typeof output> => key === item.key ? state : { key, outcome: state };
      const deleted = !!row && view.fate(of, key) === "deleted";
      if (record.values === null) {
        if (deleted) return resultOf("already-deleted");
        if (!tx.oldSums(of, key, record.from, mine).length) return resultOf("no-predecessor");
      }
      if (record.previous !== undefined && record.values !== null) {
        if (record.previous && !tx.oldSums(of, key, record.from, mine).includes(record.previous)) return resultOf("no-predecessor");
        return resultOf(tx.takeOver(of, key, record, undefined, mine));
      }
      let review = false;
      const marks = record.marks && { ...record.marks };
      const result = tx.takeOver(of, key, marks ? { ...record, marks } : record, (field, next, previous, here, order, unresolved) => {
        if (previous && record.marks?.[field] === previous) return unresolved && next !== null && (order || !here || here.value === null);
        if (of.id === "task.tasks" && field === "repeat" && row) {
          const status = "status" in row ? row.status : undefined;
          if (status === "canceled") return false;
          const stamp = tx.wrote(of, key, field as FieldOf<C>), current = "repeat" in row ? row.repeat : undefined;
          if (stamp && !stamp.old && !same(current ?? null, next)) return false;
        }
        const rule = of.oldRights?.[field];
        if (!rule) return true;
        if (order) return false;
        const before = here?.value ?? null;
        const members: unknown = row?.[field];
        if (!same(before, next) && !(rule === "remove" && Array.isArray(members) && members.some(one => same(one, next)))) review = true;
        if (here?.stamp.old && (rule === "remove" ? next === null : rule.indexOf(next) > rule.indexOf(before))) return true;
        if (marks?.[field]) marks[field] = previous ?? "";
        return false;
      }, mine);
      if (review) return resultOf(deleted ? "deleted-here" : result === "taken" ? "taken-review" : "review");
      return resultOf(deleted && result === "nothing-new" ? "already-deleted" : result);
    },
  };
}
