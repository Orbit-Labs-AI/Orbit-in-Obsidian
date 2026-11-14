'use strict';

// X (Twitter) posts: the syndication endpoint that X's own embeds use, X's oEmbed as a text-only fallback, the
// normalised post shape (schema `SCHEMA`) and the tweet card.

const { lang } = require('../strings');
const { safeUrl, postIdOf } = require('../links');
const { request, jsonOf } = require('../fetch');
const { icon, link, image, formatCount, formatTime, cleanText } = require('../render');

const SCHEMA = 2;                  // bump when the cached post shape changes
const HANDLE_RE = /^[A-Za-z0-9_]{1,30}$/;
const cleanHandle = (value) => {
  const s = String(value || '').trim().replace(/^@/, '');
  return HANDLE_RE.test(s) ? s : '';
};

const statusUrl = (id, handle) => `https://x.com/${handle || 'i'}/status/${id}`;
const profileUrl = (handle) => `https://x.com/${handle}`;

const IMAGE_HOSTS = ['pbs.twimg.com', 'abs.twimg.com'];
const VIDEO_HOSTS = ['video.twimg.com'];
const X_HOSTS = ['x.com', 'twitter.com'];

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
  paragraph.querySelectorAll('a').forEach((a) => { if (/^pic\.(twitter|x)\.com\//i.test(a.textContent.trim())) a.remove(); });
  const links = doc.querySelectorAll('blockquote > a');
  const date = links.length ? new Date(links[links.length - 1].textContent) : null;
  const handle = cleanHandle(/\/([^/?#]+)\/?$/.exec(String(data.author_url || ''))?.[1]);
  const post = emptyPost(id, safeUrl(data.url, X_HOSTS) || statusUrl(id));
  post.lang = paragraph.getAttribute('lang') || '';
  // oEmbed only gives a calendar date, kept as YYYY-MM-DD so no time is invented.
  post.created = date && !isNaN(date)
    ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    : '';
  post.user = { name: cleanText(data.author_name || handle, 100), handle, avatar: '', square: false, badge: '' };
  post.segments = [{ text: paragraph.textContent.replace(/[ \t]+\n/g, '\n').trim() }];
  // Text only: a cached full post is never replaced by this (CardStore keeps it and retries later).
  return { state: 'ok', post, partial: true };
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
        label: cleanText(text(`choice${i}_label`), 120),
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
    domain: cleanText(text('vanity_url') || text('domain'), 120),
    title: cleanText(text('title'), 240),
    description: cleanText(text('description'), 500),
  };
}

function pruneArticle(article) {
  if (!article || !article.title) return null;
  const info = article.cover_media?.media_info || {};
  const title = cleanText(article.title, 240);
  if (!title) return null;
  return {
    id: /^\d+$/.test(String(article.rest_id)) ? String(article.rest_id) : '',
    title,
    text: cleanText(article.preview_text || '', 500),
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
    title: cleanText(pivot.shorttitle || pivot.title || '', 160),
    href: safeUrl(pivot.destinationUrl, X_HOSTS),
    segments,
  };
}

function prunePost(raw, quoted) {
  const user = raw.user || {};
  const entities = raw.entities || {};
  const handle = cleanHandle(user.screen_name);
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
    .map((m) => cleanHandle(m.screen_name))
    .filter(Boolean);
  if (!post.replyTo.length && raw.in_reply_to_screen_name && start > 0) {
    const replyHandle = cleanHandle(raw.in_reply_to_screen_name);
    if (replyHandle) post.replyTo.push(replyHandle);
  }
  post.lang = raw.lang || '';
  post.created = raw.created_at || '';
  post.user = {
    name: cleanText(user.name || handle, 100),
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
  if (user.badge) icon(parent, 'badge', `tweet-card__badge tweet-card__badge--${user.badge}`, lang.T.verified);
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
  const play = cell.createEl('button', { cls: 'tweet-card__play', attr: { 'aria-label': lang.T.play } });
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
      const veil = box.createEl('button', { cls: 'tweet-card__veil', text: lang.T.sensitive });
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
  const meta = lang.T.votes(new Intl.NumberFormat(lang.locale).format(total)) + (card.final ? ` · ${lang.T.final}` : '');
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
  body.createDiv({ cls: 'tweet-card__article-label', text: lang.T.article });
  body.createDiv({ cls: 'tweet-card__article-title', text: article.title });
  if (article.text) body.createDiv({ cls: 'tweet-card__article-text', text: article.text });
}

function renderCommunityNote(parent, note, linked) {
  const box = parent.createDiv({ cls: 'tweet-card__community-note' });
  const title = linked && note.href
    ? link(box, note.href, 'tweet-card__community-note-title')
    : box.createDiv({ cls: 'tweet-card__community-note-title' });
  icon(title, 'people');
  title.appendText(note.title || lang.T.communityNote);
  const text = box.createDiv({ cls: 'tweet-card__community-note-text', attr: { dir: 'auto' } });
  renderSegments(text, note.segments, linked);
}

function renderQuote(parent, quote, opts) {
  if (quote.unavailable) {
    parent.createDiv({ cls: 'tweet-card__quote is-unavailable', text: lang.T.quoteUnavailable });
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
  icon(link(header, post.url, 'tweet-card__logo'), 'x', '', lang.T.viewOnX);

  if (post.replyTo.length && opts.showReplyTo) {
    const reply = card.createDiv({ cls: 'tweet-card__reply', text: `${lang.T.replyingTo} ` });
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
      link(text, post.url, 'tweet-card__more', lang.T.showMore);
    }
  }
  if (post.media.length && opts.showMedia) renderMedia(card, post, true, opts);
  if (post.card && opts.showPreviews) renderPreview(card, post.card);
  if (post.article && opts.showPreviews) renderArticle(card, post.article, post.url);
  if (post.quote && opts.showQuotes) renderQuote(card, post.quote, opts);
  if (post.communityNote && opts.showNotes) renderCommunityNote(card, post.communityNote, true);
  if (post.latest) {
    const notice = card.createDiv({ cls: 'tweet-card__notice' });
    link(notice, statusUrl(post.latest, user.handle), 'tweet-card__entity', lang.T.newerVersion);
  }

  const footer = card.createDiv({ cls: 'tweet-card__footer' });
  const time = link(footer, post.url, 'tweet-card__time');
  time.createEl('time', { text: formatTime(post.created, opts.dateStyle === 'date') || lang.T.viewOnX, attr: { datetime: post.created || null } });
  if (post.edited) time.appendText(` · ${lang.T.edited}`);
  if (!opts.showMetrics) return;
  const stats = footer.createDiv({ cls: 'tweet-card__stats' });
  for (const [kind, value, label] of [['reply', post.replies, lang.T.replies], ['like', post.likes, lang.T.likes]]) {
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
  body.createDiv({ cls: 'tweet-card__status-text', text: state === 'gone' ? lang.T.unavailable : state === 'offline' ? lang.T.offlineCard : lang.T.failed });
  const actions = body.createDiv({ cls: 'tweet-card__status-actions' });
  link(actions, url, 'tweet-card__status-link', lang.T.openOnX);
  if (retry) {
    actions.createEl('button', { cls: 'tweet-card__retry', text: lang.T.retry }).addEventListener('click', (event) => {
      event.preventDefault();
      retry();
    });
  }
}

/* ---------- Provider ---------- */

// The handle in the post link's path, for the short text a paste inserts (no request).
function shortText(key, url) {
  let parts;
  try { parts = new URL(url).pathname.split('/').filter(Boolean); } catch (_) { return ''; }
  const index = parts.findIndex((part) => /^status(es)?$/i.test(part));
  const handle = cleanHandle(index > 0 ? parts[index - 1] : '');
  return handle && !/^(i|web)$/i.test(handle) ? `X @${handle}` : '';
}

// Keyed by the post ID. Cached posts are refreshed after the device setting refreshHours (the store's default ttl).
// Narrower than 280 px the header, the footer's date and counts and a media grid stop fitting (X's own embeds stop at
// 250 px).
const provider = {
  id: 'x',
  minWidth: 280,
  match: (url) => postIdOf(url),
  valid: (data) => data?.v === SCHEMA,
  async fetch(ref) {
    const result = await fetchPost(ref.key);
    return result.state === 'ok' ? { state: 'ok', data: result.post, partial: result.partial } : result;
  },
  render: (host, data, settings) => renderPost(host, data, settings),
  renderLoading: (host) => renderLoading(host),
  renderStatus: (host, state, ref, retry) => renderStatus(host, state, ref.url, retry),
  shortText,
};

module.exports = {
  provider,
  SCHEMA, IMAGE_HOSTS, VIDEO_HOSTS, X_HOSTS, statusUrl, profileUrl, syndicationToken, fetchPost, fetchOEmbed,
  unwrap, emptyPost, splitAtMarks, textSegments, visibleSegments, pruneMedia, pruneCard, pruneArticle,
  pruneCommunityNote, prunePost, ratioOf, growOf, compositions, mediaLayout, sized, formatDuration, langAttr,
  renderPost, renderLoading, renderStatus,
};
