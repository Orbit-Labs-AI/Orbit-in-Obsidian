import type { Anchors } from "../../../contracts/anchor.ts";
import type { ItemRule } from "../../../contracts/comment.ts";
import {
  pagePrivacy, registerChanged, registeredFiles,
  type FileKey, type FileRegister,
} from "../../../contracts/document.ts";
import type { IdentityReads } from "../../../contracts/identity.ts";
import { tasks, type TaskKey } from "../../../contracts/task.ts";
import type { Context, Eye, Key, Look, Rec } from "../../../kernel/index.ts";
import { noteNameOf } from "../../../shared/note-name.ts";
import type { PrivacyCheck } from "../privacy.ts";
import type { CommentIdentity } from "../rules.ts";
import { normalizePath, samePath, sliceSafe, type PrivateGate } from "./scope.ts";

export interface ResolvedTarget {
  readonly on: Key;
  readonly title: string;
  readonly path: string | null;
  readonly is: "here" | "deleted" | "on-its-way" | "unknown";
  readonly canReadPassages: boolean;
}

export interface ReadEnv {
  readonly context: Context;
  readonly former: ReadonlyMap<string, FileKey>;
  readonly privacy?: PrivacyCheck | undefined;
  readonly same: (a: Key, b: Key, eye: Look) => boolean;
  readonly identityOption?: CommentIdentity | undefined;
  readonly identity: () => Promise<IdentityReads | undefined>;
  readonly register: () => FileRegister | undefined | Promise<FileRegister | undefined>;
  readonly anchors: () => Anchors | undefined | Promise<Anchors | undefined>;
  readonly itemRule: (kind: string) => Promise<ItemRule | undefined>;
}

export function formerPaths(context: Context): ReadonlyMap<string, FileKey> {
  const former = new Map<string, FileKey>();
  context.hear(registerChanged, ({ moved }) => {
    for (const { key, from } of moved) former.set(normalizePath(from).normalize("NFC"), key);
  });
  return former;
}

function pathScope(register: FileRegister | undefined, workspace: Context["workspace"], path: string, eye: Look): "private" | "shared" | "unknown" {
  return register ? register.privacy(path, eye) : pagePrivacy(workspace, path);
}

function safeNameOf(eye: Eye, on: Key): string {
  const found = eye.nameOf(on);
  return found && found !== on ? sliceSafe(found, 1_000) : "";
}

function followSharedAlias(eye: Eye, start: Rec<typeof registeredFiles>): Rec<typeof registeredFiles> {
  let current = start;
  const visited = new Set<FileKey>([current.file]);
  while (current.sameAs && !visited.has(current.sameAs)) {
    visited.add(current.sameAs);
    const next = eye.get(registeredFiles, current.sameAs);
    if (!next || next.$.private) break;
    current = next;
  }
  return current;
}

function fileTarget(on: Key, path: string | null | undefined, is: ResolvedTarget["is"]): ResolvedTarget {
  return {
    on,
    title: path ? sliceSafe(noteNameOf(path), 1_000) : "",
    path: path ? sliceSafe(path, 1_100) : null,
    is,
    canReadPassages: is === "here",
  };
}

function registerFileTarget(
  on: Key,
  info: ReturnType<FileRegister["about"]>,
  fallbackPath?: string,
): ResolvedTarget | null {
  if (info.is === "here") return fileTarget(on, info.path, "here");
  if (info.is === "deleted" || info.is === "on-its-way") return fileTarget(on, info.path || fallbackPath, info.is);
  return null;
}

export async function resolveTarget(
  on: Key,
  threadPrivate: boolean,
  eye: Eye,
  env: ReadEnv,
  register: FileRegister | undefined,
  gate: PrivateGate,
  ruleLookup?: (kind: string) => Promise<ItemRule | undefined>,
): Promise<ResolvedTarget | null> {
  if (!on) return null;
  if (threadPrivate && !gate.check()) return null;

  if (on.startsWith("file:")) {
    const file = on as FileKey;
    const direct = eye.get(registeredFiles, file);
    const isPrivateFile = Boolean(direct?.$.private)
      || (direct !== undefined && pathScope(register, env.context.workspace, direct.path, eye) === "private");

    if (isPrivateFile && !gate.check()) return null;

    if (direct && !isPrivateFile) {
      const canon = followSharedAlias(eye, direct);
      const canonPrivate = pathScope(register, env.context.workspace, canon.path, eye) === "private";
      if (canonPrivate && !gate.check()) return null;
      if (canon.gone) {
        if (register && gate.listScope === undefined && gate.check()) {
          const mapped = registerFileTarget(on, register.about(file, eye), canon.path);
          if (mapped) return mapped;
        }
        return fileTarget(on, canon.path, "deleted");
      }
      if (register) {
        const info = register.about(canon.file, eye);
        if (info.is === "here") {
          const infoPrivate = info.private
            || pathScope(register, env.context.workspace, info.path, eye) === "private"
            || Boolean(eye.get(registeredFiles, info.key)?.$.private);
          if (infoPrivate && !gate.check()) return null;
          return fileTarget(on, info.path, "here");
        }
        if (info.is === "deleted" || info.is === "on-its-way") {
          const p = info.path && (pathScope(register, env.context.workspace, info.path, eye) !== "private" || gate.check())
            ? info.path
            : canon.path;
          return fileTarget(on, p, info.is);
        }
        return fileTarget(on, canon.path, "unknown");
      }
      return fileTarget(on, canon.path, "here");
    }

    if (direct && isPrivateFile) {
      if (register) {
        const mapped = registerFileTarget(on, register.about(file, eye));
        if (mapped) return mapped;
      }
      return fileTarget(on, direct.path, direct.gone ? "deleted" : "here");
    }

    if (register && gate.listScope === undefined && gate.check()) {
      const mapped = registerFileTarget(on, register.about(file, eye));
      if (mapped) return mapped;
    }

    const fate = eye.fate(registeredFiles, file);
    if (fate === "deleted" || fate === "on-its-way") return fileTarget(on, null, fate);
    if (!register && env.privacy && await env.privacy(on, eye) === "private" && !gate.check()) return null;
    return { on, title: safeNameOf(eye, on), path: null, is: "unknown", canReadPassages: false };
  }

  const colon = on.indexOf(":");
  if (colon <= 0) return null;
  const kind = on.slice(0, colon);
  const rule = await (ruleLookup ? ruleLookup(kind) : env.itemRule(kind));
  if (rule) {
    const talk = rule.of(on, gate.itemLook());
    if (talk.is === "missing" || talk.is === "deleted") {
      return talk.is === "missing" ? null : { on, title: safeNameOf(eye, on), path: null, is: "deleted", canReadPassages: false };
    }
    if ("private" in talk && talk.private && !gate.check()) return null;
    let title = safeNameOf(eye, on);
    if (!title && kind === "task") {
      const taskRow = eye.get(tasks, on as TaskKey);
      if (gate.canRead(taskRow)) title = sliceSafe(taskRow!.title, 1_000);
    }
    return { on, title, path: null, is: "here", canReadPassages: false };
  }

  if (kind === "task") {
    const row = eye.get(tasks, on as TaskKey);
    if (row) {
      if (!gate.canRead(row)) return null;
      return { on, title: sliceSafe(row.title, 1_000), path: null, is: "here", canReadPassages: false };
    }
    const fate = eye.fate(tasks, on as TaskKey);
    if (fate === "deleted" || fate === "on-its-way") return fileTarget(on, null, fate);
    return null;
  }

  return null;
}

