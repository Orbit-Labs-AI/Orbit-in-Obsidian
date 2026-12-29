import { digest, Refusal, type Gesture } from "../../kernel/index.ts";
import type { Web, WebRequest, WebResponse } from "../../contracts/services.ts";
import type {
  CardRef,
  CardResult,
  GitHubCardData,
  GitHubLookupHit,
  GitHubSource,
  RefusalReason,
  WebCardData,
  XArticle,
  XCardData,
  XCardEmbed,
  XCommunityNote,
  XMedia,
  XSegment,
  XUser,
} from "../../contracts/card.ts";
import { bomEncoding, headScanner } from "../../shared/web-head.ts";
import { plain } from "../../shared/old.ts";
import {
  cleanHandle,
  cleanText,
  fetchable,
  ghSuffix,
  ghTarget,
  isSafeExternalUrl,
  postIdOf,
  safeUrl,
  strictHttpsHost,
  type GitHubTarget,
} from "./links.ts";

export { bomEncoding, headScanner };

export interface CardClock {
  now(): number;
  after(ms: number, fn: () => void): () => void;
}

export interface FetchContext {
  readonly web: Web;
  readonly signal: AbortSignal;
  readonly clock?: CardClock;
  readonly force?: boolean;
  readonly press?: Gesture | undefined;
  readonly textOnly?: boolean;
  readonly language?: "zh" | "en";
  readonly githubSource?: GitHubSource | null;
  readonly rateLimits?: WeakMap<object, { until: number }>;
  readonly scopeKey?: object;
}

const HOUR = 3_600_000;
const MAX_API_BYTES = 2 * 1024 * 1024;
export const X_FETCH_BUDGET_MS = 15_000;
export const MAX_WEB_BYTES = 512 * 1024;

const X_API_HOSTS = new Set(["cdn.syndication.twimg.com", "publish.x.com"]);
const IMAGE_HOSTS = ["pbs.twimg.com", "abs.twimg.com"] as const;
const VIDEO_HOSTS = ["video.twimg.com"] as const;
const X_HOSTS = ["x.com", "twitter.com"] as const;
const CARD_IMGS = [
  "photo_image_full_size_large",
  "summary_photo_image_large",
  "player_image_large",
  "thumbnail_image_large",
  "thumbnail_image",
] as const;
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

export const cacheAge = (at: number, now: number): number =>
  Number.isFinite(at) && now >= at ? now - at : Infinity;

export const syndicationToken = (id: string): string =>
  ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");

export const canAutoFetch = (channel: Web): boolean => !channel.needsPress;

const statusUrl = (id: string, handle = ""): string => `https://x.com/${handle || "i"}/status/${id}`;
const isGone = (status: unknown): boolean => status === 404 || status === 410;
type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => plain(value) ? value : {};
const rows = (value: unknown): Fields[] => Array.isArray(value) ? value.filter(plain) : [];

function unwrapTweet(value: unknown): Fields | null {
  if (!plain(value)) return null;
  return value.__typename === "TweetWithVisibilityResults" && plain(value.tweet) ? value.tweet : value;
}

const decodeJson = (bytes: Uint8Array): unknown => {
  try {
    return JSON.parse(new TextDecoder("utf-8").decode(bytes));
  } catch {
    return null;
  }
};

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

export function buildXCard(
  id: string,
  url: string,
  user: XUser,
  created: string,
  lang: string,
  segments: readonly XSegment[],
  extra: Partial<XCardData> = {},
): XCardData {
  const media = extra.media ?? [];
  const card = extra.card ?? null;
  const article = extra.article ?? null;
  const cardImg = card && card.kind !== "poll" ? card.image : "";
  return {
    kind: "x",
    v: 2,
    id,
    url,
    site: "X",
    title: cleanText(extra.title || article?.title || user.name || (user.handle ? `@${user.handle}` : "X"), 200),
    description: cleanText(extra.description ?? segments.map(s => s.text).join(""), 400),
    picture: extra.picture ?? (media[0]?.src || article?.image || cardImg || ""),
    icon: user.avatar,
    author: user.handle ? `@${user.handle}` : user.name,
    date: extra.date ?? created,
    lang,
    created,
    user,
    replyTo: extra.replyTo ?? [],
    segments,
    note: Boolean(extra.note),
    sensitive: Boolean(extra.sensitive),
    media,
    card,
    article,
    quote: extra.quote ?? null,
    communityNote: extra.communityNote ?? null,
    edited: Boolean(extra.edited),
    latest: extra.latest ?? null,
    replies: extra.replies ?? null,
    likes: extra.likes ?? null,
    ...(extra.partial ? { partial: true } : {}),
  };
}

