// Orbit Cards (plugin orbit-tweet-card), without the internet: a link titled "card" to a GitHub issue renders as a
// card from a stubbed Orbit Projects API (lookup answers from "its cache", fetchCard is never needed), the card
// menu's action "show as link" removes the title and the card goes, a pasted GitHub URL becomes a card link on an
// empty line and a plain short link inside a sentence (one undo removes it), and the request policy refuses local
// addresses. The plugin's own paste and switch functions are driven with a synthetic clipboard event and the card's
// host; they are internals, so the scenario feature-detects them and reports BLOCKED when they are missing.
import { writeNote, readNote, sleep, Blocked } from '../lib.mjs';

const NOTE = '产品与研发/示例项目/卡片.md';
const URL = 'https://github.com/acme/widgets/issues/3';
const CARD_LINE = `[acme/widgets#3](${URL} "card")`;
const LINK_LINE = `[acme/widgets#3](${URL})`;

export default {
  name: 'cards', fixture: 'teamhub', devices: ['maint'], timeout: 180000,
  title: 'Orbit Cards: a "card" link to GitHub renders through Orbit Projects, the menu switches it off, paste writes short links, local hosts are refused',
  async run(ctx) {
    const maint = ctx.hosts.maint;
    const ready = await maint.eval(() => {
      const plugin = window.app.plugins.plugins['orbit-tweet-card'];
      return Boolean(plugin) && ['paste', 'switchCard', 'fetchable'].every(name => typeof plugin[name] === 'function');
    });
    if (!ready) throw new Blocked('orbit-tweet-card is not loaded, or it has no paste, switchCard and fetchable');
    // Orbit Projects' card API, stubbed: the real plugin's api (if it runs) is put back at the end.
    await maint.eval(() => {
      const plugins = window.app.plugins.plugins, real = plugins['orbit-projects'];
      const api = {
        version: 1, connected: () => true, fetchCard: async () => null,
        lookup: url => (/github\.com\/acme\/widgets\/issues\/3\b/.test(url) ? { repo: 'acme/widgets', number: 3, kind: 'issue', title: 'Widget fails to load', state: 'open', draft: false, updated: '2026-11-01T00:00:00Z' } : null),
      };
      window.__e2eProjects = real ? { api: real.api } : { stub: true };
      if (real) real.api = api; else plugins['orbit-projects'] = { api };
      return true;
    });
    try {
      // Reading view: the "card" line becomes a GitHub card; the same link inside a sentence stays a link.
      await writeNote(maint, NOTE, `## 卡片\n\n${CARD_LINE}\n\n正文里的链接 ${LINK_LINE} 保持为链接。\n\n插入点：\n`);
      await maint.eval(async rel => { const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(rel), { active: true, state: { mode: 'preview' } }); return true; }, NOTE);
      const shown = await maint.waitFor(rel => {
        const view = window.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).find(v => v.file?.path === rel);
        const root = view?.previewMode?.containerEl;
        const card = root?.querySelector('.link-card');
        return card ? { text: card.innerText, hosts: root.querySelectorAll('.tweet-card-host').length, links: root.querySelectorAll('a.external-link').length } : null;
      }, [NOTE], { timeout: 20000, label: 'GitHub card in Reading view' }).catch(error => ({ error: error.message }));
      ctx.check('the "card" link renders a GitHub card with the title from Orbit Projects', Boolean(shown?.text?.includes('Widget fails to load')), shown);
      ctx.check('the card shows the issue number and state', Boolean(shown?.text?.includes('#3')) && /开放|Open/.test(shown?.text || ''), shown?.text);
      ctx.check('the link inside a sentence stays a link (one card, one link)', shown?.hosts === 1 && shown?.links >= 1, shown);
      await ctx.shot(maint, 'github-card');

      // The card menu's "show as link": the note loses the title, and the card goes.
      const switched = await maint.eval(async rel => {
        const view = window.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).find(v => v.file?.path === rel);
        const root = view?.previewMode?.containerEl;
        const host = root?.querySelector('.link-card')?.closest('.tweet-card-host');
        if (!host) return 'no card host';
        return window.app.plugins.plugins['orbit-tweet-card'].switchCard(host, false);
      }, NOTE);
      ctx.check('the menu action reports a change', switched === true, switched);
      const text = await readNote(maint, NOTE);
      ctx.check('the note now holds the link without "card"', Boolean(text?.includes(`\n${LINK_LINE}\n`)) && !text.includes('"card"') && !text.includes('nocard'), text);
      const gone = await maint.waitFor(rel => {
        const view = window.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).find(v => v.file?.path === rel);
        const root = view?.previewMode?.containerEl;
        return root && !root.querySelector('.tweet-card-host') ? true : null;
      }, [NOTE], { timeout: 15000, label: 'card gone' }).catch(() => false);
      ctx.check('Reading view shows no card any more', gone === true);

      // Paste in Live Preview: on an empty line a card link, inside a line a plain link that one undo removes.
      const pasted = await maint.eval(async (rel, url) => {
        const leaf = window.app.workspace.getLeavesOfType('markdown').find(l => l.view.file?.path === rel);
        await leaf.setViewState({ type: 'markdown', state: { file: rel, mode: 'source', source: false } });
        await new Promise(r => setTimeout(r, 500));
        const view = leaf.view, editor = view.editor, plugin = window.app.plugins.plugins['orbit-tweet-card'];
        const paste = () => {
          let evt;
          try { const data = new DataTransfer(); data.setData('text/plain', url); evt = new ClipboardEvent('paste', { clipboardData: data, cancelable: true }); } catch { evt = null; }
          if (!evt?.clipboardData) evt = { defaultPrevented: false, clipboardData: { getData: () => url }, preventDefault() { this.defaultPrevented = true; } };
          return { handled: plugin.paste(evt, editor, view), prevented: evt.defaultPrevented };
        };
        const lines = editor.getValue().split('\n');
        // An empty line at the end of the note.
        const empty = lines.length - 1;
        editor.setCursor({ line: empty, ch: 0 });
        const first = paste();
        const cardLine = editor.getLine(empty);
        // Inside a line: after "插入点：", a moment later, so the editor's history keeps the two pastes apart.
        await new Promise(r => setTimeout(r, 600));
        const at = editor.getValue().split('\n').findIndex(line => line.startsWith('插入点：'));
        editor.setCursor({ line: at, ch: editor.getLine(at).length });
        const second = paste();
        const inline = editor.getLine(at);
        await new Promise(r => setTimeout(r, 800));
        const hosts = view.editor.cm.dom.querySelectorAll('.tweet-card-host').length;
        editor.undo();
        const undone = editor.getLine(at);
        return { first, cardLine, second, inline, hosts, undone };
      }, NOTE, URL);
      ctx.check('a paste on an empty line is handled', pasted?.first?.handled === true && pasted.first.prevented === true, pasted?.first);
      ctx.check('it inserts the short card link', pasted?.cardLine === CARD_LINE, pasted?.cardLine);
      ctx.check('a paste inside a line inserts the short link without "card"', pasted?.inline === `插入点：${LINK_LINE}`, pasted?.inline);
      ctx.check('only the pasted line alone shows as a card in Live Preview', pasted?.hosts === 1, pasted?.hosts);
      ctx.check('one undo removes the whole pasted link', pasted?.undone === '插入点：', pasted?.undone);
      await ctx.shot(maint, 'pasted');

      // The request policy: no local, private or non-https target.
      const refused = await maint.eval(() => {
        const plugin = window.app.plugins.plugins['orbit-tweet-card'];
        return ['http://127.0.0.1', 'https://10.0.0.5/x', 'file:///etc/hosts'].map(url => [url, plugin.fetchable(url)]);
      });
      ctx.check('fetchable refuses http://127.0.0.1, https://10.0.0.5/x and file:///etc/hosts', refused.every(([, ok]) => ok === false), refused);
    } finally {
      await maint.eval(() => {
        const saved = window.__e2eProjects, plugins = window.app.plugins.plugins;
        if (saved?.stub) delete plugins['orbit-projects']; else if (saved && plugins['orbit-projects']) plugins['orbit-projects'].api = saved.api;
        delete window.__e2eProjects;
        return true;
      });
      await sleep(200);
    }
  },
};
