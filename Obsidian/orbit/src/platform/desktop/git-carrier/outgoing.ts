import { isUtf8 } from "node:buffer";
import type { Guard } from "../../../contracts/guard.ts";
import type { HeldWhy } from "../../../contracts/sync.ts";
import { GitError, type GitRepository, type Page } from "../git/index.ts";
import { fileIssue, type Folder } from "./folder.ts";
import { isPrivate, most, neverMoves } from "./left-out.ts";

export function revisions(repo: SourceFiles["repo"], signal: AbortSignal, path: string, before: string | null | undefined, after: string | null | undefined, folder?: Folder) {
  const read = async (oid: string) => {
    for await (const blob of repo.objects([{ oid }], { signal, maxBytes: 2_000_000 }))
      return blob && isUtf8(blob.bytes) ? blob.bytes.toString() : null;
    return null;
  };
  return {
    ...(before && { previous: before }),
    ...(/\.md$/i.test(path) && before && {
      before: () => read(before),
      ...(after && { after: async () => {
        if (!folder) return read(after);
        const bytes = await folder.frozen(path);
        return bytes && bytes.length <= 2_000_000 && isUtf8(bytes) ? bytes.toString() : null;
      } }),
    }),
  };
}

export interface SourceFiles {
  readonly repo: GitRepository;
  readonly folder: Folder;
  readonly excludes?: string | undefined;
  readonly ignoreCase?: boolean | undefined;
}

export async function retiredBlobs(repo: Pick<GitRepository, "tree">, tip: string, wanted: ReadonlySet<string>, signal: AbortSignal) {
  const tracked = new Map<string, string>(), paths = [...wanted];
  for (let i = 0; i < paths.length; i += 100) {
    for await (const { path, mode, oid } of repo.tree(tip, signal, paths.slice(i, i + 100))) {
      if (mode === "100644" && wanted.has(path)) tracked.set(path, oid);
    }
  }
  return tracked;
}

export class Spellings {
  readonly #names = new Map<string, string | null>();
  #conflict = false;

  add(paths: Iterable<string>) {
    for (const path of paths) {
      for (let end = path.length; end > 0; end = path.lastIndexOf("/", end - 1)) {
        const key = path.slice(0, end).normalize("NFC").toLowerCase(), spelling = path.slice(0, end + 1);
        const other = this.#names.get(key);
        if (other === spelling) break;
        if (other !== undefined) this.#conflict = true;
        this.#names.set(key, other === undefined ? spelling : null);
      }
    }
  }

