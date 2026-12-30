import type { GuideDeviceHotkeys, GuideLanguage, GuidePlatform } from "./book.ts";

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

function keyHint(language: GuideLanguage, key: string): string {
  return language === "zh" ? `（${key}）` : ` (${key})`;
}

function withoutInlineKey(before: string, after: string, language: GuideLanguage): string {
  const main = before.replace(/(?:,? (?:or(?: use| press)?|with)|，?或(?:者)?按)\s*$/, "");
  if (main !== before) return main;
  if (language === "zh" && after.startsWith("打开")) return before.replace(/按\s*$/, "");
  // When the shortcut itself is the subject, keep the reference for the sentences that follow.
  const noun = { en: "a keyboard shortcut", zh: "快捷键" };
  return before.replace(/按\s*$/, "用").replace(/\bPress $/, "Use ") + noun[language];
}

function adaptLine(text: string, options: AdaptGuideOptions): string {
  const { language, platform } = options;
  const hotkeys = platform === "phone" ? undefined : options.hotkeys;
  const mac = platform === "mac";
  let out = "";
  let start = 0;
  // The Mac key can be in the parentheses, immediately before them, or repeated there after Mod+…
  for (const match of text.matchAll(/(?:(?:Cmd|Mod)\+[\w+.-]+\s*)?[（(][^()（）]*[）)]/g)) {
    const hint = match[0];
    const cmd = /\bCmd\+([\w+.-]+)/.exec(hint);
    const ctrl = /\bCtrl\+([\w+.-]+)/.exec(hint);
    if (!cmd || !ctrl || cmd[1] !== ctrl[1]) continue;

    const before = text.slice(start, match.index);
    start = match.index + hint.length;
    const inline = !/^[（(]/.test(hint);
    const command = !inline && /\*\*([^*]+)\*\*\s*$/.exec(before)?.[1];
    const custom = (command ? hotkeys?.forCommand(command) : undefined)
      ?? (cmd[0] === "Cmd+P" ? hotkeys?.forCommand("command-palette:open") : undefined);
    const key = platform === "phone" ? "" : custom ?? formatDeviceKey(mac, mac ? cmd[0] : ctrl[0]);
    if (inline) {
      const after = text.slice(start);
      out += key
        ? before + key + (language === "zh" && /^\p{Script=Han}/u.test(after) ? " " : "")
        : withoutInlineKey(before, after, language);
    } else {
      const alternative = /^\(or\b/.test(hint) ? "or " : /^（或/.test(hint) ? "或者按 " : "";
      out += before.trimEnd() + (key ? keyHint(language, alternative + key) : "");
    }
  }
  out += text.slice(start);

  if (!hotkeys) return out;
  return out.replace(/\*\*([^*\r\n]+)\*\*(\s*[（(])?/g, (full, cmd: string, hasHint: string | undefined) => {
    if (hasHint) return full;
    const bound = hotkeys.forCommand(cmd);
    return bound ? full + keyHint(language, bound) : full;
  });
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
