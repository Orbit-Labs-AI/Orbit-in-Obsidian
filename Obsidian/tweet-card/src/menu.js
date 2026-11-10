'use strict';

// The card menu (a small button on the card, and the card's context menu) and the switch between card and link.
// Notes change only through the member's own action: in Live Preview through an editor transaction, in Reading view
// through vault.process on the one line of the section that holds the link. The command does the same for the line
// under the cursor.

const { Menu, Notice, setIcon } = require('obsidian');
const { lang } = require('./strings');
const { parseLinkLine, isCard, switchLink, sameUrl, safeUrl } = require('./links');
const { shortText } = require('./registry');

function attempt(call) {
  try { return call(); } catch (_) { return null; }
}

// Writes the card's line as a link (`on` false) or as a card; true when the note changed.
async function switchCard(plugin, host, on) {
  const { ref, where } = host.orbitCard || {};
  if (!ref) return false;
  const named = plugin.settings.namedLinks;
  if (where?.view) {
    const { view } = where;
    const line = attempt(() => view.state.doc.lineAt(view.posAtDOM(host)));
    const change = line && switchLink(line.text, on, named, shortText);
    if (!change || !sameUrl(change.url, ref.url)) return false;
    view.dispatch({ changes: { from: line.from + change.from, to: line.from + change.to, insert: change.insert }, userEvent: 'input' });
    return true;
  }
  const file = plugin.app.vault.getAbstractFileByPath(where?.sourcePath || '');
  let changed = false;
  if (file && 'extension' in file) {
    const section = attempt(() => where.ctx?.getSectionInfo?.(where.el));
    await plugin.app.vault.process(file, (text) => {
      const lines = text.split('\n');
      const last = section ? Math.min(section.lineEnd, lines.length - 1) : lines.length - 1;
      const found = [];
      for (let i = section ? section.lineStart : 0; i <= last; i += 1) {
        const link = parseLinkLine(lines[i]);
        if (link && isCard(link, named) !== on && sameUrl(link.url, ref.url)) found.push(i);
      }
      if (found.length !== 1) return text;
      const index = found[0], change = switchLink(lines[index], on, named, shortText);
      lines[index] = lines[index].slice(0, change.from) + change.insert + lines[index].slice(change.to);
      changed = true;
      return lines.join('\n');
    });
  }
  if (!changed) new Notice(lang.T.lineNotFound);
  return changed;
}

function openMenu(plugin, host, event) {
  const { ref } = host.orbitCard || {};
  if (!ref) return;
  const T = lang.T, href = safeUrl(ref.url), menu = new Menu();
  menu.addItem((item) => item.setTitle(T.showAsLink).setIcon('link').onClick(() => switchCard(plugin, host, false)));
  menu.addItem((item) => item.setTitle(T.copyLink).setIcon('copy').onClick(() => navigator.clipboard?.writeText(ref.url)));
  if (href) menu.addItem((item) => item.setTitle(T.openInBrowser).setIcon('external-link').onClick(() => window.open(href, '_blank')));
  menu.showAtMouseEvent(event);
}

// The menu button, added after each render (renders empty the host), and the context menu, added once per host.
function addMenu(plugin, host) {
  const button = host.createEl('button', { cls: 'tweet-card-menu clickable-icon', attr: { type: 'button', 'aria-label': lang.T.cardMenu } });
  setIcon(button, 'more-horizontal');
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openMenu(plugin, host, event);
  });
  if (host.orbitMenu) return;
  host.orbitMenu = true;
  host.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openMenu(plugin, host, event);
  });
}

// The command: the link alone on the cursor's line becomes a card, or a card becomes a link.
function toggleLine(plugin, checking, editor) {
  const lineNo = editor.getCursor().line, text = editor.getLine(lineNo);
  const link = parseLinkLine(text);
  if (!link) return false;
  if (checking) return true;
  const named = plugin.settings.namedLinks;
  const change = switchLink(text, !isCard(link, named), named, shortText);
  editor.replaceRange(change.insert, { line: lineNo, ch: change.from }, { line: lineNo, ch: change.to });
  return true;
}

module.exports = { switchCard, openMenu, addMenu, toggleLine };
