import { resolvedMembers } from "./members.ts";
import type { FileRegister } from "../../contracts/document.ts";
import {
  archiveFolder,
  archiveOf,
  attachmentLists,
  inArchive,
  listFinds,
  moves,
  noteLinks,
  outcomes,
  type NoteLinks,
} from "../../contracts/lifecycle.ts";
import { files, filesChanged, type Context, type Eye, type Files, type Of, type Stop, type Words } from "../../kernel/index.ts";
import { isNoteOrIndex, normalizeVaultPath, pathKey } from "./attachments.ts";

export type ListIssue = Of<typeof listFinds.output>["files"][number];

export interface MoveEdge {
  readonly from: string;
  readonly to: string;
}

export interface PlannedListResult {
  readonly ok: boolean;
  readonly changed: boolean;
  readonly text: string | null;
  readonly issues: readonly ListIssue[];
}

export interface SyncListsResult {
  readonly updated: readonly string[];
  readonly skipped: readonly string[];
  readonly issues: readonly ListIssue[];
}

const SYNC_DELAY_MS = 200;
const MAX_LIST_BYTES = 33_554_432;
const MAX_LIST_ROWS = 100_000;
const PROTECTED_ROOT = /^(?:orbit|collaboration|private|私人|私有)$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function baseName(path: string): string {
  const clean = normalizeVaultPath(path);
  const slash = clean.lastIndexOf("/");
  return slash < 0 ? clean : clean.slice(slash + 1);
}

function dirName(path: string): string {
  const clean = normalizeVaultPath(path);
  const slash = clean.lastIndexOf("/");
  return slash < 0 ? "" : clean.slice(0, slash);
}

function isWithinFolder(path: string, folder: string): boolean {
  const cleanPath = pathKey(path);
  const cleanFolder = pathKey(folder);
  if (!cleanFolder) return false;
  return cleanPath.startsWith(cleanFolder + "/");
}

export function codePointCompare(a: string, b: string): number {
  const left = [...a];
  const right = [...b];
  const limit = Math.min(left.length, right.length);
  for (let i = 0; i < limit; i++) {
    if (left[i] !== right[i]) return left[i]!.codePointAt(0)! - right[i]!.codePointAt(0)!;
  }
  return left.length - right.length;
}

export function comparePathParts(a: string, b: string): number {
  const left = a.split("/");
  const right = b.split("/");
  const limit = Math.min(left.length, right.length);
  for (let i = 0; i < limit; i++) {
    const diff = codePointCompare(left[i]!, right[i]!);
    if (diff !== 0) return diff;
  }
  return left.length - right.length;
}

export function isValidListPath(raw: string): boolean {
  const clean = normalizeVaultPath(raw);
  if (!clean || clean.length > 1000 || !/\.json$/i.test(clean)) return false;
  if (raw.includes("\\") || raw.startsWith("/")) return false;
  const parts = clean.split("/");
  if (parts.length < 2) return false;
  if (parts.some(part => !part || part === "." || part === ".." || part.startsWith("."))) return false;
  if (PROTECTED_ROOT.test(parts[0]!)) return false;
  return true;
}

export function buildForwarder(edges: readonly MoveEdge[]): (path: string) => string {
  const list = edges.filter(
    edge => edge.from && edge.to && pathKey(edge.from) !== pathKey(edge.to),
  );
  const byFrom = new Map<string, number[]>();
  for (let i = 0; i < list.length; i++) {
    const key = pathKey(list[i]!.from);
    let bucket = byFrom.get(key);
    if (!bucket) byFrom.set(key, bucket = []);
    bucket.push(i);
  }
  return (rawPath: string): string => {
    let current = normalizeVaultPath(rawPath);
    let cursor = 0;
    for (let step = 0; cursor < list.length && step < 32; step++) {
      let best = list.length;
      const nfc = current.normalize("NFC");
      const lowered = nfc.toLowerCase();
      for (let end = lowered.length; ; ) {
        const bucket = byFrom.get(lowered.slice(0, end));
        if (bucket) {
          for (const idx of bucket) {
            if (idx >= cursor) {
              if (idx < best) best = idx;
              break;
            }
          }
        }
        const slash = lowered.lastIndexOf("/", end - 1);
        if (slash <= 0) break;
        end = slash;
      }
      if (best >= list.length) break;
      const edge = list[best]!;
      const edgeFromNfc = normalizeVaultPath(edge.from).normalize("NFC");
      const edgeTo = normalizeVaultPath(edge.to);
      current = edgeFromNfc.toLowerCase() === lowered
        ? edgeTo
        : edgeTo + nfc.slice(edgeFromNfc.length);
      cursor = best + 1;
    }
    return current === normalizeVaultPath(rawPath) ? "" : current;
  };
}

