import {
  restoreSnapshot, restoreStep, deviceRules, deviceState, dialogHistory, followPaths, importRules, markKind, panes, places,
  snapshots, splitHost, splitModule, switchSection, updateRules, vaultRules, togglePane,
  settingShowHidden, settingHiddenExceptions, settingLayout,
  type PaneConfig, type PlaceEntry,
  type SplitHostAdapter,
} from "../../contracts/split.ts";
import { digest, files, filesChanged, implement, key, Refusal, type Tx, type Of, type Speaker, type Context, type Files, type Service } from "../../kernel/index.ts";
import { screens, type Screens } from "../../ui/index.ts";
import { LEGACY_VAULT_RULES_FILE, SplitEngine } from "./engine.ts";
import { takeoverLegacyRules } from "./legacy.ts";
import { canKeepCatchAll, outermostPaths, resolveNewItemFolder } from "./panes.ts";
import { follow, promotedPlaces, replaceMap, savePanes, savePlaces } from "./records.ts";
import { hiddenVisibility, revealKey } from "./hidden.ts";
import { mountSidebar } from "./sidebar.ts";
import { mountHistoryDialog, mountPaneManager, statusSettingsLines } from "./view.ts";

function optionalService<T>(context: Context, svc: Service<T>): T | undefined {
  return context.has(svc) ? context.use(svc) : undefined;
}

