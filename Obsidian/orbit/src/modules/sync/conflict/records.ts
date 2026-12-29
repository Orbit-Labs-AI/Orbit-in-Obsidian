import { recordRule, type Actor } from "../../../contracts/access.ts";
import {
  conflictHelp, conflictLimits, conflictReceipts, conflicts, keepConflictReceipt, oldConflictWriter, recordConflict,
  type ConflictChoice, type ConflictEntry, type ConflictFiles, type ConflictIssue, type ConflictKey, type ConflictLedger, type ConflictUpdate,
} from "../../../contracts/conflict.ts";
import { fileRegister, registeredFiles, type FileRegister } from "../../../contracts/document.ts";
import { transferGuard, type Guard } from "../../../contracts/guard.ts";
import {
  digest, files, Refusal, same, type By, type Context, type Eye, type Key, type Look, type Rec, type Revision, type Speaker, type Stamp, type Tx, type Values,
} from "../../../kernel/index.ts";
import { canonical, compare, oneLine, plain, shorten } from "../../../shared/old.ts";
import { legacyConflict } from "./legacy.ts";

type Row = Rec<typeof conflicts>;
type Receipt = Values<typeof conflictReceipts>;
type Found = Awaited<ReturnType<ConflictLedger["find"]>>;
type Proposal = ConflictUpdate | { conflict: ConflictKey; receipt: Receipt; binding: string; previous: Revision | undefined };
type Local = { key: Key<"local-conflict">; entry: ConflictEntry; issue?: ConflictIssue; binding: string };
const denied = () => new Refusal("denied", conflictHelp.denied);
const stale = () => new Refusal("stale", conflictHelp.changed);
const waiting = () => new Refusal("waiting", conflictHelp.waiting);
const shared = (key: ConflictKey): key is Key<"conflict"> => key.startsWith("conflict:");
const sameActor = (a: By, b: By) => a.person === b.person && same(a.agent, b.agent);
const approved = new WeakMap<ConflictChoice, (actor: Actor, before: Row) => boolean>();
export const conflictRule = recordRule(conflicts, (change, actor) => {
  if (change.is === "create" && !change.set.choice && change.set.path && change.set.issue) return { yes: true };
  if (change.is === "change" && change.field === "choice" && change.new &&
      approved.get(change.new)?.(actor, change.before)) return { yes: true };
  return { yes: false, code: "denied", says: conflictHelp.denied };
});

function evidence(issue: ConflictIssue) {
  const { first, second, anchor } = issue;
  const at = [first.by.at, second.by.at].filter(value => value !== null).sort().at(-1) ?? null;
  const excerpt = anchor?.quote || first.words || second.words || "";
  return { kind: issue.kind, at, preview: shorten(oneLine(excerpt), conflictLimits.line) };
}

function alternatives(row: Row, eye: Look, solo: boolean) {
  const picks: Found["picks"][number][] = [];
  function add(choice: ConflictChoice, stamp: Stamp | null) {
    picks.push({ choice, by: { person: solo ? null : stamp?.by?.person ?? null, device: stamp?.device ?? null, at: stamp?.at ?? null } });
  }
  if (row.choice) add(row.choice, eye.wrote(conflicts, row.key, "choice"));
  for (const open of row.$.open) {
    if (open.is !== "other-value" || open.field !== "choice") return;
    const read = conflicts.fields.choice.check(open.value);
    if (!read.ok || !read.value || picks.length >= conflictLimits.page) return;
    add(read.value, open.wrote);
  }
  return picks;
}

function round(row: Row, path: string) {
  return digest(canonical([row.$.revision, path]));
}

