import {
  passages, seen,
  type AnchorKey, type EditStep, type FileKey, type PassageRow, type SeenRow, type Target, type Version,
} from "../../contracts/anchor.ts";
import { fileRegister, registerChanged, registeredFiles, type FileRegister, type FileState } from "../../contracts/document.ts";
import { files, filesChanged, type Context, type Files, type Look, type Point } from "../../kernel/index.ts";
import { parse, reparse } from "../../shared/markdown/parser.ts";
import { follow, Moves, type Step as PlaceStep } from "../../shared/markdown/place.ts";
import type { Change, MarkdownTree } from "../../shared/markdown/tree.ts";
import { hash } from "../../shared/markdown/units.ts";
import { classifyTarget, scopeOfKey, type TargetPrivacy } from "../../shared/privacy.ts";
import { nameOf, normalizeText, shownOf, stepOf, toEngineStep, versionOf, type EngineStanding, type EngineStep } from "./rules.ts";

const MAX_VERSIONS_PER_FILE = 16;
const MAX_CACHED_CHARS = 8_000_000;
const MAX_SEEN_DIGESTS = 64;

export interface NoteSnapshot {
  readonly file: FileKey;
  readonly version: Version;
  readonly text: string;
  readonly tree: MarkdownTree;
  readonly at: number;
}

export type NoteState =
  | { readonly is: "here"; readonly snapshot: NoteSnapshot }
  | { readonly is: "deleted" | "on-its-way" | "unknown" };

interface LiveEntry {
  snapshot: NoteSnapshot;
  diskStampAtSee: string | undefined;
  diskTextAtSee: string | undefined;
  readonly seenDigests: Set<string>;
}

interface CachedPassage {
  readonly rowRevision: string;
  readonly seenRevision: string | null;
  readonly followedTag: string | null;
  readonly standing: EngineStanding;
  readonly target: Target | null;
}

interface FileResolutionCache {
  readonly tree: MarkdownTree;
  readonly entries: Map<AnchorKey, CachedPassage>;
}

const textDigest = (text: string): string => `${text.length}:${hash(text, 10)}:${hash(text, 10, 1)}`;

function minimalChange(before: string, after: string): Change | null {
  if (before === after) return null;
  let prefix = 0;
  const maxPrefix = Math.min(before.length, after.length);
  while (prefix < maxPrefix && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix += 1;
  let beforeEnd = before.length, afterEnd = after.length;
  while (beforeEnd > prefix && afterEnd > prefix && before.charCodeAt(beforeEnd - 1) === after.charCodeAt(afterEnd - 1)) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }
  return { from: prefix, to: beforeEnd, insert: after.slice(prefix, afterEnd) };
}

export function watchLatest<Code>(
  context: Context,
  point: Point<Record<string, never>, Code>,
  onChange: (code: Code | undefined) => void,
) {
  let turn = 0, settled = false, done: (() => void) | undefined;
  const ready = new Promise<void>(resolve => { done = resolve; });
  const finish = () => { if (!settled) { settled = true; done?.(); done = undefined; } };
  if (context.signal.aborted) finish();
  const stop = context.items(point, items => {
    const mine = ++turn, item = items[0];
    if (!item || item.code) { onChange(item?.code); finish(); return; }
    onChange(undefined);
    void item.load().then(
      code => { if (mine === turn && !context.signal.aborted) onChange(code); finish(); },
      () => finish(),
    );
  });
  return { ready, dispose() { turn += 1; stop(); finish(); } };
}

export interface AnchorNoteManager {
  readonly ready: Promise<void>;
  same(a: FileKey, b: FileKey, eye?: Look): boolean;
  canonical(file: FileKey, eye?: Look): FileKey;
  about(file: FileKey): Promise<FileState>;
  privacy(file: FileKey, eye: Look): TargetPrivacy;
  current(file: FileKey, eye?: Look): Promise<NoteState>;
  snapshotAt(file: FileKey, since: Version, eye?: Look): Promise<NoteSnapshot | null>;
  see(file: FileKey, rawText: string, edits?: readonly EditStep[]): { readonly version: Version; readonly text: string };
  versionOfRaw(rawText: string): Version;
  followedStepOf(anchor: AnchorKey): EngineStep | null;
  effectiveSeenStep(row: PassageRow, seenRow: SeenRow | undefined): EngineStep | null;
  resolvePassage(
    snapshot: NoteSnapshot,
    row: PassageRow,
    seenRow: SeenRow | undefined,
  ): { readonly standing: EngineStanding; readonly target: Target | null };
  onChange(listener: (affectedFiles: readonly FileKey[] | null) => void): () => void;
  dispose(): void;
}

