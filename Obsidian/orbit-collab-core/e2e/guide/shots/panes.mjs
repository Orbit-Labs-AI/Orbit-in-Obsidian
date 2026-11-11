// Orbit Split View: the three panes of the left sidebar and the switches of a pane's row.
import { waitFor, layout } from '../ui.mjs';

// Selectors of these shots (split-explorer/main.js paintRow: the row, folder switches, actions with data-kind).
const S = {
  row: name => ({ fn: `$ => $.pane(${JSON.stringify(name)})?.querySelector('.split-explorer-row')`, describe: `the row of the ${name} pane` }),
  agentMark: '.split-explorer-pane-mark',
  // The three panes from the upper row down to the vault switcher at the sidebar's foot, and a strip of the empty tab
  // beside them for the badges.
  sidebar: $ => { const side = $.q('.workspace-split.mod-left-split'), foot = side && $.q('.workspace-sidedock-vault-profile', side), top = $.pane('upper')?.querySelector('.split-explorer-row');
    const r = side.getBoundingClientRect(), y = (top ? top.getBoundingClientRect().y : r.y) - 6; return { x: r.x, y, width: r.width + 44, height: (foot ? foot.getBoundingClientRect().y : r.bottom) - y }; },
  middle: $ => $.pane('middle'),
  middleAction: kind => ({ fn: `$ => $.pane('middle')?.querySelector('.split-explorer-actions ${kind}')`, describe: `${kind} in the middle pane's row` }),
};
const NEW = '.split-explorer-action:first-child', REVIEW = '[data-kind="review"]', LOGS = '[data-kind="record"]', AGENT_DOCS = '[data-kind="audit"]';

// An empty tab in the main area, folders open in both panes, and the review switch as wanted.
async function arrange(host, { review = false } = {}) {
  await layout(host, { left: true, right: false });
  await host.eval(async review => {
    const ws = window.app.workspace, plugin = window.app.plugins.plugins['orbit-split-explorer'];
    if (!ws.getLeavesOfType('empty').some(leaf => leaf.getRoot() === ws.rootSplit)) await ws.getLeaf('tab').setViewState({ type: 'empty' });
    ws.setActiveLeaf(ws.getLeavesOfType('empty').find(leaf => leaf.getRoot() === ws.rootSplit), { focus: false });
    const upper = ws.getLeavesOfType('file-explorer')[0]?.view, middle = ws.getLeavesOfType('split-explorer-middle')[0]?.view;
    if (plugin.targetFolder?.('upper')?.path !== '公司') plugin.setScope(upper, '公司');
    if (plugin.targetFolder?.('middle')?.path !== '产品与研发') plugin.setScope(middle, '产品与研发');
    for (const [view, path] of [[upper, '公司/会议记录'], [middle, '产品与研发/轻舟日程']]) await view?.fileItems?.[path]?.setCollapsed?.(false);
    plugin.setReview(middle, review);
    await new Promise(resolve => setTimeout(resolve, 600));
    return true;
  }, review);
}

export default [
  {
    id: 'panes', title: '侧边栏的三栏', device: 'bob1',
    async prepare({ host }) { await arrange(host); await waitFor(host, S.agentMark, { label: 'the folded Agent pane' }); },
    steps: [
      { target: S.row('upper'), text: '上栏放公司、团队、知识与指南。点左边的图标只看那个文件夹，再点一下看这一栏的全部。', badge: 'right' },
      { target: S.row('middle'), text: '中栏放产品与研发、市场与增长、商务与销售、品牌与设计和其他职能，用法和上栏一样。', badge: 'right' },
      { target: S.row('agent'), text: '下栏是 Agent 和插件维护的文件，默认收起；点这一行的机器人图标展开。', badge: 'right' },
    ],
    clip: S.sidebar,
    // The strip of the main area beside the sidebar holds the badges; its tab's header and the sidebar's own tab bar
    // above the panes would show there cut in half.
    blank: ['.workspace-split.mod-root', '.workspace-split.mod-left-split .workspace-tab-header-container'],
  },
  {
    id: 'pane-switches', title: '新建和三个开关', device: 'bob1',
    async prepare({ host }) { await arrange(host, { review: true }); },
    cleanup: ({ host }) => arrange(host, { review: false }),
    steps: [
      { target: S.middleAction(NEW), text: '点“新建”，在这一栏选中的文件夹里建笔记；右键它可以新建文件夹。' },
      { target: S.middleAction(REVIEW), text: '“待审阅”上的数字是等你审阅的页面数，点它只列这些页面。' },
      { target: S.middleAction(LOGS), text: '“日志”显示迭代记录这类日志。' },
      { target: S.middleAction(AGENT_DOCS), text: '“Agent 文档”显示 Agent 写的调研和审计。开关只改变显示，页面不会移动。' },
    ],
    // The pane between its edges: no strip of the ribbon, the main area or the next pane's row.
    clip: { target: S.middle, extend: { top: 34, right: -5, bottom: -5, left: -5 } },
  },
];
