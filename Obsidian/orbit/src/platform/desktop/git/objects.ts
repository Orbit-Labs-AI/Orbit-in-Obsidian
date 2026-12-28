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
  const directories = new Map<string, Set<string>>();
  const requests = specs.map(spec => {
    const id = oid(spec.oid, format) + (spec.parent ? "^" : "");
    if (spec.path === undefined) return id;
    const path = pathOf(spec.path);
    for (let i = -1; ; ) {
      directories.set(id + ":" + path.slice(0, i + 1), new Set());
      i = path.indexOf("/", i + 1);
      if (i < 0) break;
    }
    return id + ":" + path;
  });
  const input = [...directories.keys()].map(name => "contents " + name + "\0").join("")
    + requests.map(name => (check ? "info " : "contents ") + name + "\0").join("");
  const frames = new Frames(git.stream(["cat-file", "--batch-command", "-Z"], { signal, input, batch: true }));
  async function next(request: string, directory = false) {
    git.check(signal);
    const field = await frames.field();
    if (!field) throw new GitError("damaged");
    const header = decode(field);
    if (header === request + " missing") {
      const end = request.length - Number(directory);
      const cut = Math.max(request.indexOf(":"), request.lastIndexOf("/", end - 1)) + 1;
      const parent = directories.get(request.slice(0, cut));
      if (!parent || cut >= end || parent.has(request.slice(cut))) throw new GitError("damaged");
      return null;
    }
    const match = /^([a-f0-9]+) (blob|tree|commit|tag) (\d+)$/.exec(header);
    if (!match) throw new GitError("damaged");
    const size = Number(match[3]), cap = directory ? size : check ? 0 : Math.min(size, maxBytes);
    if (!Number.isSafeInteger(size) || cap > 256 * 1024 * 1024) throw new GitError("output-limit");
    const bytes = check && !directory ? Buffer.alloc(0) : await frames.body(size, cap);
    return { oid: oid(match[1]!, format), type: match[2]!, size, bytes, truncated: bytes.length < size };
  }
  try {
    for (const [name, entries] of directories) {
      const dir = await next(name, true);
      if (!dir) continue;
      if (dir.type !== "tree") throw new GitError("damaged");
      const tree = dir.bytes;
      for (let pos = 0; pos < tree.length;) {
        const space = tree.indexOf(32, pos), zero = tree.indexOf(0, pos);
        if (space <= pos || zero <= space) throw new GitError("damaged");
        const entry = tree.toString("utf8", space + 1, zero);
        entries.add(entry);
        if (tree[pos] === 52) entries.add(entry + "/");
        pos = zero + 1 + dir.oid.length / 2;
        if (pos > tree.length) throw new GitError("damaged");
      }
    }
    for (const request of requests) yield await next(request);
    if (await frames.field()) throw new GitError("damaged");
  } finally { await frames.close(); }
}

export async function* tree(git: GitProcess, id: string, signal?: AbortSignal, paths: string[] = []) {
  const only = Buffer.byteLength(paths.join("\0")) < 16000 ? paths : [];
  const frames = new Frames(git.stream(["--literal-pathspecs", "ls-tree", "-r", "-z", "--full-tree", id, "--", ...only], { signal, walk: true }));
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
  const frames = new Frames(git.stream(["diff", ...diffOptions, base, head, "--"], { signal, walk: true }));
  try {
    for (let field; (field = await frames.field());) {
      git.check(signal);
      yield await raw(decode(field), frames);
    }
  } finally { await frames.close(); }
}
