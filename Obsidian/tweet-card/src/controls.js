'use strict';

const { Notice, setIcon } = require('obsidian');
const { lang } = require('./strings');
const { setCardWidth, widthRange } = require('./render');
const { resizable, refusal, resizeCard, openMenu } = require('./menu');

const DEAD_ZONE = 3;

function ownControls(host, cls) {
  return Array.from(host.children || []).filter((child) => child.classList?.contains(cls));
}

function addControls(plugin, host) {
  if (!ownControls(host, 'tweet-card-menu').length) {
    const button = host.createEl('button', { cls: 'tweet-card-menu clickable-icon', attr: { type: 'button', 'aria-label': lang.T.cardMenu } });
    setIcon(button, 'more-horizontal');
  }
  const handles = ownControls(host, 'tweet-card-resize');
  if (!resizable(host) || refusal(plugin, host)) {
    for (const handle of handles) handle.remove();
    return;
  }
  if (handles.length) return;
  for (const edge of ['start', 'end']) host.createDiv({ cls: `tweet-card-resize mod-${edge}`, attr: { 'aria-hidden': 'true' } });
}

function listen(plugin, doc) {
  if (plugin.listening.has(doc)) return;
  const added = [];
  const on = (type, handle) => {
    const listener = (event) => {
      const host = typeof event.target?.closest === 'function' ? event.target.closest('.tweet-card-host') : null;
      if (host?.orbitCard) handle(event, host);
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
  on('mousedown', moveCursor);
}

function stop(event) {
  event.preventDefault();
  event.stopPropagation();
}

function moveCursor(event, host) {
  const view = host.orbitCard.where?.view;
  if (!view || event.button !== 0 || !host.isConnected || event.target.closest('a, button, .tweet-card__media, .tweet-card-resize')) return;
  event.preventDefault();
  view.dispatch({ selection: { anchor: view.state.doc.lineAt(view.posAtDOM(host)).to } });
  view.focus();
}

function startResize(plugin, event, host, handle) {
  if (event.button !== 0 || !event.isPrimary) return;
  stop(event);
  const denied = refusal(plugin, host);
  if (denied) {
    new Notice(denied);
    return;
  }
  const doc = host.ownerDocument, win = doc.defaultView, card = host.orbitCard;
  const { min, max, now } = widthRange(host);
  const sign = (handle.classList.contains('mod-start') ? -1 : 1) * (doc.body.classList.contains('tweet-card-centered') ? 2 : 1);
  let width = now, moved = false, frame = 0;
  const draw = () => {
    frame = 0;
    host.style.setProperty('--tweet-card-width', `${width}px`);
  };
  const move = (e) => {
    if (e.pointerId !== event.pointerId || (!moved && Math.abs(e.clientX - event.clientX) < DEAD_ZONE)) return;
    moved = true;
    width = Math.round(Math.min(Math.max(now + (e.clientX - event.clientX) * sign, min), max));
    if (!frame) frame = win.requestAnimationFrame(draw);
  };
  const finish = (e) => {
    if (e.type === 'keydown' ? e.key !== 'Escape' : e.pointerId !== event.pointerId) return;
    if (e.type === 'keydown') stop(e);
    for (const [type, listener] of listeners) doc.removeEventListener(type, listener, true);
    if (frame) win.cancelAnimationFrame(frame);
    host.removeClass('is-resizing');
    doc.body.removeClass('tweet-card-resizing');
    if (e.type === 'pointerup' && moved && width !== now) {
      draw();
      resizeCard(plugin, host, width);
    } else {
      setCardWidth(host, card.width, card.ref.provider.minWidth);
    }
  };
  const listeners = [['pointermove', move], ['pointerup', finish], ['pointercancel', finish], ['keydown', finish]];
  for (const [type, listener] of listeners) doc.addEventListener(type, listener, true);
  try { handle.setPointerCapture(event.pointerId); } catch (_) {}
  host.addClass('is-resizing');
  doc.body.addClass('tweet-card-resizing');
}

module.exports = { DEAD_ZONE, addControls, listen };
