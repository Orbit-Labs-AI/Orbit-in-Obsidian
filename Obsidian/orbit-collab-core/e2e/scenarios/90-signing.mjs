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
  const sha = (await run(['rev-parse', 'HEAD'])).trim();
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await run(['push', '-q', 'origin', 'collab']).then(() => true, () => false)) return sha;
    await run(['-c', 'commit.gpgsign=false', 'pull', '-q', '--no-rebase', '--no-edit', 'origin', 'collab']).catch(() => null);
  }
  throw new Error('the forged commit could not be pushed: ' + name);
}
async function forgeSide(ctx, name, base, files) {
  const home = ctx.device('maint').home, dir = path.join(ctx.env.root, 'signing-' + name);
  await rm(dir, { recursive: true, force: true });
  await gitRaw(ctx.env.root, ['clone', '-q', '--branch', 'collab', ctx.env.remote, dir], home);
  const run = args => gitRaw(dir, args, home, FORGED);
  const put = async () => { for (const [rel, content] of Object.entries(files)) { await mkdir(path.dirname(path.join(dir, ...rel.split('/'))), { recursive: true }); await writeFile(path.join(dir, ...rel.split('/')), content); await run(['add', '--', rel]); } };
  await run(['checkout', '-q', '-b', 'side', base]);
  await put();
  await run(['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'forged: ' + name]);
  const sha = (await run(['rev-parse', 'HEAD'])).trim();
  await run(['checkout', '-q', 'collab']);
  await run(['-c', 'commit.gpgsign=false', 'merge', '-q', '--no-ff', '--no-commit', 'side']).catch(() => null);
  await put();
  await run(['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'merge: ' + name]);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await run(['push', '-q', 'origin', 'collab']).then(() => true, () => false)) return sha;
    await run(['-c', 'commit.gpgsign=false', 'pull', '-q', '--no-rebase', '--no-edit', 'origin', 'collab']).catch(() => null);
  }
  throw new Error('the forged side branch could not be pushed');
}
const signatureOf = (ctx, allowed, rev) => gitRaw(ctx.env.root, ['--git-dir', ctx.env.remote, '-c', 'gpg.ssh.allowedSignersFile=' + allowed, 'log', '-1', '--format=%G?|%GF', rev], ctx.device('maint').home).then(out => out.trim(), () => '');
const fingerprintOf = async pub => (await exec('ssh-keygen', ['-l', '-E', 'sha256', '-f', pub])).stdout.split(' ')[1];
const signersView = host => host.eval(async () => window.app.plugins.plugins['orbit-sync'].api.request({ operation: 'sync.signers' }));
const pinRecords = host => host.eval(() => (window.app.orbitDiagnostics?.recent?.(500) || []).filter(entry => entry?.event === 'sync.signers-pin'));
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

    let activationSha = '';
    const maintPrint = await fingerprintOf(keys.maint.key + '.pub');
    const prints = [maintPrint, await fingerprintOf(keys.bob.key + '.pub')].sort();
    await ctx.step('the maintainer turns signing on with a signed commit of the signers file', async () => {
      await writeFile(path.join(maintDevice.vault, ...SIGNERS.split('/')), signersText);
      const pushed = await until(async () => { await syncNow(maint); return (await remoteHas(ctx, SIGNERS)) === signersText; });
      ctx.check('maint\'s Orbit Sync committed and pushed the signers file', Boolean(pushed));
      activationSha = await lastTouch(ctx, SIGNERS);
      ctx.check('that commit, written by Orbit Sync, is signed with maint\'s key', (await verdict(ctx, allowed, activationSha)) === 'G');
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
      const failure = await maint.eval(() => window.app.plugins.plugins['orbit-sync'].engine?.signing.failure ?? null);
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

    await ctx.step('each device pinned the activation, and the diagnostics carry the fingerprints only', async () => {
      const mine = await signersView(maint), theirs = await signersView(bob1);
      ctx.check('maint pinned its own activation when it committed it', mine?.state === 'pinned' && mine.pin?.how === 'activation' && mine.pin.root === activationSha, mine?.pin);
      ctx.check('bob1 pinned it on first use', theirs?.state === 'pinned' && theirs.pin?.how === 'first-use' && theirs.pin.root === activationSha, theirs?.pin);
      ctx.check('both read back the announced fingerprints', [mine, theirs].every(view => JSON.stringify(view?.fingerprints) === JSON.stringify(prints)), { mine: mine?.fingerprints, theirs: theirs?.fingerprints });
      const records = [...await pinRecords(maint), ...await pinRecords(bob1)];
      ctx.check('both pins reach the diagnostics, with fingerprints and no key or address', records.length >= 2 && records.every(entry => prints.every(print => JSON.stringify(entry).includes(print)) && !/noreply|ssh-ed25519|AAAA/.test(JSON.stringify(entry))), records.slice(0, 2));
    });

    await ctx.step('a forged signers file from a branch before the activation, merged after it, takes over nothing', async () => {
      const attacker = await keyOf(ctx, 'attacker');
      const sideSha = await forgeSide(ctx, 'side-root', activationSha + '^', { [SIGNERS]: noreply('maint') + ' ' + attacker.pub + '\n' });
      ctx.check('bob1 receives the forged second root', Boolean(await arrives(ctx, bob1, ctx.device('bob1'), sideSha)));
      ctx.check('maint receives it too', Boolean(await arrives(ctx, maint, maintDevice, sideSha)));
      for (const [name, host] of [['maint', maint], ['bob1', bob1]]) {
        const view = await signersView(host);
        ctx.check(name + ' keeps the pinned keys in force and reports the forged root', view?.state === 'pinned' && JSON.stringify(view.fingerprints) === JSON.stringify(prints) && view.ignored >= 1, view);
      }
      const marker = 'window.__e2eAttackerBuild = true;';
      const original = await readDisk(ctx.device('bob1'), BUILD);
      const keySha = await forge(ctx, 'attacker-key-build', { [BUILD]: (original || '') + '\n' + marker + '\n' }, { key: attacker.key });
      ctx.check('bob1 receives a build signed with the forged root\'s key', Boolean(await arrives(ctx, bob1, ctx.device('bob1'), keySha)));
      const refused = await trustOf(bob1, BUILD);
      ctx.check('bob1 does not trust it', !refused.trusted && refused.sha !== keySha, refused);
      let disk = null;
      for (let i = 0; i < 5; i++) { disk = await readDisk(ctx.device('bob1'), BUILD); if (disk && !disk.includes(marker)) break; await syncNow(bob1); await sleep(2000); }
      ctx.check('the build is not kept on bob1\'s disk and never ran', Boolean(disk) && !disk.includes(marker) && (await bob1.eval(() => window.__e2eAttackerBuild === true)) === false, { marker: Boolean(disk?.includes(marker)) });
    });

    await ctx.step('a device without a pin that sees two first versions chooses neither until its member pins the announced fingerprint', async () => {
      await bob1.eval(async () => { const cs = window.app.plugins.plugins['orbit-sync'].configSync; await cs.clearSignersPin(); cs.dropTrustAuthority(); return true; });
      const asked = await signersView(bob1);
      ctx.check('bob1 without a pin offers both roots and chooses neither', asked?.state === 'ambiguous' && (asked.candidates || []).length >= 2, asked);
      const problem = await bob1.eval(() => window.app.plugins.plugins['orbit-sync'].configSync.problems.get('signers') || '');
      ctx.check('its status asks for the key and shows the candidates\' fingerprints', problem.includes(maintPrint), problem);
      const meanwhile = await trustOf(bob1, SETTINGS);
      ctx.check('meanwhile it trusts no maintainer change', !meanwhile.trusted && !meanwhile.sha, meanwhile);
      const pinned = await bob1.eval(async print => window.app.plugins.plugins['orbit-sync'].api.request({ operation: 'sync.signers', action: 'pin', fingerprint: print }), maintPrint);
      ctx.check('pinning the announced fingerprint through the bridge picks the activation', pinned?.state === 'pinned' && pinned.pin?.root === activationSha && JSON.stringify(pinned.fingerprints) === JSON.stringify(prints), pinned);
      const back = await trustOf(bob1, SETTINGS);
      const signature = back.sha ? await signatureOf(ctx, allowed, back.sha) : '';
      ctx.check('bob1 counts the maintainer\'s signed setting again', signature === 'G|' + maintPrint, { back, signature });
    });

    await ctx.step('removing the signers file with a forged commit changes nothing', async () => {
      const sha = await forge(ctx, 'remove-signers', { [SIGNERS]: null });
      ctx.check('bob1 receives the forged removal', Boolean(await arrives(ctx, bob1, ctx.device('bob1'), sha)));
      const state = await signersOf(bob1);
      ctx.check('signing stays active on bob1 and the removal is reported as ignored', state?.active === true && state.ignored >= 1, state);
      await setShowHidden(maint, start);
      const pushed = await until(async () => { await syncNow(maint); const shared = JSON.parse((await remoteHas(ctx, SETTINGS)) || 'null'); return shared?.showHidden === start && !shared.forged; });
      const info = await remoteInfo(ctx, allowed, SETTINGS);
      const status = pushed ? null : await maint.eval(() => { const s = window.app.plugins.plugins['orbit-sync'].api.status(); return { state: s.state, message: s.message, detail: s.detail, skipped: s.skipped }; });
      ctx.check('maint still signs and pushes after the forged removal', Boolean(pushed) && info.split('|')[2] === 'G', { info, status });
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
