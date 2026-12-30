import type { HostDevice } from "./platform.ts";
import { list, moment, operation, service, shape, signal, text, type Gesture, type Json, type Key, type Language, type Moment, type Origin, type Service, type Signal } from "../kernel/index.ts";

export const hostId = "host", pagesId = "pages";

const passage = text(5_000_000);
const version = shape({ id: text(100), path: text(1000), at: moment(), before: passage, yours: passage, other: passage });
const showName = { en: "Show both versions of a passage", zh: "查看同一段落的两个版本" };
export const bothVersions = operation({
  id: "pages.both-versions", feature: "conflict.card", does: "read", agent: "may",
  name: showName,
  what: {
    en: "Shows what you wrote and the other version, for each passage of a note that was changed here and elsewhere at the same time.",
    zh: "对于在这里和别处同时改过的每个段落，显示你写的内容和另一个版本。",
  },
  input: shape({ path: text(1000) }), output: shape({ versions: list(version, 10_000) }),
});

export const deviceAccess = {
  auth: { net: "key" },
  model: { net: "key" },
  forge: { net: "connection", processes: "forge.auth-source" },
  card: { web: "card.fetch-online" },
  cite: { net: "cite.ask-registers", web: "cite.ask-registers" },
  export: { net: "never" },
  system: { net: "system.check-build" },
  agent: { processes: "agent.programs" },
} as const;

export interface LocalInventory {
  readonly supported: boolean;
  readonly storageBlocked?: boolean;
  readonly free: number;
  readonly bytes: number;
  readonly sha: string;
}

export interface LocalOffer {
  readonly bytes: number;
  readonly reserve: number;
  readonly free: number;
  readonly ticket: string;
  /** What runs the model and is fetched with it, when the computer has none. */
  readonly program?: { readonly name: string; readonly licence: string; readonly url: string; readonly bytes: number };
}

export interface LocalEmbeddings {
  inspect(): Promise<LocalInventory>;
  review(): Promise<LocalOffer>;
  install(ticket: string, stop?: AbortSignal): AsyncGenerator<number, void>;
  remove(sha: string): Promise<void>;
  stop(): void;
  embed(sha: string, texts: readonly string[], asking: { readonly signal: AbortSignal; leaves(): boolean }): Promise<readonly (readonly number[])[]>;
}

export const localEmbeddings = service<LocalEmbeddings>("localEmbeddings", {
  en: "Local search by meaning needs llama.cpp on a computer. Search by words still works.",
  zh: "本地按意思查找需要电脑上的 llama.cpp。仍然可以按文字查找。",
}, "named", ["install"]);

export interface NetRequest {
  readonly url: string;
  readonly redirect?: "manual";
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
  readonly most: number;
  readonly why: string;
}

/** `body` may be a function: it is asked once a place is free, and nothing is awaited between its answer and the request. If it throws, nothing was sent. */
export interface NetOpening extends Omit<NetRequest, "body" | "redirect"> {
  readonly body?: string | Uint8Array | (() => string | undefined);
  readonly modelServer?: {
    readonly id: Key<"server">;
    readonly revision: number;
    readonly account?: Key<"account">;
    readonly consent?: { readonly model: string; readonly work: string; readonly notice: string };
  };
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
  open(request: NetOpening, signal: AbortSignal): Promise<NetAnswer>;
  readonly streams: boolean;
  readonly online: boolean;
}

export const net: Service<Net> = service<Net>("net", {
  en: "Network access is not available on this device.",
  zh: "这台设备当前无法访问网络。",
}, "named");

export interface WebRequest {
  readonly url: string;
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
  zh: "这台设备无法访问公开网页。",
}, "named");

export interface Secrets {
  get(name: string): Promise<string | undefined>;
  set(name: string, value: string | null): Promise<void>;
}

export const secrets: Service<Secrets> = service<Secrets>("secrets", {
  en: "Secure key storage is not available on this device.",
  zh: "这台设备不支持安全密钥存储。",
}, "named");

export interface ProcessCommand {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly input?: string | Uint8Array;
  readonly env?: Readonly<Record<string, string>>;
}

/** `program`: where it was found, by the name that stays through its updates. */
export interface ProcessResult {
  readonly program?: string;
  readonly code: number;
  readonly out: Uint8Array;
  readonly err: string;
}

/** Without `cwd` a program starts in an empty folder of its own outside the vault, which goes when it has ended. `files` lie in that folder, for nobody else to read. */
export interface ProcessOpenCommand {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly files?: Readonly<Record<string, string | Uint8Array>>;
  readonly env?: Readonly<Record<string, string>>;
}

