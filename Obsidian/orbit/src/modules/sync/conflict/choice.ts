import {
  checksum, conflictHelp, conflictReceipts, conflicts, readConflict, resolveFileConflict,
  type ConflictFiles, type ConflictKey, type ConflictLedger, type ConflictVersion,
} from "../../../contracts/conflict.ts";
import type { ManagedNotes } from "../../../contracts/docmodel.ts";
import { accessReads, type AccessReads } from "../../../contracts/access.ts";
import { askingAgain, livePrivacy, transferGuard, type Guard } from "../../../contracts/guard.ts";
import { digest, Refusal, same, type Context, type Eye, type Key, type Of, type Reach, type Values } from "../../../kernel/index.ts";
import { minimalChange } from "../../../shared/markdown/tree.ts";
import { canonical } from "../../../shared/old.ts";
import { sha256 } from "../../../kernel/index.ts";
import { receiptKey } from "./records.ts";
import { alternatives, decoded } from "./review.ts";

type Input = Of<typeof resolveFileConflict.input>;
type Answer = Of<typeof resolveFileConflict.output>;
type Comparison = Of<typeof readConflict.output>;
type Turn = Parameters<Reach<Input, Answer, never>["run"]>[1];
type Receipt = Values<typeof conflictReceipts>;
type Found = Awaited<ReturnType<ConflictLedger["find"]>>;
const stale = () => new Refusal("stale", conflictHelp.changed);
const denied = () => new Refusal("denied", conflictHelp.denied);
const waiting = () => new Refusal("waiting", conflictHelp.waiting);
const busy = () => new Refusal("busy", conflictHelp.busy);
const shared = (key: ConflictKey): key is Key<"conflict"> => key.startsWith("conflict:");

