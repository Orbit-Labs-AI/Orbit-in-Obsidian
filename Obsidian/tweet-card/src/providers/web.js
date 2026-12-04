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
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function hostText(href) {
  let parsed;
  try {
    parsed = new URL(href);
  } catch {
    return href;
  }
  const host = parsed.hostname.replace(/^www\./i, '');
  const seg = parsed.pathname.split('/').filter(Boolean).pop() || '';
  let tail = seg;
  try {
    tail = decodeURIComponent(seg);
  } catch {}
  const cleaned = cleanText(tail, 60);
  return cleaned ? `${host} › ${cleaned}` : host;
}

function decode(bytes, type) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  const label = /charset=["']?([\w-]+)/i.exec(type)?.[1]
    || /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1]
    || 'utf-8';
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

async function fetchPage(ref) {
  if (!fetchable(ref.key)) return { state: 'gone' };
  const { request, headersOf, isRefusal } = require('../fetch');
  let res;
  try {
    res = await request(ref.key, {
      headers: {
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
        'Accept-Language': lang.T === STRINGS.zh ? 'zh-CN,zh;q=0.9,en;q=0.8' : 'en;q=0.9,*;q=0.5',
      },
      maxBytes: MAX_BYTES,
      truncate: true,
      stopAtHead: true,
      validateUrl: fetchable,
    });
  } catch (err) {
    if (isRefusal(err)) return { state: 'refused', reason: err.message };
    throw err;
  }
  if (res.status === 404 || res.status === 410) return { state: 'gone' };
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  const host = hostOf(ref.url);
  const type = headersOf(res)['content-type'] || '';
  if (!/text\/html|application\/xhtml\+xml/i.test(type)) {
    return { state: 'ok', data: { v: DATA, site: host, title: '', text: '' } };
  }
  const html = decode(new Uint8Array(res.arrayBuffer).subarray(0, MAX_BYTES), type);
  const bodyIdx = html.search(/<body[\s>]/i);
  const headIdx = html.search(/<\/head\s*>/i);
  const cut = bodyIdx >= 0 ? bodyIdx : headIdx;
  const doc = new DOMParser().parseFromString(cut >= 0 ? html.slice(0, cut) : html, 'text/html');
  const values = new Map();
  for (const el of doc.querySelectorAll('meta')) {
    const content = el.getAttribute('content');
    if (!content?.trim()) continue;
    for (const attr of ['property', 'name', 'itemprop']) {
      const key = el.getAttribute(attr)?.trim().toLowerCase();
      if (key && !values.has(key)) values.set(key, content);
    }
  }
  const meta = (...names) => names.map((name) => values.get(name)).find(Boolean) || '';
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
  return {
    provider: 'web',
    icon: 'globe',
    site: data?.site || hostOf(ref.url),
    title: data?.title || hostText(ref.url),
    text: data?.text,
    url: ref.url,
  };
}

const provider = {
  id: 'web',
  minWidth: 240,
  match,
  valid: (data) => data?.v === DATA,
  ttl: () => TTL,
  fetch: fetchPage,
  render: (host, data, _settings, ref) => renderLinkCard(host, frame(ref, data)),
  renderLoading: (host, ref) => renderLinkLoading(host, frame(ref)),
  renderStatus: (host, state, ref, retry) => renderLinkStatus(host, state, frame(ref), retry),
  shortText: (_key, url) => hostText(url),
};

module.exports = { provider };
