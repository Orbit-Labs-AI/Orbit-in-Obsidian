import type { DataAdapter } from "obsidian";

export interface Seen { readonly path: string; readonly bytes: number; readonly changed: number }

export interface Storage {
  readonly keeps: "power" | "app";
  list(folder: string, cleanFor?: string): Promise<readonly Seen[]>;
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export interface Disk extends Storage {
  watch(changed: (path?: string) => void, signal: AbortSignal): void;
}

export function parts(path: string): string[] {
  const names = path.split("/");
  if (names.some(name => !name || name === "." || name === ".." || /[\\:\0]|[. ]$/.test(name))) {
    throw new Error("Invalid Orbit path");
  }
  return ["Orbit", ...names];
}

export function partial(): string {
  return ".orbit-" + crypto.randomUUID() + ".part";
}

export function abandoned(path: string, owner?: string): boolean {
  return !!owner && path.startsWith("log/" + owner + "/") && /^log\/[^/]+\/\.orbit-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.part$/.test(path);
}

export function phone(adapter: Pick<DataAdapter, "stat" | "list" | "read" | "write" | "rename" | "mkdir" | "remove">): Storage {
  const full = (path: string) => parts(path).join("/");
  return {
    keeps: "app",
    async list(folder, cleanFor) {
      const root = folder ? full(folder) : "Orbit";
      const seen: Seen[] = [], dirs = [root];
      while (dirs.length) {
        const dir = dirs.pop()!;
        if (!await adapter.stat(dir)) continue;
        const { files, folders } = await adapter.list(dir);
        for (const path of [...files, ...folders]) {
          if (!path.startsWith(dir + "/")) continue;
          const relative = path.slice("Orbit/".length);
          if (path.slice(dir.length + 1).startsWith(".")) {
            if (abandoned(relative, cleanFor)) await adapter.remove(full(relative));
            continue;
          }
          const file = await adapter.stat(full(relative));
          if (file?.type === "file") seen.push({ path: relative, bytes: file.size, changed: file.mtime });
          if (file?.type === "folder") dirs.push(path);
        }
      }
      return seen;
    },
    async read(path) {
      const file = full(path);
      try { return await adapter.read(file); }
      catch (error) {
        if (!await adapter.stat(file)) throw new Error("ENOENT " + path, { cause: error });
        throw error;
      }
    },
    async write(path, text) {
      const names = parts(path), target = names.join("/");
      names.pop();
      let dir = "";
      for (const name of names) {
        dir = dir ? dir + "/" + name : name;
        if (!await adapter.stat(dir)) {
          try { await adapter.mkdir(dir); }
          catch (error) { if ((await adapter.stat(dir))?.type !== "folder") throw error; }
        }
      }
      const tmp = dir + "/" + partial();
      try {
        await adapter.write(tmp, text);
        await adapter.rename(tmp, target);
      } catch (error) {
        if (await adapter.stat(tmp)) await adapter.remove(tmp);
        throw error;
      }
    },
    async remove(path) { await adapter.remove(full(path)); },
  };
}
