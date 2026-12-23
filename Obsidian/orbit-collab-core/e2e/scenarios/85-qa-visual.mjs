import { sleep, waitSynced } from '../lib.mjs';

const AUDIT = selector => {
  const root = [...document.querySelectorAll(selector)].find(node => node.getClientRects().length);
  if (!root) return { missing: true };
  const box = root.getBoundingClientRect();
  const shown = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden' && Number(getComputedStyle(node).opacity) > 0;
  const scrolls = node => { for (let element = node.parentElement; element && element !== root.parentElement; element = element.parentElement) { const style = getComputedStyle(element); if (/auto|scroll/.test(style.overflowX)) return true; } return false; };
  const overflow = [], overlap = [], english = [];
  for (const node of root.querySelectorAll('*')) {
    if (!shown(node)) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2 || getComputedStyle(node).position === 'fixed') continue;
    if (rect.right > box.right + 1 && !scrolls(node)) overflow.push(String(node.className?.baseVal ?? node.className).slice(0, 40) + ' ends at ' + Math.round(rect.right) + ' > ' + Math.round(box.right));
  }
  const hits = node => { const rect = node.getBoundingClientRect(); const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2; if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false; const hit = document.elementFromPoint(x, y); return Boolean(hit) && (hit === node || node.contains(hit)); };
  const controls = [...root.querySelectorAll('button, [role="button"], input, select, [role="tab"], [role="radio"]')].filter(node => shown(node) && hits(node)).map(node => [node, node.getBoundingClientRect()]);
  for (let first = 0; first < controls.length; first++) for (let second = first + 1; second < controls.length; second++) {
    const [a, ra] = controls[first], [b, rb] = controls[second];
    if (a.contains(b) || b.contains(a)) continue;
    const width = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), height = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
    if (width > 4 && height > 4) overlap.push((a.getAttribute('aria-label') || a.textContent.trim()).slice(0, 20) + ' / ' + (b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 20));
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const value = text.textContent.trim(), parent = text.parentElement;
    if (!value || !parent || !shown(parent) || parent.closest('.cm-editor, .markdown-rendered, code, pre, .orbit-person, [data-path], input, textarea, .orbit-ui-cell.mod-title')) continue;
    if (/^[A-Za-z][A-Za-z'’]+( [A-Za-z'’,.!?]+){2,}$/.test(value) && !/Orbit|GitHub|Markdown|LaTeX|Obsidian|@/.test(value)) english.push(value.slice(0, 50));
  }
  return { size: [Math.round(box.width), Math.round(box.height)], overflow: [...new Set(overflow)].slice(0, 6), overlap: [...new Set(overlap)].slice(0, 6), english: [...new Set(english)].slice(0, 6) };
};
async function escapeAll(host) {
  for (let attempt = 0; attempt < 4 && await host.eval(() => Boolean(document.querySelector('.modal-container, .orbit-ui-popover, .menu'))); attempt++) {
    await host.eval(() => { const field = document.querySelector('.modal-container input, .modal-container button'); field?.focus(); return true; });
    await host.key('Escape', 'Escape', 27);
    await sleep(200);
  }
}
const VIEWS = [
  { name: 'board-tasks', command: 'orbit-board:open-board', selector: '.workspace-leaf-content[data-type="orbit-board"]', tab: 'tasks' },
  { name: 'board-mentions', command: 'orbit-board:open-board', selector: '.workspace-leaf-content[data-type="orbit-board"]', tab: 'mentions' },
  { name: 'board-reviews', command: 'orbit-board:open-board', selector: '.workspace-leaf-content[data-type="orbit-board"]', tab: 'reviews' },
  { name: 'board-decisions', command: 'orbit-board:open-board', selector: '.workspace-leaf-content[data-type="orbit-board"]', tab: 'decisions' },
  { name: 'board-posts', command: 'orbit-board:open-board', selector: '.workspace-leaf-content[data-type="orbit-board"]', tab: 'posts' },
  { name: 'team-activity', command: 'orbit-notify:open-bulletin', selector: '.workspace-leaf-content[data-type="orbit-notify-bulletin"]', wait: 2500 },
  { name: 'projects', command: 'orbit-projects:open', selector: '.workspace-leaf-content[data-type="orbit-projects"]', wait: 2000 },
  { name: 'decisions-dialog', command: 'orbit-decisions:open-decision', selector: '.modal-container .modal', dialog: true },
  { name: 'sync-status', command: 'orbit-sync:open-status', selector: '.modal-container .modal', dialog: true },
  { name: 'owners-dialog', command: 'orbit-identity:open-access', selector: '.modal-container .modal', dialog: true, note: '产品与研发/示例项目/项目说明.md' },
  { name: 'inbox-activity', command: 'orbit-notify:open-inbox', selector: '.workspace-leaf-content[data-type="orbit-notify-inbox"]', tab: 'activity' },
  { name: 'inbox-todo', command: 'orbit-notify:open-inbox', selector: '.workspace-leaf-content[data-type="orbit-notify-inbox"]', tab: 'todo' },
];
const WIDTHS = { narrow: [640, 720], wide: [1240, 900] };

