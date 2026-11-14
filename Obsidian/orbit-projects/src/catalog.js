"use strict";

const { configureI18n, registerCatalogs } = require("../../orbit-core/runtime/i18n");

const LOCAL_CATALOG = Object.freeze({
  "Copy link": "复制链接",
  "Loading…": "正在加载…",
  "The right sidebar is unavailable.": "右侧边栏不可用。",
  "Remove": "移除",
  "Add": "添加",
  "Filter": "筛选",
  "Show {count} more": "再显示 {count} 条",
  "GitHub rejected the token. Reconnect your account.": "GitHub 拒绝了该令牌，请重新连接你的账号。",
  "Orbit Identity must identify your account before connecting to GitHub.": "请先由 Orbit Identity 确认你的账号，再连接 GitHub。",
  "Could not determine the GitHub account for this token.": "无法识别此令牌对应的 GitHub 账号。",
  "Confirm GitHub API server": "确认 GitHub API 服务器",
  "Your GitHub token will be sent to {host} instead of api.github.com. Only continue if you trust this server.": "你的 GitHub 令牌将发送给 {host}，而不是 api.github.com。仅在你信任此服务器时继续。",
  "Confirm server": "确认服务器",
  "Custom server active: tokens pasted here will be sent to {host}.": "当前使用自定义服务器：此处粘贴的令牌将发送给 {host}。",
  "Waiting for Orbit Identity to verify edit permissions on this page.": "正在等待 Orbit Identity 确认此页面的编辑权限。",
  "{base} for github.com. A GitHub Enterprise server needs its own address and a pasted token. Stored locally on this device.": "{base} 对应 github.com；GitHub Enterprise 需填写服务器地址并使用粘贴令牌。该地址仅保存在当前设备。",
  "Waiting for Orbit Identity before editing team bindings.": "正在等待 Orbit Identity 加载完成，之后才能编辑团队项目绑定。",
  "Waiting for Orbit Identity before connecting or publishing.": "正在等待 Orbit Identity 加载完成后再连接 GitHub 或发布。",
  "Waiting for Orbit Identity…": "正在等待 Orbit Identity…",
  "No saved GitHub CLI login or Git credential was found on this device. Sign in with gh auth login, sync with Git over HTTPS, or paste a token.": "此设备未检测到已保存的 GitHub CLI 登录或 Git 凭据。请先在终端运行 gh auth login、使用 HTTPS 同步 Git，或直接粘贴令牌。",
  "If you sync the vault as @{actor} while collaborating on GitHub repositories with @{viewer}, you can authorize @{viewer} on this device only.": "如果你以 @{actor} 同步此团队库，但使用 @{viewer} 协作访问 GitHub 仓库，可仅在当前设备上授权使用 @{viewer}。",
  "Use @{viewer} on this device anyway (cross-account)": "仍使用 @{viewer} 连接此设备（跨账号协作）",
  "Use synced GitHub identity (recommended)": "自动使用当前同步的 GitHub 身份（推荐）",
  "Automatically reuses the local Git credential, GitHub CLI login, or saved token for @{actor} on this device.": "自动复用当前设备上 @{actor} 的本地 Git 凭据、GitHub CLI 登录或已保存令牌。",
  "Automatically reuses your saved token, GitHub CLI login, or Git credential on this device.": "自动复用当前设备上已保存的令牌、GitHub CLI 登录或 Git 凭据。",
  "Connect @{actor}": "连接 @{actor}",
  "Detected local Git/GitHub CLI credentials for @{actor} — click above to enable in one step.": "已检测到本机 @{actor} 的 Git/GitHub CLI 凭据，点击上方按钮即可一键启用。",
  "Detected local Git/GitHub CLI credentials on this device — click above to enable in one step.": "已检测到本机的 Git/GitHub CLI 凭据，点击上方按钮即可一键启用。",
  "GitHub requires single sign-on (SSO) authorization for this organization. Authorize your token or GitHub CLI for SSO first.": "GitHub 要求先为此组织完成单点登录（SSO）授权。请先为你的令牌或 GitHub CLI 完成 SSO 授权。",
  "This GitHub token does not have sufficient permissions for this action. Check its repository and account permissions.": "当前 GitHub 令牌权限不足，无法执行此操作。请检查该令牌的仓库与账号权限范围。",
  "Bind GitHub repository…": "绑定 GitHub 仓库…",
  "Open project workspace": "打开项目工作区",
  "Edit repository binding…": "编辑仓库绑定…",
  "automatic GitHub identity (GitHub CLI)": "同步 GitHub 身份（GitHub CLI）",
  "automatic GitHub identity (Git credential)": "同步 GitHub 身份（Git 凭据）",
  "automatic GitHub identity (saved token)": "同步 GitHub 身份（已保存令牌）",
  "automatic GitHub identity": "同步 GitHub 身份",
  "Edit repository binding": "编辑仓库绑定",
  "Bind GitHub repository": "绑定 GitHub 仓库",
  "Bind a vault folder to a GitHub repository so team members can review pull requests, track issues, and publish pages as pull requests.": "将团队库文件夹绑定到 GitHub 仓库，以便成员审阅拉取请求、跟踪议题并将文档发布为拉取请求。",
  "Relative folder path in the vault (outside Archive and Collaboration).": "库内相对文件夹路径（不可位于 Archive 与 Collaboration 下）。",
  "GitHub repository": "GitHub 仓库",
  "Repository as owner/name (or paste its GitHub URL).": "填写 owner/name 格式的仓库名（或直接粘贴其 GitHub 链接）。",
  "Display name in the project switcher.": "在项目切换器中显示的名称。",
  "Project ID": "项目标识",
  "1 to 40 lowercase letters, digits and hyphens.": "1 至 40 位小写字母、数字或连字符。",
  "Published docs folder (optional)": "发布文档目录（可选）",
  "Leave blank to use docs/human/zh-CN/ or docs/human/en-US/ automatically by page language.": "留空则按页面语言自动发布到 docs/human/zh-CN/ 或 docs/human/en-US/。",
  "Remove binding": "解除绑定",
  "Project binding removed.": "已解除项目绑定。",
  "Bind folder": "绑定文件夹",
  "Another project already uses ID \"{id}\".": "已有其他项目使用了标识“{id}”。",
  "Project binding updated.": "已更新项目绑定。",
  "Bound {folder} to {repo}.": "已将 {folder} 绑定到 {repo}。",
  "Connected as @{login} through {source} (vault identity: @{actor}).": "已通过{source}以 @{login} 连接（团队库身份：@{actor}）。",
  "Bind a vault folder to a GitHub repository so members can review pull requests, track issues, and publish pages.": "将团队库文件夹绑定到 GitHub 仓库，以便成员审阅拉取请求、跟踪议题并发布页面。",
  "Bind a folder…": "绑定文件夹…",
  "Connected to GitHub as @{login} via {source}": "已通过{source}以 @{login} 连接 GitHub",
  "No project folder is bound to a repository yet. Bind a vault folder to its GitHub repository to start reviewing pull requests and tracking issues.": "尚未将任何项目文件夹绑定到仓库。绑定团队库文件夹与 GitHub 仓库后，即可审阅拉取请求与跟踪议题。",
  "Use synced GitHub identity: automatically reuses your Git credential, GitHub CLI login, or saved token on this device.": "自动使用同步身份：直接复用当前设备上的 Git 凭据、GitHub CLI 登录或已保存令牌。",
  "Connect synced account (@{actor})": "一键关联当前同步账号 (@{actor})",
  "Connect automatically": "一键自动连接",
  "Detected local Git/GitHub CLI credentials for @{actor} — click to enable in one step.": "已检测到本机 @{actor} 的 Git/GitHub CLI 凭据，点击一键启用。",
  "Detected local Git/GitHub CLI credentials on this device — click to enable in one step.": "已检测到本机的 Git/GitHub CLI 凭据，点击一键启用。",
  "New issue": "新建议题",
  "New issue on GitHub": "在 GitHub 上新建议题",
});

