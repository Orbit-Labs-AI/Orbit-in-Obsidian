declare module "*orbit-collab-core/e2e/env.mjs" {
  export function assertIsolated(folder: string): Promise<string>;
  export function prepareProfile(userdata: string, options?: { asar?: string }): Promise<void>;
}

declare module "*orbit-collab-core/e2e/host.mjs" {
  export interface E2EDevice {
    name: string;
    home: string;
    userdata: string;
    vault: string;
    port: number;
    log: string;
  }

  export interface ProcessRow {
    pid: number;
    ppid: number;
    cpuSeconds: number;
    rssBytes: number;
    command: string;
  }

  export interface QuitReport {
    name: string;
    pid: number;
    how: string;
    gone: boolean;
    portClosed: boolean;
  }

  export interface EnablePluginsResult {
    enabled: string[];
    missing: string[];
    errors: Record<string, string>;
    versions: Record<string, string | null>;
    loading: string | null;
    trusted: boolean;
    settled: boolean;
  }

  export interface CdpClient {
    closed: boolean;
    on(method: string, receive: (message: Record<string, unknown>) => void): void;
    off(method: string, receive: (message: Record<string, unknown>) => void): void;
    send(method: string, params?: Record<string, unknown>, timeout?: number): Promise<Record<string, unknown>>;
    close(): void;
  }

  export const Cdp: { connect(url: string): Promise<CdpClient> };

  export class Host {
    device: E2EDevice;
    pid: number;
    cdp: CdpClient | null;
    consoleErrors: string[];
    constructor(device: E2EDevice, options?: { shots?: string; log?: (message: string) => void; probe?: string });
    launch(options?: { earlyAttach?: boolean }): Promise<void>;
    attach(target: { webSocketDebuggerUrl: string }, options?: { native: boolean }): Promise<void>;
    openVault(): Promise<void>;
    targets(): Promise<{ readonly id: string; readonly type: string; readonly webSocketDebuggerUrl: string }[]>;
    eval<T, A extends unknown[]>(fn: (...args: A) => T | Promise<T>, ...args: A): Promise<T>;
    raw(expression: string, timeout?: number): Promise<unknown>;
    waitFor<T, A extends unknown[]>(
      fn: (...args: A) => T | Promise<T>,
      args?: A,
      options?: { timeout?: number; interval?: number; label?: string },
    ): Promise<T>;
    enablePlugins(ids: string[], options?: { timeout?: number }): Promise<EnablePluginsResult>;
    waitForPluginLoads(ids: string[], timeout?: number): Promise<boolean>;
    type(text: string): Promise<void>;
    key(key: string, code?: string, keyCode?: number): Promise<void>;
    quit(): Promise<QuitReport>;
  }

  export function profileProcesses(userdata: string): Promise<ProcessRow[]>;
  export function ownsProcess(command: string, userdata: string, platform?: NodeJS.Platform): boolean;
  export function ownsProfile(command: string, profile: string, platform?: NodeJS.Platform): boolean;
  export function onInterrupt(handler: (signal: string) => void): () => void;
  export function stopProcessSync(pid: number, options?: { force?: boolean; tree?: boolean; platform?: NodeJS.Platform; timeoutMs?: number }): void;
  export function stopProcess(pid: number, options?: {
    force?: boolean;
    tree?: boolean;
    platform?: NodeJS.Platform;
    timeoutMs?: number;
    exec?: (command: string, args: readonly string[], options?: { windowsHide?: boolean; timeout?: number }) => Promise<unknown>;
    kill?: (pid: number, signal?: NodeJS.Signals | number) => void;
  }): Promise<void>;
}

declare module "*orbit-collab-core/plugins.mjs" {
  export const PLUGIN_FOLDERS: Readonly<Record<string, string>>;
}

declare module "*windows-app.mjs" {
  export const OBSIDIAN_VERSION: string;
  export const OBSIDIAN_WINDOWS_URL: string;
  export const OBSIDIAN_WINDOWS_SHA256: string;
  export const OBSIDIAN_LINUX_ARM64_URL: string;
  export const OBSIDIAN_LINUX_ARM64_SHA256: string;
  export function desktopInstaller(platform: NodeJS.Platform, arch: string): { url: string; sha256: string };
  export function unpackLinuxInstaller(installer: string, dir: string): Promise<string>;
  export function verifySha256(filePath: string, expectedHex: string): Promise<string>;
  export function downloadVerifiedInstaller(options: { url?: string; sha256?: string; destFile: string }): Promise<{ file: string; sha256: string; bytes: number; cached: boolean; ms: number }>;
  export function selectWindowsArchive(listing: string, arch?: string): string | null;
}
