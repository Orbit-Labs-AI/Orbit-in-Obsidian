import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DesktopProbes } from "../borrowed.ts";

export async function probeDesktopInternals(): Promise<DesktopProbes> {
  try {
    const electron = await import("electron");
    const dialog = typeof electron.remote?.dialog?.showSaveDialog === "function" ? electron.remote.dialog : undefined;
    const hasBrowserWindow = typeof electron.remote?.BrowserWindow === "function";
    const hasIpcPrint = typeof electron.ipcRenderer?.send === "function"
      && typeof electron.ipcRenderer?.sendSync === "function"
      && typeof electron.ipcRenderer?.once === "function";
    const print = hasBrowserWindow || hasIpcPrint ? { hasBrowserWindow, hasIpcPrint } : undefined;
    return {
      ...(dialog ? { dialog } : {}),
      ...(print ? { print } : {}),
    };
  } catch {
    return {};
  }
}

export function hasGitRepository(basePath: string): boolean {
  try {
    return existsSync(join(basePath, ".git"));
  } catch {
    return false;
  }
}