export default implement(splitModule, async context => {
  const vaultFiles = optionalService<Files>(context, files);
  const host = optionalService<SplitHostAdapter>(context, splitHost);
  const engine = new SplitEngine(context, vaultFiles, host);

  const paneKey = key("pane"), choiceKey = key("choice");
  const dots = host?.dots;
  let hidden: ReturnType<NonNullable<typeof dots>> | undefined;
  const syncDots = () => {
    if (!dots) return;
    context.work.once("dots", "idle", async () => {
      await hidden?.stop();
      hidden = undefined;
      if (context.signal.aborted || !context.setting(settingShowHidden) || context.setting(settingLayout) === "single") return;
      const rules = engine.hiddenRules(context);
      hidden = dots(path => hiddenVisibility(path, rules, engine.configDir(), true).shown, error => context.use(screens).host.report(error));
    });
  };
  context.defer(() => hidden?.stop());
  context.defer(context.settings([settingShowHidden, settingHiddenExceptions, settingLayout], syncDots));

  const watchChanged = <C extends Parameters<Context["live"]>[0]>(
    col: C,
    reason: "panes" | "rules" | "place" | "kind" | "unified" | "scope",
  ) => {
    let primed = false;
    const stop = context.live(col, {}, (_rows, change) => {
      if (!primed) { primed = true; return; }
      if (reason === "rules" || reason === "place") engine.markDirty();
      if (reason === "rules") syncDots();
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
    const seen = context.get(deviceState, context.device)?.legacySource;
    if (text === null && !seen) return undefined;
    const { patterns } = takeoverLegacyRules(text ?? "");
    return digest(JSON.stringify(patterns)) === seen ? undefined : patterns;
  };
  const importLegacy = async (caller: Speaker) => {
    const patterns = engine.pendingLegacy;
    if (!patterns) return;
    if (context.get(vaultRules, "default")?.legacy?.source !== digest(JSON.stringify(patterns))) {
      await caller.call(importRules, { scope: "vault", patterns });
    }
    await caller.call(importRules, { scope: "device", patterns });
    engine.pendingLegacy = undefined;
    engine.markDirty();
  };
  const refreshRules = () => context.work.once("legacy", "soon", async caller => {
    engine.pendingLegacy = await readLegacy();
    await importLegacy(caller);
  });
  if (host?.watchLegacyRules) context.defer(host.watchLegacyRules(refreshRules));
  engine.pendingLegacy = await readLegacy();
  if (host?.explorer && context.has(screens)) mountSidebar(engine, context.use(screens), host.explorer);
  if (host?.watchMeta) context.defer(host.watchMeta(path => {
    engine.classifier.forgetPath(path);
    engine.notify("place", [path]);
  }));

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
    const updated = outermostPaths(input.paths);
    const devicePlaces = engine.readDeviceRules(tx).places;
    const ownMark = "kind" in input && updated.some(path => devicePlaces[path]?.kind);
    const scope = input.scope ?? (ownMark ? "device" : engine.defaultMoveScope());
    if (!updated.length) throw new Refusal("missing", { zh: "请先选择文件。", en: "Select at least one file." });
    if (scope === "vault" && updated.some(path => engine.isPrivate(path))) {
      throw new Refusal("private-in-vault", switchSection.refuses!["private-in-vault"]!);
    }
    engine.syncClassifier(tx);
    const local = scope === "device" ? engine.ensureDeviceRules(tx) : null;
    const patch: Record<string, PlaceEntry | null> = {};
    const choice = tx.fresh(choiceKey);
    for (const path of updated) {
      const folder = vaultFiles?.get(path)?.folder ?? false;
      const old = local ? local.places[path] : tx.get(places, path);
      const before: PlaceEntry = { ...(old?.section && { section: old.section }), ...(old?.kind && { kind: old.kind }) };
      const prior = { choice, before }, next = { ...before };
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
      else if (before.kind !== next.kind || before.section !== next.section) {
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
      await context.work.run({ keys: ["legacy"], from: caller }, async turn => {
        if (!engine.pendingLegacy && context.get(deviceState, context.device)?.legacySource) engine.pendingLegacy = await readLegacy();
        await importLegacy(turn);
      });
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

      createInPane: {
        async run({ pane, kind, folder, name }) {
          const resolved = engine.resolve(context);
          const dState = engine.readDeviceState(context);
          engine.syncClassifier(context);
          const owner = (path: string) => resolved.paneFor(path, engine.classifier.sectionOf(path, true), true);
          const target = pane ?? (folder ? owner(folder) : resolved.catchAllId);
          const targetPane = resolved.visible.find(p => p.id === target) ?? resolved.visible.find(p => p.id === resolved.catchAllId)!;
          const targetFolder = resolveNewItemFolder({
            ...(folder !== undefined ? { requestedFolder: folder } : {}),
            activeScope: dState.scope[targetPane.id] ?? null,
            paneFolders: targetPane.folders,
            archiveFolder: "Archive",
            configDir: engine.configDir(),
            isProtected: p => engine.isStoreRoot(p) || engine.isProtected(p) || !vaultFiles?.get(p)?.folder || owner(p) !== targetPane.id,
            fallback: () => engine.topFolders(),
            allowVaultRoot: !folder && targetPane.id === resolved.catchAllId && context.workspace.kind === "solo",
            ...(context.workspace.kind === "team" && host?.currentMemberFolder ? { currentMemberFolder: host.currentMemberFolder } : {}),
          });
          if (targetFolder === null) throw new Refusal("missing", {
            zh: "请先在这一栏选择可写的文件夹。", en: "Choose a writable folder in this pane first.",
          });
          const itemName = name?.trim() || "Untitled";
          if (/[/\\]/.test(itemName) || itemName === "." || itemName === "..") {
            throw new Refusal("invalid", { zh: "请输入文件名而不是路径。", en: "Enter a name, not a path." });
          }
          const prefix = targetFolder ? targetFolder + "/" : "";
          const suffix = kind === "note" && !itemName.includes(".") ? ".md" : "";
          let outPath = prefix + itemName + suffix;
          if (!name?.trim()) {
            for (let n = 1; vaultFiles?.get(outPath); n++) outPath = prefix + itemName + " " + n + suffix;
          }
          if (host?.createFile) return { path: await host.createFile(outPath, kind), pane: targetPane.id };
          if (kind !== "note" || !vaultFiles || vaultFiles.get(outPath) || !await vaultFiles.write(outPath, null, "")) {
            throw new Refusal("conflict", { zh: "未能新建，请检查名称。", en: "Cannot create this item. Check its name." });
          }
          return { path: outPath, pane: targetPane.id };
        },
      },

      createSnapshot(tx, { name }) {
        const data = engine.snapshotFrom(tx, name?.trim() || tx.now.slice(0, 16).replace("T", " "));
        const snapshot = tx.create(snapshots, data);
        return { snapshot };
      },

      followPaths(tx, { scope, moves }) {
        if (scope === "vault" && moves.some(m => engine.isPrivate(m.to))) {
          throw new Refusal("private-in-vault", updateRules.refuses!["private-in-vault"]!);
        }
        follow(engine, tx, scope, moves);
        engine.markDirty();
        return {};
      },

      importRules(tx, { patterns, scope }) {
        if (scope === "device") {
          engine.ensureDeviceState(tx);
          tx.change(deviceState, context.device, { legacySource: digest(JSON.stringify(patterns)) });
          return {};
        }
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
        const snaps = [...eye.all(snapshots)];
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
            at: snap.$.made.at ? Date.parse(snap.$.made.at) : 0,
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
        if (local && (!latest?.at || local.at >= Date.parse(latest.at))) return undoLocal(tx);
        if (latest?.by?.person === tx.by.person && latest.device === context.device) {
          let undone = false;
          for (const row of [...tx.all(places)]) {
            if (!row.prior || row.$.last.act !== latest.act || tx.wrote(places, row.path, "prior")?.act !== latest.act) continue;
            if (row.$.open.length) throw new Refusal("conflict", {
              zh: `${row.path} 也在别处改过，本次未撤销。`, en: `${row.path} was also changed elsewhere. Nothing was undone.`,
            });
            tx.change(places, row.path, { section: null, kind: null, ...row.prior.before, prior: null });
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

      scopePane(tx, { pane, folder }) {
        engine.ensureDeviceState(tx);
        tx.change(deviceState, context.device, { scope: { [pane]: folder } });
        return { pane, folder };
      },

      status(_, eye) { return engine.status(eye); },

      switchSection: changePlace,

      toggleKindVisibility(tx, { kind, pane, folder, visible }) {
        const rec = engine.ensureDeviceState(tx);
        const key = revealKey(kind, pane ?? null, folder ?? null);
        const current = new Set(rec.reveals);
        const nextVisible = visible ?? !current.has(key);
        if (nextVisible) current.add(key);
        else current.delete(key);
        tx.change(deviceState, context.device, { reveals: [...current] });
        return { visible: nextVisible };
      },

      togglePane(tx, { pane, collapsed, weight, weights }) {
        const rec = engine.ensureDeviceState(tx);
        const current = Boolean(rec.collapsed[pane]);
        const nextCollapsed = collapsed ?? (weight === undefined && !weights ? !current : current);
        tx.change(deviceState, context.device, {
          collapsed: { [pane]: nextCollapsed },
          ...(weights || weight !== undefined) && { weights: { ...weights, ...weight !== undefined && { [pane]: weight } } },
        });
        return { pane, collapsed: nextCollapsed };
      },

      toggleUnified(tx, { unified }) {
        const rec = engine.ensureDeviceState(tx);
        const next = unified ?? !rec.unified;
        tx.change(deviceState, context.device, { unified: next });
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
          if (next.length >= 8) throw new Refusal("too-many", { zh: "最多可建八栏。", en: "You can have up to eight panes." });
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
        } else if ((action === "hide" || action === "remove") && pane) {
          next = action === "remove" ? next.filter(p => p.id !== pane)
            : next.map(p => p.id === pane ? { ...p, hidden: true, catchAll: false } : p);
          if (!canKeepCatchAll(next, localHidden)) {
            throw new Refusal("last-catch-all", splitModule.operations.updatePane.refuses!["last-catch-all"]!);
          }
          if (!next.some(p => p.section === "human" && !p.hidden && p.catchAll)) {
            const first = next.find(p => p.section === "human" && !p.hidden);
            if (first) first.catchAll = true;
          }
        } else if (action === "show" && pane) {
          next = next.map(p => p.id === pane ? { ...p, hidden: false } : p);
        } else if (action === "set-catch-all" && pane) {
          const target = next.find(p => p.id === pane && p.section === "human" && !p.hidden && !localHidden[p.id]);
          if (!target) {
            throw new Refusal("last-catch-all", splitModule.operations.updatePane.refuses!["last-catch-all"]!);
          }
          next = next.map(p => ({ ...p, catchAll: p.id === pane }));
        }

        if (folders && (action === "update" || action === "create")) {
          const owner = action === "create" ? next.at(-1) : next.find(p => p.id === pane);
          const assigned = new Set(folders.map(f => f.path.toLowerCase()));
          next = next.map(p => p === owner || p.section !== owner?.section ? p : {
            ...p, folders: p.folders.filter(f => !assigned.has(f.path.toLowerCase())),
          });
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
              ...(hiddenExceptions !== undefined ? { hiddenExceptions: { remove: existing.hiddenExceptions, add: hiddenExceptions, order: hiddenExceptions } } : {}),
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
          const placesPatch = clearPlaces ? replaceMap(rec.places, nextPlaces ?? {}) : nextPlaces;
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
      "split.pane-manager": (screen, stay) => mountPaneManager(screen, stay, engine),
      "split.history-dialog": (screen, stay) => mountHistoryDialog(screen, stay, engine),
      "split.status-summary": statusSettingsLines(Boolean(dots)),
    },
  };
});
