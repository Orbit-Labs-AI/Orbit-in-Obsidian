import {
  countedText, evaluateReview, reviewLimits, reviewModule, reviews, reviewTextKeyOf, reviewTexts, versionOf, type ReviewDecision, type ReviewKey,
} from "../../contracts/review.ts";
import type { FileKey, FileRegister } from "../../contracts/document.ts";
import { Refusal, type Act, type Archive, type Context, type Eye, type Implementation, type Look, type Tx } from "../../kernel/index.ts";
import type { Reviews } from "./read.ts";
import { standingOf, summaryOf } from "./read.ts";
import { mayDo } from "./rights.ts";
import { seenVersionOf, waitForSave } from "./seen.ts";
import { createReview, entryId, filed, momentOf, notePrivacy, noteTitle, prepare, readVaultFile, refuse, resolveTarget, visibleNote, type Seen, type TargetInput } from "./state.ts";

type Ops = Implementation<typeof reviewModule>["operations"];

type KeptText =
  | { readonly is: "text"; readonly text: string }
  | { readonly is: "too-long" }
  | { readonly is: "missing" | "on-its-way" };

/** Finds the text that a verdict was about, checking live records first and then deleted ones kept in the archive (so another reviewer's Undo never strips a shared text). */
async function keptTextOf(eye: Look & Archive, register: FileRegister | undefined, file: FileKey, version: string): Promise<KeptText> {
  const about = visibleNote(file, eye, register);
  if (about?.is !== "here") return { is: "missing" };
  const keys = new Set([file, ...register?.keysOf(file, eye) ?? []]);
  const live = [...eye.all(reviewTexts)].filter(one => one.version === version && one.file && keys.has(one.file));
  const archived = [...eye.deletedOf(reviewTexts)].filter(one => one.version === version && one.file && keys.has(one.file));
  let tooLong = false, onItsWay = false;
  for (const { kept, text: { length } } of [...live, ...archived]) {
    if (!length && !eye.wrote(reviewTexts, kept, "text")) { tooLong = true; continue; }
    try {
      const { text } = await eye.text(reviewTexts, kept, "text");
      if (visibleNote(file, eye, register)?.path !== about.path) return { is: "missing" };
      if (versionOf(text) === version) return { is: "text", text };
    } catch (error) {
      if (!(error instanceof Refusal) || error.code !== "on-its-way") throw error;
      onItsWay = true;
    }
  }
  return onItsWay ? { is: "on-its-way" } : tooLong ? { is: "too-long" } : { is: "missing" };
}

/** The text that a verdict was about, under any key that the note has had. A text that doesn't fit its version counts as missing. */
export async function reviewedText(eye: Look & Archive, register: FileRegister | undefined, file: FileKey, version: string): Promise<string | null> {
  const found = await keptTextOf(eye, register, file, version);
  return found.is === "text" ? found.text : null;
}

function keepText(tx: Tx, file: FileKey, { raw, version }: Seen["note"], isPrivate: boolean): void {
  const key = reviewTextKeyOf(file, version), taken = tx.fate(reviewTexts, key) === "deleted";
  const hasLive = taken
    ? [...tx.all(reviewTexts)].some(one => one.version === version && one.file === file && one.$.private === isPrivate)
    : tx.get(reviewTexts, key)?.$.private === isPrivate;
  if (hasLive) return;
  const fresh = taken || tx.get(reviewTexts, key) !== undefined;
  tx.create(reviewTexts, { file, version, parts: [], ...raw.length <= reviewLimits.text && { text: raw } }, { ...!fresh && { key }, ...isPrivate && { private: true } });
}

