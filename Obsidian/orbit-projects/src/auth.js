"use strict";
// The member's GitHub connection (Orbit Projects 0.0.1). Nothing is read or sent until the member connects once and
// chooses a source; data.json keeps that choice (`source`), never the token:
//
// - "token": a token the member pasted. It lives in Obsidian's secret storage (app.secretStorage, Obsidian 1.11+) under
//   SECRET_ID, bound to the API base it was pasted for, so a changed team setting never sends it to another server.
//   Without secret storage it lives in memory for this session.
// - "gh": the GitHub CLI's login (`gh auth token`), read again in each session.
// - "git": the Git credential for https://github.com that syncs the vault (`git credential fill`), with prompts off.
//
// A token from the CLI or from Git is sent only to https://api.github.com. Each session checks once that GET /user names
// the member's own login (Identity's actor, without regard to case) before the token is used for anything else. The
// token stays inside this module's closure and the clients it creates: it is never a property of the plugin, never in
// a file other than secret storage, a log, a diagnostics record or an error message.
const { createClient, isGitHubCom, normalizeBase } = require("./github");
const { t } = require("../../orbit-collab-core/i18n");

const SECRET_ID = "orbit-projects-github";
const SOURCES = Object.freeze(["token", "gh", "git"]);
const PROCESS_MS = 10000;
// After a failed check the connection is tried again on the next explicit action, or after this long.
const RETRY_MS = 5 * 60 * 1000;

const plausible = value => typeof value === "string" && value.length >= 8 && value.length <= 1024 && !/[\s\u0000-\u001f\u007f]/.test(value);

