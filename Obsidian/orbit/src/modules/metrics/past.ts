import { excludedFolders, watchedFolders } from "../../contracts/document.ts";
import { days, limits, noteKey, recounted, runCount, type Daily, type DayCount, type GitChange, type GitCommit } from "../../contracts/metrics.ts";
import { vaultHistory, type VaultCommit } from "../../contracts/services.ts";
import { digest, Refusal, type Context, type Day, type Eye, type Of, type Speaker } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { saveDays, type Counting } from "./counting.ts";
import { writingConsent } from "./population.ts";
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

async function privateWriting(eye: Eye, local: Counting, resumed: boolean) {
  if (eye.by.agent) {
    const shared = new Set<string>();
    if (resumed) for (const row of eye.all(days, "shared")) {
      if (!row.day || row.$.made.by?.person !== eye.by.person) continue;
      for (const key of Object.keys(row.notes)) shared.add(row.day + key);
    }
    return (day: Day, key: string) => resumed && !shared.has(day + key);
  }
  const hidden = new Map<string, Day>(), whole = new Set<Day>(), attachments = new Set<Day>();
  const remember = (row: DayCount | Daily) => {
    if (!row.day) return;
    if (row.rest || row.arrived) whole.add(row.day);
    if (row.attachments) attachments.add(row.day);
    for (const key of Object.keys(row.notes)) {
      const first = hidden.get(key);
      if (!first || row.day < first) hidden.set(key, row.day);
    }
  };
  for (const row of eye.all(days)) if (row.$.private) remember(row);
  const pending = await local.counter.ask("pending", {});
  for (const row of pending.rows) if (row.apart) remember(row);
  return (day: Day, key: string) => whole.has(day) || (key === "attachments" ? attachments.has(day) : hidden.has(key) && hidden.get(key)! <= day);
}

function describe(commit: VaultCommit, context: Context, scope: Scope, eye: Eye, hidden: (day: Day, key: string) => boolean, consent: ReturnType<typeof writingConsent>): GitCommit | undefined {
  const team = context.workspace.kind === "team";
  if (!commit.changes.length || team && /^docs\(backup\):/.test(commit.message)) return;
  const { author } = commit;
  const person = !team || author.local ? context.me : author.person ?? null;
  const withheld = team && !(commit.at > consent.after(person));
  if (withheld && (person !== context.me || eye.by.agent)) return;
  const named = typed(commit.message), changes: GitChange[] = [], day = localDay(commit.at) as Day;
  const privateNote = (key: string) => person === context.me && hidden(day, key);
  for (const { path, was, before, after } of commit.changes) {
    const kind = scope.kind(path), attachment = kind === "attachment";
    if (!kind || attachment && (before || was || !after)) continue;
    const note = noteKey(path), old = was ? noteKey(was) : null;
    const apart = withheld || privateNote(attachment ? "attachments" : note) || !!old && privateNote(old)
      || scope.apart(path, eye) || !!was && scope.apart(was, eye);
    if (apart && (person !== context.me || eye.by.agent)) continue;
    changes.push({ note, title: titleOf(path), apart, before, after, was: old, typed: named.has(path), attachment });
  }
  if (changes.length) return {
    id: commit.id, at: commit.at, day, hour: new Date(commit.at).getHours(),
    person, author: person ?? digest(author.email || author.name), assisted: /^Assisted-by:[ \t]*\S/im.test(commit.message), changes,
  };
}

const unread = () => new Refusal("unread", runCount.refuses!.unread!);
const rewritten = (error: unknown) => error === "rewritten" || error instanceof Error && error.message === "rewritten"
  || typeof error === "object" && error && "code" in error && error.code === "rewritten";
const gitKind = (error: unknown) => {
  if (!(error instanceof Error) || error.name !== "GitError") return null;
  const { kind } = error as Error & { readonly kind?: unknown };
  return typeof kind === "string" ? kind : null;
};
const noRepository = new Set(["not-repository", "subfolder", "no-git", "too-old"]);

export async function* countHistory(context: Context, local: Counting | undefined, input: Of<typeof runCount.input>, turn: Eye & Speaker) {
  if (!local || local.reading) throw unread();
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
    if (!context.has(vaultHistory)) { local.history = "none"; return none; }
    const history = context.use(vaultHistory, turn), { signal } = turn, head = await history.head(signal);
    if (!head) { local.history = "none"; return none; }
    await scope.ready;
    const consent = writingConsent(turn);
    const rules = digest(JSON.stringify([2, !!turn.by.agent, [...consent.since].sort(), limits.bulk, Intl.DateTimeFormat().resolvedOptions().timeZone, context.setting(excludedFolders), context.setting(watchedFolders), scope.revision]));
    let after = await counter.ask("past", { rules, again: !!input.again });
    if (after === head) { local.history = "read"; return none; }
    const hidden = await privateWriting(turn, local, consent.since.has(context.me)), commits: GitCommit[] = [];
    async function* collect(tip: string) {
      let walked = 0;
      for await (const commit of history.commits(tip, after, signal)) {
        signal.throwIfAborted();
        const metadata = describe(commit, context, scope, turn, hidden, consent);
        if (metadata) commits.push(metadata);
        if (++walked % 128 === 0) {
          yield report(0, commits.length);
          await context.work.breathe(turn);
        }
      }
    }
    try { yield* collect(head); }
    catch (error) {
      if (!after || !rewritten(error)) throw error;
      commits.length = 0;
      after = null;
      yield* collect(head);
    }
    const { ids, count } = await counter.ask("commits", { commits, reset: !after, head, me: context.me });
    yield report(0, count);
    for (let start = 0; start < ids.length; start += 32) {
      const wanted = ids.slice(start, start + 32), contents: [string, ArrayBuffer | null][] = [], move: ArrayBuffer[] = [];
      for await (const bytes of history.contents(wanted, signal)) {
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
    const visible = turn.by.agent ? rows.filter(row => !row.apart) : rows;
    if (context.workspace.kind === "team" && consent.after(context.me) !== writingConsent(turn).after(context.me)) throw unread();
    await saveDays(turn, visible, () => scope.sharing);
    await counter.ask("publish", { head });
    local.history = "read";
    return { commits: done, days: new Set(visible.map(row => row.day)).size, from };
  } catch (error) {
    const kind = gitKind(error);
    if (kind !== null && noRepository.has(kind)) { local.history = "none"; return none; }
    local.history = "failed";
    throw unread();
  } finally {
    local.reading = null;
    context.emit(recounted, { from: null }, turn);
  }
}
