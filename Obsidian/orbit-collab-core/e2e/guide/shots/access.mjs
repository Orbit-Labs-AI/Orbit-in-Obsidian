// Folder owners and edit permissions (Orbit Identity's access, Orbit Split View's folder menu).
import { openNote, waitFor, layout, rightClick, click, byText, rectOf } from '../ui.mjs';

// Selectors of these shots (split-explorer/main.js accessMenu, orbit-identity/src/access.js AccessModal and the bar).
const S = {
  folder: path => ({ fn: `$ => $.textRect($.row(${JSON.stringify(path)}, $.pane('middle'))?.querySelector('.nav-folder-title-content'))`, describe: `the folder name ${path} in the middle pane` }),
  item: title => ({ fn: `$ => $.menuItem(${JSON.stringify(title)})`, describe: `the menu item ${title}` }),
  dialog: '.modal.orbit-access-dialog',
  line: label => ({ fn: `$ => $.all('.modal.orbit-access-dialog .orbit-access-line').find(row => row.querySelector('.orbit-ui-field-label')?.textContent.trim() === ${JSON.stringify(label)})`, describe: `the line ${label} in the dialog` }),
  history: byText('.modal.orbit-access-dialog [role="tab"]', '历史'),
  bar: '.workspace-leaf.mod-active .orbit-access-bar',
  barText: { fn: `$ => $.textRect($.q('.workspace-leaf.mod-active .orbit-access-bar .orbit-access-bar-text'))`, describe: 'the words of the owners bar' },
  ask: byText('.workspace-leaf.mod-active .orbit-access-bar button', '申请编辑'),
  rules: byText('.workspace-leaf.mod-active .orbit-access-bar button', '负责人与权限'),
};
const FOLDER = '市场与增长';

// The middle pane listing all its folders, so the marketing folder's own row shows.
async function showFolders(host) {
  await layout(host, { left: true, right: false });
  await host.eval(async () => {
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
  },
  {
    id: 'owners-dialog', title: '谁负责、谁能编辑', device: 'bob1',
    async prepare({ host }) {
      await showFolders(host);
      const name = await rectOf(host, S.folder(FOLDER));
      await rightClick(host, S.folder(FOLDER), { offset: { x: name.width + 10, y: name.height / 2 } });
      await click(host, S.item('负责人与权限…'));
      await waitFor(host, S.dialog, { label: 'the owners dialog' });
    },
    cleanup: ({ host }) => resetScope(host),
    steps: [
      { target: S.line('负责人'), text: '“负责人”是管这个文件夹的人。' },
      { target: S.line('编辑者'), text: '“编辑者”是还能在这里修改的人；“仅负责人”表示只有负责人。' },
      { target: S.line('职责'), text: '“职责”写着负责人在这里管什么。' },
      { target: S.history, text: '“历史”列出这里的修改和权限变更。' },
    ],
    clip: S.dialog,
  },
  {
    id: 'ask-to-edit', title: '申请编辑', device: 'bob1',
    async prepare({ host, seed }) { await layout(host, { left: true, right: true }); await openNote(host, seed.pages.plan); await waitFor(host, S.bar, { label: 'the owners bar' }); },
    steps: [
      { target: S.barText, text: '你没有编辑权限的笔记，顶部写着谁负责。现在只是提示，不会锁定。' },
      { target: S.ask, text: '需要修改时点“申请编辑”，负责人会收到一个任务。' },
      { target: S.rules, text: '点“负责人与权限”看这里的规则。' },
    ],
    clip: { target: S.bar, extend: { top: 44, left: 0, right: 0, bottom: 90 } },
  },
];
