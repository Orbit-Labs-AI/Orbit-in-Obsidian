'use strict';

// DOM helpers shared by every card, the frame of link cards, number and date formats, and the card style on each
// window's body.

const { setIcon } = require('obsidian');
const { lang } = require('./strings');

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

// setLanguage only keeps a locale Intl accepts.
function formatCount(value) {
  return new Intl.NumberFormat(lang.locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

function formatTime(iso, dateOnly) {
  const date = new Date(iso);
  if (!iso || isNaN(date)) return '';
  const day = { year: 'numeric', month: 'short', day: 'numeric' };
  // A bare date (oEmbed fallback) is shown without a time.
  const bare = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const options = bare ? { ...day, timeZone: 'UTC' } : dateOnly ? day : { ...day, hour: 'numeric', minute: '2-digit' };
  return new Intl.DateTimeFormat(lang.locale, options).format(date);
}

/* ---------- Link cards ---------- */

// Text from another site, made safe to show: control, bidirectional-override and zero-width characters go, runs of
// whitespace become one space, and the text is cut at `max` characters.
function cleanText(value, max) {
  const text = String(value ?? '').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ').trim();
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text;
}

// Every card that is not an X post uses the tweet card's box (class `tweet-card`, so size, colours and density apply)
// with a site line, a title linked to the page, an optional description and a meta line. `card`: { provider, icon,
// site, title, text, state: { kind, label }, meta: [text], url }. Text only, never HTML; `url` has passed safeUrl.
function linkCardBox(host, card, extra) {
  host.empty();
  const box = host.createEl('article', { cls: `tweet-card link-card link-card--${card.provider}${extra ? ` ${extra}` : ''}` });
  const site = box.createDiv({ cls: 'link-card__site' });
  setIcon(site.createSpan({ cls: 'link-card__site-icon' }), card.icon || 'globe');
  site.createSpan({ cls: 'link-card__site-name', text: card.site });
  return box;
}

function renderLinkCard(host, card) {
  const box = linkCardBox(host, card);
  link(box, card.url, 'link-card__title', card.title);
  if (card.text) box.createDiv({ cls: 'link-card__text', text: card.text, attr: { dir: 'auto' } });
  const meta = (card.meta || []).filter(Boolean);
  if (!card.state && !meta.length) return;
  const row = box.createDiv({ cls: 'link-card__meta' });
  if (card.state) row.createSpan({ cls: `link-card__state is-${card.state.kind}`, text: card.state.label });
  for (const item of meta) row.createSpan({ text: item });
}

function renderLinkLoading(host, card) {
  const box = linkCardBox(host, card, 'tweet-card--loading');
  box.setAttr('aria-busy', 'true');
  box.createDiv({ cls: 'tweet-card__skeleton tweet-card__skeleton--line' });
  box.createDiv({ cls: 'tweet-card__skeleton tweet-card__skeleton--line is-short' });
}

// Unavailable, failed, offline, or (GitHub) waiting for a connection: the link's short text stays the title.
function renderLinkStatus(host, state, card, retry) {
  const box = linkCardBox(host, card, `link-card--status is-${state}`);
  link(box, card.url, 'link-card__title', card.title);
  const T = lang.T;
  const text = { gone: T.linkUnavailable, offline: T.offlineCard, connect: T.connectGitHub }[state] || T.linkFailed;
  const row = box.createDiv({ cls: 'link-card__meta' });
  row.createSpan({ cls: 'link-card__status-text', text });
  if (!retry) return;
  row.createEl('button', { cls: 'tweet-card__retry', text: T.retry }).addEventListener('click', (event) => {
    event.preventDefault();
    retry();
  });
}

/* ---------- Card width ---------- */

// A card's own width (`|480` in its link) on its host, never below what its kind needs to stay readable; without one
// the card takes the default width of the settings. The column stays the upper limit (width: 100% in styles.css).
function setCardWidth(host, width, min) {
  if (width) host.style.setProperty('--tweet-card-width', `${Math.max(width, min)}px`);
  else host.style.removeProperty('--tweet-card-width');
}

// The widths a card may take where it stands, { min, max, now }: from its kind's minimum (or the column, when that is
// narrower) to the width of the note's text column, and the width it has now. Read once per drag or menu, never per
// pointer move.
function widthRange(host) {
  const minWidth = host.orbitCard?.ref?.provider?.minWidth || 240;
  const parent = host.parentElement;
  const win = host.ownerDocument?.defaultView || (typeof window !== 'undefined' ? window : null);
  const style = parent && win?.getComputedStyle ? win.getComputedStyle(parent) : null;
  const pad = (parseFloat(style?.paddingLeft) || 0) + (parseFloat(style?.paddingRight) || 0);
  const rawMax = parent ? Math.floor((parent.clientWidth || 0) - pad) : 0;
  const measuredNow = Math.round(host.getBoundingClientRect?.().width || 0) || host.orbitCard?.width || minWidth;
  const max = rawMax > 0 ? rawMax : Math.max(minWidth, measuredNow);
  return { min: Math.min(minWidth, max), max, now: measuredNow };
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

module.exports = {
  ICONS, icon, link, image, formatCount, formatTime, cleanText, renderLinkCard, renderLinkLoading, renderLinkStatus,
  setCardWidth, widthRange, applyStyle,
};