async function callWeb(
  web: Web,
  url: string,
  kind: "head" | "page",
  most: number,
  signal: AbortSignal,
  press?: Gesture,
): Promise<{ readonly res: WebResponse } | { readonly early: CardResult }> {
  const req: WebRequest = { url, kind, most, ...(press ? { press } : {}) };
  try {
    return { res: await web.fetch(req, signal) };
  } catch (err) {
    if (err instanceof Refusal) {
      const code: string = err.code;
      if (code === "person-only") return { early: { state: "press" } };
      if (code === "off") return { early: { state: "offline" } };
      if (code === "blocked-url" || code === "blocked-address" || code === "blocked-redirect") {
        return { early: { state: "refused", reason: code as RefusalReason } };
      }
      if (code === "refused") return { early: { state: "refused", reason: "blocked-address" } };
    }
    throw err;
  }
}

function splitAtMarks<M extends { from: number; to: number; href: string | null }>(
  marks: M[],
  start: number,
  end: number,
  plain: (a: number, b: number) => string,
  linked: (m: M) => XSegment,
): XSegment[] {
  const segs: XSegment[] = [];
  let cursor = start;
  for (const m of marks.sort((a, b) => a.from - b.from)) {
    if (m.from < cursor || !m.href) continue;
    if (m.from > cursor) segs.push({ text: plain(cursor, m.from) });
    segs.push(linked(m));
    cursor = m.to;
  }
  if (end > cursor) segs.push({ text: plain(cursor, end) });
  return segs;
}

function textSegments(raw: Fields, hidden: (e: Fields) => "" | "card" | "quote" | "article"): XSegment[] {
  const chars = Array.from(String(raw?.text ?? ""));
  const ent = fields(raw.entities);
  const rng = Array.isArray(raw?.display_text_range) ? raw.display_text_range : [0, chars.length];
  const start = Math.min(Math.max(rng[0] | 0, 0), chars.length);
  let end = Math.min(Math.max(Number.isFinite(rng[1]) ? Number(rng[1]) : chars.length, start), chars.length);
  for (const m of rows(ent.media)) {
    if (Array.isArray(m.indices) && m.indices[0] >= start) end = Math.min(end, m.indices[0]);
  }
  const marks: { from: number; to: number; text: string; href: string | null; h?: "card" | "quote" | "article" }[] = [];
  const add = (
    list: unknown,
    fn: (e: Fields, sl: string) => { text: string; href: string | null; h?: "card" | "quote" | "article" } | null,
  ) => {
    for (const e of rows(list)) {
      const [from, to] = Array.isArray(e?.indices) ? e.indices : [];
      if (!(from >= start && to <= end && from < to)) continue;
      const mark = fn(e, chars.slice(from, to).join(""));
      if (mark) marks.push({ ...mark, from, to });
    }
  };
  add(ent.urls, (e, sl) => {
    if (sl !== e?.url) return null;
    const h = hidden(e);
    return {
      text: String(e.display_url || e.expanded_url || e.url),
      href: safeUrl(e.expanded_url) ?? safeUrl(e.url),
      ...(h ? { h } : {}),
    };
  });
  add(ent.user_mentions, (e, sl) => (
    sl.slice(1).toLowerCase() === String(e?.screen_name ?? "").toLowerCase()
      ? { text: sl, href: `https://x.com/${e.screen_name}` }
      : null
  ));
  add(ent.hashtags, (e, sl) => (
    sl.slice(1) === e?.text ? { text: sl, href: `https://x.com/hashtag/${encodeURIComponent(e.text)}` } : null
  ));
  add(ent.symbols, (e, sl) => (
    sl.slice(1) === e?.text ? { text: sl, href: `https://x.com/search?q=%24${encodeURIComponent(e.text)}` } : null
  ));

  const rawSegs = splitAtMarks(
    marks,
    start,
    end,
    (a, b) => decodeHtmlEntities(chars.slice(a, b).join("")),
    m => ({ text: m.text, ...(m.href ? { href: m.href } : {}), ...(m.h ? { shownAs: m.h } : {}) }),
  );
  let trailing = true;
  const out: XSegment[] = [];
  for (let i = rawSegs.length - 1; i >= 0; i--) {
    const seg = rawSegs[i]!;
    if (trailing && (seg.href ? !seg.shownAs : seg.text.trim())) trailing = false;
    if (seg.text) out.unshift(trailing ? seg : { text: seg.text, ...(seg.href ? { href: seg.href } : {}) });
  }
  if (out.length && !out[0]!.href) out[0] = { text: out[0]!.text.replace(/^\s+/, "") };
  while (out.length && !out.at(-1)!.href && !out.at(-1)!.text.trim()) out.pop();
  if (out.length && !out.at(-1)!.href) out[out.length - 1] = { text: out.at(-1)!.text.replace(/\s+$/, "") };
  return out;
}

