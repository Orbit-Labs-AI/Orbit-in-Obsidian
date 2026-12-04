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
    return leaf.id || true;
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

function cardState(id) {
  const view = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view;
  const card = view?.contentEl.querySelector(`.orbit-comments-card[data-topic-id="${id}"]`);
  if (!card) return null;
  const visible = el => Boolean(el) && el.getClientRects().length > 0 && (() => { for (let at = el; at && at !== card.parentElement; at = at.parentElement) { const style = getComputedStyle(at); if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false; } return true; })();
  const rows = [...card.querySelectorAll('.orbit-discussion-comment')].filter(visible);
  return { rows: rows.length, bodies: rows.map(row => (row.querySelector('.orbit-discussion-text') || row.querySelector('.orbit-discussion-body'))?.textContent?.trim().slice(0, 40) || ''),
    tags: [...card.querySelectorAll('.orbit-ui-agent-tags')].filter(visible).length, start: [...card.querySelectorAll('.orbit-discussion-start')].some(visible), buttons: [...card.querySelectorAll('.orbit-comments-card-actions button')].filter(visible).map(button => button.dataset.action),
    fold: [...card.querySelectorAll('.orbit-discussion-fold')].filter(visible).map(fold => fold.textContent.trim()).join(' '),
    earlier: (() => { const line = [...card.querySelectorAll('.orbit-discussion-earlier')].find(visible), rowsShown = [...card.querySelectorAll('.orbit-discussion-comment')].filter(visible); return line ? { text: line.textContent.trim(), afterFirst: line.previousElementSibling === rowsShown[0] } : null; })(), quote: card.querySelector('.orbit-comments-card-quote')?.textContent?.trim().slice(0, 40) || '' };
}

function focusState() {
  const el = document.activeElement;
  return { action: el?.dataset?.action || (el?.classList?.contains('orbit-discussion-start') ? 'start' : ''), card: el?.closest?.('.orbit-comments-card')?.dataset.topicId || '', isCard: Boolean(el?.classList?.contains('orbit-comments-card')), editor: Boolean(el?.closest?.('.orbit-comments-card .cm-editor, .orbit-comments-card .orbit-live-editor')), sidebar: Boolean(el?.closest?.('.orbit-comments-sidebar')) };
}

