import { createHash } from "node:crypto";
import { GitError, type GitProcess } from "./process.ts";
import { decode, diffOptions, Frames, oid, pathOf, raw } from "./format.ts";

export interface ObjectSpec { oid: string; parent?: boolean; path?: string }
export interface Page { path: string; bytes: Uint8Array | null; mode?: "100644" | "100755" }

export function blobId(format: string, bytes: Uint8Array) {
  return createHash(format).update("blob " + bytes.byteLength + "\0").update(bytes).digest("hex");
}

export async function* objects(git: GitProcess, format: string, specs: readonly ObjectSpec[],
  { signal, maxBytes = Infinity, check = false }: { signal?: AbortSignal | undefined; maxBytes?: number; check?: boolean } = {}) {
  git.check(signal);
  if (!specs.length) return;
  if (maxBytes !== Infinity && (!Number.isSafeInteger(maxBytes) || maxBytes < 0)) throw new GitError("invalid-input");
  const requests = specs.map(spec => oid(spec.oid, format) + (spec.parent ? "^" : "") + (spec.path === undefined ? "" : ":" + pathOf(spec.path)));
  const input = requests.join("\0") + "\0";
  const frames = new Frames(git.stream(["cat-file", check ? "--batch-check" : "--batch", "-Z"], { signal, input }));
  try {
    for (const request of requests) {
      git.check(signal);
      const field = await frames.field();
      if (!field) throw new GitError("damaged");
      const header = decode(field);
      if (header === request + " missing") { yield null; continue; }
      const match = /^([a-f0-9]+) (blob|tree|commit|tag) (\d+)$/.exec(header);
      if (!match) throw new GitError("damaged");
      const size = Number(match[3]);
      if (!Number.isSafeInteger(size) || (!check && Math.min(size, maxBytes) > 256 * 1024 * 1024)) throw new GitError("output-limit");
      const bytes = check ? Buffer.alloc(0) : await frames.body(size, maxBytes);
      yield { oid: oid(match[1]!, format), type: match[2]!, size, bytes, truncated: bytes.length < size };
    }
    if (await frames.field()) throw new GitError("damaged");
  } finally { await frames.close(); }
}

export async function* tree(git: GitProcess, id: string, signal?: AbortSignal, paths: string[] = []) {
  const only = Buffer.byteLength(paths.join("\0")) < 16000 ? paths : [];
  const frames = new Frames(git.stream(["--literal-pathspecs", "ls-tree", "-r", "-z", "--full-tree", id, "--", ...only], { signal }));
  try {
    for (let field; (field = await frames.field());) {
      git.check(signal);
      const match = /^(\d{6}) (blob|commit) ([0-9a-f]+)\t(.+)$/s.exec(decode(field));
      if (!match) throw new GitError("damaged");
      yield { path: pathOf(match[4]!), mode: match[1]!, type: match[2]!, oid: oid(match[3]!) };
    }
  } finally { await frames.close(); }
}

export async function* diff(git: GitProcess, base: string, head: string, signal?: AbortSignal) {
  const frames = new Frames(git.stream(["diff", ...diffOptions, base, head, "--"], { signal }));
  try {
    for (let field; (field = await frames.field());) {
      git.check(signal);
      yield await raw(decode(field), frames);
    }
  } finally { await frames.close(); }
}
