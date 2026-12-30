import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { watchPoint } from "../../shared/points.ts";
import { creditedBy } from "../../shared/record-credit.ts";
import { oldFiles } from "./old.ts";
import {
  canRegisterPath,
  checkNote,
  documentModule,
  ensureFile,
  fileKey,
  fileSnapshot,
  getFile,
  pagePrivacy,
  registerChanged,
  registeredFiles, oldFileWriter,
  saveSnapshot,
  updateRegister,
  vaultIgnores,
  type FileAnswer,
  type FileKey,
  type FileRegister,
  type RegisterChange,
} from "../../contracts/document.ts";
import { askingAgain, guardModule, livePrivacy, policyChanged, transferGuard, type Guard } from "../../contracts/guard.ts";
import { moves as lifecycleMoves, outcomes as lifecycleOutcomes } from "../../contracts/lifecycle.ts";
import {
  digest,
  files,
  filesChanged,
  implement,
  leaving,
  Refusal,
  rereading,
  type Eye,
  type Files,
  type Look,
  type Of,
  type Speaker,
  type Tx,
} from "../../kernel/index.ts";
import {
  extractDeletionMeta,
  findLifecycleDeletionMeta,
  moreRecent,
  RegisterIndex,
  resolveLifecycleByKey,
  resolveLifecycleByPath,
  type FileRecord,
  type LifecycleMoveRow,
  type LifecycleOutcomeRow,
} from "./index-state.ts";
import { newNotes } from "./create.ts";
import { createScopeController } from "./scope.ts";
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
type PrivateMove = { readonly file: FileKey; readonly to: string | null };
const RECONCILE = "document:reconcile";

function requireHost(tx: Tx): void {
  if (tx.by.agent) throw new Refusal("not-allowed", { en: "Only the vault can report file changes.", zh: "只有仓库可以报告文件修改。" });
}

