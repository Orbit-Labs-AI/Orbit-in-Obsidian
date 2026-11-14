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
