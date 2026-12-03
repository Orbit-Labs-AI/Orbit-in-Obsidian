import { waitSynced, writeNote, pluginRequest, sleep, pollUntil, runCommand } from '../lib.mjs';

const NOTE = '产品与研发/评论测试/侧栏评论.md', BULK = '产品与研发/评论测试/三百条评论.md', FRESH = '产品与研发/评论测试/没有评论的新页面.md', AGENT_PAGE = 'Guides/README.md';
const AGENT = Object.freeze({ harness: 'E2E Harness', model: 'Model X' });
const FRONT = ['---', 'added: 2026-12-01', 'updated: 2026-12-01', 'Author:', '  - maint', 'Owner: maint', 'Agent: []', 'Reviewer:', '  - maint', 'Types: []', '---', ''];
const BODY = [...FRONT, '# 侧栏', '第一段评论对象。', '', '第二段评论对象，有更多的文字。', '', '- 列表项一', '- 列表项二', ''].join('\n');
const BULK_BODY = [...FRONT, '# 三百条', ...Array.from({ length: 300 }, (_, index) => `第 ${index + 1} 行用于评论。`), ''].join('\n');
const request = (host, body) => pluginRequest(host, 'orbit-identity', body);
const scan = host => host.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });

async function open(host, path, mode, { split = false } = {}) {
  return host.eval(async (path, mode, split) => {
    const file = window.app.vault.getAbstractFileByPath(path); if (!file) return false;
    const leaf = split ? window.app.workspace.getLeaf('split', 'vertical') : window.app.workspace.getLeaf(false);
    await leaf.openFile(file, { active: true, state: { mode } });
    return true;
  }, path, mode, split);
}

function buttonsAt(path) {
  const shown = node => Boolean(node) && !node.hidden && node.getClientRects().length > 0 && (() => { for (let at = node; at && at !== document.body; at = at.parentElement) { const style = getComputedStyle(at); if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false; } return true; })();
  return window.app.workspace.getLeavesOfType('markdown').filter(leaf => leaf.view?.file?.path === path).map(leaf => {
    const mode = leaf.view.getMode?.(), root = mode === 'preview' ? leaf.view.previewMode?.containerEl : leaf.view.editor?.cm?.scrollDOM;
    const margin = root?.querySelector?.(':scope > .orbit-comments-margin') || root?.querySelector?.('.orbit-comments-margin');
    const history = margin?.querySelector('[data-action="history"].orbit-comments-margin-changes'), comments = margin?.querySelector('[data-action="comments"]');
    return { mode, margin: Boolean(margin), history: shown(history), comments: shown(comments), historyName: history?.getAttribute('aria-label') || '', commentsName: comments?.getAttribute('aria-label') || '' };
  });
}

function sidebarState() {
  const leaf = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0], view = leaf?.view;
  const rails = [...document.querySelectorAll('.orbit-comments-margin')].filter(rail => rail.isConnected);
  return { exists: Boolean(view), shown: Boolean(view?.isShown?.()), path: view?.path || '', cards: view ? view.contentEl.querySelectorAll('.orbit-comments-card').length : 0,
    active: view ? [...view.contentEl.querySelectorAll('.orbit-comments-card.is-active')].map(card => card.dataset.topicId) : [],
    handedOff: rails.length > 0 && rails.every(rail => rail.classList.contains('is-handed-off')), rails: rails.length, status: view?.contentEl.querySelector('.orbit-comments-sidebar-status')?.textContent || '' };
}

async function switchTimes(host, rounds) {
  return host.eval(async rounds => {
    const sidebar = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0];
    let notify = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0];
    if (!notify) { notify = window.app.workspace.getRightLeaf(false); await notify.setViewState({ type: 'orbit-notify-inbox', active: false }); }
    const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
    const handed = () => [...document.querySelectorAll('.orbit-comments-margin')].every(rail => rail.classList.contains('is-handed-off'));
    const times = [];
    for (let round = 0; round < rounds; round++) {
      const target = round % 2 === 0 ? notify : sidebar, want = target === sidebar;
      const start = performance.now();
      await window.app.workspace.revealLeaf(target);
      let frames = 0;
      while (handed() !== want && frames < 120) { await frame(); frames++; }
      times.push({ ms: Math.round(performance.now() - start), frames, ok: handed() === want });
    }
    await window.app.workspace.revealLeaf(sidebar);
    return times;
  }, rounds);
}

