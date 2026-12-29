import { plain, timeOf, UUID } from "./old.ts";

export const oldDocuments = /^(?:Collaboration|Agent\/collaboration)\/(?:log\/)?documents\/.+\.json$/;
export interface EarlierMove {
  readonly from: string;
  readonly to: string | null;
  readonly at: string;
  readonly event: "moved" | "deleted" | "restored";
  readonly id: string;
  readonly by: string;
  readonly doc: string;
  readonly commit: string;
}
export const earlierNote = (path: unknown): path is string => typeof path === "string" && /\.md$/i.test(path) &&
  path.length <= 1_000 && !/[\\:\x00-\x1f]/.test(path) && !path.split("/").some(part => !part || part.startsWith("."));

export function earlierMove(text: string): EarlierMove | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!plain(raw) || raw.schema !== 1 || typeof raw.id !== "string" || !raw.id || !earlierNote(raw.path) ||
    typeof raw.at !== "string" || !Number.isFinite(timeOf(raw.at)) || typeof raw.by !== "string" ||
    typeof raw.documentId !== "string" || raw.event !== "deleted" && raw.event !== "restored" && raw.event !== "moved" ||
    (raw.event === "moved" ? !earlierNote(raw.to) || raw.to === raw.path : raw.to !== "")) return null;
  return { id: raw.id, event: raw.event, from: raw.path, to: raw.event === "moved" ? String(raw.to) : null,
    at: raw.at, by: raw.by, doc: raw.documentId, commit: typeof raw.commit === "string" ? raw.commit : "" };
}

export const earlierChecks = { plain, timeOf, UUID, earlierNote };
