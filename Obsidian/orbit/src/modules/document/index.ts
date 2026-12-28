import {
  documentModule,
  ensureFile,
  fileSnapshot,
  getFile,
  pagePrivacy,
  registerChanged,
  registeredFiles,
  saveSnapshot,
  updateRegister,
  type FileAnswer,
  type FileKey,
  type FileRegister,
  type RegisterChange,
} from "../../contracts/document.ts";
import {
  digest,
  files,
  filesChanged,
  implement,
  leaving,
  Refusal,
  type Files,
  type Speaker,
  type Tx,
} from "../../kernel/index.ts";
import { RegisterIndex, type FileRecord } from "./index-state.ts";
import { assertValidPath, findFileInfo, isFolderOnDisk, normalizePath, samePath } from "./paths.ts";
import {
  canRestore,
  parseSnapshot,
  planLiveFileChange,
  planStartupReconciliation,
  serializeSnapshot,
  type ReconcilePlan,
  type SnapshotMap,
} from "./reconcile.ts";

const SNAPSHOT_SLOT = "latest";
const MAX_BATCH = 5_000;
const RECONCILE = "document:reconcile";

function requireHost(tx: Tx): void {
  if (tx.by.agent) throw new Refusal("not-allowed", { en: "Only the vault can report file changes.", zh: "只有笔记库可以报告文件变更。" });
}

