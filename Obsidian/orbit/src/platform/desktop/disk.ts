import { lstat, mkdir, open, readdir, readFile, rename, rm, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { abandoned, partial, parts, type Seen, type Storage } from "../host/disk.ts";

function absent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

async function inspect(file: string) {
  try {
    const stat = await lstat(file);
    if (stat.isSymbolicLink()) throw new Error("Orbit cannot use a symbolic link");
    return stat;
  } catch (error) {
    if (!absent(error)) throw error;
    return undefined;
  }
}

async function flush(dir: string) {
  const handle = await open(dir, "r");
  try { await handle.sync(); }
  finally { await handle.close(); }
}

export async function exists(folder: string): Promise<boolean> {
  try { await lstat(folder); return true; }
  catch (error) { if (absent(error)) return false; throw error; }
}

export function computer(root: string): Storage {
  async function physical(names: string[], create = false): Promise<string> {
    let file = root;
    for (const [index, name] of names.entries()) {
      const parent = file;
      file = join(parent, name);
      const stat = await inspect(file);
      if (index === names.length - 1) break;
      if (!stat && create) {
        try { await mkdir(file); }
        catch (error) { if (!(await inspect(file))?.isDirectory()) throw error; }
        await flush(parent);
      }
    }
    return file;
  }

  return {
    keeps: "power",
    async list(folder, cleanFor) {
      const seen: Seen[] = [], dirs = [folder];
      while (dirs.length) {
        const dir = dirs.pop()!;
        const base = await physical(dir ? parts(dir) : ["Orbit"]);
        let entries;
        try { entries = await readdir(base, { withFileTypes: true }); }
        catch (error) { if (absent(error)) continue; throw error; }
        for (const entry of entries) {
          const path = dir ? dir + "/" + entry.name : entry.name;
          if (entry.name.startsWith(".")) {
            if (entry.isFile() && abandoned(path, cleanFor)) await unlink(join(base, entry.name));
            continue;
          }
          if (entry.isDirectory()) dirs.push(path);
          if (entry.isFile()) {
            const stat = await inspect(join(base, entry.name));
            if (stat) seen.push({ path, bytes: stat.size, changed: stat.mtimeMs });
          }
        }
      }
      return seen;
    },
    async read(path) { return readFile(await physical(parts(path)), "utf8"); },
    async write(path, text) {
      const file = await physical(parts(path), true), dir = dirname(file), tmp = join(dir, partial());
      const handle = await open(tmp, "wx");
      try {
        try {
          await handle.writeFile(text);
          await handle.sync();
        } finally { await handle.close(); }
        await rename(tmp, file);
      } catch (error) {
        await rm(tmp, { force: true });
        throw error;
      }
      await flush(dir);
    },
    async remove(path) {
      const file = await physical(parts(path));
      await unlink(file);
      await flush(dirname(file));
    },
  };
}
