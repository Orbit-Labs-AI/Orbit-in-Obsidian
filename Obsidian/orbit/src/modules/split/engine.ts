import {
  deviceRules, deviceState, panes, places, settingDefaultMoveScope, settingDeviceRules, settingHiddenExceptions,
  settingHiddenExtensions, settingHiddenSection, settingKeepHistory, settingLayout, settingSectionProperty,
  settingShowHidden, snapshots, splitChangedSignal, vaultRules,
  type DeviceHistoryEntry, type FileSection, type GlobRule,
  type PaneConfig, type PathInspection, type PlaceEntry,
  type SortOrder, type SplitHostAdapter,
} from "../../contracts/split.ts";
import type { Context, Files, Look, Tx } from "../../kernel/index.ts";
import { Classifier } from "./classifier.ts";
import { isHiddenPath, normalizeExtensions, parseShowList, visibilityOf } from "./hidden.ts";
import { defaultPanes, resolvePanes, type ResolvedPanes } from "./panes.ts";
import { lineToGlobRule, validateGlobRules } from "./rules.ts";
export const LEGACY_VAULT_RULES_FILE = ".split-explorer";
export class SplitEngine {
  readonly context: Context;
  readonly classifier: Classifier;
  readonly #files: Files | undefined;
  readonly #host: SplitHostAdapter | undefined;
  pendingLegacy?: readonly GlobRule[] | undefined;
  #rulesSignature = "";
  #defaultMoveScope: "vault" | "device" = "vault";
  #keepHistory = true;
  constructor(context: Context, files: Files | undefined, host: SplitHostAdapter | undefined) {
    this.context = context;
    this.#files = files;
    this.#host = host;
    this.#refreshCachedSettings();
    const stopSettings = context.settings(
      [settingDefaultMoveScope, settingKeepHistory, settingLayout, settingHiddenExtensions, settingShowHidden, settingHiddenSection, settingHiddenExceptions, settingSectionProperty, settingDeviceRules],
      () => {
        this.#refreshCachedSettings();
        this.#rulesSignature = "";
      },
    );
    context.defer(stopSettings);
    this.classifier = new Classifier({
      sectionProperty: this.sectionProperty(),
      isTeam: context.workspace.kind === "team",
      isStoreRoot: path => this.isStoreRoot(path),
      hiddenDefault: path => this.hiddenDefaultFor(path),
      readNoteMeta: path => this.#host?.noteMeta(path) ?? null,
    });
  }
  #refreshCachedSettings(): void {
    this.#defaultMoveScope = this.context.setting(settingDefaultMoveScope) ?? "vault";
    this.#keepHistory = this.context.setting(settingKeepHistory) ?? true;
  }
  get files(): Files | undefined { return this.#files; }
  configDir(): string { return this.#host?.configDir ?? ".obsidian"; }
  storeRoot(): string { return this.#host?.storeRoot ?? (this.context.workspace.kind === "team" ? "Collaboration" : "Orbit"); }
  isStoreRoot(path: string): boolean {
    const top = path.split("/")[0]?.toLowerCase() ?? "";
    const configured = this.storeRoot().toLowerCase();
    return top === configured || top === "orbit" || top === "collaboration";
  }
  sectionProperty(): string {
    return this.context.setting(settingSectionProperty) ?? "workspace";
  }
  hiddenExtensions(): ReadonlySet<string> {
    const raw = this.context.setting(settingHiddenExtensions) ?? [];
    return new Set(normalizeExtensions(raw));
  }
  desktop(): boolean { return this.#host?.desktop ?? true; }
  hiddenDefaultFor(path: string): FileSection | null {
    if (!this.desktop() || !isHiddenPath(path)) return null;
    return this.context.setting(settingHiddenSection) ?? "agent";
  }
  isPrivate(path: string): boolean {
    return Boolean(this.#host?.isPrivatePath?.(path));
  }
  isProtected(path: string): boolean {
    return Boolean(this.#host?.isProtectedPath?.(path));
  }
  readDeviceState(look: Look) {
    return look.get(deviceState, this.context.device) ?? {
      device: this.context.device,
      weights: {} as Readonly<Record<string, number>>,
      collapsed: {} as Readonly<Record<string, boolean>>,
      scope: {} as Readonly<Record<string, string | null>>,
      sortOrder: {} as Readonly<Record<string, SortOrder>>,
      newestFirst: {} as Readonly<Record<string, boolean>>,
      reveals: [] as readonly string[],
      unified: false,
      localHidden: {} as Readonly<Record<string, boolean>>,
    };
  }
  readDeviceRules(look: Look) {
    return look.get(deviceRules, this.context.device) ?? {
      device: this.context.device,
      places: {} as Readonly<Record<string, PlaceEntry>>,
      patterns: [] as readonly GlobRule[],
      hiddenExceptions: [] as readonly string[],
      history: [] as readonly DeviceHistoryEntry[],
    };
  }
  readVaultRules(look: Look) {
    return look.get(vaultRules, "default") ?? {
      key: "default" as const,
      legacy: undefined,
      patterns: [] as readonly GlobRule[],
      hiddenExceptions: [] as readonly string[],
    };
  }
  readConfiguredPanes(look: Look): readonly PaneConfig[] {
    const rec = look.get(panes, "default");
    if (rec?.panes.length) return rec.panes;
    return defaultPanes(this.context.workspace.kind, true);
  }
  readVaultPlaces(look: Look): Record<string, PlaceEntry> {
    const out: Record<string, PlaceEntry> = {};
    for (const row of look.all(places)) {
      if (row.section || row.kind) {
        out[row.path] = {
          ...(row.section ? { section: row.section } : {}),
          ...(row.kind ? { kind: row.kind } : {}),
        };
      }
    }
    return out;
  }
  syncClassifier(look: Look): void {
    const vaultPlaces = this.readVaultPlaces(look);
    const vRules = this.readVaultRules(look);
    const dRules = this.readDeviceRules(look);
    const settingDeviceRuleLines = this.context.setting(settingDeviceRules) ?? [];
    const settingDevicePatterns: GlobRule[] = [];
    for (const line of settingDeviceRuleLines) {
      const parsed = lineToGlobRule(line);
      if (parsed.ok) settingDevicePatterns.push(parsed.rule);
    }
    const vaultPatterns = [...(this.pendingLegacy ?? vRules.legacy?.patterns ?? []), ...vRules.patterns];
    const mergedDevicePatterns = [...settingDevicePatterns, ...dRules.patterns];
    const prop = this.sectionProperty();
    const sig = JSON.stringify([
      prop,
      this.context.setting(settingHiddenSection),
      this.context.setting(settingHiddenExtensions),
      vaultPlaces,
      vaultPatterns,
      dRules.places,
      mergedDevicePatterns,
    ]);
    if (sig === this.#rulesSignature) return;
    this.#rulesSignature = sig;
    this.classifier.updateOptions({
      sectionProperty: prop,
      isTeam: this.context.workspace.kind === "team",
      hiddenDefault: path => this.hiddenDefaultFor(path),
    });
    this.classifier.setState({
      vaultPlaces,
      devicePlaces: dRules.places,
      vaultPatterns,
      devicePatterns: mergedDevicePatterns,
    });
  }
  resolve(look: Look): ResolvedPanes {
    const configured = this.readConfiguredPanes(look);
    const state = this.readDeviceState(look);
    return resolvePanes(configured, state.localHidden, { agentAvailable: true });
  }
  hiddenRules(look: Look) {
    const vRules = this.readVaultRules(look);
    const dRules = this.readDeviceRules(look);
    const settingExceptions = this.context.setting(settingHiddenExceptions) ?? [];
    return parseShowList([...vRules.hiddenExceptions, ...settingExceptions, ...dRules.hiddenExceptions]);
  }
  inspect(look: Look, rawPath: string): PathInspection {
    this.syncClassifier(look);
    const path = rawPath.replace(/^\/+|\/+$/g, "");
    const info = this.#files?.get(path);
    const exists = info !== undefined;
    const folder = info?.folder ?? false;
    const resolved = this.resolve(look);
    const { section, reason: sectionReason } = this.classifier.explainSection(path, folder);
    const { kind, reason: kindReason } = this.classifier.explainKind(path, folder);
    const pane = resolved.paneFor(path, section);
    const vis = visibilityOf(path, folder, section, kind, pane, this.visibility(look, resolved));
    return {
      path,
      exists,
      section,
      sectionReason,
      kind,
      kindReason,
      pane,
      visible: vis.visible,
      hiddenBy: vis.hiddenBy,
    };
  }
  visibility(look: Look, resolved: ResolvedPanes) {
    return {
      hiddenExtensions: this.hiddenExtensions(), desktop: this.desktop(),
      showHidden: this.context.setting(settingShowHidden) ?? true, hiddenRules: this.hiddenRules(look),
      configDir: this.configDir(), reveals: new Set(this.readDeviceState(look).reveals), hasAgentPane: resolved.hasAgentPane,
    };
  }
  async status(look: Look) {
    this.syncClassifier(look);
    const resolved = this.resolve(look), visibility = this.visibility(look, resolved);
    const active = this.context.setting(settingLayout) !== "single", unified = !active || this.readDeviceState(look).unified;
    let humanCount = 0, agentCount = 0, logCount = 0, agentNoteCount = 0, hiddenCount = 0, n = 0;
    for (const { path, folder } of this.#files?.all() ?? []) {
      if (!(++n % 64)) await this.context.work.breathe();
      if (folder) continue;
      const section = this.classifier.sectionOf(path), kind = this.classifier.kindOf(path);
      if (section === "agent") agentCount++; else humanCount++;
      if (kind === "audit") agentNoteCount++;
      if (kind === "record") logCount++;
      if (!visibilityOf(path, false, section, kind, resolved.paneFor(path, section), visibility).visible) hiddenCount++;
    }
    return { active, unified, paneCount: resolved.visible.length, humanCount, agentCount, logCount, agentNoteCount, hiddenCount };
  }
  ensureDeviceState(tx: Tx) {
    const existing = tx.get(deviceState, this.context.device);
    if (existing) return existing;
    tx.create(deviceState, {
      weights: {},
      collapsed: {},
      scope: {},
      sortOrder: {},
      newestFirst: {},
      reveals: [],
      unified: false,
      localHidden: {},
    }, { key: this.context.device });
    return tx.get(deviceState, this.context.device)!;
  }
  ensureDeviceRules(tx: Tx) {
    const existing = tx.get(deviceRules, this.context.device);
    if (existing) return existing;
    tx.create(deviceRules, {
      places: {},
      patterns: [],
      hiddenExceptions: [],
      history: [],
    }, { key: this.context.device });
    return tx.get(deviceRules, this.context.device)!;
  }
  pushDeviceHistory(
    tx: Tx,
    summary: { readonly zh: string; readonly en: string },
    before: {
      readonly places: Readonly<Record<string, PlaceEntry>>;
      readonly patterns: readonly GlobRule[];
      readonly hiddenExceptions: readonly string[];
      readonly history: readonly DeviceHistoryEntry[];
    },
  ): readonly DeviceHistoryEntry[] {
    if (!this.#keepHistory) return before.history;
    const now = Date.parse(tx.now) || 0;
    const entry: DeviceHistoryEntry = {
      id: `dev-${now}-${before.history.length}`,
      at: now,
      summary,
      beforePlaces: { ...before.places },
      beforePatterns: [...before.patterns],
      beforeHiddenExceptions: [...before.hiddenExceptions],
    };
    return [...before.history, entry].slice(-100);
  }
  markDirty(): void {
    this.#rulesSignature = "";
  }
  notify(reason: "panes" | "rules" | "place" | "kind" | "unified" | "scope", paths: readonly string[] | "all" = "all"): void {
    this.#rulesSignature = "";
    this.context.emit(splitChangedSignal, { reason, paths });
  }
  defaultMoveScope(): "vault" | "device" {
    return this.#defaultMoveScope;
  }
  validatePatterns(patterns: readonly GlobRule[]) {
    return validateGlobRules(patterns);
  }
  formatReason(inspection: PathInspection): string {
    const r = inspection.sectionReason;
    switch (r.by) {
      case "store-root": return `${inspection.section} (store root: ${r.root})`;
      case "property": return `${inspection.section} (property ${r.key}=${r.value})`;
      case "place": return `${inspection.section} (${r.scope} place: ${r.path})`;
      case "glob": return `${inspection.section} (${r.scope} glob: ${r.pattern})`;
      case "hidden-default": return `${inspection.section} (hidden dot-item default)`;
      case "parent": return `${inspection.section} (inherited from ${r.parentPath})`;
      case "default": return `${inspection.section} (default)`;
    }
  }
  snapshotFrom(look: Look, name: string) {
    const vRules = this.readVaultRules(look);
    const dRules = this.readDeviceRules(look);
    const { weights, collapsed, scope, sortOrder, newestFirst, reveals, unified, localHidden } = this.readDeviceState(look);
    return {
      name,
      layout: { weights, collapsed, scope, sortOrder, newestFirst, reveals, unified, localHidden },
      vaultHidden: vRules.hiddenExceptions, deviceHidden: dRules.hiddenExceptions,
      panes: [...this.readConfiguredPanes(look)],
      vaultPlaces: this.readVaultPlaces(look),
      vaultPatterns: [...vRules.patterns],
      devicePlaces: { ...dRules.places },
      devicePatterns: [...dRules.patterns],
    };
  }
  allSnapshots(look: Look) {
    return [...look.all(snapshots)].sort((a, b) => (a.$.made.at < b.$.made.at ? 1 : -1));
  }
}
