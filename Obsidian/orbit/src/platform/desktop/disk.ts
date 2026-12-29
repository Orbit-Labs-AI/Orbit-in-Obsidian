import { lstat, mkdir, open, readdir, readFile, rename, rm, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { listing, partial, parts, type Storage } from "../host/disk.ts";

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

const unsupported = new Set(["EPERM", "EINVAL", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EISDIR", "EACCES"]);

async function syncFolder(dir: string) {
  const handle = await open(dir, "r");
  try { await handle.sync(); }
  finally { await handle.close(); }
}

export async function writeBeside(file: string, text: string, confirm?: () => void | Promise<void>) {
  const tmp = join(dirname(file), partial());
  const handle = await open(tmp, "wx");
  try {
    try {
      const ready = confirm?.();
      if (ready) await ready;
      await handle.writeFile(text);
      await handle.sync();
    } finally { await handle.close(); }
    const ready = confirm?.();
    if (ready) await ready;
    await rename(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

export function computer(root: string, skipped?: (path: string) => void): Storage & { number(): Promise<string>; devices(): Promise<string[]> } {
  let keeps: Storage["keeps"] = process.platform === "win32" ? "app" : "power";
  async function flush(dir: string) {
    if (keeps === "app") return;
    try { await syncFolder(dir); }
    catch (error) {
      if (unsupported.has((error as NodeJS.ErrnoException)?.code ?? "")) keeps = "app";
      else await syncFolder(dir);
    }
  }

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
    get keeps() { return keeps; },
    async number() {
      const { dev, ino, birthtimeNs } = await stat(root, { bigint: true });
      if (!dev || !ino) return "";
      return birthtimeNs > 0n ? dev + ":" + ino + ":" + birthtimeNs : dev + ":" + ino;
    },
    async devices() {
      try { return (await readdir(await physical(parts("log")), { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name); }
      catch (error) { if (absent(error)) return []; throw error; }
    },
    list: listing({
      async names(dir) {
        try { return await readdir(await physical(dir.split("/"))); }
        catch (error) { if (absent(error)) return []; throw error; }
      },
      async stat(path) {
        const stat = await inspect(join(root, path));
        if (stat) return { type: stat.isDirectory() ? "folder" : stat.isFile() ? "file" : "other", size: stat.size, mtime: stat.mtimeMs };
      },
      remove: path => unlink(join(root, path)),
    }, skipped),
    async read(path) {
      try { return await readFile(await physical(parts(path)), "utf8"); }
      catch (error) { if (absent(error)) return undefined; throw error; }
    },
    async readBytes(path) {
      try {
        const raw = await readFile(await physical(parts(path)));
        return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
      } catch (error) { if (absent(error)) return undefined; throw error; }
    },
    async stat(path) {
      const info = await inspect(await physical(parts(path)));
      return info?.isFile() ? { bytes: info.size, changed: info.mtimeMs } : undefined;
    },
    async write(path, text, confirm) {
      const file = await physical(parts(path), true);
      await writeBeside(file, text, confirm);
      await flush(dirname(file));
    },
    async writeBytes(path, bytes, confirm) {
      const file = await physical(parts(path), true), dir = dirname(file), tmp = join(dir, partial());
      const handle = await open(tmp, "wx");
      try {
        try {
          confirm?.();
          await handle.writeFile(bytes);
          await handle.sync();
        } finally { await handle.close(); }
        confirm?.();
        await rename(tmp, file);
      } catch (error) {
        await rm(tmp, { force: true }).catch(() => {});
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
