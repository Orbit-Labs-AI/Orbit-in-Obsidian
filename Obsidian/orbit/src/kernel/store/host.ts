import type { Act, Seal } from "./act.ts";
import type { Words } from "./schema.ts";

export interface Disk {
  readonly keeps?: "app" | "power";
  list(folder: string): Promise<string[]>;
  logs?(skipped?: (path: string) => void): Promise<string[]>;
  read(path: string): Promise<string | undefined>;
  readMany?(paths: readonly string[]): Promise<ReadonlyMap<string, unknown>>;
  writeMany?(put: ReadonlyMap<string, string>, remove: readonly string[]): Promise<void>;
  write(path: string, text: string): Promise<void>;
  writeWhole?(path: string, text: string): Promise<void>;
  readBytes?(path: string): Promise<Uint8Array | undefined>;
  writeBytes?(path: string, bytes: Uint8Array, at?: number): Promise<void>;
  stat?(path: string): Promise<{ readonly bytes: number; readonly changed: number } | undefined>;
  flush(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  watch(look: (path?: string) => void, signal: AbortSignal): void;
  leaving?(prepare: (signal: AbortSignal) => Promise<unknown>, signal: AbortSignal): void;
}

export interface Clock {
  now(): number;
  wait(ms: number, signal: AbortSignal): Promise<void>;
  woke(run: () => void, signal: AbortSignal): void;
  frame(): Promise<void>;
  idle(): Promise<void>;
}

export interface Keys {
  readonly id: string;
  sign(text: string): Promise<string>;
  authentic?(text: string, seal: Seal & { readonly sig: string }): Promise<boolean>;
  check(text: string, seal: Seal & { readonly sig: string }, act: Act, vouches?: (key: string, device: string, person: string) => boolean): Promise<boolean>;
}

export interface Carrier {
  readonly kind?: "git" | "obsidian-sync" | "folder" | "none";
  readonly configured?: boolean | "unknown";
  readonly most: number;
  carries(path: string, bytes: number): { yes: true } | { yes: false; why: string; says: Words };
  arrived(piece: { path: string; bytes: number; sum: string }): "yes" | "not-yet" | "never";
  nudge(): void;
}

export interface Profile { readonly prefix: string; readonly author?: string; readonly groups?: readonly string[]; readonly other?: true; readonly others?: { readonly persons: readonly string[]; readonly groups: readonly string[] } }

export const anonymous = (id: string) => id === "me" || /^[a-f0-9]{32}$/.test(id);
export function decoded(raw?: string) {
  try { return JSON.parse(raw ?? "null"); } catch { return null; }
}

export const profilePrefix = (person: string) => "people/p-" + encodeURIComponent(person) + "/";

export async function profile(local: Disk, person: string, solo: boolean, assigned: boolean, hasDevice = false): Promise<Profile> {
  const prefix = profilePrefix(person), key = "owner.json", raw = await local.read(key), saved = decoded(raw);
  if (saved?.person === person && (saved.prefix === "" || saved.prefix === prefix)) return saved;
  const head = !saved?.person || anonymous(saved.person) ? decoded(await local.read("kernel/head.json")) : null;
  const prior = saved?.person ?? head?.owner ?? head?.personal?.owner ?? head?.more?.soloPerson;
  const claim = prior && anonymous(prior) && !anonymous(person) && (await local.read("person") ?? prior) === prior;
  if (prior ? prior !== person && !claim : raw !== undefined) return { prefix, other: true };
  const root = prior || head || hasDevice || solo || !assigned || anonymous(person) || (await local.list("kernel")).length;
  const author = claim ? prior : head?.author;
  const mine = { prefix: root ? "" : prefix, person, ...(author && { author, groups: head?.personal?.groups ?? [] }) };
  await writeWhole(local, key, JSON.stringify(mine));
  return mine;
}

export function within(disk: Disk, prefix: string): Disk {
  return {
    async list(path) { return (await disk.list(prefix + path)).map(name => name.slice(prefix.length)); },
    read: path => disk.read(prefix + path),
    ...(disk.readMany && { async readMany(paths: readonly string[]) {
      const values = await disk.readMany!(paths.map(path => prefix + path));
      return new Map(paths.map(path => [path, values.get(prefix + path)]));
    } }),
    ...(disk.writeMany && { writeMany: (put, remove) => disk.writeMany!(
      new Map([...put].map(([path, text]) => [prefix + path, text])), remove.map(path => prefix + path),
    ) }), write: (path, text) => disk.write(prefix + path, text),
    writeWhole: (path, text) => writeWhole(disk, prefix + path, text),
    ...(disk.readBytes && { readBytes: path => disk.readBytes!(prefix + path) }),
    ...(disk.writeBytes && { writeBytes: (path, bytes, at) => disk.writeBytes!(prefix + path, bytes, at) }),
    ...(disk.stat && { stat: path => disk.stat!(prefix + path) }),
    remove: path => disk.remove(prefix + path), flush: path => disk.flush(prefix + path),
    rename: (a, b) => disk.rename(prefix + a, prefix + b),
    watch: (look, signal) => disk.watch(path => { if (!path || path.startsWith(prefix)) look(path?.slice(prefix.length)); }, signal),
  };
}

export interface Host {
  readonly profile?: Profile;
  readonly person?: { readonly id: string; readonly name: string };
  readonly device?: { readonly id: string; readonly key?: string | null; renew?(why: "copied"): Promise<void> };
  readonly disk: Disk;
  readonly local: Disk;
  readonly clock: Clock;
  random(length: number): string;
  hash(text: string): Promise<string>;
  readonly keys?: Keys;
  readonly carrier?: Carrier;
  readonly privacy?: {
    readonly git?: (() => Promise<"excluded" | "tracked" | "history" | "missing">) | undefined;
    readonly ensureGit?: (() => Promise<"excluded" | "tracked" | "history" | "missing">) | undefined;
    readonly privateHistory?: (() => Promise<"excluded" | "tracked" | "history" | "missing" | "none" | "unknown">) | undefined;
    readonly gitBackup?: boolean | (() => boolean) | undefined;
    readonly includeInBackup?: boolean;
    readonly sharedSync?: boolean;
    readonly tell?: (message: Words) => void;
  };
}

class WholeWrites {
  readonly #beforePublish = new WeakSet<object>();
  #nextPart = 0;

  readonly markUnpublished = <T>(error: T): T => {
    if (error && typeof error === "object") this.#beforePublish.add(error);
    return error;
  };

  readonly wasUnpublished = (error: unknown): boolean => {
    const seen = new Set<object>();
    for (let current = error; current && typeof current === "object" && !seen.has(current); current = (current as { cause?: unknown }).cause) {
      if (this.#beforePublish.has(current)) return true;
      seen.add(current);
    }
    return false;
  };

  readonly writeWhole = async (disk: Disk, path: string, text: string): Promise<void> => {
    if (disk.writeWhole) return disk.writeWhole(path, text);
    const cut = path.lastIndexOf("/") + 1, folder = path.slice(0, Math.max(0, cut - 1)), part = `${path.slice(0, cut)}.${path.slice(cut)}.${++this.#nextPart}.part`;
    try {
      await disk.write(part, text);
      await disk.flush(part);
    } catch (error) { throw this.markUnpublished(error); }
    await disk.rename(part, path);
    try { await disk.flush(folder); }
    catch { await disk.flush(folder); }
  };
}

export const { markUnpublished, wasUnpublished, writeWhole } = new WholeWrites();
