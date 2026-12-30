import type { FileKey } from "../../contracts/document.ts";
import {
  archiveFolder, archiveOf, copied, copies, inArchive, moves, noteLinks, outcomes, receipt, restoreNote,
  type Confirmation,
} from "../../contracts/lifecycle.ts";
import { digest, files, type Context, type Stamp, type Eye, type Origin, type Rec, type Speaker, type Tx } from "../../kernel/index.ts";
import { pathKey } from "./attachments.ts";
import type { OutcomeEntry } from "./move.ts";
import { approvedFiles, resolvedMembers } from "./members.ts";
import { wasRenamedElsewhere } from "./move.ts";
import { changed, planAction, type PlannedRoot, type PlanDeps } from "./plan.ts";

export interface BackDeps extends PlanDeps {
  readonly results: Map<string, OutcomeEntry>;
  readonly returnOrigins: Map<string, Origin>;
}

const contents = (evidence: string) => evidence.slice(0, evidence.lastIndexOf(":"));

export function canBringBack(
  path: string,
  archive: string,
  rows: Iterable<Rec<typeof moves>>,
  outcomeOf: (ticket: Rec<typeof moves>["ticket"]) => Rec<typeof outcomes> | undefined,
): boolean {
  if (inArchive(path, archive)) return true;
  const key = pathKey(path);
  for (const row of rows) {
    const outcome = outcomeOf(row.ticket);
    if (outcome?.state === "returned") continue;
    const loose = !outcome || outcome.state === "pending" || outcome.state === "retrying";
    const dest = outcome?.destination ?? row.destination, back = outcome?.back ?? [];
    if (!row.folder) {
      if (dest && pathKey(dest) === key) return true;
      if (loose && !back.includes(row.path) && pathKey(row.path) === key) return true;
      continue;
    }
    const members = resolvedMembers(row, outcome);
    if (dest && pathKey(dest) === key) return true;
    if (loose && pathKey(row.path) === key && (outcome?.returning?.length !== undefined && outcome.returning.length > 0
      ? members.some(item => !back.includes(item.path)) : true)) return true;
    for (const item of members) {
      if (item.to && pathKey(item.to) === key) return true;
      if (loose && !back.includes(item.path) && pathKey(item.path) === key) return true;
    }
  }
  return false;
}

export function approvedReturn(context: Pick<Context, "device" | "me">, stamp: Stamp | null) {
  return stamp?.device === context.device && stamp.by?.person === context.me;
}

export function confirmRestore(deps: BackDeps) {
  return {
    look: (input: Confirmation, eye: Eye) => planAction(deps, { ...input, action: "restore" }, eye),
    do(tx: Tx, input: Confirmation, plan: Awaited<ReturnType<typeof planAction>>) {
      const { stamp } = input;
      const keep = input.keep ?? [];
      const left = new Set(keep);
      if (
        stamp !== plan.answer.stamp
        || left.size !== keep.length
        || keep.some(id => !plan.entries.some(entry => entry.id === id))
      ) throw changed();

      const chosen = plan.entries.filter(entry => !entry.stays && !left.has(entry.id));
      for (const entry of chosen) entry.take(tx, "restore");

      const byTicket = new Map<Rec<typeof moves>["ticket"], PlannedRoot[]>();
      for (const root of plan.roots) {
        if (!root.moveTicket) continue;
        const group = byTicket.get(root.moveTicket) ?? [];
        group.push(root);
        byTicket.set(root.moveTicket, group);
      }
      for (const [ticket, roots] of byTicket) {
        const move = tx.get(moves, ticket);
        if (!move) throw changed();
        if (move.$.made.old && (tx.by.person !== deps.context.me || move.action !== "archive" || !move.evidence ||
          roots.some(root => contents(root.evidence) !== contents(move.evidence)))) throw changed();
        if (!move.$.made.old && roots.some(root => !root.partialRestore && !root.alreadyBack)) {
          tx.delete(moves, ticket);
          continue;
        }
        const current = tx.get(outcomes, ticket);
        if (!current || current.state !== "applied" || current.returning?.length) throw changed();
        const returning = [...new Set(roots.flatMap(root => root.files.map(file => file.destination)))];
        if (!returning.length) throw changed();
        tx.change(outcomes, ticket, { state: "retrying", returning });
      }
      return { tickets: [...byTicket.keys()] };
    },
  };
}

