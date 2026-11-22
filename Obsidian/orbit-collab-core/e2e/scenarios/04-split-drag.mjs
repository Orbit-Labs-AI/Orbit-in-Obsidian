const HUMAN_VIEWS = ['file-explorer', 'split-explorer-middle'];
import { exists, readDisk, sleep, commandIds, runCommand, waitForPanes } from '../lib.mjs';

const A = '项目/拖拽测试/资料A.md', B = '项目/拖拽测试/资料B.md';
const TARGET = '项目/智能体资料/目标文件夹', MOVED_A = `${TARGET}/资料A.md`, ARCHIVED_B = `Archive/${B}`;

async function drag(host, from, onto, toSection) {
  return host.eval(async (from, onto, toSection, humanTypes) => {
    const ws = window.app.workspace, agent = ws.getLeavesOfType('split-explorer-agent')[0]?.view;
    const humans = humanTypes.map(type => ws.getLeavesOfType(type)[0]?.view).filter(Boolean);
    if (!humans.length || !agent) return { error: `views: human ${humans.length}, agent ${Boolean(agent)}` };
    const expand = (view, path) => { const parts = path.split('/'); for (let i = 1; i <= parts.length; i++) view.fileItems?.[parts.slice(0, i).join('/')]?.setCollapsed?.(false); };
    for (const view of [...humans, agent]) { expand(view, from.split('/').slice(0, -1).join('/')); if (onto) expand(view, onto.split('/').slice(0, -1).join('/')); }
    await new Promise(r => setTimeout(r, 400));
    const row = (view, path) => view.containerEl.querySelector(`[data-path="${CSS.escape(path)}"]`);
    const humanWith = path => humans.find(view => row(view, path)) ?? humans[0];
    const human = humanWith(from), sourceView = row(human, from) ? human : agent, source = row(sourceView, from);
    const targetView = toSection === 'agent' ? agent : onto ? humanWith(onto) : humans[0];
    const target = onto ? row(targetView, onto) : targetView.containerEl.querySelector('.nav-files-container');
    if (!source || !target) return { error: `rows: source ${Boolean(source)}, target ${Boolean(target)}` };
    const data = new DataTransfer(), opts = { bubbles: true, cancelable: true, dataTransfer: data };
    const at = el => { const r = el.getBoundingClientRect(); return { clientX: r.left + 20, clientY: r.top + r.height / 2 }; };
    source.dispatchEvent(new DragEvent('dragstart', { ...opts, ...at(source) }));
    await new Promise(r => setTimeout(r, 100));
    for (const type of ['dragenter', 'dragover', 'dragover']) { target.dispatchEvent(new DragEvent(type, { ...opts, ...at(target) })); await new Promise(r => setTimeout(r, 150)); }
    const highlighted = Boolean(targetView.containerEl.querySelector('.is-being-dragged-over, .drop-target, .is-drop-target'));
    target.dispatchEvent(new DragEvent('drop', { ...opts, ...at(target) }));
    source.dispatchEvent(new DragEvent('dragend', { ...opts, ...at(source) }));
    await new Promise(r => setTimeout(r, 1500));
    return { ok: true, highlighted, sourceSection: sourceView === agent ? 'agent' : 'human' };
  }, from, onto, toSection, HUMAN_VIEWS);
}
const listedIn = (host, path) => host.eval((path, humanTypes) => {
  const ws = window.app.workspace, out = [];
  for (const [name, types] of [['human', humanTypes], ['agent', ['split-explorer-agent']]]) {
    for (const type of types) {
      const view = ws.getLeavesOfType(type)[0]?.view; const parts = path.split('/');
      for (let i = 1; i < parts.length; i++) view?.fileItems?.[parts.slice(0, i).join('/')]?.setCollapsed?.(false);
      if (view?.containerEl.querySelector(`[data-path="${CSS.escape(path)}"]`)) { out.push(name); break; }
    }
  }
  return out;
}, path, HUMAN_VIEWS);
const folders = host => host.eval(() => window.app.vault.getAllFolders ? window.app.vault.getAllFolders().map(f => f.path) : window.app.vault.getAllLoadedFiles().filter(f => f.children).map(f => f.path));

