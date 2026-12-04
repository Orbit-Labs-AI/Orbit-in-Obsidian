import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { writeNotes, installBuild, device, launch, viewport, theme, axTree, sleep } from '../harness.mjs';

const AGENT = Object.freeze({ harness: 'Claude Code', model: 'Opus 5.5' });
const NOTE = 'Notes/Plan.md';

export async function prepare(env, build) {
  const vault = path.join(env, 'thread', 'Comment Threads');
  await mkdir(vault, { recursive: true });
  await writeNotes(vault, { [NOTE]: '# Plan\n\nFirst paragraph about the budget.\n\nSecond paragraph about the timeline.\n' });
  await installBuild(vault, build);
  return { vault };
}

const record = (host, text) => host.eval(wanted => { const found = window.app.plugins.plugins['orbit-personal'].commentService.store.list().find(item => item.values.text === wanted || item.values.text?.startsWith(wanted)); return found ? { id: found.id, text: found.values.text, authors: found.values.authors, parentId: found.values.parentId || '', documentId: found.values.documentId, deleted: Boolean(found.values.deleted), resolved: Boolean(found.values.resolved) } : null; }, text);
const until = (host, check, args, label) => host.waitFor(check, args, { timeout: 15000, label }).then(() => true, error => error.message);
const clickIn = (host, rowText, label) => host.eval((text, name) => {
  const card = document.querySelector('.orbit-comments-sidebar-list .orbit-comments-card');
  const rows = card ? [...card.querySelectorAll('.orbit-discussion-comment')] : [];
  const row = text ? rows.find(item => item.textContent.includes(text)) : rows[0];
  const button = row ? [...row.querySelectorAll('button')].find(item => item.offsetParent && (item.getAttribute('aria-label') || item.textContent.trim()).startsWith(name)) : null;
  button?.click();
  return Boolean(button);
}, rowText, label);
async function typeInto(host, scope) {
  return host.eval(selector => {
    const card = document.querySelector('.orbit-comments-sidebar-list .orbit-comments-card');
    const content = [...(card?.querySelectorAll(selector) || [])].find(item => item.offsetParent);
    if (!content) return false;
    content.focus();
    const range = document.createRange(); range.selectNodeContents(content); range.collapse(false);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    return true;
  }, scope);
}
const expand = host => host.eval(() => { const card = document.querySelector('.orbit-comments-sidebar-list .orbit-comments-card'); const toggle = [...(card?.querySelectorAll('button') || [])].find(item => /^评论（\d+）$/.test((item.getAttribute('aria-label') || item.textContent).trim())); const state = toggle?.getAttribute('aria-expanded') ?? null; if (toggle && state !== 'true') toggle.click(); return state; });
const rowShown = (host, text) => until(host, wanted => [...document.querySelectorAll('.orbit-comments-sidebar-list .orbit-comments-card .orbit-discussion-comment')].some(item => item.textContent.includes(wanted) && [...item.querySelectorAll('button')].some(button => button.offsetParent && (button.getAttribute('aria-label') || '') === '编辑')), [text], `the row "${text}"`);
const SIDEBAR = 'orbit-comments-sidebar';
const commentTabs = host => host.eval(type => {
  const ids = [];
  const walk = item => { if (!item) return; if (typeof item.getViewState === 'function' && !Array.isArray(item.children)) { if (item.getViewState().type === type) ids.push(item.id); return; } for (const child of item.children || []) walk(child); };
  walk(window.app.workspace.rightSplit);
  let record = null;
  try { record = window.app.loadLocalStorage('orbit-sidebar-tabs'); } catch { record = null; }
  return { ids, seeded: record?.seeded || [] };
}, SIDEBAR);
const pressIn = (host, name) => host.eval(label => { const card = document.querySelector('.orbit-comments-sidebar-list .orbit-comments-card'); const button = [...(card?.querySelectorAll('button') || [])].find(item => item.offsetParent && (item.getAttribute('aria-label') || item.textContent.trim()).startsWith(label)); button?.click(); return Boolean(button); }, name);

