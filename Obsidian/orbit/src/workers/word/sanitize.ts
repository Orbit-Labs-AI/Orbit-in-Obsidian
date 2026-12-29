const XML_ILLEGAL_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export function sanitizeXmlText(input: string): string {
  const cleaned = input.replace(XML_ILLEGAL_CONTROL, "");
  let out = "";
  for (let i = 0; i < cleaned.length; i++) {
    const code = cleaned.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < cleaned.length ? cleaned.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += cleaned[i]! + cleaned[i + 1]!;
        i++;
      } else {
        out += "\uFFFD";
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      out += "\uFFFD";
    } else {
      out += cleaned[i]!;
    }
  }
  return out;
}

export function escapeXml(input: string): string {
  return sanitizeXmlText(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const SAFE_SCHEMES = new Set(["http:", "https:", "mailto:", "obsidian:"]);

export function sanitizeUrl(raw: string): string | null {
  const trimmed = sanitizeXmlText(raw).trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("#")) {
    return trimmed.length > 1 ? trimmed : null;
  }
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx <= 0) return null;
  const scheme = trimmed.slice(0, colonIdx + 1).toLowerCase();
  if (!SAFE_SCHEMES.has(scheme)) return null;
  let out = "";
  for (let i = 0; i < trimmed.length; ) {
    const cp = trimmed.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    const ch = trimmed.slice(i, i + step);
    if (ch === "%" && i + 2 < trimmed.length && /^[0-9a-fA-F]{2}$/.test(trimmed.slice(i + 1, i + 3))) {
      out += trimmed.slice(i, i + 3);
      i += 3;
      continue;
    }
    if (cp <= 0x20 || cp >= 0x7f || /[<>"{}|\\^\x60]/.test(ch)) {
      out += encodeURIComponent(ch);
    } else {
      out += ch;
    }
    i += step;
  }
  return out;
}

export function normalizeHex(color: string | undefined, fallback: string): string {
  if (!color) return fallback;
  const raw = color.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(raw)) return raw.toUpperCase();
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return (raw[0]! + raw[0]! + raw[1]! + raw[1]! + raw[2]! + raw[2]!).toUpperCase();
  }
  return fallback;
}

export function makeBookmarkName(raw: string | undefined, fallbackPrefix: string, used: Set<string>): string {
  const sanitized = sanitizeXmlText(raw ?? "")
    .replace(/[^A-Za-z0-9_\-]/g, "_")
    .replace(/-/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  let base = sanitized.length > 0 ? sanitized : fallbackPrefix;
  if (!/^[A-Za-z_]/.test(base)) {
    base = "b_" + base;
  }
  base = base.slice(0, 34);
  let candidate = base;
  let counter = 2;
  while (used.has(candidate)) {
    const suffix = "_" + counter;
    candidate = base.slice(0, 40 - suffix.length) + suffix;
    counter++;
  }
  used.add(candidate);
  return candidate;
}

export function mmToTwip(mm: number): number {
  return Math.round((mm / 25.4) * 1440);
}

export function ptToHalfPt(pt: number): number {
  return Math.round(pt * 2);
}

export function ptToTwip(pt: number): number {
  return Math.round(pt * 20);
}

export function twipToPx(twip: number): number {
  return (twip / 1440) * 96;
}
