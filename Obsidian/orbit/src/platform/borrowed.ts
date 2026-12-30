import { physicalKeyboard } from "../contracts/ui.ts";
import { Refusal, type Words } from "../kernel/index.ts";

export interface CustomCssApi {
  readonly theme: string;
  readonly loadedTheme?: string;
  setTheme(name: string): void;
  readThemes(): Promise<void> | void;
  /** Ends when the window wears the theme that was named, or when Obsidian has held it back. */
  loadTheme(): Promise<void>;
}

export interface VaultConfigApi {
  getConfig(key: string): unknown;
}

export interface SyncPluginApi {
  readonly enabled: boolean;
  readonly instance?: { readonly dataLoaded?: boolean; readonly vaultId?: string | null };
}

export interface SecretDeleteApi {
  deleteSecret(id: string): void;
}

export interface DesktopProbes {
  readonly dialog?: unknown;
  readonly print?: unknown;
}

export interface NewMarkdown {
  createNewMarkdownFile(...args: unknown[]): Promise<import("obsidian").TFile>;
  createNewNote?: NewMarkdown["createNewMarkdownFile"];
}

export interface BorrowedMap {
  readonly propertyRows: (view: unknown) => HTMLElement | undefined;
  readonly templateFolders: () => readonly string[];
  readonly newMarkdown: NewMarkdown;
  readonly customCss: CustomCssApi;
  readonly vaultConfig: VaultConfigApi;
  readonly syncPlugin: SyncPluginApi;
  readonly secretStorageDelete: SecretDeleteApi;
  readonly appMobileFlag: boolean;
  readonly physicalKeyboard: () => boolean | undefined;
  readonly electronDialog: unknown;
  readonly electronPrint: unknown;
}

export type BorrowedId = keyof BorrowedMap;

export interface BorrowedEntry<K extends BorrowedId = BorrowedId> {
  readonly id: K;
  readonly path: string;
  readonly feature: string;
  readonly desktopOnly: boolean;
  readonly missing: Words;
  readonly read: (app: unknown, desktop: DesktopProbes, platform?: object) => BorrowedMap[K] | undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? value as Record<string, unknown> : undefined;
}

function canCreateMarkdown(value: unknown): value is NewMarkdown {
  return typeof asRecord(value)?.["createNewMarkdownFile"] === "function";
}

