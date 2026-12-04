import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { git, writeNotes, installBuild, device, launch, viewport, theme, axTree, sleep } from '../harness.mjs';

const DAY = 86400000, START = Date.UTC(2026, 9, 20, 9, 0, 0);
const at = days => new Date(START + days * DAY).toISOString();
const commit = (repo, message, days) => git(repo, ['commit', '-q', '-m', message], { GIT_AUTHOR_DATE: at(days), GIT_COMMITTER_DATE: at(days) });

export async function prepare(env, build) {
  const repo = path.join(env, 'repo'), vault = path.join(repo, 'Vault');
  await mkdir(vault, { recursive: true });
  git(repo, ['init', '-q', '-b', 'main']);
  await writeNotes(repo, { 'README.md': '# Repository around the vault\n', '.gitignore': 'Vault/.obsidian/\nVault/Ignored.md\nVault/Orbit/\n' });
  git(repo, ['add', 'README.md', '.gitignore']); commit(repo, 'Repository', 0);
  await writeNotes(vault, { 'Notes/计划.md': '# 计划\n\n第一段。\n' });
  git(repo, ['add', 'Vault/Notes/计划.md']); commit(repo, 'Plan created', 1);
  await writeNotes(vault, { 'Notes/计划.md': '# 计划\n\n第一段。\n\n第二段：预算与时间表。\n' });
  git(repo, ['add', 'Vault/Notes/计划.md']); commit(repo, 'Plan budget', 3);
  git(repo, ['mv', 'Vault/Notes/计划.md', 'Vault/Notes/Plan.md']); commit(repo, 'Plan renamed', 5);
  await writeNotes(vault, { 'Notes/Plan.md': '# 计划\n\n第一段。\n\n第二段：预算与时间表。\n\n## Risks\n\n- Late delivery\n' });
  git(repo, ['add', 'Vault/Notes/Plan.md']); commit(repo, 'Plan risks', 8);
  await writeNotes(vault, { 'Ignored.md': '# Ignored\n\nGit ignores this note.\n', 'Notes/Fresh.md': '# Fresh\n\nNever committed.\n' });
  await installBuild(vault, build);
  const plain = path.join(env, 'plain', 'Plain Vault');
  await mkdir(plain, { recursive: true });
  await writeNotes(plain, { 'Journal/Day.md': '# Day\n\nMorning notes.\n' });
  await installBuild(plain, build);
  return { repo, vault, plain };
}

async function recoveryOff(host) {
  return host.eval(async () => {
    const plugins = window.app.internalPlugins, item = plugins.getPluginById('file-recovery');
    if (plugins.getEnabledPluginById('file-recovery')) await item?.disable?.(true);
    return !plugins.getEnabledPluginById('file-recovery');
  });
}

async function openHistory(host, file) {
  await host.eval(async target => {
    const item = window.app.vault.getAbstractFileByPath(target);
    await window.app.workspace.getLeaf(false).openFile(item);
    window.app.commands.executeCommandById('orbit-personal:show-history');
    return true;
  }, file);
  return host.waitFor(target => {
    const leaf = window.app.workspace.getLeavesOfType('orbit-changes').find(item => item.view?.path === target);
    const view = leaf?.view;
    return view && Array.isArray(view.all) ? { count: view.all.length, editors: view.all.map(change => change.editor), state: view.historyState, notes: view.historyNotes } : false;
  }, [file], { timeout: 30000, label: `history of ${file}` });
}

