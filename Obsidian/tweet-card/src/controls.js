'use strict';

const { Menu, Notice, editorInfoField, setIcon } = require('obsidian');
const { t, registerCatalogs } = require('../../orbit-core/runtime/i18n');
const { STRINGS, lang } = require('./strings');
const { uniqueLink, insideBlock, parseLinkLine, isCard, switchLink, resizeLink, shownWidth, sameUrl, safeUrl, sectionDigest } = require('./links');
const { tryGet, pluginApi, makeButton, setCardWidth, widthRange } = require('./render');

registerCatalogs([() => require('../../orbit-core/locales/collab/cards'), () => require('../../orbit-core/locales/shared/common')]);

const EDITOR_BUFFER = Symbol('fileless editor');
const STEP = 80;
const DEAD_ZONE = 3;
const UNREADABLE = Object.freeze({ reason: 'loading', owners: Object.freeze([]), pending: true });

const lf = (s) => String(s).replace(/\r\n?/g, '\n');
const applyChange = (line, c) => line.slice(0, c.from) + c.insert + line.slice(c.to);
const own = (host, cls) => Array.from(host.children || []).filter((el) => el.classList?.contains(cls));
const shortUrl = (url) => require('./registry').shortText(url);
const noteFile = (plugin, path) => {
  const f = plugin.app.vault.getAbstractFileByPath(path || '');
  return f && 'extension' in f ? f : null;
};
const stop = (e) => {
  e.preventDefault();
  e.stopPropagation();
};

const managedMarkers = (app) => require('../../orbit-core/collab/vault-paths').managedVaultMarkers(app);

function isManagedVault(plugin) {
  if (plugin?._managedVault) return true;
  const app = plugin?.app;
  const ps = app?.plugins;
  if (app?.orbit?.isCollab?.()) return true;
  if (['orbit-identity', 'orbit-sync'].some((id) => ps?.enabledPlugins?.has?.(id) || ps?.plugins?.[id])) return true;
  const vault = app?.vault;
  return Boolean(typeof vault?.getAbstractFileByPath === 'function' && managedMarkers(app).some((p) => vault.getAbstractFileByPath(p)));
}

const inOwnText = (host) => Boolean(host.orbitCard?.where?.view || host.orbitCard?.where?.inPage?.(host));
const resizable = (host) => inOwnText(host) && Boolean(host.orbitCard.where.view || /\.md$/i.test(host.orbitCard.where.sourcePath));

function editorTarget(info) {
  return tryGet(() => {
    const file = info?.file;
    return file === null ? EDITOR_BUFFER : file?.path;
  });
}

function refusalOf(plugin, path) {
  if (plugin?.markerError) void plugin.probeManagedVault();
  if (plugin?.unloaded || plugin?._managedVault === null) return lang.T.rulesLoading;
  if (path === EDITOR_BUFFER) return null;
  if (!path) return tryGet(() => !isManagedVault(plugin)) ? null : lang.T.rulesLoading;
  const access = pluginApi(plugin?.app, 'orbit-identity')?.access;
  let refused;
  if (typeof access?.editRefusal === 'function') {
    try {
      const v = access.editRefusal(path);
      if (v === null || (v && typeof v === 'object' && typeof v.pending === 'boolean')) refused = v;
    } catch {}
  }
  if (refused === undefined) {
    try {
      const { editRefusal } = require('../../orbit-core/collab/edit-refusal');
      refused = editRefusal(tryGet(() => access?.can?.('edit', path)), { managed: isManagedVault(plugin) });
    } catch {
      refused = UNREADABLE;
    }
  }
  if (!refused) return null;
  if (refused.pending) return refused.reason === 'unknown' ? lang.T.accountUnknown : lang.T.rulesLoading;
  const sep = lang.T === STRINGS.zh ? '、' : ', ';
  const list = (Array.isArray(refused.owners) ? refused.owners : []).map((l) => `@${l}`).join(sep);
  return lang.T.noEditRight(list);
}

