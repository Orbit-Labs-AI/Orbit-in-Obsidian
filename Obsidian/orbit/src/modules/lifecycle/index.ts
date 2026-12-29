import { digest, files, implement, Refusal, type Eye, type Files, type Item, type Rec, type Speaker, type Tx } from "../../kernel/index.ts";
import { ensureFile, fileRegister, type FileRegister } from "../../contracts/document.ts";
import { archiveFolder, archiveNote, archiveOf, attachmentLists, deleteNote, inArchive, lifecycleModule, listFinds, moves, noteLinks, outcomes, receipt, retryMove, type Away, type Confirmation, type MoveState } from "../../contracts/lifecycle.ts";
import { reference, type References } from "../../contracts/reference.ts";
import { historyPage, report, type Check } from "./finds.ts";
import { retry, settleItems } from "./settle.ts";
import { waitingForItems, wakeInbox } from "./waiting.ts";
import { isAttachmentExclusiveNow, pathKey, planAttachments, uniqueArchivePath } from "./attachments.ts";
import { createAttachmentListsController } from "./lists.ts";
import { createLinkMarks } from "./marks.ts";

const expected = ["task", "comment", "decision", "review", "project", "message", "attachments"];
const changed = () => new Refusal("outdated", archiveNote.refuses.outdated);

async function proof(vault: Files, path: string, kind: "note" | "attachment" = "note") {
  const before = vault.get(path);
  if (!before || before.folder || before.path !== path) throw changed();
  const hash = digest(kind === "attachment" ? await vault.bytes(path) : await vault.read(path));
  const after = vault.get(path);
  if (before.changed !== after?.changed || before.bytes !== after.bytes) throw changed();
  return `${hash}:${before.bytes}:${before.changed}`;
}

