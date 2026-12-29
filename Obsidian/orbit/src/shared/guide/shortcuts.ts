import type { GuideDeviceHotkeys, GuideLanguage, GuidePlatform } from "./types.ts";

export interface AdaptGuideOptions {
  readonly language: GuideLanguage;
  readonly platform: GuidePlatform;
  readonly hotkeys?: GuideDeviceHotkeys | undefined;
}

const MAC_KEY: Readonly<Record<string, string>> = {
  Mod: "⌘",
  Cmd: "⌘",
  Meta: "⌘",
  Alt: "⌥",
  Option: "⌥",
  Shift: "⇧",
  Ctrl: "⌃",
  Control: "⌃",
  Enter: "↵",
  Escape: "esc",
  Esc: "esc",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Backspace: "⌫",
};

const OTHER_KEY: Readonly<Record<string, string>> = {
  Mod: "Ctrl",
  Cmd: "Ctrl",
  Ctrl: "Ctrl",
  Control: "Ctrl",
  Alt: "Alt",
  Option: "Alt",
  Shift: "Shift",
  Enter: "Enter",
  Escape: "Esc",
  Esc: "Esc",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Backspace: "Backspace",
};

export function formatDeviceKey(mac: boolean, raw: string): string {
  const parts = raw.split("+").map(part => part.trim()).filter(Boolean);
  return parts.map(part => (mac ? MAC_KEY : OTHER_KEY)[part] ?? (part.length === 1 ? part.toUpperCase() : part)).join(mac ? "" : "+");
}

function stripGuideHeader(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let index = 0;
  while (index < lines.length && !lines[index]!.trim()) index++;
  if (index < lines.length && /^#\s+/.test(lines[index]!)) index++;
  while (index < lines.length && !lines[index]!.trim()) index++;
  if (index < lines.length && /^(?:\[English\]\([^)]+\)\s*\|\s*简体中文|English\s*\|\s*\[简体中文\]\([^)]+\))$/.test(lines[index]!.trim())) {
    index++;
  }
  while (index < lines.length && !lines[index]!.trim()) index++;
  return lines.slice(index).join("\n");
}

