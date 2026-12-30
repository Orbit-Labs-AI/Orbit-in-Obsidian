import { accessReads, type AccessReads, type Actor, type MayChange } from "../../../contracts/access.ts";
import {
  conflictHelp, conflictLimits, conflictReceipts, conflicts, keepConflictReceipt, oldConflictWriter, recordConflict,
  type ConflictChoice, type ConflictEntry, type ConflictFiles, type ConflictIssue, type ConflictKey, type ConflictLedger, type ConflictUpdate,
} from "../../../contracts/conflict.ts";
import { fileRegister, registeredFiles, type FileRegister } from "../../../contracts/document.ts";
import { askingAgain, livePrivacy, transferGuard, type Guard } from "../../../contracts/guard.ts";
import { identityReads } from "../../../contracts/identity.ts";
import {
  digest, files, Refusal, same, type By, type Context, type Eye, type Key, type Look, type Rec, type Revision, type Speaker, type Stamp, type Tx, type Values,
} from "../../../kernel/index.ts";
import { canonical, compare, oneLine, plain, shorten } from "../../../shared/old.ts";
import { watchPoint } from "../../../shared/points.ts";
import { creditedBy } from "../../../shared/record-credit.ts";
import { legacyConflict } from "./legacy.ts";

type Row = Rec<typeof conflicts>;
type Receipt = Values<typeof conflictReceipts>;
type Found = Awaited<ReturnType<ConflictLedger["find"]>>;
type Proposal = ConflictUpdate | { conflict: ConflictKey; receipt: Receipt; binding: string; actor: string; previous: Revision | undefined };
type Local = { key: Key<"local-conflict">; entry: ConflictEntry; issue?: ConflictIssue; binding: string };
export const receiptKey = (id: ConflictKey): Key<"conflict-receipt"> => `conflict-receipt:${digest(id)}`;
const denied = () => new Refusal("denied", conflictHelp.denied);
const stale = () => new Refusal("stale", conflictHelp.changed);
const waiting = () => new Refusal("waiting", conflictHelp.waiting);
const shared = (key: ConflictKey): key is Key<"conflict"> => key.startsWith("conflict:");
const sameActor = (a: By, b: By) => a.person === b.person && same(a.agent, b.agent);
class ChoiceApprovals {
  readonly #checks = new WeakMap<ConflictChoice, (actor: Actor, before: Row) => boolean>();

  grant(choice: ConflictChoice, check: (actor: Actor, before: Row) => boolean): void {
    this.#checks.set(choice, check);
  }

  allows(choice: ConflictChoice, actor: Actor, before: Row): boolean {
    return this.#checks.get(choice)?.(actor, before) === true;
  }

