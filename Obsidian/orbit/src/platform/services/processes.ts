import type { Processes } from "./contract.ts";

export interface ProcessStats {
  readonly starts: number;
  readonly active: number;
  readonly peak: number;
  readonly bytesIn: number;
  readonly bytesOut: number;
}

export interface ProcessesController {
  readonly service: Processes;
  readonly stats: ProcessStats;
  dispose(): Promise<void>;
}

export async function createObsidianProcesses(options: {
  readonly desktop: boolean;
  readonly signal: AbortSignal;
  readonly maxConcurrent?: number;
  readonly maxOutputBytes?: number;
  readonly defaultCwd?: string;
}): Promise<ProcessesController | undefined> {
  if (!options.desktop) return undefined;
  const mod = await import("../desktop/processes.ts");
  return mod.createDesktopProcesses({
    signal: options.signal,
    ...(options.maxConcurrent !== undefined ? { maxConcurrent: options.maxConcurrent } : {}),
    ...(options.maxOutputBytes !== undefined ? { maxOutputBytes: options.maxOutputBytes } : {}),
    ...(options.defaultCwd !== undefined ? { defaultCwd: options.defaultCwd } : {}),
  });
}