export async function run(env, built, run, results) {
  const shots = path.join(env, 'results', 'shots');
  const gitDevice = device(env, 'git', 0, built.vault), plainDevice = device(env, 'plain', 1, built.plain);
  const hosts = [];
  try {
    const host = await launch(gitDevice, { shots }); hosts.push(host);
    run.check('File recovery is off for the Git checks (it snapshots a note when it opens)', await recoveryOff(host));
    const history = await openHistory(host, 'Notes/Plan.md');
    run.check('Git: every commit that changed the note is a version of its history, renames followed', history.count === 4 && history.editors.every(editor => editor === 'git'), history);
    const detail = await host.eval(() => {
      const view = window.app.workspace.getLeavesOfType('orbit-changes')[0].view;
      return { paths: view.all.map(change => [change.path, change.oldPath, change.base.slice(0, 10), change.head.slice(0, 10)]), rows: view.rail.querySelectorAll('.orbit-changes-node-row').length,
        lanes: [...view.rail.querySelectorAll('.orbit-history-source')].map(node => node.dataset.source), title: document.querySelector('.orbit-changes-view .orbit-changes-title')?.textContent };
    });
    run.check('Git: the rename is followed to the note\'s earlier name', detail.paths.some(([p, old]) => p === 'Notes/Plan.md' && old === 'Notes/计划.md') && detail.paths.at(-1)[0] === 'Notes/计划.md', detail.paths);
    run.check('Git: each version shows the Git lane', detail.lanes.length >= 4 && detail.lanes.every(lane => lane === 'git'), detail.lanes);
    await host.eval(async () => { const file = window.app.vault.getAbstractFileByPath('Notes/Plan.md'); await window.app.vault.modify(file, (await window.app.vault.read(file)) + '\nNot committed yet.\n'); return true; });
    const working = await host.waitFor(() => { const view = window.app.workspace.getLeavesOfType('orbit-changes')[0].view; return view.all?.[0]?.editor === 'working' ? view.all.map(change => change.editor) : false; }, [], { timeout: 20000, label: 'entry Not committed' });
    run.check('Git: a saved change that is not committed is its own entry at the top', working[0] === 'working' && working.length === 5, working);
    await host.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-changes')[0].view; view.pick(`${view.all[0].base}:${view.all[0].head}:${view.all[0].path}`); return true; });
    const diff = await host.waitFor(() => { const pane = document.querySelector('.orbit-changes-view .orbit-changes-diff'); const added = [...(pane?.querySelectorAll('.orbit-changes-line.is-added, .orbit-changes-half.is-added') || [])].map(node => node.textContent); return added.some(text => text.includes('Not committed yet.')) ? added : false; }, [], { timeout: 15000, label: 'diff of the change Not committed' }).catch(error => [error.message]);
    run.check('Git: the diff of the entry shows the uncommitted line as added', diff.some(text => text.includes('Not committed yet.')), diff);
    const counts = await host.waitFor(() => { const row = [...document.querySelectorAll('.orbit-changes-view .orbit-changes-node-row')].find(item => item.dataset.editor === 'working'); return row?.querySelector('.orbit-changes-stats .is-added')?.textContent || false; }, [], { timeout: 10000, label: 'counts of the row Not committed' }).catch(error => error.message);
    run.check('The row Not committed shows its counts, also while it is the only change since the last look', counts === '+1', counts);
    for (const [width, label] of [[1440, 'wide'], [820, 'narrow']]) for (const dark of [false, true]) {
      await viewport(host, width); await theme(host, dark);
      await run.shot(host, `history-git-${label}-${dark ? 'dark' : 'light'}`);
    }
    await theme(host, false); await host.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    const ax = await axTree(host, '.orbit-changes-view');
    run.check('The history page has a named list of versions with options and named controls', ax.some(item => item.role === 'listbox' && item.name) && ax.filter(item => item.role === 'option').length >= 4 && ax.filter(item => item.role === 'button' && item.name).length >= 3, ax.slice(0, 40));
    results.ax = ax;
    const highlighted = await host.eval(async () => window.app.workspace.getLeavesOfType('orbit-changes')[0].view.highlight());
    run.check('Highlight in the note reads the change through the source and marks it in the note', highlighted === true, highlighted);
    const ignored = await openHistory(host, 'Ignored.md');
    run.check('Git: a note that Git ignores shows that state, not an error', ignored.count === 0 && ignored.state?.git === 'ignored', ignored);
    const reasons = await host.eval(() => [...document.querySelectorAll('.orbit-changes-view .orbit-history-reason')].map(node => node.textContent));
    run.check('The empty page lists what would give the note a history', reasons.length >= 1, reasons);
    await run.shot(host, 'history-ignored-light');
    const fresh = await openHistory(host, 'Notes/Fresh.md');
    run.check('Git: a note that no commit holds shows its whole text as Not committed', fresh.count === 1 && fresh.editors[0] === 'working', fresh);
    const recovery = await host.eval(async () => {
      const plugins = window.app.internalPlugins, item = plugins.getPluginById('file-recovery');
      if (!plugins.getEnabledPluginById('file-recovery')) { await item?.enable?.(true); await new Promise(resolve => setTimeout(resolve, 800)); }
      const instance = plugins.getEnabledPluginById('file-recovery');
      if (!instance?.db || typeof instance.forceAdd !== 'function') return { ok: false, has: Boolean(instance), db: Boolean(instance?.db) };
      await instance.forceAdd('Notes/Fresh.md', '# Fresh\n\nFirst snapshot.\n');
      await new Promise(resolve => setTimeout(resolve, 20));
      await instance.forceAdd('Notes/Fresh.md', '# Fresh\n\nFirst snapshot.\n\nSecond snapshot.\n');
      return { ok: true };
    });
    run.check('File recovery is on in the test host and takes snapshots through its own method', recovery.ok, recovery);
    await host.eval(() => { window.app.workspace.detachLeavesOfType('orbit-changes'); return true; });
    const withRecovery = await openHistory(host, 'Notes/Fresh.md');
    run.check('File recovery: this device\'s snapshots are versions of the timeline with their own lane', withRecovery.editors.filter(editor => editor === 'recovery').length >= 1 && withRecovery.editors.includes('working'), withRecovery);
    const plain = await launch(plainDevice, { shots }); hosts.push(plain);
    await recoveryOff(plain);
    const syncInterface = await plain.eval(() => {
      const item = window.app.internalPlugins.getPluginById('sync'), instance = item?.instance;
      return { present: Boolean(instance), methods: ['getRemoteVaultId', 'getHistory', 'getContentForVersion'].map(name => [name, typeof instance?.[name]]) };
    });
    run.check('Obsidian Sync\'s core plugin in this Obsidian has the three methods the adapter uses', syncInterface.present && syncInterface.methods.every(([, type]) => type === 'function'), syncInterface);
    const none = await openHistory(plain, 'Journal/Day.md');
    run.check('No repository: the page says what would give the note a history', none.count === 0 && none.state?.git === 'no-repository' && ['absent', 'not-connected'].includes(none.state?.sync), none);
    await run.shot(plain, 'history-empty-light');
    await plain.eval(() => {
      const enc = text => new TextEncoder().encode(text).buffer, calls = [];
      const pages = {
        'Journal/Day.md|null': { items: [{ uid: 'v4', ts: Date.UTC(2026, 10, 3, 10), path: 'Journal/Day.md', size: 40, device: 'Laptop' }, { uid: 'v3', ts: Date.UTC(2026, 10, 2, 10), path: 'Journal/Day.md', relatedpath: 'Journal/Draft.md', size: 30 }], more: false },
        'Journal/Draft.md|v3': { items: [{ uid: 'v2', ts: Date.UTC(2026, 10, 1, 10), path: 'Journal/Draft.md', size: 30 }, { uid: 'v1', ts: Date.UTC(2026, 9, 30, 10), path: 'Journal/Draft.md', size: 10 }], more: false },
      };
      const texts = { v1: '# Day\n', v2: '# Day\n\nMorning.\n', v4: '# Day\n\nMorning notes.\n' };
      const stub = { getRemoteVaultId: () => 'remote-vault', async getHistory(path, last) { calls.push([path, last]); return pages[`${path}|${last}`] || { items: [], more: false }; }, async getContentForVersion(uid) { calls.push(['content', uid]); return enc(texts[uid]); } };
      const plugins = window.app.internalPlugins, original = plugins.getEnabledPluginById.bind(plugins);
      plugins.getEnabledPluginById = id => (id === 'sync' ? stub : original(id));
      window.__syncCalls = calls;
      window.app.workspace.detachLeavesOfType('orbit-changes');
      return true;
    });
    const synced = await openHistory(plain, 'Journal/Day.md');
    const syncCalls = await plain.eval(() => window.__syncCalls.filter(call => call[0] !== 'content'));
    run.check('Obsidian Sync (stub of the found interface): versions in one timeline, paged and followed across a rename like Obsidian\'s own history', synced.editors.filter(editor => editor === 'sync').length === 3 && JSON.stringify(syncCalls) === JSON.stringify([['Journal/Day.md', null], ['Journal/Draft.md', 'v3']]), { synced, syncCalls });
    await plain.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-changes')[0].view; const top = view.all[0]; view.pick(`${top.base}:${top.head}:${top.path}`); return true; });
    const syncDiff = await plain.waitFor(() => { const added = [...document.querySelectorAll('.orbit-changes-view .orbit-changes-diff .is-added')].map(node => node.textContent); return added.length ? added : false; }, [], { timeout: 15000, label: 'diff of a Sync version' });
    const contentCalls = await plain.eval(() => window.__syncCalls.filter(call => call[0] === 'content').map(call => call[1]));
    run.check('Obsidian Sync: a version\'s text is read only when the page shows it', syncDiff.some(text => text.includes('Morning notes.')) && contentCalls.length <= 4, { syncDiff, contentCalls });
    await run.shot(plain, 'history-sync-light');
    await plain.eval(() => { window.app.workspace.detachLeavesOfType('orbit-changes'); const plugins = window.app.internalPlugins; const stub = plugins.getEnabledPluginById('sync'); delete stub.getContentForVersion; return true; });
    const unsupported = await openHistory(plain, 'Journal/Day.md');
    run.check('Obsidian Sync without one of its methods fails closed to its own state', unsupported.state?.sync === 'unsupported', unsupported);
    const errors = hosts.flatMap(item => item.consoleErrors.map(text => `${item.name}: ${text}`)).filter(text => /orbit|changes|history/i.test(text));
    run.check('No console error of Orbit during the scenario', errors.length === 0, errors.slice(0, 5));
  } finally {
    results.teardown = [];
    for (const host of hosts) results.teardown.push(await host.quit().catch(error => ({ name: host.name, error: error.message, gone: false })));
  }
}
