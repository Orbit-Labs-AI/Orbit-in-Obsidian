"use strict";
const { DEFAULT_BASE, GitHubError, createClient, isGitHubCom, normalizeBase } = require("./github");
const { t } = require("../../orbit-core/runtime/i18n");

const SECRET_ID = "orbit-projects-github";
const SOURCES = Object.freeze(["auto", "token", "gh", "git"]);
const RETRY_MS = 5 * 60 * 1000, TRANSIENT_RETRY_FIRST_MS = 15 * 1000, TRANSIENT_RETRY_MAX_MS = 5 * 60 * 1000, PROBE_MEMO_MS = 10 * 60 * 1000, CONNECT_DEADLINE_MS = 60 * 1000;
const TRANSIENT_CODES = new Set(["offline", "rate", "failed"]);
const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

const plausible = v => typeof v === "string" && v.length >= 8 && v.length <= 1024 && !/[\s\u0000-\u001f\u007f]/.test(v);
const coded = (m, code) => Object.assign(new Error(m), { code });
const secretKeyFor = (a = "") => { const c = String(a || "").trim(); return LOGIN_RE.test(c) ? `${SECRET_ID}-${c.toLowerCase()}` : SECRET_ID; };
const legacyKeyFor = (a = "") => { const c = String(a || "").trim().toLowerCase(); return c ? `${SECRET_ID}:${c}` : ""; };
const secretIdsFor = a => [...new Set([secretKeyFor(a), legacyKeyFor(a), SECRET_ID].filter(Boolean))];

class GitHubIdentityMismatchError extends Error {
  constructor(viewer, actor) {
    super(t("This GitHub account is @{viewer}, but you are @{actor} in the vault. Connect with your own account.", { viewer: viewer || "?", actor: actor || "?" }));
    this.name = "GitHubIdentityMismatchError"; this.code = "actor-mismatch"; this.viewer = String(viewer || ""); this.actor = String(actor || "");
  }
}

function readSecretById(app, id) {
  try {
    const raw = app?.secretStorage?.getSecret?.(id), v = typeof raw === "string" && raw ? JSON.parse(raw) : null;
    return v && typeof v.base === "string" && plausible(v.token) ? { base: v.base, token: v.token, id } : null;
  } catch { return null; }
}
const readSecret = (app, a = "") => { for (const id of secretIdsFor(a)) { const f = readSecretById(app, id); if (f) return f; } return null; };

function writeSecret(app, val, actor = "", clearLegacy = false) {
  const key = secretKeyFor(actor), s = app?.secretStorage;
  if (!s) return false;
  if (!val) {
    let ok = false;
    for (const id of new Set([key, legacyKeyFor(actor), ...(key === SECRET_ID || clearLegacy ? [SECRET_ID] : [])].filter(Boolean))) {
      try { if (!s.getSecret?.(id)) continue; } catch { continue; }
      try { if (typeof s.deleteSecret === "function") { s.deleteSecret(id); ok = true; continue; } } catch {}
      try { if (typeof s.setSecret === "function") { s.setSecret(id, ""); ok = true; } } catch {}
    }
    return ok;
  }
  try { if (typeof s.setSecret !== "function") return false; s.setSecret(key, JSON.stringify({ base: val.base, token: val.token })); return readSecretById(app, key)?.token === val.token; } catch { return false; }
}

function execBin(file, args, { input = null, cwd, env, timeoutMs = 3000 } = {}) {
  return new Promise(resolve => {
    const ms = Math.max(200, Math.min(3000, Number(timeoutMs) || 3000));
    let child;
    try {
      child = require("child_process").execFile(file, args, { cwd, env, timeout: ms, windowsHide: true, maxBuffer: 65536 }, (err, out) => resolve({ ok: !err, stdout: err ? "" : String(out || "").trim(), code: err?.code ?? "", killed: Boolean(err?.killed) }));
    } catch (err) { resolve({ ok: false, stdout: "", code: err?.code ?? "", killed: false }); return; }
    child.on?.("error", err => resolve({ ok: false, stdout: "", code: err?.code ?? "", killed: false }));
    if (input !== null) { child.stdin?.on?.("error", () => {}); child.stdin?.end(input); }
  });
}