export interface ProcessHandle {
  write(data: string | Uint8Array): Promise<void>;
  closeInput?(): Promise<void>;
  readonly folder?: Promise<string>;
  readonly out: AsyncIterable<Uint8Array>;
  readonly errStream?: AsyncIterable<Uint8Array>;
  readonly err?: Promise<string>;
  readonly ended: Promise<number>;
}

export interface Processes {
  readonly windows?: boolean;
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
  zh: "这台设备不支持后台工作线程。",
}, "named", ["start"]);

export interface Surroundings extends HostDevice {
  readonly app: string;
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

/** The text of a note once it rests, and who changed it. `before` is null where the text before isn't known. */
export interface PageChange {
  readonly path: string;
  readonly origin: Origin;
  readonly before: string | null;
  readonly after: string;
  readonly saved: boolean;
}

export const pageChanged: Signal<PageChange> = signal<PageChange>("host.pageChanged");

export const themeFiles = ["theme.css", "manifest.json"] as const;
export type ThemeFile = typeof themeFiles[number];

/** The themes of Obsidian: which one its window wears, and the folder in which they lie. */
export interface Themes {
  /** As Obsidian names it, "" for its own look. Null where this version of Obsidian doesn't say it. */
  readonly worn: string | null;
  /** A theme, an accent color or a snippet has been chosen here, or this version of Obsidian doesn't say. */
  readonly chosen: boolean;
  /** The accent color that has been chosen; it counts in every theme. */
  readonly accent: string | null;
  has(theme: string): Promise<boolean>;
  /** Null where there is no such file, or only the beginning of what was being written when Obsidian ended. */
  read(theme: string): Promise<Readonly<Record<ThemeFile, string | null>>>;
  /** All of them or none. What it answers with puts back what was there before. */
  write(theme: string, files: Readonly<Partial<Record<ThemeFile, string>>>): Promise<() => Promise<void>>;
  /** Ends when the window wears it. If it doesn't, the one before is back and this is refused. */
  wear(theme: string): Promise<void>;
}

export const themes: Service<Themes> = service<Themes>("themes", {
  en: "The themes of Obsidian can't be reached here.",
  zh: "这里无法读取 Obsidian 的主题。",
}, "named");

export const themeChanged: Signal<string | null> = signal<string | null>("host.themeChanged");

export interface Leaving {
  readonly until: Moment;
}

/** Which Orbit runs on this device. */
export const release: Service<{ readonly version: string }> = service<{ readonly version: string }>("release", {
  en: "The version of Orbit isn’t known here.",
  zh: "这里无法得知 Orbit 的版本。",
});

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
  zh: "这台设备不支持写入剪贴板。",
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
  readonly os: "mac" | "windows" | "linux";
  changed?(tell: () => void, signal: AbortSignal): void;
  readonly state: BannerState;
  /** A window of this vault has the keyboard, so what Orbit says in it is seen. */
  readonly inFront: boolean;
  ask(): Promise<BannerState>;
  /** True once the system has taken it, which does not say that anybody saw it. It is closed when the signal ends. */
  show(banner: Banner, signal: AbortSignal): Promise<boolean>;
  /** Opens the page of the system where Obsidian is allowed to send notifications. Not there on systems without such a page. */
  openSettings?(): Promise<void>;
}

export const banners: Service<Banners> = service<Banners>("banners", {
  en: "This device has no banners of the system. Orbit tells you inside Obsidian instead.",
  zh: "这台设备没有系统横幅，Orbit 会在 Obsidian 里告诉你。",
}, ["notify"]);

export interface SaveAs {
  save(name: string, data: Uint8Array): Promise<string | null>;
}

export const saveAs: Service<SaveAs> = service<SaveAs>("saveAs", {
  en: "Saving a file to another folder is not available on this device.",
  zh: "这台设备不支持将文件另存到其他位置。",
}, "named");

export type NativePdfPageSize = "A3" | "A4" | "A5" | "Legal" | "Letter" | "Tabloid";
export type NativePdfMargins = 0 | 1 | 2;

export interface NativePdfRequest {
  readonly title: string;
  readonly pageSize: NativePdfPageSize;
  readonly landscape: boolean;
  readonly marginsType: NativePdfMargins;
  readonly html: string;
  readonly baseUrl: string;
}

