import { rootMigration, sameBytes } from "./migrate-root.ts";
import { logFolder, logRoot, orbitFolder, orbitRoot } from "../../shared/orbit-root.ts";
import type { DataAdapter } from "obsidian";
import { markUnpublished, type Clock } from "../../kernel/index.ts";
import { hash } from "./device.ts";

export interface Seen { readonly path: string; readonly bytes: number; readonly changed: number }

interface Scan {
  retry?(path?: string): void;
  confirm?(): void;
}

export interface WriteCheck {
  (): void;
  pending?(): Promise<void> | undefined;
}

export async function publishChecked(check: WriteCheck | undefined, verify: (() => Promise<void>) | undefined, publish: () => Promise<void>) {
  for (;;) {
    if (verify) await verify();
    const pending = check?.pending?.();
    if (!pending) break;
    await pending;
  }
  check?.();
  await publish();
}

export interface Storage {
  readonly keeps: "power" | "app";
  confirm?: WriteCheck;
  list(folder: string, cleanBefore?: number, also?: string, scan?: Scan): Promise<readonly Seen[]>;
  read(path: string): Promise<string | undefined>;
  write(path: string, text: string, confirm?: WriteCheck): Promise<void>;
  readBytes?(path: string): Promise<Uint8Array | undefined>;
  writeBytes?(path: string, bytes: Uint8Array, confirm?: WriteCheck): Promise<void>;
  stat?(path: string): Promise<{ readonly bytes: number; readonly changed: number } | undefined>;
  remove(path: string, confirm?: () => void): Promise<void>;
}

export interface Disk extends Storage {
  watch(changed: (path?: string) => void, signal: AbortSignal): void;
}

const delays = [2_000, 10_000, 60_000];

export function watched(files: Storage, time: Clock, listen: Disk["watch"]): Disk {
  const pending = new Map<string | undefined, { attempt: number; timer?: AbortController }>();
  let notify: Parameters<Disk["watch"]>[0] | undefined;

  function clear(path?: string) {
    pending.get(path)?.timer?.abort();
    pending.delete(path);
  }

  function reset() {
    for (const key of pending.keys()) clear(key);
  }

  function failed(path?: string) {
    let entry = pending.get(path);
    if (!entry) pending.set(path, entry = { attempt: 0 });
    const delay = delays[entry.attempt];
    if (!notify || entry.timer || delay === undefined) return;
    const timer = entry.timer = new AbortController();
    entry.attempt++;
    void time.wait(delay, timer.signal).then(() => {
      if (timer.signal.aborted) return;
      delete entry.timer;
      notify?.(path);
    });
  }

  return {
    ...files,
    get keeps() { return files.keeps; },
    async read(path) {
      try {
        const content = await files.read(path);
        clear(path);
        return content;
      } catch (error) {
        failed(path);
        throw error;
      }
    },
    async list(folder, before, also, scan) {
      let incomplete = false;
      try {
        const seen = await files.list(folder, before, also, {
          ...scan,
          retry(path) { incomplete = true; scan?.retry?.(path); },
        });
        if (!incomplete) clear();
        return seen;
      } catch (error) {
        incomplete = true;
        throw error;
      } finally {
        if (incomplete) failed();
      }
    },
    watch(changed, signal) {
      if (signal.aborted) return;
      notify = changed;
      for (const key of pending.keys()) failed(key);
      listen(path => {
        if (path === undefined || pending.has(undefined)) { reset(); changed(); }
        else { clear(path); changed(path); }
      }, signal);
      time.woke(() => { reset(); changed(); }, signal);
      signal.addEventListener("abort", () => { notify = undefined; reset(); }, { once: true });
    },
  };
}

const valid = (name: string) => name && !/[\\/:\0]|[. ]$/.test(name);
const stage = /^\.orbit-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.(?:part|old\.(.+))$/;

export function parts(path: string): string[] {
  const names = path.split("/");
  if (!names.every(valid)) throw new Error("Invalid Orbit path");
  return [orbitRoot, ...names];
}

export function partial(): string {
  return ".orbit-" + crypto.randomUUID() + ".part";
}

export function byTarget() {
  const writing = new Map<string, Promise<void>>();
  return async <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const before = writing.get(key), done = Promise.withResolvers<void>();
    writing.set(key, done.promise);
    try {
      await before;
      return await work();
    } finally {
      if (writing.get(key) === done.promise) writing.delete(key);
      done.resolve();
    }
  };
}

interface Entry { type: string; size: number; mtime: number }

interface Walk {
  names(dir: string): Promise<string[]>;
  stat(path: string): Promise<Entry | null | undefined>;
  remove(path: string): Promise<void>;
  recover?(from: string, to: string, before?: number, confirm?: () => void): Promise<Entry | null | undefined>;
}

