import { isUtf8 } from "node:buffer";
import { GitError, openGit, type Commit, type GitRepository } from "../git/index.ts";
import { oid, pathOf } from "../git/format.ts";
import { historyPath } from "../../history/path.ts";
import { backupHeads } from "../git-backup/catalogue.ts";
import type { BackupHistory } from "./backup.ts";
import type { LineAuthor, NoteSource, SourceList, SourceState, VersionInfo, VersionText } from "../../../contracts/history.ts";
import type { Moment } from "../../../kernel/index.ts";

const MAX_BYTES = 1_048_576;
const MAX_NAME = 300;
const MAX_MESSAGE = 20_000;
const MAX_CACHE = 8;
const MIN_MS = -62_167_219_200_000;
const MAX_MS = 253_402_300_799_999;
const EPOCH: Moment = "1970-01-01T00:00:00.000Z";

export interface GitSourceOptions {
  readonly backupHistory?: BackupHistory | undefined;
  readonly gitPath?: string;
  readonly deviceDir?: string;
}

export interface GitNoteSource extends NoteSource {
  dispose(): Promise<void>;
}

type StoredVersion = Omit<VersionInfo, "source" | "isNew">;

interface CachedHistory {
  readonly entries: readonly StoredVersion[];
  readonly complete: boolean;
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");
}

function isAbort(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error instanceof GitError && error.kind === "cancelled");
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      value => { signal.removeEventListener("abort", onAbort); resolve(value); },
      error => { signal.removeEventListener("abort", onAbort); reject(error); },
    );
  });
}

function stateFor(error: unknown): SourceState {
  if (error instanceof GitError) {
    if (error.kind === "not-repository" || error.kind === "subfolder" || error.kind === "no-git" || error.kind === "too-old") return "off";
    if (error.kind === "shallow") return "partial";
  }
  return "unreadable";
}

function toMoment(ms: number): Moment {
  return Number.isFinite(ms) && ms >= MIN_MS && ms <= MAX_MS ? new Date(ms).toISOString() : EPOCH;
}

function authorOf(author: Commit["author"]): VersionInfo["by"] {
  if (!author.name && !author.email) return null;
  return {
    name: author.name.toWellFormed().slice(0, MAX_NAME),
    email: author.email.toWellFormed().slice(0, MAX_NAME),
  };
}

function parseOid(raw: string, format: "sha1" | "sha256"): string | null {
  const value = raw.startsWith("git:") ? raw.slice(4) : raw;
  try { return oid(value, format); } catch { return null; }
}

function parseVersionId(raw: string, format: "sha1" | "sha256"): string | null {
  if (!raw.startsWith("git:")) return null;
  try { return oid(raw.slice(4), format); } catch { return null; }
}

interface Position {
  readonly heads: readonly string[];
  readonly tip: string | null;
  readonly binding: string | null;
  readonly path: string;
  readonly skip: number;
  readonly partial: boolean;
}

function noteChange(commit: Commit) {
  if (commit.diffs.length > 1 && commit.diffs.some(diff => diff.changes.length === 0)) return null;
  for (const diff of commit.diffs) {
    const regular = diff.changes.find(change =>
      change.status === "D" ? change.oldMode.startsWith("100") : change.mode.startsWith("100"),
    );
    if (regular) return regular;
  }
  return null;
}

function decodeText(bytes: Buffer, size: number, truncated: boolean): VersionText {
  if (truncated || size > MAX_BYTES) return { is: "too-large" };
  if (!isUtf8(bytes) || bytes.includes(0)) return { is: "unreadable" };
  let text = bytes.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n?/g, "\n");
  if (text.length > MAX_BYTES) return { is: "too-large" };
  return { is: "text", text };
}

