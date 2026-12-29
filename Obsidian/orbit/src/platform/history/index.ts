import type { NoteSource, NoteVersions, SourceList, SourceState, VersionText } from "../../contracts/history.ts";
import type { Provider } from "../../kernel/index.ts";
import type { Local } from "../host/local.ts";
import { keptSource, personOnlyKeptSource } from "./kept.ts";
import { obsidianSyncSource } from "./obsidian-sync.ts";
import { recoverySource } from "./recovery.ts";

export async function desktopBackups() {
  const { BackupHistory } = await import("../desktop/history/backup.ts");
  return new BackupHistory();
}

type BackupHistory = Awaited<ReturnType<typeof desktopBackups>>;

export interface NoteVersionsOptions {
  readonly backupHistory?: BackupHistory | undefined;
  readonly app: unknown;
  readonly desktop: boolean;
  readonly root?: string | undefined;
  readonly gitPath?: string | undefined;
  readonly deviceDir?: string | undefined;
  readonly versions: () => Local | undefined;
  readonly now: () => number;
  readonly watchSync?: (listener: () => void) => () => void;
}

export interface NoteVersionsController {
  readonly backupHistory?: BackupHistory | undefined;
  readonly provider: Provider<NoteVersions>;
  dispose(): Promise<void>;
}

interface DisposableSource extends NoteSource {
  dispose(): Promise<void>;
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");
}

function unavailableGit(state: SourceState): DisposableSource {
  return {
    id: "git",
    async list(_path, _ask, signal): Promise<SourceList> {
      if (signal.aborted) throw abortError(signal);
      return { state, versions: [], next: null, mark: null };
    },
    async read(versions, signal) {
      if (signal.aborted) throw abortError(signal);
      const out = new Map<string, VersionText>();
      for (const item of versions) out.set(item.id, { is: "unreadable" });
      return out;
    },
    async dispose() {},
  };
}

function lazyDesktopGit(root: string, options: { readonly gitPath?: string; readonly deviceDir?: string; readonly backupHistory?: BackupHistory | undefined }): DisposableSource {
  let loaded: Promise<DisposableSource> | null = null;
  let instance: DisposableSource | null = null;
  let disposed = false;

  async function open(signal: AbortSignal): Promise<DisposableSource | null> {
    if (signal.aborted) throw abortError(signal);
    if (disposed) return null;
    if (instance) return instance;
    if (!loaded) {
      loaded = import("../desktop/history/git.ts").then(mod => {
        const created = mod.gitSource(root, options);
        if (disposed) {
          void created.dispose().catch(() => {});
          return unavailableGit("off");
        }
        instance = created;
        return created;
      }).catch(() => {
        loaded = null;
        return unavailableGit("unreadable");
      });
    }
    const source = await loaded;
    if (signal.aborted) throw abortError(signal);
    return disposed ? null : source;
  }

  return {
    id: "git",
    async list(path, ask, signal) {
      const source = await open(signal);
      if (!source) return { state: "off", versions: [], next: null, mark: null };
      return source.list(path, ask, signal);
    },
    async read(versions, signal) {
      const source = await open(signal);
      if (!source) return new Map(versions.map(v => [v.id, { is: "unreadable" as const }]));
      return source.read(versions, signal);
    },
    async authors(lines, signal) {
      const source = await open(signal);
      if (!source?.authors) return new Map();
      return source.authors(lines, signal);
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      const target = instance ?? (loaded ? await loaded.catch(() => null) : null);
      instance = null;
      loaded = null;
      if (target) await target.dispose().catch(() => {});
    },
  };
}

export function createNoteVersions(options: NoteVersionsOptions): NoteVersionsController {
  const git = !options.desktop
    ? unavailableGit("not-here")
    : options.root
      ? lazyDesktopGit(options.root, {
        backupHistory: options.backupHistory,
        ...(options.gitPath !== undefined ? { gitPath: options.gitPath } : {}),
        ...(options.deviceDir !== undefined ? { deviceDir: options.deviceDir } : {}),
      })
      : unavailableGit("off");
  const sync = obsidianSyncSource(options.app);
  const recovery = recoverySource(options.app);
  const kept = keptSource(options.versions, options.now);

  const onArrival = options.watchSync;
  const personSources: readonly NoteSource[] = [git, sync, recovery, kept];
  const agentSources: readonly NoteSource[] = [git, sync, recovery, personOnlyKeptSource];
  const personView: NoteVersions = onArrival ? { sources: personSources, onArrival } : { sources: personSources };
  const agentView: NoteVersions = onArrival ? { sources: agentSources, onArrival } : { sources: agentSources };

  return {
    backupHistory: options.backupHistory,
    provider: {
      for({ by }) {
        return by.agent ? agentView : personView;
      },
    },
    async dispose() {
      sync.dispose();
      recovery.dispose();
      kept.dispose();
      await git.dispose();
    },
  };
}

export { keptSource, personOnlyKeptSource } from "./kept.ts";
export { obsidianSyncSource, probeSyncPlugin } from "./obsidian-sync.ts";
export { fingerprint, probeRecoveryPlugin, recoverySource } from "./recovery.ts";
