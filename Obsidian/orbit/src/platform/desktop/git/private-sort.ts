import { link, lstat, mkdir, open, readdir, rmdir, unlink } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import type { GuardGit } from "../../../contracts/guard-team.ts";
import { portable, validFolder } from "../../../contracts/guard.ts";
import { folderKey } from "../../../shared/home.ts";
import { isOrbitRoot, isPrivateVaultPath, legacyOrbitRoot, orbitRoot, privateFolder } from "../../../shared/orbit-root.ts";
import type { GitRepository } from "./index.ts";
import { GitError } from "./process.ts";
import { Folder } from "../git-carrier/folder.ts";

const dependencies = new Set("node_modules bower_components jspm_packages vendor venv virtualenv target dist build out pods carthage".split(" "));
const markers = new Set([".git", "pyvenv.cfg", "cachedir.tag", "cargo.toml"]);
const systems = new Set([".ds_store", "thumbs.db", "desktop.ini", "icon\r"]);
const busy = new Set(["EBUSY", "ETXTBSY", "EPERM", "EACCES", "EXDEV", "EEXIST", "ENOENT"]);
const inspect = (path: string) => lstat(path).catch((error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return null;
  throw error;
});

export function ignoredKind(path: string) {
  const parts = path.split("/"), name = parts.pop()!.toLowerCase();
  if (!name || parts.some(part => dependencies.has(part.toLowerCase()) || part.startsWith(".") && part !== ".private-originals")) return "stay";
  if (parts.includes("__pycache__") || systems.has(name) || name.endsWith(".pyc")) return "system";
  if (path === "conflict-files-obsidian-git.md" || /^(?:~\$|\.~lock\.)|\.(?:swp|swo|swx|tmp)$/.test(name)) return "stay";
  if (/^\.env(?:\..+)?$|\.(?:pem|key)$/.test(name) && name !== ".env.example") return "secret";
  return name.startsWith(".") && name !== ".private-originals" ? "stay" : "move";
}

function locked(name: string, siblings: string[]) {
  const lower = name.toLowerCase(), ext = extname(lower);
  return siblings.some(value => {
    const s = value.toLowerCase();
    if (s === ".~lock." + lower + "#" || [".swp", ".swo", ".swx"].some(suffix => s === "." + lower + suffix)) return true;
    return s.startsWith("~$") && (s.slice(2) === lower || !!ext && s.length >= ext.length + 5 && lower.endsWith(s.slice(2)));
  });
}

async function keynote(path: string) {
  const file = await open(path, "r");
  try {
    const head = Buffer.alloc(4);
    await file.read(head, 0, head.length, 0);
    return head.equals(Buffer.from([80, 75, 3, 4]));
  } finally { await file.close(); }
}

type Options = Parameters<GuardGit["sortPrivate"]>[1];

