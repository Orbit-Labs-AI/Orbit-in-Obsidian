import { Refusal } from "../../kernel/index.ts";
import type { Net, NetRequest } from "../../contracts/services.ts";
import type {
  CardData, CardProviderId, CardRef, CardResult, GitHubCardData, GitHubLookupHit, GitHubSource,
  RefusalReason, WebCardData, XArticle, XCardData, XCardEmbed, XCommunityNote, XMedia, XSegment,
} from "../../contracts/card.ts";
import { cleanHandle, cleanText, fetchable, ghSuffix, ghTarget, isFixedHostUrl, isSafeExternalUrl, postIdOf, safeUrl, type GitHubTarget } from "./links.ts";

export interface CardClock { now(): number; after(ms: number, fn: () => void): () => void }
export interface FetchContext {
  readonly net: Net; readonly signal: AbortSignal; readonly clock?: CardClock; readonly previous?: { readonly etag?: string } | null;
  readonly force?: boolean; readonly language?: "zh" | "en"; readonly githubSource?: GitHubSource | null;
  readonly rateLimits?: WeakMap<object, { until: number }>; readonly scopeKey?: object;
}

const HOUR = 3600e3;
export const X_FETCH_BUDGET_MS = 15e3;
export const MAX_WEB_BYTES = 512 * 1024;
const MAX_API_BYTES = 2 * 1024 * 1024;
const IMAGE_HOSTS = ["pbs.twimg.com", "abs.twimg.com"] as const;
const VIDEO_HOSTS = ["video.twimg.com"] as const;
const X_HOSTS = ["x.com", "twitter.com"] as const;
const CARD_IMGS = ["photo_image_full_size_large", "summary_photo_image_large", "player_image_large", "thumbnail_image_large", "thumbnail_image"] as const;
const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", copy: "©", middot: "·" };

export const cacheAge = (at: number, now: number): number => (Number.isFinite(at) && now >= at ? now - at : Infinity);
export const syndicationToken = (id: string): string => ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
const statusUrl = (id: string, handle = ""): string => `https://x.com/${handle || "i"}/status/${id}`;
const countOf = (v: unknown): number | null => (typeof v === "number" && v >= 0 ? v : null);
const unwrapTweet = (raw: any): any => (raw?.__typename === "TweetWithVisibilityResults" && raw.tweet ? raw.tweet : raw);
const badgeOf = (u: any): "" | "blue" | "gold" | "gray" => u?.verified_type === "Business" ? "gold" : u?.verified_type === "Government" ? "gray" : (u?.is_blue_verified || u?.verified) ? "blue" : "";
const decodeJson = (bytes: Uint8Array): any => { try { return JSON.parse(new TextDecoder("utf-8").decode(bytes)); } catch { return null; } };
const hostOf = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./i, ""); } catch { return ""; } };

export function decodeHtmlEntities(input: string): string {
  return String(input ?? "").replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|([a-zA-Z]+));/g, (m, hex, dec, name) => {
    if (hex || dec) {
      const cp = hex ? parseInt(hex, 16) : parseInt(dec, 10);
      if (cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) try { return String.fromCodePoint(cp); } catch { return m; }
      return "";
    }
    return NAMED_ENTITIES[String(name).toLowerCase()] ?? m;
  });
}

