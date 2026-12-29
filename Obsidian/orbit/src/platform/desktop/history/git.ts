import { isUtf8 } from "node:buffer";
import { GitError, openGit, type Commit, type GitRepository } from "../git/index.ts";
import { oid, pathOf } from "../git/format.ts";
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

function parseCursor(after: string, format: "sha1" | "sha256"): { readonly head: string; readonly skip: number } | null {
  const cut = after.indexOf(":");
  if (cut < 0) return null;
  const head = parseOid(after.slice(0, cut), format);
  const skip = Number(after.slice(cut + 1));
  if (!head || !Number.isSafeInteger(skip) || skip < 0) return null;
  return { head, skip };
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
      if (!change) continue;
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

  return {
    id: "git",

    async list(path, ask, signal) {
      if (signal.aborted) throw abortError(signal);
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
        let head: string;
        let skip = 0;
        if (ask.after !== null) {
          const cursor = parseCursor(ask.after, repo.objectFormat);
          if (!cursor) {
            const tip = await repo.head(signal);
            return emptyList("empty", tip ? "git:" + tip : null);
          }
          head = cursor.head;
          skip = cursor.skip;
        } else {
          const [tip, ignored] = await Promise.all([repo.head(signal), isIgnored(repo, safePath, signal)]);
          if (!tip || ignored) return emptyList("empty");
          head = tip;
        }
        const need = skip + limit + 1;
        const [history, arrived] = await Promise.all([
          loadHistory(repo, head, safePath, need, signal),
          loadArrived(repo, head, ask.since, safePath, signal),
        ]);
        const slice = history.entries.slice(skip, skip + limit);
        const hasMore = history.entries.length > skip + limit || !history.complete;
        const mark = "git:" + head;
        if (!slice.length && skip === 0) return emptyList("empty", mark);
        return {
          state: repo.shallow ? "partial" : "ready",
          versions: slice.map(item => ({ ...item, isNew: arrived ? arrived.has(item.id) : false })),
          next: hasMore ? head + ":" + (skip + slice.length) : null,
          mark: repo.shallow ? null : mark,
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
      const valid: { readonly id: string; readonly oid: string; readonly path: string }[] = [];
      for (const item of versions) {
        const commitOid = parseVersionId(item.id, repo.objectFormat);
        let safePath: string | null = null;
        if (commitOid) {
          try { safePath = pathOf(item.path); } catch { safePath = null; }
        }
        if (!commitOid || !safePath) out.set(item.id, { is: "gone" });
        else valid.push({ id: item.id, oid: commitOid, path: safePath });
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
          if (unique.length) wanted.set(path, unique);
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
      const repo = opened ?? (opening ? await opening.catch(() => null) : null);
      opened = null;
      opening = null;
      if (repo) await repo.dispose().catch(() => {});
    },
  };
}
