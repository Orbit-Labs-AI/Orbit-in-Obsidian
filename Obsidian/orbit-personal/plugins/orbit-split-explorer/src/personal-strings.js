'use strict';
const { STRINGS, extendStrings, getT, isChinese, setLanguage } = require('../../../../orbit-core/split-explorer/strings-core');
const { place } = require('../../../core/store-layout');

const E = place('explorer'), PERSONAL_STRINGS = { en: {}, zh: {} };
const PERSONAL_SWITCHER_EXAMPLES = {
  en: [['Projects = folder-kanban', 'Folder + icon'], ['(blank line)', 'Middle pane'], ['Resources', 'Default icon']],
  zh: [['项目 = folder-kanban', '文件夹与图标'], ['（空行）', '开始中栏'], ['资料', '默认图标']],
};
for (const [k, e, z] of [
  ['reviewButton', n => (n ? `To review: ${n}` : 'To review'), n => (n ? `待审阅：${n}` : '待审阅')],
  ['reviewCommand', 'Show the pages waiting for my review', '显示待我审阅的页面'],
  ['reviewList', 'Pages to review', '待审阅'],
  ['reviewEmpty', 'No pages to review.', '无待审阅页面。'],
  ['reviewBack', 'Back', '返回'],
  ['reviewRevised', 'Revised', '已修改'],
  ['reviewStep', { approved: 'Approve', 'changes-requested': 'Request changes' }, { approved: '通过', 'changes-requested': '需修改' }],
  ['reviewStepFailed', p => `Review failed: ${p}`, p => `审阅失败：${p}`],
  ['bindRepo', 'Bind GitHub repository…', '绑定 GitHub 仓库…'],
  ['editRepoBinding', 'Edit repository binding…', '编辑仓库绑定…'],
  ['projectMenu', 'Open project workspace', '打开项目工作区'],
  ['archiveSafely', 'Archive safely…', '安全归档…'],
  ['archiveSafelyFailed', m => (m ? `Archive failed: ${m}` : 'Archive failed.'), m => (m ? `归档失败：${m}` : '归档失败。')],
  ['archivedSafely', n => `Archived ${n} ${n === 1 ? 'file' : 'files'}.`, n => `已归档 ${n} 个文件。`],
  ['archiveLeft', ps => `Not archived: ${ps}`, ps => `未能归档：${ps}`],
  ['languageService', n => `Orbit Personal: ${n}`, n => `跟随 Orbit：${n}`],
  ['explain', { store: s => `${s}: Orbit data.`, storeFolder: (s, f) => `${s}: ${f}.` }, { store: s => `${s}：Orbit 数据。`, storeFolder: (s, f) => `${s}：${f}。` }],
  ['historyIntro', `In ${E}, kept 24m.`, `记于 ${E}，保留 24 月。`],
]) { PERSONAL_STRINGS.en[k] = e; PERSONAL_STRINGS.zh[k] = z; }
extendStrings(PERSONAL_STRINGS);
const T = new Proxy({}, { get: (_, k) => getT()[k] });

module.exports = { PERSONAL_STRINGS, PERSONAL_SWITCHER_EXAMPLES, STRINGS, T, getT, isChinese, setLanguage };
