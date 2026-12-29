import {
  applyVaultSnapshot, deviceRules, deviceState, dialogHistory, hookDegradedSignal, importRules, markKind, panes, places,
  snapshots, splitHost, splitModule, switchSection, updateRules, vaultRules, viewAgent,
  type AgentItemKind, type ItemDecorationProvider, type PaneConfig, type PaneId, type PlaceEntry,
  type SplitHostAdapter,
} from "../../contracts/split.ts";
import { digest, files, filesChanged, implement, key, Refusal, type Context, type Files, type Service } from "../../kernel/index.ts";
import { screens, type Screens } from "../../ui/index.ts";
import { LEGACY_VAULT_RULES_FILE, SplitEngine } from "./engine.ts";
import { takeoverLegacyRules } from "./legacy.ts";
import { canKeepCatchAll, outermostPaths, resolveNewItemFolder } from "./panes.ts";
import { renameInGlobRules, renamePathPrefix } from "./rules.ts";
import { revealKey } from "./tree.ts";
import { mountHistoryDialog, mountPaneManager, mountSplitView, statusSettingsLines } from "./view.ts";

function optionalService<T>(context: Context, svc: Service<T>): T | undefined {
  if (!context.has(svc)) return undefined;
  try {
    return context.use(svc);
  } catch {
    return undefined;
  }
}

