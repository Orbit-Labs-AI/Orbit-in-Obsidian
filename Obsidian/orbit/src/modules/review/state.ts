import { normalizeVaultPath, noteTitle as titleOf } from "../../shared/path.ts";
import { reviewKeyOf, reviewRefusals, reviewSeen, reviews, versionOf, type Review, type ReviewFileState, type ReviewKey } from "../../contracts/review.ts";
import { ensureFile, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { digest, Refusal, type By, type Eye, type Files, type Look, type May, type Tx } from "../../kernel/index.ts";

export interface TargetInput { readonly review?: ReviewKey | undefined; readonly file?: FileKey | undefined; readonly path?: string | undefined }
export interface Target { readonly review: ReviewKey | null; readonly file: FileKey | null; readonly path: string | null; readonly fileState: ReviewFileState; readonly rows: readonly Review[] }
export interface ReadNote { readonly path: string; readonly raw: string; readonly version: string; readonly versionAt: number }
/** What a step was decided on: the note as it stands on the disk, read before the step. */
export interface Seen { readonly register: FileRegister | undefined; readonly file: FileKey | null; readonly review: ReviewKey | null; readonly note: ReadNote; readonly private: boolean }
export type NotePrivacy = ReturnType<FileRegister["privacy"]>;
export type VaultRead =
  | { readonly is: "ok"; readonly note: ReadNote; readonly private: boolean }
  | { readonly is: "missing" | "folder" };

export function refuse(code: keyof typeof reviewRefusals): never { throw new Refusal(code, reviewRefusals[code]); }
export const cleanPath = (raw: string) => normalizeVaultPath(raw.trim());
export const noteTitle = (path: string | null, fallback: string): string => path ? titleOf(path) || path : fallback;
export const canonicalFileKey = (register: FileRegister | undefined, key: FileKey, eye: Look): FileKey => register ? register.canonical(key, eye) : key;
export const notePrivacy = (path: string, look: Look, register: FileRegister | undefined): NotePrivacy => register ? register.privacy(path, look) : "unknown";

/** Whether this device showed this very version of the file to this person (review.seen), never just listed or checked. */
export function shownHere(look: Pick<Look, "get" | "by">, file: FileKey, version: string | null): boolean {
  if (!version) return false;
  const row = look.get(reviewSeen, file);
  if (!row || row.version !== version) return false;
  const person = (row as { readonly person?: string }).person;
  return person === undefined || person === look.by.person;
}

/** The single place in review that checks privacy and reads a note from the vault. */
export async function readVaultFile(
  path: string,
  look: Look,
  register: FileRegister | undefined,
  vault: Files,
): Promise<VaultRead> {
  const scope = notePrivacy(path, look, register);
  if (scope === "unknown") return { is: "missing" };
  const info = vault.get(path);
  if (!info) return { is: "missing" };
  if (info.folder) return { is: "folder" };
  const raw = await vault.read(info.path);
  if (notePrivacy(info.path, look, register) !== scope) return { is: "missing" };
  return { is: "ok", note: { path: info.path, raw, version: versionOf(raw), versionAt: info.changed }, private: scope === "private" };
}

/** The record that every device finds first, then those that another device made of the same note before both had met. */
export function inOrder(rows: readonly Review[], file: FileKey): readonly Review[] {
  const first = reviewKeyOf(file);
  return rows.toSorted((a, b) => a.review === first ? -1 : b.review === first ? 1 : a.review < b.review ? -1 : 1);
}
export function reviewsOf(look: Look, register: FileRegister | undefined, file: FileKey): readonly Review[] {
  const canonical = canonicalFileKey(register, file, look);
  return inOrder([...look.all(reviews)].filter(row => row.file && canonicalFileKey(register, row.file, look) === canonical), canonical);
}

export function resolveTarget(input: TargetInput, look: Look, register: FileRegister | undefined, vault: Files | undefined): Target {
  if (!input.review && !input.file && !input.path) refuse("no-target");
  const direct = input.review ? look.get(reviews, input.review) : undefined;
  const givenPath = input.path ? cleanPath(input.path) : null;
  let path = givenPath && notePrivacy(givenPath, look, register) !== "unknown" ? givenPath : null;
  const named = direct?.file ?? input.file ?? (path ? register?.keyOf(path, look) : undefined), file = named ? canonicalFileKey(register, named, look) : null;

  let fileState: ReviewFileState = "unknown";
  if (file && register) {
    const about = register.about(file, look);
    if (about.is === "unknown") {
      if (!direct) return { review: null, file: null, rows: [], path: givenPath, fileState: "unknown" };
      path = null;
    } else if (about.is === "here") {
      if (notePrivacy(about.path, look, register) !== "unknown") { fileState = "here"; path = about.path; }
      else path = null;
    } else {
      fileState = about.is;
      path = about.path ?? path;
    }
  } else if (path && vault?.get(path)) fileState = "here";

  const found = file ? reviewsOf(look, register, file) : [], rows = direct && !found.some(row => row.review === direct.review) ? [direct, ...found] : found;
  return { review: rows[0]?.review ?? input.review ?? (file ? reviewKeyOf(file) : null), file, path: path ?? (rows.length ? null : givenPath), fileState, rows };
}

export async function prepare(input: TargetInput, eye: Eye, register: FileRegister | undefined, vault: Files, needed = false): Promise<Seen> {
  const { rows, fileState, path, file, review } = resolveTarget(input, eye, register, vault);
  if (needed && !rows.length) refuse("no-review");
  if (fileState === "deleted" || fileState === "on-its-way") refuse(fileState);
  if (!path) refuse("no-note");
  const read = await readVaultFile(path, eye, register, vault);
  if (read.is !== "ok") refuse(read.is === "folder" ? "folder" : "no-note");
  return { register, file, review, note: read.note, private: read.private };
}

/** The note's lasting key, made with the first step, and its records as they are in this act. */
export function filed(tx: Tx, { register, file, review, note, private: isPrivate }: Seen): { readonly file: FileKey; readonly rows: readonly Review[] } {
  const known = canonicalFileKey(register, file ?? tx.do(ensureFile, { path: note.path }).file, tx.visible);
  const found = reviewsOf(tx.visible, register, known), direct = review && !found.some(row => row.review === review) ? tx.get(reviews, review) : undefined;
  const rows = (direct ? [direct, ...found] : found).filter(row => row.$.private === isPrivate);
  return { file: known, rows };
}
/** The first record of a note has the key that every device finds. A key is given once: where Undo has taken that record away, it stays away with its answers, and the next one gets a key of its own. */
export const createReview = (tx: Tx, file: FileKey, values: Pick<Review, "requests" | "decisions">, isPrivate = false): ReviewKey => {
  const key = reviewKeyOf(file), fresh = tx.fate(reviews, key) === "deleted" || tx.get(reviews, key) !== undefined;
  return tx.create(reviews, { file, asked: [], ...values }, { ...!fresh && { key }, ...isPrivate && { private: true } });
};
export const entryId = (device: string, tx: Tx, tag: string, seed: string): string => digest(JSON.stringify([device, tx.by.person, tx.by.agent?.id ?? null, tx.now, tag, seed]));
export const momentOf = (tx: Tx): string => new Date(tx.now).toISOString();

/** Pure rule reserving decisions for humans (for undo and conflict guards). */
export function mayChangeReview(field: keyof typeof reviews.fields | "$gone", by: By): May {
  if (!by.agent || field !== "decisions" && field !== "$gone") return { yes: true };
  return { yes: false, code: "person-only", says: { zh: "只有本人能作出或撤回审阅结论。", en: "Only a person can record or alter a review decision." } };
}
