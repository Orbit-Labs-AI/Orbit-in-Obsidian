import type { Feature, Name, Service } from "../kernel/index.ts";
import type * as services from "./services.ts";
import type { OutsideReply, OutsideRequest } from "./tool.ts";

export type HostPlatform = "mac" | "windows" | "linux" | "tablet" | "phone";

export interface HostDevice {
  readonly platform: HostPlatform;
  readonly system: Exclude<HostPlatform, "tablet" | "phone"> | "ios" | "android" | "other";
  readonly form: "computer" | "tablet" | "phone";
  readonly macKeys: boolean;
}

type ServiceName = {
  [K in keyof typeof services]: (typeof services)[K] extends Service ? K : never
}[keyof typeof services];

type Capability = ServiceName | "web" | "files" | "noteLinks" | "pages" | "disk" | "local" | "wake" | "git" | "cli" | "unknown" | "link";

export interface PlatformException {
  readonly kind: "another way" | "no";
  readonly says: Name;
}

interface Support {
  readonly feature: Feature;
  readonly name: Name;
  readonly platforms: "all" | { readonly windows?: PlatformException; readonly mobile?: PlatformException };
}

const appSave = {
  kind: "another way",
  says: {
    en: "Orbit keeps a second local copy of new records until the next start because a power cut can undo the last save.",
    zh: "断电可能使最后一次保存失效，因此 Orbit 会在这台设备上另存一份新记录，等下次启动时核对。",
  },
} as const;

const desktopCommand = {
  mobile: {
    kind: "no",
    says: {
      en: "Use Orbit’s actions here; the Obsidian command line needs a computer.",
      zh: "Obsidian 命令行需要电脑，请在这里直接使用 Orbit 的对应功能。",
    },
  },
} as const;

export const platformSupport = {
  privateFiles: { feature: "store.atomic-staging", name: { en: "Private attachments", zh: "私密附件" }, platforms: "all" },
  files: { feature: "host.safe-path", name: { en: "Vault files", zh: "仓库文件" }, platforms: "all" },
  noteLinks: { feature: "lint.links", name: { en: "Links between notes", zh: "笔记之间的链接" }, platforms: "all" },
  pages: { feature: "docmodel.patch", name: { en: "Edit a note", zh: "编辑笔记" }, platforms: "all" },
  disk: {
    feature: "host.atomic-write", name: { en: "Save records", zh: "保存记录" },
    platforms: { windows: appSave, mobile: appSave },
  },
  local: { feature: "store.drafts", name: { en: "Drafts on this device", zh: "这台设备的草稿" }, platforms: "all" },
  wake: { feature: "sync.wake", name: { en: "Catch up after sleep", zh: "唤醒后检查修改" }, platforms: "all" },
  surroundings: { feature: "ui.language", name: { en: "Window settings", zh: "窗口设置" }, platforms: "all" },
  banners: {
    feature: "notify.system-banners", name: { en: "System notifications", zh: "系统通知" },
    platforms: { mobile: { kind: "another way", says: {
      en: "Orbit shows notifications inside Obsidian when you return.",
      zh: "返回 Obsidian 时，Orbit 会在应用内显示通知。",
    } } },
  },
  themes: { feature: "ui.look", name: { en: "Obsidian themes", zh: "Obsidian 主题" }, platforms: "all" },
  secrets: { feature: "config.no-secrets", name: { en: "Secure key storage", zh: "安全密钥存储" }, platforms: "all" },
  workers: { feature: "agent.limits", name: { en: "Background work", zh: "后台工作" }, platforms: "all" },
  clipboard: {
    feature: "comment.copy", name: { en: "Copy to the clipboard", zh: "复制到剪贴板" },
    platforms: { mobile: { kind: "another way", says: {
      en: "If this device cannot copy the formatting, choose Copy text.",
      zh: "如果这台设备无法复制格式，请选择“复制纯文本”。",
    } } },
  },
  saveAs: {
    feature: "host.atomic-write", name: { en: "Save a copy", zh: "保存副本" },
    platforms: { mobile: { kind: "another way", says: {
      en: "If there is no file picker, save a copy in the vault and share it from there.",
      zh: "如果无法选择文件位置，请将副本保存到仓库，再从那里分享。",
    } } },
  },
  pdf: { feature: "search.files", name: { en: "Read a PDF", zh: "读取 PDF" }, platforms: "all" },
  printing: {
    feature: "export.pdf-engine", name: { en: "Print to PDF", zh: "打印为 PDF" },
    platforms: { mobile: { kind: "another way", says: {
      en: "Exports a single note as PDF through Obsidian 1.16 or newer without bookmarks, page ranges, headers and footers, or custom paper sizes.",
      zh: "在 Obsidian 1.16 及以上版本通过原生打印导出单篇笔记为 PDF，暂不支持书签、页码范围、页眉页脚或自定义纸张。",
    } } },
  },
  net: {
    feature: "host.offline-default", name: { en: "Network access", zh: "网络访问" },
    platforms: { mobile: { kind: "another way", says: {
      en: "If this device cannot stream a reply, Orbit shows it when it finishes.",
      zh: "如果这台设备不支持流式接收，Orbit 会在回复完整到达后显示。",
    } } },
  },
  web: {
    feature: "host.safe-fetch", name: { en: "Link previews", zh: "链接预览" },
    platforms: { mobile: { kind: "another way", says: {
      en: "Obsidian cannot check every redirect here, so previews load only when you tap.",
      zh: "这台设备无法检查每一次跳转，因此只有你点按后才会加载预览。",
    } } },
  },
  localEmbeddings: {
    feature: "model.search-models",
    name: { en: "Local search by meaning", zh: "本地按意思查找" },
    platforms: { mobile: { kind: "another way", says: {
      en: "Search by words, names and pinyin here. Local search by meaning needs a computer.",
      zh: "这里按文字、名称和拼音查找。本地按意思查找需要电脑。",
    } } },
  },
  ocr: {
    feature: "search.files",
    name: { en: "Local picture text recognition", zh: "本机图片文字识别" },
    platforms: {
      mobile: { kind: "another way", says: {
        en: "On a phone or tablet pictures are found by their names; words inside pictures are read on a computer.",
        zh: "手机和平板上按名称查找图片；图片中的文字请在电脑上进行本地识别。",
      } },
      windows: { kind: "another way", says: {
        en: "Windows OCR reads only installed recognition language packs, and WebP or HEIC pictures need Windows codecs.",
        zh: "Windows 文字识别只识别已安装的语言包，部分图片格式还需要系统解码器。",
      } },
    },
  },
  processes: {
    feature: "agent.programs", name: { en: "External programs", zh: "外部程序" },
    platforms: { mobile: { kind: "another way", says: {
      en: "Use the web agent here, or ask your computer to run an external program.",
      zh: "在这里使用联网 Agent，或请自己的电脑运行外部程序。",
    } } },
  },
  vaultHistory: {
    feature: "metrics.git-word-delta", name: { en: "Word counts from Git history", zh: "Git 历史字数统计" },
    platforms: { mobile: { kind: "another way", says: {
      en: "Your computer counts the words changed in Git history. The results sync here with your other records.",
      zh: "你的电脑会根据 Git 历史统计修改字数。结果会随其他记录同步到这里。",
    } } },
  },
  git: {
    feature: "sync.method-choice", name: { en: "Git backup", zh: "Git 备份" },
    platforms: { mobile: { kind: "another way", says: {
      en: "There is no Git backup unless your computer receives this vault through Obsidian Sync or a shared folder.",
      zh: "如果没有自己的电脑通过 Obsidian Sync 或共享文件夹接收这个仓库，就无法用 Git 备份。",
    } } },
  },
  cli: { feature: "host.cli-request", name: { en: "Command line", zh: "命令行" }, platforms: desktopCommand },
  unknown: { feature: "host.unknown-outcome", name: { en: "Check a late reply", zh: "核对延迟回复" }, platforms: desktopCommand },
  release: { feature: "metrics.overview", name: { en: "Orbit version", zh: "Orbit 版本" }, platforms: "all" },
  link: { feature: "host.uri-open", name: { en: "Open an Orbit link", zh: "打开 Orbit 链接" }, platforms: "all" },
} as const satisfies Record<Capability, Support>;

