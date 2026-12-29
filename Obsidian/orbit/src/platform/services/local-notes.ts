import type { TAbstractFile, Vault } from "obsidian";
import type { LocalNotes } from "../../contracts/document.ts";
import type { NewMarkdown } from "../borrowed.ts";

export function localNoteHost(vault: Vault, manager: NewMarkdown | undefined, templates: { reserved(path: string): boolean }, report: (error: unknown) => void): LocalNotes {
  return {
    current(path) {
      const file = vault.getFileByPath(path);
      if (!file) return;
      const { mtime, size } = file.stat;
      return () => vault.getFileByPath(path) === file && file.path === path && file.stat.mtime === mtime && file.stat.size === size && !templates.reserved(path);
    },
    watch(created) {
      if (!manager) return () => {};
      const original = manager.createNewMarkdownFile, own = Object.hasOwn(manager, "createNewMarkdownFile");
      let live = true;
      const watch: NewMarkdown["createNewMarkdownFile"] = async function (this: NewMarkdown, ...args) {
        if (!live) return original.apply(this, args);
        const added = new WeakSet<TAbstractFile>();
        const ref = vault.on("create", file => added.add(file));
        try {
          const file = await original.apply(this, args);
          if (live && added.has(file) && file?.stat?.size === 0 && vault.getFileByPath(file.path) === file)
            void created(file.path).catch(report);
          return file;
        } finally {
          vault.offref(ref);
        }
      };
      manager.createNewMarkdownFile = watch;
      return () => {
        live = false;
        if (manager.createNewMarkdownFile !== watch) return;
        if (own) manager.createNewMarkdownFile = original;
        else Reflect.deleteProperty(manager, "createNewMarkdownFile");
      };
    },
  };
}
