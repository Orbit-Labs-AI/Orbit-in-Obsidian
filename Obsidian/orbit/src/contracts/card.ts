import {
  collection, command, contract, dialog, flag, give, json, key, list, maybe, one, operation, orNull, point, setting, settingsPart, shape, text, way, whole, writes, type Json,
} from "../kernel/index.ts";
import { startsWithOrbit } from "./config.ts";
import { docmodelModule, managedNotes } from "./docmodel.ts";
import { deviceTakers, oldDevice, taken } from "./transfer.ts";
import { clipboard, surroundings, web } from "./services.ts";

export type CardProviderId = "x" | "github" | "web";
/** `press`: on a phone or tablet it waits for the person's own press. */
export type CardState = "ok" | "gone" | "refused" | "connect" | "offline" | "press" | "error";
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
  | { readonly state: "gone" | "connect" | "offline" | "press" | "error" }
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
const cacheFields = { refId: text(300), url: text(4_000), kind: one(["x", "github", "web"]), data: json(), fetched: whole(0, MAX_TIME), used: whole(0, MAX_TIME), publicOnly: flag(), partial: flag(), heights: maybe(json(1_000), { zh: "在各宽度下的高度", en: "Its height in each width" }) };
const failureFields = { refId: text(300), state: one(["error", "gone", "connect", "refused", "clear"]), at: whole(0, MAX_TIME), count: whole(1, 10_000), reason: maybe(one(refusalReasons)) };
const clampOld = (min: number, max: number) => (old: Json) => typeof old === "number" && Number.isFinite(old) ? Math.round(Math.min(max, Math.max(min, old))) : undefined;
const asFlag = (old: Json) => typeof old === "boolean" ? old : undefined;
const oneOf = <const T extends string>(...options: readonly T[]) => (old: Json) => options.find(option => option === old);
export const invertOffline = (old: Json): boolean | undefined => old === null || old === false || old === "false" ? true : old === true || old === "true" || old === "1" ? false : undefined;
export const readShowIn = (livePreview?: Json, readingView?: Json): "both" | "reading" | "preview" | "off" | undefined => {
  const hasLive = typeof livePreview === "boolean", hasRead = typeof readingView === "boolean";
  if (!hasLive && !hasRead) return undefined;
  const live = hasLive ? livePreview : true, reading = hasRead ? readingView : true;
  return live && reading ? "both" : !live && reading ? "reading" : live ? "preview" : "off";
};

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
  id: "card.cache-limit", agent: "may", feature: "card.cache", type: { ...whole(0, 1_000), step: 50, unit: { zh: "张", en: "cards" } },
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
  id: "card.fetch-online", agent: "asks", feature: "card.offline", type: flag(), normal: false, for: "device", level: "main", at: "writing/everyday", order: 30,
  name: { zh: "联网加载链接卡片", en: "Fetch link cards online" }, what: { zh: "加载时，网站会看到这台设备的网络地址。", en: "While a card loads, the website sees the network address of this device." },
  words: [{ zh: "离线 联网 缓存 网络 网页卡片不出来", en: "offline online fetch network cache link cards not loading" }, { zh: "网页卡片一直加载不出来 离线模式", en: "link cards stuck offline mode" }],
  replaces: [{ key: "personal/orbit-tweet-card/setting/offline", read: invertOffline }, { key: "team/orbit-tweet-card/setting/offline", read: invertOffline }],
  says: {
    on: { zh: "这台设备{会联网加载}链接卡片。", en: "This device {goes online} to load link cards." },
    off: { zh: "这台设备{不自动联网}，只显示已经保存的链接卡片。你粘贴的网址和点按的卡片都会直接加载。", en: "This device {stays offline} and shows only the link cards it has kept. Links you paste and cards you press load in any case." },
  },
});
export const namedLinks = setting({
  id: "card.named-links", agent: "may", feature: "card.link-rule", type: flag(), normal: false, for: "person", level: "advanced", at: "writing/card-load", order: 10,
  name: { zh: "带标题链接也转卡片", en: "Turn named links into cards" }, what: { zh: "指写成 [名称](网址) 的链接。", en: "That is a link written as [name](address)." },
  words: [{ zh: "命名链接 标题链接 Markdown 链接 卡片", en: "named links markdown link label card" }, { zh: "写了标题的链接没变成卡片", en: "markdown link with title does not become card" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/namedLinks", read: (old: Json) => typeof old === "boolean" ? old : undefined }],
  says: {
    on: { zh: "单独成行、带标题的链接{也变成卡片}。", en: "A named link on a line of its own {becomes a card too}." },
    off: { zh: "单独成行、带标题的链接{保持为文字链接}。", en: "A named link on a line of its own {stays a text link}." },
  },
});
export const refreshHours = setting({
  id: "card.refresh-hours", agent: "may", feature: "card.refresh", type: { ...whole(1, 168), step: 1, unit: { zh: "小时", en: "hours" } },
  normal: 12, for: "device", level: "advanced", at: "writing/card-load", order: 30,
  name: { zh: "链接卡片缓存刷新间隔", en: "Link card refresh interval" }, what: { zh: "到时间后，下次看到卡片时才更新。", en: "A card is renewed the next time you see it after that." },
  words: [{ zh: "刷新 缓存 过期 过期时间 小时 更新慢", en: "refresh cache ttl hours stale outdated card" }, { zh: "卡片内容还是旧的没更新", en: "link card shows outdated content" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/refreshHours", read: clampOld(1, 168) }],
  says: { some: { zh: "这台设备上的链接卡片每 {<n> 小时}更新一次。", en: "On this device, link cards are renewed every {<n|hour|hours>}." } },
});
export const showInArchive = setting({
  id: "card.show-in-archive", agent: "asks", feature: "card.skip-archive", type: flag(), normal: false, for: "team", level: "advanced", at: "writing/card-load", order: 20,
  name: { zh: "归档笔记中也显示卡片", en: "Show cards in archived notes" }, what: { zh: "一开始关着，免得为旧笔记反复联网。", en: "Off at first, so that old notes don't go online again and again." },
  words: [{ zh: "归档 跳过 卡片不出来 旧笔记", en: "archive folder skip link cards missing old notes" }, { zh: "归档文件夹里的网页卡片不出来", en: "link cards do not show in archive folder" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/skipArchive", read: (old: Json) => typeof old === "boolean" ? !old : undefined }],
  says: {
    on: { zh: "归档的笔记里{也显示链接卡片}。", en: "Archived notes {show link cards too}." },
    off: { zh: "归档的笔记里{只显示链接}。", en: "Archived notes {show plain links}." },
  },
});
export const pasteAsCard = setting({
  id: "card.paste-as-card", agent: "may", feature: "card.paste", type: flag(), normal: true, for: "person", level: "main", at: "writing/everyday", order: 20,
  name: { zh: "粘贴网址时变成链接卡片", en: "Paste links as cards" }, what: { zh: "粘贴后旁边会列出其他写法，包括保留原来的网址。", en: "The other forms, the plain address included, are offered beside it." },
  words: [{ zh: "粘贴 网址 链接 自动转换 卡片", en: "paste url link auto convert card" }, { zh: "粘贴链接不想自动变成卡片", en: "stop pasted links turning into cards" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/pasteLinks", read: asFlag }],
  says: {
    on: { zh: "粘贴的网址{单独成行时变成链接卡片，在句子里变成短链接}。", en: "A pasted web address {becomes a link card on a line of its own and a short link in a sentence}." },
    off: { zh: "粘贴的网址{保持原样}。", en: "A pasted web address {stays as it is}." },
  },
});
export const showIn = setting({
  id: "card.show-in", agent: "may", feature: "card.show", for: "person", level: "advanced", at: "writing/card-look", order: 10, normal: "both",
  type: one({
    both: { zh: "实时预览和阅读视图", en: "Live Preview and Reading view" }, reading: { zh: "仅阅读视图", en: "Reading view only" },
    preview: { zh: "仅实时预览", en: "Live Preview only" }, off: { zh: "只显示链接", en: "Plain links only" },
  }),
  name: { zh: "链接卡片显示在哪里", en: "Where link cards appear" }, short: { zh: "显示在", en: "Shown in" }, what: { zh: "只影响显示，笔记里写的仍是链接。", en: "Changes only what you see; the note still holds the link." },
  words: [{ zh: "链接卡片 网页卡片 推文 预览 嵌入 网址", en: "link card web card tweet embed preview url" }, { zh: "网页卡片不出来 链接没有变成卡片 卡片不显示", en: "link cards do not show web card missing" }],
  replaces: [
    { key: "team/orbit-tweet-card/setting/livePreview", read: (old: Json) => old === false ? "reading" : undefined },
    { key: "team/orbit-tweet-card/setting/readingView", read: (old: Json) => old === false ? "preview" : undefined },
  ],
  says: {
    both: { zh: "链接{在实时预览和阅读视图中}都显示为卡片。", en: "Links appear as cards {in Live Preview and Reading view}." },
    reading: { zh: "链接{只在阅读视图中}显示为卡片。", en: "Links appear as cards {only in Reading view}." },
    preview: { zh: "链接{只在实时预览中}显示为卡片。", en: "Links appear as cards {only in Live Preview}." },
    off: { zh: "链接{不显示为卡片}。", en: "Links {don't appear as cards}." },
  },
});
export const density = setting({
  id: "card.density", agent: "may", feature: "card.look", for: "person", level: "advanced", at: "writing/card-look", order: 20, normal: "comfortable",
  type: one({ comfortable: { zh: "宽松", en: "Comfortable" }, compact: { zh: "紧凑", en: "Compact" } }),
  name: { zh: "链接卡片的疏密", en: "Link card density" }, short: { zh: "疏密", en: "Spacing" }, what: { zh: "紧凑时一屏能看到更多卡片。", en: "Compact shows more cards at once." },
  words: [{ zh: "紧凑 舒展 宽松 大小 卡片太占地方", en: "compact comfortable density card size" }, { zh: "卡片占的篇幅太大", en: "link cards take too much vertical space" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/density", read: oneOf("comfortable", "compact") }],
  says: {
    comfortable: { zh: "链接卡片排得{宽松}。", en: "Link cards are laid out {comfortably}." },
    compact: { zh: "链接卡片排得{紧凑}。", en: "Link cards are laid out {compactly}." },
  },
});
export const cardWidth = setting({
  id: "card.width", agent: "may", feature: "card.width", type: { ...whole(320, 800), step: 10, unit: { zh: "像素", en: "px" } }, normal: 550,
  for: "device", level: "advanced", at: "writing/card-look", order: 30,
  name: { zh: "链接卡片默认宽度", en: "Default link card width" }, short: { zh: "宽度", en: "Width" }, what: { zh: "单独设过宽度的卡片不受影响。", en: "Cards with a width of their own keep it." },
  words: [{ zh: "卡片宽度 尺寸 太宽 太窄 像素", en: "card width size pixels narrow wide" }, { zh: "网页卡片太窄了", en: "link cards look too narrow" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/width", read: clampOld(320, 800) }],
  says: { some: { zh: "这台设备上的链接卡片宽 {<n> 像素}。", en: "On this device, link cards are {<n> px} wide." } },
});
export const mediaHeight = setting({
  id: "card.media-height", agent: "may", feature: "card.look", type: { ...whole(160, 900), step: 20, unit: { zh: "像素", en: "px" } }, normal: 440,
  for: "device", level: "advanced", at: "writing/card-look", order: 40,
  name: { zh: "链接卡片图片最大高度", en: "Link card media max height" }, short: { zh: "图片和视频最高", en: "Images and videos up to" }, what: { zh: "避免长图占满屏幕。", en: "Keeps tall images from filling the screen." },
  words: [{ zh: "图片高度 视频 太大 截断 裁剪", en: "media height photo video tall image crop" }, { zh: "卡片里的图片太高了", en: "card images are too tall" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/mediaHeight", read: clampOld(160, 900) }],
  says: { some: { zh: "这台设备上，链接卡片里的图片和视频最高 {<n> 像素}。", en: "On this device, images and videos in link cards are at most {<n> px} high." } },
});
export const align = setting({
  id: "card.align", agent: "may", feature: "card.look", for: "person", level: "advanced", at: "writing/card-look", order: 50, normal: "left",
  type: one({ left: { zh: "靠左", en: "Left" }, center: { zh: "居中", en: "Centered" } }),
  name: { zh: "链接卡片对齐方式", en: "Link card alignment" }, short: { zh: "位置", en: "Position" }, what: { zh: "卡片比正文窄时才看得出区别。", en: "You see it only where a card is narrower than the text." },
  words: [{ zh: "对齐 居中 左对齐 排版", en: "align left center layout card" }, { zh: "想让卡片居中显示", en: "center link cards in notes" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/align", read: oneOf("left", "center") }],
  says: {
    left: { zh: "链接卡片{靠左}。", en: "Link cards stand {on the left}." },
    center: { zh: "链接卡片{居中}。", en: "Link cards stand {in the center}." },
  },
});
export const colorScheme = setting({
  id: "card.color-scheme", agent: "may", feature: "card.look", for: "device", level: "advanced", at: "writing/card-look", order: 60, normal: "auto",
  type: one({ auto: { zh: "跟随当前主题", en: "Follow current theme" }, light: { zh: "始终浅色", en: "Always light" }, dark: { zh: "始终深色", en: "Always dark" } }),
  name: { zh: "链接卡片深浅外观", en: "Link card color scheme" }, short: { zh: "深浅", en: "Light or dark" }, what: { zh: "跟随时，卡片随主题在浅色和深色之间切换。", en: "When they follow, cards switch between light and dark with the theme." },
  words: [{ zh: "深色 浅色 暗黑 主题 卡片颜色", en: "dark light theme scheme card colors" }, { zh: "深色模式下卡片太刺眼", en: "link cards too bright in dark mode" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/scheme", read: oneOf("auto", "light", "dark") }],
  says: {
    auto: { zh: "这台设备上的链接卡片{跟随当前主题的深浅}。", en: "On this device, link cards {follow the theme}." },
    light: { zh: "这台设备上的链接卡片{始终浅色}。", en: "On this device, link cards {are always light}." },
    dark: { zh: "这台设备上的链接卡片{始终深色}。", en: "On this device, link cards {are always dark}." },
  },
});
export const dateFormat = setting({
  id: "card.date-format", agent: "may", feature: "card.look", for: "person", level: "advanced", at: "writing/card-look", order: 70, normal: "datetime",
  type: one({ datetime: { zh: "日期与时间", en: "Date and time" }, date: { zh: "仅显示日期", en: "Date only" } }),
  name: { zh: "链接卡片日期格式", en: "Link card date format" }, short: { zh: "日期", en: "Date" }, what: { zh: "指卡片底部的发布时间。", en: "This is the time of publication at the foot of a card." },
  words: [{ zh: "日期 时间 格式 发布时间", en: "date time timestamp format card" }, { zh: "卡片不想显示具体几点", en: "hide clock time on link cards" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/dateStyle", read: oneOf("datetime", "date") }],
  says: {
    datetime: { zh: "链接卡片显示{日期和时间}。", en: "Link cards show {the date and the time}." },
    date: { zh: "链接卡片{只显示日期}。", en: "Link cards show {only the date}." },
  },
});
export const xMedia = setting({
  id: "card.x-media", agent: "may", feature: "card.x-post", type: flag(), normal: true, for: "person", level: "advanced", at: "writing/card-x", order: 10,
  name: { zh: "X 帖子的图片和视频", en: "Images and videos of X posts" }, short: { zh: "图片和视频", en: "Images and videos" }, what: { zh: "不显示时，卡片里只留文字。", en: "Without them the card holds only text." },
  words: [{ zh: "X Twitter 推文 图片 视频", en: "x twitter tweet photos videos media" }, { zh: "推文卡片里的图片不显示", en: "images in tweet cards do not appear" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/showMedia", read: asFlag }],
  says: {
    on: { zh: "X 帖子的链接卡片{显示}图片和视频。", en: "Link cards of X posts {show} images and videos." },
    off: { zh: "X 帖子的链接卡片{不显示}图片和视频。", en: "Link cards of X posts {leave out} images and videos." },
  },
});
export const xPlayHere = setting({
  id: "card.x-play-here", agent: "may", feature: "card.x-post", type: flag(), normal: true, for: "person", level: "advanced", at: "writing/card-x", order: 20,
  name: { zh: "在笔记里播放 X 视频", en: "Play X videos in the note" }, short: { zh: "视频就地播放", en: "Videos play in place" }, what: { zh: "否则点视频会打开 X。", en: "Otherwise a video opens on X." },
  words: [{ zh: "视频 播放 GIF 动图 就地", en: "video play gif inline" }, { zh: "点视频不想跳到网页", en: "play tweet video without leaving the note" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/playInline", read: asFlag }],
  says: {
    on: { zh: "X 帖子里的视频{就在笔记里播放}。", en: "Videos of X posts {play in the note}." },
    off: { zh: "X 帖子里的视频{到 X 上播放}。", en: "Videos of X posts {open on X}." },
  },
});
export const xCoverSensitive = setting({
  id: "card.x-cover-sensitive", agent: "may", feature: "card.x-article", type: flag(), normal: true, for: "person", level: "advanced", at: "writing/card-x", order: 30,
  name: { zh: "先遮住敏感图片", en: "Cover sensitive images first" }, short: { zh: "先遮住敏感内容", en: "Cover what is sensitive" }, what: { zh: "点一下就能看到。", en: "One press shows them." },
  words: [{ zh: "敏感 遮挡 模糊 图片", en: "sensitive blur cover hide image" }, { zh: "推文图片被遮住了", en: "tweet picture is covered" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/blurSensitive", read: asFlag }],
  says: {
    on: { zh: "X 标为敏感的图片和视频{先遮住}。", en: "Images and videos that X marks as sensitive {are covered first}." },
    off: { zh: "X 标为敏感的图片和视频{直接显示}。", en: "Images and videos that X marks as sensitive {are shown at once}." },
  },
});
export const xQuotes = setting({
  id: "card.x-quotes", agent: "may", feature: "card.x-post", type: flag(), normal: true, for: "person", level: "advanced", at: "writing/card-x", order: 40,
  name: { zh: "X 帖子引用的帖子", en: "Quoted posts in X posts" }, short: { zh: "引用的帖子", en: "Quoted posts" }, what: { zh: "引用的帖子显示在下方的小框里。", en: "A quoted post stands in a small frame below." },
  words: [{ zh: "引用 转推 推文", en: "quote retweet tweet" }, { zh: "不想看到引用的推文", en: "hide quoted tweets" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/showQuotes", read: asFlag }],
  says: {
    on: { zh: "X 帖子的链接卡片{显示}引用的帖子。", en: "Link cards of X posts {show} the post they quote." },
    off: { zh: "X 帖子的链接卡片{不显示}引用的帖子。", en: "Link cards of X posts {leave out} the post they quote." },
  },
});
export const xPreviews = setting({
  id: "card.x-previews", agent: "may", feature: "card.x-post", type: flag(), normal: true, for: "person", level: "advanced", at: "writing/card-x", order: 50,
  name: { zh: "X 帖子的链接预览和文章", en: "Previews and articles of X posts" }, short: { zh: "链接预览、投票和文章", en: "Link previews, polls and articles" }, what: { zh: "也包括帖子里的投票结果。", en: "This includes the results of a poll in a post." },
  words: [{ zh: "投票 文章 长文 链接预览", en: "poll article link preview" }, { zh: "推文里的投票不显示", en: "poll in tweet card missing" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/showPreviews", read: asFlag }],
  says: {
    on: { zh: "X 帖子的链接卡片{显示}链接预览、投票和文章。", en: "Link cards of X posts {show} link previews, polls and articles." },
    off: { zh: "X 帖子的链接卡片{不显示}链接预览、投票和文章。", en: "Link cards of X posts {leave out} link previews, polls and articles." },
  },
});
export const xCommunityNotes = setting({
  id: "card.x-community-notes", agent: "may", feature: "card.x-article", type: flag(), normal: true, for: "person", level: "advanced", at: "writing/card-x", order: 60,
  name: { zh: "X 帖子的社区附注", en: "Community notes on X posts" }, short: { zh: "社区附注", en: "Community notes" }, what: { zh: "读者为帖子补充的背景。", en: "What readers added about a post." },
  words: [{ zh: "社区附注 社区笔记 背景 事实核查", en: "community notes readers context fact check" }, { zh: "推文下面的补充说明", en: "notes under a tweet card" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/showNotes", read: asFlag }],
  says: {
    on: { zh: "X 帖子的链接卡片{显示}社区附注。", en: "Link cards of X posts {show} community notes." },
    off: { zh: "X 帖子的链接卡片{不显示}社区附注。", en: "Link cards of X posts {leave out} community notes." },
  },
});
export const xReplyTo = setting({
  id: "card.x-reply-to", agent: "may", feature: "card.x-post", type: flag(), normal: true, for: "person", level: "advanced", at: "writing/card-x", order: 70,
  name: { zh: "X 帖子回复的是谁", en: "Whom an X post answers" }, short: { zh: "回复的是谁", en: "Whom it answers" }, what: { zh: "显示在帖子正文上方。", en: "It stands above the text of the post." },
  words: [{ zh: "回复 对象 推文", en: "reply context replying to" }, { zh: "想知道推文回复的是谁", en: "who does this tweet reply to" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/showReplyTo", read: asFlag }],
  says: {
    on: { zh: "X 帖子的链接卡片{显示}回复的是谁。", en: "Link cards of X posts {show} whom they answer." },
    off: { zh: "X 帖子的链接卡片{不显示}回复的是谁。", en: "Link cards of X posts {leave out} whom they answer." },
  },
});
export const xCounts = setting({
  id: "card.x-counts", agent: "may", feature: "card.x-post", type: flag(), normal: true, for: "person", level: "advanced", at: "writing/card-x", order: 80,
  name: { zh: "X 帖子的互动数", en: "Counts of X posts" }, short: { zh: "回复数和喜欢数", en: "Replies and likes" }, what: { zh: "是加载卡片时的数字。", en: "They are those from when the card was loaded." },
  words: [{ zh: "点赞 喜欢 回复 计数 互动", en: "likes replies counts metrics" }, { zh: "隐藏推文卡片上的点赞数", en: "hide like counts on tweet cards" }],
  replaces: [{ key: "team/orbit-tweet-card/setting/showMetrics", read: asFlag }],
  says: {
    on: { zh: "X 帖子的链接卡片{显示}回复数和喜欢数。", en: "Link cards of X posts {show} how many replies and likes there are." },
    off: { zh: "X 帖子的链接卡片{不显示}回复数和喜欢数。", en: "Link cards of X posts {leave out} how many replies and likes there are." },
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
  state: one(["ok", "gone", "refused", "connect", "offline", "press", "error"]), refId: orNull(text(300)),
  stale: maybe(flag()), reason: maybe(one(refusalReasons)), message: maybe(text(300)), card: maybe(json()),
});
const notInNote = { zh: "Agent 只能加载所指笔记里已有的链接。", en: "An agent can load only a link that stands in the note it names." };
export const listCards = operation({
  id: "card.list", feature: "card.link-rule", does: "read", agent: "may",
  name: { zh: "列出正文中的链接卡片", en: "List the link cards of a text" },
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
  input: cardInput, output: cardOutput, refuses: { "not-in-note": notInNote }, example: { input: { url: "https://example.com/guide", titled: true, path: "Reading/Links.md" } },
  says: ({ url }, language) => (language === "zh" ? `加载链接卡片：${url}` : `Load link card: ${url}`),
});
export const fetchCard = operation({
  id: "card.fetch", feature: "card.load-policy", does: "reach", agent: "may", uses: [web],
  name: { zh: "联网加载链接卡片", en: "Fetch link card online" },
  what: { zh: "通过公开网页通道联网获取一张链接卡片的最新数据。", en: "Fetch fresh link card data over the public web channel." },
  input: cardInput, output: cardOutput, refuses: { "not-in-note": notInNote }, example: { input: { url: "https://example.com/guide", titled: true, path: "Reading/Links.md" } },
  says: ({ url }, language) => (language === "zh" ? `联网加载链接卡片：${url}` : `Fetch link card online: ${url}`),
});
export const takeOver = operation({
  id: "card.take-over", feature: "card.cache", does: "reach", agent: "asks", uses: [oldDevice],
  name: { zh: "接管旧版链接卡片", en: "Import saved link cards" },
  what: { zh: "从这台设备的旧版缓存中读取链接卡片，不覆盖更新的内容。", en: "Read link cards from the previous cache on this device without replacing newer cards." },
  input: shape({}), output: taken,
  says: (_, language) => language === "zh" ? "接管旧版链接卡片" : "Import saved link cards",
});

export const setCache = operation({
  id: "card.set-cache", feature: "card.cache", does: "write", silent: true, agent: "never",
  name: { zh: "保存链接卡片缓存", en: "Save link card cache entry" },
  what: { zh: "把可缓存的链接卡片或失败退避记录写入本机缓存。", en: "Write a cacheable link card or failure backoff entry to device cache." },
  input: shape({
    put: maybe(shape(cacheFields)), fail: maybe(shape(failureFields)),
    heights: maybe(list(shape({ refId: text(300), width: whole(10, 9_999), height: whole(1, 30_000) }), 200, { zh: "已保存的链接卡片在某个宽度下有多高", en: "How high cards that are kept are in one width" })),
  }), output: shape({}),
  writes: [writes(cardCache, { create: true, fields: ["refId", "url", "kind", "data", "fetched", "used", "publicOnly", "partial", "heights"] }), writes(cardFailures, { create: true, fields: ["refId", "state", "at", "count", "reason"] })],
});
export const statusCard = operation({
  id: "card.status", feature: "card.cache", does: "read", agent: "may",
  name: { zh: "链接卡片缓存状态", en: "Link card cache status" },
  what: { zh: "读取这台设备当前缓存的卡片数量、高度记录数与联网状态。", en: "Read cached card count, stored height count and online state on this device." },
  input: shape({}), example: { input: {} },
  output: shape({ cached: whole(0, 10_000), heights: whole(0, 500_000), online: flag(), inFlight: whole(0, 1_000), message: maybe(text(300)) }),
});
const cardNote = text(1_100, { zh: "哪篇笔记：在仓库中的路径或持久编号（file:…）", en: "The note: its path in the vault or its lasting key (file:…)" });
const cardLine = whole(1, 1_000_000, { zh: "第几行，从 1 数起", en: "Which line, from 1" });
const said = shape({ zh: text(500), en: text(500) });
const noNote = { zh: "没有这篇笔记。", en: "There is no such note." };
export const checkCards = operation({
  id: "card.check", feature: "card.refused-reason", does: "reach", agent: "may",
  name: { zh: "检查链接卡片为什么没有出现", en: "Check why link cards don't appear" },
  what: { zh: "逐条说明一篇笔记里的链接为什么显示或没有显示为链接卡片：是否单独成行、网站有没有拒绝、笔记是否已归档。", en: "Says for the links of a note why each appears as a link card or doesn't: alone on its line, refused by the site, or in an archived note." },
  input: shape({ note: maybe(cardNote, { zh: "哪篇笔记；不写就只看设置和网络", en: "The note; without it only the settings and the network are looked at" }) }),
  output: shape({ findings: list(shape({ id: text(80), fine: flag(), says: said, fix: maybe(shape({ operation: text(100), input: json(), name: said })) }), 50) }),
  refuses: { "no-note": noNote },
  example: { input: { note: "Reading/Links.md" } },
  says: ({ note }, language, nameOf) => {
    if (!note) return language === "zh" ? "检查链接卡片设置和网络状态" : "Check link card settings and network";
    const name = note.startsWith("file:") ? nameOf(note) : note;
    return language === "zh" ? `检查“${name}”的链接卡片` : `Check link cards of "${name}"`;
  },
});
export const copyLink = operation({
  id: "card.copy-link", feature: "card.menu", does: "read", agent: "never", uses: [clipboard],
  name: { zh: "复制链接卡片的网址", en: "Copy the address of a link card" }, what: { zh: "把链接卡片指向的网址放进剪贴板。", en: "Puts the address that a link card leads to on the clipboard." },
  input: shape({ url: text(4_000, { zh: "链接地址", en: "Link address" }) }), example: { input: { url: "https://example.com/guide" } },
});
export const loadCard = operation({
  id: "card.load", feature: "card.load-policy", does: "reach", agent: "never", uses: [web],
  name: { zh: "加载点按的链接卡片", en: "Load the link card that was pressed" },
  what: { zh: "因为本人点按而加载一张链接卡片，或卡片里的一张图片。在手机和平板上，每次点按只发出一个请求。", en: "Loads one link card, or one picture of it, because the person pressed it. On a phone or tablet one press makes one request." },
  input: shape({
    url: text(4_000, { zh: "链接地址", en: "Link address" }), titled: maybe(flag({ zh: "是否带 card 标记", en: "Has card title" })), path: maybe(cardNote),
    picture: maybe(whole(0, 20, { zh: "已显示的卡片中的第几张图片，从 0 数起；不写就加载卡片本身", en: "Which picture of the card that is shown, from 0; without it the card itself" })),
  }),
  output: cardOutput, example: { input: { url: "https://example.com/guide", titled: true } },
  refuses: { "no-picture": { zh: "这张链接卡片里没有这张图片。", en: "This link card has no such picture." } },
  says: ({ url }, language) => (language === "zh" ? `加载链接卡片：${url}` : `Load link card: ${url}`),
});
export const openMenu = operation({
  id: "card.open-menu", feature: "card.menu", does: "read", agent: "never",
  name: { zh: "打开这一行链接卡片的菜单", en: "Open the menu of this link card" },
  what: { zh: "在屏幕上打开光标所在行的链接卡片菜单，不修改任何内容。", en: "Opens the menu of the link card in the line of the cursor and changes nothing." },
  input: shape({ path: cardNote, line: cardLine }), example: { input: { path: "Reading/Links.md", line: 3 } },
  refuses: { "no-card": { zh: "这一行没有显示链接卡片。", en: "This line shows no link card." } },
});
export const refreshCards = operation({
  id: "card.refresh", feature: "card.refresh", does: "reach", agent: "may", uses: [web],
  name: { zh: "更新这篇笔记的链接卡片", en: "Renew the link cards of this note" },
  what: { zh: "重新加载一篇笔记里的链接卡片，新内容到达之前保留原来的。在手机和平板上只作标记，由本人逐张点按更新。", en: "Loads the link cards of a note again and keeps what is shown until the new facts are here. On a phone or tablet it only marks them, and the person taps each one to renew it." },
  input: shape({ path: cardNote }),
  output: shape({
    cards: whole(0, 5_000, { zh: "这篇笔记里的链接卡片数", en: "Link cards in the note" }), renewed: whole(0, 5_000, { zh: "已更新", en: "Renewed" }),
    kept: whole(0, 5_000, { zh: "未能更新，保留原来的内容", en: "Not renewed; what was shown is kept" }), waiting: whole(0, 5_000, { zh: "等本人点按", en: "Waiting for the person's tap" }),
  }),
  refuses: { "no-note": noNote }, example: { input: { path: "Reading/Links.md" } },
  replaces: ["personal/orbit-tweet-card/operation/cards.refresh", "team/orbit-tweet-card/operation/cards.refresh"],
  says: ({ path }, language, nameOf) => { const name = path.startsWith("file:") ? nameOf(path) : path; return language === "zh" ? `更新“${name}”的链接卡片` : `Renew the link cards of "${name}"`; },
});
export const setOnline = operation({
  id: "card.set-online", feature: "card.offline", does: "reach", agent: "asks",
  name: { zh: "允许或停止联网加载链接卡片", en: "Go online for link cards, or stop" },
  what: { zh: "改变这台设备上“联网加载链接卡片”的设置。停止后，只有本人点按才会加载，已保存的照常显示。", en: "Changes on this device whether link cards are fetched online. Once stopped, only the person's own press loads one, and those that are kept are shown as before." },
  input: shape({ online: maybe(flag({ zh: "是否联网；不写就换成另一种", en: "Whether to go online; without it the other of the two" })) }),
  output: shape({ online: flag({ zh: "现在是否联网", en: "Whether it goes online now" }) }), example: { input: { online: false } },
  says: ({ online }, language) => language === "zh"
    ? online === undefined ? "切换联网加载链接卡片" : online ? "允许联网加载链接卡片" : "停止联网加载链接卡片"
    : online === undefined ? "Switch going online for link cards" : online ? "Go online for link cards" : "Stop going online for link cards",
});
export const updateCard = operation({
  id: "card.update", feature: "card.agent", does: "reach", agent: "may",
  name: { zh: "调整笔记里的链接卡片", en: "Change a link card in a note" },
  what: { zh: "把笔记里单独成行的链接显示为链接卡片或普通链接，或设定它的宽度。只改这一行，撤销一次即可恢复。", en: "Shows a link that stands alone on its line as a link card or as a plain link, or sets the card's width. It changes that line only, as one step of undo." },
  input: shape({
    path: cardNote, line: cardLine,
    url: maybe(text(4_000, { zh: "这一行应有的链接地址；如果已变成别的链接，就不修改", en: "The address that is expected there; with another one nothing is changed" })),
    as: maybe(one({
      card: { zh: "链接卡片", en: "A link card" }, link: { zh: "普通链接", en: "A plain link" }, other: { zh: "与现在不同的那一种", en: "The one that it isn't now" },
    }, { zh: "显示为什么", en: "What it is shown as" })),
    width: maybe(orNull(whole(100, 4_000)), { zh: "宽度（像素）；null 恢复默认宽度", en: "Width in pixels; null goes back to the default" }),
  }),
  output: shape({
    changed: flag({ zh: "笔记是否有改动", en: "Whether the note was changed" }), line: whole(1, 1_000_000, { zh: "链接现在在第几行", en: "The line in which the link stands now" }),
    card: flag({ zh: "现在是否显示为链接卡片", en: "Whether it is a link card now" }), width: orNull(whole(10, 9_999, { zh: "写在笔记里的宽度", en: "Width written in the note" })),
  }),
  refuses: {
    "no-note": noNote,
    "no-link": { zh: "这一行不是单独成行的链接。", en: "This line is not a link that stands alone." },
    "no-card": { zh: "这一行显示为普通链接，没有宽度。", en: "This line is shown as a plain link, which has no width." },
    moved: { zh: "笔记已有改动，找不到唯一对应的链接，所以没有修改。", en: "The note has changed and no single link fits, so nothing was changed." },
    titled: { zh: "这个链接已有自己的标题，所以没有修改。", en: "This link already has a title of its own, so nothing was changed." },
  },
  example: { input: { path: "Reading/Links.md", line: 3, as: "card" } },
  replaces: [
    "personal/orbit-tweet-card/operation/cards.resize", "personal/orbit-tweet-card/operation/cards.switch",
    "team/orbit-tweet-card/operation/cards.resize", "team/orbit-tweet-card/operation/cards.switch",
  ],
  says: ({ as, width }, language) => language === "zh"
    ? as === "card" ? "把链接显示为链接卡片" : as === "link" ? "把链接卡片显示为普通链接" : as ? "切换链接卡片与普通链接" : width === null ? "恢复链接卡片的默认宽度" : "调整链接卡片的宽度"
    : as === "card" ? "Show a link as a link card" : as === "link" ? "Show a link card as a plain link" : as ? "Switch between link card and plain link" : width === null ? "Give a link card its default width" : "Change the width of a link card",
});
const toggled = { input: { as: "other" }, needs: "link", icon: "panel-top", name: { zh: "把链接变成链接卡片或变回链接", en: "Turn a link into a card or back" } } as const;
export const keptPart = settingsPart({ id: "card.kept", feature: "card.cache", name: { zh: "这台设备保存的链接卡片", en: "Link cards kept on this device" }, icon: "hard-drive", at: "writing/card-load", order: 50, replaces: ["team/orbit-tweet-card/view/settings:orbit-tweet-card"] });
export const lookDialog = dialog({ id: "card.look", feature: "card.look", name: { zh: "链接卡片的样子", en: "How link cards look" }, icon: "panel-top", size: "medium" });
export const menuCommand = command(openMenu, { needs: "link", icon: "ellipsis", replaces: ["team/orbit-tweet-card/command/line-card-menu"] });
export const refreshCommand = command(refreshCards, { needs: "note", icon: "refresh-cw", replaces: ["personal/orbit-tweet-card/command/refresh-cards", "team/orbit-tweet-card/command/refresh-cards"] });
export const onlineCommand = command(setOnline, { icon: "wifi", replaces: ["personal/orbit-tweet-card/command/toggle-offline"] });
export const toggleCommand = command(updateCard, { ...toggled, id: "card.toggle", replaces: ["personal/orbit-tweet-card/command/switch-card-link", "team/orbit-tweet-card/command/toggle-line-card"] });
export const toggleInMenu = way("menu", updateCard, { ...toggled, at: "editor", group: "change" });
export const cardModule = contract({
  id: "card", name: { zh: "链接卡片", en: "Link cards" },
  what: { zh: "把 X、GitHub 与网页链接解析并缓存为结构化卡片。", en: "Recognizes, fetches and caches X, GitHub and web page links as structured cards." },
  needs: [docmodelModule], uses: [surroundings],
  collections: [cardCache, cardFailures], operations: { checkCards, copyLink, deleteCache, fetchCard, getCard, listCards, loadCard, openMenu, refreshCards, setCache, setOnline, statusCard, takeOver, updateCard },
  gives: [keptPart, lookDialog, give(managedNotes, { id: "card.notes", feature: "card.agent", data: {} }), menuCommand, refreshCommand, onlineCommand, give(startsWithOrbit, { id: "card.start", feature: "card.show", data: null }), give(deviceTakers, { id: "card.take-over", feature: "card.cache", data: { name: takeOver.name, take: takeOver } }), toggleCommand, toggleInMenu],
  settings: [
    align, cacheLimit, colorScheme, dateFormat, density, fetchOnline, mediaHeight, namedLinks, pasteAsCard, refreshHours, showIn, showInArchive, cardWidth,
    xCommunityNotes, xCounts, xCoverSensitive, xMedia, xPlayHere, xPreviews, xQuotes, xReplyTo,
  ],
  points: [cardDiagnostics, githubSources, pathExclusions],
  skill: {
    zh: "用 card.check 排查链接卡片未显示的原因，用 card.list 列出链接，用 card.update 切换链接与卡片或调整宽度。用 card.get、card.fetch 或 card.refresh 读取或刷新卡片，用 card.status 和 card.delete-cache 查看或清除本机缓存。用 card.set-online 切换联网状态前须征得本人同意。",
    en: "Use card.check to explain missing cards, card.list to find links, and card.update to switch between a link and a card or set its width. Use card.get, card.fetch or card.refresh to load or refresh cards, and card.status and card.delete-cache to inspect or clear the device cache. Get consent before toggling online loading with card.set-online.",
  },
});
