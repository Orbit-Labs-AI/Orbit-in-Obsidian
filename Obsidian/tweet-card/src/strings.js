'use strict';

const { moment } = require('obsidian');

const PAIRS = {
  viewOnX: ['View on X', '在 X 查看'],
  openOnX: ['Open on X', '在 X 打开'],
  replyingTo: ['Replying to', '回复'],
  showMore: ['Show more', '展开'],
  verified: ['Verified', '认证账号'],
  play: ['Play video', '播放视频'],
  replies: ['Replies', '回复'],
  likes: ['Likes', '喜欢'],
  unavailable: ['Post unavailable.', '帖子不可用。'],
  failed: ['Could not load post.', '暂时无法加载。'],
  retry: ['Retry', '重试'],
  sensitive: ['Sensitive — click to view', '敏感内容，点击查看'],
  votes: ['{0} votes', '{0} 票'],
  final: ['Final', '最终结果'],
  article: ['Article', '文章'],
  communityNote: ['Readers added context', '读者补充背景'],
  edited: ['Edited', '已编辑'],
  newerVersion: ['Newer version available.', '有更新版本。'],
  quoteUnavailable: ['Quoted post unavailable.', '引用帖子不可用。'],
  refresh: ['Refresh cards in this note', '刷新当前笔记的卡片'],
  sample: ['Sample post', '示例帖子'],
  sampleText: ['Preview of your card settings.', '当前设置的卡片预览。'],
  display: ['Display', '显示'],
  content: ['Content', '内容'],
  data: ['Data', '数据'],
  livePreview: ['Live Preview', '实时预览'],
  livePreviewDesc: ['Show cards while editing.', '编辑时显示卡片。'],
  readingView: ['Reading view', '阅读视图'],
  readingViewDesc: ['Also embeds, callouts and previews.', '含嵌入、标注与悬停预览。'],
  namedLinks: ['Named links', '带文字链接'],
  namedLinksDesc: ['Turn standalone [text](post) into cards.', '单独成行的 [文字](帖子) 显示为卡片。'],
  skipArchive: ['Skip Archive', '跳过归档'],
  skipArchiveDesc: ['Skip Archive and excluded files.', '跳过 Archive 与排除文件。'],
  width: ['Card width', '卡片宽度'],
  widthDesc: ['Default {0}px. Drag edges to resize.', '默认 {0}px，拖动边缘可调。'],
  mediaHeight: ['Media max height', '媒体最大高度'],
  mediaHeightDesc: ['Default {0}px.', '默认 {0}px。'],
  align: ['Alignment', '对齐'],
  alignLeft: ['Left', '左对齐'],
  alignCenter: ['Center', '居中'],
  scheme: ['Colours', '配色'],
  schemeAuto: ['Follow theme', '跟随主题'],
  schemeLight: ['Light', '浅色'],
  schemeDark: ['Dark', '深色'],
  density: ['Density', '密度'],
  comfortable: ['Comfortable', '舒适'],
  compact: ['Compact', '紧凑'],
  language: ['Language', '语言'],
  languageDesc: ['Card and settings language.', '界面与卡片语言。'],
  languageAuto: ['Follow Obsidian', '跟随 Obsidian'],
  languageSuite: ['Follows Orbit Identity: {0}.', '跟随 Orbit Identity：{0}。'],
  team: ['Team', '团队'],
  teamTip: ['Shared across the team.', '团队共享。'],
  teamIntro: ['Managed by {0} via Orbit Sync.', '由 {0} 通过 Orbit Sync 管理。'],
  teamMaintainer: ['Maintainer changes sync via Orbit Sync.', '维护者修改自动同步。'],
  dateStyle: ['Date', '日期'],
  dateTime: ['Date & time', '日期与时间'],
  dateOnly: ['Date only', '仅日期'],
  showMedia: ['Photos & videos', '图片与视频'],
  playInline: ['Play inline', '卡内播放'],
  playInlineDesc: ['When off, opens on X.', '关闭后在 X 打开。'],
  blurSensitive: ['Blur sensitive', '模糊敏感内容'],
  showQuotes: ['Quoted posts', '引用帖子'],
  showPreviews: ['Previews, polls & articles', '预览、投票与文章'],
  showNotes: ['Community Notes', '社区笔记'],
  showReplyTo: ['Reply context', '回复对象'],
  showReplyToDesc: ['Replying to line.', '回复行。'],
  showMetrics: ['Counts', '互动数'],
  refreshHours: ['Refresh interval', '刷新间隔'],
  refreshHoursDesc: ['Hours before refresh (default {0}).', '后台刷新小时数（默认 {0}）。'],
  cacheSize: ['Cached cards limit', '缓存上限'],
  cacheSizeDesc: ['Saved in cache.json (default {0}).', '存于 cache.json（默认 {0}）。'],
  cached: ['Cached cards: {0}', '已缓存：{0}'],
  cachedDesc: ['Clear device cache.', '清除本机缓存。'],
  clear: ['Clear', '清除'],
  reset: ['Reset settings', '恢复默认'],
  resetDesc: ['Restore defaults.', '恢复全部默认项。'],
  resetButton: ['Reset', '恢复'],
  pasteLinks: ['Short links on paste', '粘贴短链接'],
  pasteLinksDesc: ['Paste URL as short link or card on empty line.', '粘贴网址生成短链，空行生成卡片。'],
  offline: ['Offline mode', '离线模式'],
  offlineDesc: ['Use cache only.', '仅显示缓存。'],
  offlineCard: ['Network requests are off.', '已关闭网络请求。'],
  linkUnavailable: ['Page unavailable.', '页面不可用。'],
  linkFailed: ['Could not load link.', '无法加载链接。'],
  connectGitHub: ['Connect GitHub for details', '连接 GitHub 查看详情'],
  linkRefused: ['Blocked: private or reserved address (e.g. fake-IP DNS).', '已拒绝：私有或保留地址（如 fake-IP DNS）。'],
  rulesLoading: ['Editing rules are not ready, so the note stays unchanged.', '编辑权限尚未确认，笔记未改动。'],
  accountUnknown: ['Orbit Identity has not identified your GitHub account.', 'Orbit Identity 尚未识别你的 GitHub 账号。'],
  showAsLink: ['Show as link', '显示为链接'],
  copyLink: ['Copy link', '复制链接'],
  openInBrowser: ['Open in browser', '浏览器打开'],
  cardMenu: ['Card menu', '卡片菜单'],
  toggleLine: ['Toggle line card / link', '切换卡片 / 链接'],
  lineMenu: ['Open line card menu', '打开卡片菜单'],
  wider: ['Wider', '加宽'],
  narrower: ['Narrower', '变窄'],
  defaultWidth: ['Default width', '默认宽度'],
  lineNotFound: ['Link line not found.', '未找到链接行。'],
  noteChanged: ['Note changed; try again.', '笔记已变动，请重试。'],
  noEditRight: ['Cannot edit this page.| Owners: {0}.', '无编辑权限。|负责人：{0}。'],
  ghOpen: ['Open', '开放'],
  ghClosed: ['Closed', '已关闭'],
  ghMerged: ['Merged', '已合并'],
  ghDraft: ['Draft', '草稿'],
  ghIssue: ['Issue'],
  ghPull: ['PR'],
  ghCommit: ['Commit', '提交'],
  ghRepo: ['Repo', '仓库'],
  ghStars: ['{0} stars', '{0} 星标'],
};

const compile = (v) => (
  v.includes('|')
    ? (o) => {
      const [base, extra] = v.split('|');
      return o ? base + extra.replace('{0}', o) : base;
    }
    : v.includes('{0}') ? (n) => v.replace('{0}', n) : v
);

const STRINGS = { en: {}, zh: {} };
for (const [k, [en, zh]] of Object.entries(PAIRS)) {
  STRINGS.en[k] = compile(en);
  STRINGS.zh[k] = compile(zh ?? en);
}

const lang = { locale: 'en', T: STRINGS.en };

function setLanguage(choice) {
  const locale = choice === 'en' ? 'en' : choice === 'zh' ? 'zh-cn' : (moment?.locale() || 'en');
  lang.locale = locale;
  lang.T = /^zh/i.test(locale) ? STRINGS.zh : STRINGS.en;
}

setLanguage('auto');

module.exports = { STRINGS, lang, setLanguage };
