import type { Name } from "../../kernel/index.ts";
import type {
  HotkeysMap, InstalledPlugin, LegacyEdition, PluginBusyState, RecordMigrationResult, TakeoverPhase, TransferHost,
} from "../../contracts/transfer.ts";
import {
  restoreHotkeys, translateHotkeys, type HotkeyConflict, type HotkeyTranslationResult, type UntranslatableHotkey,
} from "./commands.ts";
import {
  canSafelyRollbackFile, isInterruptedPhase, JOURNAL_SCHEMA, readJournal, recordFileBefore, writeJournal,
  type FileDigestEntry, type TakeoverJournal,
} from "./journal.ts";
import {
  detectLegacyPlugins, isLegacyPluginId, ORBIT_PLUGIN_ID, SHUTDOWN_PHASE_CONSUMERS, SHUTDOWN_PHASE_IDENTITY,
  SHUTDOWN_PHASE_SYNC, sortForHandback, sortForShutdown, type LegacyDetection,
} from "./plugins.ts";
import { evaluateReadiness, type TakeoverReadiness } from "./readiness.ts";
import {
  OBSIDIAN_GIT_SUPPRESSED, snapshotLegacySurface, type LegacySurfaceSnapshot,
} from "./surface.ts";

export interface FaultInjector {
  readonly failAfterStep?: TakeoverPhase;
  readonly failBeforeStep?: TakeoverPhase;
  readonly message?: string;
}

export class TakeoverStepFault extends Error {
  readonly step: TakeoverPhase;
  constructor(step: TakeoverPhase, message?: string) {
    super(message ?? `Simulated crash at takeover step: ${step}`);
    this.name = "TakeoverStepFault";
    this.step = step;
  }
}

export interface InspectReport {
  readonly phase: TakeoverPhase;
  readonly edition: LegacyEdition;
  readonly interrupted: boolean;
  readonly detection: LegacyDetection;
  readonly readiness: TakeoverReadiness;
  readonly busy: readonly PluginBusyState[];
  readonly hotkeysPreview: HotkeyTranslationResult;
  readonly surface: LegacySurfaceSnapshot;
  readonly storeStatus: "pending" | "partial" | "done";
  readonly message: Name;
}

export interface TakeoverOptions {
  readonly allowPartial?: boolean;
  readonly forceWhenBusy?: boolean;
  readonly fault?: FaultInjector;
  readonly runId?: string;
}

export interface TakeoverResult {
  readonly ok: boolean;
  readonly refused?: "busy" | "unsupported" | "not-ready" | "no-legacy";
  readonly phase: TakeoverPhase;
  readonly storeStatus: "pending" | "partial" | "done";
  readonly disabledPlugins: readonly string[];
  readonly translatedHotkeys: number;
  readonly untranslatableHotkeys: number;
  readonly conflicts: readonly HotkeyConflict[];
  readonly untranslatable: readonly UntranslatableHotkey[];
  readonly recordMigration: RecordMigrationResult;
  readonly warnings: readonly string[];
  readonly journal: TakeoverJournal | null;
}

export interface RecoverResult {
  readonly action: "none" | "resumed" | "rolled-back" | "failed";
  readonly phase: TakeoverPhase;
  readonly restoredPlugins: readonly string[];
  readonly warnings: readonly string[];
}

export interface ComebackResult {
  readonly suppressed: readonly string[];
  readonly notified: boolean;
  readonly warnings: readonly string[];
}

export interface HandbackResult {
  readonly ok: boolean;
  readonly restoredPlugins: readonly string[];
  readonly restoredHotkeys: number;
  readonly preservedThirdPartyHotkeys: number;
  readonly carriedBackHotkeyEdits: readonly string[];
  readonly warnings: readonly string[];
}

function hotkeysPathOf(configDir: string): string {
  return `${configDir}/hotkeys.json`;
}

function communityPathOf(configDir: string): string {
  return `${configDir}/community-plugins.json`;
}

function obsidianGitDataPathOf(configDir: string): string {
  return `${configDir}/plugins/obsidian-git/data.json`;
}

function carryoverPathOf(configDir: string): string {
  return `${configDir}/plugins/orbit/takeover-carryover.json`;
}