let catalogsRegistered = false;

function ensureCatalogs() {
  if (catalogsRegistered) return;
  catalogsRegistered = true;
  registerCatalogs([
    require("../../orbit-core/locales/collab/projects"),
    require("../../orbit-core/locales/collab/common"),
    require("../../orbit-core/locales/collab/reviews"),
    require("../../orbit-core/locales/shared/ui-widgets"),
    require("../../orbit-core/locales/shared/ui-dialogs"),
    LOCAL_CATALOG,
  ]);
}

function normalizeLanguageTag(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return "";
  if (raw.startsWith("zh")) return "zh-CN";
  if (raw.startsWith("en")) return "en";
  return "en";
}

function detectObsidianLanguage(app) {
  try {
    const obsidian = require("obsidian");
    if (typeof obsidian?.getLanguage === "function") {
      const resolved = normalizeLanguageTag(obsidian.getLanguage());
      if (resolved) return resolved;
    }
  } catch { /* Pure Node test mode without obsidian. */ }
  try {
    const configLang = app?.vault?.getConfig?.("language");
    const resolved = normalizeLanguageTag(configLang);
    if (resolved) return resolved;
  } catch {}
  try {
    const momentLocale = globalThis.moment?.locale?.();
    const resolved = normalizeLanguageTag(momentLocale);
    if (resolved) return resolved;
  } catch {}
  try {
    const docLang = globalThis.document?.documentElement?.lang;
    const resolved = normalizeLanguageTag(docLang);
    if (resolved) return resolved;
  } catch {}
  return "zh-CN";
}

function resolveLanguage(app) {
  try {
    const idLang = app?.plugins?.plugins?.["orbit-identity"]?.settings?.language;
    const resolved = normalizeLanguageTag(idLang);
    if (resolved) return resolved;
  } catch {}
  return detectObsidianLanguage(app);
}

function initI18n(app) {
  ensureCatalogs();
  configureI18n({ language: () => resolveLanguage(app) });
}

module.exports = {
  LOCAL_CATALOG,
  ensureCatalogs,
  resolveLanguage,
  initI18n,
};
