import {
  passages,
  seen,
  type AnchorKey,
  type EditStep,
  type FileKey,
  type PassageRow,
  type SeenRow,
  type Version,
} from "../../contracts/anchor.ts";
import {
  fileRegister,
  registerChanged,
  type FileRegister,
  type FileState,
} from "../../contracts/document.ts";
import {
  files,
  filesChanged,
  type Context,
  type Files,
} from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { follow, Moves } from "../../shared/markdown/place.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import { classifyTarget, type TargetPrivacy } from "../../shared/privacy.ts";
import {
  nameOf,
  normalizeText,
  shownOf,
  stepOf,
  toEngineStep,
  versionOf,
  type EngineStep,
} from "./rules.ts";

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
  onChange(listener: (affectedFiles: readonly FileKey[] | null) => void): () => void;
  dispose(): void;
}

export function createNoteManager(context: Context): AnchorNoteManager {
  let register: FileRegister | undefined;
  let stopRegisterWatch: (() => void) | undefined;
  let generation = 0;
  let readySettled = false;
  let resolveReady: (() => void) | undefined;
  const ready = new Promise<void>(resolve => {
    resolveReady = resolve;
  });
  const markReady = () => {
    if (readySettled) return;
    readySettled = true;
    resolveReady?.();
    resolveReady = undefined;
  };
  if (context.signal.aborted) markReady();

  const snapshots = new Map<FileKey, Map<Version, NoteSnapshot>>();
  const snapshotOrder: { file: FileKey; version: Version; chars: number }[] = [];
  let cachedChars = 0;

  const currentSnapshots = new Map<FileKey, NoteSnapshot>();
  const lastDiskText = new Map<FileKey, string>();
  const liveSnapshots = new Map<FileKey, LiveEntry>();
  const lastSeen = new Map<FileKey, NoteSnapshot>();
  const followedSteps = new Map<AnchorKey, EngineStep>();
  const listeners = new Set<(affectedFiles: readonly FileKey[] | null) => void>();

  const notify = (affected: readonly FileKey[] | null) => {
    for (const listener of [...listeners]) {
      try {
        listener(affected);
      } catch {}
    }
  };

  const canonical = (file: FileKey): FileKey => (register ? register.canonical(file) : file);
  const same = (a: FileKey, b: FileKey): boolean => (register ? register.same(a, b) : a === b);
  const privacy = (file: FileKey): TargetPrivacy => classifyTarget(context.workspace, register, file);

  const vaultFiles = (): Files | undefined => (context.has(files) ? context.use(files) : undefined);

  const diskStampOf = (info: FileState): string | undefined =>
    info.is === "here" ? `${info.path}|${info.file.bytes}|${info.file.changed}` : undefined;

  const evictCache = () => {
    while (cachedChars > MAX_CACHED_CHARS && snapshotOrder.length > 0) {
      const oldest = snapshotOrder.shift()!;
      const perFile = snapshots.get(oldest.file);
      if (perFile?.get(oldest.version)) {
        perFile.delete(oldest.version);
        cachedChars -= oldest.chars;
        if (perFile.size === 0) snapshots.delete(oldest.file);
      }
    }
  };

  const rememberSnapshot = (canon: FileKey, snapshot: NoteSnapshot) => {
    let perFile = snapshots.get(canon);
    if (!perFile) {
      perFile = new Map();
      snapshots.set(canon, perFile);
    }
    const existing = perFile.get(snapshot.version);
    if (existing) {
      perFile.delete(snapshot.version);
      perFile.set(snapshot.version, existing);
      return existing;
    }
    perFile.set(snapshot.version, snapshot);
    const chars = snapshot.text.length;
    cachedChars += chars;
    snapshotOrder.push({ file: canon, version: snapshot.version, chars });
    while (perFile.size > MAX_VERSIONS_PER_FILE) {
      const oldestKey = perFile.keys().next().value as Version;
      const dropped = perFile.get(oldestKey);
      perFile.delete(oldestKey);
      if (dropped) cachedChars = Math.max(0, cachedChars - dropped.text.length);
    }
    evictCache();
    return snapshot;
  };

  const parseSnapshot = (file: FileKey, rawText: string): NoteSnapshot => {
    const canon = canonical(file);
    const text = normalizeText(rawText);
    const tree = parse(text);
    const version = versionOf(tree);
    return rememberSnapshot(canon, { file: canon, version, text, tree, at: context.now() });
  };

  const effectiveSeenStep = (row: PassageRow, seenRow: SeenRow | undefined): EngineStep | null => {
    const basis = row.chosen ?? row.read;
    const local = followedSteps.get(row.key);
    if (local && basis && local.of === nameOf({ ...basis, around: basis.around ?? null, span: basis.span ?? null })) {
      return local;
    }
    return toEngineStep(seenRow?.step);
  };

  const setRegister = (next: FileRegister | undefined) => {
    if (register === next) return;
    stopRegisterWatch?.();
    stopRegisterWatch = undefined;
    register = next;
    if (register) {
      stopRegisterWatch = register.watch(() => {
        for (const canon of [...liveSnapshots.keys()]) {
          if (register && register.about(canon).is !== "here") liveSnapshots.delete(canon);
        }
        for (const canon of [...lastSeen.keys()]) {
          if (register && register.about(canon).is !== "here") lastSeen.delete(canon);
        }
        notify(null);
      });
    }
    notify(null);
  };

  const stopRegisterItems = context.items(fileRegister, items => {
    const turn = ++generation;
    const item = items[0];
    if (!item) {
      setRegister(undefined);
      markReady();
      return;
    }
    if (item.code) {
      setRegister(item.code);
      markReady();
      return;
    }
    setRegister(undefined);
    void item.load().then(
      code => {
        if (turn === generation && !context.signal.aborted) setRegister(code);
        markReady();
      },
      () => {
        markReady();
      },
    );
  });

  context.hear(registerChanged, change => {
    if (change.keys.length > 0 || change.moved.length > 0) {
      notify(change.keys.length > 0 ? change.keys : null);
    }
  });

  context.hear(filesChanged, change => {
    if (!register) {
      notify(null);
      return;
    }
    const touched: FileKey[] = [];
    for (const item of change.files) {
      const key = register.keyOf(item.path);
      if (key) {
        const canon = canonical(key);
        liveSnapshots.delete(canon);
        if (item.is === "deleted") lastSeen.delete(canon);
        touched.push(canon);
      }
    }
    for (const move of change.moved) {
      const key = register.keyOf(move.to) ?? register.keyOf(move.from);
      if (key) touched.push(canonical(key));
    }
    if (touched.length > 0 || change.files.some(one => one.is === "deleted")) {
      notify(touched.length > 0 ? touched : null);
    }
  });

  const about = async (file: FileKey): Promise<FileState> => {
    await ready;
    return register ? register.about(file) : { is: "unknown", key: file };
  };

  const current = async (file: FileKey): Promise<NoteState> => {
    await ready;
    const canon = canonical(file);
    const info = register ? register.about(canon) : ({ is: "unknown", key: canon } as const);
    if (info.is !== "here") {
      liveSnapshots.delete(canon);
      lastSeen.delete(canon);
      return { is: info.is };
    }

    const vault = vaultFiles();
    const live = liveSnapshots.get(canon);
    if (!vault) {
      return live ? { is: "here", snapshot: live.snapshot } : { is: "unknown" };
    }

    let raw: string;
    try {
      raw = await vault.read(info.path);
    } catch {
      return live ? { is: "here", snapshot: live.snapshot } : { is: "unknown" };
    }

    const diskText = normalizeText(raw);
    const prevDiskText = lastDiskText.get(canon);
    if (live) {
      if (diskText === live.snapshot.text) {
        lastDiskText.set(canon, diskText);
        live.diskTextAtSee = diskText;
        currentSnapshots.set(canon, live.snapshot);
        return { is: "here", snapshot: live.snapshot };
      }
      if (live.diskTextAtSee !== undefined && diskText === live.diskTextAtSee) {
        currentSnapshots.set(canon, live.snapshot);
        return { is: "here", snapshot: live.snapshot };
      }
      if (live.diskTextAtSee === undefined && live.diskStampAtSee !== undefined && live.diskStampAtSee === diskStampOf(info)) {
        lastDiskText.set(canon, diskText);
        live.diskTextAtSee = diskText;
        currentSnapshots.set(canon, live.snapshot);
        return { is: "here", snapshot: live.snapshot };
      }
      liveSnapshots.delete(canon);
    }

    lastDiskText.set(canon, diskText);
    const prev = currentSnapshots.get(canon);
    if (prev && prev.text === diskText && prevDiskText === diskText) {
      return { is: "here", snapshot: prev };
    }
    const snapshot = parseSnapshot(canon, raw);
    currentSnapshots.set(canon, snapshot);
    return { is: "here", snapshot };
  };

  const snapshotAt = async (file: FileKey, since: Version): Promise<NoteSnapshot | null> => {
    await ready;
    const canon = canonical(file);
    const cached = snapshots.get(canon)?.get(since);
    if (cached) return cached;
    const state = await current(canon);
    if (state.is === "here" && state.snapshot.version === since) return state.snapshot;
    return snapshots.get(canon)?.get(since) ?? null;
  };

  const see = (file: FileKey, rawText: string, edits?: readonly EditStep[]): { readonly version: Version; readonly text: string } => {
    const canon = canonical(file);
    const seenBefore = lastSeen.get(canon);
    const moves = edits && edits.length > 0 && seenBefore ? new Moves(edits) : null;
    const next = parseSnapshot(canon, rawText);
    lastSeen.set(canon, next);

    if (moves && seenBefore && seenBefore.version !== next.version) {
      for (const row of context.all(passages)) {
        if (!row.file || !same(row.file, canon)) continue;
        if (row.$.open.length > 0) continue;
        const basis = row.chosen ?? row.read;
        if (!basis || !basis.sum) continue;
        const seenRow = context.get(seen, row.key);
        const before = shownOf({ file: canon, version: seenBefore.version, tree: seenBefore.tree }, row, effectiveSeenStep(row, seenRow), same);
        if (before.standing.is !== "here" || !before.standing.at) continue;
        const moved = follow(seenBefore.tree, next.tree, before.standing.at, moves);
        if (!("at" in moved)) continue;
        const sure = before.standing.proven && (moved.by === "edits" || moved.state === "same" || moved.state === "changed");
        const basisEngine = { ...basis, around: basis.around ?? null, span: basis.span ?? null };
        followedSteps.set(row.key, stepOf(next.tree, canon, next.version, basisEngine, moved.at, sure));
      }
    }

    currentSnapshots.set(canon, next);
    const info = register ? register.about(canon) : ({ is: "unknown", key: canon } as const);
    liveSnapshots.set(canon, {
      snapshot: next,
      diskStampAtSee: diskStampOf(info),
      diskTextAtSee: lastDiskText.get(canon),
    });
    notify([canon]);
    return { version: next.version, text: next.text };
  };

  const versionOfRaw = (rawText: string): Version => versionOf(parse(normalizeText(rawText)));

  const dispose = () => {
    generation += 1;
    stopRegisterItems();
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
    listeners.clear();
    markReady();
  };

  return {
    ready,
    same,
    canonical,
    about,
    privacy,
    current,
    snapshotAt,
    see,
    versionOfRaw,
    followedStepOf: anchor => followedSteps.get(anchor) ?? null,
    effectiveSeenStep,
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose,
  };
}