function pruneMedia(item: Fields): XMedia | null {
  const src = safeUrl(item?.media_url_https, IMAGE_HOSTS);
  if (!src) return null;
  const info = fields(item.original_info);
  const vid = fields(item.video_info);
  const kind: XMedia["kind"] = item.type === "photo" ? "photo" : item.type === "animated_gif" ? "gif" : "video";
  const ar = (!Number(info.width) || !Number(info.height)) && kind !== "photo" && Array.isArray(vid.aspect_ratio)
    ? vid.aspect_ratio
    : null;
  const base: XMedia = {
    kind,
    src,
    href: safeUrl(item?.expanded_url, X_HOSTS),
    alt: String(item?.ext_alt_text ?? ""),
    w: Number(ar ? ar[0] : info.width) || 0,
    h: Number(ar ? ar[1] : info.height) || 0,
  };
  if (kind === "photo") return base;
  const mp4 = rows(vid.variants)
    .filter(v => v?.content_type === "video/mp4" && safeUrl(v.url, VIDEO_HOSTS))
    .sort((a, b) => (Number(a.bitrate) || 0) - (Number(b.bitrate) || 0));
  const chosen = mp4.filter(v => (Number(v.bitrate) || 0) <= 2_500_000).at(-1) ?? mp4[0];
  return { ...base, video: safeUrl(chosen?.url, VIDEO_HOSTS) ?? "", duration: Number(vid.duration_millis) || 0 };
}

function pruneCard(card: Fields, urls: readonly Fields[]): XCardEmbed | null {
  const vals = fields(card.binding_values);
  const name = String(card.name ?? "");
  const str = (k: string) => String(fields(vals[k]).string_value ?? "");
  const imgOf = (k: string) => fields(fields(vals[k]).image_value);
  const poll = /^poll(\d)choice/.exec(name);
  if (poll) {
    return {
      kind: "poll",
      final: fields(vals.counts_are_final).boolean_value === true,
      choices: Array.from({ length: Number(poll[1]) }, (_, i) => ({
        label: cleanText(str(`choice${i + 1}_label`), 120),
        votes: Number(str(`choice${i + 1}_count`)) || 0,
        image: safeUrl(imgOf(`choice${i + 1}_image`)?.url, IMAGE_HOSTS) ?? "",
      })),
    };
  }
  const href = /(^|:)(summary|summary_large_image|player)$/.test(name)
    ? (safeUrl(urls.find(u => u?.url === card.url)?.expanded_url) ?? safeUrl(card.url))
    : null;
  if (!href) return null;
  const large = /summary_large_image|player/.test(name);
  const keys = large ? CARD_IMGS : [CARD_IMGS[3], CARD_IMGS[4], CARD_IMGS[1], CARD_IMGS[0]];
  const img = keys.map(imgOf).find(v => v?.url) ?? {};
  return {
    kind: large ? "large" : "small",
    player: /player$/.test(name),
    href,
    image: safeUrl(img.url, IMAGE_HOSTS) ?? "",
    w: Number(img.width) || 0,
    h: Number(img.height) || 0,
    domain: cleanText(str("vanity_url") || str("domain") || hostOf(href), 100),
    title: cleanText(str("title"), 200),
    description: cleanText(str("description"), 400),
  };
}

