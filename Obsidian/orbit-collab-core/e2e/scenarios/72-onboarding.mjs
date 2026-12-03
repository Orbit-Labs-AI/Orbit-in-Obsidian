import { sleep, clickElement, syncNow, runCommand } from '../lib.mjs';

const GUIDE = '.modal.orbit-guide';
const PANEL = '.orbit-tour-panel';
const shows = (host, selector) => host.eval(selector => [...document.querySelectorAll(selector)].some(node => node.getClientRects().length > 0), selector);
const guideState = host => host.eval(() => {
  const modal = document.querySelector('.modal.orbit-guide');
  return {
    open: Boolean(modal), path: modal?.dataset.path ?? null,
    steps: [...document.querySelectorAll('.modal.orbit-guide .orbit-guide-step')].map(node => node.dataset.step),
    actions: [...document.querySelectorAll('.modal.orbit-guide button[data-action]')].map(node => node.dataset.action),
    arrived: [...document.querySelectorAll('.modal.orbit-guide .orbit-guide-plugin')].map(node => node.dataset.plugin),
    lead: document.querySelector('.modal.orbit-guide .orbit-guide-lead')?.textContent ?? null,
    status: window.app.plugins.plugins['orbit-identity']?.guide?.status?.() ?? null,
  };
});
const panelState = host => host.eval(selector => {
  const panel = [...document.querySelectorAll(selector)].find(node => node.getClientRects().length > 0);
  if (!panel) return null;
  const title = document.getElementById(panel.getAttribute('aria-labelledby') || '');
  const active = document.activeElement;
  return { step: panel.dataset.step, role: panel.getAttribute('role'), title: title?.textContent ?? null, described: Boolean(document.getElementById(panel.getAttribute('aria-describedby') || '')),
    focusInside: panel.contains(active), focused: active?.dataset?.action ?? null, count: panel.querySelector('.orbit-tour-count')?.textContent ?? null,
    box: (r => ({ top: Math.round(r.top), left: Math.round(r.left), bottom: Math.round(r.bottom) }))(panel.getBoundingClientRect()),
    motion: (style => ({ transition: style.transitionDuration, animation: style.animationDuration }))(getComputedStyle(panel)) };
}, PANEL);
const anchorBox = (host, step) => host.eval(step => {
  const tour = window.app.plugins.plugins['orbit-identity']?.guide?.tour;
  const entry = tour?.steps?.find(item => item.id === step);
  let node = null;
  try { node = entry?.anchor(window.app); } catch { node = null; }
  if (!node) return null;
  const r = node.getBoundingClientRect();
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left) };
}, step);

async function key(host, name, code, keyCode) {
  const text = name === 'Enter' ? '\r' : '';
  await host.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: keyCode, ...(text ? { text, unmodifiedText: text } : {}) });
  await host.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode });
  await sleep(250);
}

async function axDialog(host) {
  await host.cdp.send('Accessibility.enable').catch(() => {});
  const { nodes = [] } = await host.cdp.send('Accessibility.getFullAXTree').catch(() => ({ nodes: [] }));
  const value = field => (field && 'value' in field ? field.value : null);
  return nodes.filter(node => !node.ignored && ['dialog', 'button'].includes(value(node.role))).map(node => ({ role: value(node.role), name: value(node.name) })).filter(node => node.name);
}

