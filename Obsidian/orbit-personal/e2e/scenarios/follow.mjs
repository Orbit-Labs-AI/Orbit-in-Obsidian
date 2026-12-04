import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { git, writeNotes, installBuild, device, launch, sleep } from '../harness.mjs';

const DAY = 86400000, START = Date.UTC(2026, 10, 2, 9, 0, 0);
const at = days => new Date(START + days * DAY).toISOString();
const commit = (repo, message, days) => git(repo, ['commit', '-q', '-m', message], { GIT_AUTHOR_DATE: at(days), GIT_COMMITTER_DATE: at(days) });
const NOTE = 'Notes/Follow.md';
const PARAGRAPH = 'The quick brown fox jumps over the lazy dog near the river.';
const VERSIONS = Object.freeze([
  ['# Follow\n\nThe quick brown fox leaps over the sleepy dog near the river.\n\nEnd.\n', 'Follow rewritten', 3],
  ['# Follow\n\nA quick brown fox leaps over the sleepy old dog near the wide river.\n\nEnd.\n', 'Follow rewritten again', 4],
]);
const AGENT = Object.freeze({ harness: 'Claude Code', model: 'Opus 5.5' });

export async function prepare(env, build) {
  const repo = path.join(env, 'follow-repo'), vault = path.join(repo, 'Vault');
  await mkdir(vault, { recursive: true });
  git(repo, ['init', '-q', '-b', 'main']);
  await writeNotes(repo, { '.gitignore': 'Vault/.obsidian/\nVault/Orbit/\n' });
  git(repo, ['add', '.gitignore']); commit(repo, 'Repository', 0);
  await writeNotes(vault, { [NOTE]: `# Follow\n\n${PARAGRAPH}\n\nEnd.\n` });
  git(repo, ['add', `Vault/${NOTE}`]); commit(repo, 'Follow created', 1);
  await installBuild(vault, build);
  return { repo, vault };
}

const request = (host, payload) => host.eval(async input => {
  try { return { ok: true, result: await window.app.plugins.plugins['orbit-personal'].api.request(input) }; }
  catch (error) { return { ok: false, error: error.message }; }
}, payload);

export async function run(env, built, run, results) {
  const shots = path.join(env, 'results', 'shots'), hosts = [];
  try {
    const host = await launch(device(env, 'follow', 0, built.vault), { shots }); hosts.push(host);
    await host.waitFor(async () => { try { await window.app.plugins.plugins['orbit-personal'].api.comments.threads({}); return true; } catch { return false; } }, [], { timeout: 30000, label: 'comments ready' });
    const posted = await request(host, { operation: 'comment.post', path: NOTE, selector: { quote: PARAGRAPH }, text: 'Is this sentence final?', agent: AGENT });
    run.check('An agent comments on the paragraph of a committed note', posted.ok && posted.result.anchor.status === 'attached', posted.ok ? posted.result.anchor : posted);
    for (const [text, message, days] of VERSIONS) {
      await host.eval(async (file, body) => { await window.app.vault.modify(window.app.vault.getAbstractFileByPath(file), body); return true; }, NOTE, text);
      await sleep(500);
      git(built.repo, ['add', `Vault/${NOTE}`]); commit(built.repo, message, days);
    }
    const followed = await host.waitFor(async id => {
      const thread = await window.app.plugins.plugins['orbit-personal'].api.comments.thread(id), follow = thread.anchor?.follow;
      return follow && follow.state === 'followed' ? { status: thread.anchor.status, line: thread.anchor.startLine, state: follow.state, changed: follow.changed, rule: follow.rule, since: follow.since } : false;
    }, [posted.ok ? posted.result.id : ''], { timeout: 30000, label: 'the comment follows its paragraph' }).catch(error => ({ error: error.message }));
    run.check('A comment on a paragraph rewritten across two history versions stays on it and says that it changed', ['attached', 'moved'].includes(followed.status) && followed.line === 3 && followed.state === 'followed' && followed.changed === true, followed);
    const errors = hosts.flatMap(item => item.consoleErrors.map(text => `${item.name}: ${text}`)).filter(text => /orbit|comment|history|follow/i.test(text));
    run.check('No console error of Orbit during the scenario', errors.length === 0, errors.slice(0, 5));
  } finally {
    results.teardown = [];
    for (const host of hosts) results.teardown.push(await host.quit().catch(error => ({ name: host.name, error: error.message, gone: false })));
  }
}