async function readHotkeysMap(host: TransferHost): Promise<{ readonly map: HotkeysMap; readonly raw: string | null; readonly corrupted: boolean }> {
  const raw = await host.readFile(hotkeysPathOf(host.configDir));
  if (raw === null || raw.trim() === "") return { map: {}, raw, corrupted: false };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { map: {}, raw, corrupted: true };
    }
    return { map: parsed as HotkeysMap, raw, corrupted: false };
  } catch {
    return { map: {}, raw, corrupted: true };
  }
}

async function hasLegacy001Store(host: TransferHost): Promise<boolean> {
  const checks = await Promise.all([
    host.exists("Orbit/store-v1.json"),
    host.exists(".orbit-personal-v1"),
    host.exists(`${host.configDir}/plugins/orbit-service/manifest.json`),
  ]);
  return checks.some(Boolean);
}

function maybeInjectFault(fault: FaultInjector | undefined, when: "before" | "after", step: TakeoverPhase): void {
  if (!fault) return;
  if (when === "before" && fault.failBeforeStep === step) throw new TakeoverStepFault(step, fault.message);
  if (when === "after" && fault.failAfterStep === step) throw new TakeoverStepFault(step, fault.message);
}

async function inspectAllBusy(host: TransferHost, plugins: readonly InstalledPlugin[]): Promise<PluginBusyState[]> {
  const running = plugins.filter(plugin => plugin.loaded || plugin.enabled);
  const ordered = sortForShutdown(running.map(plugin => plugin.id));
  const results: PluginBusyState[] = [];
  for (const id of ordered) {
    results.push(await host.inspectBusy(id));
  }
  return results;
}

export async function inspectTakeover(host: TransferHost): Promise<InspectReport> {
  const [installed, journal, legacy001, hotkeys] = await Promise.all([
    host.listInstalled(),
    readJournal(host),
    hasLegacy001Store(host),
    readHotkeysMap(host),
  ]);
  const detection = detectLegacyPlugins(installed, {
    workspaceKind: host.workspaceKind(),
    hasLegacy001Store: legacy001,
  });
  const readiness = evaluateReadiness(host.schemaFields);
  const busy = await inspectAllBusy(host, detection.installed);
  const surface = await snapshotLegacySurface(host, detection.installed.map(plugin => plugin.id));
  const hotkeysPreview = translateHotkeys(hotkeys.map);
  const phase: TakeoverPhase = journal?.phase ?? "idle";
  const interrupted = isInterruptedPhase(phase);
  const storeStatus = journal?.storeStatus ?? "pending";

  let message: Name;
  if (detection.preflightBlocked) {
    message = {
      zh: "检测到不受支持的 0.0.1 旧仓库或已退役插件，已阻止接管。",
      en: "Detected an unsupported 0.0.1 legacy vault or retired plugin; takeover is blocked.",
    };
  } else if (interrupted) {
    message = {
      zh: `上次旧版插件接管在阶段“${phase}”中断，可安全继续或回滚。`,
      en: `The previous takeover was interrupted at "${phase}" and can be safely resumed or rolled back.`,
    };
  } else if (phase === "taken-over") {
    message = storeStatus === "done"
      ? { zh: "旧版插件已完成接管，原插件文件均完好保留，随时可以切回。", en: "Legacy plugins have been taken over; original files stay intact for handback." }
      : { zh: "旧版插件已停用并承接本机设置与快捷键；旧记录等待其余目标字段就绪后可补齐导入。", en: "Legacy plugins are off and settings/hotkeys are carried over; old records wait for the remaining target fields before marking the store done." };
  } else if (detection.installed.length === 0) {
    message = { zh: "未检测到旧版 Orbit 插件。", en: "No legacy Orbit plugins were found." };
  } else if (!readiness.offered) {
    message = readiness.summary;
  } else {
    message = {
      zh: `检测到 ${detection.enabled.length} 个已启用的旧版插件，可一次性接管。`,
      en: `Found ${detection.enabled.length} enabled legacy plugin(s) ready for one-step takeover.`,
    };
  }

  return {
    phase,
    edition: detection.edition,
    interrupted,
    detection,
    readiness,
    busy,
    hotkeysPreview,
    surface,
    storeStatus,
    message,
  };
}

