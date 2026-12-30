import { isUtf8 } from "node:buffer";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathPrivacy, validFolder } from "../../../contracts/guard.ts";
import type { FoundTeamReason, FoundTeamState } from "../../../contracts/guard-team.ts";
import { isPrivateVaultPath, legacyOrbitRoot, orbitRoot } from "../../../shared/orbit-root.ts";
import { cleanTeamName, formatTeamMarker, matchTeamSign, sharedSync, teamMarker } from "../../host/location.ts";
import { oid } from "./format.ts";
import { GitError, openGit, type GitRepository } from "./index.ts";
import { objects } from "./objects.ts";
import { ensurePrivateFolder, type PrivateFolderState } from "./private.ts";
import type { GitProcess } from "./process.ts";
import { remoteUrl } from "./record.ts";
import { transport, trustedDirectories } from "./settings.ts";
import { hasRosterInLogHistory, ROSTER_SEARCH_TIMEOUT } from "./signing.ts";

const ROSTER_LOG_REGEX = /(^|[^\\])"in"\s*:\s*"guard\.maintainers"/;
const MAX_REMOTE_DISPLAY = 1_000;
const MAX_WORKING_LOG_BYTES = 8 * 1024 * 1024;
type LocalSigns = "team" | "unchecked" | "none";

export interface FoundTeamEvent {
  readonly name: string;
  readonly called: string;
  readonly folder: string;
  readonly enableGitSync: boolean;
}

export interface FoundTeamOptions {
  readonly root: string;
  readonly configDir: string;
  readonly gitPath?: () => Promise<string | undefined> | string | undefined;
  readonly syncOn: () => boolean;
  readonly ensurePrivateExcluded?: (signal: AbortSignal) => Promise<PrivateFolderState>;
  readonly beforeMarker?: (event: FoundTeamEvent) => Promise<void> | void;
  readonly onMarkerFailed?: () => Promise<void> | void;
  readonly onMarkerWritten?: (event: FoundTeamEvent) => Promise<void> | void;
  readonly timeout?: number;
}

export function sanitizeRemoteUrl(raw: string): string {
  const trimmed = raw.trim().replace(/[\u0000-\u001f\u007f]+/g, "");
  if (!trimmed) return "";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    const parsed = URL.parse(trimmed);
    if (parsed) {
      parsed.username = "";
      parsed.password = "";
      parsed.search = "";
      parsed.hash = "";
      return parsed.toString().slice(0, MAX_REMOTE_DISPLAY);
    }
    return trimmed
      .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]+@/i, "$1")
      .replace(/[?#].*$/, "")
      .slice(0, MAX_REMOTE_DISPLAY);
  }
  const scp = /^[^\s@/:]+@((?:\[[^\]]+\]|[^\s@/:]+):(?!:|\/\/).+)$/u.exec(trimmed);
  if (scp) return scp[1]!.slice(0, MAX_REMOTE_DISPLAY);
  return trimmed.slice(0, MAX_REMOTE_DISPLAY);
}

async function readDirSafe(dir: string) {
  return readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  });
}

async function hasExistingMarkerFile(root: string): Promise<boolean> {
  const top = await readDirSafe(root);
  if (!top) return false;
  for (const dir of top) {
    const lower = dir.name.toLowerCase();
    if (lower !== orbitRoot.toLowerCase() && lower !== legacyOrbitRoot.toLowerCase()) continue;
    if (!dir.isDirectory()) return true;
    const inside = await readDirSafe(join(root, dir.name));
    if (inside?.some(item => item.name.toLowerCase() === teamMarker)) return true;
  }
  return false;
}

async function hasWorkingTreeRoster(root: string, signal: AbortSignal): Promise<LocalSigns> {
  const top = await readDirSafe(root);
  if (!top) return "none";
  const roots = top.filter(entry =>
    entry.isDirectory() && (entry.name.toLowerCase() === orbitRoot.toLowerCase() || entry.name.toLowerCase() === legacyOrbitRoot.toLowerCase()),
  );
  for (const orbitDir of roots) {
    const children = await readDirSafe(join(root, orbitDir.name));
    if (!children) continue;
    for (const logDir of children) {
      if (!logDir.isDirectory() || logDir.name.toLowerCase() !== "log") continue;
      const stack = [join(root, orbitDir.name, logDir.name)];
      while (stack.length) {
        signal.throwIfAborted();
        const dir = stack.pop()!;
        const entries = await readDirSafe(dir);
        if (!entries) continue;
        for (const entry of entries) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) {
            stack.push(full);
          } else if (entry.isFile()) {
            const info = await lstat(full).catch(() => null);
            if (!info || info.size > MAX_WORKING_LOG_BYTES) return "unchecked";
            const bytes = await readFile(full, { signal });
            if (!isUtf8(bytes) || ROSTER_LOG_REGEX.test(bytes.toString("utf8"))) return "team";
          }
        }
      }
    }
  }
  return "none";
}

