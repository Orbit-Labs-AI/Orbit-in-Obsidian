import { TFile, TFolder, type App, type Events } from "obsidian";
import type { HookHealth, ItemDecoration, NoteMeta, SplitHostAdapter } from "../../contracts/split.ts";

interface InternalPluginsApp extends App {
  internalPlugins?: {
    getPluginById?(id: string): { enabled?: boolean } | undefined;
  };
  plugins?: {
    getPlugin?(id: string): {
      settings?: { fileIcons?: Record<string, { icon?: string; color?: string }> };
    } | undefined;
  };
  viewRegistry?: {
    getViewCreatorByType?(type: string): ((leaf: unknown) => unknown) | undefined;
  };
}

function probeHooks(app: InternalPluginsApp, desktop: boolean): readonly HookHealth[] {
  const health: HookHealth[] = [];
  const explorerLeaves = app.workspace.getLeavesOfType("file-explorer");
  const sampleView = explorerLeaves[0]?.view as Record<string, unknown> | undefined;
  const required = ["getSortedFolderItems", "onFileOpen", "revealActiveFile", "revealInFolder", "afterCreate"];
  if (sampleView) {
    const missing = required.filter(name => typeof sampleView[name] !== "function");
    health.push({
      group: "explorer-core",
      status: missing.length ? "degraded" : "active",
      missing,
      fallback: { zh: "已退回独立分栏列表", en: "Fell back to standalone split panes" },
    });
  } else {
    health.push({
      group: "explorer-core",
      status: "absent",
      missing: [],
      fallback: { zh: "等待文件列表打开", en: "Waiting for file explorer leaf" },
    });
  }
  health.push({
    group: "hidden-adapter",
    status: desktop ? "active" : "unsupported-platform",
    missing: [],
    fallback: { zh: "移动端不扫描隐藏点文件", en: "Hidden dot-files are desktop only" },
  });
  const iconic = app.plugins?.getPlugin?.("iconic");
  health.push({
    group: "iconic",
    status: iconic ? "active" : "absent",
    missing: [],
    fallback: { zh: "使用默认图标", en: "Using default icons" },
  });
  return health;
}

export function createObsidianSplitHost(app: App, options: { readonly desktop: boolean }): SplitHostAdapter {
  const extApp = app as InternalPluginsApp;
  const filesPlugin = extApp.internalPlugins?.getPluginById?.("file-explorer");

  return {
    configDir: app.vault.configDir || ".obsidian",
    storeRoot: "Orbit",
    get filesPluginEnabled() {
      return filesPlugin ? filesPlugin.enabled !== false : true;
    },
    get hookHealth() {
      return probeHooks(extApp, options.desktop);
    },
    async showExplorer() {
      const leaf = app.workspace.getLeavesOfType("file-explorer")[0];
      if (!leaf) return false;
      await app.workspace.revealLeaf(leaf);
      return true;
    },
    moveActiveFile(path) {
      const commands = (app as App & { commands: { executeCommandById(id: string): boolean } }).commands;
      return app.workspace.getActiveFile()?.path === path && commands.executeCommandById("file-explorer:move-file");
    },
    async readLegacyRules() {
      const { adapter } = app.vault;
      return await adapter.exists(".split-explorer") ? adapter.read(".split-explorer") : null;
    },
    watchLegacyRules(changed) {
      const ref = (app.vault as Events).on("raw", path => { if (path === ".split-explorer") changed(); });
      return () => app.vault.offref(ref);
    },
    noteMeta(path: string): NoteMeta | null {
      const file = app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return null;
      const cache = app.metadataCache.getFileCache(file);
      if (!cache) return null;
      const tags = (cache.tags ?? []).map(t => t.tag);
      return {
        frontmatter: (cache.frontmatter as Readonly<Record<string, unknown>> | undefined) ?? null,
        tags,
      };
    },
    iconicDecoration(path: string, _isFolder: boolean): ItemDecoration | null {
      const iconic = extApp.plugins?.getPlugin?.("iconic");
      const rule = iconic?.settings?.fileIcons?.[path];
      if (!rule) return null;
      return {
        ...(rule.icon ? { icon: rule.icon } : {}),
        ...(rule.color ? { iconColor: rule.color } : {}),
      };
    },
    subscribeIconic(_listener) {
      return () => {};
    },
    async openFile(path: string) {
      const file = app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) {
        await app.workspace.getLeaf(false).openFile(file);
      }
    },
    async revealNative(path: string) {
      const file = app.vault.getAbstractFileByPath(path);
      const leaf = app.workspace.getLeavesOfType("file-explorer")[0];
      const view = leaf?.view as { revealInFolder?(item: unknown): void } | undefined;
      if (file && view?.revealInFolder) {
        view.revealInFolder(file);
        return true;
      }
      return false;
    },
    async createFile(path: string, kind: "note" | "folder") {
      if (kind === "folder") {
        const existing = app.vault.getAbstractFileByPath(path);
        if (!(existing instanceof TFolder)) await app.vault.createFolder(path);
        return path;
      }
      const created = await app.vault.create(path, "");
      return created.path;
    },
    async reconcileHidden(showHidden: boolean, shows: (path: string) => boolean) {
      if (!options.desktop) return;
      const mod = await import("../desktop/hidden-files.ts");
      await mod.reconcileDesktopHiddenFiles(app, showHidden, shows);
    },
  };
}