export function listing(walk: Walk, skipped?: (path: string) => void): Storage["list"] {
  let survey = true;
  return async (folder, before, also, scan) => {
    const roots = [folder ? parts(folder).join("/") : orbitRoot];
    if (also) roots.push(parts(also).join("/"));
    const seen: Seen[] = [], dirs = (walk.recover ? survey : before !== undefined) ? [orbitRoot] : [...roots];
    survey = false;
    while (dirs.length) {
      const dir = dirs.pop()!;
      let names;
      try { names = await walk.names(dir); }
      catch (error) {
        if (!skipped || roots.includes(dir) || dir === orbitRoot) throw error;
        survey = true;
        scan?.retry?.(dir.slice(orbitFolder.length));
        skipped(dir.slice(orbitFolder.length));
        continue;
      }
      for (const name of names) {
        let path = dir + "/" + name;
        if (!valid(name)) { skipped?.(path.slice(orbitFolder.length)); continue; }
        let target = path;
        try {
          let file;
          if (name.startsWith(".")) {
            const match = stage.exec(name);
            if (!match) continue;
            const old = match[1];
            if (!old) {
              if (before !== undefined) {
                const part = await walk.stat(path);
                if (part?.type === "file" && part.mtime < before) { scan?.confirm?.(); await walk.remove(path); }
              }
              continue;
            }
            if (!walk.recover || !valid(old) || old.startsWith(".")) continue;
            target = dir + "/" + old;
            file = await walk.recover(path, target, before, scan?.confirm);
            path = target;
          } else file = await walk.stat(path);
          if (file?.type === "folder") dirs.push(path);
          if (file?.type === "file" && roots.some(root => path.startsWith(root + "/"))) seen.push({ path: path.slice(orbitFolder.length), bytes: file.size, changed: file.mtime });
        } catch (error) {
          survey = true;
          scan?.retry?.(target.slice(orbitFolder.length));
          if (!skipped) throw error;
          skipped(path.slice(orbitFolder.length));
        }
      }
    }
    return seen;
  };
}

type Adapter = Pick<DataAdapter, "stat" | "list" | "read" | "write" | "rename" | "mkdir" | "remove"> & Partial<Pick<DataAdapter, "readBinary" | "writeBinary">>;

