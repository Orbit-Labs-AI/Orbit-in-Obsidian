import { writeFile } from 'node:fs/promises';
import { clickPoint, sleep, waitSynced, writeNote, syncNow, git, diskPath } from '../lib.mjs';

const key = async (host, name, code, keyCode, text) => {
  await host.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: keyCode, ...(text ? { text, unmodifiedText: text } : {}) });
  await host.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode });
  await sleep(250);
};
const focused = host => host.eval(() => {
  const node = document.activeElement;
  if (!node || node === document.body) return { body: true };
  return { tag: node.tagName.toLowerCase(), cls: String(node.className).slice(0, 60), label: (node.getAttribute('aria-label') || node.getAttribute('placeholder') || node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40), inModal: Boolean(node.closest('.modal')) };
});
async function axOf(host, selector) {
  const { root } = await host.cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeIds } = await host.cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
  const out = [];
  for (const nodeId of nodeIds.slice(0, 80)) {
    const tree = await host.cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false }).catch(() => null);
    const node = tree?.nodes?.[0];
    const attrs = (await host.cdp.send('DOM.getAttributes', { nodeId }).catch(() => ({ attributes: [] }))).attributes;
    const cls = attrs[attrs.indexOf('class') + 1] || '';
    out.push({ role: node?.role?.value || null, name: (node?.name?.value || '').trim(), ignored: Boolean(node?.ignored), cls: cls.slice(0, 60) });
  }
  return out;
}
async function closeModals(host) {
  for (let attempt = 0; attempt < 4 && await host.eval(() => Boolean(document.querySelector('.modal-container'))); attempt++) {
    await host.eval(() => { const field = document.querySelector('.modal-container input'); field?.focus(); return true; });
    await key(host, 'Escape', 'Escape', 27);
  }
  return host.eval(() => document.querySelectorAll('.modal-container').length);
}

