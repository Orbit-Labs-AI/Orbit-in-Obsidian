'use strict';

// The card's controls: the menu button, the context menu, the handles on the card's edges that resize it as Obsidian
// resizes an image, and in Live Preview the click on the card's body that moves the cursor onto its line. Cards carry
// only plain elements; the listeners are one set per window, delegated from its document, so a note with many cards
// adds none, and nothing runs until a card is pressed.

const { Notice, setIcon } = require('obsidian');
const { lang } = require('./strings');
const { setCardWidth, widthRange } = require('./render');
const { resizable, refusal, resizeCard, openMenu } = require('./menu');

// Pointer travel below this many pixels is a click, not a drag, so a double click saves no width before it resets it.
const DEAD_ZONE = 3;

// The menu button and the resize handles, added after each render (a render empties the host; a change of the folder
// owners' rules renders the cards again). Handles only where the card can write its width and the member may edit the
// note; the start edge's handle shows only on centred cards (styles.css).
function addControls(plugin, host) {
  const button = host.createEl('button', { cls: 'tweet-card-menu clickable-icon', attr: { type: 'button', 'aria-label': lang.T.cardMenu } });
  setIcon(button, 'more-horizontal');
  if (!resizable(host) || refusal(plugin, host)) return;
  for (const edge of ['start', 'end']) host.createDiv({ cls: `tweet-card-resize mod-${edge}`, attr: { 'aria-hidden': 'true' } });
}

// One set of listeners on a window's document (the main window, and each pop-out as it opens), removed when the plugin
// unloads. They capture, so a card's controls act before the editor and Obsidian's own menus see the event.
function listen(plugin, doc) {
  if (plugin.listening.has(doc)) return;
  plugin.listening.add(doc);
  const on = (type, handle) => plugin.registerDomEvent(doc, type, (event) => {
    const host = typeof event.target?.closest === 'function' ? event.target.closest('.tweet-card-host') : null;
    if (host?.orbitCard) handle(event, host);
  }, { capture: true });
  on('pointerdown', (event, host) => {
    const handle = event.target.closest('.tweet-card-resize');
    if (handle) startResize(plugin, event, host, handle);
  });
  // A double click on a handle returns the card to the default width.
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

// Live Preview: a click on the card's body (not a link, control or media) puts the cursor on its line, which shows the
// link for editing.
function moveCursor(event, host) {
  const view = host.orbitCard.where?.view;
  if (!view || event.button !== 0 || !host.isConnected || event.target.closest('a, button, .tweet-card__media, .tweet-card-resize')) return;
  event.preventDefault();
  view.dispatch({ selection: { anchor: view.state.doc.lineAt(view.posAtDOM(host)).to } });
  view.focus();
}

// Drags an edge of the card. The range is read once; the width follows the pointer once per animation frame with no
// layout reads, the card reflows by itself, and the release writes the width into the link. Escape or a cancelled
// pointer puts the card back. A centred card grows on both sides, so the change counts twice to keep its edge under
// the pointer. A handle drawn before the rules refused the member starts no drag.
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
  try { handle.setPointerCapture(event.pointerId); } catch (_) { /* No such pointer: an event a script dispatched. */ }
  host.addClass('is-resizing');
  doc.body.addClass('tweet-card-resizing');
}

module.exports = { DEAD_ZONE, addControls, listen, startResize };
