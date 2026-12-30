import { oldMoves, oldOutcomes } from "./old.ts";
import { digest, files, filesChanged, implement, Refusal, type Act, type Eye, type Rec, type Files, type Item, type Origin, type Tx } from "../../kernel/index.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { syncBoundary, syncModule, withSyncHold } from "../../contracts/sync.ts";
import { watchPoint } from "../../shared/points.ts";
import { ensureFile, fileRegister, type FileRegister } from "../../contracts/document.ts";
import {
  archiveDialog, archiveFolder, archiveNote, archiveOf, copied, deleteDialog, deleteNote, lifecycleModule, listFinds, moves,
  outcomes, oldMoveWriter, oldOutcomeWriter, restoreDialog, retryMove, type Away, type Confirmation,
} from "../../contracts/lifecycle.ts";
import { pathRules, reference, type PathRule, type References } from "../../contracts/reference.ts";
import { screens, toast } from "../../ui/index.ts";
import { createAttachmentListsController } from "./lists.ts";
import { createLinkMarks } from "./marks.ts";
import { historyPage, report, type Check } from "./finds.ts";
import { retry, settleItems } from "./settle.ts";
import { waitingForItems, wakeInbox } from "./waiting.ts";
import { changed, checkTeamRules, planAction, type PlanDeps } from "./plan.ts";
import { approvedFiles } from "./members.ts";
import { performMove, type OutcomeEntry } from "./move.ts";
import { pathKey } from "./attachments.ts";
import { approvedReturn, bringBackOnUndo, canBringBack, confirmRestore, restoreOnFileReturn, runPendingRestore, type BackDeps } from "./back.ts";
import { watchOwnWays } from "./ask.ts";
import { drawCare } from "./care.ts";

async function proof(vault: Files, path: string, kind: "auto" | "note" | "attachment" = "auto"): Promise<string> {
  const before = vault.get(path);
  if (!before || before.folder || before.path !== path) throw changed();
  const isNote = kind === "note" || (kind === "auto" && /\.md$/i.test(path));
  const hash = digest(isNote ? await vault.read(path) : await vault.bytes(path));
  const after = vault.get(path);
  if (before.changed !== after?.changed || before.bytes !== after.bytes) throw changed();
  return `${hash}:${before.bytes}:${before.changed}`;
}

