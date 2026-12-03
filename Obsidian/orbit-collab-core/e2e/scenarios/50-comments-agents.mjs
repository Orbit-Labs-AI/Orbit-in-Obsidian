import { waitSynced, writeNote, readDisk, pluginRequest, syncNow, sleep, pollUntil } from '../lib.mjs';

export const NOTE = '产品与研发/评论测试/智能体评论.md';
export const AGENT = Object.freeze({ harness: 'E2E Harness', model: 'Model X' });
const CODE = ['```sh', 'npm install', 'npm test', '```'];
const NEW_CODE = ['```sh', 'pnpm install --frozen-lockfile', 'pnpm vitest run', 'pnpm lint', '```'];
export const RICH = ['---', 'added: 2026-12-01', 'updated: 2026-12-01', 'Author:', '  - maint', 'Owner: maint', 'Agent: []', 'Reviewer:', '  - maint', 'Types: []', '---', '',
  '# 发布计划', '本次发布在周五完成。', '', '## 步骤', '- 安装依赖', '  - 检查锁文件', '- 运行测试', '', ...CODE, '', '![[架构图.png]]', '', '$$', 'E = mc^2', '$$', '',
  '| 步骤 | 负责人 |', '| --- | --- |', '| 构建 | maint |', '| 测试 | bob |', '', '## 备注', '重复的句子。', '重复的句子。', '重复的句子。', '重复的句子。', '重复的句子。', ''].join('\n');
const request = (host, body) => pluginRequest(host, 'orbit-identity', body);
const lineOf = (text, needle, nth = 1) => { let seen = 0; const lines = text.split('\n'); for (let index = 0; index < lines.length; index++) if (lines[index].includes(needle) && ++seen === nth) return index + 1; return 0; };

function marginTags(path) {
  const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path);
  const root = leaf?.view?.containerEl;
  const groups = root ? [...root.querySelectorAll('.orbit-comments-margin .orbit-ui-agent-tags')] : [];
  return groups.map(group => ({ label: group.getAttribute('aria-label'), chips: [...group.querySelectorAll('.orbit-ui-chip')].map(chip => ({ text: chip.textContent.trim(), tag: chip.dataset.agentTag, tone: chip.dataset.tone })) }));
}

async function openNote(host, path, mode = 'source') {
  const present = await pollUntil(() => host.eval(path => Boolean(window.app.vault.getAbstractFileByPath(path)), path), { tries: 20, waitMs: 500 });
  if (!present) return false;
  return host.eval(async (path, mode) => {
    const leaf = window.app.workspace.getLeaf('tab');
    await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { active: true, state: { mode } });
    window.app.workspace.setActiveLeaf(leaf, { focus: true });
    return true;
  }, path, mode);
}

