'use strict';

const { Menu, Notice, editorInfoField } = require('obsidian');
const { STRINGS, lang } = require('./strings');
const { parseLinkLine, isCard, switchLink, resizeLink, sameUrl, safeUrl, sectionDigest } = require('./links');
const { shortText } = require('./registry');
const { setCardWidth, widthRange } = require('./render');

const STEP = 80;
const IDENTITY_PLUGIN = 'orbit-identity';
const SYNC_PLUGIN = 'orbit-sync';
const UNREADABLE_VERDICT = Object.freeze({ reason: 'loading', owners: Object.freeze([]), pending: true });
const MANAGED_MARKERS = [
  'Tools/obsidian/access.json',
  'tools/obsidian/access.json',
  'Tools/obsidian/sync.json',
  'tools/obsidian/sync.json',
  'Collaboration/team.json',
  'collaboration/team.json',
];

function attempt(call) {
  try { return call(); } catch (_) { return null; }
}

function lf(text) {
  return String(text).replace(/\r\n?/g, '\n');
}

function isManagedVault(plugin) {
  if (plugin?._managedVault) return true;
  const app = plugin?.app;
  if (app?.orbit?.isCollab?.()) return true;
  if (app?.plugins?.enabledPlugins?.has?.(IDENTITY_PLUGIN) || app?.plugins?.enabledPlugins?.has?.(SYNC_PLUGIN)) return true;
  if (app?.plugins?.plugins?.[IDENTITY_PLUGIN] || app?.plugins?.plugins?.[SYNC_PLUGIN]) return true;
  const vault = app?.vault;
  if (vault && typeof vault.getAbstractFileByPath === 'function') {
    for (const rel of MANAGED_MARKERS) if (vault.getAbstractFileByPath(rel)) return true;
  }
  return false;
}

function resizable(host) {
  const where = host.orbitCard?.where;
  return Boolean(where?.view || /\.md$/i.test(where?.sourcePath || ''));
}

function notePath(host) {
  const where = host.orbitCard?.where;
  return (where?.view ? attempt(() => where.view.state.field(editorInfoField, false)?.file?.path) : where?.sourcePath) || '';
}

function verdictRefusal(plugin, access, path) {
  const verdict = attempt(() => access?.can?.('edit', path));
  const managed = isManagedVault(plugin);
  try {
    return require('../../orbit-core/collab/edit-refusal').editRefusal(verdict, { managed });
  } catch (_) {
    return UNREADABLE_VERDICT;
  }
}

function offeredRefusal(access, path) {
  if (typeof access?.editRefusal !== 'function') return undefined;
  try {
    const offered = access.editRefusal(path);
    return offered === null || (offered && typeof offered === 'object' && typeof offered.pending === 'boolean') ? offered : undefined;
  } catch (_) {
    return undefined;
  }
}

function refusalOf(plugin, path) {
  if (!path) return null;
  const access = plugin?.app?.plugins?.plugins?.[IDENTITY_PLUGIN]?.api?.access;
  const offered = offeredRefusal(access, path);
  const refused = offered !== undefined ? offered : verdictRefusal(plugin, access, path);
  if (!refused) return null;
  if (refused.pending) return refused.reason === 'unknown' ? lang.T.accountUnknown : lang.T.rulesLoading;
  const owners = (Array.isArray(refused.owners) ? refused.owners : []).map((login) => `@${login}`);
  return lang.T.noEditRight(owners.join(lang.T === STRINGS.zh ? '、' : ', '));
}

function refusal(plugin, host) {
  return refusalOf(plugin, notePath(host));
}

async function editLine(plugin, host, accept, edit) {
  const { ref, where } = host.orbitCard || {};
  if (!ref || !host.isConnected) return false;
  const denied = refusal(plugin, host);
  if (denied) {
    new Notice(denied);
    return false;
  }
  let change = null, stale = false;
  if (where?.view) {
    const { view } = where;
    const line = attempt(() => view.state.doc.lineAt(view.posAtDOM(host)));
    const link = line && parseLinkLine(line.text);
    change = link && sameUrl(link.url, ref.url) && accept(link) ? edit(line.text) : null;
    if (change) view.dispatch({ changes: { from: line.from + change.from, to: line.from + change.to, insert: change.insert }, userEvent: 'input' });
  } else {
    const file = plugin.app.vault.getAbstractFileByPath(where?.sourcePath || '');
    const savedSection = where?.section || attempt(() => where?.ctx?.getSectionInfo?.(where.el));
    if (file && 'extension' in file) {
      await plugin.app.vault.process(file, (text) => {
        const normalized = lf(text);
        const current = Boolean(savedSection) && (
          typeof savedSection.text === 'string'
            ? normalized === lf(savedSection.text)
            : sectionDigest(normalized) === savedSection.digest
        );
        stale = Boolean(savedSection) && !current;
        const lines = text.split('\n');
        const last = current ? Math.min(savedSection.lineEnd, lines.length - 1) : lines.length - 1;
        const found = [];
        for (let i = current ? savedSection.lineStart : 0; i <= last; i += 1) {
          const link = parseLinkLine(lines[i]);
          if (link && sameUrl(link.url, ref.url) && accept(link)) found.push(i);
        }
        change = found.length === 1 ? edit(lines[found[0]]) : null;
        if (!change) return text;
        const index = found[0];
        lines[index] = lines[index].slice(0, change.from) + change.insert + lines[index].slice(change.to);
        const nextText = lines.join('\n');
        if (savedSection && current) {
          if (typeof savedSection.text === 'string') savedSection.text = nextText;
          if (typeof savedSection.digest === 'string') savedSection.digest = sectionDigest(lf(nextText));
        }
        return nextText;
      }).catch(() => { change = null; });
    }
  }
  if (!change) new Notice(stale ? lang.T.noteChanged : lang.T.lineNotFound);
  return Boolean(change);
}

