import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitSynced, sleep } from '../lib.mjs';
import { spinnerCensus } from '../probes.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.resolve(here, '../../..');

export const KIT_MODULES = Object.freeze({
  kit: 'orbit-collab-core/ui-kit.js',
  widgets: 'orbit-collab-core/ui-widgets.js',
  charts: 'orbit-core/ui/ui-charts.js',
  styles: 'orbit-core/ui/kit-styles.js',
  loadState: 'orbit-core/ui/load-state.js',
  loading: 'orbit-core/ui/loading.js',
  overlay: 'orbit-core/ui/overlay.js',
  controls: 'orbit-core/ui/controls.js',
  structures: 'orbit-core/ui/structures.js',
  timeline: 'orbit-core/ui/timeline.js',
  diff: 'orbit-core/ui/diff-view.js',
  liveEditor: 'orbit-core/ui/live-editor.js',
});
export const GALLERY_HOLD_MS = 3600000;
export const SETTLE_MS = 300;
export const BUSY_WAIT_MARGIN_MS = 150;
export const COMPOSER_WRITE_MS = 600;
export const CONTRAST_MIN_RATIO = 4.5;

export async function bundle(entries = KIT_MODULES) {
  const modules = {};
  async function visit(file) {
    const key = path.relative(SOURCE, file).split(path.sep).join('/');
    if (modules[key]) return key;
    const text = await readFile(file, 'utf8');
    if (path.extname(file) !== '.js') {
      modules[key] = { text, deps: {} };
      return key;
    }
    modules[key] = { code: text, deps: {} };
    for (const match of text.matchAll(/require\((["'])(\.[^"']+)\1\)/g)) {
      let target = path.resolve(path.dirname(file), match[2]);
      if (!path.extname(target)) target += '.js';
      modules[key].deps[match[2]] = await visit(target);
    }
    return key;
  }
  const names = {};
  for (const [name, rel] of Object.entries(entries)) names[name] = await visit(path.join(SOURCE, rel));
  return { names, modules };
}

export async function install(pack) {
  const app = window.app, doc = document;
  app.workspace.leftSplit?.collapse?.(); app.workspace.rightSplit?.collapse?.();
  const topClass = (start, has) => {
    let found = null;
    for (let candidate = start; typeof candidate === 'function' && candidate !== Function.prototype && has(candidate); candidate = Object.getPrototypeOf(candidate)) found = candidate;
    return found;
  };
  let markdownLeaf = app.workspace.getLeavesOfType('markdown')[0] || null, borrowed = null;
  const note = markdownLeaf ? null : app.vault.getMarkdownFiles?.()[0];
  if (note) { borrowed = app.workspace.getLeaf('tab'); await borrowed.openFile(note, { active: false }); markdownLeaf = borrowed; }
  const MarkdownRenderer = topClass(markdownLeaf?.view?.previewMode?.constructor, candidate => typeof candidate.render === 'function');
  const leaf = borrowed ?? app.workspace.getLeaf('tab');
  await leaf.setViewState({ type: 'empty', active: true });
  const view = leaf.view;
  if (typeof view?.addAction !== 'function') return { ok: false, reason: 'the empty view has no addAction' };
  const setIcon = (parent, id) => {
    const action = view.addAction(id, '', () => {});
    const svg = action.querySelector('svg');
    action.remove();
    parent.replaceChildren(...(svg ? [svg] : []));
  };
  const marks = doc.body.classList;
  const obsidian = {
    setIcon,
    Scope: topClass(app.scope?.constructor, candidate => typeof candidate.prototype?.register === 'function'),
    Component: topClass(Object.values(app.plugins?.plugins || {})[0]?.constructor, candidate => typeof candidate.prototype?.addChild === 'function' && typeof candidate.prototype?.removeChild === 'function'),
    Modal: topClass(app.setting?.constructor, candidate => typeof candidate.prototype?.open === 'function' && typeof candidate.prototype?.close === 'function'),
    MarkdownRenderer,
    Notice: window.Notice,
    Platform: { isDesktop: !marks.contains('is-mobile'), isDesktopApp: !marks.contains('is-mobile'), isMobile: marks.contains('is-mobile'), isMacOS: marks.contains('mod-macos'), isWin: marks.contains('mod-windows'), isLinux: marks.contains('mod-linux') },
  };
  const cache = {};
  const load = key => {
    if (cache[key]) return cache[key].exports;
    const { code, text, deps } = pack.modules[key];
    const module = cache[key] = { exports: {} };
    if (code === undefined) {
      module.exports = key.endsWith('.json') ? JSON.parse(text) : text;
      return module.exports;
    }
    const require = name => {
      if (Object.hasOwn(deps, name)) return load(deps[name]);
      if (name === 'obsidian') return obsidian;
      throw new Error(`the kit gallery has no module ${name}`);
    };
    new Function('require', 'module', 'exports', code)(require, module, module.exports);
    return module.exports;
  };
  const modules = Object.fromEntries(Object.entries(pack.names).map(([name, key]) => [name, load(key)]));
  const probe = doc.createElement('span'); setIcon(probe, 'plus');
  window.__orbitKit = { ...modules, obsidian, leaf, view, release: [], theme: doc.body.classList.contains('theme-dark') ? 'dark' : 'light' };
  return {
    ok: true, helpers: Object.keys(modules.kit).length, widgets: Object.keys(modules.widgets || {}).length, charts: Object.keys(modules.charts || {}).length,
    exports: Object.fromEntries(Object.entries(modules).map(([name, exported]) => [name, Object.keys(exported).length])),
    icon: Boolean(probe.querySelector('svg')), scope: Boolean(obsidian.Scope), host: Object.fromEntries(Object.entries(obsidian).map(([name, value]) => [name, Boolean(value)])),
  };
}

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
    .orbit-kit-gallery .kg-pane.kg-strip { width: 240px; }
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
  const held = control => { window.__orbitKit.loading.runBusy(control, () => new Promise(resolve => window.__orbitKit.release.push(resolve)), { deadlineMs: 3600000 }).catch(() => {}); return control; };
  ids.saving = held(kit.button(states, { label: '正在保存', icon: 'save', variant: 'primary' }));
  ids.syncing = held(kit.button(states, { label: '同步', icon: 'refresh-cw' }));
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

  h('分段控件 · Segmented');
  const segRow = line(g, 'Options');
  ids.layout = kit.segmented(segRow, { label: '布局', value: 'list', options: LAYOUTS });
  kit.segmented(segRow, { label: '布局', value: 'board', iconsOnly: true, options: LAYOUTS });
  kit.segmented(segRow, { value: 'body', options: [{ id: 'body', label: '正文' }, { id: 'props', label: '含属性' }] });
  kit.segmented(segRow, { label: '整组', value: 'archive', quiet: true, options: [{ id: 'keep', label: '保留' }, { id: 'archive', label: '归档' }] });
  const tabRow = line(g, 'Tabs');
  kit.segmented(tabRow, { label: '列表', value: 'tasks', options: TABS });
  const legacy = kit.el(tabRow, 'div', 'orbit-ui-segmented');
  for (const [index, text] of ['未解决', '全部'].entries()) { const item = kit.el(legacy, 'button', '', text); item.type = 'button'; item.setAttribute('aria-pressed', String(index === 0)); }
  kit.el(tabRow, 'span', 'kg-note', '旧标记 (aria-pressed)');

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

  h('窄工具栏 · Narrow toolbar (360 px)');
  const side = kit.el(g, 'div', 'kg-pane mod-side');
  ids.narrow = build(side, '团队动态').bar;

  h('窄标签条 · Tab strip in a narrow toolbar (240 px)');
  const stripBar = kit.toolbar(kit.el(g, 'div', 'kg-pane mod-side kg-strip'));
  ids.strip = kit.segmented(stripBar.start, { label: '列表', value: 'tasks', options: [...TABS, { id: 'notices', label: '留言板', count: 2 }] });
  kit.button(stripBar.end, { label: '新建', icon: 'plus', variant: 'primary' });
  stripBar.fit();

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

  h('状态、优先级与其他 · Marks, people and small parts');
  const statusRow = line(g, 'Status');
  for (const [status, text] of [['backlog', '待规划'], ['todo', '待处理'], ['in-progress', '进行中'], ['in-review', '待验收'], ['done', '已完成'], ['canceled', '已取消']]) { kit.statusIcon(statusRow, status); kit.el(statusRow, 'span', 'kg-note', text); }
  const priorityRow = line(g, 'Priority');
  for (const [priority, text] of [['none', '无'], ['low', '低'], ['medium', '中'], ['high', '高'], ['urgent', '紧急']]) { kit.priorityIcon(priorityRow, priority); kit.el(priorityRow, 'span', 'kg-note', text); }
  const misc = line(g, 'Misc');
  people(misc, ['maint', 'bob', 'alice', 'carol', 'dave']);
  ids.refreshing = held(kit.iconButton(misc, { icon: 'refresh-cw', label: '正在刷新' }));
  for (const key of ['⌘', 'K']) kit.el(misc, 'kbd', 'orbit-ui-kbd', key);
  const now = Date.now();
  kit.el(misc, 'span', 'kg-note', [now - 9000, now - 300000, now - 7200000, now - 86400000 - 3600000, now - 3 * 86400000].map(at => kit.relativeTime(at, now)).join(' · '));
  kit.empty(g, { icon: 'inbox', text: '没有符合筛选的任务。清除筛选，或新建一个任务。', action: { label: '新建任务', icon: 'plus', variant: 'primary', size: 'small' } });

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

  h('旧标记 · Older markup');
  const old = kit.el(g, 'div', 'orbit-ui-toolbar');
  for (const [text, cls] of [['重试', 'orbit-ui-btn'], ['连接 GitHub…', 'orbit-ui-btn mod-primary'], ['取消', 'orbit-ui-btn mod-quiet'], ['删除', 'orbit-ui-btn mod-danger mod-small']]) { const node = kit.el(old, 'button', cls, text); node.type = 'button'; }
  for (const [text, tone] of [['进行中', 'yellow'], ['已通过', 'green'], ['草稿', 'gray']]) kit.el(old, 'span', 'orbit-ui-chip', text).dataset.tone = tone;
  kit.el(old, 'span', 'orbit-ui-count', '12');
  kit.el(old, 'span', 'orbit-ui-count mod-accent', '3');

  const { widgets: wk, charts: ck } = window.__orbitKit;
  if (wk && ck) {
    h('小组件与图表 · Widgets and charts');
    const wrap = kit.el(g, 'div', 'kg-widgets');
    const grid = ids.widgetGrid = wk.widgetGrid(wrap, { label: '统计' });
    const day = back => { const d = new Date(2026, 10, 14 - back, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const x = Array.from({ length: 30 }, (_, i) => { const d = new Date(2026, 10, 14 - 29 + i, 12); return `${d.getMonth() + 1}/${d.getDate()}`; });
    const wave = (base, swing, phase = 0) => x.map((_, i) => Math.max(0, Math.round(base + swing * Math.sin((i + phase) / 3) + swing * 0.45 * Math.cos(i * 1.7 + phase))));
    const chip = (initial, hue) => { const node = document.createElement('span'); node.className = 'orbit-person kg-chip'; node.textContent = initial; node.style.setProperty('--orbit-person-hue', String(hue)); return node; };
    const lines = ['maint', 'bob', 'alice', 'carol', 'dave'].map((id, i) => ({ id, label: id, color: `var(--orbit-ui-data-${i + 1})`, values: wave(900 - i * 150, 500 - i * 60, i * 2), icon: chip(id[0].toUpperCase(), [212, 28, 140, 280, 352][i]) }));
    let tile = ids.wordsTile = wk.widget(grid, { id: 'words', title: '写作字数', icon: 'pen-line', size: '1x1', sizes: ['1x1', '2x1'], menu: panel => kit.popRow(kit.popSection(panel), { label: '查看明细', icon: 'table-2', onClick() {} }) });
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
    wk.dataTable(tile.body, { columns: [{ id: 'day', label: '日期' }, { id: 'words', label: '写作' }, { id: 'agent', label: 'Agent' }, { id: 'pages', label: '页面' }], rows: x.map((label, i) => ({ day: label, words: lines[0].values[i] * 3, agent: lines[1].values[i], pages: i % 7 })).reverse(), sort: { id: 'day', dir: 'desc' },
      decorate: (node, row) => { node.dataset.day = row.day; if (row.day === x[26]) { node.classList.add('is-selected'); node.setAttribute('aria-current', 'true'); } } });
    tile = wk.widget(grid, { id: 'facts', title: '本期', icon: 'calendar-days', size: '2x1' });
    const facts = kit.el(tile.body, 'div', 'kg-facts');
    for (const item of [{ label: '活跃天数', value: '26 / 30' }, { label: '最长连续', value: '14 天' }, { label: '最活跃的一天', value: '11月8日', caption: '活跃度 84' }, { label: 'Agent 写入', value: 39300, unit: '字', delta: { value: 35, against: '对比前 30 天' } }]) wk.stat(facts, { ...item, size: 's' });
    tile = wk.widget(grid, { id: 'empty', title: '附件', icon: 'paperclip', size: '1x1' });
    tile.setEmpty('');
    grid.fit();
    const editing = ids.editGrid = wk.widgetGrid(kit.el(g, 'div', 'kg-widgets mod-edit'), { label: '编辑布局', editing: true });
    for (const [id, title, size, sizes] of [['a', '写作字数', '1x1', ['1x1', '2x1']], ['b', '决策', '2x1', ['1x1', '2x1']], ['c', '活跃度', '2x2', ['2x2', '4x2']], ['d', '评论', '1x1', ['1x1']]]) {
      const item = wk.widget(editing, { id, title, icon: 'layout-grid', size, sizes, onRemove() { return false; } });
      wk.stat(item.body, { value: 42 });
    }
    editing.fit();
  }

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

function extendGallery() {
  const state = window.__orbitKit, doc = document, app = window.app;
  const { kit, loading, loadState, overlay, controls, structures, timeline, diff, liveEditor, view } = state;
  doc.getElementById('orbit-kit-gallery-more-style')?.remove();
  const style = doc.head.appendChild(doc.createElement('style'));
  style.id = 'orbit-kit-gallery-more-style';
  style.textContent = `
    .orbit-kit-gallery .kg-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); align-items: start; gap: 10px; margin: 8px 0; }
    .orbit-kit-gallery .kg-grid > .kg-pane { margin: 0; padding: 8px 10px; }
    .orbit-kit-gallery .kg-pane.kg-host { position: relative; min-height: 48px; padding: 10px; }
    .orbit-kit-gallery .kg-pane.kg-status { min-width: 160px; padding: 6px 10px; }
    .orbit-kit-gallery .kg-surface-row { padding: 4px 0; }
    .orbit-kit-gallery .kg-wide { max-width: 760px; }
    .orbit-kit-gallery .kg-panes { height: 360px; max-width: 360px; }
    .orbit-kit-gallery .kg-split { height: 280px; }`;
  const g = doc.querySelector('.orbit-kit-gallery');
  const h = text => kit.el(g, 'div', 'kg-h', text);
  const line = (parent, label) => { const row = kit.el(parent, 'div', 'kg-row'); if (label) kit.el(row, 'span', 'kg-label', label); return row; };
  const pane = (parent, extra = '') => kit.el(parent, 'div', `kg-pane ${extra}`.trim());
  const note = (parent, text) => kit.el(parent, 'span', 'kg-note', text);
  const hold = () => new Promise(resolve => state.release.push(resolve));
  const person = (to, login) => app.plugins.plugins['orbit-identity']?.api?.renderPerson?.(to, login);
  const more = state.more = { opened: 0, moves: [], builds: 0, submitted: [] }, ids = state.ids;
  const ROWS = ['设计稿第二版', '首页验收清单', '发布说明'];

  h('加载 · Loading');
  const shapes = kit.el(g, 'div', 'kg-grid');
  more.skeletons = loading.SKELETON_SHAPES.map(shape => { const box = pane(shapes); note(box, shape); return loading.skeleton(box, { shape, count: 3, avatar: shape === 'rows' || shape === 'cards' }).el; });
  const lines = kit.el(g, 'div', 'kg-grid');
  more.indeterminate = loading.progressLine(pane(lines, 'kg-host'));
  more.indeterminate.set(null);
  more.determinate = loading.progressLine(pane(lines, 'kg-host'));
  more.determinate.set(0.4);
  const busyControls = row => [kit.button(row, { label: '保存', icon: 'save', variant: 'primary' }), kit.button(row, { label: '发布' }), kit.button(row, { label: '同步', icon: 'refresh-cw', variant: 'quiet' }), kit.iconButton(row, { icon: 'refresh-cw', label: '刷新' })];
  more.rest = busyControls(line(g, 'At rest'));
  more.busy = busyControls(line(g, 'Busy'));
  for (const control of more.busy) loading.runBusy(control, hold, { deadlineMs: 3600000 }).catch(() => {});
  more.pressedAtOnce = more.busy.map(control => control.classList.contains('is-pressed') && control.getAttribute('aria-disabled') === 'true' && control.getAttribute('aria-busy') !== 'true');
  const statuses = line(g, 'Status');
  const STATUS_TEXT = { info: '正在保存…', success: '已保存', warning: '网络较慢，仍在重试', error: '没有保存。' };
  more.status = loading.STATUS_TONES.map(tone => { const status = loading.statusLine(pane(statuses, 'kg-status')); status.set(STATUS_TEXT[tone] || tone, { tone }); return status.el; });
  const marks = kit.rows(pane(g, 'kg-wide'), { cols: 'minmax(0, 1fr) 80px' });
  more.pending = kit.row(marks, {});
  kit.cell(more.pending, 'mod-title', '新建任务：整理验收清单'); kit.cell(more.pending, 'mod-meta', '刚刚');
  loading.markPending(more.pending);
  more.failed = kit.row(marks, {});
  kit.cell(more.failed, 'mod-title', '新建任务：补充截图'); kit.cell(more.failed, 'mod-meta', '刚刚');
  loading.markFailed(more.failed, { retry: hold, message: '没有保存。' });
  const surfaces = kit.el(g, 'div', 'kg-grid');
  const surface = (label, { deadlineMs = 3600000 } = {}) => {
    const box = pane(surfaces, 'kg-host');
    note(box, label);
    const host = kit.el(box, 'div', 'kg-surface');
    let load = null;
    const drawn = loading.loadSurface(host, { skeleton: { shape: 'rows', count: 3 }, retry: () => load.retry(), render: (content, rows) => { content.replaceChildren(); for (const text of rows) kit.el(content, 'div', 'kg-surface-row', text); } });
    load = loadState.createLoadState({ deadlineMs, onChange: snapshot => drawn.update(snapshot) });
    drawn.update(load.snapshot);
    return { host, load, drawn };
  };
  more.surfaces = { refresh: surface('刷新'), stream: surface('分批'), inline: surface('刷新失败'), failed: surface('载入失败') };
  more.surfacesReady = (async () => {
    const { refresh, stream, inline, failed } = more.surfaces;
    await refresh.load.request(async () => ROWS);
    void refresh.load.request(hold);
    void stream.load.request(({ progress }) => { progress({ done: 1, total: 3, partial: ROWS.slice(0, 1) }); return hold(); });
    await inline.load.request(async () => ROWS);
    await inline.load.request(async () => { throw new Error('offline'); });
    await failed.load.request(async () => { throw new Error('offline'); });
    return true;
  })();

  h('浮层 · Overlays');
  const layer = line(g, 'Overlay');
  more.floatAnchor = kit.button(layer, { label: '筛选', icon: 'list-filter', trailingIcon: 'chevron-down', onClick: () => {
    more.floating = overlay.floating(more.floatAnchor, panel => {
      const section = kit.popSection(panel, '状态');
      for (const [id, text] of [['open', '进行中'], ['review', '待验收'], ['done', '已完成']]) kit.popRow(section, { label: text, checked: id === 'open', onClick() {} });
      more.nested = controls.menuButton(kit.el(panel, 'div', 'kg-row'), { label: '排序', showLabel: true, value: 'due', options: [{ id: 'due', label: '截止日期' }, { id: 'updated', label: '最近更新' }, { id: 'title', label: '标题' }] });
    }, { kind: 'dialog', label: '筛选', width: 280 });
  } });
  more.confirmAnchor = kit.button(layer, { label: '删除视图', icon: 'trash-2', variant: 'danger', onClick: () => {
    more.confirmed = null;
    void overlay.confirm(more.confirmAnchor, { title: '删除这个视图？', text: '删除后其他成员也看不到它。', confirmLabel: '删除', tone: 'danger' }).then(answer => { more.confirmed = answer; });
  } });
  more.toastAnchor = kit.button(layer, { label: '归档', icon: 'archive', onClick: () => { more.undone = false; more.toast = overlay.toast(doc, { text: '已归档 3 条通知', action: { label: '撤销', onClick: () => { more.undone = true; } } }); } });
  Object.assign(ids, { floatAnchor: more.floatAnchor, confirmAnchor: more.confirmAnchor, toastAnchor: more.toastAnchor });

  h('标签与计数 · Chips, counts, dots, key hints');
  const TONE_TEXT = { gray: '草稿', accent: '重点', blue: '设计', cyan: '数据', green: '已通过', yellow: '进行中', orange: '待审阅', red: '失败', purple: '已合并', pink: '活动' };
  const tones = line(g, 'Tones');
  tones.dataset.kg = 'chips';
  for (const tone of controls.CONTROL_TONES) controls.chip(tones, { text: TONE_TEXT[tone] || tone, tone });
  const hexes = line(g, 'Hex');
  hexes.dataset.kg = 'chips';
  for (const [text, hex] of [['bug', '#d73a4a'], ['docs', '#0075ca'], ['duplicate', '#cfd3d7'], ['enhancement', '#a2eeef'], ['good first issue', '#7057ff'], ['help wanted', '#008672'], ['invalid', '#e4e669'], ['question', '#d876e3'], ['wontfix', '#ffffff'], ['blocked', '#000000']]) controls.chip(hexes, { text, hex });
  const small = line(g, 'Small');
  small.dataset.kg = 'chips';
  for (const tone of ['green', 'orange', 'gray']) { controls.chip(small, { text: '小号', tone, size: 's' }); controls.chip(small, { text: '描边', tone, outline: true }); }
  controls.count(small, 12); controls.count(small, 3, { accent: true }); controls.dot(small, { tone: 'accent', label: '未读' }); controls.kbd(small, ['Mod', 'K']);
  const side = line(pane(g, 'mod-side'), 'Sidebar');
  side.dataset.kg = 'chips';
  for (const tone of ['gray', 'blue', 'green', 'orange', 'red']) controls.chip(side, { text: TONE_TEXT[tone], tone });

  h('类型标记 · Kind');
  const kinds = line(g, 'Kind');
  more.kinds = [['git-pull-request', '拉取请求', 'green'], ['git-merge', '已合并', 'purple'], ['circle-dot', '议题', 'green'], ['circle-check', '已关闭', 'gray'], ['triangle-alert', '检查失败', 'red']].map(([icon, label, tone]) => { const made = controls.kind(kinds, { icon, label, tone }).el; note(kinds, label); return made; });

  h('菜单按钮 · Menu buttons');
  const menus = line(g, 'Menu');
  const SORTS = [{ id: 'due', label: '截止日期', icon: 'calendar' }, { id: 'updated', label: '最近更新', icon: 'clock' }, { id: 'title', label: '标题', icon: 'type' }];
  more.menu = controls.menuButton(menus, { label: '排序', value: 'updated', options: SORTS });
  controls.menuButton(menus, { label: '排序', value: 'due', options: SORTS, quiet: true });
  controls.menuButton(menus, { label: '排序', showLabel: true, value: 'title', options: SORTS });
  controls.menuButton(menus, { label: '负责人', placeholder: '选择负责人', options: [{ id: 'maint', label: 'maint' }, { id: 'bob', label: 'bob' }] });
  controls.menuButton(menus, { label: '文件夹', value: 'f3', search: true, options: Array.from({ length: 12 }, (_, index) => ({ id: `f${index + 1}`, label: `文件夹 ${index + 1}` })) });

  h('横幅与错误 · Banners and error state');
  const BANNERS = { info: ['同步已暂停。', '恢复后会自动推送。'], warning: ['网络较慢。', '修改先保存在这台设备上。'], error: ['推送失败。', '远端拒绝了这次推送。'], success: ['已恢复同步。', ''] };
  for (const tone of controls.BANNER_TONES) controls.banner(g, { tone, text: BANNERS[tone]?.[0] || tone, fix: BANNERS[tone]?.[1] || '', actions: [{ label: '查看详情', action: 'details' }], onClose() {} });
  controls.errorState(pane(g, 'kg-wide'), { title: '无法载入统计', detail: '网络不可用，稍后再试。', retry() {}, details: 'Error: offline' });

  h('新鲜度 · Freshness');
  const fresh = line(g, 'State');
  more.freshness = Object.fromEntries(controls.FRESHNESS_STATES.map(name => [name, controls.freshness(fresh, { state: name, at: name === 'fresh' || name === 'stale' ? Date.now() - 300000 : undefined, onRefresh() {} })]));

  h('新内容、成员、行内标记、操作栏 · New items, person chips, inline marks, action bar');
  const parts = line(g, 'Parts');
  controls.newItemsPill(parts, { count: 3, onClick() {} });
  controls.personChip(parts, 'alice', { label: 'alice', note: '负责人', avatar: (holder, id) => person(holder, id), onRemove() {} });
  controls.personChip(parts, 'bob', { avatar: (holder, id) => person(holder, id) });
  controls.inlineMark(parts, { icon: 'list-tree', text: '2/5', label: '5 项中完成 2 项', tone: 'muted' });
  controls.inlineMark(parts, { icon: 'corner-left-up', label: '打开上级任务', action: 'open-parent', onClick() {} });
  more.live = controls.liveTime(note(parts, ''), Date.now() - 180000);
  const barRows = kit.rows(pane(g, 'kg-wide'), { cols: 'minmax(0, 1fr) auto' });
  more.barRow = kit.row(barRows, { onOpen() {} });
  kit.cell(more.barRow, 'mod-title', '指针移到这一行时出现操作');
  more.bar = controls.actionBar(more.barRow, { label: '评论操作', actions: [{ icon: 'reply', label: '回复', action: 'reply' }, { icon: 'pencil', label: '编辑', action: 'edit' }, { icon: 'more-horizontal', label: '更多操作', action: 'more' }] }).el;
  more.floatRow = kit.row(barRows, { onOpen() {} });
  kit.cell(more.floatRow, 'mod-title', '浮在行尾的操作栏');
  more.floatBar = controls.actionBar(more.floatRow, { float: true, actions: [{ icon: 'link', label: '复制链接', action: 'copy' }] }).el;

  h('选项卡片 · Choice cards');
  const PERMISSIONS = [{ id: 'team', title: '全体成员', help: '团队里的每个人都能编辑。' }, { id: 'participants', title: '参与者', help: '只有负责人和参与者能编辑。' }, { id: 'owner', title: '仅负责人', help: '其他人只能查看和评论。' }];
  more.choices = controls.choiceCards(pane(g, 'kg-wide'), { options: PERMISSIONS, value: 'team', label: '编辑权限', field: 'permission' });
  controls.choiceCards(pane(g, 'kg-wide'), { options: PERMISSIONS, multiple: true, value: ['team'], label: '通知' });

  h('卡片 · Cards');
  const cards = kit.el(g, 'div', 'kg-grid');
  more.card = structures.card(cards, { title: '重新设计看板的列表视图', lead: slot => controls.kind(slot, { icon: 'git-pull-request', label: '拉取请求', tone: 'green' }), meta: ['bob', '2 小时前', '+48 −12'],
    actions: [{ icon: 'pencil', label: '编辑', action: 'edit', onClick() {} }, { icon: 'more-horizontal', label: '更多操作', action: 'more', onClick() {} }], body: '列表视图改用一行一个任务，状态、优先级和负责人对齐到同一网格。', onOpen: () => { more.opened++; } }).el;
  structures.card(cards, { title: '紧凑卡片', compact: true, meta: ['alice'] });
  structures.card(cards, { title: '未读的卡片', unread: true, meta: ['maint', '刚刚'], body: '有一条新回复。' });
  structures.card(cards, { title: '高亮的卡片', highlight: true, meta: ['carol'] });
  more.toned = structures.card(cards, { title: '已通过', tone: 'green', meta: ['2 个批准'] }).el;
  structures.card(cards, { title: '需要修改', tone: 'orange', meta: ['1 个要求修改'] });

  h('对话框 · Dialogs');
  const dialogs = line(g, 'Dialog');
  const DIALOG_TITLES = { narrow: '保存视图', default: '新建任务', wide: '发布到 GitHub' };
  more.openDialog = size => {
    more.dialog = structures.dialog(app, { title: DIALOG_TITLES[size], hero: '对话框的说明写在标题下面。', size, cancel: true, primary: { label: '保存', run: () => false }, onOpen: handle => {
      if (size === 'narrow') structures.props(handle.body, [{ label: '名称', value: '我的任务' }, { label: '范围', value: '仅自己' }]);
      if (size === 'default') {
        const grid = structures.formGrid(handle.body, { columns: 2 });
        structures.field(grid, { label: '标题', field: 'title', required: true });
        structures.field(grid, { label: '状态', field: 'status', control: 'select' });
        structures.field(grid, { label: '说明', field: 'body', control: 'textarea', wide: true }).setError?.('标题不能为空。');
      }
      if (size === 'wide') {
        handle.section('页面');
        structures.disclosure(handle.body, { title: '高级选项', note: '3 项', build: body => { body.append('分支、提交说明和审阅人。'); } });
      }
    } });
    more.dialog.open();
    return more.dialog;
  };
  for (const size of structures.DIALOG_SIZES) kit.button(dialogs, { label: DIALOG_TITLES[size], onClick: () => more.openDialog(size) });

  h('属性与表单 · Properties and forms');
  const forms = kit.el(g, 'div', 'kg-grid');
  structures.props(pane(forms), [{ label: '状态', value: '进行中' }, { label: '负责人', value: slot => { person(slot, 'bob'); slot.append(' bob'); } }, { label: '链接', value: 'acme/widgets#15', action: { icon: 'copy', label: '复制', onClick() {} } }, { label: '隐藏', value: 'x', hidden: true }]);
  const formGrid = structures.formGrid(pane(forms));
  structures.field(formGrid, { label: '标题', field: 'title', help: '团队成员看到的名字' });
  structures.field(formGrid, { label: '优先级', field: 'priority', control: 'select' });
  more.fieldError = structures.field(formGrid, { label: '文件夹', field: 'folder', help: '以 / 分隔' });
  more.fieldError.setError?.('没有这个文件夹。');

  h('展开 · Disclosures');
  const folds = pane(g, 'kg-wide');
  more.disclosure = structures.disclosure(folds, { title: '检查', note: '3 项通过', build: body => { more.builds++; body.append('lint · test · build'); } });
  structures.disclosure(folds, { title: '文件', note: '+48 −12', open: true, build: body => { body.append('src/list.js · styles/list.css'); } });

  const metaHost = doc.querySelector('.orbit-kit-gallery .kg-meta');
  if (metaHost) {
    const helperRow = line(metaHost, 'Helper');
    more.metaHelper = structures.meta(helperRow, [{ node: (() => { const holder = doc.createElement('span'); return person(holder, 'alice') || holder; })(), box: true }, 'alphainfix 评论了 分析模块规划', controls.chip(doc.createElement('span'), { text: '进行中', tone: 'yellow' }), '11月13日 23:59 截止', '+4 −1']);
  }

  h('Markdown 与折叠 · Markdown and clamp');
  const texts = kit.el(g, 'div', 'kg-grid');
  structures.markdown(pane(texts), '## 发布说明\n\n- 修好了首页的加载顺序\n- 统计面板不再一直转圈\n\n| 页面 | 状态 |\n| --- | --- |\n| 首页 | 已完成 |\n\n```js\nconsole.log("orbit");\n```', { app });
  const long = pane(texts);
  more.clampHost = long;
  structures.markdown(long, Array.from({ length: 9 }, (_, index) => `第 ${index + 1} 段：这一段很长，用来检查折叠后只显示前四行，展开后显示全部内容。`).join('\n\n'), { app, clamp: { lines: 4 } });
  structures.markdown(pane(texts), '短短的一段。', { app, clamp: { lines: 4 } });

  h('可排序列表 · Sortable list');
  const listRows = [
    { id: 'a', title: '写说明', check: { checked: true, onChange() {} }, meta: '今天' },
    { id: 'b', title: '审阅设计稿', icon: 'pencil-ruler', chip: { text: '进行中', tone: 'yellow' } },
    { id: 'c', title: '发布', trail: slot => person(slot, 'bob') },
    { id: 'd', title: '置顶说明（不能移动）', sortable: false },
  ];
  more.list = structures.list(pane(g, 'kg-wide'), { rows: listRows, onMove: order => { more.moves.push(order); more.list.set(order.map(id => listRows.find(row => row.id === id))); }, onRemove() {} });

  h('分区 · Panes');
  more.panes = structures.panes(kit.el(g, 'div', 'kg-panes'), { panes: [
    { id: 'todo', title: '待办', count: 4 },
    { id: 'folded', title: '已折叠', open: false },
    { id: 'activity', title: '动态', tone: 'blue', actions: slot => controls.newItemsPill(slot, { count: 2, onClick() {} }) },
  ] });

  h('分栏 · Split view');
  const split = kit.el(g, 'div', 'kg-pane kg-split');
  more.split = structures.splitView(split, { list: slot => { for (const text of ROWS) kit.el(slot, 'div', 'kg-surface-row', text); }, detail: slot => { kit.el(slot, 'div', 'kg-surface-row', '右侧显示选中的条目。'); }, app, persistKey: 'orbit-kit-gallery-split' });

  h('时间线 · Timeline');
  more.thread = timeline.timeline(pane(g, 'kg-wide'), { label: '对话' });
  const avatar = login => { const holder = doc.createElement('span'); return person(holder, login) || holder; };
  more.thread.add({ key: 'c1', lead: avatar('bob'), head: 'bob', meta: ['评论于 2 小时前'], body: '第一版的列表太挤了，能不能把负责人放到右边？', actions: [{ icon: 'link', label: '复制链接', action: 'copy', onClick() {} }, { icon: 'external-link', label: '在 GitHub 上打开', action: 'github', onClick() {} }] });
  more.thread.add({ key: 'e1', lead: controls.kind(doc.createElement('span'), { icon: 'git-merge', label: '已合并', tone: 'purple' }).el, head: 'maint', meta: ['合并了这个拉取请求'] });
  more.thread.add({ key: 'r1', lead: avatar('alice'), head: 'alice', meta: ['审阅于 1 小时前'], body: slot => diff.diffView(slot, { patch: '@@ -1,3 +1,3 @@\n const list = rows();\n-draw(list, { dense: false });\n+draw(list, { dense: true });\n render();', path: 'src/list.js', fileHeader: false, partial: true }).el });
  more.hostile = more.thread.add({ key: 'x1', lead: avatar('carol'), head: 'carol', body: '<script>window.__orbitKitInjected = true</script><img src=x onerror="window.__orbitKitInjected = true">' }).el;

  h('编辑框 · Composer');
  const composerHost = pane(g, 'kg-wide');
  more.composerThread = timeline.timeline(composerHost, { label: '回复' });
  more.composer = timeline.composer(composerHost, {
    app, component: view, placeholder: '在 GitHub 上回复…', minHeight: '120px', submit: { label: '评论', action: 'comment' }, more: [{ label: '通过', action: 'approve', needsText: false }, { label: '要求修改', action: 'request-changes' }], moreLabel: '审阅',
    lead: avatar('maint'), note: '以 @maint 身份发表到 GitHub', timeline: more.composerThread, pendingEntry: (action, text) => ({ lead: avatar('maint'), head: 'maint', body: text }),
    onSubmit: (action, text) => new Promise(resolve => { more.submitted.push(action); setTimeout(() => resolve({ key: `posted-${more.submitted.length}`, head: 'maint', body: text }), 600); }),
  });
  more.editor = liveEditor.createLiveEditor(app, pane(g, 'kg-wide'), { component: view, placeholder: '最小高度 120 px', minHeight: '120px', native: false });

  h('分段折叠、加载对话框与保持焦点 · Collapsing segmented, loading dialog, kept focus');
  const collapsing = kit.toolbar(pane(g, 'mod-side'));
  more.collapse = kit.segmented(collapsing.start, { label: '视图', value: 'pulls', collapse: true, options: [{ id: 'pulls', label: '拉取请求', icon: 'git-pull-request' }, { id: 'issues', label: '议题', icon: 'circle-dot' }, { id: 'published', label: '已发布', icon: 'send' }] });
  kit.iconButton(collapsing.end, { icon: 'refresh-cw', label: '刷新' });
  more.loadDialog = () => {
    const handle = structures.dialog(app, { title: '载入中的对话框', size: 'narrow', cancel: true });
    handle.open();
    if (typeof handle.load !== 'function') return { supported: false, handle };
    more.loadHandle = handle;
    handle.load(() => new Promise(resolve => setTimeout(() => resolve(ROWS), 600)), { skeleton: { shape: 'rows', count: 3 }, render: (content, rows) => { content.replaceChildren(); for (const text of rows) kit.el(content, 'div', 'kg-surface-row', text); } });
    return { supported: true, handle };
  };
  const keep = pane(g, 'kg-wide');
  const drawKeep = () => { keep.replaceChildren(); for (const id of ['a', 'b', 'c']) kit.button(keep, { label: `按钮 ${id}`, size: 'small' }).dataset.action = `item-${id}`; };
  drawKeep();
  more.keepFocus = () => {
    if (typeof structures.keepFocus !== 'function') return { supported: false };
    const before = keep.querySelector('[data-action="item-b"]');
    before.focus();
    structures.keepFocus(keep, drawKeep);
    const active = document.activeElement;
    return { supported: true, action: active?.dataset?.action || null, redrawn: active !== before && keep.contains(active) };
  };

  h('差异 · Diff');
  const PATCH = ['diff --git a/src/list.js b/src/list.js', 'index 1111111..2222222 100644', '--- a/src/list.js', '+++ b/src/list.js', '@@ -1,6 +1,7 @@', ' import { rows } from "./rows";', '-const DENSE = false;', '+const DENSE = true;', '+const GAP_PX = 4;', ' export function draw(list) {', '   for (const row of list) paint(row);', ' }', '@@ -20,3 +21,3 @@ function paint(row) {', '-  row.el.style.gap = "8px";', '+  row.el.style.gap = `${GAP_PX}px`;', '   return row;',
    'diff --git a/docs/old.md b/docs/new.md', 'similarity index 90%', 'rename from docs/old.md', 'rename to docs/new.md', '@@ -1 +1 @@', '-旧的标题', '+新的标题',
    'diff --git a/assets/logo.png b/assets/logo.png', 'Binary files a/assets/logo.png and b/assets/logo.png differ',
    'diff --git a/empty.txt b/empty.txt', 'new file mode 100644', 'index 0000000..e69de29',
    'diff --git a/bin/run.sh b/bin/run.sh', 'old mode 100644', 'new mode 100755',
    'diff --git a/gone.txt b/gone.txt', 'deleted file mode 100644', '--- a/gone.txt', '+++ /dev/null', '@@ -1 +0,0 @@', '-再见',
    'diff --git a/eof.txt b/eof.txt', '--- a/eof.txt', '+++ b/eof.txt', '@@ -1 +1 @@', '-没有换行', '\\ No newline at end of file', '+有换行',
    'diff --git "a/\\346\\226\\207\\346\\241\\243/\\350\\257\\264\\346\\230\\216.md" "b/\\346\\226\\207\\346\\241\\243/\\350\\257\\264\\346\\230\\216.md"', '--- "a/\\346\\226\\207\\346\\241\\243/\\350\\257\\264\\346\\230\\216.md"', '+++ "b/\\346\\226\\207\\346\\241\\243/\\350\\257\\264\\346\\230\\216.md"', '@@ -1 +1 @@', '-说明', '+说明文字'].join('\n');
  more.diff = diff.diffView(pane(g), { patch: PATCH, mode: 'unified', open: false });
  more.auto = diff.diffView(pane(g), { patch: PATCH.split('diff --git a/docs')[0], mode: 'auto', open: true });
  return { sections: g.querySelectorAll('.kg-h').length, height: g.scrollHeight };
}

function loadingFacts() {
  const { more } = window.__orbitKit;
  const width = node => Math.round(node.getBoundingClientRect().width * 10) / 10;
  const line = node => {
    const bar = node.querySelector('.orbit-ui-progress-line-bar'), track = node.querySelector('.orbit-ui-progress-line-track');
    return { hidden: node.hidden, height: track ? Math.round(track.getBoundingClientRect().height * 10) / 10 : null, indeterminate: node.classList.contains('is-indeterminate'), transform: bar ? getComputedStyle(bar).transform : null, now: node.getAttribute('aria-valuenow') };
  };
  return {
    skeletons: more.skeletons.map(node => ({ shape: [...node.classList].find(name => name.startsWith('mod-')), hidden: node.getAttribute('aria-hidden'), pulse: getComputedStyle(node).animationName,
      inner: [...node.querySelectorAll('*')].filter(child => getComputedStyle(child).animationName !== 'none').length })),
    pressedAtOnce: more.pressedAtOnce,
    busy: more.busy.map((control, index) => ({ pressed: control.classList.contains('is-pressed'), disabled: control.getAttribute('aria-disabled'), busy: control.getAttribute('aria-busy'), spinners: control.querySelectorAll('.orbit-ui-spinner').length, width: width(control), rest: width(more.rest[index]) })),
    rest: more.rest.map(control => ({ busy: control.getAttribute('aria-busy'), spinners: control.querySelectorAll('.orbit-ui-spinner').length })),
    indeterminate: line(more.indeterminate.el), determinate: line(more.determinate.el),
    status: more.status.map(node => ({ role: node.getAttribute('role'), live: node.getAttribute('aria-live'), tone: node.dataset.tone })),
    marks: { pending: more.pending.classList.contains('is-pending'), failed: more.failed.classList.contains('is-failed'), retry: Boolean(more.failed.querySelector('[data-action="retry"]')), alert: more.failed.querySelector('.orbit-ui-mark-failed')?.getAttribute('role') || null },
  };
}

async function surfaceFacts() {
  const { more } = window.__orbitKit;
  await more.surfacesReady;
  await new Promise(resolve => setTimeout(resolve, 300));
  const of = ({ host, load }) => ({ phase: load.snapshot.phase, rows: host.querySelectorAll('.kg-surface-row').length, skeleton: host.querySelectorAll('.orbit-ui-skeleton').length,
    progress: [...host.querySelectorAll('.orbit-ui-progress-line')].filter(node => !node.hidden).length, errors: host.querySelectorAll('.orbit-ui-load-error').length,
    inline: host.querySelectorAll('.orbit-ui-load-error.mod-inline').length, retry: host.querySelectorAll('[data-action="retry"]').length });
  return Object.fromEntries(Object.entries(more.surfaces).map(([name, surface]) => [name, of(surface)]));
}

function overlayFacts(name) {
  const { more, overlay } = window.__orbitKit, handle = more[name];
  const panel = handle?.el;
  if (!panel?.isConnected) return { open: false, focus: document.activeElement === more.floatAnchor ? 'anchor' : document.activeElement?.tagName?.toLowerCase() || null, expanded: more.floatAnchor.getAttribute('aria-expanded') };
  const anchor = more.floatAnchor.getBoundingClientRect(), box = panel.getBoundingClientRect(), below = box.top >= anchor.bottom - 1;
  return { open: true, kind: panel.dataset.kind, role: panel.getAttribute('role'), side: below ? 'bottom' : 'top', gap: Math.round((below ? box.top - anchor.bottom : anchor.top - box.bottom) * 10) / 10, offset: overlay.OVERLAY_OFFSET_PX, focusInside: panel.contains(document.activeElement),
    expanded: more.floatAnchor.getAttribute('aria-expanded'), menus: document.querySelectorAll('.orbit-ui-overlay.orbit-ui-menu').length };
}

function chipContrast() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const paint = canvas.getContext('2d', { willReadFrequently: true });
  const flatten = (layers, base = 'rgb(255, 255, 255)') => {
    paint.globalCompositeOperation = 'source-over';
    paint.clearRect(0, 0, 1, 1);
    for (const color of [base, ...layers]) { paint.fillStyle = 'rgba(0, 0, 0, 0)'; paint.fillStyle = color; paint.fillRect(0, 0, 1, 1); }
    return [...paint.getImageData(0, 0, 1, 1).data];
  };
  const alphaOf = color => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = 'rgba(0, 0, 0, 0)'; paint.fillStyle = color; paint.fillRect(0, 0, 1, 1); return paint.getImageData(0, 0, 1, 1).data[3]; };
  const backdrop = node => {
    const layers = [];
    for (let at = node; at; at = at.parentElement) {
      const color = getComputedStyle(at).backgroundColor, alpha = alphaOf(color);
      if (alpha > 0) { layers.unshift(color); if (alpha === 255) break; }
    }
    return layers;
  };
  const luminance = rgb => { const channel = value => { const share = value / 255; return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4; }; return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]); };
  const ratio = (one, two) => { const [light, dark] = [luminance(one), luminance(two)].sort((a, b) => b - a); return (light + 0.05) / (dark + 0.05); };
  return [...document.querySelectorAll('.orbit-kit-gallery [data-kg="chips"] .orbit-ui-chip')].map(chip => {
    const layers = backdrop(chip), background = flatten(layers), ink = flatten([...layers, getComputedStyle(chip.querySelector('.orbit-ui-chip-label') || chip).color]);
    return { text: chip.textContent.trim(), tone: chip.dataset.tone, outline: chip.classList.contains('mod-outline'), ratio: Math.round(ratio(ink, background) * 100) / 100 };
  });
}

function resolvedColors() {
  const probe = (parent, value) => { const node = document.createElement('span'); node.style.cssText = `position:absolute;visibility:hidden;color:${value}`; parent.appendChild(node); const color = getComputedStyle(node).color; node.remove(); return color; };
  const dots = [...document.querySelectorAll('.orbit-kit-gallery .orbit-ui-widget .orbit-ui-chart-dot, .orbit-kit-gallery .orbit-ui-widget .orbit-ui-net-dot')].map(dot => {
    const tile = dot.closest('.orbit-ui-widget');
    return { tile: tile?.dataset.widget || tile?.dataset.id || '', stroke: probe(tile, getComputedStyle(dot).stroke), surface: probe(tile, 'var(--orbit-ui-chart-surface)'), page: probe(document.body, 'var(--background-primary)') };
  });
  const popover = document.querySelector('.orbit-ui-popover');
  return { dots, popover: popover ? { background: getComputedStyle(popover).backgroundColor, token: (() => { const node = document.createElement('span'); node.style.cssText = 'position:absolute;visibility:hidden;background-color:var(--orbit-ui-pop-bg)'; document.body.appendChild(node); const color = getComputedStyle(node).backgroundColor; node.remove(); return color; })() } : null };
}

async function tileBusy() {
  const { ids, loading } = window.__orbitKit, tile = ids.wordsTile, wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const count = () => ({ spinners: tile.el.querySelectorAll('.orbit-ui-spinner').length, visible: [...tile.el.querySelectorAll('.orbit-ui-spinner')].filter(node => node.getClientRects().length).length, busy: tile.el.getAttribute('aria-busy') });
  const rest = count();
  tile.setBusy(true);
  const early = count();
  await wait(loading.BUSY_DELAY_MS + 150);
  const busy = count();
  tile.setBusy(false);
  return { rest, early, busy, after: count(), delayMs: loading.BUSY_DELAY_MS };
}

function controlFacts() {
  const { more } = window.__orbitKit;
  const width = node => Math.round((node?.getBoundingClientRect().width || 0) * 10) / 10;
  return {
    kinds: more.kinds.map(node => ({ role: node.getAttribute('role'), label: node.getAttribute('aria-label') })),
    freshness: Object.fromEntries(Object.entries(more.freshness).map(([state, handle]) => [state, { label: width(handle.el.querySelector('.orbit-ui-btn-label')), busy: handle.el.getAttribute('aria-busy'),
      turn: getComputedStyle(handle.el.querySelector('svg') || handle.el).animationName, delay: getComputedStyle(handle.el.querySelector('svg') || handle.el).animationDelay }])),
    bar: Number(getComputedStyle(more.bar).opacity), floatBar: Number(getComputedStyle(more.floatBar).opacity), barRowHovered: more.barRow.matches(':hover'), choice: more.choices.get(),
  };
}

function structureFacts() {
  const { more } = window.__orbitKit;
  const lead = document.querySelector('.orbit-kit-gallery .orbit-ui-timeline .orbit-ui-entry-lead');
  const added = document.querySelector('.orbit-kit-gallery .orbit-ui-diff-line.is-added');
  const head = document.querySelector('.orbit-kit-gallery .orbit-ui-diff-file-head');
  const row = (() => { const node = document.createElement('span'); node.style.cssText = 'position:absolute;visibility:hidden;height:var(--orbit-ui-row)'; document.querySelector('.orbit-kit-gallery').appendChild(node); const value = node.getBoundingClientRect().height; node.remove(); return value; })();
  const editor = more.editor.el.querySelector('.cm-editor, .orbit-live-editor-input');
  return {
    lead: lead ? Math.round(lead.getBoundingClientRect().width) : null,
    injected: window.__orbitKitInjected === true, hostile: [...more.hostile.querySelectorAll('script, img')].length,
    added: added ? getComputedStyle(added).backgroundColor : null,
    head: head ? Math.round(head.getBoundingClientRect().height) : null, row: Math.round(row),
    editor: editor ? { native: more.editor.native, minHeight: getComputedStyle(editor).minHeight, height: Math.round(editor.getBoundingClientRect().height) } : null,
    builds: more.builds, opened: more.opened, moves: more.moves.slice(), dialogs: document.querySelectorAll('.modal-container').length,
  };
}

function openDialogFacts(size) {
  const handle = window.__orbitKit.more.openDialog(size), modal = handle.el;
  const titled = document.getElementById(modal.getAttribute('aria-labelledby') || '');
  return { size, width: Math.round(modal.getBoundingClientRect().width), heading: titled?.tagName?.toLowerCase() || null, title: titled?.textContent || null, primary: handle.primary?.dataset.action || null, cancel: Boolean(modal.querySelector('[data-action="cancel"]')) };
}

function toggleDisclosure() {
  const { more } = window.__orbitKit, root = more.disclosure.el || more.disclosure, summary = root.querySelector('summary');
  const before = more.builds;
  summary.click();
  const opened = { open: root.open, builds: more.builds };
  summary.click();
  summary.click();
  return { before, opened, again: { open: root.open, builds: more.builds } };
}

function clampFacts() {
  const host = window.__orbitKit.more.clampHost, toggle = host.querySelector('.orbit-ui-more, [data-action="more"]'), box = host.querySelector('.orbit-ui-clamp');
  if (!toggle || !box) return { toggle: Boolean(toggle), box: Boolean(box) };
  const before = { height: Math.round(box.getBoundingClientRect().height), expanded: toggle.getAttribute('aria-expanded'), label: toggle.textContent.trim() };
  toggle.click();
  const after = { height: Math.round(box.getBoundingClientRect().height), expanded: toggle.getAttribute('aria-expanded'), label: toggle.textContent.trim() };
  toggle.click();
  const short = [...document.querySelectorAll('.orbit-kit-gallery .orbit-ui-clamped')].filter(node => !host.contains(node)).map(node => Boolean(node.querySelector('.orbit-ui-more:not([hidden])')));
  return { toggle: true, box: true, before, after, short };
}

function diffFacts() {
  const { more } = window.__orbitKit, root = more.diff.el;
  const sections = [...root.querySelectorAll('.orbit-ui-diff-file')];
  const folded = sections.find(section => section.querySelector('.orbit-ui-diff-file-toggle[aria-expanded="false"]') && section.querySelector('.orbit-ui-diff-stat'));
  if (!folded) return { files: sections.length, folded: false, auto: more.auto.mode };
  const before = folded.querySelectorAll('.orbit-ui-diff-line').length;
  folded.querySelector('.orbit-ui-diff-file-toggle').click();
  return { files: sections.length, folded: true, before, sameFrame: Boolean(folded.querySelector('.orbit-ui-diff-body:not([hidden])')), rows: folded.querySelectorAll('.orbit-ui-diff-line').length, expanded: folded.querySelector('.orbit-ui-diff-file-toggle').getAttribute('aria-expanded'), auto: more.auto.mode };
}

function kitSnapshot() {
  const PROPS = ['height', 'min-width', 'padding-top', 'padding-left', 'border-top-width', 'border-top-color', 'border-radius', 'background-color', 'color', 'font-size', 'font-weight', 'line-height', 'box-shadow', 'gap', 'opacity'];
  const SELECTORS = ['.orbit-ui-btn.mod-primary', '.orbit-ui-btn:not(.mod-primary):not(.mod-quiet):not(.mod-link)', '.orbit-ui-btn.mod-quiet', '.orbit-ui-btn.mod-small', '.orbit-ui-icon-btn', '.orbit-ui-segmented', '.orbit-ui-switch', '.orbit-ui-filter-chip',
    '.orbit-ui-chip', '.orbit-ui-count', '.orbit-ui-kbd', '.orbit-ui-toolbar', '.orbit-ui-row', '.orbit-ui-group-header', '.orbit-ui-search', '.orbit-ui-empty', '.orbit-ui-widget', '.orbit-ui-kind', '.orbit-ui-banner', '.orbit-ui-menu-button',
    '.orbit-ui-new-items', '.orbit-ui-choice', '.orbit-ui-card', '.orbit-ui-section', '.orbit-ui-props', '.orbit-ui-field', '.orbit-ui-list', '.orbit-ui-pane', '.orbit-ui-entry', '.orbit-ui-composer', '.orbit-ui-diff-file-head', '.orbit-ui-status-line',
    '.orbit-ui-skeleton', '.orbit-ui-progress-line'];
  const out = {};
  for (const selector of SELECTORS) {
    const node = [...document.querySelectorAll(`.orbit-kit-gallery ${selector}`)].find(item => item.getClientRects().length);
    if (!node) { out[selector] = null; continue; }
    const style = getComputedStyle(node);
    const animated = style.animationName !== 'none';
    out[selector] = Object.fromEntries(PROPS.map(name => [name, animated && name === 'opacity' ? 'animated' : style.getPropertyValue(name)]));
  }
  return out;
}

const center = (host, ref, block = 'nearest') => host.eval((ref, block) => {
  const ids = window.__orbitKit.ids, node = ref.startsWith('#') ? ids[ref.slice(1)]?.el || ids[ref.slice(1)] : document.querySelector(ref);
  if (!node) return null;
  node.scrollIntoView({ block });
  const box = node.getBoundingClientRect();
  return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
}, ref, block);
export const HOVER_SETTLE_FRAMES = 60;
const hoverPoint = (host, ref) => host.eval(async (ref, tries) => {
  const ids = window.__orbitKit.ids, node = ref.startsWith('#') ? ids[ref.slice(1)]?.el || ids[ref.slice(1)] : document.querySelector(ref);
  if (!node) return null;
  node.scrollIntoView({ block: 'center' });
  const name = item => item ? `${item.tagName.toLowerCase()}.${String(item.className?.baseVal ?? item.className ?? '').trim().split(/\s+/)[0]}` : null;
  const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
  let last = null;
  for (let attempt = 0; attempt < tries; attempt++) {
    await frame();
    const box = node.getBoundingClientRect(), point = { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }, hit = document.elementFromPoint(point.x, point.y);
    const now = { ...point, hit: node.contains(hit) ? 'target' : name(hit) };
    if (last && now.x === last.x && now.y === last.y && now.hit === 'target') return now;
    last = now;
  }
  return last;
}, ref, HOVER_SETTLE_FRAMES);
const mouse = (host, type, { x, y }) => host.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
export const DRAG_STEPS = 6;
export const DRAG_STEP_MS = 30;
export const GRIP_SETTLE_FRAMES = 60;
async function drag(host, from, to, during = null) {
  const press = (type, point, buttons) => host.cdp.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
  await mouse(host, 'mouseMoved', from);
  await press('mousePressed', from, 1);
  for (let step = 1; step <= DRAG_STEPS; step++) {
    await press('mouseMoved', { x: Math.round(from.x + (to.x - from.x) * step / DRAG_STEPS), y: Math.round(from.y + (to.y - from.y) * step / DRAG_STEPS) }, 1);
    await sleep(DRAG_STEP_MS);
  }
  const seen = during ? await during() : null;
  await press('mouseReleased', to, 0);
  return seen;
}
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
const overlays = host => host.eval(() => ({ modals: document.querySelectorAll('.modal-container').length, menus: document.querySelectorAll('.menu').length, popovers: document.querySelectorAll('.orbit-ui-popover, .popover').length,
  suggestions: document.querySelectorAll('.suggestion-container').length, active: document.activeElement ? `${document.activeElement.tagName.toLowerCase()}.${String(document.activeElement.className || '').trim().split(/\s+/).slice(0, 2).join('.')}` : null }));
async function listeners(host) {
  const count = async (expression, types) => {
    const { result } = await host.cdp.send('Runtime.evaluate', { expression, objectGroup: 'kit-listeners' });
    const { listeners: found } = await host.cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
    return found.filter(item => types.includes(item.type)).length;
  };
  try { return { document: await count('document', ['pointerdown', 'keydown', 'scroll']), window: await count('window', ['resize']) }; }
  finally { await host.cdp.send('Runtime.releaseObjectGroup', { objectGroup: 'kit-listeners' }).catch(() => {}); }
}
const park = async host => mouse(host, 'mouseMoved', await host.eval(() => ({ x: window.innerWidth - 24, y: window.innerHeight - 12 })));
const theme = (host, dark) => host.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, dark);
async function size(host, width, height = 900) {
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: width + 100, height, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  const extra = await host.eval(() => window.innerWidth - window.__orbitKit.view.contentEl.clientWidth);
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: width + extra, height, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  return host.eval(() => window.__orbitKit.view.contentEl.clientWidth);
}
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
async function zoom(ctx, host, name, selector) {
  const box = await host.eval(selector => { const node = document.querySelector(selector); if (!node) return null; node.scrollIntoView({ block: 'nearest' }); const r = node.getBoundingClientRect(); return { x: Math.max(0, r.left - 8), y: Math.max(0, r.top - 8), width: Math.min(r.width + 16, window.innerWidth), height: r.height + 16 }; }, selector);
  if (!box) return null;
  const { data } = await host.cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 2 } });
  const dir = path.join(ctx.results, 'shots'), file = path.join(dir, `kit-${host.name}-${name}.png`);
  await mkdir(dir, { recursive: true }); await writeFile(file, Buffer.from(data, 'base64'));
  return file;
}