function pruneArticle(art: unknown): XArticle | null {
  if (!plain(art)) return null;
  const title = cleanText(art.title, 200);
  const text = cleanText(art.preview_text, 400);
  if (!title && !text) return null;
  const cov = fields(fields(art.cover_media).media_info);
  return {
    id: String(art.rest_id ?? ""),
    title,
    text,
    image: safeUrl(cov.original_img_url, IMAGE_HOSTS) ?? "",
    w: Number(cov.original_img_width) || 0,
    h: Number(cov.original_img_height) || 0,
  };
}

function pruneCommunityNote(value: unknown): XCommunityNote | null {
  const pivot = fields(value), sub = fields(pivot.subtitle);
  const text: string = typeof sub?.text === "string" ? sub.text : "";
  if (!text) return null;
  const pts = Array.from(text);
  const offs: number[] = [];
  for (let i = 0, p = 0; i < pts.length; i++) {
    offs.push(p);
    p += pts[i]!.length;
  }
  offs.push(text.length);
  const edge = (c?: string) => !c || !/[\p{L}\p{N}]/u.test(c);
  const marks: { from: number; to: number; href: string }[] = [];
  for (const e of rows(sub.entities)) {
    const href = safeUrl(fields(fields(e.ref).url).url);
    const { fromIndex: from, toIndex: to } = e;
    if (!href || typeof from !== "number" || typeof to !== "number" || !(from >= 0 && to > from)) continue;
    const candidates: readonly [number, number][] = to <= pts.length
      ? [[from, to], [offs[from]!, offs[to]!]]
      : [[from, to]];
    for (const pair of candidates) {
      if (pair[1] > text.length) continue;
      const sl = text.slice(pair[0], pair[1]);
      const before = Array.from(text.slice(0, pair[0])).at(-1);
      const after = Array.from(text.slice(pair[1], pair[1] + 2))[0];
      if (/^[\p{L}\p{N}]\S*$/u.test(sl) && /[./]/.test(sl) && edge(before) && edge(after)) {
        marks.push({ from: pair[0], to: pair[1], href });
        break;
      }
    }
  }
  return {
    title: cleanText(pivot.shorttitle || pivot.title || "", 160),
    href: safeUrl(pivot.destinationUrl, X_HOSTS),
    segments: splitAtMarks(
      marks,
      0,
      text.length,
      (a, b) => text.slice(a, b),
      m => ({ text: text.slice(m.from, m.to), href: m.href }),
    ),
  };
}