function splitAtMarks<M extends { from: number; to: number; href: string | null }>(marks: M[], start: number, end: number, plain: (a: number, b: number) => string, linked: (m: M) => XSegment): XSegment[] {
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

export function visibleSegments(segments: readonly XSegment[], shown: Readonly<Record<string, boolean>>): XSegment[] {
  const out = segments.filter(s => !s.shownAs || !shown[s.shownAs]).map(s => ({ ...s }));
  while (out.length && !out[out.length - 1]!.href && !out[out.length - 1]!.text.trim()) out.pop();
  const tail = out[out.length - 1];
  if (tail && !tail.href) out[out.length - 1] = { ...tail, text: tail.text.replace(/\s+$/, "") };
  return out;
}

function textSegments(raw: any, hidden: (e: any) => "" | "card" | "quote" | "article"): XSegment[] {
  const chars = Array.from(String(raw?.text ?? "")), ent = raw?.entities ?? {};
  const rng = Array.isArray(raw?.display_text_range) ? raw.display_text_range : [0, chars.length];
  const start = Math.min(Math.max(rng[0] | 0, 0), chars.length);
  let end = Math.min(Math.max(Number.isFinite(rng[1]) ? Number(rng[1]) : chars.length, start), chars.length);
  for (const m of ent.media ?? []) if (m?.indices?.[0] >= start) end = Math.min(end, m.indices[0]);
  const marks: { from: number; to: number; text: string; href: string | null; hidden?: "" | "card" | "quote" | "article" }[] = [];
  const tagSpec = (p: string) => (e: any, sl: string) => sl.slice(1) === e?.text ? { text: sl, href: `https://x.com/${p}${encodeURIComponent(e.text)}` } : null;
  const specs: readonly [any[] | undefined, (e: any, sl: string) => { text: string; href: string | null; hidden?: "" | "card" | "quote" | "article" } | null][] = [
    [ent.urls, (e, sl) => sl === e?.url ? { text: e.display_url || e.expanded_url || e.url, href: safeUrl(e.expanded_url) ?? safeUrl(e.url), hidden: hidden(e) } : null],
    [ent.user_mentions, (e, sl) => sl.slice(1).toLowerCase() === String(e?.screen_name ?? "").toLowerCase() ? { text: sl, href: `https://x.com/${e.screen_name}` } : null],
    [ent.hashtags, tagSpec("hashtag/")],
    [ent.symbols, tagSpec("search?q=%24")],
  ];
  for (const [list, accept] of specs) {
    for (const e of list ?? []) {
      const [from, to] = Array.isArray(e?.indices) ? e.indices : [];
      if (!(from >= start && to <= end && from < to)) continue;
      const mark = accept(e, chars.slice(from, to).join(""));
      if (mark) marks.push({ ...mark, from, to });
    }
  }
  const rawSegs: (XSegment & { _h?: "" | "card" | "quote" | "article" })[] = splitAtMarks(
    marks, start, end, (a, b) => decodeHtmlEntities(chars.slice(a, b).join("")),
    m => ({ text: m.text, ...(m.href ? { href: m.href } : {}), ...(m.hidden ? { _h: m.hidden } : {}) }),
  );
  for (let i = rawSegs.length - 1; i >= 0; i--) {
    const seg = rawSegs[i]!;
    if (seg.href ? !seg._h : seg.text.trim()) break;
    if (seg.href && seg._h) rawSegs[i] = { text: seg.text, href: seg.href, shownAs: seg._h };
  }
  const cleaned: XSegment[] = rawSegs.map(({ _h: _, ...rest }) => rest).filter(s => Boolean(s.text));
  if (cleaned.length && !cleaned[0]!.href) cleaned[0] = { ...cleaned[0]!, text: cleaned[0]!.text.replace(/^\s+/, "") };
  return visibleSegments(cleaned, {});
}

function pruneMedia(item: any): XMedia | null {
  const src = safeUrl(item?.media_url_https, IMAGE_HOSTS);
  if (!src) return null;
  const info = item?.original_info ?? {}, kind: XMedia["kind"] = item.type === "photo" ? "photo" : item.type === "animated_gif" ? "gif" : "video";
  let w = Number(info.width) || 0, h = Number(info.height) || 0;
  const href = safeUrl(item?.expanded_url, X_HOSTS), alt = String(item?.ext_alt_text ?? "");
  if (kind === "photo") return { kind, src, href, alt, w, h };
  const vid = item?.video_info ?? {};
  const mp4 = (Array.isArray(vid.variants) ? vid.variants : [])
    .filter((v: any) => v?.content_type === "video/mp4" && safeUrl(v.url, VIDEO_HOSTS))
    .sort((a: any, b: any) => (Number(a.bitrate) || 0) - (Number(b.bitrate) || 0));
  const underCap = mp4.filter((v: any) => (Number(v.bitrate) || 0) <= 2_500_000);
  const chosen = underCap[underCap.length - 1] ?? mp4[0];
  if ((!w || !h) && Array.isArray(vid.aspect_ratio) && vid.aspect_ratio.length >= 2) { w = Number(vid.aspect_ratio[0]) || 0; h = Number(vid.aspect_ratio[1]) || 0; }
  return { kind, src, href, alt, w, h, video: chosen?.url ?? "", duration: Number(vid.duration_millis) || 0 };
}

function pruneCard(card: any, urls: readonly any[]): XCardEmbed | null {
  const vals = card?.binding_values ?? {}, str = (k: string) => String(vals[k]?.string_value ?? ""), imgOf = (k: string) => vals[k]?.image_value ?? null, name = String(card?.name ?? "");
  const poll = /^poll(\d)choice/.exec(name);
  if (poll) {
    const choices = Array.from({ length: Number(poll[1]) }, (_, idx) => ({
      label: cleanText(str(`choice${idx + 1}_label`), 120), votes: Number(str(`choice${idx + 1}_count`)) || 0,
      image: safeUrl(imgOf(`choice${idx + 1}_image`)?.url, IMAGE_HOSTS) ?? "",
    }));
    return { kind: "poll", choices, final: vals.counts_are_final?.boolean_value === true };
  }
  if (!/(^|:)(summary|summary_large_image|player)$/.test(name)) return null;
  const href = safeUrl(urls.find(u => u?.url === card.url)?.expanded_url) ?? safeUrl(card.url);
  if (!href) return null;
  const large = /summary_large_image|player/.test(name);
  const img = (large ? CARD_IMGS : [CARD_IMGS[3], CARD_IMGS[4], CARD_IMGS[1], CARD_IMGS[0]]).map(imgOf).find(v => v?.url) ?? {};
  return {
    kind: large ? "large" : "small", player: /(^|:)player$/.test(name), href, image: safeUrl(img.url, IMAGE_HOSTS) ?? "",
    w: Number(img.width) || 0, h: Number(img.height) || 0, domain: cleanText(str("vanity_url") || str("domain"), 120),
    title: cleanText(str("title"), 240), description: cleanText(str("description"), 500),
  };
}

function pruneArticle(a: any): XArticle | null {
  const title = a?.title ? cleanText(a.title, 240) : "";
  if (!title) return null;
  const info = a.cover_media?.media_info ?? {};
  return { id: /^\d+$/.test(String(a.rest_id ?? "")) ? String(a.rest_id) : "", title, text: cleanText(a.preview_text ?? "", 500), image: safeUrl(info.original_img_url, IMAGE_HOSTS) ?? "", w: Number(info.original_img_width) || 0, h: Number(info.original_img_height) || 0 };
}

function pruneCommunityNote(pivot: any): XCommunityNote | null {
  const sub = pivot?.subtitle;
  if (!sub?.text) return null;
  const text = String(sub.text), pts = Array.from(text), offs = [0];
  for (const c of pts) offs.push(offs[offs.length - 1]! + c.length);
  const edge = (c: string | undefined) => !c || /[\s\p{P}\p{S}]/u.test(c);
  const isLink = (b: string | undefined, sl: string, a: string | undefined) => /^[\p{L}\p{N}]\S*$/u.test(sl) && /[./]/.test(sl) && edge(b) && edge(a);
  const marks: { from: number; to: number; href: string }[] = [];
  for (const e of sub.entities ?? []) {
    const href = safeUrl(e?.ref?.url?.url), { fromIndex: from, toIndex: to } = e ?? {};
    if (!href || !(from >= 0 && to > from)) continue;
    for (const pair of [[from, to], to <= pts.length && [offs[from]!, offs[to]!]] as readonly ([number, number] | false)[]) {
      if (!pair || pair[1] > text.length) continue;
      const [a, b] = pair, before = Array.from(text.slice(0, a)), after = Array.from(text.slice(b, b + 2));
      if (isLink(before[before.length - 1], text.slice(a, b), after[0])) { marks.push({ from: a, to: b, href }); break; }
    }
  }
  return { title: cleanText(pivot.shorttitle || pivot.title || "", 160), href: safeUrl(pivot.destinationUrl, X_HOSTS), segments: splitAtMarks(marks, 0, text.length, (a, b) => text.slice(a, b), m => ({ text: text.slice(m.from, m.to), href: m.href })) };
}

export function prunePost(raw: any, quoted = false): XCardData {
  const user = raw?.user ?? {}, ent = raw?.entities ?? {}, handle = cleanHandle(user.screen_name);
  const qRaw = !quoted ? unwrapTweet(raw?.quoted_tweet) : null;
  const quote: XCardData["quote"] = qRaw ? (qRaw.user && qRaw.id_str ? prunePost(qRaw, true) : { unavailable: true }) : null;
  const card = !quoted && raw?.card ? pruneCard(raw.card, ent.urls ?? []) : null, article = pruneArticle(raw?.article);
  const hidden = (e: any): "" | "card" | "quote" | "article" => {
    const t = String(e?.expanded_url ?? "");
    if (card && card.kind !== "poll" && e?.url === raw.card.url) return "card";
    if (quote && !("unavailable" in quote) && quote.id && t.includes(`/status/${quote.id}`)) return "quote";
    return article?.id && t.includes(`/i/article/${article.id}`) ? "article" : "";
  };
  const start = Array.isArray(raw?.display_text_range) ? Number(raw.display_text_range[0]) || 0 : 0;
  const replyTo: string[] = (ent.user_mentions ?? []).filter((m: any) => m?.indices?.[1] <= start).map((m: any) => cleanHandle(m.screen_name)).filter(Boolean);
  if (!replyTo.length && raw?.in_reply_to_screen_name && start > 0) { const rh = cleanHandle(raw.in_reply_to_screen_name); if (rh) replyTo.push(rh); }
  const edits: unknown[] = Array.isArray(raw?.edit_control?.edit_tweet_ids) ? raw.edit_control.edit_tweet_ids : [], lastEdit = edits[edits.length - 1];
  const segments = textSegments(raw, hidden);
  const media = (Array.isArray(raw?.mediaDetails) ? raw.mediaDetails : []).map(pruneMedia).filter((m: XMedia | null): m is XMedia => m !== null).slice(0, 4);
  const avatar = safeUrl(user.profile_image_url_https, IMAGE_HOSTS) ?? "", name = cleanText(user.name || handle, 100), id = String(raw?.id_str ?? ""), created = String(raw?.created_at ?? "");
  return {
    kind: "x", v: 2, id, url: statusUrl(id, handle), site: "X", title: article?.title || name || (handle ? `@${handle}` : "X"),
    description: cleanText(segments.map(s => s.text).join(""), 400), picture: media[0]?.src || article?.image || (card && card.kind !== "poll" ? card.image : "") || "",
    icon: avatar, author: handle ? `@${handle}` : name, date: created, lang: String(raw?.lang ?? ""), created,
    user: { name, handle, avatar, square: user.profile_image_shape === "Square", badge: badgeOf(user) }, replyTo, segments,
    note: Boolean(raw?.note_tweet), sensitive: Boolean(raw?.possibly_sensitive), media, card, article, quote,
    communityNote: pruneCommunityNote(raw?.birdwatch_pivot), edited: Boolean(raw?.isEdited),
    latest: raw?.isStaleEdit && /^\d+$/.test(String(lastEdit)) && String(lastEdit) !== id ? String(lastEdit) : null,
    replies: countOf(raw?.conversation_count), likes: countOf(raw?.favorite_count),
  };
}

export function withoutPictures(post: XCardData): XCardData {
  const quote = post.quote && !("unavailable" in post.quote) ? withoutPictures(post.quote) : post.quote;
  const card = !post.card ? null : post.card.kind === "poll" ? { ...post.card, choices: post.card.choices.map(c => ({ ...c, image: "" })) } : { ...post.card, image: "" };
  return { ...post, picture: "", icon: "", user: { ...post.user, avatar: "" }, media: [], mediaOnX: post.media.length > 0, card, article: post.article ? { ...post.article, image: "" } : null, quote };
}

const compositions = (n: number): number[][] => n === 0 ? [[]] : Array.from({ length: n }, (_, i) => i + 1).flatMap(f => compositions(n - f).map(r => [f, ...r]));

export function mediaLayout(items: readonly Pick<XMedia, "w" | "h">[]): { cost: number; rows: number[]; heights: number[]; aspect: number } | null {
  if (!items.length) return null;
  const rs = items.map(m => (m.w > 0 && m.h > 0 ? m.w / m.h : 16 / 9));
  let best: { cost: number; rows: number[]; heights: number[]; aspect: number } | null = null;
  for (const rows of compositions(rs.length)) {
    let idx = 0;
    const heights = rows.map(sz => 1 / rs.slice(idx, (idx += sz)).reduce((a, b) => a + b, 0)), total = heights.reduce((a, b) => a + b, 0), fit = Math.min(1, 0.85 / total);
    const cost = heights.reduce((a, h) => a + Math.log((fit * h) / 0.45) ** 2, 0) + 2 * Math.log(fit) ** 2 + 0.1 * (rows.length - 1);
    if (!best || cost < best.cost) best = { cost, rows, heights, aspect: 1 / total };
  }
  return best;
}

async function fetchWithDeadline(net: Net, req: NetRequest, ms: number, parent: AbortSignal, clock?: CardClock) {
  if (ms <= 0 || parent.aborted) throw new Refusal("stopped", { en: "The network request timed out.", zh: "网络请求已超时。" });
  const ctl = new AbortController(), stop = () => ctl.abort();
  parent.addEventListener("abort", stop, { once: true });
  const cancel = clock ? clock.after(ms, stop) : (() => { const id = setTimeout(stop, ms); return () => clearTimeout(id); })();
  try { return await net.fetch(req, ctl.signal); } finally { cancel(); parent.removeEventListener("abort", stop); }
}

function parseOEmbed(id: string, data: any): XCardData | null {
  const html = typeof data?.html === "string" ? data.html : "", pMatch = /<p([^>]*)>([\s\S]*?)<\/p>/i.exec(html);
  if (!pMatch) return null;
  const langMatch = /\blang\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(pMatch[1] ?? "");
  const text = decodeHtmlEntities(pMatch[2]!.replace(/<br\s*\/?>/gi, "\n").replace(/<a\b[^>]*>\s*pic\.(?:twitter|x)\.com\/[^<]*<\/a>/gi, "").replace(/<[^>]+>/g, "")).replace(/[ \t]+\n/g, "\n").trim();
  const anchors = [...html.matchAll(/<a\b[^>]*>([^<]*)<\/a>/gi)], dt = anchors.length ? new Date(decodeHtmlEntities(anchors[anchors.length - 1]![1] ?? "")) : null;
  const created = dt && !Number.isNaN(dt.getTime()) ? [dt.getFullYear(), dt.getMonth() + 1, dt.getDate()].map(n => String(n).padStart(2, "0")).join("-") : "";
  const handle = cleanHandle(/\/([^/?#]+)\/?$/.exec(String(data.author_url ?? ""))?.[1]), name = cleanText(data.author_name || handle, 100);
  return {
    kind: "x", v: 2, id, url: safeUrl(data.url, X_HOSTS) ?? statusUrl(id, handle), site: "X", title: name || (handle ? `@${handle}` : "X"),
    description: cleanText(text, 400), picture: "", icon: "", author: handle ? `@${handle}` : name, date: created,
    lang: langMatch?.[1] ?? langMatch?.[2] ?? "", created, user: { name, handle, avatar: "", square: false, badge: "" },
    replyTo: [], segments: text ? [{ text }] : [], note: false, sensitive: false, media: [], card: null, article: null, quote: null, communityNote: null,
    edited: false, latest: null, replies: null, likes: null, partial: true,
  };
}

export async function fetchX(ref: CardRef, ctx: FetchContext): Promise<CardResult> {
  const now = () => ctx.clock?.now() ?? Date.now(), deadline = now() + X_FETCH_BUDGET_MS;
  const synUrl = `https://cdn.syndication.twimg.com/tweet-result?id=${ref.key}&lang=en&token=${syndicationToken(ref.key)}`;
  if (!isFixedHostUrl(synUrl)) return { state: "refused", reason: "blocked-url" };
  const syn = await fetchWithDeadline(ctx.net, { url: synUrl, most: MAX_API_BYTES, why: "card.x" }, deadline - now(), ctx.signal, ctx.clock);
  if (syn.status === 404) return { state: "gone" };
  const raw = syn.status === 200 ? unwrapTweet(decodeJson(syn.body)) : null;
  if (raw?.__typename === "TweetTombstone" || raw?.tombstone) return { state: "gone" };
  if (raw?.id_str && raw.user) return { state: "ok", data: prunePost(raw) };
  if (ctx.signal.aborted) throw new Refusal("stopped", { en: "Request stopped.", zh: "请求已中止。" });
  const oembedUrl = `https://publish.x.com/oembed?omit_script=1&dnt=true&url=${encodeURIComponent(statusUrl(ref.key))}`;
  if (!isFixedHostUrl(oembedUrl)) return { state: "refused", reason: "blocked-url" };
  const oe = await fetchWithDeadline(ctx.net, { url: oembedUrl, most: MAX_API_BYTES, why: "card.x-oembed" }, deadline - now(), ctx.signal, ctx.clock).catch(() => null);
  if (oe?.status === 404) return { state: "gone" };
  const parsed = oe?.status === 200 ? parseOEmbed(ref.key, decodeJson(oe.body)) : null;
  if (parsed) return { state: "ok", data: parsed, partial: true };
  throw new Error(`syndication HTTP ${syn.status}`);
}

export const ghTtl = (key: string): number => (key.startsWith("commit:") ? 365 * 24 * HOUR : key.startsWith("repo:") ? 24 * HOUR : HOUR);
const ghWebUrl = (t: GitHubTarget): string => `https://github.com/${t.owner}/${t.repo}${t.kind === "repo" ? "" : t.kind === "issue" ? `/issues/${t.number}` : t.kind === "pr" ? `/pull/${t.number}` : `/commit/${t.sha}`}`;

function ghItem(t: GitHubTarget, src: any, fromApi: boolean): GitHubCardData {
  const pick = <T>(a: T, b: T) => (fromApi ? a : b);
  const repo = cleanText(pick(src?.full_name, src?.repo) || `${t.owner}/${t.repo}`, 140);
  const itemKind = fromApi ? (t.kind === "pr" || src?.pull_request ? "pr" : t.kind) : (src?.kind === "repo" || src?.kind === "commit" ? src.kind : /pull|pr/i.test(String(src?.kind ?? "")) ? "pr" : t.kind);
  const base = { kind: "github" as const, v: 1 as const, itemKind, repo, url: ghWebUrl(t), site: `GitHub · ${repo}`, picture: "", icon: "" };
  if (itemKind === "repo") {
    return { ...base, title: cleanText(pick(src?.full_name, src?.title) || repo, 200), description: cleanText(pick(src?.description, src?.text ?? src?.description), 400), author: cleanText(pick(src?.owner?.login, src?.author) ?? t.owner, 60), date: String(pick(src?.updated_at, src?.updated ?? src?.updatedAt) ?? ""), stars: Number(pick(src?.stargazers_count, src?.stars)) || 0, language: cleanText(src?.language, 40) };
  }
  if (itemKind === "commit") {
    return { ...base, title: cleanText(pick(String(src?.commit?.message ?? "").split("\n")[0], src?.title), 200), description: "", author: cleanText(pick(src?.author?.login || src?.commit?.author?.name, src?.author), 60), date: String(pick(src?.commit?.author?.date, src?.updated ?? src?.updatedAt) ?? ""), sha: String(src?.sha || t.sha || "").slice(0, 40) };
  }
  const rawState = String(src?.state ?? "").toLowerCase(), merged = fromApi ? Boolean(src?.merged_at) : (src?.merged === true || rawState === "merged");
  return { ...base, title: cleanText(src?.title, 200), description: "", author: cleanText(pick(src?.user?.login, src?.author), 60), date: String(pick(src?.updated_at, src?.updated ?? src?.updatedAt) ?? ""), number: fromApi ? (t.number ?? null) : (Number(src?.number) || t.number || null), state: merged ? "merged" : (src?.draft && rawState === "open" ? "draft" : rawState) };
}

export function ghLocalLookup(ref: CardRef, source: GitHubSource | null | undefined, now: number): CardResult | null {
  const t = ghTarget(ref.url);
  if (!t || !source || !source.connected()) return null;
  let hit: GitHubLookupHit | null = null;
  try { hit = source.lookup(ghWebUrl(t)); } catch { return null; }
  if (!hit || typeof hit !== "object") return null;
  const fetchedAt = Number.isFinite(hit.fetchedAt) ? hit.fetchedAt! : Number.isFinite(hit.checkedAt) ? hit.checkedAt! : null;
  return { state: "ok", data: ghItem(t, hit, false), stale: Boolean(hit.stale) || (fetchedAt !== null && cacheAge(fetchedAt, now) > ghTtl(ref.key)) };
}

async function ghPublicFetch(t: GitHubTarget, ctx: FetchContext, suggest: boolean): Promise<CardResult> {
  const now = ctx.clock?.now() ?? Date.now();
  let lim = ctx.rateLimits && ctx.scopeKey ? ctx.rateLimits.get(ctx.scopeKey) : undefined;
  if (!lim && ctx.rateLimits && ctx.scopeKey) ctx.rateLimits.set(ctx.scopeKey, (lim = { until: 0 }));
  if (lim && now < lim.until) { if (suggest) return { state: "connect" }; throw new Error("rate-limited"); }
  const sub = t.kind === "repo" ? "" : t.kind === "issue" ? `/issues/${t.number}` : t.kind === "pr" ? `/pulls/${t.number}` : `/commits/${t.sha}`;
  const url = `https://api.github.com/repos/${encodeURIComponent(t.owner)}/${encodeURIComponent(t.repo)}${sub}`;
  if (!isFixedHostUrl(url)) return { state: "refused", reason: "blocked-url" };
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(ctx.previous?.etag ? { "If-None-Match": ctx.previous.etag } : {}) };
  const res = await ctx.net.fetch({ url, headers, most: MAX_API_BYTES, why: "card.github" }, ctx.signal);
  if (res.status === 304 && ctx.previous) return { state: "same" };
  if (res.status === 404 || res.status === 410) return suggest ? { state: "connect" } : { state: "gone" };
  if ((res.status === 403 || res.status === 429) && (res.headers["x-ratelimit-remaining"] === "0" || res.headers["retry-after"])) {
    const reset = Number(res.headers["x-ratelimit-reset"]) * 1000, wait = Number(res.headers["retry-after"]) * 1000;
    if (lim) lim.until = reset > now ? reset : now + (wait > 0 ? wait : 60e3);
    if (suggest && res.status === 403) return { state: "connect" };
    throw new Error("rate-limited");
  }
  if (res.status === 403 && suggest) return { state: "connect" };
  const json = res.status === 200 ? decodeJson(res.body) : null;
  if (!json || typeof json !== "object") throw new Error(`HTTP ${res.status}`);
  return { state: "ok", data: ghItem(t, json, true), public: true, ...(res.headers.etag ? { etag: res.headers.etag } : {}) };
}

export async function fetchGitHub(ref: CardRef, ctx: FetchContext): Promise<CardResult> {
  const t = ghTarget(ref.url);
  if (!t) throw new Error("projects-miss");
  const source = ctx.githubSource ?? null;
  if (!source || !source.connected()) return ghPublicFetch(t, ctx, Boolean(source));
  if (!ctx.force) { const hit = ghLocalLookup(ref, source, ctx.clock?.now() ?? Date.now()); if (hit?.state === "ok" && !hit.stale) return { state: "ok", data: hit.data }; }
  let ans: any;
  try { ans = await source.fetchCard(ghWebUrl(t), ctx.force ? { force: true, status: true } : { status: true }); } catch (err: any) {
    if (err?.status === 404 || err?.status === 410) return { state: "gone" };
    throw err instanceof Error ? err : new Error("projects-miss");
  }
  if (ans && typeof ans === "object") {
    if (ans.state === "gone" || ans.status === 404 || ans.status === 410) return { state: "gone" };
    if (ans.state === "mismatch") return ghPublicFetch(t, ctx, false);
    if (typeof ans.repo === "string" || typeof ans.title === "string") return { state: "ok", data: ghItem(t, ans, false) };
  }
  throw new Error("projects-miss");
}

export const bomEncoding = (b: Uint8Array): "utf-16le" | "utf-16be" | "utf-8" | null =>
  b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : b[0] === 0xfe && b[1] === 0xff ? "utf-16be" : b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? "utf-8" : null;

export function headScanner(collect?: (kind: "meta" | "title" | "link", raw: string) => void): (chunk: string) => boolean {
  let tag = "", naming = false, value = "", rawEnd = "", comment: string | null = null, buf = "", capturing: "meta" | "title" | "link" | "" = "";
  return (text: string): boolean => {
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      if (capturing) buf += ch;
      if (comment !== null) { if (ch === ">" && (!comment || comment === "-" || comment.endsWith("--") || comment === "--!")) comment = null; else comment = (comment + ch).slice(-3); continue; }
      if (!tag || (naming && ch === "<")) { if (ch === "<") { tag = "<"; naming = true; if (!rawEnd) { buf = "<"; capturing = ""; } } continue; }
      if (naming) {
        if (!/[\s>]/.test(ch) && (ch !== "/" || tag === "<")) {
          if (tag.length < 10) tag += ch.toLowerCase();
          if (rawEnd && !rawEnd.startsWith(tag)) tag = "";
          if (tag === "<!--") { tag = ""; comment = ""; }
          if (!rawEnd && (tag === "<meta" || tag === "<link")) capturing = tag === "<meta" ? "meta" : "link";
          continue;
        }
        naming = false;
        if (rawEnd && rawEnd !== tag) { tag = ""; continue; }
      }
      if (value === "=") { if (/\s/.test(ch)) continue; value = ch === '"' || ch === "'" ? ch : "unquoted"; }
      else if (value === "unquoted") { if (/\s/.test(ch)) value = ""; }
      else if (value) { if (ch === value) value = ""; continue; }
      else if (ch === "=") value = "=";
      if (ch !== ">") continue;
      value = "";
      if (rawEnd) { if (rawEnd === "</title") { collect?.("title", buf); capturing = ""; buf = ""; } rawEnd = ""; }
      else if (tag === "</head" || tag === "<body") return true;
      else if (tag === "<meta" || tag === "<link") { collect?.(tag === "<meta" ? "meta" : "link", buf); capturing = ""; buf = ""; }
      else if (tag === "<script" || tag === "<style" || tag === "<title") { rawEnd = `</${tag.slice(1)}`; if (tag === "<title") { capturing = "title"; buf = ""; } }
      tag = "";
    }
    return false;
  };
}

function attributesOf(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([^\s=/<>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) { const k = m[1]!.toLowerCase(); if (!(k in out)) out[k] = m[2] ?? m[3] ?? m[4] ?? ""; }
  return out;
}

export function decodeHtml(bytes: Uint8Array, contentType: string): string {
  const bom = bomEncoding(bytes);
  if (bom) return new TextDecoder(bom).decode(bytes);
  let metaCharset = "";
  const headerCharset = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ?? "";
  if (!headerCharset) {
    headScanner((kind, raw) => {
      if (metaCharset || kind !== "meta") return;
      const a = attributesOf(raw);
      metaCharset = a.charset ?? (/charset\s*=\s*["']?([\w-]+)/i.exec(a.content ?? "")?.[1] ?? "");
    })(new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 65_536))));
  }
  try { return new TextDecoder(headerCharset || metaCharset || "utf-8").decode(bytes); } catch { return new TextDecoder("utf-8").decode(bytes); }
}

export function parseWebHead(html: string, url: string): WebCardData {
  const values = new Map<string, string>();
  let titleTag = "", iconHref = "";
  headScanner((kind, raw) => {
    if (kind === "title") { if (!titleTag) titleTag = raw.replace(/^<title\b[^>]*>|<\/title>$/gi, ""); return; }
    const a = attributesOf(raw);
    if (kind === "meta") {
      const val = a.content ? decodeHtmlEntities(a.content).trim() : "";
      if (!val) return;
      for (const attr of ["property", "name", "itemprop"] as const) { const k = a[attr]?.trim().toLowerCase(); if (k && !values.has(k)) values.set(k, val); }
    } else if (a.href && /(?:^|\s)(?:shortcut\s+icon|icon|apple-touch-icon)(?:\s|$)/.test((a.rel ?? "").toLowerCase())) {
      const safe = isSafeExternalUrl(decodeHtmlEntities(a.href), url);
      if (safe && (!iconHref || /\bicon\b/i.test(a.rel ?? ""))) iconHref = safe;
    }
  })(html);
  const pick = (...keys: string[]) => keys.map(k => values.get(k)).find(Boolean) ?? "";
  return {
    kind: "web", v: 1, url,
    site: cleanText(pick("og:site_name", "application-name") || hostOf(url), 80),
    title: cleanText(pick("og:title", "twitter:title") || decodeHtmlEntities(titleTag), 200),
    description: cleanText(pick("og:description", "twitter:description", "description"), 400),
    picture: isSafeExternalUrl(pick("og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"), url),
    icon: iconHref,
    author: cleanText(pick("author", "article:author", "twitter:creator"), 100),
    date: cleanText(pick("article:published_time", "og:updated_time", "date", "pubdate", "publishdate", "article:modified_time"), 64),
  };
}

function concatBytes(chunks: readonly Uint8Array[], total: number): Uint8Array {
  if (chunks.length === 1) return chunks[0]!;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  return out;
}

export async function fetchWeb(ref: CardRef, ctx: FetchContext): Promise<CardResult> {
  if (!fetchable(ref.key)) {
    let reason: RefusalReason = "blocked-url";
    try { const u = new URL(ref.key); if (u.protocol === "https:" && !u.username && !u.password && !u.port) reason = "blocked-address"; } catch {}
    return { state: "refused", reason };
  }
  const req: NetRequest = { url: ref.key, most: MAX_WEB_BYTES, why: "card.web", headers: { Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1", "Accept-Language": ctx.language === "zh" ? "zh-CN,zh;q=0.9,en;q=0.8" : "en;q=0.9,*;q=0.5" } };
  let status = 0, resHeaders: Readonly<Record<string, string>> = {}, body: Uint8Array;
  try {
    const checkEnc = (h: Readonly<Record<string, string>>) => {
      const e = (h["content-encoding"] ?? "").toLowerCase().trim();
      if (e && !/^(?:identity|none|utf-?8|gzip|x-gzip|deflate|br)$/.test(e)) throw new Error("unsupported-content-encoding");
    };
    if (ctx.net.streams) {
      const answer = await ctx.net.open(req, ctx.signal);
      status = answer.status; resHeaders = answer.headers; checkEnc(resHeaders);
      const chunks: Uint8Array[] = [], scan = headScanner();
      let total = 0, decoder: TextDecoder | null = null;
      for await (const chunk of answer.out) {
        const take = total + chunk.byteLength > MAX_WEB_BYTES ? chunk.subarray(0, MAX_WEB_BYTES - total) : chunk;
        if (take.byteLength) { chunks.push(take); total += take.byteLength; }
        if (total >= MAX_WEB_BYTES) break;
        if (total >= 3) {
          const unread = !decoder && chunks.length > 1 ? concatBytes(chunks, total) : take;
          decoder ??= new TextDecoder(bomEncoding(unread) ?? "utf-8");
          if (scan(decoder.decode(unread, { stream: true }))) break;
        }
      }
      body = concatBytes(chunks, total);
    } else {
      const res = await ctx.net.fetch(req, ctx.signal);
      status = res.status; resHeaders = res.headers; checkEnc(resHeaders);
      body = res.body.subarray(0, MAX_WEB_BYTES);
    }
  } catch (err) {
    if (err instanceof Refusal && (err.code === "blocked-address" || err.code === "blocked-redirect" || err.code === "blocked-url" || err.code === "refused")) {
      return { state: "refused", reason: err.code === "refused" ? "blocked-address" : err.code as RefusalReason };
    }
    throw err;
  }
  if (status === 404 || status === 410) return { state: "gone" };
  if (status !== 200) throw new Error(`HTTP ${status}`);
  const contentType = resHeaders["content-type"] ?? "";
  if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
    return { state: "ok", data: { kind: "web", v: 1, url: ref.url, site: hostOf(ref.url), title: "", description: "", picture: "", icon: "", author: "", date: "" } };
  }
  return { state: "ok", data: parseWebHead(decodeHtml(body, contentType), ref.url) };
}

export function resolveCard(url: string, titled: boolean): CardRef | null {
  const xId = postIdOf(url);
  if (xId) return { id: `x:${xId}`, provider: "x", key: xId, url };
  if (!titled) return null;
  const gh = ghTarget(url);
  if (gh) { const key = `${gh.kind}:${`${gh.owner}/${gh.repo}`.toLowerCase()}${ghSuffix(gh, true)}`; return { id: `github:${key}`, provider: "github", key, url }; }
  if (!fetchable(url)) return null;
  const u = new URL(url); u.hash = "";
  return { id: `web:${u.href}`, provider: "web", key: u.href, url };
}

export const fetchByRef = (ref: CardRef, ctx: FetchContext): Promise<CardResult> => ref.provider === "x" ? fetchX(ref, ctx) : ref.provider === "github" ? fetchGitHub(ref, ctx) : fetchWeb(ref, ctx);
export const ttlFor = (ref: CardRef, defaultTtlMs: number): number => ref.provider === "github" ? ghTtl(ref.key) : ref.provider === "web" ? 7 * 24 * HOUR : defaultTtlMs;
export function isValidCardData(provider: CardProviderId, data: unknown): data is CardData {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  return provider === "x" ? d.v === 2 && typeof d.id === "string" : provider === "github" ? d.v === 1 && typeof d.repo === "string" : d.v === 1 && typeof d.site === "string";
}
