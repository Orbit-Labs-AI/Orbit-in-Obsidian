import type { CardLook } from "../parts.ts";
import { dateText, isDay, localDay, stampText } from "../../../shared/day.ts";
import type { Language } from "../../../ui/index.ts";

class Formats {
  readonly locale: string;
  #count?: Intl.NumberFormat;
  #number?: Intl.NumberFormat;

  constructor(locale: string) { this.locale = locale; }

  get count() { return this.#count ??= new Intl.NumberFormat(this.locale, { notation: "compact", maximumFractionDigits: 1 }); }
  get number() { return this.#number ??= new Intl.NumberFormat(this.locale); }
}

const formats = { en: new Formats("en"), zh: new Formats("zh-CN") };

export function formatDuration(ms: number | undefined): string {
  const total = Math.max(0, Math.round((ms || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

export const formatCount = (value: number, language: Language): string =>
  formats[language].count.format(value);

export const formatNumber = (value: number, language: Language): string =>
  formats[language].number.format(value);

export function formatDate(iso: string, dateFormat: CardLook["dateFormat"], language: Language): string {
  if (isDay(iso)) return dateText(iso, language);
  if (!Number.isFinite(Date.parse(iso))) return "";
  return dateFormat === "date" ? dateText(localDay(iso), language) : stampText(iso, language);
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
