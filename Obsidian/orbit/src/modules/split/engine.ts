import {
  deviceRules, deviceState, panes, places, settingDefaultMoveScope, settingDeviceRules, settingHiddenExceptions,
  settingHiddenExtensions, settingHiddenSection, settingKeepHistory, settingLayout, settingSectionProperty,
  settingShowHidden, settingShowRecords, splitChangedSignal, vaultRules,
  type DeviceHistoryEntry, type FileSection, type GlobRule,
  type PaneConfig, type PathInspection, type PlaceEntry,
  type SplitHostAdapter,
} from "../../contracts/split.ts";
import { key, shape, type Context, type Files, type Look, type Name, type Tx } from "../../kernel/index.ts";
import { isOrbitRoot } from "../../shared/orbit-root.ts";
import { Classifier } from "./classifier.ts";
import { isHiddenPath, normalizeExtensions, parseShowList, visibilityOf } from "./hidden.ts";
import { defaultPanes, resolvePanes, type ResolvedPanes } from "./panes.ts";
import { lineToGlobRule, validateGlobRules } from "./rules.ts";
import { legacyUnion } from "./legacy.ts";
import { ShareGate } from "./share.ts";
import { pagePrivacy } from "../../contracts/document.ts";

export const LEGACY_VAULT_RULES_FILE = ".split-explorer";

const defaultState = shape(deviceState.fields).empty;
const defaultRules = shape(deviceRules.fields).empty;
const defaultVault = shape(vaultRules.fields).empty;
const historyKey = key("edit");

type InspectedPath = PathInspection & { readonly paneName: Name };

export class SplitEngine {
  readonly context: Context;
  readonly classifier: Classifier;
  readonly files: Files | undefined;
  readonly #host: SplitHostAdapter | undefined;
  readonly gate: ShareGate;
  localLegacy: readonly GlobRule[] = [];
  #rulesSignature = "";

  constructor(context: Context, files: Files | undefined, host: SplitHostAdapter | undefined, privacy = pagePrivacy) {
    this.context = context;
    this.files = files;
    this.#host = host;
    this.gate = new ShareGate(this, privacy);
    context.defer(context.settings([settingSectionProperty, settingHiddenSection, settingDeviceRules], () => this.markDirty()));
    context.defer(context.rights(() => this.markDirty()));
    this.classifier = new Classifier({
      sectionProperty: this.sectionProperty(),
      isTeam: context.workspace.kind === "team",
      isStoreRoot: path => this.isStoreRoot(path),
      hiddenDefault: path => this.hiddenDefaultFor(path),
      readNoteMeta: path => this.#host?.noteMeta(path) ?? null,
    });
  }

