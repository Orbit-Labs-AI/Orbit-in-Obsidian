// Infrastructure smoke check: two devices of two members start isolated, load the suite, and one Orbit Sync cycle on
// the maintainer pushes a note that the member's cycle pulls, with the maintainer's Git identity on the commit.
import { syncNow, writeNote, readNote, log, actor, readDisk } from '../lib.mjs';

export default {
  name: 'smoke', title: 'Two isolated devices: plugins load, one sync cycle pushes, the other pulls', devices: ['maint', 'bob1'], timeout: 180000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1, rel = '项目/示例项目/E2E smoke.md', text = `# E2E smoke\n\nWritten by maint at ${new Date().toISOString()}.\n`;
    ctx.check('maint actor is maint', (await actor(maint)) === 'maint', await actor(maint));
    ctx.check('bob1 actor is bob', (await actor(bob)) === 'bob', await actor(bob));
    const loaded = await bob.eval(ids => ids.filter(id => window.app.plugins.plugins[id]), ['orbit-identity', 'orbit-board', 'orbit-decisions', 'orbit-comments', 'orbit-notify', 'orbit-sync', 'orbit-split-explorer']);
    ctx.check('all seven plugins loaded on bob1', loaded.length === 7, loaded.join(', '));
    await writeNote(maint, rel, text);
    const pushed = await syncNow(maint);
    ctx.check('maint cycle ends synced with nothing unpushed', pushed?.state === 'synced' && !pushed.unpushed, { state: pushed?.state, unpushed: pushed?.unpushed, message: pushed?.message });
    const pulled = await syncNow(bob);
    ctx.check('bob1 cycle ends synced', pulled?.state === 'synced', { state: pulled?.state, message: pulled?.message });
    ctx.check('bob1 vault has the note with the same text', (await readNote(bob, rel)) === text && (await readDisk(ctx.device('bob1'), rel)) === text);
    const commit = (await log(ctx.device('bob1'), 'HEAD', 200)).find(c => c.subject.startsWith('docs(sync):') && c.email === 'maint@users.noreply.github.com');
    ctx.check('the commit carries maint\'s noreply identity and the sync title', Boolean(commit), commit ? `${commit.sha.slice(0, 8)} ${commit.author} <${commit.email}> ${commit.subject}` : 'none');
    const banners = await bob.eval(() => typeof window.__e2eBanners);
    ctx.check('native banners are stubbed on bob1', banners === 'object', banners);
    await ctx.shot(bob, 'after-pull');
  },
};
