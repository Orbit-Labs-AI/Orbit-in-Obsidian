import fs from "node:fs/promises";
import path from "node:path";
import { checkExportPaths } from "../../shared/export-name.ts";
import { folderKey } from "../../shared/home.ts";
import type { BundleWatch, MarkdownBundle } from "../markdown-place.ts";
import { replaceFile } from "./replace-file.ts";

async function version(file: string) {
  try {
    const stat = await fs.lstat(file, { bigint: true });
    if (!stat.isFile()) throw new Error("The destination is not a regular file");
    return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join("/");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return null;
  }
}

export async function archiveDestination(file: string) {
  if (!path.isAbsolute(file) || !file.toLowerCase().endsWith(".zip")) throw new Error("Invalid archive destination");
  const picked = await version(file);
  return {
    path: file,
    async commit(bytes: Uint8Array, signal: AbortSignal, current?: () => void) {
      const check = async () => {
        if (await version(file) !== picked) throw new Error("The archive destination changed");
        signal.throwIfAborted();
        current?.();
      };
      await check();
      await replaceFile(file, bytes, undefined, { signal, beforeCommit: check });
    },
  };
}

export async function writeMarkdownFolder(bundle: MarkdownBundle, parent: string, watch: BundleWatch) {
  const { signal } = watch;
  signal.throwIfAborted();
  if (!path.isAbsolute(parent) || bundle.name.includes("/")) throw new Error("Invalid export destination");
  checkExportPaths([{ to: bundle.name }]);
  const entries = [...bundle.texts, ...bundle.files];
  bundle.check?.();
  checkExportPaths(entries);
  const stage = await fs.mkdtemp(path.join(parent, ".orbit-"));
  try {
    for (const [i, entry] of entries.entries()) {
      signal.throwIfAborted();
      const to = path.join(stage, entry.to);
      await fs.mkdir(path.dirname(to), { recursive: true });
      if ("text" in entry) await replaceFile(to, new TextEncoder().encode(entry.text), undefined, { signal });
      else await fs.writeFile(to, await entry.read(), { flag: "wx", signal });
      watch.onProgress(i + 1, entries.length);
    }
    const taken = new Set((await fs.readdir(parent)).map(folderKey));
    for (let n = 1; ; n++) {
      const name = bundle.name + (n === 1 ? "" : " " + n);
      if (taken.has(folderKey(name))) continue;
      const to = path.join(parent, name);
      signal.throwIfAborted();
      bundle.check?.();
      try {
        await fs.rename(stage, to);
        return entries.map(entry => path.join(to, entry.to));
      } catch (error) {
        if (!["EEXIST", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      }
    }
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true });
    throw error;
  }
}
