import type { OldFile, OldSource } from "../contracts/old-records.ts";
import { login } from "./old-discussion.ts";
import { compare, plain, timeOf, UUID, type Remark } from "./old.ts";

export const policyFile = /^(?:collaboration|agent\/collaboration)\/(?:records\/)?tasks-db\/.+\.jsonl?$/i;
export function isTaskDbRow(row: unknown): boolean {
  if (!plain(row) || row.kind === "doc-meta" || typeof row.path === "string" && row.patch !== undefined) return false;
  if (row.op === "migrate") return plain(row.record) && typeof row.record.id === "string" && UUID.test(row.record.id);
  if (row.op === "delete") return typeof row.id === "string" && UUID.test(row.id);
  return (row.op === "create" || row.op === "update") && typeof row.id === "string" && UUID.test(row.id) && plain(row.values);
}

export interface DocumentLine {
  at: string; file: string; document: string; event: string;
  path: string; line: number; words: string; time: number; seq: number; sign: string; after: string;
  note: string; op: string; actor: string; patch: Record<string, unknown>;
}

function policyRows(path: string, text: string): string[] {
  const body = text.replace(/^\uFEFF/, "");
  if (/\.jsonl$/i.test(path)) return body.split(/\r?\n/);
  let page: unknown;
  try { page = JSON.parse(body); } catch { return [body]; }
  return Array.isArray(page) ? page.map(row => JSON.stringify(row)) : [body];
}

export function *readPolicyDocuments(files: OldFile[], source: OldSource, remarks: Remark[], unread: Remark["says"], sha256: (text: string) => string) {
  const entries = new Map<string, DocumentLine>(), docs = new Map<string, DocumentLine[]>();
  for (const { path, text } of files) for (const [line, words] of policyRows(path, text).entries()) {
    yield;
    if (!words.trim()) continue;
    const invalid = () => remarks.push({ is: "damaged", says: unread, path, line, words });
    let row: unknown;
    try { row = JSON.parse(words); } catch { invalid(); continue; }
    if (isTaskDbRow(row)) continue;
    if (!plain(row) || row.schema !== 1 || row.kind !== "doc-meta" || typeof row.path !== "string" || !row.path || row.path.length > 1_000 || typeof row.at !== "string" ||
      !Number.isFinite(timeOf(row.at)) || !plain(row.patch) || !login(row.actor) || row.actor !== /\/([^/]+?)--[^/]+\.jsonl?$/i.exec(path)?.[1] ||
      typeof row.op !== "string" || !["update", "move", "delete", "restore", "owner"].includes(row.op)) { invalid(); continue; }
    const sign = sha256(JSON.stringify(row)).slice(0, 32);
    if (entries.has(sign)) continue;
    const entry = { path, line, words, sign, at: row.at, file: row.path, document: String(row.doc ?? ""), event: String(row.eventId ?? ""), after: String(row.after ?? ""), time: timeOf(row.at), seq: Number(row.seq) || 0,
      note: source.file(row.path, row.at) ?? row.path, op: row.op, actor: String(row.actor), patch: row.patch };
    entries.set(sign, entry);
    const id = entry.document || entry.note;
    if (!docs.has(id)) docs.set(id, []);
    docs.get(id)!.push(entry);
  }
  const byNote = new Map<string, DocumentLine[]>(), done = new Set<DocumentLine>();
  for (const entry of entries.values()) {
    yield;
    const chain: DocumentLine[] = [];
    let link: DocumentLine | undefined = entry;
    while (link && !done.has(link)) { done.add(link); chain.push(link); link = entries.get(link.after); }
    let floor = link?.time ?? -Infinity;
    for (const next of chain.reverse()) floor = next.time = Math.max(next.time, floor + 1);
  }
  for (const all of docs.values()) {
    yield;
    all.sort((a, b) => a.time - b.time || a.seq - b.seq || compare(a.event, b.event) || compare(a.sign, b.sign));
    const last = all.at(-1)!;
    if (last.op === "delete") continue;
    let location = last;
    for (const entry of all) if (entry.op === "move" || entry.op === "restore") location = entry;
    const group = byNote.get(location.note);
    if (!group) byNote.set(location.note, all);
    else for (const entry of all) group.push(entry);
  }
  return { entries, byNote };
}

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
