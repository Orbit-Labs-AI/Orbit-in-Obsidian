import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { writeNotes, device, launch, sleep, TOOL_DIR } from '../harness.mjs';

const AGENT = Object.freeze({ harness: 'Claude Code', model: 'Opus 5.5' });
const TOMORROW = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const NOTES = Object.freeze({
  'Notes/Plan.md': '# Plan\n\nFirst paragraph about the budget.\n\nSecond paragraph about the timeline.\n',
  'Notes/Draft.md': '# Draft\n\nA page an agent wrote.\n',
  'Notes/Read.md': '# Read\n\nA page the person has approved.\n',
  'Notes/Errands.md': '# Errands\n\n- [ ] Call the bank\n- [x] Post the letter\n',
  'Notes/Week.md': '# Week\n\nWhat happened.\n',
  'Inbox/Idea.md': '# Idea\n\nSomething to keep.\n',
  'Inbox/Trip.md': '# Trip\n\nOver, see [[Plan]].\n',
});

function lastRelease() {
  const folder = process.env.ORBIT_PERSONAL_OLD || '';
  if (!folder || !existsSync(path.join(folder, 'install.mjs')) || !existsSync(path.join(folder, 'dist', 'suite.json'))) throw new Error('Set ORBIT_PERSONAL_OLD to the unpacked folder of the last release of Orbit Personal (it holds install.mjs and dist/).');
  return { folder, version: JSON.parse(readFileSync(path.join(folder, 'dist', 'suite.json'), 'utf8')).version };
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
  const old = lastRelease(), vault = path.join(env, 'update', 'Update Vault');
  await mkdir(path.join(vault, '.obsidian'), { recursive: true });
  await writeFile(path.join(vault, '.obsidian', 'app.json'), `${JSON.stringify({ trashOption: 'local', promptDelete: false, nativeMenus: false }, null, 2)}\n`);
  await writeNotes(vault, NOTES);
  install(path.join(old.folder, 'install.mjs'), vault);
  return { vault, build, old };
}

const ask = (host, payload, plugin = 'orbit-personal') => host.eval(async (input, id) => {
  const { api } = window.app.plugins.plugins[id];
  try { return { ok: true, result: await api.request(input) }; } catch (error) { return { ok: false, code: error.code || '', message: error.message }; }
}, payload, plugin);
const state = host => host.eval(() => {
  const plugin = window.app.plugins.plugins['orbit-personal'], status = plugin?.api?.status?.() || {};
  return { version: plugin?.manifest?.version || '', state: status.state || '', message: status.message || '', problems: plugin?.problems?.() || [] };
});
const everything = host => host.eval(async () => {
  const plugins = window.app.plugins.plugins, personal = plugins['orbit-personal'], notify = plugins['orbit-notify'], split = plugins['orbit-split-explorer'];
  const file = name => window.app.vault.getAbstractFileByPath(name), { rows } = await notify.snapshot(), threads = await personal.api.request({ operation: 'comment.threads', path: 'Notes/Plan.md' });
  const settings = personal.settings, open = (notify.todoList(rows)?.open || []).map(row => [row.kind, row.title || row.path || ''].join(':')).sort();
  const notices = await notify.api.request({ operation: 'notify.list' });
  return {
    tasks: personal.api.list('task').map(({ values, archived }) => [values.title, values.status, values.due || '', values.note || '', Boolean(values.archived ?? archived)].join('|')).sort(),
    choices: personal.api.list('choice').map(choice => [choice.title, choice.status, (choice.options || []).map(option => option.label).join('/')].join('|')).sort(),
    comments: (threads.threads || threads.items || threads).map(thread => JSON.stringify([thread.path || thread.document?.path || '', thread.resolved ?? thread.state ?? '', thread.quote || thread.anchor?.quote || ''])).sort(),
    reviews: personal.api.reviews.list().map(row => [row.path, row.state].join('|')).sort(),
    notices: (notices.items || notices.notices || notices.rows || notices).map(item => item.summary || item.text || item.title || '').sort(), open,
    split: { folded: split.agentFolded, idea: split.classifier.sectionOf(file('Inbox/Idea.md')), week: split.classifier.kindOf(file('Notes/Week.md')) },
    settings: { width: settings.textWidthDefault, slider: settings.textWidthSliderLength, language: settings.language },
  };
});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const differ = (a, b) => Object.fromEntries(Object.keys(a).filter(key => !same(a[key], b[key])).map(key => [key, { before: a[key], after: b[key] }]));

