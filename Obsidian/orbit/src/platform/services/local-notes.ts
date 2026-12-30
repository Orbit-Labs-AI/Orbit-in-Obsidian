import type { TAbstractFile, TFile, Vault } from "obsidian";
import type { LocalNotes } from "../../contracts/document.ts";
import type { NewMarkdown } from "../borrowed.ts";

export function localNoteHost(vault: Vault, manager: NewMarkdown | undefined, templates: { reserved(path: string): boolean; created?(file: TFile): void }, report: (error: unknown) => void): LocalNotes {
  return {
    current(path) {
      const file = vault.getFileByPath(path);
      if (!file) return;
      const { mtime, size } = file.stat;
      return () => vault.getFileByPath(path) === file && file.path === path && file.stat.mtime === mtime && file.stat.size === size && !templates.reserved(path);
    },
    watch(created) {
      if (!manager) return () => {};
      let live = true;
      const restore: (() => void)[] = [];
      for (const method of ["createNewMarkdownFile", "createNewNote"] as const) {
        const original = manager[method], own = Object.hasOwn(manager, method);
        if (typeof original !== "function") continue;
        const watch: NewMarkdown["createNewMarkdownFile"] = async function (this: NewMarkdown, ...args) {
          if (!live) return original.apply(this, args);
          const added = new WeakSet<TAbstractFile>();
          const ref = vault.on("create", file => added.add(file));
          try {
            const file = await original.apply(this, args);
            if (live && added.has(file) && file?.stat?.size === 0 && vault.getFileByPath(file.path) === file) {
              templates.created?.(file);
              if (method === "createNewMarkdownFile") void created(file.path).catch(report);
            }
            return file;
          } finally {
            vault.offref(ref);
          }
        };
        manager[method] = watch;
        restore.push(() => {
          if (manager[method] !== watch) return;
          if (own) manager[method] = original;
          else Reflect.deleteProperty(manager, method);
        });
      }
      return () => {
        live = false;
        for (const stop of restore) stop();
      };
    },
  };
}
