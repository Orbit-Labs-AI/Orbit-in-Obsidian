import path from 'node:path';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { git as gitRaw, noreply } from '../env.mjs';
import { git, syncNow, readDisk, sleep, waitSynced } from '../lib.mjs';

const exec = promisify(execFile);
const SIGNERS = 'Tools/obsidian/allowed_signers', SETTINGS = 'Tools/obsidian/plugins/orbit-split-explorer.json', BUILD = '.obsidian/plugins/orbit-tweet-card/main.js';
const FORGED = { GIT_AUTHOR_NAME: 'maint', GIT_AUTHOR_EMAIL: noreply('maint'), GIT_COMMITTER_NAME: 'maint', GIT_COMMITTER_EMAIL: noreply('maint') };
const MARKER = 'window.__e2eForgedBuild = true;';

async function keyOf(ctx, name) {
  const dir = path.join(ctx.env.root, 'signing-keys');
  await mkdir(dir, { recursive: true });
  const key = path.join(dir, name + '_ed25519');
  await exec('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'e2e-' + name, '-f', key]);
  return { key, pub: (await readFile(key + '.pub', 'utf8')).trim() };
}
async function forge(ctx, name, files, { key = null } = {}) {
  const home = ctx.device('maint').home, dir = path.join(ctx.env.root, 'signing-' + name);
  await rm(dir, { recursive: true, force: true });
  await gitRaw(ctx.env.root, ['clone', '-q', '--branch', 'collab', ctx.env.remote, dir], home);
  const run = args => gitRaw(dir, args, home, FORGED);
  for (const [rel, content] of Object.entries(files)) {
    if (content === null) await run(['rm', '-q', '--', rel]);
    else { await mkdir(path.dirname(path.join(dir, ...rel.split('/'))), { recursive: true }); await writeFile(path.join(dir, ...rel.split('/')), content); await run(['add', '--', rel]); }
  }
  await run([...(key ? ['-c', 'gpg.format=ssh', '-c', 'user.signingkey=' + key] : ['-c', 'commit.gpgsign=false']), 'commit', '-q', ...(key ? ['-S'] : []), '-m', 'forged: ' + name]);
  await run(['push', '-q', 'origin', 'collab']);
  return (await run(['rev-parse', 'HEAD'])).trim();
}
const verdict = (ctx, allowed, rev) => gitRaw(ctx.env.root, ['--git-dir', ctx.env.remote, '-c', 'gpg.ssh.allowedSignersFile=' + allowed, 'log', '-1', '--format=%G?', rev], ctx.device('maint').home).then(out => out.trim());
const remoteHas = (ctx, rel) => gitRaw(ctx.env.root, ['--git-dir', ctx.env.remote, 'show', 'collab:' + rel], ctx.device('maint').home).then(text => text, () => null);
const lastTouch = (ctx, rel) => gitRaw(ctx.env.root, ['--git-dir', ctx.env.remote, 'log', '-1', '--format=%H', 'collab', '--', rel], ctx.device('maint').home).then(out => out.trim());
const remoteInfo = (ctx, allowed, rel) => gitRaw(ctx.env.root, ['--git-dir', ctx.env.remote, '-c', 'gpg.ssh.allowedSignersFile=' + allowed, 'log', '-1', '--format=%h|%an|%G?|%s', 'collab', '--', rel], ctx.device('maint').home).then(out => out.trim());
const trustOf = (host, rel) => host.eval(async rel => { const sync = window.app.plugins.plugins['orbit-sync']; const result = await sync.configSync.authorship(rel); return { trusted: Boolean(result?.trusted), sha: result?.sha || '', login: result?.login || '' }; }, rel);
const signersOf = host => host.eval(async () => { const cs = window.app.plugins.plugins['orbit-sync'].configSync; const shared = await cs.syncTrustHead(null); await cs.trustAuthority(shared); const s = shared?.signers; return s ? { active: s.active, compromised: s.compromised, ignored: (s.ignored || []).length } : null; });
const headOf = device => git(device, ['rev-parse', 'HEAD']).then(out => out.trim());
async function arrives(ctx, host, device, sha) { return until(async () => { await syncNow(host); return (await git(device, ['merge-base', '--is-ancestor', sha, 'HEAD']).then(() => true, () => false)); }, 15, 2000); }
const showHidden = host => host.eval(() => window.app.plugins.plugins['orbit-split-explorer']?.settings?.showHidden ?? null);
const setShowHidden = (host, value) => host.eval(async value => {
  const plugin = window.app.plugins.plugins['orbit-split-explorer'];
  if (typeof plugin.updateSettings === 'function') await plugin.updateSettings({ showHidden: value }); else { plugin.settings.showHidden = value; await plugin.saveData(plugin.settings); }
  return true;
}, value);
async function until(test, tries = 20, wait = 3000) { for (let i = 0; i < tries; i++) { const value = await test(); if (value) return value; await sleep(wait); } return null; }

export default {
  name: 'signing', fixture: 'teamhub', title: 'Signed maintainer commits: Orbit Sync signs its own, members accept them and refuse forged, unsigned and foreign-signed ones', devices: ['maint', 'bob1'], timeout: 600000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts;
    await Promise.all([waitSynced(maint), waitSynced(bob1)]);
    const maintDevice = ctx.device('maint');
    const keys = { maint: await keyOf(ctx, 'maint'), bob: await keyOf(ctx, 'bob') };
    const allowed = path.join(ctx.env.root, 'signing-keys', 'allowed_signers');
    const signersText = noreply('maint') + ' ' + keys.maint.pub + '\n' + noreply('bob') + ' ' + keys.bob.pub + '\n';
    await writeFile(allowed, signersText);
    for (const [name, value] of [['gpg.format', 'ssh'], ['user.signingkey', keys.maint.key], ['commit.gpgsign', 'true']]) await git(maintDevice, ['config', name, value]);
    ctx.defer(async () => { for (const name of ['gpg.format', 'user.signingkey', 'commit.gpgsign']) await git(maintDevice, ['config', '--unset', name]).catch(() => null); return true; });

    await ctx.step('the maintainer turns signing on with a signed commit of the signers file', async () => {
      await writeFile(path.join(maintDevice.vault, ...SIGNERS.split('/')), signersText);
      const pushed = await until(async () => { await syncNow(maint); return (await remoteHas(ctx, SIGNERS)) === signersText; });
      ctx.check('maint\'s Orbit Sync committed and pushed the signers file', Boolean(pushed));
      ctx.check('that commit, written by Orbit Sync, is signed with maint\'s key', (await verdict(ctx, allowed, await lastTouch(ctx, SIGNERS))) === 'G');
      ctx.check('bob1 receives the signers file', Boolean(await until(async () => { await syncNow(bob1); return (await readDisk(ctx.device('bob1'), SIGNERS)) === signersText; })));
    });

    let signedSha = '';
    const start = JSON.parse((await remoteHas(ctx, SETTINGS)) || 'null')?.showHidden === true;
    await ctx.step('a signed team setting from the maintainer reaches the member', async () => {
      ctx.check('bob1 sees signing as active', (await signersOf(bob1))?.active === true, await signersOf(bob1));
      await setShowHidden(maint, !start);
      const pushed = await until(async () => { await syncNow(maint); return JSON.parse((await remoteHas(ctx, SETTINGS)) || 'null')?.showHidden === !start; });
      const info = await remoteInfo(ctx, allowed, SETTINGS);
      ctx.check('maint pushed showHidden:' + !start, Boolean(pushed), info);
      const failure = await maint.eval(() => window.app.plugins.plugins['orbit-sync'].engine?.signingFailure ?? null);
      ctx.check('Orbit Sync signed that commit', info.split('|')[2] === 'G', { info, failure });
      signedSha = await lastTouch(ctx, SETTINGS);
      ctx.check('bob1 receives it', Boolean(await arrives(ctx, bob1, ctx.device('bob1'), signedSha)));
      const verdict = await trustOf(bob1, SETTINGS);
      ctx.check('bob1 trusts the signed setting', verdict.trusted && verdict.sha === signedSha, verdict);
    });

    await ctx.step('forged changes in the maintainer\'s name are refused', async () => {
      for (const [name, key] of [['unsigned-setting', null], ['member-key-setting', keys.bob.key]]) {
        const sha = await forge(ctx, name, { [SETTINGS]: JSON.stringify({ showHidden: start, forged: name }, null, 2) + '\n' }, { key });
        ctx.check(name + ': bob1 receives the forged commit', Boolean(await arrives(ctx, bob1, ctx.device('bob1'), sha)));
        const verdict = await trustOf(bob1, SETTINGS);
        ctx.check(name + ': bob1 does not trust it and keeps the maintainer\'s signed version', !verdict.trusted && verdict.sha === signedSha, verdict);
      }
      const original = await readDisk(ctx.device('bob1'), BUILD);
      const buildSha = await forge(ctx, 'unsigned-build', { [BUILD]: (original || '') + '\n' + MARKER + '\n' });
      ctx.check('bob1 receives the forged build commit', Boolean(await arrives(ctx, bob1, ctx.device('bob1'), buildSha)));
      const buildVerdict = await trustOf(bob1, BUILD);
      ctx.check('bob1 does not trust the forged build', !buildVerdict.trusted, buildVerdict);
      let disk = null;
      for (let i = 0; i < 5; i++) { disk = await readDisk(ctx.device('bob1'), BUILD); if (disk && !disk.includes(MARKER)) break; await syncNow(bob1); await sleep(2000); }
      ctx.check('the forged build is not kept on bob1\'s disk', Boolean(disk) && !disk.includes(MARKER), { bytes: disk ? disk.length : 0, marker: Boolean(disk?.includes(MARKER)) });
      ctx.check('and never ran on bob1', (await bob1.eval(() => window.__e2eForgedBuild === true)) === false);
    });

    await ctx.step('removing the signers file with a forged commit changes nothing', async () => {
      const sha = await forge(ctx, 'remove-signers', { [SIGNERS]: null });
      ctx.check('bob1 receives the forged removal', Boolean(await arrives(ctx, bob1, ctx.device('bob1'), sha)));
      const state = await signersOf(bob1);
      ctx.check('signing stays active on bob1 and the removal is reported as ignored', state?.active === true && state.ignored >= 1, state);
      await setShowHidden(maint, start);
      const pushed = await until(async () => { await syncNow(maint); const shared = JSON.parse((await remoteHas(ctx, SETTINGS)) || 'null'); return shared?.showHidden === start && !shared.forged; });
      const info = await remoteInfo(ctx, allowed, SETTINGS);
      ctx.check('maint still signs and pushes after the forged removal', Boolean(pushed) && info.split('|')[2] === 'G', info);
      const next = await lastTouch(ctx, SETTINGS);
      await arrives(ctx, bob1, ctx.device('bob1'), next);
      const verdict = await trustOf(bob1, SETTINGS);
      ctx.check('bob1 still trusts maint\'s signed setting', verdict.trusted && verdict.sha === next, verdict);
    });

    await ctx.step('without a usable key the maintainer\'s change stays on the device, nothing half-applied', async () => {
      await git(maintDevice, ['config', 'user.signingkey', path.join(ctx.env.root, 'signing-keys', 'missing_key')]);
      const before = await remoteHas(ctx, SETTINGS);
      await setShowHidden(maint, !start);
      let status = null;
      for (let i = 0; i < 6; i++) { await syncNow(maint); await sleep(2000); status = await maint.eval(() => window.app.plugins.plugins['orbit-sync'].api.status()); if (JSON.stringify(status?.skipped || []).includes('signing is unavailable')) break; }
      ctx.check('the status names the held change and why', JSON.stringify(status?.skipped || []).includes('signing is unavailable'), status?.skipped);
      ctx.check('the remote still has the last signed setting', (await remoteHas(ctx, SETTINGS)) === before);
      await ctx.shot(maint, 'signing-held');
      await git(maintDevice, ['config', 'user.signingkey', keys.maint.key]);
      await sleep(62000);
      const pushed = await until(async () => { await syncNow(maint); return JSON.parse((await remoteHas(ctx, SETTINGS)) || 'null')?.showHidden === !start; }, 10);
      const after = await maint.eval(() => { const s = window.app.plugins.plugins['orbit-sync'].api.status(); return { state: s.state, skipped: s.skipped }; });
      const info = await remoteInfo(ctx, allowed, SETTINGS);
      ctx.check('with the key back the held change goes out, signed', Boolean(pushed) && info.split('|')[2] === 'G', { info, after, disk: await readDisk(maintDevice, SETTINGS) });
    });
  },
};
