import { command, contract, flag, list, operation, service, shape, text } from "../kernel/index.ts";

export type LegacyEdition = "team" | "personal" | "mixed" | "none";
export interface HotkeySpec {
  readonly modifiers: readonly string[];
  readonly key: string;
}

export type HotkeysMap = Readonly<Record<string, readonly HotkeySpec[]>>;


export interface Kept {
  list?: string[];
  added?: HotkeysMap;
  sources?: string[];
}

export interface TransferSupport {
  recordsReady?(): boolean;
  carrierReady?(): boolean;
  allSent?(): boolean;
  listIsLocal?(): boolean;
  carrierRunning?(): boolean;
}

export interface TransferHost {
  inspect(): Promise<{ installed: string[]; carrierRunning: boolean }>;
  open(): void;
  handback(): Promise<void>;
}

export const transferHost = service<TransferHost>("transfer.host", {
  en: "Legacy plugin management is not available on this device.",
  zh: "此设备无法管理旧版插件。",
});


export const handback = operation({
  id: "transfer.handback", feature: "transfer.handoff-journal",
  does: "reach", agent: "never", uses: [transferHost],
  name: { zh: "切回旧版插件", en: "Switch back to legacy plugins" },
  what: { zh: "还原这台设备原来的插件列表并重新加载 Obsidian。", en: "Restore this device’s plugin list and reload Obsidian." },
  input: shape({}), output: shape({}),
  says: (_, language) => language === "zh" ? "切回旧版插件" : "Switch back to legacy plugins",
});

export const inspect = operation({
  id: "transfer.inspect", feature: "transfer.plugin-takeover",
  does: "read", agent: "may", uses: [transferHost],
  name: { zh: "检查旧版插件和同步状态", en: "Check legacy plugins and sync status" },
  what: { zh: "列出已安装的旧版插件，检查新版同步是否运行。", en: "List installed legacy plugins and check whether Orbit sync is running." },
  input: shape({}), output: shape({ installed: list(text(80), 32), carrierRunning: flag() }),
});

export const openTransfer = operation({
  id: "transfer.open",
  feature: "transfer.plugin-takeover",
  does: "read",
  agent: "may",
  uses: [transferHost],
  name: { zh: "查看旧版插件", en: "Review legacy plugins" },
  what: { zh: "打开旧版插件接管状态与预览窗口。", en: "Opens the legacy plugin takeover status and preview dialog." },
  input: shape({}),
  output: shape({ shown: flag() }),
});


export const transferModule = contract({
  id: "transfer", fixed: true,
  name: { zh: "迁移", en: "Migration" },
  what: { zh: "检查旧版插件，或在重新加载后切回旧版。", en: "Check legacy plugins or switch back on reload." },
  operations: { handback, inspect, open: openTransfer },
  gives: [command(openTransfer, { icon: "arrow-right-left" })],
  skill: {
    zh: "先用 transfer.inspect 查看旧版插件；切回由本人确认。",
    en: "Use transfer.inspect to check legacy plugins. Only the person can switch back.",
  },
});
