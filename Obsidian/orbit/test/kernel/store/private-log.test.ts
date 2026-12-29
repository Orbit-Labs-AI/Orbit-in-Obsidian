import { globSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

/** Every case of this folder that works through the adapter, once more with its records in the private log: nothing that is private may get lost either. */
process.env.ORBIT_STORE_LOG = "private";
for (const file of globSync("*.test.ts", { cwd: import.meta.dirname }).sort()) {
  if (file === basename(import.meta.filename) || !readFileSync(join(import.meta.dirname, file), "utf8").includes('from "./adapter.ts"')) continue;
  await import(`./${file}`);
}