function lruGet<V>(cache: Map<string, V>, key: string): V | undefined {
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

function lruSet<V>(cache: Map<string, V>, key: string, value: V): void {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

function emptyList(state: SourceState, mark: string | null = null): SourceList {
  return { state, versions: [], next: null, mark };
}

async function isIgnored(repo: GitRepository, path: string, signal: AbortSignal): Promise<boolean> {
  try {
    const skipped = await repo.ignored([path], { signal });
    return skipped.length > 0;
  } catch (error) {
    if (isAbort(error, signal)) throw abortError(signal);
    if (error instanceof GitError && error.kind === "invalid-input") return false;
    throw error;
  }
}

async function readBatch(
  repo: GitRepository,
  items: readonly { readonly id: string; readonly oid: string; readonly path: string }[],
  out: Map<string, VersionText>,
  signal: AbortSignal,
): Promise<void> {
  if (!items.length) return;
  try {
    let index = 0;
    for await (const row of repo.objects(items.map(item => ({ oid: item.oid, path: item.path })), { signal, maxBytes: MAX_BYTES })) {
      const item = items[index++]!;
      if (row === null) out.set(item.id, { is: "deleted" });
      else if (row.type !== "blob") out.set(item.id, { is: "unreadable" });
      else out.set(item.id, decodeText(row.bytes, row.size, row.truncated));
    }
  } catch (error) {
    if (isAbort(error, signal)) throw abortError(signal);
    if (error instanceof GitError && error.kind === "damaged") {
      if (items.length > 1) {
        const mid = items.length >> 1;
        await readBatch(repo, items.slice(0, mid), out, signal);
        await readBatch(repo, items.slice(mid), out, signal);
        return;
      }
      const item = items[0]!;
      const exists = await repo.mergeBase(item.oid, item.oid, signal).then(Boolean, err => {
        if (isAbort(err, signal)) throw abortError(signal);
        return false;
      });
      out.set(item.id, { is: exists ? "unreadable" : "gone" });
      return;
    }
    for (const item of items) out.set(item.id, { is: "unreadable" });
  }
}

export function gitSource(root: string, options: GitSourceOptions = {}): GitNoteSource {
  const life = new AbortController();
  const histories = new Map<string, CachedHistory>();
  const arrivals = new Map<string, ReadonlySet<string>>();
  const pages = new Map<string, Position>();
  const listed = new Map<string, string | null>();
  let sequence = 0;
  let opening: Promise<GitRepository> | null = null;
  let opened: GitRepository | null = null;
  let disposed = false;

  function resetIfBroken(error: unknown): void {
    if (error instanceof GitError && (error.kind === "not-repository" || error.kind === "subfolder" || error.kind === "shallow" || error.kind === "disposed")) {
      const stale = opened;
      opened = null;
      opening = null;
      histories.clear();
      arrivals.clear();
      pages.clear();
      listed.clear();
      if (stale) void stale.dispose().catch(() => {});
    }
  }

  async function open(signal: AbortSignal): Promise<GitRepository> {
    if (signal.aborted) throw abortError(signal);
    if (disposed) throw new GitError("disposed");
    if (opened) return opened;
    if (!opening) {
      opening = openGit(root, life.signal, { ...options, historyOnly: true }).then(
        repo => {
          if (disposed) {
            void repo.dispose().catch(() => {});
            throw new GitError("disposed");
          }
          opened = repo;
          return repo;
        },
        error => {
          opening = null;
          throw error;
        },
      );
    }
    return raceAbort(opening, signal);
  }

  async function loadHistory(repo: GitRepository, head: string, path: string, need: number, signal: AbortSignal): Promise<CachedHistory> {
    const key = head + "\0" + path;
    const cached = lruGet(histories, key);
    if (cached && (cached.complete || cached.entries.length >= need)) return cached;
    const target = Math.max(need, cached ? cached.entries.length + 2_000 : 2_000);
    const entries: StoredVersion[] = [];
    let complete = true;
    for await (const commit of repo.history(head, { paths: [path], signal })) {
      const change = noteChange(commit);
      if (!change || !historyPath(change.path)) continue;
      entries.push({
        id: "git:" + commit.oid,
        at: toMoment(commit.author.at),
        path: change.path,
        by: authorOf(commit.author),
        message: commit.message ? commit.message.toWellFormed().slice(0, MAX_MESSAGE) : null,
      });
      if (entries.length >= target) {
        complete = false;
        break;
      }
    }
    const result: CachedHistory = { entries, complete };
    lruSet(histories, key, result);
    return result;
  }

  async function loadArrived(repo: GitRepository, head: string, since: string | null, path: string, signal: AbortSignal): Promise<ReadonlySet<string> | null> {
    if (!since) return null;
    const sinceOid = parseOid(since, repo.objectFormat);
    if (!sinceOid || sinceOid === head) return null;
    const key = sinceOid + "\0" + head + "\0" + path;
    const cached = lruGet(arrivals, key);
    if (cached) return cached;
    const arrived = new Set<string>();
    try {
      for await (const commit of repo.history(head, { after: sinceOid, paths: [path], signal })) {
        arrived.add("git:" + commit.oid);
      }
    } catch (error) {
      if (isAbort(error, signal)) throw abortError(signal);
      return null;
    }
    lruSet(arrivals, key, arrived);
    return arrived;
  }

  async function bindingFor(repo: GitRepository, signal: AbortSignal) {
    try {
      return { binding: await options.backupHistory?.binding(root, repo, signal) ?? null, failed: false };
    } catch (error) {
      if (isAbort(error, signal)) throw abortError(signal);
      return { binding: null, failed: true };
    }
  }

  async function tips(repo: GitRepository, binding: string | null, signal: AbortSignal) {
    const [head, backups] = await Promise.allSettled([repo.head(signal), backupHeads(repo, binding, signal)]);
    if (signal.aborted) throw abortError(signal);
    for (const result of [head, backups]) {
      if (result.status === "rejected" && isAbort(result.reason, signal)) throw abortError(signal);
    }
    const tip = head.status === "fulfilled" ? head.value : null;
    const saved = backups.status === "fulfilled" ? backups.value : [];
    const heads = [...new Set(tip ? [tip, ...saved] : saved)];
    if (!heads.length && head.status === "rejected") throw head.reason;
    return { heads, tip, partial: head.status === "rejected" || backups.status === "rejected" };
  }

  async function arrivedSince(repo: GitRepository, head: string, since: string | null, path: string, signal: AbortSignal) {
    if (!since || since.length > 300) return null;
    const previous = since.split(",");
    if (previous.includes(head) || previous.includes("git:" + head)) return null;
    let arrived: Set<string> | undefined;
    for (const before of previous) {
      const added = await loadArrived(repo, head, before, path, signal);
      if (!added) return null;
      if (!arrived) arrived = new Set(added);
      else for (const id of arrived) if (!added.has(id)) arrived.delete(id);
      if (!arrived.size) break;
    }
    return arrived;
  }

  async function reachable(repo: GitRepository, commit: string, heads: readonly string[], signal: AbortSignal) {
    try {
      for (const head of heads) {
        if (head === commit || await repo.mergeBase(commit, head, signal) === commit) return true;
      }
      return false;
    } catch (error) {
      if (isAbort(error, signal)) throw abortError(signal);
      for await (const row of repo.objects([{ oid: commit }], { signal, check: true, allowMissing: true })) {
        if (!row) return false;
      }
      throw error;
    }
  }

  return {
    id: "git",

    async list(path, ask, signal) {
      if (signal.aborted) throw abortError(signal);
      if (!historyPath(path)) return emptyList("empty");
      let repo: GitRepository;
      try {
        repo = await open(signal);
      } catch (error) {
        if (isAbort(error, signal)) throw abortError(signal);
        return emptyList(stateFor(error));
      }
      let safePath: string;
      try {
        safePath = pathOf(path);
      } catch {
        return emptyList("empty");
      }
      const limit = Number.isFinite(ask.most) && ask.most >= 1 ? Math.floor(ask.most) : 50;
      try {
        const { binding, failed } = await bindingFor(repo, signal);
        let position: Position;
        if (ask.after !== null) {
          const saved = lruGet(pages, ask.after);
          if (!saved || saved.path !== safePath || saved.binding !== binding) return emptyList("partial");
          position = saved;
        } else {
          const [current, ignored] = await Promise.all([tips(repo, binding, signal), isIgnored(repo, safePath, signal)]);
          if (ignored) return emptyList("empty");
          position = { ...current, binding, path: safePath, skip: 0 };
        }
        const { heads, tip, skip } = position;
        let partial = failed || position.partial || repo.shallow;
        const versions = new Map<string, Omit<VersionInfo, "source">>();
        const need = skip + limit + 1;
        let more = false;
        const readable: string[] = [];
        for (const head of heads) {
          try {
            const [history, arrived] = await Promise.all([
              loadHistory(repo, head, safePath, need, signal),
              arrivedSince(repo, head, ask.since, safePath, signal),
            ]);
            readable.push(head);
            more ||= !history.complete;
            for (const item of history.entries) {
              const prior = versions.get(item.id);
              if (prior) versions.delete(item.id);
              versions.set(item.id, prior ?? { ...item, isNew: arrived?.has(item.id) ?? false });
            }
          } catch (error) {
            if (isAbort(error, signal)) throw abortError(signal);
            if (heads.length === 1) throw error;
            partial = true;
          }
        }
        if (signal.aborted) throw abortError(signal);
        if (!readable.length) return emptyList(partial ? "unreadable" : "empty");
        const ordered = [...versions.values()];
        ordered.sort((a, b) => b.at.localeCompare(a.at));
        const slice = ordered.slice(skip, skip + limit);
        let next: string | null = null;
        if (slice.length && (more || skip + slice.length < ordered.length)) {
          next = String(++sequence);
          lruSet(pages, next, {
            ...position, heads: readable, tip: tip && readable.includes(tip) ? tip : null, partial, skip: skip + slice.length,
          });
        }
        const mark = "git:" + readable.join(",");
        for (const item of slice) {
          const key = item.id + "\0" + item.path;
          if (listed.size >= 2000) listed.delete(listed.keys().next().value!);
          listed.set(key, readable.length === 1 && readable[0] === tip ? null : binding);
        }
        return {
          state: partial ? "partial" : slice.length ? "ready" : "empty",
          versions: slice, next,
          mark: !partial && mark.length <= 300 ? mark : null,
        };
      } catch (error) {
        if (isAbort(error, signal)) throw abortError(signal);
        resetIfBroken(error);
        return emptyList(stateFor(error));
      }
    },

    async read(versions, signal) {
      if (signal.aborted) throw abortError(signal);
      const out = new Map<string, VersionText>();
      if (!versions.length) return out;
      let repo: GitRepository;
      try {
        repo = await open(signal);
      } catch (error) {
        if (isAbort(error, signal)) throw abortError(signal);
        for (const item of versions) out.set(item.id, { is: "unreadable" });
        return out;
      }
      const { binding, failed } = await bindingFor(repo, signal);
      let current: Awaited<ReturnType<typeof tips>> | undefined;
      const valid: { readonly id: string; readonly oid: string; readonly path: string }[] = [];
      for (const { id, path } of versions) {
        const commit = parseVersionId(id, repo.objectFormat);
        if (!commit || !historyPath(path)) {
          out.set(id, { is: "gone" });
          continue;
        }
        try {
          const seen = listed.get(id + "\0" + path);
          if (seen !== null && seen !== binding) {
            current ??= await tips(repo, binding, signal);
            if (!await reachable(repo, commit, current.heads, signal)) {
              out.set(id, { is: failed || current.partial ? "unreadable" : "gone" });
              continue;
            }
          }
          valid.push({ id, oid: commit, path });
        } catch (error) {
          if (isAbort(error, signal)) throw abortError(signal);
          out.set(id, { is: "unreadable" });
        }
      }
      await readBatch(repo, valid, out, signal);
      return out;
    },

    async authors(lines, signal) {
      if (signal.aborted) throw abortError(signal);
      if (!lines.size) return new Map();
      let repo: GitRepository;
      try {
        repo = await open(signal);
      } catch (error) {
        if (isAbort(error, signal)) throw abortError(signal);
        return new Map();
      }
      try {
        const head = await repo.head(signal);
        if (repo.shallow) return new Map();
        const requested = new Map<string, number[]>();
        const wanted = new Map<string, number[]>();
        for (const [path, numbers] of lines) {
          const unique = [...new Set(numbers)];
          requested.set(path, unique);
          if (unique.length && historyPath(path)) wanted.set(path, unique);
        }
        const out = new Map<string, LineAuthor[]>();
        if (!head || !wanted.size) {
          for (const [path, numbers] of requested) {
            out.set(path, numbers.map(line => ({ line, by: null, at: null })));
          }
          return out;
        }
        const byPath = new Map<string, Map<number, LineAuthor>>();
        for await (const credit of repo.lineAuthors(head, wanted, signal)) {
          let map = byPath.get(credit.path);
          if (!map) {
            map = new Map();
            byPath.set(credit.path, map);
          }
          if (credit.oid && credit.author) {
            const by = authorOf(credit.author);
            const at = credit.author.unusual && credit.author.at === 0 ? null : toMoment(credit.author.at);
            map.set(credit.line, { line: credit.line, by, at });
          } else {
            map.set(credit.line, { line: credit.line, by: null, at: null });
          }
        }
        for (const [path, numbers] of requested) {
          const map = byPath.get(path);
          out.set(path, numbers.map(line => map?.get(line) ?? { line, by: null, at: null }));
        }
        return out;
      } catch (error) {
        if (isAbort(error, signal)) throw abortError(signal);
        resetIfBroken(error);
        return new Map();
      }
    },

    async dispose() {
      if (disposed) return;
      disposed = true;
      life.abort();
      histories.clear();
      arrivals.clear();
      pages.clear();
      listed.clear();
      const repo = opened ?? (opening ? await opening.catch(() => null) : null);
      opened = null;
      opening = null;
      if (repo) await repo.dispose().catch(() => {});
    },
  };
}