export async function run(env, built, run, results) {
  const shots = path.join(env, 'results', 'shots');
  const hosts = [];
  try {
    const host = await launch(device(env, 'thread', 0, built.vault), { shots }); hosts.push(host);
    await viewport(host, 1500, 900);
    await host.eval(async note => { await window.app.workspace.getLeaf(false).openFile(window.app.vault.getAbstractFileByPath(note)); return true; }, NOTE);
    await host.eval(async agent => { await window.app.plugins.plugins['orbit-personal'].api.request({ operation: 'comment.post', path: 'Notes/Plan.md', selector: { quote: 'Second paragraph about the timeline.' }, text: 'Is the timeline final?', agent }); return true; }, AGENT);
    await host.eval(() => window.app.commands.executeCommandById('orbit-personal:show-sidebar'));
    await until(host, () => Boolean(document.querySelector('.orbit-comments-sidebar-list .orbit-comments-card .orbit-discussion-comment')), [], 'the thread in the sidebar');
    const root = await record(host, 'Is the timeline final?');
    const startTabs = await commentTabs(host);
    run.check('The right sidebar holds exactly one Comments tab, added once on this device, and the command shows that tab', startTabs.ids.length === 1 && startTabs.seeded.includes(SIDEBAR), startTabs);

    const replyOpened = await clickIn(host, 'Is the timeline final?', '回复');
    await until(host, () => [...document.querySelectorAll('.orbit-comments-sidebar-list .orbit-comments-card .cm-content')].some(item => item.offsetParent), [], 'the reply editor');
    await typeInto(host, '.cm-content');
    await host.cdp.send('Input.insertText', { text: 'Yes, the timeline is final.' });
    await sleep(300);
    const sent = await pressIn(host, '发送');
    await until(host, wanted => window.app.plugins.plugins['orbit-personal'].commentService.store.list().some(item => item.values.text === wanted), ['Yes, the timeline is final.'], 'the reply');
    const reply = await record(host, 'Yes, the timeline is final.');
    run.check('Reply in the thread view answers as the person, under the agent\'s comment', replyOpened && sent && reply && JSON.stringify(reply.authors) === '["me"]' && reply.parentId === root.id && reply.documentId === root.id, { replyOpened, sent, reply, root: root?.id });

    const expanded = await expand(host);
    run.note(`the sidebar card shows a folded thread (the newest reply as a header) until it is opened; its toggle was aria-expanded=${expanded}`);
    await rowShown(host, 'Yes, the timeline is final.');
    const editOpened = await host.eval(text => { const rows = [...document.querySelectorAll('.orbit-comments-sidebar-list .orbit-comments-card .orbit-discussion-comment')].filter(item => item.textContent.includes(text)); const row = rows.at(-1); const button = row ? [...row.querySelectorAll('button')].find(item => item.offsetParent && item.getAttribute('aria-label') === '编辑') : null; button?.click(); return Boolean(button); }, 'Yes, the timeline is final.');
    await until(host, () => [...document.querySelectorAll('.orbit-comments-sidebar-list .orbit-discussion-comment .cm-content')].some(item => item.offsetParent), [], 'the edit editor');
    await typeInto(host, '.orbit-discussion-comment .cm-content');
    await host.cdp.send('Input.insertText', { text: ' Signed off today.' });
    await sleep(300);
    const saved = await pressIn(host, '保存评论');
    const edited = await until(host, wanted => window.app.plugins.plugins['orbit-personal'].commentService.store.list().some(item => item.values.text === wanted), ['Yes, the timeline is final. Signed off today.'], 'the edited text');
    const afterEdit = await record(host, 'Yes, the timeline is final.');
    run.check('Edit in the thread view changes the person\'s reply and records the person as its writer', editOpened && saved && edited === true && afterEdit?.text === 'Yes, the timeline is final. Signed off today.' && JSON.stringify(afterEdit.authors) === '["me"]', { editOpened, saved, edited, afterEdit });

    await run.shot(host, 'thread-sidebar-light');
    await expand(host);
    await rowShown(host, 'Signed off today.');
    const menuOpened = await host.eval(text => { const rows = [...document.querySelectorAll('.orbit-comments-sidebar-list .orbit-comments-card .orbit-discussion-comment')].filter(item => item.textContent.includes(text)); const row = rows.at(-1); const button = row ? [...row.querySelectorAll('button')].filter(item => item.offsetParent && item.getAttribute('aria-label') === '更多操作').at(-1) : null; button?.click(); return Boolean(button); }, 'Signed off today.');
    await sleep(400);
    const entries = await host.eval(() => [...document.querySelectorAll('.menu .menu-item')].map(item => item.textContent.trim()));
    const clicked = await host.eval(() => { const item = [...document.querySelectorAll('.menu .menu-item')].find(entry => entry.textContent.trim() === '删除'); item?.click(); return Boolean(item); });
    const deleted = await until(host, id => window.app.plugins.plugins['orbit-personal'].commentService.store.get(id)?.values.deleted === true, [reply.id], 'the deleted reply');
    run.check('Delete in the thread view marks the reply deleted (the file stays) and offers no permanent deletion', menuOpened && clicked && deleted === true && !entries.includes('永久删除'), { menuOpened, entries, clicked, deleted });

    const resolveClicked = await clickIn(host, 'Is the timeline final?', '标记为已解决');
    const resolved = await until(host, id => window.app.plugins.plugins['orbit-personal'].commentService.store.get(id)?.values.resolved === true, [root.id], 'the resolved thread');
    await host.eval(() => { const resolvedTab = [...document.querySelectorAll('.orbit-comments-sidebar-filters button, .orbit-comments-sidebar-filters [role="radio"]')].find(item => item.textContent.trim() === '全部'); resolvedTab?.click(); return Boolean(resolvedTab); });
    await sleep(600);
    const reopenClicked = await clickIn(host, 'Is the timeline final?', '重新打开');
    const reopened = await until(host, id => window.app.plugins.plugins['orbit-personal'].commentService.store.get(id)?.values.resolved === false, [root.id], 'the reopened thread');
    run.check('Resolve and reopen in the thread view', resolveClicked && resolved === true && reopenClicked && reopened === true, { resolveClicked, resolved, reopenClicked, reopened });

    await theme(host, true); await run.shot(host, 'thread-sidebar-dark'); await theme(host, false);
    const tree = await axTree(host, '.orbit-comments-sidebar-list');
    const bad = tree.filter(item => item.role === 'button' && (!item.name || !item.focusable));
    run.check('The thread view reads as a named list with named, focusable buttons', tree.some(item => item.role === 'list' && item.name === '评论') && bad.length === 0, { bad, buttons: tree.filter(item => item.role === 'button').map(item => item.name) });
    const loaded = await host.eval(async type => { const leaf = window.app.workspace.getLeavesOfType(type)[0]; await leaf?.loadIfDeferred?.(); window.app.saveLocalStorage('orbit-sidebar-tabs', null); return Boolean(leaf && !leaf.isDeferred); }, SIDEBAR);
    await host.eval(async () => { await window.app.plugins.disablePlugin('orbit-personal'); try { await window.app.plugins.loadManifests?.(); } catch {} await window.app.plugins.enablePlugin('orbit-personal'); return true; });
    await host.waitFor(() => window.app.plugins.plugins['orbit-personal']?.api?.status?.().state === 'ready', [], { timeout: 60000, label: 'Orbit in Obsidian Personal ready again' });
    await sleep(2000);
    const reloadTabs = await commentTabs(host);
    run.check('Turning Orbit in Obsidian Personal off and on while its Comments tab is loaded, on a device without the record, keeps that one tab in its place and only marks it', loaded && JSON.stringify(reloadTabs.ids) === JSON.stringify(startTabs.ids) && reloadTabs.seeded.includes(SIDEBAR), { loaded, start: startTabs, reload: reloadTabs });
    const errors = hosts.flatMap(item => item.consoleErrors.map(text => `${item.name}: ${text}`)).filter(text => /orbit|comment/i.test(text));
    run.check('No console error of Orbit during the scenario', errors.length === 0, errors.slice(0, 5));
  } finally {
    results.teardown = [];
    for (const item of hosts) results.teardown.push(await item.quit().catch(error => ({ name: item.name, error: error.message, gone: false })));
  }
}
