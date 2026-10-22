// Team configuration (brief §1.3a, §2.4): the maintainer turns Split Explorer's "Show hidden items" off and changes the
// sidebar layout; after one sync the member's device applies both live (no restart): the dot folder disappears from
// the member's explorer and the member's right sidebar holds the same view. The member's own panels stay theirs.
import { syncNow, readDisk, sleep } from '../lib.mjs';

const SHARED = 'tools/obsidian/plugins/orbit-split-explorer.json', LAYOUT = 'tools/obsidian/layout.json';
const hiddenShown = host => host.eval(() => { const view = window.app.workspace.getLeavesOfType('split-explorer-agent')[0]?.view; return Boolean(view?.containerEl.querySelector('[data-path=".agents"]')); });
const rightTypes = host => host.eval(() => { const types = []; const walk = node => { if (!node) return; if (node.type === 'leaf') types.push(node.state?.type); (node.children || []).forEach(walk); }; walk(window.app.workspace.getLayout().right); return types; });

export default {
  name: 'team-config', title: 'Maintainer changes Split Explorer showHidden and the sidebar layout → member applies both', devices: ['maint', 'bob1'], timeout: 240000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    ctx.check('before: bob1 shows the hidden .agents folder', await hiddenShown(bob));
    // localgraph is not in Obsidian's default right sidebar, so finding it on bob1 later proves the layout arrived.
    ctx.check('before: bob1\'s right sidebar has no local graph', !(await rightTypes(bob)).includes('localgraph'), await rightTypes(bob));
    await bob.eval(() => { window.app.plugins.plugins['orbit-split-explorer'].__e2eInstance = true; return true; });
    // Maintainer: Show hidden items off (through the plugin's own settings path) and the local graph in the right sidebar.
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
      if (applied.showHidden === false && (await rightTypes(bob)).includes('localgraph')) break;
    }
    ctx.check('bob1 applied showHidden:false', applied.showHidden === false, applied);
    ctx.check('bob1 applied it live (same plugin instance, no reload)', applied.same === true, applied);
    ctx.check('bob1 no longer shows .agents', !(await hiddenShown(bob)));
    ctx.check('bob1\'s right sidebar has the local graph from the team layout', (await rightTypes(bob)).includes('localgraph'), await rightTypes(bob));
    const own = await bob.eval(() => window.app.plugins.plugins['orbit-split-explorer'].settings.author ?? null);
    ctx.check('bob1 kept its own history author (a local key)', own !== 'maint', own);
    await ctx.shot(bob, 'after-apply');
  },
};