export interface Printing {
  pdf(html: string, options: Json, signal: AbortSignal): Promise<Uint8Array>;
  printToPdf?(request: NativePdfRequest, signal: AbortSignal): Promise<void>;
}

export const printing: Service<Printing> = service<Printing>("printing", {
  en: "PDF printing requires desktop Obsidian or Obsidian 1.16 or newer on mobile.",
  zh: "PDF 打印需要桌面端 Obsidian，或移动端 1.16 及以上版本的 Obsidian。",
}, "named");

/** The words a PDF holds, page by page. */
export interface PdfPageImage {
  readonly page: number;
  readonly image: Uint8Array;
}

export interface OcrPauseGate {
  readonly paused: boolean;
  readonly signal: AbortSignal;
  pause(cause: string, on: boolean): void;
  onOpen(hear: () => void): () => void;
}

export interface Ocr {
  readonly kind: string;
  readonly gate?: OcrPauseGate | undefined;
  supported(): Promise<boolean>;
  recognize(image: Uint8Array, signal: AbortSignal): Promise<string>;
  report?(error: unknown): Promise<void>;
}

export const ocr = service<Ocr>("ocr", {
  en: "Reading words inside pictures on this computer is not available here.",
  zh: "此设备不支持在本机识别图片中的文字。",
}, "named");

export interface Pdf {
  /** Gives one entry for every page in reading order. Refuses with the codes of `search.list-excerpts`: locked, damaged, too-large, stopped. */
  read(bytes: Uint8Array, signal: AbortSignal): AsyncIterable<{ readonly page: number; readonly text: string }>;
  /** Renders only the pages asked for into PNG images in one pass, in reading order. */
  render?(bytes: Uint8Array, pages: readonly number[], signal: AbortSignal): Promise<readonly PdfPageImage[]>;
}

export const pdf: Service<Pdf> = service<Pdf>("pdf", {
  en: "PDF files can’t be read on this device.",
  zh: "此设备无法读取 PDF 文件。",
}, "named", ["read"]);

export interface VaultCommit {
  readonly id: string;
  /** When its author wrote it, in milliseconds. */
  readonly at: number;
  readonly author: { readonly name: string; readonly email: string; readonly local?: boolean; readonly person?: string };
  readonly message: string;
  /** What it changed. Empty for a merge, which only repeats what its parents say. */
  readonly changes: readonly {
    readonly path: string;
    /** Where the file lay before, if it was moved. */
    readonly was: string | null;
    /** What the file held before and after, as `contents` takes it; null where there was no file. */
    readonly before: string | null;
    readonly after: string | null;
  }[];
}

/** What Git remembers of all files of the vault. It only reads. No program starts before somebody asks, and none outlives the signal. */
export interface VaultHistory {
  /** The commit on which the vault stands; null in a repository that has none. */
  head(signal: AbortSignal): Promise<string | null>;
  /** As whom Git writes commits on this computer; null if nobody has told it. In a team this tells the person's own commits from those of the others. */
  self(signal: AbortSignal): Promise<VaultCommit["author"] | null>;
  /** Newest first, down to `after`, which isn't given again. Refused as "rewritten" if `after` no longer lies below `head`: then ask without it. */
  commits(head: string, after: string | null, signal: AbortSignal): AsyncIterable<VaultCommit>;
  /** Ask for many at once: they share one program. In the order asked, null for what isn't there. */
  contents(ids: readonly string[], signal: AbortSignal): AsyncIterable<Uint8Array | null>;
}

export const vaultHistory: Service<VaultHistory> = service<VaultHistory>("vaultHistory", {
  en: "Git’s history can only be read on a computer, in a vault that is a Git repository.",
  zh: "只有在电脑上、且仓库由 Git 管理时，才能读取 Git 历史。",
}, "named", ["commits", "contents"]);

/** Files that belong to private records, such as a picture in a chat. They lie where private records lie, by the same decision in the same place. */
export interface PrivateFiles {
  /** How far private records go from here. */
  readonly reach: "this-device" | "my-devices";
  /** Gives a name made from the bytes: the same bytes twice are one file. */
  put(bytes: Uint8Array): Promise<string>;
  /** Nothing for a file that is not on this device, or not yet. */
  get(name: string): Promise<Uint8Array | undefined>;
}

export const privateFiles: Service<PrivateFiles> = service<PrivateFiles>("privateFiles", {
  en: "This device can’t keep private files yet.",
  zh: "这台设备暂时不能保存私密文件。",
}, "named");
