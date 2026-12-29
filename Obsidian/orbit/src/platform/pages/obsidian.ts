import type { Extension, StateField } from "@codemirror/state";
import { editorInfoField, getLanguage, MarkdownView, Notice, Platform, type App } from "obsidian";
import { offer, type Module, type Service } from "../../kernel/index.ts";
import { clock } from "../host/clock.ts";
import type { Protection } from "../host/protection.ts";
import type { OriginTracker } from "../services/files.ts";
import { createObsidianPages as createPagesAdapter, type ObsidianPagesController } from "./adapter.ts";
import { deviceClashes, pagesModule } from "./clash.ts";
import { conflictAccess, noteBackups, type ConflictAccess } from "./conflict-files.ts";
import { pages, type PageChange, type Pages, type pageChanged } from "./contract.ts";

export interface PagesRuntime extends ObsidianPagesController {
  readonly entry: readonly [Service, unknown];
  readonly conflicts: ConflictAccess;
  readonly module: Module;
}

function nameOf(path: string): string {
  return path.split("/").at(-1)!.replace(/\.(?:md|markdown)$/i, "");
}

function tellOutlived(path: string): void {
  new Notice(getLanguage().startsWith("zh")
    ? `《${nameOf(path)}》已被删除，而你刚写的内容还没有保存。你的文字已保留在这台设备上。`
    : `“${nameOf(path)}” was deleted before your last words were saved. Your text is kept on this device.`, 15000);
}

function tellKept(path: string, others: readonly string[]): void {
  const note = nameOf(path);
  const other = others.map(text => text.trim()).find(Boolean) ?? "";
  const short = other.length > 200 ? other.slice(0, 200) + "…" : other;
  new Notice(getLanguage().startsWith("zh")
    ? `《${note}》中你正在输入的这一段刚在别处改过。你的文字留在笔记里，另一个版本已保存在这台设备上${short ? "：\n" + short : "：那边删除了这一段。"}`
    : `The passage of “${note}” that you are typing in was changed elsewhere. Your text stays; the other version is kept on this device${short ? ":\n" + short : ": the passage was deleted there."}`, 15000);
}

export function createObsidianPages(options: {
  readonly app: App;
  readonly emit: (sig: typeof pageChanged, change: PageChange) => void;
  readonly origins: OriginTracker;
  readonly protection: Protection;
  readonly storage: Parameters<typeof deviceClashes>[0];
  readonly registerEditorExtension: (extension: Extension) => void;
}): PagesRuntime {
  const { storage, ...rest } = options;
  const lifetime = new AbortController();
  const clashes = deviceClashes(storage);
  const backups = noteBackups(options.protection);
  const time = clock(window, document, lifetime.signal, Platform.isMobile);
  const controller = createPagesAdapter({
    ...rest,
    protection: backups.protection,
    mobile: Platform.isMobile,
    clock: time,
    signal: lifetime.signal,
    clashes,
    keptAside: tellKept,
    outlived: tellOutlived,
    markdownViewClass: MarkdownView as unknown as abstract new (...args: never[]) => unknown,
    editorInfoField: editorInfoField as unknown as StateField<unknown>,
  });
  return {
    ...controller,
    entry: offer<Pages>(pages, controller.service),
    module: pagesModule(clashes),
    conflicts: conflictAccess({
      app: options.app, pages: controller.service, clashes, signal: lifetime.signal, now: time.now,
      check: options.protection.check, backed: backups.backed,
    }),
    async close() {
      try { await controller.close(); }
      finally { lifetime.abort(); }
    },
  };
}