export default {
  name: 'comments-agents', fixture: 'teamhub', devices: ['maint', 'bob1'], timeout: 420000,
  title: 'Agents read and write comments through the bridge: selectors, refusals with candidates, plural authors and agent tags on another device, origins of replies written versions later, structure anchors through heavy edits, and journal events that older builds still read',
  async run(ctx) {
    const maint = ctx.hosts.maint, bob1 = ctx.hosts.bob1, started = new Date(Date.now() - 1000).toISOString();
    await waitSynced(maint);
    await writeNote(maint, NOTE, RICH);
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });

    const posted = await request(maint, { operation: 'comment.post', path: NOTE, selector: { quote: '本次发布在周五完成。' }, text: '请确认周五的日期。', agent: AGENT });
    const thread = posted.value;
    ctx.check('comment.post anchors a thread by an exact quote and returns the read model with authors ["agent", "maint"] and the agent', posted.ok && thread?.comments?.[0]?.authors?.join(',') === 'agent,maint' && thread.comments[0].agent?.model === 'Model X' && thread.anchor.startLine === lineOf(RICH, '本次发布'),
      posted.ok ? { authors: thread.comments[0].authors, agent: thread.comments[0].agent, anchor: thread.anchor } : posted);

    const ambiguous = await request(maint, { operation: 'comment.post', path: NOTE, selector: { quote: '重复的句子。' }, text: 'x', agent: AGENT });
    const listed = !ambiguous.ok && ambiguous.error.includes('Candidates: ') ? JSON.parse(ambiguous.error.slice(ambiguous.error.indexOf('Candidates: ') + 12)) : [];
    ctx.check('a quote that occurs five times is refused with its five candidates instead of a guess', !ambiguous.ok && listed.length === 5 && listed.every((item, index) => item.occurrence === index + 1), { error: ambiguous.error?.slice(0, 160), lines: listed.map(item => item.line) });
    const missing = await request(maint, { operation: 'comment.post', path: NOTE, selector: { quote: '没有这句话' }, text: 'x', agent: AGENT });
    ctx.check('a quote that matches nothing is refused', !missing.ok && /does not occur/.test(missing.error), missing);
    const noAgent = await request(maint, { operation: 'comment.post', path: NOTE, selector: { quote: '运行测试' }, text: 'x' });
    ctx.check('agent writes without {harness, model} are refused', !noAgent.ok && /harness, model/.test(noAgent.error), noAgent);
    const fourth = await request(maint, { operation: 'comment.post', path: NOTE, selector: { quote: '重复的句子。', occurrence: 4 }, text: '第四句', agent: AGENT });
    ctx.check('occurrence picks the fourth of the five', fourth.ok && fourth.value.anchor.startLine === lineOf(RICH, '重复的句子。', 4), fourth.ok ? fourth.value.anchor : fourth);

    const across = await request(maint, { operation: 'comment.post', path: NOTE, selector: { start: { quote: '## 步骤' }, end: { quote: 'E = mc^2' } }, text: '这一段跨越标题、列表、代码、图片和公式', agent: AGENT });
    ctx.check('a selection from a heading through a list, a code block, an image and a formula anchors as one range', across.ok && across.value.anchor.quote.includes('npm install') && across.value.anchor.quote.includes('![[') && across.value.anchor.status === 'attached',
      across.ok ? { startLine: across.value.anchor.startLine, endLine: across.value.anchor.endLine, length: across.value.anchor.length } : across);
    const code = await request(maint, { operation: 'comment.post', path: NOTE, selector: { block: { kind: 'code' } }, text: '固定版本号', agent: AGENT });
    ctx.check('a block selector anchors the code block as a structure', code.ok && code.value.anchor.mode === 'structure' && code.value.anchor.block === 'code', code.ok ? code.value.anchor : code);

    const edited = RICH.replace(CODE.join('\n'), NEW_CODE.join('\n')).replace('# 发布计划', '# 发布计划\n新增的第一行。');
    await writeNote(maint, NOTE, edited);
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });
    const followed = await pollUntil(async () => { const result = await request(maint, { operation: 'comment.thread', id: code.value?.id }); return result.ok && result.value.anchor.quote.includes('pnpm vitest run') ? result : null; }, { tries: 10, waitMs: 1000 });
    ctx.check('the structure anchor keeps its code block when every line of it changed', Boolean(followed) && followed.value.anchor.status !== 'detached', followed ? followed.value.anchor : 'not followed');

    let raw = edited;
    for (const [from, to] of [['本次发布在周五完成。', '本次发布在周一完成。'], ['- 运行测试', '- 运行全部测试'], ['## 备注', '## 备注与风险']]) {
      raw = raw.replace(from, to); await writeNote(maint, NOTE, raw);
      await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });
    }
    const fresh = await request(maint, { operation: 'comment.thread', id: thread?.id });
    const replied = fresh.ok ? await request(maint, { operation: 'comment.reply', threadId: thread.id, text: '已改到周一。', agent: AGENT, expectedHeads: fresh.value.heads }) : fresh;
    const reply = replied.ok ? replied.value.comments.find(comment => comment.depth === 1) : null;
    ctx.check('a reply written three versions later records its own version and the passage it answered', Boolean(reply) && reply.origin.recorded && reply.origin.quote === '本次发布在周一完成。' && reply.origin.version.hash !== replied.value.comments[0].origin.version.hash,
      reply ? { root: replied.value.comments[0].origin, reply: reply.origin } : replied);
    const resolved = replied.ok ? await request(maint, { operation: 'comment.state', id: thread.id, resolved: true, agent: AGENT, expectedHeads: replied.value.heads }) : replied;
    ctx.check('the agent resolves the thread with the operator\'s rights and the change names the agent', resolved.ok && resolved.value.state === 'resolved' && resolved.value.comments[0].changes.some(change => change.to === 'resolved' && change.agent?.model === 'Model X' && change.authors.join(',') === 'agent,maint'), resolved.ok ? resolved.value.comments[0].changes : resolved);

    const disk = await maint.eval(async started => {
      const adapter = window.app.vault.adapter, root = 'Collaboration/log', files = [];
      const walk = async folder => { const listing = await adapter.list(folder); for (const file of listing.files) if (file.endsWith('.json')) files.push(file); for (const sub of listing.folders) await walk(sub); };
      if (await adapter.exists(`${root}/events`)) await walk(`${root}/events`);
      const events = [];
      for (const file of files) { try { const value = JSON.parse(await adapter.read(file)); if (value.entity === 'comment' && value.at >= started) events.push(value); } catch {} }
      return { commentEvents: events.length, withAuthors: events.filter(event => Array.isArray(event.patch?.authors) && event.patch.authors.at(-1) === 'maint').length,
        agentAuthored: events.filter(event => event.patch?.authors?.join(',') === 'agent,maint' && event.patch?.agent?.harness === 'E2E Harness').length,
        withOrigin: events.filter(event => !event.parents.length && event.patch?.origin?.version?.blob).length, provenanceFolder: await adapter.exists(`${root}/provenance`) };
    }, started);
    ctx.check('every comment event this build writes carries its authors in the record, agent content names the agent, roots carry their origin, and no provenance folder exists', disk.commentEvents > 0 && disk.withAuthors === disk.commentEvents && disk.agentAuthored >= 5 && disk.withOrigin > 0 && !disk.provenanceFolder, disk);

    await syncNow(maint); await waitSynced(maint);
    await syncNow(bob1); await waitSynced(bob1);
    const seen = await pollUntil(async () => { const result = await request(bob1, { operation: 'comment.threads', path: NOTE }); return result.ok && result.value.threads.some(item => item.comments[0].agent?.harness === 'E2E Harness') ? result : null; }, { tries: 20, waitMs: 1500 });
    ctx.check('another device reads the threads with their authors, agent and origins', Boolean(seen) && seen.value.threads.every(item => item.comments[0].authors.join(',') === 'agent,maint'), seen ? seen.value.threads.map(item => ({ authors: item.comments[0].authors, state: item.state })) : 'not seen');
    const opened = await openNote(bob1, NOTE, 'source');
    ctx.check('the note arrived on the other device and opens there', opened === true, { opened });
    await sleep(1500);
    const tags = await pollUntil(async () => { const found = await bob1.eval(marginTags, NOTE); return found.length ? found : null; }, { tries: 10, waitMs: 1000 });
    const first = tags?.[0]?.chips || [];
    ctx.check('the margin on another device shows the author line as three tags: @harness/model, @Agent and @operator', first.map(chip => chip.text).join(' ') === '@E2E Harness/Model X @Agent @maint' && first.map(chip => chip.tag).join(',') === 'model,agent,operator', tags);
    await bob1.eval(() => { const rail = [...document.querySelectorAll('.orbit-comments-margin.is-editor')].find(item => item.getClientRects().length); rail?.querySelector('.orbit-comments-margin-chip')?.click(); return true; });
    await sleep(600);
    await ctx.shot(bob1, 'comments-agents-margin-light');
    await bob1.eval(() => { document.body.classList.replace('theme-light', 'theme-dark') || document.body.classList.add('theme-dark'); return true; });
    await sleep(300);
    await ctx.shot(bob1, 'comments-agents-margin-dark');
    await bob1.eval(() => { document.body.classList.replace('theme-dark', 'theme-light'); return true; });
    const HELD_NOTE = '产品与研发/评论测试/无法读取的回复.md';
    await writeNote(maint, HELD_NOTE, ['# 无法读取', '这一段有一条读不到的回复。', ''].join('\n'));
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });
    const openThread = await pollUntil(async () => { const made = await request(maint, { operation: 'comment.post', path: HELD_NOTE, selector: { quote: '这一段有一条读不到的回复。' }, text: '这一段要再看。', agent: AGENT }); return made.ok ? made : null; }, { tries: 10, waitMs: 800 });
    ctx.require(Boolean(openThread), 'the thread for the unreadable reply could not be written');
    const heldThread = openThread.value;
    const heldId = crypto.randomUUID(), heldAt = new Date().toISOString();
    const planted = await maint.eval(async (threadId, heldId, heldAt) => {
      const event = { schema: 1, id: crypto.randomUUID(), entity: 'comment', entityId: heldId, actor: 'maint', at: heldAt, parents: [],
        patch: { owner: 'maint', taskId: '', decisionId: '', documentId: threadId, parentId: threadId, text: '由更新的版本写下的回复。', deleted: false, mood: 'a field of a newer build' } };
      const folder = `Collaboration/log/events/${heldAt.slice(0, 7)}`, adapter = window.app.vault.adapter;
      if (!await adapter.exists(folder)) await adapter.mkdir(folder);
      await adapter.write(`${folder}/${event.id}.json`, JSON.stringify(event, null, 2));
      await window.app.plugins.plugins['orbit-identity'].api.refresh?.();
      return true;
    }, heldThread?.id, heldId, heldAt);
    const heldSeen = await pollUntil(async () => {
      const answer = await request(maint, { operation: 'comment.thread', id: heldThread?.id });
      const entry = answer.ok ? answer.value.comments.find(comment => comment.id === heldId) : null;
      return entry?.held ? { entry, count: answer.value.comments.length } : null;
    }, { tries: 15, waitMs: 800 });
    ctx.check('a reply this device cannot read stays in its thread: comment.thread lists it as held by a newer build, without text', planted && Boolean(heldSeen) && heldSeen.entry.held.state === 'newer' && heldSeen.entry.body === '' && heldSeen.entry.depth === 1, heldSeen || await request(maint, { operation: 'comment.thread', id: heldThread?.id }));
    const placeholder = await maint.eval(async (path, threadId) => {
      const plugin = window.app.plugins.plugins['orbit-comments'];
      await plugin.showSidebar({ path, focus: false });
      for (let i = 0; i < 30; i++) {
        const card = document.querySelector(`.orbit-comments-card[data-topic-id="${threadId}"]`), row = card?.querySelector('.is-held');
        if (row) return { text: row.textContent, actions: row.querySelectorAll('.orbit-discussion-actions button').length, reply: Boolean(card.querySelector('.orbit-discussion-start')) };
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      return null;
    }, HELD_NOTE, heldThread?.id);
    ctx.check('the sidebar card shows the unreadable reply as a placeholder without content or actions of its own, and the thread keeps Reply', Boolean(placeholder) && /无法读取|cannot be read/.test(placeholder.text) && !placeholder.text.includes('由更新的版本写下的回复') && placeholder.actions === 0 && placeholder.reply, placeholder);
    const errors = await ctx.consoleErrors(maint, /orbit-comments|comment/i);
    ctx.check('no console error from comments on the writing device', errors.length === 0, errors.slice(0, 3));
  },
};
