import { setImmediate } from "node:timers/promises";
import { GitError, type FailureKind, type GitProcess } from "./process.ts";
import { diff as compare } from "./objects.ts";
import { diffOptions, Frames, oid, pathOf, raw, type Change } from "./format.ts";

export interface HistoryOptions {
  after?: string;
  offset?: number;
  limit?: number;
  firstParent?: boolean;
  paths?: readonly string[];
  lines?: ReadonlyMap<string, readonly number[]>;
  signal?: AbortSignal | undefined;
}

export interface ParentDiff { parent: string | null; changes: Change[] }

export interface Commit {
  oid: string;
  tree: string;
  parents: string[];
  author: { name: string; email: string; at: number; unusual?: true };
  message: string;
  diffs: ParentDiff[];
  credits?: LineCredit[];
}

export type LineCredit = { path: string; line: number } & (
  | { oid: string; author: Commit["author"]; error?: never }
  | { oid: null; author: null; error: FailureKind }
);

function parseHeader(text: string) {
  const split = text.indexOf("\n\n");
  const header = split === -1 ? text : text.slice(0, split);
  const id = /^commit ([a-f0-9]+)(?: \(from ([a-f0-9]+)\))?\ntree ([a-f0-9]+)\n/.exec(header);
  if (!id) throw new GitError("damaged");
  const line = /^author (.*)$/m.exec(header)?.[1] ?? "";
  const author = /^(.*?)\s*<(.*)> (-?\d+)/.exec(line);
  const usual = /^[^<>]+ <[^<>]*> \d+ [+-]\d{4}$/.test(line) && author?.[1];
  const parents = Array.from(header.matchAll(/^parent ([a-f0-9]+)$/gm), match => oid(match[1]!));
  const commit: Commit = {
    oid: oid(id[1]!), tree: oid(id[3]!), parents,
    author: { name: author?.[1] ?? "", email: author?.[2] ?? "", at: Number(author?.[3] ?? 0) * 1000, ...(!usual && { unusual: true as const }) },
    message: split < 0 ? "" : text.slice(split + 2).replace(/^    /gm, "").replace(/\n+$/, ""),
    diffs: (parents.length ? parents : [null]).map(parent => ({ parent, changes: [] })),
  };
  return { commit, from: id[2] ?? parents[0] ?? null };
}

interface Hunk { start: number; add: number; remove: number }

async function lineMap(git: GitProcess, head: string, paths: string[], signal?: AbortSignal) {
  const ranges = new Map<string, Hunk[]>(), failed = new Map<string, FailureKind>();
  const loaded = new Set<string>();
  async function load(names: string[], follow = false): Promise<void> {
    const split = async () => {
      const mid = names.length >> 1;
      await load(names.slice(0, mid));
      await load(names.slice(mid));
    };
    if (names.length > 1 && Buffer.byteLength(names.join("\0")) > (process.platform === "win32" ? 24000 : 96000)) return split();
    let hunks: Hunk[] = [];
    try {
      const frames = new Frames(await git.read(["--literal-pathspecs", "log", "--format=", "--full-history", "--sparse", "--root",
        "--diff-merges=separate", follow ? "-C50%" : "--no-renames", "--submodule=short", "--no-color", "--no-ext-diff",
        "--no-textconv", "--text", "-U0", "--inter-hunk-context=0", "--full-index", head, "--", ...names], { signal }));
      for (let row; (row = frames.field(true, 10));) {
        if (row[0] === 105) {
          const index = /^index ([a-f0-9]+\.\.[a-f0-9]+)/.exec(row.toString());
          if (index) ranges.set(index[1]!, hunks = []);
        } else if (row[0] === 64) {
          const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row.toString());
          if (hunk) hunks.push({ start: Number(hunk[2]), add: Number(hunk[3] ?? 1), remove: Number(hunk[1] ?? 1) });
        }
      }
    } catch (error) {
      if (!(error instanceof GitError) || ["disposed", "cancelled"].includes(error.kind)) throw error;
      if (names.length > 1 && !follow) return split();
      for (const name of names) failed.set(name, error.kind);
    }
    for (const name of names) loaded.add(name);
  }
  if (paths.length) await load(paths);
  return async (edit: Change, line: number, prior: string | null): Promise<number | FailureKind | null> => {
    if (!edit.after) return "invalid-input";
    if (/[\udc80-\udcff]/u.test(edit.path) || (prior && /[\udc80-\udcff]/u.test(prior)) || !edit.mode.startsWith("100")) return "unsupported";
    if (edit.status === "T") return null;
    const key = (edit.before ?? "0".repeat(head.length)) + ".." + edit.after;
    if (prior && edit.oldPath !== edit.path && edit.before !== edit.after && !ranges.has(key)) {
      const pair = edit.oldPath + "\0" + edit.path;
      if (!loaded.has(pair)) {
        await load([edit.oldPath, edit.path], true);
        loaded.add(pair);
      }
    }
    if (!loaded.has(edit.path)) await load([edit.path]);
    const failure = failed.get(edit.path);
    if (failure) return failure;
    if (prior && edit.before === edit.after) return line;
    if (!prior && edit.status !== "A") return null;
    const hunks = ranges.get(key);
    if (!hunks) return "unsupported";
    let delta = 0;
    for (const { start, add, remove } of hunks) {
      if (line < start + (add ? 0 : 1)) break;
      if (line < start + add) return null;
      delta += remove - add;
    }
    return prior ? line + delta : "invalid-input";
  };
}

