import {
  applyTeamLayout, deleteTeamLayout, deviceState, dialogOffers, dismissTeamLayout, layoutHost, layoutModule,
  openDeviceTabs, openOffers, publishTeamLayout, resetTextWidth, restorePreviousSidebars, saveDeviceState, saveTabHandoff,
  setStartupViews, settingTextWidthDefault, startupConfig, statusOffers, statusTextWidth, tabHandoff, teamTemplate,
  textWidthChangedSignal, type ResolvedTextWidth, type SidebarSnapshot, type StartupEntry, type TabHandoffRec, type TeamOffer,
} from "../../contracts/layout.ts";
import { pagePrivacy } from "../../contracts/document.ts";
import { guardModule, policyChanged, transferGuard } from "../../contracts/guard.ts";
import { implement, leaving, Refusal, updateSettings, views, ways, type Look, type Speaker, type Stay } from "../../kernel/index.ts";
import { watchPoint } from "../../shared/points.ts";
import { counted, fill, screens, state, type Words } from "../../ui/index.ts";
import { collectMenuEntries, orderRibbonEntries, type DeclaredWay } from "./chrome.ts";
import { drawLayoutOffers, tabsName, waiting } from "./offers.ts";
import { sideTabs } from "./panels.ts";
import { createStatusBarHost } from "./status-bar.ts";
import { clampScale, isActiveDeviceWidth, pixelsToScale, resolveTextWidth, scaleToPixels } from "./text-width.ts";
import {
  applyTeamToLayout, captureSidebars, closedCoreTabs, DEFAULT_RIGHT_TABS, forTeam, hasGhostLeaf, keptAfterActive,
  keptAfterLayout, planDefaultRightTab, refusesSideLeaf, restoreExactSidebars, sanitizeTabPaths, snapshotDigest, startupForTeam, validStartupEntry,
} from "./workspace.ts";

const EMPTY_DEVICE = {
  seededRightTabs: [] as readonly string[], keptCoreTabs: [] as readonly string[], startupSeeded: false,
  hasStoredWorkspace: false, customizedByPerson: false, dismissedTeamTemplates: [] as readonly string[],
  priorSidebars: null as SidebarSnapshot | null, openTabs: [] as readonly string[], activeTab: null as string | null,
  lastAppliedTabsAt: null as string | null, ribbonOrder: [] as readonly string[], ribbonHidden: {} as Readonly<Record<string, boolean>>,
  statusBarOrder: [] as readonly string[], migratedLegacyWidth: false,
};
const personStartupKey = (personId: string) => `person:${personId}`;
const handoffKey = (personId: string, deviceId: string) => `${personId}--${deviceId}`;

