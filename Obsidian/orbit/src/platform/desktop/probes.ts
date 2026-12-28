import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DesktopProbes } from "../borrowed.ts";

export async function probeDesktopInternals(): Promise<DesktopProbes> {
  try {
    const electron = await import("electron");
    return {
      get dialog() {
        return typeof electron.remote?.dialog?.showSaveDialog === "function" ? electron.remote.dialog : undefined;
      },
      get print() {
        const hasBrowserWindow = typeof electron.remote?.BrowserWindow === "function";
        const hasIpcPrint = typeof electron.ipcRenderer?.send === "function"
          && typeof electron.ipcRenderer?.sendSync === "function"
          && typeof electron.ipcRenderer?.once === "function";
        return hasBrowserWindow || hasIpcPrint ? { hasBrowserWindow, hasIpcPrint } : undefined;
      },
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
