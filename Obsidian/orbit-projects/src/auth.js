"use strict";
const { DEFAULT_BASE, GitHubError, createClient, isGitHubCom, normalizeBase } = require("./github");
const { t } = require("../../orbit-core/runtime/i18n");

const SECRET_ID = "orbit-projects-github";
const SOURCES = Object.freeze(["auto", "token", "gh", "git"]);
const PROCESS_MS = 3000;
const PROBE_BUDGET_MS = 4500;
const RETRY_MS = 5 * 60 * 1000;
const TRANSIENT_RETRY_FIRST_MS = 15 * 1000;
const TRANSIENT_RETRY_MAX_MS = 5 * 60 * 1000;
const PROBE_MEMO_MS = 10 * 60 * 1000;
const CONNECT_DEADLINE_MS = 60 * 1000;
const TRANSIENT_FAILURE_CODES = new Set(["offline", "rate", "failed"]);
const SECRET_ID_PREFIX = `${SECRET_ID}-`;
const LEGACY_SECRET_SEPARATOR = ":";
const LOGIN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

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

const loginOf = actor => {
  const clean = String(actor || "").trim();
  return LOGIN_PATTERN.test(clean) ? clean.toLowerCase() : "";
};

function secretKeyFor(actor = "") {
  const login = loginOf(actor);
  return login ? `${SECRET_ID_PREFIX}${login}` : SECRET_ID;
}

function legacySecretKeyFor(actor = "") {
  const clean = String(actor || "").trim().toLowerCase();
  return clean ? `${SECRET_ID}${LEGACY_SECRET_SEPARATOR}${clean}` : "";
}

const secretIdsFor = actor => [...new Set([secretKeyFor(actor), legacySecretKeyFor(actor), SECRET_ID].filter(Boolean))];

function readSecretById(app, id) {
  try {
    const raw = app?.secretStorage?.getSecret?.(id);
    const value = typeof raw === "string" && raw ? JSON.parse(raw) : null;
    return value && typeof value.base === "string" && plausible(value.token) ? { base: value.base, token: value.token, id } : null;
  } catch { return null; }
}

function readSecret(app, actor = "") {
  for (const id of secretIdsFor(actor)) {
    const found = readSecretById(app, id);
    if (found) return found;
  }
  return null;
}

function hasSecret(app, id) {
  try { return Boolean(app?.secretStorage?.getSecret?.(id)); } catch { return false; }
}

function deleteSecretById(app, id) {
  const storage = app?.secretStorage;
  if (!id || !storage) return false;
  try {
    if (typeof storage.deleteSecret === "function") { storage.deleteSecret(id); return true; }
  } catch { return false; }
  try {
    if (typeof storage.setSecret === "function") { storage.setSecret(id, ""); return true; }
  } catch { return false; }
  return false;
}

