import type { Day, Key } from "../../kernel/index.ts";

const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\bsk-ant-[A-Za-z0-9_-]{12,}\b/g,
  /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{16,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /(\bhttps?:\/\/[^\s/:@]+:)[^\s/@]+@/gi,
  /([?&](?:api[_-]?key|token|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|auth)=)[^&#\s]+/gi,
];

export function stripSecrets(input: string): string {
  let out = input.toWellFormed();
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (_match, prefix?: string) => {
      if (typeof prefix === "string") {
        if (prefix.endsWith("=")) return `${prefix}[redacted]`;
        if (prefix.endsWith(":")) return `${prefix}[redacted]@`;
      }
      return "[redacted]";
    });
  }
  return out;
}

export function clip(input: string, max: number): string {
  const clean = stripSecrets(input)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .trim();
  if (clean.length <= max) return clean;
  if (max <= 0) return "";
  let cut = clean.slice(0, Math.max(0, max - 1));
  if (cut.length > 0) {
    const last = cut.charCodeAt(cut.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  }
  return cut.toWellFormed() + "…";
}

export function normalizeAddress(address: string, max: number): string {
  const trimmed = clip(address, max);
  if (trimmed.startsWith("file:")) {
    return ("file:" + trimmed.slice(5).replace(/\\+/g, "/")).slice(0, max).toWellFormed();
  }
  return trimmed;
}

export function normalizeItemKey(item: Key, max: number): Key {
  return normalizeAddress(item, max) as Key;
}

export function dayOf(momentIso: string, fallbackIso: string): Day {
  const parsed = Date.parse(momentIso);
  const iso = Number.isFinite(parsed) ? new Date(parsed).toISOString() : fallbackIso;
  return iso.slice(0, 10) as Day;
}
