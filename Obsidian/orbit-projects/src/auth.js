"use strict";
// The member's GitHub connection (Orbit Projects 0.0.1+). Nothing is read or sent until the member connects (or opens
// Projects in a Git-synced team vault where local credentials already exist); device storage and data.json keep only the
// source choice, never the token:
//
// - "auto": probes per-actor secret storage first, then GitHub CLI (`gh auth token --user <actor>`), then Git's HTTPS
//   credential (`git credential fill`) for github.com so team members reuse their vault sync identity in one click.
// - "token": a token the member pasted, kept in Obsidian's secret storage per actor and API base.
// - "gh": the GitHub CLI's login (`gh auth token`), read again in each session.
// - "git": the Git credential for https://github.com that syncs the vault (`git credential fill`), with prompts off.
//
// A token from the CLI or from Git is sent only to https://api.github.com. Each session checks once that GET /user names
// the member's expected login before the token is used for anything else. The token stays inside this module's closure
// and the clients it creates: never on the plugin instance, in vault files, logs, diagnostics or error messages.
const { DEFAULT_BASE, createClient, isGitHubCom, normalizeBase } = require("./github");
const { t } = require("../../orbit-core/runtime/i18n");

const SECRET_ID = "orbit-projects-github";
const SOURCES = Object.freeze(["auto", "token", "gh", "git"]);
// Keep CLI/credential probes short so macOS Keychain or hung helpers cannot stall Obsidian (V3-19).
const PROCESS_MS = 3000;
const PROBE_BUDGET_MS = 4500;
// After a failed check the connection is tried again on the next explicit action, or after this long.
const RETRY_MS = 5 * 60 * 1000;

const plausible = value => typeof value === "string" && value.length >= 8 && value.length <= 1024 && !/[\s\u0000-\u001f\u007f]/.test(value);

class GitHubIdentityMismatchError extends Error {
  constructor(viewer, actor) {
    super(t("This GitHub account is @{viewer}, but you are @{actor} in the vault. Connect with your own account.", {
      viewer: viewer || "?",
      actor: actor || "?",
    }));
    this.name = "GitHubIdentityMismatchError";
    this.code = "actor-mismatch";
    this.viewer = String(viewer || "");
    this.actor = String(actor || "");
  }
}

function secretKeyFor(actor = "") {
  const clean = String(actor || "").trim().toLowerCase();
  return clean ? `${SECRET_ID}:${clean}` : SECRET_ID;
}

function readSecretById(app, id) {
  try {
    const raw = app?.secretStorage?.getSecret?.(id);
    const value = typeof raw === "string" && raw ? JSON.parse(raw) : null;
    return value && typeof value.base === "string" && plausible(value.token) ? { base: value.base, token: value.token, id } : null;
  } catch { return null; }
}

function readSecret(app, actor = "") {
  const key = secretKeyFor(actor);
  if (key !== SECRET_ID) {
    const scoped = readSecretById(app, key);
    if (scoped) return scoped;
  }
  return readSecretById(app, SECRET_ID);
}

function deleteSecretById(app, id) {
  try {
    const storage = app?.secretStorage;
    if (typeof storage?.deleteSecret === "function") { storage.deleteSecret(id); return true; }
    if (typeof storage?.setSecret === "function") { storage.setSecret(id, ""); return true; }
    return false;
  } catch { return false; }
}

