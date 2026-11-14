'use strict';

// The card menu (a small button on the card, and the card's context menu) and the edits behind it: show the card as a
// link, give it its own width (wider, narrower, back to the default width), and the commands for the cursor's line.
// Notes change only through the member's own action: in Live Preview through one editor transaction on the widget's
// line, in Reading view through vault.process on the one line of the card's section that holds the link, and only
// while the note is still the text that view rendered. While the team enforces the folder owners' rules, a member who
// may not edit the note changes nothing: the handles are not drawn, the menu's writing items are off, and an attempt
// says who is in charge.

const { Menu, Notice, editorInfoField } = require('obsidian');
const { STRINGS, lang } = require('./strings');
const { parseLinkLine, isCard, switchLink, resizeLink, sameUrl, safeUrl, sectionDigest } = require('./links');
const { shortText } = require('./registry');
const { setCardWidth, widthRange } = require('./render');

// The step of the menu's Wider and Narrower, in pixels.
const STEP = 80;
const IDENTITY_PLUGIN = 'orbit-identity';
const SYNC_PLUGIN = 'orbit-sync';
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

// Whether the card can write its width where it stands: Live Preview, or Reading view of a Markdown note (not a canvas,
// whose text lives in JSON).
function resizable(host) {
  const where = host.orbitCard?.where;
  return Boolean(where?.view || /\.md$/i.test(where?.sourcePath || ''));
}

// The note a card stands in: the editor's file in Live Preview, the rendered note in Reading view.
function notePath(host) {
  const where = host.orbitCard?.where;
  return (where?.view ? attempt(() => where.view.state.field(editorInfoField, false)?.file?.path) : where?.sourcePath) || '';
}

// Why the member may not change the note at `path`, as one sentence that names who is in charge, or null.
// Fail-closed (`V2-COMP-06`): refuses writes when Identity returns `unknown`/`loading`/`pending`, or when a managed
// team vault has Identity missing or still loading access rules. Standalone unmanaged vaults remain editable.
function refusalOf(plugin, path) {
  if (!path) return null;
  const identity = plugin?.app?.plugins?.plugins?.[IDENTITY_PLUGIN];
  const verdict = attempt(() => identity?.api?.access?.can?.('edit', path));
  if (!verdict) return isManagedVault(plugin) ? lang.T.noEditRight('') : null;
  if (verdict.ok) {
    if (verdict.pending || (identity?.access && 'state' in identity.access && !identity.access.loadedKey && isManagedVault(plugin))) {
      return lang.T.noEditRight('');
    }
    return null;
  }
  const owners = (Array.isArray(verdict.owners) ? verdict.owners : []).map((login) => `@${login}`);
  if (verdict.reason === 'unknown' || verdict.reason === 'loading') {
    return lang.T.noEditRight(owners.join(lang.T === STRINGS.zh ? '、' : ', '));
  }
  if (!verdict.enforced) return null;
  return lang.T.noEditRight(owners.join(lang.T === STRINGS.zh ? '、' : ', '));
}

function refusal(plugin, host) {
  return refusalOf(plugin, notePath(host));
}

// Rewrites the line that holds the card's link. `accept(link)` says whether a line's link is this card's, `edit(text)`
// returns the change ({ from, to, insert } in the line). Live Preview: the widget's own line in one transaction, so one
// undo restores it and the cursor maps through it. Reading view: the one accepted line of the card's section while the
// note is still the text the view rendered; once the note changed (or the section is unknown) its line numbers may
// point elsewhere, so the link must be the only accepted one in the whole note. True when the note changed; otherwise
// a notice says why, also when the member may not edit the note.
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

// Writes the card's line as a link (`on` false) or as a card; true when the note changed.
function switchCard(plugin, host, on) {
  const named = plugin.settings.namedLinks;
  return editLine(plugin, host, (link) => isCard(link, named) !== on, (text) => switchLink(text, on, named, shortText));
}

// Gives the card its own width in pixels, written into its link (`width` null: back to the default width); true when
// the note changed. A width that is refused, or the same as before, leaves the card at the width its link holds. In
// Reading view the line must also hold the width the view rendered.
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

// The card's menu, at the pointer, or below the card's menu button when the keyboard opened it. For a member who may
// not edit the note, its first line says who is in charge and the items that write are off.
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

// The command: opens the menu of the card on the cursor's line, so the keyboard reaches it in Live Preview, where the
// editor keeps the focus.
function lineMenu(plugin, checking, editor) {
  const view = editor.cm, number = editor.getCursor().line + 1;
  const host = view && Array.from(view.contentDOM.querySelectorAll('.tweet-card-host'))
    .find((el) => el.orbitCard && attempt(() => view.state.doc.lineAt(view.posAtDOM(el)).number) === number);
  if (!host) return false;
  if (!checking) openMenu(plugin, host, null);
  return true;
}

// The command: the link alone on the cursor's line becomes a card, or a card becomes a link. `info` is the editor's
// view, whose note decides whether the member may change it.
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

module.exports = { STEP, resizable, refusalOf, refusal, editLine, switchCard, resizeCard, openMenu, lineMenu, toggleLine };