  conflicts(path: string) {
    if (!this.#conflict) return false;
    for (let end = path.length; end > 0; end = path.lastIndexOf("/", end - 1)) {
      if (this.#names.get(path.slice(0, end).normalize("NFC").toLowerCase()) === null) return true;
    }
    return false;
  }
}

export async function pathIssue(folder: Folder, path: string, linked: boolean): Promise<HeldWhy | null> {
  const blocked = folder.blocked.get(path) ?? neverMoves(path);
  if (blocked) return blocked;
  if (linked) return "type-off";
  if ((folder.files.get(path)?.bytes ?? 0) > most) return "too-large";
  try { return await folder.eligible(path) ? null : "name"; }
  catch (error) { return fileIssue(error); }
}

export async function ignoredPaths({ repo, folder, excludes, ignoreCase }: SourceFiles, paths: string[], rules: ReadonlyMap<string, string>, signal: AbortSignal) {
  try {
    return new Set(await repo.ignored(paths, { signal, noIndex: true, excludes, ignoreCase }, folder.matches(rules) ? undefined : rules));
  } catch (error) {
    if (error instanceof GitError && ["failed", "unsupported", "submodule"].includes(error.kind)) return null;
    throw error;
  }
}

export function shareIssue(path: string, ignored: boolean | null, guard?: Guard): HeldWhy | null {
  if (isPrivate(path)) return "private";
  if (ignored === null) return "unknown";
  if (ignored) return "excluded";
  return guard && guard.privacy(path, false) !== "shared" ? "unknown" : null;
}

export async function reversions({ repo, folder }: SourceFiles, tip: string | null, paths: string[], limit: number, signal: AbortSignal) {
  const earlier = new Set<string>();
  if (tip && paths.length > limit) for await (const commit of repo.history(tip, { paths, signal })) {
    for (const diff of commit.diffs) for (const { path, before } of diff.changes) if (before === folder.files.get(path)?.oid) earlier.add(path);
  }
  return earlier;
}

export class Conversions {
  readonly #endings = new Map<string | undefined, Set<string>>();

  async inspect(repo: GitRepository, paths: string[], sources: readonly string[], signal: AbortSignal) {
    const groups = await Promise.all([undefined, ...sources].map(source => {
      const names = this.#endings.get(source) ?? new Set<string>();
      this.#endings.set(source, names);
      return repo.converted(paths, signal, source, names);
    }));
    return new Set(groups.flatMap(names => [...names]));
  }

  async changes(repo: GitRepository, path: string, bytes: Uint8Array, signal: AbortSignal) {
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
    if (buffer.length < 1024 && buffer.toString("latin1").startsWith("version https://git-lfs.github.com/spec/")) return true;
    for (const [source, names] of this.#endings) if (names.has(path)) {
      if (!buffer.includes("\r\n")) return false;
      if (await repo.normalizes(path, bytes, signal, source)) return true;
    }
    return false;
  }
}

export const empty = (bytes: Buffer) => !bytes.length || bytes.subarray(-16).every(byte => !byte)
  || (bytes.length <= 65_536 && !bytes.toString().replace(/^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\n)?---[ \t]*(?:\r?\n|$)/, "").trim());

export async function freezeBatch(
  { repo, folder }: SourceFiles, conversions: Conversions, paths: readonly string[], offset: number,
  held: Map<string, HeldWhy>, protect: (path: string) => boolean, signal: AbortSignal,
  omit?: (path: string, bytes: Uint8Array) => Promise<boolean>,
) {
  const pages: Page[] = [];
  let size = 0;
  while (offset < paths.length && pages.length < 5000) {
    signal.throwIfAborted();
    const path = paths[offset]!;
    const length = folder.files.get(path)?.bytes ?? 0;
    if (pages.length && size + length > 64 * 1024 * 1024) break;
    offset++;
    if (length > most) { held.set(path, "too-large"); continue; }
    let bytes;
    try { bytes = await folder.frozen(path); }
    catch (error) { held.set(path, fileIssue(error)); continue; }
    if (bytes && await conversions.changes(repo, path, bytes, signal)) held.set(path, "type-off");
    else if (bytes && protect(path) && empty(bytes)) held.set(path, "emptied");
    else if (!bytes || !omit || !await omit(path, bytes)) { pages.push({ path, bytes }); size += bytes?.length ?? 0; }
  }
  return { pages, offset };
}

export async function unchanged(folder: Folder, paths: string[], signal: AbortSignal, touched?: ReadonlySet<string>, history?: string[]) {
  signal.throwIfAborted();
  if (!await folder.unchangedRules(history ? paths.concat(history) : paths)) return { changed: "rules" } as const;
  for (const path of paths) {
    signal.throwIfAborted();
    if (touched?.has(path) || !await folder.unchanged(path)) return { changed: "file", path } as const;
  }
  return null;
}

export function commitTitle(kind: "sync" | "backup", at: number, paths: readonly string[]) {
  const date = new Date(at), offset = -date.getTimezoneOffset(), minutes = Math.abs(offset);
  const pad = (number: number) => String(number).padStart(2, "0");
  const zone = (offset < 0 ? "-" : "+") + pad(Math.floor(minutes / 60)) + ":" + pad(minutes % 60);
  const local = new Date(at + offset * 60_000).toISOString().slice(0, 19).replace("T", " ");
  const title = `docs(${kind}): ${local} ${zone} · ${paths.length} ${paths.length === 1 ? "file" : "files"}`;
  if (kind === "sync") return title;
  const notes = paths.filter(path => /\.md$/i.test(path)).slice(0, 3)
    .map(path => path.slice(path.lastIndexOf("/") + 1, -3).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").trim()).filter(Boolean);
  const names = notes.join(", ");
  return names && names.length <= 200 ? title + ": " + names : title;
}