  topFolders(): string[] { return this.#host?.topFolders?.() ?? []; }
  configDir(): string { return this.#host?.configDir ?? ".obsidian"; }
  isStoreRoot(path: string): boolean {
    const top = path.split("/", 1)[0]!.toLowerCase();
    return isOrbitRoot(top) || top === "collaboration" || top === this.#host?.storeRoot.toLowerCase();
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

  isProtected(path: string): boolean {
    return Boolean(this.#host?.isProtectedPath?.(path));
  }

  readDeviceState(look: Look) { return look.get(deviceState, this.context.device) ?? defaultState; }
  readDeviceRules(look: Look) {
    return this.gate.overlay(look.get(deviceRules, this.context.device) ?? defaultRules);
  }
  readVaultRules(look: Look) {
    const row = look.get(vaultRules, "default");
    return row ? { ...row, legacy: legacyUnion(row) } : defaultVault;
  }

  readConfiguredPanes(look: Look): readonly PaneConfig[] {
    const rec = look.get(panes, "default");
    const base = rec?.panes.length ? rec.panes : defaultPanes(this.context.workspace.kind, true);
    const localFolders = this.readDeviceRules(look).paneFolders;
    if (!Object.keys(localFolders).length) return base;
    return base.map(pane => {
      const extra = localFolders[pane.id];
      if (!extra?.length) return pane;
      const seen = new Set(pane.folders.map(f => f.path.toLowerCase()));
      return { ...pane, folders: [...pane.folders, ...extra.filter(f => !seen.has(f.path.toLowerCase()))] };
    });
  }

  readVaultPlaces(look: Look): Record<string, PlaceEntry> {
    const out: Record<string, PlaceEntry> = {};
    for (const row of look.all(places)) {
      if (row.section || row.kind) {
        out[row.file ?? row.path] = {
          ...(row.section ? { section: row.section } : {}),
          ...(row.kind ? { kind: row.kind } : {}),
        };
      }
    }
    return out;
  }

  syncClassifier(look: Look, observe = false): void {
    const stamp = [places, vaultRules, deviceRules].map(of => this.context.newest(of)?.act).join("|");
    if (!observe && stamp === this.#rulesSignature) return;
    const vault = this.readVaultRules(look), device = this.readDeviceRules(look);
    const configured = this.context.setting(settingDeviceRules).flatMap(line => {
      const parsed = lineToGlobRule(line);
      return parsed.ok ? [parsed.rule] : [];
    });
    this.classifier.updateOptions({ sectionProperty: this.sectionProperty() });
    this.classifier.setState({
      vaultPlaces: this.readVaultPlaces(look), devicePlaces: device.places,
      vaultPatterns: [...(vault.legacy?.patterns ?? []), ...this.localLegacy, ...vault.patterns],
      devicePatterns: [...configured, ...device.patterns],
    });
    this.#rulesSignature = stamp;
  }

  resolve(look: Look): ResolvedPanes {
    const configured = this.readConfiguredPanes(look);
    const state = this.readDeviceState(look);
    return resolvePanes(configured, state.localHidden, { twoLists: this.context.setting(settingLayout) === "lists" });
  }

  hiddenRules(look: Look) {
    const vRules = this.readVaultRules(look);
    const dRules = this.readDeviceRules(look);
    const settingExceptions = this.context.setting(settingHiddenExceptions) ?? [];
    return parseShowList([...vRules.hiddenExceptions, ...settingExceptions, ...dRules.hiddenExceptions]);
  }

  inspect(look: Look, rawPath: string): InspectedPath {
    this.syncClassifier(look);
    const path = rawPath.replace(/^\/+|\/+$/g, "");
    const info = this.files?.get(path);
    const exists = info !== undefined;
    const folder = info?.folder ?? false;
    const resolved = this.resolve(look);
    const { section, reason: sectionReason } = this.classifier.explainSection(path, folder);
    const { kind, reason: kindReason } = this.classifier.explainKind(path, folder);
    const pane = resolved.paneFor(path, section, folder);
    const vis = visibilityOf(path, folder, section, kind, pane, this.visibility(look, resolved));
    return {
      path,
      exists,
      section,
      sectionReason,
      kind,
      kindReason,
      pane,
      paneName: resolved.visible.find(one => one.id === pane)!.name,
      visible: vis.visible,
      hiddenBy: vis.hiddenBy,
    };
  }

  visibility(look: Look, resolved: ResolvedPanes) {
    return {
      hiddenExtensions: this.hiddenExtensions(), desktop: this.desktop(),
      showHidden: this.context.setting(settingShowHidden) ?? false, showRecords: this.context.setting(settingShowRecords),
      isStoreRoot: (path: string) => this.isStoreRoot(path), hiddenRules: this.hiddenRules(look),
      configDir: this.configDir(), reveals: new Set(this.readDeviceState(look).reveals), hasAgentPane: resolved.hasAgentPane,
    };
  }

  async status(look: Look) {
    this.syncClassifier(look, true);
    const resolved = this.resolve(look), visibility = this.visibility(look, resolved);
    const active = this.context.setting(settingLayout) !== "single", unified = !active || this.readDeviceState(look).unified;
    let humanCount = 0, agentCount = 0, logCount = 0, agentNoteCount = 0, hiddenCount = 0, n = 0;
    for (const { path, folder } of this.files?.all() ?? []) {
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
    tx.create(deviceState, defaultState, { key: this.context.device });
    return tx.get(deviceState, this.context.device)!;
  }

  ensureDeviceRules(tx: Tx) {
    const existing = tx.get(deviceRules, this.context.device);
    if (existing) return existing;
    tx.create(deviceRules, defaultRules, { key: this.context.device });
    return tx.get(deviceRules, this.context.device)!;
  }

  pushDeviceHistory(
    tx: Tx,
    summary: { readonly zh: string; readonly en: string },
    before: typeof defaultRules,
  ): readonly DeviceHistoryEntry[] {
    if (!this.context.setting(settingKeepHistory)) return before.history;
    const now = Date.parse(tx.now) || 0;
    const entry: DeviceHistoryEntry = {
      id: tx.fresh(historyKey),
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
    this.context.emit(splitChangedSignal, { reason, paths });
  }

  defaultMoveScope(): "vault" | "device" {
    return this.context.setting(settingDefaultMoveScope);
  }

  validatePatterns(patterns: readonly GlobRule[]) {
    return validateGlobRules(patterns);
  }

  formatReason({ paneName, sectionReason: r }: InspectedPath): Name {
    const { en, zh } = paneName;
    switch (r.by) {
      case "store-root": return {
        en: `The “${r.root}” records folder belongs to “${en}”.`,
        zh: `记录文件夹“${r.root}”及其内容归入“${zh}”。`,
      };
      case "property": return {
        en: `The “${r.key}” property is set to “${r.value}”, placing this note in “${en}”.`,
        zh: `笔记的“${r.key}”属性为“${r.value}”，因此归入“${zh}”。`,
      };
      case "place": return r.scope === "device"
        ? { en: `This item was assigned to “${en}” on this device.`, zh: `本机设置指定此项归入“${zh}”。` }
        : { en: `This item was assigned to “${en}” for the whole vault.`, zh: `仓库设置指定此项归入“${zh}”。` };
      case "glob": return r.scope === "device"
        ? { en: `The rule “${r.pattern}” on this device puts this item in “${en}”.`, zh: `此项符合本机规则“${r.pattern}”，因此归入“${zh}”。` }
        : { en: `The vault rule “${r.pattern}” puts this item in “${en}”.`, zh: `此项符合仓库规则“${r.pattern}”，因此归入“${zh}”。` };
      case "hidden-default": return {
        en: `This item or a containing folder starts with a dot, so the default for hidden items applies: “${en}”.`,
        zh: `此项或上级文件夹的名称以点开头，按隐藏项目的默认设置归入“${zh}”。`,
      };
      case "parent": return {
        en: `This item inherits its place in “${en}” from the folder “${r.parentPath}”.`,
        zh: `此项继承了文件夹“${r.parentPath}”的分区，归入“${zh}”。`,
      };
      case "default": return {
        en: `No section was assigned or inherited, so this item uses the default “${en}”.`,
        zh: `没有指定或继承的分区，此项默认归入“${zh}”。`,
      };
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
}
