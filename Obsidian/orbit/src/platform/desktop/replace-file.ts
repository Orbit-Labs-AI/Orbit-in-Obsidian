import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

interface OpenFile {
  writeFile(bytes: Uint8Array): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

export interface FileSystem {
  access(target: string, mode: number): Promise<void>;
  open(target: string, flags: string, mode: number): Promise<OpenFile>;
  realpath(target: string): Promise<string>;
  rename(from: string, to: string): Promise<void>;
  rm(target: string, options: { readonly force: boolean }): Promise<void>;
  stat(target: string): Promise<{ readonly mode: number }>;
}

async function present<T>(answer: Promise<T>): Promise<T | null> {
  try {
    return await answer;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function replaceFile(target: string, bytes: Uint8Array, files: FileSystem = fs, beforeCommit?: () => Promise<void>): Promise<void> {
  const real = await present(files.realpath(target));
  if (real) await files.access(real, fs.constants.W_OK);
  const mode = real ? (await files.stat(real)).mode & 0o777 : 0o666;
  const place = real ?? target;
  const temporary = path.join(path.dirname(place), ".orbit-" + randomBytes(6).toString("hex") + ".tmp");
  let created = false;
  try {
    const file = await files.open(temporary, "wx", mode);
    created = true;
    let writeError: unknown;
    try {
      await file.writeFile(bytes);
      await file.sync();
    } catch (error) {
      writeError = error;
      throw error;
    } finally {
      if (writeError !== undefined) await file.close().catch(() => {});
      else await file.close();
    }
    if (beforeCommit) await beforeCommit();
    await files.rename(temporary, place);
  } catch (error) {
    if (created) await files.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export async function replaceVaultFile(basePath: string, relativePath: string, before: string, text: string, check: () => void) {
  const target = path.join(basePath, relativePath);
  await replaceFile(target, new TextEncoder().encode(text), fs, async () => {
    if (await fs.readFile(target, "utf8") !== before) throw new Error("Plugin settings changed while switching");
    check();
  });
}
