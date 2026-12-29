import {
  evaluateReview, reviewKeyOf, reviewRefusals, reviews, versionOf,
  type Review, type ReviewDecision, type ReviewEvaluation, type ReviewFileState, type ReviewKey, type ReviewRequest,
} from "../../contracts/review.ts";
import type { FileKey, FileRegister } from "../../contracts/document.ts";
import { Refusal, type Archive, type By, type Files, type Look, type May } from "../../kernel/index.ts";

export interface TargetInput { readonly review?: ReviewKey | undefined; readonly file?: FileKey | undefined; readonly path?: string | undefined }
export interface MergedReview { readonly primary: Review; readonly rows: readonly Review[]; readonly requests: readonly ReviewRequest[]; readonly decisions: readonly ReviewDecision[] }
export interface ResolvedTarget { readonly reviewKey: ReviewKey | null; readonly fileKey: FileKey | null; readonly path: string | null; readonly fileState: ReviewFileState; readonly merged: MergedReview | null }
export interface ReadNote { readonly path: string; readonly raw: string; readonly version: string; readonly versionAt: number }

export function refuse(code: keyof typeof reviewRefusals): never { throw new Refusal(code, reviewRefusals[code]); }
export const cleanPath = (raw: string): string => raw.trim().replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
export const noteTitle = (path: string | null, fallback: string): string => path ? (path.split("/").at(-1) ?? path).replace(/\.md$/i, "") || path : fallback;
export const sameFileKey = (register: FileRegister | undefined, a: FileKey, b: FileKey, eye?: Look): boolean => a === b || (register ? register.same(a, b, eye) : false);
export const canonicalFileKey = (register: FileRegister | undefined, key: FileKey, eye?: Look): FileKey => register ? register.canonical(key, eye) : key;

export function findReviewsForFile(look: Look, register: FileRegister | undefined, file: FileKey): Review[] {
  const canonical = canonicalFileKey(register, file, look), preferred = reviewKeyOf(canonical), out: Review[] = [];
  for (const row of look.all(reviews)) if (row.file && sameFileKey(register, row.file, canonical, look)) out.push(row);
  return out.sort((a, b) => a.review === preferred ? -1 : b.review === preferred ? 1 : a.review.localeCompare(b.review));
}

export function mergeReviews(rows: readonly Review[]): MergedReview | null {
  if (!rows.length) return null;
  if (rows.length === 1) return { primary: rows[0]!, rows, requests: rows[0]!.requests, decisions: rows[0]!.decisions };
  const reqs = new Map<string, ReviewRequest>(), decs = new Map<string, ReviewDecision>();
  for (const row of rows) {
    for (const r of row.requests) reqs.set(r.id, r);
    for (const d of row.decisions) decs.set(d.id, d);
  }
  return { primary: rows[0]!, rows, requests: [...reqs.values()], decisions: [...decs.values()] };
}

export function resolveTarget(input: TargetInput, look: Look, register: FileRegister | undefined, vault: Files | undefined): ResolvedTarget {
  if (!input.review && !input.file && !input.path) refuse("no-target");
  const direct = input.review ? look.get(reviews, input.review) : undefined;
  let path = input.path ? cleanPath(input.path) : null;
  if (path && look.by.agent && (!register || register.privacy(path, look) === "unknown")) path = null;
  const requested = direct?.file ?? input.file ?? (path && register?.keyOf(path, look));
  const fileKey = requested ? canonicalFileKey(register, requested, look) : null;

  let fileState: ReviewFileState = "unknown";
  if (fileKey && register) {
    const about = register.about(fileKey, look);
    if (look.by.agent && about.is === "unknown") return { reviewKey: null, fileKey: null, path: null, fileState: "unknown", merged: null };
    fileState = about.is;
    if (about.is === "here") path = about.path;
    else if (about.is !== "unknown") path = about.path ?? path;
  } else if (path && vault?.get(path)) fileState = "here";

  const rows = fileKey ? findReviewsForFile(look, register, fileKey) : direct ? [direct] : [];
  if (direct && !rows.some(r => r.review === direct.review)) rows.unshift(direct);
  const merged = mergeReviews(rows);
  return { reviewKey: merged?.primary.review ?? input.review ?? (fileKey ? reviewKeyOf(fileKey) : null), fileKey, path, fileState, merged };
}

export async function readCurrentNote(vault: Files, path: string): Promise<ReadNote> {
  const info = vault.get(path);
  if (!info) refuse("no-note");
  if (info.folder) refuse("folder");
  const raw = await vault.read(path);
  return { path: info.path, raw, version: versionOf(raw), versionAt: info.changed };
}

export async function readApprovedSnapshot(archive: Pick<Archive, "text">, rows: readonly Review[], wantedVersion: string | null): Promise<string | null> {
  if (!wantedVersion) return null;
  for (const row of rows) {
    if (!row.snapshot.length) continue;
    try {
      const { text, clashes } = await archive.text(reviews, row.review, "snapshot");
      if (versionOf(text) === wantedVersion) return text;
      for (const clash of clashes) if (versionOf(clash.theirs) === wantedVersion) return clash.theirs;
    } catch {}
  }
  return null;
}

export const describeDecision = ({ id, round, kind, version, versionAt, reason, by, at }: ReviewDecision) =>
  ({ id, round, kind, version, versionAt, reason, by, at });

export const evaluateMerged = (merged: MergedReview, currentVersion?: string | null): ReviewEvaluation =>
  evaluateReview({ requests: merged.requests, decisions: merged.decisions }, currentVersion);

/** Pure rule reserving decisions and approved snapshots for humans (for undo and conflict guards). */
export function mayChangeReview(field: keyof typeof reviews.fields | "$gone", by: By): May {
  if (!by.agent) return { yes: true };
  if (field === "decisions" || field === "snapshot" || field === "snapshotVersion" || field === "$gone") {
    return { yes: false, code: "person-only", says: { zh: "只有本人能作出或撤回审阅结论。", en: "Only a person can record or alter a review decision." } };
  }
  return { yes: true };
}