export const BORROWED: readonly BorrowedEntry[] = [
  {
    id: "propertyRows",
    path: "MarkdownView.metadataEditor.containerEl (.metadata-property[data-property-key] > .metadata-property-value, .view-header-title-container)",
    feature: "property.people-fields",
    desktopOnly: false,
    missing: {
      en: "This version of Obsidian lays out its properties differently, so people stand there as plain names.",
      zh: "此版本的 Obsidian 属性区结构不同，人员在那里只显示为文字。",
    },
    read(app) {
      if (!asRecord(asRecord(app)?.["metadataTypeManager"])) return;
      return (view: unknown) => {
        const rows = asRecord(asRecord(view)?.["metadataEditor"])?.["containerEl"] as HTMLElement | undefined;
        return typeof rows?.querySelectorAll === "function" ? rows : undefined;
      };
    },
  },
  {
    id: "templateFolders",
    path: "app.internalPlugins.plugins.templates.instance.options.folder, app.plugins.plugins[templater-obsidian].settings.templates_folder",
    feature: "property.normalize-all",
    desktopOnly: false,
    missing: {
      en: "Orbit cannot see in which folder templates are kept, so it treats them as notes.",
      zh: "Orbit 无法得知模板存放在哪个文件夹，会把模板当作普通笔记。",
    },
    read(app) {
      const core = asRecord(asRecord(asRecord(app)?.["internalPlugins"])?.["plugins"]), added = asRecord(asRecord(asRecord(app)?.["plugins"])?.["plugins"]);
      if (!core && !added) return;
      return () => {
        const templates = asRecord(core?.["templates"]), own = templates?.["enabled"] === true ? asRecord(asRecord(templates["instance"])?.["options"])?.["folder"] : undefined;
        return [own, asRecord(asRecord(added?.["templater-obsidian"])?.["settings"])?.["templates_folder"]].filter((folder): folder is string => typeof folder === "string" && folder !== "");
      };
    },
  },
  {
    id: "newMarkdown",
    path: "app.fileManager.createNewMarkdownFile, app.fileManager.createNewNote",
    feature: "document.auto-attribution",
    desktopOnly: false,
    missing: {
      en: "Orbit can record the creator automatically only when you use Orbit's New note command.",
      zh: "只有使用 Orbit 的“新建笔记”命令时，才能自动记录创建者。",
    },
    read(app) {
      const manager = asRecord(app)?.["fileManager"];
      if (canCreateMarkdown(manager)) return manager;
    },
  },
  {
    id: "customCss",
    path: "app.customCss.{theme,setTheme,readThemes,loadTheme}",
    feature: "ui.look",
    desktopOnly: false,
    missing: {
      en: "This version of Obsidian doesn't let Orbit change the theme. Open Settings -> Appearance and choose it there; Orbit's own look is the theme called Orbit.",
      zh: "这个版本的 Obsidian 不让 Orbit 更换主题。请打开设置 → 外观，在那里选择；Orbit 的外观就是名为 Orbit 的主题。",
    },
    read(app) {
      const css = asRecord(asRecord(app)?.["customCss"]);
      if (!css || typeof css["theme"] !== "string" || ["setTheme", "readThemes", "loadTheme"].some(name => typeof css[name] !== "function")) return;
      return css as unknown as CustomCssApi;
    },
  },
  {
    id: "vaultConfig",
    path: "app.vault.getConfig",
    feature: "host.surroundings",
    desktopOnly: false,
    missing: {
      en: "Orbit cannot read Obsidian appearance settings directly and will read display settings from the window instead.",
      zh: "Orbit 无法直接读取 Obsidian 外观设置，将改为从窗口样式读取显示信息。",
    },
    read(app) {
      const vault = asRecord(asRecord(app)?.["vault"]);
      if (!vault || typeof vault["getConfig"] !== "function") return;
      return { getConfig: (key: string) => (vault["getConfig"] as (k: string) => unknown).call(vault, key) };
    },
  },
  {
    id: "syncPlugin",
    path: "app.internalPlugins.plugins.sync.enabled",
    feature: "host.surroundings",
    desktopOnly: false,
    missing: {
      en: "Orbit cannot check Obsidian Sync status automatically; sync method detection will use other signals.",
      zh: "Orbit 无法自动检查 Obsidian Sync 状态，将通过其他信号判断同步方式。",
    },
    read(app) {
      const plugins = asRecord(asRecord(asRecord(app)?.["internalPlugins"])?.["plugins"]);
      const sync = asRecord(plugins?.["sync"]);
      if (!sync || typeof sync["enabled"] !== "boolean") return;
      return sync as unknown as SyncPluginApi;
    },
  },
  {
    id: "secretStorageDelete",
    path: "app.secretStorage.deleteSecret",
    feature: "host.secrets",
    desktopOnly: false,
    missing: {
      en: "This version of Obsidian has no direct secret deletion; cleared keys are overwritten with an empty value.",
      zh: "当前版本的 Obsidian 不支持直接删除密钥，清除的密钥将以空值覆盖。",
    },
    read(app) {
      const storage = asRecord(asRecord(app)?.["secretStorage"]);
      if (!storage || typeof storage["deleteSecret"] !== "function") return;
      return { deleteSecret: (id: string) => (storage["deleteSecret"] as (k: string) => void).call(storage, id) };
    },
  },
  {
    id: "physicalKeyboard",
    path: "Platform.hasPhysicalKeyboard",
    feature: "ui.owner-overlays",
    desktopOnly: false,
    missing: {
      en: "Without a keyboard report, Orbit watches for keys pressed while the screen keyboard is closed.",
      zh: "设备未报告键盘状态时，Orbit 会在屏幕键盘收起时识别实体按键。",
    },
    read(_app, _desktop, platform) {
      if (platform && physicalKeyboard(platform) !== undefined) return () => physicalKeyboard(platform);
      return undefined;
    },
  },
  {
    id: "appMobileFlag",
    path: "app.isMobile",
    feature: "host.surroundings",
    desktopOnly: false,
    missing: {
      en: "This version of Obsidian does not report the device type directly; Orbit will detect it using a fallback check.",
      zh: "当前版本的 Obsidian 无法直接提供设备类型信息，Orbit 将改用备用方式识别这台设备。",
    },
    read(app) {
      const flag = asRecord(app)?.["isMobile"];
      return typeof flag === "boolean" ? flag : undefined;
    },
  },
  {
    id: "electronDialog",
    path: "electron.remote.dialog.showSaveDialog",
    feature: "host.save-as",
    desktopOnly: true,
    missing: {
      en: "Saving a file with the system dialog is unavailable in this version of Obsidian.",
      zh: "当前版本的 Obsidian 无法打开系统保存弹窗。",
    },
    read(_app, desktop) {
      return desktop.dialog ?? undefined;
    },
  },
  {
    id: "electronPrint",
    path: "electron.ipcRenderer(popup-token/print-to-pdf)",
    feature: "host.printing",
    desktopOnly: true,
    missing: {
      en: "PDF printing is unavailable in this version of Obsidian.",
      zh: "当前版本的 Obsidian 无法使用 PDF 打印功能。",
    },
    read(_app, desktop) {
      return desktop.print ?? undefined;
    },
  },
];