async function returnFiles(
  deps: BackDeps,
  row: Rec<typeof moves>,
  caller: Speaker,
  selection?: readonly string[],
): Promise<void> {
  const { context, results, proof, register } = deps;
  if (row.$.open.length) return;
  if (row.$.made.old) {
    if (row.action !== "archive" || !selection?.length || !approvedReturn(context, context.wrote(outcomes, row.ticket, "returning"))) return;
  } else if (!approvedReturn(context, row.$.made)) return;
  const ticket = row.ticket;
  const before = context.get(outcomes, ticket);
  const vault = context.use(files, caller);
  const links = context.has(noteLinks) ? context.use(noteLinks) : undefined;
  const copyStore = context.has(copies) ? context.use(copies) : undefined;
  const copiesByPath = new Map(context.get(copied, ticket)?.files.map(item => [item.path, item.copy]));
  const back = new Set(before?.back ?? []);
  const selected = selection && new Set(selection);
  const left = new Set(before?.left ?? []);
  const members = approvedFiles(row, before).filter(item => !left.has(item.path));
  const pending = members.filter(item => !back.has(item.path) && (!selected || selected.has(item.path)));
  const sources = pending.map(item => item.to).filter(path => /\.md$/i.test(path) && !!vault.get(path));
  const remembered = sources.length && links?.remember ? await links.remember(sources) : undefined;
  const moved: { from: string; to: string }[] = [];
  const matchingProof = async (path: string, approved: string) => {
    if (!vault.get(path)) return;
    const found = await proof(vault, path);
    if (contents(found) === contents(approved)) return found;
  };
  for (const item of pending) {
    caller.signal.throwIfAborted();
    if (selection && !context.get(moves, ticket)) return;
    if (!item.evidence) continue;
    try {
      if (vault.get(item.path)) {
        if ((!item.to || !vault.get(item.to)) && await matchingProof(item.path, item.evidence)) back.add(item.path);
        continue;
      }
      if (row.action !== "archive" && item.path === row.path && wasRenamedElsewhere(register, context, row.file ?? undefined, item.path)) {
        back.add(item.path);
        continue;
      }
      if (row.action === "archive") {
        const evidence = item.to && await matchingProof(item.to, item.evidence);
        if (!evidence || !await vault.move(item.to, item.path, { links: "stay", evidence })) continue;
        moved.push({ from: item.to, to: item.path });
      } else {
        const id = copiesByPath.get(item.path);
        if (!id || !copyStore || await copyStore.restore(id, caller.signal, item.path) !== "back") continue;
      }
      if (await matchingProof(item.path, item.evidence)) back.add(item.path);
    } catch (error) {
      caller.signal.throwIfAborted();
      if (error instanceof Error && error.name === "AbortError") throw error;
    }
  }
  const notes = moved.map(item => item.to).filter(path => /\.md$/i.test(path));
  if (remembered !== undefined && moved.length && notes.length && links?.repair) {
    await links.repair(moved, remembered, notes, caller.signal);
  }
  const remaining = selection?.filter(path => !back.has(path)) ?? [];
  const complete = members.every(item => back.has(item.path));
  const state = complete ? "returned" : selection && !remaining.length ? "applied" : "not-returned";
  const result: OutcomeEntry = {
    state, destination: before?.destination ?? row.destination,
    left: before?.left ?? [], back: [...back], returning: remaining,
  };
  results.set(ticket, result);
  try {
    await caller.call(receipt, { ticket }, { key: digest(JSON.stringify([ticket, result, before?.$.revision])) });
  } finally {
    results.delete(ticket);
  }
}

export async function runPendingRestore(
  deps: BackDeps, ticket: Rec<typeof moves>["ticket"], caller: Speaker,
): Promise<boolean> {
  const pending = deps.context.get(outcomes, ticket)?.returning;
  if (!pending?.length) return false;
  const row = deps.context.get(moves, ticket);
  if (row) await returnFiles(deps, row, caller, pending);
  return true;
}

export async function bringBackOnUndo(
  deps: BackDeps, ticket: Rec<typeof moves>["ticket"], caller: Speaker,
): Promise<void> {
  const row = deps.context.deleted(moves, ticket);
  if (row) await returnFiles(deps, row, caller);
}

export async function restoreOnFileReturn(
  deps: BackDeps,
  key: string,
  caller: Speaker,
): Promise<void> {
  const { context, register } = deps;
  const archive = archiveOf(context.setting(archiveFolder));
  const state = register.about(key as FileKey, context);
  if (state.is !== "here" || inArchive(state.path, archive)) return;
  const returnedPath = state.path;
  const returnedKey = pathKey(returnedPath);
  const origin = deps.returnOrigins.get(returnedKey);
  deps.returnOrigins.delete(returnedKey);

  const matchingMoves = [...context.all(moves)]
    .filter(row => {
      if (row.$.made.device !== context.device) return false;
      const out = context.get(outcomes, row.ticket);
      if (out?.state !== "applied") return false;
      if (out.back.some(p => pathKey(p) === returnedKey)) return false;
      if (row.action === "delete" && origin?.is === "typed") return false;
      if (!row.folder) return pathKey(row.path) === returnedKey;
      return row.along.some(item => pathKey(item.path) === returnedKey);
    })
    .sort((a, b) => (b.$.made.at ?? "").localeCompare(a.$.made.at ?? ""));

  const move = matchingMoves[0];
  if (!move || !move.taken.length) return;

  const available = deps.referenceSources();
  const providers = await Promise.all(available.map(item => item.code ?? item.load()));
  const keys = register.keysOf(returnedPath, context);
  const takenSet = new Set(move.taken);
  const allEntries = providers.flatMap(get => get(keys, context, "restore"));
  const eligible = allEntries.filter(entry => !entry.stays && takenSet.has(entry.id));
  if (!eligible.length) return;

  try {
    const plan = await planAction(deps, { action: "restore", path: returnedPath }, context);
    const keep = plan.entries.filter(entry => !takenSet.has(entry.id)).map(entry => entry.id);
    if (plan.entries.length === keep.length) return;
    await caller.call(restoreNote, { path: returnedPath, stamp: plan.answer.stamp, keep }, {
      expect: plan.answer.expect,
      key: `auto-return:${move.ticket}:${returnedKey}`,
    });
  } catch {
  }
}
