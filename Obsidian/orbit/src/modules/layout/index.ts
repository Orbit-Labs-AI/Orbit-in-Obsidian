import {
  applyTeamLayout,
  deleteTeamLayout,
  deviceState,
  dialogOffers,
  dismissTeamLayout,
  layoutHost,
  layoutModule,
  openDeviceTabs,
  publishTeamLayout,
  resetTextWidth,
  restorePreviousSidebars,
  saveDeviceState,
  saveTabHandoff,
  setStartupViews,
  settingTextWidthDefault,
  startupConfig,
  statusTextWidth,
  tabHandoff,
  teamTemplate,
  textWidthChangedSignal,
  type ResolvedTextWidth,
  type SidebarSnapshot,
  type StartupEntry,
  type TeamOffer,
} from "../../contracts/layout.ts";
import {
  implement,
  leaving,
  Refusal,
  updateSettings,
  ways,
  type Speaker,
  type Stay,
} from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { collectMenuEntries, orderRibbonEntries, type DeclaredWay } from "./chrome.ts";
import { drawLayoutOffers } from "./offers.ts";
import { createStatusBarHost } from "./status-bar.ts";
import { clampScale, isActiveDeviceWidth, pixelsToScale, resolveTextWidth, scaleToPixels } from "./text-width.ts";
import {
  applyTeamToLayout,
  captureSidebars,
  closedCoreTabs,
  DEFAULT_RIGHT_TABS,
  hasGhostLeaf,
  keptAfterActive,
  keptAfterLayout,
  planDefaultRightTab,
  refusesSideLeaf,
  restoreExactSidebars,
  sanitizeTabPaths,
  snapshotDigest,
  validStartupEntry,
} from "./workspace.ts";

interface DeviceValues {
  readonly seededRightTabs: readonly string[];
  readonly keptCoreTabs: readonly string[];
  readonly startupSeeded: boolean;
  readonly hasStoredWorkspace: boolean;
  readonly customizedByPerson: boolean;
  readonly dismissedTeamTemplates: readonly string[];
  readonly priorSidebars: SidebarSnapshot | null;
  readonly openTabs: readonly string[];
  readonly activeTab: string | null;
  readonly lastAppliedTabsAt: string | null;
  readonly ribbonOrder: readonly string[];
  readonly ribbonHidden: Readonly<Record<string, boolean>>;
  readonly statusBarOrder: readonly string[];
  readonly migratedLegacyWidth: boolean;
}

const EMPTY_DEVICE: DeviceValues = {
  seededRightTabs: [],
  keptCoreTabs: [],
  startupSeeded: false,
  hasStoredWorkspace: false,
  customizedByPerson: false,
  dismissedTeamTemplates: [],
  priorSidebars: null,
  openTabs: [],
  activeTab: null,
  lastAppliedTabsAt: null,
  ribbonOrder: [],
  ribbonHidden: {},
  statusBarOrder: [],
  migratedLegacyWidth: false,
};

const personStartupKey = (personId: string) => `person:${personId}`;
const handoffKey = (personId: string, deviceId: string) => `${personId}--${deviceId}`;

