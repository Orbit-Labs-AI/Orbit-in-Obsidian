import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { writeNotes, device, launch, sleep, TOOL_DIR } from '../harness.mjs';

const AGENT = Object.freeze({ harness: 'Claude Code', model: 'Opus 5.5' });
const TOMORROW = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

function oldRelease() {
  const folder = process.env.ORBIT_PERSONAL_OLD || '';
  if (!folder || !existsSync(path.join(folder, 'install.mjs')) || !existsSync(path.join(folder, 'dist', 'suite.json'))) throw new Error('Set ORBIT_PERSONAL_OLD to the unpacked folder of the released Orbit Personal 0.0.8 (it holds install.mjs and dist/).');
  return folder;
}
const install = (installer, vault, from = '') => execFileSync(process.execPath, [installer, vault, ...(from ? ['--from', from] : []), '--enable'], { cwd: path.dirname(vault), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

async function listing(root, prefix = '') {
  const out = {};
  let entries = [];
  try { entries = await readdir(path.join(root, prefix), { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(out, await listing(root, rel));
    else out[rel] = await readFile(path.join(root, rel), 'utf8');
  }
  return out;
}

export async function prepare(env, build) {
  const old = oldRelease();
  const vault = path.join(env, 'update', 'Update Vault');
  await mkdir(path.join(vault, '.obsidian'), { recursive: true });
  await writeFile(path.join(vault, '.obsidian', 'app.json'), `${JSON.stringify({ trashOption: 'local', promptDelete: false, nativeMenus: false }, null, 2)}\n`);
  await writeNotes(vault, { 'Notes/Plan.md': '# Plan\n\nFirst paragraph about the budget.\n\nSecond paragraph about the timeline.\n', 'Notes/Draft.md': '# Draft\n\nA page an agent wrote.\n', 'Notes/Errands.md': '# Errands\n\n- [ ] Call the bank\n- [x] Post the letter\n', 'Inbox/Idea.md': '# Idea\n\nSomething to keep.\n' });
  const installed = install(path.join(old, 'install.mjs'), vault);
  return { vault, build, old, installed };
}

const personal = host => host.eval(() => { const plugin = window.app.plugins.plugins['orbit-personal']; return { version: plugin?.manifest?.version || '', comments: Boolean(plugin?.commentInterface), state: plugin?.api?.status?.().state || '', errors: (plugin?.api?.errors?.() || []).map(item => item.message) }; });
const request = (host, payload) => host.eval(async input => { try { return { ok: true, result: await window.app.plugins.plugins['orbit-personal'].api.request(input) }; } catch (error) { return { ok: false, code: error.code || '', message: error.message }; } }, payload);
const tasksOf = async host => { const answer = await request(host, { operation: 'workspace.query' }); const list = answer.ok ? (Array.isArray(answer.result) ? answer.result : answer.result?.tasks || answer.result?.records || answer.result?.items || []) : []; return list.map(task => { const values = task.values || task; return [values.title || values.text || '', values.status || (values.done ? 'done' : ''), values.due || ''].join('|'); }).sort(); };
const reviewsOf = async host => { const answer = await request(host, { operation: 'review.list' }); const list = answer.ok ? (Array.isArray(answer.result) ? answer.result : answer.result?.pages || answer.result?.reviews || []) : []; return list.map(item => item.path || item.file || item.page || JSON.stringify(item).slice(0, 60)).sort(); };
const todosOf = host => host.waitFor(async () => { const notify = window.app.plugins.plugins['orbit-notify']; if (typeof notify?.snapshot !== 'function') return false; const { rows } = await notify.snapshot(); const open = notify.todoList(rows)?.open || []; return open.length >= 2 ? open.map(item => [item.kind || item.type || '', item.title || item.text || item.name || item.path || ''].join(':')).sort() : false; }, [], { timeout: 30000, label: "Notify's to-dos" }).catch(error => error.message);
const splitState = host => host.eval(() => { const split = window.app.plugins.plugins['orbit-split-explorer']; const file = window.app.vault.getAbstractFileByPath('Inbox/Idea.md'); return { loaded: Boolean(split), agentFolded: split?.agentFolded ?? null, ideaSection: file && split?.classifier?.sectionOf ? split.classifier.sectionOf(file) : null, ideaProperty: file ? window.app.metadataCache.getFileCache(file)?.frontmatter?.workspace ?? null : null }; });
const settingsOf = host => host.eval(() => { const settings = window.app.plugins.plugins['orbit-personal']?.settings || {}; return { remindersEnabled: settings.remindersEnabled, textWidthDefault: settings.textWidthDefault, textWidthSliderLength: settings.textWidthSliderLength, language: settings.language }; });

export async function run(env, built, run, results) {
  const hosts = [], shots = path.join(env, 'results', 'shots');
  results.teardown = [];
  const quit = async host => { results.teardown.push(await host.quit().catch(error => ({ name: host.name, error: error.message, gone: false }))); hosts.splice(hosts.indexOf(host), 1); };
  try {
    run.note(`0.0.8 installed by its own install.mjs: ${built.installed.trim().split('\n').slice(-1)[0] || 'ok'}`);
    let host = await launch(device(env, 'person', 0, built.vault), { shots }); hosts.push(host);
    const old = await personal(host);
    run.check('The released 0.0.8 starts in the fixture vault', old.version === '0.0.8' && !old.comments && old.state === 'ready' && !old.errors.length, old);

    const created = [];
    created.push(await request(host, { operation: 'task.create', values: { title: 'Pay the rent', due: TOMORROW } }));
    created.push(await request(host, { operation: 'task.create', values: { title: 'Read the paper' } }));
    const review = await request(host, { operation: 'review.request', path: 'Notes/Draft.md' });
    await host.eval(() => window.app.commands.executeCommandById('orbit-board:open-board'));
    await host.eval(() => window.app.commands.executeCommandById('orbit-notify:open-inbox'));
    await host.eval(async () => { const plugin = window.app.plugins.plugins['orbit-personal']; await plugin.updateSettings({ textWidthDefault: 20, textWidthSliderLength: 180 }); return true; });
    await host.eval(async () => { const split = window.app.plugins.plugins['orbit-split-explorer'], file = window.app.vault.getAbstractFileByPath('Inbox/Idea.md'); split.setAgentFolded(true); await split.moveNote(file, 'agent'); return true; });
    await sleep(2500);
    const before = { tasks: await tasksOf(host), reviews: await reviewsOf(host), todos: await todosOf(host), split: await splitState(host), settings: await settingsOf(host) };
    run.check('Real use of 0.0.8: two tasks, a page under review, Notify to-dos, Split View state and settings', created.every(item => item.ok) && review.ok && before.tasks.length >= 3 && before.reviews.length >= 1 && Array.isArray(before.todos) && before.split.ideaProperty === 'agent' && before.split.agentFolded === true && before.settings.textWidthDefault === 20 && before.settings.textWidthSliderLength === 180, { created: created.map(item => item.ok || item.message), review: review.ok || review.message, before });
    await quit(host);
    const filesBefore = await listing(built.vault, 'Orbit');
    const dataBefore = await listing(path.join(built.vault, '.obsidian', 'plugins'));

    const updated = install(path.join(TOOL_DIR, 'install.mjs'), built.vault, built.build);
    run.note(`this build installed over it by its install.mjs: ${updated.trim().split('\n').slice(-1)[0] || 'ok'}`);
    host = await launch(device(env, 'person', 0, built.vault), { shots }); hosts.push(host);
    const now = await personal(host);
    await sleep(4000);
    const guide = await host.eval(() => ({ open: Boolean(document.querySelector('.modal.orbit-personal-guide')), value: window.app.plugins.plugins['orbit-personal']?.settings?.guide ?? null }));
    const after = { tasks: await tasksOf(host), reviews: await reviewsOf(host), todos: await todosOf(host), split: await splitState(host), settings: await settingsOf(host) };
    run.check('This build starts over 0.0.8 with no problem reported', now.comments && now.state === 'ready' && !now.errors.length, now);
    run.check('Everything 0.0.8 wrote still reads: tasks, the page under review, Notify to-dos, Split View state and settings', JSON.stringify(after.tasks) === JSON.stringify(before.tasks) && JSON.stringify(after.reviews) === JSON.stringify(before.reviews) && Array.isArray(before.todos) && JSON.stringify(after.todos) === JSON.stringify(before.todos) && after.split.ideaProperty === 'agent' && after.split.agentFolded === true && after.settings.textWidthDefault === 20 && after.settings.textWidthSliderLength === 180, { before, after });
    run.check('The guide does not interrupt an update and records that the vault held Orbit in Obsidian Personal before', !guide.open && guide.value === 'existing', guide);

    const filesAfter = await listing(built.vault, 'Orbit');
    const changed = Object.keys(filesBefore).filter(rel => filesAfter[rel] !== filesBefore[rel]);
    const added = Object.keys(filesAfter).filter(rel => !(rel in filesBefore));
    run.check('The store layout is unchanged: the marker is the same, every file of 0.0.8 is still there, and the update itself added nothing', filesAfter['Orbit/store.json'] === filesBefore['Orbit/store.json'] && Object.keys(filesBefore).every(rel => rel in filesAfter) && added.length === 0, { changed, added, marker: filesAfter['Orbit/store.json'] });
    if (changed.length) run.note(`files of 0.0.8 that the first start of this build rewrote: ${changed.join(', ')}`);

    await host.eval(async () => { await window.app.workspace.getLeaf(false).openFile(window.app.vault.getAbstractFileByPath('Notes/Plan.md')); return true; });
    await host.eval(() => window.app.commands.executeCommandById('orbit-personal:show-history'));
    const history = await host.waitFor(() => window.app.workspace.getLeavesOfType('orbit-changes').length > 0, [], { timeout: 15000, label: 'the history page' }).then(() => true, error => error.message);
    run.check('The history page opens for a note of the updated vault', history === true, history);
    const posted = await request(host, { operation: 'comment.post', path: 'Notes/Plan.md', selector: { quote: 'Second paragraph about the timeline.' }, text: 'Is the timeline final?', agent: AGENT });
    await host.eval(async () => { await window.app.workspace.getLeaf(false).openFile(window.app.vault.getAbstractFileByPath('Notes/Plan.md')); return true; });
    const card = await host.waitFor(() => [...document.querySelectorAll('.orbit-comments-note')].some(note => note.textContent.includes('Is the timeline final?')), [], { timeout: 15000, label: "the comment's card" }).then(() => true, error => error.message);
    const commentFiles = Object.keys(await listing(built.vault, 'Orbit')).filter(rel => rel.startsWith('Orbit/data/comments/'));
    run.check('Comments work in the updated vault: an agent comments, the margin shows it, one file under Orbit/data/comments', posted.ok && card === true && commentFiles.length === 1, { posted: posted.ok || posted.message, card, commentFiles });
    const errorsNew = host.consoleErrors.filter(text => /orbit|comment/i.test(text));
    run.check('No console error of Orbit with this build', errorsNew.length === 0, errorsNew.slice(0, 5));
    await quit(host);

    const back = install(path.join(built.old, 'install.mjs'), built.vault);
    run.note(`0.0.8 installed again by its install.mjs: ${back.trim().split('\n').slice(-1)[0] || 'ok'}`);
    host = await launch(device(env, 'person', 0, built.vault), { shots }); hosts.push(host);
    const again = await personal(host);
    await sleep(2500);
    const tasksAgain = await tasksOf(host);
    const commentsKept = Object.keys(await listing(built.vault, 'Orbit')).filter(rel => rel.startsWith('Orbit/data/comments/'));
    const errorsOld = host.consoleErrors.filter(text => /orbit/i.test(text));
    run.check('Going back to 0.0.8 still starts: its tasks read, it reports no problem and leaves Orbit/data/comments alone', again.version === '0.0.8' && !again.comments && again.state === 'ready' && !again.errors.length && JSON.stringify(tasksAgain) === JSON.stringify(before.tasks) && commentsKept.length === 1 && errorsOld.length === 0, { again, tasksAgain, commentsKept, errorsOld: errorsOld.slice(0, 5) });
    results.dataBefore = Object.keys(dataBefore);
  } finally {
    for (const host of [...hosts]) await quit(host);
  }
}
