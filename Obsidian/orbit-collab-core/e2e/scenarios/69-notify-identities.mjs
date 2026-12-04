import { syncNow, waitSynced, sleep, pollUntil, pluginRequest, writeNote, afterFrames } from '../lib.mjs';

const LONG_AGENT = { harness: 'Claude Code Enterprise Workbench', model: 'Mythos 5.2 Extended Thinking Preview' };
const OPUS = { harness: 'Claude Code', model: 'Opus 5.5' };
const CODEX = { harness: 'Codex', model: 'GPT-6' };
const WIDTHS = [240, 280, 320, 360, 420];
const NOTE = '产品与研发/通知测试/讨论串.md';
const QUOTE = '这一段需要智能体复核。';

const layout = host => host.eval(() => {
  const cards = [...document.querySelectorAll('.orbit-notify-row.is-card:not(.is-leaving):not(.is-snapshot)')].filter(row => row.querySelector('.orbit-ui-agent-tags, .orbit-ui-recipients') && row.getClientRects().length);
  const problems = [];
  const leaves = row => [...row.querySelectorAll('.orbit-notify-time, .orbit-notify-summary, .orbit-notify-phrase, .orbit-ui-chip-label, .orbit-notify-card-title, .orbit-ui-recipients-arrow, .orbit-ui-recipients-more, .orbit-notify-actor')]
    .filter(element => element.getClientRects().length && element.textContent.trim());
  for (const row of cards) {
    const box = row.querySelector('.orbit-notify-main').getBoundingClientRect(), items = leaves(row).map(element => ({ element, rect: element.getBoundingClientRect() }));
    for (const { element, rect } of items) if (rect.right > box.right + 1.5 || rect.left < box.left - 1.5) problems.push(`overflow ${element.className} ${Math.round(rect.right - box.right)}px in ${row.dataset.kind}`);
    for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) {
      const one = items[a], two = items[b];
      if (one.element.contains(two.element) || two.element.contains(one.element)) continue;
      const width = Math.min(one.rect.right, two.rect.right) - Math.max(one.rect.left, two.rect.left), height = Math.min(one.rect.bottom, two.rect.bottom) - Math.max(one.rect.top, two.rect.top);
      if (width > 1 && height > 1) problems.push(`overlap ${one.element.className} × ${two.element.className} in ${row.dataset.kind}`);
    }
  }
  const titled = cards.flatMap(row => [...row.querySelectorAll('.orbit-ui-agent-tags [title], .orbit-ui-recipients [title], .orbit-ui-agent-tags[title], .orbit-ui-recipients[title]')]).length;
  const labelled = cards.every(row => [...row.querySelectorAll('.orbit-ui-agent-tags, .orbit-ui-recipients')].every(group => group.getAttribute('aria-label')));
  const width = document.querySelector('.orbit-notify-inbox')?.getBoundingClientRect().width || 0;
  return { cards: cards.length, kinds: [...new Set(cards.map(row => row.dataset.kind))], problems: [...new Set(problems)], titled, labelled, width: Math.round(width) };
});

const setWidth = (host, width) => host.eval(async width => {
  const split = window.app.workspace.rightSplit, measure = () => Math.round(document.querySelector('.orbit-notify-inbox')?.getBoundingClientRect().width || 0);
  if (split.collapsed) split.expand();
  for (let attempt = 0; attempt < 20 && Math.abs(measure() - width) > 2; attempt++) {
    if (typeof split.setSize === 'function') split.setSize(width); else split.containerEl.style.width = `${width}px`;
    window.app.workspace.onLayoutChange?.();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }
  return measure();
}, width);

const board = (host, body) => pluginRequest(host, 'orbit-notify', { operation: 'notify.board', ...body });

