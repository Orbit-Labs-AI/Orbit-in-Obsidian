import path from 'node:path';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { writeNotes, installBuild, device, launch, viewport, theme, axTree, sleep } from '../harness.mjs';

const AGENT = Object.freeze({ harness: 'Claude Code', model: 'Opus 5.5' });
const NOTE = 'Notes/Plan.md';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const TEXT = '# Plan\n\nFirst paragraph about the budget.\n\nSecond paragraph about the timeline.\n\n## Risks\n\n- Late delivery\n- Missing data\n\n```js\nconst total = 1;\n```\n\n$$\nE = mc^2\n$$\n\n![[diagram.png]]\n';

export async function prepare(env, build) {
  const one = path.join(env, 'one', 'Comments One'), two = path.join(env, 'two', 'Comments Two');
  for (const vault of [one, two]) {
    await mkdir(vault, { recursive: true });
    await writeNotes(vault, { [NOTE]: TEXT, 'Notes/Other.md': '# Other\n\nNothing here.\n' });
    await writeFile(path.join(vault, 'Notes', 'diagram.png'), Buffer.from(PNG, 'base64'));
    await installBuild(vault, build);
  }
  return { one, two };
}

const request = (host, payload) => host.eval(async input => {
  try { return { ok: true, result: await window.app.plugins.plugins['orbit-personal'].api.request(input) }; }
  catch (error) { return { ok: false, code: error.code || '', message: error.message }; }
}, payload);

async function eventFiles(vault) {
  const root = path.join(vault, 'Orbit', 'data', 'comments'), out = [];
  let months = [];
  try { months = await readdir(root); } catch { return out; }
  for (const month of months) for (const name of await readdir(path.join(root, month))) out.push(path.join(month, name));
  return out;
}

async function copyEvents(from, to) {
  let copied = 0;
  for (const rel of await eventFiles(from)) {
    const target = path.join(to, 'Orbit', 'data', 'comments', rel);
    try { await readFile(target); continue; } catch {}
    await mkdir(path.dirname(target), { recursive: true });
    await cp(path.join(from, 'Orbit', 'data', 'comments', rel), target);
    copied++;
  }
  return copied;
}

