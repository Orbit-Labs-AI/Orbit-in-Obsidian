import { isOrbitRoot } from "../../shared/orbit-root.ts";
import { ensureFile, type FileKey, type FileRegister } from "../../contracts/document.ts";
import {
  archiveFolder, archiveNote, archiveOf, attachmentLists, inArchive, limits, moves, noteLinks, outcomes,
  type Away, type Confirmation, type Disposal, type NoteLinks,
} from "../../contracts/lifecycle.ts";
import { pathRules, reference, type Action, type PathRule, type Reference, type References } from "../../contracts/reference.ts";
import { planDeletion } from "./deletion.ts";
import {
  digest, files, Refusal, type Context, type Eye, type FileInfo, type Files, type Item, type Look, type Rec, type Revision, type Words,
} from "../../kernel/index.ts";
import { resolvedMembers } from "./members.ts";
import { localDay } from "../../shared/day.ts";
import { normalizeVaultPath, pathKey, planAttachments, type PlannedAttachment, type PrivacyState } from "./attachments.ts";

export const expectedModules = ["task", "comment", "decision", "review", "project", "message", "attachments"] as const;
const DATED_SUFFIX = /^(.*) \(archived (\d{4}-\d{2}-\d{2})\)(?: (\d+))?$/;

export const changed = () => new Refusal("outdated", archiveNote.refuses.outdated);
const privateRefusal = () => new Refusal("private", ensureFile.refuses!.private!);
const teamRulesMissing = () => new Refusal("not-allowed", {
  en: "Orbit cannot verify who has permission to move these files here, so nothing was moved.",
  zh: "当前无法检查谁有权移动这些文件，因此未执行移动。",
});

export type ProofFn = (vault: Files, path: string, kind?: "auto" | "note" | "attachment") => Promise<string>;

export interface PlanDeps {
  readonly context: Context;
  readonly register: FileRegister;
  readonly proof: ProofFn;
  readonly referenceSources: () => readonly Item<Record<never, never>, References>[];
  readonly pathRuleSources: () => readonly Item<Record<never, never>, PathRule>[];
}

export interface PlannedFile {
  readonly path: string;
  readonly destination: string;
  readonly evidence: string;
  readonly key: FileKey | undefined;
}

export interface PlannedRoot {
  readonly path: string;
  readonly destination: string;
  readonly folder: boolean;
  readonly files: readonly PlannedFile[];
  readonly evidence: string;
  readonly moveTicket?: Rec<typeof moves>["ticket"] | undefined;
  readonly partialRestore?: boolean | undefined;
  readonly alreadyBack?: boolean | undefined;
}

export interface PlannedEntry extends Reference {
  readonly module: string;
}

function planned(entry: Reference, module: string): PlannedEntry {
  return {
    id: entry.id, module, files: entry.files, stays: entry.stays,
    get title() { return entry.title; },
    get revisions() { return entry.revisions; },
    get along() { return entry.along; },
    take: (tx, action) => entry.take(tx, action),
    ...(entry.attach ? { attach: (tx, from, to) => entry.attach!(tx, from, to) } : {}),
  };
}

export interface PlannedAlong {
  readonly path: string;
  readonly to: string;
  readonly evidence: string;
}

export interface ActionPlan {
  readonly action: Action;
  readonly private: boolean;
  readonly roots: readonly PlannedRoot[];
  readonly entries: readonly PlannedEntry[];
  readonly along: readonly PlannedAlong[];
  readonly disposal?: Disposal;
  readonly answer: {
    readonly stamp: string;
    readonly roots: readonly { readonly path: string; readonly destination: string; readonly folder: boolean; readonly files: number }[];
    readonly records: readonly { readonly id: string; readonly module: string; readonly title: Words; readonly stays: Words | null; readonly along: readonly Words[] }[];
    readonly unknown: readonly string[];
    readonly expect: readonly Revision[];
    readonly attachments?: readonly PlannedAttachment[];
    readonly links?: number;
    readonly goes?: "archive" | "vault" | "system" | "gone" | "back";
    readonly uncopied?: number;
  };
}

