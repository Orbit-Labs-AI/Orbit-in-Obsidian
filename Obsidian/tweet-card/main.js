'use strict';

/*
 * Tweet Card (Orbit Labs) — renders X (Twitter) post links as tweet cards.
 *
 * A bare post link on its own line (also inside a list item or quote) becomes a
 * card in Live Preview and Reading view; links inside sentences and links with
 * custom text stay ordinary links unless the settings say otherwise. Post data
 * comes from X's public syndication endpoint, the one X's own embeds use, with
 * X's oEmbed as a text-only fallback. Results are cached on this device only
 * (data.json, next to this file).
 *
 * Plain CommonJS with no build step: this file is the source. Obsidian supplies
 * `obsidian` and `@codemirror/*`; there are no other dependencies. It is part of
 * the Orbit collaboration suite (Orbit Collab) and follows Orbit Identity's
 * language and Orbit Sync's team settings while they run; it works on its own too.
 */

const {
  MarkdownView, Plugin, PluginSettingTab, Setting, debounce, moment, requestUrl, setTooltip, editorLivePreviewField, editorInfoField,
} = require('obsidian');
const { Decoration, ViewPlugin, WidgetType } = require('@codemirror/view');
const { RangeSetBuilder, StateEffect } = require('@codemirror/state');
const { syntaxTree } = require('@codemirror/language');

const SCHEMA = 2;                  // bump when the cached post shape changes
const RETRY_AFTER = 60e3;          // failed loads are retried after a minute
const GONE_AFTER = 3600e3;         // deleted or private posts are re-checked hourly
const MAX_PARALLEL = 4;
const TIMEOUT = 15e3;
// Plugins of the Orbit collaboration suite that this one follows when they run.
const IDENTITY_PLUGIN = 'orbit-identity';
const SYNC_PLUGIN = 'orbit-sync';
// Performance (Orbit Collab 0.1.0).
const NEAR_VIEW = '600px 0px';     // Reading view: an uncached post is fetched when its card comes this close to view
const SLOW_FETCH = 3000;           // ms; slower post requests are reported to the suite's diagnostics
const SAVE_IDLE = 5000;            // ms; the cache is written when the app is idle, at the latest this long after

// The suite's diagnostics sink (Orbit Collab 0.1.0), when a suite plugin created it: errors and slow requests, never
// note text or post contents. Without the sink nothing is recorded.
function diagnose(plugin, level, event, ms, data) {
  const sink = plugin?.app?.orbitDiagnostics;
  if (!sink || sink.version !== 1 || typeof sink.push !== 'function') return;
  try {
    if (!plugin.diagnosticsAttached) { sink.attach?.(plugin.manifest?.id || 'orbit-tweet-card'); plugin.diagnosticsAttached = sink; }
    sink.push({ plugin: plugin.manifest?.id || 'orbit-tweet-card', build: plugin.manifest?.version, level, event, ms, data });
  } catch (_) { /* diagnostics never break cards */ }
}

/* ---------- Settings ---------- */

const DEFAULTS = Object.freeze({
  livePreview: true,
  readingView: true,
  namedLinks: false,
  skipArchive: true,
  width: 550,
  mediaHeight: 440,
  align: 'left',
  scheme: 'auto',
  density: 'comfortable',
  language: 'zh',
  dateStyle: 'datetime',
  showMedia: true,
  playInline: true,
  blurSensitive: true,
  showQuotes: true,
  showPreviews: true,
  showNotes: true,
  showReplyTo: true,
  showMetrics: true,
  refreshHours: 12,
  cacheSize: 300,
});

const LIMITS = { width: [320, 800], mediaHeight: [160, 900], refreshHours: [1, 168], cacheSize: [0, 1000] };
const CHOICES = {
  align: ['left', 'center'],
  scheme: ['auto', 'light', 'dark'],
  density: ['comfortable', 'compact'],
  language: ['auto', 'en', 'zh'],
  dateStyle: ['datetime', 'date'],
};

// Keeps known keys only, with values of the right type and in range.
function sanitizeSettings(saved) {
  const settings = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS)) {
    const value = saved?.[key];
    if (typeof DEFAULTS[key] === 'boolean' && typeof value === 'boolean') settings[key] = value;
    else if (LIMITS[key] && Number.isFinite(value)) settings[key] = Math.round(Math.min(Math.max(value, LIMITS[key][0]), LIMITS[key][1]));
    else if (CHOICES[key] && CHOICES[key].includes(value)) settings[key] = value;
  }
  return settings;
}

/* ---------- Strings ---------- */

const STRINGS = {
  en: {
    viewOnX: 'View on X', openOnX: 'Open on X', replyingTo: 'Replying to', showMore: 'Show more',
    verified: 'Verified account', play: 'Play video', replies: 'Replies', likes: 'Likes',
    unavailable: 'This post is unavailable. It may have been deleted or made private.',
    failed: 'Couldn’t load this post right now.', retry: 'Retry',
    sensitive: 'Sensitive content — click to view', votes: (n) => `${n} votes`, final: 'Final results',
    article: 'Article', communityNote: 'Readers added context', edited: 'Edited',
    newerVersion: 'There’s a newer version of this post.', quoteUnavailable: 'This quoted post is unavailable.',
    refresh: 'Refresh tweet cards in this note',
    sample: 'Sample post', sampleText: 'This is how cards look with these settings. Paste an X post link on its own line to get one.',
    display: 'Display', content: 'Content', data: 'Data',
    livePreview: 'Cards in Live Preview', livePreviewDesc: 'Show cards while editing.',
    readingView: 'Cards in Reading view', readingViewDesc: 'Also covers embeds, callouts and hover previews.',
    namedLinks: 'Cards for named links', namedLinksDesc: 'Also turn [text](post link) into a card when it is alone on a line.',
    skipArchive: 'Skip archived notes', skipArchiveDesc: 'No cards and no network requests in a folder named Archive or in Obsidian’s excluded files (Files and links).',
    width: 'Card width', widthDesc: (n) => `Largest width in pixels; narrow panes shrink cards further. Default ${n}.`,
    mediaHeight: 'Media height limit', mediaHeightDesc: (n) => `Taller images and videos are scaled down whole, never cropped. Default ${n}.`,
    align: 'Alignment', alignLeft: 'Left', alignCenter: 'Center',
    scheme: 'Colours', schemeAuto: 'Follow the theme', schemeLight: 'Always light', schemeDark: 'Always dark',
    density: 'Density', comfortable: 'Comfortable', compact: 'Compact',
    language: 'Language', languageDesc: 'Words on cards and in these settings.', languageAuto: 'Follow Obsidian',
    languageSuite: (name) => `Follows Orbit Identity: ${name}. Change it in Orbit Identity’s settings.`,
    team: 'Team', teamTip: 'The team shares this setting: every member gets the same value.',
    teamIntro: (maintainers) => `Team settings · managed by ${maintainers}. Settings marked Team are the same for every member and can only be changed by them; Orbit Sync applies them on this device.`,
    teamMaintainer: 'Team settings: the settings marked Team are the same for every member, and as a maintainer your changes reach everyone through Orbit Sync.',
    dateStyle: 'Date', dateTime: 'Date and time', dateOnly: 'Date only',
    showMedia: 'Photos and videos', playInline: 'Play videos in the card', playInlineDesc: 'When off, clicking a video opens it on X.',
    blurSensitive: 'Blur sensitive media', showQuotes: 'Quoted posts',
    showPreviews: 'Link previews, polls and articles', showNotes: 'Community Notes',
    showReplyTo: 'Reply context', showReplyToDesc: 'The “Replying to @…” line.', showMetrics: 'Reply and like counts',
    refreshHours: 'Refresh counts after', refreshHoursDesc: (n) => `Hours before a cached post is downloaded again in the background. Default ${n}.`,
    cacheSize: 'Posts kept on this device', cacheSizeDesc: (n) => `Saved in the plugin’s data.json so text shows offline; 0 keeps nothing between sessions. Default ${n}.`,
    cached: (n) => `Cached posts: ${n}`, cachedDesc: 'Remove every cached post from this device.', clear: 'Clear',
    reset: 'Reset settings', resetDesc: 'Restore every option on this page to its default.', resetButton: 'Reset',
  },
  zh: {
    viewOnX: '在 X 上查看', openOnX: '在 X 上打开', replyingTo: '回复', showMore: '显示更多',
    verified: '认证账号', play: '播放视频', replies: '回复', likes: '喜欢',
    unavailable: '此帖子不可用，可能已删除或设为不公开。', failed: '暂时无法加载此帖子。', retry: '重试',
    sensitive: '可能包含敏感内容，点击查看', votes: (n) => `${n} 票`, final: '最终结果',
    article: '文章', communityNote: '读者补充了背景信息', edited: '已编辑',
    newerVersion: '此帖子有更新的版本。', quoteUnavailable: '被引用的帖子不可用。',
    refresh: '刷新当前笔记的推文卡片',
    sample: '示例帖子', sampleText: '这是卡片在当前设置下的样子。把 X 帖子链接单独粘贴成一行即可生成卡片。',
    display: '显示', content: '内容', data: '数据',
    livePreview: '在实时预览中显示卡片', livePreviewDesc: '编辑时也显示卡片。',
    readingView: '在阅读视图中显示卡片', readingViewDesc: '也包括嵌入、标注块和悬停预览。',
    namedLinks: '为带文字的链接生成卡片', namedLinksDesc: '单独成行的 [文字](帖子链接) 也显示为卡片。',
    skipArchive: '跳过归档笔记', skipArchiveDesc: '名为 Archive 的文件夹和 Obsidian 排除文件（文件与链接）中的笔记不显示卡片，也不发送网络请求。',
    width: '卡片宽度', widthDesc: (n) => `最大宽度（像素），窄窗口中会继续缩小。默认 ${n}。`,
    mediaHeight: '图片与视频的最大高度', mediaHeightDesc: (n) => `超出时整体等比缩小，绝不裁切。默认 ${n}。`,
    align: '对齐', alignLeft: '左对齐', alignCenter: '居中',
    scheme: '配色', schemeAuto: '跟随主题', schemeLight: '始终浅色', schemeDark: '始终深色',
    density: '密度', comfortable: '舒适', compact: '紧凑',
    language: '语言', languageDesc: '卡片和本设置页使用的语言。', languageAuto: '跟随 Obsidian',
    languageSuite: (name) => `跟随 Orbit Identity：${name}。请在 Orbit Identity 的设置中修改。`,
    team: '团队', teamTip: '这是团队共享的设置：每位成员的值都相同。',
    teamIntro: (maintainers) => `团队设置 · 由 ${maintainers} 统一管理。标有“团队”的设置对每位成员都相同，只能由维护者修改，Orbit Sync 会把它们应用到本设备。`,
    teamMaintainer: '团队设置：标有“团队”的设置对每位成员都相同。你是维护者，你的修改会通过 Orbit Sync 同步给所有人。',
    dateStyle: '日期', dateTime: '日期和时间', dateOnly: '仅日期',
    showMedia: '图片和视频', playInline: '在卡片内播放视频', playInlineDesc: '关闭后，点击视频会在 X 上打开。',
    blurSensitive: '模糊敏感内容', showQuotes: '引用的帖子',
    showPreviews: '链接预览、投票和文章', showNotes: '社区笔记',
    showReplyTo: '回复对象', showReplyToDesc: '“回复 @…”这一行。', showMetrics: '回复数和喜欢数',
    refreshHours: '数字刷新间隔', refreshHoursDesc: (n) => `缓存的帖子超过这么多小时后会在后台重新下载。默认 ${n}。`,
    cacheSize: '本机保留的帖子数', cacheSizeDesc: (n) => `保存在插件的 data.json 中，离线时也能显示文字；设为 0 则不跨会话保留。默认 ${n}。`,
    cached: (n) => `已缓存帖子：${n}`, cachedDesc: '从本设备删除所有缓存的帖子。', clear: '清除',
    reset: '恢复默认设置', resetDesc: '把本页所有选项恢复为默认值。', resetButton: '恢复',
  },
};

