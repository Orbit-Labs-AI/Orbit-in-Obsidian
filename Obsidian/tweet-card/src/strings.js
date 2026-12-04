'use strict';

const { moment } = require('obsidian');

const STRINGS = {
  en: {
    viewOnX: 'View on X', openOnX: 'Open on X', replyingTo: 'Replying to', showMore: 'Show more',
    verified: 'Verified', play: 'Play video', replies: 'Replies', likes: 'Likes',
    unavailable: 'Post unavailable.', failed: 'Could not load post.', retry: 'Retry',
    sensitive: 'Sensitive — click to view', votes: (n) => `${n} votes`, final: 'Final',
    article: 'Article', communityNote: 'Readers added context', edited: 'Edited',
    newerVersion: 'Newer version available.', quoteUnavailable: 'Quoted post unavailable.',
    refresh: 'Refresh cards in this note', sample: 'Sample post', sampleText: 'Preview of your card settings.',
    display: 'Display', content: 'Content', data: 'Data',
    livePreview: 'Live Preview', livePreviewDesc: 'Show cards while editing.',
    readingView: 'Reading view', readingViewDesc: 'Also embeds, callouts and previews.',
    namedLinks: 'Named links', namedLinksDesc: 'Turn standalone [text](post) into cards.',
    skipArchive: 'Skip Archive', skipArchiveDesc: 'Skip Archive and excluded files.',
    width: 'Card width', widthDesc: (n) => `Default ${n}px. Drag edges to resize.`,
    mediaHeight: 'Media max height', mediaHeightDesc: (n) => `Default ${n}px.`,
    align: 'Alignment', alignLeft: 'Left', alignCenter: 'Center',
    scheme: 'Colours', schemeAuto: 'Follow theme', schemeLight: 'Light', schemeDark: 'Dark',
    density: 'Density', comfortable: 'Comfortable', compact: 'Compact',
    language: 'Language', languageDesc: 'Card and settings language.', languageAuto: 'Follow Obsidian',
    languageSuite: (n) => `Follows Orbit Identity: ${n}.`,
    team: 'Team', teamTip: 'Shared across the team.',
    teamIntro: (m) => `Managed by ${m} via Orbit Sync.`, teamMaintainer: 'Maintainer changes sync via Orbit Sync.',
    dateStyle: 'Date', dateTime: 'Date & time', dateOnly: 'Date only',
    showMedia: 'Photos & videos', playInline: 'Play inline', playInlineDesc: 'When off, opens on X.',
    blurSensitive: 'Blur sensitive', showQuotes: 'Quoted posts', showPreviews: 'Previews, polls & articles',
    showNotes: 'Community Notes', showReplyTo: 'Reply context', showReplyToDesc: 'Replying to line.', showMetrics: 'Counts',
    refreshHours: 'Refresh interval', refreshHoursDesc: (n) => `Hours before refresh (default ${n}).`,
    cacheSize: 'Cached cards limit', cacheSizeDesc: (n) => `Saved in cache.json (default ${n}).`,
    cached: (n) => `Cached cards: ${n}`, cachedDesc: 'Clear device cache.', clear: 'Clear',
    reset: 'Reset settings', resetDesc: 'Restore defaults.', resetButton: 'Reset',
    pasteLinks: 'Short links on paste', pasteLinksDesc: 'Paste URL as short link or card on empty line.',
    offline: 'Offline mode', offlineDesc: 'Use cache only.', offlineCard: 'Network requests are off.',
    linkUnavailable: 'Page unavailable.', linkFailed: 'Could not load link.', connectGitHub: 'Connect GitHub for details',
    linkRefused: 'Blocked: private or reserved address (e.g. fake-IP DNS).',
    rulesLoading: 'Editing rules are loading.', accountUnknown: 'Orbit Identity has not identified your GitHub account.',
    showAsLink: 'Show as link', copyLink: 'Copy link', openInBrowser: 'Open in browser',
    cardMenu: 'Card menu', toggleLine: 'Toggle line card / link', lineMenu: 'Open line card menu',
    wider: 'Wider', narrower: 'Narrower', defaultWidth: 'Default width',
    lineNotFound: 'Link line not found.', noteChanged: 'Note changed; try again.',
    noEditRight: (o) => (o ? `Cannot edit this page. Owners: ${o}.` : 'Cannot edit this page.'),
    ghOpen: 'Open', ghClosed: 'Closed', ghMerged: 'Merged', ghDraft: 'Draft',
    ghIssue: 'Issue', ghPull: 'PR', ghCommit: 'Commit', ghRepo: 'Repo', ghStars: (n) => `${n} stars`,
  },
  zh: {
    viewOnX: '在 X 查看', openOnX: '在 X 打开', replyingTo: '回复', showMore: '展开',
    verified: '认证账号', play: '播放视频', replies: '回复', likes: '喜欢',
    unavailable: '帖子不可用。', failed: '暂时无法加载。', retry: '重试',
    sensitive: '敏感内容，点击查看', votes: (n) => `${n} 票`, final: '最终结果',
    article: '文章', communityNote: '读者补充背景', edited: '已编辑',
    newerVersion: '有更新版本。', quoteUnavailable: '引用帖子不可用。',
    refresh: '刷新当前笔记的卡片', sample: '示例帖子', sampleText: '当前设置的卡片预览。',
    display: '显示', content: '内容', data: '数据',
    livePreview: '实时预览', livePreviewDesc: '编辑时显示卡片。',
    readingView: '阅读视图', readingViewDesc: '含嵌入、标注与悬停预览。',
    namedLinks: '带文字链接', namedLinksDesc: '单独成行的 [文字](帖子) 显示为卡片。',
    skipArchive: '跳过归档', skipArchiveDesc: '跳过 Archive 与排除文件。',
    width: '卡片宽度', widthDesc: (n) => `默认 ${n}px，拖动边缘可调。`,
    mediaHeight: '媒体最大高度', mediaHeightDesc: (n) => `默认 ${n}px。`,
    align: '对齐', alignLeft: '左对齐', alignCenter: '居中',
    scheme: '配色', schemeAuto: '跟随主题', schemeLight: '浅色', schemeDark: '深色',
    density: '密度', comfortable: '舒适', compact: '紧凑',
    language: '语言', languageDesc: '界面与卡片语言。', languageAuto: '跟随 Obsidian',
    languageSuite: (n) => `跟随 Orbit Identity：${n}。`,
    team: '团队', teamTip: '团队共享。',
    teamIntro: (m) => `由 ${m} 通过 Orbit Sync 管理。`, teamMaintainer: '维护者修改自动同步。',
    dateStyle: '日期', dateTime: '日期与时间', dateOnly: '仅日期',
    showMedia: '图片与视频', playInline: '卡内播放', playInlineDesc: '关闭后在 X 打开。',
    blurSensitive: '模糊敏感内容', showQuotes: '引用帖子', showPreviews: '预览、投票与文章',
    showNotes: '社区笔记', showReplyTo: '回复对象', showReplyToDesc: '回复行。', showMetrics: '互动数',
    refreshHours: '刷新间隔', refreshHoursDesc: (n) => `后台刷新小时数（默认 ${n}）。`,
    cacheSize: '缓存上限', cacheSizeDesc: (n) => `存于 cache.json（默认 ${n}）。`,
    cached: (n) => `已缓存：${n}`, cachedDesc: '清除本机缓存。', clear: '清除',
    reset: '恢复默认', resetDesc: '恢复全部默认项。', resetButton: '恢复',
    pasteLinks: '粘贴短链接', pasteLinksDesc: '粘贴网址生成短链，空行生成卡片。',
    offline: '离线模式', offlineDesc: '仅显示缓存。', offlineCard: '已关闭网络请求。',
    linkUnavailable: '页面不可用。', linkFailed: '无法加载链接。', connectGitHub: '连接 GitHub 查看详情',
    linkRefused: '已拒绝：私有或保留地址（如 fake-IP DNS）。',
    rulesLoading: '编辑规则加载中。', accountUnknown: 'Orbit Identity 尚未识别你的 GitHub 账号。',
    showAsLink: '显示为链接', copyLink: '复制链接', openInBrowser: '浏览器打开',
    cardMenu: '卡片菜单', toggleLine: '切换卡片 / 链接', lineMenu: '打开卡片菜单',
    wider: '加宽', narrower: '变窄', defaultWidth: '默认宽度',
    lineNotFound: '未找到链接行。', noteChanged: '笔记已变动，请重试。',
    noEditRight: (o) => (o ? `无编辑权限。负责人：${o}。` : '无编辑权限。'),
    ghOpen: '开放', ghClosed: '已关闭', ghMerged: '已合并', ghDraft: '草稿',
    ghIssue: 'Issue', ghPull: 'PR', ghCommit: '提交', ghRepo: '仓库', ghStars: (n) => `${n} 星标`,
  },
};

const lang = { locale: 'en', T: STRINGS.en };

function setLanguage(choice) {
  const locale = choice === 'en' ? 'en' : choice === 'zh' ? 'zh-cn' : (moment?.locale() || 'en');
  lang.locale = locale;
  lang.T = /^zh/i.test(locale) ? STRINGS.zh : STRINGS.en;
}

setLanguage('auto');

module.exports = { STRINGS, lang, setLanguage };
