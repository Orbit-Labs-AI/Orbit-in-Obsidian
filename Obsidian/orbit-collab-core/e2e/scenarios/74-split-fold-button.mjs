import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sleep, clickPoint } from '../lib.mjs';

const mouseTo = (host, point) => host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none' });

const heads = host => host.eval(() => {
  const rect = node => { const box = node.getBoundingClientRect(); return { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) }; };
  return [...document.querySelectorAll('.mod-left-split .split-explorer-row')].filter(row => row.getClientRects().length).map(row => {
    const mark = row.querySelector('.split-explorer-pane-mark');
    const switches = [...row.querySelectorAll('.split-explorer-switch')].filter(node => node.getClientRects().length);
    return {
      section: mark?.dataset.section || '', row: rect(row), mark: mark ? { ...rect(mark), opacity: getComputedStyle(mark).opacity, label: mark.getAttribute('aria-label') || '', role: mark.getAttribute('role'), tab: mark.tabIndex, expanded: mark.getAttribute('aria-expanded'), focus: mark.matches(':focus-visible') } : null,
      switches: switches.map(rect),
    };
  });
});

async function closeUp(ctx, host, name, rows) {
  if (!host.shots || !rows.length) return null;
  const top = Math.min(...rows.map(item => item.row.y)), left = Math.min(...rows.map(item => item.row.x));
  const clip = { x: Math.max(0, left - 6), y: Math.max(0, top - 6), width: 300, height: Math.max(...rows.map(item => item.row.y + item.row.h)) - top + 12, scale: 2 };
  const { data } = await host.cdp.send('Page.captureScreenshot', { format: 'png', clip });
  const file = path.join(host.shots, `split-fold-button-${host.name}-${name}-closeup.png`);
  await mkdir(host.shots, { recursive: true });
  await writeFile(file, Buffer.from(data, 'base64'));
  ctx.note(`close-up ${file}`);
  return file;
}

