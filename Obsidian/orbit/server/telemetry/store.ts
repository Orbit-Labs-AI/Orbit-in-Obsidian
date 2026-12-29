import { lstat, mkdir, readFile, readdir, rm, stat, statfs } from "node:fs/promises";
import { dirname } from "node:path";
import { daysBetween } from "../../src/shared/day.ts";
import { answers, check, limits, versionForm, type Build, type Why } from "../../src/shared/usage.ts";
import { append, daysIn, flush, messagesIn, replace } from "./files.ts";
import { mapProblem, Places } from "./source.ts";
import { Adder, type Sums } from "./sums.ts";

/** Messages taken on one day, by the server's clock. */
export const mostPerDay = 20_000;

export type Trouble = "missing" | "full" | "broken";
export class Unavailable extends Error {
  readonly why: Trouble;
  constructor(why: Trouble, cause?: unknown) { super("The disk is " + why, { cause }); this.why = why; }
}
/** Something that the person at the machine has to change. */
export class Refusal extends Error {}

export type Answer =
  | { readonly status: 204; readonly repeated: boolean }
  | { readonly status: 429 }
  | { readonly status: number; readonly why: Why; readonly at: string; readonly version?: string; readonly unannounced?: string };

/** A path that leads to exactly this folder on exactly this disk, or to nothing. */
export type Pin = (folder: string) => Promise<string>;

/**
 * Between looking at a disk and writing to it, the disk can go and leave an ordinary folder behind. macOS opens "/.vol/device/inode" by number instead of
 * by name, so such a path never leads to another disk.
 */
export const pinned: Pin = async folder => {
  const disk = dirname(folder), [own, mount, above] = await Promise.all([folder, disk, dirname(disk)].map(path => lstat(path, { bigint: true })));
  if (!own!.isDirectory() || !mount!.isDirectory() || own!.dev !== mount!.dev || mount!.dev === above!.dev) throw new Unavailable("missing");
  return "/.vol/" + own!.dev + "/" + own!.ino;
};

export interface Place {
  /** Directly on the disk: "/Volumes/Data/orbit-pulse". */
  readonly folder: string;
  /** The number in the folder's `store.json`. */
  readonly store: string;
  /** Bytes that stay free on the disk. */
  readonly spare: number;
}
export interface Surroundings { readonly pin?: Pin; readonly now?: () => number; readonly perDay?: number }

const names = (value: unknown): value is string[] => Array.isArray(value) && value.every(name => typeof name === "string" && /^[A-Za-z][\w.-]{0,79}$/.test(name));
export function isBuild(value: unknown): value is Build {
  return typeof value === "object" && value !== null && "version" in value && typeof value.version === "string" && versionForm.test(value.version)
    && "operations" in value && names(value.operations) && "modules" in value && names(value.modules) && "reasons" in value && names(value.reasons);
}

export class Store {
  readonly #place: Place;
  readonly #pin: Pin;
  readonly #now: () => number;
  readonly #perDay: number;
  #turn: Promise<unknown> = Promise.resolve();
  #builds: { readonly mark: string; readonly all: ReadonlyMap<string, Build> } | undefined;
  #known: { readonly root: string; readonly days: Map<string, Set<string>> } | undefined;
  #taken = { day: "", count: 0 };
  #made = new Map<string, { readonly size: number; readonly closed: boolean; readonly empty: boolean }>();
  #from: number | undefined;
  #refreshing: Promise<void> | undefined;
  /** Lines that no sum contains, by day: a crash cut them off before they were answered. */
  readonly broken = new Map<string, number>();

  constructor(place: Place, { pin = pinned, now = Date.now, perDay = mostPerDay }: Surroundings = {}) {
    this.#place = place; this.#pin = pin; this.#now = now; this.#perDay = perDay;
  }

  /** Makes the folder on a disk that is there. Nothing else ever makes one. */
  static async create(place: Place, { pin = pinned }: Surroundings = {}): Promise<void> {
    await mkdir(place.folder);
    try {
      const root = await pin(place.folder);
      for (const name of ["builds", "raw", "sums"]) await mkdir(root + "/" + name);
      await replace(root + "/store.json", [JSON.stringify({ store: place.store }) + "\n"]);
    } catch (error) {
      await rm(place.folder, { recursive: true });
      throw error;
    }
  }