  revoke(choice: ConflictChoice): void { this.#checks.delete(choice); }
}

const approvals = new ChoiceApprovals();
export const conflictRule: MayChange<typeof conflicts> = (change, actor) => {
  if (change.is === "create" && !change.set.choice && change.set.path && change.set.issue) return { yes: true };
  if (change.is === "change" && change.field === "choice" && change.new &&
      approvals.allows(change.new, actor, change.before)) return { yes: true };
  return { yes: false, code: "denied", says: conflictHelp.denied };
};

function evidence(issue: ConflictIssue) {
  const { first, second, anchor } = issue;
  const at = [first.by.at, second.by.at].filter(value => value !== null).sort().at(-1) ?? null;
  const excerpt = anchor?.quote || first.words || second.words || "";
  return { kind: issue.kind, at, preview: shorten(oneLine(excerpt), conflictLimits.line) };
}

function alternatives(row: Row, eye: Look, nameOf: (stamp: Stamp) => string | null) {
  const picks: Found["picks"][number][] = [];
  function add(choice: ConflictChoice, stamp: Stamp | null) {
    picks.push({ choice, by: { person: stamp ? nameOf(stamp) : null, device: stamp?.device ?? null, at: stamp?.at ?? null } });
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

export function records(context: Context, source: Pick<ConflictFiles, "local"> | undefined) {
  const solo = context.workspace.kind === "solo";
  const identity = watchPoint(context, identityReads);
  context.defer(identity.dispose);
  const nameOf = solo ? () => null : creditedBy(context, () => identity.now);
  const vault = context.has(files) ? context.use(files) : undefined;
  let guard: Guard | undefined, register: FileRegister | undefined, access: AccessReads | undefined;
  context.defer(context.items(accessReads, items => { access = items.find(item => item.module === "access")?.code; }));
  context.defer(context.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; }));
  context.defer(context.items(fileRegister, items => { register = items.find(item => item.module === "document")?.code; }));

  const pathsOf = (row: Pick<Row, "path" | "issue">, eye: Pick<Look, "get">): readonly string[] =>
    [row.path, row.issue.first.copy?.path, row.issue.second.copy?.path, row.issue.file ? eye.get(registeredFiles, row.issue.file)?.path : undefined]
      .filter((one): one is string => one !== undefined);
  async function askPaths(paths: readonly string[], signal?: AbortSignal): Promise<void> {
    const unknown = [...new Set(paths)].filter(path => guard?.privacy(path) === "unknown");
    if (unknown.length) await Promise.all(unknown.map(path => livePrivacy(guard, path, signal)));
  }
  const unknownPaths = (row: Pick<Row, "path" | "issue">, eye: Pick<Look, "get">): boolean =>
    pathsOf(row, eye).some(path => guard?.privacy(path) === "unknown");

  function place(row: Pick<Row, "path" | "issue">, eye: Look, personal: boolean) {
    const { file, first, second } = row.issue;
    if (personal && (eye.by.agent || eye.by.person !== context.me)) return;
    const state = file && register?.about(file, eye);
    if (file && (!state || state.is === "unknown" || !eye.get(registeredFiles, file))) return;
    const path = state && state.is !== "unknown" && state.path || row.path;
    for (const p of [row.path, path, first.copy?.path, second.copy?.path]) {
      if (p === undefined) continue;
      const privacy = guard?.privacy(p);
      if (!privacy || privacy === "unknown" || !personal && privacy !== "shared") return;
    }
    if (state && state.is !== "unknown" && (state.private && !personal || state.key !== file && !eye.get(registeredFiles, state.key))) return;
    const here = file ? state && (state.is === "here" || state.is === "deleted" && row.issue.kind === "deleted" && !register?.keyOf(path, eye))
      : !register?.keyOf(path, eye);
    const missing = [first, second].some(({ copy }) => copy && (!copy.sum || !vault?.get(copy.path)));
    return { path, ready: !!here && !missing };
  }

  const localOwner = (by: By) => by.person === context.me && !by.agent;
  const openTo = (row: Row, eye: Look): boolean =>
    !(row.choice && !row.$.open.length) && !(row.$.private && !localOwner(eye.by)) && !(row.issue.file && !eye.get(registeredFiles, row.issue.file));
  async function local({ by, signal }: Pick<Speaker, "by" | "signal">): Promise<Local[]> {
    if (!source || !localOwner(by)) return [];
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
    const picks = alternatives(row, eye, nameOf);
    const stamp = round(row, target.path);
    const receipt = eye.get(conflictReceipts, receiptKey(row.key));
    const state = !target.ready || !picks ? "waiting" : picks.length ? "competing" : receipt?.binding === stamp ? "retry" : "open";
    const entry: ConflictEntry = { conflict: row.key, path: target.path, ...evidence(row.issue), round: stamp, state };
    const hideName = (side: ConflictIssue["first"]) => ({ ...side, by: { ...side.by, person: null } });
    const issue = solo ? { ...row.issue, first: hideName(row.issue.first), second: hideName(row.issue.second) } : row.issue;
    return { entry, issue, revision: row.$.revision, picks: picks ?? [] };
  }

  function draft(one: Local, eye: Look) {
    const kept = eye.get(conflictReceipts, receiptKey(one.key));
    if (!kept || kept.binding !== one.binding) return one.entry;
    if (kept.stage !== "saved") return { ...one.entry, state: "retry" as const };
  }

  const list = async ({ path, offset = 0 }: Parameters<ConflictLedger["list"]>[0], eye: Eye, onlyMine = false) => {
    const entries: ConflictEntry[] = [];
    for (const one of await local(eye)) {
      const entry = draft(one, eye);
      if (entry && (path === undefined || path === entry.path)) entries.push(entry);
    }
    const rows = [...eye.all(conflicts, localOwner(eye.by) ? undefined : "shared")];
    await askPaths(rows.filter(row => openTo(row, eye)).flatMap(row => pathsOf(row, eye)), eye.signal);
    for (const row of rows) {
      const found = visible(row, eye);
      if (!found || path !== undefined && path !== found.entry.path) continue;
      if (onlyMine && !solo && !row.$.private) {
        const people = [row.issue.first.by.person, row.issue.second.by.person].filter(Boolean);
        if (people.length ? !people.includes(eye.by.person) : !access?.may({ does: "edit", path: found.entry.path }, eye.by).yes) continue;
      }
      entries.push(found.entry);
    }
    entries.sort((a, b) => compare(b.at ?? "", a.at ?? "") || compare(a.conflict, b.conflict));
    return { entries: entries.slice(offset, offset + conflictLimits.page), total: entries.length };
  };

  const find: ConflictLedger["find"] = async (key, eye) => {
    if (shared(key)) {
      const row = eye.get(conflicts, key);
      if (!row || !openTo(row, eye)) throw denied();
      await askPaths(pathsOf(row, eye), eye.signal);
      const found = visible(row, eye);
      if (!found) throw unknownPaths(row, eye) ? new Refusal("denied", askingAgain(conflictHelp.denied)) : denied();
      return { ...found, check() {
        const current = eye.get(conflicts, key);
        const view = current && visible(current, eye);
        if (!view) throw denied();
        if (view.entry.round !== found.entry.round || view.entry.state === "waiting") throw stale();
      } };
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
      const personal = !!update.private;
      if (!place(update, tx.visible, personal)) throw unknownPaths(update, tx.visible) ? new Refusal("denied", askingAgain(conflictHelp.denied)) : denied();
      if (!row) tx.create(conflicts, { path: update.path, issue: update.issue }, { key: input.conflict, private: personal });
      else if (row.$.private !== personal || !same(row.issue, update.issue) || row.path !== update.path && !row.issue.file) throw stale();
      return;
    }
    if (!row || row.$.revision !== update.revision) throw stale();
    const view = visible(row, tx.visible);
    if (!view) throw unknownPaths(row, tx.visible) ? new Refusal("denied", askingAgain(conflictHelp.denied)) : denied();
    if (view.entry.state === "waiting") throw waiting();
    const receipt = tx.visible.get(conflictReceipts, receiptKey(row.key));
    if (!receipt || receipt.stage !== "saved" || receipt.binding !== view.entry.round ||
        !same(receipt.intent.choice, update.choice) || receipt.actor !== digest(canonical(tx.by))) throw stale();
    approvals.grant(update.choice, (actor, before) => !context.signal.aborted && actor.device === context.device &&
      sameActor(actor, tx.by) && before.key === row.key && before.$.revision === update.revision);
    tx.expect(update.revision);
    if (row.$.open.length) tx.resolve(conflicts, row.key, "choice", update.choice, update.revision);
    else tx.change(conflicts, row.key, { choice: update.choice });
  }

  function keep(tx: Tx, input: { conflict: ConflictKey }) {
    const update = proposed(tx, input);
    if (!("receipt" in update)) throw denied();
    const { conflict, receipt: { intent, stage, guarded }, binding, actor, previous } = update;
    const key = receiptKey(conflict);
    const had = tx.visible.get(conflictReceipts, key);
    if (had?.$.revision !== previous) throw stale();
    const matches = had && had.binding === binding && same(had.intent, intent) && had.actor === actor;
    if (stage === "saved" && !matches) throw stale();
    if (matches && (had.stage === "saved" || had.stage === stage && (!guarded || had.guarded))) return;
    if (had && had.binding === binding && !matches && (had.actor !== actor || had.intent.review === intent.review)) throw stale();
    const values = { intent, stage, binding, actor, guarded: !!guarded || !!(matches && had.guarded) };
    if (!had) tx.create(conflictReceipts, values, { key });
    else {
      tx.expect(had.$.revision);
      tx.change(conflictReceipts, key, values);
    }
  }

  async function submit(proposal: Proposal, caller: Speaker) {
    const { by, signal } = caller;
    if ("receipt" in proposal) {
      const input = Object.freeze({ conflict: proposal.conflict, step: proposal.receipt.stage });
      pending.set(input, { by: context.own.by, proposal });
      try { await context.own.call(keepConflictReceipt, input, { signal }); }
      finally { pending.delete(input); }
    } else {
      const row = "issue" in proposal ? proposal : context.get(conflicts, proposal.conflict);
      if (row) await askPaths(pathsOf(row, context), signal);
      const input = Object.freeze({ conflict: proposal.conflict, step: "issue" in proposal ? "open" as const : "choose" as const });
      pending.set(input, { by, proposal });
      try { await caller.call(recordConflict, input, { signal, ...("revision" in proposal && { expect: proposal.revision }) }); }
      finally {
        if ("choice" in proposal) approvals.revoke(proposal.choice);
        pending.delete(input);
      }
    }
  }

  const ledger: ConflictLedger = {
    list, find,
    save: (update, caller) => submit("choice" in update ? { ...update, choice: Object.freeze({ ...update.choice }) } : update, caller),
    async keep(conflict, receipt, caller) {
      if (caller.by.person !== context.me) throw stale();
      const previous = context.own.get(conflictReceipts, receiptKey(conflict))?.$.revision;
      let binding: string;
      if (shared(conflict)) {
        const row = context.get(conflicts, conflict);
        if (row) await askPaths(pathsOf(row, context), caller.signal);
        const target = row && place(row, context, row.$.private);
        if (!row || !target?.ready) throw waiting();
        binding = round(row, target.path);
      } else {
        const one = (await local(caller)).find(entry => entry.key === conflict);
        if (!one?.issue) throw waiting();
        binding = one.binding;
      }
      if (receipt.binding !== undefined && receipt.binding !== binding) throw stale();
      await submit({ conflict, receipt, binding, actor: digest(canonical(caller.by)), previous }, caller);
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
