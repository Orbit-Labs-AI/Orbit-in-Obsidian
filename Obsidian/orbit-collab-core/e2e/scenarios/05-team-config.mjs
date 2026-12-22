import { syncNow, readDisk, sleep, runCommand, waitForPanes } from '../lib.mjs';

const SHARED = 'tools/obsidian/plugins/orbit-split-explorer.json', LAYOUT = 'tools/obsidian/layout.json';
const hiddenShown = host => host.eval(() => { const view = window.app.workspace.getLeavesOfType('split-explorer-agent')[0]?.view; return Boolean(view?.containerEl.querySelector('[data-path=".agents"]')); });
const pending = host => host.eval(() => window.app.plugins.plugins['orbit-sync']?.api?.status()?.teamLayoutPending ?? null);
const rightTypes = host => host.eval(() => { const types = []; const walk = node => { if (!node) return; if (node.type === 'leaf') types.push(node.state?.type); (node.children || []).forEach(walk); }; walk(window.app.workspace.getLayout().right); return types; });

const unfoldAgent = host => host.eval(async () => { const plugin = window.app.plugins.plugins['orbit-split-explorer']; if (plugin?.agentFolded && typeof plugin.setAgentFolded === 'function') { plugin.setAgentFolded(false); await new Promise(resolve => setTimeout(resolve, 600)); } return plugin?.agentFolded === false || plugin?.agentFolded === undefined; });

export default {
  name: 'team-config', title: 'Split View applies the team setting for hidden files and lets a member adopt the sidebar layout', devices: ['maint', 'bob1'], timeout: 240000,
  async run(ctx) {
    await Promise.all([ctx.hosts.maint, ctx.hosts.bob1].map(host => waitForPanes(host, ['split-explorer-agent'])));
    await unfoldAgent(ctx.hosts.maint);
    await unfoldAgent(ctx.hosts.bob1);
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    ctx.check('before: bob1 shows the hidden .agents folder', await hiddenShown(bob));
    ctx.check('before: bob1\'s right sidebar has no local graph', !(await rightTypes(bob)).includes('localgraph'), await rightTypes(bob));
    await bob.eval(() => { window.app.plugins.plugins['orbit-split-explorer'].__e2eInstance = true; return true; });
    await maint.eval(async () => {
      const p = window.app.plugins.plugins['orbit-split-explorer'];
      if (typeof p.updateSettings === 'function') await p.updateSettings({ showHidden: false }); else { p.settings.showHidden = false; await p.saveData(p.settings); }
      const leaf = window.app.workspace.getRightLeaf(false); await leaf.setViewState({ type: 'localgraph', active: false });
      window.app.workspace.requestSaveLayout?.(); return true;
    });
    await sleep(1500);
    ctx.check('maint no longer shows .agents', !(await hiddenShown(maint)));
    let shared = null, layout = null;
    for (let i = 0; i < 20; i++) {
      await syncNow(maint);
      shared = JSON.parse(await readDisk(ctx.device('maint'), SHARED) || 'null'); layout = await readDisk(ctx.device('maint'), LAYOUT);
      if (shared?.showHidden === false && layout?.includes('"localgraph"')) break;
      await sleep(3000);
    }
    ctx.check('maint\'s sync shared showHidden:false in tools/obsidian/plugins', shared?.showHidden === false, shared ? { showHidden: shared.showHidden } : 'no file');
    ctx.check('maint\'s sync wrote the team layout with the local graph view', Boolean(layout?.includes('"localgraph"')), layout ? `${layout.length} bytes` : 'no layout.json');
    ctx.check('the team layout holds no volatile view state (search query)', !/"query"\s*:\s*"[^"]/.test(layout || ''));
    await ctx.shot(bob, 'before-apply');
    let applied = {};
    for (let i = 0; i < 20; i++) {
      await syncNow(bob); await sleep(3000);
      applied = await bob.eval(() => ({ showHidden: window.app.plugins.plugins['orbit-split-explorer'].settings.showHidden, same: window.app.plugins.plugins['orbit-split-explorer'].__e2eInstance === true }));
      if (applied.showHidden === false && await pending(bob)) break;
    }
    ctx.check('bob1 applied showHidden:false', applied.showHidden === false, applied);
    ctx.check('bob1 applied it live (same plugin instance, no reload)', applied.same === true, applied);
    ctx.check('bob1 no longer shows .agents', !(await hiddenShown(bob)));
    ctx.check('bob1 does not change its sidebars while running', !(await rightTypes(bob)).includes('localgraph'), await rightTypes(bob));
    ctx.check('bob1 reports teamLayoutPending before applying', (await pending(bob)) === true, await pending(bob));
    await ctx.shot(bob, 'pending-layout');
    ctx.check('the command orbit-sync:apply-team-layout exists', await runCommand(bob, 'orbit-sync:apply-team-layout'));
    let types = [];
    for (let i = 0; i < 10 && !types.includes('localgraph'); i++) { await sleep(1000); types = await rightTypes(bob); }
    ctx.check('after Apply team layout, bob1\'s right sidebar has the local graph', types.includes('localgraph'), types);
    ctx.check('bob1 reports teamLayoutPending false after applying', (await pending(bob)) === false, await pending(bob));
    const own = await bob.eval(() => window.app.plugins.plugins['orbit-split-explorer'].settings.author ?? null);
    ctx.check('bob1 kept its own history author (a local key)', own !== 'maint', own);
    await ctx.shot(bob, 'after-apply');
  },
};