async function hasLocalTeamSigns(root: string, configDir: string, signal: AbortSignal): Promise<LocalSigns> {
  if (await hasExistingMarkerFile(root)) return "team";
  const top = await readDirSafe(root);
  if (!top) return "none";
  const dirsToCheck: readonly (readonly string[])[] = [
    ["Collaboration"],
    ["Agent", "collaboration"],
    ["Tools", "obsidian"],
    ["Tools", "obsidian", "plugins"],
    ...(["identity", "comments", "decisions", "sync"].flatMap(id => {
      const cfg = configDir.split("/").filter(Boolean);
      const base = [...cfg, "plugins", "orbit-" + id];
      return configDir === ".obsidian" ? [base] : [base, [".obsidian", "plugins", "orbit-" + id]];
    })),
  ];
  for (const segments of dirsToCheck) {
    signal.throwIfAborted();
    let currentDirs = [{ disk: root, rel: "" }];
    for (const seg of segments) {
      const next: { disk: string; rel: string }[] = [];
      for (const cur of currentDirs) {
        const entries = await readDirSafe(cur.disk);
        if (!entries) continue;
        for (const entry of entries) {
          if (entry.name.toLowerCase() !== seg.toLowerCase()) continue;
          const full = join(cur.disk, entry.name);
          const rel = cur.rel ? cur.rel + "/" + entry.name : entry.name;
          if (!entry.isDirectory()) {
            if (matchTeamSign(rel, configDir)) return "team";
            continue;
          }
          next.push({ disk: full, rel });
        }
      }
      currentDirs = next;
      if (!currentDirs.length) break;
    }
    for (const folder of currentDirs) {
      const entries = await readDirSafe(folder.disk);
      if (!entries) continue;
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        const rel = folder.rel + "/" + entry.name;
        const kind = matchTeamSign(rel, configDir);
        if (!kind) continue;
        if (kind === "team") return "team";
        const full = join(folder.disk, entry.name);
        try {
          const bytes = await readFile(full, { signal });
          if (!isUtf8(bytes) || sharedSync(bytes.toString("utf8"))) return "team";
        } catch (error) {
          if (signal.aborted) throw error;
          return "unchecked";
        }
      }
    }
  }
  return hasWorkingTreeRoster(root, signal);
}

export async function atomicWriteTeamMarker(root: string, name: string): Promise<"written" | "exists" | "failed"> {
  if (await hasExistingMarkerFile(root)) return "exists";
  const realRoot = await realpath(root).catch(() => null);
  if (!realRoot) return "failed";
  const dir = join(realRoot, orbitRoot);
  try {
    await mkdir(dir, { recursive: true });
    const dirInfo = await lstat(dir);
    if (!dirInfo.isDirectory() || await realpath(dir) !== dir) return "failed";
  } catch {
    return "failed";
  }
  const target = join(dir, teamMarker);
  const body = Buffer.from(formatTeamMarker(name), "utf8");
  const tmp = join(dir, ".team-" + randomUUID() + ".tmp");
  try {
    const handle = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o644);
    try {
      await handle.writeFile(body);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await link(tmp, target);
      return "written";
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") return "exists";
      if (code === "EPERM" || code === "ENOTSUP" || code === "ENOSYS") {
        const direct = await open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o644);
        try {
          await direct.writeFile(body);
          await direct.sync();
          return "written";
        } finally {
          await direct.close();
        }
      }
      return "failed";
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return "exists";
    return "failed";
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
  }
}

async function streamNullPaths(
  git: GitProcess,
  args: string[],
  options: { signal: AbortSignal; timeout: number; env?: NodeJS.ProcessEnv },
  visit: (path: string) => void,
): Promise<void> {
  let carry = Buffer.alloc(0);
  for await (const chunk of git.stream(args, options)) {
    const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    let start = 0;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 0) {
        if (i > start) visit(buf.subarray(start, i).toString("utf8"));
        start = i + 1;
      }
    }
    carry = start < buf.length ? Buffer.from(buf.subarray(start)) : Buffer.alloc(0);
  }
  if (carry.length) visit(carry.toString("utf8"));
}