export default implement(layoutModule, (context, caller) => {
  const host = context.has(layoutHost) ? context.use(layoutHost) : undefined;
  const ui = context.has(screens) ? context.use(screens) : undefined;
  const desktop = host?.desktop ?? true, inTeam = context.workspace.kind === "team";
  const guardTick = state(0);
  const bumpGuard = () => { guardTick.value = guardTick.peek() + 1; };
  const guard = watchPoint(context, transferGuard, bumpGuard);
  context.hear(policyChanged, bumpGuard);
  const isShared = (path: string) => (!context.isOn(guardModule) || Boolean(guard.now)) && pagePrivacy(context.workspace, path, guard.now) === "shared";
  let activeNoteWidth: number | null = null;
  let allWays: readonly DeclaredWay[] = [];
  let ownTabs: readonly string[] = [];
  let publishSerial = 0;
  let textWidthShow: ((state: { readonly words: string; readonly tone?: "quiet" | "attention" }) => void) | null = null;

  const readDevice = () => {
    const rec = context.get(deviceState, context.device);
    return rec ? { ...EMPTY_DEVICE, ...rec, priorSidebars: rec.priorSidebars ?? null, activeTab: rec.activeTab ?? null, lastAppliedTabsAt: rec.lastAppliedTabsAt ?? null } : EMPTY_DEVICE;
  };
  let person: Stay | undefined;
  /** `caller` speaks for the start alone. What comes after it is an act of the person, for as long as the module stands. */
  const mine = (): Speaker => ui ? person ??= ui.stay(context.signal) : caller;
  const writeDevice = async (patch: Record<string, unknown>, actor: Speaker = mine()) => { await actor.call(saveDeviceState, patch as never); };
  const currentTextWidth = (): ResolvedTextWidth => resolveTextWidth(context, activeNoteWidth);

  const inWords = ([zh, en]: Words) => context.say({ zh, en });
  const widthWords = ({ pixels: n, source }: Pick<ResolvedTextWidth, "pixels" | "source">) =>
    inWords(fill(source === "note" ? ["本篇 {n} 像素", "{n} px, this note"] : ["{n} 像素", "{n} px"], { n }));

  const syncTextWidthVisuals = (emit = false) => {
    const leafResult = host?.refreshLeafWidths?.();
    if (leafResult) activeNoteWidth = leafResult.activeNoteWidth;
    const resolved = currentTextWidth();
    host?.applyDeviceWidth?.(isActiveDeviceWidth(resolved) ? scaleToPixels(resolved.fallbackValue) : null);
    textWidthShow?.({ words: widthWords(resolved) });
    statusBar.refresh();
    if (emit) context.emit(textWidthChangedSignal, resolved);
    return resolved;
  };

  const applyWidthScale = async (scale: number, scope: "device" | "person" | "team" = "device", actor: Speaker = mine()) => {
    await actor.call(updateSettings, { set: { [settingTextWidthDefault.id]: scaleToPixels(clampScale(scale)) }, for: scope });
    return syncTextWidthVisuals(true);
  };

  const statusBar = createStatusBarHost({
    context, host, ui, customOrder: () => readDevice().statusBarOrder,
    sliderFor: id => id !== statusTextWidth.id ? undefined : {
      resolved: currentTextWidth(),
      words: value => widthWords({ pixels: scaleToPixels(clampScale(value)), source: "device" }),
      onPreview: value => { host?.applyDeviceWidth?.(scaleToPixels(clampScale(value))); },
      onCommit: value => { void Promise.resolve(applyWidthScale(value, "device")).catch(err => ui?.host.report(err, ui.here)); },
      onReset: () => { void Promise.resolve(mine().call(resetTextWidth, { scope: "device" })).catch(err => ui?.host.report(err, ui.here)); },
    },
    onPress: id => {
      if (id !== statusTextWidth.id) return false;
      void Promise.resolve(mine().call(resetTextWidth, { scope: "device" })).catch(err => ui?.host.report(err, ui.here));
      return true;
    },
  });

  const checkGuards = async () => {
    if (host?.isDragging?.()) throw new Refusal("drag-in-progress", applyTeamLayout.refuses!["drag-in-progress"]!);
    if (host?.hasUnsavedDraft?.()) throw new Refusal("unsaved-draft", applyTeamLayout.refuses!["unsaved-draft"]!);
    await host?.saveEditors?.();
  };

  const syncRibbon = () => { const dev = readDevice(); host?.applyRibbonPrefs?.(dev.ribbonOrder, dev.ribbonHidden); };

  const startupOf = (scope: "person" | "team"): readonly StartupEntry[] =>
    (scope === "person" && inTeam ? context.get(deviceState, context.device)?.ownStartup : undefined)
      ?? context.get(startupConfig, scope === "team" ? "team" : personStartupKey(context.me))?.entries ?? [];

  const runStartupList = async (entries: readonly StartupEntry[]): Promise<string[]> => {
    const opened: string[] = [];
    for (const entry of entries) if (validStartupEntry(entry) && await host?.openStartupEntry?.(entry)) opened.push(entry.target);
    return opened;
  };

  const refused = state(false);
  const carriesTabs = () => !inTeam && context.privateCarried && !refused.value;
  const cleanTabs = (paths: readonly string[], active: string | null | undefined) =>
    sanitizeTabPaths(paths, active ?? null, path => !isShared(path), 40);
  const visibleHandoffs = (rows: Iterable<TabHandoffRec>): TabHandoffRec[] => {
    guardTick.value;
    if (!carriesTabs()) return [];
    const out: TabHandoffRec[] = [];
    for (const row of rows) {
      const clean = cleanTabs(row.paths, row.active);
      if (clean.paths.length) out.push({ ...row, paths: clean.paths, active: clean.active });
    }
    return out;
  };
  const flushTabHandoff = async (actor: Speaker = mine()) => {
    if (inTeam || !host?.getOpenMarkdownTabs) return;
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
    const orbitTabs = DEFAULT_RIGHT_TABS.filter(type => registered.size === 0 || registered.has(type));
    const rightTypes = host?.rightSidebarTypes?.() ?? [], otherTypes = host?.otherLeafTypes?.() ?? [];
    const closedCoreTabsCount = host?.closeRightLeaves?.(closedCoreTabs(dev.keptCoreTabs), orbitTabs) ?? 0;
    let addedOrbitTabs = 0;
    const seeded = [...dev.seededRightTabs];
    if (force || !dev.hasStoredWorkspace) {
      for (const type of orbitTabs) {
        const plan = planDefaultRightTab(type, seeded, rightTypes, otherTypes);
        if (plan.seed === "add" && await host?.seedRightLeaf?.(type)) addedOrbitTabs += 1;
        if (plan.seed !== "done" && !seeded.includes(type)) seeded.push(type);
      }
    }
    await writeDevice({ seededRightTabs: seeded, ...(force ? { keptCoreTabs: [] } : {}) }, actor);
    return { closedCoreTabs: closedCoreTabsCount, addedOrbitTabs };
  };

  const stopViews = context.items(views, items => { ownTabs = sideTabs(items); });
  const stopWays = context.items(ways, items => { allWays = items; syncRibbon(); });
  const stopWidthSetting = context.settings([settingTextWidthDefault], () => { syncTextWidthVisuals(false); });
  const stopSideGuard = host?.guardSideLeaf?.((type, side, options) => refusesSideLeaf(type, side, options, readDevice().keptCoreTabs));
  const stopMenus = host?.bindContextMenus?.(
    (target, about) => collectMenuEntries({
      ways: allWays, target, about, may: (op, input) => mine().may(op, input),
      invoke: (way, input, event) => {
        void (async () => {
          try {
            const press = ui?.pressed(event);
            await mine().call(way.data.invokes, input ?? {}, press ? { press } : undefined);
          } catch (error) { ui?.host.report(error, ui.here); }
        })();
      },
    }),
    () => ui?.host.language.peek() ?? "zh",
  );
  const stopWatch = host?.watchWorkspace?.({
    onLayoutChange: () => {
      recordLiveTabs();
      const dev = readDevice(), kept = keptAfterLayout(dev.keptCoreTabs, host.rightSidebarTypes?.() ?? []);
      if (kept.length !== dev.keptCoreTabs.length) void writeDevice({ keptCoreTabs: kept }).catch(() => {});
      syncTextWidthVisuals(false);
    },
    onActiveLeafChange: (type, inRight) => {
      if (type) {
        const dev = readDevice(), kept = keptAfterActive(dev.keptCoreTabs, type, inRight);
        if (kept.length !== dev.keptCoreTabs.length) void writeDevice({ keptCoreTabs: kept }).catch(() => {});
      }
      syncTextWidthVisuals(false);
    },
    onNoteWidthChange: () => { syncTextWidthVisuals(false); },
    onIdleBlur: () => { context.work.once("handoff", "now", flushTabHandoff); },
  });

  context.hear(leaving, async (_value, actor) => { await flushTabHandoff(actor); });
  context.defer(() => { guard.dispose(); stopViews(); stopWays(); stopWidthSetting(); stopSideGuard?.(); stopMenus?.(); stopWatch?.(); statusBar.dispose(); host?.clearWidths?.(); });

  let bootDone = false;
  context.work.once("layout-boot", "now", async actor => {
    if (bootDone || context.signal.aborted) return;
    bootDone = true;
    const dev0 = readDevice();
    const storedWorkspace = dev0.hasStoredWorkspace || Boolean(await host?.hasStoredWorkspace?.());
    if (storedWorkspace !== dev0.hasStoredWorkspace) await writeDevice({ hasStoredWorkspace: storedWorkspace }, actor);
    if (!dev0.migratedLegacyWidth && host?.readLegacyTextWidth) {
      const legacy = host.readLegacyTextWidth();
      if (legacy !== null && resolveTextWidth(context).fallbackSource === "normal") await applyWidthScale(legacy, "device", actor);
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
    const dismissed = new Set(readDevice().dismissedTeamTemplates);
    return [...context.all(teamTemplate)].filter(row => !dismissed.has(row.id)).map(row => ({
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
          const templates = [...context.all(teamTemplate)];
          if (!templates.length) throw new Refusal("no-template", applyTeamLayout.refuses!["no-template"]!);
          const chosen = input.templateId ? templates.find(row => row.id === input.templateId) : templates.length === 1 ? templates[0] : undefined;
          if (!chosen) throw new Refusal(templates.length > 1 && !input.templateId ? "multiple-offers" : "no-template", applyTeamLayout.refuses![templates.length > 1 && !input.templateId ? "multiple-offers" : "no-template"]!);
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
          if (mode === "replace") await checkGuards();
          const clean = cleanTabs(record.paths, record.active);
          const skipped = record.paths.length - clean.paths.length;
          const result = !clean.paths.length ? { opened: 0, skippedMissing: 0 }
            : host?.openMarkdownTabs ? await host.openMarkdownTabs(clean.paths, clean.active, mode)
            : { opened: clean.paths.length, skippedMissing: 0 };
          await writeDevice({ lastAppliedTabsAt: record.savedAt ?? new Date(context.now()).toISOString() }, turn);
          return { opened: result.opened, skippedMissing: result.skippedMissing + skipped };
        },
      },
      openOffers: {
        run: async () => { if (ui) await ui.open(dialogOffers); return { opened: Boolean(ui) }; },
      },
      openStartupViews: {
        run: async input => ({ opened: await runStartupList(startupOf(input.scope ?? "person")) }),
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
      resetSidebarDefaults: { run: async (_input, turn) => applySidebarDefaults(true, turn) },
      resetTextWidth: {
        run: async (_input, turn) => {
          await turn.call(updateSettings, { set: { [settingTextWidthDefault.id]: null }, for: "device" });
          return syncTextWidthVisuals(true);
        },
      },
      restorePreviousSidebars: {
        run: async (_input, turn) => {
          await checkGuards();
          const backup = readDevice().priorSidebars;
          if (!backup) throw new Refusal("no-backup", restorePreviousSidebars.refuses!["no-backup"]!);
          const currentLayout = host?.getWorkspaceLayout?.() ?? null;
          if (currentLayout && host?.changeWorkspaceLayout) await host.changeWorkspaceLayout(restoreExactSidebars(currentLayout, backup));
          await writeDevice({ priorSidebars: null }, turn);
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
        if (input.scope === "person" && inTeam) {
          if (tx.get(deviceState, context.device)) tx.change(deviceState, context.device, { ownStartup: input.entries });
          else tx.create(deviceState, { ...EMPTY_DEVICE, ownStartup: input.entries }, { key: context.device });
          return { count: input.entries.length, leftOut: [] };
        }
        const { kept: entries, leftOut } = input.scope === "team" ? startupForTeam(input.entries, isShared) : { kept: input.entries, leftOut: [] };
        if (leftOut.length && !entries.length) {
          const { zh, en } = setStartupViews.refuses!["not-shared"]!, names = input.entries.map(entry => entry.target);
          throw new Refusal("not-shared", { zh: `${zh}（${names.join("、")}）`, en: `${en} (${names.join(", ")})` });
        }
        const owner = input.scope === "team" ? "team" : personStartupKey(context.me);
        if (tx.get(startupConfig, owner)) tx.change(startupConfig, owner, { entries });
        else tx.create(startupConfig, { entries }, { key: owner });
        return { count: entries.length, leftOut };
      },
      setTextWidth: {
        run: async (input, turn) => {
          const cur = currentTextWidth().fallbackValue;
          const next = input.pixels !== undefined ? pixelsToScale(input.pixels) : input.value !== undefined ? clampScale(input.value) : input.delta !== undefined ? clampScale(cur + input.delta) : cur;
          return applyWidthScale(next, "device", turn);
        },
      },
      status: (_input, eye) => {
        const snap = statusBar.snapshot(), dev = readDevice();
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
      [dialogOffers.id]: drawLayoutOffers({ device: context.device, host, carriesTabs, filterTabs: visibleHandoffs, act: async (operation, input, { event }) => { const press = ui?.pressed(event); await mine().call(operation, input, press ? { press } : undefined); } }),
      [statusOffers.id]: (stay: Stay, show: (state: { readonly words: string }) => void) => {
        const tell = () => {
          const { offers, tabs } = waiting(stay, context.device, desktop, stay.get(deviceState, context.device), [...stay.all(teamTemplate)], visibleHandoffs(stay.all(tabHandoff)));
          const words = offers.length ? counted(offers.length, "个窗口布局", "window layout", "window layouts") : tabs[0] && tabsName(tabs[0]);
          show({ words: words ? inWords(words) : "" });
        };
        for (const kind of [deviceState, teamTemplate, tabHandoff]) stay.live(kind, {}, tell);
        stay.leaving(refused.subscribe(tell));
        stay.leaving(guardTick.subscribe(tell));
        return ui?.host.language.subscribe(tell);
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
