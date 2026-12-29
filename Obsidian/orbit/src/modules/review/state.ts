import { reviewKeyOf, reviewRefusals, reviews, versionOf, type Review, type ReviewFileState, type ReviewKey } from "../../contracts/review.ts";
import { ensureFile, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { digest, Refusal, type By, type Eye, type Files, type Look, type May, type Tx } from "../../kernel/index.ts";

export interface TargetInput { readonly review?: ReviewKey | undefined; readonly file?: FileKey | undefined; readonly path?: string | undefined }
export interface Target { readonly review: ReviewKey | null; readonly file: FileKey | null; readonly path: string | null; readonly fileState: ReviewFileState; readonly rows: readonly Review[] }
export interface ReadNote { readonly path: string; readonly raw: string; readonly version: string; readonly versionAt: number }
/** What a step was decided on: the note as it stands on the disk, read before the step. */
export interface Seen { readonly register: FileRegister | undefined; readonly file: FileKey | null; readonly review: ReviewKey | null; readonly note: ReadNote }

export function refuse(code: keyof typeof reviewRefusals): never { throw new Refusal(code, reviewRefusals[code]); }
export const cleanPath = (raw: string): string => raw.trim().replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
export const noteTitle = (path: string | null, fallback: string): string => path ? (path.split("/").at(-1) ?? path).replace(/\.md$/i, "") || path : fallback;
export const canonicalFileKey = (register: FileRegister | undefined, key: FileKey, eye: Look): FileKey => register ? register.canonical(key, eye) : key;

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
  let path = input.path ? cleanPath(input.path) : null;
  if (path && look.by.agent && (!register || register.privacy(path, look) === "unknown")) path = null;
  const named = direct?.file ?? input.file ?? (path ? register?.keyOf(path, look) : undefined), file = named ? canonicalFileKey(register, named, look) : null;

  let fileState: ReviewFileState = "unknown";
  if (file && register) {
    const about = register.about(file, look);
    if (look.by.agent && about.is === "unknown") return { review: null, file: null, rows: [], path: null, fileState: "unknown" };
    fileState = about.is;
    if (about.is === "here") path = about.path;
    else if (about.is !== "unknown") path = about.path ?? path;
  } else if (path && vault?.get(path)) fileState = "here";

  const found = file ? reviewsOf(look, register, file) : [], rows = direct && !found.some(row => row.review === direct.review) ? [direct, ...found] : found;
  return { review: rows[0]?.review ?? input.review ?? (file ? reviewKeyOf(file) : null), file, path, fileState, rows };
}

export async function readNote(vault: Files, path: string): Promise<ReadNote> {
  const info = vault.get(path);
  if (!info) refuse("no-note");
  if (info.folder) refuse("folder");
  const raw = await vault.read(path);
  return { path: info.path, raw, version: versionOf(raw), versionAt: info.changed };
}

export async function prepare(input: TargetInput, eye: Eye, register: FileRegister | undefined, vault: Files, needed = false): Promise<Seen> {
  const { rows, fileState, path, file, review } = resolveTarget(input, eye, register, vault);
  if (needed && !rows.length) refuse("no-review");
  if (fileState === "deleted" || fileState === "on-its-way") refuse(fileState);
  if (!path) refuse("no-note");
  return { register, file, review, note: await readNote(vault, path) };
}

/** The note's lasting key, made with the first step, and its records as they are in this act. */
export function filed(tx: Tx, { register, file, review, note }: Seen): { readonly file: FileKey; readonly rows: readonly Review[] } {
  const known = canonicalFileKey(register, file ?? tx.do(ensureFile, { path: note.path }).file, tx.visible), rows = reviewsOf(tx.visible, register, known);
  const direct = review && !rows.some(row => row.review === review) ? tx.get(reviews, review) : undefined;
  return { file: known, rows: direct ? [direct, ...rows] : rows };
}
/** The first record of a note has the key that every device finds. A key is given once: where Undo has taken that record away, it stays away with its answers, and the next one gets a key of its own. */
export const createReview = (tx: Tx, file: FileKey, values: Pick<Review, "requests" | "decisions">): ReviewKey =>
  tx.create(reviews, { file, asked: [], ...values }, tx.fate(reviews, reviewKeyOf(file)) === "deleted" ? {} : { key: reviewKeyOf(file) });
export const entryId = (device: string, tx: Tx, tag: string, seed: string): string => digest(JSON.stringify([device, tx.by.person, tx.by.agent?.id ?? null, tx.now, tag, seed]));
export const momentOf = (tx: Tx): string => new Date(tx.now).toISOString();

/** Pure rule reserving decisions for humans (for undo and conflict guards). */
export function mayChangeReview(field: keyof typeof reviews.fields | "$gone", by: By): May {
  if (!by.agent || field !== "decisions" && field !== "$gone") return { yes: true };
  return { yes: false, code: "person-only", says: { zh: "只有本人能作出或撤回审阅结论。", en: "Only a person can record or alter a review decision." } };
}
