'use strict';

const { lang } = require('../strings');
const { safeUrl, postIdOf } = require('../links');
const {
  icon, link, image, makeButton, markBusy, retryButton, skeletonLines,
  formatCount, formatNumber, formatTime, cleanText,
} = require('../render');

const SCHEMA = 2;
const X_FETCH_BUDGET_MS = 15e3;
const IMAGE_HOSTS = ['pbs.twimg.com', 'abs.twimg.com'];
const VIDEO_HOSTS = ['video.twimg.com'];
const X_HOSTS = ['x.com', 'twitter.com'];
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const CARD_IMGS = 'photo_image_full_size_large summary_photo_image_large player_image_large thumbnail_image_large thumbnail_image'.split(' ');

const tc = (s) => `tweet-card__${s}`;
const div = (p, c, opts) => p.createDiv({ cls: tc(c), ...opts });
const cleanHandle = (v) => {
  const s = String(v || '').trim().replace(/^@/, '');
  return /^[A-Za-z0-9_]{1,30}$/.test(s) ? s : '';
};
const statusUrl = (id, h) => `https://x.com/${h || 'i'}/status/${id}`;
const profileUrl = (h) => `https://x.com/${h}`;
const syndicationToken = (id) => ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
const decodeText = (t) => t.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]);
const count = (v) => (typeof v === 'number' && v >= 0 ? v : null);
const unwrap = (raw) => (raw?.__typename === 'TweetWithVisibilityResults' && raw.tweet ? raw.tweet : raw);
const badgeOf = (u) => (
  u.verified_type === 'Business' ? 'gold'
    : u.verified_type === 'Government' ? 'gray'
    : u.is_blue_verified || u.verified ? 'blue' : ''
);
const emptyPost = (id, url) => ({
  v: SCHEMA, id, url, lang: '', created: '',
  user: { name: '', handle: '', avatar: '', square: false, badge: '' },
  replyTo: [], segments: [], note: false, sensitive: false, media: [],
  card: null, article: null, quote: null, communityNote: null,
  edited: false, latest: null, replies: null, likes: null,
});

async function fetchX(url, deadlineAt, signal) {
  const { fixedHostRequest, jsonOf } = require('../fetch');
  const res = await fixedHostRequest(url, { timeout: deadlineAt - Date.now(), signal });
  return { status: res.status, json: res.status === 200 ? jsonOf(res) : null };
}

