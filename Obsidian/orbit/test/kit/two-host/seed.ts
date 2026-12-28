import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const checkout = resolve(import.meta.dirname, "../../../../..");
export const DEV23_COMMIT = "2d147f669";

export const DEV23_PLUGINS: Readonly<Record<string, string>> = Object.freeze({
  "orbit-identity": "orbit-identity",
  "orbit-board": "orbit-board",
  "orbit-decisions": "orbit-decisions",
  "orbit-comments": "orbit-comments",
  "orbit-notify": "orbit-notify",
  "orbit-sync": "orbit-sync",
  "orbit-projects": "orbit-projects",
  "orbit-tweet-card": "tweet-card",
  "orbit-split-explorer": "split-explorer",
  "orbit-diagrams": "diagrams",
});

const files = Object.entries(DEV23_PLUGINS).flatMap(([id, source]) =>
  ["main.js", "manifest.json", "styles.css"].map(name => ({ id, name, blob: `${DEV23_COMMIT}:Obsidian/${source}/${name}` }))
);

async function builtPlugins(target: string) {
  await Promise.all(
    files.map(async ({ id, name, blob }) => {
      const { stdout } = await run("git", ["-C", checkout, "cat-file", "blob", blob], { encoding: "buffer", maxBuffer: 64 * 2 ** 20 });
      await mkdir(join(target, id), { recursive: true });
      await writeFile(join(target, id, name), stdout);
    })
  );
}

async function objects(repository: string, names: string[]): Promise<string> {
  return (await run("git", ["-C", repository, "rev-parse", ...names])).stdout;
}

export async function makeSeed(folder: string): Promise<{ repository: string; tree: string }> {
  const build = join(folder, "dev23");
  await builtPlugins(build);
  process.env.ORBIT_E2E_BUILD = build;
  const { createEnv, git } = await import("../../../../orbit-collab-core/e2e/env.mjs");
  const { remote } = await createEnv({ devices: [], fixture: "teamhub", tmp: folder });
  const seeded = await objects(remote, files.map(({ id, name }) => `collab:.obsidian/plugins/${id}/${name}`));
  if (seeded !== (await objects(checkout, files.map(({ blob }) => blob)))) throw new Error(`the seed does not hold the plugins of ${DEV23_COMMIT}`);
  return { repository: remote, tree: (await git(remote, ["rev-parse", "collab^{tree}"], folder)).trim() };
}
