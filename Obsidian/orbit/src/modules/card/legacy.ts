import type {
  CardData,
  CardProviderId,
  GitHubItemKind,
  XCardData,
  XMedia,
  XSegment,
  XUser,
} from "../../contracts/card.ts";
import { cleanHandle, cleanText, ghTarget, isSafeExternalUrl, safeUrl } from "./links.ts";
import { buildXCard, ghItem, hostOf, resolveCard } from "./sources.ts";

export interface LegacyCardEntry {
  readonly refId: string;
  readonly url: string;
  readonly kind: CardProviderId;
  readonly data: CardData;
  readonly fetched: number;
  readonly used: number;
  readonly publicOnly: boolean;
  readonly partial: boolean;
}

export interface ConvertedLegacy {
  readonly entries: readonly LegacyCardEntry[];
  readonly heights: ReadonlyMap<string, number>;
}

const IMG_HOSTS = ["pbs.twimg.com", "abs.twimg.com"] as const;
const MAX_TIME = 10_000_000_000_000;

const clampTime = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) return 0;
  return Math.min(MAX_TIME, Math.max(0, Math.floor(v)));
};

function normalizeX(raw: any, fallbackUrl: string, quoted = false): XCardData | null {
  if (!/^\d{1,20}$/.test(String(raw.id ?? ""))) return null;
  const u = raw.user ?? raw.poster ?? {};
  const handle = cleanHandle(u.handle);
  const badge: XUser["badge"] = u.badge === "blue" || u.badge === "gold" || u.badge === "gray" ? u.badge : "";
  const user: XUser = {
    name: cleanText(u.name || handle, 100),
    handle,
    avatar: safeUrl(u.avatar, IMG_HOSTS) ?? "",
    square: Boolean(u.square),
    badge,
  };
  const segments: XSegment[] = Array.isArray(raw.segments)
    ? raw.segments
      .filter((s: any) => s && typeof s.text === "string")
      .map((s: any) => {
        const href = safeUrl(s.href);
        const shownAs = s.shownAs === "card" || s.shownAs === "quote" || s.shownAs === "article" ? s.shownAs : undefined;
        return {
          text: s.text,
          ...(href ? { href } : {}),
          ...(shownAs ? { shownAs } : {}),
        };
      })
    : (typeof raw.text === "string" && raw.text ? [{ text: raw.text }] : []);
  const media: XMedia[] = (Array.isArray(raw.media) ? raw.media : []).flatMap((m: any): XMedia[] => {
    const src = safeUrl(typeof m === "string" ? m : m?.src, IMG_HOSTS);
    if (!src) return [];
    if (typeof m === "string") return [{ kind: "photo", src, href: null, alt: "", w: 0, h: 0 }];
    return [m as XMedia];
  }).slice(0, 4);
  return buildXCard(
    String(raw.id),
    safeUrl(raw.url, ["x.com", "twitter.com"]) ?? fallbackUrl,
    user,
    String(raw.created ?? ""),
    String(raw.lang ?? ""),
    segments,
    {
      title: raw.title,
      description: raw.description,
      date: raw.date,
      media,
      card: raw.card ?? null,
      article: raw.article ?? null,
      quote: quoted || !raw.quote ? null : raw.quote.unavailable ? { unavailable: true }
        : normalizeX(raw.quote, `https://x.com/i/status/${raw.quote.id}`, true),
      communityNote: raw.communityNote ?? null,
      note: Boolean(raw.note),
      sensitive: Boolean(raw.sensitive),
      edited: Boolean(raw.edited),
      latest: typeof raw.latest === "string" ? raw.latest : null,
      partial: Boolean(raw.partial),
      replyTo: Array.isArray(raw.replyTo) ? raw.replyTo.map(cleanHandle).filter(Boolean) : [],
      replies: typeof raw.replies === "number" ? raw.replies : null,
      likes: typeof raw.likes === "number" ? raw.likes : null,
    },
  );
}

