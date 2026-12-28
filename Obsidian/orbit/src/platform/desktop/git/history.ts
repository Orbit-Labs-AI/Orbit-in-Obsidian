import { setImmediate } from "node:timers/promises";
import { GitError, type GitProcess } from "./process.ts";
import { diffOptions, Frames, oid, pathOf, raw, type Change } from "./format.ts";

export interface HistoryOptions {
  after?: string;
  paths?: readonly string[];
  hunks?: boolean;
  lines?: ReadonlyMap<string, readonly number[]>;
  signal?: AbortSignal | undefined;
}

export interface Hunk { oldStart: number; oldCount: number; start: number; count: number }
export interface Edit extends Change { hunks?: Hunk[]; binary?: boolean }
export interface ParentDiff { parent: string | null; changes: Edit[] }

export interface Commit {
  oid: string;
  tree: string;
  parents: string[];
  author: { name: string; email: string; at: number };
  message: string;
  diffs: ParentDiff[];
  credits?: LineCredit[];
}

export interface LineCredit { path: string; line: number; oid: string; author: Commit["author"] }

function parseHeader(text: string) {
  const split = text.indexOf("\n\n");
  const header = split === -1 ? text : text.slice(0, split);
  const id = /^commit ([a-f0-9]+)(?: \(from ([a-f0-9]+)\))?\ntree ([a-f0-9]+)\n/.exec(header);
  const author = /^author (.*) <([^>]*)> (\d+) [+-]\d{4}$/m.exec(header);
  if (!id || !author) throw new GitError("damaged");
  const parents = Array.from(header.matchAll(/^parent ([a-f0-9]+)$/gm), match => oid(match[1]!));
  const commit: Commit = {
    oid: oid(id[1]!), tree: oid(id[3]!), parents,
    author: { name: author[1]!, email: author[2]!, at: Number(author[3]) * 1000 },
    message: split < 0 ? "" : text.slice(split + 2).replace(/^    /gm, "").replace(/\n+$/, ""),
    diffs: (parents.length ? parents : [null]).map(parent => ({ parent, changes: [] })),
  };
  return { commit, from: id[2] ?? parents[0] ?? null };
}

function attachHunks(patch: string, changes: Edit[]) {
  const parts = patch.split(/^diff --git /m);
  if (parts.shift() !== "" || parts.length !== changes.length) throw new GitError("unsupported");
  for (const [index, part] of parts.entries()) {
    const change = changes[index]!;
    change.binary = /^Binary files /m.test(part);
    change.hunks = Array.from(part.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm), m => ({
      oldStart: Number(m[1]), oldCount: Number(m[2] ?? 1), start: Number(m[3]), count: Number(m[4] ?? 1),
    }));
  }
}

async function* commits(git: GitProcess, head: string, { after, hunks, signal }: HistoryOptions) {
  const args = ["log", "--pretty=raw", "--topo-order", "--always", "--no-show-signature", "--no-decorate", "--no-notes",
    "--encoding=UTF-8", "--diff-merges=separate", ...diffOptions, ...(hunks ? ["-p", "-U0", "--inter-hunk-context=0"] : []),
    after ? after + ".." + head : head, "--"];
  const frames = new Frames(git.stream(args, { signal }));
  let current: Commit | undefined, changes: Edit[] = [], count = 0;
  try {
    for (let field; (field = await frames.field(true));) {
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
      if (token.startsWith(":") && current) changes.push(await raw(token, frames));
      else if (hunks && token.startsWith("diff --git ")) attachHunks(token, changes);
      else throw new GitError("unsupported");
    }
    git.check(signal);
    if (current) yield current;
  } finally { await frames.close(); }
}

function replaced(changes: Edit[]) {
  return new Set(changes.filter(edit => edit.status === "C" && (edit.similarity ?? 0) >= 75).map(edit => edit.oldPath));
}

function previous(change: Edit, sources: Set<string>) {
  if (change.status === "A" || (change.status === "C" && !sources.has(change.oldPath))) return null;
  if (change.status === "M" && sources.has(change.path)) return null;
  return change.oldPath;
}

export async function* history(git: GitProcess, head: string, options: HistoryOptions = {}) {
  if (options.after) oid(options.after, head.length === 40 ? "sha1" : "sha256");
  if (options.lines) {
    if (options.after || options.paths) throw new GitError("invalid-input");
    return yield* attributed(git, head, options.lines, false, options.signal);
  }
  if (!options.paths) return yield* commits(git, head, options);
  const pending = new Map([[head, new Set(options.paths.map(pathOf))]]);
  for await (const commit of commits(git, head, options)) {
    const names = pending.get(commit.oid);
    if (!names) continue;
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

function beforeLine(position: number, edit: Edit) {
  if (edit.binary) throw new GitError("unsupported");
  let delta = 0;
  for (const hunk of edit.hunks ?? []) {
    const start = hunk.start + (hunk.count === 0 ? 1 : 0);
    if (position < start) break;
    if (position < start + hunk.count) return null;
    delta += hunk.oldCount - hunk.count;
  }
  return position + delta;
}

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
  const start: Lines = new Map();
  for (const [path, numbers] of wanted) {
    pathOf(path);
    for (const line of new Set(numbers)) {
      if (!Number.isSafeInteger(line) || line < 1) throw new GitError("invalid-input");
      pass(start, path, { path, line, position: line });
    }
  }
  if (!start.size && stopWhenResolved) return;
  const pending = new Map([[head, start]]);
  for await (const commit of commits(git, head, { hunks: true, signal })) {
    const lines = pending.get(commit.oid);
    if (!lines) {
      if (!stopWhenResolved) yield commit;
      continue;
    }
    const credits: LineCredit[] = [];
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
    else if (lines.size) throw new GitError("invalid-input");
    for (const [path, targets] of edits) {
      for (const target of targets) {
        let credited = false;
        for (const { parent, byPath, sources } of diffs) {
          const change = byPath.get(path);
          if (change?.status === "D") throw new GitError("invalid-input");
          const position = change ? beforeLine(target.position, change) : target.position;
          if (position === null) continue;
          const oldPath = change ? previous(change, sources) : path;
          if (!parent || !oldPath) throw new GitError("invalid-input");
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
