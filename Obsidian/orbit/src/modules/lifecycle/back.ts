import type { FileKey } from "../../contracts/document.ts";
import {
  archiveFolder, archiveOf, copied, copies, inArchive, moves, noteLinks, outcomes, receipt, restoreNote,
  type Confirmation, type MoveState,
} from "../../contracts/lifecycle.ts";
import { files, type Eye, type Origin, type Rec, type Speaker, type Tx } from "../../kernel/index.ts";
import { pathKey } from "./attachments.ts";
import type { OutcomeEntry } from "./move.ts";
import { changed, planAction, type ActionPlan, type PlanDeps } from "./plan.ts";

export interface BackDeps extends PlanDeps {
  readonly results: Map<string, OutcomeEntry>;
  readonly pendingRestores: Map<string, ActionPlan>;
  readonly returnOrigins: Map<string, Origin>;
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

      const tickets: Rec<typeof moves>["ticket"][] = [];

      for (const root of plan.roots) {
        if (!root.moveTicket) continue;
        const existingMove = tx.get(moves, root.moveTicket);
        if (!existingMove) continue;
        tickets.push(root.moveTicket);
        const currentOutcome = tx.get(outcomes, root.moveTicket);
        const addedBack = root.files.map(f => f.destination);
        const mergedBack = [...new Set([...(currentOutcome?.back ?? []), ...addedBack])];

        if (root.partialRestore || root.alreadyBack) {
          const nextState: MoveState = root.alreadyBack && !root.partialRestore
            ? "returned"
            : root.alreadyBack
              ? "applied"
              : "retrying";
          if (nextState === "retrying") {
            deps.pendingRestores.set(root.moveTicket, { ...plan, roots: [root] });
          }
          if (currentOutcome) {
            tx.change(outcomes, root.moveTicket, {
              state: nextState,
              back: { add: addedBack, remove: [] },
            });
          } else {
            tx.create(outcomes, {
              state: nextState,
              destination: existingMove.destination,
              left: [],
              back: mergedBack,
            }, { key: root.moveTicket, ...(existingMove.$.private ? { private: true } : {}) });
          }
        } else {
          if (currentOutcome) {
            tx.change(outcomes, root.moveTicket, { back: { add: addedBack, remove: [] } });
          } else {
            tx.create(outcomes, {
              state: "applied",
              destination: existingMove.destination,
              left: [],
              back: mergedBack,
            }, { key: root.moveTicket, ...(existingMove.$.private ? { private: true } : {}) });
          }
          tx.delete(moves, root.moveTicket);
        }
      }

      return { tickets };
    },
  };
}

export async function runPendingRestore(
  deps: BackDeps,
  ticket: Rec<typeof moves>["ticket"],
  caller: Speaker,
): Promise<boolean> {
  const plan = deps.pendingRestores.get(ticket);
  if (!plan) return false;
  deps.pendingRestores.delete(ticket);
  const { context, results } = deps;
  const vault = context.use(files, caller);
  const copyStore = context.has(copies) ? context.use(copies) : undefined;
  const links = context.has(noteLinks) ? context.use(noteLinks) : undefined;

  const rememberSources = links?.remember
    ? plan.roots.flatMap(r => r.files.map(f => f.path)).filter(p => /\.md$/i.test(p) && !!vault.get(p))
    : [];
  const remembered = rememberSources.length && links?.remember
    ? await links.remember(rememberSources).catch(() => undefined)
    : undefined;
  const movedLinks: { readonly from: string; readonly to: string }[] = [];
  const movedNotes: string[] = [];

  for (const root of plan.roots) {
    const copiedRow = root.moveTicket ? context.get(copied, root.moveTicket) : undefined;
    const copyByPath = new Map((copiedRow?.files ?? []).map(item => [pathKey(item.path), item.copy]));
    for (const file of root.files) {
      if (vault.get(file.destination)) continue;
      if (vault.get(file.path) && pathKey(file.path) !== pathKey(file.destination)) {
        const ok = await vault.move(file.path, file.destination, { links: "stay" });
        if (ok) {
          movedLinks.push({ from: file.path, to: file.destination });
          if (/\.md$/i.test(file.destination)) movedNotes.push(file.destination);
        }
      } else {
        const copyId = copyByPath.get(pathKey(file.destination));
        if (copyId && copyStore) {
          await copyStore.restore(copyId, caller.signal).catch(() => "missing");
        }
      }
    }
  }

  if (remembered !== undefined && movedLinks.length && movedNotes.length && links?.repair) {
    await links.repair(movedLinks, remembered, movedNotes, caller.signal).catch(() => {});
  }

  const before = context.get(outcomes, ticket);
  const move = context.get(moves, ticket);
  const dest = before?.destination ?? move?.destination ?? "";
  results.set(ticket, {
    state: "applied",
    destination: dest,
    left: before?.left ?? [],
    back: before?.back ?? [],
  });
  try {
    await caller.call(receipt, { ticket }, { key: JSON.stringify(["partial-restore", ticket, before?.back ?? []]) });
  } finally {
    results.delete(ticket);
  }
  return true;
}

