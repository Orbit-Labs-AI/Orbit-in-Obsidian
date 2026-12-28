import { service, signal, type By, type Gesture, type Json, type Language, type Moment, type Service, type Signal, type Words } from "../../kernel/index.ts";

export type Origin =
  | { readonly is: "typed" }
  | { readonly is: "orbit"; readonly by: By; readonly module: string }
  | { readonly is: "carrier" }
  | { readonly is: "other" };

export interface FileChange {
  readonly files: readonly { readonly path: string; readonly is: "created" | "changed" | "deleted"; readonly origin: Origin }[];
  readonly moved: readonly { readonly from: string; readonly to: string; readonly folder: boolean; readonly origin: Origin }[];
}

export interface FileInfo {
  readonly path: string;
  readonly bytes: number;
  readonly changed: number;
  readonly folder: boolean;
}

export interface Files {
  all(): Iterable<FileInfo>;
  get(path: string): FileInfo | undefined;
  read(path: string): Promise<string>;
  bytes(path: string): Promise<Uint8Array>;
  write(path: string, seen: string | null, text: string): Promise<boolean>;
  move(from: string, to: string): Promise<boolean>;
  trash(path: string): Promise<void>;
}

export const files: Service<Files> = service<Files>("files", {
  en: "Vault files are not available on this device.",
  zh: "当前设备无法访问笔记库文件。",
});

export const filesChanged: Signal<FileChange> = signal<FileChange>("host.filesChanged");

export interface NetRequest {
  readonly url: string;
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
  readonly most: number;
  readonly why: string;
}

export interface NetResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

export interface Net {
  fetch(request: NetRequest, signal: AbortSignal): Promise<NetResponse>;
  readonly online: boolean;
}

export const net: Service<Net> = service<Net>("net", {
  en: "Network access is not available on this device.",
  zh: "此设备当前无法访问网络。",
});

export interface Secrets {
  get(name: string): Promise<string | undefined>;
  set(name: string, value: string | null): Promise<void>;
}

export const secrets: Service<Secrets> = service<Secrets>("secrets", {
  en: "Secure key storage is not available on this device.",
  zh: "此设备不支持安全密钥存储。",
});

export interface ProcessCommand {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly input?: string | Uint8Array;
  readonly env?: Readonly<Record<string, string>>;
}

export interface ProcessResult {
  readonly code: number;
  readonly out: Uint8Array;
  readonly err: string;
}

export interface ProcessOpenCommand {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
}

export interface ProcessHandle {
  write(data: string | Uint8Array): Promise<void>;
  readonly out: AsyncIterable<Uint8Array>;
  readonly ended: Promise<number>;
}

export interface Processes {
  run(command: ProcessCommand, signal: AbortSignal): Promise<ProcessResult>;
  open(command: ProcessOpenCommand, signal: AbortSignal): ProcessHandle;
}

export const processes: Service<Processes> = service<Processes>("processes", {
  en: "Running external programs is only available on desktop.",
  zh: "仅桌面端支持运行外部程序。",
});

export interface WorkerChannel {
  post(message: unknown, move?: readonly unknown[]): void;
  readonly messages: AsyncIterable<unknown>;
}

export interface Workers {
  start(id: string, signal: AbortSignal): WorkerChannel;
}

export const workers: Service<Workers> = service<Workers>("workers", {
  en: "Background workers are not available on this device.",
  zh: "此设备不支持后台工作线程。",
});

export interface Surroundings {
  readonly language: Language;
  readonly dark: boolean;
  readonly fontSize: number;
  readonly timeZone: string;
  readonly reducedMotion: boolean;
  readonly online: boolean;
  readonly carrier: "git" | "obsidian-sync" | null;
}

export const surroundings: Service<Surroundings> = service<Surroundings>("surroundings", {
  en: "Window surroundings are not available on this device.",
  zh: "当前设备无法读取窗口环境信息。",
});

export const surroundingsChanged: Signal<Surroundings> = signal<Surroundings>("host.surroundingsChanged");

export interface Leaving {
  readonly until: Moment;
}

export const leaving: Signal<Leaving> = signal<Leaving>("host.leaving");

export interface ClipboardData {
  readonly text: string;
  readonly html?: string;
  readonly picture?: Uint8Array;
}

export interface Clipboard {
  write(data: ClipboardData): Promise<void>;
}

export const clipboard: Service<Clipboard> = service<Clipboard>("clipboard", {
  en: "Clipboard access is not available on this device.",
  zh: "此设备不支持写入剪贴板。",
});

export interface SaveAs {
  save(name: string, data: Uint8Array, by: Gesture): Promise<string | null>;
}

export const saveAs: Service<SaveAs> = service<SaveAs>("saveAs", {
  en: "Saving a file to another folder is not available on this device.",
  zh: "此设备不支持将文件另存到其他位置。",
});

export interface Printing {
  pdf(html: string, options: Json, signal: AbortSignal): Promise<Uint8Array>;
}

export const printing: Service<Printing> = service<Printing>("printing", {
  en: "PDF printing is only available on desktop.",
  zh: "仅桌面端支持 PDF 打印。",
});

export interface ServiceDescriptor {
  readonly service: Service<unknown>;
  readonly id: string;
  readonly missing: Words;
}

export const hostServices: readonly ServiceDescriptor[] = [
  { service: files, id: files.id, missing: files.missing },
  { service: surroundings, id: surroundings.id, missing: surroundings.missing },
  { service: net, id: net.id, missing: net.missing },
  { service: secrets, id: secrets.id, missing: secrets.missing },
  { service: processes, id: processes.id, missing: processes.missing },
  { service: workers, id: workers.id, missing: workers.missing },
  { service: clipboard, id: clipboard.id, missing: clipboard.missing },
  { service: saveAs, id: saveAs.id, missing: saveAs.missing },
  { service: printing, id: printing.id, missing: printing.missing },
];
