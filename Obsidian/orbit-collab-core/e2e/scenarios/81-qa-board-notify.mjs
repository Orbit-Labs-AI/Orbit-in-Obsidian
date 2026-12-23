import { clickPoint, sleep, syncNow, waitSynced, commitOld, readNote, notifyRefresh, writeNote } from '../lib.mjs';

const STAMP = Date.now().toString(36);
const PAGE = '产品与研发/协作测试/qa-看板与通知-' + STAMP + '.md';
const MENTION_ONLY = '产品与研发/协作测试/qa-只有提及-' + STAMP + '.md';
const RELEASE_TOOL = 'qa-' + STAMP, RELEASE_NOTES = '产品与研发/协作测试/qa-版本说明-' + STAMP + '.md', RELEASE_TITLE = 'QA 版本 ' + STAMP;
const BODY = '---\nadded: 2026-12-01\nupdated: 2026-12-01\nAuthor:\n  - maint\nOwner: maint\nAgent: []\nReviewer: []\nTypes:\n  - 文档\n---\n\n# 看板与通知\n\n@bob 请看一下这一段。\n\n第二段用于评论。\n';
const request = (host, plugin, body) => host.eval(async (plugin, body) => {
  try { return { ok: true, value: await window.app.plugins.plugins[plugin].api.request(body) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, plugin, body);
const RECORDER = () => {
  const leaf = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0];
  const root = leaf.view.containerEl;
  const record = window.__qaRows = { startedAt: performance.now(), frames: [], stop: false, ids: new WeakMap(), next: 1 };
  const idOf = node => { if (!record.ids.has(node)) record.ids.set(node, record.next++); return record.ids.get(node); };
  const tick = () => {
    if (record.stop) return;
    const rows = [...root.querySelectorAll('[data-kind]')].filter(node => node.getClientRects().length);
    record.frames.push([Math.round(performance.now() - record.startedAt), rows.map(node => { const box = node.getBoundingClientRect(); return [idOf(node), node.dataset.key || node.dataset.id || node.textContent.replace(/\s+/g, ' ').trim().slice(0, 40), Math.round(box.top), Number(getComputedStyle(node).opacity), node.textContent.replace(/\s+/g, ' ').trim().replace(/\d+ ?(秒|分钟|小时|天)前|刚刚/g, '').slice(0, 120), node.closest('[data-pane]')?.dataset.pane || '']; })]);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  root.addEventListener('click', event => { if (record.clickAt !== undefined) return; record.clickAt = Math.round(performance.now() - record.startedAt); const row = event.target.closest?.('[data-kind]'); record.clickHit = { button: (event.target.closest?.('button')?.textContent || '').trim().slice(0, 20), key: row ? row.dataset.key || row.dataset.id || null : null }; }, { capture: true });
  return true;
};
const STOP = () => { const record = window.__qaRows; record.stop = true; return record.frames; };
function motion(frames, fromMs) {
  const seen = new Map(), texts = new Map(), faded = new Set();
  const startKeys = new Map((frames.find(([at]) => at >= fromMs)?.[1] || []).map(([id, key]) => [key, id]));
  let jump = 0, recreated = [], doubled = 0;
  let previous = null;
  for (const [at, rows] of frames) {
    if (at < fromMs) { previous = rows; continue; }
    const byText = new Map();
    for (const [id, text, top, opacity] of rows) {
      byText.set(text, (byText.get(text) || 0) + 1);
      if (opacity < 0.99 && startKeys.has(text) && startKeys.get(text) !== id) faded.add(text);
      if (!seen.has(id)) seen.set(id, text);
      if (previous) { const before = previous.find(row => row[0] === id); if (before) jump = Math.max(jump, Math.abs(before[2] - top)); }
    }
    for (const count of byText.values()) if (count > 1) doubled += 1;
    previous = rows;
  }
  const startIds = new Map((frames.find(([at]) => at >= fromMs)?.[1] || []).map(([id, text]) => [text, id]));
  const startText = new Map((frames.find(([at]) => at >= fromMs)?.[1] || []).map(([, key, , , content]) => [key, content]));
  const endText = new Map((frames[frames.length - 1]?.[1] || []).map(([, key, , , content]) => [key, content]));
  for (const [id, text] of seen) if (startIds.has(text) && startIds.get(text) !== id && startText.get(text) === endText.get(text)) recreated.push(text);
  for (const [text, id] of startIds) texts.set(text, id);
  return { jump, recreated: [...new Set(recreated)], fadedAgain: [...faded], doubledFrames: doubled };
}

export default {
  name: 'qa-board-notify', fixture: 'teamhub', title: 'QA: Board and Notify agree about one seeded set, Notify rows arrive and leave without flicker, notices follow a withdrawal (qa-5, qa-6, qa-26)', devices: ['maint', 'bob1'], timeout: 600000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts;
    await waitSynced(maint); await waitSynced(bob1);
    for (const host of [maint, bob1]) {
      const closed = await host.eval(async () => {
        for (let round = 0; round < 5 && document.querySelector('.modal.orbit-guide'); round++) { document.querySelector('.modal.orbit-guide [data-action="close"]')?.click(); await new Promise(resolve => setTimeout(resolve, 300)); }
        return !document.querySelector('.modal.orbit-guide');
      });
      ctx.require(closed, 'the newcomer guide that opens for a new member is closed with 关闭指南 before the inbox is used');
    }
    await ctx.step('maint seeds a mention, a task, a vote and a comment for bob', async () => {
      await commitOld(maint, ctx.device('maint'), { [PAGE]: BODY }, 'docs: qa board and notify seed', 10 * 60000);
      await syncNow(maint);
      await maint.waitFor(path => Boolean(window.app.plugins.plugins['orbit-identity'].workspaceService?.documents?.get(path)), [PAGE], { timeout: 60000, label: 'the page is indexed' });
      const task = await request(maint, 'orbit-identity', { operation: 'task.create', values: { title: 'QA 看板与通知任务', assignees: ['bob'] } });
      ctx.check('task.create assigns a task to bob', task.ok, task.ok ? task.value.id : task.error);
      const vote = await request(maint, 'orbit-decisions', { operation: 'decision.create', values: { title: 'QA 看板与通知投票', options: ['甲', '乙'], eligible: ['maint', 'bob'] }, insert: { path: PAGE }, mention: ['bob'] });
      ctx.check('decision.create starts a vote for bob with an @ line in the page', vote.ok, vote.ok ? vote.value.decision.id : vote.error);
      await sleep(1500);
      const hash = await maint.eval(path => window.app.plugins.plugins['orbit-identity'].workspaceService.documents.get(path)?.source?.documentHash || null, PAGE);
      const raw = await readNote(maint, PAGE), quote = '第二段用于评论。', from = raw.indexOf(quote);
      const anchor = await request(maint, 'orbit-identity', { operation: 'comment.capture', path: PAGE, expectedHash: hash, from, to: from + quote.length });
      const comment = anchor.ok ? await request(maint, 'orbit-identity', { operation: 'comment.add', topicKind: 'document', text: '@bob 这里需要你确认。', anchor: anchor.value, expectedSourceHash: hash }) : anchor;
      ctx.check('comment.add writes a document comment that mentions bob', comment.ok, comment.ok ? comment.value.id : comment.error);
      await commitOld(maint, ctx.device('maint'), { [MENTION_ONLY]: BODY.replace('# 看板与通知', '# 只有提及').replace('\n\n第二段用于评论。\n', '\n') }, 'docs: qa mention only', 10 * 60000);
      await writeNote(maint, RELEASE_NOTES, '# ' + RELEASE_TITLE + '\n\n- 留言板与通知列出同一行。\n');
      await writeNote(maint, 'Collaboration/records/releases/' + RELEASE_TOOL + '-v0.0.1.json', JSON.stringify({ schema: 1, tool: RELEASE_TOOL, version: '0.0.1', build: '0.0.1+2026.12.04', plugins: {}, at: new Date().toISOString(), by: 'maint',
        title: RELEASE_TITLE, summary: 'QA 用的版本记录：留言板与通知列出同一行。', notes: RELEASE_NOTES, guide: '' }, null, 2) + '\n');
      await sleep(1500); await syncNow(maint); await syncNow(bob1); await sleep(3000); await syncNow(bob1); await notifyRefresh(bob1);
    });

    await ctx.step('qa-5: Board and Notify classify and count the same items alike', async () => {
      await bob1.eval(async () => { if (!window.app.workspace.getLeavesOfType('orbit-board').length) window.app.commands.executeCommandById('orbit-board:open-board'); else await window.app.workspace.revealLeaf(window.app.workspace.getLeavesOfType('orbit-board')[0]); await window.app.plugins.plugins['orbit-notify'].api.open(); await new Promise(resolve => setTimeout(resolve, 2000)); return true; });
      const board = await bob1.eval(async page => {
        const root = window.app.workspace.getLeavesOfType('orbit-board')[0].view.containerEl;
        const counts = Object.fromEntries([...root.querySelectorAll('[data-tab]')].map(tab => [tab.dataset.tab, Number((tab.textContent.match(/\d+/) || ['0'])[0])]));
        const lists = {};
        for (const tab of ['mentions', 'posts']) {
          root.querySelector('[data-tab="' + tab + '"]')?.click(); await new Promise(resolve => setTimeout(resolve, 1200));
          for (const toggle of root.querySelectorAll('.orbit-ui-group-toggle[aria-expanded="false"]')) toggle.click();
          await new Promise(resolve => setTimeout(resolve, 600));
          lists[tab] = [...root.querySelectorAll('.orbit-ui-group')].filter(group => group.dataset.group === '@waiting' || group.textContent.includes(page.split('/').pop().replace(/\.md$/, ''))).map(group => group.textContent.replace(/\s+/g, ' ').trim());
        }
        return { counts, lists };
      }, PAGE);
      const notify = await request(bob1, 'orbit-notify', { operation: 'notify.list' });
      const rows = notify.ok ? [...(notify.value.activity || []), ...(notify.value.todo || [])].filter(item => item.path === PAGE) : [];
      const sections = rows.map(item => [item.section, item.kind, item.reason]);
      const boardMentions = (board.lists.mentions || []).join(' ');
      ctx.note('Board on bob1: ' + JSON.stringify(board.counts) + '; Notify rows of the page: ' + JSON.stringify(sections));
      ctx.check('qa-5: a page mention that the Board lists is in Notify\'s activity at the same time', !/请看一下这一段/.test(boardMentions) || sections.some(([section, kind]) => section === 'mentions' && kind === 'mention'), { boardMentions: boardMentions.slice(0, 200), notify: sections });
      ctx.check('qa-5: the vote\'s own @ line is not a second mention on the Board (Notify shows the vote once, as a to-do)', !/orbit-decision/.test(boardMentions), { boardMentions: boardMentions.slice(0, 300) });
      const commentOnBoard = (board.lists.posts || []).some(text => /这里需要你确认/.test(text)) ? 'discussion' : (/这里需要你确认/.test(boardMentions) ? 'mention' : 'absent');
      const commentInNotify = rows.find(item => item.kind === 'comment')?.section || 'absent';
      ctx.check('qa-5: a comment that mentions bob sits in the same category on the Board and in Notify', (commentOnBoard === 'discussion' && ['comments', 'discussions'].includes(commentInNotify)) || (commentOnBoard === 'mention' && commentInNotify === 'mentions'), { board: commentOnBoard, notify: commentInNotify });
      const onlyBoard = await bob1.eval(async page => {
        const root = window.app.workspace.getLeavesOfType('orbit-board')[0].view.containerEl;
        root.querySelector('[data-tab="mentions"]')?.click(); await new Promise(resolve => setTimeout(resolve, 1200));
        return [...root.querySelectorAll('.orbit-ui-group')].some(group => group.textContent.includes(page.split('/').pop().replace(/\.md$/, '')));
      }, MENTION_ONLY);
      const onlyNotify = notify.ok && [...(notify.value.activity || [])].some(item => item.path === MENTION_ONLY);
      ctx.check('qa-5: a mention in a page changed 10 minutes ago is listed by the Board and by Notify alike', onlyBoard === onlyNotify, { board: onlyBoard, notify: onlyNotify, note: 'Notify holds a change that is not older than STALE_MS for GROUP_GAP_MS after it arrived; the Board does not' });
      const todo = notify.ok ? (notify.value.todo || []).filter(row => !row.archived && ['tasks', 'reviews', 'decisions'].includes(row.section)).length : -1;
      ctx.check('the to-do side agrees: Board tasks + reviews + decisions = Notify to-dos', notify.ok && (board.counts.tasks || 0) + (board.counts.reviews || 0) + (board.counts.decisions || 0) === todo, { board: board.counts, todo });
      let releaseRow = null;
      for (let attempt = 0; attempt < 20 && !releaseRow; attempt++) {
        releaseRow = await bob1.eval(async tool => {
          const plugin = window.app.plugins.plugins['orbit-notify'];
          try { await plugin.refresh({ force: true }); } catch {}
          return (await plugin.api.request({ operation: 'notify.list' })).activity.find(row => row.kind === 'release' && String(row.path || '').includes(tool + '-v')) || null;
        }, RELEASE_TOOL);
        if (!releaseRow) await sleep(1500);
      }
      const onBoard = await bob1.eval(async title => {
        const leaf = window.app.workspace.getLeavesOfType('orbit-board')[0];
        await window.app.workspace.revealLeaf(leaf);
        const root = leaf.view.containerEl, tab = root.querySelector('[data-tab="notices"]');
        tab?.click(); await new Promise(resolve => setTimeout(resolve, 1500));
        for (const toggle of root.querySelectorAll('.orbit-board-columns .orbit-ui-group-toggle[aria-expanded="false"]')) toggle.click();
        await new Promise(resolve => setTimeout(resolve, 300));
        const rows = [...root.querySelectorAll('.orbit-board-notice')].filter(row => row.textContent.includes(title)).map(row => ({ group: row.dataset.audience || '', unread: row.classList.contains('is-unread'), open: Boolean(row.querySelector('[data-action="open"]')) }));
        const listed = (await window.app.plugins.plugins['orbit-notify'].api.request({ operation: 'notify.list' })).activity.filter(row => row.section === 'notices');
        return { rows, count: Number((tab?.textContent.match(/\d+/) || ['0'])[0]), unread: listed.filter(row => !row.read).length };
      }, RELEASE_TITLE);
      ctx.check('qa-5: a release that maint published is one row in Notify\'s Notices and one row under the message board\'s Announcements, with Open, and the 留言板 number counts the unread rows it lists',
        releaseRow?.section === 'notices' && onBoard.rows.length === 1 && onBoard.rows[0].group === 'everyone' && onBoard.rows[0].open && onBoard.rows[0].unread === !releaseRow.read && onBoard.count === onBoard.unread,
        { release: releaseRow && { section: releaseRow.section, read: releaseRow.read }, board: onBoard });
      await ctx.shot(bob1, 'board-and-inbox');
    });

    await ctx.step('qa-6: a Notify row arrives and leaves without flicker or jumps', async () => {
      await bob1.eval(async () => { const root = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0].view.containerEl; root.querySelector('[data-tab="activity"]')?.click(); await new Promise(resolve => setTimeout(resolve, 800)); return true; });
      await bob1.raw('(' + RECORDER.toString() + ')()');
      const hash = await maint.eval(path => window.app.plugins.plugins['orbit-identity'].workspaceService.documents.get(path)?.source?.documentHash || null, PAGE);
      const raw = await readNote(maint, PAGE), quote = '请看一下这一段。', from = raw.indexOf(quote);
      const anchor = await request(maint, 'orbit-identity', { operation: 'comment.capture', path: PAGE, expectedHash: hash, from, to: from + quote.length });
      if (anchor.ok) await request(maint, 'orbit-identity', { operation: 'comment.add', topicKind: 'document', text: '@bob 新的评论', anchor: anchor.value, expectedSourceHash: hash });
      await request(maint, 'orbit-identity', { operation: 'task.create', values: { title: 'QA 同时到达的任务', assignees: ['bob'] } });
      await sleep(1500); await syncNow(maint);
      const pulledAt = await bob1.eval(() => Math.round(performance.now() - window.__qaRows.startedAt));
      await syncNow(bob1);
      await sleep(8000);
      const arrival = await bob1.eval(STOP);
      const arrived = motion(arrival, pulledAt);
      const afterPull = arrival.filter(([at]) => at >= pulledAt), shown = rows => new Map(rows.map(([, key, , , content]) => [key, content]));
      const before = shown(afterPull[0]?.[1] || []), arrivedFrame = afterPull.find(([, rows]) => { const now = shown(rows); return [...now].some(([key, content]) => before.get(key) !== content); });
      const arrivedRows = arrivedFrame ? [...shown(arrivedFrame[1])].filter(([key, content]) => before.get(key) !== content).map(([key]) => (before.has(key) ? 'updated ' : 'new ') + key) : [];
      ctx.check('an arrival after the pull shows in the open inbox, as a new row or as a row updated in place', Boolean(arrivedFrame), { frames: arrival.length, at: arrivedFrame ? arrivedFrame[0] - pulledAt : null, rows: arrivedRows.slice(0, 4) });
      ctx.check('qa-6: an arrival re-creates no row whose content did not change, and fades no such row in again', arrived.recreated.length === 0 && arrived.fadedAgain.length === 0, arrived);
      ctx.check('qa-6: an arrival never draws one item twice in a frame', arrived.doubledFrames === 0, arrived);
      ctx.check('qa-6: no row jumps more than 40 px in one frame when a row arrives (a glide of a 97 px row passes even with a dropped frame; the jump this guards against is a whole row)', arrived.jump <= 40, arrived);

      await bob1.raw('(' + RECORDER.toString() + ')()');
      const button = await bob1.eval(() => { const root = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0].view.containerEl; const row = [...root.querySelectorAll('[data-kind]')].find(node => node.getClientRects().length); const archive = [...(row?.querySelectorAll('button') || [])].find(node => /归档/.test(node.textContent)); if (!archive) return null; archive.scrollIntoView({ block: 'nearest' }); const box = archive.getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2), key: row.dataset.key || row.dataset.id }; });
      ctx.require(Boolean(button), 'the first activity row offers 归档');
      let aim = null;
      for (let attempt = 0; attempt < 15 && !aim?.hit; attempt++) {
        await sleep(200);
        aim = await bob1.eval(key => {
          const root = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0].view.containerEl;
          const row = [...root.querySelectorAll('[data-kind]')].find(node => (node.dataset.key || node.dataset.id) === key && node.getClientRects().length);
          const archive = [...(row?.querySelectorAll('button') || [])].find(node => /归档/.test(node.textContent));
          if (!archive) return { hit: false, reason: 'no 归档 button in the row' };
          const box = archive.getBoundingClientRect(), x = Math.round(box.left + box.width / 2), y = Math.round(box.top + box.height / 2), at = document.elementFromPoint(x, y);
          return { x, y, hit: at?.closest('button') === archive, at: at ? at.tagName + '.' + String(at.className).slice(0, 40) : null };
        }, button.key);
      }
      ctx.require(Boolean(aim?.hit), 'the row\'s 归档 button is the element under the pointer before the click (' + JSON.stringify(aim) + ')');
      await clickPoint(bob1, aim, { holdMs: 80 });
      await sleep(2500);
      const clickAt = await bob1.eval(() => window.__qaRows.clickAt ?? null), clickHit = await bob1.eval(() => window.__qaRows.clickHit ?? null);
      const leaving = await bob1.eval(STOP);
      ctx.check('the real click landed on the 归档 button of the row it measures', Boolean(clickHit) && /归档/.test(clickHit.button) && clickHit.key === button.key, { clickHit, row: button.key });
      const paneAtClick = ((leaving.find(([at]) => at >= clickAt) || [0, []])[1].find(row => row[1] === button.key) || [])[5];
      const firstChange = leaving.find(([at, rows]) => at > clickAt && !rows.some(([, key, , opacity, , pane]) => key === button.key && opacity >= 0.99 && pane === paneAtClick));
      const left = motion(leaving, clickAt);
      ctx.check('qa-6: the archived row starts to leave within 100 ms of the click', clickAt !== null && Boolean(firstChange) && firstChange[0] - clickAt <= 100, { clickAt, firstChangeAt: firstChange?.[0] ?? null, measuredFrom: 'the click event' });
      ctx.check('qa-6: no row jumps more than 40 px in one frame when a row is archived (a glide of a 97 px row passes even with a dropped frame; the jump this guards against is a whole row)', left.jump <= 40, left);
    });

    await ctx.step('qa-26: notices to one member and to everyone, then a withdrawal, reach the open inbox and the message board at once', async () => {
      const agent = { harness: 'Claude Code', model: 'Opus 5.5' };
      const post = body => request(maint, 'orbit-notify', { operation: 'notify.notice', agent, ...body });
      const toAll = await post({ body: 'QA 给所有人的通知。', title: 'QA 全员通知 ' + STAMP, to: '*', key: 'qa-all-' + STAMP });
      const toBob = await post({ body: 'QA 给 bob 的留言。', title: 'QA 留言给 bob ' + STAMP, to: ['bob'], key: 'qa-bob-' + STAMP });
      ctx.check('notify.notice posts a notice to everyone and one to bob, with the agent named', toAll.ok && toBob.ok, { toAll: toAll.ok || toAll.error, toBob: toBob.ok || toBob.error });
      ctx.require(toAll.ok && toBob.ok, 'both notices were posted');
      await syncNow(maint); await syncNow(bob1); await notifyRefresh(bob1);
      await bob1.eval(async () => { await window.app.plugins.plugins['orbit-notify'].api.open(); await new Promise(resolve => setTimeout(resolve, 1200)); window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0].view.containerEl.querySelector('[data-tab="activity"]')?.click(); await new Promise(resolve => setTimeout(resolve, 800)); return true; });
      const rowsOf = title => bob1.eval(title => [...window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0].view.containerEl.querySelectorAll('[data-kind]')].filter(node => node.getClientRects().length && node.textContent.includes(title)).map(node => node.textContent.replace(/\s+/g, ' ').trim().slice(0, 140)), title);
      const shown = await rowsOf('QA 全员通知 ' + STAMP);
      ctx.check('the notice to everyone shows in bob\'s open inbox with the three agent tags', shown.length === 1 && /@Claude Code\/Opus 5\.5/.test(shown[0]) && /@Agent/.test(shown[0]) && /@maint/.test(shown[0]), shown);
      const withdrawn = await request(maint, 'orbit-notify', { operation: 'notify.withdraw', notice: toAll.value.notice });
      ctx.check('maint withdraws the notice to everyone', withdrawn.ok, withdrawn.ok ? withdrawn.value : withdrawn.error);
      await syncNow(maint); await syncNow(bob1); await notifyRefresh(bob1);
      let left = null;
      for (let attempt = 0; attempt < 10; attempt++) { left = await rowsOf('QA 全员通知 ' + STAMP); if (!left.length) break; await sleep(500); }
      ctx.check('qa-26: the withdrawn notice leaves bob\'s open inbox without reopening it (within 5 s)', Array.isArray(left) && left.length === 0, left);
      const board = await bob1.eval(async () => {
        if (!window.app.workspace.getLeavesOfType('orbit-board').length) { window.app.commands.executeCommandById('orbit-board:open-board'); await new Promise(resolve => setTimeout(resolve, 2500)); }
        const leaf = window.app.workspace.getLeavesOfType('orbit-board')[0];
        await window.app.workspace.revealLeaf(leaf); await new Promise(resolve => setTimeout(resolve, 800));
        const root = leaf.view.containerEl;
        const tab = root.querySelector('[data-tab="notices"]');
        if (!tab) return null;
        tab.click(); await new Promise(resolve => setTimeout(resolve, 1500));
        const count = Number((tab.textContent.match(/\d+/) || ['0'])[0]);
        const listed = (await window.app.plugins.plugins['orbit-notify'].api.request({ operation: 'notify.list' })).activity.filter(row => row.section === 'notices');
        return { count, model: listed.filter(row => !row.read).length, rows: listed.map(row => [row.kind, row.read ? 'read' : 'unread', row.reason]) };
      });
      ctx.check('qa-26: the Board\'s 留言板 count equals the notices Notify lists', Boolean(board) && board.count === board.model, board);
    });
  },
};