export function prunePost(value: unknown, quoted = false): XCardData {
  const raw = fields(value), u = fields(raw.user), ent = fields(raw.entities);
  const handle = cleanHandle(u.screen_name);
  const id = String(raw?.id_str ?? "");
  const qRaw = !quoted ? unwrapTweet(raw?.quoted_tweet) : null;
  const quote: XCardData["quote"] = qRaw
    ? (qRaw.user && qRaw.id_str ? prunePost(qRaw, true) : { unavailable: true })
    : null;
  const card = !quoted && plain(raw.card) ? pruneCard(raw.card, rows(ent.urls)) : null;
  const article = pruneArticle(raw?.article);
  const hidden = (e: Fields): "" | "card" | "quote" | "article" => {
    if (card && card.kind !== "poll" && e?.url === fields(raw.card).url) return "card";
    if (quote && !("unavailable" in quote) && quote.id && String(e?.expanded_url ?? "").includes(`/status/${quote.id}`)) {
      return "quote";
    }
    if (article?.id && String(e?.expanded_url ?? "").includes(`/i/article/${article.id}`)) return "article";
    return "";
  };
  const start = Array.isArray(raw?.display_text_range) ? Number(raw.display_text_range[0]) || 0 : 0;
  const replyTo: string[] = rows(ent.user_mentions)
    .filter(m => Array.isArray(m.indices) && m.indices[1] <= start)
    .map(m => cleanHandle(m.screen_name))
    .filter(Boolean);
  if (!replyTo.length && raw?.in_reply_to_screen_name && start > 0) {
    const fallback = cleanHandle(raw.in_reply_to_screen_name);
    if (fallback) replyTo.push(fallback);
  }
  const edits = fields(raw.edit_control).edit_tweet_ids;
  const lastEdit = Array.isArray(edits) ? edits.at(-1) : null;
  const badge: XUser["badge"] = u.verified_type === "Business"
    ? "gold"
    : u.verified_type === "Government"
      ? "gray"
      : (u.is_blue_verified || u.verified)
        ? "blue"
        : "";
  const user: XUser = {
    name: cleanText(u.name || handle, 100),
    handle,
    avatar: safeUrl(u.profile_image_url_https, IMAGE_HOSTS) ?? "",
    square: u.profile_image_shape === "Square",
    badge,
  };
  const media = rows(raw.mediaDetails)
    .map(pruneMedia)
    .filter((m: XMedia | null): m is XMedia => m !== null)
    .slice(0, 4);
  return buildXCard(id, statusUrl(id, handle), user, String(raw?.created_at ?? ""), String(raw?.lang ?? ""), textSegments(raw, hidden), {
    replyTo,
    note: Boolean(raw?.note_tweet),
    sensitive: Boolean(raw?.possibly_sensitive),
    media,
    card,
    article,
    quote,
    communityNote: pruneCommunityNote(raw?.birdwatch_pivot),
    edited: Boolean(raw?.isEdited),
    latest: raw?.isStaleEdit && /^\d+$/.test(String(lastEdit)) && String(lastEdit) !== id ? String(lastEdit) : null,
    replies: typeof raw?.conversation_count === "number" && raw.conversation_count >= 0 ? raw.conversation_count : null,
    likes: typeof raw?.favorite_count === "number" && raw.favorite_count >= 0 ? raw.favorite_count : null,
  });
}

async function fetchFixedWeb(
  web: Web,
  url: string,
  hosts: ReadonlySet<string>,
  ms: number,
  parent: AbortSignal,
  clock?: CardClock,
  press?: Gesture,
) {
  if (!hosts.has(strictHttpsHost(url))) return { early: { state: "refused" as const, reason: "blocked-url" as const } };
  if (ms <= 0 || parent.aborted) {
    throw new Refusal("stopped", { en: "The network request timed out.", zh: "网络请求已超时。" });
  }
  const ctl = clock ? new AbortController() : null;
  const cancel = ctl && clock ? clock.after(ms, () => ctl.abort()) : () => {};
  try {
    return await callWeb(web, url, "page", MAX_API_BYTES, ctl ? AbortSignal.any([parent, ctl.signal]) : parent, press);
  } finally {
    cancel();
  }
}