let LOCALE = 'en';
let T = STRINGS.en;

function setLanguage(choice) {
  const appLocale = moment?.locale() || 'en';
  const locale = choice === 'en' ? 'en' : choice === 'zh' ? 'zh-cn' : appLocale;
  try {
    new Intl.NumberFormat(locale);
    LOCALE = locale;
  } catch (_) {
    LOCALE = 'en';
  }
  T = /^zh/i.test(LOCALE) ? STRINGS.zh : STRINGS.en;
}

setLanguage('auto');

/* ---------- Links ---------- */

// Post URLs on x.com, twitter.com and the common embed-fix mirrors; IDs are ASCII digits.
const POST_URL = /^https?:\/\/(?:(?:www|mobile|m)\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/(?:#!\/)?(?:i\/web|i|\w{1,20})\/status(?:es)?\/(\d{1,20})(?:[/?#]\S*)?$/i;

// Optional indent, quote markers and one list marker or task box before the link.
const LINE_PREFIX = String.raw`(\s*(?:>\s*)*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[.\]\s+)?)?)`;
// A line holding nothing but a link, bare or in angle brackets.
const LINK_LINE = new RegExp(String.raw`^${LINE_PREFIX}(<?)(https?:\/\/[^\s<>]+)(>?)\s*$`);
// A line holding nothing but a Markdown link: [text](url).
const NAMED_LINE = new RegExp(String.raw`^${LINE_PREFIX}(\[[^\]\n]*\]\(<?(https?:\/\/[^\s<>()]+)>?\))\s*$`);

function postIdOf(url) {
  const match = POST_URL.exec(String(url).trim());
  return match ? match[1] : null;
}

function matchLinkLine(text, named) {
  if (!text.includes('/status')) return null;
  const bare = LINK_LINE.exec(text);
  if (bare && (bare[2] === '<') === (bare[4] === '>')) {
    const id = postIdOf(bare[3]);
    if (!id) return null;
    const start = bare[1].length;
    return { id, url: bare[3], start, end: start + bare[2].length + bare[3].length + bare[4].length };
  }
  const link = named && NAMED_LINE.exec(text);
  const id = link && postIdOf(link[3]);
  if (!id) return null;
  return { id, url: link[3], start: link[1].length, end: link[1].length + link[2].length };
}

function safeUrl(value, hosts) {
  try {
    const url = new URL(value);
    if (hosts ? url.protocol !== 'https:' || !hosts.includes(url.hostname) : !/^https?:$/.test(url.protocol)) return null;
    return url.href;
  } catch (_) {
    return null;
  }
}

const statusUrl = (id, handle) => `https://x.com/${handle || 'i'}/status/${id}`;
const profileUrl = (handle) => `https://x.com/${handle}`;

const IMAGE_HOSTS = ['pbs.twimg.com', 'abs.twimg.com'];
const VIDEO_HOSTS = ['video.twimg.com'];
const X_HOSTS = ['x.com', 'twitter.com'];

/* ---------- Fetching ---------- */

async function request(url) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT); });
  try {
    return await Promise.race([requestUrl({ url, throw: false }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function jsonOf(response) {
  try { return response.json; } catch (_) { return null; }
}

// The same token derivation as X's embed script; the endpoint answers `{}` without one.
function syndicationToken(id) {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
}

async function fetchPost(id) {
  const response = await request(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${syndicationToken(id)}`);
  if (response.status === 404) return { state: 'gone' };
  const raw = unwrap(response.status === 200 ? jsonOf(response) : null);
  if (raw?.__typename === 'TweetTombstone' || raw?.tombstone) return { state: 'gone' };
  if (raw?.id_str && raw.user) return { state: 'ok', post: prunePost(raw) };
  // Rate limits and format changes fall back to the official oEmbed text.
  const fallback = await fetchOEmbed(id).catch(() => null);
  if (fallback) return fallback;
  throw new Error(`syndication HTTP ${response.status}`);
}

async function fetchOEmbed(id) {
  const target = encodeURIComponent(statusUrl(id));
  const response = await request(`https://publish.x.com/oembed?omit_script=1&dnt=true&url=${target}`);
  if (response.status === 404) return { state: 'gone' };
  const data = response.status === 200 ? jsonOf(response) : null;
  if (!data || typeof data.html !== 'string') return null;
  // An inert parse: only text is read back, nothing from the HTML is inserted.
  const doc = new DOMParser().parseFromString(data.html, 'text/html');
  const paragraph = doc.querySelector('blockquote p');
  if (!paragraph) return null;
  paragraph.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  // Media links cannot be shown without the syndication data.
  paragraph.querySelectorAll('a').forEach((a) => { if (/^pic\.(twitter|x)\.com\//.test(a.textContent)) a.remove(); });
  const links = doc.querySelectorAll('blockquote > a');
  const date = links.length ? new Date(links[links.length - 1].textContent) : null;
  const handle = /\/([^/?#]+)\/?$/.exec(String(data.author_url || ''))?.[1] || '';
  const post = emptyPost(id, safeUrl(data.url, X_HOSTS) || statusUrl(id));
  post.lang = paragraph.getAttribute('lang') || '';
  // oEmbed only gives a calendar date, kept as YYYY-MM-DD so no time is invented.
  post.created = date && !isNaN(date)
    ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    : '';
  post.user = { name: String(data.author_name || handle), handle, avatar: '', square: false, badge: '' };
  post.segments = [{ text: paragraph.textContent.trim() }];
  return { state: 'ok', post };
}

/* ---------- Normalising ---------- */

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decodeText = (text) => text.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity]);
const count = (value) => (typeof value === 'number' && value >= 0 ? value : null);

// X wraps posts with limited visibility in an envelope; the post is inside.
function unwrap(raw) {
  return raw?.__typename === 'TweetWithVisibilityResults' && raw.tweet ? raw.tweet : raw;
}

function emptyPost(id, url) {
  return {
    v: SCHEMA, id, url, lang: '', created: '',
    user: { name: '', handle: '', avatar: '', square: false, badge: '' },
    replyTo: [], segments: [], note: false, sensitive: false, media: [],
    card: null, article: null, quote: null, communityNote: null,
    edited: false, latest: null, replies: null, likes: null,
  };
}

function badgeOf(user) {
  if (user.verified_type === 'Business') return 'gold';
  if (user.verified_type === 'Government') return 'gray';
  return user.is_blue_verified || user.verified ? 'blue' : '';
}

// Plain and linked segments of the text between `start` and `end`. A mark is a
// link range ({ from, to, href }); one that overlaps an earlier mark, or has no
// href, stays plain. `plain(from, to)` reads text and `linked(mark)` builds a link.
function splitAtMarks(marks, start, end, plain, linked) {
  const segments = [];
  let cursor = start;
  for (const mark of marks.sort((a, b) => a.from - b.from)) {
    if (mark.from < cursor || !mark.href) continue;
    if (mark.from > cursor) segments.push({ text: plain(cursor, mark.from) });
    segments.push(linked(mark));
    cursor = mark.to;
  }
  if (end > cursor) segments.push({ text: plain(cursor, end) });
  return segments;
}

// Splits the display text into plain and linked segments. Entity indices count
// code points of the HTML-escaped text, so slicing happens before decoding, and
// an entity whose slice does not match is left as plain text.
function textSegments(raw, hidden) {
  const chars = Array.from(String(raw.text || ''));
  const entities = raw.entities || {};
  const range = Array.isArray(raw.display_text_range) ? raw.display_text_range : [0, chars.length];
  const start = Math.min(Math.max(range[0] | 0, 0), chars.length);
  let end = Math.min(Math.max(Number.isFinite(range[1]) ? range[1] : chars.length, start), chars.length);
  for (const media of entities.media || []) {
    if (media.indices?.[0] >= start) end = Math.min(end, media.indices[0]);
  }

  const marks = [];
  const collect = (list, accept) => {
    for (const entity of list || []) {
      const [from, to] = entity.indices || [];
      if (!(from >= start && to <= end && from < to)) continue;
      const mark = accept(entity, chars.slice(from, to).join(''));
      if (mark) marks.push(Object.assign(mark, { from, to }));
    }
  };
  collect(entities.urls, (e, slice) => slice === e.url && {
    text: e.display_url || e.expanded_url || e.url,
    href: safeUrl(e.expanded_url) || safeUrl(e.url),
    hidden: hidden(e),
  });
  collect(entities.user_mentions, (e, slice) => slice.slice(1).toLowerCase() === String(e.screen_name).toLowerCase() && {
    text: slice, href: profileUrl(e.screen_name),
  });
  collect(entities.hashtags, (e, slice) => slice.slice(1) === e.text && {
    text: slice, href: `https://x.com/hashtag/${encodeURIComponent(e.text)}`,
  });
  collect(entities.symbols, (e, slice) => slice.slice(1) === e.text && {
    text: slice, href: `https://x.com/search?q=%24${encodeURIComponent(e.text)}`,
  });
  const segments = splitAtMarks(marks, start, end, (from, to) => decodeText(chars.slice(from, to).join('')),
    (mark) => ({ text: mark.text, href: mark.href, hidden: mark.hidden }));

  // A trailing link that X shows as a preview, an article or a quoted post is
  // kept, tagged with that block, so it can stay in the text when the block is
  // turned off in the settings (see visibleSegments).
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const segment = segments[i];
    if (segment.href ? !segment.hidden : segment.text.trim()) break;
    if (segment.href) segment.shownAs = segment.hidden;
  }
  segments.forEach((segment) => delete segment.hidden);
  if (segments.length && !segments[0].href) segments[0].text = segments[0].text.replace(/^\s+/, '');
  return visibleSegments(segments.filter((segment) => segment.text), {});
}

// Drops the links whose block (`card`, `article` or `quote`) the card shows, then
// trailing whitespace.
function visibleSegments(segments, shown) {
  const visible = segments.filter((segment) => !segment.shownAs || !shown[segment.shownAs]).map((segment) => ({ ...segment }));
  // Index arithmetic, not `at(-1)`: iOS 15.0 to 15.3, which Obsidian supports, lack it.
  const last = () => visible[visible.length - 1];
  while (visible.length && !last().href && !last().text.trim()) visible.pop();
  const tail = last();
  if (tail && !tail.href) tail.text = tail.text.replace(/\s+$/, '');
  return visible;
}

function pruneMedia(item) {
  const info = item.original_info || {};
  const kind = item.type === 'photo' ? 'photo' : item.type === 'animated_gif' ? 'gif' : 'video';
  const media = {
    kind,
    src: safeUrl(item.media_url_https, IMAGE_HOSTS),
    href: safeUrl(item.expanded_url, X_HOSTS),
    alt: String(item.ext_alt_text || ''),
    w: info.width || 0,
    h: info.height || 0,
  };
  if (!media.src) return null;
  if (kind !== 'photo') {
    const video = item.video_info || {};
    const mp4 = (video.variants || [])
      .filter((v) => v.content_type === 'video/mp4' && safeUrl(v.url, VIDEO_HOSTS))
      .sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0));
    const pick = mp4.filter((v) => (v.bitrate || 0) <= 2500000).pop() || mp4[0];
    media.video = pick ? pick.url : '';
    media.duration = video.duration_millis || 0;
    if ((!media.w || !media.h) && Array.isArray(video.aspect_ratio)) [media.w, media.h] = video.aspect_ratio;
  }
  return media;
}

function pruneCard(card, urls) {
  const values = card.binding_values || {};
  const text = (key) => values[key]?.string_value || '';
  const imageOf = (key) => values[key]?.image_value || null;
  const name = String(card.name || '');
  const poll = /^poll(\d)choice/.exec(name);
  if (poll) {
    const choices = [];
    for (let i = 1; i <= Number(poll[1]); i += 1) {
      const image = imageOf(`choice${i}_image`);
      choices.push({
        label: text(`choice${i}_label`),
        votes: Number(text(`choice${i}_count`)) || 0,
        image: (image && safeUrl(image.url, IMAGE_HOSTS)) || '',
      });
    }
    const final = values.counts_are_final?.boolean_value === true;
    return { kind: 'poll', choices, final };
  }
  if (!/(^|:)(summary|summary_large_image|player)$/.test(name)) return null;
  const large = /summary_large_image|player/.test(name);
  // X's own crops: wide images for large cards, square thumbnails for small ones.
  const keys = large
    ? ['photo_image_full_size_large', 'summary_photo_image_large', 'player_image_large', 'thumbnail_image_large', 'thumbnail_image']
    : ['thumbnail_image_large', 'thumbnail_image', 'summary_photo_image_large', 'photo_image_full_size_large'];
  const image = keys.map(imageOf).find((value) => value && value.url) || {};
  const target = urls.find((u) => u.url === card.url);
  const href = safeUrl(target?.expanded_url) || safeUrl(card.url);
  if (!href) return null;
  return {
    kind: large ? 'large' : 'small',
    player: /(^|:)player$/.test(name),
    href,
    image: safeUrl(image.url, IMAGE_HOSTS) || '',
    w: image.width || 0,
    h: image.height || 0,
    domain: text('vanity_url') || text('domain'),
    title: text('title'),
    description: text('description'),
  };
}

function pruneArticle(article) {
  if (!article || !article.title) return null;
  const info = article.cover_media?.media_info || {};
  return {
    id: /^\d+$/.test(String(article.rest_id)) ? String(article.rest_id) : '',
    title: String(article.title).trim(),
    text: String(article.preview_text || '').trim(),
    image: safeUrl(info.original_img_url, IMAGE_HOSTS) || '',
    w: info.original_img_width || 0,
    h: info.original_img_height || 0,
  };
}

// Community Notes mark links by range. A range is read in UTF-16 units first,
// then in code points, and accepted only where it looks like a link: it starts
// with a letter or digit, has a dot or slash and no spaces, and is bounded by the
// text's edges, spaces or punctuation. A range that fits neither stays plain text.
function pruneCommunityNote(pivot) {
  const subtitle = pivot?.subtitle;
  if (!subtitle?.text) return null;
  const text = String(subtitle.text);
  const points = Array.from(text);
  const edge = (char) => !char || /[\s\p{P}\p{S}]/u.test(char);
  const looksLikeLink = (before, slice, after) => /^[\p{L}\p{N}]\S*$/u.test(slice) && /[./]/.test(slice) && edge(before) && edge(after);
  const marks = [];
  for (const entity of subtitle.entities || []) {
    const href = safeUrl(entity.ref?.url?.url);
    const { fromIndex: from, toIndex: to } = entity;
    if (!href || !(from >= 0 && to > from)) continue;
    const before = Array.from(text.slice(0, from)).pop();
    const after = Array.from(text.slice(to, to + 2))[0];
    if (to <= text.length && looksLikeLink(before, text.slice(from, to), after)) marks.push({ from, to, href });
    else if (to <= points.length && looksLikeLink(points[from - 1], points.slice(from, to).join(''), points[to])) {
      marks.push({ from: points.slice(0, from).join('').length, to: points.slice(0, to).join('').length, href });
    }
  }
  const segments = splitAtMarks(marks, 0, text.length, (from, to) => text.slice(from, to),
    (mark) => ({ text: text.slice(mark.from, mark.to), href: mark.href }));
  return {
    title: String(pivot.shorttitle || pivot.title || ''),
    href: safeUrl(pivot.destinationUrl, X_HOSTS),
    segments,
  };
}

function prunePost(raw, quoted) {
  const user = raw.user || {};
  const entities = raw.entities || {};
  const handle = String(user.screen_name || '');
  const post = emptyPost(raw.id_str, statusUrl(raw.id_str, handle));
  const quotedRaw = !quoted && unwrap(raw.quoted_tweet);
  post.quote = quotedRaw ? (quotedRaw.user && quotedRaw.id_str ? prunePost(quotedRaw, true) : { unavailable: true }) : null;
  post.card = !quoted && raw.card ? pruneCard(raw.card, entities.urls || []) : null;
  post.article = pruneArticle(raw.article);
  post.communityNote = pruneCommunityNote(raw.birdwatch_pivot);
  const { card, quote, article } = post;
  const hidden = (e) => {
    const target = String(e.expanded_url || '');
    if (card && card.kind !== 'poll' && e.url === raw.card.url) return 'card';
    if (quote && quote.id && target.includes(`/status/${quote.id}`)) return 'quote';
    if (article && article.id && target.includes(`/i/article/${article.id}`)) return 'article';
    return '';
  };
  const start = Array.isArray(raw.display_text_range) ? raw.display_text_range[0] : 0;
  post.replyTo = (entities.user_mentions || [])
    .filter((m) => m.indices?.[1] <= start)
    .map((m) => m.screen_name);
  if (!post.replyTo.length && raw.in_reply_to_screen_name && start > 0) post.replyTo.push(raw.in_reply_to_screen_name);
  post.lang = raw.lang || '';
  post.created = raw.created_at || '';
  post.user = {
    name: String(user.name || handle),
    handle,
    avatar: safeUrl(user.profile_image_url_https, IMAGE_HOSTS) || '',
    square: user.profile_image_shape === 'Square',
    badge: badgeOf(user),
  };
  post.segments = textSegments(raw, hidden);
  post.note = Boolean(raw.note_tweet);
  post.sensitive = Boolean(raw.possibly_sensitive);
  post.media = (raw.mediaDetails || []).map(pruneMedia).filter(Boolean).slice(0, 4);
  post.edited = Boolean(raw.isEdited);
  const edits = raw.edit_control?.edit_tweet_ids || [];
  const latest = edits[edits.length - 1];
  post.latest = raw.isStaleEdit && /^\d+$/.test(String(latest)) && latest !== raw.id_str ? String(latest) : null;
  post.replies = count(raw.conversation_count);
  post.likes = count(raw.favorite_count);
  return post;
}

/* ---------- Cache and request queue ---------- */

class PostStore {
  constructor(saved, persist) {
    this.posts = new Map(Object.entries(saved || {}).filter(([, entry]) => entry && entry.post && entry.post.v === SCHEMA));
    this.failures = new Map();
    this.loading = new Map();
    this.queue = [];
    this.active = 0;
    this.persist = persist;
    this.limit = DEFAULTS.cacheSize;
    this.staleAfter = DEFAULTS.refreshHours * 3600e3;
  }

  // Synchronous lookup so cached cards render without a loading flash.
  peek(id) {
    const entry = this.posts.get(id);
    if (entry) {
      entry.used = Date.now();
      if (Date.now() - entry.fetched > this.staleAfter) this.load(id);
      return { state: 'ok', post: entry.post };
    }
    const failure = this.failures.get(id);
    if (failure && Date.now() - failure.at < (failure.state === 'gone' ? GONE_AFTER : RETRY_AFTER)) return failure;
    return null;
  }

  load(id) {
    if (this.loading.has(id)) return this.loading.get(id);
    const job = this.schedule(() => this.timed(fetchPost, id))
      .then((result) => {
        if (result.state === 'ok') {
          this.posts.set(id, { post: result.post, fetched: Date.now(), used: Date.now() });
          this.failures.delete(id);
          this.trim();
          this.persist();
          return result;
        }
        const failure = { state: result.state, at: Date.now() };
        this.failures.set(id, failure);
        return failure;
      }, () => {
        const failure = { state: 'error', at: Date.now() };
        this.failures.set(id, failure);
        return failure;
      })
      .finally(() => this.loading.delete(id));
    this.loading.set(id, job);
    return job;
  }

  // Runs one request; `report` (set by the plugin) hears how long it took and how it ended, without the post.
  async timed(fetch, id) {
    const started = Date.now();
    try {
      const result = await fetch(id);
      this.report?.(Date.now() - started, result.state);
      return result;
    } catch (error) {
      this.report?.(Date.now() - started, 'error', error);
      throw error;
    }
  }

  schedule(task) {
    return new Promise((resolve, reject) => {
      this.queue.push({ task, resolve, reject });
      this.pump();
    });
  }

  pump() {
    while (this.active < MAX_PARALLEL && this.queue.length) {
      const { task, resolve, reject } = this.queue.shift();
      this.active += 1;
      task().then(resolve, reject).finally(() => {
        this.active -= 1;
        this.pump();
      });
    }
  }

  recent() {
    return [...this.posts.entries()].sort((a, b) => b[1].used - a[1].used);
  }

  // Memory keeps at least a working set even when nothing is saved to disk.
  trim() {
    const keep = Math.max(this.limit, 50);
    if (this.posts.size > keep) this.recent().slice(keep).forEach(([id]) => this.posts.delete(id));
  }

  forget(ids) {
    for (const id of ids) {
      this.posts.delete(id);
      this.failures.delete(id);
    }
    this.persist();
  }

  clear() {
    this.forget([...this.posts.keys(), ...this.failures.keys()]);
  }

  toJSON() {
    return Object.fromEntries(this.recent().slice(0, this.limit));
  }
}

/* ---------- Media layout ---------- */

// Media are never cropped. Items keep their own aspect ratio and sit in rows of
// equal height; among all ways to split 1–4 items into rows, the one whose row
// heights are closest to a comfortable target wins. A box that would be taller
// than the height limit is scaled down as a whole instead of being cut.
const ROW_TARGET = 0.45;  // preferred row height, as a share of the box width
const HEIGHT_CAP = 0.85;  // nominal height limit (440px over a 518px box)

function ratioOf(media) {
  return media.w > 0 && media.h > 0 ? media.w / media.h : 16 / 9;
}

// Flex grow factors whose sum is below 1 leave part of the box unfilled, so the
// proportions are scaled up before they are used.
function growOf(share) {
  return String(Math.round(share * 10000));
}

// Every way to split n items, in order, into consecutive rows: 3 → [1,1,1], [1,2], [2,1], [3].
function compositions(n) {
  if (n === 0) return [[]];
  const out = [];
  for (let first = 1; first <= n; first += 1) {
    for (const rest of compositions(n - first)) out.push([first, ...rest]);
  }
  return out;
}

function mediaLayout(items) {
  const ratios = items.map(ratioOf);
  let best = null;
  for (const rows of compositions(ratios.length)) {
    let index = 0;
    const heights = rows.map((size) => {
      const sum = ratios.slice(index, index + size).reduce((total, ratio) => total + ratio, 0);
      index += size;
      return 1 / sum;
    });
    const total = heights.reduce((sum, height) => sum + height, 0);
    const fit = Math.min(1, HEIGHT_CAP / total);
    const cost = heights.reduce((sum, height) => sum + Math.log((fit * height) / ROW_TARGET) ** 2, 0)
      + 2 * Math.log(fit) ** 2 + 0.1 * (rows.length - 1);
    if (!best || cost < best.cost) best = { cost, rows, heights, aspect: 1 / total };
  }
  return best;
}

/* ---------- Rendering ---------- */

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  x: 'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.657l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z',
  badge: 'M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.2-2.9-.81-3.91s-2.52-1.27-3.91-.81c-.66-1.31-1.91-2.19-3.34-2.19s-2.67.88-3.33 2.19c-1.4-.46-2.91-.2-3.92.81s-1.26 2.52-.8 3.91c-1.31.67-2.2 1.91-2.2 3.34s.89 2.67 2.2 3.34c-.46 1.39-.21 2.9.8 3.91s2.52 1.26 3.91.81c.67 1.31 1.91 2.19 3.34 2.19s2.68-.88 3.34-2.19c1.39.45 2.9.2 3.91-.81s1.27-2.52.81-3.91c1.31-.67 2.19-1.91 2.19-3.34zm-11.71 4.2L6.8 12.46l1.41-1.42 2.26 2.26 4.8-5.23 1.47 1.36z',
  reply: 'M1.751 10c0-4.42 3.584-8.005 8.005-8.005h4.366c4.49 0 8.129 3.64 8.129 8.13 0 2.96-1.607 5.68-4.196 7.11L10 21.695v-3.69h-.244C5.335 18.005 1.751 14.42 1.751 10zm8.005-6.005a6.005 6.005 0 100 12.01H12v2.29l5.085-2.815a6.13 6.13 0 00-2.963-11.485H9.756z',
  like: 'M20.884 13.19c-1.351 2.48-4.001 5.12-8.38 7.67l-.504.3-.504-.3c-4.379-2.55-7.029-5.19-8.38-7.67-1.36-2.5-1.41-4.86-.514-6.67.887-1.79 2.647-2.91 4.601-3.01 1.651-.09 3.368.56 4.797 2.01 1.429-1.45 3.146-2.1 4.797-2.01 1.954.1 3.714 1.22 4.601 3.01.896 1.81.846 4.17-.514 6.67z',
  play: 'M8 5.14v13.72a1 1 0 0 0 1.52.85l11.04-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z',
  people: 'M9 3a4 4 0 1 1 0 8a4 4 0 1 1 0-8zM2 20v-1.5C2 15.5 5 13 9 13s7 2.5 7 5.5V20zM17 5a3 3 0 1 1 0 6a3 3 0 1 1 0-6zm.5 8c2.6.3 4.5 2.4 4.5 5V20h-4v-1.5c0-2-.8-3.9-2.2-5.2.5-.2 1.1-.3 1.7-.3z',
};

function icon(parent, name, cls, label) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `tweet-card__icon${cls ? ` ${cls}` : ''}`);
  if (label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.appendChild(path);
  parent.appendChild(svg);
  return svg;
}

function link(parent, href, cls, text) {
  return parent.createEl('a', { cls, text, href, attr: { target: '_blank', rel: 'noopener noreferrer' } });
}

function image(parent, src, alt, cls) {
  return parent.createEl('img', {
    cls, attr: { src, alt: alt || '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', draggable: 'false' },
  });
}

// Asks X's image CDN for a size that suits the box; other URLs pass through.
function sized(src, name) {
  try {
    const url = new URL(src);
    if (url.protocol !== 'https:') return src;
    url.searchParams.set('name', name);
    return url.href;
  } catch (_) {
    return src;
  }
}

// setLanguage only keeps a locale Intl accepts.
function formatCount(value) {
  return new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

function formatTime(iso, dateOnly) {
  const date = new Date(iso);
  if (!iso || isNaN(date)) return '';
  const day = { year: 'numeric', month: 'short', day: 'numeric' };
  // A bare date (oEmbed fallback) is shown without a time.
  const bare = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const options = bare ? { ...day, timeZone: 'UTC' } : dateOnly ? day : { ...day, hour: 'numeric', minute: '2-digit' };
  return new Intl.DateTimeFormat(LOCALE, options).format(date);
}

function formatDuration(ms) {
  const total = Math.round((ms || 0) / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

function langAttr(lang) {
  return /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang) && !/^(und|zxx|art|q[a-z]{2})$/i.test(lang) ? lang : null;
}

function avatar(parent, user) {
  const cls = `tweet-card__avatar-img${user.square ? ' is-square' : ''}`;
  if (!user.avatar) {
    return parent.createSpan({ cls: `${cls} is-initial`, text: (Array.from(user.name || user.handle)[0] || '?').toUpperCase() });
  }
  const img = image(parent, user.avatar.replace('_normal.', '_x96.'), '', cls);
  img.addEventListener('error', () => { if (img.src !== user.avatar) img.src = user.avatar; }, { once: true });
  return img;
}

function badge(parent, user) {
  if (user.badge) icon(parent, 'badge', `tweet-card__badge tweet-card__badge--${user.badge}`, T.verified);
}

function renderSegments(parent, segments, linked) {
  for (const segment of segments) {
    if (!segment.href) parent.appendText(segment.text);
    else if (linked) link(parent, segment.href, 'tweet-card__entity', segment.text);
    else parent.createSpan({ cls: 'tweet-card__entity', text: segment.text });
  }
}

function playVideo(cell, media) {
  cell.empty();
  const video = cell.createEl('video', { attr: { src: media.video, poster: media.src, playsinline: '', preload: 'auto' } });
  if (media.kind === 'gif') {
    video.loop = true;
    video.muted = true;
  } else {
    video.controls = true;
  }
  video.play().catch(() => { video.controls = true; });
}

function renderMediaItem(row, media, post, interactive, opts, single) {
  const playable = interactive && opts.playInline && media.kind !== 'photo' && media.video;
  const cell = interactive && !playable
    ? link(row, media.href || post.url, 'tweet-card__media-item')
    : row.createDiv({ cls: 'tweet-card__media-item' });
  cell.addClass(`tweet-card__media-item--${media.kind}`);
  cell.style.flexGrow = growOf(ratioOf(media));
  image(cell, sized(media.src, single ? 'medium' : 'small'), media.alt);
  if (media.kind === 'photo') return;
  cell.createSpan({ cls: 'tweet-card__media-tag', text: media.kind === 'gif' ? 'GIF' : formatDuration(media.duration) });
  if (!playable) return;
  const play = cell.createEl('button', { cls: 'tweet-card__play', attr: { 'aria-label': T.play } });
  icon(play, 'play');
  cell.addEventListener('click', (event) => {
    if (cell.querySelector('video')) return;
    event.preventDefault();
    playVideo(cell, media);
  });
}

function renderMedia(parent, post, interactive, opts) {
  const items = post.media;
  const layout = mediaLayout(items);
  const box = parent.createDiv({ cls: 'tweet-card__media' });
  box.style.setProperty('--tc-aspect', layout.aspect.toFixed(4));
  if (post.sensitive && opts.blurSensitive) {
    box.addClass('is-sensitive');
    if (interactive) {
      const veil = box.createEl('button', { cls: 'tweet-card__veil', text: T.sensitive });
      veil.addEventListener('click', (event) => {
        event.preventDefault();
        box.removeClass('is-sensitive');
        veil.remove();
      });
    }
  }
  let index = 0;
  layout.rows.forEach((size, row) => {
    const rowEl = box.createDiv({ cls: 'tweet-card__media-row' });
    rowEl.style.flexGrow = growOf(layout.heights[row]);
    for (const media of items.slice(index, index + size)) renderMediaItem(rowEl, media, post, interactive, opts, items.length === 1);
    index += size;
  });
}

function renderPoll(parent, card) {
  const box = parent.createDiv({ cls: 'tweet-card__poll' });
  const total = card.choices.reduce((sum, choice) => sum + choice.votes, 0);
  const top = Math.max(...card.choices.map((choice) => choice.votes));
  for (const choice of card.choices) {
    const share = total ? Math.round((choice.votes / total) * 100) : 0;
    const row = box.createDiv({ cls: 'tweet-card__poll-row' });
    if (card.final && total && choice.votes === top) row.addClass('is-winner');
    row.createDiv({ cls: 'tweet-card__poll-bar' }).style.width = `${share}%`;
    if (choice.image) image(row, sized(choice.image, 'small'), '', 'tweet-card__poll-image');
    row.createSpan({ cls: 'tweet-card__poll-label', text: choice.label });
    row.createSpan({ cls: 'tweet-card__poll-share', text: `${share}%` });
  }
  const meta = T.votes(new Intl.NumberFormat(LOCALE).format(total)) + (card.final ? ` · ${T.final}` : '');
  box.createDiv({ cls: 'tweet-card__poll-meta', text: meta });
}

function renderPreview(parent, card) {
  if (card.kind === 'poll') {
    renderPoll(parent, card);
    return;
  }
  const box = link(parent, card.href, `tweet-card__preview tweet-card__preview--${card.kind}`);
  if (card.image) {
    const media = box.createDiv({ cls: 'tweet-card__preview-media' });
    if (card.kind === 'large' && card.w > 0 && card.h > 0) media.style.setProperty('--tc-aspect', (card.w / card.h).toFixed(4));
    image(media, card.image, '');
    if (card.player) icon(media.createSpan({ cls: 'tweet-card__preview-play' }), 'play');
  }
  const body = box.createDiv({ cls: 'tweet-card__preview-body' });
  if (card.domain) body.createDiv({ cls: 'tweet-card__preview-domain', text: card.domain });
  if (card.title) body.createDiv({ cls: 'tweet-card__preview-title', text: card.title });
  if (card.description) body.createDiv({ cls: 'tweet-card__preview-text', text: card.description });
}

// Inside a quoted post the whole quote is already a link, so the article is not.
function renderArticle(parent, article, fallbackUrl, linked = true) {
  const box = linked
    ? link(parent, article.id ? `https://x.com/i/article/${article.id}` : fallbackUrl, 'tweet-card__article')
    : parent.createDiv({ cls: 'tweet-card__article' });
  if (article.image) {
    const media = box.createDiv({ cls: 'tweet-card__article-media' });
    if (article.w > 0 && article.h > 0) media.style.setProperty('--tc-aspect', (article.w / article.h).toFixed(4));
    image(media, sized(article.image, 'medium'), '');
  }
  const body = box.createDiv({ cls: 'tweet-card__article-body' });
  body.createDiv({ cls: 'tweet-card__article-label', text: T.article });
  body.createDiv({ cls: 'tweet-card__article-title', text: article.title });
  if (article.text) body.createDiv({ cls: 'tweet-card__article-text', text: article.text });
}

function renderCommunityNote(parent, note, linked) {
  const box = parent.createDiv({ cls: 'tweet-card__community-note' });
  const title = linked && note.href
    ? link(box, note.href, 'tweet-card__community-note-title')
    : box.createDiv({ cls: 'tweet-card__community-note-title' });
  icon(title, 'people');
  title.appendText(note.title || T.communityNote);
  const text = box.createDiv({ cls: 'tweet-card__community-note-text', attr: { dir: 'auto' } });
  renderSegments(text, note.segments, linked);
}

function renderQuote(parent, quote, opts) {
  if (quote.unavailable) {
    parent.createDiv({ cls: 'tweet-card__quote is-unavailable', text: T.quoteUnavailable });
    return;
  }
  const box = link(parent, quote.url, 'tweet-card__quote');
  const header = box.createDiv({ cls: 'tweet-card__quote-header' });
  avatar(header, quote.user);
  header.createSpan({ cls: 'tweet-card__quote-name', text: quote.user.name });
  badge(header, quote.user);
  header.createSpan({ cls: 'tweet-card__quote-handle', text: `@${quote.user.handle}` });
  const segments = visibleSegments(quote.segments, { article: Boolean(quote.article && opts.showPreviews) });
  if (segments.length) {
    const text = box.createDiv({ cls: 'tweet-card__quote-text', attr: { dir: 'auto', lang: langAttr(quote.lang) } });
    renderSegments(text, segments, false);
    if (quote.note) text.appendText('…');
  }
  if (quote.article && opts.showPreviews) renderArticle(box, quote.article, quote.url, false);
  if (quote.media.length && opts.showMedia) renderMedia(box, quote, false, opts);
  if (quote.communityNote && opts.showNotes) renderCommunityNote(box, quote.communityNote, false);
}

function renderPost(host, post, opts) {
  host.empty();
  const { user } = post;
  const profile = user.handle ? profileUrl(user.handle) : post.url;
  const card = host.createEl('article', {
    cls: 'tweet-card', attr: { 'data-tweet-id': post.id, 'aria-label': `${user.name} @${user.handle}` },
  });

  const header = card.createDiv({ cls: 'tweet-card__header' });
  avatar(link(header, profile, 'tweet-card__avatar'), user);
  const author = header.createDiv({ cls: 'tweet-card__author' });
  const name = link(author, profile, 'tweet-card__name');
  name.createSpan({ cls: 'tweet-card__name-text', text: user.name });
  badge(name, user);
  if (user.handle) link(author, profile, 'tweet-card__handle', `@${user.handle}`);
  icon(link(header, post.url, 'tweet-card__logo'), 'x', '', T.viewOnX);

  if (post.replyTo.length && opts.showReplyTo) {
    const reply = card.createDiv({ cls: 'tweet-card__reply', text: `${T.replyingTo} ` });
    post.replyTo.forEach((handle, index) => {
      if (index) reply.appendText(' ');
      link(reply, profileUrl(handle), 'tweet-card__entity', `@${handle}`);
    });
  }

  const segments = visibleSegments(post.segments, {
    card: Boolean(post.card && opts.showPreviews),
    article: Boolean(post.article && opts.showPreviews),
    quote: Boolean(post.quote && opts.showQuotes),
  });
  if (segments.length || post.note) {
    const text = card.createDiv({ cls: 'tweet-card__text', attr: { dir: 'auto', lang: langAttr(post.lang) } });
    renderSegments(text, segments, true);
    if (post.note) {
      text.appendText('… ');
      link(text, post.url, 'tweet-card__more', T.showMore);
    }
  }
  if (post.media.length && opts.showMedia) renderMedia(card, post, true, opts);
  if (post.card && opts.showPreviews) renderPreview(card, post.card);
  if (post.article && opts.showPreviews) renderArticle(card, post.article, post.url);
  if (post.quote && opts.showQuotes) renderQuote(card, post.quote, opts);
  if (post.communityNote && opts.showNotes) renderCommunityNote(card, post.communityNote, true);
  if (post.latest) {
    const notice = card.createDiv({ cls: 'tweet-card__notice' });
    link(notice, statusUrl(post.latest, user.handle), 'tweet-card__entity', T.newerVersion);
  }

  const footer = card.createDiv({ cls: 'tweet-card__footer' });
  const time = link(footer, post.url, 'tweet-card__time');
  time.createEl('time', { text: formatTime(post.created, opts.dateStyle === 'date') || T.viewOnX, attr: { datetime: post.created || null } });
  if (post.edited) time.appendText(` · ${T.edited}`);
  if (!opts.showMetrics) return;
  const stats = footer.createDiv({ cls: 'tweet-card__stats' });
  for (const [kind, value, label] of [['reply', post.replies, T.replies], ['like', post.likes, T.likes]]) {
    if (value === null || value === undefined) continue;
    const stat = link(stats, post.url, `tweet-card__stat tweet-card__stat--${kind}`);
    stat.setAttr('aria-label', `${label} ${value}`);
    icon(stat, kind);
    stat.createSpan({ text: formatCount(value) });
  }
}

function renderLoading(host) {
  host.empty();
  const card = host.createEl('article', { cls: 'tweet-card tweet-card--loading', attr: { 'aria-busy': 'true' } });
  const header = card.createDiv({ cls: 'tweet-card__header' });
  header.createDiv({ cls: 'tweet-card__skeleton tweet-card__skeleton--avatar' });
  const author = header.createDiv({ cls: 'tweet-card__author' });
  author.createDiv({ cls: 'tweet-card__skeleton tweet-card__skeleton--name' });
  author.createDiv({ cls: 'tweet-card__skeleton tweet-card__skeleton--handle' });
  icon(header, 'x', 'tweet-card__logo');
  card.createDiv({ cls: 'tweet-card__skeleton tweet-card__skeleton--line' });
  card.createDiv({ cls: 'tweet-card__skeleton tweet-card__skeleton--line is-short' });
}

function renderStatus(host, state, url, retry) {
  host.empty();
  const card = host.createEl('article', { cls: `tweet-card tweet-card--status tweet-card--${state}` });
  icon(card, 'x', 'tweet-card__status-logo');
  const body = card.createDiv({ cls: 'tweet-card__status-body' });
  body.createDiv({ cls: 'tweet-card__status-text', text: state === 'gone' ? T.unavailable : T.failed });
  const actions = body.createDiv({ cls: 'tweet-card__status-actions' });
  link(actions, url, 'tweet-card__status-link', T.openOnX);
  if (retry) {
    actions.createEl('button', { cls: 'tweet-card__retry', text: T.retry }).addEventListener('click', (event) => {
      event.preventDefault();
      retry();
    });
  }
}

// Card size, alignment, colours and density are CSS variables and classes on
// each window's body. Every card follows them, including Reading view sections
// Obsidian keeps detached until they scroll into view, hover previews and
// canvases, and a CSS snippet can still override them on .tweet-card-host.
// `null` removes them when the plugin unloads.
const BODY_VARIABLES = {
  '--tweet-card-width': (settings) => `${settings.width}px`,
  '--tweet-card-media-height': (settings) => `${settings.mediaHeight}px`,
};
const BODY_CLASSES = {
  'tweet-card-centered': (settings) => settings.align === 'center',
  'tweet-card-compact': (settings) => settings.density === 'compact',
  'tweet-card-light': (settings) => settings.scheme === 'light',
  'tweet-card-dark': (settings) => settings.scheme === 'dark',
};

function applyStyle(doc, settings) {
  const { body } = doc;
  for (const [name, value] of Object.entries(BODY_VARIABLES)) {
    if (settings) body.style.setProperty(name, value(settings));
    else body.style.removeProperty(name);
  }
  for (const [cls, on] of Object.entries(BODY_CLASSES)) body.classList.toggle(cls, Boolean(settings && on(settings)));
}

/* ---------- Live Preview ---------- */

const refreshCards = StateEffect.define();
const STATUS_HINT = /\/status/i;
const CODE_NODE = /codeblock|inline-code|math|comment|frontmatter/i;

function insideCode(tree, pos) {
  for (let node = tree.resolveInner(pos, 1); node; node = node.parent) {
    if (CODE_NODE.test(node.type.name)) return true;
  }
  return false;
}

class CardWidget extends WidgetType {
  constructor(plugin, id, url) {
    super();
    this.plugin = plugin;
    this.id = id;
    this.url = url;
    this.epoch = plugin.epoch;
  }

  eq(other) {
    return other.id === this.id && other.epoch === this.epoch;
  }

  // The card's last measured height, so the editor places lines below an off-screen card without measuring it.
  get estimatedHeight() {
    return this.plugin.heights.get(this.id) ?? -1;
  }

  toDOM(view) {
    const host = createDiv({ cls: 'tweet-card-host tweet-card-host--editor' });
    // Clicking the card body (not a link, control or media) moves the cursor onto
    // the line, which reveals the link text for editing.
    host.addEventListener('mousedown', (event) => {
      if (event.button !== 0 || event.target.closest('a, button, .tweet-card__media')) return;
      event.preventDefault();
      const line = view.state.doc.lineAt(view.posAtDOM(host));
      view.dispatch({ selection: { anchor: line.to } });
      view.focus();
    });
    const id = this.id, heights = this.plugin.heights;
    this.plugin.mount(host, id, this.url, () => {
      if (!host.isConnected) return;
      view.requestMeasure({ key: host, read: () => host.offsetHeight, write: (height) => {
        if (!(height > 0)) return;
        heights.delete(id);
        heights.set(id, height);
        if (heights.size > 500) heights.delete(heights.keys().next().value);
      } });
    }, true);
    return host;
  }
}

// Which of the card lines the selection touches, as a key: a cursor move that changes none of them keeps the
// decorations as they are.
function editingKey(state, lines) {
  let key = '';
  for (const [from, to] of lines) if (state.selection.ranges.some((r) => r.from <= to && r.to >= from)) key += `${from},`;
  return key;
}

// The decorations of the visible lines, and the card lines among them ([from, to] each).
function cardDecorations(plugin, view) {
  const { state } = view;
  const none = { decorations: Decoration.none, lines: [] };
  if (!plugin.settings.livePreview || !state.field(editorLivePreviewField, false)) return none;
  if (plugin.skips(state.field(editorInfoField, false)?.file?.path)) return none;
  const builder = new RangeSetBuilder();
  const lines = [];
  let tree = null;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = state.doc.lineAt(pos);
      pos = line.to + 1;
      // Every post link has /status in it; other lines are skipped without the full pattern.
      if (!STATUS_HINT.test(line.text)) continue;
      const match = matchLinkLine(line.text, plugin.settings.namedLinks);
      if (!match) continue;
      tree ??= syntaxTree(state);
      if (insideCode(tree, line.from + match.start)) continue;
      lines.push([line.from, line.to]);
      const editing = state.selection.ranges.some((r) => r.from <= line.to && r.to >= line.from);
      // Off the cursor line the link text is hidden; the card itself stays put either way.
      if (!editing) builder.add(line.from + match.start, line.from + match.end, Decoration.replace({}));
      builder.add(line.to, line.to, Decoration.widget({ widget: new CardWidget(plugin, match.id, match.url), side: 1 }));
    }
  }
  return { decorations: builder.finish(), lines };
}

function editorExtension(plugin) {
  return ViewPlugin.fromClass(class {
    constructor(view) {
      this.build(view);
    }

    build(view) {
      const { decorations, lines } = cardDecorations(plugin, view);
      this.decorations = decorations;
      this.lines = lines;
      this.editing = editingKey(view.state, lines);
    }

    update(update) {
      const modeChanged = update.startState.field(editorLivePreviewField, false) !== update.state.field(editorLivePreviewField, false);
      const refreshed = update.transactions.some((tr) => tr.effects.some((effect) => effect.is(refreshCards)));
      if (update.docChanged || update.viewportChanged || modeChanged || refreshed
          || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.build(update.view);
      } else if (update.selectionSet && editingKey(update.state, this.lines) !== this.editing) {
        // Only a cursor move: the decorations change when it enters or leaves a card line.
        this.build(update.view);
      }
    }
  }, { decorations: (value) => value.decorations });
}

/* ---------- Reading view ---------- */

const LINE_EXTRAS = '.list-bullet, .list-collapse-indicator, .collapse-indicator, .task-list-item-checkbox';

// Walks from `node` towards the edge of its line. Returns the boundary (a line
// break, a nested list, or `node` itself at the paragraph edge) when only
// whitespace or list chrome lies in between; otherwise null.
function lineEdge(node, step) {
  for (let current = node[step]; current; current = current[step]) {
    if (current.nodeType === Node.TEXT_NODE) {
      if (current.textContent.trim()) return null;
    } else if (current.nodeType === Node.ELEMENT_NODE) {
      if (['BR', 'UL', 'OL'].includes(current.tagName)) return current;
      if (!current.matches(LINE_EXTRAS)) return null;
    }
  }
  return node;
}

// Replaces post links in rendered Markdown with cards: bare links (text equals the
// URL) that stand on their own line, and named links when that setting is on.
function renderLinks(plugin, el, ctx) {
  if (!plugin.settings.readingView || plugin.skips(ctx?.sourcePath)) return;
  for (const anchor of el.querySelectorAll('a.external-link')) {
    const href = anchor.getAttribute('href') || '';
    const id = postIdOf(href);
    if (!id || (postIdOf(anchor.textContent) !== id && !plugin.settings.namedLinks)) continue;
    const parent = anchor.parentElement;
    if (!parent || !['P', 'LI'].includes(parent.tagName)) continue;
    const before = lineEdge(anchor, 'previousSibling');
    const after = lineEdge(anchor, 'nextSibling');
    if (!before || !after) continue;
    const host = createDiv({ cls: 'tweet-card-host' });
    anchor.replaceWith(host);
    if (after.tagName === 'BR') after.remove();
    plugin.mount(host, id, href);
  }
}

/* ---------- Settings tab ---------- */

const SAMPLE_IMAGE = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='1600' height='900'>"
  + "<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='%231d9bf0'/>"
  + "<stop offset='1' stop-color='%237856ff'/></linearGradient></defs><rect width='1600' height='900' fill='url(%23g)'/></svg>";

// A local post for the settings preview; it makes no network requests.
function samplePost() {
  const post = emptyPost('0', 'https://x.com');
  post.created = new Date().toISOString();
  post.user = { name: T.sample, handle: 'sample', avatar: '', square: false, badge: 'blue' };
  post.segments = [{ text: T.sampleText }];
  post.media = [{ kind: 'photo', src: SAMPLE_IMAGE, href: '', alt: '', w: 1600, h: 900 }];
  post.replies = 12;
  post.likes = 345;
  return post;
}

class TweetCardSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl, plugin } = this;
    const settings = plugin.settings;
    const team = plugin.teamSettings();
    const scroll = containerEl.scrollTop;
    containerEl.empty();
    containerEl.addClass('tweet-card-settings');
    // Team settings (Orbit Sync): who manages them; on a member's device their controls are off.
    if (team) {
      const who = team.maintainers.map((login) => `@${login}`).join(T === STRINGS.zh ? '、' : ', ') || T.team;
      containerEl.createDiv({ cls: 'tweet-card-settings__team-note', text: team.editable ? T.teamMaintainer : T.teamIntro(who) });
    }
    this.previewEl = containerEl.createDiv({ cls: 'tweet-card-settings__preview' });
    this.drawPreview();

    const mark = (setting, ...keys) => {
      if (!team || !keys.some((key) => team.shared.includes(key))) return setting;
      setTooltip(setting.nameEl.createSpan({ cls: 'tweet-card-settings__team', text: T.team }), T.teamTip);
      if (!team.editable) {
        setting.setDisabled(true);
        setting.settingEl.addClass('tweet-card-settings__locked');
      }
      return setting;
    };
    const heading = (name) => new Setting(containerEl).setName(name).setHeading();
    const toggle = (key, name, desc) => mark(new Setting(containerEl).setName(name).setDesc(desc || '')
      .addToggle((control) => control.setValue(settings[key]).onChange((value) => this.change(key, value))), key);
    const slider = (key, name, desc, step, apply) => mark(new Setting(containerEl).setName(name).setDesc(desc(DEFAULTS[key]))
      .addSlider((control) => control.setLimits(LIMITS[key][0], LIMITS[key][1], step).setValue(settings[key])
        .setDynamicTooltip().onChange((value) => this.change(key, value, apply))), key);
    const dropdown = (key, name, desc, labels, apply) => mark(new Setting(containerEl).setName(name).setDesc(desc || '')
      .addDropdown((control) => control.addOptions(Object.fromEntries(CHOICES[key].map((value, i) => [value, labels[i]])))
        .setValue(settings[key]).onChange((value) => this.change(key, value, apply))), key);

    heading(T.display);
    toggle('livePreview', T.livePreview, T.livePreviewDesc);
    toggle('readingView', T.readingView, T.readingViewDesc);
    toggle('namedLinks', T.namedLinks, T.namedLinksDesc);
    toggle('skipArchive', T.skipArchive, T.skipArchiveDesc);
    slider('width', T.width, T.widthDesc, 10, 'style');
    slider('mediaHeight', T.mediaHeight, T.mediaHeightDesc, 20, 'style');
    dropdown('align', T.align, '', [T.alignLeft, T.alignCenter], 'style');
    dropdown('scheme', T.scheme, '', [T.schemeAuto, T.schemeLight, T.schemeDark], 'style');
    dropdown('density', T.density, '', [T.comfortable, T.compact], 'style');
    // While Orbit Identity runs, the words follow the suite's language, set there.
    const suite = plugin.identityLanguage();
    const names = { auto: T.languageAuto, en: 'English', zh: '简体中文' };
    const language = new Setting(containerEl).setName(T.language).setDesc(suite ? T.languageSuite(names[suite]) : T.languageDesc)
      .addDropdown((control) => control.addOptions(names).setValue(suite ?? settings.language).setDisabled(Boolean(suite))
        .onChange((value) => this.change('language', value)));
    if (!suite) mark(language, 'language');
    dropdown('dateStyle', T.dateStyle, '', [T.dateTime, T.dateOnly]);

    heading(T.content);
    toggle('showMedia', T.showMedia);
    toggle('playInline', T.playInline, T.playInlineDesc);
    toggle('blurSensitive', T.blurSensitive);
    toggle('showQuotes', T.showQuotes);
    toggle('showPreviews', T.showPreviews);
    toggle('showNotes', T.showNotes);
    toggle('showReplyTo', T.showReplyTo, T.showReplyToDesc);
    toggle('showMetrics', T.showMetrics);

    heading(T.data);
    slider('refreshHours', T.refreshHours, T.refreshHoursDesc, 1, 'data');
    slider('cacheSize', T.cacheSize, T.cacheSizeDesc, 50, 'data');
    new Setting(containerEl).setName(T.cached(plugin.store.posts.size)).setDesc(T.cachedDesc)
      .addButton((button) => button.setButtonText(T.clear).onClick(() => {
        plugin.store.clear();
        this.display();
      }));
    mark(new Setting(containerEl).setName(T.reset).setDesc(T.resetDesc)
      .addButton((button) => button.setButtonText(T.resetButton).setWarning().onClick(() => {
        plugin.settings = { ...DEFAULTS };
        plugin.applySettings();
        plugin.restyle();
        plugin.refreshViews(false);
        plugin.save();
        this.display();
      })), ...Object.keys(DEFAULTS));
    containerEl.scrollTop = scroll;
  }

  drawPreview() {
    this.previewEl.empty();
    const host = this.previewEl.createDiv({ cls: 'tweet-card-host' });
    renderPost(host, samplePost(), this.plugin.settings);
  }

  // `style` only restyles existing cards, `data` only changes the cache; anything
  // else changes what cards contain, so open notes render their cards again.
  // (Not named `update`: Obsidian's SettingTab already has a method by that name.)
  change(key, value, apply) {
    const { plugin } = this;
    plugin.settings[key] = value;
    plugin.save();
    plugin.applySettings();
    if (apply === 'style') plugin.restyle();
    else if (apply !== 'data') plugin.refreshViews(false);
    if (key === 'language') this.display();
    else this.drawPreview();
  }
}

