import { isOrbitRoot } from "../../shared/orbit-root.ts";
import {
  excludedFolders,
  watchedFolders,
  type NoteScope,
  type Unread,
  type VaultIgnores,
} from "../../contracts/document.ts";
import { archiveFolder, archiveOf, inArchive } from "../../contracts/lifecycle.ts";
import {
  deviceSettings,
  personSettings,
  settings,
  type Context,
  type Look,
} from "../../kernel/index.ts";

export interface ScopeConfig {
  readonly archive: string;
  readonly excluded: readonly string[];
  readonly watched: readonly string[];
}

export interface CompiledScope {
  readonly archive: string;
  readonly archiveRoot: string;
  readonly excludedByRoot: ReadonlyMap<string, readonly string[]>;
  readonly watchedByRoot: ReadonlyMap<string, readonly string[]>;
  readonly hasWatched: boolean;
  readonly signature: string;
}

export interface ScopeVerdict {
  readonly reads: boolean;
  readonly why: Unread | null;
  readonly setting: string | null;
}

export interface ScopeController {
  readonly service: NoteScope;
  check(path: string, look: Look): ScopeVerdict;
  isArchived(path: string, look?: Look): boolean;
  dispose(): void;
}

function hasNonAscii(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) > 127) return true;
  }
  return false;
}

function fold(value: string): string {
  return (hasNonAscii(value) ? value.normalize("NFC") : value).toLowerCase();
}

function firstSegment(foldedPath: string): string {
  const slash = foldedPath.indexOf("/");
  return slash < 0 ? foldedPath : foldedPath.slice(0, slash);
}

function cleanFolder(raw: string): string | undefined {
  const slashFixed = raw.includes("\\") ? raw.replaceAll("\\", "/") : raw;
  const trimmed = slashFixed.replace(/\/+$/, "");
  if (!trimmed) return undefined;
  const parts = trimmed.split("/");
  for (const part of parts) {
    if (!part || part === "." || part === ".." || /[\0:]/.test(part)) return undefined;
  }
  return trimmed;
}

