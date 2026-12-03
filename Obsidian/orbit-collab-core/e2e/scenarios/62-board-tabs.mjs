import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { waitSynced, sleep, clickElement, afterFrames, pluginRequest } from '../lib.mjs';

const NARROW = 240, MIDDLE = 320, NORMAL = 760;
const openBoard = host => host.eval(async () => Boolean(await window.app.plugins.plugins['orbit-board'].openBoard()));
const boardWidth = (host, width) => host.eval(width => {
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view;
  if (!view) return 0;
  view.containerEl.style.maxWidth = width ? `${width}px` : '';
  return Math.round(view.containerEl.getBoundingClientRect().width);
}, width);
const strip = host => host.eval(() => {
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view, control = view?.tabsControl?.el;
  if (!control) return null;
  const box = control.getBoundingClientRect(), bar = control.closest('.orbit-ui-toolbar')?.getBoundingClientRect();
  const tabs = [...control.querySelectorAll(':scope > button')].map(tab => {
    const rect = tab.getBoundingClientRect();
    return { id: tab.dataset.id, inView: rect.width > 0 && rect.left >= box.left - 1 && rect.right <= box.right + 1, checked: tab.getAttribute('aria-checked') === 'true', count: tab.querySelector('.orbit-ui-count')?.textContent || '' };
  });
  const steps = [...control.querySelectorAll(':scope > .orbit-ui-segmented-step')].map(step => ({ side: step.classList.contains('mod-start') ? 'start' : 'end', icon: Boolean(step.querySelector('svg')), shown: getComputedStyle(step).opacity === '1' }));
  return { mode: view.mode, steps, overflowing: control.classList.contains('is-overflowing'), start: control.classList.contains('can-scroll-start'), end: control.classList.contains('can-scroll-end'),
    inside: Boolean(bar) && box.left >= bar.left - 1 && box.right <= bar.right + 1, width: Math.round(box.width), tabs };
});
const chosen = facts => facts?.tabs.find(tab => tab.checked);
async function zoom(ctx, host, name) {
  const box = await host.eval(() => { const node = document.querySelector('.orbit-board .orbit-ui-toolbar:not(.mod-sub)'); if (!node) return null; const r = node.getBoundingClientRect(); return { x: Math.max(0, r.left - 4), y: Math.max(0, r.top - 4), width: Math.min(r.width + 8, window.innerWidth), height: r.height + 8 }; });
  if (!box) return null;
  const { data } = await host.cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 2 } });
  const dir = path.join(ctx.results, 'shots'), file = path.join(dir, `board-tabs-${host.name}-${name}.png`);
  await mkdir(dir, { recursive: true }); await writeFile(file, Buffer.from(data, 'base64'));
  return file;
}
const press = async (host, key, code) => { await host.key(key, key, code); await sleep(250); return strip(host); };

