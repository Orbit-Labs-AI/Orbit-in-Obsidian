import { openNote, waitFor, layout, click, setWindow } from '../ui.mjs';

const VIEW = '.workspace-leaf-content[data-type="orbit-changes"]';
const S = {
  bubble: '.workspace-leaf.mod-active .orbit-comments-margin-chip',
  tool: '.workspace-leaf.mod-active .orbit-comments-margin-changes',
  history: { fn: `$ => $.q('${VIEW} .orbit-changes-nodes')`, describe: 'the history: the graph and its changes' },
  diff: { fn: `$ => { const view = $.viewEl('orbit-changes'), bottom = view ? view.getBoundingClientRect().bottom : Infinity, parts = $.all('${VIEW} .orbit-changes-fold-run, ${VIEW} .orbit-changes-block'), shown = parts.filter(el => el.getBoundingClientRect().bottom <= bottom); return shown.length ? $.rect(shown[0], shown.at(-1)) : null; }`,
    describe: 'the diff, from the folded unchanged lines to the last changed block that the window shows whole' },
  highlight: { fn: `$ => $.q('${VIEW} [data-action="highlight"]') || $.text('${VIEW} button', '在笔记中高亮')`, describe: 'the 在笔记中高亮 button' },
};

export default [
  {
    id: 'changes-open', title: '查看别人的修改', device: 'bob1',
    async prepare({ host, seed, sleep }) {
      await layout(host, { left: true, right: false });
      await openNote(host, seed.pages.requirements);
      const scrolled = await host.eval(() => { const view = window.app.workspace.activeLeaf?.view, top = view?.editor?.getScrollInfo?.()?.top || 0; if (top > 0) { view.editor.scrollTo(0, 0); view.currentMode?.applyScroll?.(0); } return top > 0; });
      if (scrolled) await sleep(1500);
      await waitFor(host, S.tool, { label: 'the changes button' });
    },
    steps: [
      { target: S.tool, text: '每页右侧都有“修改记录”按钮；有圆点时说明别人改过这一页，点它看改动。', badge: 'left' },
      { target: S.bubble, text: '旁边是“评论”按钮，数字是这一页的讨论数，点它展开讨论。', badge: 'left' },
    ],
    clip: { target: $ => {
      const title = $.q('.workspace-leaf.mod-active .inline-title'), chip = $.q('.workspace-leaf.mod-active .orbit-comments-margin-chip'), tool = $.q('.workspace-leaf.mod-active .orbit-comments-margin-changes');
      const r = $.rect(title, chip, tool), low = Math.max(chip.getBoundingClientRect().bottom, tool.getBoundingClientRect().bottom);
      const row = $.all('.workspace-leaf.mod-active .metadata-property').map(el => el.getBoundingClientRect()).find(box => box.bottom >= low);
      return { x: r.x, y: r.y, width: r.width, height: (row ? row.bottom : low) - r.y };
    }, extend: { top: 16, left: 16, right: 16, bottom: -6 } },
  },
  {
    id: 'changes-view', title: '一页的修改记录', device: 'bob1',
    async prepare({ host, seed }) {
      await setWindow(host, { height: 900 });
      await layout(host, { left: false, right: false });
      await openNote(host, seed.pages.requirements);
      await click(host, S.tool);
      await waitFor(host, S.diff, { label: 'the changes tab' });
    },
    cleanup: ({ host }) => setWindow(host),
    steps: [
      { target: S.history, text: '左边是这一页的修改历史，画成 Git 图的样子：每个点是一次修改，颜色代表修改的人。点一个点看那次的改动，按住 Shift 再点另一个，看这一段合起来的改动。' },
      { target: S.diff, text: '右边是改动：新增的标绿，删掉的标红，改动的词单独标出；没改的段落折叠起来，点一下展开。' },
      { target: S.highlight, text: '点“在笔记中高亮”，回到笔记里看改了哪几段。' },
    ],
    clip: { target: $ => { const view = $.viewEl('orbit-changes'), r = view.getBoundingClientRect();
      const bottom = Math.max(...$.all('.orbit-changes-nodes, .orbit-changes-fold-run, .orbit-changes-block', view).map(el => el.getBoundingClientRect().bottom).filter(edge => edge <= r.bottom));
      return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, bottom - r.y + 24) }; } },
    pad: 0,
    hide: ['.status-bar'],
  },
];
