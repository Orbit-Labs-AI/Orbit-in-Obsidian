'use strict';

const { Menu, Notice, editorInfoField } = require('obsidian');
const { STRINGS, lang } = require('./strings');
const { parseLinkLine, isCard, switchLink, resizeLink, sameUrl, safeUrl, sectionDigest } = require('./links');
const { shortText } = require('./registry');
const { setCardWidth, widthRange } = require('./render');

const STEP = 80;
const UNREADABLE = Object.freeze({ reason: 'loading', owners: Object.freeze([]), pending: true });

function attempt(fn) {
  try {
    return fn();
  } catch {
    return null;
  }
}

const lf = (str) => String(str).replace(/\r\n?/g, '\n');

function managedMarkers() {
  const { AGENT_FOLDERS, TEAM_CONFIG } = require('../../orbit-core/collab/vault-paths');
  return [
    ...AGENT_FOLDERS.tools.flatMap((tools) => [
      `${tools}/${TEAM_CONFIG}/access.json`,
      `${tools}/${TEAM_CONFIG}/sync.json`,
    ]),
    ...AGENT_FOLDERS.store.map((store) => `${store}/team.json`),
  ];
}

function isManagedVault(plugin) {
  if (plugin?._managedVault) return true;
  const app = plugin?.app;
  const plugins = app?.plugins;
  if (
    app?.orbit?.isCollab?.()
    || plugins?.enabledPlugins?.has?.('orbit-identity')
    || plugins?.enabledPlugins?.has?.('orbit-sync')
    || plugins?.plugins?.['orbit-identity']
    || plugins?.plugins?.['orbit-sync']
  ) return true;
  const vault = app?.vault;
  return Boolean(typeof vault?.getAbstractFileByPath === 'function' && managedMarkers().some((p) => vault.getAbstractFileByPath(p)));
}

const resizable = (host) => Boolean(host.orbitCard?.where?.view || /\.md$/i.test(host.orbitCard?.where?.sourcePath || ''));

function notePath(host) {
  const where = host.orbitCard?.where;
  if (!where) return '';
  if (where.view) return attempt(() => where.view.state.field(editorInfoField, false)?.file?.path) || '';
  return where.sourcePath || '';
}

function refusalOf(plugin, path) {
  if (!path) return null;
  const access = plugin?.app?.plugins?.plugins?.['orbit-identity']?.api?.access;
  let offered;
  if (typeof access?.editRefusal === 'function') {
    try {
      const value = access.editRefusal(path);
      if (value === null || (value && typeof value === 'object' && typeof value.pending === 'boolean')) {
        offered = value;
      }
    } catch {}
  }
  let refused = offered;
  if (refused === undefined) {
    try {
      const { editRefusal } = require('../../orbit-core/collab/edit-refusal');
      refused = editRefusal(attempt(() => access?.can?.('edit', path)), { managed: isManagedVault(plugin) });
    } catch {
      refused = UNREADABLE;
    }
  }
  if (!refused) return null;
  if (refused.pending) return refused.reason === 'unknown' ? lang.T.accountUnknown : lang.T.rulesLoading;
  const list = (Array.isArray(refused.owners) ? refused.owners : [])
    .map((login) => `@${login}`)
    .join(lang.T === STRINGS.zh ? '、' : ', ');
  return lang.T.noEditRight(list);
}

const refusal = (plugin, host) => refusalOf(plugin, notePath(host));

async function editLine(plugin, host, accept, edit) {
  const { ref, where } = host.orbitCard || {};
  if (!ref || !host.isConnected) return false;
  const denied = refusal(plugin, host);
  if (denied) {
    new Notice(denied);
    return false;
  }
  let change = null;
  let stale = false;
  if (where?.view) {
    const { view } = where;
    const line = attempt(() => view.state.doc.lineAt(view.posAtDOM(host)));
    const link = line && parseLinkLine(line.text);
    if (link && sameUrl(link.url, ref.url) && accept(link)) {
      change = edit(line.text);
      if (change) {
        view.dispatch({
          changes: { from: line.from + change.from, to: line.from + change.to, insert: change.insert },
          userEvent: 'input',
        });
      }
    }
  } else {
    const file = plugin.app.vault.getAbstractFileByPath(where?.sourcePath || '');
    const sec = where?.section || attempt(() => where?.ctx?.getSectionInfo?.(where.el));
    if (file && 'extension' in file) {
      await plugin.app.vault.process(file, (text) => {
        const norm = lf(text);
        const cur = Boolean(sec) && (typeof sec.text === 'string' ? norm === lf(sec.text) : sectionDigest(norm) === sec.digest);
        stale = Boolean(sec) && !cur;
        const lines = text.split('\n');
        const last = cur ? Math.min(sec.lineEnd, lines.length - 1) : lines.length - 1;
        const found = [];
        for (let i = cur ? sec.lineStart : 0; i <= last; i += 1) {
          const link = parseLinkLine(lines[i]);
          if (link && sameUrl(link.url, ref.url) && accept(link)) found.push(i);
        }
        change = found.length === 1 ? edit(lines[found[0]]) : null;
        if (!change) return text;
        const idx = found[0];
        lines[idx] = lines[idx].slice(0, change.from) + change.insert + lines[idx].slice(change.to);
        const next = lines.join('\n');
        if (sec && cur) {
          if (typeof sec.text === 'string') sec.text = next;
          if (typeof sec.digest === 'string') sec.digest = sectionDigest(lf(next));
        }
        return next;
      }).catch(() => { change = null; });
    }
  }
  if (!change) new Notice(stale ? lang.T.noteChanged : lang.T.lineNotFound);
  return Boolean(change);
}