async function syncStatesHaveSharedTeam(
  git: GitProcess,
  format: string,
  paths: ReadonlySet<string>,
  signal: AbortSignal,
  options: { includeIndex: boolean; includeReflog: boolean; timeout: number; env?: NodeJS.ProcessEnv },
): Promise<boolean> {
  if (!paths.size) return false;
  if (options.includeIndex) {
    for (const file of paths) {
      const staged = await git.read(["cat-file", "-p", ":" + file], { signal, timeout: options.timeout, ok: [0, 128] });
      if (staged.length && (!isUtf8(staged) || sharedSync(staged.toString("utf8")))) return true;
    }
  }
  const args = [
    "log", "--all", ...(options.includeReflog ? ["--reflog"] : []), "--full-history", "-m",
    "--diff-filter=d", "--format=%x1e%H", "--name-only", "-z", "--",
    ...[...paths].map(p => ":(literal)" + p),
  ];
  const raw = await git.read(args, { signal, timeout: options.timeout, ...(options.env && { env: options.env }) });
  if (!raw.length) return false;
  const specs = new Map<string, { oid: string; path: string }>();
  let current = "", afterHeader = false;
  for (const token of raw.toString("utf8").split("\0")) {
    if (!token) continue;
    if (token.startsWith("\x1e") || token.startsWith("\n\x1e")) {
      current = oid(token.replace(/^\n?\x1e/, "").trim(), format);
      afterHeader = true;
    } else if (current) {
      const filePath = afterHeader && token.startsWith("\n") ? token.slice(1) : token;
      afterHeader = false;
      if (!filePath) continue;
      const key = current + "\0" + filePath;
      if (!specs.has(key)) specs.set(key, { oid: current, path: filePath });
    }
  }
  if (!specs.size) return false;
  if (options.env?.GIT_DIR) {
    for (const spec of specs.values()) {
      const bytes = await git.read(["cat-file", "blob", spec.oid + ":" + spec.path], {
        signal, timeout: options.timeout, env: options.env,
      });
      if (!isUtf8(bytes) || sharedSync(bytes.toString("utf8"))) return true;
    }
    return false;
  }
  for await (const file of objects(git, format, [...specs.values()], { signal, maxBytes: 512 * 1024 })) {
    if (!file || file.type !== "blob" || file.truncated || !isUtf8(file.bytes) || sharedSync(file.bytes.toString("utf8"))) return true;
  }
  return false;
}

async function scanGitTree(
  git: GitProcess,
  format: string,
  configDir: string,
  folder: string,
  signal: AbortSignal,
  options: { includeIndex: boolean; includeReflog: boolean; timeout: number; env?: NodeJS.ProcessEnv },
): Promise<{ teamSignHit: boolean; privatePaths: Set<string> }> {
  let teamSignHit = false;
  const syncStatePaths = new Set<string>();
  const privatePaths = new Set<string>();
  const visit = (rawPath: string) => {
    const clean = rawPath.replace(/^\n+/, "");
    if (!clean) return;
    const sign = matchTeamSign(clean, configDir);
    if (sign === "team") teamSignHit = true;
    else if (sign === "sync-state") syncStatePaths.add(clean);
    if (isPrivateVaultPath(clean) || pathPrivacy(clean, { folder, ignored: false }) === "private") {
      privatePaths.add(clean);
    }
  };
  if (options.includeIndex) {
    await streamNullPaths(git, ["ls-files", "--cached", "-z"], { signal, timeout: options.timeout }, visit);
  }
  const logArgs = [
    "log", "--all", ...(options.includeReflog ? ["--reflog"] : []), "--full-history",
    "-m", "--name-only", "--format=", "-z",
  ];
  await streamNullPaths(git, logArgs, { signal, timeout: options.timeout, ...(options.env && { env: options.env }) }, visit);
  if (!teamSignHit && syncStatePaths.size > 0) {
    teamSignHit = await syncStatesHaveSharedTeam(git, format, syncStatePaths, signal, options);
  }
  if (!teamSignHit) {
    teamSignHit = await hasRosterInLogHistory(git, signal, {
      timeout: options.timeout,
      reflog: options.includeReflog,
      ...(options.env && { env: options.env }),
    });
  }
  return { teamSignHit, privatePaths };
}

