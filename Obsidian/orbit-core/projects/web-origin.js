"use strict";

const GITHUB_WEB = "https://github.com";

function webUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
  if (!u.port && /^(www\.)?github\.com$/i.test(u.hostname)) {
    u.protocol = "https:";
    u.hostname = "github.com";
  }
  return u;
}

function webBase(apiBase) {
  const u = webUrl(apiBase);
  return !u || u.origin === "https://api.github.com" ? GITHUB_WEB : u.origin;
}

module.exports = { GITHUB_WEB, webUrl, webBase };