async function probeTool(kind, { actor = "", gitBinary = "", cwd } = {}) {
  const user = String(actor || "").trim();
  if (user && !LOGIN_RE.test(user)) return null;
  const win = typeof process !== "undefined" && process.platform === "win32", home = process?.env?.HOME || "", local = process?.env?.LOCALAPPDATA || "";
  const extra = win
    ? (kind === "gh" ? ["C:\\Program Files\\GitHub CLI\\gh.exe", "C:\\Program Files (x86)\\GitHub CLI\\gh.exe", local ? `${local}\\Programs\\GitHub CLI\\gh.exe` : ""] : ["C:\\Program Files\\Git\\cmd\\git.exe", "C:\\Program Files\\Git\\bin\\git.exe"])
    : [home ? `${home}/.local/bin/${kind}` : "", `/opt/homebrew/bin/${kind}`, `/usr/local/bin/${kind}`, `/usr/bin/${kind}`];
  const env = kind === "gh" ? { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } : { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "" };
  const deadline = Date.now() + 4500;
  const ask = (file, u) => {
    const rem = deadline - Date.now();
    if (rem <= 150) return Promise.resolve({ ok: false, stdout: "", code: "TIMEOUT", killed: true });
    return kind === "gh"
      ? execBin(file, u ? ["auth", "token", "--hostname", "github.com", "--user", u] : ["auth", "token", "--hostname", "github.com"], { env, timeoutMs: rem })
      : execBin(file, ["credential", "fill"], { input: `protocol=https\nhost=github.com\n${u ? `username=${u}\n` : ""}\n`, cwd, env, timeoutMs: rem });
  };
  const extract = r => (r.ok ? (kind === "gh" ? r.stdout : /^password=(.*)$/m.exec(r.stdout)?.[1]?.trim() || "") : "");
  for (const file of [...new Set([kind === "git" ? gitBinary : "", kind, ...extra].filter(Boolean))]) {
    let res = await ask(file, user), tok = extract(res);
    if (user && !tok && !res.killed && res.code !== "ENOENT") tok = extract((res = await ask(file, "")));
    if (plausible(tok)) return tok;
    if (res.code !== "ENOENT") break;
  }
  return null;
}

const idReqErr = () => coded(t("Orbit Identity must identify your account before connecting to GitHub."), "identity-required");

