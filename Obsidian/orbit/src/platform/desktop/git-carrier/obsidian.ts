import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { App, FileSystemAdapter } from "obsidian";
import type { Clock, Host } from "../../../kernel/index.ts";
import { GitCarrier } from "./index.ts";
import { isNote } from "./left-out.ts";

interface Place {
  readonly app: App;
  readonly clock: Clock;
  readonly team: boolean;
  readonly obsidianSync: () => boolean;
  readonly signal: AbortSignal;
}

async function deviceDir(): Promise<string> {
  const { remote } = await import("electron");
  if (!remote?.app) throw new Error("No folder of this device");
  const folder = join(remote.app.getPath("userData"), "orbit");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  return folder;
}

export function gitCarrier({ app, clock, team, obsidianSync, signal }: Place): GitCarrier {
  const { vault, workspace } = app;
  function shown(path: string): boolean {
    let found = false;
    workspace.iterateAllLeaves(({ view }) => { found ||= (view as { file?: { path?: string } | null }).file?.path === path; });
    return found;
  }
  const carrier = new GitCarrier({
    root: (vault.adapter as FileSystemAdapter).getBasePath(), configDir: vault.configDir, deviceDir, clock, team, obsidianSync,
    waits: path => isNote(path) ? "later" : shown(path) ? "open" : null,
  });
  const attend = (win: Window) => {
    win.addEventListener("focus", () => carrier.attended(true), { signal });
    for (const event of ["keydown", "pointerdown"]) win.addEventListener(event, () => carrier.attended(), { signal, passive: true });
  };
  attend(window);
  window.addEventListener("online", () => carrier.online(), { signal });
  const refs = [workspace.on("window-open", (_, win) => attend(win)), workspace.on("layout-change", () => carrier.closed())];
  signal.addEventListener("abort", () => { for (const ref of refs) workspace.offref(ref); }, { once: true });
  return carrier;
}

export const forRecords = (carrier: GitCarrier): NonNullable<Host["carrier"]> => ({
  get kind() { return carrier.kind; },
  most: carrier.most,
  carries: (path, bytes) => carrier.carries("Orbit/" + path, bytes),
  arrived: ({ path, ...piece }) => carrier.arrived({ ...piece, path: "Orbit/" + path }),
  nudge: () => carrier.nudge(),
});
