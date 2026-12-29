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
  export function onInterrupt(handler: (signal: string) => void): () => void;
}
