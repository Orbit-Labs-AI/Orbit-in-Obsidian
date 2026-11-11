'use strict';

// The words on cards and in the settings, in English and Simplified Chinese. `lang` holds the table and the locale in
// use; setLanguage swaps them for every module at once.

const { moment } = require('obsidian');

const STRINGS = {
  en: {
    viewOnX: 'View on X', openOnX: 'Open on X', replyingTo: 'Replying to', showMore: 'Show more',
    verified: 'Verified account', play: 'Play video', replies: 'Replies', likes: 'Likes',
    unavailable: 'This post is unavailable. It may have been deleted or made private.',
    failed: 'Couldn’t load this post right now.', retry: 'Retry',
    sensitive: 'Sensitive content — click to view', votes: (n) => `${n} votes`, final: 'Final results',
    article: 'Article', communityNote: 'Readers added context', edited: 'Edited',
    newerVersion: 'There’s a newer version of this post.', quoteUnavailable: 'This quoted post is unavailable.',
    refresh: 'Refresh cards in this note',
    sample: 'Sample post', sampleText: 'This is how cards look with these settings. Paste an X post link on its own line to get one.',
    display: 'Display', content: 'Content', data: 'Data',
    livePreview: 'Cards in Live Preview', livePreviewDesc: 'Show cards while editing.',
    readingView: 'Cards in Reading view', readingViewDesc: 'Also covers embeds, callouts and hover previews.',
    namedLinks: 'Cards for named links', namedLinksDesc: 'Also turn [text](post link) into a card when it is alone on a line.',
    skipArchive: 'Skip archived notes', skipArchiveDesc: 'No cards and no network requests in a folder named Archive or in Obsidian’s excluded files (Files and links).',
    width: 'Default card width', widthDesc: (n) => `In pixels, for cards without a width of their own: drag a card’s edge to give it one. Narrow panes shrink cards further. Default ${n}.`,
    mediaHeight: 'Media height limit', mediaHeightDesc: (n) => `Taller images and videos are scaled down whole, never cropped. Default ${n}.`,
    align: 'Alignment', alignLeft: 'Left', alignCenter: 'Center',
    scheme: 'Colours', schemeAuto: 'Follow the theme', schemeLight: 'Always light', schemeDark: 'Always dark',
    density: 'Density', comfortable: 'Comfortable', compact: 'Compact',
    language: 'Language', languageDesc: 'Words on cards and in these settings.', languageAuto: 'Follow Obsidian',
    languageSuite: (name) => `Follows Orbit Identity: ${name}. Change it in Orbit Identity’s settings.`,
    team: 'Team', teamTip: 'The team shares this setting: every member gets the same value.',
    teamIntro: (maintainers) => `Team settings · managed by ${maintainers}. Settings marked Team are the same for every member and can only be changed by them; Orbit Sync applies them on this device.`,
    teamMaintainer: 'Team settings: the settings marked Team are the same for every member, and as a maintainer your changes reach everyone through Orbit Sync.',
    dateStyle: 'Date', dateTime: 'Date and time', dateOnly: 'Date only',
    showMedia: 'Photos and videos', playInline: 'Play videos in the card', playInlineDesc: 'When off, clicking a video opens it on X.',
    blurSensitive: 'Blur sensitive media', showQuotes: 'Quoted posts',
    showPreviews: 'Link previews, polls and articles', showNotes: 'Community Notes',
    showReplyTo: 'Reply context', showReplyToDesc: 'The “Replying to @…” line.', showMetrics: 'Reply and like counts',
    refreshHours: 'Refresh counts after', refreshHoursDesc: (n) => `Hours before a cached post is downloaded again in the background. Default ${n}.`,
    cacheSize: 'Cards kept on this device', cacheSizeDesc: (n) => `Saved in the plugin’s cache.json so cards show offline; 0 keeps nothing between sessions. Default ${n}.`,
    cached: (n) => `Cached cards: ${n}`, cachedDesc: 'Remove every cached card from this device.', clear: 'Clear',
    reset: 'Reset settings', resetDesc: 'Restore every option on this page to its default.', resetButton: 'Reset',
    pasteLinks: 'Short links on paste',
    pasteLinksDesc: 'Pasting one URL inserts [short text](URL). On an empty line the link gets the title "card" and shows as a card.',
    offline: 'No network requests on this device', offlineDesc: 'Cards show only what is cached; nothing is fetched.',
    offlineCard: 'Network requests are off on this device.',
    linkUnavailable: 'This page is unavailable. It may have been deleted or made private.',
    linkFailed: 'Couldn’t load this link right now.', connectGitHub: 'Connect GitHub to show details',
    showAsLink: 'Show as link', showAsCard: 'Show as card', copyLink: 'Copy link', openInBrowser: 'Open in browser',
    cardMenu: 'Card menu', toggleLine: 'Show the link on this line as a card / link',
    lineMenu: 'Open the menu of the card on this line',
    wider: 'Wider', narrower: 'Narrower', defaultWidth: 'Default width',
    lineNotFound: 'The line with this link was not found; the note is unchanged.',
    noteChanged: 'The note changed meanwhile, so nothing was saved. Try again.',
    noEditRight: (owners) => (owners ? `You cannot edit this page, so you cannot change its cards. In charge: ${owners}.` : 'You cannot edit this page, so you cannot change its cards.'),
    ghOpen: 'Open', ghClosed: 'Closed', ghMerged: 'Merged', ghDraft: 'Draft',
    ghIssue: 'Issue', ghPull: 'Pull request', ghCommit: 'Commit', ghRepo: 'Repository', ghStars: (n) => `${n} stars`,
  },
  zh: {
    viewOnX: '在 X 上查看', openOnX: '在 X 上打开', replyingTo: '回复', showMore: '显示更多',
    verified: '认证账号', play: '播放视频', replies: '回复', likes: '喜欢',
    unavailable: '此帖子不可用，可能已删除或设为不公开。', failed: '暂时无法加载此帖子。', retry: '重试',
    sensitive: '可能包含敏感内容，点击查看', votes: (n) => `${n} 票`, final: '最终结果',
    article: '文章', communityNote: '读者补充了背景信息', edited: '已编辑',
    newerVersion: '此帖子有更新的版本。', quoteUnavailable: '被引用的帖子不可用。',
    refresh: '刷新当前笔记的卡片',
    sample: '示例帖子', sampleText: '这是卡片在当前设置下的样子。把 X 帖子链接单独粘贴成一行即可生成卡片。',
    display: '显示', content: '内容', data: '数据',
    livePreview: '在实时预览中显示卡片', livePreviewDesc: '编辑时也显示卡片。',
    readingView: '在阅读视图中显示卡片', readingViewDesc: '也包括嵌入、标注块和悬停预览。',
    namedLinks: '为带文字的链接生成卡片', namedLinksDesc: '单独成行的 [文字](帖子链接) 也显示为卡片。',
    skipArchive: '跳过归档笔记', skipArchiveDesc: '名为 Archive 的文件夹和 Obsidian 排除文件（文件与链接）中的笔记不显示卡片，也不发送网络请求。',
    width: '默认卡片宽度', widthDesc: (n) => `未单独调整宽度的卡片使用此宽度（像素）；拖动卡片边缘即可单独调整。窄窗口中会继续缩小。默认 ${n}。`,
    mediaHeight: '图片与视频的最大高度', mediaHeightDesc: (n) => `超出时整体等比缩小，绝不裁切。默认 ${n}。`,
    align: '对齐', alignLeft: '左对齐', alignCenter: '居中',
    scheme: '配色', schemeAuto: '跟随主题', schemeLight: '始终浅色', schemeDark: '始终深色',
    density: '密度', comfortable: '舒适', compact: '紧凑',
    language: '语言', languageDesc: '卡片和本设置页使用的语言。', languageAuto: '跟随 Obsidian',
    languageSuite: (name) => `跟随 Orbit Identity：${name}。请在 Orbit Identity 的设置中修改。`,
    team: '团队', teamTip: '这是团队共享的设置：每位成员的值都相同。',
    teamIntro: (maintainers) => `团队设置 · 由 ${maintainers} 统一管理。标有“团队”的设置对每位成员都相同，只能由维护者修改，Orbit Sync 会把它们应用到本设备。`,
    teamMaintainer: '团队设置：标有“团队”的设置对每位成员都相同。你是维护者，你的修改会通过 Orbit Sync 同步给所有人。',
    dateStyle: '日期', dateTime: '日期和时间', dateOnly: '仅日期',
    showMedia: '图片和视频', playInline: '在卡片内播放视频', playInlineDesc: '关闭后，点击视频会在 X 上打开。',
    blurSensitive: '模糊敏感内容', showQuotes: '引用的帖子',
    showPreviews: '链接预览、投票和文章', showNotes: '社区笔记',
    showReplyTo: '回复对象', showReplyToDesc: '“回复 @…”这一行。', showMetrics: '回复数和喜欢数',
    refreshHours: '数字刷新间隔', refreshHoursDesc: (n) => `缓存的帖子超过这么多小时后会在后台重新下载。默认 ${n}。`,
    cacheSize: '本机保留的卡片数', cacheSizeDesc: (n) => `保存在插件的 cache.json 中，离线时也能显示；设为 0 则不跨会话保留。默认 ${n}。`,
    cached: (n) => `已缓存卡片：${n}`, cachedDesc: '从本设备删除所有缓存的卡片。', clear: '清除',
    reset: '恢复默认设置', resetDesc: '把本页所有选项恢复为默认值。', resetButton: '恢复',
    pasteLinks: '粘贴时生成短链接',
    pasteLinksDesc: '粘贴单个网址时插入 [简短文字](网址)。在空行粘贴时，链接带上标题 "card"，显示为卡片。',
    offline: '本设备不发送网络请求', offlineDesc: '卡片只显示已缓存的内容，不再联网获取。',
    offlineCard: '本设备已关闭网络请求。',
    linkUnavailable: '此页面不可用，可能已删除或设为不公开。',
    linkFailed: '暂时无法加载此链接。', connectGitHub: '连接 GitHub 后显示详情',
    showAsLink: '显示为链接', showAsCard: '显示为卡片', copyLink: '复制链接', openInBrowser: '在浏览器打开',
    cardMenu: '卡片菜单', toggleLine: '把当前行的链接显示为卡片 / 链接',
    lineMenu: '打开当前行卡片的菜单',
    wider: '加宽', narrower: '变窄', defaultWidth: '恢复默认宽度',
    lineNotFound: '找不到这个链接所在的行，笔记未改动。',
    noteChanged: '笔记刚刚有改动，本次未保存，请再试一次。',
    noEditRight: (owners) => (owners ? `你没有这个页面的编辑权限，不能改动卡片。负责人：${owners}。` : '你没有这个页面的编辑权限，不能改动卡片。'),
    ghOpen: '开放', ghClosed: '已关闭', ghMerged: '已合并', ghDraft: '草稿',
    ghIssue: 'Issue', ghPull: 'PR', ghCommit: '提交', ghRepo: '仓库', ghStars: (n) => `${n} 星标`,
  },
};

const lang = { locale: 'en', T: STRINGS.en };

function setLanguage(choice) {
  const appLocale = moment?.locale() || 'en';
  const locale = choice === 'en' ? 'en' : choice === 'zh' ? 'zh-cn' : appLocale;
  try {
    new Intl.NumberFormat(locale);
    lang.locale = locale;
  } catch (_) {
    lang.locale = 'en';
  }
  lang.T = /^zh/i.test(lang.locale) ? STRINGS.zh : STRINGS.en;
}

setLanguage('auto');

module.exports = { STRINGS, lang, setLanguage };
