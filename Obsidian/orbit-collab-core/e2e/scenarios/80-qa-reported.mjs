import { writeFile } from 'node:fs/promises';
import { clickPoint, sleep, readDisk, syncNow, waitSynced, diskPath } from '../lib.mjs';

const SECTIONS = () => {
  const split = window.app.workspace.leftSplit;
  const groups = (split?.children || []).map(group => {
    const box = group.containerEl.getBoundingClientRect();
    return { top: Math.round(box.top * 10) / 10, height: Math.round(box.height * 10) / 10, dimension: group.dimension ?? null, views: (group.children || []).map(leaf => leaf.view?.getViewType?.() || ''), folded: group.containerEl.classList.contains('split-explorer-pane-folded') };
  });
  return { groups, folded: Boolean(window.app.plugins.plugins['orbit-split-explorer']?.agentFolded) };
};
const AGENT_VIEW = 'split-explorer-agent';
const agentIndex = state => state.groups.findIndex(group => group.views.includes(AGENT_VIEW));
const markPoint = host => host.eval(() => {
  const leaf = window.app.workspace.getLeavesOfType('split-explorer-agent')[0];
  const mark = leaf?.view?.containerEl?.querySelector('.split-explorer-pane-mark');
  if (!mark) return null;
  const box = mark.getBoundingClientRect();
  return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
});
const handlePoint = (host, index) => host.eval(index => {
  const handle = window.app.workspace.leftSplit.children[index]?.containerEl?.querySelector(':scope > .workspace-leaf-resize-handle');
  if (!handle || getComputedStyle(handle).display === 'none') return null;
  const box = handle.getBoundingClientRect();
  return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
}, index);
async function drag(host, from, dy) {
  const send = (type, x, y, buttons) => host.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
  await send('mouseMoved', from.x, from.y, 0);
  await send('mousePressed', from.x, from.y, 1);
  for (let step = 1; step <= 10; step++) { await send('mouseMoved', from.x, Math.round(from.y + dy * step / 10), 1); await sleep(30); }
  await send('mouseReleased', from.x, from.y + dy, 0);
  await sleep(400);
}
const FRAME_RECORDER = (path, key) => {
  const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path);
  const root = leaf.view.containerEl;
  const record = window.__qaPeopleFrames = { startedAt: performance.now(), frames: [], stop: false };
  const tick = () => {
    if (record.stop) return;
    const row = [...root.querySelectorAll('.metadata-property')].find(item => (item.dataset.propertyKey || '').toLowerCase() === key.toLowerCase() && item.getClientRects().length);
    if (row) record.frames.push([Math.round(performance.now() - record.startedAt), row.querySelectorAll(':scope .orbit-author-control').length, row.querySelectorAll('.multi-select-pill').length && getComputedStyle(row.querySelector('.multi-select-container') || row).display !== 'none' ? 1 : 0]);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return true;
};
const SEVEN = ['added', 'updated', 'Author', 'Owner', 'Agent', 'Reviewer', 'Types'];
const frontMatterKeys = text => {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text || '');
  return match ? match[1].split(/\r?\n/).filter(line => /^[^\s#-][^:]*:/.test(line)).map(line => line.slice(0, line.indexOf(':')).trim()) : [];
};
const MARGIN = path => {
  const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path);
  const root = leaf?.view?.containerEl;
  if (!root) return null;
  const visible = node => {
    if (!node || !node.getClientRects().length || node.closest('[hidden]')) return false;
    let opacity = 1;
    for (let element = node; element && element !== root; element = element.parentElement) {
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      opacity *= Number(style.opacity);
    }
    return opacity > 0.5;
  };
  const history = [...root.querySelectorAll('.orbit-comments-margin-changes, .orbit-comments-changes-tool')].filter(visible).map(node => node.getAttribute('aria-label'));
  const comments = [...root.querySelectorAll('.orbit-comments-margin-chip, .orbit-comments-margin [aria-label]')].filter(node => visible(node) && /评论/.test(node.getAttribute('aria-label') || '')).map(node => node.getAttribute('aria-label'));
  return { mode: leaf.view.getMode(), margin: root.querySelectorAll('.orbit-comments-margin').length, history, comments };
};

