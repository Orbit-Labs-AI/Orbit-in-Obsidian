import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { App, FileSystemAdapter } from "obsidian";
import type { Clock, Host } from "../../../kernel/index.ts";
import type { PagesRuntime } from "../../pages/obsidian.ts";
import { blobId } from "../git/index.ts";
import { GitCarrier, type GitCarrierOptions } from "./index.ts";
import { isNote } from "./left-out.ts";

interface Place {
  readonly app: App;
  readonly clock: Clock;
  readonly obsidianSync: () => boolean;
  readonly signal: AbortSignal;
  readonly pages: Pick<PagesRuntime, "note"> | undefined;
}

async function deviceDir(): Promise<string> {
  const { remote } = await import("electron");
  if (!remote?.app) throw new Error("No folder of this device");
  const folder = join(remote.app.getPath("userData"), "orbit");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  return folder;
}

export function incomingNotes(pages: Place["pages"], blocked: (path: string) => boolean): Pick<GitCarrierOptions, "note" | "waits"> {
  return {
    waits: path => !pages && isNote(path) ? "later" : blocked(path) ? "open" : null,
    async note(path, seen, bytes, install, guard) {
      if (!pages || blocked(path)) return false;
      const isSeen = (now: Uint8Array | null) => now === null ? seen === null :
        seen !== null && blobId(seen.length === 64 ? "sha256" : "sha1", now) === seen;
      return pages.note(path, isSeen, bytes, { guard, install: ready => install(() => !blocked(path) && ready()) });
    },
  };
}

export function gitCarrier({ app, clock, obsidianSync, signal, pages }: Place): GitCarrier {
  const { vault, workspace } = app;
  function blocked(path: string): boolean {
    let found = false;
    workspace.iterateAllLeaves(({ view }) => {
      if ((view as { file?: { path?: string } | null }).file?.path !== path) return;
      found ||= !/\.md$/i.test(path) || view.getViewType() !== "markdown";
    });
    return found;
  }
  const carrier = new GitCarrier({
    root: (vault.adapter as FileSystemAdapter).getBasePath(), configDir: vault.configDir, deviceDir, clock, obsidianSync,
    ...incomingNotes(pages, blocked),
  });
  const attend = (win: Window) => {
    win.addEventListener("focus", () => carrier.attended(true), { signal });
    win.addEventListener("compositionend", () => carrier.closed(), { signal, capture: true });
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
