"use strict";
const { execFile, spawn } = require("node:child_process");
const SECRET_KEY = "orbit-projects-token";
const SAFE_HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i;
const isSafeHost = host => typeof host === "string" && SAFE_HOST.test(host) && !host.includes("..");
const safeEnv = () => ({
  ...process.env,
  GIT_TERMINAL_PROMPT: "0",
  GCM_INTERACTIVE: "never",
  GIT_ASKPASS: "",
  SSH_ASKPASS: "",
  GH_PROMPT_DISABLED: "1",
  NO_COLOR: "1",
});
const isToken = value => /^\S{1,1024}$/.test(value);
const isMissing = error => error?.code === "ENOENT";
function programsOf(name) {
  const { HOME, LOCALAPPDATA } = process.env;
  const usual = process.platform !== "win32"
    ? [HOME && `${HOME}/.local/bin/${name}`, `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, `/usr/bin/${name}`]
    : name === "gh"
      ? ["C:\\Program Files\\GitHub CLI\\gh.exe", LOCALAPPDATA && `${LOCALAPPDATA}\\Programs\\GitHub CLI\\gh.exe`]
      : ["C:\\Program Files\\Git\\cmd\\git.exe"];
  return [name, ...usual.filter(Boolean)];
}
async function firstAnswer(name, ask) {
  for (const program of programsOf(name)) {
    const { token = "", missing = false } = await ask(program);
    if (!missing) return isToken(token) ? token : "";
  }
  return "";
}
function runGhToken(host = "github.com", execImpl = execFile) {
  if (!isSafeHost(host)) return Promise.resolve("");
  return firstAnswer("gh", program => new Promise(resolve => {
    try {
      execImpl(program, ["auth", "token", "--hostname", host.toLowerCase()], { env: safeEnv(), timeout: 5000, windowsHide: true },
        (err, out) => resolve(err ? { missing: isMissing(err) } : { token: String(out || "").trim() }));
    } catch (error) { resolve({ missing: isMissing(error) }); }
  }));
}
function runGitCredential(host = "github.com", spawnImpl = spawn) {
  if (!isSafeHost(host)) return Promise.resolve("");
  return firstAnswer("git", program => new Promise(resolve => {
    let timer = null;
    const done = answer => {
      clearTimeout(timer);
      resolve(answer);
    };
    try {
      const child = spawnImpl(program, ["credential", "fill"], { env: safeEnv(), stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
      let out = "";
      timer = setTimeout(() => {
        try { child.kill(); } catch {}
        done({});
      }, 5000);
      child.stdout?.on("data", chunk => { out += String(chunk); });
      child.on("error", error => done({ missing: isMissing(error) }));
      child.on("close", code => done({ token: code === 0 ? /^password=(.+)$/m.exec(out)?.[1]?.trim() : "" }));
      child.stdin?.on?.("error", () => {});
      child.stdin?.end?.(`protocol=https\nhost=${host.toLowerCase()}\n\n`);
    } catch (error) { done({ missing: isMissing(error) }); }
  }));
}
async function readSecretToken(app) {
  try {
    const v = await app?.secretStorage?.getSecret?.(SECRET_KEY);
    return typeof v === "string" ? v.trim() : "";
  } catch {
    return "";
  }
}
async function saveSecretToken(app, token) {
  if (typeof app?.secretStorage?.setSecret !== "function") return false;
  await app.secretStorage.setSecret(SECRET_KEY, String(token || "").trim());
  return true;
}
async function resolveAuth(app, { host = "github.com", execImpl = execFile, spawnImpl = spawn } = {}) {
  if (!isSafeHost(host)) return { token: "", source: "none", host: "" };
  const cleanHost = host.toLowerCase();
  const gh = await runGhToken(cleanHost, execImpl);
  if (gh) return { token: gh, source: "gh", host: cleanHost };
  const git = await runGitCredential(cleanHost, spawnImpl);
  if (git) return { token: git, source: "git", host: cleanHost };
  const sec = await readSecretToken(app);
  if (sec) return { token: sec, source: "secret", host: cleanHost };
  return { token: "", source: "none", host: cleanHost };
}
module.exports = {
  SECRET_KEY,
  SAFE_HOST,
  isSafeHost,
  runGhToken,
  runGitCredential,
  readSecretToken,
  saveSecretToken,
  resolveAuth,
};