export default {
  name: 'notify-identities', title: 'Notify: cards draw sender and recipients without overlap at sidebar widths 240-420 px with one tooltip; a notice to several identities is read by each for itself; the board lists, reads and opens a comment thread',
  devices: ['maint', 'bob1'], fixture: 'teamhub', timeout: 900000,
  async run(ctx) {
    const { maint, bob1: bob } = ctx.hosts;
    for (const host of [maint, bob]) await waitSynced(host);
    const sidebar = await maint.eval(() => ({ collapsed: window.app.workspace.rightSplit.collapsed, width: window.app.workspace.rightSplit.containerEl.getBoundingClientRect().width }));
    ctx.defer(() => maint.eval(state => { const split = window.app.workspace.rightSplit; if (typeof split.setSize === 'function') split.setSize(state.width); else split.containerEl.style.width = `${state.width}px`; if (state.collapsed) split.collapse(); return true; }, sidebar));

    const report = await pluginRequest(maint, 'orbit-notify', { operation: 'notify.review', agent: LONG_AGENT, summary: '你的 Agent 已完成任务：整理了 4 条审阅意见、更新了发布清单，并把需要你确认的两处数字标了出来', key: 'e2e-identities-zh' });
    const english = await pluginRequest(maint, 'orbit-notify', { operation: 'notify.notice', agent: LONG_AGENT, title: 'Finished the release checklist and the migration notes for every plugin of the suite', body: 'All checks are listed in the page; two numbers need your confirmation before Friday.', key: 'e2e-identities-en' });
    ctx.check('an agent of maint with a long harness and model reports to maint in Chinese and in English', report.ok && english.ok, JSON.stringify([report, english]).slice(0, 300));
    const multi = await pluginRequest(bob, 'orbit-notify', { operation: 'notify.notice', agent: CODEX, title: '请复核迁移说明', body: '三个身份各自确认：maint 本人、maint 的 Claude Code/Opus 5.5、maint 的 Codex/GPT-6，以及 bob 的所有智能体。',
      to: ['maint', 'maint@Claude Code@Opus 5.5', { login: 'maint', harness: 'Codex', model: 'GPT-6' }, 'bob@*'], key: 'e2e-identities-multi' });
    ctx.check('bob\'s agent posts one notice to four identities: a member, two agents of that member and every agent of bob', multi.ok && multi.value?.recipients?.length === 4, JSON.stringify(multi).slice(0, 400));
    const noticeId = multi.value?.notice || '';
    const files = await bob.eval(async id => {
      const adapter = window.app.vault.adapter, find = async root => { const out = []; const walk = async dir => { if (!await adapter.exists(dir)) return; const list = await adapter.list(dir); out.push(...list.files.filter(file => file.endsWith(`${id}.json`))); for (const sub of list.folders) await walk(sub); }; await walk(root); return out; };
      const [notice] = await find('Collaboration/records/notices'), [addresses] = await find('Collaboration/records/notice-addresses');
      return { notice: notice ? JSON.parse(await adapter.read(notice)) : null, addresses: addresses ? JSON.parse(await adapter.read(addresses)) : null };
    }, noticeId);
    const keys = Object.keys(files.notice || {}).sort().join(',');
    ctx.check('the notice keeps the 0.1.0-dev.18 shape (only its known fields, to = member logins) and a separate record names the four identities',
      keys === 'agent,at,authors,body,by,expires,id,key,schema,title,to' && JSON.stringify(files.notice?.to) === JSON.stringify(['maint', 'bob']) && files.addresses?.to?.length === 4, JSON.stringify(files).slice(0, 600));
    await syncNow(bob); await syncNow(maint);

    await maint.eval(async () => { const plugin = window.app.plugins.plugins['orbit-notify']; plugin.setTab('activity'); await plugin.api.open(); return true; });
    const drawn = await pollUntil(async () => {
      await syncNow(maint);
      await maint.eval(async () => { await window.app.plugins.plugins['orbit-notify'].api.refresh(); return true; });
      return maint.eval((noticeId, reportIds) => {
        const plugin = window.app.plugins.plugins['orbit-notify'], rowOf = id => document.querySelector(`.orbit-notify-row.is-card[data-id="${id}"]:not(.is-snapshot)`);
        const ownRow = plugin.noticeBoard('maint')?.items.find(item => item.id === noticeId)?.row || '';
        const message = ownRow ? rowOf(ownRow) : null, reports = reportIds.map(rowOf).filter(row => row?.dataset.kind === 'agent' && row.querySelector('.orbit-ui-agent-tags'));
        return message?.querySelector('.orbit-ui-recipients') && reports.length === reportIds.length ? { message: [...message.querySelectorAll('.orbit-ui-recipients .orbit-ui-chip')].map(chip => chip.textContent), label: message.querySelector('.orbit-ui-recipients').getAttribute('aria-label'), reports: reports.length } : null;
      }, noticeId, [report.value?.id, english.value?.id].filter(Boolean));
    }, { tries: 40, waitMs: 1500 });
    ctx.check('maint\'s inbox draws the message with its recipients as chips and a spoken list, and both agent reports', Boolean(drawn) && drawn.message.length === 3 && /发给|To /.test(drawn.label || ''), drawn);

    for (const width of WIDTHS) {
      const actual = await setWidth(maint, width);
      await afterFrames(maint, 3);
      const measured = await layout(maint);
      ctx.check(`at a sidebar of ${width} px (inbox ${actual} px) no text of a card overlaps another and nothing leaves the card; chips carry no native tooltip`,
        Math.abs(actual - width) <= 2 && measured.cards >= 3 && !measured.problems.length && measured.titled === 0 && measured.labelled, measured);
      await ctx.shot(maint, `cards-${width}`);
    }

    const asOpus = await board(maint, { agent: OPUS, scope: 'mine' });
    const asCodex = await board(maint, { agent: CODEX, scope: 'mine' });
    const asMember = await board(maint, { scope: 'mine' });
    const find = (answer) => answer.value?.items?.find(item => item.id === noticeId);
    ctx.check('the notice is on the board of maint, of maint\'s Claude Code/Opus 5.5 and of maint\'s Codex/GPT-6, unread for each, with its sender and its four recipients',
      find(asOpus)?.read === false && find(asCodex)?.read === false && find(asMember)?.read === false && find(asOpus)?.from?.key === 'bob@Codex@GPT-6' && find(asOpus)?.to?.length === 4, JSON.stringify([find(asOpus), asCodex.value?.total, asMember.value?.total]).slice(0, 500));
    const ackOpus = await pluginRequest(maint, 'orbit-notify', { operation: 'notify.ack', agent: OPUS, ids: [noticeId] });
    const ackMember = await pluginRequest(maint, 'orbit-notify', { operation: 'notify.ack', ids: [noticeId] });
    const after = await Promise.all([board(maint, { agent: OPUS, scope: 'mine' }), board(maint, { agent: CODEX, scope: 'mine' }), board(maint, { scope: 'mine' })]);
    ctx.check('two identities read it, each for itself: Claude Code/Opus 5.5 and maint are read, Codex/GPT-6 still unread',
      ackOpus.value?.updated === 1 && ackMember.ok && find(after[0])?.read === true && find(after[1])?.read === false && find(after[2])?.read === true, JSON.stringify([ackOpus, ackMember, after.map(find).map(item => item?.read)]).slice(0, 400));
    await syncNow(bob);
    const bobAgent = await pollUntil(async () => { await syncNow(bob); const answer = await board(bob, { agent: { harness: 'Pi', model: 'Opus 5.5' }, scope: 'mine' }); return find(answer) ? answer : null; }, { tries: 10, waitMs: 1000 });
    const bobMember = await board(bob, { scope: 'mine' });
    ctx.check('every agent of bob sees it as addressed to itself, and bob the member does not', Boolean(find(bobAgent || {})) && !find(bobMember), JSON.stringify([find(bobAgent || {}), bobMember.value?.total]).slice(0, 300));
    const paged = await board(maint, { scope: 'all', limit: 1 });
    const second = paged.value?.next ? await board(maint, { scope: 'all', limit: 1, cursor: paged.value.next }) : null;
    ctx.check('the board is read in pages with a cursor', paged.ok && paged.value.items.length === 1 && Boolean(second?.value?.items?.length) && second.value.items[0].id !== paged.value.items[0].id, JSON.stringify([paged.value?.next, second?.value?.items?.[0]?.id]));
    const known = await pluginRequest(maint, 'orbit-notify', { operation: 'notify.identities', agent: OPUS });
    ctx.check('notify.identities lists the members and the agent identities seen on the board', known.ok && known.value.members.length >= 2 && ['bob@Codex@GPT-6', 'maint@Claude Code@Opus 5.5'].every(key => known.value.agents.some(item => item.key === key)), JSON.stringify(known.value?.agents?.map(item => item.key)));

    await writeNote(maint, NOTE, `---\nAuthor:\n  - maint\n---\n\n## 复核\n\n${QUOTE}\n`);
    await syncNow(maint); await syncNow(bob);
    await pollUntil(() => bob.eval(path => Boolean(window.app.vault.getAbstractFileByPath(path)), NOTE), { tries: 20, waitMs: 500 });
    const root = await pluginRequest(maint, 'orbit-identity', { operation: 'comment.post', path: NOTE, selector: { quote: QUOTE }, text: '@bob 请复核这一段。', agent: OPUS });
    ctx.check('an agent of maint opens a thread on maint\'s note and names bob', root.ok, JSON.stringify(root).slice(0, 200));
    await syncNow(maint); await syncNow(bob);
    const reply = async () => {
      await syncNow(bob);
      const thread = await bob.eval(async path => {
        if (!window.app.vault.getAbstractFileByPath(path)) return null;
        const { threads } = await window.app.plugins.plugins['orbit-comments'].api.threads({ path });
        return threads[0] ? { id: threads[0].id, heads: threads[0].heads } : null;
      }, NOTE);
      if (!thread) return null;
      const answer = await pluginRequest(bob, 'orbit-identity', { operation: 'comment.reply', threadId: thread.id, text: '@maint 已复核，请确认这一段。', agent: CODEX, expectedHeads: thread.heads });
      return answer.ok ? answer : null;
    };
    const comment = (await pollUntil(reply, { tries: 30, waitMs: 1500 })) || { ok: false, error: 'the thread never became writable on bob1' };
    ctx.check('an agent of bob replies in maint\'s thread and names maint', comment.ok, JSON.stringify(comment).slice(0, 200));
    await syncNow(bob); await syncNow(maint);
    const threadItem = await pollUntil(async () => {
      await syncNow(maint);
      const answer = await board(maint, { scope: 'member', kind: ['comment', 'mention'] });
      return answer.value?.items?.find(item => item.thread && item.path === NOTE) || null;
    }, { tries: 30, waitMs: 1500 });
    ctx.check('the reply is on maint\'s board with its thread and its sender identity', Boolean(threadItem?.thread) && threadItem.from?.key === 'bob@Codex@GPT-6', threadItem);
    const full = threadItem ? await pluginRequest(maint, 'orbit-notify', { operation: 'notify.get', agent: OPUS, id: threadItem.id }) : null;
    ctx.check('notify.get returns the thread with its passage and comments', Boolean(full?.value?.thread?.available) && full.value.thread.comments.some(item => item.body.includes('已复核')) && full.value.thread.comments.length === 2 && full.value.thread.quote.includes('智能体复核'), JSON.stringify(full).slice(0, 500));
    const cardId = await pollUntil(() => maint.eval(() => [...document.querySelectorAll('.orbit-notify-row.is-comment:not(.is-leaving):not(.is-snapshot)')].find(row => row.querySelector('.orbit-notify-comment-text')?.textContent.includes('已复核'))?.dataset.id || null), { tries: 20, waitMs: 1000 });
    await ctx.shot(maint, 'comment-card');
    const actions = cardId ? await maint.eval(id => window.app.plugins.plugins['orbit-notify'].api.actions(id).map(item => item.action), cardId) : [];
    ctx.check('the card of a reply in maint\'s own thread offers Resolve to maint, who owns the thread', actions.includes('resolve'), actions);
    if (actions.includes('resolve')) await maint.eval(id => { window.app.plugins.plugins['orbit-notify'].api.runAction(id, 'resolve'); return true; }, cardId);
    const resolved = await pollUntil(async () => {
      await syncNow(maint); await syncNow(bob);
      return bob.eval(async path => { const { threads } = await window.app.plugins.plugins['orbit-comments'].api.threads({ path, state: 'all' }); return threads.find(thread => thread.state === 'resolved') ? true : null; }, NOTE);
    }, { tries: 20, waitMs: 1500 });
    if (!resolved) ctx.note('resolve: ' + await maint.eval(id => document.querySelector('.orbit-notify-row[data-id="' + id + '"] .orbit-notify-row-error')?.textContent || '', cardId));
    ctx.check('resolving from the card reaches the thread on bob\'s device', Boolean(resolved));
    await maint.eval(() => { const plugin = window.app.plugins.plugins['orbit-notify']; plugin.setPaneOpen('activity', 'read', true); plugin.changed(); return true; });
    ctx.defer(() => maint.eval(() => { const plugin = window.app.plugins.plugins['orbit-notify']; plugin.setPaneOpen('activity', 'read', false); plugin.changed(); return true; }));
    const readCard = await pollUntil(() => maint.eval(() => [...document.querySelectorAll('.orbit-notify-row.is-comment:not(.is-leaving):not(.is-snapshot)')].find(row => row.getClientRects().length && row.querySelector('.orbit-notify-comment-text')?.textContent.includes('已复核'))?.dataset.id || null), { tries: 20, waitMs: 500 });
    await ctx.shot(maint, 'comment-resolved');
    if (readCard) await maint.eval(id => { document.querySelector(`.orbit-notify-row[data-id="${id}"]:not(.is-leaving):not(.is-snapshot)`)?.click(); return true; }, readCard);
    const opened = await pollUntil(() => maint.eval(path => (window.app.workspace.getActiveFile?.()?.path === path ? window.app.workspace.getLeavesOfType('orbit-comments-sidebar').length : null), NOTE), { tries: 20, waitMs: 500 });
    ctx.check('a click on the card opens the note at the thread with the comments sidebar', Number(opened) >= 1, opened);
  },
};
