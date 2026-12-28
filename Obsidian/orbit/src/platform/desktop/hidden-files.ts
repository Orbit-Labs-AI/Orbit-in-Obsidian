import { FileSystemAdapter, normalizePath, TFolder, type App } from "obsidian";

const ADAPTER_METHODS = ["reconcileDeletion", "reconcileFileInternal", "reconcileInternalFile", "queue", "getRealPath", "getFullPath"] as const;

type ExtendedAdapter = FileSystemAdapter & {
  reconcileDeletion(realPath: string, path: string, internal?: boolean): Promise<void>;
  reconcileFileInternal(realPath: string, path: string): Promise<void>;
  reconcileInternalFile(path: string): Promise<void>;
  queue<T>(fn: () => Promise<T>): Promise<T>;
  getRealPath(path: string): string;
  getFullPath(path: string): string;
  fsPromises?: { readdir(dir: string): Promise<string[]> };
};

export function adapterSupported(adapter: unknown): adapter is ExtendedAdapter {
  if (!(adapter instanceof FileSystemAdapter)) return false;
  const candidate = adapter as unknown as Record<string, unknown>;
  return ADAPTER_METHODS.every(method => typeof candidate[method] === "function")
    && typeof (adapter as ExtendedAdapter).fsPromises?.readdir === "function";
}

const isHiddenPath = (path: string) => /(?:^|\/)\./.test(path);

export async function reconcileDesktopHiddenFiles(app: App, showHidden: boolean, shows: (path: string) => boolean): Promise<void> {
  const adapter = app.vault.adapter;
  if (!adapterSupported(adapter)) return;

  const loaded = app.vault.getAllLoadedFiles();
  for (const item of loaded) {
    if (isHiddenPath(item.path) && !shows(item.path)) {
      if (app.vault.getAbstractFileByPath(item.path) === item) {
        await adapter.queue(() => adapter.reconcileDeletion(adapter.getRealPath(item.path), item.path, true));
      }
    }
  }
  if (!showHidden) return;

  for (const item of loaded) {
    if (!(item instanceof TFolder)) continue;
    const inHidden = !item.isRoot() && isHiddenPath(item.path);
    let names: string[];
    try {
      names = await adapter.fsPromises!.readdir(adapter.getFullPath(item.path));
    } catch {
      continue;
    }
    for (const name of names) {
      if (!inHidden && name[0] !== ".") continue;
      const full = normalizePath(item.isRoot() ? name : `${item.path}/${name}`);
      if (shows(full) && !app.vault.getAbstractFileByPath(full)) {
        await adapter.queue(() => adapter.reconcileInternalFile(full));
      }
    }
  }
}
