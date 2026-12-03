import { createHash } from 'node:crypto';
import { waitSynced, sleep, afterFrames, pollUntil } from '../lib.mjs';

const PAGE = '产品与研发/键盘测试/分区.md';
const hex = text => createHash('sha256').update(text).digest('hex');
const rows = (kind, count, at) => Array.from({ length: count }, (_, index) => ({
  id: hex(`keys-${kind}-${index}`), group: `${kind}:keys:${index}`, kind, reason: kind === 'edit' ? 'edit' : 'mention', sender: 'bob', senders: ['bob'],
  path: PAGE, line: index + 1, at: at - index * 1000, count: 1,
}));
const focusFacts = host => host.eval(() => {
  const active = document.activeElement, modal = document.querySelector('.modal-container .modal.orbit-board-dialog');
  return { open: Boolean(modal), inModal: Boolean(modal && modal.contains(active)), inDescription: Boolean(active?.closest?.('.orbit-board-editor-description')),
    tag: active?.tagName?.toLowerCase() || '', label: active?.getAttribute?.('aria-label') || active?.textContent?.trim().slice(0, 30) || '' };
});

export default {
  name: 'board-notify-keys', title: 'Keyboard: Escape in the New task description leaves the field before it closes the dialog; the inbox sections resize by keyboard',
  devices: ['maint'], fixture: 'teamhub', timeout: 600000,
  async run(ctx) {
    const maint = ctx.hosts.maint;
    await waitSynced(maint);
    await maint.eval(() => { window.app.commands.executeCommandById('orbit-board:new-task'); return true; });
    const opened = await pollUntil(() => maint.eval(() => Boolean(document.querySelector('.modal-container .modal.orbit-board-dialog .orbit-board-editor-title input'))), { tries: 20, waitMs: 250 });
    ctx.require(opened, 'the New task dialog opens');
    await maint.eval(() => { document.querySelector('.modal-container .modal.orbit-board-dialog .orbit-board-editor-title input').focus(); return true; });
    const walk = [];
    for (let press = 0; press < 40; press++) {
      await maint.key('Tab', 'Tab', 9); await sleep(80);
      const now = await focusFacts(maint);
      walk.push(now);
      if (/创建|Create/.test(now.label)) break;
    }
    const typed = await maint.eval(() => [...document.querySelectorAll('.modal .cm-content')].map(node => node.textContent).join(''));
    ctx.check('qa-12: Tab walks from the title through every field to Create without staying in the description or typing into it', walk.some(stop => /创建|Create/.test(stop.label)) && walk.filter(stop => stop.inDescription).length === 1 && walk.every(stop => stop.inModal) && !/\t/.test(typed),
      { presses: walk.length, stops: walk.map(stop => `${stop.tag}:${stop.label.slice(0, 12)}`) });
    await maint.eval(() => { document.querySelector('.modal-container .modal.orbit-board-dialog .orbit-board-editor-title input').focus(); return true; });
    await maint.key('Tab', 'Tab', 9); await sleep(200);
    const inDescription = await focusFacts(maint);
    ctx.check('Tab from the title enters the description', inDescription.inDescription, inDescription);
    await maint.cdp.send('Input.insertText', { text: 'abc' }); await sleep(200);
    await maint.key('Escape', 'Escape', 27); await sleep(300);
    const afterOne = await focusFacts(maint);
    ctx.check('the first Escape in the description leaves the field for the next control and keeps the dialog open', afterOne.open && afterOne.inModal && !afterOne.inDescription, afterOne);
    const kept = await maint.eval(() => window.app.plugins.plugins['orbit-board'].modals ? [...window.app.plugins.plugins['orbit-board'].modals].map(modal => modal.descriptionEditor?.getValue?.() || '').join('') : '');
    ctx.check('what was typed in the description stays', kept.includes('abc'), kept);
    await maint.key('Escape', 'Escape', 27); await sleep(400);
    const afterTwo = await focusFacts(maint);
    ctx.check('the next Escape closes the dialog', !afterTwo.open, afterTwo);

    const now = Date.now();
    const seeded = await maint.eval(async rows => {
      const plugin = window.app.plugins.plugins['orbit-notify'], api = plugin.provider(), actor = api.getActor();
      await plugin.delivery.ingest(actor, { rows, quiet: true }, api);
      plugin.markActivity(rows.map(row => row.id), false, actor);
      plugin.setTab('activity');
      await plugin.api.open();
      return plugin.delivery.inbox(actor).length;
    }, [...rows('mention', 3, now - 60000), ...rows('edit', 3, now - 120000)]);
    ctx.check('three mentions and three edits are in the inbox', seeded >= 6, String(seeded));
    await maint.eval(() => { const plugin = window.app.plugins.plugins['orbit-notify']; for (const pane of ['mentions', 'edits']) plugin.setPaneOpen('activity', pane, true); window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0]?.view?.render(true); return true; });
    const divider = await pollUntil(() => maint.eval(() => {
      const line = [...document.querySelectorAll('.orbit-notify-panes .orbit-ui-pane-divider, .orbit-ui-panes > .orbit-ui-pane-divider')].find(node => !node.classList.contains('is-inert'));
      return line ? { tab: line.tabIndex, role: line.getAttribute('role'), now: line.getAttribute('aria-valuenow'), min: line.getAttribute('aria-valuemin'), max: line.getAttribute('aria-valuemax'), label: line.getAttribute('aria-label') } : null;
    }), { tries: 20, waitMs: 300 });
    ctx.check('between two open sections the divider is a focusable separator with its value', divider && divider.tab === 0 && divider.role === 'separator' && divider.now !== null && divider.min === '0' && divider.max === '100' && Boolean(divider.label), divider);
    await maint.eval(() => { [...document.querySelectorAll('.orbit-ui-pane-divider')].find(node => !node.classList.contains('is-inert'))?.focus(); return true; });
    await maint.key('ArrowDown', 'ArrowDown', 40); await sleep(150);
    await maint.key('ArrowDown', 'ArrowDown', 40); await sleep(250);
    const moved = await maint.eval(() => { const line = document.activeElement; return { focused: line?.classList?.contains('orbit-ui-pane-divider') || false, now: line?.getAttribute?.('aria-valuenow') }; });
    ctx.check('the arrow keys resize the sections from the divider', moved.focused && Number(moved.now) > Number(divider?.now), { before: divider?.now, after: moved });
    await ctx.shot(maint, 'inbox-sections');
  },
};
