import type { Anchors } from "../../../contracts/anchor.ts";
import type { ItemTalk } from "../../../contracts/comment-items.ts";
import {
  pagePrivacy, registerChanged, registeredFiles,
  type FileKey, type FileRegister,
} from "../../../contracts/document.ts";
import type { IdentityReads } from "../../../contracts/identity.ts";
import type { Context, Eye, Key, Look, Rec } from "../../../kernel/index.ts";
import type { CommentIdentity } from "../rules.ts";
import { normalizePath, noteNameOf, samePath, sliceSafe, type PrivateGate } from "./scope.ts";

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
  readonly same: (a: Key, b: Key, eye: Look) => boolean;
  readonly identityOption?: CommentIdentity | undefined;
  readonly identity: () => Promise<IdentityReads | undefined>;
  readonly register: () => FileRegister | undefined | Promise<FileRegister | undefined>;
  readonly anchors: () => Anchors | undefined | Promise<Anchors | undefined>;
  readonly item: (on: Key, eye: Look, gate: PrivateGate) => Promise<ItemTalk>;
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

function sharedRow(row: Rec<typeof registeredFiles> | undefined, register: FileRegister | undefined, eye: Look, env: ReadEnv) {
  return !!row && !row.$.private && pathScope(register, env.context.workspace, row.path, eye) === "shared";
}

function followSharedAlias(eye: Eye, start: Rec<typeof registeredFiles>, register: FileRegister | undefined, env: ReadEnv, gate: PrivateGate) {
  let current = start;
  const visited = new Set<FileKey>([current.file]);
  while (current.sameAs) {
    const next = eye.get(registeredFiles, current.sameAs);
    if (!next || visited.has(next.file) || !sharedRow(next, register, eye, env)) return gate.check() ? current : null;
    visited.add(next.file);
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
  lookup?: (key: Key) => Promise<ItemTalk>,
): Promise<ResolvedTarget | null> {
  if (!on) return null;
  if (threadPrivate && !gate.check()) return null;

  if (on.startsWith("file:")) {
    const file = on as FileKey;
    const direct = eye.get(registeredFiles, file);
    const shared = sharedRow(direct, register, eye, env);
    if (!shared && !gate.check()) return null;

    if (direct && shared) {
      const canon = followSharedAlias(eye, direct, register, env, gate);
      if (!canon) return null;
      if (canon.gone) {
        if (register && gate.listScope === undefined && gate.check()) {
          const mapped = registerFileTarget(on, register.about(file, eye), canon.path);
          if (mapped) return mapped;
        }
        return fileTarget(on, canon.path, "deleted");
      }
      if (register) {
        const info = register.about(canon.file, eye);
        if (info.is === "unknown") return gate.check() ? fileTarget(on, canon.path, "unknown") : null;
        if ((info.private || !info.path || pathScope(register, env.context.workspace, info.path, eye) !== "shared"
          || !sharedRow(eye.get(registeredFiles, info.key), register, eye, env)) && !gate.check()) return null;
        return registerFileTarget(on, info, canon.path);
      }
      return fileTarget(on, canon.path, "here");
    }

    if (direct) {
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
    return { on, title: safeNameOf(eye, on), path: null, is: "unknown", canReadPassages: false };
  }

  const colon = on.indexOf(":");
  if (colon <= 0) return null;
  const talk = await (lookup ? lookup(on) : env.item(on, eye, gate));
  if (talk.is === "missing" || "private" in talk && talk.private !== threadPrivate) return null;
  return { on, title: safeNameOf(eye, on), path: null, is: talk.is === "deleted" ? "deleted" : "here", canReadPassages: false };
}

export async function resolveOnKeys(
  wanted: readonly string[],
  eye: Eye,
  env: ReadEnv,
  register: FileRegister | undefined,
  gate: PrivateGate,
  lookup: (key: Key) => Promise<ItemTalk>,
): Promise<{ readonly keys: ReadonlySet<string>; readonly allShared: boolean }> {
  const keys = new Set<string>();
  const unresolvedPaths: string[] = [];
  let allShared = true;

  const addFileKeys = (candidate: FileKey) => {
    const row = eye.get(registeredFiles, candidate);
    if (!sharedRow(row, register, eye, env)) {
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
      if (!sharedRow(direct, register, eye, env)) {
        if (!gate.check()) continue;
        allShared = false;
      }
      const found = register ? register.keysOf(file, eye) : [];
      for (const k of found.length ? found : [file]) addFileKeys(k);
      continue;
    }
    const colon = entry.indexOf(":");
    if (colon > 0 && !entry.includes("/") && !entry.includes("\\")) {
      const talk = await lookup(entry as Key);
      if (!("private" in talk) || talk.private) allShared = false;
      keys.add(entry);
      continue;
    }
    const clean = normalizePath(entry);
    const scope = pathScope(register, env.context.workspace, clean, eye);
    if (scope === "unknown") continue;
    if (scope !== "shared") {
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
      if (sharedRow(row, register, eye, env) || gate.check()) visibleFiles.push(row);
    }
    const addGroup = (file: FileKey) => {
      const group = register ? register.keysOf(file, eye) : [file];
      for (const k of group.length ? group : [file]) addFileKeys(k);
    };
    const remaining: string[] = [];
    for (const target of unresolvedPaths) {
      let matched = false;
      for (const row of visibleFiles) {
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
        const initial = await eye.asOf(registeredFiles, row.file, row.$.made.act);
        if (initial && remaining.some(target => samePath(initial.path, target))) addGroup(row.file);
      }
    }
  }

  return { keys, allShared };
}