export function records(context: Context, source: Pick<ConflictFiles, "local">) {
  const solo = context.workspace.kind === "solo";
  const vault = context.has(files) ? context.use(files) : undefined;
  let guard: Guard | undefined, register: FileRegister | undefined;
  context.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  context.items(fileRegister, items => { register = items.find(item => item.module === "document")?.code; });

  function place(row: Pick<Row, "path" | "issue">, eye: Look, personal: boolean) {
    const { file, first, second } = row.issue;
    if (personal && (eye.by.agent || eye.by.person !== context.me)) return;
    const state = file && register?.about(file);
    if (file && (!state || state.is === "unknown" || !eye.get(registeredFiles, file))) return;
    const path = state && state.is !== "unknown" && state.path || row.path;
    for (const p of [row.path, path, first.copy?.path, second.copy?.path]) {
      if (p === undefined) continue;
      const privacy = guard?.privacy(p);
      if (!privacy || privacy === "unknown" || !personal && privacy !== "shared") return;
    }
    if (state && state.is !== "unknown" && (state.private && !personal || state.key !== file && !eye.get(registeredFiles, state.key))) return;
    const here = file ? state && (state.is === "here" || state.is === "deleted" && row.issue.kind === "deleted" && !register?.keyOf(path))
      : !register?.keyOf(path);
    const missing = [first, second].some(({ copy }) => copy && (!copy.sum || !vault?.get(copy.path)));
    return { path, ready: !!here && !missing };
  }

  const localOwner = (by: By) => by.person === context.me && !by.agent;
  async function local({ by, signal }: Pick<Speaker, "by" | "signal">): Promise<Local[]> {
    if (!localOwner(by)) return [];
    const entries: Local[] = [];
    for (const raw of await source.local(signal)) {
      signal.throwIfAborted();
      const old = legacyConflict(raw), binding = digest(raw);
      const key: Local["key"] = `local-conflict:${old?.id ?? binding}`;
      const entry: ConflictEntry = old
        ? { conflict: key, path: old.path, ...evidence(old.issue), round: binding, state: "open" }
        : { conflict: key, path: "", kind: "special", at: null, preview: context.say(conflictHelp.waiting), round: binding, state: "waiting" };
      entries.push({ key, entry, binding, ...(old && { issue: old.issue }) });
    }
    return entries;
  }

  function visible(row: Row, eye: Look): Found | undefined {
    if (row.choice && !row.$.open.length) return;
    const target = place(row, eye, row.$.private);
    if (!target) return;
    const picks = alternatives(row, eye, solo);
    const stamp = round(row, target.path);
    const receipt = eye.get(conflictReceipts, row.key);
    const state = !target.ready || !picks ? "waiting" : picks.length ? "competing" : receipt?.binding === stamp ? "retry" : "open";
    const entry: ConflictEntry = { conflict: row.key, path: target.path, ...evidence(row.issue), round: stamp, state };
    const hideName = (side: ConflictIssue["first"]) => ({ ...side, by: { ...side.by, person: null } });
    const issue = solo ? { ...row.issue, first: hideName(row.issue.first), second: hideName(row.issue.second) } : row.issue;
    return { entry, issue, revision: row.$.revision, picks: picks ?? [] };
  }

  function draft(one: Local, eye: Look) {
    const kept = eye.get(conflictReceipts, one.key);
    if (!kept || kept.binding !== one.binding) return one.entry;
    if (kept.stage !== "saved") return { ...one.entry, state: "retry" as const };
  }

  const list = async ({ path, offset = 0 }: Parameters<ConflictLedger["list"]>[0], eye: Eye, onlyMine = false) => {
    const entries: ConflictEntry[] = [];
    for (const one of await local(eye)) {
      const entry = draft(one, eye);
      if (entry && (path === undefined || path === entry.path)) entries.push(entry);
    }
    for (const row of eye.all(conflicts, localOwner(eye.by) ? undefined : "shared")) {
      if (onlyMine && !solo && !row.$.private && ![row.issue.first, row.issue.second].some(side => side.by.person === eye.by.person)) continue;
      const found = visible(row, eye);
      if (found && (path === undefined || path === found.entry.path)) entries.push(found.entry);
    }
    entries.sort((a, b) => compare(b.at ?? "", a.at ?? "") || compare(a.conflict, b.conflict));
    return { entries: entries.slice(offset, offset + conflictLimits.page), total: entries.length };
  };

  const find: ConflictLedger["find"] = async (key, eye) => {
    if (shared(key)) {
      const row = eye.get(conflicts, key);
      const found = row && visible(row, eye);
      if (!found) throw denied();
      return found;
    }
    const one = (await local(eye)).find(entry => entry.key === key);
    if (!one) throw denied();
    const entry = draft(one, eye);
    if (!entry || !one.issue) throw waiting();
    return { entry, issue: one.issue, picks: [], revision: null };
  };

  const pending = new WeakMap<object, { by: By; proposal: Proposal }>();
  function proposed(tx: Tx, input: { conflict: ConflictKey }) {
    const request = pending.get(input);
    if (!request || !sameActor(tx.by, request.by) || request.proposal.conflict !== input.conflict) throw denied();
    return request.proposal;
  }

  function record(tx: Tx, input: { conflict: Key<"conflict"> }) {
    const update = proposed(tx, input);
    if ("receipt" in update) throw denied();
    const row = tx.visible.get(conflicts, input.conflict);
    if ("issue" in update) {
      if (!place(update, tx.visible, false)) throw denied();
      if (!row) tx.create(conflicts, { path: update.path, issue: update.issue }, { key: input.conflict });
      else if (row.$.private || !same(row.issue, update.issue) || row.path !== update.path && !row.issue.file) throw stale();
      return;
    }
    if (!row || row.$.revision !== update.revision) throw stale();
    const view = visible(row, tx.visible);
    if (!view) throw denied();
    if (view.entry.state === "waiting") throw waiting();
    const receipt = tx.visible.get(conflictReceipts, row.key);
    if (!receipt || receipt.stage !== "saved" || receipt.binding !== view.entry.round ||
        !same(receipt.intent.choice, update.choice) || !same(receipt.$.last.by, tx.by)) throw stale();
    approved.set(update.choice, (actor, before) => !context.signal.aborted && actor.device === context.device &&
      sameActor(actor, tx.by) && before.key === row.key && before.$.revision === update.revision);
    tx.expect(update.revision);
    if (row.$.open.length) tx.resolve(conflicts, row.key, "choice", update.choice, update.revision);
    else tx.change(conflicts, row.key, { choice: update.choice });
  }

  function keep(tx: Tx, input: { conflict: ConflictKey }) {
    const update = proposed(tx, input);
    if (!("receipt" in update)) throw denied();
    const { conflict, receipt: { intent, stage }, binding, previous } = update;
    const had = tx.visible.get(conflictReceipts, conflict);
    if (had?.$.revision !== previous) throw stale();
    if (shared(conflict)) {
      const row = tx.visible.get(conflicts, conflict);
      const found = row && visible(row, tx.visible);
      if (!found || found.entry.round !== binding || found.entry.state === "waiting") throw stale();
    } else if (!localOwner(tx.by)) throw denied();
    const matches = had && had.binding === binding && same(had.intent, intent) && same(had.$.last.by, tx.by);
    if (stage === "saved" && !matches) throw stale();
    if (matches && (had.stage === stage || had.stage === "saved")) return;
    if (had && had.binding === binding && !matches) throw stale();
    const values = { intent, stage, binding };
    if (!had) tx.create(conflictReceipts, values, { key: conflict });
    else {
      tx.expect(had.$.revision);
      tx.change(conflictReceipts, conflict, values);
    }
  }

  async function submit(proposal: Proposal, caller: Speaker) {
    const { by, signal } = caller;
    const input = Object.freeze({ conflict: proposal.conflict });
    pending.set(input, { by, proposal });
    try {
      if ("receipt" in proposal) await caller.call(keepConflictReceipt, input, { signal });
      else await caller.call(recordConflict, input as { conflict: Row["key"] }, { signal, ...("revision" in proposal && { expect: proposal.revision }) });
    } finally {
      if ("choice" in proposal) approved.delete(proposal.choice);
      pending.delete(input);
    }
  }

  const ledger: ConflictLedger = {
    list, find,
    save: (update, caller) => submit("choice" in update ? { ...update, choice: Object.freeze({ ...update.choice }) } : update, caller),
    async keep(conflict, receipt, caller) {
      const previous = context.get(conflictReceipts, conflict)?.$.revision;
      let binding: string;
      if (shared(conflict)) {
        const row = context.get(conflicts, conflict);
        const target = row && place(row, context, row.$.private);
        if (!row || !target?.ready) throw waiting();
        binding = round(row, target.path);
      } else {
        const one = (await local(caller)).find(entry => entry.key === conflict);
        if (!one?.issue) throw waiting();
        binding = one.binding;
      }
      await submit({ conflict, receipt, binding, previous }, caller);
    },
  };
  const take: typeof oldConflictWriter.take = (tx, item) => {
    const values = item.record.values;
    if (!plain(values) || values.choice != null) throw denied();
    const path = conflicts.fields.path.check(values.path, "path");
    const issue = conflicts.fields.issue.check(values.issue, "issue");
    if (!place({ path, issue }, tx.visible, !!item.private)) throw denied();
    return oldConflictWriter.take(tx, item);
  };
  return {
    ledger, operations: {
      listConflicts: list, recordConflict: record, keepConflictReceipt: keep,
      importTeamConflicts: take, importSoloConflicts: take,
    },
  };
}
