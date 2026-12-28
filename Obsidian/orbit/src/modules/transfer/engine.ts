import type { Json, Name } from "../../kernel/index.ts";
import type {
  CarrierStatus, HotkeysMap, InstalledPlugin, LegacyEdition, PluginBusyState, PluginListChannel,
  RecordMigrationResult, RecordMigrator, TakeoverPhase, TransferHost,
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
import { evaluateReadiness, type CarrierReadinessInput, type TakeoverReadiness } from "./readiness.ts";
import { OBSIDIAN_GIT_SUPPRESSED, OBSIDIAN_GIT_TIMER_KEYS, snapshotLegacySurface, type LegacySurfaceSnapshot } from "./surface.ts";

export interface FaultInjector { readonly failAfterStep?: TakeoverPhase; readonly failBeforeStep?: TakeoverPhase; readonly message?: string }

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
  readonly carrier: CarrierStatus;
  readonly listChannels: readonly PluginListChannel[];
  readonly busy: readonly PluginBusyState[];
  readonly hotkeysPreview: HotkeyTranslationResult;
  readonly surface: LegacySurfaceSnapshot;
  readonly storeStatus: "pending" | "partial" | "done";
  readonly message: Name;
}

export interface TakeoverOptions {
  readonly allowPartial?: boolean;
  readonly forceWhenBusy?: boolean;
  readonly stopBeforeRecords?: boolean;
  readonly migrateRecords?: RecordMigrator;
  readonly fault?: FaultInjector;
  readonly runId?: string;
}

export type TakeoverRefusal = "busy" | "unsupported" | "not-ready" | "no-legacy" | "no-carrier" | "needs-confirmation";

