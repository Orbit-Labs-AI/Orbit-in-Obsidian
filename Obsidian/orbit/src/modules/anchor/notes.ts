import {
  passages, seen,
  type AnchorKey, type EditStep, type FileKey, type PassageRow, type SeenRow, type Target, type Version,
} from "../../contracts/anchor.ts";
import { fileRegister, registerChanged, registeredFiles, type FileRegister, type FileState } from "../../contracts/document.ts";
import { files, filesChanged, type Context, type Files, type Look, type Point, type Stop } from "../../kernel/index.ts";
import { parse, reparse } from "../../shared/markdown/parser.ts";
import { follow, Moves, type Step as PlaceStep } from "../../shared/markdown/place.ts";
import { minimalChange, type MarkdownTree } from "../../shared/markdown/tree.ts";
import { hash } from "../../shared/markdown/units.ts";
import { classifyTarget, scopeOfKey, type TargetPrivacy } from "../../shared/privacy.ts";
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
  snapshot: NoteSnapshot;
  diskStampAtSee: string | undefined;
  diskTextAtSee: string | undefined;
  readonly pendingSaves: Set<string>;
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
const followedCost = (step: EngineStep): number => 128 + step.place.length + (step.around?.length ?? 0) + step.version.length + step.of.length + step.blocks.length;
const headTag = (stamp: ReturnType<Context["newest"]>): string => stamp ? `${stamp.act}|${stamp.device}|${stamp.n}|${stamp.read ?? ""}` : "";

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
  isCurrent(file: FileKey, version: Version): boolean;
  isSaved(file: FileKey): boolean;
  effectiveSeenStep(row: PassageRow, seenRow: SeenRow | undefined): EngineStep | null;
  passagesOf(file: FileKey): readonly PassageRow[];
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
  let stopPassagesLive: Stop | undefined;
  let followSeq = 0;
  let totalFileChars = 0;
  let totalFollowedChars = 0;
  let liveReady = false;
  let indexedHead = "";

  const snapshots = new Map<FileKey, Map<Version, NoteSnapshot>>();
  const versionOrder = new Map<string, { readonly file: FileKey; readonly version: Version }>();
  const fileChars = new Map<FileKey, number>();
  const currentSnapshots = new Map<FileKey, NoteSnapshot>();
  const diskStates = new Map<FileKey, { readonly text: string; awaitingEditor: boolean }>();
  const liveSnapshots = new Map<FileKey, LiveEntry>();
  const lastSeen = new Map<FileKey, NoteSnapshot>();
  const followedSteps = new Map<AnchorKey, { readonly step: EngineStep; readonly tag: string; readonly chars: number }>();
  const resolvedCaches = new Map<FileKey, FileResolutionCache>();
  const allPassages = new Map<AnchorKey, PassageRow>();
  const passageBucket = new Map<AnchorKey, FileKey>();
  const passagesByFile = new Map<FileKey, Map<AnchorKey, PassageRow>>();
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
  const versionKey = (file: FileKey, version: Version) => `${file}\0${version}`;

  const deleteFollowed = (anchor: AnchorKey) => {
    const prior = followedSteps.get(anchor);
    if (!prior) return;
    followedSteps.delete(anchor);
    totalFollowedChars = Math.max(0, totalFollowedChars - prior.chars);
  };

  const setFollowed = (anchor: AnchorKey, step: EngineStep, tag: string) => {
    deleteFollowed(anchor);
    const chars = followedCost(step);
    followedSteps.set(anchor, { step, tag, chars });
    totalFollowedChars += chars;
  };

  const unbucketRow = (key: AnchorKey) => {
    const prevFile = passageBucket.get(key);
    if (prevFile !== undefined) {
      const bucket = passagesByFile.get(prevFile);
      bucket?.delete(key);
      if (bucket && bucket.size === 0) passagesByFile.delete(prevFile);
      passageBucket.delete(key);
    }
  };

  const upsertPassage = (row: PassageRow) => {
    unbucketRow(row.key);
    allPassages.set(row.key, row);
    if (!row.file) return;
    const canon = canonical(row.file);
    let bucket = passagesByFile.get(canon);
    if (!bucket) passagesByFile.set(canon, (bucket = new Map()));
    bucket.set(row.key, row);
    passageBucket.set(row.key, canon);
  };

  const removePassage = (key: AnchorKey) => {
    unbucketRow(key);
    allPassages.delete(key);
    deleteFollowed(key);
  };

  const rebuildPassages = (rows: Iterable<PassageRow>) => {
    passagesByFile.clear();
    passageBucket.clear();
    allPassages.clear();
    for (const row of rows) upsertPassage(row);
    for (const anchor of [...followedSteps.keys()]) {
      if (!allPassages.has(anchor)) deleteFollowed(anchor);
    }
    if (typeof context.newest === "function") indexedHead = headTag(context.newest(passages));
  };

  const reindexPassages = () => {
    if (!liveReady) return;
    for (const row of allPassages.values()) {
      const nextCanon = row.file ? canonical(row.file) : undefined;
      if (nextCanon !== passageBucket.get(row.key)) upsertPassage(row);
    }
  };

  if (typeof context.live === "function") {
    stopPassagesLive = context.live(passages, {}, (rows, diff) => {
      if (!liveReady || !diff || diff.all) {
        liveReady = true;
        rebuildPassages(rows);
        return;
      }
      for (const key of diff.went) removePassage(key);
      for (const key of diff.came) {
        const row = context.get(passages, key);
        if (row) upsertPassage(row); else removePassage(key);
      }
      for (const key of diff.changed) {
        const row = context.get(passages, key);
        if (row) upsertPassage(row); else removePassage(key);
      }
      if (typeof context.newest === "function") indexedHead = headTag(context.newest(passages));
    });
  }

  const passagesOf = (file: FileKey): readonly PassageRow[] => {
    const canon = canonical(file);
    if (liveReady) {
      if (typeof context.newest === "function") {
        const nowHead = headTag(context.newest(passages));
        if (nowHead !== indexedHead) rebuildPassages(context.all(passages));
      }
      const bucket = passagesByFile.get(canon);
      return bucket ? [...bucket.values()] : [];
    }
    const found: PassageRow[] = [];
    for (const row of context.all(passages)) {
      if (row.file && same(row.file, canon)) found.push(row);
    }
    return found;
  };

  const fileCostOf = (canon: FileKey): number => {
    const trees = new Set<MarkdownTree>();
    const texts = new Set<string>();
    const countSnapshot = (snap: NoteSnapshot | undefined) => {
      if (!snap || trees.has(snap.tree)) return;
      trees.add(snap.tree);
      texts.add(snap.tree.text);
    };
    const perFile = snapshots.get(canon);
    if (perFile) for (const snap of perFile.values()) countSnapshot(snap);
    countSnapshot(currentSnapshots.get(canon));
    countSnapshot(lastSeen.get(canon));
    const live = liveSnapshots.get(canon);
    if (live) countSnapshot(live.snapshot);
    const resolved = resolvedCaches.get(canon);
    if (resolved && !trees.has(resolved.tree)) {
      trees.add(resolved.tree);
      texts.add(resolved.tree.text);
    }
    let cost = 0;
    for (const tree of trees) cost += tree.text.length;
    const diskText = diskStates.get(canon)?.text;
    if (diskText !== undefined && !texts.has(diskText)) {
      texts.add(diskText);
      cost += diskText.length;
    }
    if (live?.diskTextAtSee !== undefined && !texts.has(live.diskTextAtSee)) {
      cost += live.diskTextAtSee.length;
    }
    if (resolved) cost += resolved.entries.size * 128;
    if (live) cost += live.pendingSaves.size * 48;
    return cost;
  };

  const setFileCost = (canon: FileKey, touch: boolean) => {
    const prev = fileChars.get(canon) ?? 0;
    const next = fileCostOf(canon);
    totalFileChars = Math.max(0, totalFileChars - prev);
    if (next === 0) {
      fileChars.delete(canon);
      return;
    }
    if (touch) fileChars.delete(canon);
    fileChars.set(canon, next);
    totalFileChars += next;
  };

  const evictFile = (canon: FileKey) => {
    const perFile = snapshots.get(canon);
    if (perFile) {
      for (const version of perFile.keys()) versionOrder.delete(versionKey(canon, version));
      snapshots.delete(canon);
    }
    currentSnapshots.delete(canon);
    diskStates.delete(canon);
    liveSnapshots.delete(canon);
    lastSeen.delete(canon);
    resolvedCaches.delete(canon);
    const prev = fileChars.get(canon) ?? 0;
    fileChars.delete(canon);
    totalFileChars = Math.max(0, totalFileChars - prev);
  };

  const isPinnedVersion = (canon: FileKey, snap: NoteSnapshot): boolean =>
    currentSnapshots.get(canon) === snap
    || lastSeen.get(canon) === snap
    || liveSnapshots.get(canon)?.snapshot === snap
    || resolvedCaches.get(canon)?.tree === snap.tree;

  const evictToLimit = (protect?: FileKey, protectVersion?: Version) => {
    if (totalFileChars + totalFollowedChars <= MAX_CACHED_CHARS) return;
    for (const [key, entry] of [...versionOrder]) {
      if (totalFileChars + totalFollowedChars <= MAX_CACHED_CHARS) return;
      const bucket = snapshots.get(entry.file);
      const snap = bucket?.get(entry.version);
      if (!snap) { versionOrder.delete(key); continue; }
      if ((entry.file === protect && entry.version === protectVersion) || isPinnedVersion(entry.file, snap)) continue;
      bucket!.delete(entry.version);
      versionOrder.delete(key);
      if (bucket!.size === 0) snapshots.delete(entry.file);
      setFileCost(entry.file, false);
    }
    for (const canon of [...fileChars.keys()]) {
      if (totalFileChars + totalFollowedChars <= MAX_CACHED_CHARS) return;
      if (canon === protect || liveSnapshots.has(canon)) continue;
      evictFile(canon);
    }
    for (const canon of [...fileChars.keys()]) {
      if (totalFileChars + totalFollowedChars <= MAX_CACHED_CHARS) return;
      if (canon === protect) continue;
      evictFile(canon);
    }
    for (const anchor of [...followedSteps.keys()]) {
      if (totalFileChars + totalFollowedChars <= MAX_CACHED_CHARS) return;
      deleteFollowed(anchor);
    }
  };

  const touchFile = (canon: FileKey, protect = true, protectVersion?: Version) => {
    setFileCost(canon, true);
    evictToLimit(protect ? canon : undefined, protectVersion);
  };

  const clearDeletedFile = (canon: FileKey) => {
    liveSnapshots.delete(canon);
    lastSeen.delete(canon);
    resolvedCaches.delete(canon);
    diskStates.delete(canon);
    setFileCost(canon, false);
  };

  const rememberSnapshot = (canon: FileKey, snapshot: NoteSnapshot) => {
    let perFile = snapshots.get(canon);
    if (!perFile) snapshots.set(canon, (perFile = new Map()));
    const vKey = versionKey(canon, snapshot.version);
    const existing = perFile.get(snapshot.version);
    if (existing) {
      perFile.delete(snapshot.version);
      perFile.set(snapshot.version, existing);
      versionOrder.delete(vKey);
      versionOrder.set(vKey, { file: canon, version: snapshot.version });
      touchFile(canon, true, snapshot.version);
      return existing;
    }
    perFile.set(snapshot.version, snapshot);
    versionOrder.set(vKey, { file: canon, version: snapshot.version });
    while (perFile.size > MAX_VERSIONS_PER_FILE) {
      const oldestKey = perFile.keys().next().value as Version;
      perFile.delete(oldestKey);
      versionOrder.delete(versionKey(canon, oldestKey));
    }
    touchFile(canon, true, snapshot.version);
    return snapshot;
  };

  const parseSnapshot = (file: FileKey, rawText: string, base?: NoteSnapshot): NoteSnapshot => {
    const canon = canonical(file), text = normalizeText(rawText), prev = base ?? currentSnapshots.get(canon);
    if (prev && prev.text === text) return rememberSnapshot(canon, prev);
    const tree = prev ? reparse(prev.tree, minimalChange(prev.text, text)) : parse(text);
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
    touchFile(snapshot.file);
    return built;
  };

  const regWatch = watchLatest(context, fileRegister, next => {
    if (register === next) return;
    stopRegisterWatch?.();
    stopRegisterWatch = undefined;
    register = next;
    reindexPassages();
    if (register) {
      stopRegisterWatch = register.watch(() => {
        for (const canon of [...liveSnapshots.keys()]) if (register && register.about(canon, context).is !== "here") { liveSnapshots.delete(canon); setFileCost(canon, false); }
        for (const canon of [...lastSeen.keys()]) if (register && register.about(canon, context).is !== "here") clearDeletedFile(canon);
        reindexPassages();
        notify(null);
      });
    }
    notify(null);
  });

  context.hear(registerChanged, change => {
    reindexPassages();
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
    const vault = vaultFiles();
    if (!vault) {
      const snapshot = liveSnapshots.get(canon)?.snapshot;
      return snapshot ? { is: "here", snapshot } : { is: "unknown" };
    }
    const stillHere = () => {
      const now = register?.about(canon, eye ?? context);
      return now?.is === "here" && now.path === info.path && now.private === info.private;
    };
    let raw: string;
    try { raw = await vault.read(info.path); }
    catch {
      const snapshot = liveSnapshots.get(canon)?.snapshot;
      return snapshot && stillHere() ? { is: "here", snapshot } : { is: "unknown" };
    }
    if (!stillHere()) return { is: "unknown" };

    const live = liveSnapshots.get(canon);
    const diskText = normalizeText(raw), prevDiskText = diskStates.get(canon)?.text;
    if (live) {
      if (diskText === live.snapshot.text) {
        diskStates.set(canon, { text: diskText, awaitingEditor: false });
        liveSnapshots.delete(canon);
        currentSnapshots.set(canon, live.snapshot);
        touchFile(canon);
        return { is: "here", snapshot: live.snapshot };
      }
      if (live.diskTextAtSee === undefined && live.diskStampAtSee !== undefined && live.diskStampAtSee === diskStampOf(info)) {
        diskStates.set(canon, { text: diskText, awaitingEditor: false });
        live.diskTextAtSee = diskText;
        currentSnapshots.set(canon, live.snapshot);
        touchFile(canon);
        return { is: "here", snapshot: live.snapshot };
      }
      if (live.diskTextAtSee !== undefined && diskText === live.diskTextAtSee) {
        currentSnapshots.set(canon, live.snapshot);
        touchFile(canon);
        return { is: "here", snapshot: live.snapshot };
      }
      const diskKey = textDigest(diskText);
      if (live.pendingSaves.has(diskKey)) {
        for (const seenKey of live.pendingSaves) {
          live.pendingSaves.delete(seenKey);
          if (seenKey === diskKey) break;
        }
        diskStates.set(canon, { text: diskText, awaitingEditor: false });
        live.diskTextAtSee = diskText;
        live.diskStampAtSee = diskStampOf(info);
        currentSnapshots.set(canon, live.snapshot);
        touchFile(canon);
        return { is: "here", snapshot: live.snapshot };
      }
      liveSnapshots.delete(canon);
    }

    if (diskText !== prevDiskText) diskStates.set(canon, { text: diskText, awaitingEditor: true });
    const prev = currentSnapshots.get(canon);
    if (prev && prev.text === diskText && prevDiskText === diskText) {
      touchFile(canon);
      return { is: "here", snapshot: prev };
    }
    const snapshot = parseSnapshot(canon, raw, prev);
    currentSnapshots.set(canon, snapshot);
    touchFile(canon);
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
    const fallback = edits.length === 1 && before !== after ? minimalChange(before, after) : null;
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
    const disk = diskStates.get(canon);
    const fromDisk = disk?.awaitingEditor && disk.text === next.text;
    if (fromDisk) disk.awaitingEditor = false;
    const moves = edits?.length && seenBefore ? new Moves(toPlaceSteps(edits, seenBefore.text, next.text)) : null;
    lastSeen.set(canon, next);

    if (moves && seenBefore && seenBefore.version !== next.version) {
      for (const row of passagesOf(canon)) {
        if (row.$.open.length > 0) continue;
        const basis = row.chosen ?? row.read;
        if (!basis || !basis.sum) continue;
        const seenRow = context.get(seen, row.key);
        const before = resolvePassageCached(seenBefore, row, seenRow);
        if (before.standing.is !== "here" || !before.standing.at) continue;
        if (fromDisk) {
          const { blocks } = before.standing.at;
          const from = seenBefore.tree.locate(blocks[0]).from;
          const to = seenBefore.tree.locate(blocks[blocks.length - 1]!).to;
          if (!moves.span({ from, to: from + 1 }) || !moves.span({ from: to - 1, to })) continue;
        }
        const moved = follow(seenBefore.tree, next.tree, before.standing.at, moves);
        if (!("at" in moved)) continue;
        const sure = before.standing.proven && (moved.by === "edits" || moved.state === "same" || moved.state === "changed");
        const basisEngine = { ...basis, around: basis.around ?? null, span: basis.span ?? null };
        setFollowed(
          row.key,
          stepOf(next.tree, canon, next.version, basisEngine, moved.at, sure),
          `${next.version}:${++followSeq}`,
        );
      }
    }

    currentSnapshots.set(canon, next);
    const info = register ? register.about(canon, context) : ({ is: "unknown", key: canon } as const);
    const existingLive = liveSnapshots.get(canon);
    const nextDigest = textDigest(next.text);
    if (existingLive) {
      existingLive.snapshot = next;
      existingLive.pendingSaves.delete(nextDigest);
      existingLive.pendingSaves.add(nextDigest);
    } else {
      liveSnapshots.set(canon, {
        snapshot: next,
        diskStampAtSee: diskStampOf(info),
        diskTextAtSee: diskStates.get(canon)?.text,
        pendingSaves: new Set([nextDigest]),
      });
    }
    touchFile(canon);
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
    isCurrent: (file, version) => currentSnapshots.get(canonical(file))?.version === version,
    isSaved: file => !liveSnapshots.has(canonical(file)),
    effectiveSeenStep,
    passagesOf,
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
      stopPassagesLive?.();
      stopPassagesLive = undefined;
      liveReady = false;
      register = undefined;
      snapshots.clear();
      versionOrder.clear();
      fileChars.clear();
      totalFileChars = 0;
      totalFollowedChars = 0;
      currentSnapshots.clear();
      diskStates.clear();
      liveSnapshots.clear();
      lastSeen.clear();
      followedSteps.clear();
      resolvedCaches.clear();
      allPassages.clear();
      passageBucket.clear();
      passagesByFile.clear();
      listeners.clear();
    },
  };
}
