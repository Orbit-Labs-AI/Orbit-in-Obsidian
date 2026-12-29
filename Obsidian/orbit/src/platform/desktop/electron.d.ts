declare module "electron" {
  export interface NativeImage {
    isEmpty(): boolean;
  }
  export const nativeImage: {
    createFromBuffer(buffer: Buffer): NativeImage;
  };
  export const clipboard: {
    write(data: { text?: string; html?: string; image?: NativeImage }): void;
    writeText(text: string): void;
  };
  export interface ElectronIpcRenderer {
    send(channel: string, ...args: unknown[]): void;
    sendSync(channel: string, ...args: unknown[]): unknown;
    once(channel: string, listener: (...args: unknown[]) => void): void;
    removeListener(channel: string, listener: (...args: unknown[]) => void): void;
  }
  export interface RemoteBrowserWindow {
    loadURL(url: string): Promise<void>;
    destroy(): void;
    isDestroyed(): boolean;
    readonly webContents: {
      printToPDF(options: Record<string, unknown>): Promise<Uint8Array>;
    };
  }
  export interface ElectronSaveDialogResult { canceled: boolean; filePath?: string; }
  export interface ElectronOpenDialogResult { canceled: boolean; filePaths?: string[]; }
  export interface ElectronRemote {
    session?: { defaultSession?: { resolveProxy(url: string): Promise<string> } };
    getCurrentWindow(): unknown;
    readonly app?: { getPath(name: "userData"): string };
    BrowserWindow?: new (options: Record<string, unknown>) => RemoteBrowserWindow;
    dialog: {
      showSaveDialog(browserWindow: unknown, options: Record<string, unknown>): Promise<ElectronSaveDialogResult>;
      showOpenDialog(browserWindow: unknown, options: Record<string, unknown>): Promise<ElectronOpenDialogResult>;
    };
  }
  export interface ElectronShell {
    openExternal(url: string): Promise<void>; openPath(targetPath: string): Promise<string> | void; }
  export const ipcRenderer: ElectronIpcRenderer;
  export const shell: ElectronShell;
  export const remote: ElectronRemote | undefined;
}