function textClashes(path) {
  const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path && item.view.getMode?.() === 'source');
  const view = leaf?.view, scroller = view?.editor?.cm?.scrollDOM, rail = scroller?.querySelector('.orbit-comments-margin');
  if (!rail) return { error: 'no margin' };
  const controls = [...rail.querySelectorAll('[data-action="history"].orbit-comments-margin-changes, [data-action="comments"], .orbit-comments-note-marker')].filter(el => el.getClientRects().length).map(el => el.getBoundingClientRect());
  const texts = [];
  const walker = document.createTreeWalker(view.containerEl.querySelector('.cm-sizer') || scroller, 4);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.trim() || node.parentElement?.closest('.orbit-comments-margin')) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    for (const rect of range.getClientRects()) if (rect.width > 0) texts.push(rect);
  }
  const clash = controls.flatMap(a => texts.filter(b => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1).map(b => ({ control: [Math.round(a.left), Math.round(a.top)], text: [Math.round(b.left), Math.round(b.top), Math.round(b.right)] })));
  return { width: Math.round(scroller.clientWidth), compact: rail.classList.contains('is-compact'), gutter: view.containerEl.querySelector('.markdown-source-view')?.style.getPropertyValue('--orbit-comments-gutter') || '', controls: controls.length, texts: texts.length, clash: clash.slice(0, 5) };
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
    const posted = await request(maint, { operation: 'comment.threads', path: NOTE });
    const agentThread = posted.ok ? posted.value.threads.find(thread => thread.comments[0].body.includes('第一段')) : null;
    const replies = ['第一条回复：先确认范围。', '第二条回复：已补充说明。', '第三条回复：可以关闭了。'];
    for (const text of replies) if (agentThread) await request(maint, { operation: 'comment.reply', threadId: agentThread.id, text, agent: AGENT, expectedHeads: agentThread.heads });

    const survey = [];
    for (const path of [NOTE, FRESH, AGENT_PAGE]) for (const mode of ['source', 'preview']) {
      await open(maint, path, mode); await sleep(900);
      survey.push({ path, ...(await maint.eval(buttonsAt, path))[0] });
    }
    ctx.check('every page shows the history and the comments button at rest, in Live Preview and Reading view, also without comments and outside the shared workspace', survey.every(item => item.margin && item.history && item.comments), survey);
    await open(maint, NOTE, 'source');
    const splitLeafId = await open(maint, NOTE, 'preview', { split: true });
    const detachSplit = () => maint.eval(id => {
      const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.id === id);
      leaf?.detach();
      return Boolean(leaf);
    }, splitLeafId);
    ctx.defer(detachSplit);
    await sleep(900);
    const panes = await maint.eval(buttonsAt, NOTE);
    ctx.check('both panes of a split that shows the same note have the two buttons', panes.length >= 2 && panes.every(item => item.history && item.comments), panes);
    await ctx.shot(maint, 'comments-default-buttons-light');
    await detachSplit();

    await runCommand(maint, 'orbit-comments:show-sidebar'); await sleep(1200);
    await maint.eval(path => { const view = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view; view?.setPath?.(path); return true; }, NOTE);
    const listed = await pollUntil(async () => { const state = await maint.eval(sidebarState); return state.cards >= 2 ? state : null; }, { tries: 10, waitMs: 700 });
    ctx.check('the Comments sidebar opens in the right sidebar and lists the note\'s threads as cards', Boolean(listed) && listed.shown && listed.path === NOTE, listed || await maint.eval(sidebarState));
    ctx.check('while the sidebar is shown the margin beside the note is handed off', Boolean(listed?.handedOff), listed);
    const card = await pollUntil(async () => { const state = await maint.eval(cardState, agentThread?.id || ''); return state && state.rows >= 3 ? state : null; }, { tries: 10, waitMs: 700 });
    ctx.check('at rest a card shows who wrote the thread with the agent tags, the first comment, one line with the count of the earlier replies it folds, then the two newest replies, the quoted passage, and visible Reply, Resolve and Show in the note',
      Boolean(card) && card.tags >= 1 && card.bodies[0].includes('关于：第一段') && card.bodies.some(body => body.includes('第三条回复')) && card.bodies.some(body => body.includes('第二条回复')) && !card.bodies.some(body => body.includes('第一条回复'))
      && card.fold === '' && Boolean(card.earlier) && /1/.test(card.earlier.text) && card.earlier.afterFirst && card.quote.includes('第一段评论对象') && ['resolve', 'reveal'].every(action => card.buttons.includes(action)) && card.start, card || await maint.eval(cardState, agentThread?.id || ''));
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


    const id = agentThread?.id || '';
    const press = async (key, code, keyCode, modifiers = 0) => {
      const text = key === 'Enter' && !modifiers ? '\r' : '';
      for (const type of ['keyDown', 'keyUp']) await maint.cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, modifiers, ...(type === 'keyDown' && text ? { text, unmodifiedText: text } : {}) });
    };
    const tabTo = async test => {
      let where = await maint.eval(focusState);
      for (let step = 0; step < 30 && !test(where); step++) { await press('Tab', 'Tab', 9); where = await maint.eval(focusState); }
      for (let step = 0; step < 60 && !test(where); step++) { await press('Tab', 'Tab', 9, 8); where = await maint.eval(focusState); }
      return test(where) ? where : null;
    };
    await maint.eval(() => { document.activeElement?.blur?.(); return true; });
    await runCommand(maint, 'orbit-comments:show-sidebar'); await sleep(600);
    const landed = await maint.eval(focusState);
    const onCard = await tabTo(where => where.sidebar && (where.isCard && where.card === id));
    const onReply = onCard ? await tabTo(where => where.action === 'start' && where.card === id) : null;
    if (onReply) { await press('Enter', 'Enter', 13); await sleep(500); }
    const composing = await maint.eval(focusState);
    if (composing.editor) { await maint.type('键盘写下的回复。'); await press('Enter', 'Enter', 13, 4); await sleep(1200); }
    const shownReply = composing.editor ? await pollUntil(async () => { const state = await maint.eval(cardState, id); return state && state.bodies.some(body => body.includes('键盘写下的回复')) ? state : null; }, { tries: 6, waitMs: 500 }) : null;
    ctx.check('a reply sent from the sidebar shows its text in its new row, without a redraw from outside (seam S12)', Boolean(shownReply), shownReply || await maint.eval(cardState, id));
    const typed = await request(maint, { operation: 'comment.thread', id });
    const onResolve = await tabTo(where => where.action === 'resolve' && where.card === id);
    if (onResolve) { await press('Enter', 'Enter', 13); await sleep(1200); }
    const closed = await request(maint, { operation: 'comment.thread', id });
    ctx.check('by keyboard alone: the sidebar command puts focus into the list, Tab and Shift+Tab reach the thread card and its Reply button; Enter opens the composer in the card, Mod+Enter sends the reply, and Tab and Enter on Resolve resolve the thread',
      landed.sidebar && Boolean(onCard && onReply) && composing.editor && typed.ok && typed.value.comments.some(comment => comment.body.includes('键盘写下的回复。')) && Boolean(onResolve) && closed.ok && closed.value.state === 'resolved',
      { landed, onCard, onReply, composing, replies: typed.ok ? typed.value.comments.length : typed, onResolve, state: closed.ok ? closed.value.state : closed });
    await ctx.shot(maint, 'comments-sidebar-keyboard-light');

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
    const margin = await maint.eval(async path => {
      let notify = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0];
      if (!notify) { notify = window.app.workspace.getRightLeaf(false); await notify.setViewState({ type: 'orbit-notify-inbox', active: false }); }
      await window.app.workspace.revealLeaf(notify);
      const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
      const file = window.app.vault.getAbstractFileByPath(path), leaf = window.app.workspace.getLeaf(false), started = performance.now();
      await leaf.openFile(file, { active: true, state: { mode: 'source' } });
      const rail = () => leaf.view.editor?.cm?.scrollDOM?.querySelector('.orbit-comments-margin');
      let shown = 0;
      while (performance.now() - started < 20000) { shown = rail() ? rail().querySelectorAll('.orbit-comments-note:not([hidden])').length : 0; if (shown >= 5) break; await new Promise(resolve => setTimeout(resolve, 16)); }
      const opened = Math.round(performance.now() - started);
      const editor = leaf.view.editor, edits = [];
      for (let round = 0; round < 3; round++) { const t0 = performance.now(); editor.replaceRange('改', { line: 30, ch: 0 }); await frame(); await frame(); edits.push(Math.round(performance.now() - t0)); }
      for (let round = 0; round < 3; round++) editor.undo?.();
      return { opened, shown, edits };
    }, BULK);
    ctx.note(`margin with 300 threads: open ${margin.opened} ms (${margin.shown} notes shown), one edit ${margin.edits.join('/')} ms to the second frame`);
    ctx.check('a note with 300 threads opens with its margin within 3 seconds and an edit reaches the second frame within 250 ms', margin.opened < 3000 && margin.shown >= 5 && Math.min(...margin.edits) < 250, margin);
    await runCommand(maint, 'orbit-comments:show-sidebar'); await sleep(400);
    const timing = await maint.eval(async path => {
      const view = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view, started = performance.now();
      view.setPath(path);
      while (view.contentEl.querySelectorAll('.orbit-comments-card').length < 30 && performance.now() - started < 20000) await new Promise(resolve => setTimeout(resolve, 20));
      return { ms: Math.round(performance.now() - started), cards: view.contentEl.querySelectorAll('.orbit-comments-card').length, threads: view.threads.length };
    }, BULK);
    ctx.check('a note with 300 threads shows its first page of cards in the sidebar within 3 seconds and draws only that page', made.ok === 300 && timing.cards >= 30 && timing.cards <= 60 && timing.threads === 300 && timing.ms < 3000, { made, timing });
    const sideEdit = await maint.eval(async path => {
      const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path && item.view.getMode?.() === 'source');
      const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
      if (!leaf) return { error: 'no editor' };
      const editor = leaf.view.editor, edits = [];
      for (let round = 0; round < 3; round++) { const t0 = performance.now(); editor.replaceRange('改', { line: 30, ch: 0 }); await frame(); await frame(); edits.push(Math.round(performance.now() - t0)); }
      for (let round = 0; round < 3; round++) editor.undo?.();
      return { edits };
    }, BULK);
    ctx.note(`sidebar with 300 threads: first page ${timing.ms} ms, one edit ${(sideEdit.edits || []).join('/')} ms to the second frame`);
    ctx.check('with the sidebar showing 300 threads an edit reaches the second frame within 250 ms', Array.isArray(sideEdit.edits) && Math.min(...sideEdit.edits) < 250, sideEdit);

    await maint.eval(() => { window.app.workspace.rightSplit?.collapse?.(); window.app.workspace.leftSplit?.collapse?.(); return true; });
    await maint.cdp.send('Emulation.setDeviceMetricsOverride', { width: 560, height: 900, deviceScaleFactor: 1, mobile: false });
    await open(maint, NOTE, 'source'); await sleep(1500);
    const narrow = await maint.eval(textClashes, NOTE);
    ctx.check('in a pane narrower than 640 pixels the page buttons and markers stand in a reserved gutter and cover no text', narrow.compact === true && narrow.controls >= 2 && narrow.texts > 0 && narrow.clash.length === 0, narrow);
    await ctx.shot(maint, 'comments-narrow-pane-light');
    await maint.eval(() => { document.body.classList.replace('theme-light', 'theme-dark') || document.body.classList.add('theme-dark'); return true; }); await sleep(300);
    await ctx.shot(maint, 'comments-narrow-pane-dark');
    await maint.eval(() => { document.body.classList.replace('theme-dark', 'theme-light'); return true; });
    await maint.cdp.send('Emulation.clearDeviceMetricsOverride', {});
    await maint.eval(() => { window.app.workspace.rightSplit?.expand?.(); window.app.workspace.leftSplit?.expand?.(); return true; });
    const errors = await ctx.consoleErrors(maint, /orbit-comments|comment|sidebar/i);
    ctx.check('no console error from comments', errors.length === 0, errors.slice(0, 3));
  },
};