async function prepareProbeDir(dir: string, objectFormat: string): Promise<void> {
  await mkdir(join(dir, "refs"), { recursive: true });
  await mkdir(join(dir, "objects"), { recursive: true });
  const config =
    "[core]\nbare = true\n"
    + (process.platform === "win32" ? "longpaths = true\n" : "")
    + "repositoryformatversion = 1\n[extensions]\nobjectFormat = " + objectFormat + "\n";
  const write = async (name: string, text: string) => {
    const handle = await open(join(dir, name), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
    try { await handle.writeFile(text, "utf8"); } finally { await handle.close(); }
  };
  await write("config", config);
  await write("HEAD", "ref: refs/heads/orbit\n");
}

function isUnreachableError(error: unknown): boolean {
  return error instanceof GitError
    && (error.kind === "offline"
      || error.kind === "authentication"
      || error.kind === "forbidden"
      || error.kind === "timeout"
      || error.kind === "not-repository"
      || error.kind === "invalid-input");
}

interface CheckResult {
  readonly state: FoundTeamState;
  readonly repo?: GitRepository;
}

async function inspectCore(
  options: FoundTeamOptions,
  folder: string,
  signal: AbortSignal,
  keepRepo: boolean,
): Promise<CheckResult> {
  signal.throwIfAborted();
  const syncOn = options.syncOn();
  const timeout = options.timeout ?? ROSTER_SEARCH_TIMEOUT;
  const fail = (why: FoundTeamReason, remote: string | null = null, privateFiles = 0): CheckResult => ({
    state: { why, remote, syncOn, privateFiles },
  });
  if (!validFolder(folder)) return fail("unchecked");

  let repo: GitRepository;
  try {
    const gitPath = await options.gitPath?.();
    repo = await openGit(options.root, signal, gitPath ? { gitPath } : {});
  } catch (error) {
    if (signal.aborted || (error instanceof GitError && (error.kind === "cancelled" || error.kind === "disposed"))) throw error;
    if (error instanceof GitError) {
      if (error.kind === "no-git" || error.kind === "too-old" || error.kind === "not-repository" || error.kind === "subfolder") return fail("no-git");
      if (error.kind === "shallow") return fail("shallow");
    }
    return fail("unchecked");
  }

  let released = false, handedOff = false;
  const disposeRepo = async () => {
    if (released) return;
    released = true;
    await repo.dispose();
  };

  let probeDir: string | null = null;
  let displayRemote: string | null = null;
  try {
    if (repo.shallow) return fail("shallow");
    const [cfg, urls] = await Promise.all([repo.settings(signal), repo.remoteUrls(signal)]);
    if (urls.size === 0) return fail("no-git");
    const primaryName = cfg.remote?.name ?? (urls.has("origin") ? "origin" : urls.keys().next().value!);
    const primaryRaw = cfg.remote?.fetch ?? urls.get(primaryName)!;
    displayRemote = sanitizeRemoteUrl(primaryRaw);

    const orderedRemotes: [string, string][] = [[primaryName, primaryRaw]];
    for (const [name, url] of urls) {
      if (name !== primaryName) orderedRemotes.push([name, url]);
    }

    const nonEmptyRemotes: { index: number; url: string }[] = [];
    for (let i = 0; i < orderedRemotes.length; i++) {
      const [, rawUrl] = orderedRemotes[i]!;
      try {
        const refs = await repo.listRemoteRefs(rawUrl, signal, { timeout: Math.max(timeout, 20_000) });
        if (refs.length > 0) nonEmptyRemotes.push({ index: i, url: rawUrl });
      } catch (error) {
        if (signal.aborted || (error instanceof GitError && (error.kind === "cancelled" || error.kind === "disposed"))) throw error;
        return fail(isUnreachableError(error) ? "unreachable" : "unchecked", displayRemote);
      }
    }

    const privatePaths = new Set<string>();
    let remoteTeamHit = false;
    if (nonEmptyRemotes.length > 0) {
      probeDir = await mkdtemp(join(tmpdir(), "orbit-found-probe-"));
      await prepareProbeDir(probeDir, repo.objectFormat);
      const baseProbeEnv: NodeJS.ProcessEnv = {
        GIT_DIR: probeDir,
        GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(join(repo.common, "objects")),
      };
      for (const { index, url } of nonEmptyRemotes) {
        const env = { ...await transport(repo.process, remoteUrl(url), signal), ...baseProbeEnv };
        const fetchArgs = [
          "fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance",
          "orbit", "+refs/*:refs/orbit/found-probe/" + index + "/*",
        ];
        const runFetch = () => repo.process.text(fetchArgs, { env, signal, timeout: Math.max(timeout, 30_000) });
        try {
          try { await runFetch(); }
          catch (error) {
            if (!(error instanceof GitError && error.kind === "ownership")) throw error;
            env.GIT_CONFIG_GLOBAL = await trustedDirectories(repo.process, signal);
            try { await runFetch(); } finally { await rm(env.GIT_CONFIG_GLOBAL, { force: true }); }
          }
        } catch (error) {
          if (signal.aborted || (error instanceof GitError && (error.kind === "cancelled" || error.kind === "disposed"))) throw error;
          return fail(isUnreachableError(error) ? "unreachable" : "unchecked", displayRemote);
        }
      }
      const remoteScan = await scanGitTree(repo.process, repo.objectFormat, options.configDir, folder, signal, {
        includeIndex: false,
        includeReflog: false,
        timeout,
        env: baseProbeEnv,
      });
      remoteTeamHit = remoteScan.teamSignHit;
      for (const p of remoteScan.privatePaths) privatePaths.add(p);
    }

    const localSigns = remoteTeamHit ? "team" : await hasLocalTeamSigns(options.root, options.configDir, signal);
    if (localSigns === "team") return fail("already-team", displayRemote);
    if (localSigns === "unchecked") return fail("unchecked", displayRemote);

    const localScan = await scanGitTree(repo.process, repo.objectFormat, options.configDir, folder, signal, {
      includeIndex: true,
      includeReflog: true,
      timeout,
    });
    if (localScan.teamSignHit) return fail("already-team", displayRemote);
    for (const p of localScan.privatePaths) privatePaths.add(p);

    const proof = await repo.privateFolderProof(signal);
    if (proof === "tracked" || proof === "history") {
      return fail("private-in-git", displayRemote, Math.max(1, privatePaths.size));
    }
    if (privatePaths.size > 0) {
      return fail("private-in-git", displayRemote, privatePaths.size);
    }

    if (keepRepo) {
      handedOff = true;
      return { state: { why: null, remote: displayRemote, syncOn, privateFiles: 0 }, repo };
    }
    return { state: { why: null, remote: displayRemote, syncOn, privateFiles: 0 } };
  } catch (error) {
    if (signal.aborted || (error instanceof GitError && (error.kind === "cancelled" || error.kind === "disposed"))) throw error;
    return fail("unchecked", displayRemote);
  } finally {
    if (probeDir) await rm(probeDir, { recursive: true, force: true }).catch(() => {});
    if (!handedOff) await disposeRepo();
  }
}

export async function inspectTeamFounding(
  options: FoundTeamOptions,
  folder: string,
  signal: AbortSignal,
): Promise<FoundTeamState> {
  const { state } = await inspectCore(options, folder, signal, false);
  return state;
}

export async function foundTeamInGit(
  options: FoundTeamOptions,
  wish: { readonly name: string; readonly called: string; readonly folder: string },
  signal: AbortSignal,
): Promise<FoundTeamReason | null> {
  const result = await inspectCore(options, wish.folder, signal, true);
  if (result.state.why) {
    await result.repo?.dispose();
    return result.state.why;
  }
  const repo = result.repo!;
  try {
    const excluded = options.ensurePrivateExcluded
      ? await options.ensurePrivateExcluded(signal)
      : await ensurePrivateFolder(async () => ({
          prove: sig => repo.privateFolderProof(sig),
          history: sig => repo.privateFolderHistory(sig),
          common: async () => repo.common,
          prefix: async () => "",
        }), signal);
    if (excluded === "tracked" || excluded === "history") return "private-in-git";
    if (excluded !== "excluded") return "unchecked";
  } catch (error) {
    if (signal.aborted || (error instanceof GitError && (error.kind === "cancelled" || error.kind === "disposed"))) throw error;
    return "unchecked";
  } finally {
    await repo.dispose();
  }

  const event: FoundTeamEvent = {
    name: cleanTeamName(wish.name),
    called: wish.called.trim(),
    folder: wish.folder,
    enableGitSync: !result.state.syncOn,
  };
  await options.beforeMarker?.(event);
  const written = await atomicWriteTeamMarker(options.root, wish.name);
  if (written !== "written") {
    await options.onMarkerFailed?.();
    return written === "exists" ? "already-team" : "unchecked";
  }
  await options.onMarkerWritten?.(event);
  return null;
}