function createConnection(app, { gitBinary = () => "", cwd = () => undefined, allowLoopbackHttp = () => false, http, onInvalidate = null, now = () => Date.now() } = {}) {
  let token = null, login = "", base = "", source = "", resolvedSource = "", activeActor = "", activeSecretId = "", failed = null, generation = 0, inflight = new Map();
  const mem = new Map(), restoring = new Map(), probes = new Map();
  const mk = a => String(a || "").trim().toLowerCase() || "__default__";
  const getMem = a => mem.get(mk(a)) || (a ? mem.get("__default__") : null) || null;
  const setMem = (a, v) => (v ? mem.set(mk(a), v) : mem.delete(mk(a)));
  const reset = () => { token = null; login = base = source = resolvedSource = activeActor = activeSecretId = ""; inflight = new Map(); };
  const norm = v => normalizeBase(v, { allowLoopbackHttp: allowLoopbackHttp() });
  const sameActor = a => !a || !activeActor || activeActor.toLowerCase() === String(a).toLowerCase();
  const liveFor = (w, at, a, tgt, req) => Boolean(token && base === at && source === w && (!tgt ? !req : login.toLowerCase() === tgt.toLowerCase()) && sameActor(a));
  const lockedOut = (w, at) => Boolean(failed && failed.source === w && failed.base === at && now() < failed.until);
  const invalidate = (msg = "", code = "auth") => {
    if (!token && !source) return;
    const ps = source, pb = base;
    reset();
    failed = { source: ps, base: pb, at: now(), until: now() + RETRY_MS, transient: false, streak: 1, message: msg || t("GitHub rejected the token. Reconnect your account."), code };
    try { onInvalidate?.({ source: ps, base: pb, code, message: failed.message }); } catch {}
  };

  async function check(val, at, actor, request, requireActor = true, expected = "") {
    if (requireActor && !actor) throw idReqErr();
    const viewer = String((await createClient({ request: request || http, allowLoopbackHttp: allowLoopbackHttp(), apiBase: at, token: val }).viewer())?.login || "");
    if (!viewer) throw coded(t("Could not determine the GitHub account for this token."), "auth");
    const tgt = String(expected || actor || "").trim();
    if (tgt && viewer.toLowerCase() !== tgt.toLowerCase()) throw new GitHubIdentityMismatchError(viewer, actor || tgt);
    return viewer;
  }

  async function resolveAuto(at, actor, expected, request, requireActor) {
    if (!isGitHubCom(at)) throw new Error(t("The GitHub CLI and the Git credential work only with github.com. Paste a token for {host}.", { host: new URL(at).host }));
    if (requireActor && !actor) throw idReqErr();
    let mm = null, oe = null;
    const note = (e, count = true) => { if (count) { if (e?.code === "actor-mismatch") mm ||= e; else oe ||= e; } };
    const savedList = [];
    const m = getMem(actor);
    if (m && m.base === at) savedList.push({ token: m.token, id: secretKeyFor(actor), legacy: false });
    for (const id of secretIdsFor(actor)) { const s = readSecretById(app, id); if (s && s.base === at) savedList.push({ token: s.token, id, legacy: id === SECRET_ID && secretKeyFor(actor) !== SECRET_ID }); }
    for (const c of savedList) {
      try { return { value: c.token, viewer: await check(c.token, at, actor, request, requireActor, expected), resolved: "token", secretId: c.id }; }
      catch (e) { if (e instanceof GitHubError && TRANSIENT_CODES.has(e.code)) throw e; note(e, !c.legacy); }
    }
    const u = String(expected || actor || "").trim();
    for (const k of ["gh", "git"]) {
      const v = await probeTool(k, { actor: u, gitBinary: gitBinary(), cwd: cwd() });
      if (!v) continue;
      try { return { value: v, viewer: await check(v, at, actor, request, requireActor, expected), resolved: k, secretId: "" }; }
      catch (e) { if (e instanceof GitHubError && TRANSIENT_CODES.has(e.code)) throw e; note(e); }
    }
    throw mm || oe || coded(t("No saved GitHub CLI login or Git credential was found on this device. Sign in with gh auth login, sync with Git over HTTPS, or paste a token."), "no-credential");
  }

  async function authenticate(wanted, at, { pasted, actor, expected, request, requireActor }) {
    if (wanted === "auto") return resolveAuto(at, actor, expected, request, requireActor);
    if (!SOURCES.includes(wanted)) throw new Error(t("Choose how to connect to GitHub."));
    if (wanted !== "token" && !isGitHubCom(at)) throw new Error(t("The GitHub CLI and the Git credential work only with github.com. Paste a token for {host}.", { host: new URL(at).host }));
    let value = "", secretId = "";
    if (wanted === "token") {
      if (pasted !== undefined) { value = String(pasted || "").trim(); if (!plausible(value)) throw new Error(t("Paste a GitHub token.")); secretId = secretKeyFor(actor); }
      else { const s = readSecret(app, actor) || getMem(actor); if (!s || s.base !== at) throw coded(t("No token is saved for {host}. Connect GitHub again.", { host: new URL(at).host }), "no-credential"); value = s.token; secretId = s.id || secretKeyFor(actor); }
    } else {
      value = await probeTool(wanted, { actor: String(expected || actor || "").trim(), gitBinary: gitBinary(), cwd: cwd() });
      if (!value) throw coded(wanted === "gh" ? t("The GitHub CLI gave no token. Run gh auth login in a terminal first.") : t("Git has no saved credential for github.com."), "no-credential");
    }
    return { value, viewer: await check(value, at, actor, request, requireActor, expected), resolved: wanted, secretId };
  }

  const commit = (out, wanted, at, actor, sid) => { token = out.value; login = out.viewer; base = at; source = wanted; resolvedSource = out.resolved; activeActor = String(actor || ""); activeSecretId = sid; failed = null; };

  return {
    state: () => ({ source, resolvedSource: resolvedSource || source, login, base, actor: activeActor, connected: Boolean(token) }),
    usable(w, apiBase, actor = "") {
      const at = norm(apiBase);
      if (!at || !SOURCES.includes(w)) return false;
      if (token && base === at && source === w && sameActor(actor)) return true;
      if (lockedOut(w, at)) return failed.transient;
      if (w === "token") { const s = readSecret(app, actor) || getMem(actor); return Boolean(s && s.base === at); }
      return isGitHubCom(at);
    },
    probeLocalSources({ apiBase = DEFAULT_BASE, actor = "", allowProcess = true, fresh = false } = {}) {
      const at = norm(apiBase);
      if (!at || !isGitHubCom(at)) return Promise.resolve({ available: false, sources: [] });
      const k = `${at}|${String(actor || "").toLowerCase()}|${allowProcess}`, memo = probes.get(k);
      if (memo && !fresh && now() - memo.at < PROBE_MEMO_MS) return memo.result;
      const result = (async () => {
        const found = [], saved = readSecret(app, actor) || getMem(actor);
        if (saved && saved.base === at) found.push("token");
        if (allowProcess) {
          const [g, t2] = await Promise.all([probeTool("gh", { actor }).catch(() => null), probeTool("git", { actor, gitBinary: gitBinary(), cwd: cwd() }).catch(() => null)]);
          if (g) found.push("gh");
          if (t2) found.push("git");
        }
        return { available: found.length > 0, sources: found };
      })();
      probes.set(k, { at: now(), result });
      return result;
    },
    async connect({ source: w, token: pasted, apiBase, actor = "", expectedActor = "", allowAccountMismatch = false, request, requireActor = true }) {
      const at = norm(apiBase);
      if (!at) throw new Error(t("The GitHub API address is not valid."));
      const expected = allowAccountMismatch && LOGIN_RE.test(String(expectedActor || "").trim()) ? String(expectedActor).trim() : "";
      const out = await authenticate(w, at, { pasted: w === "token" ? pasted ?? "" : undefined, actor, expected, request, requireActor });
      let kept = true, sid = out.secretId;
      if (w === "token") { kept = writeSecret(app, { base: at, token: out.value }, actor); setMem(actor, kept ? null : { base: at, token: out.value }); sid = secretKeyFor(actor); }
      else if (source === "token") { writeSecret(app, null, actor, activeSecretId === SECRET_ID); setMem(actor, null); }
      generation++; restoring.clear(); probes.clear(); inflight = new Map();
      commit(out, w, at, actor, sid);
      return { login: out.viewer, kept, resolvedSource: out.resolved };
    },
    restore({ source: w, apiBase, actor = "", expectedActor = "", request, force = false, requireActor = true }) {
      const at = norm(apiBase), target = String(expectedActor || actor || "").trim();
      if (liveFor(w, at, actor, target, requireActor)) return Promise.resolve(login);
      const k = [w, at, String(actor || "").toLowerCase(), target.toLowerCase(), Boolean(requireActor)].join("|");
      if (restoring.has(k)) return restoring.get(k);
      reset();
      if (!at || !w || (!force && lockedOut(w, at))) return Promise.resolve(null);
      const started = generation;
      const attempt = (async () => {
        try {
          if (requireActor && !actor) throw idReqErr();
          const out = await authenticate(w, at, { actor, expected: expectedActor, request, requireActor });
          if (started !== generation) return liveFor(w, at, actor, target, requireActor) ? login : null;
          commit(out, w, at, actor, out.secretId);
          return login;
        } catch (err) {
          if (started !== generation) return null;
          reset();
          const tr = err instanceof GitHubError && TRANSIENT_CODES.has(err.code), streak = tr && failed?.transient && failed.source === w && failed.base === at ? failed.streak + 1 : 1;
          const wait = tr ? Math.min(TRANSIENT_RETRY_MAX_MS, TRANSIENT_RETRY_FIRST_MS * 2 ** (streak - 1)) : RETRY_MS;
          failed = { source: w, base: at, at: now(), until: Math.max(now() + wait, tr && Number(err?.reset) > now() ? Number(err.reset) : 0), transient: tr, streak, message: err?.message || t("GitHub could not be reached."), code: err?.code || "" };
          return null;
        }
      })().finally(() => { if (restoring.get(k) === attempt) restoring.delete(k); });
      restoring.set(k, attempt);
      return attempt;
    },
    problem: () => (failed ? { message: failed.message, code: failed.code, transient: failed.transient, until: failed.until } : null),
    noteOnline() { if (failed?.transient) failed.until = 0; },
    invalidate,
    resetSession() { generation++; restoring.clear(); reset(); failed = null; },
    client({ request, ...o } = {}) { return token ? createClient({ ...o, request: request || http, allowLoopbackHttp: allowLoopbackHttp(), apiBase: base, token, inflight, onAuthError: e => invalidate(e?.message || "", "auth") }) : null; },
    disconnect(actor = "") {
      const who = actor || activeActor;
      if (source === "token" || readSecret(app, who)) writeSecret(app, null, who, !who || activeSecretId === SECRET_ID || Boolean(readSecretById(app, SECRET_ID) && !readSecretById(app, secretKeyFor(who))));
      setMem(who, null);
      if (!who) mem.clear();
      generation++; restoring.clear(); probes.clear(); failed = null; reset();
    },
  };
}