const unfoldAgent = host => host.eval(async () => { const plugin = window.app.plugins.plugins['orbit-split-explorer']; if (plugin?.agentFolded && typeof plugin.setAgentFolded === 'function') { plugin.setAgentFolded(false); await new Promise(resolve => setTimeout(resolve, 600)); } return plugin?.agentFolded === false || plugin?.agentFolded === undefined; });

export default {
  name: 'split-drag', title: 'Cross-section drop into a folder, drop into Archive → Archive/<path>, undo', devices: ['maint'], timeout: 180000,
  async run(ctx) {
    await waitForPanes(ctx.hosts.maint, ['split-explorer-agent']);
    await unfoldAgent(ctx.hosts.maint);
    const host = ctx.hosts.maint, device = ctx.device('maint');
    const before = await folders(host);
    await host.eval((humanTypes) => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'];
      for (const type of humanTypes) {
        const view = window.app.workspace.getLeavesOfType(type)[0]?.view;
        if (view && plugin?.scopeFolder?.(view)) plugin.setScope(view, '');
      }
      return true;
    }, HUMAN_VIEWS);
    ctx.require(await host.eval(() => window.app.workspace.getLeavesOfType('split-explorer-agent').length > 0), 'the Agent section view is not open');
    const first = await drag(host, A, TARGET, 'agent');
    ctx.check('drag 1 reached both rows', first.ok, first);
    ctx.check('the hovered target folder was highlighted', first.highlighted, first);
    ctx.check('drop on a folder moved the note into it on disk', await exists(device, MOVED_A) && !(await exists(device, A)));
    ctx.check('the moved note is listed in the Agent section only', JSON.stringify(await listedIn(host, MOVED_A)) === '["agent"]', await listedIn(host, MOVED_A));
    await ctx.shot(host, 'after-cross-drop');
    const second = await drag(host, B, 'Archive', 'human');
    ctx.check('drag 2 reached both rows', second.ok, second);
    ctx.check('drop on Archive moved the note to Archive/<its path>', await exists(device, ARCHIVED_B) && !(await exists(device, B)), ARCHIVED_B);
    const store = f => /^(Agent\/)?collaboration(\/|$)/i.test(f);
    const after = await folders(host), created = after.filter(f => !before.includes(f) && !store(f));
    ctx.check('only the missing folders were created', created.every(f => ['Archive/项目/拖拽测试', TARGET].includes(f)), created);
    ctx.check('no duplicate folder names (e.g. "项目 1")', !after.some(f => / \d+$/.test(f.split('/').pop())), after.filter(f => / \d+$/.test(f)));
    await ctx.shot(host, 'after-archive-drop');
    const undo = (await commandIds(host, 'orbit-split-explorer:')).find(id => /undo/.test(id));
    ctx.require(undo, 'no Orbit Split View undo command');
    await runCommand(host, undo); await sleep(2000);
    ctx.check('undo 1 put the archived note back and removed the folder it created', await exists(device, B) && !(await exists(device, ARCHIVED_B)) && !(await folders(host)).includes('Archive/项目/拖拽测试'));
    await runCommand(host, undo); await sleep(2000);
    ctx.check('undo 2 moved the note back to its folder', await exists(device, A) && !(await exists(device, MOVED_A)));
    const text = await readDisk(device, A);
    ctx.check('undo restored the note\'s properties (no workspace property left)', text !== null && !/^workspace:/m.test(text), text?.slice(0, 120));
    ctx.check('the note is back in the Human section', JSON.stringify(await listedIn(host, A)) === '["human"]', await listedIn(host, A));
    ctx.check('Archive/项目 still exists (reused, not removed)', (await folders(host)).includes('Archive/项目'));
    await ctx.shot(host, 'after-undo');
  },
};
