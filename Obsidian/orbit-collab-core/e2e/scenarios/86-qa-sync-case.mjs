import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { git as gitRaw, noreply } from '../env.mjs';
import { syncNow, readDisk, sleep, waitSynced } from '../lib.mjs';

const ORIGINAL = 'README.md', VARIANT = 'ReadMe.md';
const digest = text => createHash('sha256').update(text ?? '').digest('hex').slice(0, 16);
async function scratch(ctx, name) {
  const env = ctx.env, home = ctx.device('maint').home, dir = path.join(env.root, 'qa-sync-' + name);
  await gitRaw(env.root, ['clone', '-q', '--branch', 'collab', env.remote, dir], home);
  const run = (args, extra = {}) => gitRaw(dir, args, home, { GIT_AUTHOR_NAME: 'carol', GIT_AUTHOR_EMAIL: noreply('carol'), GIT_COMMITTER_NAME: 'carol', GIT_COMMITTER_EMAIL: noreply('carol'), ...extra });
  return { dir, run };
}

export default {
  name: 'qa-sync-case', fixture: 'teamhub', title: 'QA: a pulled commit that holds two spellings of one path (letter case) stops Orbit Sync with a clear status instead of overwriting the note', devices: ['maint'], timeout: 600000,
  async run(ctx) {
    const { maint } = ctx.hosts;
    await waitSynced(maint);
    const device = ctx.device('maint');
    const before = await readDisk(device, ORIGINAL);
    ctx.require(before !== null, 'the fixture has ' + ORIGINAL);
    const push = await ctx.step('another device pushes a second spelling of README.md with plain Git', async () => {
      const clone = await scratch(ctx, 'add');
      const content = '# 另一份说明\n\n只差大小写的第二个文件。\n';
      const file = path.join(clone.dir, 'qa-variant.txt');
      await writeFile(file, content);
      const sha = (await clone.run(['hash-object', '-w', 'qa-variant.txt'])).trim();
      await clone.run(['update-index', '--add', '--cacheinfo', '100644,' + sha + ',' + VARIANT]);
      await clone.run(['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'docs: a second spelling of the read-me']);
      const tree = (await clone.run(['ls-tree', '--name-only', 'HEAD'])).split('\n').filter(name => /^readme\.md$/i.test(name));
      await clone.run(['push', '-q', 'origin', 'collab']);
      return { tree };
    });
    ctx.check('the pushed commit holds both spellings', push.tree.length === 2, push.tree);
    ctx.defer(async () => {
      const clone = await scratch(ctx, 'cleanup');
      const names = (await clone.run(['ls-tree', '--name-only', 'HEAD'])).split('\n');
      if (names.includes(VARIANT)) {
        await clone.run(['rm', '-q', '--cached', '--', VARIANT]);
        await clone.run(['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'docs: remove the second spelling']);
        await clone.run(['push', '-q', 'origin', 'collab']);
      }
      await syncNow(maint);
      return true;
    });
    const status = await syncNow(maint, { tries: 1 });
    await sleep(2000);
    const after = await readDisk(device, ORIGINAL);
    const settled = await maint.eval(() => window.app.plugins.plugins['orbit-sync'].api.status());
    const bar = await maint.eval(() => { const node = document.querySelector('.status-bar .orbit-sync-status'); return node ? { text: node.textContent.trim(), label: node.getAttribute('aria-label') || '' } : null; });
    await ctx.shot(maint, 'after-case-pull');
    ctx.check('qa-sync: README.md on disk keeps its bytes after the pull', digest(after) === digest(before), { before: digest(before), after: digest(after), afterStart: (after || '').slice(0, 60) });
    const said = JSON.stringify([settled?.message, settled?.detail, bar]);
    ctx.check('qa-sync: Orbit Sync stops and its status names both spellings', settled?.state !== 'synced' && said.includes(VARIANT) && /README\.md/.test(said), { state: settled?.state, message: settled?.message, detail: settled?.detail, bar, first: status?.state });
    ctx.check('qa-sync: the status bar item tells a screen reader why nothing syncs', settled?.state !== 'synced' && /大小写|letter case|ReadMe\.md/i.test(bar?.label || ''), bar);
    const named = await maint.eval(async () => {
      const plugin = window.app.plugins.plugins['orbit-sync'];
      plugin.openPanel();
      await new Promise(resolve => setTimeout(resolve, 400));
      const panel = [...document.querySelectorAll('.modal.orbit-sync-panel')].pop();
      const text = panel ? panel.textContent : '';
      panel?.parentElement?.querySelector('.modal-close-button')?.click();
      document.querySelectorAll('.modal.orbit-sync-panel .modal-close-button').forEach(button => button.click());
      const status = await plugin.api.request({ operation: 'sync.status' });
      return { text, clashes: status.nameClashes || [] };
    });
    const both = text => typeof text === 'string' && text.includes(VARIANT) && text.includes(ORIGINAL);
    ctx.check('qa-33: the status bar item stays one short line and its label and tooltip name both spellings', both(bar?.label) && !both(bar?.text), bar);
    ctx.check('qa-33: the sync status view lists both names', both(named.text), named.text.slice(0, 600));
    ctx.check('qa-33: sync.status lists both names', both(JSON.stringify(named.clashes)), named.clashes);
    await ctx.step('the second spelling is removed with Git, and the device syncs again by itself', async () => {
      const clone = await scratch(ctx, 'remove');
      await clone.run(['rm', '-q', '--cached', '--', VARIANT]);
      await clone.run(['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'docs: remove the second spelling']);
      await clone.run(['push', '-q', 'origin', 'collab']);
      const back = await maint.waitFor(() => { const status = window.app.plugins.plugins['orbit-sync'].api.status(); return status.state === 'synced' ? status : null; }, [], { timeout: 120000, interval: 3000, label: 'synced again' }).then(value => value, () => null);
      const finalText = await readDisk(device, ORIGINAL);
      const stuck = back ? null : await maint.eval(() => { const status = window.app.plugins.plugins['orbit-sync'].api.status(); return { state: status.state, message: status.message, detail: status.detail, reason: status.reason, paused: status.paused, lastCycle: status.lastCycle, next: status.next }; });
      ctx.check('qa-27: Orbit Sync is synced again by itself within two minutes after the fix arrives', Boolean(back), back ? back.state : stuck);
      ctx.check('qa-sync: README.md ends with its original bytes', digest(finalText) === digest(before), { before: digest(before), after: digest(finalText) });
    });
  },
};