function makeKey(tx: Tx, device: string, path: string, sharedImport: boolean): FileKey {
  const seed = sharedImport ? `team-import\0${path.normalize("NFC")}` : `${device}\0${tx.by.person}\0${tx.now}\0${path}`;
  for (let attempt = 0; ; attempt++) {
    const code = digest(`${seed}\0${attempt}`).slice(0, 10);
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

export default implement(documentModule, async context => {
  const guarded = context.isOn(guardModule);
  let guard: Guard | undefined;
  let onGuardChange: (() => void) | undefined;
  if (guarded) {
    let initial: { readonly code: Guard | undefined; load(): Promise<Guard> } | undefined;
    context.items(transferGuard, items => {
      const item = items.find(one => one.module === guardModule.id);
      initial ??= item;
      guard = item?.code;
      onGuardChange?.();
    });
    if (!guard && initial) {
      await initial.load().catch(() => undefined);
      if (!context.signal.aborted && !guard && initial.code) guard = initial.code;
    }
    if (context.signal.aborted) throw new Refusal("off", '"document" was switched off', { module: documentModule.id });
  }
  let identity: IdentityReads | undefined;
  context.defer(watchPoint(context, identityReads, code => { identity = code; }).dispose);
  const nameOf = creditedBy(context, () => identity);
  const privacy = (path: string) => guarded && !guard ? "unknown" : pagePrivacy(context.workspace, path, guard);
  const noteScope = createScopeController(context, context.has(vaultIgnores) ? context.use(vaultIgnores) : undefined);
  let lifecycleRunning = false;
  let lifecycleMovesOpen = false;
  let lifecycleOutcomesOpen = false;
  let stopLifecycleMoves: (() => void) | undefined;
  let stopLifecycleOutcomes: (() => void) | undefined;
  const stopModulesWatch = context.modules(parts => {
    const lifecyclePart = parts.find(part => part.of.id === "lifecycle");
    const active = !!lifecyclePart && lifecyclePart.state !== "off";
    lifecycleRunning = lifecyclePart?.state === "running";
    if (active && !stopLifecycleMoves && !context.signal.aborted) {
      context.work.once("document:lifecycle", "idle", () => {
        if (context.signal.aborted || stopLifecycleMoves) return;
        stopLifecycleMoves = context.live(lifecycleMoves, {}, () => { lifecycleMovesOpen = true; });
        stopLifecycleOutcomes = context.live(lifecycleOutcomes, {}, () => { lifecycleOutcomesOpen = true; });
      });
    } else if (!active) {
      stopLifecycleMoves?.();
      stopLifecycleMoves = undefined;
      stopLifecycleOutcomes?.();
      stopLifecycleOutcomes = undefined;
      lifecycleMovesOpen = false;
      lifecycleOutcomesOpen = false;
    }
  });
  context.defer(() => {
    stopModulesWatch();
    stopLifecycleMoves?.();
    stopLifecycleOutcomes?.();
  });

  const readLifecycle = (eye: Look): {
    readonly moves: readonly LifecycleMoveRow[];
    readonly outcomeOf: (ticket: LifecycleMoveRow["ticket"]) => LifecycleOutcomeRow | undefined;
  } | undefined => {
    if (!lifecycleRunning && !(lifecycleMovesOpen && lifecycleOutcomesOpen)) return undefined;
    const allMoves = [...eye.all(lifecycleMoves)];
    if (!allMoves.length) return undefined;
    return {
      moves: allMoves,
      outcomeOf: ticket => eye.get(lifecycleOutcomes, ticket),
    };
  };
  const requireScope = (path: string, mine?: boolean) => {
    const scope = privacy(path);
    if (scope === "unknown" || mine !== undefined && mine !== (scope === "private")) throw new Refusal("private", ensureFile.refuses!.private!);
    return scope === "private";
  };
  const vault: Files | undefined = context.has(files) ? context.use(files) : undefined;
  const snapshot: SnapshotMap = parseSnapshot(context.get(fileSnapshot, SNAPSHOT_SLOT)?.entries);
  const before = new Map<FileKey, FileRecord | undefined>();
  let revision = 0;
  const { index } = context.index(registeredFiles, wrote => {
    const index = new RegisterIndex(
      row => wrote(row.file, "path")?.act === row.$.made.act,
      snapshot.departures, row => snapshot.awaitingFile(row.file, row.path, vault),
      path => privacy(path) === "private",
    );
    const remember = (key: FileKey) => {
      if (!before.has(key)) before.set(key, index.rowOf(key));
    };
    return {
      index,
      rebuild(rows: Iterable<FileRecord>) {
        if (revision) for (const row of index.rows()) remember(row.file);
        index.rebuild(rows);
        if (revision) for (const row of index.rows()) if (!before.has(row.file)) before.set(row.file, undefined);
        revision++;
      },
      apply(rows: readonly FileRecord[], removed: readonly FileKey[]) {
        for (const row of rows) remember(row.file);
        for (const key of removed) remember(key);
        index.apply(rows, removed);
        revision++;
      },
    };
  }, publishChanges);
  let snapshotDirty = false;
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

  const refreshSnapshotFor = (key: FileKey): void => {
    if (!vault) return;
    const root = index.canonical(key);
    const row = index.rowOf(root);
    if (!row || row.gone) {
      if (snapshot.delete(root)) snapshotDirty = true;
      return;
    }
    if (index.keyOf(row.path) !== root || snapshot.awaitingFile(root, row.path, vault)) return;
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

  const privateMoveFor = (file: FileKey): PrivateMove | undefined => {
    const row = index.rowOf(file);
    if (!row || row.$.private || row.gone || index.keyOf(row.path, false) !== file) return;
    const scope = privacy(row.path);
    if (scope === "unknown") return;
    const personal = index.privateFor(file, context);
    if (scope === "private") {
      if (personal || !findFileInfo(vault, row.path)) return;
    } else {
      const twin = personal && index.rowOf(personal);
      if (!twin || privacy(twin.path) !== "shared" || twin.gone) return;
      if (samePath(twin.path, row.path) && twin.sharedKeys.includes(file)) return;
    }
    return { file, to: row.path };
  };

  const pendingTwins = new Set<FileKey>();
  const pendingRestores = new Set<FileKey>();
  const scheduleRepairs = (touched: ReadonlySet<FileKey>): void => {
    for (const key of touched) {
      if (index.rowOf(key)?.missingAt && canRestore(index, vault, key)) pendingRestores.add(key);
      if (privateMoveFor(key)) pendingTwins.add(key);
    }
    if (!pendingRestores.size && !pendingTwins.size && !index.pendingAliasSyncFor(context.device).length) return;
    context.work.once("repair", "soon", () =>
      context.work.run({ keys: [RECONCILE], lane: "now" }, async speaker => {
        const restored: string[] = [];
        for (const key of pendingRestores) {
          if (index.rowOf(key)?.missingAt && canRestore(index, vault, key)) restored.push(index.rowOf(key)!.path);
        }
        pendingRestores.clear();
        const twins = [...pendingTwins].flatMap(key => privateMoveFor(key) ?? []);
        pendingTwins.clear();
        if (twins.length) await applyBatch(emptyPlan, speaker, twins);
        if (restored.length) await applyPlan({ ...emptyPlan, restored }, speaker);
        const merged = index.pendingAliasSyncFor(context.device);
        if (merged.length) await applyPlan({ ...emptyPlan, merged }, speaker);
      }));
  };

  const emptyPlan: ReconcilePlan = { moved: [], deleted: [], missing: [], restored: [], merged: [], snapshotDirty: false, diskTouched: false };
  const applyBatch = async (plan: ReconcilePlan, speaker: Speaker, privateMoves: PrivateMove[]): Promise<number> => {
    const total = privateMoves.length + plan.moved.length + plan.deleted.length + plan.missing.length + plan.restored.length + plan.merged.length;
    if (total > 0) {
      if (total <= MAX_BATCH) {
        await speaker.call(updateRegister, {
          ...(privateMoves.length ? { privateMoves } : {}),
          ...(plan.moved.length ? { moved: plan.moved } : {}),
          ...(plan.deleted.length ? { deleted: plan.deleted } : {}),
          ...(plan.missing.length ? { missing: plan.missing } : {}),
          ...(plan.restored.length ? { restored: plan.restored } : {}),
          ...(plan.merged.length ? { merged: plan.merged } : {}),
        });
      } else {
        for (const part of chunk(privateMoves, MAX_BATCH)) await speaker.call(updateRegister, { privateMoves: part });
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
    const moved = [], deleted = [...plan.deleted], restored = [...plan.restored], privateMoves: PrivateMove[] = [];
    for (const path of [...plan.deleted, ...plan.missing]) {
      if (privacy(path) !== "shared") continue;
      const key = index.keyOf(path, true);
      if (key) privateMoves.push({ file: index.keyOf(path, false) ?? key, to: null });
    }
    for (const pair of plan.moved) {
      const from = privacy(pair.from), to = privacy(pair.to), key = index.keyOf(pair.from);
      if (from === "unknown" || to === "unknown") {
        if (key && snapshot.pending.get(key) !== pair.to) {
          snapshot.pending.set(key, pair.to);
          snapshotDirty = true;
        }
        continue;
      }
      if (key && snapshot.pending.delete(key)) snapshotDirty = true;
      if (!key) continue;
      if (from !== to || from === "shared" && index.keyOf(pair.from, true)) {
        privateMoves.push({ file: key, to: pair.to });
      }
      if (from === to) moved.push(pair);
      else if (to === "private") deleted.push(pair.from);
      else if (index.deletedKeyOf(pair.to, false)) restored.push(pair.to);
    }
    let total = 0;
    for (const scope of ["private", "shared"] as const) {
      const matches = (path: string) => privacy(path) === scope;
      const belongs = (key: FileKey) => {
        const row = index.rowOf(key);
        return !!row && matches(row.path) && row.$.private === (scope === "private");
      };
      total += await applyBatch({
        ...plan, moved: moved.filter(pair => matches(pair.from)), deleted: deleted.filter(matches),
        missing: plan.missing.filter(matches), restored: restored.filter(matches),
        merged: plan.merged.filter(pair => belongs(pair.alias) && belongs(pair.into)),
      }, speaker, scope === "private" ? privateMoves : []);
    }
    if (plan.snapshotDirty || snapshotDirty) {
      snapshotDirty = true;
      scheduleSnapshot(afterEdit);
    }
    if (plan.diskTouched && total === 0) {
      notifyWatchers();
    }
  };

  const awaitingFile = (key: FileKey): boolean => {
    const root = index.canonical(key);
    const row = index.rowOf(root);
    return !!row && snapshot.awaitingFile(root, row.path, vault);
  };

  const originalAt = (path: string): FileKey | undefined => {
    const key = snapshot.movingFrom(path);
    return key && awaitingFile(key) ? key : undefined;
  };

  const startupMoves: RegisterChange["moved"][number][] = [];
  const register: FileRegister = {
    startupMoves(eye) {
      return startupMoves.filter(({ key, from, to }) => register.privacy(from, eye) === "shared" && register.privacy(to, eye) === "shared" && eye.get(registeredFiles, key)?.path === to);
    },
    privacy(path, eye, require) {
      const scope = privacy(path);
      if (scope === "unknown") return scope;
      if (require === "existing" && !findFileInfo(vault, path)) {
        if (!isFolderOnDisk(vault, path)) return "unknown";
        const inside = privacy(path + "/index.md");
        if (inside !== "shared") return eye.readPrivate() ? inside : "unknown";
      }
      const key = originalAt(path) ?? index.keyOf(path, scope === "private");
      if (key) return eye.get(registeredFiles, key) ? scope : "unknown";
      return scope === "private" && !eye.readPrivate() ? "unknown" : scope;
    },
    keyOf(path, eye) {
      if (privacy(path) === "unknown") return undefined;
      const mine = privacy(path) === "private";
      const key = originalAt(path) ?? index.keyOf(path, mine);
      return key && eye.get(registeredFiles, key)?.$.private === mine ? key : undefined;
    },
    about(key, eye) {
      const row = index.rowOf(key);
      if (row && privacy(row.path) === "unknown") return { is: "unknown", key };
      return index.about(key, eye, vault);
    },
    canonical(key, eye) {
      return index.keysOf(key, eye)[0] ?? key;
    },
    keysOf(target, eye) {
      const key = target.startsWith("file:") ? target as FileKey : originalAt(target) ?? index.keyOf(target);
      if (!key) return [];
      const row = index.rowOf(key);
      if (!row || privacy(row.path) === "unknown") return [];
      if (!target.startsWith("file:") && privacy(target) === "private" && !row.$.private) return [];
      return index.keysOf(key, eye);
    },
    same(a, b, eye) {
      return a === b || register.canonical(a, eye) === register.canonical(b, eye);
    },
    watch(listener) {
      watchers.add(listener);
      return () => { watchers.delete(listener); };
    },
  };

  const adoptPrivatePaths = (): void => {
    if (!vault || !index.size) return;
    context.work.once("private-paths", "soon", () =>
      context.work.run({ keys: [RECONCILE], lane: "now" }, async speaker => {
        let visited = 0;
        let batch: PrivateMove[] = [], sharedFolder: string | undefined;
        for (const row of index.rows()) {
          if (++visited % 256 === 0) await context.work.breathe(speaker);
          if (row.$.private || row.gone) continue;
          if (!guarded && !index.hasLinkedPaths && !row.path.includes("\\")) {
            const folder = row.path.slice(0, row.path.lastIndexOf("/") + 1);
            if (sharedFolder === folder) continue;
            if (privacy(row.path) === "shared") { sharedFolder = folder; continue; }
          }
          const move = privateMoveFor(row.file);
          if (!move) continue;
          batch.push(move);
          if (batch.length === MAX_BATCH) {
            await applyBatch(emptyPlan, speaker, batch);
            batch = [];
          }
        }
        if (batch.length) await applyBatch(emptyPlan, speaker, batch);
      }));
  };

  function publishChanges(): void {
    const movedList: { readonly key: FileKey; readonly from: string; readonly to: string }[] = [];
    const touchedKeys = new Set<FileKey>();
    for (const [key, prev] of before) {
      const row = index.rowOf(key);
      if (prev === row) continue;
      if (!row) {
        touchedKeys.add(key);
        if (snapshot.delete(key)) snapshotDirty = true;
        continue;
      }
      const root = index.canonical(row.file);
      touchedKeys.add(root);
      if (row.file === root && prev && !prev.gone && !row.gone && prev.path !== row.path) {
        movedList.push({ key: root, from: prev.path, to: row.path });
      }
    }
    before.clear();
    for (const key of touchedKeys) refreshSnapshotFor(key);
    scheduleSnapshot();
    scheduleRepairs(touchedKeys);
    if (touchedKeys.size > 0 || movedList.length > 0) {
      emitChange({ moved: movedList, keys: [...touchedKeys] });
    }
  }

  const recheck = () => {
    notifyWatchers();
    if (!guard) return;
    adoptPrivatePaths();
    if (!snapshot.pending.size) return;
    context.work.once("pending-moves", "soon", () =>
      context.work.run({ keys: [RECONCILE], lane: "now" }, async speaker => {
        const moved = [...snapshot.pending].flatMap(([key, to]) => {
          const from = index.rowOf(key)?.path;
          return from && !findFileInfo(vault, from) && findFileInfo(vault, to) ? [{ from, to }] : [];
        });
        await applyPlan({ ...emptyPlan, moved }, speaker);
      }));
  };
  if (guarded) {
    onGuardChange = recheck;
    context.hear(policyChanged, recheck);
  }

  context.hear(filesChanged, (change, from) =>
    context.work.run({ keys: [RECONCILE], lane: "now", from }, async speaker => {
      const plan = planLiveFileChange(change, index, snapshot, vault);
      await applyPlan(plan, speaker, !change.moved.length && change.files.every(entry => entry.is === "changed"));
    }));

  context.hear(leaving, (_value, from) =>
    context.work.run({ keys: [RECONCILE, "snapshot"], lane: "now", from }, flushSnapshot));

  const startupPlan = planStartupReconciliation(index, snapshot, vault, context.device);
  const startupRevision = revision;
  const startupHasWrites =
    startupPlan.moved.length > 0
    || startupPlan.deleted.length > 0
    || startupPlan.missing.length > 0
    || startupPlan.restored.length > 0
    || startupPlan.merged.length > 0;
  if (startupPlan.snapshotDirty) snapshotDirty = true;
  const reconcile = async (speaker: Speaker) => { await applyPlan(planStartupReconciliation(index, snapshot, vault, context.device), speaker); };
  if (startupHasWrites) {
    void context.work.once(RECONCILE, "now", async speaker => {
      const plan = revision === startupRevision
        ? startupPlan
        : planStartupReconciliation(index, snapshot, vault, context.device);
      for (const { from, to } of plan.moved) {
        const key = index.keyOf(from);
        if (key) startupMoves.push({ key, from, to });
      }
      await applyPlan(plan, speaker);
    });
  } else if (snapshotDirty) {
    scheduleSnapshot();
  }

  context.hear(rereading, (_value, from) => context.work.run({ keys: [RECONCILE], lane: "now", from }, reconcile));

  if (!guarded || guard) adoptPrivatePaths();

  context.defer(() => {
    watchers.clear();
  });

  const liveKeyInTx = (tx: Tx, clean: string): FileKey | undefined => {
    const local = txCreated.get(tx)?.get(clean);
    if (local) {
      const row = tx.get(registeredFiles, local);
      if (row && !row.gone && samePath(row.path, clean)) return local;
    }
    const mine = privacy(clean) === "private";
    const indexed = index.keyOf(clean, mine);
    if (indexed) {
      const row = tx.get(registeredFiles, indexed);
      if (row && !row.gone && samePath(row.path, clean)) return indexed;
    }
    return undefined;
  };

  const deletedKeyInTx = (tx: Tx, clean: string): FileKey | undefined => {
    const mine = privacy(clean) === "private";
    const indexed = index.deletedKeyOf(clean, mine);
    if (indexed) {
      const row = tx.get(registeredFiles, indexed);
      if (row && row.gone && samePath(row.path, clean)) return indexed;
    }
    return undefined;
  };

  const rememberTx = (tx: Tx, path: string, key: FileKey): void => {
    let map = txCreated.get(tx);
    if (!map) txCreated.set(tx, map = new Map());
    map.set(path, key);
  };

  const writeGroupState = (tx: Tx, canonicalKey: FileKey, path: string, gone: boolean, inferred = false, privateMove = false): void => {
    const members = index.groupMembers(canonicalKey);
    for (const member of members) {
      const row = tx.get(registeredFiles, member);
      if (!row) continue;
      if (privateMove && !row.$.private) throw new Refusal("private", ensureFile.refuses!.private!);
      requireScope(row.path, privateMove ? undefined : row.$?.private);
      requireScope(path, privateMove ? undefined : row.$?.private);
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
      }
    }
  };

  const creation = newNotes(context, noteScope, register, path => privacy(path) === "shared" && !guard?.excluded(path));
  return {
    guard: {
      may: () => ({ yes: true }),
      sees: (_by, of, _id, row) => of === registeredFiles && typeof row?.path === "string" && privacy(row.path) === "shared",
    },
    operations: {
      ...creation.operations,
      importFiles: oldFileWriter.take, importSoloFiles: oldFileWriter.take,
      ensureFile: {
        // Nested with-calls write in one transaction; only a direct ensure-key asks Git before writing.
        direct: () => true,
        async look(input: Of<typeof ensureFile.input>, eye: Eye) {
          const clean = assertValidPath(input.path);
          if (privacy(clean) !== "unknown") return;
          if (canRegisterPath(clean)) await livePrivacy(guard, clean, eye.signal);
          if (privacy(clean) === "unknown") throw new Refusal("private", askingAgain(ensureFile.refuses!.private!));
        },
        do(tx: Tx, { path }: Of<typeof ensureFile.input>) {
          const clean = assertValidPath(path), mine = requireScope(clean);
          if (mine && !tx.readPrivate()) throw new Refusal("private", ensureFile.refuses!.private!);
          if (isFolderOnDisk(vault, clean)) {
            throw new Refusal("invalid", {
              en: "A folder cannot have a file key.",
              zh: "文件夹不能分配文件编号。",
            });
          }
          if (vault && !findFileInfo(vault, clean)) {
            throw new Refusal("missing", { en: "No file exists at this path.", zh: "该路径下没有文件。" });
          }
          const original = originalAt(clean);
          if (original && tx.get(registeredFiles, original)?.$.private === mine) return { file: original, created: false };
          const existing = liveKeyInTx(tx, clean);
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
              }
            }
            rememberTx(tx, storedPath, existing);
            return { file: existing, created: false };
          }
          const departed = index.left(clean);
          const replaces = departed && index.rowOf(departed)?.$.private === mine ? departed : undefined;
          const returning = replaces ? undefined : deletedKeyInTx(tx, clean);
          if (returning) {
            const oldRow = tx.get(registeredFiles, returning);
            if (oldRow?.$) requireScope(clean, oldRow.$.private);
            const storedPath = oldRow?.path ?? clean;
            writeGroupState(tx, returning, storedPath, false);
            rememberTx(tx, storedPath, returning);
            return { file: returning, created: false };
          }
          const createdKey = makeKey(tx, context.device, clean, tx.importing && context.workspace.kind === "team" && !mine);
          const previous = mine ? index.keyOf(clean, false) : undefined;
          tx.create(registeredFiles, {
            path: clean, gone: false, sameAs: null, replaces: replaces ?? null,
            ...(previous && tx.get(registeredFiles, previous) ? { sharedKeys: [previous] } : {}),
          }, { key: createdKey, private: mine });
          rememberTx(tx, clean, createdKey);
          return { file: createdKey, created: true };
        },
      },

      checkNote({ path }, eye) {
        return noteScope.check(path, eye);
      },

      getFile(input, eye) {
        const lifecycle = readLifecycle(eye);
        const answerForKey = (key: FileKey): FileAnswer => {
          const row = index.rowOf(key);
          const scope = row && privacy(row.path);
          if (scope === "unknown") return { is: "unknown", key, path: null };
          const state = index.about(key, eye, vault, scope === "private" && eye.readPrivate() ? "owner" : "shared");
          if (state.is === "unknown") return { ...state, path: null };
          if (state.is === "here") {
            const { file, ...here } = state;
            return {
              ...here,
              bytes: file.bytes,
              changed: file.changed,
              archived: noteScope.isArchived(here.path, eye),
            };
          }
          if (state.is === "deleted") {
            const root = state.key;
            const liveRow = eye.get(registeredFiles, root);
            const deletedRow = liveRow ? undefined : eye.deleted(registeredFiles, root);
            const goneStamp = eye.wrote(registeredFiles, root, "gone") ?? liveRow?.$.last ?? deletedRow?.$.last;
            const meta = lifecycle
              ? findLifecycleDeletionMeta(lifecycle.moves, lifecycle.outcomeOf, state.keys, state.path, goneStamp, nameOf)
              : extractDeletionMeta(goneStamp, nameOf);
            return {
              ...state,
              ...(meta.at !== undefined ? { at: meta.at } : {}),
              ...(meta.by !== undefined ? { by: meta.by } : {}),
            };
          }
          return state;
        };

        const answerFromLifecycle = (
          resolved: ReturnType<typeof resolveLifecycleByPath>,
          fallbackKey: FileKey | null,
          fallbackPath: string | null,
        ): FileAnswer | undefined => {
          if (!resolved) return undefined;
          if (resolved.is === "moved") {
            if (privacy(resolved.to) === "unknown") return undefined;
            const destMine = privacy(resolved.to) === "private";
            if (destMine && !eye.readPrivate()) return undefined;
            const destKey = originalAt(resolved.to)
              ?? index.keyOf(resolved.to, destMine)
              ?? index.deletedKeyOf(resolved.to, destMine);
            if (destKey) {
              const destAnswer = answerForKey(destKey);
              if (destAnswer.is !== "unknown") return destAnswer;
            }
            if (resolved.file) {
              const byFile = answerForKey(resolved.file);
              if (byFile.is !== "unknown") return byFile;
            }
            const info = findFileInfo(vault, resolved.to);
            if (info) {
              return {
                is: "here",
                key: resolved.file ?? fallbackKey,
                path: resolved.to,
                keys: resolved.file ? [resolved.file] : [],
                bytes: info.bytes,
                changed: info.changed,
                archived: noteScope.isArchived(resolved.to, eye),
              };
            }
            return {
              is: "on-its-way",
              key: resolved.file ?? fallbackKey,
              path: resolved.to,
              keys: resolved.file ? [resolved.file] : [],
            };
          }
          if (fallbackPath && findFileInfo(vault, fallbackPath) && !resolved.file) return undefined;
          if (resolved.file) {
            const byFile = answerForKey(resolved.file);
            if (byFile.is === "deleted") {
              return {
                ...byFile,
                ...(byFile.at === undefined && resolved.at !== undefined ? { at: resolved.at } : {}),
                ...(byFile.by === undefined && resolved.by !== undefined ? { by: resolved.by } : {}),
              };
            }
            if (byFile.is !== "unknown") return byFile;
          }
          return {
            is: "deleted",
            key: resolved.file ?? fallbackKey,
            path: resolved.path,
            keys: resolved.file ? [resolved.file] : [],
            ...(resolved.at !== undefined ? { at: resolved.at } : {}),
            ...(resolved.by !== undefined ? { by: resolved.by } : {}),
          };
        };

        if ("file" in input) {
          const answer = answerForKey(input.file);
          if (answer.is !== "unknown" || !lifecycle) return answer;
          return answerFromLifecycle(resolveLifecycleByKey(lifecycle.moves, lifecycle.outcomeOf, [input.file], nameOf), input.file, null) ?? answer;
        }

        const clean = assertValidPath(input.path);
        if (privacy(clean) === "unknown") return { is: "unknown", key: null, path: clean };
        for (const _ of eye.all(registeredFiles)) break;
        const mine = privacy(clean) === "private";
        if (mine && !eye.readPrivate()) return { is: "unknown", key: null, path: clean };
        const found = originalAt(clean) ?? index.keyOf(clean, mine) ?? (mine ? index.keyOf(clean, false) : undefined);
        if (found) {
          const answer = answerForKey(found);
          if (answer.is !== "unknown") return answer;
        }
        const deletedFound = index.deletedKeyOf(clean, mine);
        if (deletedFound) {
          const answer = answerForKey(deletedFound);
          if (answer.is !== "unknown") return answer;
        }
        if (lifecycle) {
          const fromLifecycle = answerFromLifecycle(resolveLifecycleByPath(lifecycle.moves, lifecycle.outcomeOf, clean, nameOf), null, clean);
          if (fromLifecycle) return fromLifecycle;
        }
        return { is: "unknown", key: null, path: clean };
      },

      updateRegister(tx, input) {
        requireHost(tx);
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

        const merges = [...(input.merged ?? [])];
        for (const rawPath of input.restored ?? []) {
          const clean = assertValidPath(rawPath);
          if (movingToPaths.has(clean)) continue;
          const key = deletedKeyInTx(tx, clean);
          if (!key || deletingKeys.has(key)) continue;
          const live = liveKeyInTx(tx, clean);
          if (live) {
            if (canRestore(index, vault, key) && tx.wrote(registeredFiles, key, "missingAt")?.device === tx.get(registeredFiles, live)?.$.made.device) {
              merges.push({ alias: key, into: live });
            }
            continue;
          }
          const oldRow = tx.get(registeredFiles, key);
          if (oldRow?.$) requireScope(clean, oldRow.$.private);
          const storedPath = oldRow?.path ?? clean;
          writeGroupState(tx, key, storedPath, false);
          rememberTx(tx, storedPath, key);
          restoredCount++;
        }

        for (const { alias, into } of merges) {
          if (alias === into) continue;
          const aliasRow = tx.get(registeredFiles, alias);
          const targetKey = index.canonical(into);
          const targetRow = tx.get(registeredFiles, targetKey);
          if (!aliasRow || !targetRow) continue;
          requireScope(aliasRow.path, aliasRow.$.private);
          requireScope(targetRow.path, aliasRow.$.private);
          if (targetRow.sameAs !== null) {
            tx.change(registeredFiles, targetKey, { sameAs: null });
          }
          const patch: { path?: string; gone?: boolean; missingAt?: string | null; sameAs?: FileKey | null } = {};
          if (aliasRow.missingAt !== targetRow.missingAt) patch.missingAt = targetRow.missingAt;
          if (aliasRow.sameAs !== targetKey) patch.sameAs = targetKey;
          if (aliasRow.path !== targetRow.path) patch.path = targetRow.path;
          if (aliasRow.gone !== targetRow.gone) patch.gone = targetRow.gone;
          if (Object.keys(patch).length > 0) {
            tx.change(registeredFiles, alias, patch);
            mergedCount++;
          }
        }

        for (const { file, to } of input.privateMoves ?? []) {
          const source = tx.need(registeredFiles, file);
          const path = to === null ? source.path : assertValidPath(to);
          if (!source.$.private && to === source.path && !privateMoveFor(file)) continue;
          const existing = index.privateFor(file, tx);
          if (existing) writeGroupState(tx, existing, path, to === null, false, true);
          else requireScope(path, true);
          const personal = existing ?? tx.do(ensureFile, { path }).file;
          if (!source.$.private && !tx.get(registeredFiles, personal)?.sharedKeys?.includes(file)) {
            tx.change(registeredFiles, personal, { sharedKeys: { add: [file] } });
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
      "document.old": oldFiles,
      "document.new": async (screen, stay) => (await import("./dialog.ts")).drawNewNote(context)(screen, stay),
      "document.birth": creation.birth,
      "document.notes": creation.receive,
      "document.privacy": {
        classify(target, path) {
          const key = fileKey.check(target);
          if (!path || !key.ok) return "unknown";
          const current = register.about(key.value, context);
          if (current.is !== "here") return "unknown";
          const live = register.privacy(current.path, context);
          return live === "shared" && !samePath(path, current.path) ? "unknown" : live;
        },
      },
      "document.register": register,
      "document.scope": noteScope.service,
    },
  };
});