export function phone(adapter: Adapter, skipped?: (path: string) => void): Storage & { devices(): Promise<string[]> } & ReturnType<typeof rootMigration> {
  const full = (path: string) => parts(path).join("/");
  const run = byTarget(), displaced = new Map<string, string>();

  async function ensureParent(names: string[], confirm?: WriteCheck) {
    let dir = "";
    for (const part of names) {
      dir = dir ? dir + "/" + part : part;
      if (!await adapter.stat(dir)) {
        await publishChecked(confirm, undefined, async () => {
          try { await adapter.mkdir(dir); }
          catch (error) { if ((await adapter.stat(dir))?.type !== "folder") throw error; }
        });
      }
    }
    return dir;
  }
  async function names(dir: string) {
    if ((await adapter.stat(dir))?.type !== "folder") return [];
    const { files, folders } = await adapter.list(dir);
    return [...files, ...folders].filter(path => path.startsWith(dir + "/")).map(path => path.slice(dir.length + 1));
  }
  async function readMigration(path: string) {
    if (adapter.readBinary) return new Uint8Array(await adapter.readBinary(path));
    if (path.endsWith(".bin")) throw new Error("Binary reads unavailable");
    return new TextEncoder().encode(await adapter.read(path));
  }

  async function read(file: string) {
    try { return await adapter.read(file); }
    catch (error) {
      const missing = (error as { code?: string })?.code === "ENOENT"
        || /\b(?:ENOENT|no such file|file (?:does not exist|not found))\b/i.test(String(error));
      if (missing && !await adapter.stat(file)) return undefined;
      throw error;
    }
  }

  async function retire(old: string, target: string, confirm?: () => void, expected?: string, oldSize = 0) {
    const content = await adapter.read(target);
    const current = await adapter.stat(target);
    const bytes = typeof content === "string" ? new TextEncoder().encode(content).byteLength : -1;
    const invalid = current?.type !== "file" || typeof content !== "string"
      || (expected !== undefined
        ? expected !== content || (!content && current.size > 0) || (content.length > 0 && current.size === 0)
        : (oldSize > 0 && (!content || current.size === 0)) || bytes !== current.size);
    if (invalid) throw new Error("Unverified replacement");
    if (expected === undefined) {
      const sum = /\.([a-f0-9]{20})\.jsonl$/.exec(target)?.[1];
      if (sum && (await hash(content.replaceAll("\r\n", "\n"))).slice(0, 20) !== sum) {
        throw new Error("Unverified replacement");
      }
    }
    confirm?.();
    await adapter.remove(old);
  }

  async function publish(path: string, value: string | Uint8Array, confirm?: WriteCheck) {
    const binary = typeof value !== "string";
    let target = "", tmp = "", old = "", previous: string | undefined, replacing = false, publishing = false;
    try {
      const names = parts(path);
      target = names.join("/");
      const name = names.pop()!;
      const dir = await ensureParent(names, confirm);
      tmp = dir + "/" + partial();
      old = tmp.slice(0, -4) + "old." + name;
      if (!binary) previous = await read(target);
      replacing = binary ? (await adapter.stat(target))?.type === "file" : previous !== undefined;
      await publishChecked(confirm, undefined, () => binary ? adapter.writeBinary!(tmp, value.slice().buffer) : adapter.write(tmp, value));
      if (replacing) {
        await publishChecked(confirm, async () => {
          if (!binary && await adapter.read(target) !== previous) throw new Error("Record changed during save");
        }, () => adapter.rename(target, old));
      }
      await publishChecked(confirm, async () => {
        if (replacing && !binary && await adapter.read(old) !== previous) throw new Error("Record changed during save");
        if (await adapter.stat(target)) throw new Error("Record appeared during save");
      }, () => {
        publishing = true;
        return adapter.rename(tmp, target);
      });
      if (binary) {
        const saved = new Uint8Array(await adapter.readBinary!(target));
        if (saved.length !== value.length || !saved.every((byte, i) => byte === value[i])) throw new Error("Unverified replacement");
      }
    } catch (error) {
      if (binary) {
        const staged = tmp && await adapter.stat(tmp);
        try {
          if (publishing && !staged && await adapter.stat(target)) await adapter.remove(target);
          if (replacing && !await adapter.stat(target) && await adapter.stat(old)) await adapter.rename(old, target);
        } finally {
          if (staged) await adapter.remove(tmp);
        }
        throw error;
      }
      let staged = null;
      if (tmp) try { staged = await adapter.stat(tmp); } catch {}
      let published = false, verifiedAbsent = false;
      if (publishing && !staged) {
        try {
          const current = await read(target);
          if (current === value) published = true;
          else verifiedAbsent = true;
        } catch {}
      }
      if (!published) {
        try {
          if (previous !== undefined && old && !await adapter.stat(target) && await adapter.stat(old)) await adapter.rename(old, target);
        } catch {} finally {
          if (staged) try { await adapter.remove(tmp); } catch {}
        }
        if (!publishing || staged || verifiedAbsent) markUnpublished(error);
        throw error;
      }
    }
    if (binary) {
      if (replacing) await adapter.remove(old);
    } else if (previous !== undefined) {
      try { await retire(old, target, confirm, value); }
      catch { skipped?.(old.slice(orbitFolder.length)); }
    }
  }

  return {
    keeps: "app",
    ...rootMigration({
      names, read: readMigration, type: async path => (await adapter.stat(path))?.type,
      async create(path, bytes, confirm) {
        const target = full(path), dir = await ensureParent(parts(path).slice(0, -1), confirm);
        const tmp = dir + "/" + partial();
        try {
          confirm();
          if (adapter.writeBinary) await adapter.writeBinary(tmp, bytes.slice().buffer);
          else await adapter.write(tmp, new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
          if (!sameBytes(await readMigration(tmp), bytes)) throw new Error("Orbit could not verify the staged file");
          if (await adapter.stat(target)) return false;
          confirm();
          try { await adapter.rename(tmp, target); }
          catch (error) {
            if (await adapter.stat(tmp) && await adapter.stat(target)) return false;
            throw error;
          }
          return true;
        } finally {
          if (await adapter.stat(tmp)) await adapter.remove(tmp);
        }
      },
    }),
    async devices() {
      if ((await adapter.stat(logRoot))?.type !== "folder") return [];
      return (await adapter.list(logRoot)).folders.map(path => path.slice(logFolder.length));
    },
    list: listing({
      names,
      stat: path => adapter.stat(path),
      remove: path => adapter.remove(path),
      recover: (from, to, before, confirm) => run(to, async () => {
        const old = await adapter.stat(from);
        if (old?.type !== "file") return;
        const replacement = await adapter.stat(to);
        if (!replacement) {
          if (before === undefined) displaced.set(to, from);
          else { confirm?.(); await adapter.rename(from, to); }
          return old;
        }
        if (before !== undefined && old.mtime < before && replacement.type === "file") await retire(from, to, confirm, undefined, old.size);
      }),
    }, skipped),
    async read(path) {
      const file = full(path);
      return run(file, async () => {
        const content = await read(file), old = displaced.get(file);
        if (content === undefined && old) return read(old);
        displaced.delete(file);
        return content;
      });
    },
    ...(adapter.readBinary && {
      async readBytes(path) {
        const file = full(path);
        try { return new Uint8Array(await adapter.readBinary!(file)); }
        catch (error) { if (!await adapter.stat(file)) return undefined; throw error; }
      },
    }),
    ...(adapter.readBinary && adapter.writeBinary && {
      writeBytes: (path, bytes, confirm) => run(full(path), () => publish(path, bytes, confirm)),
    }),
    async stat(path) {
      const info = await adapter.stat(full(path));
      return info?.type === "file" ? { bytes: info.size, changed: info.mtime } : undefined;
    },
    async write(path, text, confirm) { return run(full(path), () => publish(path, text, confirm)); },
    async remove(path, confirm) {
      const file = full(path);
      return run(file, async () => { confirm?.(); await adapter.remove(file); });
    },
  };
}
