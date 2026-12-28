import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { PLUGIN_FOLDERS } from "../../../../orbit-collab-core/plugins.mjs";

const run = promisify(execFile);
const checkout = resolve(import.meta.dirname, "../../../../..");
const dev23 = "2d147f669";

async function builtPlugins(target: string) {
  await Promise.all(
    Object.entries(PLUGIN_FOLDERS).map(async ([id, source]) => {
      await mkdir(join(target, id), { recursive: true });
      for (const name of ["main.js", "manifest.json", "styles.css"]) {
        const blob = `${dev23}:Obsidian/${source}/${name}`;
        const { stdout } = await run("git", ["-C", checkout, "cat-file", "blob", blob], { encoding: "buffer", maxBuffer: 64 * 2 ** 20 });
        await writeFile(join(target, id, name), stdout);
      }
    })
  );
}

export async function makeSeed(folder: string): Promise<{ repository: string; tree: string }> {
  const build = join(folder, "dev23");
  await builtPlugins(build);
  process.env.ORBIT_E2E_BUILD = build;
  const { createEnv, git } = await import("../../../../orbit-collab-core/e2e/env.mjs");
  const { remote } = await createEnv({ devices: [], fixture: "teamhub", tmp: folder });
  return { repository: remote, tree: (await git(remote, ["rev-parse", "collab^{tree}"], folder)).trim() };
}
