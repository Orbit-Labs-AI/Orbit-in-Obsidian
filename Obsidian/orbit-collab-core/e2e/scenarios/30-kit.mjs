// Orbit UI kit, round Feature 12 (0.1.0-dev.6): a gallery of every component of orbit-collab-core/ui-kit.js, built
// with its helpers in a tab of the test host and photographed in the light and the dark theme at 1,000 and 600 px
// (the tab's width), with the hover-expanded state of an expanding button, the open Display popover, a toolbar's More
// menu, a folded group and a real dialog. Mechanical checks: an expanding label is 0 px wide at rest and wider on hover,
// the segmented thumb moves to the chosen option, a popover closes on Escape and gives focus back (inside a dialog
// too, which stays open), a closed popover leaves no document or window listener behind, a narrow toolbar folds
// controls into More and stays one 36 px row, a folded group's body is 0 px high, and the sizes are 24, 28 and 32 px.
// The kit sweep's additions (0.1.0-dev.6) have a section and checks of their own: a trailing chevron that turns over
// while its button is expanded, a link that wraps inside its sentence, value chips, and an avatar filter with +n.
// A meta-line section checks that a wrapped line never starts with the separator and that one line looks as before.
// Round Feature 13 (0.1.0-dev.7) adds the widgets and charts of ui-widgets.js and ui-charts.js: a home-screen grid of
// tiles in each size family with figures and every chart on synthetic numbers, and a second grid in edit mode; the
// check is that the grid packs its tiles in columns and that every chart draws. The dashboard's additions to the kit
// have samples there too: legend keys with icons and values, a table whose rows decorate() marks, and small figures
// (stat size "s") in a row of facts with a change shown as a multiple.
// The gallery needs the kit modules themselves, apart from any plugin's bundle, so the scenario evaluates the modules
// and their relative requires in the page (as build.mjs bundles them), with Obsidian's own setIcon (through a view's
// addAction) and Scope (app.scope's class).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitSynced, sleep } from '../lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.resolve(here, '../../..');