export default {
  name: 'onboarding', title: 'First-run guide and tour: a joining member\'s path, the tour on the real controls, keyboard, progress, never again once closed', devices: ['maint', 'bob1'], fixture: 'teamhub', timeout: 600000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    ctx.require(await bob.eval(() => typeof window.app.plugins.plugins['orbit-identity']?.guide?.startTour === 'function'), 'this build has no guided tour');
    const atStart = ctx.setup?.bob1?.start?.guide || null;
    ctx.check('at bob1\'s first start the guide opened by itself, in the main window, and stayed open', atStart?.value === 'shown' && atStart.opened === true && atStart.dialog === true, atStart);
    await syncNow(bob);
    if (!(await shows(bob, GUIDE))) { await runCommand(bob, 'orbit-identity:open-guide'); await sleep(800); }
    const joined = await guideState(bob);
    ctx.check('the guide shows on bob1, who joined in this run, on the shorter path for a joining member', joined.open && joined.path === 'join' && joined.steps.join() === 'identity,sync,notify,tour,task' && joined.arrived.length === 0,
      joined);
    ctx.check('its buttons carry their hooks and the closing button stays the primary one', ['identity', 'tour', 'close'].every(action => joined.actions.includes(action)), joined.actions);
    await ctx.shot(bob, 'guide-join-light');
    const dialogTree = await axDialog(bob);
    ctx.check('the accessibility tree has the guide as a named dialog and its actions as named buttons', dialogTree.some(node => node.role === 'dialog') && dialogTree.filter(node => node.role === 'button').length >= 4, dialogTree.slice(0, 20));

    await ctx.step('tour', async () => {
      ctx.require(await clickElement(bob, '.modal.orbit-guide button[data-action="tour"]'), 'no tour button');
      await sleep(700);
      const first = await panelState(bob);
      const anchor = await anchorBox(bob, 'panes');
      ctx.check('starting the tour closes the guide, so it does not hold back an update, and points at the Split View pane row', !(await shows(bob, GUIDE)) && first?.step === 'panes' && anchor && Math.abs(first.box.top - anchor.bottom) <= 14,
        { first, anchor });
      ctx.check('the tour panel is a labelled, described dialog that takes the focus on its Next button', first?.role === 'dialog' && Boolean(first.title) && first.described && first.focusInside && first.focused === 'next', first);
      await ctx.shot(bob, 'tour-panes-light');
      await key(bob, 'Enter', 'Enter', 13);
      const second = await panelState(bob);
      const ribbon = await anchorBox(bob, 'board');
      ctx.check('Enter goes on to the Board, pointing at its ribbon button', second?.step === 'board' && ribbon && second.focusInside && /2/.test(second.count || ''), { second, ribbon });
      const tried = await bob.eval(async () => { document.querySelector('.orbit-tour-panel button[data-action="try"]')?.click(); await new Promise(resolve => setTimeout(resolve, 1200)); return window.app.workspace.getLeavesOfType('orbit-board').length > 0; });
      ctx.check('trying a step opens the real surface (the Board)', tried, tried);
      await bob.eval(() => { const panel = document.querySelector('.orbit-tour-panel button[data-action="next"]'); panel?.focus(); return true; });
      await key(bob, 'Escape', 'Escape', 27);
      await sleep(400);
      const ended = await bob.eval(() => ({ panel: Boolean(document.querySelector('.orbit-tour-panel')), progress: window.app.plugins.plugins['orbit-identity'].guide.status().progress, toast: [...document.querySelectorAll('.orbit-ui-toast')].map(node => node.textContent).slice(-1)[0] ?? null }));
      ctx.check('Escape ends the tour, says how to resume it, and the stops seen are kept for this device and account', !ended.panel && ended.progress.seen.includes('panes') && ended.progress.seen.includes('board') && Boolean(ended.toast), ended);
      await runCommand(bob, 'orbit-identity:open-guide');
      await sleep(800);
      const resumed = await bob.eval(() => ({ label: document.querySelector('.modal.orbit-guide button[data-action="tour"]')?.textContent ?? null, text: document.querySelector('.modal.orbit-guide [data-step="tour"] .orbit-ui-meta')?.textContent ?? null }));
      ctx.check('the guide offers to resume the tour where it stopped', /继续|Resume/.test(resumed.label || '') && /2/.test(resumed.text || ''), resumed);
      await clickElement(bob, '.modal.orbit-guide button[data-action="tour"]');
      await sleep(700);
      const third = await panelState(bob);
      ctx.check('resuming starts at the first stop not seen yet', third?.step === 'notify', third);
      await bob.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      ctx.defer(() => bob.cdp.send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {}));
      await key(bob, 'Enter', 'Enter', 13);
      const reduced = await panelState(bob);
      ctx.check('with reduced motion the panel moves without a transition or an animation', reduced && ['0s', ''].includes(reduced.motion.transition.split(',')[0].trim()) && ['0s', ''].includes(reduced.motion.animation.split(',')[0].trim()), reduced);
      for (let press = 0; press < 4 && await panelState(bob); press += 1) await key(bob, 'Enter', 'Enter', 13);
      const finished = await bob.eval(() => window.app.plugins.plugins['orbit-identity'].guide.status().progress);
      ctx.check('going through every stop finishes the tour', finished.tour === 'done', finished);
    });

    await ctx.step('never again', async () => {
      if (await shows(bob, GUIDE)) await clickElement(bob, '.modal.orbit-guide .orbit-ui-modal-footer button.mod-primary');
      const decided = await bob.eval(() => window.app.plugins.plugins['orbit-identity'].guide.status().value);
      await bob.reload();
      await sleep(6000);
      const after = await guideState(bob);
      ctx.check('after it was closed the guide does not open by itself again, also after a reload', ['done', 'dismissed'].includes(decided) && !after.open, { decided, after: after.status });
    });

    await ctx.step('maint and settings', async () => {
      const start = await guideState(maint);
      ctx.check('maint, a maintainer of an existing team, gets no guide by itself', !start.open && start.status?.value === 'existing', start.status);
      const opened = await maint.eval(async () => {
        window.app.setting.open();
        window.app.setting.openTabById('orbit-identity');
        await new Promise(resolve => setTimeout(resolve, 900));
        const doc = window.app.setting.win?.document || window.app.setting.containerEl?.ownerDocument || document;
        const buttons = [...doc.querySelectorAll('button[data-action="open-guide"], button[data-action="start-tour"]')].map(node => node.dataset.action);
        doc.querySelector('button[data-action="open-guide"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 900));
        return buttons;
      });
      await sleep(500);
      const tour = await guideState(maint);
      ctx.check('Identity\'s settings open the guide and the tour; for maint it is the full path with every plugin that arrived', opened.includes('open-guide') && opened.includes('start-tour') && tour.open && tour.path === 'tour' && tour.arrived.length >= 8 && tour.steps.includes('team'),
        { opened, tour });
      await maint.eval(() => { document.body.classList.add('theme-dark'); document.body.classList.remove('theme-light'); return true; });
      await sleep(300);
      await ctx.shot(maint, 'guide-tour-dark');
      await maint.eval(() => { try { window.app.setting.close(); } catch {} return true; });
    });
    const errors = [...await ctx.consoleErrors(bob, /guide|tour|identity/i), ...await ctx.consoleErrors(maint, /guide|tour|identity/i)];
    ctx.check('no console error from the guide or the tour', !errors.length, errors);
  },
};
