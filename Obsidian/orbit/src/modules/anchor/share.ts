import { passages, setStep, type AnchorKey, type FileKey, type PassageRow, type Step } from "../../contracts/anchor.ts";
import { leaving, Refusal, type Context, type Eye, type Look, type Name, type Speaker, type Tx } from "../../kernel/index.ts";
import { limits } from "../../shared/passage/index.ts";
import type { AnchorNoteManager } from "./notes.ts";
import { keptOf, nameOf, readEvidence, toStoredStep, worthSharing } from "./rules.ts";

export function scopeOf(notes: AnchorNoteManager, file: FileKey | null | undefined, eye: Look, message: Name, row?: PassageRow) {
  const scope = file ? notes.privacy(file, eye) : "unknown";
  if (!file || scope === "unknown" || row && row.$.private !== (scope === "private")) throw new Refusal("private", message);
  return { file, private: scope === "private" };
}

export function basisOf(row: PassageRow): string | null {
  const basis = row.chosen ?? row.read;
  return basis ? nameOf(readEvidence(basis)) : null;
}

type Batch = { readonly anchors: readonly AnchorKey[] };
type Plan = { readonly row: PassageRow; readonly step: Step | null };
const notSeen = () => new Refusal("not-seen", setStep.refuses["not-seen"]);

export function shareSteps(context: Context, notes: AnchorNoteManager) {
  const operation = {
    async look({ anchors }: Batch, eye: Eye): Promise<Plan[]> {
      if (eye.by.agent || !anchors.length) throw notSeen();
      await notes.ready;
      let file: FileKey | undefined;
      const rows = [...new Set(anchors)].map(anchor => {
        const row = eye.get(passages, anchor);
        if (!row) throw notSeen();
        const scope = scopeOf(notes, row.file, eye, setStep.refuses.private, row);
        if (file && !notes.same(file, scope.file, eye)) throw notSeen();
        file = scope.file;
        return row;
      });
      if (!file) throw notSeen();
      const state = await notes.current(file, eye);
      if (state.is !== "here") throw notSeen();
      const { tree, version } = state.snapshot;
      const sameFile = (other: FileKey) => notes.same(state.snapshot.file, other, eye);
      return rows.map(row => {
        const local = notes.followedStepOf(row.key);
        if (!local?.sure || local.version !== version || local.of !== basisOf(row) || row.$.open.length) throw notSeen();
        const step = worthSharing(tree, version, keptOf(row, local), { sameFile });
        return { row, step: step ? toStoredStep(step) : null };
      });
    },
    do(tx: Tx, _: Batch, plans: Plan[]) {
      if (tx.by.agent) throw notSeen();
      for (const { row, step } of plans) {
        const latest = tx.need(passages, row.key);
        const { file } = scopeOf(notes, latest.file, tx.visible, setStep.refuses.private, latest);
        if (!step || row.$.revision !== latest.$.revision || !notes.isCurrent(file, step.version)) continue;
        tx.change(passages, row.key, { step });
      }
    },
  };

  const pending = new Map<FileKey, { dirty: boolean; earliest: number }>();
  const key = (file: FileKey) => "share:" + file;
  const schedule = (file: FileKey, delay: number) => context.work.after(delay, key(file), caller => flush(file, caller, false));
  async function flush(file: FileKey, caller: Speaker, leavingNote: boolean) {
    const entry = pending.get(file);
    if (!entry) return;
    if (leavingNote || !entry.dirty) {
      pending.delete(file);
      context.work.forget(key(file));
      if (!entry.dirty) return;
    } else {
      entry.dirty = false;
      entry.earliest = context.now() + limits.shareEvery;
      schedule(file, limits.shareEvery);
    }
    const scope = notes.privacy(file, context);
    if (scope === "unknown") return;
    const anchors: AnchorKey[] = [];
    for (const row of notes.passagesOf(file)) {
      const step = notes.followedStepOf(row.key);
      if (!step?.sure || row.$.open.length || row.$.private !== (scope === "private")) continue;
      if (notes.isCurrent(file, step.version) && step.of === basisOf(row)) anchors.push(row.key);
    }
    if (anchors.length) await caller.call(setStep, { anchors });
  }
  context.hear(leaving, async (_, caller) => {
    for (const file of [...pending.keys()]) await flush(file, caller, true);
  });
  return {
    operation,
    edited(file: FileKey) {
      const canon = notes.canonical(file), entry = pending.get(canon);
      if (entry) entry.dirty = true;
      else {
        pending.set(canon, { dirty: true, earliest: context.now() });
        schedule(canon, limits.shareEvery);
      }
    },
    saved(file: FileKey) {
      const canon = notes.canonical(file), entry = pending.get(canon);
      if (entry?.dirty && context.now() >= entry.earliest) schedule(canon, 0);
    },
    left(file: FileKey) {
      const canon = notes.canonical(file);
      if (pending.has(canon)) context.work.once(key(canon), "now", caller => flush(canon, caller, true));
    },
  };
}