function removeGallery() {
  document.querySelector('.orbit-ui-popover')?.remove();
  const state = window.__orbitKit;
  if (state) {
    for (const release of state.release.splice(0)) release();
    for (const handle of Object.values(state.more?.freshness || {})) handle.destroy?.();
    state.more?.live?.stop?.();
    state.more?.dialog?.close?.();
    state.overlay?.closeOverlays?.(state);
    for (const node of document.querySelectorAll('.orbit-ui-overlay, .orbit-ui-toasts')) node.remove();
    document.body.classList.toggle('theme-dark', state.theme === 'dark'); document.body.classList.toggle('theme-light', state.theme !== 'dark');
    state.leaf?.detach();
    state.styles?.releaseKitStyles?.();
  }
  document.getElementById('orbit-kit-gallery-style')?.remove();
  document.getElementById('orbit-kit-gallery-more-style')?.remove();
  delete window.__orbitKit;
  delete window.__orbitKitInjected;
  return true;
}

export default {
  name: 'kit', title: 'UI kit: gallery of every helper (widgets, charts, loading, overlays, controls, structures, timeline, composer, diff) in light and dark at 1,000 and 600 px, with interaction, computed-style and contrast checks', devices: ['maint'], fixture: 'teamhub', timeout: 600000,
  async run(ctx) {
    const host = ctx.hosts.maint;
    await waitSynced(host);
    const installed = await host.eval(install, await bundle());
    ctx.defer(() => host.eval(removeGallery));
    ctx.require(installed?.ok, `the kit could not be loaded in the page: ${installed?.reason}`);
    ctx.check('the kit loads with Obsidian\'s setIcon and Scope', installed.icon && installed.scope && installed.helpers >= 21 && installed.widgets >= 14 && installed.charts >= 7, installed);
    ctx.check('every kit module of the gallery loads with its style layers as text and Obsidian\'s own Component and Modal', Object.values(installed.exports).every(count => count > 0) && installed.host.Component && installed.host.Modal,
      { exports: installed.exports, host: installed.host });
    ctx.check('the gallery builds', (await host.eval(gallery)).sections >= 8);
    const extended = await host.eval(extendGallery);
    ctx.check('the gallery adds a section for loading, overlays, controls, structures, the timeline, the composer and the diff view', extended.sections >= 24, extended);
    await size(host, 1000);
    await park(host);
    await settle(host);

    await sleep(300);
    const tiles = await host.eval(() => {
      const grid = window.__orbitKit.ids.widgetGrid?.el;
      if (!grid) return null;
      const charts = [...grid.querySelectorAll('.orbit-ui-chart')];
      return { columns: Number(grid.style.getPropertyValue('--orbit-ui-widget-cols')), tiles: grid.querySelectorAll(':scope > .orbit-ui-widget').length, charts: charts.length,
        drawn: charts.filter(chart => chart.querySelector('svg, .orbit-ui-cloud-word')).length, editing: window.__orbitKit.ids.editGrid?.el.classList.contains('is-editing') };
    });
    ctx.check('the widget grid packs its tiles in columns and every chart draws', tiles && tiles.columns >= 2 && (tiles.columns <= 4 || tiles.columns % 2 === 0) && tiles.charts >= 7 && tiles.drawn === tiles.charts && tiles.editing, tiles);
    const meter = await host.eval(() => {
      const root = document.querySelector('.orbit-kit-gallery .orbit-ui-meter'), fill = root?.querySelector('.orbit-ui-meter-fill');
      if (!fill) return null;
      const style = getComputedStyle(fill), matrix = new DOMMatrixReadOnly(style.transform === 'none' ? undefined : style.transform);
      return { ratio: Number(fill.style.getPropertyValue('--orbit-ui-meter-ratio')), width: Math.round(fill.getBoundingClientRect().width), track: Math.round(root.clientWidth), shift: Math.round(matrix.m41),
        transition: style.transitionProperty };
    });
    ctx.check('a meter fills by moving its full-width fill with transform, never by animating its width', meter && Math.abs(meter.width - meter.track) <= 1 && Math.abs(meter.shift - Math.round((meter.ratio - 1) * meter.track)) <= 1
      && meter.transition.split(',').map(name => name.trim()).every(name => name !== 'width' && name !== 'all'), meter);

    const sizes = await host.eval(() => {
      const { ids } = window.__orbitKit, height = node => Math.round(node.getBoundingClientRect().height * 10) / 10;
      return { buttons: ids.sizes.map(height), icon: height(document.querySelector('.orbit-kit-gallery .orbit-ui-icon-btn:not(.mod-small)')), small: height(document.querySelector('.orbit-kit-gallery .orbit-ui-icon-btn.mod-small')),
        segmented: height(ids.layout.el), toolbar: height(ids.bar.el) };
    });
    ctx.check('buttons are 24, 28 and 32 px; icon buttons 28 and 24 px; a segmented control 28 px; a toolbar 36 px',
      sizes.buttons.join() === '24,28,32' && sizes.icon === 28 && sizes.small === 24 && sizes.segmented === 28 && sizes.toolbar === 36, sizes);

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

    const thumb = () => host.eval(() => { const seg = window.__orbitKit.ids.layout.el; return { has: seg.classList.contains('has-thumb'), x: seg.style.getPropertyValue('--orbit-ui-thumb-x'), w: seg.style.getPropertyValue('--orbit-ui-thumb-w'), transform: getComputedStyle(seg, '::before').transform }; });
    const before = await thumb();
    await click(host, '.orbit-kit-gallery .orbit-ui-segmented [data-id="board"]');
    await sleep(400);
    const after = await thumb();
    const target = await host.eval(() => window.__orbitKit.ids.layout.el.querySelector('[data-id="board"]').offsetLeft);
    ctx.check('the segmented thumb moves to the chosen option', before.has && after.has && before.x !== after.x && after.x === `${target}px` && after.transform.includes(`${target}`), { before, after, target });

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
    const popoverLight = await host.eval(resolvedColors);
    await theme(host, true); await sleep(400);
    await ctx.shot(host, 'popover-dark');
    const popoverDark = await host.eval(resolvedColors);
    await theme(host, false);
    ctx.check('in both themes a popover\'s background is the body\'s --orbit-ui-pop-bg', [popoverLight.popover, popoverDark.popover].every(item => item && item.background === item.token) && popoverLight.popover.background !== popoverDark.popover.background,
      { light: popoverLight.popover, dark: popoverDark.popover });
    await host.key('Escape', 'Escape', 27);
    await sleep(200);
    const closed = await host.eval(() => ({ gone: !document.querySelector('.orbit-ui-popover'), focusBack: document.activeElement === window.__orbitKit.ids.display, expanded: window.__orbitKit.ids.display.getAttribute('aria-expanded') }));
    const after2 = await listeners(host);
    ctx.check('Escape closes the popover and returns focus to its anchor', closed.gone && closed.focusBack && closed.expanded === 'false', closed);
    ctx.check('an open popover adds its listeners and a closed one leaves none behind', busy.document > idle.document && busy.window > idle.window && after2.document === idle.document && after2.window === idle.window, { idle, open: busy, closed: after2 });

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

    const strip = () => host.eval(() => {
      const control = window.__orbitKit.ids.strip.el, box = control.getBoundingClientRect();
      const tabs = [...control.querySelectorAll(':scope > button')].map(tab => { const rect = tab.getBoundingClientRect();
        return { id: tab.dataset.id, inView: rect.left >= box.left - 1 && rect.right <= box.right + 1, checked: tab.getAttribute('aria-checked') === 'true', count: tab.querySelector('.orbit-ui-count')?.textContent || '' }; });
      return { overflowing: control.classList.contains('is-overflowing'), start: control.classList.contains('can-scroll-start'), end: control.classList.contains('can-scroll-end'), scroll: Math.round(control.scrollLeft), width: Math.round(box.width), tabs };
    });
    await host.eval(() => window.__orbitKit.ids.strip.el.scrollIntoView({ block: 'center' }));
    await sleep(300);
    const stripStart = await strip();
    ctx.check('six tabs in a 240 px toolbar scroll instead of being cut off: the strip overflows, shows its end step, keeps the chosen tab in view and every count',
      stripStart.overflowing && stripStart.end && !stripStart.start && stripStart.tabs.length === 6 && stripStart.tabs.find(tab => tab.checked)?.inView && stripStart.tabs.filter(tab => tab.count).length === 4, stripStart);
    await zoom(ctx, host, 'tab-strip-start-2x', '.kg-strip');
    const stepClick = await click(host, '.kg-strip .orbit-ui-segmented-step.mod-end');
    await sleep(500);
    const stripScrolled = await strip();
    ctx.check('its end step scrolls the strip by pointer and shows tabs that were hidden', stripScrolled.scroll > stripStart.scroll && stripScrolled.start
      && stripScrolled.tabs.some(tab => tab.inView && !stripStart.tabs.find(old => old.id === tab.id)?.inView), { stripScrolled, click: stepClick });
    await host.eval(() => window.__orbitKit.ids.strip.el.querySelector('button[aria-checked="true"]').focus());
    const walked = [];
    for (let index = 0; index < 6; index++) {
      await sleep(200);
      const now = await strip(), chosen = now.tabs.find(tab => tab.checked);
      walked.push({ id: chosen?.id, inView: Boolean(chosen?.inView) });
      if (index < 5) await host.key('ArrowRight', 'ArrowRight', 39);
    }
    ctx.check('by keyboard every tab is reached, and each chosen tab scrolls into view', new Set(walked.map(step => step.id)).size === 6 && walked.every(step => step.inView), walked);
    await zoom(ctx, host, 'tab-strip-end-2x', '.kg-strip');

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
    if (dialog.ok) await ctx.shot(host, 'dialog');
    await host.key('Escape', 'Escape', 27);
    await sleep(300);
    const inDialog = await host.eval(() => ({ popover: Boolean(document.querySelector('.orbit-ui-popover')), modal: Boolean(document.querySelector('.modal.orbit-member-picker')), focus: Boolean(window.__orbitKitAnchor) && document.activeElement === window.__orbitKitAnchor }));
    await host.key('Escape', 'Escape', 27);
    await sleep(300);
    const afterDialog = await host.eval(() => { delete window.__orbitKitAnchor; return { modal: Boolean(document.querySelector('.modal.orbit-member-picker')) }; });
    ctx.check('in a real dialog, Escape closes only the popover and gives focus back to its anchor; the next Escape closes the dialog',
      dialog.ok && dialog.popover && !inDialog.popover && inDialog.modal && inDialog.focus && !afterDialog.modal, { dialog, inDialog, afterDialog });

    const busyDelayMs = await host.eval(() => window.__orbitKit.loading.BUSY_DELAY_MS);
    await host.eval(() => { const { ids, more } = window.__orbitKit; ids.menuTrigger = more.menu.el; ids.card = more.card; ids.barRow = more.barRow; return true; });
    await sleep(busyDelayMs + BUSY_WAIT_MARGIN_MS);
    const facts = await host.eval(loadingFacts);
    ctx.check('every skeleton shape draws one opacity pulse and is hidden from screen readers',
      facts.skeletons.length === 5 && facts.skeletons.every(item => item.hidden === 'true' && item.pulse.includes('orbit-ui-pulse') && item.inner === 0), facts.skeletons);
    ctx.check('runBusy presses a control at once, shows its spinner and aria-busy after the busy delay, and keeps its width',
      facts.pressedAtOnce.length === 4 && facts.pressedAtOnce.every(Boolean) && facts.busy.every(item => item.pressed && item.disabled === 'true' && item.busy === 'true' && item.spinners === 1 && Math.abs(item.width - item.rest) <= 0.5)
        && facts.rest.every(item => item.busy === null && item.spinners === 0), { pressedAtOnce: facts.pressedAtOnce, busy: facts.busy });
    ctx.check('a progress line is 2 px high once its delay passed, and a determinate one is scaled to its share',
      !facts.indeterminate.hidden && facts.indeterminate.height === 2 && facts.indeterminate.indeterminate && !facts.determinate.hidden && !facts.determinate.indeterminate && facts.determinate.now === '40'
        && /^matrix\(0\.4, 0, 0, 1,/.test(facts.determinate.transform || ''), { indeterminate: facts.indeterminate, determinate: facts.determinate });
    ctx.check('status lines speak politely in four tones; a pending item is marked and a failed one alerts with Retry',
      facts.status.length === 4 && facts.status.every(item => item.role === 'status' && item.live === 'polite') && new Set(facts.status.map(item => item.tone)).size === 4
        && facts.marks.pending && facts.marks.failed && facts.marks.retry && facts.marks.alert === 'alert', { status: facts.status, marks: facts.marks });
    const surfaces = await host.eval(surfaceFacts);
    ctx.check('a load surface keeps its rows under one progress line while it refreshes, keeps them beside an error with Retry, and shows an error state with Retry instead of a skeleton',
      surfaces.refresh.phase === 'refreshing' && surfaces.refresh.rows === 3 && surfaces.refresh.progress === 1 && surfaces.refresh.skeleton === 0
        && surfaces.inline.phase === 'error' && surfaces.inline.rows === 3 && surfaces.inline.inline === 1 && surfaces.inline.retry === 1
        && surfaces.failed.phase === 'error' && surfaces.failed.rows === 0 && surfaces.failed.skeleton === 0 && surfaces.failed.errors === 1 && surfaces.failed.inline === 0 && surfaces.failed.retry === 1, surfaces);
    ctx.note(`a streamed first load shows ${surfaces.stream.rows} partial row(s), ${surfaces.stream.skeleton} skeleton(s) and ${surfaces.stream.progress} progress line(s) (phase ${surfaces.stream.phase})`);
    const census = await host.eval(spinnerCensus, '.orbit-kit-gallery');
    ctx.check('no spinner shows in the gallery outside a control or tile that is busy (aria-busy)', census && census.stray.length === 0 && census.owned >= 7, census);
    const tile = await host.eval(tileBusy);
    ctx.check('a tile holds no spinner until setBusy(true), shows one with aria-busy after the busy delay, and setBusy(false) removes it',
      tile.rest.spinners === 0 && tile.early.spinners === 0 && tile.busy.visible === 1 && tile.busy.busy === 'true' && tile.after.spinners === 0 && tile.after.busy === null, tile);
    const colors = await host.eval(resolvedColors);
    const toned = colors.dots.filter(dot => dot.surface !== dot.page);
    ctx.check('every chart dot and network node wears a ring of its tile\'s own surface, not of the page', colors.dots.length > 0 && toned.length > 0 && colors.dots.every(dot => dot.stroke === dot.surface), colors.dots.slice(0, 6));

    const quiet = await listeners(host);
    await click(host, '#floatAnchor', 'center');
    await sleep(SETTLE_MS);
    const floated = await host.eval(overlayFacts, 'floating');
    await click(host, '.orbit-ui-overlay[data-kind="dialog"] .orbit-ui-menu-button');
    await sleep(SETTLE_MS);
    const nested = await host.eval(overlayFacts, 'floating');
    await host.key('Escape', 'Escape', 27);
    await sleep(SETTLE_MS);
    const innerClosed = await host.eval(overlayFacts, 'floating');
    await host.key('Escape', 'Escape', 27);
    await sleep(SETTLE_MS);
    const outerClosed = await host.eval(overlayFacts, 'floating');
    const settled = await listeners(host);
    ctx.check('a floating panel opens 8 px from its anchor with focus inside, and a menu button inside it opens without closing it',
      floated.open && Math.abs(floated.gap - floated.offset) <= 1 && floated.focusInside && floated.expanded === 'true' && nested.open && nested.menus === 1, { floated, nested });
    ctx.check('Escape closes the inner menu first, then the panel, which gives focus back to its anchor and leaves no listener behind',
      innerClosed.open && innerClosed.menus === 0 && !outerClosed.open && outerClosed.focus === 'anchor' && settled.document === quiet.document && settled.window === quiet.window, { innerClosed, outerClosed, quiet, settled });
    await click(host, '#confirmAnchor', 'center');
    await sleep(SETTLE_MS);
    const asked = await host.eval(() => { const panel = document.querySelector('.orbit-ui-overlay.orbit-ui-confirm'); return panel ? { role: panel.getAttribute('role'), named: Boolean(document.getElementById(panel.getAttribute('aria-labelledby') || '')), actions: [...panel.querySelectorAll('button[data-action]')].map(node => node.dataset.action) } : null; });
    await click(host, '.orbit-ui-overlay.orbit-ui-confirm button[data-action="confirm"]');
    await sleep(SETTLE_MS);
    const answered = await host.eval(() => ({ confirmed: window.__orbitKit.more.confirmed, open: Boolean(document.querySelector('.orbit-ui-overlay.orbit-ui-confirm')) }));
    ctx.check('confirm asks in an alert dialog beside its anchor and answers true when its action is pressed', asked?.role === 'alertdialog' && asked.named && asked.actions.join() === 'cancel,confirm' && answered.confirmed === true && !answered.open, { asked, answered });
    await click(host, '#toastAnchor', 'center');
    await sleep(SETTLE_MS);
    const toasted = await host.eval(() => { const region = document.querySelector('.orbit-ui-toasts'), toast = region?.querySelector('.orbit-ui-toast'); return toast ? { live: region.getAttribute('aria-live'), text: toast.textContent.trim().slice(0, 40), action: Boolean(toast.querySelector('[data-action="toast-action"]')) } : null; });
    await click(host, '.orbit-ui-toast [data-action="toast-action"]');
    await sleep(SETTLE_MS);
    const undone = await host.eval(() => ({ undone: window.__orbitKit.more.undone, left: document.querySelectorAll('.orbit-ui-toast').length }));
    ctx.check('a toast speaks politely, carries its Undo, and its action runs and closes it', toasted?.live === 'polite' && toasted.action && undone.undone === true && undone.left === 0, { toasted, undone });

    await click(host, '#menuTrigger', 'center');
    await sleep(SETTLE_MS);
    const menuOpen = await host.eval(() => { const trigger = window.__orbitKit.ids.menuTrigger, menu = document.querySelector('.orbit-ui-overlay.orbit-ui-menu'); if (!menu) return null;
      const a = trigger.getBoundingClientRect(), m = menu.getBoundingClientRect(), active = document.activeElement, below = m.top >= a.bottom - 1;
      return { side: below ? 'bottom' : 'top', gap: Math.round((below ? m.top - a.bottom : a.top - m.bottom) * 10) / 10, offset: window.__orbitKit.overlay.OVERLAY_OFFSET_PX, expanded: trigger.getAttribute('aria-expanded'), focus: active?.textContent?.trim() || null, selected: active?.getAttribute('aria-selected') || null }; });
    await host.key('Escape', 'Escape', 27);
    await sleep(SETTLE_MS);
    const menuClosed = await host.eval(() => ({ open: Boolean(document.querySelector('.orbit-ui-overlay.orbit-ui-menu')), focusBack: document.activeElement === window.__orbitKit.ids.menuTrigger, expanded: window.__orbitKit.ids.menuTrigger.getAttribute('aria-expanded') }));
    ctx.check('a menu button opens 8 px from its trigger with focus on the chosen option, and Escape gives focus back', menuOpen && Math.abs(menuOpen.gap - menuOpen.offset) <= 1 && menuOpen.expanded === 'true' && menuOpen.focus === '最近更新' && menuOpen.selected === 'true' && !menuClosed.open && menuClosed.focusBack && menuClosed.expanded === 'false', { menuOpen, menuClosed });

    await park(host);
    await sleep(SETTLE_MS);
    const atRest = await host.eval(controlFacts);
    const barPoint = await hoverPoint(host, '#barRow');
    await mouse(host, 'mouseMoved', barPoint);
    await sleep(SETTLE_MS);
    const hovered = await host.eval(controlFacts);
    await park(host);
    ctx.check('kind marks are images with a name', atRest.kinds.length === 5 && atRest.kinds.every(item => item.role === 'img' && item.label), atRest.kinds);
    const fresh = atRest.freshness;
    ctx.check('freshness shows no label while fresh or stale, names offline, limited and error, and marks loading busy',
      fresh.fresh.label === 0 && fresh.stale.label === 0 && fresh.offline.label > 0 && fresh.limited.label > 0 && fresh.error.label > 0 && fresh.loading.busy === 'true', fresh);
    ctx.check('an action bar is invisible at rest and shows while its row is hovered', atRest.bar === 0 && hovered.bar === 1,
      { rest: atRest.bar, hovered: hovered.bar, float: [atRest.floatBar, hovered.floatBar], point: barPoint, rowHovered: [atRest.barRowHovered, hovered.barRowHovered] });
    await host.eval(() => { window.__orbitKit.more.choices.el.querySelector('[aria-checked="true"], [aria-pressed="true"], button')?.focus(); return true; });
    await host.key('ArrowDown', 'ArrowDown', 40);
    await sleep(SETTLE_MS);
    const chosen = await host.eval(() => window.__orbitKit.more.choices.get());
    ctx.check('the arrow keys move through choice cards and choose', chosen === 'participants', chosen);

    const dialogs = [];
    for (const size of ['narrow', 'default', 'wide']) {
      dialogs.push(await host.eval(openDialogFacts, size));
      await sleep(SETTLE_MS);
      await ctx.shot(host, `dialog-${size}`);
      await host.key('Escape', 'Escape', 27);
      await sleep(SETTLE_MS);
    }
    const leftOpen = await host.eval(() => document.querySelectorAll('.modal-container').length);
    ctx.check('dialogs are 520, 760 and 920 px wide, named by their h2, with Cancel and a primary action, and Escape closes them',
      dialogs.map(item => item.width).join() === '520,760,920' && dialogs.every(item => item.heading === 'h2' && item.title && item.cancel && item.primary === 'primary') && leftOpen === 0, { dialogs, leftOpen });

    await host.eval(() => { window.__orbitKit.more.card.focus(); return true; });
    await host.key('Enter', 'Enter', 13);
    await click(host, '.orbit-kit-gallery .orbit-ui-card [data-action="edit"]');
    await sleep(SETTLE_MS);
    const folding = await host.eval(toggleDisclosure);
    const clamped = await host.eval(clampFacts);
    const shape = await host.eval(structureFacts);
    ctx.check('a card opens on Enter but not from its own actions', shape.opened === 1, shape.opened);
    ctx.check('a disclosure builds its body on the first open only', folding.before === 0 && folding.opened.open && folding.opened.builds === 1 && folding.again.open && folding.again.builds === 1, folding);
    ctx.check('Markdown clamped to four lines offers More, which unfolds it and says so in aria-expanded; a short text has no More',
      clamped.toggle && clamped.after.height > clamped.before.height && clamped.before.expanded === 'false' && clamped.after.expanded === 'true' && clamped.short.every(shown => !shown), clamped);
    ctx.check('a timeline entry keeps a 24 px lead column and draws outside text only as text', shape.lead === 24 && !shape.injected && shape.hostile === 0, { lead: shape.lead, injected: shape.injected, elements: shape.hostile });
    ctx.check('a live editor follows its minimum height option', shape.editor?.minHeight === '120px' && shape.editor.height >= 120, shape.editor);

    const grip = await host.eval(async (tries) => {
      const grips = () => [...document.querySelectorAll('.orbit-kit-gallery .orbit-ui-list .orbit-ui-list-grip:not(.is-placeholder)')];
      grips()[0]?.scrollIntoView({ block: 'center' });
      const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
      const box = index => { const rect = grips()[index]?.getBoundingClientRect(); return rect ? { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) } : null; };
      let last = null;
      for (let attempt = 0; attempt < tries; attempt++) {
        await frame();
        const now = { from: box(0), to: box(2) };
        if (last && now.from && JSON.stringify(now) === JSON.stringify(last) && document.elementFromPoint(now.from.x, now.from.y)?.closest?.('.orbit-ui-list-grip') === grips()[0]) return now;
        last = now;
      }
      return last ?? { from: null, to: null };
    }, GRIP_SETTLE_FRAMES);
    let dropLines = null;
    if (grip.from) await host.eval(point => {
      const name = node => (node?.closest?.('.orbit-ui-list-grip') ? 'grip' : `${node?.tagName?.toLowerCase() ?? '?'}.${String(node?.className?.baseVal ?? node?.className ?? '').trim().split(/\s+/)[0]}`);
      const seen = [`hit ${name(document.elementFromPoint(point.x, point.y))}`], stops = [];
      for (const type of ['pointerdown', 'gotpointercapture', 'pointercancel', 'lostpointercapture', 'pointerup', 'dragstart']) {
        const listener = event => seen.push(`${type} ${name(event.target)}`);
        document.addEventListener(type, listener, true);
        stops.push(() => document.removeEventListener(type, listener, true));
      }
      window.__kitDragTrace = { seen, stop: () => { for (const stop of stops) stop(); return seen; } };
      return true;
    }, grip.from);
    if (grip.from && grip.to) dropLines = await drag(host, grip.from, { x: grip.from.x, y: grip.to.y + 12 }, () => host.eval(() => [...document.querySelectorAll('.orbit-ui-drop-line')].filter(node => node.getClientRects().length).length));
    const events = await host.eval(() => { const trace = window.__kitDragTrace; delete window.__kitDragTrace; return trace ? trace.stop() : []; });
    await sleep(SETTLE_MS);
    const moved = await host.eval(() => window.__orbitKit.more.moves.slice());
    ctx.check('dragging a list row by its grip shows one drop line and moves the row below the third', dropLines === 1 && moved.length >= 1 && JSON.stringify(moved.at(-1)) === JSON.stringify(['b', 'c', 'a', 'd']), { grip, dropLines, moved, events });

    const diffed = await host.eval(diffFacts);
    ctx.check('a folded diff file draws nothing until it opens, and opens with its first rows in the same frame as the click', diffed.folded && diffed.before === 0 && diffed.sameFrame && diffed.rows > 0 && diffed.expanded === 'true', diffed);
    ctx.check('a diff file header is one kit row high and an added line has its green tint',
      shape.head === shape.row && /rgba?\(|color\(/.test(shape.added || '') && !/rgba\(0, 0, 0, 0\)/.test(shape.added || ''), { head: shape.head, row: shape.row, added: shape.added });

    const composerHost = await host.eval(() => { const { more } = window.__orbitKit; const input = more.composer.editor?.input || more.composer.el.querySelector('textarea, .cm-content');
      input.scrollIntoView({ block: 'center' }); input.focus();
      return { cancelHidden: more.composer.el.querySelector('button[data-action="cancel"]')?.hidden ?? null, native: Boolean(more.composer.editor?.native) }; });
    await host.type('看起来不错，可以合并。');
    await sleep(SETTLE_MS);
    for (const type of ['keyDown', 'keyUp']) await host.cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 6 });
    const posting = await host.eval(() => { const { more } = window.__orbitKit; const entries = [...more.composerThread.el.querySelectorAll('.orbit-ui-entry')];
      return { entries: entries.length, pending: entries.filter(node => node.classList.contains('is-pending') || node.dataset.state === 'pending').length, cleared: !(more.composer.editor?.getValue?.() || ''), submitted: more.submitted.slice() }; });
    await sleep(COMPOSER_WRITE_MS + SETTLE_MS);
    const posted = await host.eval(() => { const entries = [...window.__orbitKit.more.composerThread.el.querySelectorAll('.orbit-ui-entry')];
      return { entries: entries.length, keys: entries.map(node => node.dataset.key || null), pending: entries.filter(node => node.classList.contains('is-pending') || node.dataset.state === 'pending').length }; });
    ctx.check('the composer hides Cancel while empty, shows a pending entry and clears itself at once on ⌘↵, and the entry takes its key when the write lands',
      composerHost.cancelHidden === true && posting.submitted.join() === 'comment' && posting.entries === 1 && posting.pending === 1 && posting.cleared && posted.entries === 1 && posted.pending === 0 && posted.keys[0] === 'posted-1',
      { composer: composerHost, posting, posted });

    const loadingDialog = await host.eval(async () => {
      const opened = window.__orbitKit.more.loadDialog();
      if (!opened.supported) { opened.handle.close(); return { supported: false }; }
      const modal = opened.handle.el, rows = () => modal.querySelectorAll('.kg-surface-row').length, skeletons = () => [...modal.querySelectorAll('.orbit-ui-skeleton')].filter(node => node.getClientRects().length).length;
      const first = { skeletons: skeletons(), rows: rows() };
      await new Promise(resolve => setTimeout(resolve, 900));
      const later = { skeletons: skeletons(), rows: rows() };
      opened.handle.close();
      return { supported: true, first, later };
    });
    if (loadingDialog.supported) ctx.check('a dialog that loads shows its skeleton from the first frame and its rows when they come', loadingDialog.first.skeletons >= 1 && loadingDialog.first.rows === 0 && loadingDialog.later.skeletons === 0 && loadingDialog.later.rows === 3, loadingDialog);
    else ctx.note('this kit has no dialog().load yet');
    const kept = await host.eval(() => window.__orbitKit.more.keepFocus());
    if (kept.supported) ctx.check('keepFocus redraws a container and puts the focus back on the control with the same data-action', kept.action === 'item-b' && kept.redrawn, kept);
    else ctx.note('this kit has no keepFocus yet');
    const collapse = await host.eval(() => { const control = window.__orbitKit.more.collapse.el; return { collapse: control.classList.contains('mod-collapse'), width: Math.round(control.getBoundingClientRect().width), bar: Math.round(control.closest('.orbit-ui-toolbar').getBoundingClientRect().height) }; });
    if (collapse.collapse) ctx.check('a collapsing segmented control stays on one 36 px toolbar row in a 360 px pane', collapse.bar === 36, collapse);
    else ctx.note(`this kit ignores segmented({ collapse }) (${JSON.stringify(collapse)})`);
    const handle = await host.eval(() => { const divider = document.querySelector('.orbit-kit-gallery .kg-panes [data-action="divider"]'); if (!divider) return null; divider.scrollIntoView({ block: 'center' }); const box = divider.getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }; });
    if (handle) await drag(host, handle, { x: handle.x, y: handle.y - 300 });
    await sleep(SETTLE_MS);
    const panes = await host.eval(() => [...document.querySelectorAll('.orbit-kit-gallery .kg-panes .orbit-ui-pane')].map(node => ({ id: node.dataset.pane, height: Math.round(node.getBoundingClientRect().height), open: node.querySelector('[data-action="pane"]')?.getAttribute('aria-expanded') })));
    const minPane = await host.eval(() => window.__orbitKit.structures.PANE_MIN_HEIGHT_PX);
    ctx.check('a pane divider dragged far up stops at the minimum pane height, and a folded pane says so', handle && panes.length === 3 && panes.filter(item => item.open !== 'false').every(item => item.height >= minPane) && panes.some(item => item.open === 'false'), { panes, minPane });

    const metaRuns = [], contrast = {}, snapshots = {}, splits = [];
    for (const dark of [false, true]) {
      await theme(host, dark);
      for (const width of [1000, 600]) {
        const got = await size(host, width);
        metaRuns.push({ theme: dark ? 'dark' : 'light', width, ...await host.eval(metaLines) });
        splits.push({ theme: dark ? 'dark' : 'light', width, split: await host.eval(() => window.__orbitKit.more.split.mode), diff: await host.eval(() => window.__orbitKit.more.auto.mode) });
        if (width === 1000) {
          contrast[dark ? 'dark' : 'light'] = await host.eval(chipContrast);
          snapshots[dark ? 'dark' : 'light'] = await host.eval(kitSnapshot);
        }
        await host.eval(() => { window.__orbitKit.ids.focus.focus({ preventScroll: true, focusVisible: true }); return true; });
        await park(host);
        let page = 0, at = { top: 0, height: 1, view: 1 };
        do {
          at = await scrollGallery(host, page * 860);
          await settle(host);
          await ctx.shot(host, `${dark ? 'dark' : 'light'}-${width}-${page + 1}`);
          page++;
        } while (at.top + at.view < at.height && page < 16);
        ctx.note(`${dark ? 'dark' : 'light'} ${width}: tab ${got} px, ${page} shots`);
        if (width === 600) {
          const rows = await host.eval(() => window.__orbitKit.ids.bar.el.getBoundingClientRect().height);
          ctx.check(`${dark ? 'dark' : 'light'} at 600 px: the view's toolbar stays one 36 px row`, rows === 36, rows);
        }
      }
    }
    const lowContrast = Object.entries(contrast).flatMap(([name, chips]) => chips.filter(chip => chip.ratio < CONTRAST_MIN_RATIO).map(chip => ({ theme: name, ...chip })));
    ctx.check('every chip\'s ink keeps a contrast of at least 4.5:1 on its own tint, in the light and the dark theme', Object.keys(contrast).length === 2 && Object.values(contrast).every(chips => chips.length >= 25) && lowContrast.length === 0,
      lowContrast.length ? lowContrast.slice(0, 8) : Object.fromEntries(Object.entries(contrast).map(([name, chips]) => [name, Math.min(...chips.map(chip => chip.ratio))])));
    ctx.check('a split view shows both panes at 1,000 px and one pane at 600 px, and an automatic diff splits only where it is wide',
      splits.every(item => (item.width === 1000 ? item.split === 'split' && item.diff === 'split' : item.split !== 'split' && item.diff === 'unified')), splits);
    const snapshotFiles = {};
    for (const [name, styles] of Object.entries(snapshots)) {
      snapshotFiles[name] = path.join(ctx.results, `kit-computed-${name}.json`);
      await mkdir(ctx.results, { recursive: true });
      await writeFile(snapshotFiles[name], `${JSON.stringify(styles, null, 2)}\n`);
    }
    const baseline = process.env.ORBIT_E2E_KIT_BASELINE;
    if (baseline) {
      const differences = [];
      for (const [name, styles] of Object.entries(snapshots)) {
        const before = JSON.parse(await readFile(path.join(baseline, `kit-computed-${name}.json`), 'utf8').catch(() => 'null'));
        for (const [selector, values] of Object.entries(styles)) for (const [property, value] of Object.entries(values || {})) {
          const earlier = before?.[selector]?.[property];
          if (earlier !== undefined && earlier !== value) differences.push({ theme: name, selector, property, before: earlier, after: value });
        }
      }
      ctx.check('every kit control computes the same styles as in the baseline run', differences.length === 0, differences.length ? differences.slice(0, 12) : { baseline, files: snapshotFiles });
    } else ctx.note(`computed styles of the kit controls: ${Object.values(snapshotFiles).join(', ')} (compare a later run with ORBIT_E2E_KIT_BASELINE=${ctx.results})`);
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
    const errors = ctx.consoleErrors(host, /ui-kit|ui-widgets|ui-charts|orbit-ui|__orbitKit/);
    ctx.check('no console error from the kit', errors.length === 0, errors.slice(0, 3));
  },
};