function target(vault: Files, path: string, action: Away, archive: string) {
  if (!/\.md$/i.test(path) || /[\\\0]/.test(path) || path.split("/").some(part => !part || part.startsWith(".") || /^(?:private|私人|私有|Collaboration|Orbit)$/i.test(part)) || inArchive(path, archive))
    throw new Refusal("invalid", { en: "Select a note outside the archive and protected folders.", zh: "请选择归档和受保护文件夹之外的笔记。" });
  if (action === "delete") return "";
  const base = archive + "/" + path;
  for (let i = 0; i < 1000; i++) {
    const to = i ? base.slice(0, -3) + " " + i + base.slice(-3) : base;
    if (!vault.get(to)) return to;
  }
  throw new Refusal("conflict", { en: "No free archive name was found.", zh: "找不到可用的归档文件名。" });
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

  const lists = createAttachmentListsController(context, register);

  const single = ({ path, paths, to }: Pick<Confirmation, "path" | "paths" | "to">) => {
    const [one, ...more] = paths ?? (path ? [path] : []);
    if (!one || more.length || to) throw new Refusal("invalid", { en: "Choose one note.", zh: "请选择一篇笔记。" });
    return one;
  };

  async function preview(path: string, action: Away, eye: Eye) {
    const vault = context.use(files);
    const archive = archiveOf(context.setting(archiveFolder));
    const destination = target(vault, path, action, archive);
    const available = sources;
    const [evidence, providers] = await Promise.all([proof(vault, path), Promise.all(available.map(item => item.load()))]);
    const keys = register.keysOf(path, eye);
    const links = context.has(noteLinks) ? context.use(noteLinks) : undefined;
    const listPaths = context.workspace.kind === "team" ? context.setting(attachmentLists) : [];
    const attPlan = planAttachments({
      notePaths: [path],
      action,
      archive,
      vault,
      links,
      listPaths,
      privacyOf: p => register.privacy(p, eye),
    });
    const unknown = expected.filter(name =>
      name === "attachments"
        ? !attPlan.known
        : !available.some(item => item.module === name),
    );
    const entries = providers.flatMap((get, i) => get(keys, eye, action).map(entry => ({ ...entry, module: available[i]!.module })));
    const records = entries.map(({ id, module, title, stays, along = [] }) => ({ id, module, title, stays, along }));
    const expect = entries.flatMap(entry => entry.revisions);
    const along = [];
    for (const att of attPlan.attachments ?? []) {
      if (att.stays) continue;
      along.push({ path: att.path, to: att.destination, evidence: await proof(vault, att.path, "attachment") });
    }
    const stamp = digest(JSON.stringify([
      path, action, destination, evidence, keys, unknown, records, expect,
      attPlan.attachments ?? null, attPlan.linksCount ?? null, along,
    ]));
    return {
      entries,
      evidence,
      along,
      answer: {
        roots: [{ path, destination, folder: false, files: 1 }],
        unknown,
        records,
        expect,
        stamp,
        ...(attPlan.known && attPlan.attachments !== undefined && attPlan.linksCount !== undefined ? { attachments: attPlan.attachments, links: attPlan.linksCount } : {}),
      },
    };
  }

  const confirm = (action: Away) => ({
    look: (input: Confirmation, eye: Eye) => preview(single(input), action, eye),
    do(tx: Tx, input: Confirmation, { entries, evidence, along, answer }: Awaited<ReturnType<typeof preview>>) {
      const { stamp } = input;
      const keep = input.keep ?? [];
      const stay = input.stay ?? [];
      const [{ path, destination }] = answer.roots as [typeof answer.roots[0]];
      const left = new Set(keep);
      const stayed = new Set(stay);
      const knownAtts = answer.attachments ?? [];
      if (
        stamp !== answer.stamp
        || left.size !== keep.length
        || keep.some(id => !entries.some(entry => entry.id === id))
        || stayed.size !== stay.length
        || stay.some(p => !knownAtts.some(att => att.path === p))
      ) throw changed();
      const { file } = tx.do(ensureFile, { path });
      const chosen = entries.filter(entry => !entry.stays && !left.has(entry.id));
      for (const entry of chosen) entry.take(tx, action);
      const ticket = tx.create(moves, {
        file, path, folder: false, action, destination, evidence,
        along: along.filter(att => !stayed.has(att.path)), taken: chosen.map(entry => entry.id),
      });
      return { tickets: [ticket] };
    },
  });

  const results = new Map<string, { state: MoveState; destination: string; left: readonly string[] }>();
  let ready = false;
  const check: Check = { context, register, sources: () => sources, ready: () => ready, listIssues: lists.listIssues };
  async function perform(row: Rec<typeof moves>, caller: Speaker) {
    if (row.$.made.device !== context.device || row.$.made.by?.person !== context.me || row.$.open.length) throw changed();
    const before = context.get(outcomes, row.ticket), state = before?.state ?? "pending", planned = before?.destination ?? row.destination;
    if (state !== "pending" && state !== "retrying") return;
    const where = () => context.get(outcomes, row.ticket)?.destination ?? planned;
    const { path, ticket, evidence, action, along } = row;
    const vault = context.use(files, caller);
    const links = context.has(noteLinks) ? context.use(noteLinks) : undefined;
    const archive = archiveOf(context.setting(archiveFolder));
    const save = async (nextState: MoveState, destination: string, left: readonly string[] = []) => {
      results.set(ticket, { state: nextState, destination, left });
      try { await caller.call(receipt, { ticket }, { key: JSON.stringify([nextState, destination, left]) }); }
      finally { results.delete(ticket); }
    };
    const leftAttachments: string[] = [];
    const attempt = async (): Promise<MoveState> => {
      let noteDone = false;
      if (!vault.get(path)) {
        if (action === "delete") noteDone = true;
        else if (vault.get(planned) && await proof(vault, planned) === evidence) noteDone = true;
        else return "changed";
      } else {
        if (await proof(vault, path) !== evidence) return "changed";
        if (action === "delete") {
          await vault.trash(path);
          if (!vault.get(path)) noteDone = true;
        } else {
          const destination = target(vault, path, action, archive);
          if (destination !== planned) {
            await save(state, destination);
            if (await proof(vault, path) !== evidence) return "changed";
          }
          if (await vault.move(path, destination, { links: "stay" })) noteDone = true;
        }
      }
      if (!noteDone) return "blocked";
      const takenDest = new Set<string>();
      for (const att of along) {
        if (!vault.get(att.path)) continue;
        try {
          if (!att.evidence || await proof(vault, att.path, "attachment") !== att.evidence ||
            !isAttachmentExclusiveNow({ path: att.path, movingNotePaths: [], archive, vault, links })) {
            leftAttachments.push(att.path);
            continue;
          }
          if (action === "delete") {
            await vault.trash(att.path);
            if (vault.get(att.path)) leftAttachments.push(att.path);
          } else {
            const dest = att.to && !vault.get(att.to) && !takenDest.has(pathKey(att.to))
              ? att.to
              : uniqueArchivePath(att.path, archive, vault, takenDest);
            takenDest.add(pathKey(dest));
            const moved = await vault.move(att.path, dest, { links: "stay" });
            if (!moved) leftAttachments.push(att.path);
          }
        } catch {
          leftAttachments.push(att.path);
        }
      }
      return "applied";
    };
    let outcome: MoveState;
    try { outcome = await attempt(); }
    catch (error) {
      if (caller.signal.aborted) throw error;
      if (error instanceof Refusal && error.code === "outdated") outcome = "changed";
      else if (state === "retrying") outcome = "blocked";
      else {
        await save("retrying", where());
        throw error;
      }
    }
    if (outcome === "blocked" && state === "pending") {
      await save("retrying", where());
      throw new Refusal("busy", { en: "The note could not be moved. Retrying.", zh: "无法移动笔记，正在重试。" });
    }
    await save(outcome, where(), leftAttachments);
  }
  return {
    alarms() {
      if (ready) return;
      context.work.once("start", "idle", async caller => {
        ready = true;
        if (!context.has(files)) return;
        const { out } = await caller.call(listFinds, { of: "loose", limit: 1 });
        if (out.counts.some(row => row.count)) wakeInbox(check);
      });
    },
    gives: {
      "lifecycle.waiting": waitingForItems(check),
      "lifecycle.archive-dialog": async (screen, stay) => (await import("./dialog.ts")).show("archive", screen, stay),
      "lifecycle.delete-dialog": async (screen, stay) => (await import("./dialog.ts")).show("delete", screen, stay),
      "lifecycle.link-marks": createLinkMarks(context, register),
    },
    operations: {
      listFinds: (input, eye) => report(check, input, eye),
      listMoves: historyPage,
      retryMove: retry,
      settle: settleItems(check),
      impact: async (input, eye) => (await preview(single(input), input.action, eye)).answer,
      archiveNote: confirm("archive"),
      deleteNote: confirm("delete"),
      receipt(tx, { ticket }) {
        const outcome = results.get(ticket);
        if (!outcome || tx.need(moves, ticket).$.made.device !== context.device) throw changed();
        if (tx.get(outcomes, ticket)) tx.change(outcomes, ticket, outcome);
        else tx.create(outcomes, outcome, { key: ticket });
      },
      result({ ticket }, eye) {
        const row = eye.get(moves, ticket);
        if (!row) throw new Refusal("missing", { en: "This note change is not here.", zh: "找不到这次笔记操作。" });
        const outcome = eye.get(outcomes, ticket);
        return { state: outcome?.state ?? "pending", destination: outcome?.destination ?? row.destination, act: row.$.made.act };
      },
    },
    follows: {
      async move(event, caller) {
        if (event.by.person !== context.me || (event.operation !== archiveNote.id && event.operation !== deleteNote.id)) return;
        const row = event.now();
        if (!row || row.$.made.act !== event.act.act) return;
        if (row.path !== event.set.path || row.evidence !== event.set.evidence || row.action !== event.set.action) throw changed();
        await perform(row, caller);
      },
      async again(event, caller) {
        if (event.operation !== retryMove.id || event.now()?.state !== "retrying") return;
        const row = context.get(moves, event.record);
        if (row?.$.made.device === context.device && row.$.made.by?.person === event.by.person) await perform(row, caller);
      },
      noticed() {
        wakeInbox(check);
      },
    },
  };
});
