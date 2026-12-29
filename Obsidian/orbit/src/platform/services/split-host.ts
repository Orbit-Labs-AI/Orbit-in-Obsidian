import { TFile, TFolder, type App } from "obsidian";
import { orbitRoot } from "../../shared/orbit-root.ts";
import { openPanes, type OpenPanes } from "./explorer-parts.ts";
import { explorerHooks } from "./obsidian-explorer.ts";
import { readPrevious } from "./split-old.ts";
import type { NoteMeta, SplitHostAdapter } from "../../contracts/split.ts";

export function createObsidianSplitHost(app: App, options: { readonly desktop: boolean; readonly onScreen?: OpenPanes }): SplitHostAdapter {
  return {
    configDir: app.vault.configDir || ".obsidian",
    storeRoot: orbitRoot,
    desktop: options.desktop,
    readPrevious: files => readPrevious(app, files),
    ...explorerHooks(app, options.desktop, options.onScreen ?? openPanes(app)),
    topFolders: () => app.vault.getRoot().children.filter(f => f instanceof TFolder).map(f => f.path).sort(),
    async showExplorer() {
      const leaf = app.workspace.getLeavesOfType("file-explorer")[0];
      if (!leaf) return false;
      await app.workspace.revealLeaf(leaf);
      return true;
    },
    async hasLegacyRules() {
      return (await app.vault.adapter.stat(".split-explorer"))?.type === "file";
    },
    ...app.metadataCache && {
      watchMeta(changed: (path: string) => void) {
        const event = app.metadataCache.on("changed", file => changed(file.path));
        return () => app.metadataCache.offref(event);
      },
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
