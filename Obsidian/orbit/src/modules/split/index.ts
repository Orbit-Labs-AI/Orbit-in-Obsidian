import {
  newItemPath, touchesOf, restoreSnapshot, restoreStep, deviceRules, deviceState, dialogHistory, dialogMoveTo, followPaths, importRules, listHost, markKind, panes, places,
  applyLocalRules, snapshots, splitHost, splitModule, switchSection, updatePane, updateRules, vaultRules, toggleKindVisibility, togglePane,
  settingShowHidden, settingHiddenExceptions, settingLayout, toggleUnified, openFiles, whySection,
  type FolderEntry, type ListHost, type PaneConfig, type PlaceEntry,
  type SplitHostAdapter,
} from "../../contracts/split.ts";
import { accessReads, type MayChange } from "../../contracts/access.ts";
import { digest, files, filesChanged, implement, key, Refusal, type Tx, type Of, type Speaker, type Context, type Files, type Service } from "../../kernel/index.ts";
import { pagePrivacy } from "../../contracts/document.ts";
import { policyChanged, transferGuard } from "../../contracts/guard.ts";
import { destinationIn } from "../../shared/home.ts";
import { maintainerRefusal, mergeLines, mergePatterns, privateRefusal, replaceMap, sharedKey, type PlaceWrite } from "./share.ts";
import { asWritten, h, openDialog, pair, screens, SettingItemRow, type Screens } from "../../ui/index.ts";
import { LEGACY_VAULT_RULES_FILE, SplitEngine } from "./engine.ts";
import { previousSplit } from "./old.ts";
import { fileMoves } from "./moves/run.ts";
import { importDifference, legacyUnion, takeoverLegacyRules } from "./legacy.ts";
import { canKeepCatchAll, outermostPaths, resolveNewItemFolder } from "./panes.ts";
import { follow, promotedPlaces } from "./records.ts";
import { hiddenVisibility, protectedPath, revealKey } from "./hidden.ts";
import { revealInPane, watchFinding } from "./find.ts";
import { mountMoveToDialog } from "./move-to.ts";
import { mountSidebar } from "./sidebar.ts";
import { previousTab, mountHistoryDialog, mountPaneManager, historySettingsLines, statusSettingsLines } from "./view.ts";

function optionalService<T>(context: Context, svc: Service<T>): T | undefined {
  return context.has(svc) ? context.use(svc) : undefined;
}

