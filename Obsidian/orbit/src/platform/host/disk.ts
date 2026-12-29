import { rootMigration, sameBytes } from "./migrate-root.ts";
import { logFolder, logRoot, orbitFolder, orbitRoot } from "../../shared/orbit-root.ts";
import type { DataAdapter } from "obsidian";

export interface Seen { readonly path: string; readonly bytes: number; readonly changed: number }

export interface Storage {
  readonly keeps: "power" | "app";
  list(folder: string, cleanBefore?: number, also?: string): Promise<readonly Seen[]>;
  read(path: string): Promise<string | undefined>;
  write(path: string, text: string, confirm?: () => void): Promise<void>;
  readBytes?(path: string): Promise<Uint8Array | undefined>;
  writeBytes?(path: string, bytes: Uint8Array, confirm?: () => void): Promise<void>;
  stat?(path: string): Promise<{ readonly bytes: number; readonly changed: number } | undefined>;
  remove(path: string): Promise<void>;
}

export interface Disk extends Storage {
  watch(changed: (path?: string) => void, signal: AbortSignal): void;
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

interface Walk {
  names(dir: string): Promise<string[]>;
  stat(path: string): Promise<{ type: string; size: number; mtime: number } | null | undefined>;
  remove(path: string): Promise<void>;
  restore?(from: string, to: string): Promise<void>;
}

export function listing(walk: Walk, skipped?: (path: string) => void): Storage["list"] {
  return async (folder, before, also) => {
    const roots = [folder ? parts(folder).join("/") : orbitRoot];
    if (also) roots.push(parts(also).join("/"));
    const seen: Seen[] = [], dirs = before === undefined ? [...roots] : [orbitRoot];
    while (dirs.length) {
      const dir = dirs.pop()!;
      let names;
      try { names = await walk.names(dir); }
      catch (error) {
        if (!skipped || roots.includes(dir) || dir === orbitRoot) throw error;
        skipped?.(dir.slice(orbitFolder.length));
        continue;
      }
      for (const name of names) {
        let path = dir + "/" + name;
        if (!valid(name)) { skipped?.(path.slice(orbitFolder.length)); continue; }
        try {
          if (name.startsWith(".")) {
            const match = before !== undefined && stage.exec(name);
            if (!match) continue;
            const old = match[1];
            if (old && valid(old) && walk.restore && !await walk.stat(dir + "/" + old)) {
              await walk.restore(path, dir + "/" + old);
              path = dir + "/" + old;
            } else {
              const file = await walk.stat(path);
              if (file?.type === "file" && file.mtime < before!) await walk.remove(path);
              continue;
            }
          }
          const file = await walk.stat(path);
          if (file?.type === "folder") dirs.push(path);
          if (file?.type === "file" && roots.some(root => path.startsWith(root + "/"))) seen.push({ path: path.slice(orbitFolder.length), bytes: file.size, changed: file.mtime });
        } catch (error) {
          if (!skipped) throw error;
          skipped(path.slice(orbitFolder.length));
        }
      }
    }
    return seen;
  };
}

export function phone(
  adapter: Pick<DataAdapter, "stat" | "list" | "read" | "write" | "rename" | "mkdir" | "remove">
    & Partial<Pick<DataAdapter, "readBinary" | "writeBinary">>,
  skipped?: (path: string) => void,
): Storage & { devices(): Promise<string[]> } & ReturnType<typeof rootMigration> {
  const full = (path: string) => parts(path).join("/");
  async function ensureParent(names: string[]) {
    let dir = "";
    for (const part of names) {
      dir = dir ? dir + "/" + part : part;
      if (!await adapter.stat(dir)) {
        try { await adapter.mkdir(dir); }
        catch (error) { if ((await adapter.stat(dir))?.type !== "folder") throw error; }
      }
    }
    return dir;
  }
  async function names(dir: string) {
    if ((await adapter.stat(dir))?.type !== "folder") return [];
    const { files, folders } = await adapter.list(dir);
    return [...files, ...folders].filter(path => path.startsWith(dir + "/")).map(path => path.slice(dir.length + 1));
  }
  async function read(path: string) {
    if (adapter.readBinary) return new Uint8Array(await adapter.readBinary(path));
    if (path.endsWith(".bin")) throw new Error("Binary reads unavailable");
    return new TextEncoder().encode(await adapter.read(path));
  }
  async function writeStaged(path: string, put: (tmp: string) => Promise<void>, verified: (target: string) => Promise<boolean>, confirm?: () => void) {
    const names = parts(path), target = names.join("/"), name = names.pop()!;
    const dir = await ensureParent(names);
    const tmp = dir + "/" + partial(), old = tmp.slice(0, -4) + "old." + name;
    const replace = (await adapter.stat(target))?.type === "file";
    let phase: "writing" | "installing" | "installed" = "writing";
    try {
      confirm?.();
      await put(tmp);
      if (replace) { confirm?.(); await adapter.rename(target, old); }
      confirm?.();
      phase = "installing";
      await adapter.rename(tmp, target);
      phase = "installed";
      if (!await verified(target)) throw new Error("Orbit could not verify the saved file");
    } catch (error) {
      const staged = await adapter.stat(tmp);
      try {
        const moved = phase === "installed" || phase === "installing" && !staged;
        if (moved && await adapter.stat(target)) await adapter.remove(target);
        if (replace && !await adapter.stat(target) && await adapter.stat(old)) await adapter.rename(old, target);
      } finally {
        if (staged) await adapter.remove(tmp);
      }
      throw error;
    }
    if (replace) await adapter.remove(old);
  }
  return {
    keeps: "app",
    ...rootMigration({
      names, read, type: async path => (await adapter.stat(path))?.type,
      async create(path, bytes, confirm) {
        const target = full(path), dir = await ensureParent(parts(path).slice(0, -1));
        const tmp = dir + "/" + partial();
        try {
          confirm();
          if (adapter.writeBinary) await adapter.writeBinary(tmp, bytes.slice().buffer);
          else await adapter.write(tmp, new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
          if (!sameBytes(await read(tmp), bytes)) throw new Error("Orbit could not verify the staged file");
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
      restore: (from, to) => adapter.rename(from, to),
    }, skipped),
    async read(path) {
      const file = full(path);
      try { return await adapter.read(file); }
      catch (error) { if (!await adapter.stat(file)) return undefined; throw error; }
    },
    write: (path, text, confirm) => writeStaged(path, tmp => adapter.write(tmp, text), async target => await adapter.read(target) === text, confirm),
    ...(adapter.readBinary && {
      async readBytes(path) {
        const file = full(path);
        try { return new Uint8Array(await adapter.readBinary!(file)); }
        catch (error) { if (!await adapter.stat(file)) return undefined; throw error; }
      },
    }),
    ...(adapter.readBinary && adapter.writeBinary && {
      writeBytes: (path, bytes, confirm) => writeStaged(path, tmp => adapter.writeBinary!(tmp, bytes.slice().buffer), async target => {
        const saved = new Uint8Array(await adapter.readBinary!(target));
        return sameBytes(saved, bytes);
      }, confirm),
    }),
    async stat(path) {
      const info = await adapter.stat(full(path));
      return info?.type === "file" ? { bytes: info.size, changed: info.mtime } : undefined;
    },
    async remove(path) { await adapter.remove(full(path)); },
  };
}