async function rewriteNoteLine(plugin, path, lineNo, accept, edit) {
  const file = plugin.app.vault.getAbstractFileByPath(path);
  if (!file || !('extension' in file)) {
    throw Object.assign(new Error('No note at this path.'), { code: 'not-found' });
  }
  const denied = refusalOf(plugin, path);
  if (denied) throw Object.assign(new Error(denied), { code: 'refused' });
  let found = false;
  let change = null;
  await plugin.app.vault.process(file, (text) => {
    const lines = text.split('\n');
    const line = lines[lineNo - 1];
    const link = typeof line === 'string' ? parseLinkLine(line) : null;
    found = Boolean(link);
    change = link && accept(link) ? edit(line) : null;
    if (!change) return text;
    lines[lineNo - 1] = line.slice(0, change.from) + change.insert + line.slice(change.to);
    return lines.join('\n');
  });
  if (!found) throw Object.assign(new Error('No link stands alone on this line.'), { code: 'not-found' });
  return Boolean(change);
}

function switchNoteLine(plugin, path, lineNo, on) {
  const named = plugin.settings.namedLinks;
  return rewriteNoteLine(plugin, path, lineNo, (link) => isCard(link, named) !== on, (text) => switchLink(text, on, named, shortText));
}

function resizeNoteLine(plugin, path, lineNo, width) {
  const named = plugin.settings.namedLinks;
  return rewriteNoteLine(plugin, path, lineNo, (link) => isCard(link, named) && link.width !== width, (text) => resizeLink(text, width, shortText));
}

function switchCard(plugin, host, on) {
  const named = plugin.settings.namedLinks;
  return editLine(plugin, host, (link) => isCard(link, named) !== on, (text) => switchLink(text, on, named, shortText));
}

async function resizeCard(plugin, host, width) {
  const card = host.orbitCard;
  if (!card) return false;
  const val = width === null ? null : Math.round(width);
  const named = plugin.settings.namedLinks;
  const changed = val !== card.width && await editLine(
    plugin,
    host,
    (link) => isCard(link, named) && (Boolean(card.where?.view) || link.width === card.width),
    (text) => resizeLink(text, val, shortText),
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
  const add = (title, icon, fn, disabled = false) => {
    menu.addItem((item) => {
      item.setTitle(title).setIcon(icon);
      if (disabled) item.setDisabled(true);
      if (fn) item.onClick(fn);
    });
  };
  if (denied) add(denied, 'lock', null, true);
  add(T.showAsLink, 'link', () => switchCard(plugin, host, false), Boolean(denied));
  if (resizable(host)) {
    const { min, max, now } = widthRange(host);
    menu.addSeparator();
    add(T.wider, 'chevrons-left-right', () => resizeCard(plugin, host, Math.min(now + STEP, max)), Boolean(denied) || now >= max);
    add(T.narrower, 'chevrons-right-left', () => resizeCard(plugin, host, Math.max(now - STEP, min)), Boolean(denied) || now <= min);
    add(T.defaultWidth, 'rotate-ccw', () => resizeCard(plugin, host, null), Boolean(denied) || card.width === null);
    menu.addSeparator();
  }
  add(T.copyLink, 'copy', () => navigator.clipboard?.writeText(card.ref.url));
  if (href) add(T.openInBrowser, 'external-link', () => window.open(href, '_blank'));
  if (event && (event.type === 'contextmenu' || event.detail)) {
    menu.showAtMouseEvent(event);
    return;
  }
  const rect = (host.querySelector('.tweet-card-menu') || host).getBoundingClientRect();
  menu.showAtPosition({ x: rect.left, y: rect.bottom }, host.ownerDocument);
}

function lineMenu(plugin, checking, editor) {
  const view = editor.cm;
  const lineNo = editor.getCursor().line + 1;
  const host = view && [...view.contentDOM.querySelectorAll('.tweet-card-host')].find(
    (el) => el.orbitCard && attempt(() => view.state.doc.lineAt(view.posAtDOM(el)).number) === lineNo,
  );
  if (!host) return false;
  if (!checking) openMenu(plugin, host, null);
  return true;
}

function toggleLine(plugin, checking, editor, info) {
  const lineNo = editor.getCursor().line;
  const text = editor.getLine(lineNo);
  const link = parseLinkLine(text);
  if (!link) return false;
  if (checking) return true;
  const denied = refusalOf(plugin, info?.file?.path);
  if (denied) {
    new Notice(denied);
    return true;
  }
  const named = plugin.settings.namedLinks;
  const change = switchLink(text, !isCard(link, named), named, shortText);
  editor.replaceRange(change.insert, { line: lineNo, ch: change.from }, { line: lineNo, ch: change.to });
  return true;
}

module.exports = {
  STEP,
  managedMarkers,
  resizable,
  refusalOf,
  refusal,
  switchCard,
  resizeCard,
  switchNoteLine,
  resizeNoteLine,
  openMenu,
  lineMenu,
  toggleLine,
};
