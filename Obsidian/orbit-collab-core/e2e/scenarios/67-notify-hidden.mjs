import { syncNow, waitSynced, sleep, clickElement, pollUntil, pluginRequest, writeNote, readNote } from '../lib.mjs';

const STAMP = Date.now().toString(36);
const PAGE = '产品与研发/对照测试/后台提及-' + STAMP + '.md', TASK = '后台待办 ' + STAMP;
const BODY = '---\nadded: 2026-12-03\nupdated: 2026-12-03\nAuthor:\n  - maint\nOwner: maint\nAgent: []\nReviewer: []\nTypes:\n  - 文档\n---\n\n# 后台提及\n\n这一段等你的评论。\n', QUOTE = '这一段等你的评论。', COMMENT = '@bob 窗口隐藏时写下的评论 ' + STAMP;
const HIDE_ON_LOAD = `(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  const held = window.__orbitHeldFrames = [], raf = window.requestAnimationFrame.bind(window);
  window.__orbitShown = { raf };
  window.requestAnimationFrame = callback => { held.push(callback); return held.length; };
  window.__orbitFrames = 0;
  window.__orbitHiddenHow = 'emulated before the page loaded';
})();`;
const SHOW = () => {
  if (!window.__orbitShown) return document.visibilityState;
  delete document.visibilityState; delete document.hidden;
  window.requestAnimationFrame = window.__orbitShown.raf;
  for (const callback of window.__orbitHeldFrames.splice(0)) window.requestAnimationFrame(callback);
  window.__orbitShown = null;
  document.dispatchEvent(new Event('visibilitychange'));
  return document.visibilityState;
};
const closeDialogs = async host => {
  for (let round = 0; round < 3; round++) {
    if (!await host.eval(() => document.querySelectorAll('.modal-container').length)) return 0;
    if (!await clickElement(host, '.modal.orbit-guide .orbit-ui-modal-footer button.mod-primary')) await host.eval(() => { for (const button of document.querySelectorAll('.modal-container .modal-close-button')) button.click(); return true; });
    await sleep(400);
  }
  return host.eval(() => document.querySelectorAll('.modal-container').length);
};
const pageState = (host, taskId = '') => host.eval(async (page, taskId) => {
  const plugin = window.app.plugins.plugins['orbit-notify'], list = await plugin.api.request({ operation: 'notify.list' });
  const mention = list.activity.find(row => row.kind === 'comment' && (row.path === page || row.origin === page)) || null, todo = taskId ? list.todo.find(row => row.targetId === taskId) || null : null;
  return { visibility: document.visibilityState, frames: window.__orbitFrames ?? null, cycleAt: plugin.lastCycleAt || 0, mention: mention && { id: mention.id, read: mention.read }, todo: todo && { id: todo.id, archived: todo.archived },
    banners: (window.__e2eBanners || []).map(banner => `${banner.title} ${banner.body}`) };
}, PAGE, taskId);

