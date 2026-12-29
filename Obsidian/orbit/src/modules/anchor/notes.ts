import {
  passages, seen,
  type AnchorKey, type EditStep, type FileKey, type PassageRow, type SeenRow, type Target, type Version,
} from "../../contracts/anchor.ts";
import { fileRegister, registerChanged, type FileRegister, type FileState } from "../../contracts/document.ts";
import { files, filesChanged, type Context, type Files, type Point } from "../../kernel/index.ts";
import { parse, reparse } from "../../shared/markdown/parser.ts";
import { follow, Moves, type Spot as MdSpot, type Step } from "../../shared/markdown/place.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import { classifyTarget, type TargetPrivacy } from "../../shared/privacy.ts";
import {
  buildCachedPassage, carryOverPassage, diffTrees, minimalChange,
  type CachedPassage, type FileResolutionCache, type TreeDiff,
} from "./cache.ts";
import { nameOf, normalizeText, shownOf, stepOf, toEngineStep, versionOf, type EngineStanding, type EngineStep } from "./rules.ts";

const MAX_VERSIONS_PER_FILE = 16;
const MAX_CACHED_CHARS = 8_000_000;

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
  readonly snapshot: NoteSnapshot;
  readonly diskStampAtSee: string | undefined;
  diskTextAtSee: string | undefined;
}

interface LazyFollowed {
  readonly canon: FileKey;
  readonly snapshot: NoteSnapshot;
  readonly basisName: string;
  readonly spot: MdSpot;
  readonly sure: boolean;
  readonly tag: string;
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
  same(a: FileKey, b: FileKey): boolean;
  canonical(file: FileKey): FileKey;
  about(file: FileKey): Promise<FileState>;
  privacy(file: FileKey): TargetPrivacy;
  current(file: FileKey): Promise<NoteState>;
  snapshotAt(file: FileKey, since: Version): Promise<NoteSnapshot | null>;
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
  const lazyFollowed = new Map<AnchorKey, LazyFollowed>();
  const resolvedCaches = new Map<FileKey, FileResolutionCache>();
  const lastDiffs = new Map<FileKey, TreeDiff>();
  const listeners = new Set<(affectedFiles: readonly FileKey[] | null) => void>();

  const notify = (affected: readonly FileKey[] | null) => {
    for (const listener of [...listeners]) { try { listener(affected); } catch {} }
  };
  const canonical = (file: FileKey): FileKey => (register ? register.canonical(file) : file);
  const same = (a: FileKey, b: FileKey): boolean => (register ? register.same(a, b) : a === b);
  const privacy = (file: FileKey): TargetPrivacy => classifyTarget(context.workspace, register, file);
  const vaultFiles = (): Files | undefined => (context.has(files) ? context.use(files) : undefined);
  const diskStampOf = (info: FileState): string | undefined =>
    info.is === "here" ? `${info.path}|${info.file.bytes}|${info.file.changed}` : undefined;

  const clearDeletedFile = (canon: FileKey) => {
    liveSnapshots.delete(canon);
    lastSeen.delete(canon);
    resolvedCaches.delete(canon);
    lastDiffs.delete(canon);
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
    const snap = rememberSnapshot(canon, { file: canon, version: versionOf(tree), text, tree, at: context.now() });
    if (prev && change && snap.tree === tree) lastDiffs.set(canon, diffTrees(prev.tree, snap.tree, change));
    return snap;
  };

  const basisNameOf = (row: PassageRow): string | null => {
    const basis = row.chosen ?? row.read;
    return basis ? nameOf({ ...basis, around: basis.around ?? null, span: basis.span ?? null }) : null;
  };

  const followedTagOf = (row: PassageRow): string | null => {
    const bn = basisNameOf(row);
    if (!bn) return null;
    const lazy = lazyFollowed.get(row.key);
    if (lazy && lazy.basisName === bn) return lazy.tag;
    const eager = followedSteps.get(row.key);
    return eager && eager.step.of === bn ? eager.tag : null;
  };

  const materializeLazy = (anchor: AnchorKey): EngineStep | null => {
    const lazy = lazyFollowed.get(anchor);
    if (!lazy) return null;
    const row = context.get(passages, anchor), basis = row?.chosen ?? row?.read;
    const basisEngine = basis ? { ...basis, around: basis.around ?? null, span: basis.span ?? null } : null;
    if (!basisEngine || lazy.basisName !== nameOf(basisEngine)) { lazyFollowed.delete(anchor); return null; }
    const step = stepOf(lazy.snapshot.tree, lazy.canon, lazy.snapshot.version, basisEngine, lazy.spot, lazy.sure);
    lazyFollowed.delete(anchor);
    followedSteps.set(anchor, { step, tag: lazy.tag });
    return step;
  };