function refusal(plugin, host) {
  const where = host.orbitCard?.where;
  const target = where?.view ? editorTarget(tryGet(() => where.view.state.field(editorInfoField, false))) : where?.sourcePath;
  return refusalOf(plugin, target);
}

const refused = message => Object.assign(new Error(message), { code: 'refused' });
const titleTaken = () => t('This link already has a title, so the note is unchanged.');
const noMatch = () => t('Cards could not identify a single matching link, so the note is unchanged.');

async function rewriteNote(plugin, path, find, edit) {
  const file = noteFile(plugin, path);
  if (!file) throw Object.assign(new Error('No note at this path.'), { code: 'not-found' });
  const check = () => {
    const denied = file.path !== path ? lang.T.noteChanged : refusalOf(plugin, path);
    if (denied) throw refused(denied);
  };
  check();
  const { saveOpenNote, OPEN_NOTE_CHANGED } = require('../../orbit-core/storage/open-editor');
  const { processNote } = require('../../orbit-core/storage/note-text');
  if (plugin.app.workspace?.getLeavesOfType && await saveOpenNote(plugin.app, file) === 'changed') throw refused(t(OPEN_NOTE_CHANGED));
  let changed = false;
  await processNote(plugin.app.vault, file, text => {
    check();
    const lines = text.split('\n');
    const found = find(lines, text);
    if (!found) throw Object.assign(new Error(noMatch()), { code: 'not-found' });
    const { index, link, section } = found;
    const change = edit(lines[index], link);
    if (!change) return text;
    lines[index] = applyChange(lines[index], change);
    const next = lines.join('\n');
    if (section) section.digest = sectionDigest(lf(next));
    changed = true;
    return next;
  });
  return changed;
}

async function editLine(plugin, host, accept, edit) {
  const { ref, where } = host.orbitCard || {};
  if (!ref || !host.isConnected) return false;
  const matches = link => sameUrl(link.url, ref.url) && accept(link);
  try {
    if (!inOwnText(host)) throw refused(noMatch());
    if (!where.view) {
      return await rewriteNote(plugin, where.sourcePath, (lines, text) => {
        const sec = where.section;
        const section = sec && sectionDigest(lf(text)) === sec.digest ? sec : null;
        const found = uniqueLink(lines, section, matches);
        return found && { ...found, section };
      }, edit);
    }
    const denied = refusal(plugin, host);
    if (denied) throw refused(denied);
    const { view } = where;
    const line = tryGet(() => view.state.doc.lineAt(view.posAtDOM(host)));
    const link = line && !insideBlock({ getLine: i => view.state.doc.line(i + 1).text }, line.number - 1) && parseLinkLine(line.text);
    if (!link || !matches(link)) throw refused(noMatch());
    const change = edit(line.text);
    view.dispatch({
      changes: { from: line.from + change.from, to: line.from + change.to, insert: change.insert },
      userEvent: 'input',
    });
    return true;
  } catch (error) {
    new Notice(error?.code === 'refused' ? error.message : error?.code === 'not-found' ? noMatch()
      : t('Cards could not save the change; check the note before trying again.'));
    return false;
  }
}

function rewriteNoteLine(plugin, path, lineNo, accept, edit) {
  const line = { lineStart: lineNo - 1, lineEnd: lineNo - 1 };
  return rewriteNote(plugin, path, lines => uniqueLink(lines, line, () => true),
    (text, link) => accept(link) ? edit(text) : null);
}

const switchOp = (plugin, on) => [
  link => isCard(link, plugin.settings.namedLinks) !== on,
  text => {
    const change = switchLink(text, on, plugin.settings.namedLinks, shortUrl);
    if (!change) throw refused(titleTaken());
    return change;
  },
];

const switchNoteLine = (plugin, path, lineNo, on) => rewriteNoteLine(plugin, path, lineNo, ...switchOp(plugin, on));

const resizeNoteLine = (plugin, path, lineNo, width) => rewriteNoteLine(
  plugin, path, lineNo,
  link => isCard(link, plugin.settings.namedLinks) && link.width !== width,
  text => resizeLink(text, width, shortUrl),
);