function replaceOutsideCode(line: string, transform: (segment: string) => string): string {
  const parts = line.split(/(`[^`]+`)/g);
  return parts.map((part, idx) => idx % 2 === 1 ? part : transform(part)).join("");
}

function resolveKey(rawMac: string, rawOther: string, platform: GuidePlatform, hotkeys?: GuideDeviceHotkeys, commandId?: string): string {
  if (commandId && hotkeys) {
    const custom = hotkeys.forCommand(commandId);
    if (custom) return custom;
  }
  return platform === "mac" ? formatDeviceKey(true, rawMac) : formatDeviceKey(false, rawOther);
}

function adaptLine(text: string, { language, platform, hotkeys }: AdaptGuideOptions): string {
  const isPhone = platform === "phone";
  const isMac = platform === "mac";
  let out = text;

  // 1. Named command followed by first-shortcut parenthetical (English & Chinese)
  out = out.replace(
    /\*\*([^*\r\n]+)\*\*\s*\(its first shortcut is ([A-Za-z0-9+._-]+) on macOS,\s*([A-Za-z0-9+._-]+) on Windows and Linux\)/g,
    (_, cmd: string, macKey: string, winKey: string) => {
      if (isPhone) return `**${cmd}**`;
      const custom = hotkeys?.forCommand(cmd);
      if (custom === "") return `**${cmd}**`;
      const shown = custom ?? formatDeviceKey(isMac, isMac ? macKey : winKey);
      return `**${cmd}** (${shown})`;
    },
  );
  out = out.replace(
    /\*\*([^*\r\n]+)\*\*\s*（最初设定的快捷键在 macOS 上是 ([A-Za-z0-9+._-]+)，在 Windows 和 Linux 上是 ([A-Za-z0-9+._-]+)）/g,
    (_, cmd: string, macKey: string, winKey: string) => {
      if (isPhone) return `**${cmd}**`;
      const custom = hotkeys?.forCommand(cmd);
      if (custom === "") return `**${cmd}**`;
      const shown = custom ?? formatDeviceKey(isMac, isMac ? macKey : winKey);
      return `**${cmd}**（${shown}）`;
    },
  );

  // 2. Command palette open phrases
  const paletteKey = resolveKey("Cmd+P", "Ctrl+P", platform, hotkeys, "command-palette:open");
  if (isPhone) {
    out = out
      .replace(/Open the command palette with Cmd\+P \(Ctrl\+P on Windows and Linux\) and /g, "Open the command palette and ")
      .replace(/\s*\(Cmd\+P on macOS,\s*Ctrl\+P on Windows and Linux\)/g, "")
      .replace(/按 Cmd\+P（Windows 和 Linux 按 Ctrl\+P）打开命令面板/g, "打开命令面板");
  } else {
    out = out
      .replace(/Cmd\+P \(Ctrl\+P on Windows and Linux\)/g, paletteKey)
      .replace(/\(Cmd\+P on macOS,\s*Ctrl\+P on Windows and Linux\)/g, `(${paletteKey})`)
      .replace(/Cmd\+P（Windows 和 Linux 按 Ctrl\+P）/g, paletteKey);
  }

  // 3. Generic OS-paired shortcut expressions (Cmd+X ... Ctrl+X ...)
  if (isPhone) {
    out = out
      .replace(/\s*\((?:or\s+)?Cmd\+[A-Za-z0-9+._-]+ on macOS,\s*Ctrl\+[A-Za-z0-9+._-]+ on Windows and Linux\)/g, "")
      .replace(/\s*or Cmd\+[A-Za-z0-9+._-]+ \(Ctrl\+[A-Za-z0-9+._-]+ on Windows and Linux\)/g, "")
      .replace(/\s*（(?:或者在 macOS 上按 )?Cmd\+[A-Za-z0-9+._-]+，(?:在 )?Windows 和 Linux (?:上)?按 Ctrl\+[A-Za-z0-9+._-]+）/g, "")
      .replace(/，或按 Cmd\+[A-Za-z0-9+._-]+（Windows 和 Linux 按 Ctrl\+[A-Za-z0-9+._-]+）/g, "");
  } else {
    out = out
      .replace(
        /\((or\s+)?(Cmd\+[A-Za-z0-9+._-]+) on macOS,\s*(Ctrl\+[A-Za-z0-9+._-]+) on Windows and Linux\)/g,
        (_, orWord: string | undefined, macKey: string, winKey: string) =>
          `(${orWord ?? ""}${formatDeviceKey(isMac, isMac ? macKey : winKey)})`,
      )
      .replace(
        /(Cmd\+[A-Za-z0-9+._-]+) \((Ctrl\+[A-Za-z0-9+._-]+) on Windows and Linux\)/g,
        (_, macKey: string, winKey: string) => formatDeviceKey(isMac, isMac ? macKey : winKey),
      )
      .replace(
        /（(或者)?在 macOS 上按 (Cmd\+[A-Za-z0-9+._-]+)，在 Windows 和 Linux 上按 (Ctrl\+[A-Za-z0-9+._-]+)）/g,
        (_, orWord: string | undefined, macKey: string, winKey: string) =>
          `（${orWord ? "或者按 " : ""}${formatDeviceKey(isMac, isMac ? macKey : winKey)}）`,
      )
      .replace(
        /(Cmd\+[A-Za-z0-9+._-]+)（Windows 和 Linux 按 (Ctrl\+[A-Za-z0-9+._-]+)）/g,
        (_, macKey: string, winKey: string) => formatDeviceKey(isMac, isMac ? macKey : winKey),
      );
  }

  // 4. Bold commands with a custom hotkey set on this desktop device (when not already followed by one)
  if (!isPhone && hotkeys) {
    out = out.replace(/\*\*([^*\r\n]+)\*\*(?!\s*[（(])/g, (full, cmd: string) => {
      const bound = hotkeys.forCommand(cmd);
      if (!bound) return full;
      return language === "zh" ? `**${cmd}**（${bound}）` : `**${cmd}** (${bound})`;
    });
  }

  return out;
}

export function adaptGuideMarkdown(markdown: string, options: AdaptGuideOptions): string {
  const body = stripGuideHeader(markdown);
  let inFence = false;
  return body
    .split("\n")
    .map(line => {
      if (/^\s*(?:```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return replaceOutsideCode(line, segment => adaptLine(segment, options));
    })
    .join("\n");
}

export function parseGuideLink(href: string, currentPageId: string): { readonly page: string; readonly anchor?: string | undefined } | null {
  const trimmed = href.trim();
  if (!trimmed || /^(?:https?:|mailto:|obsidian:)/i.test(trimmed)) return null;
  const hashIdx = trimmed.indexOf("#");
  const rawPath = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const rawAnchor = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : "";
  const anchor = rawAnchor ? (() => { try { return decodeURIComponent(rawAnchor); } catch { return rawAnchor; } })() : undefined;
  if (!rawPath) return { page: currentPageId, ...(anchor ? { anchor } : {}) };
  const cleaned = rawPath.replace(/^app:\/\/[^/]+\//i, "").replace(/^guide:/, "").replace(/^\.\//, "").replace(/^docs\/guide\//, "").replace(/^guide\//, "");
  if (cleaned.includes("/")) return null;
  const page = cleaned.replace(/\.zh-CN\.md$/i, "").replace(/\.md$/i, "");
  if (!page || !/^[a-z0-9-]+$/i.test(page)) return null;
  return { page, ...(anchor ? { anchor } : {}) };
}