export async function run(env, built, run, results) {
  const shots = path.join(env, 'results', 'shots');
  const hosts = [];
  try {
    const one = await launch(device(env, 'one', 0, built.one), { shots }); hosts.push(one);
    const across = await request(one, { operation: 'comment.post', path: NOTE, selector: { start: { quote: 'First paragraph' }, end: { quote: 'Late delivery' } }, text: 'Is the budget final, and does it cover the risks?', agent: AGENT });
    run.check('An agent comments on a passage across paragraphs and a heading through the request channel', across.ok && across.result.anchor.status === 'attached' && across.result.anchor.startLine === 3 && across.result.anchor.endLine === 9, across.ok ? across.result.anchor : across);
    run.check('The comment holds its writers in the record: @agent for the person, with the agent', across.ok && JSON.stringify(across.result.comments[0].authors) === JSON.stringify(['agent', 'me']) && across.result.comments[0].agent?.model === 'Opus 5.5', across.ok ? across.result.comments[0] : across);
    const blocks = {};
    for (const kind of ['embed', 'math', 'code']) blocks[kind] = await request(one, { operation: 'comment.post', path: NOTE, selector: { block: { kind } }, text: `About this ${kind}.`, agent: AGENT });
    run.check('An agent comments on an image, a formula and a code block as whole structures', Object.values(blocks).every(answer => answer.ok && answer.result.anchor.mode === 'structure') && blocks.embed.result.anchor.block === 'embed' && blocks.math.result.anchor.block === 'math' && blocks.code.result.anchor.block === 'code', Object.fromEntries(Object.entries(blocks).map(([kind, answer]) => [kind, answer.ok ? [answer.result.anchor.mode, answer.result.anchor.block] : answer])));
    const source = await request(one, { operation: 'comment.select', path: NOTE, selector: { document: true } });
    const guarded = { operation: 'comment.reply', threadId: across.result.id, requestId: '79958441-aa63-4aa3-8906-8653c13ab688',
      text: 'The timeline risk is covered too.', agent: { harness: 'Antigravity', model: 'Gemini Neon' },
      expectedHeads: across.result.comments[0].heads, expectedTopicHeads: across.result.comments[0].heads, expectedSourceHash: source.result.documentHash };
    const reply = await request(one, guarded);
    const retry = await request(one, guarded), different = await request(one, { ...guarded, agent: AGENT });
    run.check('A retried reply keeps the calling harness and model and refuses a different caller',
      reply.ok && retry.ok && retry.result.comments.length === 2 && retry.result.comments.find(c => c.id === guarded.requestId)?.agent?.model === guarded.agent.model
        && !different.ok && different.code === 'CONFLICT', { reply: reply.ok || reply.message, retry: retry.ok || retry.message, different: different.code });
    const resolved = reply.ok && await request(one, { operation: 'comment.state', id: across.result.id, resolved: true, agent: AGENT, expectedHeads: reply.result.comments[0].heads });
    const reopened = resolved.ok && await request(one, { operation: 'comment.state', id: across.result.id, resolved: false, agent: AGENT, expectedHeads: resolved.result.comments[0].heads });
    run.check('The agent replies, resolves and reopens with expectedHeads', reply.ok && reply.result.comments.length === 2 && resolved.ok && resolved.result.state === 'resolved' && reopened.ok && reopened.result.state === 'open', { reply: reply.ok, resolved: resolved?.result?.state, reopened: reopened?.result?.state });
    const stale = await request(one, { operation: 'comment.reply', threadId: across.result.id, text: 'Late', agent: AGENT, expectedHeads: across.result.comments[0].heads });
    const chosen = await request(one, { operation: 'comment.post', path: NOTE, selector: { quote: 'budget' }, text: 'x', agent: AGENT, authors: ['someone'] });
    run.check('Stale heads and writers chosen by the caller are refused with their codes', !stale.ok && stale.code === 'CONFLICT' && !chosen.ok && chosen.code === 'INVALID_ARGUMENT', { stale, chosen });
    const files = await eventFiles(built.one);
    const sample = JSON.parse(await readFile(path.join(built.one, 'Orbit', 'data', 'comments', files[0]), 'utf8'));
    run.check('Every comment and change is its own file under Orbit/data/comments, written once', files.length === 7 && files.every(name => /^\d{4}-\d\d\/[0-9a-f-]{36}\.json$/.test(name)) && sample.schema === 1 && !('actor' in sample), { files: files.length, sample: Object.keys(sample) });
    await one.eval(async () => { const plugin = window.app.plugins.plugins['orbit-notify']; plugin.setTab('comments'); await plugin.openInbox(); return true; });
    const rows = await one.waitFor(() => {
      const list = [...document.querySelectorAll('.orbit-notify-row[data-kind="comment"]')];
      return list.length >= 5 ? list.map(row => ({ text: row.querySelector('.orbit-notify-comment-text')?.textContent || '', quote: row.querySelector('.orbit-notify-comment-quote')?.textContent || '', place: row.querySelector('.orbit-notify-comment-place')?.textContent || '', tags: [...row.querySelectorAll('[data-agent-tag]')].map(tag => tag.dataset.agentTag + ':' + tag.textContent), unread: row.classList.contains('is-unread') })) : false;
    }, [], { timeout: 20000, label: 'Notify rows of agent comments' }).catch(error => [{ error: error.message }]);
    const first = rows.find(row => row.text.startsWith('Is the budget final')) || {};
    run.check('Notify lists each comment and reply of the agent with who, the text, the selected text and its place', rows.length === 5 && first.quote.includes('First paragraph') && first.place.includes('Plan') && JSON.stringify(first.tags) === JSON.stringify(['model:@Claude Code/Opus 5.5', 'agent:@Agent']) && rows.every(row => row.unread), { count: rows.length, first });
    const replyRow = rows.find(row => row.text === guarded.text);
    run.check('Notify shows the persisted harness and model of the reply', replyRow?.tags.includes('model:@Antigravity/Gemini Neon'), replyRow?.tags);
    for (const dark of [false, true]) { await theme(one, dark); await run.shot(one, `comments-notify-${dark ? 'dark' : 'light'}`); }
    await theme(one, false);
    const ax = await axTree(one, '.orbit-notify-list');
    results.ax = ax;
    run.check('The comment rows are named list items with named actions', ax.filter(item => item.role === 'listitem' && item.name).length >= 5 && ax.some(item => item.role === 'button' && /回复|Reply/.test(item.name)), ax.slice(0, 30));
    await one.waitFor(() => document.querySelector('.orbit-notify-row[data-kind="comment"] [data-action="reply"]') ? true : false, [], { timeout: 10000, label: 'reply button' });
    await one.eval(() => { const row = [...document.querySelectorAll('.orbit-notify-row[data-kind="comment"]')].find(item => item.querySelector('.orbit-notify-comment-text')?.textContent.startsWith('Is the budget final')); row.querySelector('[data-action="reply"]').click(); return true; });
    await one.waitFor(() => document.querySelector('.orbit-notify-reply textarea') ? true : false, [], { timeout: 5000, label: 'reply field' });
    await one.eval(() => { const field = document.querySelector('.orbit-notify-reply textarea'); field.focus(); return true; });
    const sendEmpty = await one.eval(() => document.querySelector('.orbit-notify-reply [data-action="send"]').disabled);
    await one.type('Thanks, the budget is final.');
    const sendTyped = await one.eval(() => document.querySelector('.orbit-notify-reply [data-action="send"]').disabled);
    run.check('Send in the reply box is no Tab stop until a reply is typed', sendEmpty === true && sendTyped === false, { sendEmpty, sendTyped });
    await one.eval(() => { document.querySelector('.orbit-notify-reply [data-action="send"]').click(); return true; });
    const personReply = await one.waitFor(async id => { const thread = await window.app.plugins.plugins['orbit-personal'].api.comments.thread(id); const last = thread.comments.at(-1); return last.body === 'Thanks, the budget is final.' ? last.authors : false; }, [across.result.id], { timeout: 15000, label: 'the person\'s reply' }).catch(error => error.message);
    run.check('Reply in the row answers as the person: writers [me], no agent', JSON.stringify(personReply) === JSON.stringify(['me']), personReply);
    await one.waitFor(() => [...document.querySelectorAll('.orbit-notify-row[data-kind="comment"]')].some(item => item.querySelector('.orbit-notify-comment-text')?.textContent.startsWith('About this embed.')), [], { timeout: 10000, label: 'row of the image comment' });
    await one.eval(() => { const row = [...document.querySelectorAll('.orbit-notify-row[data-kind="comment"]')].find(item => item.querySelector('.orbit-notify-comment-text')?.textContent.startsWith('About this embed.')); row.querySelector('[data-action="resolve"]').click(); return true; });
    const stateAfter = await one.waitFor(async id => { const thread = await window.app.plugins.plugins['orbit-personal'].api.comments.thread(id); return thread.state === 'resolved' ? thread.state : false; }, [blocks.embed.result.id], { timeout: 15000, label: 'resolved from Notify' }).catch(error => error.message);
    run.check('Resolve in the row resolves the thread', stateAfter === 'resolved', stateAfter);
    await one.waitFor(() => [...document.querySelectorAll('.orbit-notify-row[data-kind="comment"]')].some(item => item.querySelector('.orbit-notify-comment-text')?.textContent.startsWith('About this code.')), [], { timeout: 10000, label: 'row of the code comment' });
    await one.eval(() => { const row = [...document.querySelectorAll('.orbit-notify-row[data-kind="comment"]')].find(item => item.querySelector('.orbit-notify-comment-text')?.textContent.startsWith('About this code.')); row.click(); return true; });
    const selection = await one.waitFor(() => { const picked = window.app.workspace.activeEditor?.editor?.getSelection?.() || ''; return picked.includes('const total = 1;') ? picked : false; }, [], { timeout: 15000, label: 'the comment\'s passage selected' }).catch(error => error.message);
    const readAfter = await one.eval(() => window.app.plugins.plugins['orbit-notify'].commentList().then(list => list.filter(row => row.text.startsWith('About this code.')).map(row => row.read)));
    run.check('A click on the row opens the note at the comment\'s passage (here a whole code block) and marks the row read', typeof selection === 'string' && selection.includes('const total = 1;') && readAfter.length === 1 && readAfter.every(Boolean), { selection, readAfter });
    await one.eval(async () => { if (!window.app.vault.getAbstractFileByPath('Done')) await window.app.vault.createFolder('Done'); const file = window.app.vault.getAbstractFileByPath('Notes/Plan.md'); await window.app.fileManager.renameFile(file, 'Done/Plan.md'); return true; });
    const moved = await one.waitFor(async id => { const thread = await window.app.plugins.plugins['orbit-personal'].api.comments.thread(id); return thread.path === 'Done/Plan.md' && thread.anchor.status === 'attached' ? thread.path : false; }, [across.result.id], { timeout: 15000, label: 'thread follows the rename' }).catch(error => error.message);
    run.check('A thread follows its note when Obsidian renames and moves it', moved === 'Done/Plan.md', moved);
    const two = await launch(device(env, 'two', 1, built.two), { shots }); hosts.push(two);
    const copiedAB = await copyEvents(built.one, built.two);
    await sleep(1500);
    await two.eval(async () => { if (!window.app.vault.getAbstractFileByPath('Done')) await window.app.vault.createFolder('Done'); const file = window.app.vault.getAbstractFileByPath('Notes/Plan.md'); if (file) await window.app.fileManager.renameFile(file, 'Done/Plan.md'); return true; });
    const seenTwo = await two.waitFor(async () => { const page = await window.app.plugins.plugins['orbit-personal'].api.comments.threads({}); return page.total >= 4 ? page.total : false; }, [], { timeout: 20000, label: 'threads arrive on the second vault' }).catch(error => error.message);
    run.check('A second device reads every thread once the files arrive (copied like a sync)', copiedAB >= 9 && seenTwo === 4, { copiedAB, seenTwo });
    const headsOn = async host => (await request(host, { operation: 'comment.thread', id: blocks.code.result.id })).result.thread.comments[0].heads;
    const fromTwo = await request(two, { operation: 'comment.reply', threadId: blocks.code.result.id, text: 'Reply written on the second device.', agent: AGENT, expectedHeads: await headsOn(two) });
    const fromOne = await request(one, { operation: 'comment.reply', threadId: blocks.code.result.id, text: 'Reply written on the first device.', agent: AGENT, expectedHeads: await headsOn(one) });
    const copiedBA = await copyEvents(built.two, built.one), copiedAB2 = await copyEvents(built.one, built.two);
    await sleep(2000);
    const view = async host => host.eval(async id => { const thread = await window.app.plugins.plugins['orbit-personal'].api.comments.thread(id); return thread.comments.map(comment => [comment.id, comment.body, comment.heads.join(',')]); }, blocks.code.result.id);
    const [onOne, onTwo] = await Promise.all([view(one), view(two)]);
    run.check('Two devices that reply at once and exchange their files in both orders show the same thread', fromTwo.ok && fromOne.ok && fromTwo.result && fromOne.result && copiedBA >= 1 && copiedAB2 >= 1 && onOne.length === 3 && JSON.stringify(onOne) === JSON.stringify(onTwo), { onOne, onTwo, copiedBA, copiedAB2 });
    const errors = hosts.flatMap(host => host.consoleErrors.map(text => `${host.name}: ${text}`)).filter(text => /orbit|comment|notify/i.test(text));
    run.check('No console error of Orbit during the scenario', errors.length === 0, errors.slice(0, 5));
  } finally {
    results.teardown = [];
    for (const host of hosts) results.teardown.push(await host.quit().catch(error => ({ name: host.name, error: error.message, gone: false })));
  }
}
