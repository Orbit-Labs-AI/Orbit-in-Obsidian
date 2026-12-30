import {
  applyTeamLayout, deleteTeamLayout, deviceState, dialogOffers, dismissTeamLayout, layoutHost, layoutModule,
  openDeviceTabs, openOffers, offersPart, openStartupViews, publishTeamLayout, resetTextWidth, restorePreviousSidebars, saveDeviceState, saveTabHandoff,
  setStartupViews, settingTextWidthDefault, startupConfig, statusOffers, statusTextWidth, tabHandoff, teamTemplate,
  textWidthChangedSignal, type ResolvedTextWidth, type SidebarSnapshot, type StartupEntry, type TabHandoffRec, type TeamOffer,
} from "../../contracts/layout.ts";
import { handoffKey, personStartupKey } from "./rights.ts";
import { pagePrivacy } from "../../contracts/document.ts";
import { policyChanged, transferGuard } from "../../contracts/guard.ts";
import { implement, leaving, Refusal, updateSettings, views, ways, type Look, type Speaker, type Stay } from "../../kernel/index.ts";
import { watchPoint } from "../../shared/points.ts";
import { fill, screens, state, type Words } from "../../ui/index.ts";
import { orderRibbonEntries, type DeclaredWay } from "./chrome.ts";
import { layoutFeedback } from "./feedback.ts";
import { availableOffers, drawLayoutOffers, layoutNotice, localTabs, openedNotice, restoredNotice, tabsName, waiting } from "./offers.ts";
import { defaultSideTabs, sideTabs } from "./panels.ts";
import { clampScale, isActiveDeviceWidth, pixelsToScale, resolveTextWidth, scaleToPixels } from "./text-width.ts";
import { drawWindow, windowRows } from "./window.ts";
import { widthSlip } from "./width-slip.ts";
import {
  applyTeamToLayout, captureSidebars, closedCoreTabs, forTeam, hasGhostLeaf, keptAfterActive,
  keptAfterLayout, planDefaultRightTab, refusesSideLeaf, restoreExactSidebars, sanitizeTabPaths, snapshotDigest, startupForTeam, validStartupEntry,
} from "./workspace.ts";

const EMPTY_DEVICE = {
  seededRightTabs: [] as readonly string[], keptCoreTabs: [] as readonly string[], startupSeeded: false,
  hasStoredWorkspace: false, customizedByPerson: false, dismissedTeamTemplates: [] as readonly string[],
  priorSidebars: null as SidebarSnapshot | null, openTabs: [] as readonly string[], activeTab: null as string | null,
  lastAppliedTabsAt: null as string | null, ribbonOrder: [] as readonly string[], ribbonHidden: {} as Readonly<Record<string, boolean>>,
  statusBarOrder: [] as readonly string[], migratedLegacyWidth: false,
};