async function suppressObsidianGitAfterSyncUnload(
  host: TransferHost,
  surface: LegacySurfaceSnapshot,
  files: Record<string, FileDigestEntry>,
): Promise<void> {
  if (!surface.obsidianGit.savedTimers && !surface.obsidianGit.currentTimers) return;
  const gitDataPath = obsidianGitDataPathOf(host.configDir);
  const before = await recordFileBefore(host, gitDataPath);
  if (before.content === null) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(before.content);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  const nextObj = { ...(parsed as Record<string, unknown>), ...OBSIDIAN_GIT_SUPPRESSED };
  const nextText = `${JSON.stringify(nextObj, null, 2)}\n`;
  await host.writeFileAtomic(gitDataPath, nextText);
  const existingBefore = files[gitDataPath];
  files[gitDataPath] = {
    path: gitDataPath,
    existedBefore: existingBefore?.existedBefore ?? before.existedBefore,
    beforeSha256: existingBefore?.beforeSha256 ?? before.beforeSha256,
    afterSha256: await host.sha256(nextText),
  };
}

async function writeCommunityAtomic(
  host: TransferHost,
  list: readonly string[],
  files: Record<string, FileDigestEntry>,
): Promise<void> {
  const path = communityPathOf(host.configDir);
  if (!files[path]) {
    const before = await recordFileBefore(host, path);
    files[path] = { path, existedBefore: before.existedBefore, beforeSha256: before.beforeSha256, afterSha256: null };
  }
  await host.writeCommunityPlugins(list);
  const afterRaw = await host.readFile(path);
  files[path] = {
    ...files[path]!,
    afterSha256: afterRaw === null ? null : await host.sha256(afterRaw),
  };
}

