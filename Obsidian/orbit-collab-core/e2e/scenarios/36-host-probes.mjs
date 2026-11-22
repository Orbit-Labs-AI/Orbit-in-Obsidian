import { waitSynced, writeNote, sleep } from '../lib.mjs';
import { startMockGitHub, sampleState } from '../mock-github.mjs';

export const PROBE_NOTE = '产品与研发/宿主探针/任务里的代码块.md';
export const RENDER_WAIT_MS = 1500;
export const IMAGE_WAIT_MS = 1500;
const FENCE_NOTE = ['---', 'origin: human', '---', '', '- [ ] 任务行', '      ```js', '      console.log("probe");', '      ```', '', '后面的一段。', ''].join('\n');

export function fenceShape(path) {
  const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path);
  const root = leaf?.view?.previewMode?.containerEl || leaf?.view?.containerEl;
  const item = root ? [...root.querySelectorAll('li')].find(node => node.textContent.includes('任务行')) : null;
  if (!item) return { rendered: false };
  const code = item.querySelector('pre code');
  return {
    rendered: true,
    task: Boolean(item.querySelector('input[type="checkbox"]')),
    codeInItem: Boolean(code),
    language: code ? [...code.classList].find(name => name.startsWith('language-')) || null : null,
    codeText: code ? code.textContent.trim().slice(0, 120) : null,
    backticksAsText: !code && item.textContent.includes('```'),
    itemText: item.textContent.replace(/\s+/g, ' ').trim().slice(0, 160),
  };
}

export default {
  name: 'host-probes', fixture: 'teamhub', devices: ['maint'], timeout: 180000,
  title: 'Host probes for other owners: how Reading view renders a fence indented 6 spaces under a task item, and whether a detached <img> starts loading',
  async run(ctx) {
    const host = ctx.hosts.maint;
    await waitSynced(host);
    await writeNote(host, PROBE_NOTE, FENCE_NOTE);
    await host.eval(async path => {
      const leaf = window.app.workspace.getLeaf('tab');
      await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { state: { mode: 'preview' } });
      return true;
    }, PROBE_NOTE);
    await sleep(RENDER_WAIT_MS);
    const fence = await host.eval(fenceShape, PROBE_NOTE);
    ctx.check('Reading view renders the task item that holds a fence indented 6 spaces (observation for Orbit Decisions)', fence.rendered && fence.task, fence);
    ctx.note(fence.codeInItem ? `the indented lines are a code block inside the task item (${fence.language || 'no language'}): ${JSON.stringify(fence.codeText)}` : `the indented lines are not a code block inside the task item${fence.backticksAsText ? '; the backticks show as text' : ''}`);

    const mock = await startMockGitHub({ state: sampleState() });
    try {
      const marker = `${Date.now()}`;
      await host.eval((base, marker) => {
        const detached = document.createElement('img');
        detached.src = `${base}/probe/detached-${marker}.png`;
        const held = document.createElement('template');
        held.innerHTML = `<img src="${base}/probe/template-${marker}.png">`;
        const scratch = document.createElement('div');
        scratch.innerHTML = `<img src="${base}/probe/scratch-${marker}.png">`;
        const attached = document.body.appendChild(document.createElement('img'));
        attached.hidden = true;
        attached.src = `${base}/probe/attached-${marker}.png`;
        window.__e2eProbeImages = [detached, held, scratch, attached];
        return true;
      }, mock.url, marker);
      await sleep(IMAGE_WAIT_MS);
      const asked = name => mock.requests.some(request => request.path === `/probe/${name}-${marker}.png`);
      const images = { attached: asked('attached'), detached: asked('detached'), scratchDiv: asked('scratch'), template: asked('template') };
      ctx.check('the image probe can tell loading apart: an attached <img> loads and one inside a <template> never does (observation for Orbit Decisions)', images.attached === true && images.template === false, images);
      ctx.note(`a detached <img> ${images.detached ? 'starts loading' : 'does not load'}; an <img> parsed into a detached scratch <div> ${images.scratchDiv ? 'starts loading' : 'does not load'}`);
    } finally {
      await host.eval(() => { for (const node of window.__e2eProbeImages || []) node.remove?.(); delete window.__e2eProbeImages; for (const leaf of window.app.workspace.getLeavesOfType('markdown')) if (leaf.view?.file?.path?.startsWith('产品与研发/宿主探针/')) leaf.detach(); return true; }).catch(() => {});
      await mock.close?.();
    }
  },
};
