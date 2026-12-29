import { service, signal, type Gesture, type Json, type Language, type Moment, type Service, type Signal } from "../kernel/index.ts";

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

export interface NetAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly out: AsyncIterable<Uint8Array>;
}

export interface Net {
  fetch(request: NetRequest, signal: AbortSignal): Promise<NetResponse>;
  open(request: NetRequest, signal: AbortSignal): Promise<NetAnswer>;
  readonly streams: boolean;
  readonly online: boolean;
}

export const net: Service<Net> = service<Net>("net", {
  en: "Network access is not available on this device.",
  zh: "此设备当前无法访问网络。",
}, "named");

type OperationCheckedPress = Gesture;

export interface WebRequest {
  readonly url: string;
  readonly press?: OperationCheckedPress | undefined;
  readonly kind: "head" | "page" | "picture";
  readonly most: number;
}

export type WebRoute = "direct" | "verified" | "http" | "http-verified" | "socks5" | "socks5-verified" | "phone";

export interface WebResponse extends NetResponse {
  readonly route: readonly WebRoute[];
  readonly unchecked?: { readonly en: string; readonly zh: string };
}

export interface Web {
  readonly online: boolean;
  readonly needsPress: boolean;
  fetch(request: WebRequest, signal: AbortSignal): Promise<WebResponse>;
}

export const web: Service<Web> = service<Web>("web", {
  en: "Public web pages are unavailable on this device.",
  zh: "此设备无法访问公开网页。",
}, "named");

export interface Secrets {
  get(name: string): Promise<string | undefined>;
  set(name: string, value: string | null): Promise<void>;
}

export const secrets: Service<Secrets> = service<Secrets>("secrets", {
  en: "Secure key storage is not available on this device.",
  zh: "此设备不支持安全密钥存储。",
}, "named");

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
}, "named", ["open"]);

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
}, "named", ["start"]);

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
}, "named");

export const surroundingsChanged: Signal<Surroundings> = signal<Surroundings>("host.surroundingsChanged");

export interface Leaving {
  readonly until: Moment;
}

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
}, "named");

export type BannerState = "allowed" | "undecided" | "blocked";

export interface Banner {
  readonly title: string;
  readonly body: string;
  /** A newer one with the same tag takes the place of the older one. */
  readonly tag: string;
  /** Somebody pressed it. A window of this vault is in front by then. */
  pressed(): void;
}

export interface Banners {
  readonly state: BannerState;
  /** A window of this vault has the keyboard, so what Orbit says in it is seen. */
  readonly inFront: boolean;
  ask(by: Gesture): Promise<BannerState>;
  /** True once the system has taken it, which does not say that anybody saw it. It is closed when the signal ends. */
  show(banner: Banner, signal: AbortSignal): Promise<boolean>;
  /** Opens the page of the system where Obsidian is allowed to send notifications. Not there on systems without such a page. */
  openSettings?(by: Gesture): Promise<void>;
}

export const banners: Service<Banners> = service<Banners>("banners", {
  en: "This device has no banners of the system. Orbit tells you inside Obsidian instead.",
  zh: "这台设备没有系统横幅，Orbit 会在 Obsidian 里告诉你。",
}, "named");

export interface SaveAs {
  save(name: string, data: Uint8Array, by: Gesture): Promise<string | null>;
}

export const saveAs: Service<SaveAs> = service<SaveAs>("saveAs", {
  en: "Saving a file to another folder is not available on this device.",
  zh: "此设备不支持将文件另存到其他位置。",
}, "named");

export interface Printing {
  pdf(html: string, options: Json, signal: AbortSignal): Promise<Uint8Array>;
}

export const printing: Service<Printing> = service<Printing>("printing", {
  en: "PDF printing is only available on desktop.",
  zh: "仅桌面端支持 PDF 打印。",
}, "named");
