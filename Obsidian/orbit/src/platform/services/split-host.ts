import { TFile, TFolder, type App, type Events } from "obsidian";
import { explorer } from "./obsidian-explorer.ts";
import type { NoteMeta, SplitHostAdapter } from "../../contracts/split.ts";

export function createObsidianSplitHost(app: App, options: { readonly desktop: boolean }): SplitHostAdapter {
  return {
    configDir: app.vault.configDir || ".obsidian",
    storeRoot: "Orbit",
    desktop: options.desktop,
    explorer: explorer(app),
    topFolders: () => app.vault.getRoot().children.filter(f => f instanceof TFolder).map(f => f.path).sort(),
    async showExplorer() {
      const leaf = app.workspace.getLeavesOfType("file-explorer")[0];
      if (!leaf) return false;
      await app.workspace.revealLeaf(leaf);
      return true;
    },
    moveActiveFile(path) {
      const commands = (app as App & { commands: { executeCommandById(id: string): boolean } }).commands;
      return app.workspace.getActiveFile()?.path === path && !!commands?.executeCommandById?.("file-explorer:move-file");
    },
    async readLegacyRules() {
      const { adapter } = app.vault;
      const info = await adapter.stat(".split-explorer");
      return info?.type === "file" ? adapter.read(".split-explorer") : null;
    },
    watchLegacyRules(changed) {
      const ref = (app.vault as Events).on("raw", path => { if (path === ".split-explorer") changed(); });
      return () => app.vault.offref(ref);
    },
    watchMeta(changed) {
      const event = app.metadataCache.on("changed", file => changed(file.path));
      return () => app.metadataCache.offref(event);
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
    async createFile(path: string, kind: "note" | "folder") {
      if (kind === "folder") {
        await app.vault.createFolder(path);
        return path;
      }
      const created = await app.vault.create(path, "");
      return created.path;
    },
  };
}