function writeSecret(app, value, actor = "", clearLegacy = false) {
  const key = secretKeyFor(actor);
  if (!value) {
    const ids = new Set([key, legacySecretKeyFor(actor), ...(key === SECRET_ID || clearLegacy ? [SECRET_ID] : [])].filter(Boolean));
    let forgot = false;
    for (const id of ids) if (hasSecret(app, id)) forgot = deleteSecretById(app, id) || forgot;
    return forgot;
  }
  try {
    const storage = app?.secretStorage;
    if (typeof storage?.setSecret !== "function") return false;
    storage.setSecret(key, JSON.stringify({ base: value.base, token: value.token }));
    return readSecretById(app, key)?.token === value.token;
  } catch { return false; }
}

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
  if (user && !LOGIN_PATTERN.test(user)) return null;
  const env = { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" };
  const deadline = Date.now() + PROBE_BUDGET_MS;
  for (const file of candidates("gh")) {
    const remaining = deadline - Date.now();
    if (remaining <= 150) break;
    const args = user ? ["auth", "token", "--hostname", "github.com", "--user", user] : ["auth", "token", "--hostname", "github.com"];
    let result = await run(file, args, { env, timeoutMs: remaining });
    if (user && !result.ok && !result.killed && result.code !== "ENOENT") {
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
  if (user && !LOGIN_PATTERN.test(user)) return null;
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "" };
  const deadline = Date.now() + PROBE_BUDGET_MS;
  const inputFor = withUser => `protocol=https\nhost=github.com\n${withUser ? `username=${withUser}\n` : ""}\n`;
  for (const file of candidates("git", gitBinary)) {
    const remaining = deadline - Date.now();
    if (remaining <= 150) break;
    let result = await run(file, ["credential", "fill"], { input: inputFor(user), cwd, env, timeoutMs: remaining });
    let password = result.ok ? /^password=(.*)$/m.exec(result.stdout)?.[1]?.trim() : "";
    if (user && !password && !result.killed && result.code !== "ENOENT") {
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

function codedError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

const identityRequiredError = () => codedError(t("Orbit Identity must identify your account before connecting to GitHub."), "identity-required");

function createConnection(app, { gitBinary = () => "", cwd = () => undefined, allowLoopbackHttp = () => false, http = undefined, onInvalidate = null, now = () => Date.now() } = {}) {
  let token = null, login = "", base = "", source = "", resolvedSource = "", activeActor = "", activeSecretId = "", failed = null;
  let generation = 0, inflight = new Map();
  const memoryByActor = new Map();
  const restoring = new Map();
  const probes = new Map();
  const memKey = actor => String(actor || "").trim().toLowerCase() || "__default__";
  const getMemory = actor => memoryByActor.get(memKey(actor)) || (!actor ? null : memoryByActor.get("__default__")) || null;
  const setMemory = (actor, val) => {
    const key = memKey(actor);
    if (val) memoryByActor.set(key, val); else memoryByActor.delete(key);
  };
  const reset = () => { token = null; login = ""; base = ""; source = ""; resolvedSource = ""; activeActor = ""; activeSecretId = ""; inflight = new Map(); };
  const norm = value => normalizeBase(value, { allowLoopbackHttp: allowLoopbackHttp() });
  const sameActor = actor => !actor || !activeActor || activeActor.toLowerCase() === String(actor).toLowerCase();
  const liveFor = (wanted, at, actor, target, requireActor) => Boolean(token && base === at && source === wanted
    && (!target ? !requireActor : login.toLowerCase() === target.toLowerCase())
    && sameActor(actor));
  const lockedOut = (wanted, at) => Boolean(failed && failed.source === wanted && failed.base === at && now() < failed.until);
  const failureOf = (wanted, at, error) => {
    const transient = error instanceof GitHubError && TRANSIENT_FAILURE_CODES.has(error.code);
    const streak = transient && failed?.transient && failed.source === wanted && failed.base === at ? failed.streak + 1 : 1;
    const wait = transient ? Math.min(TRANSIENT_RETRY_MAX_MS, TRANSIENT_RETRY_FIRST_MS * 2 ** (streak - 1)) : RETRY_MS;
    const resetAt = transient && Number(error?.reset) > now() ? Number(error.reset) : 0;
    return { source: wanted, base: at, at: now(), until: Math.max(now() + wait, resetAt), transient, streak,
      message: error?.message || t("GitHub could not be reached."), code: error?.code || "" };
  };
  const invalidate = (message = "", code = "auth") => {
    if (!token && !source) return;
    const prevSource = source, prevBase = base;
    reset();
    failed = { source: prevSource, base: prevBase, at: now(), until: now() + RETRY_MS, transient: false, streak: 1,
      message: message || t("GitHub rejected the token. Reconnect your account."), code };
    try { onInvalidate?.({ source: prevSource, base: prevBase, code, message: failed.message }); } catch {}
  };

  async function check(value, apiBase, actor, request, requireActor = true, expectedActor = "") {
    if (requireActor && !actor) throw identityRequiredError();
    const viewer = String((await createClient({ request: request || http, allowLoopbackHttp: allowLoopbackHttp(), apiBase, token: value }).viewer())?.login || "");
    if (!viewer) throw codedError(t("Could not determine the GitHub account for this token."), "auth");
    const target = String(expectedActor || actor || "").trim();
    if (target && viewer.toLowerCase() !== target.toLowerCase()) {
      throw new GitHubIdentityMismatchError(viewer, actor || target);
    }
    return viewer;
  }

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
      if (!saved || saved.base !== apiBase) throw codedError(t("No token is saved for {host}. Connect GitHub again.", { host: new URL(apiBase).host }), "no-credential");
      return { value: saved.token, secretId: saved.id || secretKeyFor(actor) };
    }
    const lookupUser = String(expectedActor || actor || "").trim();
    const value = wanted === "gh" ? await cliToken(lookupUser) : await gitToken(gitBinary(), cwd(), lookupUser);
    if (!value) throw codedError(wanted === "gh" ? t("The GitHub CLI gave no token. Run gh auth login in a terminal first.") : t("Git has no saved credential for github.com."), "no-credential");
    return { value, secretId: "" };
  }

  async function resolveAuto(apiBase, actor, expectedActor, request, requireActor) {
    if (!isGitHubCom(apiBase)) {
      throw new Error(t("The GitHub CLI and the Git credential work only with github.com. Paste a token for {host}.", { host: new URL(apiBase).host }));
    }
    if (requireActor && !actor) throw identityRequiredError();
    let mismatchErr = null, otherErr = null;
    const remember = (error, counted = true) => {
      if (!counted) return;
      if (error?.code === "actor-mismatch") mismatchErr ||= error;
      else otherErr ||= error;
    };
    const savedCandidates = [];
    const mem = getMemory(actor);
    if (mem && mem.base === apiBase) savedCandidates.push({ token: mem.token, id: secretKeyFor(actor), legacy: false });
    for (const id of secretIdsFor(actor)) {
      const saved = readSecretById(app, id);
      if (saved && saved.base === apiBase) savedCandidates.push({ token: saved.token, id, legacy: id === SECRET_ID && secretKeyFor(actor) !== SECRET_ID });
    }
    for (const candidate of savedCandidates) {
      try {
        const viewer = await check(candidate.token, apiBase, actor, request, requireActor, expectedActor);
        return { value: candidate.token, viewer, resolved: "token", secretId: candidate.id };
      } catch (error) {
        if (error instanceof GitHubError && TRANSIENT_FAILURE_CODES.has(error.code)) throw error;
        remember(error, !candidate.legacy);
      }
    }
    const lookupUser = String(expectedActor || actor || "").trim();
    for (const [resolved, read] of [["gh", () => cliToken(lookupUser)], ["git", () => gitToken(gitBinary(), cwd(), lookupUser)]]) {
      const value = await read();
      if (!value) continue;
      try {
        const viewer = await check(value, apiBase, actor, request, requireActor, expectedActor);
        return { value, viewer, resolved, secretId: "" };
      } catch (error) {
        if (error instanceof GitHubError && TRANSIENT_FAILURE_CODES.has(error.code)) throw error;
        remember(error);
      }
    }
    if (mismatchErr) throw mismatchErr;
    if (otherErr) throw otherErr;
    throw codedError(t("No saved GitHub CLI login or Git credential was found on this device. Sign in with gh auth login, sync with Git over HTTPS, or paste a token."), "no-credential");
  }

  return {
    state: () => ({ source, resolvedSource: resolvedSource || source, login, base, actor: activeActor, connected: Boolean(token) }),
    usable(wanted, apiBase, actor = "") {
      const at = norm(apiBase);
      if (!at || !SOURCES.includes(wanted)) return false;
      if (token && base === at && source === wanted && sameActor(actor)) return true;
      if (lockedOut(wanted, at)) return failed.transient;
      if (wanted === "token") { const saved = readSecret(app, actor) || getMemory(actor); return Boolean(saved && saved.base === at); }
      return isGitHubCom(at);
    },
    probeLocalSources({ apiBase = DEFAULT_BASE, actor = "", allowProcess = true, fresh = false } = {}) {
      const at = norm(apiBase);
      if (!at || !isGitHubCom(at)) return Promise.resolve({ available: false, sources: [] });
      const key = `${at}|${String(actor || "").toLowerCase()}|${allowProcess}`;
      const memo = probes.get(key);
      if (memo && !fresh && now() - memo.at < PROBE_MEMO_MS) return memo.result;
      const result = (async () => {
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
      })();
      probes.set(key, { at: now(), result });
      return result;
    },
    async connect({ source: wanted, token: pasted, apiBase, actor = "", expectedActor = "", allowAccountMismatch = false, request, requireActor = true }) {
      const at = norm(apiBase);
      if (!at) throw new Error(t("The GitHub API address is not valid."));
      const expected = String(expectedActor || "").trim();
      const effectiveExpected = allowAccountMismatch && LOGIN_PATTERN.test(expected) ? expected : "";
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
      generation++;
      restoring.clear(); probes.clear(); inflight = new Map();
      token = value; login = viewer; base = at; source = wanted; resolvedSource = resolved;
      activeActor = String(actor || ""); activeSecretId = secretId; failed = null;
      return { login: viewer, kept, resolvedSource: resolved };
    },
    restore({ source: wanted, apiBase, actor = "", expectedActor = "", request, force = false, requireActor = true }) {
      const at = norm(apiBase);
      const target = String(expectedActor || actor || "").trim();
      if (liveFor(wanted, at, actor, target, requireActor)) return Promise.resolve(login);
      const key = [wanted, at, String(actor || "").toLowerCase(), target.toLowerCase(), Boolean(requireActor)].join("|");
      const running = restoring.get(key);
      if (running) return running;
      reset();
      if (!at || !wanted) return Promise.resolve(null);
      if (!force && lockedOut(wanted, at)) return Promise.resolve(null);
      const started = generation;
      const attempt = (async () => {
        try {
          if (requireActor && !actor) throw identityRequiredError();
          let value, viewer, resolved, secretId;
          if (wanted === "auto") {
            ({ value, viewer, resolved, secretId } = await resolveAuto(at, actor, expectedActor, request, requireActor));
          } else {
            const fetched = await tokenOf(wanted, at, undefined, actor, expectedActor);
            viewer = await check(fetched.value, at, actor, request, requireActor, expectedActor);
            value = fetched.value; resolved = wanted; secretId = fetched.secretId;
          }
          if (started !== generation) return liveFor(wanted, at, actor, target, requireActor) ? login : null;
          token = value; login = viewer; base = at; source = wanted; resolvedSource = resolved;
          activeActor = String(actor || ""); activeSecretId = secretId; failed = null;
          return login;
        } catch (error) {
          if (started !== generation) return null;
          reset();
          failed = failureOf(wanted, at, error);
          return null;
        }
      })().finally(() => { if (restoring.get(key) === attempt) restoring.delete(key); });
      restoring.set(key, attempt);
      return attempt;
    },
    problem: () => (failed ? { message: failed.message, code: failed.code, transient: failed.transient, until: failed.until } : null),
    noteOnline() { if (failed?.transient) failed.until = 0; },
    invalidate,
    resetSession() { generation++; restoring.clear(); reset(); failed = null; },
    client({ request, ...options } = {}) {
      const transport = request || http;
      return token
        ? createClient({
            ...options,
            request: transport,
            allowLoopbackHttp: allowLoopbackHttp(),
            apiBase: base,
            token,
            inflight,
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
      generation++; restoring.clear(); probes.clear();
      failed = null;
      reset();
    },
  };
}

function confirmApiHost(app, targetBase) {
  let host = "";
  try { host = new URL(String(targetBase || "")).host; } catch { return Promise.resolve(false); }
  if (!host || isGitHubCom(targetBase)) return Promise.resolve(true);
  const { dialog } = require("../../orbit-core/ui/structures");
  const { banner } = require("../../orbit-core/ui/controls");
  return new Promise(resolve => {
    let settled = false;
    const finish = answer => { if (!settled) { settled = true; resolve(answer); } };
    dialog(app, {
      title: t("Confirm GitHub API server"),
      size: "narrow",
      className: "orbit-projects-host-confirm",
      cancel: true,
      primary: { label: t("Confirm server"), action: "confirm", run: () => { finish(true); } },
      onOpen: handle => { banner(handle.body, { tone: "warning", text: t("Your GitHub token will be sent to {host} instead of api.github.com. Only continue if you trust this server.", { host }) }); },
      onClose: () => finish(false),
    }).open();
  });
}

function openConnectDialog(app, { apiBase, actor = "", onConnect, probeLocal = null }) {
  const { Modal, Notice, Setting } = require("obsidian");
  const kit = require("../../orbit-core/collab/ui-kit");
  const { banner } = require("../../orbit-core/ui/controls");
  const { runBusy, statusLine } = require("../../orbit-core/ui/loading");
  const github = isGitHubCom(apiBase);
  const host = (() => { try { return new URL(apiBase).host; } catch { return String(apiBase || ""); } })();
  class ConnectModal extends Modal {
    onOpen() {
      this.openState = true;
      this.modalEl.classList.add("orbit-ui-modal", "mod-narrow", "orbit-projects-connect");
      this.titleEl.setText(t("Connect GitHub"));
      const el = this.contentEl;
      el.createEl("p", { cls: "setting-item-description", text: t("Orbit Projects reads issues and pull requests and posts your reviews with your own GitHub account. The token stays on this device and is sent only to {host}.", { host }) });
      if (!github) banner(el, { tone: "warning", text: t("Custom server active: tokens pasted here will be sent to {host}.", { host }) });
      let pasted = "";
      const status = statusLine(el);
      status.el.classList.add("orbit-projects-connect-status");
      const mismatchBox = el.createDiv({ cls: "orbit-projects-mismatch" });
      mismatchBox.hidden = true;

      const attempt = async (source, button, extra = {}) => {
        if (source === "token" && !github && !extra.allowAccountMismatch) {
          const ok = await confirmApiHost(app, apiBase);
          if (!ok) return;
        }
        mismatchBox.replaceChildren();
        mismatchBox.hidden = true;
        status.set(t("Checking with GitHub…"));
        try {
          const result = await runBusy(button, () => onConnect({
            source,
            token: source === "token" ? pasted : undefined,
            ...(extra.allowAccountMismatch ? { allowAccountMismatch: true, expectedActor: extra.expectedActor } : {}),
          }), { deadlineMs: CONNECT_DEADLINE_MS });
          this.close();
          new Notice(result.kept === false ? t("Connected as @{login} for this session; Obsidian cannot keep the token.", { login: result.login }) : t("Connected as @{login}.", { login: result.login }));
        } catch (error) {
          status.set(error?.message || t("GitHub could not be reached."), { tone: "error" });
          if (error?.code === "actor-mismatch" && error.viewer) {
            mismatchBox.hidden = false;
            const offer = banner(mismatchBox, {
              tone: "warning",
              text: t("If you sync the vault as @{actor} while collaborating on GitHub repositories with @{viewer}, you can authorize @{viewer} on this device only.", {
                actor: error.actor || actor || "?",
                viewer: error.viewer,
              }),
              actions: [{
                label: t("Use @{viewer} on this device anyway (cross-account)", { viewer: error.viewer }),
                action: "allow-mismatch",
                onClick: () => attempt(source, offer.el.querySelector('[data-action="allow-mismatch"]'), { allowAccountMismatch: true, expectedActor: error.viewer }),
              }],
            });
          }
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
          if (!this.openState || !probe?.available || status.el.textContent) return;
          status.set(actor
            ? t("Detected local Git/GitHub CLI credentials for @{actor} — click above to enable in one step.", { actor })
            : t("Detected local Git/GitHub CLI credentials on this device — click above to enable in one step."));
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
  RETRY_MS,
  TRANSIENT_RETRY_FIRST_MS,
  TRANSIENT_RETRY_MAX_MS,
  PROBE_MEMO_MS,
  CONNECT_DEADLINE_MS,
  GitHubIdentityMismatchError,
  secretKeyFor,
  createConnection,
  confirmApiHost,
  openConnectDialog,
};