export function cleanPath(raw: string): string {
  return normalizeVaultPath(raw);
}

export function isSystemProtected(path: string): boolean {
  const clean = cleanPath(path);
  if (!clean || /[\0:]/.test(clean)) return true;
  const parts = clean.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || part.startsWith("."))) return true;
  return isOrbitRoot(parts[0]!);
}



export function indexVaultByKey(vault: Files): Map<string, FileInfo> {
  const map = new Map<string, FileInfo>();
  for (const info of vault.all()) {
    const key = pathKey(info.path);
    if (!map.has(key)) map.set(key, info);
  }
  return map;
}

function splitName(fullPath: string): { readonly dir: string; readonly stem: string; readonly ext: string } {
  const slash = fullPath.lastIndexOf("/");
  const dir = slash < 0 ? "" : fullPath.slice(0, slash);
  const leaf = slash < 0 ? fullPath : fullPath.slice(slash + 1);
  const dot = leaf.lastIndexOf(".");
  if (dot > 0) return { dir, stem: leaf.slice(0, dot), ext: leaf.slice(dot) };
  return { dir, stem: leaf, ext: "" };
}

function resolveExistingFolders(desired: string, existingByKey: ReadonlyMap<string, FileInfo>): string {
  const parts = desired.split("/");
  if (parts.length <= 1) return desired;
  let prefix = "";
  for (let i = 0; i < parts.length - 1; i++) {
    const candidate = prefix ? `${prefix}/${parts[i]}` : parts[i]!;
    const hit = existingByKey.get(pathKey(candidate));
    prefix = hit && hit.folder ? hit.path : candidate;
  }
  return `${prefix}/${parts[parts.length - 1]}`;
}

export function resolveArchiveFolderPath(
  sourceFolder: string,
  archive: string,
  to: string | undefined,
  existingByKey: ReadonlyMap<string, FileInfo>,
): string {
  const base = to ? cleanPath(to) : archive;
  const desired = to ? `${base}/${sourceFolder.split("/").pop()}` : `${base}/${sourceFolder}`;
  const parts = desired.split("/");
  let prefix = "";
  for (const part of parts) {
    const candidate = prefix ? `${prefix}/${part}` : part;
    const hit = existingByKey.get(pathKey(candidate));
    prefix = hit && hit.folder ? hit.path : candidate;
  }
  return prefix;
}

export function datedArchivePath(
  desiredRaw: string,
  existingByKey: ReadonlyMap<string, FileInfo>,
  takenKeys: Set<string>,
  day: string,
  vault?: Files,
): string {
  const resolved = resolveExistingFolders(desiredRaw, existingByKey);
  const firstKey = pathKey(resolved);
  if (!existingByKey.has(firstKey) && !takenKeys.has(firstKey) && !vault?.get(resolved)) {
    takenKeys.add(firstKey);
    return resolved;
  }
  return nextDatedCandidate(resolved, existingByKey, takenKeys, day, vault);
}

export function nextDatedCandidate(
  occupiedPath: string,
  existingByKey: ReadonlyMap<string, FileInfo>,
  takenKeys: Set<string>,
  day: string,
  vault?: Files,
): string {
  const { dir, stem, ext } = splitName(occupiedPath);
  const match = DATED_SUFFIX.exec(stem);
  const baseStem = match ? match[1]! : stem;
  const useDay = match ? match[2]! : day;
  const start = match ? (match[3] ? Number(match[3]) + 1 : 2) : 1;
  const prefix = dir ? `${dir}/` : "";
  for (let n = start; n < start + 1000; n++) {
    const suffix = n === 1 ? ` (archived ${useDay})` : ` (archived ${useDay}) ${n}`;
    const candidate = `${prefix}${baseStem}${suffix}${ext}`;
    const key = pathKey(candidate);
    if (!existingByKey.has(key) && !takenKeys.has(key) && !vault?.get(candidate)) {
      takenKeys.add(key);
      return candidate;
    }
  }
  throw new Refusal("conflict", { en: "No free archive name was found.", zh: "找不到可用的归档文件名。" });
}