  const followedStepOf = (anchor: AnchorKey): EngineStep | null =>
    lazyFollowed.has(anchor) ? materializeLazy(anchor) : (followedSteps.get(anchor)?.step ?? null);

  const effectiveSeenStep = (row: PassageRow, seenRow: SeenRow | undefined): EngineStep | null => {
    const bn = basisNameOf(row);
    if (bn) {
      const lazy = lazyFollowed.get(row.key);
      if (lazy && lazy.basisName === bn) { const m = materializeLazy(row.key); if (m) return m; }
      const local = followedSteps.get(row.key)?.step;
      if (local && local.of === bn) return local;
    }
    return toEngineStep(seenRow?.step);
  };

  const getCacheFor = (snapshot: NoteSnapshot): FileResolutionCache => {
    const existing = resolvedCaches.get(snapshot.file);
    if (existing && existing.snapshot.tree === snapshot.tree) return existing;
    const nextCache: FileResolutionCache = {
      snapshot,
      entries: new Map(),
      ...(existing ? { prev: { snapshot: existing.snapshot, entries: existing.entries } } : {}),
    };
    resolvedCaches.set(snapshot.file, nextCache);
    return nextCache;
  };

  const resolvePassageCached = (snapshot: NoteSnapshot, row: PassageRow, seenRow: SeenRow | undefined): CachedPassage => {
    const tag = followedTagOf(row), cache = getCacheFor(snapshot), hit = cache.entries.get(row.key);
    if (hit && hit.targetFresh && hit.rowRevision === row.$.revision && hit.seenRevision === (seenRow?.$.revision ?? null) && hit.followedTag === tag) {
      return hit;
    }
    if (cache.prev) {
      const diff = lastDiffs.get(snapshot.file), prevHit = cache.prev.entries.get(row.key);
      if (diff && prevHit && diff.prev === cache.prev.snapshot.tree && diff.next === snapshot.tree) {
        const carried = carryOverPassage(prevHit, diff, snapshot.version, row, seenRow, tag, true);
        if (carried) { cache.entries.set(row.key, carried); return carried; }
      }
    }
    const { standing, target } = shownOf({ file: snapshot.file, version: snapshot.version, tree: snapshot.tree }, row, effectiveSeenStep(row, seenRow), same);
    const built = buildCachedPassage(snapshot.tree, row, seenRow, tag, standing, target);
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
        for (const canon of [...liveSnapshots.keys()]) if (register && register.about(canon).is !== "here") liveSnapshots.delete(canon);
        for (const canon of [...lastSeen.keys()]) if (register && register.about(canon).is !== "here") clearDeletedFile(canon);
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
      const key = register.keyOf(item.path);
      if (key) {
        const canon = canonical(key);
        liveSnapshots.delete(canon);
        if (item.is === "deleted") clearDeletedFile(canon);
        touched.push(canon);
      }
    }
    for (const move of change.moved) {
      const key = register.keyOf(move.to) ?? register.keyOf(move.from);
      if (key) touched.push(canonical(key));
    }
    if (touched.length > 0 || change.files.some(one => one.is === "deleted")) notify(touched.length > 0 ? touched : null);
  });

  const current = async (file: FileKey): Promise<NoteState> => {
    await regWatch.ready;
    const canon = canonical(file);
    const info = register ? register.about(canon) : ({ is: "unknown", key: canon } as const);
    if (info.is !== "here") { clearDeletedFile(canon); return { is: info.is }; }
    const vault = vaultFiles(), live = liveSnapshots.get(canon);
    if (!vault) return live ? { is: "here", snapshot: live.snapshot } : { is: "unknown" };
    let raw: string;
    try { raw = await vault.read(info.path); } catch { return live ? { is: "here", snapshot: live.snapshot } : { is: "unknown" }; }

    const diskText = normalizeText(raw), prevDiskText = lastDiskText.get(canon);
    if (live) {
      if (diskText === live.snapshot.text || (live.diskTextAtSee === undefined && live.diskStampAtSee !== undefined && live.diskStampAtSee === diskStampOf(info))) {
        lastDiskText.set(canon, diskText);
        live.diskTextAtSee = diskText;
        currentSnapshots.set(canon, live.snapshot);
        return { is: "here", snapshot: live.snapshot };
      }
      if (live.diskTextAtSee !== undefined && diskText === live.diskTextAtSee) {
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

  const snapshotAt = async (file: FileKey, since: Version): Promise<NoteSnapshot | null> => {
    await regWatch.ready;
    const canon = canonical(file), cached = snapshots.get(canon)?.get(since);
    if (cached) return cached;
    const state = await current(canon);
    if (state.is === "here" && state.snapshot.version === since) return state.snapshot;
    return snapshots.get(canon)?.get(since) ?? null;
  };

  const see = (file: FileKey, rawText: string, edits?: readonly EditStep[]): { readonly version: Version; readonly text: string } => {
    const canon = canonical(file), seenBefore = lastSeen.get(canon);
    const moves = edits && edits.length > 0 && seenBefore ? new Moves(edits as readonly Step[]) : null;
    const next = parseSnapshot(canon, rawText, seenBefore);
    lastSeen.set(canon, next);

    if (moves && seenBefore && seenBefore.version !== next.version) {
      const diff = lastDiffs.get(canon);
      const validDiff = diff && diff.prev === seenBefore.tree && diff.next === next.tree ? diff : null;
      const prevCache = resolvedCaches.get(canon);
      const hasPrevCache = Boolean(validDiff && prevCache && prevCache.snapshot.tree === seenBefore.tree);
      const nextCache: FileResolutionCache = { snapshot: next, entries: new Map() };

      const tryCarry = (entry: CachedPassage, row: PassageRow, seenRow: SeenRow | undefined, prevTag: string | null, basisName: string): boolean => {
        if (!validDiff || !entry.singleBlock) return false;
        const loose = carryOverPassage(entry, validDiff, next.version, row, seenRow, prevTag, false);
        if (!loose?.singleBlock || loose.standing.is !== "here" || !loose.standing.at) return false;
        const mapped = moves.span(entry.singleBlock.span);
        if (!mapped || mapped.from !== loose.singleBlock.span.from || mapped.to !== loose.singleBlock.span.to) return false;
        const tag = `${next.version}:${++followSeq}`;
        followedSteps.delete(row.key);
        lazyFollowed.set(row.key, { canon, snapshot: next, basisName, spot: loose.standing.at, sure: loose.standing.proven, tag });
        const exact = carryOverPassage(entry, validDiff, next.version, row, seenRow, prevTag, true);
        nextCache.entries.set(row.key, { ...(exact ?? loose), followedTag: tag });
        return true;
      };

      for (const row of context.all(passages)) {
        if (!row.file || !same(row.file, canon) || row.$.open.length > 0) continue;
        const basis = row.chosen ?? row.read;
        if (!basis || !basis.sum) continue;
        const seenRow = context.get(seen, row.key);
        const basisEngine = { ...basis, around: basis.around ?? null, span: basis.span ?? null };
        const bn = nameOf(basisEngine), prevTag = followedTagOf(row);
        const prevEntry = hasPrevCache ? prevCache!.entries.get(row.key) : undefined;
        if (prevEntry && tryCarry(prevEntry, row, seenRow, prevTag, bn)) continue;
        const before = resolvePassageCached(seenBefore, row, seenRow);
        if (before.standing.is !== "here" || !before.standing.at) continue;
        if (tryCarry(before, row, seenRow, prevTag, bn)) continue;
        const moved = follow(seenBefore.tree, next.tree, before.standing.at, moves);
        if (!("at" in moved)) continue;
        const sure = before.standing.proven && (moved.by === "edits" || moved.state === "same" || moved.state === "changed");
        lazyFollowed.delete(row.key);
        followedSteps.set(row.key, { step: stepOf(next.tree, canon, next.version, basisEngine, moved.at, sure), tag: `${next.version}:${++followSeq}` });
      }
      if (nextCache.entries.size > 0) resolvedCaches.set(canon, nextCache);
    }

    currentSnapshots.set(canon, next);
    const info = register ? register.about(canon) : ({ is: "unknown", key: canon } as const);
    liveSnapshots.set(canon, { snapshot: next, diskStampAtSee: diskStampOf(info), diskTextAtSee: lastDiskText.get(canon) });
    notify([canon]);
    return { version: next.version, text: next.text };
  };

  return {
    ready: regWatch.ready,
    same,
    canonical,
    about: async file => { await regWatch.ready; return register ? register.about(file) : { is: "unknown", key: file }; },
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
      lazyFollowed.clear();
      resolvedCaches.clear();
      lastDiffs.clear();
      listeners.clear();
    },
  };
}