export default {
  name: 'split-fold-button', fixture: 'teamhub', devices: ['bob1'], timeout: 300000,
  title: 'Orbit Split View: the fold button of a pane head takes no room and stays hidden until the pointer nears the left edge or it has keyboard focus, then widens beside the icons, and stays shown on a folded pane',
  async run(ctx) {
    const bob = ctx.hosts.bob1;
    await sleep(3000);
    for (let press = 0; press < 4 && await bob.eval(() => Boolean(document.querySelector('.modal-container'))); press += 1) { await bob.key('Escape', 'Escape', 27); await sleep(300); }
    const first = await heads(bob);
    ctx.require(first.length >= 2 && first.every(item => item.mark), 'the left sidebar shows no two pane heads with a fold button: ' + JSON.stringify(first));
    for (const theme of ['light', 'dark']) {
      await ctx.step(`${theme}`, async () => {
        await bob.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, theme === 'dark');
        await mouseTo(bob, { x: 600, y: 400 });
        await sleep(400);
        const rest = await heads(bob);
        ctx.check(`${theme}: by default the fold button of every open pane is hidden and takes no room, and that of a folded pane is shown, each named and reachable by keyboard`, rest.every(item => (item.mark.expanded === 'false' ? item.mark.opacity === '1' && item.mark.w >= 20 : item.mark.opacity === '0' && item.mark.w === 0) && item.mark.label && item.mark.role === 'button' && item.mark.tab === 0), rest.map(item => item.mark));
        await ctx.shot(bob, `${theme}-default`);
        await closeUp(ctx, bob, `${theme}-default`, rest);
        const target = rest.find(item => item.mark.expanded !== 'false');
        ctx.require(target, 'no open pane in the left sidebar');
        const at = list => list.find(item => item.section === target.section);
        const nearPoint = { x: target.mark.x - 4, y: target.mark.y + Math.round(target.mark.h / 2) };
        await mouseTo(bob, nearPoint);
        await sleep(350);
        const under = await bob.eval(point => { const node = document.elementFromPoint(point.x, point.y); return node ? node.tagName + '.' + String(node.className).slice(0, 60) : null; }, nearPoint);
        const near = await heads(bob);
        ctx.note(`${theme}: under the point left of the button: ${under}`);
        ctx.check(`${theme}: the pointer near the left edge of a head shows its fold button at full width and no other open pane's`, at(near).mark.opacity === '1' && at(near).mark.w >= 20 && near.filter(item => item.section !== target.section && item.mark.expanded !== 'false').every(item => item.mark.opacity === '0' && item.mark.w === 0), near.map(item => [item.section, item.mark.opacity, item.mark.w]));
        const shift = (list, section) => (list.find(item => item.section === section)?.switches || []).map(box => box.x);
        ctx.check(`${theme}: the icons of that head move aside by the button's width and the other heads' icons stay`, shift(near, target.section).every((x, index) => Math.abs(x - shift(rest, target.section)[index] - at(near).mark.w) <= 2) && near.filter(item => item.section !== target.section).every(item => JSON.stringify(shift(near, item.section)) === JSON.stringify(shift(rest, item.section))), { rest: shift(rest, target.section).slice(0, 3), near: shift(near, target.section).slice(0, 3), width: at(near).mark.w });
        await ctx.shot(bob, `${theme}-near-left`);
        await closeUp(ctx, bob, `${theme}-near-left`, near);
        const middle = target.switches.at(-1) || target.row;
        await mouseTo(bob, { x: middle.x + Math.round(middle.w / 2), y: middle.y + Math.round(middle.h / 2) });
        await sleep(350);
        const away = await heads(bob);
        ctx.check(`${theme}: the pointer over the icons farther right leaves the fold button hidden and without room again`, at(away).mark.opacity === '0' && at(away).mark.w === 0, at(away).mark);
        const before = await bob.eval(section => {
          const mark = document.querySelector(`.mod-left-split .split-explorer-pane-mark[data-section="${section}"]`);
          const focusable = [...document.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(node => node.getClientRects().length && !node.closest('[inert]'));
          const index = focusable.indexOf(mark), previous = index > 0 ? focusable[index - 1] : null;
          previous?.focus();
          return { index, previous: previous ? previous.tagName + '.' + String(previous.className).slice(0, 50) : null, active: document.activeElement === previous };
        }, target.section);
        await bob.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        await bob.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        await sleep(350);
        ctx.note(`${theme}: Tab from ${JSON.stringify(before)}`);
        const focused = await heads(bob);
        ctx.check(`${theme}: keyboard focus (Tab from the control before it) shows the fold button at full width`, at(focused).mark.focus && at(focused).mark.opacity === '1' && at(focused).mark.w >= 20, at(focused).mark);
        await ctx.shot(bob, `${theme}-focus`);
        await closeUp(ctx, bob, `${theme}-focus`, focused);
        await bob.eval(() => { document.activeElement?.blur?.(); return true; });
        await mouseTo(bob, nearPoint);
        await sleep(400);
        const shown = at(await heads(bob)).mark;
        await mouseTo(bob, { x: shown.x + Math.round(shown.w / 2), y: shown.y + Math.round(shown.h / 2) });
        await sleep(200);
        await clickPoint(bob, { x: shown.x + Math.round(shown.w / 2), y: shown.y + Math.round(shown.h / 2) }, { holdMs: 60 });
        let folded = await heads(bob);
        for (let wait = 0; wait < 30 && at(folded)?.mark.expanded !== 'false'; wait += 1) { await sleep(100); folded = await heads(bob); }
        await mouseTo(bob, { x: 600, y: 400 });
        await sleep(400);
        folded = await heads(bob);
        const pane = at(folded);
        ctx.check(`${theme}: a folded pane keeps its fold button shown as the way to unfold it`, pane?.mark.expanded === 'false' && pane.mark.opacity === '1' && /\S/.test(pane.mark.label), pane?.mark);
        await ctx.shot(bob, `${theme}-folded`);
        await closeUp(ctx, bob, `${theme}-folded`, folded);
        const again = folded.find(item => item.section === target.section);
        await mouseTo(bob, { x: again.mark.x + Math.round(again.mark.w / 2), y: again.mark.y + Math.round(again.mark.h / 2) });
        await sleep(200);
        await clickPoint(bob, { x: again.mark.x + Math.round(again.mark.w / 2), y: again.mark.y + Math.round(again.mark.h / 2) }, { holdMs: 60 });
        let unfolded = at(await heads(bob));
        for (let wait = 0; wait < 30 && unfolded?.mark.expanded !== 'true'; wait += 1) { await sleep(100); unfolded = at(await heads(bob)); }
        ctx.check(`${theme}: a click on it unfolds the pane again`, unfolded?.mark.expanded === 'true', unfolded?.mark);
      });
    }
  },
};
