import {
  evaluateReview, reviewLimits, reviewModule, reviewRefusals, reviews, reviewTextKeyOf, reviewTexts, versionOf, type ReviewDecision,
} from "../../contracts/review.ts";
import type { FileKey, FileRegister } from "../../contracts/document.ts";
import { Refusal, type Archive, type Context, type Implementation, type Look, type Tx } from "../../kernel/index.ts";
import type { Reviews } from "./read.ts";
import { standingOf, summaryOf } from "./read.ts";
import { createReview, entryId, filed, momentOf, noteTitle, prepare, readVaultFile, refuse, resolveTarget, type Seen, type TargetInput } from "./state.ts";

type Ops = Implementation<typeof reviewModule>["operations"];

const textsOf = (look: Pick<Look, "all">, files: ReadonlySet<FileKey>, version: string) => [...look.all(reviewTexts)].filter(one => one.version === version && one.file && files.has(one.file));
/** The text that a verdict was about, under any key that the note has had. A text that doesn't fit its version counts as missing. */
export async function reviewedText(eye: Look & Archive, register: FileRegister | undefined, file: FileKey, version: string): Promise<string | null> {
  for (const { kept, text: { length } } of textsOf(eye, new Set([file, ...register?.keysOf(file, eye) ?? []]), version)) if (length) {
    const { text } = await eye.text(reviewTexts, kept, "text");
    if (versionOf(text) === version) return text;
  }
  return null;
}
function keepText(tx: Tx, file: FileKey, { raw, version }: Seen["note"], isPrivate: boolean): void {
  const key = reviewTextKeyOf(file, version), taken = tx.fate(reviewTexts, key) === "deleted";
  if (taken ? textsOf(tx, new Set([file]), version).some(one => one.$.private === isPrivate) : tx.get(reviewTexts, key)?.$.private === isPrivate) return;
  const fresh = taken || tx.get(reviewTexts, key) !== undefined;
  tx.create(reviewTexts, { file, version, parts: [], ...raw.length <= reviewLimits.text && { text: raw } }, { ...!fresh && { key }, ...isPrivate && { private: true } });
}

export function deciding(context: Context, reads: Reviews): Pick<Ops, "approveReview" | "sendBackReview" | "checkReview"> {
  const look = async (input: TargetInput & { readonly version?: string | undefined }, eye: Parameters<typeof prepare>[1]) => {
    const seen = await prepare(input, eye, await reads.register(), reads.vault);
    if (input.version && input.version !== seen.note.version) refuse("changed");
    return seen;
  };
  const decide = (tx: Tx, seen: Seen, kind: ReviewDecision["kind"], reason: string) => {
    if (seen.private && !reads.solo) refuse("private");
    const { file, rows } = filed(tx, seen), { version, versionAt } = seen.note, now = rows.length ? reads.of(tx, seen.register, rows, version) : null;
    const round = now?.round ?? 1, known = (now?.held.decisions ?? []).filter(one => one.round === round);
    const entry: ReviewDecision = {
      id: entryId(context.device, tx, kind, `${file}:${round}:${version}:${known.length}`), round, kind, version, versionAt, reason, by: tx.by.person, at: momentOf(tx),
      supersedes: known.map(one => one.id).slice(-reviewLimits.supersedes),
    };
    const key = rows[0]?.review ?? createReview(tx, file, { requests: [], decisions: [entry] }, seen.private);
    if (rows.length) tx.change(reviews, key, { decisions: { add: [entry] } });
    keepText(tx, file, seen.note, seen.private);
    const { state } = evaluateReview({ requests: now?.held.requests ?? [], decisions: [...now?.held.decisions ?? [], entry] }, version);
    return { review: key, file, round, state, version };
  };

  return {
    approveReview: { look, do: (tx, { reason }, seen) => decide(tx, seen, "approve", reason?.trim() ?? "") },
    sendBackReview: {
      look(input, eye) { if (!input.reason.trim()) refuse("no-reason"); return look(input, eye); },
      do: (tx, { reason }, seen) => decide(tx, seen, "send-back", reason.trim()),
    },
    async checkReview(input, eye) {
      const register = await reads.register(), { vault } = reads, target = resolveTarget(input, eye, register, vault), { path, rows } = target;
      const read = target.fileState === "here" && path ? await readVaultFile(path, eye, register, vault) : null;
      const fileState = target.fileState === "here" && read?.is === "missing" ? "unknown" : target.fileState;
      const currentText = read?.is === "ok" ? read.note.raw : null, currentVersion = read?.is === "ok" ? read.note.version : null;
      const nothing = { askedBy: null, people: [], turn: [], enough: "one", due: null, can: [] } as const;
      if (!rows.length) return {
        exists: false, approved: false, review: null, file: target.file, path, title: noteTitle(path, target.file ?? ""), fileState, state: null, round: null,
        currentVersion, approvedVersion: null, reason: "", note: "", waiting: false, since: null, holding: null, others: [], answered: null, ...nothing, ...input.withText && { answeredText: null, currentText }, revision: null,
      };
      const now = reads.of(eye, register, rows, currentVersion), file = target.file ?? now.file;
      const answered = now.answered ?? now.approvedVersion, answeredText = input.withText && answered ? await reviewedText(eye, register, file, answered) : null;
      return {
        exists: true, approved: fileState === "here" && now.state === "approved" && now.approvedVersion !== null, review: now.review, file, path, title: noteTitle(path, now.review), fileState,
        state: now.state, round: now.round, currentVersion, approvedVersion: now.approvedVersion, reason: now.reason, note: now.note, waiting: now.waiting, since: now.since,
        holding: now.holding && summaryOf(now.holding), others: now.others.map(summaryOf), answered: now.answered, ...standingOf(now), ...input.withText && { answeredText, currentText }, revision: now.revision,
      };
    },
  };
}
