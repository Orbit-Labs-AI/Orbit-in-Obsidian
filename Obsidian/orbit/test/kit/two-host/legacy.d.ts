declare module "*orbit-collab-core/e2e/env.mjs" {
  export function createEnv(options: { devices: []; fixture: "teamhub"; tmp: string }): Promise<{ remote: string }>;
  export function git(cwd: string, args: string[], home: string): Promise<string>;
  export function noreply(login: string): string;
}

declare module "*orbit-collab-core/e2e/host.mjs" {
  export interface Host {
    launch(options?: { earlyAttach?: boolean }): Promise<void>;
    verifyRecorder(): Promise<unknown>;
  }
  export function listProcesses(): Promise<ProcessRow[]>;
  export function ownsProcess(command: string, userdata: string): boolean;
}

declare module "*orbit-collab-core/e2e/lib.mjs" {
  import type { Host } from "*orbit-collab-core/e2e/host.mjs";
  export function actor(host: Host): Promise<string | null>;
  export function pauseSync(host: Host): Promise<string>;
  export function resumeSync(host: Host): Promise<string>;
  export function syncStatus(host: Host): Promise<Record<string, unknown> | null>;
  export function syncNow(host: Host, options?: { tries?: number }): Promise<Record<string, unknown> | null>;
  export function waitSynced(host: Host, timeout?: number): Promise<unknown>;
  export function readNote(host: Host, note: string): Promise<string | null>;
  export function runCommand(host: Host, id: string): Promise<boolean>;
  export function openAndPlaceCursor(host: Host, note: string, after: string): Promise<unknown>;
  export function pollUntil<T>(test: () => Promise<T>, options?: { tries?: number; waitMs?: number }): Promise<T | null>;
  export function pluginRequest(host: Host, plugin: string, body: object): Promise<{ ok: true; value: unknown } | { ok: false; error: string }>;
}