/* ---------- Plugin ---------- */

module.exports = class TweetCardPlugin extends Plugin {
  async onload() {
    const saved = (await this.loadData()) || {};
    this.settings = sanitizeSettings(saved.settings);
    this.epoch = 0;
    this.heights = new Map();   // post id → last card height in the editor
    this.waiting = new Map();   // Reading view: card host → its fetch, until it comes near view
    this.nearObservers = new Map();
    // Writing the cache serialises every kept post: it waits for an idle moment, so typing and scrolling stay smooth.
    this.save = debounce(() => this.whenIdle(() => this.saveData({ settings: this.settings, cache: this.store.toJSON() })), 2000, true);
    this.store = new PostStore(saved.cache, () => this.save());
    this.store.report = (ms, state, error) => {
      if (state === 'error') diagnose(this, 'warn', 'tweet-card.fetch-error', ms, { name: error?.name, message: /^(timeout|syndication HTTP \d+)$/.test(error?.message) ? error.message : undefined });
      else if (ms >= SLOW_FETCH) diagnose(this, 'perf', 'tweet-card.fetch', ms, { state });
    };
    this.applySettings();
    this.restyle();
    this.registerEvent(this.app.workspace.on('window-open', (_, win) => applyStyle(win.document, this.settings)));

    this.registerEditorExtension(editorExtension(this));
    this.registerMarkdownPostProcessor((el, ctx) => renderLinks(this, el, ctx));
    this.addCommand({ id: 'refresh-cards', name: T.refresh, callback: () => this.refreshViews(true) });
    this.addSettingTab(this.settingTab = new TweetCardSettingTab(this.app, this));
    // The suite: Orbit Identity's language and Orbit Sync's team settings, when they run.
    for (const name of ['orbit-identity:preferences', 'orbit-language:changed', 'orbit-identity:loaded', 'orbit-identity:changed', 'orbit-sync:team-settings']) {
      this.registerEvent(this.app.workspace.on(name, () => this.suiteChanged()));
    }
  }

  // The suite's language from Orbit Identity, 'zh' or 'en', or null without it.
  identityLanguage() {
    let language;
    try { language = this.app.plugins?.plugins?.[IDENTITY_PLUGIN]?.api?.preferences?.()?.language; } catch (_) { return null; }
    return typeof language === 'string' && language ? (/^zh/i.test(language) ? 'zh' : 'en') : null;
  }

  // Which settings the team shares through Orbit Sync while it runs ({ shared, editable, maintainers }),
  // or null. The settings live under `settings` in data.json (next to the device's `cache`), so a
  // policy names them as `settings` or `settings.<key>`. On a member's device the shared settings are
  // the maintainers' and cannot be changed here.
  teamSettings() {
    let info;
    try { info = this.app.plugins?.plugins?.[SYNC_PLUGIN]?.api?.teamSettings?.(this.manifest.id); } catch (_) { return null; }
    if (!info || typeof info !== 'object' || !info.managed) return null;
    const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
    const names = (key) => ['settings', `settings.${key}`];
    const local = list(info.local), keys = info.policy === 'keys' ? list(info.keys) : null;
    const shared = Object.keys(DEFAULTS).filter((key) => (!keys || names(key).some((name) => keys.includes(name)))
      && !names(key).some((name) => local.includes(name)));
    return shared.length ? { shared, editable: info.editable !== false, maintainers: list(info.maintainers) } : null;
  }

  // The suite's language or team settings changed: cards and an open settings page follow.
  suiteChanged() {
    if (this.unloaded || !this.store) return;
    const before = LOCALE;
    this.applySettings();
    if (LOCALE !== before) this.refreshViews(false);
    this.redrawSettings();
  }

  redrawSettings() {
    if (this.settingTab?.containerEl?.isConnected) this.settingTab.display();
  }

  // Obsidian, and Orbit Sync after it writes the team's settings, call this when data.json changed
  // on disk. The settings are read again and applied at once; the in-memory cache stays (it belongs
  // to this device). Without a change it does nothing.
  async onExternalSettingsChange() {
    if (this.unloaded || !this.store) return;
    let saved;
    try { saved = await this.loadData(); } catch (error) { console.error('[Tweet Card] could not read the settings', error); return; }
    const next = sanitizeSettings(saved?.settings);
    if (JSON.stringify(next) === JSON.stringify(this.settings)) return;
    this.settings = next;
    this.applySettings();
    this.restyle();
    this.refreshViews(false);
    this.redrawSettings();
  }

  // Archived and excluded notes are history: no cards, no requests (on by default).
  skips(path) {
    if (!this.settings.skipArchive || typeof path !== 'string' || !path) return false;
    return path.split('/').some((part) => /^archive$/i.test(part)) || this.app.metadataCache?.isUserIgnored?.(path) === true;
  }

  onunload() {
    this.unloaded = true;
    this.unloading = true;
    this.save?.run?.();
    for (const observer of this.nearObservers?.values() || []) observer.disconnect();
    this.waiting?.clear();
    for (const doc of this.documents()) applyStyle(doc, null);
  }

  // Words follow the suite's language while Orbit Identity runs, else this plugin's setting.
  applySettings() {
    setLanguage(this.identityLanguage() ?? this.settings.language);
    this.store.limit = this.settings.cacheSize;
    this.store.staleAfter = this.settings.refreshHours * 3600e3;
    this.store.trim();
  }

  mount(host, id, url, onChange, settle) {
    const show = (result) => {
      if (!result) renderLoading(host);
      else if (result.state === 'ok') renderPost(host, result.post, this.settings);
      else {
        const retry = result.state === 'error' ? () => {
          this.store.failures.delete(id);
          this.mount(host, id, url, onChange);
        } : null;
        renderStatus(host, result.state, url, retry);
      }
      if (onChange) onChange();
    };
    const known = this.store.peek(id);
    show(known);
    if (known) return;
    // In the editor a link may still be typed; ask X only once it has settled.
    const load = () => { if (!settle || host.isConnected) this.store.load(id).then(show); };
    if (settle) setTimeout(load, 500);
    else this.whenNear(host, load);
  }

  // Reading view renders sections around the visible ones and keeps others aside: a post is fetched when its card
  // comes near the visible part of the note, not for every link of a long note at once.
  whenNear(host, load) {
    const win = host.ownerDocument?.defaultView || window;
    if (!win.IntersectionObserver) { load(); return; }
    let observer = this.nearObservers.get(win);
    if (!observer) {
      observer = new win.IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          const waiting = this.waiting.get(entry.target);
          this.waiting.delete(entry.target);
          waiting?.load();
        }
      }, { rootMargin: NEAR_VIEW });
      this.nearObservers.set(win, observer);
    }
    // Cards of notes that were closed long ago stop waiting.
    const now = Date.now();
    for (const [other, waiting] of this.waiting) {
      if (!other.isConnected && now - waiting.at > 600e3) { observer.unobserve(other); this.waiting.delete(other); }
    }
    this.waiting.set(host, { load, at: now });
    observer.observe(host);
  }

  // Runs `task` when the app is idle (at the latest after SAVE_IDLE), or at once while the plugin unloads.
  whenIdle(task) {
    if (this.unloading || typeof window === 'undefined' || typeof window.requestIdleCallback !== 'function') return task();
    window.requestIdleCallback(() => task(), { timeout: SAVE_IDLE });
  }

  // The main window and any pop-out windows.
  documents() {
    const docs = new Set([document]);
    this.app.workspace.iterateAllLeaves((leaf) => docs.add(leaf.view.containerEl.ownerDocument));
    return docs;
  }

  // Applies size, alignment, colour and density settings to every window.
  restyle() {
    for (const doc of this.documents()) applyStyle(doc, this.settings);
  }

  // Re-renders open notes; `refetch` also drops cached data for posts linked in the active note.
  refreshViews(refetch) {
    if (refetch) {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      const text = view?.getViewData() ?? '';
      const ids = [...text.matchAll(/https?:\/\/\S+?\/status(?:es)?\/(\d{1,20})/gi)].map((m) => m[1]);
      this.store.forget(ids);
    }
    this.epoch += 1;
    this.app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view;
      if (!view || view.getViewType() !== 'markdown') return;
      view.editor?.cm?.dispatch({ effects: refreshCards.of(null) });
      view.previewMode?.rerender(true);
    });
  }
};
