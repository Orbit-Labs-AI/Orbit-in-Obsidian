import type { CardProviderId, RefusalReason } from "../../../contracts/card.ts";
import type { Language, Words } from "../../../ui/index.ts";

export type ProblemWhy = "gone" | "connect" | "offline" | "error" | RefusalReason;

export const WORDS = {
  viewOnX: ["在 X 查看", "View on X"],
  openOnX: ["在 X 打开", "Open on X"],
  openPage: ["打开页面", "Open page"],
  openLink: ["打开链接", "Open link"],
  replyingTo: ["回复", "Replying to"],
  showMore: ["展开", "Show more"],
  verified: ["认证账号", "Verified"],
  playVideo: ["播放视频", "Play video"],
  replies: ["回复", "Replies"],
  likes: ["喜欢", "Likes"],
  sensitive: ["敏感内容，点击查看", "Sensitive — click to view"],
  votes: ["{count} 票", "{count} votes"],
  final: ["最终结果", "Final"],
  article: ["文章", "Article"],
  communityNote: ["读者补充背景", "Readers added context"],
  edited: ["已编辑", "Edited"],
  newerVersion: ["有更新版本", "Newer version available"],
  quoteUnavailable: ["引用的帖子不可用。", "Quoted post unavailable."],
  mediaOnX: ["在 X 查看图片或视频", "View media on X"],
  gif: ["GIF", "GIF"],
  ghOpen: ["开放", "Open"],
  ghClosed: ["已关闭", "Closed"],
  ghMerged: ["已合并", "Merged"],
  ghDraft: ["草稿", "Draft"],
  ghIssue: ["Issue", "Issue"],
  ghPull: ["PR", "PR"],
  ghCommit: ["提交", "Commit"],
  ghRepo: ["仓库", "Repository"],
  ghStars: ["{count} 星标", "{count} stars"],
  cardMenu: ["卡片菜单", "Card menu"],
  loading: ["正在加载链接卡片…", "Loading link card…"],
  renewing: ["正在更新链接卡片…", "Renewing link card…"],
  pressLoad: ["点按加载预览", "Tap to load preview"],
  pressImage: ["点按显示图片", "Tap to show image"],
  imageFailed: ["图片未能加载", "Image could not be loaded"],
  retry: ["重试", "Retry"],
  connectGitHub: ["连接 GitHub", "Connect GitHub"],
} as const satisfies Readonly<Record<string, Words>>;

export const say = (words: Words, language: Language): string =>
  words[language === "zh" ? 0 : 1];

export function problemMessage(
  why: ProblemWhy,
  opts: { readonly provider: CardProviderId; readonly canConnect: boolean },
): Words {
  switch (why) {
    case "gone":
      return opts.provider === "x"
        ? ["这篇帖子已不可用，可以打开原链接确认。", "This post is no longer available. You can open the original link to check."]
        : ["这个页面已不存在或无法访问，可以打开原链接确认。", "This page is no longer available. You can open the original link to check."];
    case "connect":
      return opts.canConnect
        ? ["这个仓库可能是私有的，或公开访问已达上限。连接 GitHub 后即可加载详情，也可以直接打开原页面。", "This repository may be private or public access reached its limit. Connect GitHub to load details, or open the page directly."]
        : ["私有 GitHub 仓库的卡片仅在电脑端登录 GitHub 后可用，可以直接在浏览器中打开原页面。", "Orbit signs in to GitHub on a computer only. You can open this page directly in your browser."];
    case "offline":
      return ["已暂停联网加载，且本机没有保存这张卡片。点按即可立即加载，或直接打开原链接。", "Online loading is off and no copy is saved on this device. Press to load it now, or open the link directly."];
    case "blocked-url":
      return ["只加载公开的 HTTPS 链接，未发出请求。确认网址是公开的 HTTPS 地址，或直接在浏览器中打开。", "Only public HTTPS links are fetched, so no request was sent. Check that the link is a public HTTPS address, or open it in your browser."];
    case "blocked-address":
      return ["该网址解析到了私有或保留网络地址（例如本地网络或代理的 fake-IP DNS），已拒绝抓取。检查网络或代理设置后重试，或直接打开原链接。", "This link resolved to a private or reserved address (such as a local network or proxy fake-IP DNS), so the fetch was blocked. Check your network or proxy settings and retry, or open the link directly."];
    case "blocked-redirect":
      return ["该网址跳转到了私有或非公开地址，已拒绝抓取。可以直接在浏览器中打开原链接确认。", "This link redirected to a private or non-public address, so the fetch was blocked. You can open the original link in your browser to check."];
    case "excluded-note":
      return ["这篇笔记在已排除或归档范围内，不会联网加载链接卡片。可在设置中调整范围，或直接打开原链接。", "This note is excluded or archived, so link cards are not fetched here. Change that in Settings, or open the link directly."];
    case "error":
      return ["暂时无法加载这张卡片，可以重试或直接打开原链接。", "Could not load this card right now. Try again or open the link directly."];
  }
}
