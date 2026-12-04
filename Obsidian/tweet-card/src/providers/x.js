'use strict';

const { lang } = require('../strings');
const { safeUrl, postIdOf } = require('../links');
const { icon, link, image, formatCount, formatNumber, formatTime, cleanText } = require('../render');

const SCHEMA = 2;
const X_FETCH_BUDGET_MS = 15e3;
const IMAGE_HOSTS = ['pbs.twimg.com', 'abs.twimg.com'];
const VIDEO_HOSTS = ['video.twimg.com'];
const X_HOSTS = ['x.com', 'twitter.com'];
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

const cleanHandle = (value) => {
  const s = String(value || '').trim().replace(/^@/, '');
  return /^[A-Za-z0-9_]{1,30}$/.test(s) ? s : '';
};
const statusUrl = (id, handle) => `https://x.com/${handle || 'i'}/status/${id}`;
const profileUrl = (handle) => `https://x.com/${handle}`;
const syndicationToken = (id) => ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
const decodeText = (text) => text.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]);
const count = (value) => (typeof value === 'number' && value >= 0 ? value : null);
const unwrap = (raw) => (raw?.__typename === 'TweetWithVisibilityResults' && raw.tweet ? raw.tweet : raw);
const badgeOf = (user) => (
  user.verified_type === 'Business' ? 'gold'
    : user.verified_type === 'Government' ? 'gray'
    : user.is_blue_verified || user.verified ? 'blue' : ''
);
const emptyPost = (id, url) => ({
  v: SCHEMA, id, url, lang: '', created: '',
  user: { name: '', handle: '', avatar: '', square: false, badge: '' },
  replyTo: [], segments: [], note: false, sensitive: false, media: [],
  card: null, article: null, quote: null, communityNote: null,
  edited: false, latest: null, replies: null, likes: null,
});

async function fetchPost(id, deadlineAt = Date.now() + X_FETCH_BUDGET_MS) {
  const { fixedHostRequest, jsonOf } = require('../fetch');
  const res = await fixedHostRequest(
    `https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${syndicationToken(id)}`,
    { timeout: deadlineAt - Date.now() },
  );
  if (res.status === 404) return { state: 'gone' };
  const raw = unwrap(res.status === 200 ? jsonOf(res) : null);
  if (raw?.__typename === 'TweetTombstone' || raw?.tombstone) return { state: 'gone' };
  if (raw?.id_str && raw.user) return { state: 'ok', post: prunePost(raw) };
  const fallback = await fetchOEmbed(id, deadlineAt).catch(() => null);
  if (fallback) return fallback;
  throw new Error(`syndication HTTP ${res.status}`);
}