async function rewriteNoteLine(plugin, path, lineNumber, accept, edit) {
  const file = plugin.app.vault.getAbstractFileByPath(path);
  if (!file || !('extension' in file)) throw Object.assign(new Error('No note at this path.'), { code: 'not-found' });
  const denied = refusalOf(plugin, path);
  if (denied) throw Object.assign(new Error(denied), { code: 'refused' });
  let found = false, change = null;
  await plugin.app.vault.process(file, (text) => {
    const lines = text.split('\n');
    const line = lines[lineNumber - 1];
    const link = typeof line === 'string' ? parseLinkLine(line) : null;
    found = Boolean(link);
    change = link && accept(link) ? edit(line) : null;
    if (!change) return text;
    lines[lineNumber - 1] = line.slice(0, change.from) + change.insert + line.slice(change.to);
    return lines.join('\n');
  });
  if (!found) throw Object.assign(new Error('No link stands alone on this line.'), { code: 'not-found' });
  return Boolean(change);
}

function switchNoteLine(plugin, path, lineNumber, on) {
  const named = plugin.settings.namedLinks;
  return rewriteNoteLine(plugin, path, lineNumber, (link) => isCard(link, named) !== on, (text) => switchLink(text, on, named, shortText));
}

function resizeNoteLine(plugin, path, lineNumber, width) {
  const named = plugin.settings.namedLinks;
  return rewriteNoteLine(plugin, path, lineNumber, (link) => isCard(link, named) && link.width !== width, (text) => resizeLink(text, width, shortText));
}

function switchCard(plugin, host, on) {
  const named = plugin.settings.namedLinks;
  return editLine(plugin, host, (link) => isCard(link, named) !== on, (text) => switchLink(text, on, named, shortText));
}

async function resizeCard(plugin, host, width) {
  const card = host.orbitCard;
  if (!card) return false;
  const value = width === null ? null : Math.round(width);
  const named = plugin.settings.namedLinks;
  const changed = value !== card.width && await editLine(plugin, host,
    (link) => isCard(link, named) && (Boolean(card.where?.view) || link.width === card.width),
    (text) => resizeLink(text, value, shortText));
  if (changed) card.width = value;
  setCardWidth(host, card.width, card.ref.provider.minWidth);
  return changed;
}

function openMenu(plugin, host, event) {
  const card = host.orbitCard;
  if (!card) return;
  const T = lang.T, href = safeUrl(card.ref.url), menu = new Menu(), denied = refusal(plugin, host);
  if (denied) menu.addItem((item) => item.setTitle(denied).setIcon('lock').setDisabled(true));
  menu.addItem((item) => item.setTitle(T.showAsLink).setIcon('link').setDisabled(Boolean(denied)).onClick(() => switchCard(plugin, host, false)));
  if (resizable(host)) {
    const { min, max, now } = widthRange(host);
    menu.addSeparator();
    menu.addItem((item) => item.setTitle(T.wider).setIcon('chevrons-left-right').setDisabled(Boolean(denied) || now >= max)
      .onClick(() => resizeCard(plugin, host, Math.min(now + STEP, max))));
    menu.addItem((item) => item.setTitle(T.narrower).setIcon('chevrons-right-left').setDisabled(Boolean(denied) || now <= min)
      .onClick(() => resizeCard(plugin, host, Math.max(now - STEP, min))));
    menu.addItem((item) => item.setTitle(T.defaultWidth).setIcon('rotate-ccw').setDisabled(Boolean(denied) || card.width === null)
      .onClick(() => resizeCard(plugin, host, null)));
    menu.addSeparator();
  }
  menu.addItem((item) => item.setTitle(T.copyLink).setIcon('copy').onClick(() => navigator.clipboard?.writeText(card.ref.url)));
  if (href) menu.addItem((item) => item.setTitle(T.openInBrowser).setIcon('external-link').onClick(() => window.open(href, '_blank')));
  if (event && (event.type === 'contextmenu' || event.detail)) {
    menu.showAtMouseEvent(event);
    return;
  }
  const rect = (host.querySelector('.tweet-card-menu') || host).getBoundingClientRect();
  menu.showAtPosition({ x: rect.left, y: rect.bottom }, host.ownerDocument);
}

function lineMenu(plugin, checking, editor) {
  const view = editor.cm, number = editor.getCursor().line + 1;
  const host = view && Array.from(view.contentDOM.querySelectorAll('.tweet-card-host'))
    .find((el) => el.orbitCard && attempt(() => view.state.doc.lineAt(view.posAtDOM(el)).number) === number);
  if (!host) return false;
  if (!checking) openMenu(plugin, host, null);
  return true;
}

function toggleLine(plugin, checking, editor, info) {
  const lineNo = editor.getCursor().line, text = editor.getLine(lineNo);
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
  STEP, MANAGED_MARKERS, resizable, refusalOf, refusal, switchCard, resizeCard, switchNoteLine, resizeNoteLine,
  openMenu, lineMenu, toggleLine,
};
