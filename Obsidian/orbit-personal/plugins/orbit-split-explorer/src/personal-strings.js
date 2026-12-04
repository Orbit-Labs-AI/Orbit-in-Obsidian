'use strict';

const {
  STRINGS,
  extendStrings,
  getT,
  isChinese,
  setLanguage,
} = require('../../../../orbit-core/split-explorer/strings-core');

const PERSONAL_SWITCHER_EXAMPLES = Object.freeze({
  en: Object.freeze([
    ['Projects = folder-kanban', 'The folder Projects with the Lucide icon folder-kanban'],
    ['(blank line)', 'Ends the upper pane’s group; what follows is in the middle pane'],
    ['Resources', 'Without an icon: the icon folder'],
  ]),
  zh: Object.freeze([
    ['项目 = folder-kanban', '文件夹 项目，使用 Lucide 图标 folder-kanban'],
    ['（空行）', '结束上栏的一组；之后的文件夹属于中栏'],
    ['资料', '不写图标：使用图标 folder'],
  ]),
});

const PERSONAL_STRINGS = {
  en: {
    reviewButton: (n) => (n ? `To review: ${n} ${n === 1 ? 'page waits' : 'pages wait'} for you` : 'To review: no page waits for you'),
    reviewCommand: 'Show the pages waiting for my review',
    reviewList: 'Pages waiting for your review',
    reviewEmpty: 'No page waits for your review.',
    reviewBack: 'Back to the files',
    reviewRevised: 'Revised',
    reviewStep: { approved: 'Approve', 'changes-requested': 'Request changes' },
    reviewStepFailed: (path) => `Orbit Split View couldn't change the review of ${path}.`,
    draftHelp: 'Edits apply only when you press Save. Discard draft reloads the current values; changes that arrive from your other devices never overwrite your draft.',
    movesDesc: 'Moving a folder or a file that is not a note adds or removes a rule line. In this vault, the line goes into .split-explorer at the vault root, which travels with the vault to your other devices. On this device only, it stays in this device’s rules.',
    languageService: (name) => `Follows Orbit in Obsidian Personal: ${name}. Change it in Orbit in Obsidian Personal’s settings.`,
    vaultRulesDesc: 'Saved in .split-explorer at the vault root, so they travel with the vault to your other devices. Obsidian hides that file, but any editor or agent can open it. Lines starting with record: or audit: name logs and agent docs that have no orbit/log or orbit/agent tag. While this box is empty, no file is created.',
    shareName: 'Use this device’s rules on all your devices',
    shareDesc: (n) => `${n} ${n === 1 ? 'line applies' : 'lines apply'} only on this device. Move them to .split-explorer, and your other devices show the same split.`,
    explain: {
      store: (section) => `${section}: Orbit keeps its records in this folder, so it is always listed in ${section}, whatever the rules say.`,
      storeFolder: (section, folder) => `${section}, like its folder ${folder}: Orbit keeps its records there, and that folder is always listed in ${section}.`,
    },
    historyIntro: 'Changes are recorded one file per device and month: in Orbit’s folder (Orbit/data/explorer) when the vault has one, else in .split-explorer-history at the vault root. Whatever syncs the vault carries them like any other file, so each of your devices can undo a change or restore an earlier split. Each device removes its own files older than 24 months; saved splits with a name are kept.',
    historyOpenDesc: 'Every recorded change, from each of your devices that use this vault.',
  },
  zh: {
    reviewButton: (n) => (n ? `待审阅：${n} 个页面等你审阅` : '待审阅：没有等你审阅的页面'),
    reviewCommand: '显示待我审阅的页面',
    reviewList: '等你审阅的页面',
    reviewEmpty: '没有等你审阅的页面。',
    reviewBack: '返回文件列表',
    reviewRevised: '已修改',
    reviewStep: { approved: '通过', 'changes-requested': '需修改' },
    reviewStepFailed: (path) => `Orbit Split View 无法更改 ${path} 的审阅状态。`,
    draftHelp: '编辑内容仅在按下“保存”后生效。“放弃草稿”载入当前值；从你其他设备同步来的更改不会覆盖草稿。',
    movesDesc: '移动文件夹或非笔记文件时，会添加或删除一行规则。选“本仓库”时，这一行写入仓库根目录的 .split-explorer，随仓库一起到达你的其他设备；选“仅本设备”时，它留在本设备的规则中。',
    languageService: (name) => `跟随 Orbit in Obsidian 个人效率版：${name}。请在 Orbit in Obsidian 个人效率版的设置中修改。`,
    vaultRulesDesc: '保存在仓库根目录的 .split-explorer 中，随仓库一起到达你的其他设备。Obsidian 会隐藏这个文件，但任何编辑器或智能体都能打开它。以 record: 或 audit: 开头的行标出没有 orbit/log 或 orbit/agent 标签的日志和 Agent 文档。此框为空时不会创建该文件。',
    shareName: '把本设备的规则用于你的所有设备',
    shareDesc: (n) => `有 ${n} 行规则只在本设备生效。把它们移入 .split-explorer 后，你的其他设备也会显示相同的分区。`,
    explain: {
      store: (section) => `${section}：Orbit 在这个文件夹中保存它的记录，所以无论规则如何，它总是列在${section}区。`,
      storeFolder: (section, folder) => `${section}，跟随所在文件夹 ${folder}：Orbit 在那里保存它的记录，该文件夹总是列在${section}区。`,
    },
    historyIntro: '更改按设备和月份各记一个文件：仓库有 Orbit 文件夹时记在其中的 Orbit/data/explorer，否则记在仓库根目录的 .split-explorer-history。同步仓库的工具会像对待其他文件一样同步它们，因此你的每台设备都能撤销更改或恢复以前的分区。每台设备会删除自己 24 个月前的文件，有名称的已保存分区会保留。',
    historyOpenDesc: '你使用此仓库的每台设备记录下的每次更改。',
  },
};

extendStrings(PERSONAL_STRINGS);

const T = new Proxy({}, {
  get(_target, prop) {
    return getT()[prop];
  },
  ownKeys() {
    return Reflect.ownKeys(getT());
  },
  getOwnPropertyDescriptor(_target, prop) {
    const active = getT();
    return Object.prototype.hasOwnProperty.call(active, prop)
      ? { enumerable: true, configurable: true, value: active[prop] }
      : undefined;
  },
});

module.exports = {
  PERSONAL_STRINGS,
  PERSONAL_SWITCHER_EXAMPLES,
  STRINGS,
  T,
  getT,
  isChinese,
  setLanguage,
};