const switchCard = (plugin, host, on) => editLine(plugin, host, ...switchOp(plugin, on));

const isAsWide = (link, { where, width }) => link.width === width || (!where.section && shownWidth(link.label) === width);

async function resizeCard(plugin, host, width) {
  const card = host.orbitCard;
  if (!card) return false;
  const val = width === null ? null : Math.round(width);
  const changed = val !== card.width && await editLine(
    plugin, host,
    link => isCard(link, plugin.settings.namedLinks) && (Boolean(card.where.view) || isAsWide(link, card)),
    text => resizeLink(text, val, shortUrl),
  );
  if (changed) card.width = val;
  setCardWidth(host, card.width, card.ref.provider.minWidth);
  return changed;
}

function openMenu(plugin, host, event) {
  const card = host.orbitCard;
  if (!card) return;
  const T = lang.T;
  const href = safeUrl(card.ref.url);
  const menu = new Menu();
  const denied = refusal(plugin, host);
  const lock = Boolean(denied);
  const items = [
    denied && [denied, 'lock', null, true],
    [T.showAsLink, 'link', () => switchCard(plugin, host, false), lock],
  ];
  if (resizable(host)) {
    const { min, max, now } = widthRange(host);
    items.push(
      'sep',
      [T.wider, 'chevrons-left-right', () => resizeCard(plugin, host, Math.min(now + STEP, max)), lock || now >= max],
      [T.narrower, 'chevrons-right-left', () => resizeCard(plugin, host, Math.max(now - STEP, min)), lock || now <= min],
      [T.defaultWidth, 'rotate-ccw', () => resizeCard(plugin, host, null), lock || card.width === null],
      'sep',
    );
  }
  items.push(
    [T.copyLink, 'copy', () => navigator.clipboard?.writeText(card.ref.url)],
    href && [T.openInBrowser, 'external-link', () => window.open(href, '_blank')],
  );
  for (const row of items) {
    if (!row) continue;
    if (row === 'sep') {
      menu.addSeparator();
      continue;
    }
    const [title, iconName, fn, disabled] = row;
    menu.addItem((item) => {
      item.setTitle(title).setIcon(iconName);
      if (disabled) item.setDisabled(true);
      if (fn) item.onClick(fn);
    });
  }
  if (event && (event.type === 'contextmenu' || event.detail)) return menu.showAtMouseEvent(event);
  const rect = (host.querySelector('.tweet-card-menu') || host).getBoundingClientRect();
  menu.showAtPosition({ x: rect.left, y: rect.bottom }, host.ownerDocument);
}

function lineMenu(plugin, checking, editor) {
  const view = editor.cm;
  const lineNo = editor.getCursor().line + 1;
  const host = view && [...view.contentDOM.querySelectorAll('.tweet-card-host')].find(
    (el) => el.orbitCard && tryGet(() => view.state.doc.lineAt(view.posAtDOM(el)).number) === lineNo,
  );
  if (!host) return false;
  if (!checking) openMenu(plugin, host, null);
  return true;
}

function toggleLine(plugin, checking, editor, info) {
  const lineNo = editor.getCursor().line;
  const text = editor.getLine(lineNo);
  const link = parseLinkLine(text);
  if (!link || insideBlock(editor, lineNo)) return false;
  if (checking) return true;
  const denied = refusalOf(plugin, editorTarget(info));
  if (denied) {
    new Notice(denied);
    return true;
  }
  const named = plugin.settings.namedLinks;
  const change = switchLink(text, !isCard(link, named), named, shortUrl);
  if (!change) new Notice(titleTaken());
  else editor.replaceRange(change.insert, { line: lineNo, ch: change.from }, { line: lineNo, ch: change.to });
  return true;
}

