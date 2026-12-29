import {
  restoreSnapshot, restoreStep, deviceRules, deviceState, dialogHistory, hookDegradedSignal, followPaths, importRules, markKind, panes, places,
  snapshots, splitHost, splitModule, switchSection, updateRules, vaultRules, togglePane,
  type AgentItemKind, type ItemDecorationProvider, type PaneConfig, type PaneId, type PlaceEntry,
  type SplitHostAdapter,
} from "../../contracts/split.ts";
import { digest, files, filesChanged, implement, key, Refusal, type Tx, type Of, type Context, type Files, type Service } from "../../kernel/index.ts";
import { screens, type Screens } from "../../ui/index.ts";
import { LEGACY_VAULT_RULES_FILE, SplitEngine } from "./engine.ts";
import { takeoverLegacyRules } from "./legacy.ts";
import { canKeepCatchAll, outermostPaths, resolveNewItemFolder } from "./panes.ts";
import { follow, promotedPlaces, replaceMap, savePanes, savePlaces } from "./records.ts";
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

    if (change.moved.length) {
      engine.classifier.invalidate();
      const moves = change.moved.map(({ from, to }) => ({ from, to }));
      const shared = moves.filter((m, i) => change.moved[i]!.origin.is !== "carrier" && !engine.isPrivate(m.to));
      if (shared.length) await caller.call(followPaths, { scope: "vault", moves: shared });
      await caller.call(followPaths, { scope: "device", moves });
      await caller.call(followPaths, { scope: "state", moves });
    }

    if (change.files.length || change.moved.length) {
      const touched = [
        ...change.files.map(f => f.path),
        ...change.moved.flatMap(m => [m.from, m.to]),
      ];
      engine.notify("place", touched);
    }
  });

  const undoLocal = (tx: Tx, entryId?: string) => {
    const rec = engine.readDeviceRules(tx);
    const target = rec.history.at(-1);
    if (!target || (entryId && target.id !== entryId)) {
      throw new Refusal("stale", { zh: "只能撤销最近一次本机修改。", en: "Only the latest device change can be undone." });
    }
    tx.change(deviceRules, context.device, {
      places: replaceMap(rec.places, target.beforePlaces), patterns: target.beforePatterns,
      hiddenExceptions: target.beforeHiddenExceptions, history: rec.history.slice(0, -1),
    });
    engine.markDirty();
    return { undone: true, entryId: target.id };
  };

  const changePlace = (tx: Tx, input: Of<typeof switchSection.input> | Of<typeof markKind.input>) => {
    const scope = input.scope ?? engine.defaultMoveScope();
    const updated = outermostPaths(input.paths);
    if (!updated.length) throw new Refusal("missing", { zh: "请先选择文件。", en: "Select at least one file." });
    if (scope === "vault" && updated.some(path => engine.isPrivate(path))) {
      throw new Refusal("private-in-vault", switchSection.refuses!["private-in-vault"]!);
    }
    engine.syncClassifier(tx);
    const local = scope === "device" ? engine.ensureDeviceRules(tx) : null;
    const patch: Record<string, PlaceEntry | null> = {};
    for (const path of updated) {
      const folder = vaultFiles?.get(path)?.folder ?? false;
      const old = local ? local.places[path] : tx.get(places, path);
      const prior: PlaceEntry = { ...(old?.section && { section: old.section }), ...(old?.kind && { kind: old.kind }) };
      const next = { ...prior };
      const blocked = (why: string) => new Refusal("stronger-rule", {
        zh: `${path} 由${why}决定，请先修改该规则。`, en: `${path} is controlled by ${why}. Change that rule first.`,
      });
      if ("section" in input) {
        const { section, reason } = engine.classifier.explainSection(path, folder);
        if (input.section !== section) {
          if (reason.by === "store-root") throw blocked(reason.root);
          if (reason.by === "property" && context.workspace.kind !== "team") throw blocked(reason.key);
          if (!local && (reason.by === "place" || reason.by === "glob") && reason.scope === "device") throw blocked("device rules");
        }
        next.section = input.section;
      } else {
        const { kind, reason } = engine.classifier.explainKind(path, folder);
        if (!local && (reason.by === "place" || reason.by === "glob") && reason.scope === "device") throw blocked("device rules");
        if (input.kind === "inherit") delete next.kind;
        else next.kind = input.marked === false || (input.marked === undefined && kind === input.kind) ? "ordinary" : input.kind;
      }
      if (local) patch[path] = next.section || next.kind ? next : null;
      else if (!old) tx.create(places, { ...next, prior }, { key: path });
      else if (prior.kind !== next.kind || prior.section !== next.section) {
        tx.change(places, path, { ...next, kind: next.kind ?? null, prior });
      }
    }
    if (local) {
      const what = "section" in input ? switchSection.name : markKind.name;
      tx.change(deviceRules, context.device, { places: patch, history: engine.pushDeviceHistory(tx, what, local) });
    }
    engine.markDirty();
    return { updated };
  };

  return {
    async alarms(caller) {
      const pending = context.get(deviceState, context.device)?.pending;
      if (pending) await caller.call(restoreSnapshot, { snapshot: pending.snapshot });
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
          const input = asked.input as Of<typeof markKind.input> | undefined;
          if (input?.marked && input.paths?.length) {
            engine.syncClassifier(context);
            const wanted = input.kind === "ordinary" ? null : input.kind;
            const fits = input.paths.some(path => {
              const { kind, reason } = engine.classifier.explainKind(path, vaultFiles?.get(path)?.folder);
              return wanted === "inherit" ? reason.by === "place" : kind !== wanted;
            });
            if (!fits) return { yes: false, code: "unchanged", says: { zh: "无需修改标记。", en: "The mark is already set." } };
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
      restoreStep(tx, { snapshot, stage }) {
        const rec = tx.need(snapshots, snapshot);
        const id = context.device;
        const state = tx.get(deviceState, id);
        const pending = state?.pending;
        if (stage === "begin" && !pending) {
          const token = tx.fresh(key("restore"));
          engine.ensureDeviceState(tx);
          tx.change(deviceState, id, { pending: { token, snapshot } });
          return { token };
        }
        if (!pending || pending.snapshot !== snapshot) {
          throw new Refusal("stale", { zh: "请先完成当前的快照恢复。", en: "Finish the current snapshot restore first." });
        }
        if (stage === "vault") {
          savePanes(tx, rec.panes);
          savePlaces(tx, rec.vaultPlaces, true);
          const old = tx.get(vaultRules, "default");
          if (old) tx.change(vaultRules, "default", {
            patterns: rec.vaultPatterns,
            ...(rec.vaultHidden && { hiddenExceptions: { remove: old.hiddenExceptions, add: rec.vaultHidden, order: rec.vaultHidden } }),
          });
          else tx.create(vaultRules, { patterns: rec.vaultPatterns, hiddenExceptions: rec.vaultHidden ?? [] }, { key: "default" });
        } else if (stage === "rules") {
          const old = engine.ensureDeviceRules(tx);
          tx.change(deviceRules, id, {
            patterns: rec.devicePatterns, places: replaceMap(old.places, rec.devicePlaces),
            hiddenExceptions: rec.deviceHidden ?? old.hiddenExceptions,
          });
        } else if (stage === "finish") {
          const layout = rec.layout;
          tx.change(deviceState, id, {
            pending: null,
            ...(layout && {
              unified: layout.unified, reveals: layout.reveals,
              localHidden: replaceMap(state.localHidden, layout.localHidden),
              collapsed: replaceMap(state.collapsed, layout.collapsed),
              scope: replaceMap(state.scope, layout.scope),
              weights: replaceMap(state.weights, layout.weights),
              sortOrder: replaceMap(state.sortOrder, layout.sortOrder),
              newestFirst: replaceMap(state.newestFirst, layout.newestFirst),
            }),
          });
        }
        engine.markDirty();
        return { token: pending.token };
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
        const data = engine.snapshotFrom(tx, name?.trim() || tx.now.slice(0, 16).replace("T", " "));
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

      followPaths(tx, { scope, moves }) {
        if (scope === "vault" && moves.some(m => engine.isPrivate(m.to))) {
          throw new Refusal("private-in-vault", updateRules.refuses!["private-in-vault"]!);
        }
        follow(engine, tx, scope, moves);
        engine.markDirty();
        return {};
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
            undoable: entry === dRules.history.at(-1),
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

      markKind: changePlace,

      moveDeviceRulesToVault: {
        async run(_input, caller) {
          const dRec = engine.readDeviceRules(caller);
          const allDevicePaths = Object.keys(dRec.places);
          if (allDevicePaths.some(p => engine.isPrivate(p)) || dRec.patterns.some(r => engine.isPrivate(r.pattern.replace(/^\/+/, "")))) {
            throw new Refusal("private-in-vault", splitModule.operations.moveDeviceRulesToVault.refuses!["private-in-vault"]!);
          }
          const vRec = engine.readVaultRules(caller);
          const already = dRec.patterns.length && JSON.stringify(vRec.patterns.slice(-dRec.patterns.length)) === JSON.stringify(dRec.patterns);
          const mergedPatterns = already ? vRec.patterns : [...vRec.patterns, ...dRec.patterns];
          const revision = caller.get(deviceRules, context.device)?.$.revision;
          await caller.call(updateRules, {
            scope: "vault",
            patterns: mergedPatterns,
            places: promotedPlaces(engine, dRec.places, dRec.patterns),
          });
          await caller.call(updateRules, {
            scope: "device",
            patterns: [],
            places: {},
            clearPlaces: true,
          }, revision ? { expect: revision } : {});
          return { patterns: mergedPatterns.length, places: allDevicePaths.length };
        },
      },

      openAgent: {
        async run(_, caller) {
          if (!engine.resolve(caller).hasAgentPane) throw new Refusal("no-agent-pane", markKind.refuses!["no-agent-pane"]!);
          await caller.call(togglePane, { pane: "agent", collapsed: false });
          return { shown: host?.showExplorer ? await host.showExplorer() : true };
        },
      },

      openFolderPicker({ path }) {
        if (!host?.moveActiveFile?.(path)) throw new Refusal("missing", { zh: "请先打开要移动的笔记。", en: "Open the note to move first." });
        return { opened: true };
      },

      undoLastChange(tx) {
        const latest = context.newest(places);
        const local = engine.readDeviceRules(tx).history.at(-1);
        if (local && (!latest || local.at >= Date.parse(latest.at))) return undoLocal(tx);
        if (latest && latest.by.person === tx.by.person && latest.device === context.device) {
          let undone = false;
          for (const row of [...tx.all(places)]) {
            if (!row.prior || row.$.last.act !== latest.act || row.$.open.length ||
              tx.wrote(places, row.path, "prior")?.act !== latest.act) continue;
            tx.change(places, row.path, { section: null, kind: null, ...row.prior, prior: null });
            undone = true;
          }
          if (undone) { engine.markDirty(); return { undone }; }
        }
        throw new Refusal("missing", { zh: "本机没有可撤销的分区修改。", en: "There is no local section change to undo." });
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
          const { token } = (await caller.call(restoreStep, { snapshot, stage: "begin" })).out;
          await caller.call(restoreStep, { snapshot, stage: "vault" }, { key: token });
          await caller.call(restoreStep, { snapshot, stage: "rules" });
          await caller.call(restoreStep, { snapshot, stage: "finish" });
          const notRestored = ["settings", "history", "files", ".split-explorer"];
          if (!rec.layout) notRestored.push("device-layout");
          if (!rec.deviceHidden || !rec.vaultHidden) notRestored.push("hidden-exceptions");
          return { restored: true, notRestored };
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

      switchSection: changePlace,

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

      undoDeviceChange(tx, { entryId }) { return undoLocal(tx, entryId); },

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

        savePanes(tx, next);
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
          if (nextPlaces) savePlaces(tx, nextPlaces);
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
