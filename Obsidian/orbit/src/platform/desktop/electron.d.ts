declare module "electron" {
  export interface ElectronIpcRenderer {
    send(channel: string, ...args: unknown[]): void;
    sendSync(channel: string, ...args: unknown[]): unknown;
    once(channel: string, listener: (...args: unknown[]) => void): void;
    removeListener(channel: string, listener: (...args: unknown[]) => void): void;
  }
  export interface ElectronSaveDialogResult { canceled: boolean; filePath?: string; }
  export interface ElectronOpenDialogResult { canceled: boolean; filePaths?: string[]; }
  export interface ElectronRemote {
    getCurrentWindow(): unknown;
    dialog: {
      showSaveDialog(browserWindow: unknown, options: Record<string, unknown>): Promise<ElectronSaveDialogResult>;
      showOpenDialog(browserWindow: unknown, options: Record<string, unknown>): Promise<ElectronOpenDialogResult>;
    };
  }
  export interface ElectronShell { openPath(targetPath: string): Promise<string> | void; }
  export const ipcRenderer: ElectronIpcRenderer;
  export const shell: ElectronShell;
  export const remote: ElectronRemote | undefined;
}
