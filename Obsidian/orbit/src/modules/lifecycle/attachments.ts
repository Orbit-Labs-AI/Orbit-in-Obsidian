import { inArchive, type Away, type NoteLinks } from "../../contracts/lifecycle.ts";
import type { FileInfo, Files, Words } from "../../kernel/index.ts";

export type PrivacyState = "private" | "shared" | "unknown";

export interface PlannedAttachment {
  readonly path: string;
  readonly destination: string;
  readonly stays: Words | null;
}

export interface AttachmentPlan {
  readonly known: boolean;
  readonly attachments: readonly PlannedAttachment[] | undefined;
  readonly linksCount: number | undefined;
}

export interface UnusedAttachment {
  readonly path: string;
  readonly bytes: number;
}

export interface UnusedAttachmentsResult {
  readonly complete: boolean;
  readonly unused: readonly UnusedAttachment[];
}

const NOTE_OR_INDEX = /\.(?:md|canvas|base)$/i;
const PROTECTED_ROOT = /^(?:private|私人|私有|collaboration|orbit)$/i;

const USED_ELSEWHERE: Words = {
  en: "Used by another note or canvas.",
  zh: "还有其他笔记或白板在使用它。",
};

const NO_PERMISSION: Words = {
  en: "You do not have permission to move this attachment.",
  zh: "你没有权限移动这个附件。",
};

export function normalizeVaultPath(raw: string): string {
  return raw.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
}

export function pathKey(path: string): string {
  return normalizeVaultPath(path).normalize("NFC").toLowerCase();
}

export function isNoteOrIndex(path: string): boolean {
  return NOTE_OR_INDEX.test(path);
}

export function isProtectedAttachmentPath(path: string): boolean {
  const clean = normalizeVaultPath(path);
  if (!clean) return true;
  const parts = clean.split("/");
  return parts.some(part => !part || part.startsWith(".") || PROTECTED_ROOT.test(part));
}

export function uniqueArchivePath(
  path: string,
  archive: string,
  vault: Files,
  taken: Set<string>,
): string {
  const clean = normalizeVaultPath(path);
  const basePath = archive + "/" + clean;
  const slash = basePath.lastIndexOf("/");
  const dot = basePath.lastIndexOf(".");
  const stem = dot > slash ? basePath.slice(0, dot) : basePath;
  const ext = dot > slash ? basePath.slice(dot) : "";
  for (let i = 0; i < 1000; i++) {
    const candidate = i === 0 ? basePath : stem + " " + String(i) + ext;
    const key = pathKey(candidate);
    if (!taken.has(key) && !vault.get(candidate)) {
      taken.add(key);
      return candidate;
    }
  }
  return basePath;
}

function movingNotes(vault: Files, paths: readonly string[]) {
  return new Set(paths.map(path => {
    const clean = normalizeVaultPath(path);
    return vault.get(clean)?.path ?? clean;
  }));
}

function hasLiveExternalUser(
  attachmentPath: string,
  movingKeys: ReadonlySet<string>,
  archive: string,
  vault: Files,
  links: NoteLinks,
): boolean {
  for (const user of links.usedBy(attachmentPath)) {
    const cleanUser = normalizeVaultPath(user);
    if (!cleanUser) continue;
    const info = vault.get(cleanUser);
    if (info && !info.folder && !movingKeys.has(info.path) && !inArchive(info.path, archive)) return true;
  }
  return false;
}