export async function bringBackOnUndo(
  deps: BackDeps,
  ticket: Rec<typeof moves>["ticket"],
  caller: Speaker,
): Promise<void> {
  const { context, results } = deps;
  const row = context.deleted(moves, ticket);
  if (!row) return;
  if (row.$.made.device !== context.device) return;

  const vault = context.use(files, caller);
  const copyStore = context.has(copies) ? context.use(copies) : undefined;
  const links = context.has(noteLinks) ? context.use(noteLinks) : undefined;
  const before = context.get(outcomes, ticket);
  const actualDest = before?.destination ?? row.destination;
  const back = new Set<string>(before?.back ?? []);

  let allBack = true;
  const movedLinks: { readonly from: string; readonly to: string }[] = [];
  const movedNotes: string[] = [];

  if (row.action === "archive") {
    const pairs = row.folder
      ? row.along.map(item => ({ from: item.to, to: item.path }))
      : [
          { from: actualDest, to: row.path },
          ...row.along.map(item => ({ from: item.to, to: item.path })),
        ];
    const rememberSources = links?.remember
      ? pairs.map(p => p.from).filter(p => p && /\.md$/i.test(p) && !!vault.get(p))
      : [];
    const remembered = rememberSources.length && links?.remember
      ? await links.remember(rememberSources).catch(() => undefined)
      : undefined;

    for (const pair of pairs) {
      if (!pair.from || !pair.to) continue;
      if (vault.get(pair.to)) {
        if (!vault.get(pair.from)) {
          back.add(pair.to);
        } else {
          allBack = false;
        }
        continue;
      }
      if (!vault.get(pair.from)) {
        allBack = false;
        continue;
      }
      const ok = await vault.move(pair.from, pair.to, { links: "stay" });
      if (ok) {
        back.add(pair.to);
        movedLinks.push({ from: pair.from, to: pair.to });
        if (/\.md$/i.test(pair.to)) movedNotes.push(pair.to);
      } else {
        allBack = false;
      }
    }

    if (remembered !== undefined && movedLinks.length && movedNotes.length && links?.repair) {
      await links.repair(movedLinks, remembered, movedNotes, caller.signal).catch(() => {});
    }
  } else {
    const copiedRow = context.get(copied, ticket);
    const targets = copiedRow?.files.length
      ? copiedRow.files
      : (row.folder ? row.along.map(item => ({ path: item.path, copy: null })) : [{ path: row.path, copy: null }]);
    for (const item of targets) {
      if (vault.get(item.path)) {
        allBack = false;
        continue;
      }
      if (!item.copy || !copyStore) {
        allBack = false;
        continue;
      }
      const restored = await copyStore.restore(item.copy, caller.signal).catch(() => "missing" as const);
      if (restored === "back") {
        back.add(item.path);
      } else {
        allBack = false;
      }
    }
  }

  const nextState: MoveState = allBack ? "returned" : "not-returned";
  const backList = [...back];
  if (context.get(outcomes, ticket)) {
    results.set(ticket, { state: nextState, destination: actualDest, left: before?.left ?? [], back: backList });
    try {
      await caller.call(receipt, { ticket }, { key: JSON.stringify(["undo", nextState, backList.sort()]) });
    } finally {
      results.delete(ticket);
    }
  }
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
