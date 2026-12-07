import { syncNow, waitSynced, sleep, pollUntil, pluginRequest, writeNote, afterFrames } from '../lib.mjs';

const NOTE = '产品与研发/评论测试/评论卡片.md';
const QUOTE = '下周发布前要核对的数字。';
const COMMENT = '@bob 请核对这些数字。\n\n' + '**数字** '.repeat(300) + '\n\nEnd of comment.';
const AGENT = { harness: 'Claude Code', model: 'Opus 5.5' };
const card = (host, text) => host.eval(text => {
  const row = [...document.querySelectorAll('.orbit-notify-row.is-comment:not(.is-leaving):not(.is-snapshot)')].find(node => node.querySelector('.orbit-notify-comment-text')?.textContent.includes(text));
  if (!row) return null;
  return { id: row.dataset.id, tags: [...row.querySelectorAll('.orbit-ui-agent-tags .orbit-ui-chip')].map(chip => chip.textContent), text: row.querySelector('.orbit-notify-comment-text')?.textContent || '',
    quote: row.querySelector('.orbit-notify-comment-quote')?.textContent || '', place: row.querySelector('.orbit-notify-comment-place')?.textContent || '', reply: Boolean(row.querySelector('[data-action="reply"]')) };
}, text);

export default {
  name: 'notify-comments', title: 'Notify: a comment row shows who wrote what on which passage, live from the comments read model, replies in the row and opens the thread',
  devices: ['maint', 'bob1', 'bob2'], fixture: 'teamhub', timeout: 900000,
  async run(ctx) {
    const { maint, bob2: bob } = ctx.hosts;
    for (const host of [maint, ctx.hosts.bob1, bob]) await waitSynced(host);
    await writeNote(maint, NOTE, `---\nAuthor:\n  - maint\n---\n\n## 发布\n\n### 核对\n\n${QUOTE}\n`);
    await maint.waitFor(path => {
      const file = app.vault.getAbstractFileByPath(path);
      return file && app.metadataCache.getFileCache(file)?.headings?.some(entry => entry.heading === '核对');
    }, [NOTE], { label: 'indexed headings for the comment anchor' });
    await syncNow(maint);
    await bob.eval(async () => { const plugin = window.app.plugins.plugins['orbit-notify']; plugin.setTab('activity'); await plugin.api.open(); return true; });
    const posted = await pluginRequest(maint, 'orbit-identity', { operation: 'comment.post', path: NOTE, selector: { quote: QUOTE }, text: COMMENT, agent: AGENT });
    ctx.check('an agent of maint comments on the passage through the bridge, naming bob', posted.ok, JSON.stringify(posted).slice(0, 200));
    await syncNow(maint); await syncNow(bob);
    const shown = await pollUntil(async () => { await syncNow(bob); return card(bob, '请核对这些数字'); }, { tries: 40, waitMs: 1500 });
    ctx.check('without a manual refresh, bob\'s second device shows the comment as a card: the three tags, the text, the passage and its place',
      Boolean(shown) && JSON.stringify(shown.tags) === JSON.stringify(['@Claude Code/Opus 5.5', '@Agent', '@maint']) && shown.quote.includes('下周发布前') && /发布 › 核对/.test(shown.place) && shown.reply, shown);
    const copied = await bob.eval(async (id, expected) => {
      const row = document.querySelector(`.orbit-notify-row[data-id="${id}"]:not(.is-leaving):not(.is-snapshot)`);
      const button = row?.querySelector('[data-action="copy-comment"]');
      if (!button || row.querySelector('.orbit-notify-comment-text').textContent.includes('End of comment.')) return false;
      const clipboard = button.ownerDocument.defaultView.navigator.clipboard;
      const previous = Object.getOwnPropertyDescriptor(clipboard, 'writeText');
      const captured = [];
      const write = async text => { captured.push(text); };
      Object.defineProperty(clipboard, 'writeText', { configurable: true, value: write });
      try {
        if (button.ownerDocument.defaultView.navigator.clipboard.writeText !== write) return false;
        button.click();
        await Promise.resolve();
        return captured.length === 1 && captured[0] === expected;
      } finally {
        if (previous) Object.defineProperty(clipboard, 'writeText', previous);
        else delete clipboard.writeText;
      }
    }, shown?.id, COMMENT);
    ctx.check('Copy on a received comment preserves the entire Markdown beyond the notification preview', copied);
    await ctx.shot(bob, 'comment-card');
    await bob.eval(id => { document.querySelector(`.orbit-notify-row[data-id="${id}"]`)?.click(); return true; }, shown?.id);
    const opened = await pollUntil(() => bob.eval(path => {
      const file = window.app.workspace.getActiveFile?.()?.path || '';
      const sidebar = window.app.workspace.getLeavesOfType('orbit-comments-sidebar').length;
      return file === path ? { file, sidebar } : null;
    }, NOTE), { tries: 20, waitMs: 500 });
    ctx.check('a click on the card opens the note at the thread, with the comments on it', Boolean(opened) && opened.sidebar >= 1, opened);
    await bob.eval(async () => { const plugin = window.app.plugins.plugins['orbit-notify']; plugin.setPaneOpen('activity', 'read', true); plugin.changed(); return true; });
    const readCard = await pollUntil(async () => {
      const drawn = await card(bob, '请核对这些数字');
      const read = drawn && await bob.eval(async id => (await window.app.plugins.plugins['orbit-notify'].api.request({ operation: 'notify.list' })).activity.find(row => row.id === id)?.read === true, drawn.id);
      return read ? { ...drawn, read } : null;
    }, { tries: 20, waitMs: 500 });
    ctx.check('the opened card is read, and its card still offers Reply', Boolean(readCard?.reply && readCard.read), readCard);
    const replyId = readCard?.id || shown?.id;
    await bob.eval(id => { document.querySelector(`.orbit-notify-row[data-id="${id}"]:not(.is-leaving):not(.is-snapshot) [data-action="reply"]`)?.click(); return true; }, replyId);
    const composing = await pollUntil(() => bob.eval(id => Boolean(document.querySelector(`.orbit-notify-row[data-id="${id}"]:not(.is-leaving):not(.is-snapshot) .orbit-notify-composer textarea`)), replyId), { tries: 20, waitMs: 250 });
    if (!composing) ctx.note(`reply: ${await bob.eval(id => JSON.stringify({ rows: [...document.querySelectorAll(`.orbit-notify-row[data-id="${id}"]`)].map(row => ({ classes: row.className, pane: row.closest('.orbit-notify-pane')?.dataset.pane || '', folded: Boolean(row.closest('.orbit-notify-pane.is-folded')), shown: row.getClientRects().length > 0, reply: Boolean(row.querySelector('[data-action="reply"]')), inert: Boolean(row.closest('[inert]')), composer: Boolean(row.querySelector('.orbit-notify-composer')) })), drafts: [...(window.app.plugins.plugins['orbit-notify'].replyDrafts?.keys() || [])] }), replyId)}`);
    ctx.check('Reply opens a composer in the row', Boolean(composing));
    await bob.eval(id => { const row = document.querySelector(`.orbit-notify-row[data-id="${id}"]:not(.is-leaving):not(.is-snapshot)`), field = row?.querySelector('.orbit-notify-composer textarea'); if (!field) return false; field.value = '已核对，数字无误。'; field.dispatchEvent(new Event('input')); row.querySelector('[data-action="send"]')?.click(); return true; }, replyId);
    await sleep(1500);
    ctx.note(`after send: ${await bob.eval(async (id, path) => { const row = document.querySelector(`.orbit-notify-row[data-id="${id}"]`); const api = window.app.plugins.plugins['orbit-identity'].api; let local = null; try { const { threads } = await api.comments.threads({ path }); local = threads.map(thread => thread.comments.map(comment => comment.body)); } catch (error) { local = String(error?.message || error); } return JSON.stringify({ error: row?.querySelector('.orbit-notify-row-error')?.textContent || '', composer: Boolean(row?.querySelector('.orbit-notify-composer')), local }); }, replyId, NOTE)}`);
    await syncNow(bob); await syncNow(maint);
    const replied = await pollUntil(async () => {
      await syncNow(bob); await syncNow(maint);
      return maint.eval(async path => {
        const api = window.app.plugins.plugins['orbit-comments'].api, { threads } = await api.threads({ path });
        return threads.find(thread => thread.comments.some(comment => comment.body.includes('已核对')))?.comments.map(comment => ({ author: comment.author, body: comment.body })) || null;
      }, NOTE);
    }, { tries: 30, waitMs: 1500 });
    ctx.check('bob replies from the row, and the reply reaches maint in the same thread', Boolean(replied) && replied.length === 2 && replied[1].author === 'bob', JSON.stringify(replied));
    const live = await pollUntil(() => card(bob, '请核对这些数字'), { tries: 10, waitMs: 500 });
    ctx.check('the card stays drawn after the reply, and its composer has closed', Boolean(live) && !(await bob.eval(id => Boolean(document.querySelector(`.orbit-notify-row[data-id="${id}"] .orbit-notify-composer`)), live.id)), live);
    await ctx.shot(bob, 'comment-opened');
    await bob.eval(() => { const plugin = window.app.plugins.plugins['orbit-notify']; plugin.setPaneOpen('activity', 'read', false); plugin.changed(); return true; });
  },
};