export default implement(lifecycleModule, async context => {
  const register = await new Promise<FileRegister>((resolve, reject) => {
    let stop: (() => void) | undefined;
    let done = false;
    stop = context.items(fileRegister, items => {
      if (done) return;
      done = true;
      stop?.();
      if (items[0]) resolve(items[0].load());
      else reject(new Refusal("off", fileRegister.name!));
    });
    if (done) stop();
  });

  let sources: readonly Item<Record<never, never>, References>[] = [];
  await new Promise<void>(ready => context.items(reference, items => { sources = items; ready(); }));

  let ruleSources: readonly Item<Record<never, never>, PathRule>[] = [];
  await new Promise<void>(ready => context.items(pathRules, items => { ruleSources = items; ready(); }));

  const lists = createAttachmentListsController(context, register);

  const results = new Map<string, OutcomeEntry>();
  const returnOrigins = new Map<string, Origin>();
  context.hear(filesChanged, change => {
    for (const file of change.files) {
      if (file.is === "created") returnOrigins.set(pathKey(file.path), file.origin);
    }
    for (const move of change.moved) {
      returnOrigins.set(pathKey(move.to), move.origin);
    }
  });
  let startup: "new" | "waiting" | "ready" = "new", identity: IdentityReads | undefined;
  context.defer(watchPoint(context, identityReads, code => { identity = code; }).dispose);
  const check: Check = { context, register, sources: () => sources, ready: () => startup === "ready", listIssues: lists.listIssues, get identity() { return identity; } };
  const planDeps: PlanDeps = {
    context,
    register,
    proof,
    referenceSources: () => sources,
    pathRuleSources: () => ruleSources,
  };
  const backDeps: BackDeps = { ...planDeps, results, returnOrigins };
  context.defer(watchOwnWays(context));

  const boundary = watchPoint(context, syncBoundary);
  const reservations = new Map<string, () => void>();
  context.defer(() => { for (const release of reservations.values()) release(); });
  const confirm = (action: Away) => ({
    async look(input: Confirmation, eye: Eye) {
      if (context.isOn(syncModule)) {
        await boundary.ready;
        if (!boundary.now) throw new Refusal("off", syncBoundary.name!);
        const result = await boundary.now.settle(eye.signal);
        if (!result.settled) throw new Refusal("busy", result.says ?? syncBoundary.name!);
      }
      return planAction(planDeps, { ...input, action }, eye);
    },
    do(tx: Tx, input: Confirmation, plan: Awaited<ReturnType<typeof planAction>>) {
      const { stamp } = input;
      const keep = input.keep ?? [];
      const stay = input.stay ?? [];
      const left = new Set(keep);
      const stayed = new Set(stay);
      const knownAtts = plan.answer.attachments ?? [];
      if (
        stamp !== plan.answer.stamp
        || left.size !== keep.length
        || keep.some(id => !plan.entries.some(entry => entry.id === id))
        || stayed.size !== stay.length
        || stay.some(p => !knownAtts.some(att => att.path === p))
      ) throw changed();

      const chosen = plan.entries.filter(entry => !entry.stays && !left.has(entry.id));
      for (const entry of chosen) entry.take(tx, action);

      const chosenAtts = plan.along.filter(att => !stayed.has(att.path));
      const takenIds = chosen.map(entry => entry.id);
      const tickets: string[] = [];

      for (let i = 0; i < plan.roots.length; i++) {
        const root = plan.roots[i]!;
        const file = !root.folder ? tx.do(ensureFile, { path: root.path }).file : undefined;
        const along = root.folder
          ? [
              ...root.files.map(f => ({ path: f.path, to: f.destination, evidence: f.evidence })),
              ...(i === 0 ? chosenAtts : []),
            ]
          : (i === 0 ? chosenAtts : []);
        const ticket = tx.create(moves, {
          ...(file ? { file } : {}),
          path: root.path,
          folder: root.folder,
          action,
          destination: root.destination,
          evidence: root.evidence,
          ...(plan.disposal ? { disposal: {
            goes: plan.disposal.goes,
            withoutCopy: plan.disposal.withoutCopy.filter(path => path === root.path || along.some(item => item.path === path)),
          } } : {}),
          along,
          taken: i === 0 ? takenIds : [],
        }, plan.private ? { private: true } : undefined);
        tx.onSaved(() => {
          const release = boundary.now?.pending(ticket);
          if (release) reservations.set(ticket, release);
        });
        tickets.push(ticket);
      }
      return { tickets: tickets as (typeof moves.key.ticket extends import("../../kernel/index.ts").Type<infer K> ? K : never)[] };
    },
  });

  return {
    alarms() {
      if (startup !== "new") return;
      startup = "waiting";
      const start = (session?: AbortSignal) => context.work.once("start", "idle", async caller => {
        if (session?.aborted) return;
        startup = "ready";
        if (!context.has(files)) return;
        const { out } = await caller.call(listFinds, { of: "loose", limit: 1 });
        if (!session?.aborted && out.counts.some(row => row.count)) wakeInbox(check);
      });
      const ui = context.has(screens) ? context.use(screens) : undefined;
      if (ui?.whenAttached) context.defer(ui.whenAttached(start));
      else start();
    },
    gives: {
      "lifecycle.old": oldMoves(path => proof(context.use(files), path)), "lifecycle.old-outcomes": oldOutcomes,
      "lifecycle.waiting": waitingForItems(check),
      "lifecycle.archive-dialog": async (screen, stay) => (await import("./dialog.ts")).show("archive", screen, stay),
      "lifecycle.delete-dialog": async (screen, stay) => (await import("./dialog.ts")).show("delete", screen, stay),
      "lifecycle.restore-dialog": async (screen, stay) => (await import("./dialog.ts")).show("restore", screen, stay),
      "lifecycle.finds": async (screen, stay) => (await import("./finds-dialog.ts")).showFinds(screen, stay),
      "lifecycle.history": async (screen, stay) => (await import("./history-dialog.ts")).showMoves(screen, stay),
      "lifecycle.care": drawCare,
      "lifecycle.menu-fit": (action, path, look) => {
        const bringBack = canBringBack(path, archiveOf(context.setting(archiveFolder)), look.all(moves), ticket => look.get(outcomes, ticket));
        return action === "restore" ? bringBack : !bringBack;
      },
      "lifecycle.link-marks": createLinkMarks(context, register),
    },
    operations: {
      importMoves: oldMoveWriter.take, importSoloMoves: oldMoveWriter.take,
      importOutcomes: oldOutcomeWriter.take, importSoloOutcomes: oldOutcomeWriter.take,
      listFinds: (input, eye) => report(check, input, eye),
      listMoves: (input, eye) => historyPage(input, eye, { workspace: context.workspace.kind, identity }),
      retryMove: (tx, input) => retry(context, tx, input),
      settle: settleItems(check),
      impact: async (input, eye) => (await planAction(planDeps, input, eye)).answer,
      archiveNote: {
        ...confirm("archive"),
        async checkUndo(act: Act, eye: Eye) {
          if (context.workspace.kind !== "team") return;
          const paths: string[] = [];
          for (const change of act.do) {
            if (change.in !== moves.id || !change.made) continue;
            const row = eye.get(moves, change.id as Rec<typeof moves>["ticket"]);
            if (!row || row.$.made.act !== act.act) throw changed();
            for (const file of approvedFiles(row, eye.get(outcomes, row.ticket))) paths.push(file.to, file.path);
          }
          await checkTeamRules(planDeps, "restore", paths, eye);
        },
      },
      deleteNote: confirm("delete"),
      restoreNote: confirmRestore(backDeps),
      noteCopies(tx, { ticket, files: keptFiles }) {
        const move = tx.get(moves, ticket);
        if (!move || move.action !== "delete" || move.$.made.device !== context.device || move.$.made.by?.person !== context.me) throw changed();
        const approved = new Set(move.along.map(item => item.path));
        if (!move.folder) approved.add(move.path);
        const existing = tx.get(copied, ticket);
        const merged = new Map(existing?.files.map(item => [item.path, item]));
        for (const item of keptFiles) {
          if (!approved.has(item.path) || (merged.has(item.path) && merged.get(item.path)?.copy !== item.copy)) throw changed();
          merged.set(item.path, item);
        }
        const files = [...merged.values()];
        if (existing) tx.change(copied, ticket, { files });
        else tx.create(copied, { files }, { key: ticket });
      },
      async openPreview(input, eye) {
        if (!context.has(screens)) return { shown: "offered" as const };
        const ui = context.use(screens);
        const which = input.action === "delete"
          ? deleteDialog
          : input.action === "restore"
            ? restoreDialog
            : archiveDialog;
        const payload = { ...(input.path ? { path: input.path } : {}), ...(input.paths ? { paths: input.paths } : {}) };
        const open = () => ui.open(which, payload);
        if (!eye.by.agent) {
          await open();
          return { shown: "here" as const };
        }
        toast(ui.here, {
          key: `lifecycle.open.${input.action}`,
          text: ["Agent 想打开文件操作预览", "Your agent wants to open the file action preview"],
          action: { label: ["打开预览", "Open preview"], onPress: open },
          lasting: true,
          arrives: true,
        });
        return { shown: "offered" as const };
      },
      receipt(tx, { ticket }) {
        const outcome = results.get(ticket);
        const liveMove = tx.get(moves, ticket) ?? tx.deleted(moves, ticket);
        if (!outcome || !liveMove || (liveMove.$.made.old
          ? !approvedReturn(context, tx.wrote(outcomes, ticket, "returning"))
          : liveMove.$.made.device !== context.device)) throw changed();
        const existing = tx.get(outcomes, ticket);
        if (existing) {
          const added = outcome.back ? outcome.back.filter(p => !existing.back.includes(p)) : [];
          tx.change(outcomes, ticket, {
            state: outcome.state,
            destination: outcome.destination,
            left: outcome.left,
            ...(outcome.routes ? { routes: outcome.routes } : {}),
            ...(outcome.returning ? { returning: outcome.returning } : {}),
            ...(added.length ? { back: { add: added, remove: [] } } : {}),
          });
        } else {
          tx.create(outcomes, {
            state: outcome.state,
            destination: outcome.destination,
            left: outcome.left,
            back: outcome.back ? [...outcome.back] : [],
            ...(outcome.routes ? { routes: outcome.routes } : {}),
            ...(outcome.returning ? { returning: outcome.returning } : {}),
          }, { key: ticket, ...(liveMove.$.private ? { private: true } : {}) });
        }
      },
      result({ ticket }, eye) {
        const row = eye.get(moves, ticket) ?? eye.deleted(moves, ticket);
        if (!row) throw new Refusal("missing", { en: "Could not find this file action record.", zh: "找不到这条文件操作记录。" });
        const outcome = eye.get(outcomes, ticket);
        return { state: outcome?.state ?? "pending", destination: outcome?.destination ?? row.destination, act: row.$.made.act };
      },
    },
    follows: {
      async move(event, caller) {
        if (event.by.person !== context.me || (event.operation !== archiveNote.id && event.operation !== deleteNote.id)) return;
        try {
          const row = event.now();
          if (!row || row.$.made.act !== event.act.act) return;
          if (row.path !== event.set.path || row.evidence !== event.set.evidence || row.action !== event.set.action) throw changed();
          await withSyncHold(context, caller, row.ticket, row.action === "delete" ? deleteNote.name : archiveNote.name,
            () => performMove({ context, register, proof, results }, row, caller));
        } finally {
          reservations.get(event.record)?.();
          reservations.delete(event.record);
        }
      },
      async again(event, caller) {
        if (event.now()?.state !== "retrying") return;
        if (await runPendingRestore(backDeps, event.record, caller)) return;
        if (event.operation !== retryMove.id) return;
        const row = context.get(moves, event.record);
        if (row?.$.made.device === context.device && row.$.made.by?.person === event.by.person) {
          await withSyncHold(context, caller, row.ticket, row.action === "delete" ? deleteNote.name : archiveNote.name,
          () => performMove({ context, register, proof, results }, row, caller));
        }
      },
      async bringBack(event, caller) {
        await bringBackOnUndo(backDeps, event.record, caller);
      },
      async noticed(event, caller) {
        wakeInbox(check);
        await restoreOnFileReturn(backDeps, event.record, caller);
      },
    },
  };
});
