import type { WebCardData } from "../../contracts/card.ts";
import { bomEncoding, headScanner } from "../../shared/web-head.ts";
import { cleanText, isSafeExternalUrl } from "./links.ts";

export const MAX_WEB_BYTES = 512 * 1024;
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  copy: "©",
  middot: "·",
};
const CHARSET_RE = /charset\s*=\s*["']?([\w-]+)/i;

export const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
};

export const decodeHtmlEntities = (input: string): string =>
  String(input ?? "").replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|([a-zA-Z]+));/g, (m, hex, dec, name) => {
    if (!hex && !dec) return NAMED_ENTITIES[String(name).toLowerCase()] ?? m;
    const cp = parseInt(hex || dec, hex ? 16 : 10);
    return cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : "";
  });

const attributesOf = (tag: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/(?:^|\s)([^\s=/<>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    const key = m[1]!.toLowerCase();
    if (!(key in out)) out[key] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return out;
};

export function decodeHtml(bytes: Uint8Array, contentType: string): string {
  const bom = bomEncoding(bytes);
  if (bom) return new TextDecoder(bom).decode(bytes);
  let enc = CHARSET_RE.exec(contentType)?.[1] ?? "";
  if (!enc) {
    headScanner((kind, raw) => {
      if (!enc && kind === "meta") {
        const a = attributesOf(raw);
        enc = a.charset ?? (CHARSET_RE.exec(a.content ?? "")?.[1] ?? "");
      }
    })(new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 65_536))));
  }
  try {
    return new TextDecoder(enc || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export function parseWebHead(html: string, url: string): WebCardData {
  const values = new Map<string, string>();
  let titleTag = "";
  let iconHref = "";
  headScanner((kind, raw) => {
    if (kind === "title") {
      if (!titleTag) titleTag = raw.replace(/^<title\b[^>]*>|<\/title>$/gi, "");
      return;
    }
    const a = attributesOf(raw);
    if (kind === "meta") {
      const val = a.content ? decodeHtmlEntities(a.content).trim() : "";
      if (!val) return;
      for (const attr of ["property", "name", "itemprop"] as const) {
        const k = a[attr]?.trim().toLowerCase();
        if (k && !values.has(k)) values.set(k, val);
      }
    } else if (a.href && /(?:^|\s)(?:shortcut\s+icon|icon|apple-touch-icon)(?:\s|$)/.test((a.rel ?? "").toLowerCase())) {
      const safe = isSafeExternalUrl(decodeHtmlEntities(a.href), url);
      if (safe && (!iconHref || /\bicon\b/i.test(a.rel ?? ""))) iconHref = safe;
    }
  })(html);
  const pick = (...keys: string[]) => keys.map(k => values.get(k)).find(Boolean) ?? "";
  return {
    kind: "web",
    v: 1,
    url,
    site: cleanText(pick("og:site_name", "application-name") || hostOf(url), 80),
    title: cleanText(pick("og:title", "twitter:title") || decodeHtmlEntities(titleTag), 200),
    description: cleanText(pick("og:description", "twitter:description", "description"), 400),
    picture: isSafeExternalUrl(pick("og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"), url),
    icon: iconHref,
    author: cleanText(pick("author", "article:author", "twitter:creator"), 100),
    date: cleanText(pick("article:published_time", "og:updated_time", "date", "pubdate", "publishdate", "article:modified_time"), 64),
  };
}

export function webCard(url: string, bytes: Uint8Array, contentType: string): WebCardData {
  return /text\/html|application\/xhtml\+xml/i.test(contentType)
    ? parseWebHead(decodeHtml(bytes.subarray(0, MAX_WEB_BYTES), contentType), url)
    : { kind: "web", v: 1, url, site: hostOf(url), title: "", description: "", picture: "", icon: "", author: "", date: "" };
}
