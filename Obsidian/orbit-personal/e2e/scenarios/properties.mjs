import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { writeNotes, installBuild, device, launch, viewport, theme, axTree, readText, sleep } from '../harness.mjs';

const NOTES = Object.freeze({
  'Learning/Harness/Codex 启动流程.md': '---\ntags:\n  - harness\n  - agent-internals\n  - codex\nagent: Codex CLI\nversion: 0.177.4\ncaptured: 2026-12-13\nendpoint: wss example.com/responses\norbit_review: approved\norbit_reviewed: 2026-12-23\n---\n# Codex\n\nText.\n',
  'Learning/Harness/Pi 启动流程.md': '---\ntags: [harness, agent-internals, pi]\nagent: pi\nversion: 1.10.0\ncaptured: 2026-12-13\n---\n# Pi\n\nText.\n',
  'Projects/Viewer.md': '---\ntags: [harness, observability]\ncaptured: 2026-12-14\n---\nText.\n',
  'Journal/Log.md': '---\ntags: [orbit/log]\ncreated: 2026-12-01 09:30\n---\nText.\n',
  'Inbox/Damaged.md': '---\ntags: a\ntags: b\n---\nText.\n',
  'Inbox/Plain.md': '# Plain\n\nNo properties.\n',
});
const IN_ORDER = '---\nadded: 2026-12-13\nupdated: 2026-12-13\norbit_review: approved\norbit_reviewed: 2026-12-23\n---\n# Codex\n\nText.\n';

export async function prepare(env, build) {
  const vault = path.join(env, 'properties', 'Properties');
  await mkdir(vault, { recursive: true });
  await writeNotes(vault, NOTES);
  await installBuild(vault, build);
  return { vault };
}

const read = (vault, name) => readText(path.join(vault, ...name.split('/')));
const all = async vault => Object.fromEntries(await Promise.all(Object.keys(NOTES).map(async name => [name, await read(vault, name)])));
const same = (a, b) => Object.keys(NOTES).every(name => a[name] === b[name]);
const settled = async (vault, test) => { for (let turn = 0; turn < 40; turn++) { if (await test()) return true; await sleep(250); } return false; };
const click = (host, selector) => host.eval(wanted => { const node = document.querySelector(`.orbit-personal-properties ${wanted}`); node?.click(); return Boolean(node); }, selector);
const facts = host => host.eval(() => {
  const box = document.querySelector('.modal.orbit-personal-properties');
  return box && { title: document.getElementById(box.getAttribute('aria-labelledby') || '')?.textContent, sum: box.querySelector('.orbit-personal-properties-sum')?.textContent, banner: box.querySelector('.orbit-ui-banner')?.innerText || '',
    on: [...box.querySelectorAll('.orbit-ui-switch')].map(node => [node.dataset.name, node.getAttribute('aria-checked')]), applied: box.querySelector('[data-action="primary"]')?.disabled, wide: box.scrollWidth <= box.clientWidth + 1 };
});

export async function run(env, built, run, results) {
  const { vault } = built, hosts = [];
  try {
    const host = await launch(device(env, 'properties', 0, vault), { shots: path.join(env, 'results', 'shots') });
    hosts.push(host);
    const before = await all(vault);
    await host.eval(() => window.app.commands.executeCommandById('orbit-personal:normalize-all-document-properties'));
    await host.waitFor(() => Boolean(document.querySelector('.orbit-personal-properties-sum')), [], { timeout: 20000, label: 'the notes looked through' });
    const look = await facts(host), on = Object.fromEntries(look.on);
    run.check('The dialog says how many notes change and switches on only the tags that a title or a folder repeats', look.title === '规范全部文档属性' && /5 篇.*4 篇/.test(look.sum) && on.codex === 'true' && on.pi === 'true' && on.harness === 'false' && on['agent-internals'] === 'false' && on.version === 'false', look);
    run.check('Looking writes nothing', same(before, await all(vault)));
    await viewport(host, 1200, 860); await run.shot(host, 'properties-wide-light');
    await theme(host, true); await run.shot(host, 'properties-wide-dark');
    await viewport(host, 480, 860); await run.shot(host, 'properties-narrow-dark');
    const narrow = await facts(host);
    await theme(host, false); await viewport(host, 1200, 860);
    run.check('Nothing runs out of the dialog in a narrow window', narrow.wide, narrow.wide);
    const tree = await axTree(host, '.modal.orbit-personal-properties'), switches = tree.filter(item => item.role === 'switch');
    run.check('Every switch has a name that says what it removes, and the keyboard reaches it', switches.length === look.on.length && switches.every(item => item.focusable && /^移除 /.test(item.name)), switches.map(item => item.name));
    for (const name of ['harness', 'agent-internals', 'agent', 'version', 'endpoint']) await click(host, `[data-name="${name}"]`);
    await host.eval(() => { document.querySelector('.orbit-personal-properties details summary').click(); return true; });
    await sleep(600); await run.shot(host, 'properties-chosen');
    await click(host, '[data-action="primary"]');
    const applied = await settled(vault, async () => await read(vault, 'Learning/Harness/Codex 启动流程.md') === IN_ORDER);
    await sleep(1200);
    const after = await all(vault), done = await facts(host);
    run.check('Every note has the same properties under the same names; the text, the review and a damaged note stay', applied && after['Learning/Harness/Pi 启动流程.md'] === '---\nadded: 2026-12-13\nupdated: 2026-12-13\n---\n# Pi\n\nText.\n'
      && after['Projects/Viewer.md'] === '---\nadded: 2026-12-14\nupdated: 2026-12-14\ntags:\n  - observability\n---\nText.\n' && after['Journal/Log.md'] === '---\nadded: 2026-12-01\nupdated: 2026-12-01\nTypes:\n  - Log\n---\nText.\n'
      && after['Inbox/Damaged.md'] === before['Inbox/Damaged.md'] && after['Inbox/Plain.md'] === before['Inbox/Plain.md'], after);
    run.check('The dialog says what it did and offers the way back', /4 篇/.test(done.banner) && done.applied === true, done.banner);
    await run.shot(host, 'properties-done');
    await click(host, '[data-action="undo"]');
    run.check('Undo brings every note back byte for byte', await settled(vault, async () => same(before, await all(vault))));
    const asked = await host.eval(async () => window.app.plugins.plugins['orbit-personal'].api.request({ operation: 'document.normalizeAll', removeTags: [] }));
    run.check('An agent gets the same look without a change', asked.dryRun === true && asked.changed === 4 && asked.tags.every(use => !use.remove) && same(before, await all(vault)), { changed: asked.changed, tags: asked.tags });
  } finally {
    results.teardown = [];
    for (const host of hosts) results.teardown.push({ name: host.device?.name || 'properties', ...(await host.quit().catch(error => ({ gone: false, error: error.message }))) });
  }
}