async function* commits(git: GitProcess, head: string, { after, offset = 0, limit, firstParent, signal, paths, lines }: HistoryOptions) {
  const args = ["--root", "--pretty=raw", ...(firstParent ? ["--first-parent"] : ["--topo-order"]), "--always", "--no-show-signature", "--no-decorate", "--no-notes",
    "--encoding=UTF-8", firstParent ? "--diff-merges=first-parent" : "--diff-merges=separate", ...diffOptions, ...(paths || lines ? ["-M"] : ["-B", "-C50%"]),
    after ? after + ".." + head : head, "--"];
  let yielded = 0;
  for (let size = limit ? Math.min(20480, limit) : 20480; ; ) {
    const batch = limit ? Math.min(size, limit - yielded) : size;
    if (batch <= 0) return;
    let frames: Frames;
    try { frames = new Frames(await git.read(["log", "--skip=" + offset, "-n" + batch, ...args], { signal })); }
    catch (error) {
      if (!(error instanceof GitError && error.kind === "output-limit" && size > 1)) throw error;
      size >>= 1;
      continue;
    }
    let current: Commit | undefined, changes: Change[] = [], count = 0;
    for (let field; (field = frames.field(true));) {
      git.check(signal);
      if (!field.length) continue;
      let token = field.toString();
      if (token.startsWith("commit ")) {
        const pos = token.indexOf("\n:");
        const { commit, from } = parseHeader(pos < 0 ? token : token.slice(0, pos));
        if (current?.oid !== commit.oid) {
          if (current) yield current;
          if (++count % 256 === 0) await setImmediate();
          current = commit;
        }
        const diff = current.diffs.find(diff => diff.parent === from);
        if (!diff) throw new GitError("damaged");
        changes = diff.changes;
        if (pos < 0) continue;
        token = token.slice(pos + 1);
      }
      if (token.startsWith(":") && current) changes.push(raw(token, frames));
      else throw new GitError("unsupported");
    }
    git.check(signal);
    if (current) yield current;
    yielded += count;
    if (limit && yielded >= limit) return;
    if (count < batch) return;
    offset += count;
  }
}

async function refine(git: GitProcess, commit: Commit, wanted: { has(path: string): boolean }, signal?: AbortSignal) {
  for (const diff of commit.diffs) {
    if (!diff.parent || !diff.changes.some(edit => wanted.has(edit.path)) || !diff.changes.some(edit => edit.status === "M")
      || !diff.changes.some(edit => edit.status === "A" || edit.status === "R")) continue;
    diff.changes = [];
    for await (const edit of compare(git, diff.parent, commit.oid, signal)) diff.changes.push(edit);
  }
}

function replaced(changes: Change[]) {
  const rewritten = new Set(changes.filter(edit => edit.status === "M" && edit.similarity !== undefined).map(edit => edit.path));
  return new Set(changes.filter(edit => edit.status === "C" && (edit.similarity ?? 0) >= 75 && rewritten.has(edit.oldPath)).map(edit => edit.oldPath));
}

function previous(change: Change, sources: Set<string>) {
  if (change.status === "A" || (change.status === "C" && !sources.has(change.oldPath))) return null;
  if (change.status === "M" && sources.has(change.path)) return null;
  return change.oldPath;
}

