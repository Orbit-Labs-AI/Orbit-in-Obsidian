import { excludedFolders, watchedFolders } from "../../contracts/document.ts";
import { limits, noteKey, recounted, runCount, type GitChange, type GitCommit } from "../../contracts/metrics.ts";
import { vaultHistory, type VaultCommit } from "../../contracts/services.ts";
import { digest, Refusal, type Context, type Day, type Eye, type Of, type Speaker } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { saveDays, type Counting } from "./counting.ts";
import { titleOf, type Scope } from "./scope.ts";

function typed(message: string) {
  const paths = new Set<string>();
  for (const line of message.split("\n")) {
    const match = /^Orbit-Editing: [0-9a-f]{12} ([^\s#]+)(?:#\S*)?$/.exec(line.trim());
    if (!match) continue;
    try { paths.add(decodeURIComponent(match[1]!)); }
    catch { continue; }
  }
  return paths;
}

function describe(commit: VaultCommit, context: Context, scope: Scope, eye: Eye): GitCommit | undefined {
  const team = context.workspace.kind === "team";
  if (!commit.changes.length || team && /^docs\(backup\):/.test(commit.message)) return;
  const author: VaultCommit["author"] & { person?: string; local?: boolean } = commit.author;
  const person = !team || author.local ? context.me : author.person ?? null;
  const named = typed(commit.message), changes: GitChange[] = [];
  for (const { path, was, before, after } of commit.changes) {
    const kind = scope.kind(path), attachment = kind === "attachment";
    if (!kind || attachment && (before || was || !after)) continue;
    const apart = scope.apart(path, eye) || !!was && scope.apart(was, eye);
    if (apart && person !== context.me) continue;
    changes.push({ note: noteKey(path), title: titleOf(path), apart, before, after, was: was ? noteKey(was) : null, typed: named.has(path), attachment });
  }
  if (changes.length) return {
    id: commit.id, at: commit.at, day: localDay(commit.at) as Day, hour: new Date(commit.at).getHours(),
    person, author: person ?? digest(author.email || author.name), assisted: /^Assisted-by:[ \t]*\S/im.test(commit.message), changes,
  };
}

const unread = () => new Refusal("unread", runCount.refuses!.unread!);
const rewritten = (error: unknown) => error === "rewritten" || error instanceof Error && error.message === "rewritten"
  || typeof error === "object" && error && "code" in error && error.code === "rewritten";

export async function* countHistory(context: Context, local: Counting | undefined, input: Of<typeof runCount.input>, turn: Eye & Speaker) {
  if (!local || local.reading || !turn.readPrivate()) throw unread();
  const { counter, scope } = local;
  const report = (done: number, all: number) => {
    local.reading = { done, all };
    context.emit(recounted, { from: null }, turn);
    return local.reading;
  };
  const none = { commits: 0, days: 0, from: null };
  local.history = "reading";
  report(0, 0);
  try {
    const history = context.use(vaultHistory, turn), { signal } = turn, head = await history.head(signal);
    if (!head) { local.history = "none"; return none; }
    const rules = digest(JSON.stringify([1, limits.bulk, Intl.DateTimeFormat().resolvedOptions().timeZone, context.setting(excludedFolders), context.setting(watchedFolders), scope.revision]));
    let after = await counter.ask("past", { rules, again: !!input.again });
    if (after === head) { local.history = "read"; return none; }
    const commits: GitCommit[] = [];
    const collect = async () => {
      for await (const commit of await history.commits(head, after, signal)) {
        signal.throwIfAborted();
        const metadata = describe(commit, context, scope, turn);
        if (metadata) commits.push(metadata);
        if (commits.length && commits.length % 128 === 0) await context.work.breathe(turn);
      }
    };
    try { await collect(); }
    catch (error) {
      if (!after || !rewritten(error)) throw error;
      commits.length = 0;
      after = null;
      await collect();
    }
    const { ids, count } = await counter.ask("commits", { commits, reset: !after, head, me: context.me });
    yield report(0, count);
    for (let start = 0; start < ids.length; start += 1024) {
      const wanted = ids.slice(start, start + 1024), contents: [string, ArrayBuffer | null][] = [], move: ArrayBuffer[] = [];
      for await (const bytes of await history.contents(wanted, signal)) {
        signal.throwIfAborted();
        const buffer = bytes && bytes.byteLength <= 1_048_576 ? Uint8Array.from(bytes).buffer : null;
        if (buffer) move.push(buffer);
        contents.push([wanted[contents.length]!, buffer]);
      }
      if (contents.length !== wanted.length) throw unread();
      const done = await counter.ask("contents", { contents }, move);
      yield report(done, count);
    }
    const { rows, done, from } = await counter.ask("finish", {});
    signal.throwIfAborted();
    await saveDays(turn, rows, () => scope.sharing);
    await counter.ask("publish", { head });
    local.history = "read";
    return { commits: done, days: new Set(rows.map(row => row.day)).size, from };
  } catch {
    local.history = "failed";
    throw unread();
  } finally {
    local.reading = null;
    context.emit(recounted, { from: null }, turn);
  }
}
