import { createHash } from 'node:crypto';
import { waitSynced, sleep, clickElement, clickPoint, pollUntil, afterFrames } from '../lib.mjs';

const PAGE = '产品与研发/动效测试/列表.md';
const hex = text => createHash('sha256').update(text).digest('hex');
const LONG_FRAME_MS = 50;

const seed = (host, rows) => host.eval(async rows => {
  const plugin = window.app.plugins.plugins['orbit-notify'], api = plugin.provider(), actor = api.getActor();
  await plugin.delivery.ingest(actor, { rows, quiet: true }, api);
  plugin.markActivity(rows.map(row => row.id), false, actor);
  return plugin.delivery.inbox(actor).length;
}, rows);
const mentionRows = (count, prefix, at) => Array.from({ length: count }, (_, index) => ({
  id: hex(`${prefix}-${index}`), group: `mention:${prefix}:${index}`, kind: 'mention', reason: 'mention', sender: 'maint', senders: ['maint'],
  path: PAGE, line: index + 1, at: at - index * 1000, count: 1,
}));
const record = host => host.eval(() => {
  const state = window.__orbitMotion = { frames: [], clickAt: 0, recording: true };
  const pane = () => document.querySelector('.orbit-notify-pane[data-pane="mentions"] .orbit-notify-rows');
  document.addEventListener('click', () => { state.clickAt = performance.now(); }, { capture: true, once: true });
  let last = performance.now();
  const loop = now => {
    const rows = [...(pane()?.children || [])].filter(node => node.classList.contains('orbit-notify-row'));
    state.frames.push({ at: now, gap: now - last, rows: rows.slice(0, 4).map(row => ({ id: row.dataset.id, top: Math.round(row.getBoundingClientRect().top), leaving: row.classList.contains('is-leaving'), opacity: Number(getComputedStyle(row).opacity) })) });
    last = now;
    if (state.recording) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  return true;
});
const stop = host => host.eval(() => { const state = window.__orbitMotion; state.recording = false; return { clickAt: state.clickAt, frames: state.frames }; });
const closeDialogs = async host => {
  for (let round = 0; round < 3; round++) {
    if (!await host.eval(() => document.querySelectorAll('.modal-container').length)) return 0;
    if (!await clickElement(host, '.modal.orbit-guide .orbit-ui-modal-footer button.mod-primary')) await host.eval(() => { for (const button of document.querySelectorAll('.modal-container .modal-close-button')) button.click(); return true; });
    await sleep(400);
  }
  return host.eval(() => document.querySelectorAll('.modal-container').length);
};
const mentionPane = host => host.eval(() => [...document.querySelectorAll('.orbit-notify-pane[data-pane="mentions"] .orbit-notify-row')].map(row => ({ id: row.dataset.id, key: row.dataset.key, leaving: row.classList.contains('is-leaving') })));

export default {
  name: 'notify-motion', title: 'Notify: a row put away fades in place before the rows below glide up, new rows open their gap first, many rows at once, reduced motion, frame timing',
  devices: ['bob1'], fixture: 'teamhub', timeout: 600000,
  async run(ctx) {
    const bob = ctx.hosts.bob1;
    await waitSynced(bob);
    const dialogs = await closeDialogs(bob);
    if (dialogs) ctx.note(`${dialogs} dialog(s) still open after closing the first-run guide`);
    const notices = await bob.eval(async () => {
      const seen = [];
      for (let round = 0; round < 20; round++) {
        const shown = [...document.querySelectorAll('.notice-container .notice')];
        if (!shown.length) break;
        for (const notice of shown) { seen.push(notice.textContent.trim().slice(0, 80)); notice.click(); }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      return [...new Set(seen)];
    });
    if (notices.length) ctx.note(`dismissed the notices over the inbox header: ${JSON.stringify(notices)}`);
    ctx.defer(() => bob.cdp.send('Emulation.setEmulatedMedia', { features: [] }).catch(() => null));
    await bob.eval(() => { window.app.plugins.plugins['orbit-notify'].setTab('activity'); return true; });
    await bob.eval(async () => Boolean(await window.app.plugins.plugins['orbit-notify'].api.open()));
    const now = Date.now();
    const count = await seed(bob, mentionRows(35, 'motion', now - 60000));
    ctx.check('thirty-five unread mention rows are in bob1\'s inbox', count >= 35, String(count));
    const drawn = await pollUntil(async () => ((await mentionPane(bob)).length >= 10 ? true : null), { tries: 20, waitMs: 500 });
    if (!drawn) ctx.note(`inbox: ${await bob.eval(() => { const plugin = window.app.plugins.plugins['orbit-notify'], leaves = window.app.workspace.getLeavesOfType('orbit-notify-inbox'), view = leaves[0]?.view; return JSON.stringify({ tab: plugin.tab(), open: plugin.paneOpen('activity', 'mentions'), leaves: leaves.length, shown: Boolean(view?.containerEl?.isShown?.()), panes: [...document.querySelectorAll('.orbit-notify-pane')].map(node => [node.dataset.pane, node.querySelectorAll('.orbit-notify-row').length, node.className]), mentions: plugin.activity(plugin.provider()?.getActor?.()).filter(row => row.kind === 'mention').length, modals: document.querySelectorAll('.modal-container').length }); })}`);
    ctx.check('the Mentions pane draws them', Boolean(drawn));
    if (!drawn) return;
    await afterFrames(bob, 4);
    const before = await mentionPane(bob);
    await record(bob);
    await clickElement(bob, `.orbit-notify-row[data-id="${before[0].id}"] [data-action="archive"]`);
    await sleep(90); await ctx.shot(bob, 'archive-fading');
    await sleep(140); await ctx.shot(bob, 'archive-gliding');
    await sleep(400);
    const run = await stop(bob);
    const frames = run.frames.filter(frame => frame.at >= run.clickAt);
    const leavingAt = frames.find(frame => frame.rows.some(row => row.id === before[0].id && row.leaving))?.at;
    ctx.check('the row starts leaving within 50 ms of the click', Number.isFinite(leavingAt) && leavingAt - run.clickAt <= 50, `${Math.round((leavingAt ?? NaN) - run.clickAt)} ms`);
    const fading = frames.filter(frame => frame.rows.some(row => row.id === before[0].id));
    const nextTops = fading.map(frame => frame.rows.find(row => row.id === before[1].id)?.top).filter(top => top !== undefined);
    ctx.check('while it fades it keeps its place: the row below does not move', nextTops.length > 0 && new Set(nextTops).size === 1, JSON.stringify(nextTops.slice(0, 12)));
    const opacities = fading.map(frame => frame.rows.find(row => row.id === before[0].id)?.opacity).filter(value => value !== undefined);
    ctx.check('it fades over several frames, not in one', opacities.filter(value => value > 0 && value < 1).length >= 2, JSON.stringify(opacities.slice(0, 12)));
    const gone = frames.filter(frame => !frame.rows.some(row => row.id === before[0].id));
    const glide = gone.map(frame => frame.rows.find(row => row.id === before[1].id)?.top).filter(top => top !== undefined);
    const start = nextTops[0], end = glide.at(-1);
    ctx.check('only after it has gone do the rows below glide up, through positions in between', glide.filter(top => top < start && top > end).length >= 2, JSON.stringify({ start, end, glide: glide.slice(0, 14) }));
    const long = frames.filter(frame => frame.gap > LONG_FRAME_MS).map(frame => Math.round(frame.gap));
    ctx.check(`no frame longer than ${LONG_FRAME_MS} ms while the row leaves`, long.length === 0, JSON.stringify(long));
    const left = await mentionPane(bob);
    ctx.check('the archived row is gone and no row stays half-left', !left.some(row => row.id === before[0].id) && !left.some(row => row.leaving), JSON.stringify(left.slice(0, 3)));
    await record(bob);
    const readAll = await bob.eval(() => {
      const box = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0]?.view?.shell?.readAll?.getBoundingClientRect();
      return box ? { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) } : null;
    });
    ctx.check('the header offers Mark all as read', Boolean(readAll));
    if (readAll) await clickPoint(bob, readAll, { holdMs: 50 });
    await sleep(120);
    const arriving = await seed(bob, mentionRows(1, 'arrival', Date.now()));
    await sleep(700);
    const all = await stop(bob);
    const longAll = all.frames.filter(frame => frame.at >= all.clickAt && frame.gap > LONG_FRAME_MS).map(frame => Math.round(frame.gap));
    ctx.check(`thirty-four rows put away at once leave without a frame longer than ${LONG_FRAME_MS} ms`, longAll.length === 0, JSON.stringify(longAll));
    const after = await mentionPane(bob);
    ctx.check('a row that arrives while the others leave is drawn once and the others are gone', arriving > 0 && after.length === 1 && after[0].id === hex('arrival-0') && !after.some(row => row.leaving), JSON.stringify(after));
    for (const dark of [false, true]) {
      await bob.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, dark);
      await afterFrames(bob, 3); await ctx.shot(bob, `inbox-after-${dark ? 'dark' : 'light'}`);
    }
    await bob.eval(() => { document.body.classList.toggle('theme-dark', false); document.body.classList.toggle('theme-light', true); return true; });
    await bob.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await seed(bob, mentionRows(3, 'reduced', Date.now()));
    await pollUntil(async () => ((await mentionPane(bob)).length >= 3 ? true : null), { tries: 10, waitMs: 300 });
    const reduced = await mentionPane(bob);
    await clickElement(bob, `.orbit-notify-row[data-id="${reduced[0].id}"] [data-action="archive"]`);
    await sleep(60);
    const instant = await mentionPane(bob);
    ctx.check('with reduced motion a row that is put away goes at once, without a leaving state', !instant.some(row => row.id === reduced[0].id), JSON.stringify(instant));
    const errors = await ctx.consoleErrors(bob, /orbit-notify|keyed/i);
    ctx.check('no console error of Notify', !errors.length, errors.slice(0, 3).join(' | '));
  },
};