async function fetchOEmbed(id, deadlineAt) {
  const { fixedHostRequest, jsonOf } = require('../fetch');
  const res = await fixedHostRequest(
    `https://publish.x.com/oembed?omit_script=1&dnt=true&url=${encodeURIComponent(statusUrl(id))}`,
    { timeout: deadlineAt - Date.now() },
  );
  if (res.status === 404) return { state: 'gone' };
  const data = res.status === 200 ? jsonOf(res) : null;
  if (!data || typeof data.html !== 'string') return null;
  const doc = new DOMParser().parseFromString(data.html, 'text/html');
  const p = doc.querySelector('blockquote p');
  if (!p) return null;
  p.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  p.querySelectorAll('a').forEach((a) => {
    if (/^pic\.(twitter|x)\.com\//i.test(a.textContent.trim())) a.remove();
  });
  const links = doc.querySelectorAll('blockquote > a');
  const dt = links.length ? new Date(links[links.length - 1].textContent) : null;
  const handle = cleanHandle(/\/([^/?#]+)\/?$/.exec(String(data.author_url || ''))?.[1]);
  const post = Object.assign(emptyPost(id, safeUrl(data.url, X_HOSTS) || statusUrl(id)), {
    lang: p.getAttribute('lang') || '',
    created: dt && !isNaN(dt)
      ? `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
      : '',
    user: { name: cleanText(data.author_name || handle, 100), handle, avatar: '', square: false, badge: '' },
    segments: [{ text: p.textContent.replace(/[ \t]+\n/g, '\n').trim() }],
  });
  return { state: 'ok', post, partial: true };
}

function splitAtMarks(marks, start, end, plain, linked) {
  const segs = [];
  let cursor = start;
  for (const mark of marks.sort((a, b) => a.from - b.from)) {
    if (mark.from < cursor || !mark.href) continue;
    if (mark.from > cursor) segs.push({ text: plain(cursor, mark.from) });
    segs.push(linked(mark));
    cursor = mark.to;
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
  const collect = (list, accept) => {
    for (const e of list || []) {
      const [from, to] = e.indices || [];
      if (!(from >= start && to <= end && from < to)) continue;
      const mark = accept(e, chars.slice(from, to).join(''));
      if (mark) marks.push(Object.assign(mark, { from, to }));
    }
  };
  collect(ent.urls, (e, slice) => slice === e.url && {
    text: e.display_url || e.expanded_url || e.url,
    href: safeUrl(e.expanded_url) || safeUrl(e.url),
    hidden: hidden(e),
  });
  collect(ent.user_mentions, (e, slice) => slice.slice(1).toLowerCase() === String(e.screen_name).toLowerCase() && {
    text: slice, href: profileUrl(e.screen_name),
  });
  collect(ent.hashtags, (e, slice) => slice.slice(1) === e.text && {
    text: slice, href: `https://x.com/hashtag/${encodeURIComponent(e.text)}`,
  });
  collect(ent.symbols, (e, slice) => slice.slice(1) === e.text && {
    text: slice, href: `https://x.com/search?q=%24${encodeURIComponent(e.text)}`,
  });
  const segs = splitAtMarks(
    marks, start, end,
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
  const info = item.original_info || {};
  const kind = item.type === 'photo' ? 'photo' : item.type === 'animated_gif' ? 'gif' : 'video';
  const m = {
    kind,
    src: safeUrl(item.media_url_https, IMAGE_HOSTS),
    href: safeUrl(item.expanded_url, X_HOSTS),
    alt: String(item.ext_alt_text || ''),
    w: info.width || 0,
    h: info.height || 0,
  };
  if (!m.src) return null;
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
    const choices = [];
    for (let i = 1; i <= Number(poll[1]); i += 1) {
      choices.push({
        label: cleanText(str(`choice${i}_label`), 120),
        votes: Number(str(`choice${i}_count`)) || 0,
        image: safeUrl(imgOf(`choice${i}_image`)?.url, IMAGE_HOSTS) || '',
      });
    }
    return { kind: 'poll', choices, final: vals.counts_are_final?.boolean_value === true };
  }
  if (!/(^|:)(summary|summary_large_image|player)$/.test(name)) return null;
  const large = /summary_large_image|player/.test(name);
  const ks = ['photo_image_full_size_large', 'summary_photo_image_large', 'player_image_large', 'thumbnail_image_large', 'thumbnail_image'];
  const img = (large ? ks : [ks[3], ks[4], ks[1], ks[0]]).map(imgOf).find((v) => v?.url) || {};
  const href = safeUrl(urls.find((u) => u.url === card.url)?.expanded_url) || safeUrl(card.url);
  if (!href) return null;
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
  const edge = (c) => !c || /[\s\p{P}\p{S}]/u.test(c);
  const isLink = (b, sl, a) => /^[\p{L}\p{N}]\S*$/u.test(sl) && /[./]/.test(sl) && edge(b) && edge(a);
  const marks = [];
  for (const e of sub.entities || []) {
    const href = safeUrl(e.ref?.url?.url);
    const { fromIndex: from, toIndex: to } = e;
    if (!href || !(from >= 0 && to > from)) continue;
    if (to <= text.length && isLink(Array.from(text.slice(0, from)).pop(), text.slice(from, to), Array.from(text.slice(to, to + 2))[0])) {
      marks.push({ from, to, href });
    } else if (to <= pts.length && isLink(pts[from - 1], pts.slice(from, to).join(''), pts[to])) {
      marks.push({ from: pts.slice(0, from).join('').length, to: pts.slice(0, to).join('').length, href });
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
  const post = emptyPost(raw.id_str, statusUrl(raw.id_str, handle));
  const qRaw = !quoted && unwrap(raw.quoted_tweet);
  post.quote = qRaw ? (qRaw.user && qRaw.id_str ? prunePost(qRaw, true) : { unavailable: true }) : null;
  post.card = !quoted && raw.card ? pruneCard(raw.card, ent.urls || []) : null;
  post.article = pruneArticle(raw.article);
  post.communityNote = pruneCommunityNote(raw.birdwatch_pivot);
  const hidden = (e) => {
    const t = String(e.expanded_url || '');
    if (post.card && post.card.kind !== 'poll' && e.url === raw.card.url) return 'card';
    if (post.quote?.id && t.includes(`/status/${post.quote.id}`)) return 'quote';
    if (post.article?.id && t.includes(`/i/article/${post.article.id}`)) return 'article';
    return '';
  };
  const start = Array.isArray(raw.display_text_range) ? raw.display_text_range[0] : 0;
  post.replyTo = (ent.user_mentions || [])
    .filter((m) => m.indices?.[1] <= start)
    .map((m) => cleanHandle(m.screen_name))
    .filter(Boolean);
  if (!post.replyTo.length && raw.in_reply_to_screen_name && start > 0) {
    const rh = cleanHandle(raw.in_reply_to_screen_name);
    if (rh) post.replyTo.push(rh);
  }
  const edits = raw.edit_control?.edit_tweet_ids || [];
  const lastEdit = edits[edits.length - 1];
  return Object.assign(post, {
    lang: raw.lang || '',
    created: raw.created_at || '',
    user: {
      name: cleanText(user.name || handle, 100),
      handle,
      avatar: safeUrl(user.profile_image_url_https, IMAGE_HOSTS) || '',
      square: user.profile_image_shape === 'Square',
      badge: badgeOf(user),
    },
    segments: textSegments(raw, hidden),
    note: Boolean(raw.note_tweet),
    sensitive: Boolean(raw.possibly_sensitive),
    media: (raw.mediaDetails || []).map(pruneMedia).filter(Boolean).slice(0, 4),
    edited: Boolean(raw.isEdited),
    latest: raw.isStaleEdit && /^\d+$/.test(String(lastEdit)) && lastEdit !== raw.id_str ? String(lastEdit) : null,
    replies: count(raw.conversation_count),
    likes: count(raw.favorite_count),
  });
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
    const heights = rows.map((sz) => {
      const sum = rs.slice(idx, idx + sz).reduce((a, b) => a + b, 0);
      idx += sz;
      return 1 / sum;
    });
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

const langAttr = (l) => (/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(l) && !/^(und|zxx|art|q[a-z]{2})$/i.test(l) ? l : null);

function avatar(parent, u) {
  const cls = `tweet-card__avatar-img${u.square ? ' is-square' : ''}`;
  if (!u.avatar) {
    return parent.createSpan({ cls: `${cls} is-initial`, text: (Array.from(u.name || u.handle)[0] || '?').toUpperCase() });
  }
  const img = image(parent, u.avatar.replace('_normal.', '_x96.'), '', cls);
  img.addEventListener('error', () => { if (img.src !== u.avatar) img.src = u.avatar; }, { once: true });
  return img;
}

const badge = (parent, u) => {
  if (u.badge) icon(parent, 'badge', `tweet-card__badge tweet-card__badge--${u.badge}`, lang.T.verified);
};

function renderSegments(parent, segs, linked) {
  for (const s of segs) {
    if (!s.href) parent.appendText(s.text);
    else if (linked) link(parent, s.href, 'tweet-card__entity', s.text);
    else parent.createSpan({ cls: 'tweet-card__entity', text: s.text });
  }
}

function renderMedia(parent, post, interactive, opts) {
  const items = post.media;
  const lay = mediaLayout(items);
  const box = parent.createDiv({ cls: 'tweet-card__media' });
  box.style.setProperty('--tc-aspect', lay.aspect.toFixed(4));
  if (post.sensitive && opts.blurSensitive) {
    box.addClass('is-sensitive');
    if (interactive) {
      const veil = box.createEl('button', { cls: 'tweet-card__veil', text: lang.T.sensitive });
      veil.addEventListener('click', (e) => {
        e.preventDefault();
        box.removeClass('is-sensitive');
        veil.remove();
      });
    }
  }
  let idx = 0;
  lay.rows.forEach((sz, r) => {
    const rowEl = box.createDiv({ cls: 'tweet-card__media-row' });
    rowEl.style.flexGrow = growOf(lay.heights[r]);
    for (const m of items.slice(idx, idx + sz)) {
      const play = interactive && opts.playInline && m.kind !== 'photo' && m.video;
      const cell = interactive && !play
        ? link(rowEl, m.href || post.url, 'tweet-card__media-item')
        : rowEl.createDiv({ cls: 'tweet-card__media-item' });
      cell.addClass(`tweet-card__media-item--${m.kind}`);
      cell.style.flexGrow = growOf(ratioOf(m));
      image(cell, sized(m.src, items.length === 1 ? 'medium' : 'small'), m.alt);
      if (m.kind === 'photo') continue;
      cell.createSpan({ cls: 'tweet-card__media-tag', text: m.kind === 'gif' ? 'GIF' : formatDuration(m.duration) });
      if (!play) continue;
      icon(cell.createEl('button', { cls: 'tweet-card__play', attr: { 'aria-label': lang.T.play } }), 'play');
      cell.addEventListener('click', (e) => {
        if (cell.querySelector('video')) return;
        e.preventDefault();
        cell.empty();
        const v = cell.createEl('video', { attr: { src: m.video, poster: m.src, playsinline: '', preload: 'auto' } });
        if (m.kind === 'gif') {
          v.loop = true;
          v.muted = true;
        } else {
          v.controls = true;
        }
        v.play().catch(() => { v.controls = true; });
      });
    }
    idx += sz;
  });
}

function renderEmbed(parent, kind, item, fallbackUrl, linked = true) {
  if (kind === 'preview' && item.kind === 'poll') {
    const box = parent.createDiv({ cls: 'tweet-card__poll' });
    const total = item.choices.reduce((a, c) => a + c.votes, 0);
    const top = Math.max(...item.choices.map((c) => c.votes));
    for (const c of item.choices) {
      const share = total ? Math.round((c.votes / total) * 100) : 0;
      const row = box.createDiv({ cls: 'tweet-card__poll-row' });
      if (item.final && total && c.votes === top) row.addClass('is-winner');
      row.createDiv({ cls: 'tweet-card__poll-bar' }).style.width = `${share}%`;
      if (c.image) image(row, sized(c.image, 'small'), '', 'tweet-card__poll-image');
      row.createSpan({ cls: 'tweet-card__poll-label', text: c.label });
      row.createSpan({ cls: 'tweet-card__poll-share', text: `${share}%` });
    }
    box.createDiv({ cls: 'tweet-card__poll-meta', text: lang.T.votes(formatNumber(total)) + (item.final ? ` · ${lang.T.final}` : '') });
    return;
  }
  const isArt = kind === 'article';
  const pre = isArt ? 'article' : 'preview';
  const cls = isArt ? 'tweet-card__article' : `tweet-card__preview tweet-card__preview--${item.kind}`;
  const href = isArt ? (item.id ? `https://x.com/i/article/${item.id}` : fallbackUrl) : item.href;
  const box = linked ? link(parent, href, cls) : parent.createDiv({ cls });
  if (item.image) {
    const med = box.createDiv({ cls: `tweet-card__${pre}-media` });
    if ((isArt || item.kind === 'large') && item.w > 0 && item.h > 0) {
      med.style.setProperty('--tc-aspect', (item.w / item.h).toFixed(4));
    }
    image(med, isArt ? sized(item.image, 'medium') : item.image, '');
    if (!isArt && item.player) icon(med.createSpan({ cls: 'tweet-card__preview-play' }), 'play');
  }
  const body = box.createDiv({ cls: `tweet-card__${pre}-body` });
  if (isArt) body.createDiv({ cls: 'tweet-card__article-label', text: lang.T.article });
  else if (item.domain) body.createDiv({ cls: 'tweet-card__preview-domain', text: item.domain });
  if (item.title) body.createDiv({ cls: `tweet-card__${pre}-title`, text: item.title });
  const desc = isArt ? item.text : item.description;
  if (desc) body.createDiv({ cls: `tweet-card__${pre}-text`, text: desc });
}

function renderNote(parent, note, linked) {
  const box = parent.createDiv({ cls: 'tweet-card__community-note' });
  const title = linked && note.href
    ? link(box, note.href, 'tweet-card__community-note-title')
    : box.createDiv({ cls: 'tweet-card__community-note-title' });
  icon(title, 'people');
  title.appendText(note.title || lang.T.communityNote);
  renderSegments(box.createDiv({ cls: 'tweet-card__community-note-text', attr: { dir: 'auto' } }), note.segments, linked);
}

function renderAttachments(box, item, opts, interactive) {
  if (interactive && item.media.length && opts.showMedia) renderMedia(box, item, true, opts);
  if (interactive && item.card && opts.showPreviews) renderEmbed(box, 'preview', item.card, item.url);
  if (item.article && opts.showPreviews) renderEmbed(box, 'article', item.article, item.url, interactive);
  if (!interactive && item.media.length && opts.showMedia) renderMedia(box, item, false, opts);
  if (interactive && item.quote && opts.showQuotes) renderQuote(box, item.quote, opts);
  if (item.communityNote && opts.showNotes) renderNote(box, item.communityNote, interactive);
}

function renderQuote(parent, q, opts) {
  if (q.unavailable) {
    parent.createDiv({ cls: 'tweet-card__quote is-unavailable', text: lang.T.quoteUnavailable });
    return;
  }
  const box = link(parent, q.url, 'tweet-card__quote');
  const hd = box.createDiv({ cls: 'tweet-card__quote-header' });
  avatar(hd, q.user);
  hd.createSpan({ cls: 'tweet-card__quote-name', text: q.user.name });
  badge(hd, q.user);
  hd.createSpan({ cls: 'tweet-card__quote-handle', text: `@${q.user.handle}` });
  const segs = visibleSegments(q.segments, { article: Boolean(q.article && opts.showPreviews) });
  if (segs.length) {
    const tx = box.createDiv({ cls: 'tweet-card__quote-text', attr: { dir: 'auto', lang: langAttr(q.lang) } });
    renderSegments(tx, segs, false);
    if (q.note) tx.appendText('…');
  }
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
  const hd = card.createDiv({ cls: 'tweet-card__header' });
  avatar(link(hd, prof, 'tweet-card__avatar'), u);
  const au = hd.createDiv({ cls: 'tweet-card__author' });
  const nm = link(au, prof, 'tweet-card__name');
  nm.createSpan({ cls: 'tweet-card__name-text', text: u.name });
  badge(nm, u);
  if (u.handle) link(au, prof, 'tweet-card__handle', `@${u.handle}`);
  icon(link(hd, post.url, 'tweet-card__logo'), 'x', '', lang.T.viewOnX);
  if (post.replyTo.length && opts.showReplyTo) {
    const rep = card.createDiv({ cls: 'tweet-card__reply', text: `${lang.T.replyingTo} ` });
    post.replyTo.forEach((h, i) => {
      if (i) rep.appendText(' ');
      link(rep, profileUrl(h), 'tweet-card__entity', `@${h}`);
    });
  }
  const segs = visibleSegments(post.segments, {
    card: Boolean(post.card && opts.showPreviews),
    article: Boolean(post.article && opts.showPreviews),
    quote: Boolean(post.quote && opts.showQuotes),
  });
  if (segs.length || post.note) {
    const tx = card.createDiv({ cls: 'tweet-card__text', attr: { dir: 'auto', lang: langAttr(post.lang) } });
    renderSegments(tx, segs, true);
    if (post.note) {
      tx.appendText('… ');
      link(tx, post.url, 'tweet-card__more', lang.T.showMore);
    }
  }
  renderAttachments(card, post, opts, true);
  if (post.latest) {
    link(card.createDiv({ cls: 'tweet-card__notice' }), statusUrl(post.latest, u.handle), 'tweet-card__entity', lang.T.newerVersion);
  }
  const ft = card.createDiv({ cls: 'tweet-card__footer' });
  const tm = link(ft, post.url, 'tweet-card__time');
  tm.createEl('time', { text: formatTime(post.created, opts.dateStyle === 'date') || lang.T.viewOnX, attr: { datetime: post.created || null } });
  if (post.edited) tm.appendText(` · ${lang.T.edited}`);
  if (!opts.showMetrics) return;
  const stats = ft.createDiv({ cls: 'tweet-card__stats' });
  for (const [k, v, lbl] of [['reply', post.replies, lang.T.replies], ['like', post.likes, lang.T.likes]]) {
    if (v == null) continue;
    const st = link(stats, post.url, `tweet-card__stat tweet-card__stat--${k}`);
    st.setAttr('aria-label', `${lbl} ${v}`);
    icon(st, k);
    st.createSpan({ text: formatCount(v) });
  }
}

function renderLoading(host) {
  host.empty();
  const card = host.createEl('article', { cls: 'tweet-card tweet-card--loading', attr: { 'aria-busy': 'true' } });
  const hd = card.createDiv({ cls: 'tweet-card__header' });
  hd.createDiv({ cls: 'tweet-card__skeleton tweet-card__skeleton--avatar' });
  const au = hd.createDiv({ cls: 'tweet-card__author' });
  for (const cls of ['name', 'handle']) au.createDiv({ cls: `tweet-card__skeleton tweet-card__skeleton--${cls}` });
  icon(hd, 'x', 'tweet-card__logo');
  for (const extra of ['', ' is-short']) card.createDiv({ cls: `tweet-card__skeleton tweet-card__skeleton--line${extra}` });
}

function renderStatus(host, state, url, retry) {
  host.empty();
  const card = host.createEl('article', { cls: `tweet-card tweet-card--status tweet-card--${state}` });
  icon(card, 'x', 'tweet-card__status-logo');
  const body = card.createDiv({ cls: 'tweet-card__status-body' });
  body.createDiv({
    cls: 'tweet-card__status-text',
    text: state === 'gone' ? lang.T.unavailable : state === 'offline' ? lang.T.offlineCard : lang.T.failed,
  });
  const act = body.createDiv({ cls: 'tweet-card__status-actions' });
  link(act, url, 'tweet-card__status-link', lang.T.openOnX);
  if (retry) {
    act.createEl('button', { cls: 'tweet-card__retry', text: lang.T.retry }).addEventListener('click', (e) => {
      e.preventDefault();
      retry();
    });
  }
}

function shortText(_key, url) {
  let parts;
  try { parts = new URL(url).pathname.split('/').filter(Boolean); } catch { return ''; }
  const idx = parts.findIndex((p) => /^status(es)?$/i.test(p));
  const h = cleanHandle(idx > 0 ? parts[idx - 1] : '');
  return h && !/^(i|web)$/i.test(h) ? `X @${h}` : '';
}

const provider = {
  id: 'x',
  minWidth: 280,
  match: postIdOf,
  valid: (d) => d?.v === SCHEMA,
  async fetch(ref) {
    const r = await fetchPost(ref.key);
    return r.state === 'ok' ? { state: 'ok', data: r.post, partial: r.partial } : r;
  },
  render: renderPost,
  renderLoading,
  renderStatus: (host, st, ref, retry) => renderStatus(host, st, ref.url, retry),
  shortText,
};

module.exports = {
  provider, SCHEMA, X_FETCH_BUDGET_MS, syndicationToken, fetchPost, emptyPost,
  visibleSegments, prunePost, compositions, mediaLayout, formatDuration, langAttr, renderPost,
};
