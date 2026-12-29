import { collection, contract, flag, json, key, list, maybe, one, operation, orNull, point, setting, shape, text, whole, writes, type Json } from "../kernel/index.ts";
import { web } from "./services.ts";

export type CardProviderId = "x" | "github" | "web";
export type CardState = "ok" | "gone" | "refused" | "connect" | "offline" | "error";
export type RefusalReason = "blocked-url" | "blocked-address" | "blocked-redirect" | "excluded-note";
export type GitHubItemKind = "repo" | "issue" | "pr" | "commit";
export interface CardFacts { readonly kind: CardProviderId; readonly url: string; readonly site: string; readonly title: string; readonly description: string; readonly picture: string; readonly icon: string; readonly author: string; readonly date: string }
export interface XUser { readonly name: string; readonly handle: string; readonly avatar: string; readonly square: boolean; readonly badge: "" | "blue" | "gold" | "gray" }
export interface XSegment { readonly text: string; readonly href?: string; readonly shownAs?: "card" | "quote" | "article" }
export interface XMedia { readonly kind: "photo" | "gif" | "video"; readonly src: string; readonly href: string | null; readonly alt: string; readonly w: number; readonly h: number; readonly video?: string; readonly duration?: number }
export interface XPollChoice { readonly label: string; readonly votes: number; readonly image: string }
export type XCardEmbed =
  | { readonly kind: "poll"; readonly choices: readonly XPollChoice[]; readonly final: boolean }
  | { readonly kind: "small" | "large"; readonly player: boolean; readonly href: string; readonly image: string; readonly w: number; readonly h: number; readonly domain: string; readonly title: string; readonly description: string };
export interface XArticle { readonly id: string; readonly title: string; readonly text: string; readonly image: string; readonly w: number; readonly h: number }
export interface XCommunityNote { readonly title: string; readonly href: string | null; readonly segments: readonly XSegment[] }
export interface XCardData extends CardFacts {
  readonly kind: "x"; readonly v: 2; readonly id: string; readonly lang: string; readonly created: string;
  readonly user: XUser; readonly replyTo: readonly string[]; readonly segments: readonly XSegment[];
  readonly note: boolean; readonly sensitive: boolean; readonly media: readonly XMedia[]; readonly mediaOnX?: boolean;
  readonly card: XCardEmbed | null; readonly article: XArticle | null; readonly quote: XCardData | { readonly unavailable: true } | null;
  readonly communityNote: XCommunityNote | null; readonly edited: boolean; readonly latest: string | null;
  readonly replies: number | null; readonly likes: number | null; readonly partial?: boolean;
}
export interface GitHubCardData extends CardFacts {
  readonly kind: "github"; readonly v: 1; readonly itemKind: GitHubItemKind; readonly repo: string;
  readonly number?: number | null; readonly sha?: string; readonly state?: string; readonly stars?: number; readonly language?: string;
}
export interface WebCardData extends CardFacts { readonly kind: "web"; readonly v: 1 }
export type CardData = XCardData | GitHubCardData | WebCardData;
export interface CardRef { readonly id: string; readonly provider: CardProviderId; readonly key: string; readonly url: string }
export type CardResult =
  | { readonly state: "ok"; readonly data: CardData; readonly stale?: boolean; readonly partial?: boolean; readonly public?: boolean }
  | { readonly state: "gone" | "connect" | "offline" | "error" }
  | { readonly state: "refused"; readonly reason?: RefusalReason };
export interface CardDiagnostic { readonly provider: CardProviderId; readonly state: CardState; readonly durationMs: number; readonly reason?: string }
export interface GitHubLookupHit {
  readonly kind?: string; readonly repo?: string; readonly title?: string; readonly text?: string; readonly description?: string;
  readonly body?: string; readonly state?: string; readonly merged?: boolean; readonly draft?: boolean; readonly number?: number;
  readonly sha?: string; readonly author?: string; readonly updated?: string; readonly updatedAt?: string; readonly stars?: number;
  readonly language?: string; readonly fetchedAt?: number; readonly checkedAt?: number; readonly stale?: boolean; readonly status?: number;
}
export interface GitHubSource {
  connected(): boolean;
  lookup(url: string): GitHubLookupHit | null;
  fetchCard(url: string, options?: { readonly force?: boolean; readonly status?: boolean }): Promise<GitHubLookupHit | null>;
}
export type PathExclusion = (path: string) => boolean;

