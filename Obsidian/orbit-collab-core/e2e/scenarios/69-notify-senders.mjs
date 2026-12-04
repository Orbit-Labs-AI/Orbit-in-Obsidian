import { syncNow, waitSynced, pollUntil, pluginRequest, writeNote, afterFrames } from '../lib.mjs';

const OPUS = { harness: 'Claude Code', model: 'Opus 5.5' };
const CODEX = { harness: 'Codex', model: 'GPT-6' };
const PI = { harness: 'Pi', model: 'Opus 5.5' };
const NOTE = '产品与研发/通知测试/多人讨论串.md';
const QUOTE = '这一段由多位参与者讨论。';
const board = (host, body) => pluginRequest(host, 'orbit-notify', { operation: 'notify.board', ...body });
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
const cardBoxes = host => host.eval(() => {
  const problems = [], inbox = document.querySelector('.orbit-notify-inbox');
  for (const body of inbox.querySelectorAll('.orbit-notify-pane:not(.is-folded) > .orbit-notify-pane-body')) body.scrollTop = 0;
  const cards = [...inbox.querySelectorAll('.orbit-notify-row.is-card:not(.is-leaving):not(.is-snapshot)')].filter(row => row.getClientRects().length);
  for (const row of cards) {
    const box = row.getBoundingClientRect(), name = row.querySelector('.orbit-notify-card-title')?.textContent || row.dataset.kind;
    if (row.scrollHeight > row.clientHeight + 1) problems.push(`content overflows ${name}`);
    const parts = [...row.querySelectorAll('.orbit-notify-main > *')].filter(node => node.getClientRects().length && !node.classList.contains('orbit-notify-overflow'));
    const last = parts.at(-1);
    if (last && last.getBoundingClientRect().bottom > box.bottom + 1) problems.push(`last element outside ${name}`);
    for (const group of row.querySelectorAll('.orbit-notify-meta > :is(.orbit-ui-agent-tags, .orbit-ui-recipients, .orbit-ui-senders, .orbit-ui-participants)')) {
      const after = getComputedStyle(group, '::after').content;
      if (after && after !== 'none' && after !== 'normal') problems.push(`separator after a group in ${name}`);
    }
  }
  for (const pane of inbox.querySelectorAll('.orbit-notify-pane:not(.is-folded)')) {
    const body = pane.querySelector('.orbit-notify-pane-body'), first = [...pane.querySelectorAll('.orbit-notify-row:not(.is-leaving)')].find(row => row.getClientRects().length);
    if (first && first.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom + 1) problems.push(`first card cut in section ${pane.dataset.pane}`);
  }
  return { cards: cards.length, problems };
});
const overlaps = host => host.eval(() => {
  const problems = [];
  const cards = [...document.querySelectorAll('.orbit-notify-row.is-card:not(.is-leaving):not(.is-snapshot)')].filter(row => row.querySelector('.orbit-ui-senders, .orbit-ui-participants') && row.getClientRects().length);
  for (const row of cards) {
    const box = row.querySelector('.orbit-notify-main').getBoundingClientRect();
    const items = [...row.querySelectorAll('.orbit-notify-time, .orbit-ui-chip-label, .orbit-notify-card-title, .orbit-ui-recipients-arrow, .orbit-ui-recipients-more, .orbit-notify-more, .orbit-notify-comment-text')].filter(node => node.getClientRects().length && node.textContent.trim()).map(element => ({ element, rect: element.getBoundingClientRect() }));
    for (const { element, rect } of items) if (rect.right > box.right + 1.5) problems.push(`overflow ${element.className}`);
    for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) {
      const one = items[a], two = items[b];
      if (one.element.contains(two.element) || two.element.contains(one.element)) continue;
      const w = Math.min(one.rect.right, two.rect.right) - Math.max(one.rect.left, two.rect.left), h = Math.min(one.rect.bottom, two.rect.bottom) - Math.max(one.rect.top, two.rect.top);
      if (w > 1 && h > 1) problems.push(`overlap ${one.element.className} × ${two.element.className}`);
    }
  }
  return { cards: cards.length, problems: [...new Set(problems)] };
});
const addressesOf = (host, id) => host.eval(async id => {
  const adapter = window.app.vault.adapter, found = [];
  const walk = async dir => { if (!await adapter.exists(dir)) return; const list = await adapter.list(dir); found.push(...list.files.filter(file => file.endsWith(`${id}.json`))); for (const sub of list.folders) await walk(sub); };
  await walk('Collaboration/records/notice-addresses');
  return found[0] ? JSON.parse(await adapter.read(found[0])) : null;
}, id);