export function rawTargets(input: Pick<Confirmation, "path" | "paths">): string[] {
  const list = input.paths ?? (input.path ? [input.path] : []);
  if (!list.length || list.length > limits.roots) {
    throw new Refusal("invalid", { en: "Choose at least one file or folder.", zh: "请至少选择一个文件或文件夹。" });
  }
  return list.map(raw => {
    const clean = cleanPath(raw);
    if (!clean || isSystemProtected(clean)) {
      throw new Refusal("invalid", { en: "Select files outside protected folders.", zh: "请选择受保护文件夹之外的文件。" });
    }
    return clean;
  });
}

function deduplicateRoots(selected: readonly FileInfo[]): FileInfo[] {
  const folders = selected.filter(item => item.folder);
  const seen = new Set<string>();
  const out: FileInfo[] = [];
  for (const item of selected) {
    const key = pathKey(item.path);
    if (seen.has(key)) continue;
    const insideOther = folders.some(dir => {
      const dirKey = pathKey(dir.path);
      return dirKey !== key && key.startsWith(dirKey + "/");
    });
    if (insideOther) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export async function checkTeamRules(
  deps: PlanDeps,
  action: Action,
  pathsToCheck: readonly string[],
  eye: Look,
): Promise<readonly PathRule[]> {
  if (deps.context.workspace.kind !== "team") return [];
  const items = deps.pathRuleSources();
  if (!items.length) throw teamRulesMissing();
  const rules = await Promise.all(items.map(item => item.code ?? item.load()));
  for (const targetPath of pathsToCheck) {
    for (const rule of rules) {
      const verdict = rule(eye.by, action, targetPath, eye);
      if (!verdict.yes) {
        throw new Refusal(verdict.code ?? "not-allowed", verdict.says ?? {
          en: "You do not have permission to change this file.",
          zh: "你没有权限修改这个文件。",
        });
      }
    }
  }
  return rules;
}

function checkBatchPrivacy(
  deps: PlanDeps,
  filePaths: readonly string[],
  eye: Look,
): boolean {
  let seen: "private" | "shared" | undefined;
  for (const filePath of filePaths) {
    const scope: PrivacyState = deps.register.privacy(filePath, eye);
    if (scope === "unknown") throw privateRefusal();
    if (seen && seen !== scope) throw privateRefusal();
    seen = scope;
  }
  const isPrivate = seen === "private";
  if (isPrivate && eye.by.person !== deps.context.me) throw privateRefusal();
  return isPrivate;
}

function findMoveForRestore(
  eye: Look,
  targetPath: string,
  archive: string,
): { readonly move: Rec<typeof moves>; readonly outcome: Rec<typeof outcomes> | undefined; readonly member?: { readonly path: string; readonly to: string; readonly evidence?: string | undefined }; readonly partial: boolean } | undefined {
  const key = pathKey(targetPath);
  const allMoves = [...eye.all(moves)].sort((a, b) => (b.$.made.at ?? "").localeCompare(a.$.made.at ?? ""));
  for (const row of allMoves) {
    const outcome = eye.get(outcomes, row.ticket);
    if (outcome?.state === "returned") continue;
    const actualDest = outcome?.destination ?? row.destination;
    if (!row.folder) {
      if ((actualDest && pathKey(actualDest) === key) || pathKey(row.path) === key) {
        return { move: row, outcome, partial: false };
      }
    } else {
      if ((actualDest && pathKey(actualDest) === key) || pathKey(row.path) === key) {
        return { move: row, outcome, partial: false };
      }
      const member = resolvedMembers(row, outcome).find(item => (item.to && pathKey(item.to) === key) || pathKey(item.path) === key);
      if (member) {
        return { move: row, outcome, member, partial: true };
      }
    }
  }
  if (inArchive(targetPath, archive)) return undefined;
  return undefined;
}

async function planRestore(
  deps: PlanDeps,
  input: Pick<Confirmation, "path" | "paths">,
  eye: Look,
): Promise<ActionPlan> {
  const vault = deps.context.use(files);
  const archive = archiveOf(deps.context.setting(archiveFolder));
  const targets = rawTargets(input);
  const existingByKey = indexVaultByKey(vault);
  const plannedRoots: PlannedRoot[] = [];
  const allKeys = new Set<FileKey>();
  const privacyPaths: string[] = [];
  const rulePaths: string[] = [];

  for (const targetPath of targets) {
    const existing = vault.get(targetPath);
    const match = findMoveForRestore(eye, targetPath, archive);
    if (existing && existing.folder) {
      if (!inArchive(existing.path, archive)) {
        throw new Refusal("invalid", { en: "Choose an archived or deleted file or folder to restore.", zh: "请选择已归档或已删除的文件或文件夹进行恢复。" });
      }
      const prefix = pathKey(existing.path) + "/";
      const children = [...vault.all()]
        .filter(info => !info.folder && pathKey(info.path).startsWith(prefix))
        .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      const memberMap = new Map((match ? resolvedMembers(match.move, match.outcome) : []).map(item => [pathKey(item.to), item.path]));
      const plannedFiles: PlannedFile[] = [];
      for (const child of children) {
        if (match && !memberMap.has(pathKey(child.path))) continue;
        const orig = memberMap.get(pathKey(child.path))
          ?? (inArchive(child.path, archive) ? child.path.slice(archive.length + 1) : child.path);
        const ev = await deps.proof(vault, child.path);
        for (const k of deps.register.keysOf(child.path, eye)) allKeys.add(k);
        for (const k of deps.register.keysOf(orig, eye)) allKeys.add(k);
        privacyPaths.push(child.path, orig);
        rulePaths.push(child.path, orig);
        plannedFiles.push({ path: child.path, destination: orig, evidence: ev, key: deps.register.keyOf(child.path, eye) });
      }
      const rootDest = match && !match.partial ? match.move.path : existing.path.slice(archive.length + 1);
      plannedRoots.push({
        path: existing.path,
        destination: rootDest,
        folder: true,
        files: plannedFiles,
        evidence: digest(JSON.stringify(plannedFiles.map(f => [f.path, f.evidence]))),
        moveTicket: match && !match.partial ? match.move.ticket : undefined,
        partialRestore: false,
      });
    } else if (existing && !existing.folder) {
      const returnedInPlace = !inArchive(existing.path, archive)
        && !!match
        && pathKey(match.member?.path ?? match.move.path) === pathKey(existing.path);
      if (!inArchive(existing.path, archive) && !returnedInPlace) {
        throw new Refusal("invalid", { en: "Choose an archived or deleted file to restore.", zh: "请选择已归档或已删除的文件进行恢复。" });
      }
      const orig = returnedInPlace
        ? existing.path
        : (match?.member?.path ?? (match && !match.partial ? match.move.path : existing.path.slice(archive.length + 1)));
      const ev = await deps.proof(vault, existing.path);
      const key = deps.register.keyOf(existing.path, eye) ?? deps.register.keyOf(orig, eye) ?? match?.move.file ?? undefined;
      for (const k of deps.register.keysOf(existing.path, eye)) allKeys.add(k);
      for (const k of deps.register.keysOf(orig, eye)) allKeys.add(k);
      if (key) allKeys.add(key);
      privacyPaths.push(existing.path, orig);
      rulePaths.push(existing.path, orig);
      plannedRoots.push({
        path: existing.path,
        destination: orig,
        folder: false,
        files: [{ path: existing.path, destination: orig, evidence: ev, key }],
        evidence: ev,
        moveTicket: match?.move.ticket,
        partialRestore: match?.partial ?? false,
        alreadyBack: returnedInPlace,
      });
    } else if (match) {
      const move = match.move;
      if (match.member) {
        const orig = match.member.path;
        const key = deps.register.keyOf(orig, eye);
        for (const k of deps.register.keysOf(orig, eye)) allKeys.add(k);
        privacyPaths.push(orig);
        rulePaths.push(orig);
        plannedRoots.push({
          path: match.member.to || orig,
          destination: orig,
          folder: false,
          files: [{ path: match.member.to || orig, destination: orig, evidence: match.member.evidence ?? "", key }],
          evidence: match.member.evidence ?? "",
          moveTicket: move.ticket,
          partialRestore: true,
        });
      } else if (move.folder) {
        const plannedFiles: PlannedFile[] = resolvedMembers(move, match.outcome).filter(item => !match.outcome?.back.includes(item.path)).map(item => {
          const k = deps.register.keyOf(item.path, eye);
          for (const fk of deps.register.keysOf(item.path, eye)) allKeys.add(fk);
          privacyPaths.push(item.path);
          rulePaths.push(item.path);
          return { path: item.to || item.path, destination: item.path, evidence: item.evidence ?? "", key: k };
        });
        plannedRoots.push({
          path: move.destination || move.path,
          destination: move.path,
          folder: true,
          files: plannedFiles,
          evidence: move.evidence,
          moveTicket: move.ticket,
          partialRestore: false,
        });
      } else {
        const orig = move.path;
        const key = move.file ?? deps.register.keyOf(orig, eye) ?? undefined;
        if (key) allKeys.add(key);
        for (const fk of deps.register.keysOf(orig, eye)) allKeys.add(fk);
        privacyPaths.push(orig);
        rulePaths.push(orig);
        plannedRoots.push({
          path: move.destination || orig,
          destination: orig,
          folder: false,
          files: [{ path: match.outcome?.destination || move.destination || orig, destination: orig, evidence: move.evidence, key }],
          evidence: move.evidence,
          moveTicket: move.ticket,
          partialRestore: false,
        });
      }
    } else {
      throw new Refusal("missing", { en: "That file could not be found to restore.", zh: "找不到要恢复的文件。" });
    }
  }

  for (const root of plannedRoots) {
    if (root.alreadyBack) continue;
    for (const file of root.files) {
      if (existingByKey.has(pathKey(file.destination))) {
        throw new Refusal("conflict", {
          en: "Another file is already at that path.",
          zh: "目标路径已存在其他文件。",
        });
      }
    }
  }

  await checkTeamRules(deps, "restore", rulePaths, eye);
  const isPrivate = checkBatchPrivacy(deps, privacyPaths, eye);

  const available = deps.referenceSources();
  const providers = await Promise.all(available.map(item => item.code ?? item.load()));
  const keys = [...allKeys];
  const entries: PlannedEntry[] = providers.flatMap((get, i) =>
    get(keys, eye, "restore").map(entry => planned(entry, available[i]!.module)),
  );
  const unknown = expectedModules.filter(name =>
    name !== "attachments" && !available.some(item => item.module === name),
  );
  const records = entries.map(({ id, module, title, stays, along = [] }) => ({ id, module, title, stays, along }));
  const moveRevs: Revision[] = [];
  for (const root of plannedRoots) {
    if (!root.moveTicket) continue;
    const m = eye.get(moves, root.moveTicket);
    if (m) moveRevs.push(m.$.revision);
    const o = eye.get(outcomes, root.moveTicket);
    if (o) moveRevs.push(o.$.revision);
  }
  const expect = [...new Set([...entries.flatMap(entry => entry.revisions), ...moveRevs])];
  const rootsOut = plannedRoots.map(r => ({ path: r.path, destination: r.destination, folder: r.folder, files: r.files.length }));
  const stamp = digest(JSON.stringify([
    "restore", rootsOut, plannedRoots.map(r => r.evidence), keys, unknown, records, expect,
  ]));

  return {
    action: "restore",
    private: isPrivate,
    roots: plannedRoots,
    entries,
    along: [],
    answer: {
      stamp,
      roots: rootsOut,
      records,
      unknown,
      expect,
      goes: "back",
    },
  };
}

export async function planAction(
  deps: PlanDeps,
  input: Pick<Confirmation, "path" | "paths" | "to"> & { readonly action: Action },
  eye: Look,
): Promise<ActionPlan> {
  if (input.action === "restore") return planRestore(deps, input, eye);
  const action: Away = input.action;
  const vault = deps.context.use(files);
  const archive = archiveOf(deps.context.setting(archiveFolder));
  const customTo = input.to ? cleanPath(input.to) : undefined;
  if (customTo) {
    if (action !== "archive" || isSystemProtected(customTo) || !inArchive(customTo, archive)) {
      throw new Refusal("invalid", { en: "Choose a folder inside the archive.", zh: "请选择归档中的文件夹。" });
    }
  }

  const targets = rawTargets(input);
  const foundInfos: FileInfo[] = [];
  for (const targetPath of targets) {
    if (action === "archive" && inArchive(targetPath, archive)) {
      throw new Refusal("invalid", { en: "This file is already in the archive.", zh: "这个文件已在归档中。" });
    }
    const info = vault.get(targetPath);
    if (!info) throw changed();
    foundInfos.push(info);
  }

  const deduped = deduplicateRoots(foundInfos);
  const existingByKey = indexVaultByKey(vault);
  const takenKeys = new Set<string>();
  const day = localDay(deps.context.now());
  const plannedRoots: PlannedRoot[] = [];
  const allFilePaths: string[] = [];
  const allNotePaths: string[] = [];
  const allPrivacyPaths: string[] = [];
  const allRulePaths: string[] = [];
  let totalFiles = 0;

  for (const root of deduped) {
    if (root.folder) {
      const folderDest = action === "archive"
        ? resolveArchiveFolderPath(root.path, archive, customTo, existingByKey)
        : "";
      const prefix = pathKey(root.path) + "/";
      const children = [...vault.all()]
        .filter(info => !info.folder && pathKey(info.path).startsWith(prefix))
        .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      totalFiles += children.length;
      if (totalFiles > limits.files) {
        throw new Refusal("invalid", { en: "Too many files selected at once.", zh: "一次选择的文件过多。" });
      }
      const memberFiles: PlannedFile[] = [];
      for (const child of children) {
        if (isSystemProtected(child.path)) {
          throw new Refusal("invalid", { en: "This folder contains protected files.", zh: "这个文件夹包含受保护的文件。" });
        }
        const rel = child.path.slice(root.path.length + 1);
        const dest = action === "archive"
          ? datedArchivePath(`${folderDest}/${rel}`, existingByKey, takenKeys, day, vault)
          : "";
        const ev = await deps.proof(vault, child.path);
        const key = deps.register.keyOf(child.path, eye);
        memberFiles.push({ path: child.path, destination: dest, evidence: ev, key });
        allFilePaths.push(child.path);
        if (/\.md$/i.test(child.path)) allNotePaths.push(child.path);
        allPrivacyPaths.push(child.path);
        allRulePaths.push(child.path);
        if (dest) {
          allPrivacyPaths.push(dest);
          allRulePaths.push(dest);
        }
      }
      plannedRoots.push({
        path: root.path,
        destination: folderDest,
        folder: true,
        files: memberFiles,
        evidence: digest(JSON.stringify(memberFiles.map(f => [f.path, f.evidence]))),
      });
    } else {
      totalFiles += 1;
      if (totalFiles > limits.files) {
        throw new Refusal("invalid", { en: "Too many files selected at once.", zh: "一次选择的文件过多。" });
      }
      const desired = action === "archive"
        ? (customTo ? `${customTo}/${root.path.split("/").pop()}` : `${archive}/${root.path}`)
        : "";
      const dest = action === "archive"
        ? datedArchivePath(desired, existingByKey, takenKeys, day, vault)
        : "";
      const ev = await deps.proof(vault, root.path);
      const key = deps.register.keyOf(root.path, eye);
      plannedRoots.push({
        path: root.path,
        destination: dest,
        folder: false,
        files: [{ path: root.path, destination: dest, evidence: ev, key }],
        evidence: ev,
      });
      allFilePaths.push(root.path);
      if (/\.md$/i.test(root.path)) allNotePaths.push(root.path);
      allPrivacyPaths.push(root.path);
      allRulePaths.push(root.path);
      if (dest) {
        allPrivacyPaths.push(dest);
        allRulePaths.push(dest);
      }
    }
  }

  const rules = await checkTeamRules(deps, action, allRulePaths, eye);
  const isPrivate = checkBatchPrivacy(deps, allPrivacyPaths, eye);

  const movingKeys = new Set(allFilePaths.map(pathKey));
  const keys = [...new Set(allFilePaths.flatMap(p => deps.register.keysOf(p, eye)))];
  const links: NoteLinks | undefined = deps.context.has(noteLinks) ? deps.context.use(noteLinks) : undefined;
  const listPaths = deps.context.workspace.kind === "team" ? deps.context.setting(attachmentLists) : [];

  const attPlan = planAttachments({
    notePaths: allNotePaths,
    action,
    archive,
    vault,
    links,
    listPaths,
    privacyOf: p => deps.register.privacy(p, eye),
    includePrivate: isPrivate,
    ...(rules.length
      ? { pathAllowed: (from: string, to: string) => rules.every(rule => rule(eye.by, action, from, eye).yes && (!to || rule(eye.by, action, to, eye).yes)) }
      : {}),
  });

  const filteredAttachments = attPlan.attachments?.filter(att => !movingKeys.has(pathKey(att.path)));
  const along: PlannedAlong[] = [];
  for (const att of filteredAttachments ?? []) {
    if (att.stays) continue;
    along.push({ path: att.path, to: att.destination, evidence: await deps.proof(vault, att.path, "attachment") });
  }
  const adjustedAttachments = filteredAttachments;

  const available = deps.referenceSources();
  const providers = await Promise.all(available.map(item => item.code ?? item.load()));
  const entries: PlannedEntry[] = providers.flatMap((get, i) =>
    get(keys, eye, action).map(entry => planned(entry, available[i]!.module)),
  );
  const unknown = expectedModules.filter(name =>
    name === "attachments"
      ? !attPlan.known
      : !available.some(item => item.module === name),
  );
  const records = entries.map(({ id, module, title, stays, along: sub = [] }) => ({ id, module, title, stays, along: sub }));
  const expect = [...new Set(entries.flatMap(entry => entry.revisions))];
  const rootsOut = plannedRoots.map(r => ({ path: r.path, destination: r.destination, folder: r.folder, files: r.files.length }));
  const disposal = action === "delete" ? await planDeletion(deps.context, vault, [...allFilePaths, ...along.map(item => item.path)]) : undefined;
  const goes = disposal?.goes ?? "archive";
  const uncopied = disposal?.withoutCopy.length ?? 0;
  const stamp = digest(JSON.stringify([
    action, rootsOut, plannedRoots.map(r => r.evidence), keys, unknown, records, expect,
    adjustedAttachments ?? null, attPlan.linksCount ?? null, along, isPrivate, disposal,
  ]));

  return {
    action,
    private: isPrivate,
    roots: plannedRoots,
    entries,
    along,
    ...(disposal ? { disposal } : {}),
    answer: {
      stamp,
      roots: rootsOut,
      records,
      unknown,
      expect,
      ...(goes === "unknown" ? {} : { goes }),
      ...(uncopied > 0 ? { uncopied } : {}),
      ...(attPlan.known && adjustedAttachments !== undefined && attPlan.linksCount !== undefined
        ? { attachments: adjustedAttachments, links: attPlan.linksCount }
        : {}),
    },
  };
}