const MAX_TIME = 10_000_000_000_000;
const refusalReasons = ["blocked-url", "blocked-address", "blocked-redirect", "excluded-note"] as const;
const cacheFields = { refId: text(300), url: text(4_000), kind: one(["x", "github", "web"]), data: json(), fetched: whole(0, MAX_TIME), used: whole(0, MAX_TIME), publicOnly: flag(), partial: flag() };
const failureFields = { refId: text(300), state: one(["error", "gone", "connect", "refused", "clear"]), at: whole(0, MAX_TIME), count: whole(1, 10_000), reason: maybe(one(refusalReasons)) };
const clampOld = (min: number, max: number) => (old: Json) => typeof old === "number" && Number.isFinite(old) ? Math.round(Math.min(max, Math.max(min, old))) : undefined;
const invertOffline = (old: Json) => typeof old === "boolean" ? !old : old === "true" || old === "1" ? false : old === "false" ? true : undefined;

export const cardCache = collection({
  id: "card.cache", feature: "card.cache", name: { zh: "链接卡片缓存", en: "Link card cache" },
  place: "device", most: 1_000, key: { card: key("card") }, fields: cacheFields,
  replaces: ["personal/orbit-tweet-card/record/<config>/plugins/orbit-tweet-card/cache.json", "team/orbit-tweet-card/record/<config>/plugins/orbit-tweet-card/cache.json"],
});
export const cardFailures = collection({
  id: "card.failures", feature: "card.load-policy", name: { zh: "链接卡片重试记录", en: "Link card retry state" },
  place: "device", most: 500, key: { card: key("card") }, fields: failureFields,
});
export const cacheLimit = setting({
  id: "card.cache-limit", feature: "card.cache", type: { ...whole(0, 1_000), step: 50, unit: { zh: "张", en: "cards" } },
  normal: 300, for: "device", level: "advanced", at: "writing/card-load", order: 40,
  name: { zh: "本地缓存链接卡片限额", en: "Offline link card cache limit" }, what: { zh: "设为 0 就不保存。", en: "With 0 nothing is kept." },
  words: [{ zh: "缓存 上限 空间 离线 清理", en: "cache size limit offline storage disk" }, { zh: "离线时有些卡片打不开", en: "some cards missing offline" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/cacheSize", read: clampOld(0, 1_000) }],
  says: {
    none: { zh: "这台设备{不保存链接卡片}，断网时看不到。", en: "This device {keeps no link cards}, so there are none offline." },
    some: { zh: "这台设备最多保存 {<n> 张链接卡片}，断网时也能看。", en: "This device keeps up to {<n> link cards} for reading offline." },
  },
});
export const fetchOnline = setting({
  id: "card.fetch-online", feature: "card.offline", type: flag(), normal: true, for: "device", level: "main", at: "writing/everyday", order: 30,
  name: { zh: "联网加载链接卡片", en: "Fetch link cards online" }, what: { zh: "加载时，网站会看到这台设备的网络地址。", en: "While a card loads, the website sees the network address of this device." },
  words: [{ zh: "离线 联网 缓存 网络 网页卡片不出来", en: "offline online fetch network cache link cards not loading" }, { zh: "网页卡片一直加载不出来 离线模式", en: "link cards stuck offline mode" }],
  replaces: [{ key: "personal/orbit-tweet-card/setting/offline", read: invertOffline }, { key: "team/orbit-tweet-card/setting/offline", read: invertOffline }],
  says: {
    on: { zh: "这台设备{会联网加载}链接卡片。", en: "This device {goes online} to load link cards." },
    off: { zh: "这台设备{不联网}，只显示已经保存的链接卡片。", en: "This device {stays offline} and shows only the link cards it has kept." },
  },
});
export const namedLinks = setting({
  id: "card.named-links", feature: "card.link-rule", type: flag(), normal: false, for: "person", level: "advanced", at: "writing/card-load", order: 10,
  name: { zh: "带标题链接也转卡片", en: "Turn named links into cards" }, what: { zh: "指写成 [名称](网址) 的链接。", en: "That is a link written as [name](address)." },
  words: [{ zh: "命名链接 标题链接 Markdown 链接 卡片", en: "named links markdown link label card" }, { zh: "写了标题的链接没变成卡片", en: "markdown link with title does not become card" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/namedLinks", read: (old: Json) => typeof old === "boolean" ? old : undefined }],
  says: {
    on: { zh: "单独成行、带标题的链接{也变成卡片}。", en: "A named link on a line of its own {becomes a card too}." },
    off: { zh: "单独成行、带标题的链接{保持为文字链接}。", en: "A named link on a line of its own {stays a text link}." },
  },
});
export const refreshHours = setting({
  id: "card.refresh-hours", feature: "card.refresh", type: { ...whole(1, 168), step: 1, unit: { zh: "小时", en: "hours" } },
  normal: 12, for: "device", level: "advanced", at: "writing/card-load", order: 30,
  name: { zh: "链接卡片缓存刷新间隔", en: "Link card refresh interval" }, what: { zh: "到时间后，下次看到卡片时才更新。", en: "A card is renewed the next time you see it after that." },
  words: [{ zh: "刷新 缓存 过期 过期时间 小时 更新慢", en: "refresh cache ttl hours stale outdated card" }, { zh: "卡片内容还是旧的没更新", en: "link card shows outdated content" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/refreshHours", read: clampOld(1, 168) }],
  says: { some: { zh: "这台设备上的链接卡片每 {<n> 小时}更新一次。", en: "On this device, link cards are renewed every {<n|hour|hours>}." } },
});
export const showInArchive = setting({
  id: "card.show-in-archive", feature: "card.skip-archive", type: flag(), normal: false, for: "team", level: "advanced", at: "writing/card-load", order: 20,
  name: { zh: "归档笔记中也显示卡片", en: "Show cards in archived notes" }, what: { zh: "一开始关着，免得为旧笔记反复联网。", en: "Off at first, so that old notes don't go online again and again." },
  words: [{ zh: "归档 跳过 卡片不出来 旧笔记", en: "archive folder skip link cards missing old notes" }, { zh: "归档文件夹里的网页卡片不出来", en: "link cards do not show in archive folder" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/skipArchive", read: (old: Json) => typeof old === "boolean" ? !old : undefined }],
  says: {
    on: { zh: "归档的笔记里{也显示链接卡片}。", en: "Archived notes {show link cards too}." },
    off: { zh: "归档的笔记里{只显示链接}。", en: "Archived notes {show plain links}." },
  },
});
export const cardDiagnostics = point<Record<never, never>, (entry: CardDiagnostic) => void>({ id: "card.diagnostics-sink", feature: "card.diagnostics", name: { zh: "链接卡片抓取诊断接收器", en: "Link card fetch diagnostic sink" } });
export const githubSources = point<Record<never, never>, GitHubSource>({ id: "card.github-sources", feature: "card.github-private", name: { zh: "私有 GitHub 链接卡片来源", en: "Private GitHub link card source" } });
export const pathExclusions = point<Record<never, never>, PathExclusion>({ id: "card.path-exclusions", feature: "card.skip-archive", name: { zh: "链接卡片排除路径检查", en: "Link card excluded path check" } });

const cardInput = shape({
  url: text(4_000, { zh: "链接地址", en: "Link address" }), titled: maybe(flag({ zh: "是否带 card 标记", en: "Has card title" })),
  force: maybe(flag({ zh: "忽略缓存强制刷新", en: "Force refresh" })), path: maybe(text(1_000, { zh: "笔记路径", en: "Note path" })),
});
const cardOutput = shape({
  state: one(["ok", "gone", "refused", "connect", "offline", "error"]), refId: orNull(text(300)),
  stale: maybe(flag()), reason: maybe(one(refusalReasons)), message: maybe(text(300)), card: maybe(json()),
});
export const checkLinks = operation({
  id: "card.check", feature: "card.link-rule", does: "read", agent: "may",
  name: { zh: "检查笔记中的链接卡片", en: "Check link cards in text" },
  what: { zh: "找出正文里会被识别为链接卡片的独立链接行，跳过代码、公式、注释与属性。", en: "Find standalone link lines that count as link cards, skipping code, formulas, comments and properties." },
  input: shape({ text: text(2_000_000, { zh: "Markdown 正文", en: "Markdown text" }), path: maybe(text(1_000, { zh: "笔记路径", en: "Note path" })), named: maybe(flag({ zh: "带标题 X 链接转卡片", en: "Named X links as cards" })) }),
  output: shape({ skipped: flag(), links: list(shape({ line: whole(0, 1_000_000), from: whole(0, 2_000_000), to: whole(0, 2_000_000), url: text(4_000), provider: one(["x", "github", "web"]), refId: text(300), width: orNull(whole(10, 9_999)), bare: flag() }), 5_000) }),
  example: { input: { text: "https://x.com/sample/status/1001" } },
});
export const deleteCache = operation({
  id: "card.delete-cache", feature: "card.cache", does: "write", silent: true, agent: "may",
  name: { zh: "清除链接卡片缓存", en: "Clear link card cache" },
  what: { zh: "删除这台设备上保存的链接卡片缓存，可指定条目或全部清除。", en: "Remove cached link cards on this device, either selected IDs or the whole cache." },
  input: shape({ ids: maybe(list(text(300), 1_000, { zh: "要清除的卡片标识；留空清除全部", en: "Card IDs to remove; omit to clear all" })) }),
  output: shape({ removed: whole(0, 10_000) }), writes: [writes(cardCache, { delete: true })], example: { input: {} },
});
export const getCard = operation({
  id: "card.get", feature: "card.load-policy", does: "reach", agent: "may",
  name: { zh: "获取链接卡片", en: "Load link card" },
  what: { zh: "按需抓取或从本机缓存读取一张链接卡片的纯数据。", en: "Load plain facts for one link card from device cache or the web on demand." },
  input: cardInput, output: cardOutput, example: { input: { url: "https://example.com/guide", titled: true } },
  says: ({ url }, language) => (language === "zh" ? `加载链接卡片：${url}` : `Load link card: ${url}`),
});
export const fetchCard = operation({
  id: "card.fetch", feature: "card.load-policy", does: "reach", agent: "may", uses: [web],
  name: { zh: "联网加载链接卡片", en: "Fetch link card online" },
  what: { zh: "通过公开网页通道联网获取一张链接卡片的最新数据。", en: "Fetch fresh link card data over the public web channel." },
  input: cardInput, output: cardOutput, example: { input: { url: "https://example.com/guide", titled: true } },
  says: ({ url }, language) => (language === "zh" ? `联网加载链接卡片：${url}` : `Fetch link card online: ${url}`),
});
export const setCache = operation({
  id: "card.set-cache", feature: "card.cache", does: "write", silent: true, agent: "may",
  name: { zh: "保存链接卡片缓存", en: "Save link card cache entry" },
  what: { zh: "把可缓存的链接卡片或失败退避记录写入本机缓存。", en: "Write a cacheable link card or failure backoff entry to device cache." },
  input: shape({ put: maybe(shape(cacheFields)), fail: maybe(shape(failureFields)) }), output: shape({}),
  writes: [writes(cardCache, { create: true, fields: ["refId", "url", "kind", "data", "fetched", "used", "publicOnly", "partial"] }), writes(cardFailures, { create: true, fields: ["refId", "state", "at", "count", "reason"] })],
});
export const statusCard = operation({
  id: "card.status", feature: "card.cache", does: "read", agent: "may",
  name: { zh: "链接卡片缓存状态", en: "Link card cache status" },
  what: { zh: "读取这台设备当前缓存的卡片数量、高度记录数与联网状态。", en: "Read cached card count, stored height count and online state on this device." },
  input: shape({}), example: { input: {} },
  output: shape({ cached: whole(0, 10_000), heights: whole(0, 10_000), online: flag(), inFlight: whole(0, 1_000), message: maybe(text(300)) }),
});
export const cardModule = contract({
  id: "card", name: { zh: "链接卡片", en: "Link cards" },
  what: { zh: "把 X、GitHub 与网页链接解析并缓存为结构化卡片。", en: "Recognizes, fetches and caches X, GitHub and web page links as structured cards." },
  collections: [cardCache, cardFailures], operations: { checkLinks, deleteCache, fetchCard, getCard, setCache, statusCard },
  settings: [cacheLimit, fetchOnline, namedLinks, refreshHours, showInArchive], points: [cardDiagnostics, githubSources, pathExclusions],
});
