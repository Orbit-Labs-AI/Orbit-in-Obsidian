import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { git, writeNotes, installBuild, device, launch, sleep } from '../harness.mjs';

const NOTE = 'Notes/Roadmap.md';
const REF_NOTE = 'Notes/Index.md';
const ASSET = 'Assets/diagram.png';
const PASSAGE = 'The solo workspace keeps structured tasks, choices and lifecycle records inside one Orbit folder.';
const REWRITTEN = 'The single-user workspace keeps structured tasks, choice logs and lifecycle records inside one Orbit folder today.';
const AGENT = Object.freeze({ harness: 'Claude Code', model: 'Opus 5.5' });

export async function prepare(env, build) {
  const plainVault = path.join(env, 'journey-plain');
  await mkdir(path.join(plainVault, 'Assets'), { recursive: true });
  await writeNotes(plainVault, {
    [NOTE]: `# Roadmap\n\n${PASSAGE}\n\n![[Assets/diagram.png]]\n`,
    [REF_NOTE]: '# Index\n\nSee [[Notes/Roadmap|Roadmap]].\n',
  });
  await writeFile(path.join(plainVault, ASSET), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  await installBuild(plainVault, build);

  const gitRepo = path.join(env, 'journey-git-repo');
  const gitVault = path.join(gitRepo, 'Vault');
  await mkdir(gitVault, { recursive: true });
  git(gitRepo, ['init', '-q', '-b', 'main']);
  await writeNotes(gitRepo, { '.gitignore': 'Vault/.obsidian/\nVault/Orbit/\n' });
  git(gitRepo, ['add', '.gitignore']);
  git(gitRepo, ['commit', '-q', '-m', 'init']);
  await writeNotes(gitVault, { [NOTE]: `# Roadmap\n\n${PASSAGE}\n\nEnd.\n` });
  git(gitRepo, ['add', `Vault/${NOTE}`]);
  git(gitRepo, ['commit', '-q', '-m', 'add roadmap']);
  await installBuild(gitVault, build);

  return { plainVault, gitRepo, gitVault };
}

const request = (host, payload) => host.eval(async input => {
  try { return { ok: true, result: await window.app.plugins.plugins['orbit-personal'].api.request(input) }; }
  catch (error) { return { ok: false, error: error.message }; }
}, payload);

export async function run(env, built, run, results) {
  const shots = path.join(env, 'results', 'shots'), hosts = [];
  try {
    const plain = await launch(device(env, 'journey-plain', 0, built.plainVault), { shots });
    hosts.push(plain);
    await plain.waitFor(async () => Boolean(window.app.plugins.plugins['orbit-personal']?.api?.ready?.()), [], { timeout: 30000, label: 'personal ready' });

    const createdTask = await request(plain, { operation: 'task.create', values: { title: 'Verify Task DB', due: '2026-12-05', note: NOTE } });
    const taskFiles = await plain.eval(async () => {
      const adapter = window.app.vault.adapter;
      if (!await adapter.exists('Orbit/data/tasks')) return [];
      const top = await adapter.list('Orbit/data/tasks');
      const out = [];
      for (const f of top.folders || []) out.push(...((await adapter.list(f)).files || []));
      return out;
    });
    run.check('Structured Task DB persists new task under Orbit/data/tasks without Git', createdTask.ok && taskFiles.some(f => f.endsWith('.jsonl')), { createdTask, taskFiles });

    const choice = await request(plain, { operation: 'choice.create', title: 'Keep single Orbit store', options: [{ id: 'orbit', label: 'Orbit/' }, { id: 'split', label: 'Split folders' }], links: { notes: [NOTE] }, revisitAt: '2026-12-05' });
    const concluded = choice.ok ? await request(plain, { operation: 'choice.conclude', id: choice.result.id, optionId: 'orbit', rationale: 'Single backup folder' }) : { ok: false };
    run.check('Choice Log creates and concludes a personal choice inside Orbit/data/choices', choice.ok && concluded.ok && concluded.result.status === 'settled', { choice, concluded });

    const routed = await plain.eval(async id => {
      const shared = window.app[Symbol.for('orbit.shared.v1')];
      if (!shared?.router?.open) return { ok: false, reason: 'no router' };
      const opened = await shared.router.open('board.openTask', { id });
      return { ok: Boolean(opened), routes: typeof shared.router.has === 'function' ? shared.router.has('board.openTask') : null };
    }, createdTask.ok ? createdTask.result.id : '');
    run.check('OrbitRouter opens task in Board Master-Detail view', routed.ok, routed);

    const commented = await request(plain, { operation: 'comment.post', path: NOTE, selector: { quote: PASSAGE }, text: 'Check milestone wording.', agent: AGENT });
    run.check('Comment attaches to note in non-Git vault', commented.ok && commented.result.anchor.status === 'attached', commented);

    const impact = await request(plain, { operation: 'lifecycle.impact', paths: [NOTE] });
    const archived = await request(plain, { operation: 'lifecycle.archive', paths: [NOTE] });
    const restored = archived.ok && archived.result.moves?.[0]?.to ? await request(plain, { operation: 'lifecycle.restore', path: archived.result.moves[0].to }) : { ok: false };
    const manifest = await request(plain, { operation: 'document.attachments' });
    run.check('Document lifecycle computes impact, archives/restores and indexes Orbit/data/attachments.json', impact.ok && archived.ok && restored.ok && manifest.ok && Array.isArray(manifest.result.assets), { impact, archived, restored, manifest });

    const notifyList = await request(plain, { operation: 'reminders.list' });
    const reminderRows = Array.isArray(notifyList.result) ? notifyList.result : notifyList.result?.items || [];
    const hasDueTask = reminderRows.some(r => r.kind === 'task' && r.targetId === createdTask.result?.id);
    const hasChoiceRevisit = reminderRows.some(r => r.kind === 'choice' && r.targetId === choice.result?.id);
    run.check('Reminders include due task and choice revisit items', notifyList.ok && hasDueTask && hasChoiceRevisit, { hasDueTask, hasChoiceRevisit, count: reminderRows.length });

    const pdfStandalone = await plain.eval(async () => {
      const mgr = window.app.plugins;
      await mgr.disablePlugin('orbit-personal');
      const pdf = mgr.plugins['orbit-pdf'];
      const hasExport = typeof pdf?.exportFile === 'function';
      await mgr.enablePlugin('orbit-personal');
      return { loaded: Boolean(pdf), hasExport };
    });
    run.check('Orbit PDF stays loaded and exportable without orbit-personal enabled (OC-25)', pdfStandalone.loaded && pdfStandalone.hasExport, pdfStandalone);

    const gitHost = await launch(device(env, 'journey-git', 1, built.gitVault), { shots });
    hosts.push(gitHost);
    await gitHost.waitFor(async () => Boolean(window.app.plugins.plugins['orbit-personal']?.api?.ready?.()), [], { timeout: 30000, label: 'git vault ready' });
    const gitComment = await request(gitHost, { operation: 'comment.post', path: NOTE, selector: { quote: PASSAGE }, text: 'Track rewrite.', agent: AGENT });
    await gitHost.eval(async (file, body) => { await window.app.vault.modify(window.app.vault.getAbstractFileByPath(file), body); }, NOTE, `# Roadmap\n\n${REWRITTEN}\n\nEnd.\n`);
    await sleep(400);
    git(built.gitRepo, ['add', `Vault/${NOTE}`]);
    git(built.gitRepo, ['commit', '-q', '-m', 'rewrite roadmap']);
    const tracked = await gitHost.waitFor(async id => {
      const thread = await window.app.plugins.plugins['orbit-personal'].api.comments.thread(id);
      return thread?.anchor?.follow?.state === 'followed' ? thread.anchor.follow : false;
    }, [gitComment.ok ? gitComment.result.id : ''], { timeout: 30000, label: 'comment followed rewrite' }).catch(error => ({ error: error.message }));
    run.check('Git vault tracks rewritten commented paragraph across history', tracked?.state === 'followed' && tracked?.changed === true, tracked);

    const errors = hosts.flatMap(item => item.consoleErrors.map(text => `${item.name}: ${text}`)).filter(text => /orbit|personal|board|notify|choice|lifecycle|pdf/i.test(text));
    run.check('No Orbit console errors across multi-hop Personal journey', errors.length === 0, errors.slice(0, 5));
  } finally {
    results.teardown = [];
    for (const host of hosts) results.teardown.push(await host.quit().catch(error => ({ name: host.name, error: error.message, gone: false })));
  }
}