export async function run(env, built, run, results) {
  const { vault, old } = built, hosts = [], shots = path.join(env, 'results', 'shots');
  results.teardown = [];
  const start = async () => { const host = await launch(device(env, 'person', 0, vault), { shots }); hosts.push(host); await sleep(3000); return host; };
  const quit = async host => { results.teardown.push(await host.quit().catch(error => ({ name: host.name, error: error.message, gone: false }))); hosts.splice(hosts.indexOf(host), 1); };
  const errorsOf = host => host.consoleErrors.filter(text => /orbit/i.test(text));
  try {
    let host = await start();
    const first = await state(host);
    run.check(`The released ${old.version} starts in the test vault`, first.version === old.version && first.state === 'ready', first);

    const done = [
      await ask(host, { operation: 'task.create', values: { title: 'Pay the rent', due: TOMORROW } }),
      await ask(host, { operation: 'task.create', values: { title: 'Read the paper', note: 'Notes/Plan.md' } }),
      await ask(host, { operation: 'task.create', values: { title: 'Pack the bags', note: 'Inbox/Trip.md' } }),
      await ask(host, { operation: 'choice.create', title: 'Train or plane', options: [{ id: 'train', label: 'Train' }, { id: 'plane', label: 'Plane' }], links: { notes: ['Notes/Plan.md'] } }),
      await ask(host, { operation: 'comment.post', path: 'Notes/Plan.md', selector: { quote: 'Second paragraph about the timeline.' }, text: 'Is the timeline final?', agent: AGENT }),
      await ask(host, { operation: 'review.request', path: 'Notes/Draft.md' }),
      await ask(host, { operation: 'review.request', path: 'Notes/Read.md' }),
      await ask(host, { operation: 'notify.review', summary: 'The draft is ready.', paths: ['Notes/Draft.md'], key: 'draft', agent: AGENT }, 'orbit-notify'),
      await ask(host, { operation: 'lifecycle.archive', paths: ['Inbox/Trip.md'] }),
    ];
    await sleep(1500);
    done.push(await ask(host, { operation: 'review.approve', path: 'Notes/Read.md' }));
    await host.eval(() => { document.querySelector('.modal.orbit-personal-guide [data-action="close"]')?.click(); return true; });
    await host.eval(async () => {
      const personal = window.app.plugins.plugins['orbit-personal'], split = window.app.plugins.plugins['orbit-split-explorer'], file = name => window.app.vault.getAbstractFileByPath(name);
      await personal.updateSettings({ textWidthDefault: 20, textWidthSliderLength: 180 });
      split.setAgentFolded(true);
      await split.moveItems([file('Inbox/Idea.md')], 'agent');
      await split.markItems([file('Notes/Week.md')], 'record', true);
      return true;
    });
    await sleep(3000);
    const before = await everything(host);
    run.check(`A person and an agent work with ${old.version}: tasks, a choice, a comment, reviews, a notice, an archived page, a log, settings`, done.every(answer => answer.ok) && before.tasks.length >= 3 && before.choices.length === 1 && before.comments.length === 1 && before.notices.length === 1 && before.split.idea === 'agent' && before.split.week === 'record', { refused: done.filter(answer => !answer.ok), before });
    await quit(host);
    const filesBefore = await listing(vault, 'Orbit'), pluginData = Object.keys(await listing(path.join(vault, '.obsidian', 'plugins'))).filter(name => !/\/(?:main\.js|manifest\.json|styles\.css)$/.test(name));

    install(path.join(TOOL_DIR, 'install.mjs'), vault, built.build);
    const pluginDataNow = Object.keys(await listing(path.join(vault, '.obsidian', 'plugins')));
    run.check('The installer keeps every file that the plugins wrote, and leaves nothing of its own behind', pluginData.every(name => pluginDataNow.includes(name)) && !(await readdir(path.join(vault, '.obsidian'))).some(name => name.startsWith('.orbit-')), pluginData);
    host = await start();
    const now = await state(host), after = await everything(host), wanted = JSON.parse(readFileSync(path.join(TOOL_DIR, 'suite.json'), 'utf8')).version;
    run.check(`This build starts over ${old.version} and reports no problem`, now.version === wanted && now.state === 'ready' && now.problems.length === 0, now);
    run.check('Everything is there as before: tasks, choice, comment, reviews, notice, to-dos, sections, log and settings', same(before, after), differ(before, after));
    const guide = await host.eval(() => Boolean(document.querySelector('.modal.orbit-personal-guide')));
    run.check('The guide does not interrupt an update', !guide, guide);
    const filesAfter = await listing(vault, 'Orbit');
    run.check('No record is lost or rewritten: every file is still there, and those of tasks, choices and comments are the same', Object.keys(filesBefore).every(name => name in filesAfter && (!/^Orbit\/data\/(?:tasks|choices|comments)\//.test(name) || filesBefore[name] === filesAfter[name])), Object.keys(filesBefore).filter(name => filesBefore[name] !== filesAfter[name]));

    const restored = await ask(host, { operation: 'lifecycle.restore', path: Object.keys(await listing(vault, 'Archive')).find(name => name.endsWith('Trip.md')) || '' });
    await sleep(1500);
    const trip = await host.eval(() => window.app.plugins.plugins['orbit-personal'].api.list('task').find(task => task.values.title === 'Pack the bags')?.values);
    run.check('A page that the last release archived comes back with its task', restored.ok && existsSync(path.join(vault, 'Inbox', 'Trip.md')) && trip && !trip.archived && trip.note === 'Inbox/Trip.md', { restored: restored.ok || restored.message, trip });
    const parent = (await ask(host, { operation: 'task.create', values: { title: 'Move house' } })).result, child = await ask(host, { operation: 'task.create', values: { title: 'Pack the books', parentId: parent?.id } });
    const changed = await ask(host, { operation: 'task.toggle', id: parent?.id, expectedHeads: parent?.heads });
    run.check('New work goes on: a task, its subtask, a tick', child.ok && child.result.values.parentId === parent.id && changed.ok, { child: child.ok || child.message, changed: changed.ok || changed.message });
    run.check('No console error of Orbit with this build', errorsOf(host).length === 0, errorsOf(host).slice(0, 5));
    const latest = await everything(host);
    await quit(host);

    install(path.join(old.folder, 'install.mjs'), vault);
    host = await start();
    const again = await state(host), back = await everything(host).catch(error => ({ error: error.message }));
    run.check(`A device that still runs ${old.version} reads what this build wrote: tasks, choice, comment and reviews`, again.version === old.version && again.state === 'ready' && ['tasks', 'choices', 'comments', 'reviews'].every(key => same(latest[key], back[key])), back.error || differ(latest, back));
  } finally {
    for (const host of [...hosts]) await quit(host);
  }
}
