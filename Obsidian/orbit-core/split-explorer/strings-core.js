'use strict';

const { moment } = require('obsidian');
const { AGENT, HUMAN } = require('./constants');

const pl = (n, a, b = `${a}s`) => `${n} ${n === 1 ? a : b}`;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const ex = (...rows) => [rows.map(([k, e]) => [k, e]), rows.map(([k, , z, zk]) => [zk ?? k, z])];

const P = {
  language: ['Language', '语言'],
  languageDesc: ['Interface language; restart for command names.', '界面语言；命令名称重启后更新。'],
  languageChoice: { zh: ['Simplified Chinese', '简体中文'], en: ['English', 'English'], auto: ['Follow Obsidian', '跟随 Obsidian'] },
  section: { [AGENT]: ['Agent', '智能体'], [HUMAN]: ['Human', '人工'] },
  moveTo: { [AGENT]: ['Move to Agent section', '移到智能体区'], [HUMAN]: ['Move to Human section', '移到人工区'] },
  moveManyTo: { [AGENT]: [(n) => `Move ${pl(n, 'item')} to Agent section`, (n) => `把 ${n} 项移到智能体区`], [HUMAN]: [(n) => `Move ${pl(n, 'item')} to Human section`, (n) => `把 ${n} 项移到人工区`] },
  moveActive: { [AGENT]: ['Move current file to Agent section', '把当前文件移到智能体区'], [HUMAN]: ['Move current file to Human section', '把当前文件移到人工区'] },
  showAgent: ['Show Agent section', '显示智能体区'],
  undoLast: ['Undo the last section change', '撤销最近一次分区更改'],
  showHistory: ['Show the history of section changes', '查看分区更改历史'],
  saveSplit: ['Save the current split', '保存当前分区'],
  modeCommand: { record: ['Show logs', '显示日志'], audit: ['Show agent docs', '显示 Agent 文档'] },
  modeButton: { record: ['Logs', '日志'], audit: ['Agent docs', 'Agent 文档'] },
  showHere: { record: ['Show the logs here', '显示此处的日志'], audit: ['Show the agent docs here', '显示此处的 Agent 文档'] },
  hideHere: { record: ['Fold the logs here away', '收起此处的日志'], audit: ['Fold the agent docs here away', '收起此处的 Agent 文档'] },
  markMenu: { record: ['Set as log', '设为日志'], audit: ['Set as agent doc', '设为 Agent 文档'] },
  markManyMenu: { record: [(n) => `Set ${pl(n, 'item')} as logs`, (n) => `把 ${n} 项设为日志`], audit: [(n) => `Set ${pl(n, 'item')} as agent docs`, (n) => `把 ${n} 项设为 Agent 文档`] },
  unmarkMenu: { record: ['No longer a log', '不再设为日志'], audit: ['No longer an agent doc', '不再设为 Agent 文档'] },
  unmarkManyMenu: { record: [(n) => `${pl(n, 'item is', 'items are')} no longer logs`, (n) => `${n} 项不再设为日志`], audit: [(n) => `${pl(n, 'item is', 'items are')} no longer agent docs`, (n) => `${n} 项不再设为 Agent 文档`] },
  dropInto: [(f) => `Move into ${f}`, (f) => `移到 ${f}`],
  viewSwitch: { unified: ['Unified view', '切换为统一视图'], split: ['Split view', '切换为分栏视图'] },
  viewSwitchCommand: ['Switch between split and unified view', '在分栏视图与统一视图之间切换'],
  moveToMenu: ['Move to…', '移动到…'],
  moveManyToMenu: [(n) => `Move ${pl(n, 'item')} to…`, (n) => `把 ${n} 项移动到…`],
  moveToCommand: ['Move the current file to…', '把当前文件移动到…'],
  movePlaceholder: ['Choose folder to move into…', '选择要移入的文件夹…'],
  moveRootName: ['Vault root', '仓库根目录'],
  dropSelf: ['Cannot move folder into itself', '文件夹不能移入自身'],
  dropHere: ['Already here', '已在此处'],
  dropOnFolder: ['Drop onto a folder', '请拖到文件夹上'],
  paneMiddle: ['Folders', '文件夹'],
  sectionName: { upper: ['upper pane', '上栏'], middle: ['middle pane', '中栏'], [AGENT]: ['Agent pane', '智能体栏'] },
  sectionOther: ['other pane', '其他栏'],
  sectionFold: { fold: [(n) => `Fold the ${n}`, (n) => `收起${n}`], unfold: [(n) => `Unfold the ${n}`, (n) => `展开${n}`] },
  sectionFoldedNotice: { fold: [(n) => `The ${n} is folded`, (n) => `${n}已收起`], unfold: [(n) => `The ${n} is unfolded`, (n) => `${n}已展开`] },
  sectionResize: [(a, b) => `Height of ${a} and ${b}`, (a, b) => `${a}与${b}的高度`],
  sectionSizes: [(a, x, b, y) => `${a} ${x} px, ${b} ${y} px`, (a, x, b, y) => `${a} ${x} 像素，${b} ${y} 像素`],
  sectionCommand: { upper: ['Fold/unfold upper pane', '收起或展开上栏'], middle: ['Fold/unfold middle pane', '收起或展开中栏'], [AGENT]: ['Fold/unfold Agent pane', '收起或展开智能体栏'] },
  switcherPrev: ['Scroll folders left', '向左滚动文件夹'],
  switcherNext: ['Scroll folders right', '向右滚动文件夹'],
  switcherPrevFolders: [(ns) => `Previous folders: ${ns.join(', ')}`, (ns) => `前面的文件夹：${ns.join('、')}`],
  switcherHiddenFolders: [(ns) => `More folders: ${ns.join(', ')}`, (ns) => `更多文件夹：${ns.join('、')}`],
  showAllPane: ['Show all in this pane', '显示本栏全部'],
  paneOptions: ['Pane options', '本栏选项'],
  actionNew: ['New note (right-click: new folder)', '新建笔记（右键：新建文件夹）'],
  actionNewNote: ['New note', '新建笔记'],
  actionNewFolder: ['New folder', '新建文件夹'],
  newNoteHere: ['New note here', '在此新建笔记'],
  newFolderHere: ['New folder here', '在此新建文件夹'],
  createPlaceholder: ['Choose folder to create in…', '选择要在其中新建的文件夹…'],
  projectMenu: ['Open the project workspace', '打开项目工作区'],
  sortOrder: {
    alphabetical: ['File name (A to Z)', '文件名（A 到 Z）'], alphabeticalReverse: ['File name (Z to A)', '文件名（Z 到 A）'],
    byModifiedTime: ['Modified time (new to old)', '修改时间（从新到旧）'], byModifiedTimeReverse: ['Modified time (old to new)', '修改时间（从旧到新）'],
    byCreatedTime: ['Created time (new to old)', '创建时间（从新到旧）'], byCreatedTimeReverse: ['Created time (old to new)', '创建时间（从旧到新）'],
  },
  collapseAll: ['Collapse all', '全部折叠'], expandAll: ['Expand all', '全部展开'], autoReveal: ['Auto-reveal current file', '自动定位当前文件'],
  emptySwitch: [(p) => `Empty. Drop items here, right-click to move, or set ${p}: agent.`, (p) => `暂无内容。拖放、右键移动或设 ${p}: agent。`],
  empty: [(p) => `Empty. Drop items here, right-click to move, or set ${p}: agent.`, (p) => `暂无内容。拖放、右键移动或设 ${p}: agent。`],
  archiveMenu: ['Archive (keep the folder path)', '归档（保留原目录结构）'], archiveSuffix: ['archived', '归档'], vaultRoot: ['the vault root', '仓库根目录'],
  dropped: [(n, f) => `Moved ${pl(n, 'item')} into ${f}.`, (n, f) => `已移 ${n} 项到 ${f}。`],
  archivedDone: [(n) => `Archived ${pl(n, 'item')}.`, (n) => `已归档 ${n} 项。`],
  notMoved: [(l) => `Not moved: ${l}`, (l) => `未移动：${l}`], keptFolders: [(l) => `Kept non-empty folders: ${l}`, (l) => `保留非空文件夹：${l}`],
  moveFailed: [(p) => `Could not move ${p}.`, (p) => `无法移动 ${p}。`], sectionFailed: ['Could not update section.', '无法更新分区。'],
  sectionOnly: [(n, s) => `Moved ${pl(n, 'item')} to ${s} section.`, (n, s) => `已把 ${n} 项移到${s}区。`],
  undoRefused: [(l) => `Undo skipped (changed since): ${l}`, (l) => `未撤销（此后已变动）：${l}`],
  writeFailed: [(p) => `Could not update YAML of ${p}.`, (p) => `无法更新 ${p} 的属性。`],
  unsupported: ['Explorer hooks missing in this Obsidian version.', '当前版本缺少所需文件列表方法。'],
  coreDisabled: ['Enable core Files plugin.', '请启用核心插件“文件列表”。'],
  vaultWriteFailed: ['Could not save .split-explorer.', '无法保存 .split-explorer。'],
  historyWriteFailed: ['Could not save history; check disk access.', '无法保存历史，请检查磁盘访问设置。'],
  settingsWriteFailed: ['Could not save settings; check disk access.', '无法保存设置，请检查磁盘设置。'],
  historyBlocked: ['History unreadable or incompatible; nothing restored.', '历史不可读或不兼容，未恢复。'],
  stalePlan: ['Split changed after preview; open Restore again.', '预览后分区已变，请重新打开恢复。'],
  staleDraft: ['List changed; discard draft to reload.', '列表已变，请放弃草稿重载。'],
  draftHelp: ['Press Save to apply; Discard reloads current values.', '按“保存”生效，“放弃草稿”重载。'],
  discard: ['Discard draft', '放弃草稿'],
  conflictNotice: ['.split-explorer has a Git conflict; both sides apply.', '.split-explorer 存在 Git 冲突，两侧生效。'],
  nothingToUndo: ['No section change left to undo.', '没有可撤销的分区更改。'],
  undid: [(s) => `Undid: ${s}`, (s) => `已撤销：${s}`], alreadyThere: ['Already in that state.', '分区已是该状态。'],
  restored: ['Restored the split.', '已恢复分区。'], skipped: [(l) => `Unchanged (modified since): ${l}`, (l) => `已跳过（此后变动）：${l}`],
  savedSplit: ['Saved current split.', '已保存当前分区。'], historyOff: ['History is off.', '更改历史已关闭。'],
  intro: ['Splits Files into Human and Agent without moving files.', '不移动文件即可将列表分为人工和智能体区。'],
  statusOn: [(p) => `Split on: Agent is ${p} Files.`, (p) => `分区开启：智能体区在列表${p}。`],
  statusSwitch: ['Split on: three panes.', '分区开启：三栏布局。'], statusOff: ['Split off: showing all files.', '分区关闭：显示全部文件。'],
  statAgent: ['files in Agent', '智能体区'], statHuman: ['files in Human', '人工区'], statRecords: ['logs', '日志'], statAudits: ['agent docs', 'Agent 文档'], statHidden: ['hidden shown', '已显示隐藏项'],
  place: { below: ['below', '下方'], above: ['above', '上方'] },
  groupCore: ['Core features', '核心功能'], split: ['Split the file explorer', '拆分文件列表'], splitDesc: ['Separate Human and Agent files.', '分区显示人工与智能体文件。'],
  layout: ['Layout', '布局'], layoutDesc: ['Three sidebar panes or two lists.', '三栏或双列表。'], layoutChoice: { panes: ['Panes', '三栏'], lists: ['Two lists', '两个列表'] },
  groupSwitch: ['Panes', '三栏'], switcher: ['Folders of the panes', '各栏的文件夹'], switcherDesc: ['folder = icon per line; blank line splits upper/middle.', '每行“文件夹 = 图标”，空行分上中栏。'],
  switcherExamples: ex(['Notes = book-open', 'Notes with icon', 'Notes 使用图标'], ['(blank line)', 'Starts middle pane', '开始中栏', '（空行）'], ['Reference', 'Default folder icon', '默认图标']),
  hiddenExtensions: ['Hidden file types', '隐藏的文件类型'], hiddenExtensionsDesc: ['Extensions without dots hidden from lists.', '不带点的扩展名，列表中隐藏。'],
  newestFirst: ['Newest first', '新的在前'], newestFirstDesc: ['Sort date-prefixed names newest first.', '日期前缀按新到旧排序。'],
  showHidden: ['Show hidden items', '显示隐藏项'], showHiddenDesc: ['Show dot-prefixed items in chosen section.', '在所选分区显示点开头项目。'],
  hiddenSectionChoice: { [AGENT]: ['In Agent', '放在智能体区'], [HUMAN]: ['In Human', '放在人工区'] },
  position: ['Agent section position', '智能体区位置'], positionDesc: ['Two lists: below or above Files.', '双列表：下方或上方。'],
  positionChoice: { below: ['Below Files', '文件列表下方'], above: ['Above Files', '文件列表上方'] },
  labels: ['Section labels', '分区标签'], labelsDesc: ['Two lists: show drop labels.', '双列表：显示拖放标签。'],
  groupClassify: ['Classification', '分区规则'],
  classifyIntro: ['Order: property, rules (! = Human), hidden default, folder. Logs/agent docs use tags or record:/audit:.', '顺序：属性、规则（! 回人工）、隐藏默认、文件夹；日志/文档由标签或 record:/audit: 划分。'],
  defaultIs: ['Default: ', '默认值：'], defaultEmpty: ['empty', '空'], defaultNoFile: ['empty, no .split-explorer', '空，无 .split-explorer'], examples: ['Examples', '示例'],
  property: ['Property', '属性'], propertyDesc: [(p) => `Writes ${p}: agent or human on moved notes.`, (p) => `移动笔记时写 ${p}: agent 或 human。`],
  propertyExamples: [(p) => [[`${p}: agent`, 'In Agent'], [`${p}: human`, 'In Human'], [`${cap(p)}: Agent`, 'Case-insensitive']], (p) => [[`${p}: agent`, '智能体区'], [`${p}: human`, '人工区'], [`${cap(p)}: Agent`, '忽略大小写']]],
  patterns: ex(
    ['AGENTS.md', 'Name at any depth', '任意层级名称'], ['*.prompt.md', 'Suffix match', '后缀匹配'], ['/00-System', 'Root path', '根路径'],
    ['Projects/*/Specs', 'One folder level', '单层匹配'], ['Projects/**/Specs', 'Any depth', '任意层级'], ['Logs/', 'Folders only', '仅文件夹'],
    ['!/00-System/Templates', 'Back to Human', '回人工区'], ['# note', 'A remark', '注释', '# 说明'],
    ['record: Changelog/', 'Logs folder', '日志文件夹', 'record: 迭代记录/'], ['record: !/Changelog/Overview.md', 'Ordinary note', '普通笔记', 'record: !/迭代记录/总览.md'],
    ['audit: AI Audits/', 'Agent docs folder', 'Agent 文档文件夹', 'audit: AI 审计/'],
  ),
  moves: ['Save moves in', '移动后保存到'], movesDesc: ['Save folder rules in .split-explorer or device.', '文件夹规则存入仓库或本设备。'],
  movesChoice: { vault: ['This vault (.split-explorer)', '本仓库（.split-explorer）'], device: ['This device only', '仅本设备'] },
  movesExamples: ex(['/Projects/Specs', 'Move folder to Agent', '移到智能体区'], ['!/Projects/Specs/Drafts', 'Move back to Human', '移回人工区'], ['/board.canvas', 'Non-note file', '非笔记文件']),
  archive: ['Archive folder', '归档文件夹'], archiveDesc: ['Preserves paths and dates conflicts.', '保留目录结构，冲突加日期。'],
  archiveExamples: ex(['Archive', 'Keeps path under Archive', '保留路径'], ['Archive', 'Adds date on conflict', '重名加日期']),
  vaultRules: ['Agent rules for this vault', '本仓库规则'], vaultRulesDesc: ['Stored in .split-explorer for Git sync.', '存于 .split-explorer 随 Git 同步。'],
  vaultNone: ['No .split-explorer file yet.', '还没有 .split-explorer 文件。'], vaultCount: [(n) => `.split-explorer holds ${pl(n, 'rule')}.`, (n) => `.split-explorer 有 ${n} 条规则。`],
  conflict: ['.split-explorer has a Git conflict.', '.split-explorer 存在 Git 冲突。'], resolve: ['Keep both sides', '保留两侧'],
  rules: ['Agent rules on this device', '本设备规则'], rulesDesc: ['Device-only rules overriding vault rules.', '仅本设备生效，优先于仓库规则。'],
  shareName: ['Move device rules to vault', '移入本仓库规则'], share: ['Move to vault rules', '移入本仓库规则'],
  shareDesc: [(n) => `Move ${pl(n, 'line')} into .split-explorer.`, (n) => `把 ${n} 行移入 .split-explorer。`],
  check: ['Check an item', '检查某一项'], checkDesc: ['Enter path to inspect section.', '输入路径查看分区与规则。'], checkPlaceholder: ['Projects/Specs', 'Projects/Specs'],
  explain: {
    missing: ['No item at path.', '路径不存在。'], protected: ['Always hidden system/Git path.', '始终隐藏的系统或 Git 路径。'],
    hiddenOff: ['Hidden (Show hidden off).', '已隐藏（开关关闭）。'], hiddenLine: [(l) => `Hidden by ${l}.`, (l) => `由 ${l} 隐藏。`],
    pending: [(s) => `${s}: moving.`, (s) => `${s}：移动中。`], property: [(s, p, v) => `${s}: ${p}: ${v}.`, (s, p, v) => `${s}：${p}: ${v}。`],
    rule: [(s, r, w, l) => `${s}: ${r} (${w}:${l}).`, (s, r, w, l) => `${s}：${w}第${l}行 ${r}。`],
    folder: [(s, f, r, w, l) => `${s} via ${f}: ${r} (${w}:${l}).`, (s, f, r, w, l) => `${s}（${f}）：${w}第${l}行 ${r}。`],
    hidden: [(s) => `${s}: hidden default.`, (s) => `${s}：隐藏默认区。`], hiddenFolder: [(s, f) => `${s} via hidden ${f}.`, (s, f) => `${s}（隐藏目录 ${f}）。`],
    listed: [(s, i) => `${s}: exception ${i}.`, (s, i) => `${s}：隐藏例外 ${i}。`], default: ['Human: default.', '人工：默认。'],
    kind: [(k, r, w, l) => `${k === 'audit' ? 'Agent doc' : 'Log'}: ${r} (${w}:${l}).`, (k, r, w, l) => `${k === 'audit' ? 'Agent 文档' : '日志'}：${w}第${l}行 ${r}。`],
    kindFolder: [(k, f, r, w, l) => `${k === 'audit' ? 'Agent doc' : 'Log'} via ${f}: ${r} (${w}:${l}).`, (k, f, r, w, l) => `${k === 'audit' ? 'Agent 文档' : '日志'}（${f}）：${w}第${l}行 ${r}。`],
    kindTag: [(k, tag) => `${k === 'audit' ? 'Agent doc' : 'Log'}: tag ${tag}.`, (k, tag) => `${k === 'audit' ? 'Agent 文档' : '日志'}：标签 ${tag}。`],
    kindType: [(k, tp) => `${k === 'audit' ? 'Agent doc' : 'Log'}: Types ${tp}.`, (k, tp) => `${k === 'audit' ? 'Agent 文档' : '日志'}：Types ${tp}。`],
    ordinaryType: [(tp) => `Ordinary: Types ${tp}.`, (tp) => `普通：Types ${tp}。`],
    ordinary: [(r, w, l) => `Ordinary: ${r} (${w}:${l}).`, (r, w, l) => `普通：${w}第${l}行 ${r}。`],
    ordinaryFolder: [(f, r, w, l) => `Ordinary via ${f}: ${r} (${w}:${l}).`, (f, r, w, l) => `普通（${f}）：${w}第${l}行 ${r}。`],
    kindOnly: ['Only logs or agent docs.', '仅含日志或 Agent 文档。'],
  },
  where: { vault: ['this vault’s rules', '本仓库规则'], device: ['this device’s rules', '本设备规则'] },
  groupHidden: ['Hidden items', '隐藏项'], hiddenIntro: ['Per-device hidden exceptions.', '本设备隐藏项例外。'],
  hiddenProtected: [(c) => `Always hidden: .git, ${c}, .trash, .split-explorer-history.`, (c) => `始终隐藏：.git、${c}、.trash、.split-explorer-history。`],
  hiddenNone: ['No hidden root folders.', '根目录无隐藏文件夹。'],
  hiddenChoice: { hidden: ['Hidden', '隐藏'], [AGENT]: ['Show in Agent', '显示在智能体区'], [HUMAN]: ['Show in Human', '显示在人工区'] },
  hiddenDefaultChoice: { [AGENT]: ['Default (Agent)', '默认（智能体区）'], [HUMAN]: ['Default (Human)', '默认（人工区）'], hidden: ['Default (hidden)', '默认（隐藏）'] },
  hiddenGit: ['Git data.', 'Git 数据。'], hiddenConfig: ['Obsidian settings.', 'Obsidian 设置。'], hiddenHistory: ['Change history.', '更改历史。'], hiddenTrash: ['Obsidian trash.', '回收站。'],
  hiddenList: ['Hidden item patterns', '隐藏项模式'], hiddenListDesc: ['! hides; without ! shows.', '! 隐藏，否则显示。'],
  hiddenListExamples: ex(['!.venv', 'Hide .venv', '隐藏 .venv'], ['!node_modules', 'Hide dependencies', '隐藏依赖'], ['/.github', 'Show .github', '显示 .github'], ['!/Projects/App/.vscode', 'Hide this folder', '仅隐藏此目录']),
  hiddenNote: ['Shown notes appear in search and links.', '已显示笔记参与搜索与链接。'], hiddenUnsupported: ['Hidden items unsupported here.', '当前版本不支持显示隐藏项。'],
  groupHistory: ['History', '历史'], history: ['Keep a change history', '记录更改历史'], historyDesc: ['Record changes for undo/restore.', '记录更改以供撤销和恢复。'],
  historyIntro: ['Stored monthly in .split-explorer-history (3-month retention).', '按月存于 .split-explorer-history，保留三个月。'],
  historyOpen: ['Show the history', '查看历史'], historyOpenDesc: ['All recorded changes.', '查看所有更改记录。'],
  recent: ['Recent changes', '最近的更改'], recentNone: ['No changes yet.', '暂无更改记录。'],
  saveSplitDesc: ['Saves rule lists and note properties.', '保存规则列表和笔记属性。'], save: ['Save', '保存'], show: ['Show', '显示'],
  groupGit: ['Git', 'Git'], gitOn: ['Git plugin is on.', 'Git 插件已启用。'], gitOff: ['Git plugin is disabled.', 'Git 插件未启用。'], gitMissing: ['Git plugin not installed.', '未安装 Git 插件。'],
  union: ['Merge .split-explorer line by line', '按行合并 .split-explorer'], unionDesc: ['Add merge=union to .gitattributes.', '写入 .gitattributes 保留双边行。'],
  unionAdd: ['Add to .gitattributes', '添加到 .gitattributes'], unionDone: ['Already in .gitattributes.', '已在 .gitattributes 中。'], unionFailed: ['Could not update .gitattributes.', '无法更新 .gitattributes。'],
  modalTitle: ['History of section changes', '分区更改历史'], modalDesc: ['Undo one change or restore an earlier split.', '撤销单次更改或恢复早期分区。'],
  historyOffNote: ['History is off; enable to undo/restore.', '历史已关闭，开启后可撤销或恢复。'], more: ['Show more', '显示更多'],
  undo: ['Undo', '撤销'], redo: ['Redo', '重做'], restore: ['Restore…', '恢复…'],
  undoTip: ['Revert this change.', '撤回此次更改。'], redoTip: ['Reapply undone change.', '重新应用。'],
  restoreTip: ['Restore split before this change.', '还原到此更改前。'], restoreSnapshotTip: ['Restore saved split.', '还原此快照。'],
  undone: ['undone', '已撤销'], thisDevice: ['this device', '本设备'], device: [(id) => `device ${id}`, (id) => `设备 ${id}`], cancel: ['Cancel', '取消'],
  confirmTitle: ['Restore the split?', '恢复分区？'], confirmBefore: [(tm) => `Restores split before ${tm}.`, (tm) => `还原到 ${tm} 之前。`],
  confirmSnapshot: [(tm, n) => (n ? `Restores “${n}” (${tm}).` : `Restores split (${tm}).`), (tm, n) => (n ? `还原 ${tm}“${n}”。` : `还原 ${tm} 快照。`)],
  confirmChanges: ['It changes:', '将会更改：'], confirmVault: ['vault rules (.split-explorer)', '仓库规则（.split-explorer）'], confirmDevice: ['device rules', '设备规则'],
  confirmNotes: [(n) => `property of ${pl(n, 'note')}`, (n) => `${n} 篇笔记的属性`], confirmPaths: [(n) => `${pl(n, 'moved item')} or folders`, (n) => `${n} 个移动项或文件夹`],
  confirmSkipped: [(n) => `${pl(n, 'item')} skipped (changed since).`, (n) => `${n} 项已跳过（此后变动）。`], confirmUndo: ['Recorded in history.', '本次恢复记入历史。'],
  snapshotTitle: ['Save the current split', '保存当前分区'], snapshotName: ['Name (optional)', '名称（可选）'], snapshotPlaceholder: ['Before reorganizing', '整理之前'],
  entry: {
    move: [(s, l) => `Moved to ${s}: ${l}`, (s, l) => `移到 ${s} 区：${l}`], drop: [(f, l) => `Moved into ${f}: ${l}`, (f, l) => `移到 ${f}：${l}`],
    archive: [(l) => `Archived: ${l}`, (l) => `归档：${l}`], create: [(s, l) => `Created in ${s}: ${l}`, (s, l) => `在 ${s} 区新建：${l}`],
    fold: [(l) => `Set as logs: ${l}`, (l) => `设为日志：${l}`], unfold: [(l) => `No longer logs: ${l}`, (l) => `不再设为日志：${l}`],
    audit: [(l) => `Set as agent docs: ${l}`, (l) => `设为 Agent 文档：${l}`], unaudit: [(l) => `No longer agent docs: ${l}`, (l) => `不再设为 Agent 文档：${l}`],
    vaultRules: [(a, r) => `Edited this vault’s rules (+${a} −${r})`, (a, r) => `编辑了本仓库的规则（+${a} −${r}）`],
    deviceRules: [(own, a, r) => `Edited ${own ? 'this' : 'that'} device’s rules (+${a} −${r})`, (own, a, r) => `编辑了${own ? '本' : '该'}设备的规则（+${a} −${r}）`],
    share: ['Moved this device’s rules to this vault’s rules', '把本设备的规则移入了本仓库的规则'],
    resolve: ['Resolved a Git merge conflict in .split-explorer', '解决了 .split-explorer 中的 Git 合并冲突'],
    undo: [(s) => (s ? `Undid: ${s}` : 'Undid a change'), (s) => (s ? `撤销：${s}` : '撤销了一次更改')],
    redo: [(s) => (s ? `Redid: ${s}` : 'Redid a change'), (s) => (s ? `重做：${s}` : '重做了一次更改')],
    restoreBefore: [(tm) => (tm ? `Restored the split from before ${tm}` : 'Restored an earlier split'), (tm) => (tm ? `把分区恢复到 ${tm} 之前` : '恢复了以前的分区')],
    restoreSnapshot: [(n) => (n ? `Restored the saved split “${n}”` : 'Restored a saved split'), (n) => (n ? `恢复了保存的分区“${n}”` : '恢复了一次保存的分区')],
    snapshot: [(n) => (n ? `Saved the split “${n}”` : 'Saved the split'), (n) => (n ? `保存了分区“${n}”` : '保存了分区')],
    first: ['The split before the first recorded change', '第一次记录更改之前的分区'],
    rename: [(a, b) => `Renamed ${a} to ${b}`, (a, b) => `把 ${a} 重命名为 ${b}`],
    unknown: ['A change from a newer version of Orbit Split View', '来自更新版本 Orbit Split View 的更改'],
  },
  list: [(s, m) => (m ? `${s.join(', ')} and ${m} more` : s.join(', ')), (s, m) => (m ? `${s.join('、')} 等 ${s.length + m} 项` : s.join('、'))],
};

