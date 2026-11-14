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
const { t } = require("../../orbit-core/runtime/i18n");

const SECRET_ID = "orbit-projects-github";
const SOURCES = Object.freeze(["token", "gh", "git"]);
// Keep CLI/credential probes short so macOS Keychain or hung helpers cannot stall Obsidian (V3-19).
const PROCESS_MS = 3000;
const PROBE_BUDGET_MS = 4500;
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
// Runs a program without a shell within `timeoutMs`. Returns `{ ok, stdout, stderr, code, killed }` so callers
// can stop on non-ENOENT failures or timeouts instead of repeating stalled probes across candidate paths.
function run(file, args, { input = null, cwd, env, timeoutMs = PROCESS_MS } = {}) {
  return new Promise(resolve => {
    let child;
    const ms = Math.max(200, Math.min(PROCESS_MS, Number(timeoutMs) || PROCESS_MS));
    try {
      const { execFile } = require("child_process");
      child = execFile(file, args, { cwd, env, timeout: ms, windowsHide: true, maxBuffer: 64 * 1024 }, (error, stdout, stderr) => {
        resolve({
          ok: !error,
          stdout: error ? "" : String(stdout || "").trim(),
          stderr: String(stderr || "").trim(),
          code: error?.code ?? "",
          killed: Boolean(error?.killed),
        });
      });
    } catch (error) { resolve({ ok: false, stdout: "", stderr: "", code: error?.code ?? "", killed: false }); return; }
    child.on?.("error", error => resolve({ ok: false, stdout: "", stderr: "", code: error?.code ?? "", killed: false }));
    if (input !== null) { child.stdin?.on?.("error", () => {}); child.stdin?.end(input); }
  });
}
const isWindows = () => typeof process !== "undefined" && process.platform === "win32";
// Obsidian started from the Dock or Finder has a short PATH, so the usual install places are tried once each after bare name.
function candidates(name, first = "") {
  const raw = [first, name, ...(isWindows() ? [] : [`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, `/usr/bin/${name}`])];
  const seen = new Set();
  return raw.filter(item => item && !seen.has(item) && seen.add(item));
}
async function cliToken(actor = "") {
  const user = String(actor || "").trim();
  const env = { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" };
  const deadline = Date.now() + PROBE_BUDGET_MS;
  for (const file of candidates("gh")) {
    const remaining = deadline - Date.now();
    if (remaining <= 150) break;
    const args = user ? ["auth", "token", "--hostname", "github.com", "--user", user] : ["auth", "token", "--hostname", "github.com"];
    let result = await run(file, args, { env, timeoutMs: remaining });
    if (user && !result.ok && !result.killed && result.code !== "ENOENT" && /unknown flag|unrecognized option/i.test(result.stderr)) {
      const left = deadline - Date.now();
      if (left > 150) result = await run(file, ["auth", "token", "--hostname", "github.com"], { env, timeoutMs: left });
    }
    if (result.ok && plausible(result.stdout)) return result.stdout;
    if (result.code !== "ENOENT") break;
  }
  return null;
}
async function gitToken(gitBinary, cwd, actor = "") {
  const user = String(actor || "").trim();
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "" };
  const deadline = Date.now() + PROBE_BUDGET_MS;
  const inputFor = withUser => `protocol=https\nhost=github.com\n${withUser ? `username=${withUser}\n` : ""}\n`;
  for (const file of candidates("git", gitBinary)) {
    const remaining = deadline - Date.now();
    if (remaining <= 150) break;
    let result = await run(file, ["credential", "fill"], { input: inputFor(user), cwd, env, timeoutMs: remaining });
    let password = result.ok ? /^password=(.*)$/m.exec(result.stdout)?.[1]?.trim() : "";
    if (user && !password && !result.killed && result.code !== "ENOENT") {
      // Fall back once without username= (e.g. generic x-access-token store entries); check() still enforces actor.
      const left = deadline - Date.now();
      if (left > 150) {
        result = await run(file, ["credential", "fill"], { input: inputFor(""), cwd, env, timeoutMs: left });
        password = result.ok ? /^password=(.*)$/m.exec(result.stdout)?.[1]?.trim() : "";
      }
    }
    if (plausible(password)) return password;
    if (result.code !== "ENOENT") break;
  }
  return null;
}

// The connection of this device: state(), connect(), restore(), client(), invalidate(), disconnect(). `options.gitBinary` and
// `options.cwd` are functions (Orbit Sync's Git and the vault folder may change while Obsidian runs).
function createConnection(app, { gitBinary = () => "", cwd = () => undefined, allowLoopbackHttp = () => false, http = undefined, onInvalidate = null } = {}) {
  let token = null, login = "", base = "", source = "", memory = null, failed = null;
  const reset = () => { token = null; login = ""; base = ""; source = ""; };
  const norm = value => normalizeBase(value, { allowLoopbackHttp: allowLoopbackHttp() });
  const invalidate = (message = "", code = "auth") => {
    if (!token && !source) return;
    const prevSource = source, prevBase = base;
    reset();
    failed = { source: prevSource, base: prevBase, at: Date.now(), message: message || t("GitHub rejected the token. Reconnect your account."), code };
    try { onInvalidate?.({ source: prevSource, base: prevBase, code, message: failed.message }); } catch {}
  };
  // Reads the token of `wanted` for `apiBase`, or throws a message the member can act on.
  async function tokenOf(wanted, apiBase, pasted, actor) {
    if (!SOURCES.includes(wanted)) throw new Error(t("Choose how to connect to GitHub."));
    if (wanted !== "token" && !isGitHubCom(apiBase)) throw new Error(t("The GitHub CLI and the Git credential work only with github.com. Paste a token for {host}.", { host: new URL(apiBase).host }));
    if (wanted === "token") {
      if (pasted !== undefined) { const value = String(pasted || "").trim(); if (!plausible(value)) throw new Error(t("Paste a GitHub token.")); return value; }
      const saved = readSecret(app) || memory;
      if (!saved || saved.base !== apiBase) throw new Error(t("No token is saved for {host}. Connect GitHub again.", { host: new URL(apiBase).host }));
      return saved.token;
    }
    const value = wanted === "gh" ? await cliToken(actor) : await gitToken(gitBinary(), cwd(), actor);
    if (!value) throw new Error(wanted === "gh" ? t("The GitHub CLI gave no token. Run gh auth login in a terminal first.") : t("Git has no saved credential for github.com."));
    return value;
  }
  // GET /user must succeed; when `actor` is set or `requireActor` is true, it must match `actor`. Returns the viewer's login.
  async function check(value, apiBase, actor, request, requireActor = true) {
    if (requireActor && !actor) {
      const err = new Error(t("Orbit Identity must identify your account before connecting to GitHub."));
      err.code = "identity-required";
      throw err;
    }
    const viewer = String((await createClient({ request: request || http, allowLoopbackHttp: allowLoopbackHttp(), apiBase, token: value }).viewer())?.login || "");
    if (!viewer || (actor && viewer.toLowerCase() !== String(actor).toLowerCase())) {
      throw new Error(t("This GitHub account is @{viewer}, but you are @{actor} in the vault. Connect with your own account.", { viewer: viewer || "?", actor: actor || "?" }));
    }
    return viewer;
  }
  return {
    SECRET_ID,
    state: () => ({ source, login, base, connected: Boolean(token) }),
    // Whether `wanted` can work for `apiBase` without asking anything (a quick, local answer for api.connected()).
    usable(wanted, apiBase) {
      const at = norm(apiBase);
      if (!at || !SOURCES.includes(wanted)) return false;
      if (token && base === at && source === wanted) return true;
      if (failed && failed.source === wanted && failed.base === at && Date.now() - failed.at < RETRY_MS) return false;
      if (wanted === "token") { const saved = readSecret(app) || memory; return Boolean(saved && saved.base === at); }
      return isGitHubCom(at);
    },
    // The member chose a source in "Connect GitHub…" (or an agent-free test passes one): read its token, check the viewer,
    // keep a pasted token. Returns { login, kept } where kept says whether a pasted token outlives the session.
    async connect({ source: wanted, token: pasted, apiBase, actor, request, requireActor = true }) {
      const at = norm(apiBase);
      if (!at) throw new Error(t("The GitHub API address is not valid."));
      const value = await tokenOf(wanted, at, wanted === "token" ? pasted ?? "" : undefined, actor);
      const viewer = await check(value, at, actor, request, requireActor);
      let kept = true;
      if (wanted === "token") { kept = writeSecret(app, { base: at, token: value }); memory = kept ? null : { base: at, token: value }; }
      else if (source === "token") { writeSecret(app, null); memory = null; }
      token = value; login = viewer; base = at; source = wanted; failed = null;
      return { login: viewer, kept };
    },
    // The saved choice at the first use in a session. `force: true` busts the in-memory session token and re-verifies.
    // Returns the login, or null when it cannot be used (`problem()` says why).
    async restore({ source: wanted, apiBase, actor, request, force = false, requireActor = true }) {
      const at = norm(apiBase);
      if (!force && token && base === at && source === wanted && (!actor ? !requireActor : login.toLowerCase() === String(actor).toLowerCase())) return login;
      reset();
      if (!at || !wanted) return null;
      if (!force && failed && failed.source === wanted && failed.base === at && Date.now() - failed.at < RETRY_MS) return null;
      try {
        if (requireActor && !actor) {
          const err = new Error(t("Orbit Identity must identify your account before connecting to GitHub."));
          err.code = "identity-required";
          throw err;
        }
        const value = await tokenOf(wanted, at, undefined, actor);
        login = await check(value, at, actor, request, requireActor); token = value; base = at; source = wanted; failed = null;
        return login;
      } catch (error) {
        reset();
        failed = { source: wanted, base: at, at: Date.now(), message: error?.message || t("GitHub could not be reached."), code: error?.code || "" };
        return null;
      }
    },
    // Why the last restore failed: { message, code }, or null.
    problem: () => (failed ? { message: failed.message, code: failed.code } : null),
    // Drops a live token after HTTP 401 so connected() immediately reflects disconnection.
    invalidate,
    // A client that carries the token, or null while not connected.
    client({ request, cache, onFetch } = {}) {
      const transport = request || http;
      return token
        ? createClient({
            request: transport,
            allowLoopbackHttp: allowLoopbackHttp(),
            apiBase: base,
            token,
            cache,
            onFetch,
            onAuthError: error => invalidate(error?.message || "", "auth"),
          })
        : null;
    },
    disconnect() { if (source === "token" || readSecret(app)) writeSecret(app, null); memory = null; failed = null; reset(); },
  };
}

// Explicit confirmation before storing or sending a GitHub token to a custom (non-api.github.com) host (V3-21).
function confirmApiHost(app, targetBase) {
  let host = "";
  try { host = new URL(String(targetBase || "")).host; } catch { return Promise.resolve(false); }
  if (!host || isGitHubCom(targetBase)) return Promise.resolve(true);
  const { Modal } = require("obsidian");
  const kit = require("../../orbit-core/collab/ui-kit");
  return new Promise(resolve => {
    let settled = false;
    const finish = answer => { if (!settled) { settled = true; resolve(answer); } };
    class HostConfirmModal extends Modal {
      onOpen() {
        this.modalEl.classList.add("orbit-ui-modal", "mod-narrow");
        this.titleEl.setText(t("Confirm GitHub API server"));
        this.contentEl.createEl("p", {
          cls: "setting-item-description",
          text: t("Your GitHub token will be sent to {host} instead of api.github.com. Only continue if you trust this server.", { host }),
        });
        const actions = this.contentEl.createDiv({ cls: "orbit-ui-modal-footer" });
        actions.createSpan({ cls: "orbit-ui-spacer" });
        kit.button(actions, { label: t("Cancel"), variant: "quiet", onClick: () => { finish(false); this.close(); } });
        const ok = kit.button(actions, { label: t("Confirm server"), variant: "primary", onClick: () => { finish(true); this.close(); } });
        ok.dataset.action = "confirm";
      }
      onClose() { this.contentEl.empty(); finish(false); }
    }
    new HostConfirmModal(app).open();
  });
}

// "Connect GitHub…": the three sources, explained. `onConnect({ source, token })` does the work and may throw; the
// dialog shows the message and stays open.
function openConnectDialog(app, { apiBase, onConnect }) {
  const { Modal, Notice, Setting } = require("obsidian");
  const kit = require("../../orbit-core/collab/ui-kit");
  const github = isGitHubCom(apiBase);
  const host = (() => { try { return new URL(apiBase).host; } catch { return String(apiBase || ""); } })();
  class ConnectModal extends Modal {
    onOpen() {
      this.modalEl.classList.add("orbit-ui-modal", "mod-narrow", "orbit-projects-connect");
      this.titleEl.setText(t("Connect GitHub"));
      const el = this.contentEl;
      el.createEl("p", { cls: "setting-item-description", text: t("Orbit Projects reads issues and pull requests and posts your reviews with your own GitHub account. The token stays on this device and is sent only to {host}.", { host }) });
      if (!github) {
        el.createDiv({ cls: "orbit-ui-banner", attr: { "data-tone": "warning" }, text: t("Custom server active: tokens pasted here will be sent to {host}.", { host }) });
      }
      let pasted = "";
      const status = el.createDiv({ cls: "orbit-projects-connect-status" });
      // The kit's loading state on the button that is checking; the dialog stays open on a refusal.
      const attempt = async (source, button) => {
        if (source === "token" && !github) {
          const ok = await confirmApiHost(app, apiBase);
          if (!ok) return;
        }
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

module.exports = { SECRET_ID, SOURCES, createConnection, confirmApiHost, openConnectDialog };