function addControls(plugin, host) {
  if (!own(host, 'tweet-card-menu').length) {
    const btn = makeButton(host, {
      cls: 'tweet-card-menu clickable-icon',
      attr: { type: 'button', 'aria-label': lang.T.cardMenu },
    });
    setIcon(btn, 'more-horizontal');
  }
  const handles = own(host, 'tweet-card-resize');
  if (!resizable(host) || refusal(plugin, host)) {
    for (const h of handles) h.remove();
    return;
  }
  if (!handles.length) {
    for (const edge of ['start', 'end']) {
      host.createDiv({ cls: `tweet-card-resize mod-${edge}`, attr: { 'aria-hidden': 'true' } });
    }
  }
}

function startResize(plugin, event, host, handle, drag) {
  if (event.button !== 0 || !event.isPrimary) return;
  stop(event);
  const denied = refusal(plugin, host);
  if (denied) {
    new Notice(denied);
    return;
  }
  drag.cancel?.();
  const doc = host.ownerDocument;
  const win = doc.defaultView;
  const card = host.orbitCard;
  const { min, max, now } = widthRange(host);
  const centered = doc.body.classList.contains('tweet-card-centered') ? 2 : 1;
  const sign = (handle.classList.contains('mod-start') ? -1 : 1) * centered;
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
    if (next && (next.type === 'keydown' ? next.key !== 'Escape' : next.pointerId !== event.pointerId)) return;
    if (next?.type === 'keydown') stop(next);
    drag.cancel = null;
    tryGet(() => handle.releasePointerCapture(event.pointerId));
    for (const [t, fn] of listeners) doc.removeEventListener(t, fn, true);
    if (frame) win.cancelAnimationFrame(frame);
    host.removeClass('is-resizing');
    doc.body.removeClass('tweet-card-resizing');
    if (host.orbitCard !== card) return;
    if (next?.type === 'pointerup' && moved && width !== now) {
      draw();
      resizeCard(plugin, host, width);
    } else {
      setCardWidth(host, card.width, card.ref.provider.minWidth);
    }
  };
  drag.cancel = () => finish();
  const listeners = [
    ['pointermove', move],
    ['pointerup', finish],
    ['pointercancel', finish],
    ['keydown', finish],
  ];
  for (const [t, fn] of listeners) doc.addEventListener(t, fn, true);
  try {
    handle.setPointerCapture(event.pointerId);
  } catch {}
  host.addClass('is-resizing');
  doc.body.addClass('tweet-card-resizing');
}

function listen(plugin, doc) {
  if (plugin.listening.has(doc)) return;
  const drag = {};
  const handlers = [
    ['pointerdown', (e, h) => {
      const rh = e.target.closest('.tweet-card-resize');
      if (rh) startResize(plugin, e, h, rh, drag);
    }],
    ['dblclick', (e, h) => {
      if (!e.target.closest('.tweet-card-resize')) return;
      stop(e);
      resizeCard(plugin, h, null);
    }],
    ['click', (e, h) => {
      if (!e.target.closest('.tweet-card-menu')) return;
      stop(e);
      openMenu(plugin, h, e);
    }],
    ['contextmenu', (e, h) => {
      stop(e);
      openMenu(plugin, h, e);
    }],
    ['mousedown', (e, h) => {
      const view = h.orbitCard.where?.view;
      if (!view || e.button !== 0 || !h.isConnected) return;
      if (e.target.closest('a, button, .tweet-card__media, .tweet-card-resize')) return;
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.state.doc.lineAt(view.posAtDOM(h)).to } });
      view.focus();
    }],
  ];
  const added = handlers.map(([type, fn]) => {
    const listener = (e) => {
      const host = typeof e.target?.closest === 'function' ? e.target.closest('.tweet-card-host') : null;
      if (host?.orbitCard) fn(e, host);
    };
    doc.addEventListener(type, listener, { capture: true });
    return [type, listener];
  });
  plugin.listening.set(doc, () => {
    drag.cancel?.();
    for (const [t, fn] of added) doc.removeEventListener(t, fn, { capture: true });
  });
}

module.exports = {
  managedMarkers, editorTarget, refusalOf, switchCard, resizeCard, switchNoteLine, resizeNoteLine,
  openMenu, lineMenu, toggleLine, addControls, listen,
};