// Whether the token was kept in secret storage (false: this session only).
// A null value forgets the actor's token (and legacy unscoped secret when standalone or previously used).
function writeSecret(app, value, actor = "", clearLegacy = false) {
  const key = secretKeyFor(actor);
  if (!value) {
    const okScoped = deleteSecretById(app, key);
    const okLegacy = (key === SECRET_ID || clearLegacy) ? deleteSecretById(app, SECRET_ID) : false;
    return okScoped || okLegacy;
  }
  try {
    const storage = app?.secretStorage;
    if (typeof storage?.setSecret !== "function") return false;
    storage.setSecret(key, JSON.stringify({ base: value.base, token: value.token }));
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

// Obsidian started from the Dock, Finder or Start Menu often has a minimal PATH; check common CLI locations once each.
function candidates(name, first = "") {
  const home = (typeof process !== "undefined" && process.env?.HOME) || "";
  const localAppData = (typeof process !== "undefined" && process.env?.LOCALAPPDATA) || "";
  const extra = isWindows()
    ? (name === "gh"
      ? [
          "C:\\Program Files\\GitHub CLI\\gh.exe",
          "C:\\Program Files (x86)\\GitHub CLI\\gh.exe",
          localAppData ? `${localAppData}\\Programs\\GitHub CLI\\gh.exe` : "",
        ]
      : name === "git"
        ? ["C:\\Program Files\\Git\\cmd\\git.exe", "C:\\Program Files\\Git\\bin\\git.exe"]
        : [])
    : [
        home ? `${home}/.local/bin/${name}` : "",
        `/opt/homebrew/bin/${name}`,
        `/usr/local/bin/${name}`,
        `/usr/bin/${name}`,
      ];
  const raw = [first, name, ...extra];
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
    if (user && !result.ok && !result.killed && result.code !== "ENOENT") {
      // Fall back once without --user (older gh or multi-account desktop signed in under another login; check() verifies GET /user).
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

// The connection of this device: state(), connect(), restore(), client(), invalidate(), disconnect(), probeLocalSources().
function createConnection(app, { gitBinary = () => "", cwd = () => undefined, allowLoopbackHttp = () => false, http = undefined, onInvalidate = null } = {}) {
  let token = null, login = "", base = "", source = "", resolvedSource = "", activeActor = "", activeSecretId = "", failed = null;
  const memoryByActor = new Map();
  const memKey = actor => String(actor || "").trim().toLowerCase() || "__default__";
  const getMemory = actor => memoryByActor.get(memKey(actor)) || (!actor ? null : memoryByActor.get("__default__")) || null;
  const setMemory = (actor, val) => {
    const key = memKey(actor);
    if (val) memoryByActor.set(key, val); else memoryByActor.delete(key);
  };
  const reset = () => { token = null; login = ""; base = ""; source = ""; resolvedSource = ""; activeActor = ""; activeSecretId = ""; };
  const norm = value => normalizeBase(value, { allowLoopbackHttp: allowLoopbackHttp() });
  const invalidate = (message = "", code = "auth") => {
    if (!token && !source) return;
    const prevSource = source, prevBase = base;
    reset();
    failed = { source: prevSource, base: prevBase, at: Date.now(), message: message || t("GitHub rejected the token. Reconnect your account."), code };
    try { onInvalidate?.({ source: prevSource, base: prevBase, code, message: failed.message }); } catch {}
  };

  // GET /user must succeed; when `actor` is set or `requireActor` is true, it must match `expectedActor || actor`.
  async function check(value, apiBase, actor, request, requireActor = true, expectedActor = "") {
    if (requireActor && !actor) {
      const err = new Error(t("Orbit Identity must identify your account before connecting to GitHub."));
      err.code = "identity-required";
      throw err;
    }
    const viewer = String((await createClient({ request: request || http, allowLoopbackHttp: allowLoopbackHttp(), apiBase, token: value }).viewer())?.login || "");
    if (!viewer) {
      const err = new Error(t("Could not determine the GitHub account for this token."));
      err.code = "auth";
      throw err;
    }
    const target = String(expectedActor || actor || "").trim();
    if (target && viewer.toLowerCase() !== target.toLowerCase()) {
      throw new GitHubIdentityMismatchError(viewer, actor || target);
    }
    return viewer;
  }

  // Reads the token of an explicit non-"auto" `wanted` source for `apiBase`, or throws an actionable message.
  async function tokenOf(wanted, apiBase, pasted, actor, expectedActor = "") {
    if (!SOURCES.includes(wanted)) throw new Error(t("Choose how to connect to GitHub."));
    if (wanted !== "token" && !isGitHubCom(apiBase)) throw new Error(t("The GitHub CLI and the Git credential work only with github.com. Paste a token for {host}.", { host: new URL(apiBase).host }));
    if (wanted === "token") {
      if (pasted !== undefined) {
        const value = String(pasted || "").trim();
        if (!plausible(value)) throw new Error(t("Paste a GitHub token."));
        return { value, secretId: secretKeyFor(actor) };
      }
      const saved = readSecret(app, actor) || getMemory(actor);
      if (!saved || saved.base !== apiBase) throw new Error(t("No token is saved for {host}. Connect GitHub again.", { host: new URL(apiBase).host }));
      return { value: saved.token, secretId: saved.id || secretKeyFor(actor) };
    }
    const lookupUser = String(expectedActor || actor || "").trim();
    const value = wanted === "gh" ? await cliToken(lookupUser) : await gitToken(gitBinary(), cwd(), lookupUser);
    if (!value) throw new Error(wanted === "gh" ? t("The GitHub CLI gave no token. Run gh auth login in a terminal first.") : t("Git has no saved credential for github.com."));
    return { value, secretId: "" };
  }

  // Non-blocking multi-source probe for `source: "auto"` on github.com:
  // 1) per-actor secretStorage (then fallback unscoped secretStorage if /user matches), 2) gh auth token --user <actor>, 3) git credential fill.
  async function resolveAuto(apiBase, actor, expectedActor, request, requireActor) {
    if (!isGitHubCom(apiBase)) {
      throw new Error(t("The GitHub CLI and the Git credential work only with github.com. Paste a token for {host}.", { host: new URL(apiBase).host }));
    }
    if (requireActor && !actor) {
      const err = new Error(t("Orbit Identity must identify your account before connecting to GitHub."));
      err.code = "identity-required";
      throw err;
    }
    let mismatchErr = null, otherErr = null;
    const scopedKey = secretKeyFor(actor);
    const savedCandidates = [];
    const mem = getMemory(actor);
    if (mem && mem.base === apiBase) savedCandidates.push({ token: mem.token, id: scopedKey, legacy: false });
    if (scopedKey !== SECRET_ID) {
      const scoped = readSecretById(app, scopedKey);
      if (scoped && scoped.base === apiBase) savedCandidates.push({ token: scoped.token, id: scoped.id, legacy: false });
    }
    const legacy = readSecretById(app, SECRET_ID);
    if (legacy && legacy.base === apiBase) savedCandidates.push({ token: legacy.token, id: SECRET_ID, legacy: scopedKey !== SECRET_ID });

    for (const cand of savedCandidates) {
      try {
        const viewer = await check(cand.token, apiBase, actor, request, requireActor, expectedActor);
        return { value: cand.token, viewer, resolved: "token", secretId: cand.id };
      } catch (err) {
        if (!cand.legacy) {
          if (err?.code === "actor-mismatch") mismatchErr ||= err;
          else otherErr ||= err;
        }
      }
    }

    const lookupUser = String(expectedActor || actor || "").trim();
    const ghVal = await cliToken(lookupUser);
    if (ghVal) {
      try {
        const viewer = await check(ghVal, apiBase, actor, request, requireActor, expectedActor);
        return { value: ghVal, viewer, resolved: "gh", secretId: "" };
      } catch (err) {
        if (err?.code === "actor-mismatch") mismatchErr ||= err;
        else otherErr ||= err;
      }
    }

    const gitVal = await gitToken(gitBinary(), cwd(), lookupUser);
    if (gitVal) {
      try {
        const viewer = await check(gitVal, apiBase, actor, request, requireActor, expectedActor);
        return { value: gitVal, viewer, resolved: "git", secretId: "" };
      } catch (err) {
        if (err?.code === "actor-mismatch") mismatchErr ||= err;
        else otherErr ||= err;
      }
    }

    if (mismatchErr) throw mismatchErr;
    if (otherErr) throw otherErr;
    throw new Error(t("No saved GitHub CLI login or Git credential was found on this device. Sign in with gh auth login, sync with Git over HTTPS, or paste a token."));
  }

  return {
    SECRET_ID,
    state: () => ({ source, resolvedSource: resolvedSource || source, login, base, actor: activeActor, connected: Boolean(token) }),
    // Quick local check for api.connected() without spawning processes or sending HTTP requests.
    usable(wanted, apiBase, actor = "") {
      const at = norm(apiBase);
      if (!at || !SOURCES.includes(wanted)) return false;
      if (token && base === at && source === wanted && (!actor || !activeActor || activeActor.toLowerCase() === String(actor).toLowerCase())) return true;
      if (failed && failed.source === wanted && failed.base === at && Date.now() - failed.at < RETRY_MS) return false;
      if (wanted === "token") { const saved = readSecret(app, actor) || getMemory(actor); return Boolean(saved && saved.base === at); }
      return isGitHubCom(at);
    },
    // Local-only credential availability check (never sends network requests or exposes tokens).
    async probeLocalSources({ apiBase = DEFAULT_BASE, actor = "", allowProcess = true } = {}) {
      const at = norm(apiBase);
      if (!at || !isGitHubCom(at)) return { available: false, sources: [] };
      const found = [];
      const saved = readSecret(app, actor) || getMemory(actor);
      if (saved && saved.base === at) found.push("token");
      if (allowProcess) {
        const [ghVal, gitVal] = await Promise.all([
          cliToken(actor).catch(() => null),
          gitToken(gitBinary(), cwd(), actor).catch(() => null),
        ]);
        if (ghVal) found.push("gh");
        if (gitVal) found.push("git");
      }
      return { available: found.length > 0, sources: found };
    },
    async connect({ source: wanted, token: pasted, apiBase, actor = "", expectedActor = "", allowAccountMismatch = false, request, requireActor = true }) {
      const at = norm(apiBase);
      if (!at) throw new Error(t("The GitHub API address is not valid."));
      const effectiveExpected = allowAccountMismatch && expectedActor ? String(expectedActor).trim() : "";
      let value = "", viewer = "", resolved = wanted, secretId = "";
      if (wanted === "auto") {
        const out = await resolveAuto(at, actor, effectiveExpected, request, requireActor);
        value = out.value; viewer = out.viewer; resolved = out.resolved; secretId = out.secretId;
      } else {
        const fetched = await tokenOf(wanted, at, wanted === "token" ? pasted ?? "" : undefined, actor, effectiveExpected);
        value = fetched.value; secretId = fetched.secretId;
        viewer = await check(value, at, actor, request, requireActor, effectiveExpected);
      }
      let kept = true;
      if (wanted === "token") {
        kept = writeSecret(app, { base: at, token: value }, actor);
        setMemory(actor, kept ? null : { base: at, token: value });
        secretId = secretKeyFor(actor);
      } else if (source === "token") {
        writeSecret(app, null, actor, activeSecretId === SECRET_ID);
        setMemory(actor, null);
      }
      token = value; login = viewer; base = at; source = wanted; resolvedSource = resolved;
      activeActor = String(actor || ""); activeSecretId = secretId; failed = null;
      return { login: viewer, kept, resolvedSource: resolved };
    },
    async restore({ source: wanted, apiBase, actor = "", expectedActor = "", request, force = false, requireActor = true }) {
      const at = norm(apiBase);
      const target = String(expectedActor || actor || "").trim();
      if (!force && token && base === at && source === wanted
        && (!target ? !requireActor : login.toLowerCase() === target.toLowerCase())
        && (!actor || !activeActor || activeActor.toLowerCase() === String(actor).toLowerCase())) {
        return login;
      }
      reset();
      if (!at || !wanted) return null;
      if (!force && failed && failed.source === wanted && failed.base === at && Date.now() - failed.at < RETRY_MS) return null;
      try {
        if (requireActor && !actor) {
          const err = new Error(t("Orbit Identity must identify your account before connecting to GitHub."));
          err.code = "identity-required";
          throw err;
        }
        if (wanted === "auto") {
          const out = await resolveAuto(at, actor, expectedActor, request, requireActor);
          token = out.value; login = out.viewer; base = at; source = wanted; resolvedSource = out.resolved;
          activeActor = String(actor || ""); activeSecretId = out.secretId; failed = null;
          return login;
        }
        const fetched = await tokenOf(wanted, at, undefined, actor, expectedActor);
        login = await check(fetched.value, at, actor, request, requireActor, expectedActor);
        token = fetched.value; base = at; source = wanted; resolvedSource = wanted;
        activeActor = String(actor || ""); activeSecretId = fetched.secretId; failed = null;
        return login;
      } catch (error) {
        reset();
        failed = { source: wanted, base: at, at: Date.now(), message: error?.message || t("GitHub could not be reached."), code: error?.code || "" };
        return null;
      }
    },
    problem: () => (failed ? { message: failed.message, code: failed.code } : null),
    invalidate,
    resetSession() { reset(); failed = null; },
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
    disconnect(actor = "") {
      const who = actor || activeActor;
      const clearLegacy = !who || activeSecretId === SECRET_ID || Boolean(readSecretById(app, SECRET_ID) && !readSecretById(app, secretKeyFor(who)));
      if (source === "token" || readSecret(app, who)) writeSecret(app, null, who, clearLegacy);
      setMemory(who, null);
      if (!who) memoryByActor.clear();
      failed = null;
      reset();
    },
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

// "Connect GitHub…": automatic vault-identity sign-in plus the three explicit sources. `onConnect` does the work and may
// throw; when an account mismatch occurs, offers explicit per-device cross-account authorization.
function openConnectDialog(app, { apiBase, actor = "", onConnect, probeLocal = null }) {
  const { Modal, Notice, Setting } = require("obsidian");
  const kit = require("../../orbit-core/collab/ui-kit");
  const github = isGitHubCom(apiBase);
  const host = (() => { try { return new URL(apiBase).host; } catch { return String(apiBase || ""); } })();
  class ConnectModal extends Modal {
    onOpen() {
      this.openState = true;
      this.modalEl.classList.add("orbit-ui-modal", "mod-narrow", "orbit-projects-connect");
      this.titleEl.setText(t("Connect GitHub"));
      const el = this.contentEl;
      el.createEl("p", { cls: "setting-item-description", text: t("Orbit Projects reads issues and pull requests and posts your reviews with your own GitHub account. The token stays on this device and is sent only to {host}.", { host }) });
      if (!github) {
        el.createDiv({ cls: "orbit-ui-banner", attr: { "data-tone": "warning" }, text: t("Custom server active: tokens pasted here will be sent to {host}.", { host }) });
      }
      let pasted = "";
      const status = el.createDiv({ cls: "orbit-projects-connect-status" });
      const mismatchBox = el.createDiv({ cls: "orbit-projects-mismatch" });
      mismatchBox.hidden = true;

      const attempt = async (source, button, extra = {}) => {
        if (source === "token" && !github && !extra.allowAccountMismatch) {
          const ok = await confirmApiHost(app, apiBase);
          if (!ok) return;
        }
        mismatchBox.replaceChildren();
        mismatchBox.hidden = true;
        status.textContent = t("Checking with GitHub…"); status.removeAttribute("data-tone");
        button.disabled = true; button.classList.add("is-loading"); button.setAttribute("aria-busy", "true");
        try {
          const result = await onConnect({
            source,
            token: source === "token" ? pasted : undefined,
            ...(extra.allowAccountMismatch ? { allowAccountMismatch: true, expectedActor: extra.expectedActor } : {}),
          });
          this.close();
          new Notice(result.kept === false ? t("Connected as @{login} for this session; Obsidian cannot keep the token.", { login: result.login }) : t("Connected as @{login}.", { login: result.login }));
        } catch (error) {
          status.textContent = error?.message || t("GitHub could not be reached."); status.dataset.tone = "error";
          if (error?.code === "actor-mismatch" && error.viewer) {
            mismatchBox.hidden = false;
            mismatchBox.createEl("p", {
              cls: "setting-item-description",
              text: t("If you sync the vault as @{actor} while collaborating on GitHub repositories with @{viewer}, you can authorize @{viewer} on this device only.", {
                actor: error.actor || actor || "?",
                viewer: error.viewer,
              }),
            });
            const allowBtn = kit.button(mismatchBox, {
              label: t("Use @{viewer} on this device anyway (cross-account)", { viewer: error.viewer }),
              onClick: () => attempt(source, allowBtn, { allowAccountMismatch: true, expectedActor: error.viewer }),
            });
            allowBtn.dataset.action = "allow-mismatch";
          }
        } finally {
          button.disabled = false; button.classList.remove("is-loading"); button.removeAttribute("aria-busy");
        }
      };

      const row = (source, name, description, variant = "", labelText = t("Connect"), { markSource = true } = {}) => {
        const setting = new Setting(el).setName(name).setDesc(description);
        if (markSource) setting.settingEl.dataset.source = source;
        if (source === "token") setting.addText(text => { text.inputEl.type = "password"; text.inputEl.autocomplete = "off"; text.inputEl.dataset.field = "token"; text.setPlaceholder("github_pat_…").onChange(value => { pasted = value; }); });
        const button = kit.button(setting.controlEl, { label: labelText, variant, onClick: () => attempt(source, button) });
        return { setting, button };
      };

      const autoRow = row(
        "auto",
        t("Use synced GitHub identity (recommended)"),
        actor
          ? t("Automatically reuses the local Git credential, GitHub CLI login, or saved token for @{actor} on this device.", { actor })
          : t("Automatically reuses your saved token, GitHub CLI login, or Git credential on this device."),
        github ? "primary" : "",
        actor ? t("Connect @{actor}", { actor }) : t("Connect"),
        { markSource: false },
      );
      autoRow.setting.settingEl.dataset.autoConnect = "true";
      autoRow.button.dataset.action = "connect-auto";
      row(
        "token",
        t("Paste a token"),
        t("A fine-grained token with read access to issues, pull requests and contents, and write access to pull requests and contents for publishing."),
        github ? "" : "primary",
      );
      const cli = row("gh", t("Use the GitHub CLI"), t("Uses the account that gh auth login signed in on this computer."));
      const git = row("git", t("Use the Git credential"), t("Uses the github.com credential that Git keeps for syncing this vault. No password prompt opens."));
      if (!github) {
        for (const { setting, button } of [autoRow, cli, git]) {
          setting.setDesc(t("Works only with github.com."));
          setting.setDisabled?.(true);
          button.disabled = true;
        }
      } else if (typeof probeLocal === "function") {
        void Promise.resolve(probeLocal()).then(probe => {
          if (!this.openState || !probe?.available || status.textContent) return;
          status.textContent = actor
            ? t("Detected local Git/GitHub CLI credentials for @{actor} — click above to enable in one step.", { actor })
            : t("Detected local Git/GitHub CLI credentials on this device — click above to enable in one step.");
        }, () => {});
      }
    }
    onClose() { this.openState = false; this.contentEl.empty(); }
  }
  const modal = new ConnectModal(app);
  modal.open();
  return modal;
}

module.exports = {
  SECRET_ID,
  SOURCES,
  GitHubIdentityMismatchError,
  secretKeyFor,
  createConnection,
  confirmApiHost,
  openConnectDialog,
};
