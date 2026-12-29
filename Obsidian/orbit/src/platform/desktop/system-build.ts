import { lstat } from "node:fs/promises";
import { join } from "node:path";

export async function ordinary(root: string, path: string) {
  const names = path.split("/");
  let target = root;
  for (const [index, name] of names.entries()) {
    target = join(target, name);
    const file = await lstat(target);
    if (index === names.length - 1 ? !file.isFile() || file.nlink !== 1 : !file.isDirectory()) throw new Error("Not a regular plugin path");
  }
}