export function createNoteManager(context: Context): AnchorNoteManager {
  let register: FileRegister | undefined;
  let stopRegisterWatch: (() => void) | undefined;
  let followSeq = 0;
  let cachedChars = 0;

  const snapshots = new Map<FileKey, Map<Version, NoteSnapshot>>();
  const snapshotOrder: { file: FileKey; version: Version; chars: number }[] = [];
  const currentSnapshots = new Map<FileKey, NoteSnapshot>();
  const lastDiskText = new Map<FileKey, string>();
  const liveSnapshots = new Map<FileKey, LiveEntry>();
  const lastSeen = new Map<FileKey, NoteSnapshot>();
  const followedSteps = new Map<AnchorKey, { readonly step: EngineStep; readonly tag: string }>();
  const resolvedCaches = new Map<FileKey, FileResolutionCache>();
  const listeners = new Set<(affectedFiles: readonly FileKey[] | null) => void>();

  const notify = (affected: readonly FileKey[] | null) => {
    for (const listener of [...listeners]) { try { listener(affected); } catch {} }
  };
  const canonical = (file: FileKey, eye: Look = context): FileKey => (register ? register.canonical(file, eye) : file);
  const same = (a: FileKey, b: FileKey, eye: Look = context): boolean => (register ? register.same(a, b, eye) : a === b);
  const privacy = (file: FileKey, eye: Look): TargetPrivacy =>
    scopeOfKey(classifyTarget(context.workspace, register, file, undefined, eye), eye.get(registeredFiles, file));
  const vaultFiles = (): Files | undefined => (context.has(files) ? context.use(files) : undefined);
  const diskStampOf = (info: FileState): string | undefined =>
    info.is === "here" ? `${info.path}|${info.file.bytes}|${info.file.changed}` : undefined;

  const clearDeletedFile = (canon: FileKey) => {
    liveSnapshots.delete(canon);
    lastSeen.delete(canon);
    resolvedCaches.delete(canon);
    lastDiskText.delete(canon);
  };

  const rememberSnapshot = (canon: FileKey, snapshot: NoteSnapshot) => {
    let perFile = snapshots.get(canon);
    if (!perFile) snapshots.set(canon, (perFile = new Map()));
    const existing = perFile.get(snapshot.version);
    if (existing) {
      perFile.delete(snapshot.version);
      perFile.set(snapshot.version, existing);
      return existing;
    }
    perFile.set(snapshot.version, snapshot);
    cachedChars += snapshot.text.length;
    snapshotOrder.push({ file: canon, version: snapshot.version, chars: snapshot.text.length });
    while (perFile.size > MAX_VERSIONS_PER_FILE) {
      const oldestKey = perFile.keys().next().value as Version;
      const dropped = perFile.get(oldestKey);
      perFile.delete(oldestKey);
      if (dropped) cachedChars = Math.max(0, cachedChars - dropped.text.length);
    }
    while (cachedChars > MAX_CACHED_CHARS && snapshotOrder.length > 0) {
      const oldest = snapshotOrder.shift()!;
      const bucket = snapshots.get(oldest.file);
      if (bucket?.delete(oldest.version)) {
        cachedChars -= oldest.chars;
        if (bucket.size === 0) snapshots.delete(oldest.file);
      }
    }
    return snapshot;
  };

  const parseSnapshot = (file: FileKey, rawText: string, base?: NoteSnapshot): NoteSnapshot => {
    const canon = canonical(file), text = normalizeText(rawText), prev = base ?? currentSnapshots.get(canon);
    if (prev && prev.text === text) return rememberSnapshot(canon, prev);
    const change = prev ? minimalChange(prev.text, text) : null;
    const tree = prev && change ? reparse(prev.tree, change) : parse(text);
    return rememberSnapshot(canon, { file: canon, version: versionOf(tree), text, tree, at: context.now() });
  };

  const basisNameOf = (row: PassageRow): string | null => {
    const basis = row.chosen ?? row.read;
    return basis ? nameOf({ ...basis, around: basis.around ?? null, span: basis.span ?? null }) : null;
  };

  const followedTagOf = (row: PassageRow): string | null => {
    const bn = basisNameOf(row);
    if (!bn) return null;
    const eager = followedSteps.get(row.key);
    return eager && eager.step.of === bn ? eager.tag : null;
  };

  const followedStepOf = (anchor: AnchorKey): EngineStep | null => followedSteps.get(anchor)?.step ?? null;

  const effectiveSeenStep = (row: PassageRow, seenRow: SeenRow | undefined): EngineStep | null => {
    const bn = basisNameOf(row);
    if (bn) {
      const local = followedSteps.get(row.key)?.step;
      if (local && local.of === bn) return local;
    }
    return toEngineStep(seenRow?.step);
  };

  const getCacheFor = (snapshot: NoteSnapshot): FileResolutionCache => {
    const existing = resolvedCaches.get(snapshot.file);
    if (existing && existing.tree === snapshot.tree) return existing;
    const nextCache: FileResolutionCache = { tree: snapshot.tree, entries: new Map() };
    resolvedCaches.set(snapshot.file, nextCache);
    return nextCache;
  };

  const resolvePassageCached = (snapshot: NoteSnapshot, row: PassageRow, seenRow: SeenRow | undefined): CachedPassage => {
    const tag = followedTagOf(row), cache = getCacheFor(snapshot), hit = cache.entries.get(row.key);
    if (hit && hit.rowRevision === row.$.revision && hit.seenRevision === (seenRow?.$.revision ?? null) && hit.followedTag === tag) {
      return hit;
    }
    const { standing, target } = shownOf({ file: snapshot.file, version: snapshot.version, tree: snapshot.tree }, row, effectiveSeenStep(row, seenRow), same);
    const built: CachedPassage = { rowRevision: row.$.revision, seenRevision: seenRow?.$.revision ?? null, followedTag: tag, standing, target };
    cache.entries.set(row.key, built);
    return built;
  };

  const regWatch = watchLatest(context, fileRegister, next => {
    if (register === next) return;
    stopRegisterWatch?.();
    stopRegisterWatch = undefined;
    register = next;
    if (register) {
      stopRegisterWatch = register.watch(() => {
        for (const canon of [...liveSnapshots.keys()]) if (register && register.about(canon, context).is !== "here") liveSnapshots.delete(canon);
        for (const canon of [...lastSeen.keys()]) if (register && register.about(canon, context).is !== "here") clearDeletedFile(canon);
        notify(null);
      });
    }
    notify(null);
  });

  context.hear(registerChanged, change => {
    if (change.keys.length > 0 || change.moved.length > 0) notify(change.keys.length > 0 ? change.keys : null);
  });

  context.hear(filesChanged, change => {
    if (!register) { notify(null); return; }
    const touched: FileKey[] = [];
    for (const item of change.files) {
      const key = register.keyOf(item.path, context);
      if (key) {
        const canon = canonical(key);
        if (item.is === "deleted") clearDeletedFile(canon);
        touched.push(canon);
      }
    }
    for (const move of change.moved) {
      const key = register.keyOf(move.to, context) ?? register.keyOf(move.from, context);
      if (key) touched.push(canonical(key));
    }
    if (touched.length > 0 || change.files.some(one => one.is === "deleted")) notify(touched.length > 0 ? touched : null);
  });

  const current = async (file: FileKey, eye?: Look): Promise<NoteState> => {
    await regWatch.ready;
    const canon = canonical(file, eye);
    const info = register ? register.about(canon, eye ?? context) : ({ is: "unknown", key: canon } as const);
    if (info.is !== "here") { if (!eye) clearDeletedFile(canon); return { is: info.is }; }
    const vault = vaultFiles(), live = liveSnapshots.get(canon);
    if (!vault) return live ? { is: "here", snapshot: live.snapshot } : { is: "unknown" };
    const stillHere = () => {
      const now = register?.about(canon, eye ?? context);
      return now?.is === "here" && now.path === info.path && now.private === info.private;
    };
    let raw: string;
    try { raw = await vault.read(info.path); }
    catch { return live && stillHere() ? { is: "here", snapshot: live.snapshot } : { is: "unknown" }; }
    if (!stillHere()) return { is: "unknown" };

    const diskText = normalizeText(raw), prevDiskText = lastDiskText.get(canon);
    if (live) {
      if (diskText === live.snapshot.text) {
        lastDiskText.set(canon, diskText);
        liveSnapshots.delete(canon);
        currentSnapshots.set(canon, live.snapshot);
        return { is: "here", snapshot: live.snapshot };
      }
      if (live.diskTextAtSee === undefined && live.diskStampAtSee !== undefined && live.diskStampAtSee === diskStampOf(info)) {
        lastDiskText.set(canon, diskText);
        live.diskTextAtSee = diskText;
        currentSnapshots.set(canon, live.snapshot);
        return { is: "here", snapshot: live.snapshot };
      }
      if (live.diskTextAtSee !== undefined && diskText === live.diskTextAtSee) {
        currentSnapshots.set(canon, live.snapshot);
        return { is: "here", snapshot: live.snapshot };
      }
      const diskKey = textDigest(diskText);
      if (live.seenDigests.has(diskKey)) {
        for (const seenKey of live.seenDigests) {
          live.seenDigests.delete(seenKey);
          if (seenKey === diskKey) break;
        }
        lastDiskText.set(canon, diskText);
        live.diskTextAtSee = diskText;
        live.diskStampAtSee = diskStampOf(info);
        currentSnapshots.set(canon, live.snapshot);
        return { is: "here", snapshot: live.snapshot };
      }
      liveSnapshots.delete(canon);
    }

    lastDiskText.set(canon, diskText);
    const prev = currentSnapshots.get(canon);
    if (prev && prev.text === diskText && prevDiskText === diskText) return { is: "here", snapshot: prev };
    const snapshot = parseSnapshot(canon, raw, prev);
    currentSnapshots.set(canon, snapshot);
    return { is: "here", snapshot };
  };

  const snapshotAt = async (file: FileKey, since: Version, eye?: Look): Promise<NoteSnapshot | null> => {
    await regWatch.ready;
    const canon = canonical(file, eye);
    if (eye && register?.about(canon, eye).is !== "here") return null;
    const cached = snapshots.get(canon)?.get(since);
    if (cached) return cached;
    const state = await current(canon, eye);
    if (state.is !== "here") return null;
    if (state.snapshot.version === since) return state.snapshot;
    return snapshots.get(canon)?.get(since) ?? null;
  };

  const toPlaceSteps = (edits: readonly EditStep[], before: string, after: string): readonly PlaceStep[] => {
    const fallback = edits.length === 1 ? minimalChange(before, after) : null;
    return edits.map(step => {
      if ("iterChanges" in step && typeof (step as Partial<PlaceStep>).iterChanges === "function") return step as PlaceStep;
      return {
        mapPos: (at: number, side?: number) => step.mapPos(at, side),
        get invertedDesc() { return step.invertedDesc; },
        iterChanges(each) {
          if (fallback) each(fallback.from, fallback.to, fallback.from, fallback.from + fallback.insert.length, fallback.insert);
        },
      };
    });
  };

  const see = (file: FileKey, rawText: string, edits?: readonly EditStep[]): { readonly version: Version; readonly text: string } => {
    const canon = canonical(file), seenBefore = lastSeen.get(canon);
    const next = parseSnapshot(canon, rawText, seenBefore);
    const moves = edits && edits.length > 0 && seenBefore ? new Moves(toPlaceSteps(edits, seenBefore.text, next.text)) : null;
    lastSeen.set(canon, next);

    if (moves && seenBefore && seenBefore.version !== next.version) {
      for (const row of context.all(passages)) {
        if (!row.file || !same(row.file, canon) || row.$.open.length > 0) continue;
        const basis = row.chosen ?? row.read;
        if (!basis || !basis.sum) continue;
        const seenRow = context.get(seen, row.key);
        const before = resolvePassageCached(seenBefore, row, seenRow);
        if (before.standing.is !== "here" || !before.standing.at) continue;
        const moved = follow(seenBefore.tree, next.tree, before.standing.at, moves);
        if (!("at" in moved)) continue;
        const sure = before.standing.proven && (moved.by === "edits" || moved.state === "same" || moved.state === "changed");
        const basisEngine = { ...basis, around: basis.around ?? null, span: basis.span ?? null };
        followedSteps.set(row.key, {
          step: stepOf(next.tree, canon, next.version, basisEngine, moved.at, sure),
          tag: `${next.version}:${++followSeq}`,
        });
      }
    }

    currentSnapshots.set(canon, next);
    const info = register ? register.about(canon, context) : ({ is: "unknown", key: canon } as const);
    const existingLive = liveSnapshots.get(canon);
    const nextDigest = textDigest(next.text);
    if (existingLive) {
      existingLive.snapshot = next;
      existingLive.seenDigests.delete(nextDigest);
      existingLive.seenDigests.add(nextDigest);
      if (existingLive.seenDigests.size > MAX_SEEN_DIGESTS) {
        const oldest = existingLive.seenDigests.values().next().value;
        if (oldest !== undefined) existingLive.seenDigests.delete(oldest);
      }
    } else {
      liveSnapshots.set(canon, {
        snapshot: next,
        diskStampAtSee: diskStampOf(info),
        diskTextAtSee: lastDiskText.get(canon),
        seenDigests: new Set([nextDigest]),
      });
    }
    notify([canon]);
    return { version: next.version, text: next.text };
  };

  return {
    ready: regWatch.ready,
    same,
    canonical,
    about: async file => { await regWatch.ready; return register ? register.about(file, context) : { is: "unknown", key: file }; },
    privacy,
    current,
    snapshotAt,
    see,
    versionOfRaw: rawText => versionOf(parse(normalizeText(rawText))),
    followedStepOf,
    effectiveSeenStep,
    resolvePassage: (snapshot, row, seenRow) => {
      const { standing, target } = resolvePassageCached(snapshot, row, seenRow);
      return { standing, target };
    },
    onChange(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      regWatch.dispose();
      stopRegisterWatch?.();
      stopRegisterWatch = undefined;
      register = undefined;
      snapshots.clear();
      snapshotOrder.length = 0;
      cachedChars = 0;
      currentSnapshots.clear();
      lastDiskText.clear();
      liveSnapshots.clear();
      lastSeen.clear();
      followedSteps.clear();
      resolvedCaches.clear();
      listeners.clear();
    },
  };
}