export interface TakeoverResult {
  readonly ok: boolean;
  readonly refused?: TakeoverRefusal;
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

export interface ComebackResult { readonly suppressed: readonly string[]; readonly notified: boolean; readonly warnings: readonly string[] }

export interface HandbackResult {
  readonly ok: boolean;
  readonly restoredPlugins: readonly string[];
  readonly restoredHotkeys: number;
  readonly preservedThirdPartyHotkeys: number;
  readonly carriedBackHotkeyEdits: readonly string[];
  readonly warnings: readonly string[];
}

const HANDBACK_VERIFY_WAIT_MS = 3000;
const hostQueues = new WeakMap<TransferHost, Promise<unknown>>();
const pendingHandback = new WeakMap<TransferHost, TransferHost["deferSelfUnload"]>();

function enqueue<T>(host: TransferHost, work: () => Promise<T>): Promise<T> {
  const prev = hostQueues.get(host) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(work);
  hostQueues.set(host, next.then(() => {}, () => {}));
  return next;
}

const hotkeysPathOf = (c: string) => `${c}/hotkeys.json`;
const communityPathOf = (c: string) => `${c}/community-plugins.json`;
const obsidianGitDataPathOf = (c: string) => `${c}/plugins/obsidian-git/data.json`;
const carryoverPathOf = (c: string) => `${c}/plugins/orbit/takeover-carryover.json`;
const isObject = (v: unknown): v is Record<string, Json> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

async function readHotkeysMap(host: TransferHost): Promise<{ readonly map: HotkeysMap; readonly raw: string | null; readonly corrupted: boolean }> {
  const raw = await host.readFile(hotkeysPathOf(host.configDir));
  if (!raw?.trim()) return { map: {}, raw, corrupted: false };
  try {
    const parsed = JSON.parse(raw) as unknown;
    return isObject(parsed) ? { map: parsed as unknown as HotkeysMap, raw, corrupted: false } : { map: {}, raw, corrupted: true };
  } catch {
    return { map: {}, raw, corrupted: true };
  }
}

async function hasLegacy001Store(host: TransferHost): Promise<boolean> {
  return (await Promise.all([
    host.exists("Orbit/store-v1.json"),
    host.exists(".orbit-personal-v1"),
    host.exists(`${host.configDir}/plugins/orbit-service/manifest.json`),
  ])).some(Boolean);
}

function maybeInjectFault(fault: FaultInjector | undefined, when: "before" | "after", step: TakeoverPhase): void {
  if (!fault) return;
  if ((when === "before" && fault.failBeforeStep === step) || (when === "after" && fault.failAfterStep === step)) {
    throw new TakeoverStepFault(step, fault.message);
  }
}

const hasActiveGitTimers = (t: Readonly<Record<string, Json>> | null): boolean => Boolean(
  t && ((typeof t.autoSaveInterval === "number" && t.autoSaveInterval > 0)
    || (typeof t.autoPullInterval === "number" && t.autoPullInterval > 0)
    || (typeof t.autoPushInterval === "number" && t.autoPushInterval > 0)
    || t.autoPullOnBoot === true || t.autoBackupAfterFileChange === true),
);

function evaluateCarrier(
  host: TransferHost,
  installed: readonly InstalledPlugin[],
  surface: LegacySurfaceSnapshot,
  journal: TakeoverJournal | null,
): { readonly status: CarrierStatus; readonly input: CarrierReadinessInput } {
  const status: CarrierStatus = host.carrierState ? host.carrierState() : { available: false, active: host.isNewSyncActive(), kind: "none" };
  const syncPlugin = installed.find(p => p.id === "orbit-sync");
  const gitPlugin = installed.find(p => p.id === "obsidian-git");
  const device = isObject(surface.syncDeviceFiles.device) ? surface.syncDeviceFiles.device : null;
  const letGit = device?.letObsidianGit === true;
  const oldSyncCarried = Boolean(((syncPlugin && (syncPlugin.enabled || syncPlugin.loaded)) || journal?.originalLegacyEnabled.includes("orbit-sync")) && device?.enabled !== false && !letGit);
  const obsidianGitCarried = Boolean(gitPlugin && (gitPlugin.enabled || gitPlugin.loaded) && (letGit || hasActiveGitTimers(surface.obsidianGit.currentTimers) || hasActiveGitTimers(journal?.obsidianGitTimersBefore ?? null)));
  const legacyCarrier: CarrierReadinessInput["legacyCarrier"] = oldSyncCarried && obsidianGitCarried ? "both" : oldSyncCarried ? "orbit-sync" : obsidianGitCarried ? "obsidian-git" : "none";
  const required = legacyCarrier !== "none";
  return { status, input: { required, available: !required || (status.available && status.kind === "git"), legacyCarrier } };
}

async function inspectAllBusy(host: TransferHost, plugins: readonly InstalledPlugin[]): Promise<PluginBusyState[]> {
  const ordered = sortForShutdown(plugins.filter(p => p.loaded || p.enabled).map(p => p.id));
  const out: PluginBusyState[] = [];
  for (const id of ordered) out.push(await host.inspectBusy(id));
  return out;
}

const refuseTakeover = (refused: TakeoverRefusal, journal: TakeoverJournal | null, readiness: TakeoverReadiness, warnings: readonly string[]): TakeoverResult => ({
  ok: false, refused, phase: journal?.phase ?? "idle", storeStatus: journal?.storeStatus ?? "pending",
  disabledPlugins: [], translatedHotkeys: 0, untranslatableHotkeys: 0, conflicts: [], untranslatable: [],
  recordMigration: { status: "skipped", keys: journal?.migratedKeys ?? [], added: [], pendingFields: readiness.missingIds, warnings },
  warnings, journal,
});

export async function inspectTakeover(host: TransferHost): Promise<InspectReport> {
  const [installed, journal, legacy001, hotkeys, listChannels] = await Promise.all([
    host.listInstalled(), readJournal(host), hasLegacy001Store(host), readHotkeysMap(host),
    host.pluginListChannels ? host.pluginListChannels() : Promise.resolve<readonly PluginListChannel[]>([]),
  ]);
  const detection = detectLegacyPlugins(installed, { workspaceKind: host.workspaceKind(), hasLegacy001Store: legacy001 });
  const surface = await snapshotLegacySurface(host, detection.installed.map(p => p.id));
  const carrier = evaluateCarrier(host, installed, surface, journal);
  const readiness = evaluateReadiness(host.schemaFields, carrier.input);
  const busy = await inspectAllBusy(host, detection.installed);
  const hotkeysPreview = translateHotkeys(hotkeys.map);
  const phase: TakeoverPhase = journal?.phase ?? "idle";
  const interrupted = isInterruptedPhase(phase);
  const storeStatus = journal?.storeStatus ?? "pending";

  const message: Name = detection.preflightBlocked
    ? { zh: "检测到不受支持的 0.0.1 旧仓库或已退役插件，已保持旧版运行。", en: "Detected an unsupported 0.0.1 legacy vault or retired plugin; takeover is blocked." }
    : interrupted
      ? { zh: "上次旧版插件接管尚未完成，你可以继续完成，或一键回到旧版插件。", en: "The previous takeover did not finish; you can continue or return to your legacy plugins." }
      : phase === "taken-over"
        ? (storeStatus === "done"
          ? { zh: "现在由新版 Orbit 运行，旧插件文件原样保留，随时可以切回。", en: "Orbit is running now; legacy plugin files remain untouched and you can switch back any time." }
          : { zh: "旧版插件已停用，设置与草稿已复制备份，其余记录字段就绪后可补齐导入。", en: "Legacy plugins are off and settings/drafts were copied; remaining record fields can be imported once ready." })
        : detection.installed.length === 0
          ? { zh: "未检测到旧版 Orbit 插件。", en: "No legacy Orbit plugins were found." }
          : !readiness.offered ? readiness.summary
          : { zh: `检测到 ${detection.enabled.length} 个运行中的旧版插件，可一次性接管。`, en: `Found ${detection.enabled.length} running legacy plugin(s) ready for one-step takeover.` };

  return { phase, edition: detection.edition, interrupted, detection, readiness, carrier: carrier.status, listChannels, busy, hotkeysPreview, surface, storeStatus, message };
}

async function readObsidianGitTimers(host: TransferHost): Promise<{ readonly raw: string; readonly obj: Record<string, Json>; readonly timers: Record<string, Json> } | null> {
  const raw = await host.readFile(obsidianGitDataPathOf(host.configDir));
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isObject(parsed)) return null;
    const timers: Record<string, Json> = {};
    for (const key of OBSIDIAN_GIT_TIMER_KEYS) if (Object.hasOwn(parsed, key)) timers[key] = parsed[key]!;
    return Object.keys(timers).length > 0 ? { raw, obj: parsed, timers } : null;
  } catch { return null; }
}