export default {
  name: 'qa-accessibility', fixture: 'teamhub', title: 'QA: keyboard and screen-reader access to the Board, Notify, properties and dialogs, read from the accessibility tree (qa-11 to qa-14)', devices: ['maint'], timeout: 600000,
  async run(ctx) {
    const { maint } = ctx.hosts;
    await waitSynced(maint);
    ctx.defer(() => closeModals(maint));
    ctx.defer(() => maint.cdp.send('Emulation.setEmulatedMedia', { features: [] }).catch(() => null));

    await ctx.step('the New task dialog: semantics and Tab order', async () => {
      await closeModals(maint);
      await maint.eval(async () => { window.app.commands.executeCommandById('orbit-board:new-task'); await new Promise(resolve => setTimeout(resolve, 1500)); return true; });
      const dialog = (await axOf(maint, '.modal-container .modal'))[0];
      ctx.check('qa-14: the New task dialog is announced as a modal dialog with its title', dialog?.role === 'dialog' && dialog.name.length > 0 && await maint.eval(() => document.querySelector('.modal-container .modal')?.getAttribute('aria-modal') === 'true'), dialog);
      const start = await focused(maint);
      ctx.check('the dialog opens with the focus in its title field', start.inModal && start.tag === 'input', start);
      const stops = [];
      for (let press = 0; press < 40; press++) {
        await key(maint, 'Tab', 'Tab', 9);
        stops.push(await focused(maint));
        if (/创建|Create/.test(stops[stops.length - 1].label || '')) break;
      }
      const description = await maint.eval(() => [...document.querySelectorAll('.modal .cm-content')].map(node => node.textContent).join(''));
      ctx.check('qa-12: Tab from the title reaches the dialog\'s Create button', stops.some(stop => /创建|Create/.test(stop.label || '')), stops.map(stop => stop.body ? 'body' : stop.tag + ':' + stop.label));
      ctx.check('qa-12: Tab writes nothing into the description', !/\t/.test(description), { tabs: (description.match(/\t/g) || []).length });
      await ctx.shot(maint, 'new-task-after-tabs');
      await closeModals(maint);
    });

    await ctx.step('the people controls of a page: keyboard and targets', async () => {
      const page = '产品与研发/协作测试/qa-无障碍-' + Date.now().toString(36) + '.md';
      await writeNote(maint, page, '---\nadded: 2026-12-01\nupdated: 2026-12-01\nAuthor:\n  - maint\nOwner: maint\nAgent: []\nReviewer: []\nTypes:\n  - 文档\n---\n\n# 无障碍\n\n正文。\n');
      await maint.eval(async page => { const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(page), { active: true, state: { mode: 'source' } }); await new Promise(resolve => setTimeout(resolve, 1500)); return true; }, page);
      const chip = await maint.eval(() => { const node = document.querySelector('.workspace-leaf.mod-active .metadata-property .orbit-author-chip'); if (!node) return null; node.scrollIntoView({ block: 'center' }); const box = node.getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }; });
      if (chip) { await maint.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: chip.x, y: chip.y, button: 'none' }); await sleep(400); }
      const remove = await maint.eval(() => { const button = document.querySelector('.workspace-leaf.mod-active .metadata-property .orbit-author-remove'); if (!button) return null; const box = button.getBoundingClientRect(); return { width: Math.round(box.width), height: Math.round(box.height), label: button.getAttribute('aria-label'), opacity: getComputedStyle(button).opacity }; });
      ctx.check('qa-11: the remove button of a person is at least 24 x 24 px', Boolean(remove) && remove.width >= 24 && remove.height >= 24, remove);
      const row = await maint.eval(() => { const row = [...document.querySelectorAll('.workspace-leaf.mod-active .metadata-property')].find(item => (item.dataset.propertyKey || '').toLowerCase() === 'author'); row?.focus(); return document.activeElement === row; });
      ctx.require(row, 'the Author row takes the focus');
      const path = [];
      let opened = false;
      for (const [name, code, keyCode, text] of [['Enter', 'Enter', 13, '\r'], ['Tab', 'Tab', 9], ['Tab', 'Tab', 9], ['Tab', 'Tab', 9]]) {
        await key(maint, name, code, keyCode, text);
        const now = await focused(maint);
        path.push(name + ' -> ' + (now.body ? 'body' : now.label));
        if (/选择文档作者|Choose document authors/.test(now.label || '')) { await key(maint, 'Enter', 'Enter', 13, '\r'); }
        opened = await maint.eval(() => Boolean(document.querySelector('.modal.orbit-member-picker')));
        if (opened) break;
      }
      ctx.check('qa-11: the keyboard reaches the Author row\'s choose button and opens the member picker', opened, path);
      if (opened) {
        const picker = (await axOf(maint, '.modal.orbit-member-picker'))[0];
        ctx.check('the member picker is announced as a dialog', picker?.role === 'dialog', picker);
        await key(maint, 'Escape', 'Escape', 27);
      }
      await closeModals(maint);
    });

    await ctx.step('the Board\'s menu and names, Notify\'s rows and team activity', async () => {
      await maint.eval(async () => { window.app.commands.executeCommandById('orbit-board:open-board'); await new Promise(resolve => setTimeout(resolve, 2000)); window.app.commands.executeCommandById('orbit-notify:open-bulletin'); await new Promise(resolve => setTimeout(resolve, 2500)); await window.app.plugins.plugins['orbit-notify'].api.open(); await new Promise(resolve => setTimeout(resolve, 1500)); return true; });
      const more = await maint.eval(() => { const button = document.querySelector('.workspace-leaf-content[data-type="orbit-board"] .orbit-ui-toolbar-more'); if (!button || !button.getClientRects().length) return false; button.focus(); return document.activeElement === button; });
      if (more) {
        await key(maint, 'Enter', 'Enter', 13, '\r');
        const menu = await maint.eval(() => { const node = [...document.querySelectorAll('.orbit-ui-popover, [role="menu"]')].filter(item => item.getClientRects().length).pop(); return node ? { role: node.getAttribute('role'), focusInside: node.contains(document.activeElement) } : null; });
        await key(maint, 'Escape', 'Escape', 27);
        const back = await maint.eval(() => document.activeElement?.classList?.contains('orbit-ui-toolbar-more') === true);
        ctx.check('the Board\'s More menu is a menu that takes the focus and gives it back on Escape', menu?.role === 'menu' && menu.focusInside && back, { menu, back });
      } else ctx.note('the Board\'s More button is not shown at this width');
      const unnamed = [];
      for (const [surface, selector] of [['Board', '.workspace-leaf-content[data-type="orbit-board"] button'], ['inbox', '.workspace-leaf-content[data-type="orbit-notify-inbox"] button'], ['team activity', '.workspace-leaf-content[data-type="orbit-notify-bulletin"] button']]) {
        for (const node of await axOf(maint, selector)) if (!node.ignored && !node.name) unnamed.push(surface + ': ' + node.cls);
      }
      ctx.check('every button of the Board, the inbox and team activity has an accessible name', unnamed.length === 0, unnamed.slice(0, 10));
      if (!await maint.eval(() => document.querySelectorAll('.workspace-leaf-content[data-type="orbit-notify-bulletin"] .orbit-notify-feed-row').length)) {
        const device = ctx.device('maint'), path = '产品与研发/协作测试/qa-成员动态-' + Date.now().toString(36) + '.md';
        await maint.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.pause(0); return true; });
        try {
          await writeFile(diskPath(device, path), '---\nadded: 2026-12-01\nupdated: 2026-12-01\nAuthor:\n  - bob\nOwner: bob\nAgent: []\nReviewer: []\nTypes:\n  - 文档\n---\n\n# 成员动态\n\nbob 写的一页。\n');
          await git(device, ['add', '--', path]);
          await git(device, ['commit', '-q', '-m', 'docs: a page by bob', '--', path], { GIT_AUTHOR_NAME: 'bob', GIT_AUTHOR_EMAIL: 'bob@users.noreply.github.com', GIT_COMMITTER_NAME: 'bob', GIT_COMMITTER_EMAIL: 'bob@users.noreply.github.com' });
        } finally { await maint.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.resume(); return true; }); }
        await syncNow(maint);
        await maint.waitFor(async () => {
          try { await window.app.plugins.plugins['orbit-notify'].api.refresh(); } catch {}
          window.app.commands.executeCommandById('orbit-notify:open-bulletin');
          await new Promise(resolve => setTimeout(resolve, 1500));
          return document.querySelectorAll('.workspace-leaf-content[data-type="orbit-notify-bulletin"] .orbit-notify-feed-row').length > 0;
        }, [], { timeout: 45000, interval: 2000, label: 'a row in team activity' }).catch(() => null);
      }
      const feedRows = await maint.eval(() => document.querySelectorAll('.workspace-leaf-content[data-type="orbit-notify-bulletin"] .orbit-notify-feed-row').length);
      const rows = await axOf(maint, '.workspace-leaf-content[data-type="orbit-notify-bulletin"] .orbit-notify-feed-row');
      const bad = rows.filter(node => !node.ignored && (node.role === 'generic' || !node.name));
      ctx.check('qa-13: every focusable row of team activity has a role and an accessible name', feedRows > 0 && bad.length === 0, { feedRows, unnamedOrGeneric: bad.slice(0, 5) });
    });

    await ctx.step('reduced motion', async () => {
      await maint.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await sleep(300);
      const moving = await maint.eval(() => {
        const roots = ['.workspace-leaf-content[data-type="orbit-notify-inbox"]', '.workspace-leaf-content[data-type="orbit-board"]', '.workspace-leaf-content[data-type="orbit-notify-bulletin"]'];
        const out = [];
        for (const selector of roots) for (const node of document.querySelectorAll(selector + ' *')) {
          const style = getComputedStyle(node);
          const seconds = value => Math.max(...String(value).split(',').map(part => parseFloat(part) * (part.trim().endsWith('ms') ? 0.001 : 1)));
          const transition = /transform|all|top|height|margin/.test(style.transitionProperty) ? seconds(style.transitionDuration) : 0;
          const animation = style.animationName !== 'none' ? seconds(style.animationDuration) : 0;
          if (transition > 0.01 || animation > 0.01) out.push(String(node.className).slice(0, 50) + ' ' + style.transitionProperty.slice(0, 30) + ' ' + style.transitionDuration + ' ' + style.animationName);
        }
        return [...new Set(out)].slice(0, 12);
      });
      ctx.check('with prefers-reduced-motion, no Orbit element of the Board, the inbox or team activity moves (transform, position or size transitions and animations)', moving.length === 0, moving);
      await maint.cdp.send('Emulation.setEmulatedMedia', { features: [] });
    });
  },
};