export async function sortIgnored(repo: GitRepository, root: string, folder: string, options: Options, openNow: () => readonly string[], signal: AbortSignal): ReturnType<GuardGit["sortPrivate"]> {
  if (folder + "/" !== privateFolder && (!folder || !validFolder(folder) || isOrbitRoot(folder) || /^collaboration$/i.test(folder))) throw new GitError("invalid-input");
  const moved: { from: string; to: string }[] = [], removed: string[] = [];
  let secrets = 0, waiting = 0, failed = 0;
  const drive = (await lstat(root)).dev, planned = new Set<string>(), parents = new Set<string>();
  const openPaths = new Set(options.openPaths.map(folderKey));
  const opened = (path: string) => openPaths.has(folderKey(path)) || openNow().some(other => folderKey(other) === folderKey(path));
  const upstream = async (path: string, create: boolean) => {
    let dir = root;
    for (const part of path.split("/").slice(0, -1)) {
      dir = join(dir, part);
      let here = await inspect(dir);
      if (!here && !create) return true;
      if (!here) {
        signal.throwIfAborted();
        await mkdir(dir);
        here = await lstat(dir);
      }
      if (!here.isDirectory() || here.dev !== drive || (await readdir(dir)).some(item => markers.has(item.toLowerCase()))) return false;
    }
    return true;
  };
  const candidates: { from: string; to: string; ino: number }[] = [];
  for (const from of await repo.strayFiles([...dependencies, ".obsidian", orbitRoot, legacyOrbitRoot, "Collaboration"], folder, signal)) {
    signal.throwIfAborted();
    const parts = from.split("/");
    if (isPrivateVaultPath(from) || isOrbitRoot(parts[0]!) || folderKey(parts[0]!) === folderKey(folder) ||
        /^collaboration$/i.test(parts[0]!) || !parts.every(portable) || from.includes("\ufffd")) continue;
    const kind = ignoredKind(from);
    if (kind !== "move" && kind !== "secret") continue;
    try {
      if (!await upstream(from, false)) continue;
      const source = join(root, from), before = await lstat(source);
      if (!before.isFile() || before.dev !== drive || before.nlink !== 1) continue;
      if (kind === "secret" && (!from.toLowerCase().endsWith(".key") || !await keynote(source))) { secrets++; continue; }
      if (opened(from) || locked(basename(from), await readdir(dirname(source)))) { waiting++; continue; }
      const name = folder + "/" + from, ext = extname(from), stem = name.slice(0, name.length - ext.length);
      if (!await upstream(name, false)) { waiting++; continue; }
      let to = name;
      for (let i = 2; planned.has(folderKey(to)) || await inspect(join(root, to)); i++) {
        if (i > 10_000) throw new GitError("failed");
        to = stem + " (" + i + ")" + ext;
      }
      if (to.length > 1_000 || candidates.length >= 200) { waiting++; continue; }
      planned.add(folderKey(to));
      candidates.push({ from, to, ino: before.ino });
    } catch (error) {
      signal.throwIfAborted();
      if (busy.has((error as NodeJS.ErrnoException).code ?? "")) waiting++; else failed++;
    }
  }
  const files = new Folder(root, repo.objectFormat, repo.folder, repo.common);
  const paths = candidates.flatMap(c => [c.from, c.to]);
  await files.rememberRules(paths);
  const verified = new Set(await repo.ignored(paths, { signal }));
  const inodes = new Map(candidates.map(c => [c.from, c.ino]));
  const inUse = await files.inUse([...inodes.keys()], false, inodes);
  for (const { from, to, ino } of candidates) {
    signal.throwIfAborted();
    try {
      if (inUse.has(from) || opened(from)) { waiting++; continue; }
      if (!verified.has(from) || !verified.has(to)) { failed++; continue; }
      if (!options.dryRun) {
        const source = join(root, from), parts = from.split("/");
        if (!await upstream(to, true) || !await upstream(from, false) || opened(from) || !await files.unchangedRules([from, to])) { waiting++; continue; }
        const current = await lstat(source);
        if (current.ino !== ino || current.dev !== drive || current.nlink !== 1 || !current.isFile()) { waiting++; continue; }
        const target = join(root, to);
        signal.throwIfAborted();
        await link(source, target);
        let linked = true;
        const dropTarget = async (a?: Awaited<ReturnType<typeof inspect>>, b?: Awaited<ReturnType<typeof inspect>>) => {
          if (!linked) return;
          linked = false;
          const targetStat = b === undefined ? await inspect(target).catch(() => null) : b;
          if (!targetStat || targetStat.dev !== drive || !targetStat.isFile()) return;
          const sourceStat = a === undefined ? await inspect(source).catch(() => null) : a;
          if (targetStat.ino === ino || (sourceStat && targetStat.ino === sourceStat.ino && targetStat.nlink >= 2)) {
            await unlink(target).catch(() => {});
          }
        };
        try {
          const rulesIntact = await files.unchangedRules([from, to]);
          const [a, b] = await Promise.all([inspect(source), inspect(target)]);
          if (!a || !b || a.dev !== drive || a.ino !== ino || b.ino !== ino || b.dev !== drive || a.nlink !== 2 || b.nlink !== 2 || !a.isFile() || !b.isFile()) {
            await dropTarget(a, b);
            waiting++;
            continue;
          }
          if (!rulesIntact || opened(from) || signal.aborted) {
            await dropTarget(a, b);
            waiting++;
            continue;
          }
          await unlink(source);
          linked = false;
        } catch (error) {
          await dropTarget();
          throw error;
        }
        for (let i = 1; i < parts.length; i++) parents.add(parts.slice(0, i).join("/"));
      }
      moved.push({ from, to });
    } catch (error) {
      signal.throwIfAborted();
      if (busy.has((error as NodeJS.ErrnoException).code ?? "")) waiting++; else failed++;
    }
  }
  for (const dir of [...parents].sort((a, b) => b.length - a.length)) {
    if (removed.length >= 200 || signal.aborted) break;
    try {
      if (!await upstream(dir + "/x", false)) continue;
      const full = join(root, dir);
      const entries = await readdir(full);
      if (entries.length && entries.every(name => systems.has(name.toLowerCase()))) {
        const rels = entries.map(name => dir + "/" + name);
        const ignored = await repo.ignored(rels, { signal });
        if (ignored.length === entries.length) {
          for (const name of entries) {
            const item = join(full, name), info = await inspect(item);
            if (info?.isFile() && info.dev === drive && info.nlink === 1) await unlink(item);
          }
        }
      }
      await rmdir(full);
      removed.push(dir);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOTEMPTY" && code !== "EEXIST" && code !== "ENOENT") failed++;
    }
  }
  return { moved, removed, secrets, waiting, failed };
}