export default implement(splitModule, async context => {
  const vaultFiles = optionalService<Files>(context, files);
  const host = optionalService<SplitHostAdapter>(context, splitHost);
  const engine = new SplitEngine(context, vaultFiles, host);

  if (host) {
    for (const health of host.hookHealth) {
      if (health.status === "degraded") {
        context.emit(hookDegradedSignal, { group: health.group, missing: health.missing });
      }
    }
  }

  const iconicProvider: ItemDecorationProvider = {
    priority: 20,
    decorate: (path, isFolder) => host?.iconicDecoration?.(path, isFolder) ?? null,
    subscribe: changed => host?.subscribeIconic?.(changed) ?? (() => {}),
  };

  const paneKey = key("pane");

  const watchChanged = <C extends Parameters<Context["live"]>[0]>(
    col: C,
    reason: "panes" | "rules" | "place" | "kind" | "unified" | "scope",
  ) => {
    let primed = false;
    const stop = context.live(col, {}, (_rows, change) => {
      if (!primed) { primed = true; return; }
      const changedKeys = "all" in change ? [] : [...change.came, ...change.changed, ...change.went].map(String);
      engine.notify(reason, changedKeys.length ? changedKeys : "all");
    });
    context.defer(stop);
  };
  watchChanged(panes, "panes");
  watchChanged(places, "place");
  watchChanged(vaultRules, "rules");
  watchChanged(deviceRules, "rules");
  watchChanged(deviceState, "unified");

  const readLegacy = async () => {
    const file = LEGACY_VAULT_RULES_FILE;
    const text = host?.readLegacyRules ? await host.readLegacyRules()
      : vaultFiles?.get(file) ? await vaultFiles.read(file) : null;
    return text === null ? null : takeoverLegacyRules(text).patterns;
  };
  const refreshRules = () => context.work.once("legacy", "soon", async caller => {
    const patterns = await readLegacy() ?? [];
    engine.pendingLegacy = undefined;
    if (context.get(vaultRules, "default")?.legacy?.source !== digest(JSON.stringify(patterns))) {
      await caller.call(importRules, { patterns });
    }
  });
  if (host?.watchLegacyRules) context.defer(host.watchLegacyRules(refreshRules));
  const initial = await readLegacy();
  if (initial && context.get(vaultRules, "default")?.legacy?.source !== digest(JSON.stringify(initial))) {
    engine.pendingLegacy = initial;
  }

  context.hear(filesChanged, async (change, caller) => {
    for (const file of change.files) {
      engine.classifier.forgetPath(file.path);
      if (file.path === LEGACY_VAULT_RULES_FILE) refreshRules();
    }

    for (const moved of change.moved) {
      engine.classifier.forgetPath(moved.from);
      engine.classifier.forgetPath(moved.to);

      const dState = engine.readDeviceState(context);
      for (const [paneId, scope] of Object.entries(dState.scope)) {
        if (!scope) continue;
        const nextScope = renamePathPrefix(scope, moved.from, moved.to);
        if (nextScope && nextScope !== scope) {
          await caller.call(splitModule.operations.scopePane, { pane: paneId as PaneId, folder: nextScope });
        }
      }

      const dRules = engine.readDeviceRules(context);
      const renamedDevicePatterns = renameInGlobRules(dRules.patterns, moved.from, moved.to);
      if (renamedDevicePatterns) {
        await caller.call(splitModule.operations.updateRules, { scope: "device", patterns: [...renamedDevicePatterns] });
      }

      if (moved.origin.is !== "carrier") {
        const vRules = engine.readVaultRules(context);
        const renamedVaultPatterns = renameInGlobRules(vRules.patterns, moved.from, moved.to);
        if (renamedVaultPatterns) {
          await caller.call(splitModule.operations.updateRules, { scope: "vault", patterns: [...renamedVaultPatterns] });
        }
        const existingPlace = context.get(places, moved.from);
        if (existingPlace?.section) {
          await caller.call(splitModule.operations.switchSection, { paths: [moved.to], section: existingPlace.section, scope: "vault" });
        }
      }
    }

    if (change.files.length || change.moved.length) {
      const touched = [
        ...change.files.map(f => f.path),
        ...change.moved.flatMap(m => [m.from, m.to]),
      ];
      engine.notify("place", touched);
    }
  });

  return {
    async alarms(caller) {
      if (engine.pendingLegacy) {
        await caller.call(importRules, { patterns: [...engine.pendingLegacy] });
        engine.pendingLegacy = undefined;
      }
    },
    guard: {
      may(asked) {
        if (asked.operation === markKind) {
          if (!engine.resolve(context).hasAgentPane) {
            return { yes: false, code: "no-agent-pane", says: splitModule.operations.markKind.refuses!["no-agent-pane"]! };
          }
        }
        if (asked.operation === switchSection) {
          const input = asked.input as { readonly section?: string } | undefined;
          if (input?.section === "agent" && !engine.resolve(context).hasAgentPane) {
            return { yes: false, code: "no-agent-pane", says: splitModule.operations.switchSection.refuses!["no-agent-pane"]! };
          }
        }
        return { yes: true };
      },
      sees() { return true; },
    },

    operations: {
      applyVaultSnapshot(tx, { snapshot }) {
        const rec = tx.get(snapshots, snapshot);
        if (!rec) throw new Refusal("missing", { zh: "找不到该分区快照。", en: "Split snapshot not found." });

        const existingPanes = tx.get(panes, "default");
        if (existingPanes) {
          const removed = existingPanes.panes.filter(old => !rec.panes.some(n => n.id === old.id));
          tx.change(panes, "default", {
            panes: {
              ...(removed.length ? { remove: removed } : {}),
              add: [...rec.panes],
              order: [...rec.panes],
            },
          });
        } else {
          tx.create(panes, { panes: [...rec.panes] }, { key: "default" });
        }

        for (const existing of [...tx.all(places)]) {
          if (!Object.hasOwn(rec.vaultPlaces, existing.path)) {
            tx.change(places, existing.path, { section: null, kind: null });
          }
        }
        for (const [path, entry] of Object.entries(rec.vaultPlaces)) {
          const existing = tx.get(places, path);
          if (existing) tx.change(places, path, entry);
          else tx.create(places, entry, { key: path });
        }

        const existingVR = tx.get(vaultRules, "default");
        if (existingVR) tx.change(vaultRules, "default", { patterns: [...rec.vaultPatterns] });
        else tx.create(vaultRules, { patterns: [...rec.vaultPatterns], hiddenExceptions: [] }, { key: "default" });

        engine.markDirty();
        return { restored: true };
      },

      check({ path }, eye) {
        const findings: { id: string; fine: boolean; says: { zh: string; en: string } }[] = [];
        if (path) {
          const info = engine.inspect(eye, path);
          findings.push({
            id: "path-check",
            fine: info.visible,
            says: info.visible
              ? { zh: `${info.path} 当前显示在 ${info.pane} 栏（${info.section}）。`, en: `${info.path} is visible in pane ${info.pane} (${info.section}).` }
              : { zh: `${info.path} 属于 ${info.pane} 栏，但被 ${info.hiddenBy} 隐藏。`, en: `${info.path} belongs to pane ${info.pane}, hidden by ${info.hiddenBy}.` },
          });
        } else {
          const snap = engine.snapshot(eye);
          findings.push({
            id: "split-active",
            fine: snap.active,
            says: snap.active
              ? { zh: `分栏视图已开启，共 ${snap.resolved.visible.length} 个可见分栏。`, en: `Split view is active with ${snap.resolved.visible.length} visible panes.` }
              : { zh: "分栏视图当前为单列表模式。", en: "Split view is currently in single-list mode." },
          });
        }
        return { findings };
      },

      createInPane: {
        async run({ pane, kind, folder, name }) {
          const resolved = engine.resolve(context);
          const dState = engine.readDeviceState(context);
          const targetPane = pane
            ? (resolved.visible.find(p => p.id === pane) ?? resolved.visible.find(p => p.id === resolved.catchAllId)!)
            : resolved.visible.find(p => p.id === resolved.catchAllId)!;
          const targetFolder = resolveNewItemFolder({
            ...(folder !== undefined ? { requestedFolder: folder } : {}),
            activeScope: dState.scope[targetPane.id] ?? null,
            paneFolders: targetPane.folders,
            archiveFolder: "Archive",
            configDir: engine.configDir(),
            isProtected: p => engine.isProtected(p),
            allowVaultRoot: context.workspace.kind === "solo",
            ...(context.workspace.kind === "team" && host?.currentMemberFolder ? { currentMemberFolder: host.currentMemberFolder } : {}),
          });
          const itemName = (name?.trim() || (kind === "note" ? "Untitled.md" : "Untitled")).replace(/^\/+|\/+$/g, "");
          const fullName = kind === "note" && !itemName.includes(".") ? `${itemName}.md` : itemName;
          const outPath = targetFolder ? `${targetFolder}/${fullName}` : fullName;
          if (host?.createFile) {
            const created = await host.createFile(outPath, kind);
            return { path: created, pane: targetPane.id };
          }
          if (kind === "note" && vaultFiles) {
            await vaultFiles.write(outPath, null, "");
          }
          return { path: outPath, pane: targetPane.id };
        },
      },

      createSnapshot(tx, { name }) {
        const data = engine.snapshotFrom(tx, name);
        const snapshot = tx.create(snapshots, data);
        return { snapshot };
      },

      expandAll({ pane, collapsed }, eye) {
        const resolved = engine.resolve(eye);
        const target = pane && resolved.visible.some(p => p.id === pane) ? pane : resolved.catchAllId;
        const snap = engine.snapshot(eye);
        const listing = snap.listings.find(l => l.pane.id === target);
        const affected = listing ? listing.rows.filter(r => r.folder).length : 0;
        engine.notify("scope", "all");
        void collapsed;
        return { pane: target, affected };
      },

      focusMemberFolder(_input, eye) {
        if (context.workspace.kind !== "team") return { folder: null, collapsedOthers: 0 };
        const memberRoot = host?.memberRoot?.replace(/^\/+|\/+$/g, "");
        const current = host?.currentMemberFolder?.replace(/^\/+|\/+$/g, "") ?? null;
        if (!memberRoot || !current) return { folder: current, collapsedOthers: 0 };
        const prefix = `${memberRoot}/`;
        const siblings = new Set<string>();
        for (const file of engine.allFiles()) {
          if (file.path.startsWith(prefix)) {
            const sub = file.path.slice(prefix.length).split("/")[0];
            if (sub) {
              const full = `${memberRoot}/${sub}`;
              if (full.toLowerCase() !== current.toLowerCase()) siblings.add(full);
            }
          }
        }
        void eye;
        return { folder: current, collapsedOthers: siblings.size };
      },

      importRules(tx, { patterns }) {
        if (patterns.some(r => engine.isPrivate(r.pattern.replace(/^\/+/, "")))) {
          throw new Refusal("private-in-vault", updateRules.refuses!["private-in-vault"]!);
        }
        const legacy = { source: digest(JSON.stringify(patterns)), patterns };
        if (tx.get(vaultRules, "default")) tx.change(vaultRules, "default", { legacy });
        else tx.create(vaultRules, { patterns: [], hiddenExceptions: [], legacy }, { key: "default" });
        engine.markDirty();
        return {};
      },

      inspectPath({ path }, eye) {
        const info = engine.inspect(eye, path);
        return {
          path: info.path,
          exists: info.exists,
          section: info.section,
          kind: info.kind,
          pane: info.pane,
          visible: info.visible,
          hiddenBy: info.hiddenBy,
          summary: engine.formatReason(info),
        };
      },

      listHistory({ limit }, eye) {
        const cap = limit ?? 50;
        const dRules = engine.readDeviceRules(eye);
        const snaps = engine.allSnapshots(eye);
        const combined = [
          ...dRules.history.map(entry => ({
            id: entry.id,
            source: "device-rule" as const,
            at: entry.at,
            summary: entry.summary.en,
            undoable: true,
          })),
          ...snaps.map(snap => ({
            id: snap.key,
            source: "snapshot" as const,
            at: Date.parse(snap.$.made.at) || 0,
            summary: snap.name,
            undoable: false,
          })),
        ].sort((a, b) => b.at - a.at);
        return {
          entries: combined.slice(0, cap),
          hasMore: combined.length > cap,
        };
      },

      listPanes({ includeHidden }, eye) {
        const resolved = engine.resolve(eye);
        const dState = engine.readDeviceState(eye);
        const list = includeHidden ? resolved.all : resolved.visible;
        return {
          panes: list.map(pane => ({
            pane,
            collapsed: Boolean(dState.collapsed[pane.id]),
            activeScope: dState.scope[pane.id] ?? null,
            forcedVisible: resolved.forcedVisible === pane.id,
          })),
          catchAll: resolved.catchAllId,
          hasAgentPane: resolved.hasAgentPane,
        };
      },

      markKind(tx, { paths, kind, marked, scope }) {
        const resolved = engine.resolve(tx);
        if (!resolved.hasAgentPane) {
          throw new Refusal("no-agent-pane", splitModule.operations.markKind.refuses!["no-agent-pane"]!);
        }
        const targetScope = scope ?? engine.defaultMoveScope();
        const collapsedPaths = outermostPaths(paths);
        if (targetScope === "vault" && collapsedPaths.some(p => engine.isPrivate(p))) {
          throw new Refusal("private-in-vault", splitModule.operations.markKind.refuses!["private-in-vault"]!);
        }
        const shouldMark = marked ?? true;

        if (targetScope === "device") {
          const rec = engine.ensureDeviceRules(tx);
          const nextPlaces: Record<string, PlaceEntry> = { ...rec.places };
          for (const path of collapsedPaths) {
            const prev = nextPlaces[path] ?? {};
            if (shouldMark) {
              nextPlaces[path] = { ...prev, kind };
            } else {
              const cleaned: PlaceEntry = prev.section ? { section: prev.section } : {};
              if (cleaned.section) nextPlaces[path] = cleaned;
              else delete nextPlaces[path];
            }
          }
          const history = engine.pushDeviceHistory(tx, {
            zh: `本机修改 ${collapsedPaths.length} 项的 ${kind === "record" ? "Agent 日志" : "Agent 笔记"}标记`,
            en: `Device toggle ${kind === "record" ? "Agent log" : "Agent note"} on ${collapsedPaths.length} item(s)`,
          }, rec);
          tx.change(deviceRules, context.device, { places: nextPlaces, history });
        } else {
          for (const path of collapsedPaths) {
            const existing = tx.get(places, path);
            if (shouldMark) {
              if (existing) tx.change(places, path, { kind });
              else tx.create(places, { kind }, { key: path });
            } else if (existing) {
              tx.change(places, path, { kind: null });
            }
          }
        }
        engine.markDirty();
        return { updated: collapsedPaths };
      },

      moveDeviceRulesToVault: {
        async run(_input, caller) {
          const dRec = engine.readDeviceRules(caller);
          const allDevicePaths = Object.keys(dRec.places);
          if (allDevicePaths.some(p => engine.isPrivate(p)) || dRec.patterns.some(r => engine.isPrivate(r.pattern.replace(/^\/+/, "")))) {
            throw new Refusal("private-in-vault", splitModule.operations.moveDeviceRulesToVault.refuses!["private-in-vault"]!);
          }
          const vRec = engine.readVaultRules(caller);
          const mergedPatterns = [...vRec.patterns, ...dRec.patterns];
          await caller.call(updateRules, {
            scope: "vault",
            patterns: mergedPatterns,
            places: { ...dRec.places },
          });
          await caller.call(updateRules, {
            scope: "device",
            patterns: [],
            places: {},
            clearPlaces: true,
          });
          return { patterns: mergedPatterns.length, places: allDevicePaths.length };
        },
      },

      async openAgent() {
        const ui = optionalService<Screens>(context, screens);
        if (ui) {
          await ui.open(viewAgent);
          return { shown: true };
        }
        return { shown: engine.resolve(context).hasAgentPane };
      },

      async openHistory() {
        const ui = optionalService<Screens>(context, screens);
        if (ui) {
          await ui.open(dialogHistory);
          return { opened: true };
        }
        return { opened: false };
      },

      restoreSnapshot: {
        async run({ snapshot }, caller) {
          const rec = caller.get(snapshots, snapshot);
          if (!rec) throw new Refusal("missing", { zh: "找不到该分区快照。", en: "Split snapshot not found." });
          await caller.call(applyVaultSnapshot, { snapshot });
          await caller.call(updateRules, {
            scope: "device",
            patterns: [...rec.devicePatterns],
            places: { ...rec.devicePlaces },
            clearPlaces: true,
          });
          return { restored: true };
        },
      },

      async reveal({ path }) {
        const info = engine.inspect(context, path);
        const dState = engine.readDeviceState(context);
        const scope = dState.scope[info.pane] ?? null;
        const scopeCleared = Boolean(scope && info.path !== scope && !info.path.startsWith(`${scope}/`));
        const kindRevealed: AgentItemKind | null = info.hiddenBy === "collapsed-kind" ? info.kind : null;
        if (host?.revealNative) {
          await host.revealNative(info.path);
        }
        return { revealed: info.exists, pane: info.pane, scopeCleared, kindRevealed };
      },

      scopePane(tx, { pane, folder }) {
        const rec = engine.ensureDeviceState(tx);
        tx.change(deviceState, context.device, { scope: { ...rec.scope, [pane]: folder } });
        engine.markDirty();
        return { pane, folder };
      },

      setSort(tx, { pane, sortOrder, newestFirst }) {
        const rec = engine.ensureDeviceState(tx);
        const nextNewest = newestFirst ?? rec.newestFirst[pane] ?? true;
        tx.change(deviceState, context.device, {
          sortOrder: { ...rec.sortOrder, [pane]: sortOrder },
          newestFirst: { ...rec.newestFirst, [pane]: nextNewest },
        });
        engine.markDirty();
        return { pane, sortOrder, newestFirst: nextNewest };
      },

      status(_input, eye) {
        const snap = engine.snapshot(eye);
        const degradedHooks = (host?.hookHealth ?? []).filter(h => h.status === "degraded").map(h => h.group);
        return {
          active: snap.active,
          unified: snap.unified,
          paneCount: snap.resolved.visible.length,
          humanCount: snap.stats.humanCount,
          agentCount: snap.stats.agentCount,
          logCount: snap.stats.logCount,
          agentNoteCount: snap.stats.agentNoteCount,
          hiddenCount: snap.stats.hiddenCount,
          degradedHooks,
        };
      },

      switchSection(tx, { paths, section, scope }) {
        const resolved = engine.resolve(tx);
        if (section === "agent" && !resolved.hasAgentPane) {
          throw new Refusal("no-agent-pane", splitModule.operations.switchSection.refuses!["no-agent-pane"]!);
        }
        const targetScope = scope ?? engine.defaultMoveScope();
        const collapsedPaths = outermostPaths(paths);
        if (targetScope === "vault" && collapsedPaths.some(p => engine.isPrivate(p))) {
          throw new Refusal("private-in-vault", splitModule.operations.switchSection.refuses!["private-in-vault"]!);
        }

        if (targetScope === "device") {
          const rec = engine.ensureDeviceRules(tx);
          const nextPlaces: Record<string, PlaceEntry> = { ...rec.places };
          for (const path of collapsedPaths) {
            nextPlaces[path] = { ...(nextPlaces[path] ?? {}), section };
          }
          const history = engine.pushDeviceHistory(tx, {
            zh: `本机将 ${collapsedPaths.length} 项切换到${section === "agent" ? " Agent 分区" : "人工分区"}`,
            en: `Device switch ${collapsedPaths.length} item(s) to ${section}`,
          }, rec);
          tx.change(deviceRules, context.device, { places: nextPlaces, history });
        } else {
          for (const path of collapsedPaths) {
            const existing = tx.get(places, path);
            if (existing) tx.change(places, path, { section });
            else tx.create(places, { section }, { key: path });
          }
        }
        engine.markDirty();
        return { updated: collapsedPaths };
      },

      toggleKindVisibility(tx, { kind, pane, folder, visible }) {
        const rec = engine.ensureDeviceState(tx);
        const key = revealKey(kind, pane ?? null, folder ?? null);
        const current = new Set(rec.reveals);
        const nextVisible = visible ?? !current.has(key);
        if (nextVisible) current.add(key);
        else current.delete(key);
        tx.change(deviceState, context.device, { reveals: [...current] });
        engine.markDirty();
        return { visible: nextVisible };
      },

      togglePane(tx, { pane, collapsed, weight }) {
        const rec = engine.ensureDeviceState(tx);
        const nextCollapsed = collapsed ?? !rec.collapsed[pane];
        const nextWeights = weight !== undefined ? { ...rec.weights, [pane]: weight } : rec.weights;
        tx.change(deviceState, context.device, {
          collapsed: { ...rec.collapsed, [pane]: nextCollapsed },
          weights: nextWeights,
        });
        engine.markDirty();
        return { pane, collapsed: nextCollapsed };
      },

      toggleUnified(tx, { unified }) {
        const rec = engine.ensureDeviceState(tx);
        const next = unified ?? !rec.unified;
        tx.change(deviceState, context.device, { unified: next });
        engine.markDirty();
        return { unified: next };
      },

      undoDeviceChange(tx, { entryId }) {
        const rec = engine.ensureDeviceRules(tx);
        if (!rec.history.length) return { undone: false, entryId: null };
        const idx = entryId ? rec.history.findIndex(e => e.id === entryId) : rec.history.length - 1;
        if (idx < 0) return { undone: false, entryId: null };
        const target = rec.history[idx]!;
        const remaining = [...rec.history.slice(0, idx), ...rec.history.slice(idx + 1)];
        const placesPatch: Record<string, PlaceEntry | null> = {};
        for (const existingPath of Object.keys(rec.places)) {
          if (!Object.hasOwn(target.beforePlaces, existingPath)) placesPatch[existingPath] = null;
        }
        for (const [k, v] of Object.entries(target.beforePlaces)) placesPatch[k] = v;
        tx.change(deviceRules, context.device, {
          places: placesPatch,
          patterns: [...target.beforePatterns],
          hiddenExceptions: [...target.beforeHiddenExceptions],
          history: remaining,
        });
        engine.markDirty();
        return { undone: true, entryId: target.id };
      },

      updatePane(tx, { action, pane, name, section, folders, order, scope }) {
        const current = [...engine.readConfiguredPanes(tx)];

        if ((action === "hide" || action === "show") && scope === "device" && pane) {
          const dState = engine.ensureDeviceState(tx);
          const localHidden: Record<string, boolean> = { ...dState.localHidden, [pane]: action === "hide" };
          if (action === "hide" && !canKeepCatchAll(current, localHidden)) {
            throw new Refusal("last-catch-all", splitModule.operations.updatePane.refuses!["last-catch-all"]!);
          }
          tx.change(deviceState, context.device, { localHidden });
          engine.markDirty();
          return { panes: current };
        }

        const localHidden = engine.readDeviceState(tx).localHidden;

        let next: PaneConfig[] = current.map(p => ({ ...p }));
        if (action === "create") {
          const id = tx.fresh(paneKey);
          const paneName = name ?? { zh: "新建分栏", en: "New pane" };
          next.push({
            id,
            name: paneName,
            section: section ?? "human",
            folders: folders ?? [],
            order: next.length,
            hidden: false,
            catchAll: false,
          });
        } else if (action === "update" && pane) {
          next = next.map(p => p.id === pane ? {
            ...p,
            ...(name ? { name } : {}),
            ...(section ? { section } : {}),
            ...(folders ? { folders } : {}),
          } : p);
        } else if (action === "reorder" && order) {
          const rank = new Map(order.map((id, i) => [id, i]));
          next = next.map(p => ({ ...p, order: rank.get(p.id) ?? p.order }));
          next.sort((a, b) => a.order - b.order);
        } else if (action === "hide" && pane) {
          next = next.map(p => p.id === pane ? { ...p, hidden: true, catchAll: false } : p);
          if (!canKeepCatchAll(next, localHidden)) {
            throw new Refusal("last-catch-all", splitModule.operations.updatePane.refuses!["last-catch-all"]!);
          }
          if (!next.some(p => p.section === "human" && !p.hidden && p.catchAll)) {
            const firstHuman = next.find(p => p.section === "human" && !p.hidden);
            if (firstHuman) firstHuman.catchAll = true;
          }
        } else if (action === "show" && pane) {
          next = next.map(p => p.id === pane ? { ...p, hidden: false } : p);
        } else if (action === "remove" && pane) {
          next = next.filter(p => p.id !== pane);
          if (!canKeepCatchAll(next, localHidden)) {
            throw new Refusal("last-catch-all", splitModule.operations.updatePane.refuses!["last-catch-all"]!);
          }
          if (!next.some(p => p.section === "human" && !p.hidden && p.catchAll)) {
            const firstHuman = next.find(p => p.section === "human" && !p.hidden);
            if (firstHuman) firstHuman.catchAll = true;
          }
        } else if (action === "set-catch-all" && pane) {
          const target = next.find(p => p.id === pane && p.section === "human" && !p.hidden && !localHidden[p.id]);
          if (!target) {
            throw new Refusal("last-catch-all", splitModule.operations.updatePane.refuses!["last-catch-all"]!);
          }
          next = next.map(p => ({ ...p, catchAll: p.id === pane }));
        }

        const existing = tx.get(panes, "default");
        if (existing) {
          const removed = existing.panes.filter(old => !next.some(n => n.id === old.id));
          tx.change(panes, "default", {
            panes: {
              ...(removed.length ? { remove: removed } : {}),
              add: next,
              order: next,
            },
          });
        } else {
          tx.create(panes, { panes: next }, { key: "default" });
        }
        engine.markDirty();
        return { panes: next };
      },

      updateRules(tx, { scope, patterns, hiddenExceptions, places: nextPlaces, clearPlaces }) {
        const checked = engine.validatePatterns(patterns);
        if (!checked.ok) {
          throw new Refusal("regex-unsupported", splitModule.operations.updateRules.refuses!["regex-unsupported"]!);
        }

        if (scope === "vault") {
          const placeKeys = nextPlaces ? Object.keys(nextPlaces) : [];
          if (placeKeys.some(p => engine.isPrivate(p)) || patterns.some(r => engine.isPrivate(r.pattern.replace(/^\/+/, "")))) {
            throw new Refusal("private-in-vault", splitModule.operations.updateRules.refuses!["private-in-vault"]!);
          }
          const existing = tx.get(vaultRules, "default");
          if (existing) {
            tx.change(vaultRules, "default", {
              patterns: [...patterns],
              ...(hiddenExceptions !== undefined ? { hiddenExceptions: { add: [...hiddenExceptions] } } : {}),
            });
          } else {
            tx.create(vaultRules, {
              patterns: [...patterns],
              hiddenExceptions: hiddenExceptions ? [...hiddenExceptions] : [],
            }, { key: "default" });
          }
          if (nextPlaces) {
            for (const [path, entry] of Object.entries(nextPlaces)) {
              const row = tx.get(places, path);
              if (row) tx.change(places, path, entry);
              else tx.create(places, entry, { key: path });
            }
          }
        } else {
          const rec = engine.ensureDeviceRules(tx);
          const history = engine.pushDeviceHistory(tx, { zh: "保存本机分区规则", en: "Save device section rules" }, rec);
          let placesPatch: Record<string, PlaceEntry | null> | undefined;
          if (nextPlaces !== undefined || clearPlaces) {
            placesPatch = {};
            if (clearPlaces) {
              for (const existingPath of Object.keys(rec.places)) {
                if (!nextPlaces || !Object.hasOwn(nextPlaces, existingPath)) placesPatch[existingPath] = null;
              }
            }
            if (nextPlaces) {
              for (const [k, v] of Object.entries(nextPlaces)) placesPatch[k] = v;
            }
          }
          tx.change(deviceRules, context.device, {
            patterns: [...patterns],
            ...(hiddenExceptions !== undefined ? { hiddenExceptions: [...hiddenExceptions] } : {}),
            ...(placesPatch !== undefined ? { places: placesPatch } : {}),
            history,
          });
        }
        engine.markDirty();
        return { count: patterns.length };
      },
    },

    gives: {
      "split.view": (screen, stay) => mountSplitView(screen, stay, engine),
      "split-explorer-agent": (screen, stay) => mountSplitView(screen, stay, engine, "agent"),
      "split-explorer-middle": (screen, stay) => mountSplitView(screen, stay, engine, "middle"),
      "split-explorer-pane": (screen, stay) => {
        const pane = (screen.input as { readonly pane?: PaneId } | undefined)?.pane;
        mountSplitView(screen, stay, engine, pane);
      },
      "split.pane-manager": (screen, stay) => mountPaneManager(screen, stay, engine),
      "split.history-dialog": (screen, stay) => mountHistoryDialog(screen, stay, engine),
      "split.status-summary": statusSettingsLines(engine),
      "split.iconic": iconicProvider,
    },
  };
});
