import type { FileKey, FileRegister } from "../../contracts/document.ts";
import {
  archiveFolder, archiveOf, copied, copies, moves, noteCopies, noteLinks, outcomes, receipt,
  type MoveState,
} from "../../contracts/lifecycle.ts";
import { digest, files, Refusal, type Context, type Files, type Rec, type Speaker } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { isAttachmentExclusiveNow, pathKey, uniqueArchivePath } from "./attachments.ts";
import { changed, datedArchivePath, indexVaultByKey, nextDatedCandidate, type ProofFn } from "./plan.ts";

export interface OutcomeEntry {
  readonly state: MoveState;
  readonly destination: string;
  readonly left: readonly string[];
  readonly back?: readonly string[];
  readonly routes?: readonly { readonly path: string; readonly to: string }[];
  readonly returning?: readonly string[];
}

export interface MoveDeps {
  readonly context: Context;
  readonly register: FileRegister;
  readonly proof: ProofFn;
  readonly results: Map<string, OutcomeEntry>;
}

function isStillApproved(context: Context, row: Rec<typeof moves>): boolean {
  const live = context.get(moves, row.ticket);
  return !!live && live.$.made.act === row.$.made.act;
}

export function wasRenamedElsewhere(
  register: FileRegister,
  context: Context,
  key: FileKey | undefined,
  expectedPath: string,
): boolean {
  if (!key) return false;
  const state = register.about(key, context);
  return state.is === "here" && pathKey(state.path) !== pathKey(expectedPath);
}

async function moveFileWithRetry(
  vault: Files,
  proof: ProofFn,
  src: string,
  plannedDest: string,
  evidence: string,
  day: string,
  takenKeys: Set<string>,
  onNewDest?: (dest: string) => Promise<void>,
): Promise<{ readonly done: boolean; readonly destination: string; readonly changed: boolean }> {
  let dest = plannedDest;
  for (let attempt = 0; attempt < 25; attempt++) {
    if (!vault.get(src) || await proof(vault, src) !== evidence) {
      return { done: false, destination: dest, changed: true };
    }
    const moved = await vault.move(src, dest, { links: "stay", evidence });
    if (moved) {
      takenKeys.add(pathKey(dest));
      return { done: true, destination: dest, changed: false };
    }
    if (!vault.get(src) || await proof(vault, src) !== evidence) {
      return { done: false, destination: dest, changed: true };
    }
    const existingByKey = indexVaultByKey(vault);
    takenKeys.add(pathKey(dest));
    dest = nextDatedCandidate(dest, existingByKey, takenKeys, day, vault);
    if (onNewDest) await onNewDest(dest);
  }
  return { done: false, destination: dest, changed: false };
}