function parseOEmbed(id: string, data: unknown): XCardData | null {
  if (!plain(data)) return null;
  const html = typeof data.html === "string" ? data.html : "";
  const pMatch = /<p([^>]*)>([\s\S]*?)<\/p>/i.exec(html);
  if (!pMatch) return null;
  const lang = /\blang\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(pMatch[1] ?? "");
  const anchors = [...html.matchAll(/<a\b[^>]*>([^<]*)<\/a>/gi)];
  const text = decodeHtmlEntities(
    pMatch[2]!
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<a\b[^>]*>\s*pic\.(?:twitter|x)\.com\/[^<]*<\/a>/gi, "")
      .replace(/<[^>]+>/g, ""),
  ).replace(/[ \t]+\n/g, "\n").trim();
  const dt = anchors.length ? new Date(decodeHtmlEntities(anchors.at(-1)![1] ?? "")) : null;
  const created = dt && !Number.isNaN(dt.getTime())
    ? [dt.getFullYear(), dt.getMonth() + 1, dt.getDate()].map(n => String(n).padStart(2, "0")).join("-")
    : "";
  const handle = cleanHandle(/\/([^/?#]+)\/?$/.exec(String(data.author_url ?? ""))?.[1]);
  const user: XUser = {
    name: cleanText(data.author_name || handle, 100),
    handle,
    avatar: "",
    square: false,
    badge: "",
  };
  return buildXCard(
    id,
    safeUrl(data.url, X_HOSTS) ?? statusUrl(id, handle),
    user,
    created,
    lang?.[1] ?? lang?.[2] ?? "",
    text ? [{ text }] : [],
    { partial: true },
  );
}

export async function fetchX(ref: CardRef, ctx: FetchContext): Promise<CardResult> {
  const now = () => ctx.clock?.now() ?? Date.now();
  const deadline = now() + X_FETCH_BUDGET_MS;
  let status = 0;
  if (!ctx.textOnly) {
    const synUrl = `https://cdn.syndication.twimg.com/tweet-result?id=${ref.key}&lang=${ctx.language ?? "en"}&token=${syndicationToken(ref.key)}`;
    const syn = await fetchFixedWeb(ctx.web, synUrl, X_API_HOSTS, deadline - now(), ctx.signal, ctx.clock, ctx.press);
    if ("early" in syn) return syn.early;
    if (syn.res.status === 404) return { state: "gone" };
    const raw = syn.res.status === 200 ? unwrapTweet(decodeJson(syn.res.body)) : null;
    if (raw?.__typename === "TweetTombstone" || raw?.tombstone) return { state: "gone" };
    if (raw?.id_str && raw.user) return { state: "ok", data: prunePost(raw) };
    if (ctx.web.needsPress) return { state: "press" };
    status = syn.res.status;
  }
  if (ctx.signal.aborted) throw new Refusal("stopped", { en: "Request stopped.", zh: "请求已中止。" });
  const oeUrl = `https://publish.x.com/oembed?omit_script=1&dnt=true&url=${encodeURIComponent(statusUrl(ref.key))}`;
  const oe = await fetchFixedWeb(ctx.web, oeUrl, X_API_HOSTS, deadline - now(), ctx.signal, ctx.clock, ctx.textOnly ? ctx.press : undefined);
  if (oe && "res" in oe && oe.res.status === 404) return { state: "gone" };
  const parsed = oe && "res" in oe && oe.res.status === 200 ? parseOEmbed(ref.key, decodeJson(oe.res.body)) : null;
  if (parsed) return { state: "ok", data: parsed, partial: true };
  throw new Error(`syndication HTTP ${status || ("res" in oe ? oe.res.status : 0)}`);
}

export const ghTtl = (key: string): number =>
  key.startsWith("commit:") ? 365 * 24 * HOUR : key.startsWith("repo:") ? 24 * HOUR : HOUR;

export const ghWebUrl = (t: GitHubTarget): string => {
  const tail = t.kind === "repo"
    ? ""
    : t.kind === "issue"
      ? `/issues/${t.number}`
      : t.kind === "pr"
        ? `/pull/${t.number}`
        : `/commit/${t.sha}`;
  return `https://github.com/${t.owner}/${t.repo}${tail}`;
};

export function ghItem(t: GitHubTarget, value: unknown, fromApi: boolean): GitHubCardData {
  const src = fields(value);
  const pick = <T>(a: T, b: T) => (fromApi ? a : b);
  const repo = cleanText(pick(src?.full_name, src?.repo) || `${t.owner}/${t.repo}`, 140);
  const itemKind = fromApi
    ? (t.kind === "pr" || src?.pull_request ? "pr" : t.kind)
    : (src?.kind === "repo" || src?.kind === "commit" ? src.kind : /pull|pr/i.test(String(src?.itemKind ?? src?.kind ?? "")) ? "pr" : t.kind);
  const base = {
    kind: "github" as const,
    v: 1 as const,
    itemKind,
    repo,
    url: ghWebUrl(t),
    site: `GitHub · ${repo}`,
    picture: "",
    icon: "",
  };
  const date = String(pick(src?.updated_at, src?.date ?? src?.updated ?? src?.updatedAt) ?? "");
  if (itemKind === "repo") {
    return {
      ...base,
      title: cleanText(pick(src?.full_name, src?.title) || repo, 200),
      description: cleanText(pick(src?.description, src?.description ?? src?.text), 400),
      author: cleanText(pick(fields(src.owner).login, src?.author ?? src?.handle) ?? t.owner, 60),
      date,
      stars: Number(pick(src?.stargazers_count, src?.stars)) || 0,
      language: cleanText(src?.language, 40),
    };
  }
  if (itemKind === "commit") {
    const commit = fields(src.commit), author = fields(commit.author);
    return {
      ...base,
      title: cleanText(pick(String(commit.message ?? "").split("\n")[0], src?.title), 200),
      description: "",
      author: cleanText(pick(fields(src.author).login || author.name, src?.author ?? src?.handle), 60),
      date: String(pick(author.date, src?.date ?? src?.updated ?? src?.updatedAt) ?? ""),
      sha: String(src?.sha || t.sha || "").slice(0, 40),
    };
  }
  const rawState = String(src?.state ?? "").toLowerCase();
  const merged = fromApi ? Boolean(src?.merged_at) : (src?.merged === true || rawState === "merged");
  return {
    ...base,
    title: cleanText(src?.title, 200),
    description: cleanText(pick(src?.body, src?.description ?? src?.text ?? src?.body), 400),
    author: cleanText(pick(fields(src.user).login, src?.author ?? src?.handle), 60),
    date,
    number: fromApi ? (t.number ?? null) : (Number(src?.number) || t.number || null),
    state: merged ? "merged" : (src?.draft && rawState === "open" ? "draft" : rawState),
  };
}

export function ghLocalLookup(ref: CardRef, source: GitHubSource | null | undefined, now: number): CardResult | null {
  const t = ghTarget(ref.url);
  if (!t || !source?.connected()) return null;
  let hit: GitHubLookupHit | null = null;
  try {
    hit = source.lookup(ghWebUrl(t));
  } catch {
    return null;
  }
  if (!hit || typeof hit !== "object") return null;
  const fetchedAt = Number.isFinite(hit.fetchedAt)
    ? hit.fetchedAt!
    : Number.isFinite(hit.checkedAt)
      ? hit.checkedAt!
      : null;
  return {
    state: "ok",
    data: ghItem(t, hit, false),
    stale: Boolean(hit.stale) || (fetchedAt !== null && cacheAge(fetchedAt, now) > ghTtl(ref.key)),
  };
}

async function ghPublicFetch(t: GitHubTarget, ctx: FetchContext, suggest: boolean): Promise<CardResult> {
  const now = ctx.clock?.now() ?? Date.now();
  let lim = ctx.rateLimits && ctx.scopeKey ? ctx.rateLimits.get(ctx.scopeKey) : undefined;
  if (!lim && ctx.rateLimits && ctx.scopeKey) {
    lim = { until: 0 };
    ctx.rateLimits.set(ctx.scopeKey, lim);
  }
  if (lim && now < lim.until) {
    if (suggest) return { state: "connect" };
    throw new Error("rate-limited");
  }
  const sub = t.kind === "repo"
    ? ""
    : t.kind === "issue"
      ? `/issues/${t.number}`
      : t.kind === "pr"
        ? `/pulls/${t.number}`
        : `/commits/${t.sha}`;
  const url = `https://api.github.com/repos/${encodeURIComponent(t.owner)}/${encodeURIComponent(t.repo)}${sub}`;
  if (strictHttpsHost(url) !== "api.github.com") return { state: "refused", reason: "blocked-url" };
  const out = await callWeb(ctx.web, url, "page", MAX_API_BYTES, ctx.signal, ctx.press);
  if ("early" in out) return out.early;
  const { res } = out;
  if (isGone(res.status)) return suggest ? { state: "connect" } : { state: "gone" };
  if ((res.status === 403 || res.status === 429) && (res.headers["x-ratelimit-remaining"] === "0" || res.headers["retry-after"])) {
    const reset = Number(res.headers["x-ratelimit-reset"]) * 1000;
    const wait = Number(res.headers["retry-after"]) * 1000;
    if (lim) lim.until = reset > now ? reset : now + (wait > 0 ? wait : 60_000);
    if (suggest && res.status === 403) return { state: "connect" };
    throw new Error("rate-limited");
  }
  if (res.status === 403 && suggest) return { state: "connect" };
  const json = res.status === 200 ? decodeJson(res.body) : null;
  if (!json || typeof json !== "object") throw new Error(`HTTP ${res.status}`);
  return { state: "ok", data: ghItem(t, json, true), public: true };
}

export async function fetchGitHub(ref: CardRef, ctx: FetchContext): Promise<CardResult> {
  const t = ghTarget(ref.url);
  const source = ctx.githubSource ?? null;
  if (!t) throw new Error("projects-miss");
  if (!source?.connected()) return ghPublicFetch(t, ctx, Boolean(source));
  const hit = !ctx.force ? ghLocalLookup(ref, source, ctx.clock?.now() ?? Date.now()) : null;
  if (hit?.state === "ok" && !hit.stale) return { state: "ok", data: hit.data };
  let ans: GitHubLookupHit | null;
  try {
    ans = await source.fetchCard(ghWebUrl(t), ctx.force ? { force: true, status: true } : { status: true });
  } catch (err) {
    if (plain(err) && isGone(err.status)) return { state: "gone" };
    throw err instanceof Error ? err : new Error("projects-miss");
  }
  if (ans?.state === "gone" || isGone(ans?.status)) return { state: "gone" };
  if (ans?.state === "mismatch") return ghPublicFetch(t, ctx, false);
  if (typeof ans?.repo === "string" || typeof ans?.title === "string") {
    return { state: "ok", data: ghItem(t, ans, false) };
  }
  throw new Error("projects-miss");
}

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

export async function fetchWeb(ref: CardRef, ctx: FetchContext): Promise<CardResult> {
  if (!fetchable(ref.key)) return { state: "refused", reason: "blocked-url" };
  const out = await callWeb(ctx.web, ref.key, "head", MAX_WEB_BYTES, ctx.signal, ctx.press);
  if ("early" in out) return out.early;
  const { res } = out;
  if (isGone(res.status)) return { state: "gone" };
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  const ct = res.headers["content-type"] ?? "";
  const data: WebCardData = /text\/html|application\/xhtml\+xml/i.test(ct)
    ? parseWebHead(decodeHtml(res.body.subarray(0, MAX_WEB_BYTES), ct), ref.url)
    : { kind: "web", v: 1, url: ref.url, site: hostOf(ref.url), title: "", description: "", picture: "", icon: "", author: "", date: "" };
  return { state: "ok", data };
}

export function resolveCard(url: string, titled: boolean): CardRef | null {
  if (typeof url !== "string" || url.length > 4_000) return null;
  const xId = postIdOf(url);
  if (xId) return { id: `x:${xId}`, provider: "x", key: xId, url };
  if (!titled) return null;
  const gh = ghTarget(url);
  if (gh) {
    const key = `${gh.kind}:${`${gh.owner}/${gh.repo}`.toLowerCase()}${ghSuffix(gh, true)}`;
    return { id: `github:${key}`, provider: "github", key, url };
  }
  if (!fetchable(url)) return null;
  const u = new URL(url);
  u.hash = "";
  return { id: `web:${digest(u.href)}`, provider: "web", key: u.href, url: u.href };
}

export const fetchByRef = (ref: CardRef, ctx: FetchContext): Promise<CardResult> => {
  if (ref.provider === "x") return fetchX(ref, ctx);
  if (ref.provider === "github") return fetchGitHub(ref, ctx);
  return fetchWeb(ref, ctx);
};

export const ttlFor = (ref: CardRef, defaultTtlMs: number): number => {
  if (ref.provider === "github") return ghTtl(ref.key);
  if (ref.provider === "web") return 7 * 24 * HOUR;
  return defaultTtlMs;
};