function urlFromLegacyKey(key: string, data: any): string {
  if (/^https?:\/\//i.test(key)) return key;
  if (key.startsWith("web:")) return key.slice(4);
  if (typeof data?.url === "string") return data.url;
  if (key.startsWith("x:")) return `https://x.com/i/status/${key.slice(2)}`;
  const m = /^github:([^:]+):(.+)$/.exec(key);
  if (!m) return "";
  if (m[1] === "repo") return `https://github.com/${m[2]}`;
  const sep = m[2]!.indexOf(m[1] === "commit" ? "@" : "#");
  if (sep <= 0) return "";
  const seg = m[1] === "commit" ? "commit" : m[1] === "pr" ? "pull" : "issues";
  return `https://github.com/${m[2]!.slice(0, sep)}/${seg}/${m[2]!.slice(sep + 1)}`;
}

function convertOne(key: string, payload: any, fetchedRaw: unknown, usedRaw: unknown, isPublic: boolean): LegacyCardEntry | null {
  const ref = resolveCard(urlFromLegacyKey(key, payload), true);
  if (!ref || !payload || typeof payload !== "object") return null;
  let data: CardData | null = null;
  if (ref.provider === "x") {
    data = normalizeX(payload, ref.url);
  } else if (ref.provider === "web") {
    const site = cleanText(payload.site || hostOf(ref.url), 80);
    if (site) {
      data = {
        kind: "web",
        v: 1,
        url: ref.url,
        site,
        title: cleanText(payload.title, 200),
        description: cleanText(payload.description ?? payload.text ?? "", 400),
        picture: isSafeExternalUrl(payload.picture ?? payload.image ?? "", ref.url),
        icon: isSafeExternalUrl(payload.icon ?? "", ref.url),
        author: cleanText(payload.author, 100),
        date: cleanText(payload.date, 64),
      };
    }
  } else if (isPublic) {
    const t = ghTarget(ref.url);
    const k = String(payload.itemKind ?? (payload.kind === "github" ? "" : payload.kind) ?? "");
    const kind: GitHubItemKind = k === "repo" || k === "commit" || k === "issue" || k === "pr" ? k : (t?.kind ?? "repo");
    if (t) data = ghItem({ ...t, kind }, payload, false);
  }
  if (!data) return null;
  const fetched = clampTime(fetchedRaw);
  return {
    refId: ref.id,
    url: ref.url,
    kind: ref.provider,
    data,
    fetched,
    used: clampTime(usedRaw ?? fetched),
    publicOnly: ref.provider === "github" ? true : isPublic,
    partial: Boolean(payload.partial),
  };
}

export function convertLegacyCaches(sources: readonly unknown[]): ConvertedLegacy {
  const merged = new Map<string, LegacyCardEntry>();
  const heights = new Map<string, number>();

  const keep = (entry: LegacyCardEntry | null) => {
    if (!entry) return;
    const prev = merged.get(entry.refId);
    const better = !prev
      || entry.fetched > prev.fetched
      || (entry.fetched === prev.fetched && !prev.data.picture && Boolean(entry.data.picture));
    if (better) merged.set(entry.refId, entry);
  };

  for (const saved of sources) {
    const raw = saved && typeof saved === "object" ? (saved as Record<string, any>) : null;
    if (!raw) continue;
    if (raw.v === 3 && raw.entries && typeof raw.entries === "object" && !Array.isArray(raw.entries)) {
      for (const [k, item] of Object.entries<any>(raw.entries)) {
        if (item && typeof item === "object") {
          keep(convertOne(k, item.data, item.fetched, item.used, item.public === true));
        }
      }
      const rawHeights = raw.heights && typeof raw.heights === "object" && !Array.isArray(raw.heights) ? raw.heights : {};
      for (const [k, h] of Object.entries<unknown>(rawHeights)) {
        if (typeof h !== "number" || !Number.isFinite(h) || h <= 0 || heights.size >= 500) continue;
        const width = /[|:](\d{2,4})$/.exec(k);
        const id = width ? k.slice(0, width.index) : k;
        const mapped = id.startsWith("web:") ? resolveCard(id.slice(4), true) : null;
        const hk = `${mapped?.id ?? id}:${width?.[1] ?? "default"}`;
        if (!heights.has(hk)) heights.set(hk, Math.round(h));
      }
    } else if (raw.schema === 1 && Array.isArray(raw.entries)) {
      for (const row of raw.entries) {
        if (Array.isArray(row) && typeof row[0] === "string" && row[1] && typeof row[1] === "object") {
          const isPublic = row[1].public === true || row[1].card?.public === true;
          keep(convertOne(row[0], row[1].card, row[1].fetched, row[1].fetched, isPublic));
        }
      }
    }
  }

  return {
    entries: [...merged.values()].sort((a, b) => a.used - b.used),
    heights,
  };
}

export const convertLegacyCache = (saved: unknown): ConvertedLegacy => convertLegacyCaches([saved]);
