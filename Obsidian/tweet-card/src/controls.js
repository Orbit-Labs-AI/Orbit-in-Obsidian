'use strict';

const { Notice, setIcon } = require('obsidian');
const { lang } = require('./strings');
const { setCardWidth, widthRange } = require('./render');
const { resizable, refusal, resizeCard, openMenu } = require('./menu');

const DEAD_ZONE = 3;

const own = (host, cls) => Array.from(host.children || []).filter((el) => el.classList?.contains(cls));

function stop(event) {
  event.preventDefault();
  event.stopPropagation();
}

function addControls(plugin, host) {
  if (!own(host, 'tweet-card-menu').length) {
    const button = host.createEl('button', {
      cls: 'tweet-card-menu clickable-icon',
      attr: { type: 'button', 'aria-label': lang.T.cardMenu },
    });
    setIcon(button, 'more-horizontal');
  }
  const handles = own(host, 'tweet-card-resize');
  if (!resizable(host) || refusal(plugin, host)) {
    for (const handle of handles) handle.remove();
    return;
  }
  if (!handles.length) {
    for (const edge of ['start', 'end']) {
      host.createDiv({
        cls: `tweet-card-resize mod-${edge}`,
        attr: { 'aria-hidden': 'true' },
      });
    }
  }
}

function listen(plugin, doc) {
  if (plugin.listening.has(doc)) return;
  const added = [];
  const on = (type, fn) => {
    const listener = (event) => {
      const host = typeof event.target?.closest === 'function' ? event.target.closest('.tweet-card-host') : null;
      if (host?.orbitCard) fn(event, host);
    };
    doc.addEventListener(type, listener, { capture: true });
    added.push([type, listener]);
  };
  plugin.listening.set(doc, () => {
    for (const [type, listener] of added) doc.removeEventListener(type, listener, { capture: true });
  });
  on('pointerdown', (event, host) => {
    const handle = event.target.closest('.tweet-card-resize');
    if (handle) startResize(plugin, event, host, handle);
  });
  on('dblclick', (event, host) => {
    if (!event.target.closest('.tweet-card-resize')) return;
    stop(event);
    resizeCard(plugin, host, null);
  });
  on('click', (event, host) => {
    if (!event.target.closest('.tweet-card-menu')) return;
    stop(event);
    openMenu(plugin, host, event);
  });
  on('contextmenu', (event, host) => {
    stop(event);
    openMenu(plugin, host, event);
  });
  on('mousedown', (event, host) => {
    const view = host.orbitCard.where?.view;
    if (!view || event.button !== 0 || !host.isConnected) return;
    if (event.target.closest('a, button, .tweet-card__media, .tweet-card-resize')) return;
    event.preventDefault();
    view.dispatch({ selection: { anchor: view.state.doc.lineAt(view.posAtDOM(host)).to } });
    view.focus();
  });
}

function startResize(plugin, event, host, handle) {
  if (event.button !== 0 || !event.isPrimary) return;
  stop(event);
  const denied = refusal(plugin, host);
  if (denied) {
    new Notice(denied);
    return;
  }
  const doc = host.ownerDocument;
  const win = doc.defaultView;
  const card = host.orbitCard;
  const { min, max, now } = widthRange(host);
  const sign = (handle.classList.contains('mod-start') ? -1 : 1) * (doc.body.classList.contains('tweet-card-centered') ? 2 : 1);
  let width = now;
  let moved = false;
  let frame = 0;

  const draw = () => {
    frame = 0;
    host.style.setProperty('--tweet-card-width', `${width}px`);
  };

  const move = (next) => {
    if (next.pointerId !== event.pointerId) return;
    if (!moved && Math.abs(next.clientX - event.clientX) < DEAD_ZONE) return;
    moved = true;
    width = Math.round(Math.min(Math.max(now + (next.clientX - event.clientX) * sign, min), max));
    if (!frame) frame = win.requestAnimationFrame(draw);
  };

  const finish = (next) => {
    if (next.type === 'keydown' ? next.key !== 'Escape' : next.pointerId !== event.pointerId) return;
    if (next.type === 'keydown') stop(next);
    for (const [type, listener] of listeners) doc.removeEventListener(type, listener, true);
    if (frame) win.cancelAnimationFrame(frame);
    host.removeClass('is-resizing');
    doc.body.removeClass('tweet-card-resizing');
    if (next.type === 'pointerup' && moved && width !== now) {
      draw();
      resizeCard(plugin, host, width);
    } else {
      setCardWidth(host, card.width, card.ref.provider.minWidth);
    }
  };

  const listeners = [
    ['pointermove', move],
    ['pointerup', finish],
    ['pointercancel', finish],
    ['keydown', finish],
  ];
  for (const [type, listener] of listeners) doc.addEventListener(type, listener, true);
  try {
    handle.setPointerCapture(event.pointerId);
  } catch {}
  host.addClass('is-resizing');
  doc.body.addClass('tweet-card-resizing');
}

module.exports = { DEAD_ZONE, addControls, listen };