function parseFolderList(raw: unknown, fallback: readonly string[]): readonly string[] {
  if (raw === undefined || raw === null) return fallback;
  if (!Array.isArray(raw)) return fallback;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const clean = cleanFolder(item);
    if (!clean) continue;
    const key = fold(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function resolveArchiveFolder(raw: unknown): string {
  if (typeof raw !== "string") return archiveFolder.normal;
  try {
    return archiveOf(raw);
  } catch {
    return archiveFolder.normal;
  }
}

function layeredSetting(
  look: Look,
  module: string,
  name: string,
  solo: boolean,
  me: string,
  keptSolo: boolean,
): unknown {
  const read = (of: typeof settings | typeof deviceSettings, id: string): unknown => look.get(of, id)?.values[name];
  const personId = personSettings(module, solo, me);
  return read(deviceSettings, module)
    ?? (personId ? read(settings, personId) : undefined)
    ?? (!solo && keptSolo ? read(settings, `${module}@me`) : undefined)
    ?? read(settings, module);
}

export function readScopeConfig(
  look: Look,
  who: { readonly solo: boolean; readonly me: string; readonly keptSolo: boolean },
): ScopeConfig {
  const rawWatched = layeredSetting(look, "document", watchedFolders.id, who.solo, who.me, who.keptSolo);
  const rawExcluded = layeredSetting(look, "document", excludedFolders.id, who.solo, who.me, who.keptSolo);
  const rawArchive = layeredSetting(look, "lifecycle", archiveFolder.id, who.solo, who.me, who.keptSolo);
  return {
    archive: resolveArchiveFolder(rawArchive),
    excluded: parseFolderList(rawExcluded, excludedFolders.normal),
    watched: parseFolderList(rawWatched, watchedFolders.normal),
  };
}

function indexByRoot(folders: readonly string[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const folder of folders) {
    const folded = fold(folder);
    const prefix = folded + "/";
    const root = firstSegment(folded);
    let bucket = map.get(root);
    if (!bucket) map.set(root, bucket = []);
    if (!bucket.includes(prefix)) bucket.push(prefix);
  }
  return map;
}

export function compileScope(config: ScopeConfig): CompiledScope {
  const archive = resolveArchiveFolder(config.archive);
  const archiveRoot = firstSegment(fold(archive));
  const excludedByRoot = indexByRoot(config.excluded);
  const watchedByRoot = indexByRoot(config.watched);
  const signature = JSON.stringify([archive, config.excluded, config.watched]);
  return {
    archive,
    archiveRoot,
    excludedByRoot,
    watchedByRoot,
    hasWatched: watchedByRoot.size > 0,
    signature,
  };
}

function matchesBucket(foldedWithSlash: string, prefixes: readonly string[] | undefined): boolean {
  if (!prefixes) return false;
  for (let i = 0; i < prefixes.length; i++) {
    if (foldedWithSlash.startsWith(prefixes[i]!)) return true;
  }
  return false;
}

function normalizeCheckPath(raw: string): { readonly clean: string; readonly valid: boolean; readonly hidden: boolean } {
  if (typeof raw !== "string" || !raw) return { clean: "", valid: false, hidden: false };
  const normalized = raw.includes("\\") ? raw.replaceAll("\\", "/") : raw;
  const clean = normalized.endsWith("/") ? normalized.replace(/\/+$/, "") : normalized;
  if (!clean) return { clean: "", valid: false, hidden: false };
  const hidden = clean.charCodeAt(0) === 46 || clean.includes("/.");
  if (hidden) return { clean, valid: false, hidden: true };
  if (
    clean.charCodeAt(0) === 47
    || clean.includes("//")
    || clean.includes("\0")
    || (clean.length >= 2 && clean.charCodeAt(1) === 58)
  ) {
    return { clean, valid: false, hidden: false };
  }
  return { clean, valid: true, hidden: false };
}

export function judgeScope(
  path: string,
  compiled: CompiledScope,
  ignored?: (cleanPath: string) => boolean,
): ScopeVerdict {
  const checked = normalizeCheckPath(path);
  if (checked.hidden) return { reads: false, why: "hidden", setting: null };
  if (!checked.valid) return { reads: false, why: "outside", setting: null };

  const clean = checked.clean;
  const folded = fold(clean);
  const root = firstSegment(folded);

  if (root === compiled.archiveRoot && inArchive(clean, compiled.archive)) {
    return { reads: false, why: "archive", setting: archiveFolder.id };
  }

  const foldedWithSlash = folded + "/";
  if (matchesBucket(foldedWithSlash, compiled.excludedByRoot.get(root))) {
    return { reads: false, why: "excluded", setting: excludedFolders.id };
  }

  if (isOrbitRoot(root)) {
    return { reads: false, why: "excluded", setting: null };
  }

  if (ignored?.(clean) === true) {
    return { reads: false, why: "excluded", setting: null };
  }

  if (compiled.hasWatched && !matchesBucket(foldedWithSlash, compiled.watchedByRoot.get(root))) {
    return { reads: false, why: "outside", setting: watchedFolders.id };
  }

  return { reads: true, why: null, setting: null };
}

export function createScopeController(context: Context, ignores?: VaultIgnores): ScopeController {
  const who = {
    solo: context.workspace.kind === "solo",
    me: context.me,
    keptSolo: context.keptSoloSettings,
  };
  let compiled: CompiledScope | undefined;
  let dirty = true;
  let subscribing = false;
  const watchers = new Set<() => void>();

  const ensureCompiled = (): CompiledScope => {
    if (!compiled || dirty) {
      compiled = compileScope(readScopeConfig(context, who));
      dirty = false;
    }
    return compiled;
  };

  const notify = () => {
    for (const listener of [...watchers]) {
      try { listener(); } catch {}
    }
  };

  const refresh = () => {
    dirty = true;
    if (!watchers.size) return;
    const prev = compiled?.signature;
    const next = ensureCompiled();
    if (prev !== undefined && next.signature === prev) return;
    notify();
  };

  const stops: (() => void)[] = [];
  const ensureSubscriptions = () => {
    if (subscribing || context.signal.aborted) return;
    subscribing = true;
    for (const table of [settings, deviceSettings]) {
      let initial = true;
      stops.push(context.live(table, { where: row => /^(document|lifecycle)(@|$)/.test(row.id) }, () => {
        if (initial) { initial = false; return; }
        refresh();
      }));
    }
    if (ignores) {
      stops.push(ignores.watch(notify));
    }
  };

  const ignored = ignores ? (path: string) => ignores.ignored(path) : undefined;

  const dispose = () => {
    for (const stop of stops.splice(0)) {
      try { stop(); } catch {}
    }
    watchers.clear();
  };
  context.defer(dispose);

  const service: NoteScope = {
    why(path) {
      if (context.signal.aborted) return "excluded";
      ensureSubscriptions();
      return judgeScope(path, ensureCompiled(), ignored).why;
    },
    watch(listener) {
      if (context.signal.aborted) return () => {};
      ensureSubscriptions();
      ensureCompiled();
      watchers.add(listener);
      return () => { watchers.delete(listener); };
    },
  };

  return {
    service,
    check(path, look) {
      const active = compileScope(readScopeConfig(look, who));
      return judgeScope(path, active, ignored);
    },
    isArchived(path, look) {
      const checked = normalizeCheckPath(path);
      if (!checked.clean) return false;
      const archive = look ? readScopeConfig(look, who).archive : ensureCompiled().archive;
      return inArchive(checked.clean, archive);
    },
    dispose,
  };
}
