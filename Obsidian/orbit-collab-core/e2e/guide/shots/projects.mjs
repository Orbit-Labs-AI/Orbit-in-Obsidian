import { waitFor, layout, rightClick, command, byText, rectOf } from '../ui.mjs';

const VIEW = '.workspace-leaf-content[data-type="orbit-projects"]';
const S = {
  folder: { fn: `$ => $.textRect($.row('产品与研发/轻舟日程', $.pane('middle'))?.querySelector('.nav-folder-title-content'))`, describe: 'the folder name 轻舟日程' },
  openItem: { fn: `$ => $.menuItem('打开项目工作区')`, describe: 'the menu item 打开项目工作区' },
  connect: '.modal.orbit-projects-connect',
  autoConnect: '.modal.orbit-projects-connect [data-auto-connect="true"]',
  setting: name => ({ fn: `$ => $.field(${JSON.stringify(name)}, $.q('.modal.orbit-projects-connect'))`, describe: `the row ${name} of the connect dialog` }),
  tokenButton: { fn: `$ => $.field('粘贴令牌', $.q('.modal.orbit-projects-connect'))?.querySelector('button')`, describe: 'the 连接 button of 粘贴令牌' },
  view: $ => $.viewEl('orbit-projects'),
  row: n => ({ fn: `$ => $.q('${VIEW} .orbit-projects-row[data-number="${n}"]')`, describe: `the row of #${n}` }),
  review: n => ({ fn: `$ => $.q('${VIEW} .orbit-projects-row[data-number="${n}"] .orbit-projects-review')`, describe: `the review chip of #${n}` }),
  pulls: byText(`${VIEW} button`, '拉取请求'),
  mine: byText(`${VIEW} button`, '与我相关'),
  workspace: n => ({ fn: `$ => { const leaf = $.q('${VIEW}'), row = $.q('${VIEW} .orbit-projects-row[data-number="${n}"]'); if (!leaf || !row) return null; const a = leaf.getBoundingClientRect(), b = row.getBoundingClientRect(); return { x: a.x, y: a.y, width: a.width, height: b.bottom - a.y }; }`, describe: `the project workspace from its header to the row of #${n}` }),
};

export default [
  {
    id: 'project-open', title: '打开项目工作区', device: 'bob1',
    async prepare({ host }) {
      await layout(host, { left: true, right: false });
      await host.eval(async () => {
        const ws = window.app.workspace;
        if (!ws.getLeavesOfType('empty').some(leaf => leaf.getRoot() === ws.rootSplit)) await ws.getLeaf('tab').setViewState({ type: 'empty' });
        ws.setActiveLeaf(ws.getLeavesOfType('empty').find(leaf => leaf.getRoot() === ws.rootSplit), { focus: false });
        const plugin = window.app.plugins.plugins['orbit-split-explorer'], view = ws.getLeavesOfType('split-explorer-middle')[0]?.view;
        if (plugin.targetFolder?.('middle')?.path !== '产品与研发') plugin.setScope(view, '产品与研发');
        return true;
      });
      const name = await rectOf(host, S.folder);
      await rightClick(host, S.folder, { offset: { x: name.width + 10, y: name.height / 2 } });
      await waitFor(host, S.openItem, { label: 'the folder menu' });
    },
    steps: [
      { target: S.folder, text: '绑定了 GitHub 仓库的项目文件夹，右键它。' },
      { target: S.openItem, text: '选“打开项目工作区”，也可以用命令“打开项目”。' },
    ],
    clip: { target: $ => $.rect($.row('产品与研发/轻舟日程', $.pane('middle')), $.menu()), extend: { top: 12, left: 12, right: 2, bottom: 12 } },
    blank: ['.workspace-split.mod-root', '.workspace-split.mod-left-split .workspace-tab-header-container'],
  },
  {
    id: 'project-view', title: '项目工作区', device: 'bob1',
    async prepare({ host }) {
      await layout(host, { left: false, right: false });
      await host.eval(async () => { await window.app.plugins.plugins['orbit-projects'].api.open({ project: 'qingzhou' }); return true; });
      await waitFor(host, S.review(15), { label: 'pull request 15 with its review chip', timeout: 20000 });
    },
    steps: [
      { target: S.mine, text: '默认只列与你相关的拉取请求和议题。' },
      { target: S.review(15), text: '“请你审阅”表示有人请你审这个拉取请求。' },
      { target: S.row(15), text: '点一行打开详情，在 Obsidian 里评论、通过或要求修改；每次发出前会确认一次。' },
    ],
    clip: { target: S.workspace(15), extend: { bottom: 20 } },
    pad: 0,
    blank: ['.workspace-ribbon.mod-primary'],
  },
  {
    id: 'project-connect', title: '连接 GitHub', device: 'bob1',
    async prepare({ host }) {
      await layout(host, { left: false, right: false });
      const opened = await host.eval(() => {
        const plugin = window.app.plugins.plugins['orbit-projects'], base = plugin.settings.apiBase;
        try { plugin.settings.apiBase = 'https://api.github.com'; plugin.openConnect(); } finally { plugin.settings.apiBase = base; }
        return plugin.settings.apiBase === base;
      });
      if (!opened) throw new Error('the API address was not put back');
      await waitFor(host, S.connect, { label: 'the connect dialog' });
    },
    steps: [
      { target: S.autoConnect, text: '优先点“自动使用当前同步的 GitHub 身份（推荐）”旁的连接按钮，直接复用本机已有的同步凭据一键关联你的账号。' },
      { target: S.setting('粘贴令牌'), text: '也可以手动粘贴一个细粒度个人令牌，' },
      { target: S.tokenButton, text: '再点它旁边的“连接”。令牌按账号隔离保存在这台电脑的密钥存储里，不要写进任何笔记。' },
      { target: S.setting('使用 GitHub CLI'), text: '电脑上登录过 GitHub CLI 时，可以直接按你的账号匹配连接。' },
      { target: S.setting('使用 Git 凭据'), text: '也可以直接读取同步这个库时 Git 已经保存的 github.com 凭据，不会弹出密码框。' },
    ],
    clip: S.connect, alone: true,
  },
];
