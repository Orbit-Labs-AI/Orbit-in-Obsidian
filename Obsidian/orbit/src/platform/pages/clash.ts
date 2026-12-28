import { contract, implement, list, moment, operation, shape, text, type Module, type Of } from "../../kernel/index.ts";
import { normalizeVaultPath } from "../services/files.ts";
import type { Clash } from "./join.ts";

export interface ClashStore {
  write(id: string, record: string): Promise<void>;
  remove(id: string): Promise<void>;
  all(): Promise<readonly string[]>;
}

interface DeviceStorage {
  read(keys: readonly string[]): Promise<ReadonlyMap<string, unknown>>;
  write(put: ReadonlyMap<string, unknown>, remove?: readonly string[]): Promise<void>;
  keys(prefix: string): Promise<readonly string[]>;
}

const FOLDER = "private/conflicts/";
const CONTEXT = 64;

export function deviceClashes(storage: () => DeviceStorage | undefined): ClashStore {
  const local = () => {
    const open = storage();
    if (!open) throw new Error("The storage of this device is not open");
    return open;
  };
  const at = (id: string) => FOLDER + id + ".json";
  return {
    write: async (id, record) => await local().write(new Map([[at(id), record]])),
    remove: async id => await local().write(new Map(), [at(id)]),
    async all() {
      const device = local();
      return [...(await device.read(await device.keys(FOLDER))).values()].filter(record => typeof record === "string");
    },
  };
}

export function clashKeys(clashes: readonly Clash[]): Map<string, Clash> {
  const keyed = new Map<string, Clash>();
  for (const clash of clashes) {
    const same = JSON.stringify([clash.kind, clash.base, clash.theirs]);
    let key = same;
    for (let i = 1; keyed.has(key); i++) key = same + i;
    keyed.set(key, clash);
  }
  return keyed;
}

export function clashRecord(id: string, path: string, clash: Clash, whole: string, at: number): string {
  const { kind, base, ours, theirs, from, to } = clash;
  return JSON.stringify({
    schema: 1, id, path, kind, at,
    line: whole.slice(0, from).split("\n").length - 1, from, to,
    quote: whole.slice(from, to),
    prefix: whole.slice(Math.max(0, from - CONTEXT), from),
    suffix: whole.slice(to, to + CONTEXT),
    base, ours, theirs, oursLogin: "", theirsLogin: "", copyPath: "",
  });
}

const passage = text(5_000_000);
const version = shape({ id: text(100), path: text(1000), at: moment(), before: passage, yours: passage, other: passage });
const showName = { en: "Show both versions of a passage", zh: "查看同一段落的两个版本" };
export const bothVersions = operation({
  id: "pages.both-versions", feature: "conflict.card", does: "read", agent: "never",
  name: showName,
  what: {
    en: "Shows what you wrote and the other version, for each passage of a note that was changed here and elsewhere at the same time.",
    zh: "对于在这里和别处同时改过的每个段落，显示你写的内容和另一个版本。",
  },
  input: shape({ path: text(1000) }), output: shape({ versions: list(version, 10_000) }),
});

export const pagesPart = contract({
  id: "pages", fixed: true,
  name: { en: "Writing into notes", zh: "写入笔记" },
  what: { en: "Joins what is written into a note at the same time.", zh: "合并同时写入同一篇笔记的内容。" },
  operations: { bothVersions },
});

export async function versionsOf(store: ClashStore, path: string): Promise<Of<typeof version>[]> {
  const clean = normalizeVaultPath(path);
  return (await store.all())
    .map(record => JSON.parse(record) as Clash & { id: string; path: string; at: number })
    .filter(item => item.path === clean)
    .sort((a, b) => a.at - b.at)
    .map(({ id, path, at, base, ours, theirs }) => ({ id, path, at: new Date(at).toISOString(), before: base, yours: ours, other: theirs }));
}

export function pagesModule(store: ClashStore): Module {
  return {
    of: pagesPart,
    load: async () => ({
      default: implement(pagesPart, () => ({
        operations: { bothVersions: async ({ path }) => ({ versions: await versionsOf(store, path) }) },
      })),
    }),
  };
}