export async function runTakeover(
  host: TransferHost,
  options: TakeoverOptions = {},
): Promise<TakeoverResult> {
  const warnings: string[] = [];
  const existingJournal = await readJournal(host);
  const resuming = existingJournal !== null && isInterruptedPhase(existingJournal.phase);

  const [installed, legacy001] = await Promise.all([
    host.listInstalled(),
    hasLegacy001Store(host),
  ]);
  const detection = detectLegacyPlugins(installed, {
    workspaceKind: host.workspaceKind(),
    hasLegacy001Store: legacy001,
  });
  const readiness = evaluateReadiness(host.schemaFields);

  if (detection.preflightBlocked) {
    return {
      ok: false,
      refused: "unsupported",
      phase: existingJournal?.phase ?? "idle",
      storeStatus: existingJournal?.storeStatus ?? "pending",
      disabledPlugins: [],
      translatedHotkeys: 0,
      untranslatableHotkeys: 0,
      conflicts: [],
      untranslatable: [],
      recordMigration: { status: "skipped", keys: [], added: [], pendingFields: readiness.missingIds, warnings: detection.preflightReasons },
      warnings: detection.preflightReasons,
      journal: existingJournal,
    };
  }

  if (!resuming && detection.installed.length === 0) {
    return {
      ok: false,
      refused: "no-legacy",
      phase: existingJournal?.phase ?? "idle",
      storeStatus: existingJournal?.storeStatus ?? "pending",
      disabledPlugins: [],
      translatedHotkeys: 0,
      untranslatableHotkeys: 0,
      conflicts: [],
      untranslatable: [],
      recordMigration: { status: "skipped", keys: [], added: [], pendingFields: readiness.missingIds, warnings: [] },
      warnings: [],
      journal: existingJournal,
    };
  }

  if (!resuming && !readiness.offered && !options.allowPartial) {
    return {
      ok: false,
      refused: "not-ready",
      phase: existingJournal?.phase ?? "idle",
      storeStatus: existingJournal?.storeStatus ?? "pending",
      disabledPlugins: [],
      translatedHotkeys: 0,
      untranslatableHotkeys: 0,
      conflicts: [],
      untranslatable: [],
      recordMigration: { status: "skipped", keys: [], added: [], pendingFields: readiness.missingIds, warnings: [readiness.summary.en] },
      warnings: [readiness.summary.en],
      journal: existingJournal,
    };
  }

  const busyBefore = await inspectAllBusy(host, detection.installed);
  if (!options.forceWhenBusy && busyBefore.some(item => item.busy)) {
    for (const item of busyBefore) {
      if (item.busy) await host.flushPlugin(item.id);
    }
    const busyAfter = await inspectAllBusy(host, detection.installed);
    const stillBusy = busyAfter.filter(item => item.busy);
    if (stillBusy.length > 0) {
      const reasons = stillBusy.flatMap(item => item.reasons.map(reason => `${item.id}: ${reason}`));
      return {
        ok: false,
        refused: "busy",
        phase: existingJournal?.phase ?? "idle",
        storeStatus: existingJournal?.storeStatus ?? "pending",
        disabledPlugins: [],
        translatedHotkeys: 0,
        untranslatableHotkeys: 0,
        conflicts: [],
        untranslatable: [],
        recordMigration: { status: "skipped", keys: [], added: [], pendingFields: readiness.missingIds, warnings: reasons },
        warnings: reasons,
        journal: existingJournal,
      };
    }
  }

  const now = host.now();
  const communityBefore = (await host.readCommunityPlugins()) ?? installed.filter(p => p.enabled).map(p => p.id);
  const originalCommunityPlugins = resuming
    ? existingJournal.originalCommunityPlugins
    : [...communityBefore];
  const originalLegacyEnabled = resuming
    ? existingJournal.originalLegacyEnabled
    : sortForShutdown(
        [...new Set([
          ...communityBefore.filter(isLegacyPluginId),
          ...detection.enabled.map(p => p.id),
          ...detection.loaded.map(p => p.id),
        ])],
      );

  const files: Record<string, FileDigestEntry> = resuming ? { ...existingJournal.files } : {};
  const disabledLegacy = new Set<string>(resuming ? existingJournal.disabledLegacy : []);

  let journal: TakeoverJournal = resuming
    ? { ...existingJournal, updatedAt: now, missingFields: [...readiness.missingIds] }
    : {
        schema: JOURNAL_SCHEMA,
        runId: options.runId ?? `takeover-${now}`,
        edition: detection.edition,
        phase: "preflight",
        startedAt: now,
        updatedAt: now,
        originalCommunityPlugins,
        originalLegacyEnabled,
        disabledLegacy: [],
        files,
        storeStatus: "pending",
        migratedKeys: [],
        missingFields: [...readiness.missingIds],
        comebackNotifiedWave: 0,
        lastComebackSignature: "",
      };

  const checkpoint = async (phase: TakeoverPhase, patch: Partial<TakeoverJournal> = {}): Promise<void> => {
    maybeInjectFault(options.fault, "before", phase);
    journal = {
      ...journal,
      ...patch,
      phase,
      updatedAt: host.now(),
      disabledLegacy: [...disabledLegacy],
      files: { ...files },
    };
    await writeJournal(host, journal);
  };

  if (!resuming) {
    await checkpoint("preflight");
    maybeInjectFault(options.fault, "after", "preflight");
  }

  let surface = journal.surface;
  if (!surface) {
    const commBefore = await recordFileBefore(host, communityPathOf(host.configDir));
    const hkBefore = await recordFileBefore(host, hotkeysPathOf(host.configDir));
    const gitBefore = await recordFileBefore(host, obsidianGitDataPathOf(host.configDir));
    files[communityPathOf(host.configDir)] = {
      path: communityPathOf(host.configDir),
      existedBefore: commBefore.existedBefore,
      beforeSha256: commBefore.beforeSha256,
      afterSha256: null,
    };
    files[hotkeysPathOf(host.configDir)] = {
      path: hotkeysPathOf(host.configDir),
      existedBefore: hkBefore.existedBefore,
      beforeSha256: hkBefore.beforeSha256,
      afterSha256: null,
    };
    if (gitBefore.existedBefore) {
      files[obsidianGitDataPathOf(host.configDir)] = {
        path: obsidianGitDataPathOf(host.configDir),
        existedBefore: true,
        beforeSha256: gitBefore.beforeSha256,
        afterSha256: null,
      };
    }
    surface = await snapshotLegacySurface(host, detection.installed.map(plugin => plugin.id));
    if (surface.unreadableFiles.length > 0) {
      warnings.push(`Skipped unreadable legacy files without modifying them: ${surface.unreadableFiles.join(", ")}`);
    }
    await checkpoint("snapshot", { surface });
    maybeInjectFault(options.fault, "after", "snapshot");
  }

  await checkpoint("quiesce");
  for (const id of sortForShutdown(originalLegacyEnabled)) {
    const current = (await host.listInstalled()).find(plugin => plugin.id === id);
    if (current?.loaded || current?.enabled) {
      await host.flushPlugin(id);
    }
  }
  maybeInjectFault(options.fault, "after", "quiesce");

  const disableGroup = async (phase: TakeoverPhase, group: readonly string[]): Promise<void> => {
    await checkpoint(phase);
    const ordered = group.filter(id => originalLegacyEnabled.includes(id) || detection.installed.some(p => p.id === id && (p.enabled || p.loaded)));
    for (const id of ordered) {
      const current = (await host.listInstalled()).find(plugin => plugin.id === id);
      if (current && (current.enabled || current.loaded)) {
        await host.disablePluginAndSave(id);
      }
      disabledLegacy.add(id);
    }
    journal = { ...journal, disabledLegacy: [...disabledLegacy], updatedAt: host.now() };
    await writeJournal(host, journal);
    maybeInjectFault(options.fault, "after", phase);
  };

  // Phase A+B: leaf renderers and Identity consumers go first while orbit-sync stays live.
  await disableGroup("disable-consumers", SHUTDOWN_PHASE_CONSUMERS);

  // Phase C: orbit-identity MUST stop before orbit-sync so bootstrapSync() can never re-enable orbit-sync.
  await disableGroup("disable-identity", SHUTDOWN_PHASE_IDENTITY);

  // Phase D: orbit-sync stops last; new Orbit sync activates only after orbit-sync is confirmed unloaded.
  await checkpoint("disable-sync");
  if (host.isNewSyncActive()) {
    await host.setNewSyncActive(false);
  }
  for (const id of SHUTDOWN_PHASE_SYNC) {
    const current = (await host.listInstalled()).find(plugin => plugin.id === id);
    if (current && (current.enabled || current.loaded)) {
      await host.flushPlugin(id);
      await host.disablePluginAndSave(id);
      disabledLegacy.add(id);
    }
  }
  await suppressObsidianGitAfterSyncUnload(host, surface, files);
  const currentCommunity = (await host.readCommunityPlugins()) ?? [];
  const nextCommunity = [
    ...currentCommunity.filter(id => !isLegacyPluginId(id) && id !== ORBIT_PLUGIN_ID),
    ORBIT_PLUGIN_ID,
  ];
  await writeCommunityAtomic(host, nextCommunity, files);
  await host.setNewSyncActive(true);
  journal = { ...journal, disabledLegacy: [...disabledLegacy], files: { ...files }, updatedAt: host.now() };
  await writeJournal(host, journal);
  maybeInjectFault(options.fault, "after", "disable-sync");

  await checkpoint("carry-settings");
  await host.writeFileAtomic(carryoverPathOf(host.configDir), `${JSON.stringify({
    schema: 1,
    edition: journal.edition,
    capturedAt: surface.capturedAt,
    pluginData: surface.pluginData,
    syncDeviceFiles: surface.syncDeviceFiles,
    teamManagedPresent: surface.teamManagedPresent,
    obsidianGit: surface.obsidianGit,
    localStorage: surface.localStorage,
  }, null, 2)}\n`);
  maybeInjectFault(options.fault, "after", "carry-settings");

  await checkpoint("carry-hotkeys");
  let hotkeyResult: HotkeyTranslationResult;
  if (journal.hotkeys) {
    hotkeyResult = translateHotkeys(journal.hotkeys.legacyEntries);
  } else {
    const hkRead = await readHotkeysMap(host);
    if (hkRead.corrupted) {
      warnings.push("hotkeys.json could not be parsed as JSON; left untouched.");
      hotkeyResult = translateHotkeys({});
    } else {
      hotkeyResult = translateHotkeys(hkRead.map);
      const hkPath = hotkeysPathOf(host.configDir);
      const nextText = `${JSON.stringify(hotkeyResult.next, null, 2)}\n`;
      await host.writeFileAtomic(hkPath, nextText);
      const hkBeforeEntry = files[hkPath];
      files[hkPath] = {
        path: hkPath,
        existedBefore: hkBeforeEntry?.existedBefore ?? (hkRead.raw !== null),
        beforeSha256: hkBeforeEntry?.beforeSha256 ?? (hkRead.raw !== null ? await host.sha256(hkRead.raw) : null),
        afterSha256: await host.sha256(nextText),
      };
      journal = { ...journal, hotkeys: hotkeyResult.record, files: { ...files }, updatedAt: host.now() };
      await writeJournal(host, journal);
      await host.reloadHotkeys?.();
    }
  }
  maybeInjectFault(options.fault, "after", "carry-hotkeys");

  await checkpoint("carry-state");
  maybeInjectFault(options.fault, "after", "carry-state");

  await checkpoint("migrate-records");
  let migrationResult: RecordMigrationResult;
  if (host.migrateRecords) {
    const rawMigration = await host.migrateRecords({
      edition: journal.edition,
      configDir: host.configDir,
      missingFields: readiness.missingIds,
      dryRun: false,
    });
    const combinedKeys = [...new Set([...journal.migratedKeys, ...rawMigration.keys])].sort();
    const pendingFields = [...new Set([...readiness.missingIds, ...rawMigration.pendingFields])].sort();
    const effectiveStatus: "done" | "partial" | "skipped" =
      pendingFields.length > 0 && rawMigration.status === "done" ? "partial" : rawMigration.status;
    migrationResult = {
      status: effectiveStatus,
      keys: combinedKeys,
      added: rawMigration.added,
      pendingFields,
      warnings: rawMigration.warnings,
    };
    warnings.push(...rawMigration.warnings);
  } else {
    migrationResult = {
      status: readiness.storeCanComplete ? "skipped" : "partial",
      keys: journal.migratedKeys,
      added: [],
      pendingFields: readiness.missingIds,
      warnings: readiness.storeCanComplete ? [] : [readiness.summary.en],
    };
  }
  const nextStoreStatus: "pending" | "partial" | "done" =
    migrationResult.status === "done" && migrationResult.pendingFields.length === 0 && readiness.storeCanComplete
      ? "done"
      : "partial";
  journal = {
    ...journal,
    storeStatus: nextStoreStatus,
    migratedKeys: migrationResult.keys,
    missingFields: migrationResult.pendingFields,
    updatedAt: host.now(),
  };
  await writeJournal(host, journal);
  maybeInjectFault(options.fault, "after", "migrate-records");

  await checkpoint("commit-complete");
  maybeInjectFault(options.fault, "after", "commit-complete");

  const { lastError: _cleared, ...journalBase } = journal;
  journal = {
    ...journalBase,
    phase: "taken-over",
    updatedAt: host.now(),
  };
  await writeJournal(host, journal);

  return {
    ok: true,
    phase: "taken-over",
    storeStatus: nextStoreStatus,
    disabledPlugins: [...disabledLegacy],
    translatedHotkeys: hotkeyResult.translated.length,
    untranslatableHotkeys: hotkeyResult.untranslatable.length,
    conflicts: hotkeyResult.conflicts,
    untranslatable: hotkeyResult.untranslatable,
    recordMigration: migrationResult,
    warnings,
    journal,
  };
}