function readSecret(app) {
  try {
    const raw = app?.secretStorage?.getSecret?.(SECRET_ID);
    const value = typeof raw === "string" && raw ? JSON.parse(raw) : null;
    return value && typeof value.base === "string" && plausible(value.token) ? value : null;
  } catch { return null; }
}
// Whether the token was kept in secret storage (false: this session only).
// A null value forgets the token (deleteSecret, Obsidian 1.11+; an empty secret where only setSecret exists).
function writeSecret(app, value) {
  try {
    const storage = app?.secretStorage;
    if (!value && typeof storage?.deleteSecret === "function") { storage.deleteSecret(SECRET_ID); return true; }
    if (typeof storage?.setSecret !== "function") return false;
    storage.setSecret(SECRET_ID, value ? JSON.stringify(value) : "");
    return true;
  } catch { return false; }
}
// Runs a program without a shell and returns its trimmed standard output, or "" when it fails, prompts or takes too long.
function run(file, args, { input = null, cwd, env } = {}) {
  return new Promise(resolve => {
    let child;
    try {
      const { execFile } = require("child_process");
      child = execFile(file, args, { cwd, env, timeout: PROCESS_MS, windowsHide: true, maxBuffer: 64 * 1024 }, (error, stdout) => resolve(error ? "" : String(stdout || "").trim()));
    } catch { resolve(""); return; }
    child.on?.("error", () => resolve(""));
    if (input !== null) { child.stdin?.on?.("error", () => {}); child.stdin?.end(input); }
  });
}
const isWindows = () => typeof process !== "undefined" && process.platform === "win32";
// Obsidian started from the Dock or Finder has a short PATH, so the usual install places are tried after the bare name.
const candidates = (name, first = "") => [first, name, ...(isWindows() ? [] : [`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, `/usr/bin/${name}`])].filter(Boolean);
async function cliToken() {
  for (const file of candidates("gh")) {
    const out = await run(file, ["auth", "token", "--hostname", "github.com"], { env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } });
    if (plausible(out)) return out;
  }
  return null;
}
async function gitToken(gitBinary, cwd) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "" };
  for (const file of candidates("git", gitBinary)) {
    const out = await run(file, ["credential", "fill"], { input: "protocol=https\nhost=github.com\n\n", cwd, env });
    const password = /^password=(.*)$/m.exec(out)?.[1]?.trim();
    if (plausible(password)) return password;
  }
  return null;
}

// The connection of this device: state(), connect(), restore(), client(), disconnect(). `options.gitBinary` and
// `options.cwd` are functions (Orbit Sync's Git and the vault folder may change while Obsidian runs).
function createConnection(app, { gitBinary = () => "", cwd = () => undefined } = {}) {
  let token = null, login = "", base = "", source = "", memory = null, failed = null;
  const reset = () => { token = null; login = ""; base = ""; source = ""; };
  // Reads the token of `wanted` for `apiBase`, or throws a message the member can act on.
  async function tokenOf(wanted, apiBase, pasted) {
    if (!SOURCES.includes(wanted)) throw new Error(t("Choose how to connect to GitHub."));
    if (wanted !== "token" && !isGitHubCom(apiBase)) throw new Error(t("The GitHub CLI and the Git credential work only with github.com. Paste a token for {host}.", { host: new URL(apiBase).host }));
    if (wanted === "token") {
      if (pasted !== undefined) { const value = String(pasted || "").trim(); if (!plausible(value)) throw new Error(t("Paste a GitHub token.")); return value; }
      const saved = readSecret(app) || memory;
      if (!saved || saved.base !== apiBase) throw new Error(t("No token is saved for {host}. Connect GitHub again.", { host: new URL(apiBase).host }));
      return saved.token;
    }
    const value = wanted === "gh" ? await cliToken() : await gitToken(gitBinary(), cwd());
    if (!value) throw new Error(wanted === "gh" ? t("The GitHub CLI gave no token. Run gh auth login in a terminal first.") : t("Git has no saved credential for github.com."));
    return value;
  }
  // GET /user must name `actor`. Returns the viewer's login.
  async function check(value, apiBase, actor, request) {
    const viewer = String((await createClient({ request, apiBase, token: value }).viewer())?.login || "");
    if (!viewer || !actor || viewer.toLowerCase() !== String(actor).toLowerCase()) {
      throw new Error(t("This GitHub account is @{viewer}, but you are @{actor} in the vault. Connect with your own account.", { viewer: viewer || "?", actor: actor || "?" }));
    }
    return viewer;
  }
  return {
    SECRET_ID,
    state: () => ({ source, login, base, connected: Boolean(token) }),
    // Whether `wanted` can work for `apiBase` without asking anything (a quick, local answer for api.connected()).
    usable(wanted, apiBase) {
      const at = normalizeBase(apiBase);
      if (!at || !SOURCES.includes(wanted)) return false;
      if (token && base === at && source === wanted) return true;
      if (failed && failed.source === wanted && failed.base === at && Date.now() - failed.at < RETRY_MS) return false;
      if (wanted === "token") { const saved = readSecret(app) || memory; return Boolean(saved && saved.base === at); }
      return isGitHubCom(at);
    },
    // The member chose a source in "Connect GitHub…" (or an agent-free test passes one): read its token, check the viewer,
    // keep a pasted token. Returns { login, kept } where kept says whether a pasted token outlives the session.
    async connect({ source: wanted, token: pasted, apiBase, actor, request }) {
      const at = normalizeBase(apiBase);
      if (!at) throw new Error(t("The GitHub API address is not valid."));
      const value = await tokenOf(wanted, at, wanted === "token" ? pasted ?? "" : undefined);
      const viewer = await check(value, at, actor, request);
      let kept = true;
      if (wanted === "token") { kept = writeSecret(app, { base: at, token: value }); memory = kept ? null : { base: at, token: value }; }
      else if (source === "token") { writeSecret(app, null); memory = null; }
      token = value; login = viewer; base = at; source = wanted; failed = null;
      return { login: viewer, kept };
    },
    // The saved choice at the first use in a session. Returns the login, or null when it cannot be used (`problem()` says why).
    async restore({ source: wanted, apiBase, actor, request, force = false }) {
      const at = normalizeBase(apiBase);
      if (token && base === at && source === wanted && login.toLowerCase() === String(actor || "").toLowerCase()) return login;
      reset();
      if (!at || !wanted) return null;
      if (!force && failed && failed.source === wanted && failed.base === at && Date.now() - failed.at < RETRY_MS) return null;
      try {
        const value = await tokenOf(wanted, at);
        login = await check(value, at, actor, request); token = value; base = at; source = wanted; failed = null;
        return login;
      } catch (error) {
        reset();
        failed = { source: wanted, base: at, at: Date.now(), message: error?.message || t("GitHub could not be reached."), code: error?.code || "" };
        return null;
      }
    },
    // Why the last restore failed: { message, code }, or null.
    problem: () => (failed ? { message: failed.message, code: failed.code } : null),
    // A client that carries the token, or null while not connected.
    client({ request, cache, onFetch }) { return token ? createClient({ request, apiBase: base, token, cache, onFetch }) : null; },
    disconnect() { if (source === "token" || readSecret(app)) writeSecret(app, null); memory = null; failed = null; reset(); },
  };
}

// "Connect GitHub…": the three sources, explained. `onConnect({ source, token })` does the work and may throw; the
// dialog shows the message and stays open.
function openConnectDialog(app, { apiBase, onConnect }) {
  const { Modal, Notice, Setting } = require("obsidian");
  const kit = require("../../orbit-collab-core/ui-kit");
  const github = isGitHubCom(apiBase);
  class ConnectModal extends Modal {
    onOpen() {
      this.modalEl.classList.add("orbit-ui-modal", "mod-narrow", "orbit-projects-connect");
      this.titleEl.setText(t("Connect GitHub"));
      const el = this.contentEl;
      el.createEl("p", { cls: "setting-item-description", text: t("Orbit Projects reads issues and pull requests and posts your reviews with your own GitHub account. The token stays on this device and is sent only to {host}.", { host: new URL(apiBase).host }) });
      let pasted = "";
      const status = el.createDiv({ cls: "orbit-projects-connect-status" });
      // The kit's loading state on the button that is checking; the dialog stays open on a refusal.
      const attempt = async (source, button) => {
        status.textContent = t("Checking with GitHub…"); status.removeAttribute("data-tone");
        button.disabled = true; button.classList.add("is-loading"); button.setAttribute("aria-busy", "true");
        try {
          const result = await onConnect({ source, token: source === "token" ? pasted : undefined });
          this.close();
          new Notice(result.kept === false ? t("Connected as @{login} for this session; Obsidian cannot keep the token.", { login: result.login }) : t("Connected as @{login}.", { login: result.login }));
        } catch (error) {
          status.textContent = error?.message || t("GitHub could not be reached."); status.dataset.tone = "error";
        } finally { button.disabled = false; button.classList.remove("is-loading"); button.removeAttribute("aria-busy"); }
      };
      // One row per source (data-source: token, gh, git) with a kit Connect button; the pasted token is the primary way.
      const row = (source, name, description, variant = "") => {
        const setting = new Setting(el).setName(name).setDesc(description);
        setting.settingEl.dataset.source = source;
        if (source === "token") setting.addText(text => { text.inputEl.type = "password"; text.inputEl.autocomplete = "off"; text.inputEl.dataset.field = "token"; text.setPlaceholder("github_pat_…").onChange(value => { pasted = value; }); });
        const button = kit.button(setting.controlEl, { label: t("Connect"), variant, onClick: () => attempt(source, button) });
        return { setting, button };
      };
      row("token", t("Paste a token"), t("A fine-grained token with read access to issues, pull requests and contents, and write access to pull requests and contents for publishing."), "primary");
      const cli = row("gh", t("Use the GitHub CLI"), t("Uses the account that gh auth login signed in on this computer."));
      const git = row("git", t("Use the Git credential"), t("Uses the github.com credential that Git keeps for syncing this vault. No password prompt opens."));
      if (!github) for (const { setting, button } of [cli, git]) { setting.setDesc(t("Works only with github.com.")); setting.setDisabled?.(true); button.disabled = true; }
    }
    onClose() { this.contentEl.empty(); }
  }
  const modal = new ConnectModal(app);
  modal.open();
  return modal;
}

module.exports = { SECRET_ID, SOURCES, createConnection, openConnectDialog };
