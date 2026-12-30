import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, realpath, rename, rm, rmdir, statfs, symlink, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import type { Processes } from "../../contracts/services.ts";
import type { NetController } from "../services/net.ts";
import { gemma, unsupported, type GemmaFiles, type GemmaProgram, type GemmaWeights } from "./gemma.ts";
import { llamaRuntime } from "./llama.ts";
import { buildFor, type LlamaBuild } from "./llama-builds.ts";
import type { EmbeddingPrograms } from "./program.ts";
import { release } from "./release.ts";
import { unpack } from "./unpack.ts";

const partial = /^(?:([1-9]\d{0,9})-)?[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.part$/;
const marker = ".orbit-checked";

function abandoned(name: string) {
  const match = partial.exec(name);
  if (!match) return false;
  if (!match[1]) return true;
  const owner = Number(match[1]);
  if (owner === process.pid || owner > 0x7fffffff) return false;
  try { process.kill(owner, 0); return false; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
    if ((error as NodeJS.ErrnoException).code === "EPERM") return false;
    throw error;
  }
}

/** The model and the builds of llama.cpp, in one cache outside the vault. */
function store(vault: string, build: LlamaBuild | undefined) {
  let swept = false;
  const id = createHash("sha256").update(vault).digest("hex");
  const directory = join(homedir(), ".cache", "orbit", "embeddinggemma-2", id), builds = join(directory, "llama.cpp");
  async function check(path: string) {
    const rel = relative(await realpath(vault), await realpath(path));
    if (!(isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep))) throw unsupported();
  }
  async function root(target = directory, create = false) {
    let path = homedir();
    for (const part of relative(path, target).split(sep)) {
      await check(path);
      const next = join(path, part);
      if (create) await mkdir(next, { recursive: true, mode: 0o700 });
      const stat = await lstat(next).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return undefined;
      });
      if (!stat) return path;
      if (!stat.isDirectory()) throw unsupported();
      path = next;
    }
    await check(path);
    return path;
  }
  const name = (sha: string) => join(directory, sha + ".gguf");
  const files: GemmaFiles = {
    async free() {
      const info = await statfs(await root());
      return info.bavail * info.bsize;
    },
    async current() {
      if (await root() !== directory) return;
      const entries = await readdir(directory, { withFileTypes: true });
      if (!swept) {
        for (const item of entries) if (item.isFile() && abandoned(item.name)) {
          try { await unlink(join(directory, item.name)); }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
        }
        swept = true;
      }
      const file = entries.find(item => /^[0-9a-f]{64}\.gguf$/.test(item.name))?.name;
      if (!file) return;
      const path = join(directory, file), stat = await lstat(path);
      if (!stat.isFile()) throw unsupported();
      return { path, sha: file.slice(0, 64), bytes: stat.size, stamp: [file, stat.ino, stat.ctimeMs, stat.size].join(":") };
    },
    async stage() {
      await root(directory, true);
      const path = join(directory, process.pid + "-" + randomUUID() + ".part"), handle = await open(path, "wx", 0o600);
      let published = false;
      return {
        path,
        append: bytes => handle.writeFile(bytes),
        async finish() { await handle.sync(); await handle.close(); },
        async publish(sha) { await rename(path, name(sha)); published = true; },
        async discard() {
          try { await handle.close(); }
          finally { if (!published) await unlink(path); }
        },
      };
    },
    async *read(path) { for await (const chunk of createReadStream(path)) yield chunk as Uint8Array; },
    remove: sha => unlink(name(sha)),
  };
  /** The pinned build, in a folder named by its SHA-256. What an interrupted download left behind goes. */
  async function fetched(): Promise<readonly string[]> {
    if (await root(builds) !== builds) return [];
    const entries = await readdir(builds, { withFileTypes: true });
    for (const item of entries) {
      if (!item.isDirectory()) continue;
      const dir = join(builds, item.name);
      if (partial.test(item.name)) { if (abandoned(item.name)) await rm(dir, { recursive: true, force: true }); continue; }
      if (!/^[0-9a-f]{64}$/.test(item.name)) continue;
      const sum = await readFile(join(dir, marker), "utf8").catch(() => "");
      if (!build || item.name !== build.sha256 || sum !== build.sha256) await rm(dir, { recursive: true, force: true });
    }
    const after = await readdir(builds, { withFileTypes: true }), sha = build?.sha256;
    return sha && after.some(item => item.isDirectory() && item.name === sha) ? [join(builds, sha)] : [];
  }
  async function removeBuild() {
    if (!build || await root(builds) !== builds) return;
    const away = join(builds, `${process.pid}-${randomUUID()}.part`);
    try { await rename(join(builds, build.sha256), away); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    await rm(away, { recursive: true, force: true });
    await rmdir(builds).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT" && error.code !== "ENOTEMPTY" && error.code !== "EEXIST") throw error;
    });
  }
  async function stage() {
    await root(builds, true);
    const path = join(builds, process.pid + "-" + randomUUID() + ".part");
    await mkdir(path, { mode: 0o700 });
    let published = false;
    return {
      path,
      async publish(sha: string) {
        const target = join(builds, sha), away = join(builds, `${process.pid}-${randomUUID()}.part`);
        let moved = false;
        try {
          try { await rename(target, away); moved = true; }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
          await rename(path, target);
          published = true;
        } finally {
          if (moved) await rm(away, { recursive: true, force: true });
        }
      },
      async discard() { if (!published) await rm(path, { recursive: true, force: true }); },
    };
  }
  return { files, fetched, stage, removeBuild };
}

export const fetchedBuilds = (vault: string, build: LlamaBuild | undefined = buildFor()) => store(vault, build).fetched();

/** Writes what a build holds for Orbit into its folder. */
async function fill(directory: string, archive: Uint8Array, sha: string) {
  const ones = unpack(archive);
  if (!ones.some(one => !one.link && /^llama-(?:server|embedding)(?:\.exe)?$/.test(one.name))) throw new Error("the build holds no program that runs the model");
  for (const one of ones) {
    if (one.link) await symlink(one.link, join(directory, one.name));
    else await writeFile(join(directory, one.name), one.data, { mode: one.mode | 0o600, flag: "wx" });
  }
  await writeFile(join(directory, marker), sha, { mode: 0o600, flag: "wx" });
}

export function desktopEmbeddings(vault: string, processes: Processes, net: NetController, programs: EmbeddingPrograms, build: LlamaBuild | undefined, weights?: GemmaWeights) {
  const { files, stage, removeBuild } = store(vault, build);
  const program: GemmaProgram = {
    build,
    fetch: (url, most, signal) => release(net, url, most, signal),
    async install(archive, sha) {
      const staged = await stage();
      try { await fill(staged.path, archive, sha); await staged.publish(sha); }
      finally { await staged.discard(); }
    },
    remove: removeBuild,
  };
  return gemma(files, llamaRuntime(vault, processes, programs, build), net.downloadModel, program, weights);
}
