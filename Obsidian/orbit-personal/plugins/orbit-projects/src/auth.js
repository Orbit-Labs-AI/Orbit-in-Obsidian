"use strict";
const { execFile, spawn } = require("node:child_process");
const SECRET_KEY = "orbit-projects-token";
const safeEnv = () => ({ ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" });
function runGhToken(host = "github.com", execImpl = execFile) {
  return new Promise(resolve => {
    try { execImpl("gh", ["auth", "token", "--hostname", host], { env: safeEnv(), timeout: 5000, windowsHide: true }, (err, out) => resolve(!err ? String(out || "").trim() : ""));
    } catch {
      resolve("");
      }
  });
}
function runGitCredential(host = "github.com", spawnImpl = spawn) {
  return new Promise(resolve => {
    try {
      const child = spawnImpl("git", ["credential", "fill"], { env: safeEnv(), stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
      let out = "", settled = false;
      const done = v => { if (!settled) { settled = true; clearTimeout(timer); resolve(v); } };
      const timer = setTimeout(() => { try { child.kill(); } catch {} done(""); }, 5000);
      child.stdout?.on("data", d => { out += String(d); });
      child.on("error", () => done(""));
      child.on("close", code => done(code === 0 ? (/^password=(.+)$/m.exec(out)?.[1]?.trim() || "") : ""));
      child.stdin?.end(`protocol=https\nhost=${host}\n\n`);
    } catch { resolve(""); }
  });
}
async function readSecretToken(app) {
  try {
    const v = await app?.secretStorage?.getSecret?.(SECRET_KEY);
    return typeof v === "string" ? v.trim() : "";
  } catch {
    return "";
  } }
async function saveSecretToken(app, token) {
  if (typeof app?.secretStorage?.setSecret !== "function") return false;
  await app.secretStorage.setSecret(SECRET_KEY, String(token || "").trim());
  return true;
  }
async function resolveAuth(app, { host = "github.com", execImpl = execFile, spawnImpl = spawn } = {}) {
  const gh = await runGhToken(host, execImpl); if (gh) return { token: gh, source: "gh", host };
  const git = await runGitCredential(host, spawnImpl); if (git) return { token: git, source: "git", host };
  const sec = await readSecretToken(app); if (sec) return { token: sec, source: "secret", host };
  return { token: "", source: "none", host };
}
module.exports = { SECRET_KEY, runGhToken, runGitCredential, readSecretToken, saveSecretToken, resolveAuth };
