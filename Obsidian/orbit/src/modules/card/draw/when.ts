import type { CardLook } from "../parts.ts";
import type { Language } from "../../../ui/index.ts";

const DAY: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" };
const localeOf = (language: Language): string => (language === "zh" ? "zh-CN" : "en");

type FmtKind = "count" | "number" | "cal" | "day" | "dt";
const formatters = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();

function numberFmt(kind: "count" | "number", language: Language): Intl.NumberFormat {
  const locale = localeOf(language);
  const key = `${locale}\0${kind}`;
  let cached = formatters.get(key) as Intl.NumberFormat | undefined;
  if (!cached) {
    cached = kind === "count"
      ? new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 })
      : new Intl.NumberFormat(locale);
    formatters.set(key, cached);
  }
  return cached;
}

function dateFmt(kind: "cal" | "day" | "dt", language: Language): Intl.DateTimeFormat {
  const locale = localeOf(language);
  const key = `${locale}\0${kind}`;
  let cached = formatters.get(key) as Intl.DateTimeFormat | undefined;
  if (!cached) {
    cached = kind === "cal"
      ? new Intl.DateTimeFormat(locale, { ...DAY, timeZone: "UTC" })
      : kind === "day"
        ? new Intl.DateTimeFormat(locale, DAY)
        : new Intl.DateTimeFormat(locale, { ...DAY, hour: "numeric", minute: "2-digit" });
    formatters.set(key, cached);
  }
  return cached;
}

export function formatDuration(ms: number | undefined): string {
  const total = Math.max(0, Math.round((ms || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

export const formatCount = (value: number, language: Language): string =>
  numberFmt("count", language).format(value);

export const formatNumber = (value: number, language: Language): string =>
  numberFmt("number", language).format(value);

export function formatDate(iso: string, dateFormat: CardLook["dateFormat"], language: Language): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const kind: FmtKind = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? "cal" : dateFormat === "date" ? "day" : "dt";
  return dateFmt(kind, language).format(date);
}

export const langAttr = (raw: string): string | null =>
  /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(raw) && !/^(und|zxx|art|q[a-z]{2})$/i.test(raw) ? raw : null;

export function httpsUrl(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function videoUrl(raw: unknown): string | null {
  const safe = httpsUrl(raw);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    return parsed.hostname === "video.twimg.com" && !parsed.port ? parsed.href : null;
  } catch {
    return null;
  }
}

export function safePictureSrc(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  if (text.startsWith("blob:")) return text;
  if (/^data:image\/[a-z0-9.+-]+(?:;[a-z0-9=+-]+)*,/i.test(text)) return text;
  return null;
}