export function platformException(capability: keyof typeof platformSupport, platform: HostPlatform): PlatformException | undefined {
  const { platforms }: Support = platformSupport[capability];
  if (platforms === "all") return;
  if (platform === "phone" || platform === "tablet") return platforms.mobile;
  if (platform === "windows") return platforms.windows;
}

export const mobileBackupUnknown: Name = {
  en: "No Git backup has been confirmed for this vault.",
  zh: "尚未收到这个仓库的 Git 备份回执。",
};

export interface CommandRequest {
  readonly vault: string;
  readonly digest: string;
  readonly deadline: number;
  readonly request: OutsideRequest;
}

export type CommandReply = OutsideReply;
export type CommandQuery = { readonly request: string } | { readonly became: string };

export function outsideRequest(value: unknown): OutsideRequest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some(key => !["operation", "input", "key", "expect", "dry"].includes(key))) return null;
  const { operation, input = {}, key, expect, dry } = value as Partial<OutsideRequest>;
  if (typeof operation !== "string" || !/^[a-z][a-z0-9.-]{0,199}$/.test(operation)
    || key !== undefined && (typeof key !== "string" || !key || key.length > 300)
    || dry !== undefined && typeof dry !== "boolean"
    || expect !== undefined && (!Array.isArray(expect) || expect.some(item => typeof item !== "string"))) return null;
  return { operation, input, ...(key !== undefined && { key }), ...(expect !== undefined && { expect }), ...(dry !== undefined && { dry }) };
}

export const commandLine = {
  id: "orbit:request",
  maxBytes: 1_048_576,
  waitMs: 120_000,
  lateMs: 60_000,
  ready: "orbit:complete",
  declined: "orbit:rejected",
  pending: "orbit:pending",
  disabled: {
    en: "Orbit tools are off. Enable Tools in this vault before sending a request.",
    zh: "Orbit 工具已关闭。请在这个仓库中启用工具后再发送请求。",
  },
  unknown: {
    en: "Orbit has not replied. Check the result in Obsidian before repeating a change.",
    zh: "Orbit 尚未回复。请先在 Obsidian 中核对结果，再决定是否重复操作。",
  },
} as const;
