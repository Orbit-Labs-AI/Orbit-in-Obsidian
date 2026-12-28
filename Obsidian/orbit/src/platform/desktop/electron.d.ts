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
  export const ipcRenderer: {
    send(channel: string, ...args: unknown[]): void;
    sendSync(channel: string, ...args: unknown[]): unknown;
    once(channel: string, listener: (...args: unknown[]) => void): void;
    removeListener(channel: string, listener: (...args: unknown[]) => void): void;
  };
  export interface RemoteBrowserWindow {
    loadURL(url: string): Promise<void>;
    destroy(): void;
    isDestroyed(): boolean;
    readonly webContents: {
      printToPDF(options: Record<string, unknown>): Promise<Uint8Array>;
    };
  }
  export const remote: {
    getCurrentWindow(): unknown;
    BrowserWindow?: new (options: Record<string, unknown>) => RemoteBrowserWindow;
    dialog?: {
      showSaveDialog(window: unknown, options: Record<string, unknown>): Promise<{ canceled: boolean; filePath?: string }>;
    };
  } | undefined;
}