export default {
  name: 'qa-reported', fixture: 'teamhub', title: 'QA: the maintainer-reported defects of Split View, identity fields and page buttons, as checks that pass once fixed (qa-1 to qa-4)', devices: ['maint', 'bob1'], timeout: 600000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts;
    await waitSynced(maint); await waitSynced(bob1);
    ctx.require(await maint.eval(() => Boolean(window.app.plugins.plugins['orbit-split-explorer'] && window.app.plugins.plugins['orbit-identity']?.extension)), 'Split View and Identity\'s extension are loaded');

    await ctx.step('qa-1: the Agent section keeps its length and folding moves only its neighbour', async () => {
      const state = () => maint.raw('(' + SECTIONS.toString() + ')()');
      const original = await state();
      const agent = agentIndex(original);
      ctx.require(agent > 0 && original.groups.length >= 3, 'three sections in the left sidebar, the Agent section last (' + JSON.stringify(original.groups.map(group => group.views)) + ')');
      ctx.defer(async () => {
        await maint.eval((dimensions, folded) => {
          const plugin = window.app.plugins.plugins['orbit-split-explorer'];
          window.app.workspace.leftSplit.children.forEach((group, index) => { if (dimensions[index] !== undefined && typeof group.setDimension === 'function') group.setDimension(dimensions[index]); });
          if (plugin && Boolean(plugin.agentFolded) !== folded) plugin.setAgentFolded(folded);
          window.app.workspace.requestSaveLayout?.run?.();
          return true;
        }, original.groups.map(group => group.dimension), original.folded);
      });
      const clickMark = async () => { const point = await markPoint(maint); if (point) await clickPoint(maint, point, { holdMs: 100 }); await sleep(450); return Boolean(point); };
      if ((await state()).folded) await clickMark();
      const open = await state();
      ctx.require(!open.folded, 'the Agent section unfolds from its mark');
      const between = await handlePoint(maint, agent - 1);
      ctx.require(Boolean(between), 'the handle between the middle and the Agent section is shown');
      await drag(maint, between, -120);
      const sized = await state();
      const boundary = sized.groups[agent - 1].top, agentHeight = sized.groups[agent].height;
      await ctx.shot(maint, 'sections-sized');
      await clickMark();
      const folded = await state();
      await ctx.shot(maint, 'sections-folded');
      ctx.check('qa-1: folding the Agent section keeps the upper/middle boundary where it was (within 1 px)', Math.abs(folded.groups[agent - 1].top - boundary) <= 1,
        { before: boundary, afterFold: folded.groups[agent - 1].top, groups: folded.groups.map(group => [group.top, group.height]) });
      await clickMark();
      const reopened = await state();
      ctx.check('qa-1: unfolding gives the Agent section the length it had', Math.abs(reopened.groups[agent].height - agentHeight) <= 2, { before: agentHeight, after: reopened.groups[agent].height });
      await clickMark();
      const upper = await handlePoint(maint, agent - 2);
      if (upper) await drag(maint, upper, 40);
      await clickMark();
      const afterDrag = await state();
      await ctx.shot(maint, 'sections-after-drag-while-folded');
      ctx.check('qa-1: a drag of the other boundary while the Agent section is folded does not cost it its length', !afterDrag.folded && afterDrag.groups[agent].height >= agentHeight - 2,
        { lengthBefore: agentHeight, lengthAfter: afterDrag.groups[agent].height, dimensions: afterDrag.groups.map(group => group.dimension) });
      await maint.eval(() => window.app.workspace.requestSaveLayout?.run?.() ?? true);
      await sleep(1200);
      const layoutFile = await maint.eval(async () => {
        const sync = window.app.plugins.plugins['orbit-sync']?.layoutSync;
        if (typeof sync?.captureTeam === 'function') { try { await sync.captureTeam(window.app.workspace.getLayout()); } catch {} }
        return sync?.layoutPath?.() || 'Tools/obsidian/layout.json';
      });
      await syncNow(maint);
      const layout = await readDisk(ctx.device('maint'), layoutFile);
      let leftDimensions = null;
      try { leftDimensions = (JSON.parse(layout).left?.children || []).map(child => child.dimension ?? null); } catch { leftDimensions = null; }
      ctx.check('qa-1: the team layout carries no section lengths of the maintainer\'s device', Array.isArray(leftDimensions) && leftDimensions.every(value => value === null), { file: layoutFile, written: layout !== null, leftDimensions });
    });

    await ctx.step('qa-2: identity fields change without a flash of plain pills, and keyboard focus stays on a control', async () => {
      const path = '产品与研发/协作测试/qa-身份字段.md';
      await maint.eval(async path => {
        const text = '---\nadded: 2026-12-01\nupdated: 2026-12-01\nAuthor:\n  - maint\nOwner: maint\nAgent: []\nReviewer: []\nTypes:\n  - 文档\n---\n\n# 身份字段\n\n正文。\n';
        const existing = window.app.vault.getAbstractFileByPath(path);
        if (existing) await window.app.vault.modify(existing, text); else await window.app.vault.create(path, text);
        const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { active: true, state: { mode: 'source' } });
        await new Promise(resolve => setTimeout(resolve, 1500));
        return true;
      }, path);
      ctx.defer(() => maint.eval(async path => { const file = window.app.vault.getAbstractFileByPath(path); if (file) await window.app.vault.delete(file); return true; }, path));
      const chooser = await maint.eval(path => {
        const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path);
        const row = [...leaf.view.containerEl.querySelectorAll('.metadata-property')].find(item => (item.dataset.propertyKey || '').toLowerCase() === 'author');
        const button = [...(row?.querySelectorAll('.orbit-author-control button.orbit-person') || [])].pop();
        if (!button) return null;
        button.scrollIntoView({ block: 'center' });
        const box = button.getBoundingClientRect();
        return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2), label: button.getAttribute('aria-label') };
      }, path);
      ctx.require(Boolean(chooser), 'the Author row shows its people control with a button to choose authors');
      await maint.raw('(' + FRAME_RECORDER.toString() + ')(' + JSON.stringify(path) + ', "Author")');
      await clickPoint(maint, chooser, { holdMs: 80 });
      await sleep(800);
      const bob = await maint.eval(() => { const row = [...document.querySelectorAll('.modal .orbit-member-row')].find(item => /@bob\b/.test(item.textContent)); if (!row) return null; const box = row.getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }; });
      ctx.require(Boolean(bob), 'the member picker lists bob');
      await clickPoint(maint, bob, { holdMs: 80 }); await sleep(300);
      const apply = await maint.eval(() => { const button = [...document.querySelectorAll('.modal button')].find(item => /应用|Apply/.test(item.textContent)); if (!button) return null; const box = button.getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }; });
      if (apply) await clickPoint(maint, apply, { holdMs: 80 });
      await sleep(4000);
      const frames = await maint.eval(() => { const record = window.__qaPeopleFrames; record.stop = true; return record.frames; });
      const bare = frames.filter(([, controls, pills]) => controls === 0 || pills === 1);
      const written = await readDisk(ctx.device('maint'), path);
      ctx.check('the picker wrote bob into Author', /Author:\n {2}- maint\n {2}- bob/.test(written || ''), (written || '').slice(0, 140));
      ctx.check('qa-2: no frame shows the Author row without its people control (Obsidian\'s plain pills)', frames.length > 30 && bare.length === 0,
        { frames: frames.length, bareFrames: bare.length, firstBare: bare[0] || null, lastBare: bare[bare.length - 1] || null });

      const fresh = '产品与研发/协作测试/qa-身份字段-键盘.md';
      await writeFile(diskPath(ctx.device('maint'), fresh), '---\nadded: 2026-12-01\nupdated: 2026-12-01\nTypes:\n  - 文档\n---\n\n# 键盘\n\n正文。\n');
      await maint.waitFor(path => Boolean(window.app.vault.getAbstractFileByPath(path)), [fresh], { timeout: 15000, label: 'the page written to disk is listed' });
      await maint.eval(async path => {
        const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { active: true, state: { mode: 'source' } });
        await new Promise(resolve => setTimeout(resolve, 1500));
        return true;
      }, fresh);
      ctx.defer(() => maint.eval(async path => { const file = window.app.vault.getAbstractFileByPath(path); if (file) await window.app.vault.delete(file); return true; }, fresh));
      const add = await maint.eval(path => { const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path); const button = leaf.view.containerEl.querySelector('.metadata-add-button'); if (!button) return null; button.scrollIntoView({ block: 'center' }); const box = button.getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }; }, fresh);
      ctx.require(Boolean(add), 'the Properties panel shows Add property');
      await clickPoint(maint, add, { holdMs: 80 }); await sleep(400);
      const keyInput = await maint.eval(() => document.activeElement?.classList?.contains('metadata-property-key-input') === true);
      ctx.check('Add property puts the focus into a new key field', keyInput, await maint.eval(() => String(document.activeElement?.className || document.activeElement?.tagName).slice(0, 60)));
      ctx.require(keyInput, 'the key field of a new property has the focus');
      await maint.type('Author'); await sleep(400);
      const suggested = await maint.eval(() => [...document.querySelectorAll('.suggestion-container .suggestion-item')].map(item => item.textContent.trim()));
      ctx.check('qa-2: Add property suggests the canonical key "Author", not "author"', suggested.includes('Author') && !suggested.includes('author'), { suggested });
      await maint.key('Escape', 'Escape', 27); await sleep(200);
      await maint.key('Enter', 'Enter', 13); await sleep(1500);
      const focus = await maint.eval(path => {
        const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path);
        const active = document.activeElement;
        const row = active?.closest?.('.metadata-property');
        return { inRow: Boolean(row), key: row?.dataset?.propertyKey || null, body: active === document.body, label: active?.getAttribute?.('aria-label') || String(active?.className || active?.tagName || '').slice(0, 40), text: leaf ? null : null };
      }, fresh);
      ctx.check('qa-2: after adding Author by keyboard the focus stays on a control in the Author row', focus.inRow && !focus.body, focus);
    });

    await ctx.step('qa-3: a note created by the New note command keeps exactly the seven properties', async () => {
      const made = await bob1.eval(async () => {
        const agent = window.app.workspace.getLeavesOfType('split-explorer-agent')[0];
        if (agent) window.app.workspace.setActiveLeaf(agent, { focus: true });
        await new Promise(resolve => setTimeout(resolve, 300));
        const folder = window.app.vault.getAbstractFileByPath('产品与研发/协作测试');
        const file = await window.app.fileManager.createNewMarkdownFile(folder, 'qa-新建页');
        await new Promise(resolve => setTimeout(resolve, 2500));
        return { path: file.path, agentPane: Boolean(agent) };
      });
      ctx.defer(() => bob1.eval(async path => { const file = window.app.vault.getAbstractFileByPath(path); if (file) await window.app.vault.delete(file); return true; }, made.path));
      const text = await readDisk(ctx.device('bob1'), made.path);
      const keys = frontMatterKeys(text);
      ctx.check('qa-3: the new page carries the seven properties and no others (no "workspace")', keys.length === SEVEN.length && SEVEN.every(key => keys.includes(key)), { keys, agentPaneWasActive: made.agentPane });
    });

    await ctx.step('qa-4: every page shows the history and the comments button at rest', async () => {
      const pages = ['产品与研发/示例项目/项目说明.md', 'AGENTS.md', 'Guides/README.md'];
      for (const path of pages) {
        for (const mode of ['source', 'preview']) {
          await maint.eval(async (path, mode) => { const file = window.app.vault.getAbstractFileByPath(path); const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(file, { active: true, state: { mode } }); await new Promise(resolve => setTimeout(resolve, 1200)); return true; }, path, mode);
          await maint.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 400, y: 300, button: 'none' });
          await sleep(300);
          const margin = await maint.raw('(' + MARGIN.toString() + ')(' + JSON.stringify(path) + ')');
          ctx.check('qa-4: ' + path + ' (' + (mode === 'source' ? 'Live Preview' : 'Reading view') + ') shows a history button and a comments button at rest', Boolean(margin) && margin.history.length > 0 && margin.comments.length > 0, margin);
          if (mode === 'preview') await ctx.shot(maint, 'buttons-' + path.replace(/[^\w]+/g, '-'));
        }
      }
    });
  },
};