export function choices(context: Context, ledger: ConflictLedger, files: ConflictFiles | undefined) {
  const choosing = new Set<ConflictKey>();
  let guard: Guard | undefined, notes: ManagedNotes | undefined, access: AccessReads | undefined;
  context.defer(context.items(accessReads, items => { access = items.find(item => item.module === "access")?.code; }));
  context.defer(context.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; }));

  async function inspect(found: Found, eye: Eye) {
    const { entry, issue } = found, { path, conflict } = entry;
    const rule = guard, generation = rule?.generation;
    if (!rule || !files) throw waiting();
    const personal = !shared(conflict) || eye.get(conflicts, conflict)?.$.private;
    const check = () => {
      eye.signal.throwIfAborted();
      context.signal.throwIfAborted();
      if (guard !== rule || rule.generation !== generation) throw stale();
      found.check?.();
      const verdict = access?.may({ does: "edit", path }, eye.by);
      if (verdict && !verdict.yes) throw new Refusal("denied", verdict.says);
    };
    const inspectFile = async (name: string) => {
      check();
      let privacy = rule.privacy(name);
      if (privacy === "unknown") {
        privacy = await livePrivacy(rule, name, eye.signal);
        check();
      }
      if (privacy === "unknown") throw new Refusal("denied", askingAgain(conflictHelp.denied));
      if (!personal && privacy !== "shared") throw denied();
      const file = await files.inspect(name, eye.by, eye.signal);
      if (file.bytes && await checksum(file.bytes) !== file.sum) throw stale();
      check();
      return file;
    };
    const copies = new Map<string, ConflictVersion>();
    for (const { copy, sum } of [issue.first, issue.second]) if (copy) {
      if (path === copy.path || !copy.sum || copy.sum !== sum) throw waiting();
      const file = await inspectFile(copy.path);
      if (file.sum === null) throw waiting();
      if (file.sum !== copy.sum) throw stale();
      copies.set(copy.path, file);
    }
    return { seen: await inspectFile(path), copies, check, rule };
  }

  async function compare(found: Found, eye: Eye) {
    const { entry, issue, revision, picks } = found, { conflict, round, path } = entry;
    if (entry.state === "waiting") throw waiting();
    const snapshot = await inspect(found, eye);
    const { seen, copies } = snapshot;
    const { current, options } = await alternatives(issue, seen, copies);
    snapshot.check();
    const receipt = eye.get(conflictReceipts, receiptKey(conflict));
    const prior = receipt && receipt.binding === round && receipt.actor === digest(canonical(eye.by)) ? receipt : undefined;
    const finish = prior && prior.intent.after === seen.sum ? prior.intent : undefined;
    const allowed = finish ? [finish.choice.take] : [...options.keys()];
    const review = finish?.review ?? sha256(canonical([eye.by, conflict, path, round, revision, picks, issue, seen.sum, allowed]));
    const reason = !allowed.length ? conflictHelp.waiting : allowed.length === 1 && allowed[0] === "current" ? conflictHelp.changed : null;
    return { ...snapshot, current, options, allowed, review, reason, finish, prior };
  }

  async function read({ conflict }: Of<typeof readConflict.input>, eye: Eye): Promise<Comparison> {
    const found = await ledger.find(conflict, eye);
    const { entry, issue, picks } = found;
    const paused = { entry, issue, picks, current: null, allowed: [], review: null };
    try {
      if (!eye.may(resolveFileConflict).yes) return { ...paused, reason: conflictHelp.denied };
      const { current, allowed, review, reason } = await compare(found, eye);
      return { entry, issue, picks, current, allowed, review: allowed.length ? review : null, reason };
    } catch (error) {
      if (!(error instanceof Refusal) || !["busy", "waiting", "stale", "denied"].includes(error.code)) throw error;
      return { ...paused, reason: error.says };
    }
  }

  async function settle(input: Input, turn: Turn): Promise<Answer> {
    if (!files) throw waiting();
    const { conflict, take, review } = input;
    const receipt = turn.get(conflictReceipts, receiptKey(conflict));
    if (receipt?.stage === "saved" && receipt.intent.request === turn.key && receipt.intent.review === review &&
        receipt.intent.choice.take === take && receipt.actor === digest(canonical(turn.by))) {
      const { before, after, choice } = receipt.intent;
      if (!shared(conflict)) {
        if (!receipt.binding) throw stale();
        await files.dismissLocal?.(conflict.slice("local-conflict:".length), receipt.binding, turn.signal);
        return { conflict, changed: before !== after, state: "chosen" };
      }
      const row = turn.get(conflicts, conflict);
      if (row && !row.$.open.length && same(row.choice, choice) && same(row.$.last.by, turn.by)) {
        return { conflict, changed: before !== after, state: "chosen" };
      }
    }
    const found = await ledger.find(conflict, turn);
    const { entry: { path, round }, revision } = found;
    const plan = await compare(found, turn);
    const { seen, finish, prior, rule } = plan;
    const check = () => {
      plan.check();
      if (!turn.may(resolveFileConflict, input).yes) throw denied();
    };
    const verify = async (sum: string | null) => {
      check();
      if ((await inspect(found, turn)).seen.sum !== sum) throw stale();
      check();
    };
    check();
    if (review !== plan.review || !plan.allowed.includes(take)) throw stale();
    let intent: Receipt["intent"];
    if (finish) intent = finish;
    else {
      const option = plan.options.get(take);
      if (!option || prior?.stage === "saved" && prior.intent.review === review) throw stale();
      const next = option.bytes;
      const after = next && await checksum(next);
      const request = prior?.intent.review === review ? prior.intent.request ?? turn.key : turn.key;
      intent = { review, choice: { take, selected: option.selected }, before: seen.sum, after, request };
      check();
      await ledger.keep(conflict, { intent, stage: "prepared", binding: round }, turn);
      if (seen.sum !== after) {
        await verify(seen.sum);
        const markdown = /\.md$/i.test(path) && found.issue.kind !== "binary";
        const previous = markdown && decoded(seen.bytes), result = markdown && decoded(next);
        let kept = false, written = false;
        if (previous && result && seen.bytes) {
          if (!notes) throw waiting();
          if (!prior?.guarded || prior.intent.review !== review) {
            await rule.beforeWrite(path, seen.bytes, "merge");
            await ledger.keep(conflict, { intent, stage: "prepared", binding: round, guarded: true }, turn);
          }
          kept = true;
          await verify(seen.sum);
          const release = files.backed?.(path, seen.bytes);
          try {
            await notes.write({
              file: path, undo: "own step", make(now) {
                check();
                if (now.path !== path || now.text !== previous.text) throw stale();
                return [option.change ?? minimalChange(previous.text, result.text)];
              },
            }, { operation: resolveFileConflict, input, turn });
            written = true;
          } catch (error) {
            if (!(error instanceof Refusal) || !["broken", "spills"].includes(error.code)) throw error;
            await verify(seen.sum);
          } finally { release?.(); }
        }
        if (!written && !await files.replace(path, seen, next, turn.by, turn.signal, { guardKept: kept, check })) throw stale();
      }
    }
    await verify(intent.after);
    await ledger.keep(conflict, { intent, stage: "saved", binding: round }, turn);
    const changed = intent.before !== intent.after;
    if (revision !== null && shared(conflict)) {
      await verify(intent.after);
      await ledger.save({ conflict, revision, choice: intent.choice }, turn);
      if (turn.get(conflicts, conflict)?.$.open.length) return { conflict, changed, state: "competing" };
    } else if (revision === null && !shared(conflict)) {
      await files.dismissLocal?.(conflict.slice("local-conflict:".length), round, turn.signal);
    } else throw stale();
    return { conflict, changed, state: "chosen" };
  }

  async function resolve(input: Input, turn: Turn) {
    if (choosing.has(input.conflict)) throw busy();
    choosing.add(input.conflict);
    try { return await settle(input, turn); }
    finally { choosing.delete(input.conflict); }
  }

  return {
    operations: { readConflict: read, resolveFileConflict: { run: resolve } },
    gives: { "sync.conflict-notes": (managed: ManagedNotes) => { notes = managed; } },
  };
}