export async function recoverTakeover(
  host: TransferHost,
  options: { readonly mode?: "resume" | "rollback"; readonly allowPartial?: boolean } = {},
): Promise<RecoverResult> {
  const journal = await readJournal(host);
  if (!journal || !isInterruptedPhase(journal.phase)) {
    return { action: "none", phase: journal?.phase ?? "idle", restoredPlugins: [], warnings: [] };
  }

  const mode = options.mode ?? "resume";
  if (journal.phase === "handback-in-progress") {
    const back = await runHandback(host);
    return { action: back.ok ? "resumed" : "failed", phase: "handed-back", restoredPlugins: back.restoredPlugins, warnings: back.warnings };
  }
  if (mode === "resume") {
    try {
      const res = await runTakeover(host, { allowPartial: options.allowPartial ?? true, forceWhenBusy: true });
      return {
        action: res.ok ? "resumed" : "failed",
        phase: res.phase,
        restoredPlugins: [],
        warnings: res.warnings,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const rolled = await rollbackInterrupted(host, journal, message);
      return rolled;
    }
  }

  return rollbackInterrupted(host, journal, "Rollback requested");
}

async function rollbackInterrupted(
  host: TransferHost,
  journal: TakeoverJournal,
  reason: string,
): Promise<RecoverResult> {
  const warnings: string[] = [reason];
  if (host.isNewSyncActive()) {
    await host.setNewSyncActive(false);
  }

  const hkPath = hotkeysPathOf(host.configDir);
  const hkEntry = journal.files[hkPath];
  if (journal.hotkeys && hkEntry && hkEntry.afterSha256 !== null) {
    const check = await canSafelyRollbackFile(host, hkEntry);
    const current = await readHotkeysMap(host);
    if (!current.corrupted) {
      if (!check.safe && check.reason) warnings.push(`${check.reason}; merged legacy hotkeys while preserving later edits.`);
      const restored = restoreHotkeys(current.map, journal.hotkeys);
      await host.writeFileAtomic(hkPath, `${JSON.stringify(restored.next, null, 2)}\n`);
      await host.reloadHotkeys?.();
    }
  }

  const gitDataPath = obsidianGitDataPathOf(host.configDir);
  const gitEntry = journal.files[gitDataPath];
  if (gitEntry && gitEntry.afterSha256 !== null && journal.surface?.obsidianGit.savedTimers) {
    const check = await canSafelyRollbackFile(host, gitEntry);
    if (!check.safe && check.reason) warnings.push(check.reason);
  }

  const installed = await host.listInstalled();
  const installedSet = new Set(installed.map(p => p.id));
  const currentCommunity = (await host.readCommunityPlugins()) ?? [];
  const legacyToRestore = sortForHandback(journal.originalLegacyEnabled.filter(id => installedSet.has(id)));
  const preservedOthers = currentCommunity.filter(id => !isLegacyPluginId(id) && id !== ORBIT_PLUGIN_ID);
  const nextCommunity = [...new Set([...legacyToRestore, ...preservedOthers])];
  await host.writeCommunityPlugins(nextCommunity);

  const restoredPlugins: string[] = [];
  for (const id of legacyToRestore) {
    const loaded = await host.enablePluginAndSave(id);
    if (loaded) restoredPlugins.push(id);
    else warnings.push(`Could not re-enable legacy plugin during rollback: ${id}`);
  }

  const rolledJournal: TakeoverJournal = {
    ...journal,
    phase: "rolled-back",
    updatedAt: host.now(),
    lastError: reason,
  };
  await writeJournal(host, rolledJournal);

  host.notify?.({
    zh: "新版 Orbit 启动失败，已自动恢复旧版插件与同步。",
    en: "Orbit failed to finish takeover and automatically restored your legacy plugins and sync.",
  });

  return {
    action: "rolled-back",
    phase: "rolled-back",
    restoredPlugins,
    warnings,
  };
}

export async function suppressComeback(
  host: TransferHost,
  options: { readonly onHandback?: () => Promise<void> } = {},
): Promise<ComebackResult> {
  const journal = await readJournal(host);
  if (!journal || journal.phase !== "taken-over") {
    return { suppressed: [], notified: false, warnings: [] };
  }
  const installed = await host.listInstalled();
  const returned = sortForShutdown(
    installed.filter(plugin => isLegacyPluginId(plugin.id) && (plugin.enabled || plugin.loaded)).map(plugin => plugin.id),
  );
  if (returned.length === 0) {
    return { suppressed: [], notified: false, warnings: [] };
  }

  const warnings: string[] = [];
  for (const id of returned) {
    await host.disablePluginAndSave(id);
  }
  const currentCommunity = (await host.readCommunityPlugins()) ?? [];
  const cleaned = [
    ...currentCommunity.filter(id => !isLegacyPluginId(id) && id !== ORBIT_PLUGIN_ID),
    ORBIT_PLUGIN_ID,
  ];
  await host.writeCommunityPlugins(cleaned);

  const signature = [...returned].sort().join(",");
  const shouldNotify = signature !== journal.lastComebackSignature;
  if (shouldNotify) {
    const nextJournal: TakeoverJournal = {
      ...journal,
      updatedAt: host.now(),
      comebackNotifiedWave: journal.comebackNotifiedWave + 1,
      lastComebackSignature: signature,
    };
    await writeJournal(host, nextJournal);
    host.notify?.(
      {
        zh: `检测到旧版 Orbit 插件（${returned.join("、")}）重新启用，已自动停用以免冲突。如需切回旧版，请点“切回旧版插件”。`,
        en: `Legacy Orbit plugin(s) (${returned.join(", ")}) turned back on and were switched off to avoid conflicts. Use "Hand back to legacy plugins" to switch back.`,
      },
      options.onHandback
        ? [{ id: "handback", label: { zh: "切回旧版插件", en: "Hand back to legacy plugins" }, run: options.onHandback }]
        : undefined,
    );
  }

  return { suppressed: returned, notified: shouldNotify, warnings };
}

export async function runHandback(
  host: TransferHost,
  options: { readonly keepOrbitEnabled?: boolean } = {},
): Promise<HandbackResult> {
  const warnings: string[] = [];
  const journal = await readJournal(host);
  const installed = await host.listInstalled();
  const installedSet = new Set(installed.map(p => p.id));

  const targetLegacy = journal?.originalLegacyEnabled.length
    ? journal.originalLegacyEnabled.filter(id => installedSet.has(id))
    : installed.filter(p => isLegacyPluginId(p.id)).map(p => p.id);

  if (journal) {
    await writeJournal(host, { ...journal, phase: "handback-in-progress", updatedAt: host.now() });
  }

  // Stop Orbit's own sync strictly before re-enabling legacy orbit-sync (zero-overlap invariant).
  if (host.isNewSyncActive()) {
    await host.setNewSyncActive(false);
  }

  let restoredHotkeys = 0;
  let preservedThirdPartyHotkeys = 0;
  let carriedBackHotkeyEdits: readonly string[] = [];

  if (journal?.hotkeys) {
    const currentHotkeys = await readHotkeysMap(host);
    if (currentHotkeys.corrupted) {
      warnings.push("hotkeys.json could not be parsed during handback; left untouched.");
    } else {
      const restored = restoreHotkeys(currentHotkeys.map, journal.hotkeys);
      restoredHotkeys = restored.restoredLegacyCount;
      preservedThirdPartyHotkeys = restored.preservedThirdPartyCount;
      carriedBackHotkeyEdits = restored.carriedBackEdits;
      warnings.push(...restored.warnings);
      await host.writeFileAtomic(hotkeysPathOf(host.configDir), `${JSON.stringify(restored.next, null, 2)}\n`);
      await host.reloadHotkeys?.();
    }
  }

  const currentCommunity = (await host.readCommunityPlugins()) ?? [];
  const otherPlugins = currentCommunity.filter(id => !isLegacyPluginId(id) && id !== ORBIT_PLUGIN_ID);
  const bootOrderedLegacy = sortForHandback(targetLegacy);

  const finishSwitch = async (): Promise<string[]> => {
    // Unload Orbit BEFORE enabling legacy plugins so shared view types (e.g. "orbit-board") are released first.
    if (!options.keepOrbitEnabled) {
      await host.disablePluginAndSave(ORBIT_PLUGIN_ID);
    }

    const restored: string[] = [];
    for (const id of bootOrderedLegacy) {
      const ok = await host.enablePluginAndSave(id);
      if (ok) restored.push(id);
      else warnings.push(`Failed to re-enable legacy plugin: ${id}`);
    }

    const restoredCommunity = [
      ...bootOrderedLegacy,
      ...otherPlugins,
      ...(options.keepOrbitEnabled ? [ORBIT_PLUGIN_ID] : []),
    ];
    await host.writeCommunityPlugins([...new Set(restoredCommunity)]);

    if (journal) {
      await writeJournal(host, {
        ...journal,
        phase: "handed-back",
        updatedAt: host.now(),
        lastComebackSignature: "",
      });
    }
    return restored;
  };

  if (!options.keepOrbitEnabled && host.deferSelfUnload) {
    host.deferSelfUnload(async () => {
      await finishSwitch();
    });
    return {
      ok: true,
      restoredPlugins: bootOrderedLegacy,
      restoredHotkeys,
      preservedThirdPartyHotkeys,
      carriedBackHotkeyEdits,
      warnings,
    };
  }

  const restoredPlugins = await finishSwitch();

  return {
    ok: warnings.every(w => !w.startsWith("Failed to re-enable")),
    restoredPlugins,
    restoredHotkeys,
    preservedThirdPartyHotkeys,
    carriedBackHotkeyEdits,
    warnings,
  };
}
