import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { writeNotes, installBuild, device, launch, viewport, theme, axTree, sleep } from '../harness.mjs';

const AGENT = Object.freeze({ harness: 'Claude Code', model: 'Opus 5.5' });
const NOTE = 'Notes/Plan.md';
const TEXT = '# Plan\n\nFirst paragraph about the budget.\n\nSecond paragraph about the timeline.\n\n## Risks\n\n- Late delivery\n- Missing data\n\n\`\`\`js\nconst total = 1;\n\`\`\`\n';

export async function prepare(env, build) {
  const vault = path.join(env, 'margin', 'Comments Margin');
  await mkdir(vault, { recursive: true });
  await writeNotes(vault, { [NOTE]: TEXT, 'Archive/Old.md': '# Old\n\nAn archived page about last year.\n', 'Notes/Restore.md': '# Restore\n\nA page that leaves and comes back.\n' });
  await installBuild(vault, build);
  return { vault };
}

const records = host => host.eval(() => window.app.plugins.plugins['orbit-personal'].commentService.store.list().map(record => ({ id: record.id, root: record.values.documentId === record.id, text: record.values.text, authors: record.values.authors, agent: record.values.agent || null, quote: record.values.anchor?.quote || '', mode: record.values.range?.mode || '', resolved: Boolean(record.values.resolved), deleted: Boolean(record.values.deleted) })));
const focusMain = host => host.eval(() => { window.activeWindow = window; window.activeDocument = document; return true; });
async function compose(host, text) {
  await host.waitFor(() => Boolean(document.querySelector('.orbit-comments-note.is-draft, .orbit-comments-popover')), [], { timeout: 15000, label: 'a composer' });
  const where = await host.eval(() => { const box = document.querySelector('.orbit-comments-note.is-draft') || document.querySelector('.orbit-comments-popover'); const input = box.querySelector('textarea, [contenteditable="true"]'); input?.focus(); return box.classList.contains('is-draft') ? 'margin' : 'popover'; });
  await host.cdp.send('Input.insertText', { text });
  await sleep(300);
  await host.eval(() => { const box = document.querySelector('.orbit-comments-note.is-draft') || document.querySelector('.orbit-comments-popover'); box.querySelector('[data-action="send"]').click(); return true; });
  return where;
}
const waitRecord = (host, text) => host.waitFor(wanted => window.app.plugins.plugins['orbit-personal'].commentService.store.list().some(record => record.values.text === wanted), [text], { timeout: 15000, label: `the comment "${text}"` });

