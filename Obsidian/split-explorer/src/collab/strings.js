'use strict';

const { STRINGS, extendStrings } = require('../../../orbit-core/split-explorer/strings-core');

const PAIRS = {
  topOnly: [(w) => (w ? `Top-level folders are managed by the maintainers; please contact ${w}` : 'Top-level folders are managed by the maintainers.'), (w) => (w ? `一级文件夹由维护者管理，请联系 ${w}` : '一级文件夹由维护者管理。')],
  protectedOnly: [(w) => (w ? `This place is managed by the maintainers; please contact ${w}` : 'This place is managed by the maintainers.'), (w) => (w ? `这里由维护者管理，请联系 ${w}` : '这里由维护者管理。')],
  memberRoot: ['Member root', '成员根目录'],
  memberRootDesc: ['Auto-expand your own member folders under this top-level folder and fold others.', '在此一级文件夹下自动展开你的个人文件夹并收起其他成员。'],
  reviewButton: [(n) => (n ? `To review: ${n} ${n === 1 ? 'page waits' : 'pages wait'} for you` : 'To review: no page waits for you'), (n) => (n ? `待审阅：${n} 个页面等你审阅` : '待审阅：没有等你审阅的页面')],
  reviewCommand: ['Show the pages waiting for my review', '显示待我审阅的页面'],
  reviewList: ['Pages waiting for your review', '等你审阅的页面'],
  reviewEmpty: ['No page waits for your review.', '没有等你审阅的页面。'],
  reviewBack: ['Back to the files', '返回文件列表'],
  reviewChanges: ['Changes requested', '需修改'],
  reviewRound: [(n) => `Round ${n}`, (n) => `第 ${n} 轮`],
  accessOnly: [(w) => (w ? `${w} ${w.includes(',') ? 'are' : 'is'} in charge here; please contact ${w}` : 'Only folder owners may change this path.'), (w) => (w ? `这里由 ${w} 负责，请联系 ${w}` : '仅文件夹负责人可修改此处。')],
  accessNotice: [(w) => (w ? `${w} ${w.includes(',') ? 'are' : 'is'} in charge here. Team permissions are advisory.` : 'Team permissions are advisory.'), (w) => (w ? `这里由 ${w} 负责（当前仅提示）。` : '此处权限仅提示。')],
  ownersTip: [(w, d) => `Owners: ${w}${d ? ` · ${d}` : ''}`, (w, d) => `负责人：${w}${d ? ` · ${d}` : ''}`],
  ownersFrom: [(w, f) => `${w} (inherited from ${f})`, (w, f) => `${w}（继承自 ${f}）`],
  ownersSeparator: ['; ', '；'],
  accessMenu: ['Owners and permissions…', '负责人与权限…'],
  team: ['Team', '团队'],
  teamTip: ['Shared team setting synced across members.', '团队共享设置，各成员保持一致。'],
  teamIntro: [(m) => `Team settings · managed by ${m || 'the maintainers'}. Marked settings sync via Orbit Sync.`, (m) => `团队设置 · 由${m || '维护者'}管理，标有“团队”的设置经 Orbit Sync 同步。`],
  teamMaintainer: ['Team settings: your changes to marked settings sync to everyone via Orbit Sync.', '团队设置：你对标有“团队”的修改会通过 Orbit Sync 同步给所有人。'],
  languageSuite: [(n) => `Follows Orbit Identity: ${n}. Change it in Orbit Identity’s settings.`, (n) => `跟随 Orbit Identity：${n}。请在 Orbit Identity 设置中修改。`],
  authorIdentity: [(l) => `Recorded as ${l} from Orbit Identity; fallback below applies only when Identity is off.`, (l) => `更改记为 Orbit Identity 的 ${l}；下方名称仅在未启用时生效。`],
  author: ['Your name in the history', '你在历史中的名字'],
  authorDesc: [(id) => `Shown next to changes from this device (defaults to ${id}).`, (id) => `显示在本设备更改旁（默认显示 ${id}）。`],
  switcherTeamExample: ['Orbit Labs today', '今天的 Orbit Labs'],
  historyIntro: ['Stored per device and month in Collaboration/log/explorer (or .split-explorer-history); entries older than 3 months are pruned.', '按设备和月份保存在协作存储或 .split-explorer-history，三个月后清理（命名快照保留）。'],
};

const EXPLAIN = {
  store: [(s) => `${s}: shared collaboration store, always listed in ${s}.`, (s) => `${s}：协作存储目录，始终列在${s}区。`],
  storeFolder: [(s, f) => `${s}, via folder ${f}: shared collaboration store.`, (s, f) => `${s}（跟随 ${f}）：协作存储目录。`],
};

const pick = (i) => ({
  ...Object.fromEntries(Object.entries(PAIRS).map(([k, v]) => [k, v[i]])),
  explain: Object.fromEntries(Object.entries(EXPLAIN).map(([k, v]) => [k, v[i]])),
});

extendStrings({ en: pick(0), zh: pick(1) });

module.exports = { STRINGS };