export default implement(layoutModule, (context, caller) => {
  const host = context.has(layoutHost) ? context.use(layoutHost) : undefined;
  const ui = context.has(screens) ? context.use(screens) : undefined;
  const desktop = host?.desktop ?? true, inTeam = context.workspace.kind === "team";
  const guardTick = state(0);
  const bumpGuard = () => { guardTick.value = guardTick.peek() + 1; };
  const guard = watchPoint(context, transferGuard, bumpGuard);
  context.hear(policyChanged, bumpGuard);
  const isShared = (path: string) => Boolean(guard.now) && pagePrivacy(context.workspace, path, guard.now) === "shared";
  const canOpenPath = (path: string) => isShared(path) && (host?.hasNote ? host.hasNote(path) : true);
  let activeNoteWidth: number | null = null;
  let allWays: readonly DeclaredWay[] = [];
  let ownTabs: readonly string[] = [], defaults: readonly (readonly string[])[] = [];
  let publishSerial = 0;
  let textWidthShow: ((state: { readonly words: string; readonly tone?: "quiet" | "attention" }) => void) | null = null;

  const readDevice = () => {
    const rec = context.get(deviceState, context.device);
    return rec ? { ...EMPTY_DEVICE, ...rec, priorSidebars: rec.priorSidebars ?? null, activeTab: rec.activeTab ?? null, lastAppliedTabsAt: rec.lastAppliedTabsAt ?? null } : EMPTY_DEVICE;
  };
  let person: Stay | undefined;
  /** `caller` speaks for the start alone. What comes after it is an act of the person, for as long as the module stands. */
  const mine = (): Speaker => ui ? person ??= ui.stay(context.signal) : caller;
  const writeDevice = async (patch: Record<string, unknown>, actor: Speaker = mine()) => {
    const expect = actor.by.agent && context.get(deviceState, context.device)?.$.revision;
    await actor.call(saveDeviceState, patch as never, expect ? { expect } : undefined);
  };
  const currentTextWidth = (): ResolvedTextWidth => resolveTextWidth(context, activeNoteWidth);

  const inWords = ([zh, en]: Words) => context.say({ zh, en });
  const widthWords = ({ pixels: n, source }: Pick<ResolvedTextWidth, "pixels" | "source">) =>
    inWords(fill(source === "note" ? ["本篇 {n} 像素", "{n} px, this note"] : ["{n} 像素", "{n} px"], { n }));

  let lastResolved: ResolvedTextWidth = currentTextWidth();
  const syncTextWidthVisuals = (emit = false): ResolvedTextWidth => {
    if (context.signal.aborted) return lastResolved;
    const leafResult = host?.refreshLeafWidths?.();
    if (leafResult) activeNoteWidth = leafResult.activeNoteWidth;
    const resolved = currentTextWidth();
    host?.applyDeviceWidth?.(isActiveDeviceWidth(resolved) ? scaleToPixels(resolved.fallbackValue) : null);
    textWidthShow?.({ words: widthWords(resolved) });
    host?.statusBar?.refresh();
    lastResolved = resolved;
    if (emit) context.emit(textWidthChangedSignal, resolved);
    return resolved;
  };

  const changeWidth = (from: Speaker, next: () => number | null) =>
    context.work.run({ keys: ["text-width"], lane: "now", from, signal: from.signal }, async turn => {
      const scale = next();
      await turn.call(updateSettings, { set: { [settingTextWidthDefault.id]: scale === null ? null : scaleToPixels(clampScale(scale)) }, for: "device" });
      return syncTextWidthVisuals(true);
    });

  const keep = (end: (() => void) | undefined) => { if (end) context.defer(end); };
  context.defer(() => { guard.dispose(); host?.clearWidths?.(); });
  const openWidth = widthSlip({
    now: currentTextWidth,
    preview: pixels => { if (pixels === null) syncTextWidthVisuals(); else host?.applyDeviceWidth?.(pixels); },
    store: pixels => changeWidth(mine(), () => pixelsToScale(pixels)),
    reset: async () => { await mine().call(resetTextWidth, { scope: "device" }); },
  });
  keep(host?.statusBar?.configure({
    order: () => readDevice().statusBarOrder,
    actionFor: id => id === statusTextWidth.id && ui ? {
      sign: currentTextWidth().source !== "note",
      open: (at, event) => { openWidth({ at, ground: ui.here, life: ui.host.life, event }); },
    } : undefined,
  }));

  const checkGuards = async () => {
    if (host?.isDragging?.()) throw new Refusal("drag-in-progress", applyTeamLayout.refuses!["drag-in-progress"]!);
    if (host?.hasUnsavedDraft?.()) throw new Refusal("unsaved-draft", applyTeamLayout.refuses!["unsaved-draft"]!);
    if (host?.saveEditors) {
      try { await host.saveEditors(); }
      catch { throw new Refusal("save-failed", applyTeamLayout.refuses!["save-failed"]!); }
    }
  };

  const changed = layoutFeedback(context, ui, host, mine, checkGuards);
  const syncRibbon = () => { const dev = readDevice(); host?.applyRibbonPrefs?.(dev.ribbonOrder, dev.ribbonHidden); };

  const startupOf = (scope: "person" | "team"): readonly StartupEntry[] =>
    (scope === "person" ? context.get(deviceState, context.device)?.ownStartup : undefined)
      ?? context.get(startupConfig, scope === "team" ? "team" : personStartupKey(context.me))?.entries ?? [];

  const runStartupList = async (entries: readonly StartupEntry[]): Promise<string[]> => {
    const opened: string[] = [];
    for (const entry of entries) if (validStartupEntry(entry) && await host?.openStartupEntry?.(entry)) opened.push(entry.target);
    return opened;
  };

  const refused = state(false);
  const carriesTabs = () => !inTeam && context.privateCarried && !refused.value;
  const cleanTabs = (paths: readonly string[], active: string | null | undefined, allow: (path: string) => boolean = isShared) =>
    sanitizeTabPaths(paths, active ?? null, path => !allow(path), 40);
  const visibleHandoffs = (rows: Iterable<TabHandoffRec>): TabHandoffRec[] => {
    guardTick.value;
    if (!carriesTabs()) return [];
    const out: TabHandoffRec[] = [];
    for (const row of rows) {
      const clean = cleanTabs(row.paths, row.active, canOpenPath);
      if (clean.paths.length) out.push({ ...row, paths: clean.paths, active: clean.active });
    }
    return out;
  };
  const flushTabHandoff = async (actor: Speaker = mine()) => {
    if (inTeam || !host?.getOpenMarkdownTabs || !guard.now) return;
    if (!actor.may(saveTabHandoff).yes) { refused.value = true; return; }
    const raw = host.getOpenMarkdownTabs();
    const clean = cleanTabs(raw.paths, raw.active);
    const prev = context.get(tabHandoff, handoffKey(context.me, context.device));
    if (prev?.$.private && !refused.value && JSON.stringify(prev.paths) === JSON.stringify(clean.paths) && (prev.active ?? null) === clean.active) return;
    try {
      const { out } = await actor.call(saveTabHandoff, { deviceName: host.deviceName ?? context.device, form: desktop ? "computer" : "phone", paths: [...clean.paths], active: clean.active });
      refused.value = !out.saved;
    } catch (error) {
      refused.value = true;
      if (!(error instanceof Refusal && error.reason === "private")) throw error;
    }
  };

  const recordLiveTabs = () => {
    if (!host?.getOpenMarkdownTabs) return;
    const raw = host.getOpenMarkdownTabs(), prev = readDevice();
    if (JSON.stringify(prev.openTabs) === JSON.stringify(raw.paths) && prev.activeTab === raw.active) return;
    void writeDevice({ openTabs: raw.paths.slice(0, 40), activeTab: raw.active }).catch(() => {});
  };

  const applySidebarDefaults = async (force = false, actor: Speaker = mine()) => {
    const dev = force ? { ...readDevice(), seededRightTabs: [], keptCoreTabs: [] } : readDevice();
    const registered = new Set(host?.registeredViews?.() ?? []);
    const right = host?.rightSidebarTypes?.() ?? [], elsewhere = host?.otherLeafTypes?.() ?? [];
    const closed = new Set(closedCoreTabs(dev.keptCoreTabs));
    const close = right.flatMap((type, index) => closed.has(type) ? [index] : []);
    const seeded = [...dev.seededRightTabs], add: string[] = [];
    if (force || !dev.hasStoredWorkspace) {
      for (const names of defaults) {
        const type = names.find(name => !registered.size || registered.has(name));
        if (!type) continue;
        const plan = planDefaultRightTab(names, seeded, right, elsewhere);
        close.push(...plan.closeIndices);
        if (plan.seed === "add") add.push(type);
        if (plan.seed === "mark") seeded.push(type);
      }
    }
    const closedCoreTabsCount = host?.closeRightLeaves?.(close) ?? 0;
    let addedOrbitTabs = 0;
    for (const type of add) if (await host?.seedRightLeaf?.(type)) { seeded.push(type); addedOrbitTabs++; }
    await writeDevice({ seededRightTabs: seeded, ...(force ? { keptCoreTabs: [] } : {}) }, actor);
    return { closedCoreTabs: closedCoreTabsCount, addedOrbitTabs };
  };

  context.items(views, items => { ownTabs = sideTabs(items); defaults = defaultSideTabs(items); });
  context.items(ways, items => { allWays = items; syncRibbon(); });
  context.settings([settingTextWidthDefault], () => { syncTextWidthVisuals(false); });
  keep(host?.guardSideLeaf?.((type, side, options) => refusesSideLeaf(type, side, options, readDevice().keptCoreTabs)));
  keep(host?.watchWorkspace?.({
    onLayoutChange: () => {
      if (context.signal.aborted) return;
      recordLiveTabs();
      const dev = readDevice(), kept = keptAfterLayout(dev.keptCoreTabs, host.rightSidebarTypes?.() ?? []);
      if (kept.length !== dev.keptCoreTabs.length) void writeDevice({ keptCoreTabs: kept }).catch(() => {});
      syncTextWidthVisuals(false);
    },
    onActiveLeafChange: (type, inRight) => {
      if (context.signal.aborted) return;
      if (type) {
        const dev = readDevice(), kept = keptAfterActive(dev.keptCoreTabs, type, inRight);
        if (kept.length !== dev.keptCoreTabs.length) void writeDevice({ keptCoreTabs: kept }).catch(() => {});
      }
      syncTextWidthVisuals(false);
    },
    onNoteWidthChange: () => { if (!context.signal.aborted) syncTextWidthVisuals(false); },
    onIdleBlur: () => { if (!context.signal.aborted) context.work.once("handoff", "now", flushTabHandoff); },
  }));

  context.hear(leaving, async (_value, actor) => { await flushTabHandoff(actor); });

  let bootDone = false;
  context.work.once("layout-boot", "now", async actor => {
    if (bootDone || context.signal.aborted) return;
    bootDone = true;
    const dev0 = readDevice();
    const storedWorkspace = dev0.hasStoredWorkspace || Boolean(await host?.hasStoredWorkspace?.());
    if (storedWorkspace !== dev0.hasStoredWorkspace) await writeDevice({ hasStoredWorkspace: storedWorkspace }, actor);
    if (!dev0.migratedLegacyWidth && host?.readLegacyTextWidth) {
      const legacy = host.readLegacyTextWidth();
      if (legacy !== null && resolveTextWidth(context).fallbackSource === "normal") await changeWidth(actor, () => legacy);
      await writeDevice({ migratedLegacyWidth: true }, actor);
    }
    syncTextWidthVisuals(false);
    syncRibbon();
    if (desktop && !storedWorkspace) await applySidebarDefaults(false, actor);
    await runStartupList(startupOf("person"));
    if (!storedWorkspace && !readDevice().startupSeeded && inTeam) {
      await runStartupList(startupOf("team"));
      await writeDevice({ startupSeeded: true }, actor);
    }
  });

  const listOffers = (): TeamOffer[] => {
    if (!inTeam) return [];
    return availableOffers([...context.all(teamTemplate)], readDevice().dismissedTeamTemplates).map(row => ({
      id: row.id, revision: row.$.revision, note: row.note ?? null, digest: row.digest,
      publishedBy: row.publishedBy ?? null, publishedAt: row.publishedAt ?? null,
      hasSidebars: Boolean(row.sidebars), startupCount: row.startupViews.length,
    }));
  };
  const listPendingTabs = (eye: Look) =>
    waiting(context, context.device, desktop, eye.get(deviceState, context.device), [], visibleHandoffs(eye.all(tabHandoff))).tabs
      .map(row => ({ snapshotKey: row.key, fromDevice: row.device, fromDeviceName: row.deviceName, paths: [...row.paths], active: row.active ?? null, savedAt: row.savedAt ?? null }));

  return {
    operations: {
      applyTeamLayout: {
        run: async (input, turn) => {
          if (!desktop) throw new Refusal("phone-unsupported", applyTeamLayout.refuses!["phone-unsupported"]!);
          const previous = readDevice();
          const chosen = input.templateId ? context.get(teamTemplate, input.templateId) : availableOffers([...context.all(teamTemplate)], previous.dismissedTeamTemplates)[0];
          if (!chosen) throw new Refusal("no-template", applyTeamLayout.refuses!["no-template"]!);
          await checkGuards();
          const currentLayout = host?.getWorkspaceLayout?.() ?? null;
          const backup = currentLayout ? captureSidebars(currentLayout, true) : null;
          if (backup) await writeDevice({ priorSidebars: backup }, turn);
          if (chosen.sidebars && currentLayout && host?.changeWorkspaceLayout) {
            await host.changeWorkspaceLayout(applyTeamToLayout(currentLayout, chosen.sidebars, {
              ...(input.preserveOwnSizes !== undefined ? { preserveOwnSizes: input.preserveOwnSizes } : {}),
              ...(input.preserveKeptCoreTabs !== undefined ? { preserveKeptCoreTabs: input.preserveKeptCoreTabs } : {}),
              keptCoreTabs: readDevice().keptCoreTabs, ownTabs,
            }));
          }
          const startupOpened = input.openTeamStartup && chosen.startupViews.length ? (await runStartupList(chosen.startupViews)).length : 0;
          await writeDevice({ dismissedTeamTemplates: [...new Set([...readDevice().dismissedTeamTemplates, chosen.id])] }, turn);
          changed(layoutNotice("applied", chosen), currentLayout, { priorSidebars: previous.priorSidebars, dismissedTeamTemplates: previous.dismissedTeamTemplates });
          return { applied: true, templateId: chosen.id, backupSaved: Boolean(backup), startupOpened };
        },
      },
      deleteTeamLayout: (tx, input) => {
        const existing = tx.get(teamTemplate, input.id);
        if (!existing) throw new Refusal("missing-template", deleteTeamLayout.refuses!["missing-template"]!);
        if (existing.digest !== input.expectedDigest) throw new Refusal("changed-since-seen", deleteTeamLayout.refuses!["changed-since-seen"]!);
        tx.delete(teamTemplate, input.id);
        return { deleted: true };
      },
      dismissTeamLayout: (tx, input) => {
        const existing = tx.get(deviceState, context.device);
        const cur = existing?.dismissedTeamTemplates ?? [];
        const dismissedTeamTemplates = cur.includes(input.templateId) ? cur : [...cur, input.templateId];
        if (existing) tx.change(deviceState, context.device, { dismissedTeamTemplates, customizedByPerson: true });
        else tx.create(deviceState, { ...EMPTY_DEVICE, dismissedTeamTemplates, customizedByPerson: true }, { key: context.device });
        return { acknowledged: true };
      },
      listDeviceTabs: (_input, eye) => ({ snapshots: listPendingTabs(eye) }),
      listTeamLayouts: () => ({ offers: listOffers(), dismissedIds: [...readDevice().dismissedTeamTemplates], canRestorePrevious: Boolean(readDevice().priorSidebars) }),
      openDeviceTabs: {
        run: async (input, turn) => {
          const record = carriesTabs() && turn.get(tabHandoff, input.snapshotKey);
          if (!record || !record.$.private || record.device === context.device) throw new Refusal("missing-snapshot", openDeviceTabs.refuses!["missing-snapshot"]!);
          const mode = input.mode ?? "append";
          const initial = cleanTabs(record.paths, record.active, canOpenPath);
          if (!initial.paths.length) return { opened: 0, skippedMissing: record.paths.length };
          if (mode === "replace") await checkGuards();
          if (!carriesTabs()) throw new Refusal("missing-snapshot", openDeviceTabs.refuses!["missing-snapshot"]!);
          const layout = host?.getWorkspaceLayout?.() ?? null, { lastAppliedTabsAt } = readDevice();
          const clean = cleanTabs(record.paths, record.active, canOpenPath);
          const skipped = record.paths.length - clean.paths.length;
          if (!clean.paths.length) return { opened: 0, skippedMissing: record.paths.length };
          let result: { readonly opened: number; readonly skippedMissing: number };
          if (host?.openMarkdownTabs) {
            try { result = await host.openMarkdownTabs(clean.paths, clean.active, mode, canOpenPath); }
            catch { throw new Refusal("open-failed", openDeviceTabs.refuses!["open-failed"]!); }
          } else {
            result = { opened: clean.paths.length, skippedMissing: 0 };
          }
          const out = { opened: result.opened, skippedMissing: result.skippedMissing + skipped };
          if (out.opened > 0) {
            await writeDevice({ lastAppliedTabsAt: record.savedAt ?? new Date(context.now()).toISOString() }, turn);
            changed(openedNotice(out), layout, { lastAppliedTabsAt });
          }
          return out;
        },
      },
      openOffers: {
        run: async () => { if (ui) await ui.open(dialogOffers); return { opened: Boolean(ui) }; },
      },
      openStartupViews: {
        run: async input => {
          const before = host?.getWorkspaceLayout?.() ?? null;
          const opened = await runStartupList(startupOf(input.scope ?? "person"));
          if (opened.length) changed(["已打开启动列表里的内容。", "Opened the startup views and notes."], before, {});
          return { opened };
        },
      },
      publishTeamLayout: (tx, input) => {
        if (hasGhostLeaf(input.sidebars)) throw new Refusal("ghost-leaf", publishTeamLayout.refuses!["ghost-leaf"]!);
        const { kept: startupViews, leftOut } = startupForTeam(input.startupViews ?? [], isShared), sidebars = forTeam(input.sidebars), digestValue = snapshotDigest(sidebars, startupViews);
        const id = input.id ?? `offer-${context.device}-${context.now()}-${++publishSerial}`;
        const values = { sidebars, startupViews, ...(input.note !== undefined ? { note: input.note } : {}), digest: digestValue, publishedBy: context.me, publishedAt: tx.now };
        if (tx.get(teamTemplate, id)) tx.change(teamTemplate, id, values);
        else tx.create(teamTemplate, values, { key: id });
        return { published: true, id, digest: digestValue, leftOut };
      },
      resetSidebarDefaults: {
        run: async (_input, turn) => {
          await checkGuards();
          const layout = host?.getWorkspaceLayout?.() ?? null, { seededRightTabs, keptCoreTabs } = readDevice();
          const result = await applySidebarDefaults(true, turn);
          changed(["已重置侧边栏。", "Reset the sidebar."], layout, { seededRightTabs, keptCoreTabs });
          return result;
        },
      },
      resetTextWidth: { run: (_input, turn) => changeWidth(turn, () => null) },
      restorePreviousSidebars: {
        run: async (_input, turn) => {
          await checkGuards();
          const backup = readDevice().priorSidebars;
          if (!backup) throw new Refusal("no-backup", restorePreviousSidebars.refuses!["no-backup"]!);
          const currentLayout = host?.getWorkspaceLayout?.() ?? null;
          if (currentLayout && host?.changeWorkspaceLayout) await host.changeWorkspaceLayout(restoreExactSidebars(currentLayout, backup));
          await writeDevice({ priorSidebars: null }, turn);
          changed(restoredNotice, currentLayout, { priorSidebars: backup });
          return { restored: true };
        },
      },
      saveDeviceState: (tx, input) => {
        const existing = tx.get(deviceState, context.device);
        const patch: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(input)) if (v !== undefined) patch[k] = v;
        if (existing) tx.change(deviceState, context.device, patch as never);
        else tx.create(deviceState, { ...EMPTY_DEVICE, ...patch } as never, { key: context.device });
        return { saved: true };
      },
      saveTabHandoff: (tx, input) => {
        if (!guard.now) return { saved: false };
        const key = handoffKey(context.me, context.device);
        const clean = cleanTabs(input.paths, input.active);
        const values = { person: context.me, device: context.device, deviceName: input.deviceName, form: input.form, paths: [...clean.paths], active: clean.active, savedAt: tx.now };
        const current = tx.get(tabHandoff, key);
        if (current && !current.$.private) return { saved: false };
        if (current) tx.change(tabHandoff, key, values);
        else tx.create(tabHandoff, values, { key, private: true });
        return { saved: true };
      },
      setRibbonPrefs: (tx, input) => {
        const existing = tx.get(deviceState, context.device);
        if (existing) tx.change(deviceState, context.device, { ribbonOrder: input.order, ribbonHidden: input.hidden });
        else tx.create(deviceState, { ...EMPTY_DEVICE, ribbonOrder: input.order, ribbonHidden: input.hidden }, { key: context.device });
        host?.applyRibbonPrefs?.(input.order, input.hidden);
        return { visibleCount: orderRibbonEntries(allWays, input.order, input.hidden).length };
      },
      setStartupViews: (tx, input) => {
        if (input.scope === "team" && (!inTeam || !caller.may(deleteTeamLayout, { id: "check", expectedDigest: "check" }).yes)) {
          throw new Refusal("maintainer-only", setStartupViews.refuses!["maintainer-only"]!);
        }
        for (const entry of input.entries) if (!validStartupEntry(entry)) throw new Refusal("invalid-entry", setStartupViews.refuses!["invalid-entry"]!);
        const owner = input.scope === "team" ? "team" : personStartupKey(context.me);
        const existing = tx.get(startupConfig, owner);
        if (input.scope === "person" && (inTeam || (existing && !existing.$.private))) {
          if (tx.get(deviceState, context.device)) tx.change(deviceState, context.device, { ownStartup: input.entries });
          else tx.create(deviceState, { ...EMPTY_DEVICE, ownStartup: input.entries }, { key: context.device });
          return { count: input.entries.length, leftOut: [] };
        }
        const { kept: entries, leftOut } = input.scope === "team" ? startupForTeam(input.entries, isShared) : { kept: input.entries, leftOut: [] };
        if (leftOut.length && !entries.length) {
          throw new Refusal("not-shared", setStartupViews.refuses!["not-shared"]!);
        }
        if (existing) tx.change(startupConfig, owner, { entries });
        else tx.create(startupConfig, { entries }, { key: owner, ...(input.scope === "person" && { private: true }) });
        return { count: entries.length, leftOut };
      },
      setTextWidth: {
        run: (input, turn) => changeWidth(turn, () => input.pixels !== undefined ? pixelsToScale(input.pixels)
          : input.value ?? currentTextWidth().fallbackValue + (input.delta ?? 0)),
      },
      status: (_input, eye) => {
        const snap = host?.statusBar?.snapshot() ?? { visible: [], overflow: [], hiddenCount: 0 }, dev = readDevice();
        return {
          textWidth: currentTextWidth(), pendingTeamOfferCount: listOffers().length,
          canRestorePreviousSidebars: Boolean(dev.priorSidebars), pendingTabCount: listPendingTabs(eye).length,
          ribbonCount: orderRibbonEntries(allWays, dev.ribbonOrder, dev.ribbonHidden).length,
          statusVisibleCount: snap.visible.length, statusOverflowCount: snap.overflow.length, statusHiddenCount: snap.hiddenCount,
          visibleIds: snap.visible.map(entry => entry.id), overflowIds: snap.overflow.map(entry => entry.id),
        };
      },
    },
    gives: {
      [dialogOffers.id]: drawWindow(host, startupOf, drawLayoutOffers({ device: context.device, host, carriesTabs, filterTabs: visibleHandoffs, act: async (operation, input, { event }) => { const press = ui?.pressed(event); await mine().call(operation, input, press ? { press } : undefined); } })),
      [offersPart.id]: (stay, show) => {
        const tell = () => show([
          ...windowRows(stay, desktop),
          {
            kind: "row", id: openOffers.id, name: dialogOffers.name,
            what: inTeam
              ? { zh: "查看团队提供的窗口布局，或恢复更换之前的侧边栏。", en: "Shows the window layouts that the team offers, and brings back the sidebars you had before a change." }
              : { zh: "在这台设备上继续其他设备打开的标签页，或恢复更换之前的侧边栏。", en: "Continues the tabs open on your other devices here, and brings back the sidebars you had before a change." },
            control: { words: { zh: "打开", en: "Open" }, act: { by: openOffers, input: {}, name: dialogOffers.name } },
            ...!carriesTabs() && { note: { zh: localTabs[0], en: localTabs[1] } },
          },
          ...inTeam && startupOf("team").length ? [{
            kind: "row" as const, id: openStartupViews.id, name: { zh: "团队推荐的启动视图和笔记", en: "The team’s startup views and notes" }, what: openStartupViews.what,
            control: { words: { zh: "打开", en: "Open" }, act: { by: openStartupViews, input: { scope: "team" }, name: { zh: "打开团队推荐的启动视图和笔记", en: "Open the team’s startup views and notes" } } },
          }] : [],
        ]);
        return inTeam ? stay.live(startupConfig, { where: row => row.owner === "team" }, tell) : refused.subscribe(tell);
      },
      [statusOffers.id]: (stay: Stay, show: (state: { readonly words: string }) => void) => {
        const tell = () => {
          const { tabs } = waiting(stay, context.device, desktop, stay.get(deviceState, context.device), [], visibleHandoffs(stay.all(tabHandoff)));
          show({ words: tabs[0] ? inWords(tabsName(tabs[0])) : "" });
        };
        for (const kind of [deviceState, tabHandoff]) stay.live(kind, {}, tell);
        stay.leaving(refused.subscribe(tell));
        stay.leaving(guardTick.subscribe(tell));
        const stop = ui?.host.language.subscribe(tell);
        if (stop) stay.leaving(stop);
      },
      [statusTextWidth.id]: (stay: Stay, show: (state: { readonly words: string; readonly tone?: "quiet" | "attention" }) => void) => {
        textWidthShow = show;
        const tell = () => show({ words: widthWords(currentTextWidth()) });
        const stop = ui?.host.language.subscribe(tell);
        if (!stop) tell();
        const cleanup = () => {
          stop?.();
          if (textWidthShow === show) textWidthShow = null;
        };
        stay.leaving(cleanup);
        return cleanup;
      },
    },
  };
});