export default {
  name: 'notify-hidden', fixture: 'teamhub', devices: ['maint', 'bob1'], timeout: 600000,
  title: 'Notify with its window hidden: the page reports hidden and draws no frame, a mention and a task arrive from the other device, Notify cycles, lists both and asks for their banners while still hidden, and the open inbox draws them at once when the window is shown',
  async run(ctx) {
    const { maint, bob1: bob } = ctx.hosts;
    await waitSynced(maint); await waitSynced(bob);
    await closeDialogs(bob);
    await writeNote(maint, PAGE, BODY);
    await syncNow(maint);
    await maint.waitFor(path => Boolean(window.app.plugins.plugins['orbit-identity'].workspaceService?.documents?.get(path)), [PAGE], { timeout: 60000, label: 'the page is indexed' });
    await syncNow(bob);
    await bob.eval(async () => { const plugin = window.app.plugins.plugins['orbit-notify']; plugin.setTab('activity'); await plugin.api.open(); return true; });
    const hidden = await bob.eval(async () => {
      const remote = window.require('@electron/remote'), win = remote.getCurrentWindow(), contents = win.webContents;
      window.__orbitThrottled = typeof contents.getBackgroundThrottling === 'function' ? contents.getBackgroundThrottling() : null;
      contents.setBackgroundThrottling(true);
      const tries = {};
      for (const [name, act] of [['hide', () => win.hide()], ['minimize', () => win.minimize()]]) {
        act();
        for (let round = 0; round < 40 && document.visibilityState !== 'hidden'; round++) await new Promise(resolve => setTimeout(resolve, 50));
        tries[name] = document.visibilityState;
        if (document.visibilityState === 'hidden') break;
      }
      let how = Object.entries(tries).find(([, state]) => state === 'hidden')?.[0] || '';
      if (!how) {
        const proto = Document.prototype, saved = { visibilityState: Object.getOwnPropertyDescriptor(proto, 'visibilityState'), hidden: Object.getOwnPropertyDescriptor(proto, 'hidden'), raf: window.requestAnimationFrame };
        window.__orbitShown = saved;
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        const held = window.__orbitHeldFrames = [];
        window.requestAnimationFrame = callback => { held.push(callback); return held.length; };
        document.dispatchEvent(new Event('visibilitychange'));
        how = 'emulated in the page (the harness launches Obsidian with --disable-backgrounding-occluded-windows and --disable-renderer-backgrounding, so hide() and minimize() leave the page visible)';
      }
      window.__orbitHiddenHow = how;
      window.__orbitFrames = 0;
      const count = () => { window.__orbitFrames += 1; requestAnimationFrame(count); };
      requestAnimationFrame(count);
      await new Promise(resolve => setTimeout(resolve, 2000));
      return { how, tries, visibility: document.visibilityState, hidden: document.hidden, frames: window.__orbitFrames, throttledBefore: window.__orbitThrottled };
    });
    ctx.check('the hidden window reports visibilityState "hidden" and draws no animation frame', hidden.visibility === 'hidden' && hidden.frames === 0, hidden);
    ctx.require(hidden.visibility === 'hidden', 'the page is hidden');
    const before = await pageState(bob);
    const hash = await maint.eval(path => window.app.plugins.plugins['orbit-identity'].workspaceService.documents.get(path)?.source?.documentHash || null, PAGE);
    const raw = await readNote(maint, PAGE), from = raw.indexOf(QUOTE);
    const anchor = await pluginRequest(maint, 'orbit-identity', { operation: 'comment.capture', path: PAGE, expectedHash: hash, from, to: from + QUOTE.length });
    const comment = anchor.ok ? await pluginRequest(maint, 'orbit-identity', { operation: 'comment.add', topicKind: 'document', text: COMMENT, anchor: anchor.value, expectedSourceHash: hash }) : anchor;
    const task = await pluginRequest(maint, 'orbit-identity', { operation: 'task.create', values: { title: TASK, assignees: ['bob'] } });
    ctx.check('maint mentions bob in a comment and gives him a task', comment.ok && task.ok, { comment: comment.ok || comment.error, task: task.ok || task.error });
    const taskId = task.value?.id || task.value?.task?.id || '';
    await sleep(1500); await syncNow(maint); await syncNow(bob);
    const arrived = await pollUntil(async () => { const state = await pageState(bob, taskId); return state.mention && state.todo && state.cycleAt > before.cycleAt ? state : null; }, { tries: 90, waitMs: 1000 });
    const during = arrived || await pageState(bob, taskId);
    ctx.check('while hidden, Notify ran a cycle and notify.list holds the mention and the to-do', Boolean(arrived) && during.visibility === 'hidden',
      { visibility: during.visibility, cycled: during.cycleAt > before.cycleAt, mention: during.mention, todo: during.todo });
    const asked = await pollUntil(async () => { const state = await pageState(bob, taskId); return state.banners.length > before.banners.length ? state : null; }, { tries: 30, waitMs: 1000 });
    const banners = (asked || during).banners.slice(before.banners.length);
    ctx.check('while hidden, Notify asked for the banners', Boolean(asked) && (asked.visibility === 'hidden') && banners.length > 0, { visibility: (asked || during).visibility, banners });
    ctx.check('the page drew no animation frame during all of it', (asked || during).frames === 0, { frames: (asked || during).frames });
    const shown = await bob.eval(async text => {
      const remote = window.require('@electron/remote'), win = remote.getCurrentWindow();
      if (window.__orbitShown) {
        delete document.visibilityState; delete document.hidden;
        window.requestAnimationFrame = window.__orbitShown.raf;
        for (const callback of window.__orbitHeldFrames.splice(0)) window.requestAnimationFrame(callback);
        document.dispatchEvent(new Event('visibilitychange'));
      }
      win.restore(); win.showInactive();
      const startedAt = performance.now();
      for (let round = 0; round < 100 && document.visibilityState !== 'visible'; round++) await new Promise(resolve => setTimeout(resolve, 20));
      const visibleAt = performance.now();
      let drawnAt = null;
      for (let round = 0; round < 150 && drawnAt === null; round++) {
        if ([...document.querySelectorAll('.orbit-notify-row')].some(row => row.textContent.includes(text))) drawnAt = performance.now();
        else await new Promise(resolve => setTimeout(resolve, 20));
      }
      win.webContents.setBackgroundThrottling(window.__orbitThrottled !== false);
      return { visibility: document.visibilityState, showMs: Math.round(visibleAt - startedAt), drawMs: drawnAt === null ? null : Math.round(drawnAt - visibleAt) };
    }, COMMENT);
    ctx.check('shown again, the open inbox draws the mention within a second', shown.visibility === 'visible' && shown.drawMs !== null && shown.drawMs <= 1000, shown);
    const { identifier } = await bob.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: HIDE_ON_LOAD });
    let cold = null;
    try {
      await bob.reload();
      cold = await bob.waitFor(() => {
        const plugin = window.app.plugins.plugins['orbit-notify'];
        return plugin?.cycled === true ? { visibility: document.visibilityState, frames: window.__orbitFrames ?? null, held: window.__orbitHeldFrames?.length ?? null, how: window.__orbitHiddenHow || '' } : null;
      }, [], { timeout: 90000, label: 'Notify\'s first cycle with the page hidden from its start' }).catch(error => ({ error: error.message }));
    } finally {
      await bob.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }).catch(() => null);
      await bob.eval(SHOW).catch(() => null);
    }
    ctx.check('started with its page hidden and no animation frame, Notify finishes its first cycle', Boolean(cold?.visibility === 'hidden'), cold);
    await bob.reload();
    ctx.check('after a normal reload the page is visible again', (await bob.eval(() => document.visibilityState)) === 'visible');
  },
};