export async function resolveOnKeys(
  wanted: readonly string[],
  eye: Eye,
  env: ReadEnv,
  register: FileRegister | undefined,
  gate: PrivateGate,
): Promise<{ readonly keys: ReadonlySet<string>; readonly allShared: boolean }> {
  const keys = new Set<string>();
  const unresolvedPaths: string[] = [];
  let allShared = true;

  const addFileKeys = (candidate: FileKey) => {
    const row = eye.get(registeredFiles, candidate);
    if (!row && register && gate.listScope === "shared") return;
    const isPrivate = Boolean(row?.$.private)
      || (row !== undefined && pathScope(register, env.context.workspace, row.path, eye) === "private");
    if (isPrivate) {
      if (!gate.check()) return;
      allShared = false;
    }
    keys.add(candidate);
  };

  for (const entry of wanted) {
    if (!entry) continue;
    if (entry.startsWith("file:")) {
      const file = entry as FileKey;
      const direct = eye.get(registeredFiles, file);
      if (!direct) {
        if (register) {
          if (gate.listScope === "shared" || !gate.check()) {
            const fate = eye.fate(registeredFiles, file);
            if (fate === "deleted" || fate === "on-its-way") keys.add(file);
            continue;
          }
          allShared = false;
        } else {
          keys.add(file);
          continue;
        }
      }
      if (direct?.$.private || (direct && pathScope(register, env.context.workspace, direct.path, eye) === "private")) {
        if (!gate.check()) continue;
        allShared = false;
      }
      const found = register ? register.keysOf(file, eye) : [];
      for (const k of found.length ? found : [file]) addFileKeys(k);
      continue;
    }
    const colon = entry.indexOf(":");
    if (colon > 0 && !entry.includes("/") && !entry.includes("\\")) {
      if (entry.startsWith("task:")) {
        const row = eye.get(tasks, entry as TaskKey);
        if (!row || row.$.private) allShared = false;
      } else {
        allShared = false;
      }
      keys.add(entry);
      continue;
    }
    const clean = normalizePath(entry);
    const scope = pathScope(register, env.context.workspace, clean, eye);
    if (scope === "unknown") continue;
    if (scope === "private") {
      if (!gate.check()) continue;
      allShared = false;
    }
    let found = register?.keysOf(clean, eye) ?? [];
    if (!found.length && register) {
      const prior = env.former.get(clean.normalize("NFC"));
      if (prior && eye.get(registeredFiles, prior)) found = register.keysOf(prior, eye);
    }
    for (const file of found) addFileKeys(file);
    if (!found.length) unresolvedPaths.push(clean);
  }

  if (unresolvedPaths.length > 0) {
    const visibleFiles: Rec<typeof registeredFiles>[] = [];
    for (const row of eye.all(registeredFiles, allShared ? "shared" : gate.listScope)) {
      if (!gate.canRead(row)) continue;
      visibleFiles.push(row);
    }
    const addGroup = (file: FileKey) => {
      const group = register ? register.keysOf(file, eye) : [file];
      for (const k of group.length ? group : [file]) addFileKeys(k);
    };
    const remaining: string[] = [];
    for (const target of unresolvedPaths) {
      let matched = false;
      for (const row of visibleFiles) {
        if (pathScope(register, env.context.workspace, row.path, eye) === "private" && !gate.check()) continue;
        if (samePath(row.path, target) || (row.missingAt && samePath(row.missingAt, target))) {
          matched = true;
          addGroup(row.file);
        }
      }
      if (!matched) remaining.push(target);
    }
    if (remaining.length > 0) {
      for (const row of visibleFiles) {
        if (row.$.made.act === row.$.last.act) continue;
        if (pathScope(register, env.context.workspace, row.path, eye) === "private" && !gate.check()) continue;
        const initial = await eye.asOf(registeredFiles, row.file, row.$.made.act);
        if (initial && remaining.some(target => samePath(initial.path, target))) addGroup(row.file);
      }
    }
  }

  return { keys, allShared };
}