export function planAttachments(options: {
  readonly notePaths: readonly string[];
  readonly action: Away;
  readonly archive: string;
  readonly vault: Files;
  readonly links: NoteLinks | undefined;
  readonly listPaths?: readonly string[];
  readonly privacyOf?: (path: string) => PrivacyState;
  readonly includePrivate?: boolean;
  readonly pathAllowed?: (from: string, to: string) => boolean;
}): AttachmentPlan {
  const {
    notePaths,
    action,
    archive,
    vault,
    links,
    listPaths = [],
    privacyOf = () => "shared",
    includePrivate = true,
    pathAllowed,
  } = options;

  if (!links || !links.complete) {
    return { known: false, attachments: undefined, linksCount: undefined };
  }

  const movingKeys = movingNotes(vault, notePaths);
  const listKeys = new Set(listPaths.map(pathKey));
  const sourceHasPrivate = notePaths.some(p => privacyOf(p) === "private");

  const incomingNotes = new Set<string>();
  const candidateMap = new Map<string, FileInfo>();

  for (const notePath of notePaths) {
    for (const referrer of links.usedBy(notePath)) {
      const cleanRef = normalizeVaultPath(referrer);
      if (!cleanRef) continue;
      const refInfo = vault.get(cleanRef);
      if (!refInfo || refInfo.folder || movingKeys.has(refInfo.path) || inArchive(refInfo.path, archive)) continue;
      const refPrivacy = privacyOf(refInfo.path);
      if (refPrivacy === "unknown") continue;
      if (!sourceHasPrivate && refPrivacy === "private") continue;
      if (!includePrivate && refPrivacy === "private") continue;
      incomingNotes.add(refInfo.path);
    }

    for (const used of links.uses(notePath)) {
      const clean = normalizeVaultPath(used);
      if (!clean || isNoteOrIndex(clean) || inArchive(clean, archive)) continue;
      if (listKeys.has(pathKey(clean))) continue;
      const info = vault.get(clean);
      if (!info || info.folder) continue;
      const priv = privacyOf(info.path);
      if (priv === "unknown") continue;
      if (!sourceHasPrivate && priv === "private") continue;
      if (!includePrivate && priv === "private") continue;
      if (priv !== "private" && isProtectedAttachmentPath(info.path)) continue;
      if (!candidateMap.has(info.path)) candidateMap.set(info.path, info);
    }
  }

  const sortedPaths = [...candidateMap.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const takenDestinations = new Set<string>();
  if (action === "archive" && sortedPaths.length > 0) {
    for (const info of vault.all()) {
      if (!info.folder && inArchive(info.path, archive)) {
        takenDestinations.add(pathKey(info.path));
      }
    }
  }
  const planned: PlannedAttachment[] = [];

  for (const attPath of sortedPaths) {
    const usedElsewhere = hasLiveExternalUser(attPath, movingKeys, archive, vault, links);
    const destination = action === "archive" && !usedElsewhere
      ? uniqueArchivePath(attPath, archive, vault, takenDestinations)
      : "";
    let stays: Words | null = null;
    if (usedElsewhere) {
      stays = USED_ELSEWHERE;
    } else if (pathAllowed && !pathAllowed(attPath, destination)) {
      stays = NO_PERMISSION;
    }
    planned.push({
      path: attPath,
      destination: stays ? "" : destination,
      stays,
    });
  }

  return {
    known: true,
    attachments: planned,
    linksCount: incomingNotes.size,
  };
}

export function isAttachmentExclusiveNow(options: {
  readonly path: string;
  readonly movingNotePaths: readonly string[];
  readonly archive: string;
  readonly vault: Files;
  readonly links: NoteLinks | undefined;
}): boolean {
  const { path, movingNotePaths, archive, vault, links } = options;
  if (!links || !links.complete) return false;
  const clean = normalizeVaultPath(path);
  if (!clean || inArchive(clean, archive)) return false;
  const info = vault.get(clean);
  if (!info || info.folder) return false;
  const movingKeys = movingNotes(vault, movingNotePaths);
  return !hasLiveExternalUser(info.path, movingKeys, archive, vault, links);
}

export function findUnusedAttachments(options: {
  readonly vault: Files;
  readonly links: NoteLinks | undefined;
  readonly archive: string;
  readonly listPaths?: readonly string[];
  readonly privacyOf?: (path: string) => PrivacyState;
  readonly includePrivate?: boolean;
}): UnusedAttachmentsResult {
  const {
    vault,
    links,
    archive,
    listPaths = [],
    privacyOf = () => "shared",
    includePrivate = false,
  } = options;

  if (!links || !links.complete) {
    return { complete: false, unused: [] };
  }

  const listKeys = new Set(listPaths.map(pathKey));
  const unused: UnusedAttachment[] = [];

  for (const info of vault.all()) {
    if (info.folder) continue;
    const clean = normalizeVaultPath(info.path);
    if (!clean || isNoteOrIndex(clean) || inArchive(clean, archive)) continue;
    if (listKeys.has(pathKey(clean))) continue;
    const priv = privacyOf(clean);
    if (priv === "unknown") continue;
    if (!includePrivate && priv === "private") continue;
    if (priv !== "private" && isProtectedAttachmentPath(clean)) continue;
    const hasUser = links.usedBy(clean).some(user => {
      const u = normalizeVaultPath(user);
      if (!u || inArchive(u, archive)) return false;
      const uInfo = vault.get(u);
      return Boolean(uInfo && !uInfo.folder);
    });
    if (!hasUser) {
      unused.push({ path: info.path, bytes: info.bytes });
    }
  }

  unused.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { complete: true, unused };
}