export default {
  name: 'qa-visual', fixture: 'teamhub', title: 'QA: every main view and dialog in the light and the dark theme at 640 and 1,240 px, photographed and checked for overflow, overlapping controls and untranslated text', devices: ['maint'], timeout: 900000,
  async run(ctx) {
    const { maint } = ctx.hosts;
    await waitSynced(maint);
    ctx.defer(() => maint.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => null));
    ctx.defer(() => escapeAll(maint));
    const sidebars = await maint.eval(() => ({ left: window.app.workspace.leftSplit.collapsed, right: window.app.workspace.rightSplit.collapsed }));
    ctx.defer(() => maint.eval(state => { const workspace = window.app.workspace; if (state.left) workspace.leftSplit.collapse(); else workspace.leftSplit.expand(); if (state.right) workspace.rightSplit.collapse(); else workspace.rightSplit.expand(); return true; }, sidebars));
    for (const view of VIEWS) {
      const problems = [];
      let audited = 0;
      for (const [width, [w, h]] of Object.entries(WIDTHS)) {
        await maint.cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
        await maint.eval(() => { window.app.workspace.leftSplit.collapse(); window.app.workspace.rightSplit.collapse(); return true; });
        for (const theme of ['light', 'dark']) {
          await escapeAll(maint);
          await maint.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, theme === 'dark');
          await maint.eval(async view => {
            if (view.note) await window.app.workspace.getLeaf(false).openFile(window.app.vault.getAbstractFileByPath(view.note), { active: true });
            window.app.commands.executeCommandById(view.command);
            await new Promise(resolve => setTimeout(resolve, view.wait || 1500));
            if (view.tab) { [...document.querySelectorAll(view.selector + ' [data-tab="' + view.tab + '"]')].find(node => node.getClientRects().length)?.click(); await new Promise(resolve => setTimeout(resolve, 900)); }
            return true;
          }, view);
          await ctx.shot(maint, view.name + '-' + width + '-' + theme);
          const result = await maint.raw('(' + AUDIT.toString() + ')(' + JSON.stringify(view.selector) + ')');
          if (result.missing) { problems.push(width + '/' + theme + ': the view did not open'); continue; }
          audited += 1;
          for (const key of ['overflow', 'overlap', 'english']) if (result[key].length) problems.push(width + '/' + theme + ' ' + key + ': ' + result[key].join('; '));
        }
      }
      ctx.check(view.name + ': at 640 and 1,240 px in both themes nothing sticks out sideways, no controls overlap and no interface text is left in English', audited === 4 && problems.length === 0, problems.length ? problems.slice(0, 8) : 'four combinations audited');
    }
    await maint.eval(() => { document.body.classList.remove('theme-dark'); document.body.classList.add('theme-light'); return true; });
  },
};
