import { lstat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { writeBeside } from "./disk.ts";

export async function replacePlainFile(root: string, path: string, text: string, confirm: () => Promise<void>) {
  await requirePlainFile(root, path);
  await writeBeside(join(root, path), text, confirm);
}

export async function requirePlainFile(root: string, path: string): Promise<void> {
  const names = path.split("/");
  if (!isAbsolute(root) || names.some(name => !name || name === "." || name === ".." || /[\\:\0]/.test(name))) {
    throw new Error("Expected a path inside the folder");
  }
  let target = root;
  for (const name of names) {
    if (!(await lstat(target)).isDirectory()) throw new Error("Expected an unlinked folder");
    target = join(target, name);
  }
  const file = await lstat(target);
  if (!file.isFile() || file.nlink !== 1) throw new Error("Expected a regular file with a single name");
}
