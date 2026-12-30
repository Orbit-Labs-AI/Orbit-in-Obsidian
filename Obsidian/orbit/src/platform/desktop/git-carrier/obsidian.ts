import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { App, FileSystemAdapter } from "obsidian";
import type { Clock } from "../../../kernel/index.ts";
import { readyCanvas } from "../../pages/canvas.ts";
import type { PagesRuntime } from "../../pages/obsidian.ts";
import { blobId } from "../git/index.ts";
import { fileIssue } from "./folder.ts";
import { importGitTimers as bringTimers } from "../git-backup/automation.ts";
import { catalogue } from "../git-backup/catalogue.ts";
import { createDesk, type DeskHost } from "../git-backup/desk.ts";
import { setup } from "../git-backup/setup.ts";
export { deviceSync } from "../git-backup/automation.ts";
import { GitCarrier, type GitCarrierOptions } from "./index.ts";
import { isNote } from "./left-out.ts";

export { createVaultHistory } from "../git/vault-history.ts";
export { createInstallPreflightHost } from "../install-preflight.ts";
import { foundTeamInGit, inspectTeamFounding, type FoundTeamEvent } from "../git/found-team.ts";
import { preferredGit } from "../git-backup/automation.ts";
import type { TeamFoundHost } from "../../../contracts/guard-team.ts";

export function createTeamFoundHost(options: {
  readonly carrier: GitCarrier;
  readonly gitOptions: GitCarrierOptions;
  readonly program: () => string | undefined;
  readonly syncOn: () => boolean;
  readonly beforeMarker?: (event: FoundTeamEvent) => Promise<void> | void;
  readonly onMarkerFailed?: () => Promise<void> | void;
  readonly onMarkerWritten?: (event: FoundTeamEvent) => Promise<void> | void;
}): TeamFoundHost {
  const shared = {
    root: options.gitOptions.root,
    configDir: options.gitOptions.configDir,
    gitPath: () => preferredGit(options.gitOptions, options.program()),
    syncOn: options.syncOn,
    ensurePrivateExcluded: (signal: AbortSignal) => options.carrier.ensurePrivateFolderExcluded(signal),
    ...(options.beforeMarker && { beforeMarker: options.beforeMarker }),
    ...(options.onMarkerFailed && { onMarkerFailed: options.onMarkerFailed }),
    ...(options.onMarkerWritten && { onMarkerWritten: options.onMarkerWritten }),
  };
  return {
    look: (folder, signal) => inspectTeamFounding(shared, folder, signal),
    found: (wish, signal) => foundTeamInGit(shared, wish, signal),
  };
}

export function backupDesk(host: DeskHost) {
  return createDesk(host, setup, catalogue);
}

interface Place {
  readonly app: App;
  readonly clock: Clock;
  readonly obsidianSync: () => boolean;
  readonly signal: AbortSignal;
  readonly pages: Pick<PagesRuntime, "note" | "carriedMoves"> | undefined;
}

async function deviceDir(): Promise<string> {
  const { remote } = await import("electron");
  if (!remote?.app) throw new Error("No folder of this device");
  const folder = join(remote.app.getPath("userData"), "orbit");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  return folder;
}

export function importGitTimers(root: string, configDir: string, signal: AbortSignal) {
  return bringTimers({ root, configDir, deviceDir }, signal);
}

const sameVersion = (seen: string | null) => (now: Uint8Array | null) => now === null ? seen === null :
  seen !== null && blobId(seen.length === 64 ? "sha256" : "sha1", now) === seen;

export function incomingNotes(pages: Pick<PagesRuntime, "note"> | undefined, blocked: (path: string) => boolean): Pick<GitCarrierOptions, "note" | "waits"> {
  return {
    waits: path => !pages && isNote(path) ? "later" : blocked(path) ? "open" : null,
    async note(path, seen, bytes, install, guard) {
      if (!pages || blocked(path)) return false;
      return pages.note(path, sameVersion(seen), bytes, { guard, install: ready => install(() => !blocked(path) && ready()) });
    },
  };
}

interface OpenView {
  readonly file?: { readonly path?: string } | null;
  readonly getViewType?: () => string;
  readonly save?: unknown;
  readonly setViewData?: unknown;
  readonly requestSave?: unknown;
}

export function isBlockingView(view: unknown, path: string): boolean {
  const candidate = view as OpenView | null | undefined;
  if (candidate?.file?.path !== path) return false;
  const type = candidate.getViewType?.();
  const editable = typeof candidate.save === "function"
    || typeof candidate.setViewData === "function"
    || typeof candidate.requestSave === "function"
    || type === "canvas";
  if (!editable || type === "canvas" && readyCanvas(view)) return false;
  return !/\.md$/i.test(path) || type !== "markdown";
}

export function gitCarrier({ app, clock, obsidianSync, signal, pages }: Place) {
  const { vault, workspace } = app;
  function blocked(path: string): boolean {
    let found = false;
    workspace.iterateAllLeaves(({ view }) => {
      found ||= isBlockingView(view, path);
    });
    return found;
  }
  const plugins = (app as App & {
    plugins?: {
      plugins?: Record<string, import("../git-backup/automation.ts").RunningGit>;
      disablePlugin?(id: string): Promise<void>;
      enablePlugin?(id: string): Promise<void>;
    };
  }).plugins;
  const options: GitCarrierOptions = {
    root: (vault.adapter as FileSystemAdapter).getBasePath(), configDir: vault.configDir, deviceDir, clock, obsidianSync,
    runningGit: () => plugins?.plugins?.["obsidian-git"] ?? null,
    ...((plugins?.disablePlugin && plugins.enablePlugin) && {
      async reloadGit() {
        await plugins.disablePlugin!("obsidian-git");
        await plugins.enablePlugin!("obsidian-git");
      },
    }),
    openPaths: () => {
      const paths: string[] = [];
      workspace.iterateAllLeaves(({ view }) => {
        const path = (view as { file?: { path?: string } }).file?.path;
        if (path) paths.push(path);
      });
      return paths;
    },
    ...incomingNotes(pages, blocked),
    ...(pages && { carriedMoves: (pairs, verify, journal) => pages.carriedMoves(
      pairs.map(({ from, to, seen }) => ({ from, to, isSeen: sameVersion(seen) })), verify, fileIssue, journal,
    ) }),
  };
  const carrier = new GitCarrier(options);
  const attend = (win: Window) => {
    win.addEventListener("focus", () => carrier.attended(true), { signal });
    for (const event of ["compositionend", "pointerup"]) win.addEventListener(event, () => carrier.closed(), { signal, capture: true });
    for (const event of ["keydown", "pointerdown", "input"]) {
      win.addEventListener(event, () => carrier.attended(false, event === "input"), { signal, passive: true });
    }
  };
  attend(window);
  window.addEventListener("online", () => carrier.online(), { signal });
  const refs = [workspace.on("window-open", (_, win) => attend(win)), workspace.on("layout-change", () => carrier.closed())];
  signal.addEventListener("abort", () => { for (const ref of refs) workspace.offref(ref); }, { once: true });
  return { carrier, options };
}