  get today(): string { return new Date(this.#now()).toISOString().slice(0, 10); }

  #closed(day: string): boolean { return daysBetween(day, this.today) > limits.accepts; }

  /** One after the other: taking a message, and looking how much was taken. */
  #inTurn<T>(job: () => Promise<T>): Promise<T> {
    const run = this.#turn.then(job);
    this.#turn = run.catch(() => undefined);
    return run;
  }

  async #root(): Promise<string> {
    try {
      const root = await this.#pin(this.#place.folder);
      const { store } = JSON.parse(await readFile(root + "/store.json", "utf8")) as { store: unknown };
      if (store !== this.#place.store) throw new Unavailable("missing");
      return root;
    } catch (error) {
      this.#known = undefined;
      throw error instanceof Unavailable ? error : new Unavailable("missing", error);
    }
  }
  async #roomy(): Promise<string> {
    const root = await this.#root(), { bavail, bsize } = await statfs(root);
    if (bavail * bsize < this.#place.spare) throw new Unavailable("full");
    return root;
  }
  async trouble(): Promise<Trouble | undefined> {
    try { await this.#roomy(); return undefined; } catch (error) { return error instanceof Unavailable ? error.why : "broken"; }
  }

  /** The releases, read again when "pulse build" or "pulse end" changed one. */
  async builds(root?: string): Promise<ReadonlyMap<string, Build>> {
    root ??= await this.#root();
    const { mtimeNs, dev, ino } = await stat(root + "/builds", { bigint: true }), mark = [dev, ino, mtimeNs].join(" ");
    if (this.#builds?.mark !== mark) {
      const files = (await readdir(root + "/builds")).filter(name => name.endsWith(".json"));
      const all = await Promise.all(files.map(async name => JSON.parse(await readFile(root + "/builds/" + name, "utf8")) as Build));
      this.#builds = { mark, all: new Map(all.map(build => [build.version, build])) };
    }
    return this.#builds.all;
  }

  async #ids(root: string): Promise<Map<string, Set<string>>> {
    if (this.#known?.root !== root) {
      const days = new Map<string, Set<string>>();
      for (const day of (await daysIn(root + "/raw", ".jsonl")).filter(day => !this.#closed(day))) {
        const file = root + "/raw/" + day + ".jsonl", ids = new Set<string>();
        for await (const { id } of messagesIn(file, (await stat(file)).size, () => undefined)) ids.add(id);
        await flush(file);
        days.set(day, ids);
      }
      this.#known = { root, days };
    }
    for (const day of this.#known.days.keys()) if (this.#closed(day)) this.#known.days.delete(day);
    return this.#known.days;
  }

  /** 204 means: this message lies on the disk, once. */
  take(body: string): Promise<Answer> {
    return this.#inTurn(async () => {
      const root = await this.#roomy();
      try {
        const builds = await this.builds(root), today = this.today, verdict = check(body, version => builds.get(version), today);
        if (!verdict.ok) return { status: answers[verdict.why], why: verdict.why, at: verdict.at, ...versionIn(body, verdict, builds) };
        const { day, id } = verdict.message, days = await this.#ids(root), known = days.get(day) ?? new Set();
        if (known.has(id)) return { status: 204, repeated: true };
        if (this.#taken.day !== today) this.#taken = { day: today, count: 0 };
        if (this.#taken.count >= this.#perDay) return { status: 429 };
        await append(root + "/raw/" + day + ".jsonl", JSON.stringify(verdict.message));
        this.#taken.count++;
        days.set(day, known.add(id));
        return { status: 204, repeated: false };
      } catch (error) {
        this.#known = undefined;
        throw new Unavailable(error instanceof Error && "code" in error && error.code === "ENOSPC" ? "full" : "broken", error);
      }
    });
  }

  async #sum(root: string, places: Places, day: string): Promise<{ sums: Sums; size: number }> {
    const file = root + "/raw/" + day + ".jsonl";
    const { size, closed } = await this.#inTurn(async () => ({ size: (await stat(file)).size, closed: this.#closed(day) }));
    const adder = new Adder(places.of), broken = (): void => { this.broken.set(day, (this.broken.get(day) ?? 0) + 1); };
    this.broken.delete(day);
    for await (const message of messagesIn(file, size, broken)) {
      // Tried alone first, so that a line the disk damaged leaves nothing half added.
      try {
        if (message.errors.length) await places.open(message.version);
        new Adder(places.of).add(message);
      } catch { broken(); continue; }
      adder.add(message);
    }
    return { sums: adder.sums(day, closed), size };
  }

  /** Makes the sums of the days that changed. A day that is closed loses its messages, once its last sums were read back. */
  refresh(): Promise<void> {
    return this.#refreshing ??= this.#refresh().finally(() => { this.#refreshing = undefined; });
  }
  async #refresh(): Promise<void> {
    const began = this.#now(), root = await this.#root(), places = new Places(root + "/builds");
    for (const day of await daysIn(root + "/raw", ".jsonl")) {
      const file = root + "/raw/" + day + ".jsonl";
      let made = this.#made.get(day);
      if (made?.size !== (await stat(file)).size || made.closed !== this.#closed(day)) {
        const { sums, size } = await this.#sum(root, places, day);
        made = { size, closed: sums.closed, empty: isEmpty(sums) };
        if (made.empty) await rm(sumsFile(root, day), { force: true });
        else await replace(sumsFile(root, day), [JSON.stringify(sums)]);
        this.#made.set(day, made);
      }
      if (made.closed && (made.empty || (await readSums(root, day)).closed)) {
        await rm(file);
        this.#made.delete(day);
      }
    }
    this.#from = began;
  }

  /** The start of the last `refresh` that came to its end. After a restart the time of the newest sums on the disk. */
  async sumsFrom(): Promise<number | undefined> {
    if (this.#from !== undefined) return this.#from;
    const root = await this.#root(), files = await Promise.all((await daysIn(root + "/sums", ".json")).map(day => stat(sumsFile(root, day))));
    return files.length ? Math.max(...files.map(file => file.mtimeMs)) : undefined;
  }

  /** What `refresh` made, in the order of the days. */
  async *sums(from = "0001-01-01", to = "9999-12-31"): AsyncGenerator<Sums> {
    const root = await this.#root();
    for (const day of await daysIn(root + "/sums", ".json")) if (day >= from && day <= to) yield await readSums(root, day);
  }

  /** The same as after `refresh`, but written nowhere: another process may be the one that writes. */
  async *look(from: string, to: string): AsyncGenerator<Sums> {
    const root = await this.#root(), places = new Places(root + "/builds"), raw = new Set(await daysIn(root + "/raw", ".jsonl"));
    for (const day of [...new Set([...raw, ...await daysIn(root + "/sums", ".json")])].sort())
      if (day >= from && day <= to) {
        const sums = await (raw.has(day) ? this.#sum(root, places, day).then(one => one.sums, error => missing(error) ? readSums(root, day) : Promise.reject(error)) : readSums(root, day))
          .catch(async error => { if (!missing(error)) throw error; await this.#root(); return undefined; });
        if (sums && !isEmpty(sums)) yield sums;
      }
  }
  async *messages(from: string, to: string): AsyncGenerator<string> {
    const root = await this.#root();
    for (const day of await daysIn(root + "/raw", ".jsonl"))
      if (day >= from && day <= to) {
        const file = root + "/raw/" + day + ".jsonl";
        try { for await (const message of messagesIn(file, (await stat(file)).size, () => undefined)) yield JSON.stringify(message); }
        catch (error) { if (!missing(error)) throw error; await this.#root(); }
      }
  }

  async addBuild(json: string, map: string): Promise<string> {
    const build: unknown = JSON.parse(json), problem = mapProblem(JSON.parse(map));
    if (!isBuild(build)) throw new Refusal("This is no description of a release.");
    if (problem) throw new Refusal("The map of " + build.version + " can't be used: " + problem + ".");
    const root = await this.#root();
    await replace(root + "/builds/" + build.version + ".map", [map]);
    await replace(root + "/builds/" + build.version + ".json", [JSON.stringify(build)]);
    return build.version;
  }
  async endBuild(version: string): Promise<void> {
    const root = await this.#root(), build = (await this.builds(root)).get(version);
    if (!build) throw new Refusal("There is no release " + version + ".");
    await replace(root + "/builds/" + version + ".json", [JSON.stringify({ ...build, ended: true })]);
  }

  /** Only while no server runs. Returns the days that changed. */
  async delete(what: { readonly day: string } | { readonly version: string } | "all"): Promise<string[]> {
    const root = await this.#root(), places = new Places(root + "/builds"), version = what !== "all" && "version" in what ? what.version : undefined;
    const raw = await daysIn(root + "/raw", ".jsonl"), summed = await daysIn(root + "/sums", ".json"), changed: string[] = [];
    for (const day of new Set([...raw, ...summed].sort())) {
      const file = root + "/raw/" + day + ".jsonl";
      if (what !== "all" && "day" in what && what.day !== day) continue;
      let left: Sums | undefined;
      if (version !== undefined) {
        const before = raw.includes(day) ? (await this.#sum(root, places, day)).sums : await readSums(root, day);
        if (!Object.hasOwn(before.versions, version)) continue;
        left = { ...before, versions: Object.fromEntries(Object.entries(before.versions).filter(([name]) => name !== version)) };
      }
      if (version !== undefined && left && !isEmpty(left)) {
        if (raw.includes(day)) await replace(file, without(messagesIn(file, (await stat(file)).size, () => undefined), version));
        await replace(sumsFile(root, day), [JSON.stringify(left)]);
      } else {
        await rm(file, { force: true });
        await rm(sumsFile(root, day), { force: true });
      }
      changed.push(day);
    }
    return changed;
  }
}

const missing = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT";
const isEmpty = ({ versions }: Sums): boolean => Object.keys(versions).length === 0;
const sumsFile = (root: string, day: string): string => root + "/sums/" + day + ".json";
async function readSums(root: string, day: string): Promise<Sums> {
  const text = await readFile(sumsFile(root, day), "utf8");
  try { return JSON.parse(text) as Sums; } catch (cause) { throw Object.assign(new Error("Damaged sums", { cause }), { code: "damaged sums of " + day }); }
}

async function* without(messages: AsyncIterable<{ readonly version: string }>, version: string): AsyncGenerator<string> {
  for await (const message of messages) if (message.version !== version) yield JSON.stringify(message) + "\n";
}

/** So that the page can say which release sends something broken, or was never announced. Any other text of a refused message stays here. */
function versionIn(body: string, { why, at }: { readonly why: Why; readonly at: string }, builds: ReadonlyMap<string, Build>): { version?: string; unannounced?: string } {
  if (why === "size" || why === "json") return {};
  const { version } = (JSON.parse(body) ?? {}) as { version?: unknown };
  if (typeof version !== "string") return {};
  return builds.has(version) ? { version } : why === "version" && at === "version" ? { unannounced: version } : {};
}