export const splitWithPrivacy = (privacy: typeof pagePrivacy) => implement(splitModule, context => {
  const vaultFiles = optionalService<Files>(context, files);
  const host = optionalService<SplitHostAdapter>(context, splitHost);
  const engine = new SplitEngine(context, vaultFiles, host, privacy);
  const { gate } = engine;
  const { review } = gate;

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
      if (col === places || col === panes || col === vaultRules) {
        gate.onSharedCommit(col.id, change, context.newest(col));
      }
      if (!primed) { primed = true; return; }
      if (reason === "rules" || reason === "place") engine.markDirty();
      if (reason === "rules") syncDots();
      const changedKeys = "all" in change ? [] : [...change.came, ...change.changed, ...change.went].map(String);
      const paths = reason === "place"
        ? changedKeys.map(id => context.get(places, id)?.file).filter((path): path is string => !!path)
        : changedKeys;
      engine.notify(reason, paths.length && paths.length === changedKeys.length ? paths : "all");
    });
    context.defer(stop);
  };
  watchChanged(panes, "panes");
  watchChanged(places, "place");
  watchChanged(vaultRules, "rules");
  watchChanged(deviceRules, "rules");
  watchChanged(deviceState, "unified");

  const team = gate.team;
  let retryOnGrant = false;
  let movesWait = false;

  const takeoverLegacy = async (caller: Speaker) => {
    const state = context.get(deviceState, context.device);
    if (state?.legacySource != null) return;
    const file = LEGACY_VAULT_RULES_FILE;
    const available = !state?.legacyLines && vaultFiles && (vaultFiles.get(file) || await host?.hasLegacyRules?.());
    const text = available ? await vaultFiles.read(file) : null;
    const patterns = state?.legacyLines ?? (text ? takeoverLegacyRules(text).patterns : []);
    const manage = gate.canManage(caller.by);
    engine.localLegacy = manage ? [] : patterns;
    if (manage && patterns.length) await caller.call(importRules, { scope: "vault", patterns });
    if (!state?.legacyLines || manage) await caller.call(importRules, { scope: "device", patterns });
    engine.markDirty();
    engine.notify("rules");
  };
  const sidebar = host?.explorer && context.has(screens) ? mountSidebar(engine, context.use(screens), host.explorer) : undefined;
  if (host?.watchMeta) context.defer(host.watchMeta(path => {
    engine.classifier.forgetPath(path);
    engine.notify("kind", [path]);
  }));
  if (team) context.defer(context.rights(caller => {
    if (movesWait || (retryOnGrant && gate.canManage(caller.by))) context.work.once("legacy", "soon", resume);
  }));
  if (team) context.defer(context.items(accessReads, () => {
    if (movesWait) context.work.once("legacy", "soon", resume);
  }));
  if (team) context.defer(context.items(transferGuard, () => {
    if (movesWait && !gate.waitingForRights) context.work.once("legacy", "soon", resume);
  }));

  type Moves = Of<typeof followPaths.input>["moves"];
  const followChanges = async (caller: Speaker, moves: Moves, shared: Moves, policy = false) => {
    engine.classifier.invalidate();
    try {
      const scopes = policy ? [] as const : ["device", "state", "snapshots"] as const;
      const results = await Promise.allSettled(scopes.map(scope => caller.call(followPaths, { scope, moves })));
      const failures = results.flatMap(r => r.status === "rejected" ? [r.reason] : []);
      if (failures.length) throw new AggregateError(failures, "Could not follow every file rename");
      if ((policy || shared.length) && gate.canManage(caller.by)) {
        try {
          await caller.call(followPaths, { scope: "vault", moves: shared });
        } catch (error) {
          if (error instanceof Refusal && error.code === "privacy-unknown") return;
          throw error;
        }
        if (policy) await caller.call(followPaths, { scope: "state", moves: [] });
      }
    } finally {
      engine.notify("place", policy ? "all" : moves.flatMap(m => [m.from, m.to]));
    }
  };

  const ui = optionalService<Screens>(context, screens);
  const lists = optionalService<ListHost>(context, listHost);
  let actor: Speaker | undefined;
  const actions = ui && {
    get actor() { return actor ??= ui.stay(context.signal); },
    report: (error: unknown) => ui.host.report(error),
  };
  type SectionReason = ReturnType<typeof engine.classifier.explainSection>["reason"];
  const stronger = (path: string, why: string) => new Refusal("stronger-rule", {
    zh: `${path} 由${why}决定，请先修改该规则。`, en: `${path} is controlled by ${why}. Change that rule first.`,
  });
  const sectionBlocked = (path: string, reason: SectionReason, scope: string) => {
    const why = reason.by === "store-root" ? reason.root : reason.by === "property" && !team ? reason.key
      : reason.by === "glob" && reason.scope === "device" && scope !== "device" ? "device rules" : null;
    if (why) throw stronger(path, why);
  };
  const placeScope = (tx: Parameters<typeof engine.readDeviceRules>[0], paths: readonly string[], field: "section" | "kind") =>
    paths.every(path => Boolean(engine.readDeviceRules(tx).places[path]?.[field])) ? "device" : engine.defaultMoveScope();
  const askSection = (caller: Speaker, steps: readonly { readonly from: string; readonly to: string; readonly folder: boolean; readonly section: Of<typeof switchSection.input>["section"] }[]) => {
    engine.syncClassifier(context);
    const devicePlaces = engine.readDeviceRules(context).places;
    const after = (step: (typeof steps)[number]) => {
      const at = engine.classifier.explainSection(step.to, step.folder), from = engine.classifier.explainSection(step.from, step.folder);
      if (at.reason.by === "store-root") return at;
      if (!team && from.reason.by === "property") return from;
      const device = devicePlaces[step.from]?.section ?? devicePlaces[step.to]?.section;
      if (device) return { section: device, reason: { by: "place", scope: "device", path: step.to } as SectionReason };
      if (at.reason.by === "glob" && at.reason.scope === "device") return at;
      const vault = (gate.canManage(caller.by) ? context.get(places, sharedKey(step.from))?.section : undefined) ?? context.get(places, sharedKey(step.to))?.section;
      if (vault) return { section: vault, reason: { by: "place", scope: "vault", path: step.to } as SectionReason };
      if (at.reason.by === "glob") return at;
      return from.reason.by === "property" ? from : at;
    };
    const wanted = steps.filter(step => after(step).section !== step.section);
    for (const section of new Set(wanted.map(step => step.section))) {
      const group = wanted.filter(step => step.section === section);
      const own = group.every(step => Boolean(devicePlaces[step.to]?.section ?? devicePlaces[step.from]?.section));
      const scope = own ? "device" : engine.defaultMoveScope();
      if (scope !== "device" && group.some(step => gate.isShared(step.to)) && !gate.canManage(caller.by)) throw new Refusal(maintainerRefusal.code, maintainerRefusal.says);
      for (const step of group) sectionBlocked(step.to, after(step).reason, scope);
    }
    engine.classifier.invalidate();
  };
  const finding = watchFinding(engine, host, actions);
  const moving = fileMoves(engine, followChanges, actions, askSection);

  if (team) context.hear(policyChanged, async (_, caller) => {
    if (movesWait) context.work.once("legacy", "soon", resume);
    await followChanges(caller, [], [], true);
  });
  context.hear(filesChanged, async (change, caller) => {
    for (const file of change.files) {
      engine.classifier.forgetPath(file.path);
    }
    if (change.moved.length) {
      const moves = change.moved.map(({ from, to }) => ({ from, to }));
      const shared = moves.filter((move, i) => {
        const { origin } = change.moved[i]!;
        if (origin.is !== "carrier") return true;
        return team && (!gate.isShared(move.from) || !gate.isShared(move.to));
      });
      await followChanges(caller, moves, shared);
      await moving.observed(change.moved);
    }
    if (change.files.length) engine.notify("place", change.files.map(f => f.path));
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
    engine.syncClassifier(tx);
    const updated = outermostPaths(input.paths).filter(path =>
      !("section" in input) || engine.classifier.sectionOf(path, vaultFiles?.get(path)?.folder) !== input.section);
    if (!updated.length) throw new Refusal("missing", { zh: "请先选择文件。", en: "Select at least one file." });

    const field = "kind" in input ? "kind" : "section";
    const devicePlaces = engine.readDeviceRules(tx).places;
    const scope = input.scope ?? placeScope(tx, updated, field);
    const what = "section" in input ? switchSection.name : markKind.name;

    const choice = tx.fresh(choiceKey), writes = new Map<string, PlaceWrite>();
    for (const path of updated) {
      const folder = vaultFiles?.get(path)?.folder ?? false;
      const own = devicePlaces[path]?.[field] !== undefined;
      const row = tx.get(places, sharedKey(path));
      const old = own || scope === "device" ? devicePlaces[path] : row;
      const before: PlaceEntry = { ...(old?.section && { section: old.section }), ...(old?.kind && { kind: old.kind }) };
      const keep = row?.alternatives?.filter(r => field === "kind" ? r.section : r.kind);
      const write: PlaceWrite = { prior: { choice, before }, alternatives: keep?.length ? keep : null, resolve: [field],
        ...(own && { clearLocal: field }) };
      if ("section" in input) {
        sectionBlocked(path, engine.classifier.explainSection(path, folder).reason, scope);
        write.section = input.section;
      } else {
        const { kind } = engine.classifier.explainKind(path, folder);
        write.kind = input.kind === "inherit" ? null : input.marked === false || (input.marked === undefined && kind === input.kind) ? "ordinary" : input.kind;
      }
      if (own && !team && input.scope === "vault") throw stronger(path, "device rules");
      writes.set(path, write);
    }
    const { shared } = gate.share(tx, { places: writes, device: scope === "device", history: what });
    engine.markDirty();
    return { updated: shared && team ? updated.filter(p => gate.isShared(p)) : updated };
  };

  async function resume(caller: Speaker) {
    try {
      const pending = context.get(deviceState, context.device)?.pending;
      if (pending) {
        const { snapshot } = pending;
        if (!context.get(snapshots, snapshot)) await caller.call(restoreStep, { snapshot, stage: "finish" });
        else if (gate.canManage(caller.by)) await caller.call(restoreSnapshot, { snapshot });
      }
    } finally {
      retryOnGrant = !gate.canManage(caller.by);
      await takeoverLegacy(caller);
      try {
        await moving.resume(caller);
        movesWait = false;
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        movesWait = error.code === "rights-unknown" || error.code === "not-ready";
      }
      if (team && gate.canManage(caller.by) && !context.get(deviceState, context.device)?.teamMigrated) {
        await followChanges(caller, [], [], true);
      }
    }
  }

  const mayChangeShared = <C extends typeof panes | typeof places | typeof vaultRules>(col: C): MayChange<C> => (change, by) => {
    if (!team) return { yes: true };
    if (!by.maintains) return { yes: false, ...maintainerRefusal };
    const blocked = change.is === "create" ? gate.blockedRecord(col, change.key, change.set)
      : change.is === "restore" ? gate.blockedRecord(col, change.key, change.before)
      : change.is === "change" ? gate.blockedField(col, change.key, change.before, change.field, change.new)
      : false;
    return blocked ? { yes: false, ...privateRefusal } : { yes: true };
  };

  return {
    alarms: caller => context.work.run({ keys: ["legacy"], from: caller }, resume),
    guard: {
      sees: () => true,
      may(asked) {
        if (team) {
          for (const touch of touchesOf(asked)) {
            if (touch.does === "create") gate.checkPath(touch.path);
            else gate.checkPath(destinationIn(touch.path, touch.into), touch.path);
          }
          const op = asked.operation, input = asked.input as { scope?: string; action?: string; stage?: string } | undefined;
          const shared = op === restoreSnapshot || op === splitModule.operations.moveDeviceRulesToVault ||
            op === splitModule.operations.updatePane && !(input?.scope === "device" && (input.action === "hide" || input.action === "show")) ||
            (op === updateRules || op === importRules || op === followPaths) && input?.scope === "vault" ||
            op === restoreStep && (input?.stage === "begin" || input?.stage === "vault");
          if (shared) gate.requireMaintainer(asked.by);
        }
        if (asked.operation === markKind) {
          if (!engine.resolve(context).hasAgentPane) {
            throw new Refusal("no-agent-pane", splitModule.operations.markKind.refuses!["no-agent-pane"]!);
          }
          const input = asked.input as Of<typeof markKind.input> | undefined;
          if (input?.marked && input.paths?.length) {
            engine.syncClassifier(context);
            const wanted = input.kind === "ordinary" ? null : input.kind;
            const fits = input.paths.some(path => {
              const { kind, reason } = engine.classifier.explainKind(path, vaultFiles?.get(path)?.folder);
              return wanted === "inherit" ? reason.by === "place" : kind !== wanted;
            });
            if (!fits) throw new Refusal("unchanged", { zh: "无需修改标记。", en: "The mark is already set." });
          }
        }
        if (asked.operation === switchSection) {
          const input = asked.input as Of<typeof switchSection.input> | undefined;
          if (input?.section === "agent" && !engine.resolve(context).hasAgentPane) {
            throw new Refusal("no-agent-pane", splitModule.operations.switchSection.refuses!["no-agent-pane"]!);
          }
          if (!asked.past && input?.paths?.length) {
            engine.syncClassifier(context);
            if (input.paths.every(p => engine.classifier.sectionOf(p, vaultFiles?.get(p)?.folder) === input.section)) {
              throw new Refusal("unchanged", { zh: "所选项目已在该分区。", en: "The selection is already in that file section." });
            }
          }
        }
        if (asked.operation === toggleKindVisibility && !asked.past) {
          const input = asked.input as Of<typeof toggleKindVisibility.input> | undefined;
          if (input?.folder && input.visible !== undefined) {
            const key = revealKey(input.kind, input.pane ?? null, input.folder);
            const shown = engine.readDeviceState(context).reveals.includes(key);
            if (shown === input.visible || !engine.resolve(context).hasAgentPane) {
              throw new Refusal("unchanged", { zh: "无需更改显示状态。", en: "Visibility would not change." });
            }
          }
        }
        return { yes: true };
      },
    },

    operations: {
      ...previousSplit(engine, host),
      ...moving.operations,
      restoreStep: {
        ...review,
        do(tx, { snapshot, stage }) {
          const rec = tx.get(snapshots, snapshot);
          const id = context.device;
          const state = tx.get(deviceState, id);
          const pending = state?.pending;
          if (!rec) {
            if (stage !== "finish" || pending?.snapshot !== snapshot) {
              throw new Refusal("missing", { zh: "找不到该分区快照。", en: "Split snapshot not found." });
            }
            tx.change(deviceState, id, { pending: null });
            return { token: pending.token };
          }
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
            const placeWrites = new Map<string, PlaceWrite>(
              Object.entries(rec.vaultPlaces).map(([path, entry]) => [path, { section: entry.section ?? null, kind: entry.kind ?? null, prior: null, alternatives: null }]),
            );
            gate.share(tx, {
              panes: { next: rec.panes, settle: "all" },
              places: placeWrites,
              replacePlaces: true,
              rules: {
                patterns: rec.vaultPatterns,
                ...(rec.vaultHidden ? { hiddenExceptions: rec.vaultHidden } : {}),
                alternatives: null,
              },
              skipLocal: true,
            });
          } else if (stage === "rules") {
            const old = engine.ensureDeviceRules(tx);
            const { kept } = gate.partitionDeviceRules({
              places: rec.vaultPlaces, patterns: rec.vaultPatterns, hiddenExceptions: rec.vaultHidden ?? [],
              paneFolders: Object.fromEntries(rec.panes.map(p => [p.id, p.folders])),
            });
            tx.change(deviceRules, id, {
              patterns: mergePatterns(rec.devicePatterns, kept.patterns, true),
              places: replaceMap(old.places, { ...kept.places, ...rec.devicePlaces }),
              hiddenExceptions: mergeLines(kept.hiddenExceptions, rec.deviceHidden ?? old.hiddenExceptions),
              paneFolders: replaceMap(old.paneFolders, kept.paneFolders),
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
      },

      createInPane: {
        async run(input, caller) {
          const { pane, kind, folder, name } = input;
          const resolved = engine.resolve(context);
          const dState = engine.readDeviceState(context);
          engine.syncClassifier(context);
          const owner = (path: string) => resolved.paneFor(path, engine.classifier.sectionOf(path, true), true);
          const target = pane ?? (folder ? owner(folder) : resolved.catchAllId);
          const targetPane = resolved.visible.find(p => p.id === target) ?? resolved.visible.find(p => p.id === resolved.catchAllId)!;
          const memberFolder = context.workspace.kind === "team" ? finding.currentMemberFolder() : undefined;
          const targetFolder = resolveNewItemFolder({
            ...(folder !== undefined ? { requestedFolder: folder } : {}),
            activeScope: dState.scope[targetPane.id] ?? null,
            paneFolders: targetPane.folders,
            archiveFolder: "Archive",
            configDir: engine.configDir(),
            isProtected: p => engine.isStoreRoot(p) || engine.isProtected(p) || !vaultFiles?.get(p)?.folder || owner(p) !== targetPane.id,
            fallback: () => engine.topFolders(),
            allowVaultRoot: !folder && targetPane.id === resolved.catchAllId && context.workspace.kind === "solo",
            ...(memberFolder !== undefined ? { currentMemberFolder: memberFolder } : {}),
          });
          if (targetFolder === null) throw new Refusal("missing", {
            zh: "请先在这一栏选择可写的文件夹。", en: "Choose a writable folder in this pane first.",
          });
          const itemName = name?.trim() || "Untitled";
          if (/[/\\]/.test(itemName) || itemName === "." || itemName === "..") {
            throw new Refusal("invalid", { zh: "请输入文件名而不是路径。", en: "Enter a name, not a path." });
          }
          let outPath = newItemPath(targetFolder, kind, name);
          if (!name?.trim()) {
            for (let n = 1; vaultFiles?.get(outPath); n++) outPath = newItemPath(targetFolder, kind, name, n);
          }
          if (engine.isStoreRoot(outPath) || engine.isProtected(outPath) || protectedPath(outPath, engine.configDir()) ||
              outPath.split("/").some(part => !part || part === "." || part === ".." || /[\\:\x00-\x1f]/.test(part))) {
            throw new Refusal("protected", { zh: "不能在此处新建文件或文件夹。", en: "Files and folders cannot be created here." });
          }
          gate.checkPath(outPath, undefined, caller);
          const may = caller.may(splitModule.operations.createInPane, { ...input, folder: targetFolder, name: outPath.slice(outPath.lastIndexOf("/") + 1) });
          if (!may.yes) throw new Refusal(may.code, may.says);
          if (host?.createFile) return { path: await host.createFile(outPath, kind), pane: targetPane.id };
          if (kind !== "note" || !vaultFiles || vaultFiles.get(outPath) || !await vaultFiles.write(outPath, null, "")) {
            throw new Refusal("conflict", { zh: "未能新建，请检查名称。", en: "Cannot create this item. Check its name." });
          }
          return { path: outPath, pane: targetPane.id };
        },
      },

      createSnapshot(tx, { name }) {
        const data = engine.snapshotFrom(tx, name?.trim() || new Date(tx.now).toLocaleString("sv-SE").slice(0, 16));
        const snapshot = tx.create(snapshots, data);
        return { snapshot };
      },

      expandAll: {
        async run({ pane, open }) {
          const folders = await sidebar?.unfoldAll(pane, open);
          if (folders === undefined) throw new Refusal("missing", { zh: "这一栏现在没有显示在文件列表里。", en: "This pane isn't in the file list now." });
          return { folders };
        },
      },

      followPaths: {
        ...review,
        do(tx, { scope, moves }) {
          if (scope === "vault") gate.requireMaintainer(tx.by);
          follow(engine, tx, scope, moves, !moves.length && tx.via === "automatic");
          engine.markDirty();
          return {};
        },
      },

      importRules: {
        ...review,
        do(tx, { patterns, scope }) {
          if (scope === "device") {
            engine.ensureDeviceState(tx);
            tx.change(deviceState, context.device, { legacySource: gate.canManage(tx.by) ? digest(JSON.stringify(patterns)) : null, legacyLines: patterns });
            return {};
          }
          const rules = tx.get(vaultRules, "default");
          const state = tx.get(deviceState, context.device);
          const current = rules && legacyUnion(rules);
          const before = state?.legacyLines ?? (state?.legacySource === current?.source ? current?.patterns ?? [] : []);
          const legacy = { source: digest(JSON.stringify(patterns)), patterns: importDifference(current, before, patterns) };
          gate.share(tx, { rules: { legacy } });
          engine.markDirty();
          return {};
        },
      },

      applyLocalRules(tx) {
        gate.drainPending(tx);
        engine.markDirty();
        return {};
      },

      openReason({ path }, eye) {
        if (!ui) return { opened: false };
        const info = engine.inspect(eye, path), reason = engine.formatReason(info);
        openDialog(ui.here, ui.host.life, {
          key: `split.open-reason:${info.path}`, title: pair(whySection), start: {}, width: "small",
          draw: () => h(SettingItemRow, { name: asWritten(info.path), notes: [pair(reason)] }),
        });
        return { opened: true };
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
          summary: context.say(engine.formatReason(info)),
        };
      },

      listHistory({ limit }, eye) {
        const cap = limit ?? 50;
        const dRules = engine.readDeviceRules(eye);
        const snaps = [...eye.all(snapshots)];
        const combined = [
          ...moving.history(),
          ...(engine.readDeviceState(eye).oldHistory ?? []).map(entry => ({ ...entry, summary: context.say(entry.summary), source: "device-rule" as const, undoable: false })),
          ...dRules.history.map(entry => ({
            id: entry.id,
            source: "device-rule" as const,
            at: entry.at,
            summary: context.say(entry.summary),
            undoable: entry === dRules.history.at(-1),
          })),
          ...snaps.map(snap => ({
            id: snap.key,
            source: "snapshot" as const,
            at: snap.savedAt ?? (snap.$.made.at ? Date.parse(snap.$.made.at) : 0),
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

      markKind: {
        ...review,
        do: changePlace,
      },

      moveDeviceRulesToVault: {
        async run(_input, caller) {
          gate.requireMaintainer(caller.by);
          const dRec = engine.readDeviceRules(caller);
          const { shared, kept } = gate.partitionDeviceRules(dRec);
          const sharedPlaceCount = Object.keys(shared.places).length;
          const vRec = engine.readVaultRules(caller);
          const already = shared.patterns.length && JSON.stringify(vRec.patterns.slice(-shared.patterns.length)) === JSON.stringify(shared.patterns);
          const mergedPatterns = already ? vRec.patterns : [...vRec.patterns, ...shared.patterns];
          const mergedHidden = [...new Set([...vRec.hiddenExceptions, ...shared.hiddenExceptions])];
          const hasSharedWork = shared.patterns.length || sharedPlaceCount || shared.hiddenExceptions.length || Object.keys(shared.paneFolders).length;
          const revision = caller.get(deviceRules, context.device)?.$.revision;
          if (shared.patterns.length || sharedPlaceCount || shared.hiddenExceptions.length) {
            await caller.call(updateRules, {
              scope: "vault",
              patterns: mergedPatterns,
              ...(shared.hiddenExceptions.length ? { hiddenExceptions: mergedHidden } : {}),
              places: promotedPlaces(engine, shared.places, shared.patterns),
            });
          }
          const paneIds = Object.keys(shared.paneFolders);
          for (const paneId of paneIds) {
            const existingPane = engine.readConfiguredPanes(caller).find(p => p.id === paneId);
            if (!existingPane) continue;
            await caller.call(updatePane, { action: "update", pane: paneId as PaneConfig["id"], folders: existingPane.folders });
          }
          if (hasSharedWork) {
            await caller.call(updateRules, {
              scope: "device",
              patterns: kept.patterns,
              places: kept.places,
              hiddenExceptions: kept.hiddenExceptions,
              paneFolders: kept.paneFolders,
              clearPlaces: true,
            }, revision && !paneIds.length ? { expect: revision } : {});
          }
          return { patterns: mergedPatterns.length, places: sharedPlaceCount };
        },
      },

      openFiles: {
        async run({ pane }, caller) {
          if (engine.readDeviceState(caller).unified) await caller.call(toggleUnified, { unified: false });
          if (engine.resolve(caller).visible.some(p => p.id === pane)) await caller.call(togglePane, { pane, collapsed: false });
          if (!await host?.showExplorer?.()) throw new Refusal("missing", {
            zh: "请先启用 Obsidian 的文件列表。", en: "Enable Files in Obsidian first.",
          });
          ui?.noticeSurface?.("split", "split.explorer", true);
          return { shown: true };
        },
      },

      openAgent: {
        async run(_, caller) {
          if (!engine.resolve(caller).hasAgentPane) throw new Refusal("no-agent-pane", markKind.refuses!["no-agent-pane"]!);
          return (await caller.call(openFiles, { pane: "agent" })).out;
        },
      },

      async openFolderPicker({ path, paths }) {
        const targets = paths?.length ? paths : path ? [path] : [];
        if (!targets.length) throw new Refusal("missing", { zh: "请先选择要移动的文件或文件夹。", en: "Select a file or folder to move first." });
        if (ui) {
          await ui.open(dialogMoveTo, { paths: targets });
          return { opened: true };
        }
        if (!host?.moveActiveFile?.(targets[0]!)) throw new Refusal("missing", { zh: "请先打开要移动的笔记。", en: "Open the note to move first." });
        return { opened: true };
      },

      undoLastChange: {
        ...review,
        do(tx) {
          const choices = [...tx.all(places)].flatMap(row => {
            const prior = row.prior;
            if (!prior || tx.wrote(places, row.path, "prior")?.act !== row.$.last.act) return [];
            if (prior.origin && tx.get(places, prior.origin)?.prior?.choice !== prior.choice) return [];
            const stamp = tx.wrote(places, prior.origin ?? row.path, "prior");
            return stamp?.by?.person === tx.by.person && stamp.device === context.device ? [{ row, prior, stamp }] : [];
          });
          let latest = choices[0];
          for (const choice of choices) if (!latest || choice.stamp.n > latest.stamp.n) latest = choice;
          const local = engine.readDeviceRules(tx).history.at(-1);
          if (local && (!latest?.stamp.at || local.at >= Date.parse(latest.stamp.at))) {
            undoLocal(tx);
            return { undone: true };
          }
          if (latest) {
            const undoMap = new Map<string, PlaceWrite>();
            for (const { row, prior } of choices) {
              if (prior.choice !== latest.prior.choice) continue;
              if (row.$.open.length) throw new Refusal("conflict", {
                zh: `${row.path} 也在别处改过，本次未撤销。`, en: `${row.path} was also changed elsewhere. Nothing was undone.`,
              });
              const path = row.file ?? row.path;
              if (prior.before.section || prior.before.kind) {
                undoMap.set(path, {
                  section: prior.before.section ?? null,
                  kind: prior.before.kind ?? null,
                  prior: null,
                });
              } else {
                undoMap.set(row.path, { retire: true });
              }
            }
            gate.share(tx, { places: undoMap });
            engine.markDirty();
            return { undone: true };
          }
          throw new Refusal("missing", { zh: "本机没有可撤销的分区修改。", en: "There is no local section change to undo." });
        },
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
          gate.requireMaintainer(caller.by);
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

      revealFile: {
        async run({ path }, caller) {
          return revealInPane(engine, caller, host, lists, () => sidebar?.flush() ?? Promise.resolve(), path);
        },
      },

      scopePane(tx, { pane, folder }) {
        engine.ensureDeviceState(tx);
        tx.change(deviceState, context.device, { scope: { [pane]: folder } });
        return { pane, folder };
      },

      setSort(tx, { pane, order }) {
        const { sortOrder } = engine.ensureDeviceState(tx), sorted = pane ? [pane] : engine.readConfiguredPanes(tx).map(p => p.id);
        tx.change(deviceState, context.device, {
          sortOrder: { ...!pane && replaceMap(sortOrder, {}), ...Object.fromEntries(sorted.map(id => [id, order ?? null])) },
        });
        return { sorted };
      },

      status(_, eye) { return engine.status(eye); },

      switchSection: {
        ...review,
        do: changePlace,
      },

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

      updatePane: {
        ...review,
        do(tx, { action, pane, name, section, folders, order, scope }) {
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
          const { shared, publicPanes } = gate.share(tx, { panes: { next, ...(pane && { settle: pane }) }, replacePaneFolders: true });
          engine.markDirty();
          return { panes: shared ? publicPanes! : next };
        },
      },

      updateRules: {
        ...review,
        do(tx, { scope, patterns, hiddenExceptions, places: nextPlaces, paneFolders, clearPlaces }) {
          const checked = engine.validatePatterns(patterns);
          if (!checked.ok) {
            throw new Refusal("regex-unsupported", splitModule.operations.updateRules.refuses!["regex-unsupported"]!);
          }

          if (scope === "vault") {
            const placeWrites = nextPlaces
              ? new Map<string, PlaceWrite>(Object.entries(nextPlaces).map(([path, entry]) => [path, {
                ...(entry.section ? { section: entry.section } : {}),
                ...(entry.kind ? { kind: entry.kind } : {}),
                alternatives: null,
              }]))
              : undefined;
            gate.share(tx, {
              rules: {
                patterns,
                ...(hiddenExceptions !== undefined ? { hiddenExceptions } : {}),
                alternatives: null,
              },
              ...(placeWrites ? { places: placeWrites } : {}),
              history: { zh: "保存本机分区规则", en: "Save device section rules" },
            });
          } else {
            const rec = engine.ensureDeviceRules(tx);
            const history = engine.pushDeviceHistory(tx, { zh: "保存本机分区规则", en: "Save device section rules" }, rec);
            const placesPatch = clearPlaces ? replaceMap(rec.places, nextPlaces ?? {}) : nextPlaces;
            const foldersPatch = paneFolders ? replaceMap(rec.paneFolders, paneFolders) : undefined;
            tx.change(deviceRules, context.device, {
              patterns: [...patterns],
              ...(hiddenExceptions !== undefined ? { hiddenExceptions: [...hiddenExceptions] } : {}),
              ...(placesPatch !== undefined ? { places: placesPatch } : {}),
              ...(foldersPatch !== undefined ? { paneFolders: foldersPatch } : {}),
              history,
            });
          }
          engine.markDirty();
          return { count: patterns.length };
        },
      },
    },

    gives: {
      "split.previous-agent": (screen, stay) => previousTab(screen, stay, "agent"),
      "split.previous-middle": (screen, stay) => previousTab(screen, stay, "middle"),
      "split.move-to": (screen, stay) => mountMoveToDialog(screen, stay, engine, ui),
      "split.pane-manager": (screen, stay) => mountPaneManager(screen, stay, engine),
      "split.history-dialog": (screen, stay) => mountHistoryDialog(screen, stay, engine),
      "split.status-summary": statusSettingsLines(Boolean(dots)),
      "split.history": historySettingsLines,
      [panes.id]: mayChangeShared(panes),
      [places.id]: mayChangeShared(places),
      [vaultRules.id]: mayChangeShared(vaultRules),
    },
  };
});

export default splitWithPrivacy(pagePrivacy);