function makeKey(tx: Tx, device: string, path: string): FileKey {
  for (let attempt = 0; ; attempt++) {
    const code = digest(`${device}\0${tx.by.person}\0${tx.now}\0${path}\0${attempt}`).slice(0, 10);
    const candidate = `file:${code}` as FileKey;
    if (!tx.get(registeredFiles, candidate) && tx.fate(registeredFiles, candidate) === "unknown") {
      return candidate;
    }
  }
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export default implement(documentModule, context => {
  const privacy = (path: string) => pagePrivacy(context.workspace, path);
  const requireScope = (path: string, mine?: boolean) => {
    const scope = privacy(path);
    if (scope === "unknown" || mine !== undefined && mine !== (scope === "private")) throw new Refusal("private", ensureFile.refuses!.private!);
    return scope === "private";
  };
  const vault: Files | undefined = context.has(files) ? context.use(files) : undefined;
  const snapshot: SnapshotMap = parseSnapshot(context.get(fileSnapshot, SNAPSHOT_SLOT)?.entries);
  const index = new RegisterIndex(row => context.wrote(registeredFiles, row.file, "path")?.act === row.$.made.act, snapshot.departures);
  index.rebuild(context.all(registeredFiles));
  let broadcastRows: Map<FileKey, FileRecord> | undefined;
  const ensureBroadcast = (): Map<FileKey, FileRecord> => (broadcastRows ??= index.cloneRows());

  let snapshotDirty = false;
  let lastIndexedAct = context.newest(registeredFiles)?.act;
  let initialLiveSeen = false;
  let pendingBaseClean = false;
  const pendingKeys = new Set<FileKey>();
  const txCreated = new WeakMap<Tx, Map<string, FileKey>>();
  const watchers = new Set<() => void>();

  const notifyWatchers = (): void => {
    for (const listener of [...watchers]) {
      try { listener(); } catch {}
    }
  };

  const emitChange = (change: RegisterChange, from?: Speaker): void => {
    if (change.keys.length === 0 && change.moved.length === 0) return;
    notifyWatchers();
    if (!context.signal.aborted) {
      try { context.emit(registerChanged, change, from); } catch {}
    }
  };

  const noteTxTouch = (key: FileKey): void => {
    if (pendingKeys.size === 0) {
      pendingBaseClean = context.newest(registeredFiles)?.act === lastIndexedAct;
    }
    pendingKeys.add(key);
  };

  const syncIndexFromStore = (): void => {
    const newest = context.newest(registeredFiles)?.act;
    if (newest === lastIndexedAct) {
      if (pendingKeys.size > 0) {
        pendingKeys.clear();
        pendingBaseClean = false;
      }
      return;
    }
    if (pendingBaseClean && pendingKeys.size > 0) {
      let matchedNewest = false;
      let allValid = true;
      const rowsToUpsert: FileRecord[] = [];
      const keysToRemove: FileKey[] = [];
      for (const k of pendingKeys) {
        const row = context.get(registeredFiles, k);
        if (row) {
          rowsToUpsert.push(row);
          if (row.$.last.act === newest) matchedNewest = true;
        } else if (index.rowOf(k)) {
          keysToRemove.push(k);
        } else {
          allValid = false;
          break;
        }
      }
      pendingKeys.clear();
      pendingBaseClean = false;
      if (allValid && matchedNewest) {
        ensureBroadcast();
        index.apply(rowsToUpsert, keysToRemove);
        lastIndexedAct = newest;
        return;
      }
    } else {
      pendingKeys.clear();
      pendingBaseClean = false;
    }
    ensureBroadcast();
    index.rebuild(context.all(registeredFiles));
    lastIndexedAct = newest;
  };

  const refreshSnapshotFor = (key: FileKey): void => {
    if (!vault) return;
    const root = index.canonical(key);
    const row = index.rowOf(root);
    if (!row || row.gone) {
      if (snapshot.delete(root)) snapshotDirty = true;
      return;
    }
    if (index.waiting(root) || index.ambiguous(row.path) || snapshot.awaitingFile(root, row.path, vault)) return;
    const info = findFileInfo(vault, row.path);
    if (!info) return;
    if (!snapshot.matches(root, row.path, info.bytes, info.changed)) {
      snapshot.set(root, row.path, info.bytes, info.changed);
      snapshotDirty = true;
    }
  };

  const flushSnapshot = async (speaker: Speaker): Promise<void> => {
    if (!snapshotDirty || context.signal.aborted) return;
    const entries = serializeSnapshot(snapshot);
    snapshotDirty = false;
    try {
      await speaker.call(saveSnapshot, { entries });
    } catch (error) {
      snapshotDirty = true;
      throw error;
    }
  };

  const scheduleSnapshot = (afterEdit = false): void => {
    if (!snapshotDirty || context.signal.aborted) return;
    if (afterEdit) context.work.after(2_000, "snapshot:quiet", () => scheduleSnapshot());
    else {
      context.work.forget("snapshot:quiet");
      context.work.once("snapshot", "soon", flushSnapshot);
    }
  };

  const pendingRestores = new Set<FileKey>();
  const scheduleRepairs = (touched: ReadonlySet<FileKey>): void => {
    for (const key of touched) {
      if (index.rowOf(key)?.missingAt && canRestore(index, vault, key)) pendingRestores.add(key);
    }
    if (!pendingRestores.size && !index.pendingAliasSyncFor(context.device).length) return;
    context.work.once("repair", "soon", () =>
      context.work.run({ keys: [RECONCILE], lane: "now" }, async speaker => {
        syncIndexFromStore();
        const restored: string[] = [];
        for (const key of pendingRestores) {
          if (index.rowOf(key)?.missingAt && canRestore(index, vault, key)) restored.push(index.rowOf(key)!.path);
        }
        pendingRestores.clear();
        if (restored.length) await applyPlan({ ...emptyPlan, restored }, speaker);
        syncIndexFromStore();
        const merged = index.pendingAliasSyncFor(context.device);
        if (merged.length) await applyPlan({ ...emptyPlan, merged }, speaker);
      }));
  };

  const emptyPlan: ReconcilePlan = { moved: [], deleted: [], missing: [], restored: [], merged: [], snapshotDirty: false, diskTouched: false };
  const applyBatch = async (plan: ReconcilePlan, speaker: Speaker): Promise<number> => {
    const total = plan.moved.length + plan.deleted.length + plan.missing.length + plan.restored.length + plan.merged.length;
    if (total > 0) {
      if (total <= MAX_BATCH) {
        await speaker.call(updateRegister, {
          ...(plan.moved.length ? { moved: plan.moved } : {}),
          ...(plan.deleted.length ? { deleted: plan.deleted } : {}),
          ...(plan.missing.length ? { missing: plan.missing } : {}),
          ...(plan.restored.length ? { restored: plan.restored } : {}),
          ...(plan.merged.length ? { merged: plan.merged } : {}),
        });
      } else {
        for (const part of chunk(plan.missing, MAX_BATCH)) await speaker.call(updateRegister, { missing: part });
        for (const part of chunk(plan.deleted, MAX_BATCH)) await speaker.call(updateRegister, { deleted: part });
        for (const part of chunk(plan.moved, MAX_BATCH)) await speaker.call(updateRegister, { moved: part });
        for (const part of chunk(plan.restored, MAX_BATCH)) await speaker.call(updateRegister, { restored: part });
        for (const part of chunk(plan.merged, MAX_BATCH)) await speaker.call(updateRegister, { merged: part });
      }
    }
    return total;
  };

  const applyPlan = async (plan: ReconcilePlan, speaker: Speaker, afterEdit = false): Promise<void> => {
    const moved = [], deleted = [...plan.deleted], keepPrivate = [];
    for (const pair of plan.moved) {
      const from = privacy(pair.from), to = privacy(pair.to);
      if (from === to && to !== "unknown") moved.push(pair);
      else {
        deleted.push(pair.from);
        if (to === "private") keepPrivate.push(pair.to);
      }
    }
    let total = 0;
    for (const mine of [false, true]) {
      const matches = (path: string) => (privacy(path) === "private") === mine;
      total += await applyBatch({
        ...plan, moved: moved.filter(pair => matches(pair.from)), deleted: deleted.filter(matches),
        missing: plan.missing.filter(matches), restored: plan.restored.filter(path => matches(path) && privacy(path) !== "unknown"),
        merged: plan.merged.filter(pair => !!index.rowOf(pair.alias)?.$.private === mine),
      }, speaker);
    }
    for (const path of keepPrivate) await speaker.call(ensureFile, { path });
    if (plan.snapshotDirty) {
      snapshotDirty = true;
      scheduleSnapshot(afterEdit);
    }
    if (plan.diskTouched && total === 0) {
      notifyWatchers();
    }
  };

  const refreshKeyFromContext = (key: FileKey): void => {
    const root = index.canonical(key);
    const changed: FileRecord[] = [];
    const removed: FileKey[] = [];
    for (const member of root === key ? [key] : [key, root]) {
      const row = context.get(registeredFiles, member);
      if (row === index.rowOf(member)) continue;
      if (row) changed.push(row);
      else removed.push(member);
    }
    if (changed.length || removed.length) {
      ensureBroadcast();
      index.apply(changed, removed);
    }
  };

  const awaitingFile = (key: FileKey): boolean => {
    const root = index.canonical(key);
    const row = index.rowOf(root);
    return !!row && snapshot.awaitingFile(root, row.path, vault);
  };

  const visibleKey = (key: FileKey) => {
    const row = index.rowOf(key);
    return !row || privacy(row.path) === (row.$.private ? "private" : "shared");
  };
  const register: FileRegister = {
    keyOf(path) {
      if (privacy(path) === "unknown") return undefined;
      syncIndexFromStore();
      const key = index.keyOf(path);
      return key && visibleKey(key) && !awaitingFile(key) ? key : undefined;
    },
    about(key) {
      syncIndexFromStore();
      refreshKeyFromContext(key);
      if (!visibleKey(key)) return { is: "unknown", key };
      return index.about(key, context, awaitingFile(key) ? undefined : vault);
    },
    canonical(key) {
      syncIndexFromStore();
      return index.canonical(key);
    },
    keysOf(target) {
      if (!target.startsWith("file:") && privacy(target) === "unknown") return [];
      syncIndexFromStore();
      const keys = index.keysOf(target).filter(visibleKey);
      return !target.startsWith("file:") && keys.length && awaitingFile(keys[0]!) ? [] : keys;
    },
    same(a, b) {
      syncIndexFromStore();
      return index.same(a, b);
    },
    watch(listener) {
      watchers.add(listener);
      return () => { watchers.delete(listener); };
    },
  };

  context.live(registeredFiles, {}, (rows, diff) => {
    const newest = context.newest(registeredFiles)?.act;
    if (!initialLiveSeen) {
      initialLiveSeen = true;
      if ("all" in diff && newest === lastIndexedAct && rows.length === index.size) {
        return;
      }
    }
    const movedList: { readonly key: FileKey; readonly from: string; readonly to: string }[] = [];
    const touchedKeys = new Set<FileKey>();
    const seenBroadcast = ensureBroadcast();
    let changed: readonly FileRecord[], removed: readonly FileKey[];
    if ("all" in diff) {
      index.rebuild(rows);
      changed = rows;
      removed = [...seenBroadcast.keys()].filter(key => !index.rowOf(key));
    } else {
      changed = [...diff.came, ...diff.changed].map(id => context.get(registeredFiles, id)).filter((row): row is FileRecord => !!row);
      removed = diff.went;
      index.apply(changed, removed);
    }
    lastIndexedAct = newest;
    pendingKeys.clear();
    pendingBaseClean = false;
    for (const key of removed) {
      seenBroadcast.delete(key);
      touchedKeys.add(key);
      if (snapshot.delete(key)) snapshotDirty = true;
    }
    for (const row of changed) {
      const prev = seenBroadcast.get(row.file);
      if (prev === row) continue;
      seenBroadcast.set(row.file, row);
      const root = index.canonical(row.file);
      touchedKeys.add(root);
      if (row.file === root && prev && !prev.gone && !row.gone && prev.path !== row.path) {
        movedList.push({ key: root, from: prev.path, to: row.path });
      }
    }
    for (const key of touchedKeys) refreshSnapshotFor(key);
    scheduleSnapshot();
    scheduleRepairs(touchedKeys);
    if (touchedKeys.size > 0 || movedList.length > 0) {
      emitChange({ moved: movedList, keys: [...touchedKeys] });
    }
  });

  context.hear(filesChanged, (change, from) =>
    context.work.run({ keys: [RECONCILE], lane: "now", from }, async speaker => {
      syncIndexFromStore();
      const plan = planLiveFileChange(change, index, snapshot, vault);
      await applyPlan(plan, speaker, !change.moved.length && change.files.every(entry => entry.is === "changed"));
    }));

  context.hear(leaving, (_value, from) =>
    context.work.run({ keys: [RECONCILE, "snapshot"], lane: "now", from }, flushSnapshot));

  const startupPlan = planStartupReconciliation(index, snapshot, vault, context.device);
  const startupActAtPlan = lastIndexedAct;
  const startupHasWrites =
    startupPlan.moved.length > 0
    || startupPlan.deleted.length > 0
    || startupPlan.missing.length > 0
    || startupPlan.restored.length > 0
    || startupPlan.merged.length > 0;
  if (startupPlan.snapshotDirty) snapshotDirty = true;
  if (startupHasWrites) {
    void context.work.once(RECONCILE, "now", async speaker => {
      syncIndexFromStore();
      const plan = context.newest(registeredFiles)?.act === startupActAtPlan
        ? startupPlan
        : planStartupReconciliation(index, snapshot, vault, context.device);
      await applyPlan(plan, speaker);
    });
  } else if (snapshotDirty) {
    scheduleSnapshot();
  }

  context.defer(() => {
    watchers.clear();
  });

  const liveKeyInTx = (tx: Tx, clean: string): FileKey | undefined => {
    const local = txCreated.get(tx)?.get(clean);
    if (local) {
      const row = tx.get(registeredFiles, local);
      if (row && !row.gone && samePath(row.path, clean)) return local;
    }
    const indexed = index.keyOf(clean);
    if (indexed) {
      const row = tx.get(registeredFiles, indexed);
      if (row && !row.gone && samePath(row.path, clean)) return indexed;
    }
    if (context.newest(registeredFiles)?.act !== lastIndexedAct) {
      for (const row of tx.all(registeredFiles, privacy(clean) === "private" ? undefined : "shared")) {
        if (!row.gone && samePath(row.path, clean)) return index.canonical(row.file);
      }
    }
    return undefined;
  };

  const deletedKeyInTx = (tx: Tx, clean: string): FileKey | undefined => {
    const indexed = index.deletedKeyOf(clean);
    if (indexed) {
      const row = tx.get(registeredFiles, indexed);
      if (row && row.gone && samePath(row.path, clean)) return indexed;
    }
    if (context.newest(registeredFiles)?.act !== lastIndexedAct) {
      let best: FileRecord | undefined;
      for (const row of tx.all(registeredFiles, privacy(clean) === "private" ? undefined : "shared")) {
        if (row.gone && samePath(row.path, clean)) {
          if (!best || row.$.last.n > best.$.last.n) best = row;
        }
      }
      if (best) return index.canonical(best.file);
    }
    return undefined;
  };

  const rememberTx = (tx: Tx, path: string, key: FileKey): void => {
    let map = txCreated.get(tx);
    if (!map) txCreated.set(tx, map = new Map());
    map.set(path, key);
  };

  const writeGroupState = (tx: Tx, canonicalKey: FileKey, path: string, gone: boolean, inferred = false): void => {
    const members = index.groupMembers(canonicalKey);
    for (const member of members) {
      const row = tx.get(registeredFiles, member);
      if (!row) continue;
      const patch: { path?: string; gone?: boolean; missingAt?: string | null; sameAs?: FileKey | null } = {};
      if (row.path !== path) patch.path = path;
      if (row.gone !== gone) {
        patch.gone = gone;
        patch.missingAt = inferred ? path : null;
      }
      if (member === canonicalKey) {
        if (row.sameAs !== null) patch.sameAs = null;
      } else if (row.sameAs !== canonicalKey) {
        patch.sameAs = canonicalKey;
      }
      if (Object.keys(patch).length > 0) {
        tx.change(registeredFiles, member, patch);
        noteTxTouch(member);
      }
    }
  };

  return {
    operations: {
      ensureFile(tx, { path }) {
        syncIndexFromStore();
        const clean = assertValidPath(path), mine = requireScope(clean);
        if (isFolderOnDisk(vault, clean)) {
          throw new Refusal("invalid", {
            en: "A folder cannot have a file key.",
            zh: "文件夹不能分配文件编号。",
          });
        }
        if (vault && !findFileInfo(vault, clean)) {
          throw new Refusal("missing", { en: "No file exists at this path.", zh: "该路径下没有文件。" });
        }
        if (index.ambiguous(clean)) {
          throw new Refusal("changed", { en: "Two files claim this path. Resolve the move first.", zh: "两个文件指向同一路径，请先解决移动冲突。" });
        }
        const existing = liveKeyInTx(tx, clean);
        const moving = snapshot.movingFrom(clean);
        if ((existing && awaitingFile(existing)) || (moving && awaitingFile(moving))) {
          throw new Refusal("on-its-way", { en: "The file move has not reached this device yet.", zh: "文件移动尚未同步到本机。" });
        }
        if (existing) {
          const existingRow = tx.get(registeredFiles, existing);
          if (existingRow?.$) requireScope(clean, existingRow.$.private);
          const storedPath = existingRow?.path ?? clean;
          const members = index.groupMembers(existing);
          for (const member of members) {
            if (member === existing) continue;
            const row: FileRecord | undefined = tx.get(registeredFiles, member);
            if (row && (row.sameAs !== existing || row.path !== storedPath || row.gone)) {
              tx.change(registeredFiles, member, { sameAs: existing, path: storedPath, gone: false, missingAt: null });
              noteTxTouch(member);
            }
          }
          rememberTx(tx, storedPath, existing);
          return { file: existing, created: false };
        }
        const replaces = index.left(clean);
        const returning = replaces ? undefined : deletedKeyInTx(tx, clean);
        if (returning) {
          const oldRow = tx.get(registeredFiles, returning);
          if (oldRow?.$) requireScope(clean, oldRow.$.private);
          const storedPath = oldRow?.path ?? clean;
          writeGroupState(tx, returning, storedPath, false);
          rememberTx(tx, storedPath, returning);
          return { file: returning, created: false };
        }
        const createdKey = makeKey(tx, context.device, clean);
        tx.create(registeredFiles, { path: clean, gone: false, sameAs: null, replaces: replaces ?? null }, { key: createdKey, private: mine });
        noteTxTouch(createdKey);
        rememberTx(tx, clean, createdKey);
        return { file: createdKey, created: true };
      },

      getFile(input, eye) {
        syncIndexFromStore();
        const answerForKey = (key: FileKey): FileAnswer => {
          refreshKeyFromContext(key);
          const root = index.canonical(key);
          if (!visibleKey(root)) return { is: "unknown", key, path: null };
          const eyeRow = eye.get(registeredFiles, root);
          if (key !== root) eye.get(registeredFiles, key);
          if (!eyeRow) {
            const rootFate = eye.fate(registeredFiles, root);
            if (rootFate === "deleted") {
              const old = eye.deleted(registeredFiles, root);
              return { is: "deleted", key: root, path: old?.path ?? null, keys: [root] };
            }
            if (rootFate === "on-its-way") {
              return { is: "on-its-way", key: root, path: null, keys: [root] };
            }
            if (key !== root) {
              const keyFate = eye.fate(registeredFiles, key);
              if (keyFate === "deleted") {
                const old = eye.deleted(registeredFiles, key);
                return { is: "deleted", key: root, path: old?.path ?? null, keys: [root] };
              }
              if (keyFate === "on-its-way") {
                return { is: "on-its-way", key: root, path: null, keys: [root] };
              }
            }
            return { is: "unknown", key, path: null };
          }
          const visibleKeys = index.keysOfKey(root).filter(k => k === root || eye.get(registeredFiles, k) !== undefined);
          if (eyeRow.gone) {
            return { is: "deleted", key: root, path: eyeRow.path, keys: visibleKeys };
          }
          const info = index.waiting(root) || awaitingFile(root) || index.ambiguous(eyeRow.path) ? undefined : findFileInfo(vault, eyeRow.path);
          if (info) {
            return {
              is: "here",
              key: root,
              path: eyeRow.path,
              keys: visibleKeys,
              bytes: info.bytes,
              changed: info.changed,
            };
          }
          return { is: "on-its-way", key: root, path: eyeRow.path, keys: visibleKeys };
        };

        if ("file" in input) {
          return answerForKey(input.file);
        }
        const clean = assertValidPath(input.path);
        if (privacy(clean) === "unknown") return { is: "unknown", key: null, path: clean };
        for (const _ of eye.all(registeredFiles)) break;
        const found = index.keyOf(clean);
        if (!found) return { is: "unknown", key: null, path: clean };
        const answer = answerForKey(found);
        return answer.is === "unknown" ? { is: "unknown", key: null, path: clean } : answer;
      },

      updateRegister(tx, input) {
        requireHost(tx);
        syncIndexFromStore();
        let movedCount = 0;
        let deletedCount = 0;
        let restoredCount = 0;
        let mergedCount = 0;

        const resolvedMoves: { readonly key: FileKey; readonly to: string }[] = [];
        const movingFromKeys = new Set<FileKey>();
        const movingToPaths = new Set<string>();
        for (const item of input.moved ?? []) {
          const from = normalizePath(item.from);
          const to = assertValidPath(item.to);
          if (!from || samePath(from, to)) continue;
          const key = liveKeyInTx(tx, from);
          if (!key || movingFromKeys.has(key)) continue;
          requireScope(to, tx.need(registeredFiles, key).$?.private);
          movingFromKeys.add(key);
          movingToPaths.add(to);
          resolvedMoves.push({ key, to });
        }

        const resolvedDeletes: { readonly key: FileKey; readonly path: string }[] = [];
        const deletingKeys = new Set<FileKey>();
        const missing = new Set(input.missing);
        for (const rawPath of [...(input.deleted ?? []), ...missing]) {
          const clean = normalizePath(rawPath);
          if (!clean) continue;
          const key = liveKeyInTx(tx, clean);
          if (!key || movingFromKeys.has(key) || deletingKeys.has(key)) continue;
          const row = tx.get(registeredFiles, key);
          deletingKeys.add(key);
          resolvedDeletes.push({ key, path: row?.path ?? clean });
        }

        for (const { to } of resolvedMoves) {
          const displaced = liveKeyInTx(tx, to);
          if (!displaced || movingFromKeys.has(displaced) || deletingKeys.has(displaced)) continue;
          const row = tx.get(registeredFiles, displaced);
          deletingKeys.add(displaced);
          resolvedDeletes.push({ key: displaced, path: row?.path ?? to });
        }

        for (const { key, path } of resolvedDeletes) {
          writeGroupState(tx, key, path, true, missing.has(path));
          deletedCount++;
        }

        for (const { key, to } of resolvedMoves) {
          writeGroupState(tx, key, to, false);
          rememberTx(tx, to, key);
          movedCount++;
        }

        for (const rawPath of input.restored ?? []) {
          const clean = assertValidPath(rawPath);
          if (movingToPaths.has(clean)) continue;
          if (liveKeyInTx(tx, clean)) continue;
          const key = deletedKeyInTx(tx, clean);
          if (!key || deletingKeys.has(key)) continue;
          const oldRow = tx.get(registeredFiles, key);
          if (oldRow?.$) requireScope(clean, oldRow.$.private);
          const storedPath = oldRow?.path ?? clean;
          writeGroupState(tx, key, storedPath, false);
          rememberTx(tx, storedPath, key);
          restoredCount++;
        }

        for (const { alias, into } of input.merged ?? []) {
          if (alias === into) continue;
          const aliasRow = tx.get(registeredFiles, alias);
          const targetKey = index.canonical(into);
          const targetRow = tx.get(registeredFiles, targetKey);
          if (!aliasRow || !targetRow) continue;
          if (targetRow.sameAs !== null) {
            tx.change(registeredFiles, targetKey, { sameAs: null });
            noteTxTouch(targetKey);
          }
          const patch: { path?: string; gone?: boolean; missingAt?: string | null; sameAs?: FileKey | null } = {};
          if (aliasRow.missingAt !== targetRow.missingAt) patch.missingAt = targetRow.missingAt;
          if (aliasRow.sameAs !== targetKey) patch.sameAs = targetKey;
          if (aliasRow.path !== targetRow.path) patch.path = targetRow.path;
          if (aliasRow.gone !== targetRow.gone) patch.gone = targetRow.gone;
          if (Object.keys(patch).length > 0) {
            tx.change(registeredFiles, alias, patch);
            noteTxTouch(alias);
            mergedCount++;
          }
        }

        return { moved: movedCount, deleted: deletedCount, restored: restoredCount, merged: mergedCount };
      },

      saveSnapshot(tx, { entries }) {
        requireHost(tx);
        if (tx.get(fileSnapshot, SNAPSHOT_SLOT)) {
          tx.change(fileSnapshot, SNAPSHOT_SLOT, { entries });
        } else {
          tx.create(fileSnapshot, { entries }, { key: SNAPSHOT_SLOT });
        }
      },
    },
    gives: {
      "document.register": register,
    },
  };
});
