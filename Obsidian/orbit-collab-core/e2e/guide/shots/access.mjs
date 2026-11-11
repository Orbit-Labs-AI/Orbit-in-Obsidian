// Folder owners and edit permissions (Orbit Identity's access, Orbit Split View's folder menu).
import { openNote, waitFor, layout, rightClick, click, byText, rectOf } from '../ui.mjs';

// Selectors of these shots (split-explorer/main.js accessMenu, orbit-identity/src/access.js AccessModal and the bar).
const S = {
  folder: path => ({ fn: `$ => $.textRect($.row(${JSON.stringify(path)}, $.pane('middle'))?.querySelector('.nav-folder-title-content'))`, describe: `the folder name ${path} in the middle pane` }),
  item: title => ({ fn: `$ => $.menuItem(${JSON.stringify(title)})`, describe: `the menu item ${title}` }),
  dialog: '.modal.orbit-access-dialog',
  line: label => ({ fn: `$ => $.all('.modal.orbit-access-dialog .orbit-access-line').find(row => row.querySelector('.orbit-ui-field-label')?.textContent.trim() === ${JSON.stringify(label)})`, describe: `the line ${label} in the dialog` }),
  // The dialog's two pages are a segmented control; each button names its page in data-tab.
  history: { fn: `$ => $.q('.modal.orbit-access-dialog [data-tab="history"]') || $.text('.modal.orbit-access-dialog button', '历史')`, describe: 'the dialog’s 历史 tab' },
  bar: '.workspace-leaf.mod-active .orbit-access-bar',
  barText: { fn: `$ => $.textRect($.q('.workspace-leaf.mod-active .orbit-access-bar .orbit-access-bar-text'))`, describe: 'the words of the owners bar' },
  ask: byText('.workspace-leaf.mod-active .orbit-access-bar button', '申请编辑'),
  rules: byText('.workspace-leaf.mod-active .orbit-access-bar button', '负责人与权限'),
};
const FOLDER = '市场与增长';

// The middle pane listing all its folders, so the marketing folder's own row shows, and an empty tab in front, so no
// note that an earlier shot left open is highlighted in the panes.
async function showFolders(host) {
  await layout(host, { left: true, right: false });
  await host.eval(async () => {
    const ws = window.app.workspace;
    if (!ws.getLeavesOfType('empty').some(leaf => leaf.getRoot() === ws.rootSplit)) await ws.getLeaf('tab').setViewState({ type: 'empty' });
    ws.setActiveLeaf(ws.getLeavesOfType('empty').find(leaf => leaf.getRoot() === ws.rootSplit), { focus: false });
    const plugin = window.app.plugins.plugins['orbit-split-explorer'], view = window.app.workspace.getLeavesOfType('split-explorer-middle')[0]?.view;
    if (plugin.targetFolder?.('middle')?.path) plugin.setScope(view, '');
    await new Promise(resolve => setTimeout(resolve, 500));
    return true;
  });
}
async function resetScope(host) {
  await host.eval(() => { const plugin = window.app.plugins.plugins['orbit-split-explorer'], view = window.app.workspace.getLeavesOfType('split-explorer-middle')[0]?.view; plugin.setScope(view, '产品与研发'); return true; });
}

export default [
  {
    id: 'owners-menu', title: '文件夹的负责人与权限', device: 'bob1',
    async prepare({ host }) {
      await showFolders(host);
      const name = await rectOf(host, S.folder(FOLDER));
      await rightClick(host, S.folder(FOLDER), { offset: { x: name.width + 10, y: name.height / 2 } });
      await waitFor(host, S.item('负责人与权限…'), { label: 'the folder menu' });
    },
    cleanup: ({ host }) => resetScope(host),
    steps: [
      { target: S.folder(FOLDER), text: '在侧边栏的文件夹上点右键。' },
      { target: S.item('负责人与权限…'), text: '选“负责人与权限…”。' },
    ],
    clip: { target: $ => $.rect($.row('市场与增长', $.pane('middle')), $.menu()), extend: { top: 12, left: 12, right: 12, bottom: 12 } },
    // The menu hangs from the page's body; the sidebar's tab bar above and the main area beside it are blanked.
    blank: ['.workspace-split.mod-root', '.workspace-split.mod-left-split .workspace-tab-header-container'],
  },
  {
    id: 'owners-dialog', title: '谁负责、谁能编辑', device: 'bob1',
    async prepare({ host }) {
      await showFolders(host);
      const name = await rectOf(host, S.folder(FOLDER));
      await rightClick(host, S.folder(FOLDER), { offset: { x: name.width + 10, y: name.height / 2 } });
      await click(host, S.item('负责人与权限…'));
      await waitFor(host, S.dialog, { label: 'the owners dialog' });
      // The dialog focuses its first tab; after keys typed in earlier shots the keyboard focus ring would show on it.
      await host.eval(() => { document.activeElement?.blur?.(); return true; });
    },
    cleanup: ({ host }) => resetScope(host),
    steps: [
      { target: S.line('负责人'), text: '“负责人”是管这个文件夹的人。' },
      { target: S.line('编辑者'), text: '“编辑者”是还能在这里修改的人；“仅负责人”表示只有负责人。' },
      { target: S.line('职责'), text: '“职责”写着负责人在这里管什么。' },
      { target: S.history, text: '“历史”列出这里的修改和权限变更。' },
    ],
    clip: S.dialog, alone: true,
  },
  {
    id: 'owners-ask', title: '申请编辑', device: 'bob1',
    async prepare({ host, seed }) { await layout(host, { left: true, right: true }); await openNote(host, seed.pages.plan); await waitFor(host, S.bar, { label: 'the owners bar' }); },
    steps: [
      { target: S.barText, text: '你没有编辑权限的笔记，顶部写着谁负责。现在只是提示，不会锁定。' },
      { target: S.ask, text: '需要修改时点“申请编辑”，负责人会收到一个任务。' },
      { target: S.rules, text: '点“负责人与权限”看这里的规则。' },
    ],
    // From the note's header to the title, between the two sidebars; the tab bar above and the right sidebar, where
    // the third badge reaches, are blanked.
    clip: { target: S.bar, extend: { top: 34, left: -5, right: -5, bottom: 90 } },
    blank: ['.workspace-split.mod-root .workspace-tab-header-container', '.workspace-split.mod-right-split'],
  },
];