async function suppressObsidianGitIfOwnedByCarrier(
  host: TransferHost, carrier: CarrierStatus, surface: LegacySurfaceSnapshot, files: Record<string, FileDigestEntry>,
): Promise<Readonly<Record<string, Json>> | null> {
  if (!carrier.available || carrier.kind !== "git") return null;
  const gitDataPath = obsidianGitDataPathOf(host.configDir);
  const current = await readObsidianGitTimers(host);
  if (!current || (!hasActiveGitTimers(current.timers) && !hasActiveGitTimers(surface.obsidianGit.savedTimers))) return null;
  const timersBefore = hasActiveGitTimers(current.timers) ? current.timers : (surface.obsidianGit.savedTimers ?? current.timers);
  const nextText = `${JSON.stringify({ ...current.obj, ...OBSIDIAN_GIT_SUPPRESSED }, null, 2)}\n`;
  await host.writeFileAtomic(gitDataPath, nextText);
  const prev = files[gitDataPath];
  files[gitDataPath] = { path: gitDataPath, existedBefore: prev?.existedBefore ?? true, beforeSha256: prev?.beforeSha256 ?? await host.sha256(current.raw), afterSha256: await host.sha256(nextText) };
  return timersBefore;
}

async function restoreObsidianGitTimers(host: TransferHost, timersBefore: Readonly<Record<string, Json>> | null | undefined, gitEntry: FileDigestEntry | undefined, warnings: string[]): Promise<boolean> {
  if (!timersBefore) return false;
  const gitDataPath = obsidianGitDataPathOf(host.configDir);
  if (gitEntry?.afterSha256) {
    const check = await canSafelyRollbackFile(host, gitEntry);
    if (!check.safe && check.reason) warnings.push(check.reason);
  }
  const raw = await host.readFile(gitDataPath);
  if (raw === null) return false;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isObject(parsed)) return false;
    await host.writeFileAtomic(gitDataPath, `${JSON.stringify({ ...parsed, ...timersBefore }, null, 2)}\n`);
    return true;
  } catch { return false; }
}

async function writeCommunityAtomic(host: TransferHost, list: readonly string[], files: Record<string, FileDigestEntry>): Promise<void> {
  const path = communityPathOf(host.configDir);
  if (!files[path]) {
    const before = await recordFileBefore(host, path);
    files[path] = { path, existedBefore: before.existedBefore, beforeSha256: before.beforeSha256, afterSha256: null };
  }
  await host.writeCommunityPlugins(list);
  const afterRaw = await host.readFile(path);
  files[path] = { ...files[path]!, afterSha256: afterRaw === null ? null : await host.sha256(afterRaw) };
}

function buildRestoredCommunity(
  originalCommunity: readonly string[] | undefined, bootOrderedLegacy: readonly string[], currentCommunity: readonly string[], installedSet: ReadonlySet<string>, keepOrbit: boolean,
): string[] {
  const out: string[] = [], seen = new Set<string>();
  const add = (id: string) => { if (!seen.has(id)) { seen.add(id); out.push(id); } };
  const legacySet = new Set(bootOrderedLegacy), currentSet = new Set(currentCommunity);
  for (const id of originalCommunity ?? []) {
    if (id !== ORBIT_PLUGIN_ID && (isLegacyPluginId(id) ? legacySet.has(id) : currentSet.has(id))) add(id);
  }
  for (const id of bootOrderedLegacy) add(id);
  for (const id of currentCommunity) if (id !== ORBIT_PLUGIN_ID && !isLegacyPluginId(id) && installedSet.has(id)) add(id);
  if (keepOrbit) add(ORBIT_PLUGIN_ID);
  return out;
}

async function runRecordMigrationStep(
  host: TransferHost, journal: TakeoverJournal, readiness: TakeoverReadiness, migrator: RecordMigrator | undefined, warnings: string[],
): Promise<{ readonly result: RecordMigrationResult; readonly storeStatus: "pending" | "partial" | "done" }> {
  let result: RecordMigrationResult;
  if (migrator) {
    const raw = await migrator({ edition: journal.edition, configDir: host.configDir, missingFields: readiness.missingIds, dryRun: false });
    const keys = [...new Set([...journal.migratedKeys, ...raw.keys])].sort();
    const pendingFields = [...new Set([...readiness.missingIds, ...raw.pendingFields])].sort();
    result = { status: pendingFields.length > 0 && raw.status === "done" ? "partial" : raw.status, keys, added: raw.added, pendingFields, warnings: raw.warnings };
    warnings.push(...raw.warnings);
  } else {
    result = { status: readiness.storeCanComplete ? "skipped" : "partial", keys: journal.migratedKeys, added: [], pendingFields: readiness.missingIds, warnings: readiness.storeCanComplete ? [] : [readiness.summary.en] };
  }
  const storeStatus = result.status === "done" && result.pendingFields.length === 0 && readiness.storeCanComplete ? "done" : "partial";
  return { result, storeStatus };
}