export default {
  name: 'board-tabs', title: 'Board: all six tabs stay reachable at every width, by pointer and by keyboard, with the chosen tab in view and the counts kept',
  devices: ['maint'], fixture: 'teamhub', timeout: 600000,
  async run(ctx) {
    const maint = ctx.hosts.maint;
    await waitSynced(maint);
    const task = await pluginRequest(maint, 'orbit-identity', { operation: 'task.create', values: { title: '标签条任务 62', assignees: ['maint'] } });
    ctx.check('maint has a task, so the Tasks tab has a count', task.ok, JSON.stringify(task).slice(0, 160));
    ctx.require(await openBoard(maint), 'the Board opens');
    ctx.defer(() => boardWidth(maint, 0));
    await maint.eval(() => { window.app.workspace.getLeavesOfType('orbit-board')[0].view.selectTab('tasks', ''); return true; });
    await sleep(500);
    await boardWidth(maint, NORMAL); await afterFrames(maint, 6); await sleep(300);
    const normal = await strip(maint);
    ctx.check(`at ${NORMAL} px every tab shows whole, without scrolling, with its count`, normal && normal.tabs.length === 6 && !normal.overflowing && normal.tabs.every(tab => tab.inView) && normal.tabs.some(tab => tab.count), normal);
    await ctx.shot(maint, 'board-tabs-normal');
    await zoom(ctx, maint, 'normal-2x');

    await boardWidth(maint, NARROW); await afterFrames(maint, 6); await sleep(300);
    const narrow = await strip(maint);
    ctx.check(`at ${NARROW} px the tab strip scrolls inside the header instead of being cut off, offers its end step and keeps the chosen tab in view`,
      narrow && narrow.overflowing && narrow.end && !narrow.start && narrow.inside && chosen(narrow)?.inView && narrow.tabs.some(tab => !tab.inView), narrow);
    await ctx.shot(maint, 'board-tabs-narrow');
    await zoom(ctx, maint, 'narrow-2x');
    const narrowRows = await maint.eval(() => {
      const board = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view?.board;
      return [...(board?.querySelectorAll('.orbit-board-row') || [])].filter(row => row.getClientRects().length).slice(0, 6).map(row => {
        const box = row.getBoundingClientRect(), title = row.querySelector('.orbit-board-title'), avatar = row.querySelector('.is-assignees .orbit-person')?.getBoundingClientRect();
        return { title: Math.round(title?.getBoundingClientRect().width || 0), text: (title?.textContent || '').trim().length, avatarWhole: !avatar || (avatar.left >= box.left - 0.5 && avatar.right <= box.right + 0.5) };
      });
    });
    ctx.check(`at ${NARROW} px every task row keeps a readable title and a whole avatar: the secondary columns give way first`, narrowRows.length > 0 && narrowRows.every(row => row.text > 0 && row.title >= 40 && row.avatarWhole), narrowRows);
    { const box = await maint.eval(() => { const step = document.querySelector('.orbit-board .orbit-board-tabs > .orbit-ui-segmented-step.mod-end'); const r = step.getBoundingClientRect(); return { x: r.left - 30, y: r.top - 4, width: r.width + 40, height: r.height + 8, bg: getComputedStyle(step).backgroundColor, before: getComputedStyle(step, '::before').backgroundImage.slice(0, 80), well: getComputedStyle(step.parentNode).backgroundColor }; });
      const { data } = await maint.cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 6 } });
      await writeFile(path.join(ctx.results, 'shots', 'board-tabs-step-6x.png'), Buffer.from(data, 'base64')); }
    ctx.check('the end step shows its chevron while the strip can scroll that way', narrow.steps.find(step => step.side === 'end')?.icon && narrow.steps.find(step => step.side === 'end')?.shown && !narrow.steps.find(step => step.side === 'start')?.shown, narrow.steps);

    const seen = new Set(narrow.tabs.filter(tab => tab.inView).map(tab => tab.id));
    let facts = narrow;
    for (let step = 0; step < 6 && facts.end; step++) {
      await clickElement(maint, '.orbit-board .orbit-board-tabs > .orbit-ui-segmented-step.mod-end');
      await sleep(450);
      facts = await strip(maint);
      for (const tab of facts.tabs) if (tab.inView) seen.add(tab.id);
    }
    ctx.check('by pointer, the end step brings every tab into view, the message board tab last', seen.size === 6 && facts.tabs.find(tab => tab.id === 'notices')?.inView && facts.start && !facts.end, { seen: [...seen], facts });
    await clickElement(maint, '.orbit-board .orbit-board-tabs > button[data-id="notices"]');
    await sleep(400);
    facts = await strip(maint);
    ctx.check('a click on the message board tab, reached by scrolling, opens the message board', facts.mode === 'notices' && chosen(facts)?.id === 'notices' && chosen(facts)?.inView, facts);
    await ctx.shot(maint, 'board-tabs-narrow-end');
    await zoom(ctx, maint, 'narrow-end-2x');
    ctx.check('at the end the start step shows its chevron and the end step is gone', facts.steps.find(step => step.side === 'start')?.icon && facts.steps.find(step => step.side === 'start')?.shown && !facts.steps.find(step => step.side === 'end')?.shown, facts.steps);

    await maint.eval(() => window.app.workspace.getLeavesOfType('orbit-board')[0].view.tabsControl.el.querySelector('button[aria-checked="true"]').focus());
    const home = await press(maint, 'Home', 36);
    const end = await press(maint, 'End', 35);
    const left = await press(maint, 'ArrowLeft', 37);
    ctx.check('by keyboard, Home, End and the arrows choose the first, the last and the previous tab, each scrolled into view',
      chosen(home)?.id === 'tasks' && chosen(home)?.inView && chosen(end)?.id === 'notices' && chosen(end)?.inView && chosen(left)?.id === 'posts' && chosen(left)?.inView && left.mode === 'posts',
      { home: chosen(home), end: chosen(end), left: chosen(left), mode: left.mode });
    await press(maint, 'End', 35);
    await boardWidth(maint, MIDDLE); await afterFrames(maint, 6); await sleep(300);
    const middle = await strip(maint);
    await boardWidth(maint, NARROW); await afterFrames(maint, 6); await sleep(300);
    const back = await strip(maint);
    ctx.check('when the Board changes width the chosen tab stays in view', chosen(middle)?.id === 'notices' && chosen(middle)?.inView && chosen(back)?.inView, { middle: chosen(middle), back: chosen(back) });
    const counted = await maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; return [...view.tabs].map(([id, tab]) => [id, tab.querySelector('.orbit-ui-count')?.textContent || '']); });
    ctx.check('the counts stay in the tabs at every width', counted.length === 6 && counted.some(([, count]) => count), counted);
    await boardWidth(maint, 0);
    const errors = await maint.eval(() => (window.app.orbitDiagnostics?.recent?.(200) || []).filter(record => record.level === 'error' && /board|kit/i.test(record.source || record.scope || '')).length);
    ctx.check('no error of Board or the kit', errors === 0, String(errors));
  },
};