export interface BorrowedReport {
  readonly checked: readonly BorrowedId[];
  readonly available: readonly BorrowedId[];
  readonly missing: readonly BorrowedId[];
  checkDesktop(probes: DesktopProbes): void;
  disable(id: BorrowedId): void;
  read<K extends BorrowedId, V>(id: K, use: (member: BorrowedMap[K]) => V): V | undefined;
  has(id: BorrowedId): boolean;
  get<K extends BorrowedId>(id: K): BorrowedMap[K] | undefined;
  explain(id: BorrowedId): Words;
}

export function probeBorrowed(app: unknown, options: { readonly desktop: boolean; readonly probes?: DesktopProbes; readonly platform?: object }): BorrowedReport {
  const found = new Map<BorrowedId, unknown>();
  const checked: BorrowedId[] = [];
  const check = (desktop: boolean, probes: DesktopProbes) => {
    for (const entry of BORROWED) {
      if (entry.desktopOnly !== desktop || checked.includes(entry.id)) continue;
      checked.push(entry.id);
      try {
        const value = entry.read(app, probes, options.platform);
        if (value !== undefined) found.set(entry.id, value);
      } catch {
        found.delete(entry.id);
      }
    }
  };
  check(false, {});
  if (options.desktop) check(true, options.probes ?? {});
  return {
    checked,
    get available() { return checked.filter(id => found.has(id)); },
    get missing() { return checked.filter(id => !found.has(id)); },
    checkDesktop: probes => check(true, probes),
    disable(id) { found.delete(id); },
    read(id, use) {
      const member = this.get(id);
      if (member === undefined) return;
      try { return use(member); }
      catch { this.disable(id); return undefined; }
    },
    has: id => found.has(id),
    get: <K extends BorrowedId>(id: K) => found.get(id) as BorrowedMap[K] | undefined,
    explain(id) {
      const entry = BORROWED.find(one => one.id === id);
      if (!entry) return { en: `Unavailable feature: ${id}`, zh: `这项功能当前不可用：${id}` };
      return entry.missing;
    },
  };
}

/** Answers whether the window wears the theme now, however long this device takes to read it. */
export async function switchTheme(report: BorrowedReport, name: string): Promise<boolean> {
  const api = report.get("customCss");
  if (!api) throw new Refusal("off", report.explain("customCss"));
  try {
    await api.readThemes();
    api.setTheme(name);
  } catch {
    report.disable("customCss");
    throw new Refusal("off", report.explain("customCss"));
  }
  return api.loadTheme().then(() => api.loadedTheme === undefined || api.loadedTheme === name, () => false);
}