export async function* history(git: GitProcess, head: string, options: HistoryOptions = {}) {
  if (options.offset !== undefined && (!Number.isSafeInteger(options.offset) || options.offset < 0 || options.paths || options.lines)) throw new GitError("invalid-input");
  if (options.after) oid(options.after, head.length === 40 ? "sha1" : "sha256");
  if (options.lines) {
    if (options.after || options.paths) throw new GitError("invalid-input");
    return yield* attributed(git, head, options.lines, false, options.signal);
  }
  if (!options.paths) return yield* commits(git, head, options);
  if (options.firstParent) {
    const targets = new Set(options.paths.map(path => pathOf(path)));
    let yielded = 0;
    const { limit: _limit, ...rest } = options;
    for await (const commit of commits(git, head, rest)) {
      const diff = commit.diffs[0];
      if (!diff) continue;
      const matched = diff.changes.filter(change => targets.has(change.path) || (change.status === "R" && targets.has(change.oldPath)));
      if (!matched.length) continue;
      diff.changes = matched;
      yield commit;
      if (options.limit && ++yielded >= options.limit) return;
    }
    return;
  }
  const pending = new Map([[head, new Set(options.paths.map(path => pathOf(path)))]]);
  for await (const commit of commits(git, head, options)) {
    const names = pending.get(commit.oid);
    if (!names) continue;
    await refine(git, commit, names, options.signal);
    pending.delete(commit.oid);
    let matched = false;
    for (const diff of commit.diffs) {
      const { parent, changes } = diff;
      const selected = changes.filter(change => names.has(change.path));
      diff.changes = selected;
      matched ||= selected.length > 0;
      if (!parent) continue;
      const before = commit.parents.length === 1 ? names : new Set(names);
      const sources = replaced(changes);
      for (const edit of selected) before.delete(edit.path);
      for (const edit of selected) {
        const path = previous(edit, sources);
        if (path !== null) before.add(path);
      }
      const other = pending.get(parent);
      if (other) for (const path of before) other.add(path);
      else if (before.size) pending.set(parent, before);
    }
    if (matched) yield commit;
    if (!pending.size) return;
  }
}

interface Target { path: string; line: number; position: number }
type Lines = Map<string, Target[]>;

function pass(lines: Lines, path: string, target: Target) {
  const list = lines.get(path);
  if (list) list.push(target);
  else lines.set(path, [target]);
}

export async function* lineAuthors(git: GitProcess, head: string, wanted: ReadonlyMap<string, readonly number[]>, signal?: AbortSignal) {
  for await (const commit of attributed(git, head, wanted, true, signal)) {
    for (const credit of commit.credits ?? []) {
      git.check(signal);
      yield credit;
    }
  }
}

async function* attributed(git: GitProcess, head: string, wanted: ReadonlyMap<string, readonly number[]>, stopWhenResolved: boolean, signal?: AbortSignal) {
  git.check(signal);
  const start: Lines = new Map(), invalid: LineCredit[] = [];
  for (const [path, numbers] of wanted) {
    let valid = true;
    try { pathOf(path); } catch { valid = false; }
    for (const line of new Set(numbers)) {
      if (!valid || !Number.isSafeInteger(line) || line < 1) {
        invalid.push({ path, line, oid: null, author: null, error: "invalid-input" });
        continue;
      }
      pass(start, path, { path, line, position: line });
    }
  }
  if (!start.size && !invalid.length && stopWhenResolved) return;
  const previousLine = await lineMap(git, head, [...start.keys()], signal);
  const pending = new Map([[head, start]]);
  for await (const commit of commits(git, head, { signal, lines: wanted })) {
    const lines = pending.get(commit.oid);
    if (!lines) {
      if (!stopWhenResolved) yield commit;
      continue;
    }
    await refine(git, commit, lines, signal);
    const credits = invalid.splice(0);
    pending.delete(commit.oid);
    const inherited = new Map<string, Lines>();
    const diffs = commit.diffs.map(diff => ({ ...diff, sources: replaced(diff.changes), byPath: new Map(diff.changes.map(change => [change.path, change])) }));
    const changed = new Set(diffs.flatMap(diff => [...diff.byPath.keys()]));
    const edits: Lines = new Map();
    for (const path of changed) {
      const targets = lines.get(path);
      if (targets) { edits.set(path, targets); lines.delete(path); }
    }
    if (commit.parents.length) inherited.set(commit.parents[0]!, lines);
    else for (const list of lines.values()) for (const { path, line } of list) credits.push({ path, line, oid: null, author: null, error: "invalid-input" });
    for (const [path, targets] of edits) {
      for (const target of targets) {
        let credited = false;
        for (const { parent, byPath, sources } of diffs) {
          const change = byPath.get(path);
          const oldPath = change ? previous(change, sources) : path;
          const position = change ? await previousLine(change, target.position, oldPath) : target.position;
          if (position === null) continue;
          if (typeof position === "string") {
            credits.push({ path: target.path, line: target.line, oid: null, author: null, error: position });
            credited = true;
            break;
          }
          if (!oldPath || !parent) continue;
          const next = inherited.get(parent) ?? new Map();
          pass(next, oldPath, { ...target, position });
          inherited.set(parent, next);
          credited = true;
          break;
        }
        if (!credited) credits.push({ path: target.path, line: target.line, oid: commit.oid, author: commit.author });
      }
    }
    for (const [parent, next] of inherited) {
      const other = pending.get(parent);
      if (other) {
        for (const [path, targets] of next) for (const target of targets) pass(other, path, target);
      } else if (next.size) pending.set(parent, next);
    }
    if (credits.length) commit.credits = credits;
    yield commit;
    if (!pending.size && stopWhenResolved) return;
  }
  if (pending.size) throw new GitError("damaged");
}