export default {
  name: 'notify-senders', title: 'Notify: a notice from several senders reads "A, B → X, Y"; Board\'s New notice addresses agents and names co-senders; a comment thread is one card with its participants',
  devices: ['maint', 'bob1'], fixture: 'teamhub', timeout: 900000,
  async run(ctx) {
    const { maint, bob1: bob } = ctx.hosts;
    for (const host of [maint, bob]) await waitSynced(host);

    const posted = await pluginRequest(bob, 'orbit-notify', { operation: 'notify.notice', agent: CODEX, with: ['bob'], title: '一起发出的通知', body: '由 bob 的 Codex/GPT-6 与 bob 本人共同发出。', to: ['maint', 'maint@Claude Code@Opus 5.5'], key: 'e2e-senders' });
    ctx.check('bob\'s agent posts a notice together with bob, the poster first', posted.ok && JSON.stringify(posted.value?.senders) === JSON.stringify(['bob@Codex@GPT-6', 'bob']), JSON.stringify(posted).slice(0, 300));
    const stored = await addressesOf(bob, posted.value?.notice || '');
    ctx.check('the address record names both senders in order, and the notice itself only its poster', JSON.stringify(stored?.from) === JSON.stringify([{ login: 'bob', agent: CODEX }, { login: 'bob' }]), JSON.stringify(stored));
    await syncNow(bob); await syncNow(maint);
    await maint.eval(async () => { const plugin = window.app.plugins.plugins['orbit-notify']; plugin.setTab('activity'); await plugin.api.open(); return true; });
    const card = await pollUntil(async () => {
      await syncNow(maint);
      await maint.eval(async () => { await window.app.plugins.plugins['orbit-notify'].api.refresh(); return true; });
      return maint.eval(noticeId => {
        const own = window.app.plugins.plugins['orbit-notify'].noticeBoard('maint')?.items.find(item => item.id === noticeId)?.row || '';
        const row = own ? document.querySelector(`.orbit-notify-row[data-kind="message"][data-id="${own}"]:not(.is-snapshot)`) : null;
        if (!row?.querySelector('.orbit-ui-senders')) return null;
        const senders = row.querySelector('.orbit-ui-senders'), recipients = row.querySelector('.orbit-ui-recipients');
        return { senders: [...senders.querySelectorAll('[data-sender]')].map(chip => chip.dataset.sender), recipients: [...recipients.querySelectorAll('[data-recipient]')].map(chip => chip.dataset.recipient),
          label: senders.getAttribute('aria-label'), order: senders.compareDocumentPosition(recipients) === 4 };
      }, posted.value?.notice || '');
    }, { tries: 40, waitMs: 1500 });
    ctx.check('maint\'s card reads "A, B → X, Y": both senders, poster first, then the recipients, each group spoken', Boolean(card) && JSON.stringify(card.senders) === JSON.stringify(['bob@Codex@GPT-6', 'bob']) && card.recipients.length === 2 && card.order && /来自|From/.test(card.label || ''), card);
    await ctx.shot(maint, 'senders-card');
    const sentBob = await board(bob, { scope: 'sent' }), sentCodex = await board(bob, { agent: CODEX, scope: 'sent' }), sentPi = await board(bob, { agent: PI, scope: 'sent' });
    const has = (answer) => Boolean(answer.value?.items?.some(item => item.id === posted.value?.notice));
    ctx.check('scope sent counts the notice for each sender: bob and his Codex/GPT-6, not his Pi agent', has(sentBob) && has(sentCodex) && !has(sentPi), JSON.stringify([sentBob.value?.total, sentCodex.value?.total, sentPi.value?.total]));

    const system = await maint.eval(async () => {
      const api = window.app.plugins.plugins['orbit-notify'].api, input = { to: ['maint'], title: 'Lifecycle: 1 item(s) need a person', body: '1 × leak', key: 'lifecycle-digest-2026-12-04-e2e00001', days: 7 };
      const first = await api.postSystemNotice(input), second = await api.postSystemNotice(input);
      await api.refresh();
      const items = (api.notices()?.items || []).filter(item => item.record?.key === 'orbit:' + input.key);
      return { first: first.notice.id, duplicate: second.duplicate === true && second.notice.id === first.notice.id, items: items.length, system: items[0]?.system === true, mine: items[0]?.mine, row: Boolean(items[0]?.row) };
    });
    const digestRow = await pollUntil(() => maint.eval(id => window.app.plugins.plugins['orbit-notify'].activity('maint').some(row => row.kind === 'message' && row.group === 'message:' + id), system.first), { tries: 20, waitMs: 500 });
    ctx.check('a notice from Orbit to the only maintainer reaches that maintainer, whose device posted it, as one inbox row, and a second post of its key is a no-op', system.duplicate && system.items === 1 && system.system && system.mine === false && system.row && Boolean(digestRow), { ...system, digestRow });
    const opened = await maint.eval(async () => {
      await window.app.plugins.plugins['orbit-board'].openBoard();
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view;
      if (!view) return false;
      view.selectTab('notices', '@me');
      return true;
    });
    await afterFrames(maint, 4);
    const button = await pollUntil(() => maint.eval(() => { const node = document.querySelector('[data-action="new-notice"]'); if (!node) return null; node.click(); return true; }), { tries: 20, waitMs: 500 });
    const dialog = await pollUntil(() => maint.eval(() => {
      const modal = [...document.querySelectorAll('.modal')].find(node => node.querySelector('[data-field="to"] input[data-identity]'));
      if (!modal) return null;
      return { to: [...modal.querySelectorAll('[data-field="to"] input[data-identity]')].map(box => box.dataset.identity), with: [...modal.querySelectorAll('[data-field="with"] input[data-identity]')].map(box => box.dataset.identity) };
    }), { tries: 20, waitMs: 500 });
    ctx.check('Board\'s New notice offers everyone, members, the known agents and every agent of each member as recipients, and members and agents as co-senders',
      opened && Boolean(button) && Boolean(dialog) && ['*', 'bob', 'bob@Codex@GPT-6', 'bob@*', 'maint@*', 'maint@Claude Code@Opus 5.5'].every(key => dialog.to.includes(key)) && dialog.with.includes('maint@Claude Code@Opus 5.5') && dialog.with.includes('bob') && !dialog.with.includes('maint'), dialog);
    await maint.eval(() => {
      const modal = [...document.querySelectorAll('.modal')].find(node => node.querySelector('[data-field="to"] input[data-identity]'));
      const pick = (field, key) => modal.querySelector(`[data-field="${field}"] input[data-identity="${key}"]`)?.click();
      pick('to', '*'); pick('to', 'bob@Codex@GPT-6'); pick('to', 'bob');
      const more = modal.querySelector('[data-field="with"]'); if (more) more.open = true;
      pick('with', 'maint@Claude Code@Opus 5.5');
      const body = modal.querySelector('textarea'); body.value = '请 bob 和他的 Codex 复核发布清单。'; body.dispatchEvent(new Event('input'));
      return true;
    });
    await afterFrames(maint, 2);
    await ctx.shot(maint, 'new-notice-dialog');
    await maint.eval(() => { const modal = [...document.querySelectorAll('.modal')].find(node => node.querySelector('[data-field="to"] input[data-identity]')); modal?.querySelector('[data-action="send"]')?.click(); return true; });
    const sent = await pollUntil(() => maint.eval(() => {
      const item = (window.app.plugins.plugins['orbit-notify'].api.notices()?.items || []).find(entry => entry.record?.body?.includes('复核发布清单'));
      return item ? { senders: item.senders.map(identity => identity.agent ? `${identity.login}@${identity.agent.harness}@${identity.agent.model}` : identity.login), recipients: item.recipients.map(identity => identity.agent ? `${identity.login}@${identity.agent === '*' ? '*' : identity.agent.harness + '@' + identity.agent.model}` : identity.login), to: item.record.to, id: item.id } : null;
    }), { tries: 20, waitMs: 750 });
    ctx.check('the dialog posts to bob and to bob\'s Codex/GPT-6, from maint with maint\'s Claude Code/Opus 5.5', Boolean(sent) && JSON.stringify(sent.senders) === JSON.stringify(['maint', 'maint@Claude Code@Opus 5.5'])
      && sent.recipients.includes('bob@Codex@GPT-6') && sent.recipients.includes('bob') && !sent.recipients.includes('*') && JSON.stringify(sent.to) === JSON.stringify(['bob']), sent);

    await writeNote(maint, NOTE, `---\nAuthor:\n  - maint\n---\n\n## 讨论\n\n${QUOTE}\n`);
    await syncNow(maint);
    const root = await pluginRequest(maint, 'orbit-identity', { operation: 'comment.post', path: NOTE, selector: { quote: QUOTE }, text: '@bob 请两个智能体分别看看。', agent: OPUS });
    ctx.check('an agent of maint opens the thread', root.ok, JSON.stringify(root).slice(0, 160));
    const reply = async (agent, text) => pollUntil(async () => {
      await syncNow(bob);
      const thread = await bob.eval(async path => { if (!window.app.vault.getAbstractFileByPath(path)) return null; const { threads } = await window.app.plugins.plugins['orbit-comments'].api.threads({ path }); return threads[0] ? { id: threads[0].id, heads: threads[0].heads } : null; }, NOTE);
      if (!thread) return null;
      const answer = await pluginRequest(bob, 'orbit-identity', { operation: 'comment.reply', threadId: thread.id, text, agent, expectedHeads: thread.heads });
      return answer.ok ? answer : null;
    }, { tries: 30, waitMs: 1500 });
    const first = await reply(CODEX, '@maint Codex 已看过。'), second = await reply(PI, '@maint Pi 也看过了。');
    ctx.check('two agents of bob reply in maint\'s thread', Boolean(first) && Boolean(second));
    await syncNow(bob); await syncNow(maint);
    const threadCard = await pollUntil(async () => {
      await syncNow(maint);
      await maint.eval(async () => { await window.app.plugins.plugins['orbit-notify'].api.refresh(); return true; });
      return maint.eval(() => {
        const cards = [...document.querySelectorAll('.orbit-notify-row.is-comment:not(.is-leaving):not(.is-snapshot)')].filter(row => row.querySelector('.orbit-notify-comment-text')?.textContent.match(/Codex 已看过|Pi 也看过/));
        if (!cards.length || !cards.some(row => row.querySelector('.orbit-notify-comment-text').textContent.includes('Pi 也看过'))) return null;
        return { cards: cards.length, text: cards[0].querySelector('.orbit-notify-comment-text').textContent, participants: [...cards[0].querySelectorAll('.orbit-ui-participants [data-participant]')].map(chip => chip.dataset.participant),
          more: cards[0].querySelector('.orbit-notify-more')?.textContent || '' };
      });
    }, { tries: 40, waitMs: 1500 });
    ctx.check('the thread is one card, led by its newest reply, with its participants and the count of the others', Boolean(threadCard) && threadCard.cards === 1 && threadCard.text.includes('Pi 也看过')
      && ['maint@Claude Code@Opus 5.5', 'bob@Codex@GPT-6', 'bob@Pi@Opus 5.5'].every(key => threadCard.participants.includes(key)) && Boolean(threadCard.more), threadCard);
    await ctx.shot(maint, 'thread-card');
    const sidebar = await maint.eval(() => ({ collapsed: window.app.workspace.rightSplit.collapsed, width: window.app.workspace.rightSplit.containerEl.getBoundingClientRect().width }));
    ctx.defer(() => maint.eval(state => { const split = window.app.workspace.rightSplit; if (typeof split.setSize === 'function') split.setSize(state.width); else split.containerEl.style.width = `${state.width}px`; if (state.collapsed) split.collapse(); return true; }, sidebar));
    await maint.eval(() => { const leaf = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0]; if (leaf) window.app.workspace.revealLeaf(leaf); return true; });
    const order = await maint.eval(() => {
      const card = [...document.querySelectorAll('.orbit-notify-row.is-comment:not(.is-leaving):not(.is-snapshot)')].find(row => row.querySelector('.orbit-notify-comment-text')?.textContent.includes('Pi 也看过'));
      const text = card?.querySelector('.orbit-notify-comment-text'), line = card?.querySelector('.orbit-notify-thread-line'), group = line?.querySelector('.orbit-ui-participants');
      return { textFirst: Boolean(text && line && (text.compareDocumentPosition(line) & 4)), count: line?.querySelector('.orbit-notify-more')?.textContent || '', label: group?.getAttribute('aria-label') || '' };
    });
    ctx.check('the thread card shows the comment and its quote first, then one line with the count of the others and the participants, whose group names them all', order.textFirst && Boolean(order.count) && order.label.split('、').length >= 3, order);
    for (const width of [240, 285, 320]) {
      const actual = await setWidth(maint, width);
      await afterFrames(maint, 4);
      const measured = await overlaps(maint), boxes = await cardBoxes(maint);
      const row = await maint.eval(() => { const own = [...document.querySelectorAll('.orbit-notify-row.is-comment:not(.is-leaving):not(.is-snapshot)')].find(card => card.querySelector('.orbit-notify-comment-text')?.textContent.includes('Pi 也看过')), group = own?.querySelector('.orbit-notify-thread-line .orbit-ui-participants'); const tops = [...(group?.querySelectorAll('[data-participant]:not([hidden])') || [])].map(chip => Math.round(chip.getBoundingClientRect().top)); return { shown: tops.length, rows: new Set(tops).size, more: group?.querySelector('.orbit-notify-fit-more:not([hidden])')?.textContent || '' }; });
      ctx.check(`at a sidebar of ${width} px no card's content overflows its box or its section, the participants keep one row and no separator stands alone (inbox ${actual} px)`,
        Math.abs(actual - width) <= 2 && measured.cards >= 2 && !measured.problems.length && boxes.cards >= 2 && !boxes.problems.length && row.shown >= 1 && row.rows === 1, { measured, boxes, row });
      await ctx.shot(maint, `groups-${width}`);
    }
    const listed = await pluginRequest(maint, 'orbit-notify', { operation: 'notify.list' });
    const rows = (listed.value?.activity || []).filter(row => row.kind === 'comment' && row.path === NOTE);
    ctx.check('each reply keeps its own row and read mark under the one card', rows.length >= 2 && rows.every(row => row.read === false), JSON.stringify(rows.map(row => ({ id: row.id.slice(0, 8), read: row.read }))));
  },
};
