import type { DataAdapter } from "obsidian";
import type { Clock } from "../../kernel/index.ts";

export interface Seen { readonly path: string; readonly bytes: number; readonly changed: number }

interface Scan {
  retry?(): void;
  confirm?(): void;
}

export interface Storage {
  readonly keeps: "power" | "app";
  list(folder: string, cleanBefore?: number, also?: string, scan?: Scan): Promise<readonly Seen[]>;
  read(path: string): Promise<string | undefined>;
  write(path: string, text: string, confirm?: () => void): Promise<void>;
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
    async list(folder, before, also) {
      let incomplete = false;
      try {
        const seen = await files.list(folder, before, also, { retry: () => { incomplete = true; } });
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
  return ["Orbit", ...names];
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
    const roots = [folder ? parts(folder).join("/") : "Orbit"];
    if (also) roots.push(parts(also).join("/"));
    const seen: Seen[] = [], dirs = (walk.recover ? survey : before !== undefined) ? ["Orbit"] : [...roots];
    survey = false;
    while (dirs.length) {
      const dir = dirs.pop()!;
      let names;
      try { names = await walk.names(dir); }
      catch (error) {
        if (!skipped || roots.includes(dir) || dir === "Orbit") throw error;
        survey = true;
        scan?.retry?.();
        skipped(dir.slice(6));
        continue;
      }
      for (const name of names) {
        let path = dir + "/" + name;
        if (!valid(name)) { skipped?.(path.slice(6)); continue; }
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
            const to = dir + "/" + old;
            file = await walk.recover(path, to, before, scan?.confirm);
            path = to;
          } else file = await walk.stat(path);
          if (file?.type === "folder") dirs.push(path);
          if (file?.type === "file" && roots.some(root => path.startsWith(root + "/"))) seen.push({ path: path.slice(6), bytes: file.size, changed: file.mtime });
        } catch (error) {
          survey = true;
          scan?.retry?.();
          if (!skipped) throw error;
          skipped(path.slice(6));
        }
      }
    }
    return seen;
  };
}

type Adapter = Pick<DataAdapter, "stat" | "list" | "read" | "write" | "rename" | "mkdir" | "remove">;

export function phone(adapter: Adapter, skipped?: (path: string) => void): Storage & { devices(): Promise<string[]> } {
  const full = (path: string) => parts(path).join("/");
  const run = byTarget(), displaced = new Map<string, string>();

  async function read(file: string) {
    try { return await adapter.read(file); }
    catch (error) {
      const missing = (error as { code?: string })?.code === "ENOENT"
        || /\b(?:ENOENT|no such file|file (?:does not exist|not found))\b/i.test(String(error));
      if (missing && !await adapter.stat(file)) return undefined;
      throw error;
    }
  }

  async function retire(old: string, target: string, confirm?: () => void, expected?: string) {
    const content = await adapter.read(target);
    const current = await adapter.stat(target);
    if (current?.type !== "file" || typeof content !== "string" || (!content && current.size) || (expected !== undefined && expected !== content)) {
      throw new Error("Unverified replacement");
    }
    confirm?.();
    await adapter.remove(old);
  }

  async function publish(path: string, text: string, confirm?: () => void) {
    const names = parts(path), target = names.join("/"), name = names.pop()!;
    let dir = "";
    for (const part of names) {
      dir = dir ? dir + "/" + part : part;
      if (!await adapter.stat(dir)) {
        confirm?.();
        try { await adapter.mkdir(dir); }
        catch (error) { if ((await adapter.stat(dir))?.type !== "folder") throw error; }
      }
    }
    const tmp = dir + "/" + partial(), old = tmp.slice(0, -4) + "old." + name;
    const previous = await read(target);
    let publishing = false;
    try {
      confirm?.();
      await adapter.write(tmp, text);
      if (previous !== undefined) {
        if (await adapter.read(target) !== previous) throw new Error("Record changed during save");
        confirm?.();
        await adapter.rename(target, old);
        if (await adapter.read(old) !== previous) throw new Error("Record changed during save");
      }
      if (await adapter.stat(target)) throw new Error("Record appeared during save");
      confirm?.();
      publishing = true;
      await adapter.rename(tmp, target);
    } catch (error) {
      const staged = await adapter.stat(tmp);
      if (!publishing || staged || await read(target) !== text) {
        try {
          if (previous !== undefined && !await adapter.stat(target) && await adapter.stat(old)) await adapter.rename(old, target);
        } finally {
          if (staged) await adapter.remove(tmp);
        }
        throw error;
      }
    }
    if (previous !== undefined) {
      try { await retire(old, target, confirm, text); }
      catch { skipped?.(old.slice(6)); }
    }
  }

  return {
    keeps: "app",
    async devices() {
      if (!await adapter.stat("Orbit/log")) return [];
      return (await adapter.list("Orbit/log")).folders.map(path => path.slice("Orbit/log/".length));
    },
    list: listing({
      async names(dir) {
        if (!await adapter.stat(dir)) return [];
        const { files, folders } = await adapter.list(dir);
        return [...files, ...folders].filter(path => path.startsWith(dir + "/")).map(path => path.slice(dir.length + 1));
      },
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
        if (before !== undefined && old.mtime < before && replacement.type === "file") await retire(from, to, confirm);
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
    async write(path, text, confirm) { return run(full(path), () => publish(path, text, confirm)); },
    async remove(path, confirm) {
      const file = full(path);
      return run(file, async () => { confirm?.(); await adapter.remove(file); });
    },
  };
}