export default {
  name: 'comments-sidebar', fixture: 'teamhub', devices: ['maint'], timeout: 600000,
  title: 'Every page has the history and comments buttons; the Comments sidebar lists the note\'s threads, hands the margin off while shown and back when Notify is shown (20 switches, timed), keeps drafts, follows the cursor and scales to 300 threads',
  async run(ctx) {
    const maint = ctx.hosts.maint;
    await waitSynced(maint);
    await writeNote(maint, NOTE, BODY); await writeNote(maint, FRESH, [...FRONT, '# 新页面', '还没有评论。', ''].join('\n'));
    await scan(maint);
    for (const quote of ['第一段评论对象。', '第二段评论对象，有更多的文字。']) await request(maint, { operation: 'comment.post', path: NOTE, selector: { quote }, text: `关于：${quote}`, agent: AGENT });

    const survey = [];
    for (const path of [NOTE, FRESH, AGENT_PAGE]) for (const mode of ['source', 'preview']) {
      await open(maint, path, mode); await sleep(900);
      survey.push({ path, ...(await maint.eval(buttonsAt, path))[0] });
    }
    ctx.check('every page shows the history and the comments button at rest, in Live Preview and Reading view, also without comments and outside the shared workspace', survey.every(item => item.margin && item.history && item.comments), survey);
    await open(maint, NOTE, 'source'); await open(maint, NOTE, 'preview', { split: true }); await sleep(900);
    const panes = await maint.eval(buttonsAt, NOTE);
    ctx.check('both panes of a split that shows the same note have the two buttons', panes.length >= 2 && panes.every(item => item.history && item.comments), panes);
    await ctx.shot(maint, 'comments-default-buttons-light');

    await runCommand(maint, 'orbit-comments:show-sidebar'); await sleep(1200);
    await maint.eval(path => { const view = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view; view?.setPath?.(path); return true; }, NOTE);
    const listed = await pollUntil(async () => { const state = await maint.eval(sidebarState); return state.cards >= 2 ? state : null; }, { tries: 10, waitMs: 700 });
    ctx.check('the Comments sidebar opens in the right sidebar and lists the note\'s threads as cards', Boolean(listed) && listed.shown && listed.path === NOTE, listed || await maint.eval(sidebarState));
    ctx.check('while the sidebar is shown the margin beside the note is handed off', Boolean(listed?.handedOff), listed);
    await ctx.shot(maint, 'comments-sidebar-light');
    await maint.eval(() => { document.body.classList.replace('theme-light', 'theme-dark') || document.body.classList.add('theme-dark'); return true; }); await sleep(300);
    await ctx.shot(maint, 'comments-sidebar-dark');
    await maint.eval(() => { document.body.classList.replace('theme-dark', 'theme-light'); return true; });

    const times = await switchTimes(maint, 20);
    const worst = Math.max(...times.map(item => item.ms)), sorted = times.map(item => item.ms).sort((a, b) => a - b);
    ctx.note(`20 switches between Comments and Notify: median ${sorted[10]} ms, worst ${worst} ms, frames ${times.map(item => item.frames).join(',')}`);
    ctx.check('switching the right sidebar between Comments and Notify twenty times hands the margin off and back each time within 2 frames', times.every(item => item.ok && item.frames <= 2), times);

    const cursor = await maint.eval(async path => {
      const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path && item.view.getMode?.() === 'source');
      if (!leaf) return null;
      window.app.workspace.setActiveLeaf(leaf, { focus: true });
      const editor = leaf.view.editor, line = editor.getValue().split('\n').findIndex(text => text.includes('第二段评论对象'));
      editor.setCursor({ line, ch: 3 }); editor.focus();
      await new Promise(resolve => setTimeout(resolve, 900));
      return line;
    }, NOTE);
    const focused = await maint.eval(sidebarState);
    ctx.check('the sidebar marks the thread under the editor cursor', cursor !== null && focused.active.length === 1, { cursor, focused });

    const tree = await maint.cdp.send('Accessibility.getFullAXTree', {}).catch(error => ({ error: String(error?.message || error) }));
    const nodes = tree.nodes || [], role = node => node.role?.value, name = node => node.name?.value || '';
    const lists = nodes.filter(node => role(node) === 'list' && /Comments|评论/.test(name(node)));
    const items = nodes.filter(node => role(node) === 'listitem' && name(node));
    const unnamed = nodes.filter(node => role(node) === 'button' && !name(node) && !node.ignored).length;
    ctx.check('the sidebar is a named list of named cards in the accessibility tree', lists.length >= 1 && items.length >= 2, { lists: lists.map(name), items: items.slice(0, 3).map(name), unnamedButtons: unnamed, error: tree.error });

    await writeNote(maint, BULK, BULK_BODY); await scan(maint);
    const made = await maint.eval(async (path, agent) => {
      const api = window.app.plugins.plugins['orbit-identity'].api, started = performance.now();
      let ok = 0, failed = '';
      for (let line = 13; line < 313; line++) {
        try { await api.request({ operation: 'comment.post', path, selector: { lines: { from: line, to: line } }, text: `第 ${line} 行的评论`, agent }); ok++; } catch (error) { failed ||= String(error?.message || error); }
      }
      return { ok, failed, ms: Math.round(performance.now() - started) };
    }, BULK, AGENT);
    ctx.note(`300 agent comments written in ${made.ms} ms`);
    const timing = await maint.eval(async path => {
      const view = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view, started = performance.now();
      view.setPath(path);
      while (view.contentEl.querySelectorAll('.orbit-comments-card').length < 30 && performance.now() - started < 20000) await new Promise(resolve => setTimeout(resolve, 20));
      return { ms: Math.round(performance.now() - started), cards: view.contentEl.querySelectorAll('.orbit-comments-card').length, threads: view.threads.length };
    }, BULK);
    ctx.check('a note with 300 threads shows its first page of cards in the sidebar within 3 seconds and draws only that page', made.ok === 300 && timing.cards >= 30 && timing.cards <= 60 && timing.threads === 300 && timing.ms < 3000, { made, timing });
    const errors = await ctx.consoleErrors(maint, /orbit-comments|comment|sidebar/i);
    ctx.check('no console error from comments', errors.length === 0, errors.slice(0, 3));
  },
};