async function executeTakeover(host: TransferHost, options: TakeoverOptions): Promise<TakeoverResult> {
  const warnings: string[] = [];
  const existingJournal = await readJournal(host);
  const [installed, legacy001] = await Promise.all([host.listInstalled(), hasLegacy001Store(host)]);
  const detection = detectLegacyPlugins(installed, { workspaceKind: host.workspaceKind(), hasLegacy001Store: legacy001 });
  const previewSurface = existingJournal?.surface ?? await snapshotLegacySurface(host, detection.installed.map(p => p.id));
  const carrier = evaluateCarrier(host, installed, previewSurface, existingJournal);
  const readiness = evaluateReadiness(host.schemaFields, carrier.input);
  const migrator = options.migrateRecords ?? host.migrateRecords;

  if (existingJournal?.phase === "taken-over") {
    if (!readiness.carrierOk) return refuseTakeover("no-carrier", existingJournal, readiness, [readiness.summary.en]);
    if (options.stopBeforeRecords) return refuseTakeover("needs-confirmation", existingJournal, readiness, ["Confirm record import from the takeover dialog."]);
    const { result, storeStatus } = await runRecordMigrationStep(host, existingJournal, readiness, migrator, warnings);
    const updated: TakeoverJournal = { ...existingJournal, storeStatus, migratedKeys: result.keys, missingFields: result.pendingFields, updatedAt: host.now() };
    await writeJournal(host, updated);
    return { ok: true, phase: "taken-over", storeStatus, disabledPlugins: [], translatedHotkeys: 0, untranslatableHotkeys: 0, conflicts: [], untranslatable: [], recordMigration: result, warnings, journal: updated };
  }

  const resuming = existingJournal !== null && isInterruptedPhase(existingJournal.phase);
  if (detection.preflightBlocked) return refuseTakeover("unsupported", existingJournal, readiness, detection.preflightReasons);
  if (!resuming && detection.installed.length === 0) return refuseTakeover("no-legacy", existingJournal, readiness, []);
  if (!readiness.carrierOk) return refuseTakeover("no-carrier", existingJournal, readiness, [readiness.summary.en]);
  if (!resuming && !readiness.storeCanComplete && !options.allowPartial) return refuseTakeover("not-ready", existingJournal, readiness, [readiness.summary.en]);

  const busyBefore = await inspectAllBusy(host, detection.installed);
  if (!options.forceWhenBusy && busyBefore.some(item => item.busy)) {
    let flushedSync = false;
    for (const item of busyBefore) {
      if (!item.busy || (item.id === "orbit-sync" && item.activeHolds?.length && !item.syncRunning)) continue;
      await host.flushPlugin(item.id);
      if (item.id === "orbit-sync") flushedSync = true;
    }
    const stillBusy = (await inspectAllBusy(host, detection.installed)).filter(item => item.busy);
    if (stillBusy.length > 0) {
      if (flushedSync) await host.resumePlugin?.("orbit-sync");
      return refuseTakeover("busy", existingJournal, readiness, stillBusy.flatMap(item => item.reasons.map(r => `${item.id}: ${r}`)));
    }
  }

  const now = host.now();
  const communityBefore = (await host.readCommunityPlugins()) ?? installed.filter(p => p.enabled).map(p => p.id);
  const originalCommunityPlugins = resuming ? existingJournal.originalCommunityPlugins : [...communityBefore];
  const originalLegacyEnabled = resuming
    ? existingJournal.originalLegacyEnabled
    : sortForShutdown([...new Set([...communityBefore.filter(isLegacyPluginId), ...detection.enabled.map(p => p.id), ...detection.loaded.map(p => p.id)])]);

  const files: Record<string, FileDigestEntry> = resuming ? { ...existingJournal.files } : {};
  const disabledLegacy = new Set<string>(resuming ? existingJournal.disabledLegacy : []);
  let journal: TakeoverJournal = resuming
    ? { ...existingJournal, updatedAt: now, missingFields: [...readiness.missingIds] }
    : {
        schema: JOURNAL_SCHEMA, runId: options.runId ?? `takeover-${now}`, edition: detection.edition, phase: "preflight",
        startedAt: now, updatedAt: now, originalCommunityPlugins, originalLegacyEnabled, disabledLegacy: [], files,
        storeStatus: "pending", migratedKeys: [], missingFields: [...readiness.missingIds], comebackNotifiedWave: 0, lastComebackSignature: "",
      };

  const checkpoint = async (phase: TakeoverPhase, patch: Partial<TakeoverJournal> = {}): Promise<void> => {
    maybeInjectFault(options.fault, "before", phase);
    journal = { ...journal, ...patch, phase, updatedAt: host.now(), disabledLegacy: [...disabledLegacy], files: { ...files } };
    await writeJournal(host, journal);
  };

  if (!resuming) { await checkpoint("preflight"); maybeInjectFault(options.fault, "after", "preflight"); }

  let surface = journal.surface;
  if (!surface) {
    for (const p of [communityPathOf(host.configDir), hotkeysPathOf(host.configDir)]) {
      const b = await recordFileBefore(host, p);
      files[p] = { path: p, existedBefore: b.existedBefore, beforeSha256: b.beforeSha256, afterSha256: null };
    }
    const gitB = await recordFileBefore(host, obsidianGitDataPathOf(host.configDir));
    if (gitB.existedBefore) files[obsidianGitDataPathOf(host.configDir)] = { path: obsidianGitDataPathOf(host.configDir), existedBefore: true, beforeSha256: gitB.beforeSha256, afterSha256: null };
    surface = previewSurface;
    if (surface.unreadableFiles.length > 0) warnings.push(`Skipped unreadable legacy files without modifying them: ${surface.unreadableFiles.join(", ")}`);
    await checkpoint("snapshot", { surface });
    maybeInjectFault(options.fault, "after", "snapshot");
  }

  await checkpoint("quiesce");
  for (const id of sortForShutdown(originalLegacyEnabled)) {
    const cur = (await host.listInstalled()).find(p => p.id === id);
    if (cur?.loaded || cur?.enabled) await host.flushPlugin(id);
  }
  maybeInjectFault(options.fault, "after", "quiesce");

  const disableGroup = async (phase: TakeoverPhase, group: readonly string[]): Promise<void> => {
    await checkpoint(phase);
    for (const id of group.filter(id => originalLegacyEnabled.includes(id) || detection.installed.some(p => p.id === id && (p.enabled || p.loaded)))) {
      const cur = (await host.listInstalled()).find(p => p.id === id);
      if (cur && (cur.enabled || cur.loaded)) await host.disablePluginAndSave(id);
      disabledLegacy.add(id);
    }
    journal = { ...journal, disabledLegacy: [...disabledLegacy], updatedAt: host.now() };
    await writeJournal(host, journal);
    maybeInjectFault(options.fault, "after", phase);
  };

  await disableGroup("disable-consumers", SHUTDOWN_PHASE_CONSUMERS);
  await disableGroup("disable-identity", SHUTDOWN_PHASE_IDENTITY);

  await checkpoint("disable-sync");
  if (host.isNewSyncActive()) await host.setNewSyncActive(false);
  for (const id of SHUTDOWN_PHASE_SYNC) {
    const cur = (await host.listInstalled()).find(p => p.id === id);
    if (cur && (cur.enabled || cur.loaded)) { await host.flushPlugin(id); await host.disablePluginAndSave(id); disabledLegacy.add(id); }
  }
  const obsidianGitTimersBefore = journal.obsidianGitTimersBefore !== undefined
    ? journal.obsidianGitTimersBefore : await suppressObsidianGitIfOwnedByCarrier(host, carrier.status, surface, files);
  const currentCommunity = (await host.readCommunityPlugins()) ?? [];
  await writeCommunityAtomic(host, [...currentCommunity.filter(id => !isLegacyPluginId(id) && id !== ORBIT_PLUGIN_ID), ORBIT_PLUGIN_ID], files);
  if (carrier.status.available) await host.setNewSyncActive(true);
  journal = { ...journal, disabledLegacy: [...disabledLegacy], obsidianGitTimersBefore, files: { ...files }, updatedAt: host.now() };
  await writeJournal(host, journal);
  maybeInjectFault(options.fault, "after", "disable-sync");

  await checkpoint("carry-settings");
  await host.writeFileAtomic(carryoverPathOf(host.configDir), `${JSON.stringify({
    schema: 1, edition: journal.edition, capturedAt: surface.capturedAt, pluginData: surface.pluginData,
    syncDeviceFiles: surface.syncDeviceFiles, teamManagedPresent: surface.teamManagedPresent,
    obsidianGit: surface.obsidianGit, localStorage: surface.localStorage,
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
      hotkeyResult = translateHotkeys(hkRead.map, { includeLegacyKeys: true });
      const hkPath = hotkeysPathOf(host.configDir);
      if (Object.keys(hotkeyResult.record.writtenNewEntries).length > 0) {
        const nextText = `${JSON.stringify(hotkeyResult.next, null, 2)}\n`;
        await host.writeFileAtomic(hkPath, nextText);
        const prev = files[hkPath];
        files[hkPath] = { path: hkPath, existedBefore: prev?.existedBefore ?? (hkRead.raw !== null), beforeSha256: prev?.beforeSha256 ?? (hkRead.raw !== null ? await host.sha256(hkRead.raw) : null), afterSha256: await host.sha256(nextText) };
        await host.reloadHotkeys?.();
      }
      journal = { ...journal, hotkeys: hotkeyResult.record, files: { ...files }, updatedAt: host.now() };
      await writeJournal(host, journal);
    }
  }
  maybeInjectFault(options.fault, "after", "carry-hotkeys");

  await checkpoint("carry-state");
  maybeInjectFault(options.fault, "after", "carry-state");

  if (options.stopBeforeRecords) {
    host.notify?.({ zh: "旧版插件接管尚未导入旧记录，请打开“旧版插件接管”点击“继续完成接管”。", en: "Takeover paused before importing legacy records; open Legacy plugin takeover and press Resume." });
    return refuseTakeover("needs-confirmation", journal, readiness, ["Awaiting confirmation to import legacy records."]);
  }

  await checkpoint("migrate-records");
  const { result: migrationResult, storeStatus: nextStoreStatus } = await runRecordMigrationStep(host, journal, readiness, migrator, warnings);
  journal = { ...journal, storeStatus: nextStoreStatus, migratedKeys: migrationResult.keys, missingFields: migrationResult.pendingFields, updatedAt: host.now() };
  await writeJournal(host, journal);
  maybeInjectFault(options.fault, "after", "migrate-records");

  await checkpoint("commit-complete");
  maybeInjectFault(options.fault, "after", "commit-complete");

  const { lastError: _cleared, ...journalBase } = journal;
  journal = { ...journalBase, phase: "taken-over", updatedAt: host.now() };
  await writeJournal(host, journal);

  return {
    ok: true, phase: "taken-over", storeStatus: nextStoreStatus, disabledPlugins: [...disabledLegacy],
    translatedHotkeys: hotkeyResult.translated.length, untranslatableHotkeys: hotkeyResult.untranslatable.length,
    conflicts: hotkeyResult.conflicts, untranslatable: hotkeyResult.untranslatable, recordMigration: migrationResult, warnings, journal,
  };
}

export const runTakeover = (host: TransferHost, options: TakeoverOptions = {}): Promise<TakeoverResult> => enqueue(host, () => executeTakeover(host, options));

async function restoreHotkeysOnce(host: TransferHost, journal: TakeoverJournal | null, warnings: string[]) {
  if (!journal?.hotkeys || journal.hotkeysRestored) return { restoredHotkeys: 0, preservedThirdPartyHotkeys: 0, carriedBackHotkeyEdits: [] as readonly string[], didRestore: false };
  const hkPath = hotkeysPathOf(host.configDir);
  const hkEntry = journal.files[hkPath];
  if (hkEntry?.afterSha256) {
    const check = await canSafelyRollbackFile(host, hkEntry);
    if (!check.safe && check.reason) warnings.push(`${check.reason}; merged legacy hotkeys while preserving later edits.`);
  }
  const currentHotkeys = await readHotkeysMap(host);
  if (currentHotkeys.corrupted) {
    warnings.push("hotkeys.json could not be parsed during handback; left untouched.");
    return { restoredHotkeys: 0, preservedThirdPartyHotkeys: 0, carriedBackHotkeyEdits: [] as readonly string[], didRestore: false };
  }
  const restored = restoreHotkeys(currentHotkeys.map, journal.hotkeys);
  warnings.push(...restored.warnings);
  if (Object.keys(journal.hotkeys.writtenNewEntries).length > 0 || restored.carriedBackEdits.length > 0) {
    await host.writeFileAtomic(hkPath, `${JSON.stringify(restored.next, null, 2)}\n`);
    await host.reloadHotkeys?.();
  }
  return { restoredHotkeys: restored.restoredLegacyCount, preservedThirdPartyHotkeys: restored.preservedThirdPartyCount, carriedBackHotkeyEdits: restored.carriedBackEdits, didRestore: true };
}

async function rollbackInterrupted(host: TransferHost, journal: TakeoverJournal, reason: string, requested: boolean): Promise<RecoverResult> {
  const warnings: string[] = requested ? [] : [reason];
  if (host.isNewSyncActive()) await host.setNewSyncActive(false);
  const hk = await restoreHotkeysOnce(host, journal, warnings);
  const gitRestored = !journal.obsidianGitRestored && await restoreObsidianGitTimers(host, journal.obsidianGitTimersBefore, journal.files[obsidianGitDataPathOf(host.configDir)], warnings);
  const installed = await host.listInstalled(), installedSet = new Set(installed.map(p => p.id));
  const legacyToRestore = sortForHandback(journal.originalLegacyEnabled.filter(id => installedSet.has(id)));
  const nextCommunity = buildRestoredCommunity(journal.originalCommunityPlugins, legacyToRestore, (await host.readCommunityPlugins()) ?? [], installedSet, false);
  await host.writeCommunityPlugins(nextCommunity);
  const restoredPlugins: string[] = [];
  for (const id of legacyToRestore) {
    if (await host.enablePluginAndSave(id)) { restoredPlugins.push(id); if (id === "orbit-sync") await host.resumePlugin?.(id); }
    else warnings.push(`Could not re-enable legacy plugin during rollback: ${id}`);
  }
  await host.writeCommunityPlugins(nextCommunity);
  await writeJournal(host, {
    ...journal, phase: "rolled-back", hotkeysRestored: journal.hotkeysRestored || hk.didRestore,
    obsidianGitRestored: journal.obsidianGitRestored || gitRestored, updatedAt: host.now(), ...(requested ? {} : { lastError: reason }),
  });
  host.notify?.(requested
    ? { zh: "已按你的要求切回旧版插件与同步。", en: "Returned to your legacy plugins and sync as requested." }
    : { zh: "新版 Orbit 未能完成接管，已自动恢复旧版插件与同步。", en: "Orbit could not finish takeover and automatically restored your legacy plugins and sync." });
  return { action: "rolled-back", phase: "rolled-back", restoredPlugins, warnings };
}

async function executeHandback(host: TransferHost, options: { readonly keepOrbitEnabled?: boolean; readonly resumingHandback?: boolean } = {}): Promise<HandbackResult> {
  const empty = (warning: string): HandbackResult => ({ ok: false, restoredPlugins: [], restoredHotkeys: 0, preservedThirdPartyHotkeys: 0, carriedBackHotkeyEdits: [], warnings: [warning] });
  const warnings: string[] = [];
  let journal = await readJournal(host);
  if (journal?.phase === "handed-back") return empty("Already handed back to legacy plugins.");
  if (pendingHandback.get(host) && pendingHandback.get(host) === host.deferSelfUnload) return empty("Handback is already in progress.");
  if (!options.resumingHandback && journal?.phase === "handback-in-progress") return empty("Handback is already in progress.");

  const installed = await host.listInstalled(), installedSet = new Set(installed.map(p => p.id));
  const targetLegacy = journal?.originalLegacyEnabled.length ? journal.originalLegacyEnabled.filter(id => installedSet.has(id)) : installed.filter(p => isLegacyPluginId(p.id)).map(p => p.id);
  if (journal) { journal = { ...journal, phase: "handback-in-progress", updatedAt: host.now() }; await writeJournal(host, journal); }
  if (host.isNewSyncActive()) await host.setNewSyncActive(false);

  const hk = await restoreHotkeysOnce(host, journal, warnings);
  const gitRestored = journal && !journal.obsidianGitRestored
    ? await restoreObsidianGitTimers(host, journal.obsidianGitTimersBefore, journal.files[obsidianGitDataPathOf(host.configDir)], warnings) : false;
  if (journal && (hk.didRestore || gitRestored)) {
    journal = { ...journal, hotkeysRestored: journal.hotkeysRestored || hk.didRestore, obsidianGitRestored: journal.obsidianGitRestored || gitRestored, updatedAt: host.now() };
    await writeJournal(host, journal);
  }

  const bootOrderedLegacy = sortForHandback(targetLegacy);
  const restoredCommunity = buildRestoredCommunity(journal?.originalCommunityPlugins, bootOrderedLegacy, (await host.readCommunityPlugins()) ?? [], installedSet, Boolean(options.keepOrbitEnabled));

  const finishSwitch = async () => {
    await host.writeCommunityPlugins(restoredCommunity);
    if (!options.keepOrbitEnabled) await host.disablePluginAndSave(ORBIT_PLUGIN_ID);
    await host.writeCommunityPlugins(restoredCommunity);
    const restored: string[] = [];
    for (const id of bootOrderedLegacy) {
      if (await host.enablePluginAndSave(id)) { restored.push(id); if (id === "orbit-sync") await host.resumePlugin?.(id); }
      else warnings.push(`Failed to re-enable legacy plugin: ${id}`);
    }
    await host.writeCommunityPlugins(restoredCommunity);
    await host.wait?.(HANDBACK_VERIFY_WAIT_MS);
    const [afterInstalled, afterCommunity] = await Promise.all([host.listInstalled(), host.readCommunityPlugins()]);
    const loadedSet = new Set(afterInstalled.filter(p => p.loaded).map(p => p.id));
    const missing = [...new Set([...bootOrderedLegacy.filter(id => !loadedSet.has(id)), ...(afterCommunity ? bootOrderedLegacy.filter(id => !afterCommunity.includes(id)) : [])])];
    const verified = missing.length === 0;
    const latestJournal = await readJournal(host) ?? journal;
    if (!verified) {
      const err = `Legacy plugins did not stay loaded after handback: ${missing.join(", ")}`;
      warnings.push(err);
      if (latestJournal) await writeJournal(host, { ...latestJournal, phase: "handback-in-progress", lastError: err, updatedAt: host.now() });
      host.notify?.({
        zh: `切回旧版插件后，以下插件未能保持运行：${missing.join("、")}。请打开 Obsidian 设置 → 第三方插件手动重新开启，或重启 Obsidian。`,
        en: `After switching back, these legacy plugins did not stay loaded: ${missing.join(", ")}. Re-enable them in Settings → Community plugins or restart Obsidian.`,
      });
    } else if (latestJournal) {
      const { lastError: _cleared, ...base } = latestJournal;
      await writeJournal(host, { ...base, phase: "handed-back", updatedAt: host.now(), lastComebackSignature: "" });
    }
    return { restored, verified };
  };

  if (!options.keepOrbitEnabled && host.deferSelfUnload) {
    const defer = host.deferSelfUnload;
    pendingHandback.set(host, defer);
    defer(async () => {
      try { await enqueue(host, finishSwitch); }
      finally { if (pendingHandback.get(host) === defer) pendingHandback.delete(host); }
    });
    return { ok: true, restoredPlugins: bootOrderedLegacy, restoredHotkeys: hk.restoredHotkeys, preservedThirdPartyHotkeys: hk.preservedThirdPartyHotkeys, carriedBackHotkeyEdits: hk.carriedBackHotkeyEdits, warnings };
  }

  const { restored, verified } = await finishSwitch();
  return { ok: verified && warnings.every(w => !w.startsWith("Failed to re-enable")), restoredPlugins: restored, restoredHotkeys: hk.restoredHotkeys, preservedThirdPartyHotkeys: hk.preservedThirdPartyHotkeys, carriedBackHotkeyEdits: hk.carriedBackHotkeyEdits, warnings };
}

export const runHandback = (host: TransferHost, options: { readonly keepOrbitEnabled?: boolean } = {}): Promise<HandbackResult> => enqueue(host, () => executeHandback(host, options));

export function recoverTakeover(
  host: TransferHost,
  options: { readonly mode?: "resume" | "rollback"; readonly allowPartial?: boolean; readonly stopBeforeRecords?: boolean; readonly migrateRecords?: RecordMigrator } = {},
): Promise<RecoverResult> {
  return enqueue(host, async () => {
    const journal = await readJournal(host);
    if (!journal || !isInterruptedPhase(journal.phase)) return { action: "none", phase: journal?.phase ?? "idle", restoredPlugins: [], warnings: [] };
    if (journal.phase === "handback-in-progress") {
      const back = await executeHandback(host, { resumingHandback: true });
      const latest = await readJournal(host);
      return { action: back.ok ? "resumed" : "failed", phase: latest?.phase ?? (back.ok ? "handed-back" : "handback-in-progress"), restoredPlugins: back.restoredPlugins, warnings: back.warnings };
    }
    if ((options.mode ?? "resume") === "resume") {
      try {
        const res = await executeTakeover(host, {
          allowPartial: options.allowPartial ?? true,
          ...(options.stopBeforeRecords !== undefined ? { stopBeforeRecords: options.stopBeforeRecords } : {}),
          ...(options.migrateRecords !== undefined ? { migrateRecords: options.migrateRecords } : {}),
        });
        if (!res.ok && (res.refused === "busy" || res.refused === "no-carrier" || res.refused === "needs-confirmation")) {
          if (res.refused === "busy") {
            host.notify?.({ zh: `继续接管正在等待忙碌中的旧版插件完成：${res.warnings.join("；")}。`, en: `Resuming takeover is waiting for busy legacy plugins: ${res.warnings.join("; ")}.` });
          }
          return { action: "none", phase: res.phase, restoredPlugins: [], warnings: res.warnings };
        }
        return { action: res.ok ? "resumed" : "failed", phase: res.phase, restoredPlugins: [], warnings: res.warnings };
      } catch (error) {
        return rollbackInterrupted(host, journal, error instanceof Error ? error.message : String(error), false);
      }
    }
    return rollbackInterrupted(host, journal, "Rollback requested", true);
  });
}

export async function suppressComeback(host: TransferHost, options: { readonly onHandback?: () => Promise<void> } = {}): Promise<ComebackResult> {
  const preJournal = await readJournal(host);
  if (!preJournal || preJournal.phase !== "taken-over") return { suppressed: [], notified: false, warnings: [] };
  const preInstalled = await host.listInstalled();
  if (!preInstalled.some(p => isLegacyPluginId(p.id) && (p.enabled || p.loaded))) return { suppressed: [], notified: false, warnings: [] };

  return enqueue(host, async () => {
    const journal = await readJournal(host);
    if (!journal || journal.phase !== "taken-over") return { suppressed: [], notified: false, warnings: [] };
    const returned = sortForShutdown((await host.listInstalled()).filter(p => isLegacyPluginId(p.id) && (p.enabled || p.loaded)).map(p => p.id));
    if (returned.length === 0) return { suppressed: [], notified: false, warnings: [] };
    for (const id of returned) await host.disablePluginAndSave(id);
    const cleaned = [...((await host.readCommunityPlugins()) ?? []).filter(id => !isLegacyPluginId(id) && id !== ORBIT_PLUGIN_ID), ORBIT_PLUGIN_ID];
    await host.writeCommunityPlugins(cleaned);
    const signature = [...returned].sort().join(",");
    const shouldNotify = signature !== journal.lastComebackSignature;
    if (shouldNotify) {
      await writeJournal(host, { ...journal, updatedAt: host.now(), comebackNotifiedWave: journal.comebackNotifiedWave + 1, lastComebackSignature: signature });
      host.notify?.(
        {
          zh: `检测到旧版 Orbit 插件（${returned.join("、")}）重新启用，已自动停用以免冲突。如需切回旧版，请点“切回旧版插件”。`,
          en: `Legacy Orbit plugin(s) (${returned.join(", ")}) turned back on and were switched off to avoid conflicts. Use "Hand back to legacy plugins" to switch back.`,
        },
        options.onHandback ? [{ id: "handback", label: { zh: "切回旧版插件", en: "Hand back to legacy plugins" }, run: options.onHandback }] : undefined,
      );
    }
    return { suppressed: returned, notified: shouldNotify, warnings: [] };
  });
}
