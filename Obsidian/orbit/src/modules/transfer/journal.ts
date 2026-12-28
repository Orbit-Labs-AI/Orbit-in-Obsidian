import type { LegacyEdition, TakeoverPhase, TransferHost } from "../../contracts/transfer.ts";
import type { HotkeyTakeoverRecord } from "./commands.ts";
import type { LegacySurfaceSnapshot } from "./surface.ts";

export const JOURNAL_SCHEMA = 1;

export interface FileDigestEntry {
  readonly path: string;
  readonly existedBefore: boolean;
  readonly beforeSha256: string | null;
  readonly afterSha256: string | null;
}

export interface TakeoverJournal {
  readonly schema: typeof JOURNAL_SCHEMA;
  readonly runId: string;
  readonly edition: LegacyEdition;
  readonly phase: TakeoverPhase;
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly originalCommunityPlugins: readonly string[];
  readonly originalLegacyEnabled: readonly string[];
  readonly disabledLegacy: readonly string[];
  readonly files: Readonly<Record<string, FileDigestEntry>>;
  readonly hotkeys?: HotkeyTakeoverRecord;
  readonly surface?: LegacySurfaceSnapshot;
  readonly storeStatus: "pending" | "partial" | "done";
  readonly migratedKeys: readonly string[];
  readonly missingFields: readonly string[];
  readonly comebackNotifiedWave: number;
  readonly lastComebackSignature: string;
  readonly lastError?: string;
}

export function journalPathOf(configDir: string): string {
  return `${configDir}/plugins/orbit/takeover-journal.json`;
}

export async function readJournal(host: TransferHost): Promise<TakeoverJournal | null> {
  const raw = await host.readFile(journalPathOf(host.configDir));
  if (raw === null || raw.trim() === "") return null;
  try {
    const parsed = JSON.parse(raw) as Partial<TakeoverJournal>;
    if (!parsed || typeof parsed !== "object" || parsed.schema !== JOURNAL_SCHEMA || typeof parsed.phase !== "string") {
      return null;
    }
    return parsed as TakeoverJournal;
  } catch {
    return null;
  }
}

export async function writeJournal(host: TransferHost, journal: TakeoverJournal): Promise<void> {
  await host.writeFileAtomic(journalPathOf(host.configDir), `${JSON.stringify(journal, null, 2)}\n`);
}

export async function recordFileBefore(
  host: TransferHost,
  path: string,
): Promise<{ readonly existedBefore: boolean; readonly beforeSha256: string | null; readonly content: string | null }> {
  const content = await host.readFile(path);
  if (content === null) return { existedBefore: false, beforeSha256: null, content: null };
  return { existedBefore: true, beforeSha256: await host.sha256(content), content };
}

export async function canSafelyRollbackFile(
  host: TransferHost,
  entry: FileDigestEntry,
): Promise<{ readonly safe: boolean; readonly reason?: string }> {
  const current = await host.readFile(entry.path);
  if (entry.afterSha256 === null) {
    return { safe: true };
  }
  if (current === null) {
    return { safe: false, reason: `File ${entry.path} was removed after takeover` };
  }
  const currentSha = await host.sha256(current);
  if (currentSha !== entry.afterSha256) {
    return { safe: false, reason: `File ${entry.path} was modified after takeover (digest mismatch)` };
  }
  return { safe: true };
}

export function isInterruptedPhase(phase: TakeoverPhase): boolean {
  return phase !== "idle"
    && phase !== "taken-over"
    && phase !== "handed-back"
    && phase !== "rolled-back";
}