function confirmApiHost(app, targetBase) {
  let host = "";
  try { host = new URL(String(targetBase || "")).host; } catch { return Promise.resolve(false); }
  if (!host || isGitHubCom(targetBase)) return Promise.resolve(true);
  const { dialog } = require("../../orbit-core/ui/structures"), { banner } = require("../../orbit-core/ui/controls");
  return new Promise(resolve => {
    let done = false;
    const finish = ok => { if (!done) { done = true; resolve(ok); } };
    dialog(app, {
      title: t("Confirm GitHub API server"), size: "narrow", className: "orbit-projects-host-confirm", cancel: true,
      primary: { label: t("Confirm server"), action: "confirm", run: () => finish(true) },
      onOpen: h => banner(h.body, { tone: "warning", text: t("Your GitHub token will be sent to {host} instead of api.github.com. Only continue if you trust this server.", { host }) }),
      onClose: () => finish(false),
    }).open();
  });
}

function openConnectDialog(app, { apiBase, actor = "", onConnect, probeLocal = null }) {
  const { Modal, Notice, Setting } = require("obsidian"), kit = require("../../orbit-core/collab/ui-kit"), { banner } = require("../../orbit-core/ui/controls"), { runBusy, statusLine } = require("../../orbit-core/ui/loading");
  const github = isGitHubCom(apiBase), host = (() => { try { return new URL(apiBase).host; } catch { return String(apiBase || ""); } })();
  class ConnectModal extends Modal {
    onOpen() {
      this.openState = true;
      this.modalEl.classList.add("orbit-ui-modal", "mod-narrow", "orbit-projects-connect");
      this.titleEl.setText(t("Connect GitHub"));
      const el = this.contentEl;
      el.createEl("p", { cls: "setting-item-description", text: t("Orbit Projects reads issues and pull requests and posts your reviews with your own GitHub account. The token stays on this device and is sent only to {host}.", { host }) });
      if (!github) banner(el, { tone: "warning", text: t("Custom server active: tokens pasted here will be sent to {host}.", { host }) });
      let pasted = "";
      const status = statusLine(el), mmBox = el.createDiv({ cls: "orbit-projects-mismatch" });
      status.el.classList.add("orbit-projects-connect-status"); mmBox.hidden = true;
      const attempt = async (src, btn, extra = {}) => {
        if (src === "token" && !github && !extra.allowAccountMismatch && !(await confirmApiHost(app, apiBase))) return;
        mmBox.replaceChildren(); mmBox.hidden = true; status.set(t("Checking with GitHub…"));
        try {
          const r = await runBusy(btn, () => onConnect({ source: src, token: src === "token" ? pasted : undefined, ...(extra.allowAccountMismatch ? { allowAccountMismatch: true, expectedActor: extra.expectedActor } : {}) }), { deadlineMs: CONNECT_DEADLINE_MS });
          this.close();
          new Notice(r.kept === false ? t("Connected as @{login} for this session; Obsidian cannot keep the token.", { login: r.login }) : t("Connected as @{login}.", { login: r.login }));
        } catch (err) {
          status.set(err?.message || t("GitHub could not be reached."), { tone: "error" });
          if (err?.code === "actor-mismatch" && err.viewer) {
            mmBox.hidden = false;
            const offer = banner(mmBox, {
              tone: "warning",
              text: t("If you sync the vault as @{actor} while collaborating on GitHub repositories with @{viewer}, you can authorize @{viewer} on this device only.", { actor: err.actor || actor || "?", viewer: err.viewer }),
              actions: [{ label: t("Use @{viewer} on this device anyway (cross-account)", { viewer: err.viewer }), action: "allow-mismatch", onClick: () => attempt(src, offer.el.querySelector('[data-action="allow-mismatch"]'), { allowAccountMismatch: true, expectedActor: err.viewer }) }],
            });
          }
        }
      };
      const row = (src, name, desc, variant = "", lbl = t("Connect"), mark = true) => {
        const s = new Setting(el).setName(name).setDesc(desc);
        if (mark) s.settingEl.dataset.source = src;
        if (src === "token") s.addText(c => { c.inputEl.type = "password"; c.inputEl.autocomplete = "off"; c.inputEl.dataset.field = "token"; c.setPlaceholder("github_pat_…").onChange(v => { pasted = v; }); });
        const b = kit.button(s.controlEl, { label: lbl, variant, onClick: () => attempt(src, b) });
        return { setting: s, button: b };
      };
      const auto = row("auto", t("Use synced GitHub identity (recommended)"), actor ? t("Automatically reuses the local Git credential, GitHub CLI login, or saved token for @{actor} on this device.", { actor }) : t("Automatically reuses your saved token, GitHub CLI login, or Git credential on this device."), github ? "primary" : "", actor ? t("Connect @{actor}", { actor }) : t("Connect"), false);
      auto.setting.settingEl.dataset.autoConnect = "true"; auto.button.dataset.action = "connect-auto";
      row("token", t("Paste a token"), t("A fine-grained token with read access to issues, pull requests and contents, and write access to pull requests and contents for publishing."), github ? "" : "primary");
      const cli = row("gh", t("Use the GitHub CLI"), t("Uses the account that gh auth login signed in on this computer."));
      const git = row("git", t("Use the Git credential"), t("Uses the github.com credential that Git keeps for syncing this vault. No password prompt opens."));
      if (!github) for (const { setting, button } of [auto, cli, git]) { setting.setDesc(t("Works only with github.com.")); setting.setDisabled?.(true); button.disabled = true; }
      else if (typeof probeLocal === "function") void Promise.resolve(probeLocal()).then(p => { if (this.openState && p?.available && !status.el.textContent) status.set(actor ? t("Detected local Git/GitHub CLI credentials for @{actor} — click above to enable in one step.", { actor }) : t("Detected local Git/GitHub CLI credentials on this device — click above to enable in one step.")); }, () => {});
    }
    onClose() { this.openState = false; this.contentEl.empty(); }
  }
  const modal = new ConnectModal(app);
  modal.open();
  return modal;
}

module.exports = { SECRET_ID, SOURCES, RETRY_MS, TRANSIENT_RETRY_FIRST_MS, TRANSIENT_RETRY_MAX_MS, PROBE_MEMO_MS, CONNECT_DEADLINE_MS, GitHubIdentityMismatchError, secretKeyFor, createConnection, confirmApiHost, openConnectDialog };