async function fetchPost(id, deadlineAt = Date.now() + X_FETCH_BUDGET_MS, signal) {
  const url = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${syndicationToken(id)}`;
  const { status, json } = await fetchX(url, deadlineAt, signal);
  if (status === 404) return { state: 'gone' };
  const raw = unwrap(json);
  if (raw?.__typename === 'TweetTombstone' || raw?.tombstone) return { state: 'gone' };
  if (raw?.id_str && raw.user) return { state: 'ok', post: prunePost(raw) };
  const fallback = await fetchOEmbed(id, deadlineAt, signal).catch(() => null);
  if (fallback) return fallback;
  throw new Error(`syndication HTTP ${status}`);
}

async function fetchOEmbed(id, deadlineAt, signal) {
  const url = `https://publish.x.com/oembed?omit_script=1&dnt=true&url=${encodeURIComponent(statusUrl(id))}`;
  const { status, json: data } = await fetchX(url, deadlineAt, signal);
  if (status === 404) return { state: 'gone' };
  if (typeof data?.html !== 'string') return null;
  const doc = new DOMParser().parseFromString(data.html, 'text/html');
  const p = doc.querySelector('blockquote p');
  if (!p) return null;
  p.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  p.querySelectorAll('a').forEach((a) => {
    if (/^pic\.(twitter|x)\.com\//i.test(a.textContent.trim())) a.remove();
  });
  const links = doc.querySelectorAll('blockquote > a');
  const dt = links.length ? new Date(links[links.length - 1].textContent) : null;
  const created = dt && !isNaN(dt)
    ? [dt.getFullYear(), dt.getMonth() + 1, dt.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
    : '';
  const handle = cleanHandle(/\/([^/?#]+)\/?$/.exec(String(data.author_url || ''))?.[1]);
  const post = Object.assign(emptyPost(id, safeUrl(data.url, X_HOSTS) || statusUrl(id)), {
    lang: p.getAttribute('lang') || '',
    created,
    user: { name: cleanText(data.author_name || handle, 100), handle, avatar: '', square: false, badge: '' },
    segments: [{ text: p.textContent.replace(/[ \t]+\n/g, '\n').trim() }],
  });
  return { state: 'ok', post, partial: true };
}

function splitAtMarks(marks, start, end, plain, linked) {
  const segs = [];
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

function visibleSegments(segments, shown) {
  const out = segments.filter((s) => !s.shownAs || !shown[s.shownAs]).map((s) => ({ ...s }));
  while (out.length && !out[out.length - 1].href && !out[out.length - 1].text.trim()) out.pop();
  const tail = out[out.length - 1];
  if (tail && !tail.href) tail.text = tail.text.replace(/\s+$/, '');
  return out;
}

function textSegments(raw, hidden) {
  const chars = Array.from(String(raw.text || ''));
  const ent = raw.entities || {};
  const rng = Array.isArray(raw.display_text_range) ? raw.display_text_range : [0, chars.length];
  const start = Math.min(Math.max(rng[0] | 0, 0), chars.length);
  let end = Math.min(Math.max(Number.isFinite(rng[1]) ? rng[1] : chars.length, start), chars.length);
  for (const m of ent.media || []) {
    if (m.indices?.[0] >= start) end = Math.min(end, m.indices[0]);
  }
  const marks = [];
  const tagSpec = (prefix) => (e, sl) => sl.slice(1) === e.text && { text: sl, href: `https://x.com/${prefix}${encodeURIComponent(e.text)}` };
  const specs = [
    [ent.urls, (e, sl) => sl === e.url && {
      text: e.display_url || e.expanded_url || e.url,
      href: safeUrl(e.expanded_url) || safeUrl(e.url),
      hidden: hidden(e),
    }],
    [ent.user_mentions, (e, sl) => sl.slice(1).toLowerCase() === String(e.screen_name).toLowerCase() && {
      text: sl,
      href: profileUrl(e.screen_name),
    }],
    [ent.hashtags, tagSpec('hashtag/')],
    [ent.symbols, tagSpec('search?q=%24')],
  ];
  for (const [list, accept] of specs) {
    for (const e of list || []) {
      const [from, to] = e.indices || [];
      if (!(from >= start && to <= end && from < to)) continue;
      const mark = accept(e, chars.slice(from, to).join(''));
      if (mark) marks.push({ ...mark, from, to });
    }
  }
  const segs = splitAtMarks(
    marks,
    start,
    end,
    (a, b) => decodeText(chars.slice(a, b).join('')),
    (m) => ({ text: m.text, href: m.href, hidden: m.hidden }),
  );
  for (let i = segs.length - 1; i >= 0; i -= 1) {
    if (segs[i].href ? !segs[i].hidden : segs[i].text.trim()) break;
    if (segs[i].href) segs[i].shownAs = segs[i].hidden;
  }
  segs.forEach((s) => delete s.hidden);
  if (segs.length && !segs[0].href) segs[0].text = segs[0].text.replace(/^\s+/, '');
  return visibleSegments(segs.filter((s) => s.text), {});
}

function pruneMedia(item) {
  const src = safeUrl(item.media_url_https, IMAGE_HOSTS);
  if (!src) return null;
  const info = item.original_info || {};
  const kind = item.type === 'photo' ? 'photo' : item.type === 'animated_gif' ? 'gif' : 'video';
  const m = {
    kind,
    src,
    href: safeUrl(item.expanded_url, X_HOSTS),
    alt: String(item.ext_alt_text || ''),
    w: info.width || 0,
    h: info.height || 0,
  };
  if (kind !== 'photo') {
    const vid = item.video_info || {};
    const mp4 = (vid.variants || [])
      .filter((v) => v.content_type === 'video/mp4' && safeUrl(v.url, VIDEO_HOSTS))
      .sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0));
    m.video = (mp4.filter((v) => (v.bitrate || 0) <= 2500000).pop() || mp4[0])?.url || '';
    m.duration = vid.duration_millis || 0;
    if ((!m.w || !m.h) && Array.isArray(vid.aspect_ratio)) [m.w, m.h] = vid.aspect_ratio;
  }
  return m;
}

function pruneCard(card, urls) {
  const vals = card.binding_values || {};
  const str = (k) => vals[k]?.string_value || '';
  const imgOf = (k) => vals[k]?.image_value || null;
  const name = String(card.name || '');
  const poll = /^poll(\d)choice/.exec(name);
  if (poll) {
    const choices = Array.from({ length: Number(poll[1]) }, (_, idx) => ({
      label: cleanText(str(`choice${idx + 1}_label`), 120),
      votes: Number(str(`choice${idx + 1}_count`)) || 0,
      image: safeUrl(imgOf(`choice${idx + 1}_image`)?.url, IMAGE_HOSTS) || '',
    }));
    return { kind: 'poll', choices, final: vals.counts_are_final?.boolean_value === true };
  }
  if (!/(^|:)(summary|summary_large_image|player)$/.test(name)) return null;
  const href = safeUrl(urls.find((u) => u.url === card.url)?.expanded_url) || safeUrl(card.url);
  if (!href) return null;
  const large = /summary_large_image|player/.test(name);
  const order = large ? CARD_IMGS : [CARD_IMGS[3], CARD_IMGS[4], CARD_IMGS[1], CARD_IMGS[0]];
  const img = order.map(imgOf).find((v) => v?.url) || {};
  return {
    kind: large ? 'large' : 'small',
    player: /(^|:)player$/.test(name),
    href,
    image: safeUrl(img.url, IMAGE_HOSTS) || '',
    w: img.width || 0,
    h: img.height || 0,
    domain: cleanText(str('vanity_url') || str('domain'), 120),
    title: cleanText(str('title'), 240),
    description: cleanText(str('description'), 500),
  };
}

function pruneArticle(a) {
  const title = a?.title && cleanText(a.title, 240);
  if (!title) return null;
  const info = a.cover_media?.media_info || {};
  return {
    id: /^\d+$/.test(String(a.rest_id)) ? String(a.rest_id) : '',
    title,
    text: cleanText(a.preview_text || '', 500),
    image: safeUrl(info.original_img_url, IMAGE_HOSTS) || '',
    w: info.original_img_width || 0,
    h: info.original_img_height || 0,
  };
}

function pruneCommunityNote(pivot) {
  const sub = pivot?.subtitle;
  if (!sub?.text) return null;
  const text = String(sub.text);
  const pts = Array.from(text);
  const offs = [0];
  for (const c of pts) offs.push(offs[offs.length - 1] + c.length);
  const edge = (c) => !c || /[\s\p{P}\p{S}]/u.test(c);
  const isLink = (b, sl, a) => /^[\p{L}\p{N}]\S*$/u.test(sl) && /[./]/.test(sl) && edge(b) && edge(a);
  const marks = [];
  for (const e of sub.entities || []) {
    const href = safeUrl(e.ref?.url?.url);
    const { fromIndex: from, toIndex: to } = e;
    if (!href || !(from >= 0 && to > from)) continue;
    for (const pair of [[from, to], to <= pts.length && [offs[from], offs[to]]]) {
      if (!pair || pair[1] > text.length) continue;
      const [a, b] = pair;
      if (isLink(Array.from(text.slice(0, a)).pop(), text.slice(a, b), Array.from(text.slice(b, b + 2))[0])) {
        marks.push({ from: a, to: b, href });
        break;
      }
    }
  }
  return {
    title: cleanText(pivot.shorttitle || pivot.title || '', 160),
    href: safeUrl(pivot.destinationUrl, X_HOSTS),
    segments: splitAtMarks(marks, 0, text.length, (a, b) => text.slice(a, b), (m) => ({ text: text.slice(m.from, m.to), href: m.href })),
  };
}

function prunePost(raw, quoted) {
  const user = raw.user || {};
  const ent = raw.entities || {};
  const handle = cleanHandle(user.screen_name);
  const qRaw = !quoted && unwrap(raw.quoted_tweet);
  const quote = qRaw ? (qRaw.user && qRaw.id_str ? prunePost(qRaw, true) : { unavailable: true }) : null;
  const card = !quoted && raw.card ? pruneCard(raw.card, ent.urls || []) : null;
  const article = pruneArticle(raw.article);
  const hidden = (e) => {
    const t = String(e.expanded_url || '');
    if (card && card.kind !== 'poll' && e.url === raw.card.url) return 'card';
    if (quote?.id && t.includes(`/status/${quote.id}`)) return 'quote';
    if (article?.id && t.includes(`/i/article/${article.id}`)) return 'article';
    return '';
  };
  const start = Array.isArray(raw.display_text_range) ? raw.display_text_range[0] : 0;
  const replyTo = (ent.user_mentions || [])
    .filter((m) => m.indices?.[1] <= start)
    .map((m) => cleanHandle(m.screen_name))
    .filter(Boolean);
  if (!replyTo.length && raw.in_reply_to_screen_name && start > 0) {
    const rh = cleanHandle(raw.in_reply_to_screen_name);
    if (rh) replyTo.push(rh);
  }
  const edits = raw.edit_control?.edit_tweet_ids || [];
  const lastEdit = edits[edits.length - 1];
  return {
    v: SCHEMA,
    id: raw.id_str,
    url: statusUrl(raw.id_str, handle),
    lang: raw.lang || '',
    created: raw.created_at || '',
    user: {
      name: cleanText(user.name || handle, 100),
      handle,
      avatar: safeUrl(user.profile_image_url_https, IMAGE_HOSTS) || '',
      square: user.profile_image_shape === 'Square',
      badge: badgeOf(user),
    },
    replyTo,
    segments: textSegments(raw, hidden),
    note: Boolean(raw.note_tweet),
    sensitive: Boolean(raw.possibly_sensitive),
    media: (raw.mediaDetails || []).map(pruneMedia).filter(Boolean).slice(0, 4),
    card,
    article,
    quote,
    communityNote: pruneCommunityNote(raw.birdwatch_pivot),
    edited: Boolean(raw.isEdited),
    latest: raw.isStaleEdit && /^\d+$/.test(String(lastEdit)) && lastEdit !== raw.id_str ? String(lastEdit) : null,
    replies: count(raw.conversation_count),
    likes: count(raw.favorite_count),
  };
}

function withoutPictures(post) {
  if (!post || post.unavailable) return post;
  const { user, card, article, media } = post;
  return {
    ...post,
    user: { ...user, avatar: '' },
    media: [],
    mediaOnX: media.length > 0,
    card: card && { ...card, image: '', ...(card.choices ? { choices: card.choices.map((c) => ({ ...c, image: '' })) } : {}) },
    article: article && { ...article, image: '' },
    quote: withoutPictures(post.quote),
  };
}

const ratioOf = (m) => (m.w > 0 && m.h > 0 ? m.w / m.h : 16 / 9);
const growOf = (share) => String(Math.round(share * 10000));
const compositions = (n) => (
  n === 0 ? [[]] : Array.from({ length: n }, (_, i) => i + 1).flatMap((f) => compositions(n - f).map((r) => [f, ...r]))
);

function mediaLayout(items) {
  const rs = items.map(ratioOf);
  let best = null;
  for (const rows of compositions(rs.length)) {
    let idx = 0;
    const heights = rows.map((sz) => 1 / rs.slice(idx, (idx += sz)).reduce((a, b) => a + b, 0));
    const total = heights.reduce((a, b) => a + b, 0);
    const fit = Math.min(1, 0.85 / total);
    const cost = heights.reduce((a, h) => a + Math.log((fit * h) / 0.45) ** 2, 0)
      + 2 * Math.log(fit) ** 2
      + 0.1 * (rows.length - 1);
    if (!best || cost < best.cost) best = { cost, rows, heights, aspect: 1 / total };
  }
  return best;
}

function sized(src, name) {
  try {
    const u = new URL(src);
    if (u.protocol !== 'https:') return src;
    u.searchParams.set('name', name);
    return u.href;
  } catch {
    return src;
  }
}

function formatDuration(ms) {
  const t = Math.round((ms || 0) / 1000);
  const h = Math.floor(t / 3600);
  const m = Math.floor(t / 60) % 60;
  const s = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

const langAttr = (l) => (
  /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(l) && !/^(und|zxx|art|q[a-z]{2})$/i.test(l) ? l : null
);

function avatar(parent, u) {
  const cls = `${tc('avatar-img')}${u.square ? ' is-square' : ''}`;
  if (!u.avatar) {
    return parent.createSpan({ cls: `${cls} is-initial`, text: (Array.from(u.name || u.handle)[0] || '?').toUpperCase() });
  }
  const img = image(parent, u.avatar.replace('_normal.', '_x96.'), '', cls);
  img.addEventListener('error', () => {
    if (img.src !== u.avatar) img.src = u.avatar;
  }, { once: true });
  return img;
}

const badge = (parent, u) => {
  if (u.badge) icon(parent, 'badge', `${tc('badge')} is-${u.badge}`, lang.T.verified);
};

function renderSegments(parent, segs, linked) {
  for (const s of segs) {
    if (!s.href) parent.appendText(s.text);
    else if (linked) link(parent, s.href, tc('entity'), s.text);
    else parent.createSpan({ cls: tc('entity'), text: s.text });
  }
}

function renderText(parent, post, shown, linked) {
  const segs = visibleSegments(post.segments, shown);
  if (!segs.length && (!linked || !post.note)) return;
  const tx = div(parent, 'text', { attr: { dir: 'auto', lang: langAttr(post.lang) } });
  renderSegments(tx, segs, linked);
  if (post.note) {
    tx.appendText(linked ? '… ' : '…');
    if (linked) link(tx, post.url, tc('more'), lang.T.showMore);
  }
}

function renderMedia(parent, post, interactive, opts) {
  const items = post.media;
  const lay = mediaLayout(items);
  const box = div(parent, 'media');
  box.style.setProperty('--tc-aspect', lay.aspect.toFixed(4));
  if (post.sensitive && opts.blurSensitive) {
    box.addClass('is-sensitive');
    if (interactive) {
      const veil = makeButton(box, { cls: tc('veil'), text: lang.T.sensitive });
      veil.addEventListener('click', (e) => {
        e.preventDefault();
        box.removeClass('is-sensitive');
        veil.remove();
      });
    }
  }
  let idx = 0;
  lay.rows.forEach((sz, r) => {
    const rowEl = box.createDiv();
    rowEl.style.flexGrow = growOf(lay.heights[r]);
    for (const m of items.slice(idx, idx + sz)) {
      const play = interactive && opts.playInline && m.kind !== 'photo' && m.video;
      const cell = interactive && !play ? link(rowEl, m.href || post.url, '') : rowEl.createDiv();
      cell.style.flexGrow = growOf(ratioOf(m));
      image(cell, sized(m.src, items.length === 1 ? 'medium' : 'small'), m.alt);
      if (m.kind === 'photo') continue;
      cell.createSpan({ text: m.kind === 'gif' ? 'GIF' : formatDuration(m.duration) });
      if (!play) continue;
      icon(makeButton(cell, { cls: tc('play'), attr: { 'aria-label': lang.T.play } }), 'play');
      cell.addEventListener('click', (e) => {
        if (cell.querySelector('video')) return;
        e.preventDefault();
        cell.empty();
        const v = cell.createEl('video', { attr: { src: m.video, poster: m.src, playsinline: '', preload: 'auto' } });
        if (m.kind === 'gif') Object.assign(v, { loop: true, muted: true });
        else v.controls = true;
        v.play().catch(() => {
          v.controls = true;
        });
      });
    }
    idx += sz;
  });
}

function renderMediaLink(parent, post, linked) {
  const line = div(parent, 'text');
  if (linked) link(line, post.url, tc('entity'), lang.T.showMedia);
  else line.appendText(lang.T.showMedia);
  line.appendText(` · ${lang.T.offlineCard}`);
}

function renderEmbed(parent, kind, item, fallbackUrl, linked = true) {
  if (kind === 'preview' && item.kind === 'poll') {
    const box = div(parent, 'poll');
    const total = item.choices.reduce((a, c) => a + c.votes, 0);
    const top = Math.max(...item.choices.map((c) => c.votes));
    for (const c of item.choices) {
      const share = total ? Math.round((c.votes / total) * 100) : 0;
      const row = box.createDiv();
      if (item.final && total && c.votes === top) row.addClass('is-winner');
      row.createDiv().style.width = `${share}%`;
      if (c.image) image(row, sized(c.image, 'small'), '');
      row.createSpan({ text: c.label });
      row.createSpan({ text: `${share}%` });
    }
    box.createDiv({ text: lang.T.votes(formatNumber(total)) + (item.final ? ` · ${lang.T.final}` : '') });
    return;
  }
  const isArt = kind === 'article';
  const cls = `${tc('preview')} is-${isArt ? 'article' : item.kind}`;
  const href = isArt ? (item.id ? `https://x.com/i/article/${item.id}` : fallbackUrl) : item.href;
  const box = linked ? link(parent, href, cls) : parent.createDiv({ cls });
  if (item.image) {
    const med = box.createDiv();
    if ((isArt || item.kind === 'large') && item.w > 0 && item.h > 0) {
      med.style.setProperty('--tc-aspect', (item.w / item.h).toFixed(4));
    }
    image(med, isArt ? sized(item.image, 'medium') : item.image, '');
    if (!isArt && item.player) icon(med.createSpan(), 'play');
  }
  const body = box.createDiv();
  if (isArt || item.domain) body.createEl('small', { text: isArt ? lang.T.article : item.domain });
  if (item.title) body.createEl('strong', { text: item.title });
  const desc = isArt ? item.text : item.description;
  if (desc) body.createEl('p', { text: desc });
}

function renderAttachments(box, item, opts, interactive) {
  if (item.mediaOnX && opts.showMedia) renderMediaLink(box, item, interactive);
  if (interactive && item.media.length && opts.showMedia) renderMedia(box, item, true, opts);
  if (interactive && item.card && opts.showPreviews) renderEmbed(box, 'preview', item.card, item.url);
  if (item.article && opts.showPreviews) renderEmbed(box, 'article', item.article, item.url, interactive);
  if (!interactive && item.media.length && opts.showMedia) renderMedia(box, item, false, opts);
  if (interactive && item.quote && opts.showQuotes) renderQuote(box, item.quote, opts);
  if (item.communityNote && opts.showNotes) {
    const note = item.communityNote;
    const wrap = div(box, 'community-note');
    const title = interactive && note.href ? link(wrap, note.href, '') : wrap.createDiv();
    icon(title, 'people');
    title.appendText(note.title || lang.T.communityNote);
    renderSegments(wrap.createDiv({ attr: { dir: 'auto' } }), note.segments, interactive);
  }
}

function renderQuote(parent, q, opts) {
  if (q.unavailable) {
    parent.createDiv({ cls: `${tc('quote')} is-unavailable`, text: lang.T.quoteUnavailable });
    return;
  }
  const box = link(parent, q.url, tc('quote'));
  const hd = div(box, 'header');
  avatar(hd, q.user);
  hd.createEl('strong', { text: q.user.name });
  badge(hd, q.user);
  hd.createSpan({ text: `@${q.user.handle}` });
  renderText(box, q, { article: Boolean(q.article && opts.showPreviews) }, false);
  renderAttachments(box, q, opts, false);
}

function renderPost(host, post, opts) {
  host.empty();
  const { user: u } = post;
  const prof = u.handle ? profileUrl(u.handle) : post.url;
  const card = host.createEl('article', {
    cls: 'tweet-card',
    attr: { 'data-tweet-id': post.id, 'aria-label': `${u.name} @${u.handle}` },
  });
  const hd = div(card, 'header');
  avatar(link(hd, prof, ''), u);
  const au = hd.createDiv();
  const nm = link(au, prof, '');
  nm.createSpan({ text: u.name });
  badge(nm, u);
  if (u.handle) link(au, prof, '', `@${u.handle}`);
  icon(link(hd, post.url, ''), 'x', '', lang.T.viewOnX);
  if (post.replyTo.length && opts.showReplyTo) {
    const rep = div(card, 'reply', { text: `${lang.T.replyingTo} ` });
    post.replyTo.forEach((h, i) => {
      if (i) rep.appendText(' ');
      link(rep, profileUrl(h), tc('entity'), `@${h}`);
    });
  }
  renderText(card, post, {
    card: Boolean(post.card && opts.showPreviews),
    article: Boolean(post.article && opts.showPreviews),
    quote: Boolean(post.quote && opts.showQuotes),
  }, true);
  renderAttachments(card, post, opts, true);
  if (post.latest) link(card.createEl('small'), statusUrl(post.latest, u.handle), tc('entity'), lang.T.newerVersion);
  const ft = card.createEl('footer');
  const tm = link(ft, post.url, '');
  tm.createEl('time', {
    text: formatTime(post.created, opts.dateStyle === 'date') || lang.T.viewOnX,
    attr: { datetime: post.created || null },
  });
  if (post.edited) tm.appendText(` · ${lang.T.edited}`);
  if (!opts.showMetrics) return;
  const stats = ft.createDiv();
  for (const [k, v, lbl] of [['reply', post.replies, lang.T.replies], ['like', post.likes, lang.T.likes]]) {
    if (v == null) continue;
    const st = link(stats, post.url, `is-${k}`);
    st.setAttr('aria-label', `${lbl} ${v}`);
    icon(st, k);
    st.createSpan({ text: formatCount(v) });
  }
}

function renderLoading(host) {
  host.empty();
  const card = host.createEl('article', { cls: 'tweet-card tweet-card--loading' });
  markBusy(card);
  const hd = div(card, 'header');
  hd.createDiv({ cls: `${tc('skeleton')} is-avatar` });
  const au = hd.createDiv();
  for (const k of ['name', 'handle']) au.createDiv({ cls: `${tc('skeleton')} is-${k}` });
  icon(hd, 'x');
  skeletonLines(card);
}

function renderStatus(host, state, url, retry) {
  host.empty();
  const card = host.createEl('article', { cls: 'tweet-card tweet-card--status' });
  icon(card, 'x');
  const body = card.createDiv();
  const text = state === 'gone' ? lang.T.unavailable : state === 'offline' ? lang.T.offlineCard : lang.T.failed;
  body.createDiv({ text });
  const act = body.createDiv();
  link(act, url, '', lang.T.openOnX);
  retryButton(act, retry);
}

function shortText(_key, url) {
  let parts;
  try {
    parts = new URL(url).pathname.split('/').filter(Boolean);
  } catch {
    return '';
  }
  const idx = parts.findIndex((p) => /^status(es)?$/i.test(p));
  const h = cleanHandle(idx > 0 ? parts[idx - 1] : '');
  return h && !/^(i|web)$/i.test(h) ? `X @${h}` : '';
}

const provider = {
  id: 'x',
  minWidth: 280,
  match: postIdOf,
  valid: (d) => d?.v === SCHEMA,
  async fetch(ref, { signal } = {}) {
    const r = await fetchPost(ref.key, undefined, signal);
    return r.state === 'ok' ? { state: 'ok', data: r.post, partial: r.partial } : r;
  },
  render: (host, post, opts) => renderPost(host, opts.offline ? withoutPictures(post) : post, opts),
  renderLoading,
  renderStatus: (host, st, ref, retry) => renderStatus(host, st, ref.url, retry),
  shortText,
};

module.exports = {
  provider, SCHEMA, X_FETCH_BUDGET_MS, syndicationToken, fetchPost, emptyPost,
  visibleSegments, prunePost, compositions, mediaLayout, formatDuration, langAttr, renderPost,
};