function sameStringArray(a: readonly unknown[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function isCountedNote(
  notePath: string,
  listFolder: string,
  archive: string,
  vault: Files,
  isPrivate: (path: string) => boolean,
): boolean {
  const clean = normalizeVaultPath(notePath);
  if (!clean || !/\.md$/i.test(clean)) return false;
  if (clean.split("/").some(part => !part || part.startsWith("."))) return false;
  if (inArchive(clean, archive)) return false;
  if (listFolder && isWithinFolder(clean, listFolder)) return false;
  if (isPrivate(clean)) return false;
  const info = vault.get(clean);
  return Boolean(info && !info.folder);
}

const WHY_INVALID_LIST: Words = {
  en: "This attachment list path is invalid or outside allowed folders.",
  zh: "这份附件清单的路径无效或位于不允许的文件夹内。",
};

const WHY_BROKEN_JSON: Words = {
  en: "This attachment list is not valid JSON or has no attachment entries.",
  zh: "这份附件清单的 JSON 格式无效，或缺少附件条目列表。",
};

const WHY_MISSING_FILE: Words = {
  en: "Listed in the attachment list, but the file is missing.",
  zh: "附件清单中登记了该文件，但文件已不存在。",
};

const WHY_CHANGED_SIZE: Words = {
  en: "The file size no longer matches the attachment list.",
  zh: "文件大小与附件清单中的记录不一致。",
};

const WHY_UNREGISTERED: Words = {
  en: "Attachment in this folder is not yet listed in the attachment list.",
  zh: "这个文件夹中的附件尚未登记到附件清单。",
};

export function planAttachmentList(options: {
  readonly raw: string;
  readonly listPath: string;
  readonly vault: Files;
  readonly links: NoteLinks | undefined;
  readonly archive: string;
  readonly forward?: (path: string) => string;
  readonly removed?: (path: string) => boolean;
  readonly isPrivate?: (path: string) => boolean;
}): PlannedListResult {
  const {
    raw,
    listPath,
    vault,
    links,
    archive,
    forward = () => "",
    removed = () => false,
    isPrivate = () => false,
  } = options;

  const cleanListPath = normalizeVaultPath(listPath);
  const listFolder = dirName(cleanListPath);

  if (raw.length > MAX_LIST_BYTES) {
    return {
      ok: false,
      changed: false,
      text: null,
      issues: [{ of: "list", path: cleanListPath, why: WHY_BROKEN_JSON }],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      changed: false,
      text: null,
      issues: [{ of: "list", path: cleanListPath, why: WHY_BROKEN_JSON }],
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      changed: false,
      text: null,
      issues: [{ of: "list", path: cleanListPath, why: WHY_BROKEN_JSON }],
    };
  }

  const arrayKey = Array.isArray(parsed["assets"])
    ? "assets"
    : Array.isArray(parsed["items"])
      ? "items"
      : null;

  if (!arrayKey) {
    return {
      ok: false,
      changed: false,
      text: null,
      issues: [{ of: "list", path: cleanListPath, why: WHY_BROKEN_JSON }],
    };
  }

  const rows = parsed[arrayKey] as readonly unknown[];
  if (rows.length > MAX_LIST_ROWS) {
    return {
      ok: false,
      changed: false,
      text: null,
      issues: [{ of: "list", path: cleanListPath, why: WHY_BROKEN_JSON }],
    };
  }

  const exactByFolded = new Map<string, string>();
  const folderFiles: string[] = [];
  for (const info of vault.all()) {
    if (info.folder) continue;
    const folded = pathKey(info.path);
    if (!exactByFolded.has(folded)) exactByFolded.set(folded, info.path);
    if (listFolder && isWithinFolder(info.path, listFolder)) {
      folderFiles.push(info.path);
    }
  }

  const ownExact = new Set<string>();
  const registeredKeys = new Set<string>();
  for (const row of rows) {
    if (isPlainObject(row) && typeof row["path"] === "string") {
      ownExact.add(row["path"]);
      registeredKeys.add(pathKey(row["path"]));
    }
  }

  const nextRows: unknown[] = [];
  const issues: ListIssue[] = [];
  let rowChanged = false;
  let droppedAny = false;

  for (const entry of rows) {
    if (!isPlainObject(entry) || typeof entry["path"] !== "string") {
      nextRows.push(entry);
      continue;
    }

    const beforePath = entry["path"];
    const beforeKey = pathKey(beforePath);
    const expectedBytes = typeof entry["bytes"] === "number" && Number.isInteger(entry["bytes"])
      ? entry["bytes"]
      : null;

    let currentPath = beforePath;
    const existing = vault.get(beforePath);
    if (isPrivate(beforePath) || existing && isPrivate(existing.path)) {
      nextRows.push(entry);
      continue;
    }

    if (!existing || existing.folder) {
      const forwarded = normalizeVaultPath(forward(beforePath)) || exactByFolded.get(beforeKey) || "";
      const targetInfo = forwarded ? vault.get(forwarded) : undefined;
      if (forwarded && (isPrivate(forwarded) || targetInfo && isPrivate(targetInfo.path))) {
        nextRows.push(entry);
        continue;
      }
      const targetKey = forwarded ? pathKey(forwarded) : "";
      const heldByOther = forwarded
        ? (targetKey === beforeKey ? ownExact.has(forwarded) : registeredKeys.has(targetKey))
        : false;
      const sizeMismatch = Boolean(
        targetInfo && !targetInfo.folder && expectedBytes !== null && targetInfo.bytes !== expectedBytes,
      );

      if (targetInfo && !targetInfo.folder && !heldByOther && !sizeMismatch) {
        currentPath = targetInfo.path;
        registeredKeys.delete(beforeKey);
        registeredKeys.add(pathKey(currentPath));
      } else if (removed(beforePath)) {
        registeredKeys.delete(beforeKey);
        droppedAny = true;
        continue;
      } else {
        if (sizeMismatch && targetInfo) {
          issues.push({ of: "list", path: targetInfo.path, why: WHY_CHANGED_SIZE });
        }
        if (!inArchive(beforePath, archive)) {
          issues.push({ of: "list", path: beforePath, why: WHY_MISSING_FILE });
        }
      }
    } else if (expectedBytes !== null && existing.bytes !== expectedBytes) {
      issues.push({ of: "list", path: beforePath, why: WHY_CHANGED_SIZE });
    }

    const out: Record<string, unknown> = { ...entry, path: currentPath };
    if (currentPath !== beforePath) {
      rowChanged = true;
      const namesKey = Array.isArray(entry["original_names"])
        ? "original_names"
        : Array.isArray(entry["formerNames"])
          ? "formerNames"
          : null;
      if (namesKey) {
        const prevNames = (entry[namesKey] as readonly unknown[]).filter((v): v is string => typeof v === "string");
        const nextNames = [...new Set([...prevNames, baseName(beforePath), baseName(currentPath)])];
        out[namesKey] = nextNames;
      }
    }

    const notesKey = Array.isArray(entry["related_notes"])
      ? "related_notes"
      : Array.isArray(entry["linkedFrom"])
        ? "linkedFrom"
        : null;
    if (notesKey && links?.complete) {
      const prevNotes = entry[notesKey] as readonly unknown[];
      const liveNotes = [...new Set(
        links.usedBy(currentPath)
          .map(normalizeVaultPath)
          .filter(note => isCountedNote(note, listFolder, archive, vault, isPrivate)),
      )].sort(codePointCompare);
      if (!sameStringArray(prevNotes, liveNotes)) {
        out[notesKey] = liveNotes;
        rowChanged = true;
      }
    }

    nextRows.push(out);
  }

  nextRows.sort((a, b) => {
    if (isPlainObject(a) && isPlainObject(b) && typeof a["path"] === "string" && typeof b["path"] === "string") {
      return comparePathParts(a["path"], b["path"]);
    }
    return 0;
  });

  const orderChanged = nextRows.length !== rows.length || rows.some((row, index) => {
    const next = nextRows[index];
    return isPlainObject(row) && isPlainObject(next) && row["path"] !== next["path"];
  });

  for (const filePath of folderFiles) {
    if (pathKey(filePath) === pathKey(cleanListPath)) continue;
    if (isNoteOrIndex(filePath)) continue;
    if (filePath.split("/").some(part => !part || part.startsWith("."))) continue;
    if (isPrivate(filePath)) continue;
    if (!registeredKeys.has(pathKey(filePath))) {
      issues.push({ of: "list", path: filePath, why: WHY_UNREGISTERED });
    }
  }

  const changed = rowChanged || droppedAny || orderChanged;
  const nextDoc: Record<string, unknown> = { ...parsed, [arrayKey]: nextRows };
  const text = changed ? JSON.stringify(nextDoc, null, 2) + "\n" : raw;

  return { ok: true, changed, text, issues };
}

async function readSharedListFile(
  vault: Files,
  cleanListPath: string,
  isPrivate: (path: string) => boolean,
): Promise<string | null> {
  if (isPrivate(cleanListPath)) return null;
  const info = vault.get(cleanListPath);
  if (!info || info.folder) return null;
  const text = await vault.read(info.path);
  if (isPrivate(info.path)) return null;
  return text;
}

export async function syncAttachmentLists(options: {
  readonly vault: Files;
  readonly links: NoteLinks | undefined;
  readonly archive: string;
  readonly listPaths: readonly string[];
  readonly moves: readonly MoveEdge[];
  readonly removed: ReadonlySet<string>;
  readonly isPrivate?: (path: string) => boolean;
}): Promise<SyncListsResult> {
  const { vault, links, archive, listPaths, moves: moveEdges, removed, isPrivate = () => false } = options;
  const updated: string[] = [];
  const skipped: string[] = [];
  const issues: ListIssue[] = [];

  if (!listPaths.length) return { updated, skipped, issues };
  if (!links || !links.complete) {
    return { updated, skipped: [...listPaths], issues };
  }

  const forward = buildForwarder(moveEdges);
  const isRemoved = (path: string) => removed.has(pathKey(path));

  for (const rawListPath of listPaths.slice(0, 8)) {
    const cleanListPath = normalizeVaultPath(rawListPath);
    if (!isValidListPath(rawListPath) || isPrivate(cleanListPath)) {
      issues.push({ of: "list", path: cleanListPath || rawListPath, why: WHY_INVALID_LIST });
      continue;
    }
    const info = vault.get(cleanListPath);
    if (!info || info.folder) continue;

    let saved = false;
    for (let pass = 0; pass < 2; pass++) {
      let before: string | null;
      try {
        before = await readSharedListFile(vault, cleanListPath, isPrivate);
      } catch {
        issues.push({ of: "list", path: cleanListPath, why: WHY_BROKEN_JSON });
        break;
      }
      if (before === null) break;

      const planned = planAttachmentList({
        raw: before,
        listPath: cleanListPath,
        vault,
        links,
        archive,
        forward,
        removed: isRemoved,
        isPrivate,
      });

      if (!planned.ok) {
        issues.push(...planned.issues);
        break;
      }

      if (!planned.changed || planned.text === null) {
        issues.push(...planned.issues);
        saved = true;
        break;
      }

      const wrote = await vault.write(cleanListPath, before, planned.text);
      if (wrote) {
        updated.push(cleanListPath);
        issues.push(...planned.issues);
        saved = true;
        break;
      }
    }

    if (!saved && !issues.some(i => i.path === cleanListPath)) {
      skipped.push(cleanListPath);
    }
  }

  return { updated, skipped, issues };
}

export async function collectListIssues(options: {
  readonly vault: Files;
  readonly links: NoteLinks | undefined;
  readonly archive: string;
  readonly listPaths: readonly string[];
  readonly isPrivate?: (path: string) => boolean;
}): Promise<readonly ListIssue[]> {
  const { vault, links, archive, listPaths, isPrivate = () => false } = options;
  if (!listPaths.length || !links || !links.complete) return [];

  const issues: ListIssue[] = [];
  for (const rawListPath of listPaths.slice(0, 8)) {
    const cleanListPath = normalizeVaultPath(rawListPath);
    if (!isValidListPath(rawListPath) || isPrivate(cleanListPath)) {
      issues.push({ of: "list", path: cleanListPath || rawListPath, why: WHY_INVALID_LIST });
      continue;
    }
    const info = vault.get(cleanListPath);
    if (!info || info.folder) continue;
    let raw: string | null;
    try {
      raw = await readSharedListFile(vault, cleanListPath, isPrivate);
    } catch {
      issues.push({ of: "list", path: cleanListPath, why: WHY_BROKEN_JSON });
      continue;
    }
    if (raw === null) continue;
    const planned = planAttachmentList({
      raw,
      listPath: cleanListPath,
      vault,
      links,
      archive,
      isPrivate,
    });
    issues.push(...planned.issues);
  }
  return issues;
}

export function collectMoveHistory(
  context: Context,
  recentMoves: readonly MoveEdge[],
): { readonly moves: readonly MoveEdge[]; readonly removed: ReadonlySet<string> } {
  const edges: MoveEdge[] = [];
  const removed = new Set<string>();
  const recentByFrom = new Map<string, string>();
  for (const edge of recentMoves) {
    recentByFrom.set(pathKey(edge.from), pathKey(edge.to));
  }

  const orderedMoves = [...context.all(moves)].sort((a, b) => {
    const ta = String(a.$.made.at ?? "");
    const tb = String(b.$.made.at ?? "");
    return ta < tb ? -1 : ta > tb ? 1 : 0;
  });

  for (const row of orderedMoves) {
    const outcome = context.get(outcomes, row.ticket);
    const state = outcome?.state ?? "pending";
    const members = resolvedMembers(row, outcome);
    if (state === "changed" || state === "blocked") continue;
    if (row.action === "archive" && state === "applied") {
      const dest = outcome?.destination || row.destination;
      if (dest && dest !== row.path) edges.push({ from: row.path, to: dest });
      for (const item of members) {
        if (!item.to || outcome?.left.includes(item.path)) continue;
        if (outcome?.back?.includes(item.path)) {
          edges.push({ from: item.to, to: item.path });
        } else {
          const recentTo = recentByFrom.get(pathKey(item.path));
          if (!recentTo || recentTo === pathKey(item.to)) {
            edges.push({ from: item.path, to: item.to });
          }
        }
      }
    } else if (row.action === "archive" && state === "returned") {
      const dest = outcome?.destination || row.destination;
      if (dest && dest !== row.path) edges.push({ from: dest, to: row.path });
      for (const item of members) {
        if (item.to && !outcome?.left.includes(item.path)) {
          edges.push({ from: item.to, to: item.path });
        }
      }
    } else if (row.action === "delete" && state === "applied") {
      if (!row.folder && !outcome?.left.includes(row.path)) {
        removed.add(pathKey(row.path));
      }
      for (const item of members) {
        if (!outcome?.left.includes(item.path)) {
          removed.add(pathKey(item.path));
        }
      }
    }
  }

  for (const edge of recentMoves) {
    edges.push(edge);
  }

  return { moves: edges, removed };
}

export function createAttachmentListsController(
  context: Context,
  register: FileRegister,
): {
  listIssues(eye: Eye): Promise<readonly ListIssue[]>;
  syncNow(): Promise<SyncListsResult>;
} {
  const recentMoves: MoveEdge[] = [];
  const readArchive = (): string => {
    try {
      return archiveOf(context.setting(archiveFolder));
    } catch {
      return "Archive";
    }
  };
  const readLists = (): readonly string[] => {
    if (context.workspace.kind !== "team") return [];
    return context.setting(attachmentLists);
  };
  const isPrivatePath = (path: string, eye?: Eye): boolean => {
    const scope = register.privacy(path, eye ?? context);
    return scope === "private" || scope === "unknown";
  };

  const syncNow = async (): Promise<SyncListsResult> => {
    if (context.signal.aborted || !context.has(files)) {
      return { updated: [], skipped: [], issues: [] };
    }
    const listPaths = readLists();
    if (!listPaths.length) return { updated: [], skipped: [], issues: [] };
    const vault = context.use(files);
    const links = context.has(noteLinks) ? context.use(noteLinks) : undefined;
    const { moves: moveEdges, removed } = collectMoveHistory(context, recentMoves);
    return syncAttachmentLists({
      vault,
      links,
      archive: readArchive(),
      listPaths,
      moves: moveEdges,
      removed,
      isPrivate: p => isPrivatePath(p),
    });
  };

  const scheduleSync = (): void => {
    if (context.signal.aborted || !readLists().length) return;
    context.work.after(SYNC_DELAY_MS, "lifecycle:attachment-lists", async () => {
      await syncNow();
    });
  };

  context.hear(filesChanged, change => {
    for (const item of change.moved) {
      recentMoves.push({ from: item.from, to: item.to });
      if (recentMoves.length > 500) recentMoves.shift();
    }
    scheduleSync();
  });

  const stops: Stop[] = [
    context.live(moves, {}, scheduleSync),
    context.live(outcomes, {}, scheduleSync),
    context.settings([attachmentLists, archiveFolder], scheduleSync),
  ];
  if (context.has(noteLinks)) {
    stops.push(context.use(noteLinks).watch(scheduleSync));
  }

  context.defer(() => {
    context.work.forget("lifecycle:attachment-lists");
    for (const stop of stops) stop();
  });

  return {
    async listIssues(eye: Eye): Promise<readonly ListIssue[]> {
      if (!context.has(files)) return [];
      const listPaths = readLists();
      if (!listPaths.length) return [];
      const vault = context.use(files);
      const links = context.has(noteLinks) ? context.use(noteLinks) : undefined;
      return collectListIssues({
        vault,
        links,
        archive: readArchive(),
        listPaths,
        isPrivate: p => isPrivatePath(p, eye),
      });
    },
    syncNow,
  };
}