export function deciding(context: Context, reads: Reviews): Pick<Ops, "approveReview" | "sendBackReview" | "checkReview"> {
  const saved = waitForSave(context);
  const look = async (input: TargetInput & { readonly version?: string | undefined }, eye: Parameters<typeof prepare>[1]) => {
    const seen = await prepare(input, eye, await reads.register(), reads.vault);
    const version = input.version ?? (seen.file && eye.by.person === context.me && seenVersionOf(eye, seen.register, seen.file));
    if (!version) refuse("unseen");
    const current = await saved(seen, input, eye, reads.vault);
    if (version !== current.note.version) refuse("changed");
    return current;
  };
  const checkUndo = async (act: Act, eye: Eye) => {
    const register = await reads.register();
    for (const change of act.do) {
      if (change.in !== reviews.id) continue;
      const row = eye.get(reviews, change.id as ReviewKey) ?? eye.deleted(reviews, change.id as ReviewKey);
      if (!row?.file) continue;
      const about = register?.about(row.file, eye);
      if (about?.is === "here" && notePrivacy(about.path, eye, register) === "unknown") refuse("no-note");
    }
  };
  const decide = (tx: Tx, seen: Seen, kind: ReviewDecision["kind"], reason: string) => {
    if (seen.private && !reads.solo) refuse("private");
    const { file, rows } = filed(tx, seen), { version, versionAt } = seen.note;
    const now = rows.length ? reads.of(tx, seen.register, rows, version) : null;
    const team = reads.solo || !now ? undefined : reads.reviewers.team(now.held);
    const actor = { person: tx.by.person, solo: reads.solo, maintains: reads.solo || reads.reviewers.maintains(tx.by.person), writes: true, ...tx.by.agent && { agent: tx.by.agent } };
    const can = mayDo(actor, now, team?.asker ?? null);
    if (!can.includes(kind)) {
      const own = now?.people.find(one => one.person === tx.by.person);
      if (kind === "approve" && (reads.solo ? now?.state === "approved" && now.approvedVersion !== null : own?.is === "approved" && Boolean(own.decision?.version))) refuse("already-approved");
      refuse("not-asked");
    }
    const round = !now ? 1 : reads.solo && now.state === "withdrawn" ? now.round + 1 : now.round;
    if (kind === "send-back" && !reason && (!now || !reads.remarks(tx.visible, seen.register, file, round, now.held).some(one => one.writers.has(tx.by.person)))) refuse("no-reason");
    const known = (now?.held.decisions ?? []).filter(one => one.round === round);
    const open = now ? [...now.holding ? [now.holding] : [], ...now.others, ...now.people.flatMap(one => one.decision ? [one.decision] : [])].map(one => one.id) : [];
    const supersedes = [...new Set([...open, ...known.map(one => one.id)])].slice(-reviewLimits.supersedes);
    let seq = known.length, id = entryId(context.device, tx, kind, `${file}:${round}:${version}:${seq}`);
    const existing = reads.recordFor(tx, rows, "reviewer");
    if (team && !existing) refuse("not-asked");
    while (existing && (tx.wrote(reviews, existing.review, "decisions", id) !== null || known.some(one => one.id === id))) {
      id = entryId(context.device, tx, kind, `${file}:${round}:${version}:${++seq}`);
    }
    const entry: ReviewDecision = {
      id, round, kind, version, versionAt, reason, by: tx.by.person, at: momentOf(tx), supersedes,
    };
    const key = existing?.review ?? createReview(tx, file, { requests: [], decisions: [entry] }, seen.private);
    if (existing) tx.change(reviews, key, { decisions: { add: [entry] } });
    keepText(tx, file, seen.note, seen.private);
    const { state } = evaluateReview({ requests: now?.held.requests ?? [], decisions: [...now?.held.decisions ?? [], entry] }, version, team && { team });
    return { review: key, file, round, state, version };
  };

  return {
    approveReview: { checkUndo, look, do: (tx, { reason }, seen) => decide(tx, seen, "approve", reason?.trim() ?? "") },
    sendBackReview: {
      checkUndo, look,
      do: (tx, { reason }, seen) => decide(tx, seen, "send-back", (reason ?? "").trim()),
    },
    async checkReview(input, eye) {
      const register = await reads.register(), { vault } = reads, target = resolveTarget(input, eye, register, vault), { path, rows } = target;
      const read = target.fileState === "here" && path ? await readVaultFile(path, eye, register, vault) : null;
      const fileState = target.fileState === "here" && read?.is === "missing" ? "unknown" : target.fileState;
      const currentRaw = read?.is === "ok" ? read.note.raw : null;
      const currentText = currentRaw !== null && currentRaw.length <= reviewLimits.text ? currentRaw : null;
      const currentVersion = read?.is === "ok" ? read.note.version : null;
      const nothing = { askedBy: null, people: [], turn: [], enough: "one", due: null, can: [] } as const;
      if (!rows.length) return {
        exists: false, approved: false, review: null, file: target.file, path, title: noteTitle(path, target.file ?? ""), fileState, state: null, round: null,
        currentVersion, approvedVersion: null, reason: "", note: "", waiting: false, since: null, holding: null, others: [], answered: null, ...nothing, ...input.withText && { answeredText: null, currentText }, revision: null,
      };
      const now = reads.of(eye, register, rows, currentVersion), file = target.file ?? now.file;
      const unreadable = rows.some(row => eye.fate(reviews, row.review) === "on-its-way" || row.$.open.some(o => o.is === "unreadable" || o.is === "incomplete"));
      let approvedKept: KeptText | null = null;
      let approved = false;
      if (fileState === "here" && now.state === "approved" && now.approvedVersion !== null && !unreadable && currentRaw !== null) {
        approvedKept = await keptTextOf(eye, register, file, now.approvedVersion);
        approved = approvedKept.is === "text"
          ? countedText(approvedKept.text) === countedText(currentRaw)
          : approvedKept.is === "too-long" && currentRaw.length > reviewLimits.text;
      }
      const answered = now.answered ?? now.approvedVersion;
      const answeredKept = !input.withText || !answered || currentRaw === null ? null : answered === now.approvedVersion && approvedKept ? approvedKept : await keptTextOf(eye, register, file, answered);
      const answeredText = answeredKept?.is === "text" ? answeredKept.text : null;
      return {
        exists: true, approved, review: now.review, file, path, title: noteTitle(path, now.review), fileState,
        state: now.state, round: now.round, currentVersion, approvedVersion: now.approvedVersion, reason: now.reason, note: now.note, waiting: now.waiting, since: now.since,
        holding: now.holding && summaryOf(now.holding), others: now.others.map(summaryOf), answered: now.answered, ...standingOf(now), ...input.withText && { answeredText, currentText, tooLong: answeredKept?.is === "too-long" || currentRaw !== null && currentText === null }, revision: now.revision,
      };
    },
  };
}