export default implement(layoutModule, (context, caller) => {
  const host = context.has(layoutHost) ? context.use(layoutHost) : undefined;
  const ui = context.has(screens) ? context.use(screens) : undefined;
  const desktop = host?.desktop ?? true;
  let activeNoteWidth: number | null = null;
  let allWays: readonly DeclaredWay[] = [];
  let publishSerial = 0;
  let textWidthShow: ((state: { readonly words: string; readonly tone?: "quiet" | "attention" }) => void) | null = null;

  const readDevice = (): DeviceValues => {
    const rec = context.get(deviceState, context.device);
    if (!rec) return EMPTY_DEVICE;
    return {
      seededRightTabs: rec.seededRightTabs,
      keptCoreTabs: rec.keptCoreTabs,
      startupSeeded: rec.startupSeeded,
      hasStoredWorkspace: rec.hasStoredWorkspace,
      customizedByPerson: rec.customizedByPerson,
      dismissedTeamTemplates: rec.dismissedTeamTemplates,
      priorSidebars: rec.priorSidebars ?? null,
      openTabs: rec.openTabs,
      activeTab: rec.activeTab ?? null,
      lastAppliedTabsAt: rec.lastAppliedTabsAt ?? null,
      ribbonOrder: rec.ribbonOrder,
      ribbonHidden: rec.ribbonHidden,
      statusBarOrder: rec.statusBarOrder,
      migratedLegacyWidth: rec.migratedLegacyWidth,
    };
  };

  const writeDevice = async (patch: Record<string, unknown>, actor: Speaker = caller) => {
    await actor.call(saveDeviceState, patch as never);
  };

  const currentTextWidth = (): ResolvedTextWidth => resolveTextWidth(context, activeNoteWidth);

  const syncTextWidthVisuals = (emit = false) => {
    const leafResult = host?.refreshLeafWidths?.(() => null);
    if (leafResult) activeNoteWidth = leafResult.activeNoteWidth;
    const resolved = currentTextWidth();
    if (isActiveDeviceWidth(resolved)) host?.applyDeviceWidth?.(resolved.pixels);
    else host?.applyDeviceWidth?.(null);
    textWidthShow?.({ words: `${resolved.pixels} px` });
    statusBar.refresh();
    if (emit) context.emit(textWidthChangedSignal, resolved);
    return resolved;
  };

  const applyWidthScale = async (scale: number, scope: "device" | "person" | "team" = "device", actor: Speaker = caller) => {
    const pixels = scaleToPixels(clampScale(scale));
    await actor.call(updateSettings, { set: { [settingTextWidthDefault.id]: pixels }, for: scope });
    return syncTextWidthVisuals(true);
  };

  const statusBar = createStatusBarHost({
    context,
    host,
    ui,
    customOrder: () => readDevice().statusBarOrder,
    sliderFor: id => id !== statusTextWidth.id ? undefined : {
      resolved: currentTextWidth(),
      onPreview: value => {
        host?.applyDeviceWidth?.(scaleToPixels(clampScale(value)));
      },
      onCommit: value => {
        void Promise.resolve(applyWidthScale(value, "device")).catch(err => ui?.host.report(err, ui.here));
      },
      onReset: () => {
        void Promise.resolve(caller.call(resetTextWidth, { scope: "device" })).catch(err => ui?.host.report(err, ui.here));
      },
    },
    onPress: id => {
      if (id === statusTextWidth.id) {
        void Promise.resolve(caller.call(resetTextWidth, { scope: "device" })).catch(err => ui?.host.report(err, ui.here));
        return true;
      }
      return false;
    },
  });

  const checkGuards = async () => {
    if (host?.isDragging?.()) throw new Refusal("drag-in-progress", applyTeamLayout.refuses!["drag-in-progress"]!);
    if (host?.hasUnsavedDraft?.()) throw new Refusal("unsaved-draft", applyTeamLayout.refuses!["unsaved-draft"]!);
    await host?.saveEditors?.();
  };

  const syncRibbon = () => {
    const dev = readDevice();
    host?.applyRibbonPrefs?.(dev.ribbonOrder, dev.ribbonHidden);
  };

  const runStartupList = async (entries: readonly StartupEntry[]): Promise<string[]> => {
    const opened: string[] = [];
    for (const entry of entries) {
      if (!validStartupEntry(entry)) continue;
      if (await host?.openStartupEntry?.(entry)) opened.push(entry.target);
    }
    return opened;
  };

  const flushTabHandoff = async (actor: Speaker = caller) => {
    if (!host?.getOpenMarkdownTabs) return;
    const raw = host.getOpenMarkdownTabs();
    const isPrivate = (path: string) => host.isPrivatePath?.(path) ?? false;
    const clean = sanitizeTabPaths(raw.paths, raw.active, isPrivate, 40);
    const key = handoffKey(context.me, context.device);
    const prev = context.get(tabHandoff, key);
    if (prev && JSON.stringify(prev.paths) === JSON.stringify(clean.paths) && (prev.active ?? null) === clean.active) return;
    await actor.call(saveTabHandoff, {
      deviceName: host.deviceName ?? context.device,
      form: desktop ? "computer" : "phone",
      paths: [...clean.paths],
      active: clean.active,
    });
  };

  const recordLiveTabs = () => {
    if (!host?.getOpenMarkdownTabs) return;
    const raw = host.getOpenMarkdownTabs();
    const prev = readDevice();
    if (JSON.stringify(prev.openTabs) === JSON.stringify(raw.paths) && prev.activeTab === raw.active) return;
    void writeDevice({ openTabs: raw.paths.slice(0, 40), activeTab: raw.active }).catch(() => {});
  };

  const applySidebarDefaults = async (force = false, actor: Speaker = caller): Promise<{ closedCoreTabs: number; addedOrbitTabs: number }> => {
    const dev = force ? { ...readDevice(), seededRightTabs: [], keptCoreTabs: [] } : readDevice();
    const closedTypes = closedCoreTabs(dev.keptCoreTabs);
    const registered = new Set(host?.registeredViews?.() ?? []);
    const orbitTabs = DEFAULT_RIGHT_TABS.filter(type => registered.size === 0 || registered.has(type));
    const rightTypes = host?.rightSidebarTypes?.() ?? [];
    const otherTypes = host?.otherLeafTypes?.() ?? [];
    const closedCoreCount = host?.closeRightLeaves?.(closedTypes, orbitTabs) ?? 0;

    let addedOrbitTabs = 0;
    const seeded = [...dev.seededRightTabs];
    if (force || !dev.hasStoredWorkspace) {
      for (const type of orbitTabs) {
        const plan = planDefaultRightTab(type, seeded, rightTypes, otherTypes);
        if (plan.seed === "add" && await host?.seedRightLeaf?.(type)) addedOrbitTabs += 1;
        if (plan.seed !== "done" && !seeded.includes(type)) seeded.push(type);
      }
    }
    await writeDevice({
      seededRightTabs: seeded,
      ...(force ? { keptCoreTabs: [] } : {}),
    }, actor);
    return { closedCoreTabs: closedCoreCount, addedOrbitTabs };
  };

  const stopWays = context.items(ways, items => {
    allWays = items;
    syncRibbon();
  });
  const stopWidthSetting = context.settings([settingTextWidthDefault], () => {
    syncTextWidthVisuals(false);
  });
  const stopSideGuard = host?.guardSideLeaf?.((type, side, options) => refusesSideLeaf(type, side, options, readDevice().keptCoreTabs));
  const stopMenus = host?.bindContextMenus?.(
    (target, about) => collectMenuEntries({
      ways: allWays,
      target,
      about,
      may: (op, input) => caller.may(op, input),
      invoke: (way, input, event) => {
        void (async () => {
          try {
            const press = ui?.pressed(event);
            await caller.call(way.data.invokes, input ?? {}, press ? { press } : undefined);
          } catch (error) {
            ui?.host.report(error, ui.here);
          }
        })();
      },
    }),
    () => ui?.host.language.peek() ?? "zh",
  );
  const stopWatch = host?.watchWorkspace?.({
    onLayoutChange: () => {
      recordLiveTabs();
      const rightTypes = host.rightSidebarTypes?.() ?? [];
      const dev = readDevice();
      const kept = keptAfterLayout(dev.keptCoreTabs, rightTypes);
      if (kept.length !== dev.keptCoreTabs.length) void writeDevice({ keptCoreTabs: kept }).catch(() => {});
      syncTextWidthVisuals(false);
    },
    onActiveLeafChange: (type, inRight) => {
      if (type) {
        const dev = readDevice();
        const kept = keptAfterActive(dev.keptCoreTabs, type, inRight);
        if (kept.length !== dev.keptCoreTabs.length) void writeDevice({ keptCoreTabs: kept }).catch(() => {});
      }
      syncTextWidthVisuals(false);
    },
    onNoteWidthChange: () => { syncTextWidthVisuals(false); },
    onIdleBlur: () => { void flushTabHandoff().catch(() => {}); },
  });

  context.hear(leaving, async (_value, actor) => { await flushTabHandoff(actor); });

  context.defer(() => {
    stopWays();
    stopWidthSetting();
    stopSideGuard?.();
    stopMenus?.();
    stopWatch?.();
    statusBar.dispose();
    host?.clearWidths?.();
  });

  let bootDone = false;
  const runBoot = async (actor: Speaker) => {
    if (bootDone || context.signal.aborted) return;
    bootDone = true;
    const dev0 = readDevice();
    const storedWorkspace = dev0.hasStoredWorkspace || Boolean(await host?.hasStoredWorkspace?.());
    if (storedWorkspace !== dev0.hasStoredWorkspace) await writeDevice({ hasStoredWorkspace: storedWorkspace }, actor);

    if (!dev0.migratedLegacyWidth && host?.readLegacyTextWidth) {
      const legacy = host.readLegacyTextWidth();
      if (legacy !== null && resolveTextWidth(context).fallbackSource === "normal") {
        await applyWidthScale(legacy, "device", actor);
      }
      await writeDevice({ migratedLegacyWidth: true }, actor);
    }

    syncTextWidthVisuals(false);
    syncRibbon();

    if (desktop && !storedWorkspace) await applySidebarDefaults(false, actor);

    const ownStartup = context.get(startupConfig, personStartupKey(context.me))?.entries ?? [];
    if (ownStartup.length) await runStartupList(ownStartup);
    if (!storedWorkspace && !readDevice().startupSeeded && context.workspace.kind === "team") {
      const teamStartup = context.get(startupConfig, "team")?.entries ?? [];
      if (teamStartup.length) await runStartupList(teamStartup);
      await writeDevice({ startupSeeded: true }, actor);
    }
  };
  context.work.once("layout-boot", "now", runBoot);

  const listOffers = (): TeamOffer[] => {
    if (context.workspace.kind !== "team") return [];
    const dismissed = new Set(readDevice().dismissedTeamTemplates);
    return [...context.all(teamTemplate)]
      .filter(row => !dismissed.has(row.id))
      .map(row => ({
        id: row.id,
        revision: row.$.revision,
        note: row.note ?? null,
        digest: row.digest,
        publishedBy: row.publishedBy ?? null,
        publishedAt: row.publishedAt ?? null,
        hasSidebars: Boolean(row.sidebars),
        startupCount: row.startupViews.length,
      }));
  };

  const listPendingTabs = () => {
    const lastApplied = readDevice().lastAppliedTabsAt ?? "";
    return [...context.all(tabHandoff)]
      .filter(row => row.person === context.me && row.device !== context.device && row.paths.length > 0 && (!lastApplied || (row.savedAt ?? "") > lastApplied))
      .map(row => ({
        snapshotKey: row.key,
        fromDevice: row.device,
        fromDeviceName: row.deviceName,
        paths: [...row.paths],
        active: row.active ?? null,
        savedAt: row.savedAt ?? null,
      }));
  };

  return {
    operations: {
      applyTeamLayout: {
        run: async (input, turn) => {
          if (!desktop) throw new Refusal("phone-unsupported", applyTeamLayout.refuses!["phone-unsupported"]!);
          const templates = [...context.all(teamTemplate)];
          if (!templates.length) throw new Refusal("no-template", applyTeamLayout.refuses!["no-template"]!);
          let chosen = input.templateId ? templates.find(row => row.id === input.templateId) : undefined;
          if (!chosen) {
            if (templates.length > 1) throw new Refusal("multiple-offers", applyTeamLayout.refuses!["multiple-offers"]!);
            chosen = templates[0];
          }
          if (!chosen) throw new Refusal("no-template", applyTeamLayout.refuses!["no-template"]!);
          await checkGuards();
          const currentLayout = host?.getWorkspaceLayout?.() ?? null;
          const backup = currentLayout ? captureSidebars(currentLayout, true) : null;
          if (backup) await writeDevice({ priorSidebars: backup }, turn);
          if (chosen.sidebars && currentLayout && host?.changeWorkspaceLayout) {
            const nextLayout = applyTeamToLayout(currentLayout, chosen.sidebars, {
              ...(input.preserveOwnSizes !== undefined ? { preserveOwnSizes: input.preserveOwnSizes } : {}),
              ...(input.preserveKeptCoreTabs !== undefined ? { preserveKeptCoreTabs: input.preserveKeptCoreTabs } : {}),
              keptCoreTabs: readDevice().keptCoreTabs,
            });
            await host.changeWorkspaceLayout(nextLayout);
          }
          const startupOpened = input.openTeamStartup && chosen.startupViews.length
            ? (await runStartupList(chosen.startupViews)).length
            : 0;
          const dismissed = [...new Set([...readDevice().dismissedTeamTemplates, chosen.id])];
          await writeDevice({ dismissedTeamTemplates: dismissed }, turn);
          return { applied: true, templateId: chosen.id, backupSaved: Boolean(backup), startupOpened };
        },
      },

      deleteTeamLayout: (tx, input) => {
        const existing = tx.get(teamTemplate, input.id);
        if (!existing) throw new Refusal("missing-template", deleteTeamLayout.refuses!["missing-template"]!);
        if (existing.digest !== input.expectedDigest) {
          throw new Refusal("changed-since-seen", deleteTeamLayout.refuses!["changed-since-seen"]!);
        }
        tx.delete(teamTemplate, input.id);
        return { deleted: true };
      },

      dismissTeamLayout: (tx, input) => {
        const existing = tx.get(deviceState, context.device);
        const current = existing?.dismissedTeamTemplates ?? [];
        const dismissedTeamTemplates = current.includes(input.templateId) ? current : [...current, input.templateId];
        if (existing) tx.change(deviceState, context.device, { dismissedTeamTemplates, customizedByPerson: true });
        else tx.create(deviceState, { ...EMPTY_DEVICE, dismissedTeamTemplates, customizedByPerson: true }, { key: context.device });
        return { acknowledged: true };
      },

      listDeviceTabs: () => ({ snapshots: listPendingTabs() }),

      listTeamLayouts: () => ({
        offers: listOffers(),
        dismissedIds: [...readDevice().dismissedTeamTemplates],
        canRestorePrevious: Boolean(readDevice().priorSidebars),
      }),

      openDeviceTabs: {
        run: async (input, turn) => {
          const record = context.get(tabHandoff, input.snapshotKey);
          if (!record) throw new Refusal("missing-snapshot", openDeviceTabs.refuses!["missing-snapshot"]!);
          const mode = input.mode ?? "append";
          if (mode === "replace") await checkGuards();
          const result = host?.openMarkdownTabs
            ? await host.openMarkdownTabs(record.paths, record.active ?? null, mode)
            : { opened: record.paths.length, skippedMissing: 0 };
          await writeDevice({ lastAppliedTabsAt: record.savedAt ?? new Date(context.now()).toISOString() }, turn);
          return result;
        },
      },

      openStartupViews: {
        run: async input => {
          const key = input.scope === "team" ? "team" : personStartupKey(context.me);
          const entries = context.get(startupConfig, key)?.entries ?? [];
          const opened = await runStartupList(entries);
          return { opened };
        },
      },

      publishTeamLayout: (tx, input) => {
        if (hasGhostLeaf(input.sidebars)) throw new Refusal("ghost-leaf", publishTeamLayout.refuses!["ghost-leaf"]!);
        const startupViews = input.startupViews ?? [];
        const digestValue = snapshotDigest(input.sidebars, startupViews);
        const id = input.id ?? `offer-${context.device}-${context.now()}-${++publishSerial}`;
        const values = {
          sidebars: input.sidebars,
          startupViews,
          ...(input.note !== undefined ? { note: input.note } : {}),
          digest: digestValue,
          publishedBy: context.me,
          publishedAt: tx.now,
        };
        if (tx.get(teamTemplate, id)) tx.change(teamTemplate, id, values);
        else tx.create(teamTemplate, values, { key: id });
        return { published: true, id, digest: digestValue };
      },

      resetSidebarDefaults: {
        run: async (_input, turn) => applySidebarDefaults(true, turn),
      },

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
          if (currentLayout && host?.changeWorkspaceLayout) {
            await host.changeWorkspaceLayout(restoreExactSidebars(currentLayout, backup));
          }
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
        const values = {
          person: context.me,
          device: context.device,
          deviceName: input.deviceName,
          form: input.form,
          paths: [...input.paths],
          active: input.active ?? null,
          savedAt: tx.now,
        };
        if (tx.get(tabHandoff, key)) tx.change(tabHandoff, key, values);
        else tx.create(tabHandoff, values, { key });
        return { saved: true };
      },

      setRibbonPrefs: (tx, input) => {
        const existing = tx.get(deviceState, context.device);
        if (existing) tx.change(deviceState, context.device, { ribbonOrder: input.order, ribbonHidden: input.hidden });
        else tx.create(deviceState, { ...EMPTY_DEVICE, ribbonOrder: input.order, ribbonHidden: input.hidden }, { key: context.device });
        host?.applyRibbonPrefs?.(input.order, input.hidden);
        const ordered = orderRibbonEntries(allWays, input.order, input.hidden);
        return { visibleCount: ordered.length };
      },

      setStartupViews: (tx, input) => {
        for (const entry of input.entries) {
          if (!validStartupEntry(entry)) throw new Refusal("invalid-entry", setStartupViews.refuses!["invalid-entry"]!);
        }
        const owner = input.scope === "team" ? "team" : personStartupKey(context.me);
        const existing = tx.get(startupConfig, owner);
        if (existing) tx.change(startupConfig, owner, { entries: input.entries });
        else tx.create(startupConfig, { entries: input.entries }, { key: owner });
        return { count: input.entries.length };
      },

      setTextWidth: {
        run: async (input, turn) => {
          const current = currentTextWidth();
          const nextScale = input.pixels !== undefined
            ? pixelsToScale(input.pixels)
            : input.value !== undefined
              ? clampScale(input.value)
              : input.delta !== undefined
                ? clampScale(current.fallbackValue + input.delta)
                : current.fallbackValue;
          return applyWidthScale(nextScale, "device", turn);
        },
      },

      status: () => {
        const snap = statusBar.snapshot();
        const dev = readDevice();
        const visibleRibbon = orderRibbonEntries(allWays, dev.ribbonOrder, dev.ribbonHidden);
        return {
          textWidth: currentTextWidth(),
          pendingTeamOfferCount: listOffers().length,
          canRestorePreviousSidebars: Boolean(dev.priorSidebars),
          pendingTabCount: listPendingTabs().length,
          ribbonCount: visibleRibbon.length,
          statusVisibleCount: snap.visible.length,
          statusOverflowCount: snap.overflow.length,
          statusHiddenCount: snap.hiddenCount,
          visibleIds: snap.visible.map(entry => entry.id),
          overflowIds: snap.overflow.map(entry => entry.id),
        };
      },
    },
    gives: {
      [dialogOffers.id]: drawLayoutOffers(context.device),
      [statusTextWidth.id]: (stay: Stay, show: (state: { readonly words: string; readonly tone?: "quiet" | "attention" }) => void) => {
        textWidthShow = show;
        const resolved = currentTextWidth();
        show({ words: `${resolved.pixels} px` });
        const cleanup = () => { if (textWidthShow === show) textWidthShow = null; };
        stay.leaving(cleanup);
        return cleanup;
      },
    },
  };
});
