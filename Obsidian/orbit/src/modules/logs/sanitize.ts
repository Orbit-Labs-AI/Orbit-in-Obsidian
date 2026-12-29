import type { Day, Key } from "../../kernel/index.ts";
import { stripSecrets } from "../../shared/secret.ts";

export function clip(input: string, max: number): string {
  const clean = stripSecrets(input.toWellFormed())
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