const unpack = (node, i) => (Array.isArray(node) ? node[i] : Object.fromEntries(Object.entries(node).map(([k, v]) => [k, unpack(v, i)])));
const STRINGS = { en: unpack(P, 0), zh: unpack(P, 1) };

let T = STRINGS.en, kitReady = false;
const setLanguage = (loc) => (T = /^zh/i.test(loc || '') ? STRINGS.zh : STRINGS.en);
const getT = () => T;
const isChinese = () => T === STRINGS.zh;

function prepareKitText() {
  if (kitReady) return;
  kitReady = true;
  const { configureI18n, registerCatalogs } = require('../runtime/i18n');
  registerCatalogs([require('../locales/shared/loading'), require('../locales/shared/common')]);
  configureI18n(() => (isChinese() ? 'zh-CN' : 'en'));
}

function extendStrings(ext) {
  for (const lang of ['en', 'zh']) {
    if (!ext?.[lang]) continue;
    for (const [k, v] of Object.entries(ext[lang])) {
      const cur = STRINGS[lang][k];
      if (v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' && !Array.isArray(cur)) Object.assign(cur, v);
      else STRINGS[lang][k] = v;
    }
  }
}

setLanguage(moment?.locale());

module.exports = { STRINGS, setLanguage, getT, isChinese, prepareKitText, extendStrings };
