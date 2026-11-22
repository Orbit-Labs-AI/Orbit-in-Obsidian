'use strict';

const { lang, STRINGS } = require('../strings');
const { fetchable } = require('../policy');
const { cleanText, renderLinkCard, renderLinkLoading, renderLinkStatus } = require('../render');

const DATA = 1;
const MAX_BYTES = 512 * 1024;
const TTL = 7 * 24 * 3600e3;

function match(url) {
  if (!fetchable(url)) return null;
  const parsed = new URL(url);
  parsed.hash = '';
  return parsed.href;
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./i, ''); } catch (_) { return ''; }
}

function hostText(href) {
  let url;
  try { url = new URL(href); } catch (_) { return href; }
  const host = url.hostname.replace(/^www\./i, '');
  const segment = url.pathname.split('/').filter(Boolean).pop() || '';
  let tail = segment;
  try { tail = decodeURIComponent(segment); } catch (_) {}
  tail = cleanText(tail, 60);
  return tail ? `${host} › ${tail}` : host;
}

function decode(bytes, type) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  const label = /charset=["']?([\w-]+)/i.exec(type)?.[1] || /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] || 'utf-8';
  try { return new TextDecoder(label).decode(bytes); } catch (_) { return new TextDecoder('utf-8').decode(bytes); }
}

async function fetchPage(ref) {
  if (!fetchable(ref.key)) return { state: 'gone' };
  const { request, headersOf, isRefusal } = require('../fetch');
  const accept = lang.T === STRINGS.zh ? 'zh-CN,zh;q=0.9,en;q=0.8' : 'en;q=0.9,*;q=0.5';
  let response;
  try {
    response = await request(ref.key, {
      headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1', 'Accept-Language': accept },
      maxBytes: MAX_BYTES,
      truncate: true,
      validateUrl: fetchable,
    });
  } catch (error) {
    if (isRefusal(error)) return { state: 'refused', reason: error.message };
    throw error;
  }
  if (response.status === 404 || response.status === 410) return { state: 'gone' };
  if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
  const host = hostOf(ref.url);
  const type = headersOf(response)['content-type'] || '';
  if (!/text\/html|application\/xhtml\+xml/i.test(type)) return { state: 'ok', data: { v: DATA, site: host, title: '', text: '' } };
  const html = decode(new Uint8Array(response.arrayBuffer).subarray(0, MAX_BYTES), type);
  const bodyStart = html.search(/<body[\s>]/i);
  const headEnd = html.search(/<\/head\s*>/i);
  const cut = bodyStart >= 0 ? bodyStart : headEnd;
  const doc = new DOMParser().parseFromString(cut >= 0 ? html.slice(0, cut) : html, 'text/html');
  const metaValues = new Map();
  for (const el of doc.querySelectorAll('meta')) {
    const content = el.getAttribute('content');
    if (!content || !content.trim()) continue;
    for (const attr of ['property', 'name', 'itemprop']) {
      const rawKey = el.getAttribute(attr);
      if (!rawKey) continue;
      const key = rawKey.trim().toLowerCase();
      if (key && !metaValues.has(key)) metaValues.set(key, content);
    }
  }
  const meta = (...names) => {
    for (const name of names) {
      const value = metaValues.get(name.toLowerCase());
      if (value) return value;
    }
    return '';
  };
  return {
    state: 'ok',
    data: {
      v: DATA,
      site: cleanText(meta('og:site_name') || host, 80),
      title: cleanText(meta('og:title', 'twitter:title') || doc.title, 200),
      text: cleanText(meta('og:description', 'twitter:description', 'description'), 400),
    },
  };
}

function frame(ref, data) {
  return { provider: 'web', icon: 'globe', site: data?.site || hostOf(ref.url), title: data?.title || hostText(ref.url), text: data?.text, url: ref.url };
}

const provider = {
  id: 'web',
  minWidth: 240,
  match,
  valid: (data) => data?.v === DATA,
  ttl: () => TTL,
  fetch: fetchPage,
  render: (host, data, settings, ref) => renderLinkCard(host, frame(ref, data)),
  renderLoading: (host, ref) => renderLinkLoading(host, frame(ref)),
  renderStatus: (host, state, ref, retry) => renderLinkStatus(host, state, frame(ref), retry),
  shortText: (key, url) => hostText(url),
};

module.exports = { provider };
