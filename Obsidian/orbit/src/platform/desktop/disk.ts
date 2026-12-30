import { link, lstat, mkdir, open, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { rootMigration, sameBytes } from "../host/migrate-root.ts";
import { listing, partial, parts, type Storage } from "../host/disk.ts";
import { confirmed, type Confirm } from "../host/location.ts";
import type { Retry } from "./busy.ts";
import { removeFile, replaceFile } from "./replace-file.ts";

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

export function computer(root: string, skipped?: (path: string) => void, retry: Retry = {}): Storage & { number(): Promise<string>; devices(): Promise<string[]> } & ReturnType<typeof rootMigration> {
  let keeps: Storage["keeps"] = process.platform === "win32" ? "app" : "power";
  async function flush(dir: string) {
    if (keeps === "app") return;
    try { await syncFolder(dir); }
    catch (error) {
      if (unsupported.has((error as NodeJS.ErrnoException)?.code ?? "")) keeps = "app";
      else await syncFolder(dir);
    }
  }

  async function physical(names: string[], create = false, confirm?: Confirm): Promise<string> {
    let file = root;
    for (const [index, name] of names.entries()) {
      const parent = file;
      file = join(parent, name);
      const stat = await inspect(file);
      if (index === names.length - 1) break;
      if (!stat && create) {
        await confirmed(confirm, async () => {
          try { await mkdir(file); }
          catch (error) { if (!(await inspect(file))?.isDirectory()) throw error; }
        });
        await flush(parent);
      }
    }
    return file;
  }

  async function names(dir: string) {
    try { return await readdir(await physical(dir.split("/"))); }
    catch (error) { if (absent(error)) return []; throw error; }
  }

  async function create(path: string, data: Uint8Array, confirm: Confirm) {
    const file = await physical(parts(path), true, confirm), dir = dirname(file), tmp = join(dir, partial());
    const handle = await confirmed(confirm, () => open(tmp, "wx"));
    try {
      try {
        await confirmed(confirm, () => handle.writeFile(data));
        await handle.sync();
      } finally { await handle.close(); }
      if (!sameBytes(await readFile(tmp), data)) throw new Error("Orbit could not verify the staged file");
      try { await confirmed(confirm, () => link(tmp, file)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return false; throw error; }
    } finally { await rm(tmp, { force: true }); }
    await flush(dir);
    return true;
  }

  function checks(confirm?: Confirm) {
    return {
      ...retry, ...(confirm && { confirm }), flush,
      async check(name: string, create = false) { await physical(relative(root, name).split(sep), create, confirm); },
    };
  }

  return {
    get keeps() { return keeps; },
    async number() {
      const { dev, ino, birthtimeNs } = await stat(root, { bigint: true });
      if (!dev || !ino) return "";
      return birthtimeNs > 0n ? dev + ":" + ino + ":" + birthtimeNs : dev + ":" + ino;
    },
    ...rootMigration({
      names,
      async type(path) {
        try {
          const info = await lstat(join(root, path));
          return info.isDirectory() ? "folder" : info.isFile() ? "file" : "other";
        } catch (error) { if (absent(error)) return undefined; throw error; }
      },
      read: async path => readFile(await physical(path.split("/"))),
      create,
    }),
    async devices() {
      try { return (await readdir(await physical(parts("log")), { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name); }
      catch (error) { if (absent(error)) return []; throw error; }
    },
    list: listing({
      names,
      async stat(path) {
        const stat = await inspect(await physical(path.split("/")));
        if (stat) return { type: stat.isDirectory() ? "folder" : stat.isFile() ? "file" : "other", size: stat.size, mtime: stat.mtimeMs };
      },
      remove: path => removeFile(join(root, path), checks()),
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
      await replaceFile(join(root, ...parts(path)), new TextEncoder().encode(text), undefined, checks(confirm));
    },
    async writeBytes(path, bytes, confirm) {
      await replaceFile(join(root, ...parts(path)), bytes, undefined, checks(confirm));
    },
    async remove(path, confirm) {
      await removeFile(join(root, ...parts(path)), checks(confirm));
    },
  };
}
