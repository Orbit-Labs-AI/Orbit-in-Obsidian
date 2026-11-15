'use strict';

const { STRINGS, extendStrings } = require('../../../orbit-core/split-explorer/strings-core');

// Registers Collab-only localized strings cleanly onto shared STRINGS objects (`V2-ARCH-03`),
// keeping the shared Personal-capable strings module free of Collab terminology.
extendStrings({
  en: {
    topOnly: (who) => (who ? `Top-level folders are managed by the maintainers; please contact ${who}` : 'Top-level folders are managed by the maintainers.'),
    protectedOnly: (who) => (who ? `This place is managed by the maintainers; please contact ${who}` : 'This place is managed by the maintainers.'),
    memberRoot: 'Member root',
    memberRootDesc: 'Choosing this top-level folder in its pane opens your own folders, as Orbit Identity knows you (folders bound to your GitHub login by Orbit Collab, or named “alias (@login)”), and closes the other members’. Empty: nothing opens.',
    reviewButton: (n) => (n ? `To review: ${n} ${n === 1 ? 'page waits' : 'pages wait'} for you` : 'To review: no page waits for you'),
    reviewCommand: 'Show the pages waiting for my review',
    reviewList: 'Pages waiting for your review',
    reviewEmpty: 'No page waits for your review.',
    reviewBack: 'Back to the files',
    reviewChanges: 'Changes requested',
    reviewRound: (n) => `Round ${n}`,
    accessOnly: (who) => (who ? `${who} ${who.includes(',') ? 'are' : 'is'} in charge here; please contact ${who}` : 'Only folder owners may change this path.'),
    accessNotice: (who) => (who ? `${who} ${who.includes(',') ? 'are' : 'is'} in charge here. The team’s permissions only remind for now.` : 'The team’s permissions only remind for now.'),
    ownersTip: (who, duty) => `Owners: ${who}${duty ? ` · ${duty}` : ''}`,
    ownersFrom: (who, folder) => `${who} (inherited from ${folder})`,
    ownersSeparator: '; ',
    accessMenu: 'Owners and permissions…',
    team: 'Team',
    teamTip: 'The team shares this setting: every member gets the same value.',
    teamIntro: (maintainers) => (maintainers
      ? `Team settings · managed by ${maintainers}. Settings marked Team are the same for every member and can only be changed by them; Orbit Sync applies them on this device. Your name in the history and Keep a change history stay on this device.`
      : 'Team settings · managed by the maintainers. Settings marked Team are the same for every member and can only be changed by them; Orbit Sync applies them on this device. Your name in the history and Keep a change history stay on this device.'),
    teamMaintainer: 'Team settings: the settings marked Team are the same for every member, and as a maintainer your changes reach everyone through Orbit Sync. Your name in the history and Keep a change history stay on this device.',
    languageSuite: (name) => `Follows Orbit Identity: ${name}. Change it in Orbit Identity’s settings.`,
    authorIdentity: (login) => `Changes made here are recorded as ${login}, the GitHub account that Orbit Identity knows on this device. The name below is used only when Orbit Identity is not running.`,
    author: 'Your name in the history',
    authorDesc: (id) => `Shown next to the changes made on this device, for example your GitHub account. Without a name, the history shows this device’s ID, ${id}.`,
    explainStore: (section) => `${section}: the Orbit collaboration suite keeps its shared records in this folder, so it is always listed in ${section}, whatever the rules say.`,
    explainStoreFolder: (section, folder) => `${section}, like its folder ${folder}: the Orbit collaboration suite keeps its shared records there, and that folder is always listed in ${section}.`,
    historyIntro: 'Changes are recorded one file per device and month: in the Orbit collaboration store (log/explorer) when the vault has one, else in .split-explorer-history at the vault root. Git shares them like any other file, so every device can undo a change or restore an earlier split. Each device removes its own files older than three months; saved splits with a name are kept.',
  },
  zh: {
    topOnly: (who) => (who ? `一级文件夹由维护者管理，请联系 ${who}` : '一级文件夹由维护者管理。'),
    protectedOnly: (who) => (who ? `这里由维护者管理，请联系 ${who}` : '这里由维护者管理。'),
    memberRoot: '成员根目录',
    memberRootDesc: '在所在的栏中选择这个一级文件夹时，展开 Orbit Identity 识别的你自己的文件夹（Orbit Collab 绑定到你的 GitHub 账号的文件夹，或名为“别名 (@账号)”的文件夹），并收起其他成员的文件夹。留空：不展开任何文件夹。',
    reviewButton: (n) => (n ? `待审阅：${n} 个页面等你审阅` : '待审阅：没有等你审阅的页面'),
    reviewCommand: '显示待我审阅的页面',
    reviewList: '等你审阅的页面',
    reviewEmpty: '没有等你审阅的页面。',
    reviewBack: '返回文件列表',
    reviewChanges: '需修改',
    reviewRound: (n) => `第 ${n} 轮`,
    accessOnly: (who) => (who ? `这里由 ${who} 负责，请联系 ${who}` : '仅文件夹负责人可修改此处。'),
    accessNotice: (who) => (who ? `这里由 ${who} 负责（当前仅提示）。` : '此处权限仅提示。'),
    ownersTip: (who, duty) => `负责人：${who}${duty ? ` · ${duty}` : ''}`,
    ownersFrom: (who, folder) => `${who}（继承自 ${folder}）`,
    ownersSeparator: '；',
    accessMenu: '负责人与权限…',
    team: '团队',
    teamTip: '这是团队共享的设置：每位成员的值都相同。',
    teamIntro: (maintainers) => (maintainers
      ? `团队设置 · 由 ${maintainers} 统一管理。标有“团队”的设置对每位成员都相同，只能由维护者修改，Orbit Sync 会把它们应用到本设备。“你在历史中的名字”和“记录更改历史”只属于本设备。`
      : '团队设置 · 由维护者统一管理。标有“团队”的设置对每位成员都相同，只能由维护者修改，Orbit Sync 会把它们应用到本设备。“你在历史中的名字”和“记录更改历史”只属于本设备。'),
    teamMaintainer: '团队设置：标有“团队”的设置对每位成员都相同。你是维护者，你的修改会通过 Orbit Sync 同步给所有人。“你在历史中的名字”和“记录更改历史”只属于本设备。',
    languageSuite: (name) => `跟随 Orbit Identity：${name}。请在 Orbit Identity 的设置中修改。`,
    authorIdentity: (login) => `本设备的更改记为 ${login}，即 Orbit Identity 在本设备上识别的 GitHub 账号。只有 Orbit Identity 未运行时才使用下面的名字。`,
    author: '你在历史中的名字',
    authorDesc: (id) => `显示在本设备所做的更改旁，例如你的 GitHub 账号。不填写时，历史中显示本设备的 ID：${id}。`,
    explainStore: (section) => `${section}：Orbit 协作套件在这个文件夹中保存共享记录，所以无论规则如何，它总是列在${section}区。`,
    explainStoreFolder: (section, folder) => `${section}，跟随所在文件夹 ${folder}：Orbit 协作套件在那里保存共享记录，该文件夹总是列在${section}区。`,
    historyIntro: '更改按设备和月份各记一个文件：仓库有 Orbit 协作存储时记在其中的 log/explorer，否则记在仓库根目录的 .split-explorer-history。Git 会像对待其他文件一样同步它们，因此每台设备都能撤销更改或恢复以前的分区。每台设备会删除自己三个月前的文件，有名称的已保存分区会保留。',
  },
});

if (STRINGS.en.explain) {
  STRINGS.en.explain.store = STRINGS.en.explainStore;
  STRINGS.en.explain.storeFolder = STRINGS.en.explainStoreFolder;
}
if (STRINGS.zh.explain) {
  STRINGS.zh.explain.store = STRINGS.zh.explainStore;
  STRINGS.zh.explain.storeFolder = STRINGS.zh.explainStoreFolder;
}

module.exports = { STRINGS };
