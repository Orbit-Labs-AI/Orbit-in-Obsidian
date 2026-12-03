import { syncNow, waitSynced, sleep, pollUntil, clickElement, afterFrames, commitOld, git } from '../lib.mjs';

const PAGE = '产品与研发/修改测试/bob 的计划.md';
const head = '---\nAuthor:\n  - bob\norbit_owner: bob\n---\n\n## 计划\n\n';
const VERSIONS = [`${head}第一版的内容。\n`, `${head}第一版的内容。\n\nmaint 补充的第一段。\n`, `${head}第一版的内容。\n\nmaint 补充的第一段。\n\nmaint 紧接着补充的第二段。\n`];
const editRows = host => host.eval(() => [...document.querySelectorAll('.orbit-notify-pane[data-pane="edits"] .orbit-notify-row')]
  .map(row => ({ id: row.dataset.id, key: row.dataset.key || '', text: row.textContent.replace(/\s+/g, ' ').trim().slice(0, 120) })).filter(row => row.text.includes('bob 的计划')));
const trailer = session => `\n\nOrbit-Editing: ${session} ${encodeURIComponent(PAGE)}`;
const sha = async device => (await git(device, ['rev-parse', 'HEAD'])).trim();

export default {
  name: 'notify-edits', title: 'Notify: one member\'s consecutive edits of a page are one row in Edits, and the row opens the page\'s edit history at that change',
  devices: ['maint', 'bob1'], fixture: 'teamhub', timeout: 900000,
  async run(ctx) {
    const { maint, bob1: bob } = ctx.hosts, device = ctx.device('maint');
    for (const host of [maint, bob]) await waitSynced(host);
    await commitOld(maint, device, { [PAGE]: VERSIONS[0] }, 'bob 的计划：第一版', 40 * 60000);
    const base = await sha(device);
    await syncNow(maint); await syncNow(bob);
    await bob.eval(async () => { const plugin = window.app.plugins.plugins['orbit-notify']; plugin.setTab('activity'); await plugin.api.open(); plugin.setPaneOpen('activity', 'edits', true); return true; });
    await commitOld(maint, device, { [PAGE]: VERSIONS[1] }, `bob 的计划：maint 补充第一段${trailer('a1b2c3d4e5f6')}`, 2000);
    const mid = await sha(device);
    await syncNow(maint); await syncNow(bob);
    const first = await pollUntil(async () => { await bob.eval(() => window.app.plugins.plugins['orbit-notify'].refresh({ force: true }).catch(() => null)); const rows = await editRows(bob); return rows.length ? rows : null; }, { tries: 60, waitMs: 2500 });
    ctx.check('maint\'s first edit of bob\'s page arrives as one row in Edits', Boolean(first) && first.length === 1, JSON.stringify(first));
    await commitOld(maint, device, { [PAGE]: VERSIONS[2] }, `bob 的计划：maint 补充第二段${trailer('f6e5d4c3b2a1')}`, 1000);
    const last = await sha(device);
    await syncNow(maint); await syncNow(bob);
    const bobDevice = ctx.device('bob1'), versions = new Map();
    const versionAt = async commit => {
      if (!commit) return -1;
      if (!versions.has(commit)) {
        let text = null;
        try { text = await git(bobDevice, ['show', `${commit}:${PAGE}`]); } catch { text = null; }
        versions.set(commit, typeof text === 'string' ? VERSIONS.findIndex(version => version.trim() === text.trim()) : -1);
      }
      return versions.get(commit);
    };
    const spans = () => bob.eval(path => { const plugin = window.app.plugins.plugins['orbit-notify'], actor = plugin.provider().getActor();
      return plugin.activity(actor).filter(row => row.kind === 'edit' && row.path === path).map(row => ({ base: row.change?.base || '', head: row.change?.head || '' })); }, PAGE);
    const covered = await pollUntil(async () => {
      await bob.eval(() => window.app.plugins.plugins['orbit-notify'].refresh({ force: true }).catch(() => null));
      const list = await spans();
      for (const span of list) { span.from = await versionAt(span.base); span.to = await versionAt(span.head); }
      return list.some(span => span.to === 2) ? list : null;
    }, { tries: 60, waitMs: 2500 });
    await afterFrames(bob, 4);
    const rows = await editRows(bob);
    ctx.check('the second edit, right after the first, joins the same row: one row in Edits covers both, from the page before the first edit to the page after the second (whatever merges the syncs made in between)',
      rows.length === 1 && (covered || []).some(span => span.to === 2) && (covered || []).some(span => span.from === 0), { rows, spans: covered, written: { base, mid, last } });
    await ctx.shot(bob, 'edits-one-row');
    await bob.eval(id => { const row = document.querySelector(`.orbit-notify-pane[data-pane="edits"] .orbit-notify-row[data-id="${id}"]`); row?.scrollIntoView({ block: 'center' }); row?.focus(); return document.activeElement === row; }, rows[0]?.id);
    await bob.key('Enter', 'Enter', 13);
    const opened = await pollUntil(() => bob.eval(page => {
      const views = window.app.workspace.getLeavesOfType('orbit-changes').map(leaf => leaf.view).filter(Boolean);
      const view = views.find(item => item.path === page) || window.app.workspace.activeLeaf?.view;
      return view?.getViewType?.() === 'orbit-changes' && view.selected?.length ? { path: view.path, selected: [...view.selected] } : null;
    }, PAGE), { tries: 30, waitMs: 500 });
    if (!opened) ctx.note(`changes view: ${await bob.eval(() => JSON.stringify(window.app.workspace.getLeavesOfType('orbit-changes').map(leaf => ({ path: leaf.view?.path, selected: leaf.view?.selected, all: leaf.view?.all?.length ?? null, wanted: leaf.view?.wanted ? leaf.view.wanted.head : null, state: leaf.getViewState().state }))))} · active ${await bob.eval(() => window.app.workspace.activeLeaf?.view?.getViewType?.() || '')}`);
    const steps = [];
    for (const key of opened?.selected || []) { const [from, to, path] = key.split(':'); if (path === PAGE) steps.push([await versionAt(from), await versionAt(to)]); }
    if (!steps.some(([from]) => from === 0)) ctx.note(`history: ${await bob.eval(page => { const view = window.app.workspace.getLeavesOfType('orbit-changes').map(leaf => leaf.view).find(item => item?.path === page); return JSON.stringify((view?.all || []).slice(0, 8).map(change => `${change.base.slice(0, 8)}>${change.head.slice(0, 8)}${change.extra ? '*' : ''}`)); }, PAGE)} · log: ${(await git(bobDevice, ['log', '--format=%h %p', '-n', '8', '--', PAGE])).replace(/\n/g, ' | ')}`);
    ctx.check('the row opens the page\'s edit history at the change: the selection holds the first edit (page before it to page after it) and the second (to the page after it), whatever merges lie between', Boolean(opened) && opened.path === PAGE
      && (steps.some(([from, to]) => from === 0 && to === 2) || (steps.some(([from, to]) => from === 0 && to === 1) && steps.some(([from, to]) => from === 1 && to === 2))), { opened, steps, written: { base, mid, last } });
    await afterFrames(bob, 4);
    await ctx.shot(bob, 'edit-history');
  },
};