export async function performMove(deps: MoveDeps, row: Rec<typeof moves>, caller: Speaker): Promise<void> {
  const { context, register, proof, results } = deps;
  if (row.$.made.device !== context.device || row.$.made.by?.person !== context.me || row.$.open.length) return;
  if (!isStillApproved(context, row)) return;

  const before = context.get(outcomes, row.ticket);
  const state = before?.state ?? "pending";
  const planned = before?.destination ?? row.destination;
  if (state !== "pending" && state !== "retrying") return;

  const where = () => context.get(outcomes, row.ticket)?.destination ?? planned;
  const { path, ticket, evidence, action, along, folder } = row;
  const vault = context.use(files, caller);
  const links = context.has(noteLinks) ? context.use(noteLinks) : undefined;
  const copyStore = context.has(copies) ? context.use(copies) : undefined;
  const archive = archiveOf(context.setting(archiveFolder));
  const day = localDay(context.now());

  const routes = new Map(before?.routes?.map(item => [item.path, item.to]));
  const save = async (nextState: MoveState, destination: string, left: readonly string[] = []) => {
    if (!isStillApproved(context, row)) return;
    const result = { state: nextState, destination, left, routes: [...routes].map(([path, to]) => ({ path, to })) };
    results.set(ticket, result);
    try {
      await caller.call(receipt, { ticket }, { key: digest(JSON.stringify([ticket, result])) });
    } finally {
      results.delete(ticket);
    }
  };

  const leftFiles: string[] = [];
  const keptCopies = new Map(context.get(copied, ticket)?.files.map(item => [item.path, item.copy]));
  const movedLinks: { readonly from: string; readonly to: string }[] = [];
  const movedNotes: string[] = [];
  const takenKeys = new Set<string>();

  const rememberSources = action === "archive" && links?.remember
    ? (folder ? along.map(item => item.path) : [path, ...along.map(item => item.path)]).filter(p => /\.md$/i.test(p) && !!vault.get(p))
    : [];
  const remembered = rememberSources.length && links?.remember
    ? await links.remember(rememberSources).catch(() => undefined)
    : undefined;

  const route = async (from: string, to: string) => {
    if (routes.get(from) === to) return;
    routes.set(from, to);
    await save(state, where(), leftFiles);
  };

  const trash = async (filePath: string, expected: string, attachment = false) => {
    const goes = vault.trashDestination?.() ?? "unknown";
    if (row.disposal && row.disposal.goes !== goes) throw changed();
    const withoutCopy = row.disposal?.withoutCopy.includes(filePath) ?? false;
    if (copyStore && !keptCopies.has(filePath) && !withoutCopy) {
      const copy = await copyStore.keep(filePath);
      if (!copy) throw new Refusal("full", copies.missing);
      await caller.call(noteCopies, { ticket, files: [{ path: filePath, copy }] }, {
        key: digest(JSON.stringify([ticket, filePath, copy])),
      });
      keptCopies.set(filePath, copy);
    }
    if (!isStillApproved(context, row)) return;
    if (await proof(vault, filePath, attachment ? "attachment" : "auto") !== expected) throw changed();
    const copy = keptCopies.get(filePath) ?? null;
    if (!copy && !withoutCopy && row.disposal) throw new Refusal("off", copies.missing);
    await vault.trash(filePath, row.disposal ? { evidence: expected, copy, goes } : undefined);
  };

  const attempt = async (): Promise<MoveState> => {
    if (!folder) {
      let noteDone = false;
      let actualDest = planned;
      if (!isStillApproved(context, row)) return "applied";
      if (!vault.get(path)) {
        if (wasRenamedElsewhere(register, context, row.file ?? undefined, path)) {
          if (action === "archive" && vault.get(planned) && await proof(vault, planned) === evidence) {
            noteDone = true;
          } else {
            return "changed";
          }
        } else if (action === "delete") {
          noteDone = true;
        } else if (vault.get(planned) && await proof(vault, planned) === evidence) {
          noteDone = true;
        } else {
          return "changed";
        }
      } else {
        if (await proof(vault, path) !== evidence) return "changed";
        if (action === "delete") {
          await trash(path, evidence);
          if (!vault.get(path)) noteDone = true;
        } else {
          const existingByKey = indexVaultByKey(vault);
          const initialDest = vault.get(planned) || existingByKey.has(pathKey(planned))
            ? nextDatedCandidate(planned, existingByKey, takenKeys, day, vault)
            : planned;
          if (initialDest !== planned) await save(state, initialDest);
          const res = await moveFileWithRetry(vault, proof, path, initialDest, evidence, day, takenKeys, async next => {
            actualDest = next;
            await save(state, next);
          });
          if (res.changed) return "changed";
          noteDone = res.done;
          actualDest = res.destination;
          if (noteDone) {
            movedLinks.push({ from: path, to: actualDest });
            if (/\.md$/i.test(actualDest)) movedNotes.push(actualDest);
          }
        }
      }
      if (!noteDone) return "blocked";

      for (const att of along) {
        if (!isStillApproved(context, row)) return "applied";
        if (!vault.get(att.path)) continue;
        try {
          if (
            !att.evidence
            || await proof(vault, att.path, "attachment") !== att.evidence
            || !isAttachmentExclusiveNow({ path: att.path, movingNotePaths: [], archive, vault, links })
          ) {
            leftFiles.push(att.path);
            continue;
          }
          if (action === "delete") {
            await trash(att.path, att.evidence, true);
            if (vault.get(att.path)) leftFiles.push(att.path);
          } else {
            const approvedDest = routes.get(att.path) ?? att.to;
            const targetDest = approvedDest && !vault.get(approvedDest) && !takenKeys.has(pathKey(approvedDest))
              ? approvedDest
              : uniqueArchivePath(att.path, archive, vault, takenKeys);
            if (targetDest !== att.to) await route(att.path, targetDest);
            takenKeys.add(pathKey(targetDest));
            const moved = await vault.move(att.path, targetDest, { links: "stay", evidence: att.evidence });
            if (!moved) leftFiles.push(att.path);
            else movedLinks.push({ from: att.path, to: targetDest });
          }
        } catch {
          leftFiles.push(att.path);
        }
      }
      if (actualDest !== where()) await save("applied", actualDest, leftFiles);
      return "applied";
    }

    const folderPrefix = pathKey(path) + "/";
    const approvedSet = new Set(along.map(item => pathKey(item.path)));
    let hadBusy = false;
    let hadChanged = false;

    for (const member of along) {
      if (!isStillApproved(context, row)) return "applied";
      const memberPath = member.path;
      const memberDest = routes.get(memberPath) ?? member.to;
      const memberEv = member.evidence ?? "";
      const memberKey = register.keyOf(memberPath, context);
      const isAttachment = !pathKey(memberPath).startsWith(folderPrefix);

      if (!vault.get(memberPath)) {
        if (action === "archive" && memberDest && vault.get(memberDest) && memberEv && await proof(vault, memberDest) === memberEv) {
          continue;
        }
        if (action === "delete") {
          if (wasRenamedElsewhere(register, context, memberKey, memberPath)) {
            if (isAttachment) leftFiles.push(memberPath);
            else hadChanged = true;
          }
          continue;
        }
        if (isAttachment) leftFiles.push(memberPath);
        else hadChanged = true;
        continue;
      }

      try {
        const currentEv = await proof(vault, memberPath, isAttachment ? "attachment" : "auto");
        if (memberEv && currentEv !== memberEv) {
          leftFiles.push(memberPath);
          if (!isAttachment) hadChanged = true;
          continue;
        }
        if (isAttachment && !isAttachmentExclusiveNow({ path: memberPath, movingNotePaths: [], archive, vault, links })) {
          leftFiles.push(memberPath);
          continue;
        }
        if (action === "delete") {
          await trash(memberPath, currentEv, isAttachment);
          if (vault.get(memberPath)) {
            if (isAttachment) leftFiles.push(memberPath);
            else hadBusy = true;
          }
        } else {
          const existingByKey = indexVaultByKey(vault);
          const initialDest = memberDest && !vault.get(memberDest) && !takenKeys.has(pathKey(memberDest))
            ? memberDest
            : datedArchivePath(memberDest || `${archive}/${memberPath}`, existingByKey, takenKeys, day, vault);
          if (initialDest !== member.to) await route(memberPath, initialDest);
          const res = await moveFileWithRetry(vault, proof, memberPath, initialDest, currentEv, day, takenKeys,
            next => route(memberPath, next));
          if (res.changed) {
            leftFiles.push(memberPath);
            if (!isAttachment) hadChanged = true;
          } else if (!res.done) {
            if (isAttachment) leftFiles.push(memberPath);
            else hadBusy = true;
          } else {
            movedLinks.push({ from: memberPath, to: res.destination });
            if (/\.md$/i.test(res.destination)) movedNotes.push(res.destination);
          }
        }
      } catch (error) {
        if (caller.signal.aborted) throw error;
        if (isAttachment) leftFiles.push(memberPath);
        else hadBusy = true;
      }
    }

    for (const info of vault.all()) {
      if (info.folder) continue;
      if (pathKey(info.path).startsWith(folderPrefix) && !approvedSet.has(pathKey(info.path))) {
        leftFiles.push(info.path);
      }
    }

    if (hadBusy) return "blocked";
    if (hadChanged) return "changed";
    return "applied";
  };

  let outcome: MoveState;
  try {
    outcome = await attempt();
  } catch (error) {
    if (caller.signal.aborted) throw error;
    if (!isStillApproved(context, row)) return;
    if (error instanceof Refusal && error.code === "outdated") {
      outcome = "changed";
    } else if (state === "retrying") {
      outcome = "blocked";
    } else {
      await save("retrying", where(), leftFiles);
      throw error;
    }
  }

  if (!isStillApproved(context, row)) return;

  if (remembered !== undefined && movedLinks.length && movedNotes.length && links?.repair) {
    await links.repair(movedLinks, remembered, movedNotes, caller.signal).catch(() => {});
  }

  if (outcome === "blocked" && state === "pending") {
    await save("retrying", where(), leftFiles);
    throw new Refusal("busy", { en: "The note could not be moved. Retrying.", zh: "无法移动笔记，正在重试。" });
  }
  await save(outcome, where(), leftFiles);
}