// The kit modules and every module they require by a relative path, keyed like build.mjs keys them, with each module's
// relative requires resolved to keys. The first entry is the kit; the others (widgets, charts) load after it.
async function bundle(...entries) {
  const modules = {};
  async function visit(file) {
    const key = path.relative(SOURCE, file).split(path.sep).join('/');
    if (modules[key]) return key;
    modules[key] = { code: await readFile(file, 'utf8'), deps: {} };
    for (const match of modules[key].code.matchAll(/require\((["'])(\.[^"']+)\1\)/g)) {
      let target = path.resolve(path.dirname(file), match[2]);
      if (!path.extname(target)) target += '.js';
      modules[key].deps[match[2]] = await visit(target);
    }
    return key;
  }
  const keys = [];
  for (const entry of entries) keys.push(await visit(path.join(SOURCE, 'orbit-collab-core', entry)));
  return { entry: keys[0], entries: keys, modules };
}

// Page: a main-area tab for the gallery with both sidebars folded, and the kit loaded with Obsidian's setIcon (the one
// addAction draws with) and Scope (the class of app.scope).
async function install(pack) {
  const app = window.app;
  app.workspace.leftSplit?.collapse?.(); app.workspace.rightSplit?.collapse?.();
  const leaf = app.workspace.getLeaf('tab');
  await leaf.setViewState({ type: 'empty', active: true });
  const view = leaf.view;
  if (typeof view?.addAction !== 'function') return { ok: false, reason: 'the empty view has no addAction' };
  const setIcon = (parent, id) => {
    const action = view.addAction(id, '', () => {});
    const svg = action.querySelector('svg');
    action.remove();
    parent.replaceChildren(...(svg ? [svg] : []));
  };
  const Scope = app.scope?.constructor;
  const obsidian = { setIcon, Scope: typeof Scope?.prototype?.register === 'function' ? Scope : undefined };
  const cache = {};
  const load = key => {
    if (cache[key]) return cache[key].exports;
    const module = cache[key] = { exports: {} };
    const { code, deps } = pack.modules[key];
    new Function('require', 'module', 'exports', code)(name => (name === 'obsidian' ? obsidian : load(deps[name])), module, module.exports);
    return module.exports;
  };
  const kit = load(pack.entry);
  const [widgets, charts] = (pack.entries || []).slice(1).map(load);
  const probe = document.createElement('span'); setIcon(probe, 'plus');
  window.__orbitKit = { kit, widgets, charts, leaf, view, theme: document.body.classList.contains('theme-dark') ? 'dark' : 'light' };
  return { ok: true, helpers: Object.keys(kit).length, widgets: Object.keys(widgets || {}).length, charts: Object.keys(charts || {}).length, icon: Boolean(probe.querySelector('svg')), scope: Boolean(obsidian.Scope) };
}

// Page: the gallery, built only with the kit's helpers (a little layout CSS of its own frames the sections).
function gallery() {
  const { kit, view } = window.__orbitKit, doc = document;
  doc.getElementById('orbit-kit-gallery-style')?.remove();
  const style = doc.head.appendChild(doc.createElement('style'));
  style.id = 'orbit-kit-gallery-style';
  style.textContent = `
    .orbit-kit-host { padding: 0 !important; display: block !important; position: relative; overflow: hidden !important; }
    .orbit-kit-gallery { box-sizing: border-box; height: 100%; overflow: auto; padding: 14px 20px 120px; background: var(--background-primary); color: var(--text-normal); font: 13px/1.4 var(--font-interface); }
    .orbit-kit-gallery .kg-h { margin: 20px 0 6px; padding-bottom: 6px; border-bottom: 1px solid var(--background-modifier-border); color: var(--text-muted); font: 600 12px/1.3 var(--font-interface); }
    .orbit-kit-gallery .kg-h:first-child { margin-top: 0; }
    .orbit-kit-gallery .kg-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; margin: 8px 0; }
    .orbit-kit-gallery .kg-label { flex: 0 0 72px; color: var(--text-faint); font-size: 12px; }
    .orbit-kit-gallery .kg-pane { min-width: 0; margin: 8px 0; padding: 0 10px 8px; border: 1px solid var(--background-modifier-border); border-radius: 10px; }
    .orbit-kit-gallery .kg-pane.mod-side { width: 360px; max-width: 100%; box-sizing: border-box; background: var(--background-secondary); }
    .orbit-kit-gallery .kg-note { color: var(--text-faint); font-size: 12px; }
    .orbit-kit-gallery .kg-sentence { max-width: 340px; margin: 0; font-size: 14px; line-height: 1.6; }
    .orbit-kit-gallery .kg-meta-narrow { width: 200px; }
    .orbit-kit-gallery .kg-meta-one { width: max-content; }
    .orbit-kit-gallery .kg-meta-card { width: 260px; box-sizing: border-box; padding: 8px 10px; }
    .orbit-kit-gallery .kg-meta-card > .kg-meta-title { margin-bottom: 4px; font: 600 13px/1.4 var(--font-interface); }
    .orbit-kit-gallery .kg-widgets { margin: 12px 0; }
    .orbit-kit-gallery .kg-widgets.mod-edit { max-width: 760px; margin-top: 24px; }
    .orbit-kit-gallery .kg-facts { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px 28px; }
    .orbit-kit-gallery .kg-chip.orbit-person { width: 16px; height: 16px; min-width: 16px; border-width: 0; font-size: 7px; }
    /* The kit's separator rule before 0.1.0-dev.6, for the comparison of the single-line look only. */
    .orbit-kit-gallery .kg-old-meta.orbit-ui-meta > *::after { content: none !important; }
    .orbit-kit-gallery .kg-old-meta.orbit-ui-meta > * { margin-inline-end: 0 !important; }
    .orbit-kit-gallery .kg-old-meta.orbit-ui-meta > * + *::before { content: "·"; margin-inline-end: 8px; color: var(--text-faint); }
    .orbit-kit-gallery .kg-old-meta.orbit-ui-meta > :is(.orbit-ui-chip, .orbit-person, .orbit-ui-meta-plain)::before { content: none; }`;
  const host = view.contentEl;
  host.replaceChildren(); host.classList.add('orbit-kit-host');
  const g = kit.el(host, 'div', 'orbit-kit-gallery');
  const h = text => kit.el(g, 'div', 'kg-h', text);
  const line = (parent, label) => { const row = kit.el(parent, 'div', 'kg-row'); if (label) kit.el(row, 'span', 'kg-label', label); return row; };
  const ids = window.__orbitKit.ids = {};
  const scratch = doc.createElement('div');
  const people = (parent, logins) => kit.avatarStack(parent, logins, { renderPerson: (to, login) => window.app.plugins.plugins['orbit-identity']?.api?.renderPerson?.(to, login) });
  const LAYOUTS = [{ id: 'list', label: '列表', icon: 'list' }, { id: 'table', label: '表格', icon: 'table-2' }, { id: 'board', label: '看板', icon: 'columns-3' }, { id: 'canvas', label: '白板', icon: 'shapes' }];
  const TABS = [{ id: 'tasks', label: '任务', count: 71 }, { id: 'mentions', label: '提及', count: 1 }, { id: 'reviews', label: '审阅', count: 2 }, { id: 'decisions', label: '决策' }, { id: 'posts', label: '讨论' }];

  // Buttons: every variant in three sizes, then states, shortcut hints and groups.
  h('按钮 · Buttons');
  const matrix = kit.el(g, 'div', 'kg-buttons');
  for (const [name, variant] of [['Primary', 'primary'], ['Secondary', ''], ['Soft', 'soft'], ['Quiet', 'quiet'], ['Danger', 'danger'], ['Danger fill', 'primary danger'], ['Link', 'link']]) {
    const row = line(matrix, name);
    const sizes = ['small', '', 'large'].map(size => kit.button(row, { label: '新建任务', icon: 'plus', variant, size }));
    if (variant === 'primary') ids.sizes = sizes;
    kit.button(row, { label: '保存', variant });
    kit.button(row, { label: '不可用', icon: 'lock', variant, disabled: true });
  }
  const states = line(matrix, 'States');
  kit.button(states, { label: '已开启', icon: 'eye', pressed: true });
  const saving = kit.button(states, { label: '正在保存', icon: 'save', variant: 'primary' }); saving.classList.add('is-loading'); saving.setAttribute('aria-busy', 'true');
  const syncing = kit.button(states, { label: '同步', icon: 'refresh-cw' }); syncing.classList.add('is-loading'); syncing.setAttribute('aria-busy', 'true');
  ids.focus = kit.button(states, { label: '键盘焦点', icon: 'keyboard' });
  kit.button(states, { label: '新建任务', icon: 'plus', variant: 'primary', kbd: 'C' });
  kit.button(states, { label: '搜索', icon: 'search', kbd: '⌘K' });
  kit.button(states, { icon: 'settings', tooltip: '设置' });
  const groups = line(matrix, 'Groups');
  const split = kit.el(groups, 'div', 'orbit-ui-btn-group');
  kit.button(split, { label: '新建任务', icon: 'plus', variant: 'primary' }); kit.button(split, { icon: 'chevron-down', variant: 'primary', tooltip: '更多新建方式' });
  const align = kit.el(groups, 'div', 'orbit-ui-btn-group');
  for (const [icon, tooltip] of [['align-left', '左对齐'], ['align-center', '居中'], ['align-right', '右对齐']]) kit.button(align, { icon, tooltip, pressed: icon === 'align-left' });
  const pager = kit.el(groups, 'div', 'orbit-ui-btn-group');
  kit.button(pager, { label: '上一个', icon: 'chevron-left' }); kit.button(pager, { label: '下一个' });

  // Icon buttons and expanding buttons.
  h('图标按钮 · Icon buttons');
  const iconRow = line(g, 'Icon');
  kit.iconButton(iconRow, { icon: 'refresh-cw', label: '刷新' });
  kit.iconButton(iconRow, { icon: 'bell', label: '通知', badge: 3 });
  kit.iconButton(iconRow, { icon: 'pin', label: '固定', pressed: true });
  kit.iconButton(iconRow, { icon: 'trash-2', label: '删除', size: 'small' });
  kit.iconButton(iconRow, { icon: 'archive', label: '归档' }).disabled = true;
  const expandRow = line(g, 'Expanding');
  ids.expand = kit.iconButton(expandRow, { icon: 'list-filter', label: '筛选', expand: true });
  kit.iconButton(expandRow, { icon: 'sliders-horizontal', label: '显示', expand: true });
  kit.iconButton(expandRow, { icon: 'layers', label: '分组', expand: true, size: 'small' });
  const valued = kit.iconButton(expandRow, { icon: 'circle-dot', label: '状态: 进行中', expand: true }); valued.classList.add('has-value');
  kit.iconButton(expandRow, { icon: 'users', label: '成员', expand: true }).classList.add('is-open');
  kit.el(expandRow, 'span', 'kg-note', '静止 · 悬停 · 有值 · 展开');

  // Segmented controls.
  h('分段控件 · Segmented');
  const segRow = line(g, 'Options');
  ids.layout = kit.segmented(segRow, { label: '布局', value: 'list', options: LAYOUTS });
  kit.segmented(segRow, { label: '布局', value: 'board', iconsOnly: true, options: LAYOUTS });
  kit.segmented(segRow, { value: 'body', options: [{ id: 'body', label: '正文' }, { id: 'props', label: '含属性' }] });
  const tabRow = line(g, 'Tabs');
  kit.segmented(tabRow, { label: '列表', value: 'tasks', options: TABS });
  const legacy = kit.el(tabRow, 'div', 'orbit-ui-segmented');
  for (const [index, text] of ['未解决', '全部'].entries()) { const item = kit.el(legacy, 'button', '', text); item.type = 'button'; item.setAttribute('aria-pressed', String(index === 0)); }
  kit.el(tabRow, 'span', 'kg-note', '旧标记 (aria-pressed)');

  // A view: toolbar row 1, row 2 with member avatars and filter chips, then groups of rows.
  h('工具栏、筛选与列表 · Toolbar, filters and rows');
  const pane = kit.el(g, 'div', 'kg-pane');
  const build = (parent, title) => {
    const bar = kit.toolbar(parent);
    if (title) kit.el(bar.start, 'span', 'orbit-ui-toolbar-title', title);
    else kit.segmented(bar.start, { label: '列表', value: 'tasks', options: TABS });
    kit.search(bar.end, { placeholder: '搜索任务…', delay: 120 });
    const filter = kit.iconButton(bar.end, { icon: 'list-filter', label: '筛选', expand: true, badge: 2 }); filter.dataset.fold = '2';
    const display = kit.iconButton(bar.end, { icon: 'sliders-horizontal', label: '显示', expand: true, onClick: () => window.__orbitKit.display(display) }); display.dataset.fold = '3';
    kit.segmented(bar.end, { label: '布局', value: 'list', iconsOnly: true, options: LAYOUTS }).el.dataset.fold = '1';
    kit.button(bar.end, { label: '新建任务', icon: 'plus', variant: 'primary' });
    bar.fit();
    return { bar, filter, display };
  };
  const main = build(pane);
  ids.bar = main.bar; ids.display = main.display; ids.filter = main.filter;
  const sub = kit.toolbar(pane, { sub: true });
  kit.button(sub.start, { label: '全部', variant: 'quiet', size: 'small' });
  people(sub.start, ['maint', 'bob', 'alice']);
  kit.button(sub.start, { label: '与我相关', variant: 'quiet', size: 'small', pressed: true });
  kit.filterChip(sub.start, { icon: 'circle-dot', field: '状态', value: '进行中', onOpen: anchor => window.__orbitKit.display(anchor), onRemove() {} });
  kit.filterChip(sub.start, { icon: 'signal-high', field: '优先级', value: '高', onOpen() {}, onRemove() {} });
  kit.button(sub.start, { label: '清除', variant: 'quiet', size: 'small' });
  kit.el(sub.end, 'span', 'kg-note', '已完成 12 / 71');
  ids.sub = sub;

  const cols = '14px 14px minmax(0, 1fr) 112px 80px 60px 48px 24px';
  const list = kit.rows(pane, { cols });
  const TASKS = {
    'in-progress': [['high', '重新设计看板的列表视图', ['设计', 'UI'], 'Orbit Tools', '明天', ['maint', 'bob'], '2/5'],
      ['medium', '同步提交时检查编辑权限', ['同步'], 'Orbit Tools', '11月14日', ['maint']],
      ['urgent', '修复移动端标签页闪烁的问题，并补上回归说明与截图，标题很长用于检查截断', ['缺陷', '移动端', 'P0'], 'TeamHub', '昨天', ['bob', 'maint', 'alice', 'carol']]],
    'in-review': [['low', '审阅：新手指南第二版', [], '文档', '11月20日', ['alice']]],
    todo: [['none', '整理团队周会记录模板', ['流程'], '', '', []]],
  };
  const TITLES = { 'in-progress': '进行中', 'in-review': '待验收', todo: '待处理' };
  let first = true;
  for (const [status, tasks] of Object.entries(TASKS)) {
    const icon = kit.statusIcon(scratch, status);
    const group = kit.group(list, { key: status, title: TITLES[status], icon, count: status === 'todo' ? 41 : tasks.length, open: status !== 'todo', actions: [{ icon: 'plus', label: '新建任务', onClick() {} }] });
    if (status === 'in-progress') ids.group = group;
    for (const [priority, title, labels, project, due, assignees, progress] of tasks) {
      const row = kit.row(group.body, { selected: first && status === 'in-review', onOpen() {} });
      kit.statusIcon(kit.cell(row, 'mod-icon'), status);
      kit.priorityIcon(kit.cell(row, 'mod-icon'), priority);
      const name = kit.cell(row, 'mod-title', title);
      if (progress) kit.el(name, 'span', 'kg-note', `  ${progress}`);
      const tags = kit.cell(row, 'mod-chips');
      for (const label of labels.slice(0, 2)) kit.el(tags, 'span', 'orbit-ui-chip', label);
      if (labels.length > 2) kit.el(tags, 'span', 'kg-note', `+${labels.length - 2}`);
      kit.cell(row, 'mod-meta', project);
      const when = kit.cell(row, 'mod-num', due);
      if (due === '昨天') when.style.color = 'var(--text-error)';
      people(kit.cell(row, 'mod-icon'), assignees);
      kit.iconButton(kit.cell(row, 'mod-actions'), { icon: 'more-horizontal', label: '更多操作', size: 'small' });
    }
  }
  const feed = kit.rows(pane, { cols: '20px minmax(0, 1fr) 88px 64px' });
  feed.style.setProperty('--orbit-ui-detail-col', '2 / -1');
  const entry = kit.row(feed, { onOpen() {} });
  people(kit.cell(entry, 'mod-icon'), ['bob']);
  kit.cell(entry, 'mod-title', 'bob 修改了 产品设计与规划-初稿  +3 −1');
  kit.cell(entry, 'mod-meta', '产品规划');
  kit.cell(entry, 'mod-num', kit.relativeTime(Date.now() - 2 * 3600000));
  kit.cell(entry, 'mod-detail', '添加「好的！」');

  // The same toolbar in a 360px sidebar: controls fold into More and the row stays one line.
  h('窄工具栏 · Narrow toolbar (360 px)');
  const side = kit.el(g, 'div', 'kg-pane mod-side');
  ids.narrow = build(side, '团队动态').bar;

  // Search, standalone filter chips, switches.
  h('搜索、筛选标签与开关 · Search, filter chips, switches');
  const searchRow = line(g, 'Search');
  kit.search(searchRow, { placeholder: '搜索任务…', value: '看板' });
  kit.search(searchRow, { placeholder: '搜索…' });
  const field = kit.search(searchRow, { placeholder: '查找成员…' }); field.el.classList.remove('mod-expand'); field.el.style.width = '200px';
  const chipRow = line(g, 'Chips');
  kit.filterChip(chipRow, { icon: 'user', field: '成员', value: 'alphainfix', onOpen() {}, onRemove() {} });
  kit.filterChip(chipRow, { icon: 'tag', field: '类型', value: '评论', onOpen() {}, onRemove() {} });
  kit.filterChip(chipRow, { field: '文件夹', value: '产品与研发/Orbit Tools/Orbit Collab/迭代记录', onOpen() {}, onRemove() {} });
  const switchRow = line(g, 'Switch');
  kit.switchControl(switchRow, { value: true, label: '显示已完成' });
  kit.switchControl(switchRow, { value: false, label: '显示已取消' });
  kit.switchControl(switchRow, { value: true, label: '不可用' }).disabled = true;

  // Table with a sticky, sortable head.
  h('表格 · Table');
  const table = kit.rows(g, { cols: '14px minmax(0, 1fr) 80px 72px 56px' });
  table.classList.add('orbit-ui-table');
  const head = kit.el(table, 'div', 'orbit-ui-thead');
  kit.el(head, 'span', 'orbit-ui-th');
  for (const [text, sort, num] of [['标题', 'ascending'], ['项目'], ['负责人'], ['截止', '', true]]) {
    const th = kit.el(head, 'button', `orbit-ui-th${num ? ' mod-num' : ''}`, text); th.type = 'button';
    if (sort) th.setAttribute('aria-sort', sort);
  }
  for (const [status, title, project, who, due] of [['done', '发布开发版 0.1.0-dev.5', 'Orbit Tools', ['maint'], '11月10日'], ['canceled', '旧版看板的卡片阴影', 'Orbit Tools', ['bob'], ''], ['backlog', '为白板增加对齐线', 'Orbit Tools', [], '12月1日']]) {
    const row = kit.row(table, { onOpen() {} });
    kit.statusIcon(kit.cell(row, 'mod-icon'), status);
    kit.cell(row, 'mod-title', title);
    kit.cell(row, 'mod-meta', project);
    people(kit.cell(row, 'mod-icon'), who);
    kit.cell(row, 'mod-num', due);
  }

  // Marks, people, small parts.
  h('状态、优先级与其他 · Marks, people and small parts');
  const statusRow = line(g, 'Status');
  for (const [status, text] of [['backlog', '待规划'], ['todo', '待处理'], ['in-progress', '进行中'], ['in-review', '待验收'], ['done', '已完成'], ['canceled', '已取消']]) { kit.statusIcon(statusRow, status); kit.el(statusRow, 'span', 'kg-note', text); }
  const priorityRow = line(g, 'Priority');
  for (const [priority, text] of [['none', '无'], ['low', '低'], ['medium', '中'], ['high', '高'], ['urgent', '紧急']]) { kit.priorityIcon(priorityRow, priority); kit.el(priorityRow, 'span', 'kg-note', text); }
  const misc = line(g, 'Misc');
  people(misc, ['maint', 'bob', 'alice', 'carol', 'dave']);
  kit.spinner(misc);
  for (const key of ['⌘', 'K']) kit.el(misc, 'kbd', 'orbit-ui-kbd', key);
  const now = Date.now();
  kit.el(misc, 'span', 'kg-note', [now - 9000, now - 300000, now - 7200000, now - 86400000 - 3600000, now - 3 * 86400000].map(at => kit.relativeTime(at, now)).join(' · '));
  kit.empty(g, { icon: 'inbox', text: '没有符合筛选的任务。清除筛选，或新建一个任务。', action: { label: '新建任务', icon: 'plus', variant: 'primary', size: 'small' } });

  // The kit sweep's additions: menu triggers with a trailing chevron, disclosures closed and open, a link inside a
  // sentence, value chips and an avatar filter.
  h('触发器、展开、句中链接、值标签与成员筛选 · Triggers, disclosures, inline links, value chips, avatar filter');
  const added = kit.el(g, 'div', 'kg-additions');
  const triggers = line(added, 'Trigger');
  kit.button(triggers, { label: '排序：截止日期', trailingIcon: 'chevron-down' });
  ids.trigger = kit.button(triggers, { label: '分组', icon: 'layers', trailingIcon: 'chevron-down', variant: 'quiet' });
  ids.trigger.setAttribute('aria-expanded', 'true');
  kit.button(triggers, { label: '新建', icon: 'plus', trailingIcon: 'chevron-down', variant: 'primary', size: 'small' });
  kit.el(triggers, 'span', 'kg-note', '收起 · 展开 · 主要');
  const disclosure = line(added, 'Disclosure');
  for (const open of [false, true]) kit.button(disclosure, { label: '3', icon: 'message-square', variant: 'quiet', size: 'small' }).setAttribute('aria-expanded', String(open));
  for (const open of [false, true]) kit.button(disclosure, { label: '更多设置', trailingIcon: 'chevron-down', variant: 'quiet' }).setAttribute('aria-expanded', String(open));
  kit.el(disclosure, 'span', 'kg-note', '收起 · 展开');
  const sentence = kit.el(line(added, 'Inline'), 'p', 'kg-sentence');
  sentence.append('这项决策已被');
  ids.inline = kit.inlineLink(sentence, { label: '《新版首页先上线方案乙，下一个版本再试按项目分组的方案丙》', onClick() {} });
  sentence.append('取代，原来的结果不再生效。也可以');
  kit.inlineLink(sentence, { label: '撤销', action: true, onClick() {} });
  sentence.append('。');
  const chips = line(added, 'Chips');
  kit.valueChip(chips, { icon: 'tag', value: '设计', title: '标签：设计', onOpen() {}, onRemove() {} });
  kit.valueChip(chips, { value: '@maint', title: '负责人：maint', onRemove() {} });
  kit.valueChip(chips, { icon: 'folder', value: '产品与研发', title: '文件夹', onOpen() {} });
  kit.valueChip(chips, { icon: 'lock', value: '只读', title: '权限' });
  kit.el(chips, 'span', 'kg-note', '打开与移除 · 只移除 · 只打开 · 只显示');
  ids.avatars = kit.avatarFilter(line(added, 'Members'), { logins: ['maint', 'bob', 'alice', 'carol', 'dave', 'erin', 'frank', 'grace'], selected: ['bob'], title: '成员',
    label: login => `只看 ${login} 的修改`, renderPerson: (to, login, options) => window.app.plugins.plugins['orbit-identity']?.api?.renderPerson?.(to, login, options) });

  // Meta lines: an avatar, three items and a chip on one line, the same with the rule before 0.1.0-dev.6 (for the gaps),
  // the same wrapped in 200 px, and a card's meta line with a plain item in 260 px. A separator ends its line.
  h('元信息行 · Meta lines');
  const metas = kit.el(g, 'div', 'kg-meta');
  const metaItems = (meta, plain) => {
    window.app.plugins.plugins['orbit-identity']?.api?.renderPerson?.(meta, 'alice');
    if (plain) kit.el(meta, 'span', 'orbit-ui-meta-plain', 'alice 提出');
    kit.el(meta, 'span', '', 'alphainfix 评论了 分析模块规划');
    kit.el(meta, 'span', 'orbit-ui-chip', '进行中').dataset.tone = 'yellow';
    kit.el(meta, 'span', '', '11月13日 23:59 截止');
    kit.el(meta, 'span', '', '+4 −1');
    return meta;
  };
  ids.metaWide = metaItems(kit.el(line(metas, 'One line'), 'div', 'orbit-ui-meta kg-meta-one'));
  ids.metaOld = metaItems(kit.el(line(metas, 'Before'), 'div', 'orbit-ui-meta kg-meta-one kg-old-meta'));
  metaItems(kit.el(line(metas, '200 px'), 'div', 'orbit-ui-meta kg-meta-narrow'));
  const card = kit.el(line(metas, 'Card'), 'div', 'kg-pane kg-meta-card');
  kit.el(card, 'div', 'kg-meta-title', '审阅：新手指南第二版');
  metaItems(kit.el(card, 'div', 'orbit-ui-meta'), true);

  // Older markup with the kit's classes and no helper.
  h('旧标记 · Older markup');
  const old = kit.el(g, 'div', 'orbit-ui-toolbar');
  for (const [text, cls] of [['重试', 'orbit-ui-btn'], ['连接 GitHub…', 'orbit-ui-btn mod-primary'], ['取消', 'orbit-ui-btn mod-quiet'], ['删除', 'orbit-ui-btn mod-danger mod-small']]) { const node = kit.el(old, 'button', cls, text); node.type = 'button'; }
  for (const [text, tone] of [['进行中', 'yellow'], ['已通过', 'green'], ['草稿', 'gray']]) kit.el(old, 'span', 'orbit-ui-chip', text).dataset.tone = tone;
  kit.el(old, 'span', 'orbit-ui-count', '12');
  kit.el(old, 'span', 'orbit-ui-count mod-accent', '3');

  // Widgets and charts (round Feature 13): a home-screen grid with a tile in each size family, figures and every chart
  // on synthetic numbers, then a small grid in edit mode (handles, footprints, remove badges).
  const { widgets: wk, charts: ck } = window.__orbitKit;
  if (wk && ck) {
    h('小组件与图表 · Widgets and charts');
    const wrap = kit.el(g, 'div', 'kg-widgets');
    const grid = ids.widgetGrid = wk.widgetGrid(wrap, { label: '统计' });
    const day = back => { const d = new Date(2026, 10, 14 - back, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const x = Array.from({ length: 30 }, (_, i) => { const d = new Date(2026, 10, 14 - 29 + i, 12); return `${d.getMonth() + 1}/${d.getDate()}`; });
    const wave = (base, swing, phase = 0) => x.map((_, i) => Math.max(0, Math.round(base + swing * Math.sin((i + phase) / 3) + swing * 0.45 * Math.cos(i * 1.7 + phase))));
    // Legend keys may carry an icon the caller draws (here a member-like chip) and a value (a period's total).
    const chip = (initial, hue) => { const node = document.createElement('span'); node.className = 'orbit-person kg-chip'; node.textContent = initial; node.style.setProperty('--orbit-person-hue', String(hue)); return node; };
    const lines = ['maint', 'bob', 'alice', 'carol', 'dave'].map((id, i) => ({ id, label: id, color: `var(--orbit-ui-data-${i + 1})`, values: wave(900 - i * 150, 500 - i * 60, i * 2), icon: chip(id[0].toUpperCase(), [212, 28, 140, 280, 352][i]) }));
    let tile = wk.widget(grid, { id: 'words', title: '写作字数', icon: 'pen-line', size: '1x1', sizes: ['1x1', '2x1'], menu: panel => kit.popRow(kit.popSection(panel), { label: '查看明细', icon: 'table-2', onClick() {} }) });
    wk.stat(tile.body, { value: 12480, unit: '字', delta: { value: 0.18, against: '对比前 30 天' } });
    ck.sparkline(tile.body, { values: wave(400, 160).slice(-14), label: '每日写作字数' });
    tile = wk.widget(grid, { id: 'pages', title: '编辑页面', icon: 'file-text', size: '1x1' });
    wk.stat(tile.body, { value: 86, delta: { value: -0.07 }, caption: '新建 12 · 删除 3' });
    wk.meter(tile.body, { value: 64, label: '编辑比例' });
    tile = wk.widget(grid, { id: 'notices', title: '通知', icon: 'bell', size: '2x1', caption: '30 天' });
    wk.stat(tile.body, { value: 23, delta: { value: 4, format: 'number', good: 'none' } });
    wk.segmentBar(tile.body, { label: '通知类型', parts: [['提及', 9], ['分配', 5], ['审阅', 4], ['回复', 3], ['投票', 2]].map(([label, value], i) => ({ id: label, label, value, color: `var(--orbit-ui-data-${i + 1})` })) });
    tile = wk.widget(grid, { id: 'score', title: '活跃度', icon: 'activity', size: '2x2', tone: 'accent', caption: '滚动 7 天' });
    wk.stat(tile.body, { value: 72, unit: '/ 100', size: 'hero', delta: { value: 0.09 }, caption: '参与程度，而不是工作质量' });
    const parts = [['写作', 24], ['Agent', 6], ['讨论', 11], ['决策', 9], ['任务', 12], ['节奏', 10]].map(([label, value], i) => ({ id: label, label, value, color: `var(--orbit-ui-data-${i + 1})` }));
    wk.segmentBar(tile.body, { tall: true, label: '活跃度构成', parts: [...parts, { id: 'rest', label: '未得分', value: 28, color: 'var(--orbit-ui-heat-0)' }] });
    wk.legend(tile.body, { items: parts.map(part => ({ ...part, shape: 'square' })) });
    tile = wk.widget(grid, { id: 'heat', title: '活跃热力图', icon: 'calendar-days', size: '4x2', sizes: ['4x2', '6x2'] });
    ck.calendarHeatmap(tile.body, { days: Array.from({ length: 220 }, (_, back) => ({ day: day(back), value: (back * 37) % 11 < 3 ? 0 : Math.round(40 + 40 * Math.sin(back / 5)) })), end: day(0), selected: day(3), label: '每日活跃度' });
    tile = wk.widget(grid, { id: 'trend', title: '写作趋势', icon: 'line-chart', size: '4x2', sizes: ['2x2', '4x2'] });
    ck.lineChart(tile.body, { x, series: lines, selected: 26, label: '每日写作字数' });
    tile = wk.widget(grid, { id: 'folders', title: '活跃文件夹', icon: 'folder', size: '2x2' });
    wk.barList(tile.body, { items: [['产品与研发/Orbit Tools', 18420, 42], ['公司/会议记录', 9310, 18], ['知识与指南', 6120, 11], ['Agent/Memory', 4980, 27], ['市场与增长', 3205, 6]].map(([label, value, pages]) => ({ id: label, label, value, hint: `${pages} 页`, icon: 'folder' })) });
    tile = wk.widget(grid, { id: 'split', title: '人工与 Agent', icon: 'bar-chart-3', size: '4x2' });
    ck.columnChart(tile.body, { x, series: [{ id: 'human', label: '人工', color: 'var(--orbit-ui-data-1)', values: wave(3000, 1600), value: '9.1 万' }, { id: 'agent', label: 'Agent', color: 'var(--orbit-ui-data-2)', values: wave(1100, 500, 4), value: '3.3 万' }], label: '每日人工与 Agent 字数' });
    tile = wk.widget(grid, { id: 'cloud', title: '关键词', icon: 'hash', size: '2x2' });
    ck.wordCloud(tile.body, { words: ['看板', 'Orbit', '同步', '迭代', 'dashboard', '发布', '插件', 'heatmap', '统计', '审阅', 'agent', '文档', '性能', 'widget', '测试', 'Obsidian', '路线图', 'release', '设计', 'Git', '数据', '会议', '模板', 'sync'].map((text, i) => ({ text, value: 48 - i * 2 })), label: '关键词' });
    tile = wk.widget(grid, { id: 'network', title: '协作关系', icon: 'share-2', size: '2x2' });
    ck.network(tile.body, { nodes: lines.map((item, i) => ({ id: item.id, label: item.label, value: 60 - i * 11, color: item.color })), links: [['maint', 'bob', 24], ['maint', 'alice', 15], ['bob', 'alice', 9], ['maint', 'carol', 6], ['bob', 'carol', 11], ['alice', 'dave', 3], ['carol', 'dave', 4]].map(([source, target, value]) => ({ source, target, value, parts: [{ label: '回复', value: Math.ceil(value / 2) }, { label: '审阅', value: Math.floor(value / 2) }] })), label: '协作关系图' });
    tile = wk.widget(grid, { id: 'hours', title: '活跃时段', icon: 'clock', size: '4x2' });
    ck.punchCard(tile.body, { matrix: Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, hour) => (d < 5 && ((hour >= 9 && hour <= 12) || (hour >= 14 && hour <= 18)) ? 10 + ((d * 7 + hour * 3) % 14) : (hour * 5 + d) % 9 < 2 ? 2 : 0))), label: '活跃时段' });
    tile = wk.widget(grid, { id: 'table', title: '每日明细', icon: 'table-2', size: '4x2' });
    // decorate marks a drawn row: a data- hook on every row, and the focused day selected.
    wk.dataTable(tile.body, { columns: [{ id: 'day', label: '日期' }, { id: 'words', label: '写作' }, { id: 'agent', label: 'Agent' }, { id: 'pages', label: '页面' }], rows: x.map((label, i) => ({ day: label, words: lines[0].values[i] * 3, agent: lines[1].values[i], pages: i % 7 })).reverse(), sort: { id: 'day', dir: 'desc' },
      decorate: (node, row) => { node.dataset.day = row.day; if (row.day === x[26]) { node.classList.add('is-selected'); node.setAttribute('aria-current', 'true'); } } });
    // Small figures in a row of facts (stat size "s"); a rise of ten times or more reads as a multiple.
    tile = wk.widget(grid, { id: 'facts', title: '本期', icon: 'calendar-days', size: '2x1' });
    const facts = kit.el(tile.body, 'div', 'kg-facts');
    for (const item of [{ label: '活跃天数', value: '26 / 30' }, { label: '最长连续', value: '14 天' }, { label: '最活跃的一天', value: '11月8日', caption: '活跃度 84' }, { label: 'Agent 写入', value: 39300, unit: '字', delta: { value: 35, against: '对比前 30 天' } }]) wk.stat(facts, { ...item, size: 's' });
    tile = wk.widget(grid, { id: 'empty', title: '附件', icon: 'paperclip', size: '1x1' });
    tile.setEmpty('');
    grid.fit();
    // Edit mode on a grid of its own: handles, footprints and remove badges, the content at rest.
    const editing = ids.editGrid = wk.widgetGrid(kit.el(g, 'div', 'kg-widgets mod-edit'), { label: '编辑布局', editing: true });
    for (const [id, title, size, sizes] of [['a', '写作字数', '1x1', ['1x1', '2x1']], ['b', '决策', '2x1', ['1x1', '2x1']], ['c', '活跃度', '2x2', ['2x2', '4x2']], ['d', '评论', '1x1', ['1x1']]]) {
      const item = wk.widget(editing, { id, title, icon: 'layout-grid', size, sizes, onRemove() { return false; } });
      wk.stat(item.body, { value: 42 });
    }
    editing.fit();
  }

  // The Display popover that the toolbar's 显示 opens.
  window.__orbitKit.display = anchor => kit.popover(anchor, panel => {
    const layout = kit.popSection(panel);
    kit.segmented(kit.popRow(layout, { label: '布局' }).control, { label: '布局', iconsOnly: true, value: 'list', options: LAYOUTS });
    const grouping = kit.popSection(panel, '分组');
    const choices = [];
    for (const [id, text] of [['status', '状态'], ['assignee', '负责人'], ['priority', '优先级'], ['project', '项目'], ['none', '不分组']]) {
      const row = kit.popRow(grouping, { label: text, checked: id === 'status', onClick: () => { for (const item of choices) item.setAttribute('aria-pressed', String(item === row)); } });
      choices.push(row);
    }
    const order = kit.popSection(panel, '排序');
    kit.segmented(kit.popRow(order, { label: '截止日期', icon: 'calendar' }).control, { label: '方向', value: 'asc', options: [{ id: 'asc', label: '升序' }, { id: 'desc', label: '降序' }] });
    const fields = kit.popSection(panel, '字段');
    for (const [text, on] of [['标签', true], ['项目', true], ['截止日期', true], ['负责人', false]]) kit.switchControl(kit.popRow(fields, { label: text }).control, { value: on, label: text });
    const more = kit.popSection(panel);
    kit.segmented(kit.popRow(more, { label: '密度' }).control, { label: '密度', value: 'comfortable', options: [{ id: 'comfortable', label: '舒适' }, { id: 'compact', label: '紧凑' }] });
    kit.switchControl(kit.popRow(more, { label: '显示已完成' }).control, { value: true, label: '显示已完成' });
    kit.switchControl(kit.popRow(more, { label: '显示已取消', hint: '3' }).control, { value: false, label: '显示已取消' });
  }, { placement: 'bottom-end', width: 300 });
  return { sections: g.querySelectorAll('.kg-h').length, height: g.scrollHeight };
}

// The center of an element the page names (a path in window.__orbitKit.ids, or a selector), in viewport pixels.
const center = (host, ref, block = 'nearest') => host.eval((ref, block) => {
  const ids = window.__orbitKit.ids, node = ref.startsWith('#') ? ids[ref.slice(1)]?.el || ids[ref.slice(1)] : document.querySelector(ref);
  if (!node) return null;
  node.scrollIntoView({ block });
  const box = node.getBoundingClientRect();
  return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
}, ref, block);
const mouse = (host, type, { x, y }) => host.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
// Clicks with the pointer as a person does, the button held down for 100 ms (several frames run in between, as they do
// for a hand), and reports what the click met, for the evidence of a check that needs it: the element on top at that
// point, the pointer events that reached a listener on the window (capturing, added for this click only) and the focus.
async function click(host, ref, block) {
  const point = await center(host, ref, block);
  if (!point) return { ok: false };
  await host.eval(({ x, y }) => {
    const name = node => node?.nodeType === 1 ? `${node.tagName.toLowerCase()}${node.className && typeof node.className === 'string' ? `.${node.className.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}` : String(node?.nodeName || node);
    const trace = window.__kitClick = { hit: name(document.elementFromPoint(x, y)), events: [], name };
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) window.addEventListener(type, event => trace.events.push(`${type} ${name(event.target)}`), { capture: true, once: true });
    return true;
  }, point);
  await mouse(host, 'mouseMoved', point); await mouse(host, 'mousePressed', point); await sleep(100); await mouse(host, 'mouseReleased', point);
  return { ok: true, ...await host.eval(() => { const { name, ...trace } = window.__kitClick; delete window.__kitClick; return { ...trace, focus: name(document.activeElement) }; }) };
}
// What lies over the page: open dialogs, menus, popovers and suggestions, and the focused element.
const overlays = host => host.eval(() => ({ modals: document.querySelectorAll('.modal-container').length, menus: document.querySelectorAll('.menu').length, popovers: document.querySelectorAll('.orbit-ui-popover, .popover').length,
  suggestions: document.querySelectorAll('.suggestion-container').length, active: document.activeElement ? `${document.activeElement.tagName.toLowerCase()}.${String(document.activeElement.className || '').trim().split(/\s+/).slice(0, 2).join('.')}` : null }));
// Listeners on the document (pointerdown and scroll, capturing) and on the window (resize), as DevTools lists them.
async function listeners(host) {
  const count = async (expression, types) => {
    const { result } = await host.cdp.send('Runtime.evaluate', { expression, objectGroup: 'kit-listeners' });
    const { listeners: found } = await host.cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
    return found.filter(item => types.includes(item.type)).length;
  };
  try { return { document: await count('document', ['pointerdown', 'scroll']), window: await count('window', ['resize']) }; }
  finally { await host.cdp.send('Runtime.releaseObjectGroup', { objectGroup: 'kit-listeners' }).catch(() => {}); }
}
// The pointer rests in the gallery's lower right corner, away from controls and the ribbon's tooltips.
const park = async host => mouse(host, 'mouseMoved', await host.eval(() => ({ x: window.innerWidth - 24, y: window.innerHeight - 12 })));
const theme = (host, dark) => host.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, dark);
// The window size that gives the gallery's tab `width` CSS pixels.
async function size(host, width, height = 900) {
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: width + 100, height, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  const extra = await host.eval(() => window.innerWidth - window.__orbitKit.view.contentEl.clientWidth);
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: width + extra, height, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  return host.eval(() => window.__orbitKit.view.contentEl.clientWidth);
}
// Page: every meta line of the gallery by its visual lines. A separator ("·") ends the line of the item before it:
// no item draws one before it, no line after the first begins with one, and an inline separator never sits alone on a
// line of its own item. With the one-line copy drawn by the rule before 0.1.0-dev.6, the place of each item's first glyph
// (a chip's or an avatar's box) and of the line's last glyph, relative to the line's start.
function metaLines() {
  const glyph = (text, index) => { const range = document.createRange(); range.setStart(text, index); range.setEnd(text, index + 1); return range.getBoundingClientRect(); };
  const texts = item => [...item.childNodes].filter(node => node.nodeType === 3 && node.textContent.trim());
  const boxes = '.orbit-ui-chip, .orbit-person, .orbit-ui-btn', dot = (item, part) => /·/.test(getComputedStyle(item, part).content);
  const out = { metas: 0, wrapped: 0, befores: [], starts: [], alone: [] };
  for (const meta of document.querySelectorAll('.orbit-kit-gallery .orbit-ui-meta:not(.kg-old-meta)')) {
    const items = [...meta.children].filter(child => child.getClientRects().length);
    if (items.length < 2) continue;
    out.metas++;
    let bottom = -Infinity, lines = 0;
    for (const item of items) {
      const rect = item.getBoundingClientRect(), own = texts(item), boxed = item.matches(boxes);
      if (dot(item, '::before')) out.befores.push(item.textContent.slice(0, 16));
      if ((rect.top + rect.bottom) / 2 > bottom) {
        lines++; bottom = rect.bottom;
        if (lines > 1 && own.length && !boxed && glyph(own[0], 0).left - rect.left > 1.5) out.starts.push(item.textContent.slice(0, 16));
      } else bottom = Math.max(bottom, rect.bottom);
      if (own.length && !boxed && dot(item, '::after')) {
        const last = own.at(-1), end = glyph(last, last.textContent.trimEnd().length - 1);
        if (rect.bottom - end.bottom > 4) out.alone.push(item.textContent.slice(0, 16));
      }
    }
    if (lines > 1) out.wrapped++;
  }
  const places = meta => {
    const base = meta.getBoundingClientRect().left, items = [...meta.children];
    const at = item => { const own = texts(item); return own.length && !item.matches(boxes) ? glyph(own[0], 0).left : item.getBoundingClientRect().left; };
    const last = items.at(-1), own = texts(last), end = own.length ? glyph(own.at(-1), own.at(-1).textContent.trimEnd().length - 1).right : last.getBoundingClientRect().right;
    return [...items.map(at), end].map(x => Math.round((x - base) * 10) / 10);
  };
  const { ids } = window.__orbitKit, now = places(ids.metaWide), before = places(ids.metaOld);
  out.oneLine = { now, before, worst: Math.max(...now.map((x, index) => Math.abs(x - before[index]))), height: [ids.metaWide, ids.metaOld].map(meta => Math.round(meta.getBoundingClientRect().height)) };
  return out;
}
const scrollGallery = (host, top) => host.eval(top => { const g = document.querySelector('.orbit-kit-gallery'); g.scrollTop = top; return { top: g.scrollTop, height: g.scrollHeight, view: g.clientHeight }; }, top);
const settle = host => host.eval(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
// A region of the window at twice the pixels, for a close look at edges and shadows.
async function zoom(ctx, host, name, selector) {
  const box = await host.eval(selector => { const node = document.querySelector(selector); if (!node) return null; node.scrollIntoView({ block: 'nearest' }); const r = node.getBoundingClientRect(); return { x: Math.max(0, r.left - 8), y: Math.max(0, r.top - 8), width: Math.min(r.width + 16, window.innerWidth), height: r.height + 16 }; }, selector);
  if (!box) return null;
  const { data } = await host.cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 2 } });
  const dir = path.join(ctx.results, 'shots'), file = path.join(dir, `kit-${host.name}-${name}.png`);
  await mkdir(dir, { recursive: true }); await writeFile(file, Buffer.from(data, 'base64'));
  return file;
}

export default {
  name: 'kit', title: 'UI kit: gallery of every helper (widgets and charts too) in light and dark at 1,000 and 600 px, with expand, thumb, popover, fold, More and widget checks', devices: ['maint'], fixture: 'teamhub', timeout: 600000,
  async run(ctx) {
    const host = ctx.hosts.maint;
    await waitSynced(host);
    const errorsBefore = host.consoleErrors.length;
    const installed = await host.eval(install, await bundle('ui-kit.js', 'ui-widgets.js', 'ui-charts.js'));
    ctx.require(installed?.ok, `the kit could not be loaded in the page: ${installed?.reason}`);
    ctx.check('the kit loads with Obsidian\'s setIcon and Scope', installed.icon && installed.scope && installed.helpers >= 21 && installed.widgets >= 14 && installed.charts >= 7, installed);
    try {
      ctx.check('the gallery builds', (await host.eval(gallery)).sections >= 8);
      await size(host, 1000);
      await park(host);
      await settle(host);

      // Widgets: the grid packs its tiles in columns (an even count from five up) and every chart has drawn.
      await sleep(300);
      const tiles = await host.eval(() => {
        const grid = window.__orbitKit.ids.widgetGrid?.el;
        if (!grid) return null;
        const charts = [...grid.querySelectorAll('.orbit-ui-chart')];
        return { columns: Number(grid.style.getPropertyValue('--orbit-ui-widget-cols')), tiles: grid.querySelectorAll(':scope > .orbit-ui-widget').length, charts: charts.length,
          drawn: charts.filter(chart => chart.querySelector('svg, .orbit-ui-cloud-word')).length, editing: window.__orbitKit.ids.editGrid?.el.classList.contains('is-editing') };
      });
      ctx.check('the widget grid packs its tiles in columns and every chart draws', tiles && tiles.columns >= 2 && (tiles.columns <= 4 || tiles.columns % 2 === 0) && tiles.charts >= 7 && tiles.drawn === tiles.charts && tiles.editing, tiles);

      // Sizes: one height per size; the segmented control and the icon button share the 28px line.
      const sizes = await host.eval(() => {
        const { ids } = window.__orbitKit, height = node => Math.round(node.getBoundingClientRect().height * 10) / 10;
        return { buttons: ids.sizes.map(height), icon: height(document.querySelector('.orbit-kit-gallery .orbit-ui-icon-btn:not(.mod-small)')), small: height(document.querySelector('.orbit-kit-gallery .orbit-ui-icon-btn.mod-small')),
          segmented: height(ids.layout.el), toolbar: height(ids.bar.el) };
      });
      ctx.check('buttons are 24, 28 and 32 px; icon buttons 28 and 24 px; a segmented control 28 px; a toolbar 36 px',
        sizes.buttons.join() === '24,28,32' && sizes.icon === 28 && sizes.small === 24 && sizes.segmented === 28 && sizes.toolbar === 36, sizes);

      // An expanding label: 0 px at rest, open while hovered, folded again after the pointer leaves.
      const labelWidth = () => host.eval(() => window.__orbitKit.ids.expand.querySelector('.orbit-ui-btn-label').getBoundingClientRect().width);
      const rest = await labelWidth();
      await mouse(host, 'mouseMoved', await center(host, '#expand'));
      await sleep(450);
      const open = await labelWidth();
      await ctx.shot(host, 'hover-expanded');
      await park(host);
      await sleep(600);
      const folded = await labelWidth();
      ctx.check('an expanding label is 0 px wide at rest, wider while hovered, and folds back', rest === 0 && open > 20 && folded === 0, { rest, open, folded });

      // The segmented thumb moves under the chosen option.
      const thumb = () => host.eval(() => { const seg = window.__orbitKit.ids.layout.el; return { has: seg.classList.contains('has-thumb'), x: seg.style.getPropertyValue('--orbit-ui-thumb-x'), w: seg.style.getPropertyValue('--orbit-ui-thumb-w'), transform: getComputedStyle(seg, '::before').transform }; });
      const before = await thumb();
      await click(host, '.orbit-kit-gallery .orbit-ui-segmented [data-id="board"]');
      await sleep(400);
      const after = await thumb();
      const target = await host.eval(() => window.__orbitKit.ids.layout.el.querySelector('[data-id="board"]').offsetLeft);
      ctx.check('the segmented thumb moves to the chosen option', before.has && after.has && before.x !== after.x && after.x === `${target}px` && after.transform.includes(`${target}`), { before, after, target });

      // The Display popover: opens from its anchor with focus inside, closes on Escape and gives focus back, and takes
      // its listeners with it.
      const idle = await listeners(host);
      await center(host, '.kg-pane:not(.mod-side)', 'start');
      await click(host, '#display');
      await sleep(300);
      const opened = await host.eval(() => { const panel = document.querySelector('.orbit-ui-popover'), anchor = window.__orbitKit.ids.display;
        const a = anchor.getBoundingClientRect(), p = panel?.getBoundingClientRect();
        return panel ? { focusInside: panel.contains(document.activeElement), expanded: anchor.getAttribute('aria-expanded'), side: panel.dataset.side,
          gap: Math.round(panel.dataset.side === 'top' ? a.top - p.bottom : p.top - a.bottom), endAligned: Math.round(a.right - p.right), rows: panel.querySelectorAll('.orbit-ui-pop-row').length } : null; });
      const busy = await listeners(host);
      ctx.check('the Display popover opens 8 px from 显示, aligned to its end, with focus inside', opened?.focusInside && opened.expanded === 'true' && opened.gap === 8 && Math.abs(opened.endAligned) <= 1 && opened.rows >= 12, opened);
      await ctx.shot(host, 'popover-light');
      await theme(host, true); await sleep(400);
      await ctx.shot(host, 'popover-dark');
      await theme(host, false);
      await host.key('Escape', 'Escape', 27);
      await sleep(200);
      const closed = await host.eval(() => ({ gone: !document.querySelector('.orbit-ui-popover'), focusBack: document.activeElement === window.__orbitKit.ids.display, expanded: window.__orbitKit.ids.display.getAttribute('aria-expanded') }));
      const after2 = await listeners(host);
      ctx.check('Escape closes the popover and returns focus to its anchor', closed.gone && closed.focusBack && closed.expanded === 'false', closed);
      ctx.check('an open popover adds its listeners and a closed one leaves none behind', busy.document === idle.document + 2 && busy.window === idle.window + 1 && after2.document === idle.document && after2.window === idle.window, { idle, open: busy, closed: after2 });

      // A narrow toolbar folds into More and stays one row; More, clicked by hand (focus moves into the toolbar while the
      // button is down), lists what folded.
      const narrow = await host.eval(() => { const bar = window.__orbitKit.ids.narrow, more = bar.el.querySelector('.orbit-ui-toolbar-more');
        return { height: bar.el.getBoundingClientRect().height, width: bar.el.clientWidth, folded: bar.el.querySelectorAll('.is-folded').length, more: Boolean(more && !more.hidden),
          fits: bar.start.scrollWidth + bar.end.scrollWidth <= bar.el.clientWidth, wide: window.__orbitKit.ids.bar.el.querySelectorAll('.is-folded').length }; });
      ctx.check('a 360 px toolbar folds controls into More and stays one 36 px row', narrow.height === 36 && narrow.folded >= 1 && narrow.more && narrow.fits && narrow.wide === 0, narrow);
      const moreClick = await click(host, '.kg-pane.mod-side .orbit-ui-toolbar-more');
      await sleep(300);
      const menu = await host.eval(() => [...document.querySelectorAll('.orbit-ui-popover .orbit-ui-pop-row')].map(row => row.textContent.trim()));
      ctx.check('More lists the folded controls', menu.length >= 2, menu.length >= 2 ? menu : { menu, click: moreClick, overlays: await overlays(host) });
      await ctx.shot(host, 'more-menu');
      await host.key('Escape', 'Escape', 27);
      await sleep(200);

      // A group folds: its body animates to 0 px and leaves the focus order. The gallery's own group: the Board's list in
      // another tab of the same window draws kit groups with the same keys.
      const groupClick = await click(host, '.orbit-kit-gallery .orbit-ui-group[data-key="in-progress"] .orbit-ui-group-toggle');
      await sleep(400);
      const group = await host.eval(() => { const body = document.querySelector('.orbit-kit-gallery .orbit-ui-group[data-key="in-progress"] .orbit-ui-group-body');
        return { height: body.getBoundingClientRect().height, visibility: getComputedStyle(body).visibility, expanded: document.querySelector('.orbit-kit-gallery .orbit-ui-group[data-key="in-progress"] .orbit-ui-group-toggle').getAttribute('aria-expanded') }; });
      const groupFolded = group.height === 0 && group.visibility === 'hidden' && group.expanded === 'false';
      ctx.check('a folded group\'s body is 0 px high and hidden', groupFolded, groupFolded ? group : { ...group, click: groupClick, overlays: await overlays(host) });
      await park(host);
      await ctx.shot(host, 'group-folded');
      await click(host, '.orbit-kit-gallery .orbit-ui-group[data-key="in-progress"] .orbit-ui-group-toggle');
      await sleep(300);

      // The kit sweep's additions: the trailing chevron turns over while its button is expanded, the inline link wraps
      // with its sentence, value chips have no field name and only the parts they need, and the avatar filter's avatars
      // and +n popover toggle members (the popover stays open while choosing), dim the others, and Clear ends it.
      const additions = await host.eval(async () => {
        const { ids } = window.__orbitKit, wait = ms => new Promise(resolve => setTimeout(resolve, ms));
        ids.inline.scrollIntoView({ block: 'center' });
        const trail = ids.trigger.querySelector('svg.orbit-ui-btn-trail');
        const order = [...ids.trigger.children].map(node => node.classList.contains('orbit-ui-btn-label') ? 'label' : node.classList.contains('orbit-ui-btn-trail') ? 'trail' : 'icon');
        const chips = [...document.querySelectorAll('.orbit-kit-gallery .orbit-ui-filter-chip.mod-value')].map(chip => ({ field: Boolean(chip.querySelector('.orbit-ui-filter-chip-field')),
          open: chip.querySelector('.orbit-ui-filter-chip-open').tagName.toLowerCase(), remove: Boolean(chip.querySelector('.orbit-ui-filter-chip-remove')) }));
        const filter = ids.avatars.el, avatars = [...filter.querySelectorAll('.orbit-person')], more = filter.querySelector('.orbit-ui-avatar-filter-more');
        const start = { chosen: ids.avatars.get(), avatars: avatars.length, more: more?.textContent.trim() };
        avatars[2].click(); await wait(250);
        const picked = { chosen: ids.avatars.get(), filtered: filter.classList.contains('is-filtered'), pressed: avatars[2].getAttribute('aria-pressed'), dim: Number(getComputedStyle(avatars[3]).opacity) };
        more.click(); await wait(250);
        const rows = [...document.querySelectorAll('.orbit-ui-popover .orbit-ui-pop-row')];
        rows[0]?.click(); await wait(100);
        const popup = { rows: rows.length, open: Boolean(document.querySelector('.orbit-ui-popover')), row: rows[0]?.getAttribute('aria-pressed'), more: more.getAttribute('aria-pressed'), chosen: ids.avatars.get() };
        return { order, turned: getComputedStyle(trail).transform, lines: ids.inline.getClientRects().length, chips, start, picked, popup };
      });
      await sleep(200);
      await zoom(ctx, host, 'additions-2x', '.orbit-kit-gallery .kg-additions');
      await host.key('Escape', 'Escape', 27); await sleep(200);
      const cleared = await host.eval(() => { const { ids } = window.__orbitKit; ids.avatars.el.querySelector('button.orbit-ui-btn:not(.orbit-ui-avatar-filter-more)')?.click();
        return { chosen: ids.avatars.get(), filtered: ids.avatars.el.classList.contains('is-filtered'), popover: Boolean(document.querySelector('.orbit-ui-popover')) }; });
      ctx.check('a trailing icon follows the label and a chevron turns over while its button is expanded', additions.order.join() === 'icon,label,trail' && /matrix\(-1, 0, 0, -1|matrix\(-1, 1\.2|rotate/.test(additions.turned), { order: additions.order, turned: additions.turned });
      ctx.check('a link inside a sentence wraps with it (more than one line box)', additions.lines >= 2, additions.lines);
      ctx.check('value chips have no field name, open only with onOpen and have × only with onRemove',
        JSON.stringify(additions.chips) === JSON.stringify([{ field: false, open: 'button', remove: true }, { field: false, open: 'span', remove: true }, { field: false, open: 'button', remove: false }, { field: false, open: 'span', remove: false }]), additions.chips);
      ctx.check('the avatar filter toggles members by avatar and in the +n popover (which stays open), dims the others, and Clear ends it',
        additions.start.avatars === 5 && additions.start.more === '+3' && additions.picked.chosen.join() === 'bob,alice' && additions.picked.filtered && additions.picked.pressed === 'true' && additions.picked.dim < 0.6
        && additions.popup.rows === 3 && additions.popup.open && additions.popup.row === 'true' && additions.popup.more === 'true' && additions.popup.chosen.length === 3 && cleared.chosen.length === 0 && !cleared.filtered,
        { ...additions.start, picked: additions.picked, popup: additions.popup, cleared });

      // Inside a real dialog (Identity's member picker), Escape closes the kit's popover and leaves the dialog open.
      const dialog = await host.eval(async () => {
        const api = window.app.plugins.plugins['orbit-identity']?.api;
        if (typeof api?.pickMembers !== 'function') return { ok: false };
        api.pickMembers(['maint'], () => {});
        let modal = null;
        for (let i = 0; i < 20 && !modal; i++) { await new Promise(resolve => setTimeout(resolve, 100)); modal = document.querySelector('.modal.orbit-member-picker'); }
        if (!modal) return { ok: false, modals: [...document.querySelectorAll('.modal')].map(node => node.className), containers: document.querySelectorAll('.modal-container').length };
        const { kit } = window.__orbitKit, anchor = window.__orbitKitAnchor = kit.button(modal.querySelector('.orbit-ui-modal-footer'), { label: '选项', icon: 'sliders-horizontal' });
        kit.popover(anchor, panel => { kit.switchControl(kit.popRow(kit.popSection(panel), { label: '包括我自己的' }).control, { value: true, label: '包括我自己的' }); });
        return { ok: true, popover: Boolean(document.querySelector('.modal-container .orbit-ui-popover')) };
      });
      // Dialogs render in the test hosts (the harness closes the Settings window that Obsidian 1.15 opens), so the dialog's
      // own keymap scope is real: the popover above it takes the first Escape, and the second reaches the dialog.
      if (dialog.ok) await ctx.shot(host, 'dialog');
      await host.key('Escape', 'Escape', 27);
      await sleep(300);
      const inDialog = await host.eval(() => ({ popover: Boolean(document.querySelector('.orbit-ui-popover')), modal: Boolean(document.querySelector('.modal.orbit-member-picker')), focus: Boolean(window.__orbitKitAnchor) && document.activeElement === window.__orbitKitAnchor }));
      await host.key('Escape', 'Escape', 27);
      await sleep(300);
      const afterDialog = await host.eval(() => { delete window.__orbitKitAnchor; return { modal: Boolean(document.querySelector('.modal.orbit-member-picker')) }; });
      ctx.check('in a real dialog, Escape closes only the popover and gives focus back to its anchor; the next Escape closes the dialog',
        dialog.ok && dialog.popover && !inDialog.popover && inDialog.modal && inDialog.focus && !afterDialog.modal, { dialog, inDialog, afterDialog });

      // The gallery in the light and the dark theme at 1,000 and 600 px; the meta lines are measured at each.
      const metaRuns = [];
      for (const dark of [false, true]) {
        await theme(host, dark);
        for (const width of [1000, 600]) {
          const got = await size(host, width);
          metaRuns.push({ theme: dark ? 'dark' : 'light', width, ...await host.eval(metaLines) });
          await host.eval(() => { window.__orbitKit.ids.focus.focus({ preventScroll: true, focusVisible: true }); return true; });
          await park(host);
          let page = 0, at = { top: 0, height: 1, view: 1 };
          do {
            at = await scrollGallery(host, page * 860);
            await settle(host);
            await ctx.shot(host, `${dark ? 'dark' : 'light'}-${width}-${page + 1}`);
            page++;
          } while (at.top + at.view < at.height && page < 9);
          ctx.note(`${dark ? 'dark' : 'light'} ${width}: tab ${got} px, ${page} shots`);
          if (width === 600) {
            const rows = await host.eval(() => window.__orbitKit.ids.bar.el.getBoundingClientRect().height);
            ctx.check(`${dark ? 'dark' : 'light'} at 600 px: the view's toolbar stays one 36 px row`, rows === 36, rows);
          }
        }
      }
      const metaFaults = metaRuns.filter(run => run.befores.length || run.starts.length || run.alone.length || run.wrapped < 2);
      ctx.check('a meta line that wraps never starts a line with its separator, and the separator stays on its item\'s last line (light and dark, 1,000 and 600 px)',
        metaRuns.length === 4 && !metaFaults.length, metaFaults.length ? metaFaults : metaRuns.map(({ theme, width, metas, wrapped }) => ({ theme, width, metas, wrapped })));
      const oneLine = metaRuns.map(run => ({ theme: run.theme, width: run.width, ...run.oneLine }));
      ctx.check('a meta line on one line looks as before: each item and the line\'s end within 1 px of the old separator rule',
        oneLine.every(run => run.worst <= 1 && run.height[0] === run.height[1]), oneLine.find(run => run.worst > 1 || run.height[0] !== run.height[1]) || oneLine[0]);
      await theme(host, false);
      await size(host, 1000);
      await scrollGallery(host, 0);
      for (const [name, selector] of [['buttons-2x', '.orbit-kit-gallery .kg-buttons'], ['toolbar-2x', '.kg-pane:not(.mod-side) .orbit-ui-toolbar:not(.mod-sub)'], ['rows-2x', '.kg-pane:not(.mod-side) .orbit-ui-rows'], ['meta-2x', '.orbit-kit-gallery .kg-meta'], ['widgets-2x', '.orbit-kit-gallery .kg-widgets:not(.mod-edit)']]) {
        const file = await zoom(ctx, host, name, selector);
        if (file) ctx.note(`zoom ${name}: ${file}`);
      }
      const errors = host.consoleErrors.slice(errorsBefore).filter(text => /ui-kit|ui-widgets|ui-charts|orbit-ui|__orbitKit/.test(text));
      ctx.check('no console error from the kit', errors.length === 0, errors.slice(0, 3));
    } finally {
      await host.eval(() => { document.querySelector('.orbit-ui-popover')?.remove(); const state = window.__orbitKit; if (state) { document.body.classList.toggle('theme-dark', state.theme === 'dark'); document.body.classList.toggle('theme-light', state.theme !== 'dark'); state.leaf?.detach(); } document.getElementById('orbit-kit-gallery-style')?.remove(); delete window.__orbitKit; return true; }).catch(() => {});
      await host.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    }
  },
};