export async function run(env, built, run, results) {
  const shots = path.join(env, 'results', 'shots');
  const hosts = [];
  try {
    const host = await launch(device(env, 'margin', 0, built.vault), { shots }); hosts.push(host);
    await viewport(host, 1500, 900);
    await host.eval(async note => { await window.app.workspace.getLeaf(false).openFile(window.app.vault.getAbstractFileByPath(note)); return true; }, NOTE);
    await host.waitFor(() => Boolean(document.querySelector('.orbit-comments-margin')), [], { timeout: 20000, label: 'the margin' });
    const buttons = await host.eval(() => ({ history: document.querySelector('.orbit-comments-margin-changes') ? !document.querySelector('.orbit-comments-margin-changes').hidden || Boolean(document.querySelector('.orbit-comments-changes-tool')) : false, comments: Boolean(document.querySelector('.orbit-comments-margin')), commands: ['comment-selection', 'comment-structure', 'show-sidebar', 'toggle-margin', 'comment-document'].every(id => Boolean(window.app.commands.commands[`orbit-personal:${id}`])) }));
    run.check('Every note gets the comment margin with its history and comments buttons, and the comment commands', buttons.history && buttons.comments && buttons.commands, buttons);

    const agentPost = await host.eval(async agent => { try { return (await window.app.plugins.plugins['orbit-personal'].api.request({ operation: 'comment.post', path: 'Notes/Plan.md', selector: { quote: 'Second paragraph about the timeline.' }, text: 'Is the timeline final?', agent })).id; } catch (error) { return `ERR ${error.message}`; } }, AGENT);
    const agentCard = await host.waitFor(() => { const card = [...document.querySelectorAll('.orbit-comments-note')].find(note => note.querySelector('.orbit-comments-note-body')?.textContent.includes('Is the timeline final?')); return card ? { tags: [...card.querySelectorAll('[data-agent-tag]')].map(chip => `${chip.dataset.agentTag}:${chip.textContent}`), label: card.querySelector('.orbit-ui-agent-tags')?.getAttribute('aria-label') || '' } : false; }, [], { timeout: 15000, label: "the agent's card" }).catch(error => error.message);
    run.check("An agent's comment shows in the margin with the agent's two tags and no person's tag", typeof agentCard === 'object' && agentCard.tags.join() === 'model:@Claude Code/Opus 5.5,agent:@Agent' && !agentCard.label.includes('@'), { agentPost, agentCard });

    await focusMain(host);
    await host.eval(() => { const view = window.app.workspace.activeLeaf.view, editor = view.editor, text = editor.getValue(), from = text.indexOf('First paragraph'); editor.setSelection(editor.offsetToPos(from), editor.offsetToPos(from + 'First paragraph about the budget.'.length)); editor.focus(); return true; });
    await host.eval(() => window.app.commands.executeCommandById('orbit-personal:comment-selection'));
    const whereOwn = await compose(host, 'The budget looks fine.');
    await waitRecord(host, 'The budget looks fine.').catch(() => false);
    const own = (await records(host)).find(record => record.text === 'The budget looks fine.');
    const ownCard = await host.waitFor(() => { const card = [...document.querySelectorAll('.orbit-comments-note')].find(note => note.querySelector('.orbit-comments-note-body')?.textContent.includes('The budget looks fine.')); return card ? { author: card.querySelector('.orbit-comments-note-author')?.textContent || '', tags: card.querySelectorAll('[data-agent-tag]').length } : false; }, [], { timeout: 15000, label: "the person's card" }).catch(error => error.message);
    run.check("The person comments on a selection from the editor: the record names only the person, and the card says 你 without tags", own && JSON.stringify(own.authors) === '["me"]' && !own.agent && own.quote === 'First paragraph about the budget.' && own.mode === 'text' && typeof ownCard === 'object' && ownCard.author.includes('你') && ownCard.tags === 0, { whereOwn, own, ownCard });

    await focusMain(host);
    await host.eval(() => { const editor = window.app.workspace.activeLeaf.view.editor, text = editor.getValue(); editor.setCursor(editor.offsetToPos(text.indexOf('const total') + 2)); editor.focus(); return true; });
    await host.eval(() => window.app.commands.executeCommandById('orbit-personal:comment-structure'));
    await host.waitFor(() => Boolean(document.querySelector('.orbit-comments-structure-sink')), [], { timeout: 10000, label: 'structure mode' });
    const chosen = await host.eval(() => document.querySelector('.orbit-comments-structure-label')?.textContent || '');
    await host.key('Enter', 'Enter', 13);
    const whereStructure = await compose(host, 'About this code block.').catch(error => error.message);
    await waitRecord(host, 'About this code block.').catch(() => false);
    const structure = (await records(host)).find(record => record.text === 'About this code block.');
    run.check('Structure mode comments on the code block as a whole, chosen with the keyboard', structure?.mode === 'structure' && structure.quote.includes('const total = 1;'), { chosen, whereStructure, structure });

    await viewport(host, 1500, 900);
    await sleep(600);
    await run.shot(host, 'margin-wide-light');
    await theme(host, true); await run.shot(host, 'margin-wide-dark'); await theme(host, false);
    const tree = await axTree(host, '.orbit-comments-margin');
    const named = role => tree.filter(item => item.role === role).map(item => item.name);
    const badButtons = tree.filter(item => item.role === 'button' && (!item.name || !item.focusable));
    if (badButtons.length) run.note(`unnamed buttons: ${JSON.stringify(await host.eval(() => [...document.querySelectorAll('.orbit-comments-margin button')].filter(button => button.offsetParent && !(button.getAttribute('aria-label') || button.textContent.trim() || button.title)).map(button => button.outerHTML.slice(0, 300))))}`);
    run.check('The margin reads as a named region with named, focusable buttons', named('complementary').includes('评论') && named('button').length >= 4 && badButtons.length === 0, { bad: badButtons, buttons: named('button') });

    await host.eval(() => window.app.commands.executeCommandById('orbit-personal:show-sidebar'));
    const sidebar = await host.waitFor(() => { const list = document.querySelector('.orbit-comments-sidebar-list'); const cards = list ? [...list.querySelectorAll('.orbit-comments-card')] : []; return cards.length >= 3 ? cards.map(card => card.textContent.slice(0, 60)) : false; }, [], { timeout: 15000, label: 'the sidebar cards' }).catch(error => error.message);
    run.check('The comments sidebar lists the note\'s threads', Array.isArray(sidebar) && sidebar.length === 3, sidebar);
    const resolveFacts = await host.eval(() => { const card = [...document.querySelectorAll('.orbit-comments-card')].find(item => item.textContent.includes('The budget looks fine.')); const buttons = card ? [...card.querySelectorAll('button')].map(button => [button.dataset.action || '', button.getAttribute('aria-label') || button.textContent.trim()]) : []; const resolve = card ? [...card.querySelectorAll('button')].find(button => /解决|Resolve/.test(button.getAttribute('aria-label') || button.textContent)) : null; resolve?.click(); return { buttons, clicked: Boolean(resolve) }; });
    const resolved = await host.waitFor(() => window.app.plugins.plugins['orbit-personal'].commentService.store.list().some(record => record.values.text === 'The budget looks fine.' && record.values.resolved === true), [], { timeout: 10000, label: 'resolved from the sidebar' }).then(() => true, error => error.message);
    run.check('Resolve in the sidebar resolves the thread', resolved === true, { resolveFacts, resolved });
    await theme(host, true); await run.shot(host, 'sidebar-dark'); await theme(host, false);

    await viewport(host, 760, 900);
    await sleep(800);
    await run.shot(host, 'margin-narrow-light');
    await viewport(host, 1500, 900);
    await sleep(500);
    await host.eval(() => { const button = document.querySelector('.orbit-comments-margin-changes:not([hidden])') || document.querySelector('.orbit-comments-changes-tool'); button?.click(); return Boolean(button); });
    const history = await host.waitFor(() => window.app.workspace.getLeavesOfType('orbit-changes').length > 0, [], { timeout: 15000, label: 'the history page' }).then(() => true, error => error.message);
    run.check("The margin's history button opens the note's history", history === true, history);

    await host.eval(async () => { await window.app.workspace.getLeaf(false).openFile(window.app.vault.getAbstractFileByPath('Archive/Old.md')); return true; });
    const archivedMargin = await host.waitFor(() => Boolean([...document.querySelectorAll('.orbit-comments-margin')].find(item => item.offsetParent)), [], { timeout: 15000, label: 'the margin of an archived note' }).then(() => true, error => error.message);
    const archivedPost = await host.eval(async agent => { try { const thread = await window.app.plugins.plugins['orbit-personal'].api.request({ operation: 'comment.post', path: 'Archive/Old.md', selector: { quote: 'An archived page about last year.' }, text: 'Keep this?', agent }); return { ok: true, status: thread.anchor.status, path: thread.path }; } catch (error) { return { ok: false, code: error.code || '', message: error.message }; } }, AGENT);
    const archivedCard = await host.waitFor(() => [...document.querySelectorAll('.orbit-comments-note')].some(note => note.textContent.includes('Keep this?')), [], { timeout: 15000, label: "the archived note's card" }).then(() => true, error => error.message);
    run.check('A note under Archive/ takes comments in one person\'s vault: its margin, an agent\'s comment and its card', archivedMargin === true && archivedPost.ok && archivedPost.status === 'attached' && archivedPost.path === 'Archive/Old.md' && archivedCard === true, { archivedMargin, archivedPost, archivedCard });
    const RESTORE = 'Notes/Restore.md', RESTORE_TEXT = '# Restore\n\nA page that leaves and comes back.\n';
    const restoreThread = await host.eval(async agent => (await window.app.plugins.plugins['orbit-personal'].api.request({ operation: 'comment.post', path: 'Notes/Restore.md', selector: { quote: 'A page that leaves and comes back.' }, text: 'Does it come back?', agent })).id, AGENT);
    const threadState = id => host.eval(async thread => { const model = await window.app.plugins.plugins['orbit-personal'].api.comments.thread(thread); return [model.path, model.document.state, model.anchor.status]; }, id);
    await host.eval(async path => { await window.app.vault.trash(window.app.vault.getAbstractFileByPath(path), false); return true; }, RESTORE);
    const trashed = await host.waitFor(async thread => { const model = await window.app.plugins.plugins['orbit-personal'].api.comments.thread(thread); return model.document.state === 'deleted' ? true : false; }, [restoreThread], { timeout: 15000, label: 'the trashed note' }).then(() => true, error => error.message);
    await host.eval(async () => { await window.app.vault.adapter.rename('.trash/Restore.md', 'Notes/Restore.md'); return true; });
    await host.waitFor(path => Boolean(window.app.vault.getAbstractFileByPath(path)), [RESTORE], { timeout: 15000, label: 'the note back from the trash' });
    await host.eval(async path => { await window.app.workspace.getLeaf(false).openFile(window.app.vault.getAbstractFileByPath(path)); return true; }, RESTORE);
    const backCard = await host.waitFor(() => [...document.querySelectorAll('.orbit-comments-note, .orbit-comments-card')].some(note => note.offsetParent && note.textContent.includes('Does it come back?')), [], { timeout: 15000, label: 'the card after the restore' }).then(() => true, error => error.message);
    const fromTrash = await threadState(restoreThread);
    run.check('A note put into the trash and brought back keeps its thread: its card shows again (in the margin, or in the sidebar while that is open)', trashed === true && backCard === true && JSON.stringify(fromTrash) === JSON.stringify([RESTORE, 'live', 'attached']), { trashed, backCard, fromTrash });
    await host.eval(async () => { const file = window.app.vault.getAbstractFileByPath('Notes/Restore.md'); await window.app.fileManager.renameFile(file, 'Archive/Restore.md'); return true; });
    const archivedPath = await host.waitFor(async thread => { const model = await window.app.plugins.plugins['orbit-personal'].api.comments.thread(thread); return model.path === 'Archive/Restore.md' ? model.path : false; }, [restoreThread], { timeout: 15000, label: 'the thread following the archive move' }).catch(error => error.message);
    await host.eval(async text => { const adapter = window.app.vault.adapter; await adapter.remove('Archive/Restore.md'); await adapter.write('Notes/Restore.md', text); return true; }, RESTORE_TEXT);
    const restoredByGit = await host.waitFor(async thread => { const model = await window.app.plugins.plugins['orbit-personal'].api.comments.thread(thread); return model.path === 'Notes/Restore.md' && model.document.state === 'live' && model.anchor.status === 'attached' ? [model.path, model.document.state, model.anchor.status] : false; }, [restoreThread], { timeout: 15000, label: 'the thread after a restore by Git or Sync' }).catch(error => error.message);
    const byOld = await host.eval(async () => (await window.app.plugins.plugins['orbit-personal'].api.request({ operation: 'comment.threads', path: 'Archive/Restore.md' })).threads.map(item => item.path));
    run.check('After an archive move, a restore by Git or Sync that brings the page back to its earlier path keeps its thread, and the archive path still finds it', archivedPath === 'Archive/Restore.md' && Array.isArray(restoredByGit) && JSON.stringify(byOld) === JSON.stringify(['Notes/Restore.md']), { archivedPath, restoredByGit, byOld });

    await focusMain(host);
    await host.eval(() => window.app.commands.executeCommandById('orbit-board:new-task'));
    await host.waitFor(() => Boolean(document.querySelector('.orbit-board-new-child input')), [], { timeout: 15000, label: "New task's subtask row" });
    const emptyAdd = await host.eval(() => document.querySelector('.orbit-board-new-child button')?.disabled ?? null);
    await host.eval(() => { const field = document.querySelector('.orbit-board-new-child input'); field.focus(); return true; });
    await host.cdp.send('Input.insertText', { text: 'Buy stamps' });
    await sleep(200);
    const typedAdd = await host.eval(() => document.querySelector('.orbit-board-new-child button')?.disabled ?? null);
    await host.eval(() => { document.querySelector('.modal-container .modal-close-button')?.click(); return true; });
    run.check("New task's subtask Add is no Tab stop until a title is typed", emptyAdd === true && typedAdd === false, { emptyAdd, typedAdd });
    const errors = hosts.flatMap(item => item.consoleErrors.map(text => `${item.name}: ${text}`)).filter(text => /orbit|comment/i.test(text));
    run.check('No console error of Orbit during the scenario', errors.length === 0, errors.slice(0, 5));
  } finally {
    results.teardown = [];
    for (const item of hosts) results.teardown.push(await item.quit().catch(error => ({ name: item.name, error: error.message, gone: false })));
  }
}
