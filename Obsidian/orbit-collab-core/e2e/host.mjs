import { spawn, execFile, execFileSync } from 'node:child_process';
import { writeFile, mkdir, rm, open as openFile, readFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import { environmentWithoutGit } from '../../orbit-testkit/quiet-git.cjs';
import { Aborted, assertActive, whileActive, scopedSleep as sleep } from './scope.mjs';

export const OBSIDIAN_APP = process.env.ORBIT_E2E_OBSIDIAN_APP || '/Applications/Obsidian.app';
export const VISIBLE = process.env.ORBIT_E2E_VISIBLE === '1';
export const VEIL_WAIT_MS = 4000;
export const VEIL_POLL_MS = 40;
const HIDDEN = VISIBLE ? [] : ['-j'];
const BINARY = process.platform === 'darwin' ? path.join(OBSIDIAN_APP, 'Contents/MacOS/Obsidian') : (process.env.ORBIT_E2E_OBSIDIAN_BIN || 'obsidian');
const obsidianBinary = () => process.platform === 'darwin' ? BINARY : (process.env.ORBIT_E2E_OBSIDIAN_BIN || BINARY);
export const PROCESS_POLL_MS = 250;
export const LAUNCH_WAIT_MS = 30000;
export const DEVTOOLS_WAIT_MS = 30000;
export const CDP_CONNECT_TIMEOUT_MS = 15000;
export const CDP_SEND_TIMEOUT_MS = 60000;
export const QUIT_WAIT_MS = 10000;
export const SIGNAL_WAIT_MS = 5000;
export const PORT_CLOSE_WAIT_MS = 5000;
export const RELOAD_WAIT_MS = 60000;
export const RECORDER_BANNER_WAIT_MS = 5000;
export const PLUGIN_LOAD_WAIT_MS = 60000;
export const PLUGIN_LOAD_POLL_MS = 100;
export const ESCAPE_PRESSES = 3;
export const PS_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
export const SIGNAL_NUMBERS = Object.freeze({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 });
export const PROCESS_LIST_TIMEOUT_MS = 15000;
export const PROCESS_STOP_TIMEOUT_MS = 15000;
const PS_ARGS = Object.freeze(['-axo', 'pid=,ppid=,time=,rss=,command=']);
const WINDOWS_PROCESS_SCRIPT = [
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  '$rows = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine } | ForEach-Object {',
  '  [pscustomobject]@{',
  '    pid = [int]$_.ProcessId',
  '    ppid = [int]$_.ParentProcessId',
  '    cpuSeconds = ([double]$_.KernelModeTime + [double]$_.UserModeTime) / 10000000.0',
  '    rssBytes = [int64]$_.WorkingSetSize',
  '    command = [string]$_.CommandLine',
  '  }',
  '})',
  "if ($rows.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject $rows -Compress }",
].join('\n');
export const WINDOWS_PS_ARGS = Object.freeze(['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WINDOWS_PROCESS_SCRIPT, 'utf16le').toString('base64')]);
const PROCESS_ROW = /^(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/;
const OVERLAYS = '.modal-container, .menu, .suggestion-container, .orbit-ui-popover, .orbit-ui-overlay';
const KIT_OVERLAYS_KEY = 'orbit.overlays.v1';
const runAsync = promisify(execFile);

const VEIL_MAIN = `(() => {
  if (globalThis.__orbitE2eVeil) return true;
  const { app, BrowserWindow } = process.mainModule.require('electron');
  const hide = () => { try { if (typeof app.isHidden === 'function' && !app.isHidden()) app.hide(); } catch {} };
  const veil = win => { try { win.setOpacity(0); win.setIgnoreMouseEvents(true); win.on('show', hide); } catch {} };
  BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive;
  BrowserWindow.prototype.focus = function () {};
  app.focus = () => {};
  app.show = () => {};
  for (const win of BrowserWindow.getAllWindows()) veil(win);
  app.on('browser-window-created', (event, win) => veil(win));
  hide();
  globalThis.__orbitE2eVeil = true;
  return true;
})()`;
const TRASH_MAIN = `(() => {
  if (globalThis.__orbitE2eTrash) return true;
  const { app, shell } = process.mainModule.require('electron');
  const fs = process.mainModule.require('fs'), path = process.mainModule.require('path');
  shell.trashItem = async target => {
    const folder = path.join(app.getPath('userData'), 'e2e-system-trash');
    fs.mkdirSync(folder, { recursive: true });
    const kept = path.join(folder, Date.now() + '-' + path.basename(String(target)));
    try { fs.renameSync(target, kept); }
    catch { fs.cpSync(target, kept, { recursive: true }); fs.rmSync(target, { recursive: true, force: true }); }
  };
  globalThis.__orbitE2eTrash = true;
  return true;
})()`;
const LINKS_MAIN = `(() => {
  if (globalThis.__orbitE2eLinks) return true;
  const { shell } = process.mainModule.require('electron');
  const opened = globalThis.__orbitE2eLinks = [];
  shell.openExternal = async url => { opened.push(String(url)); };
  shell.openPath = async target => { opened.push(String(target)); return ''; };
  shell.showItemInFolder = target => { opened.push(String(target)); };
  return true;
})()`;
export const OFFLINE_RULES = 'MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost';
const inMainProcess = script => `(() => { try { return window.require('@electron/remote').require('vm').runInThisContext(${JSON.stringify(script)}) === true; } catch { return false; } })()`;
const PREPARE = [...(VISIBLE ? [] : [inMainProcess(VEIL_MAIN)]), inMainProcess(TRASH_MAIN), inMainProcess(LINKS_MAIN)];

const STUB = `(() => {
  if (window.__e2eStub) return;
  window.__e2eStub = true; window.__e2eBanners = [];
  class E2ENotification { constructor(title, options = {}) { this.title = title; this.body = options.body || ''; this.tag = options.tag || '';
      window.__e2eBanners.push({ title, body: this.body, tag: this.tag, at: Date.now() }); setTimeout(() => this.onshow?.(), 0); }
    close() {} addEventListener(type, fn) { if (type === 'show') setTimeout(fn, 0); } removeEventListener() {} }
  E2ENotification.permission = 'granted'; E2ENotification.requestPermission = async () => 'granted';
  Object.defineProperty(window, 'Notification', { value: E2ENotification, configurable: true, writable: true });
  // The system clipboard is the user's: copies land in window.__e2eClipboard instead.
  window.__e2eClipboard = [];
  const keep = text => { window.__e2eClipboard.push(String(text)); };
  try { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => keep(text), readText: async () => window.__e2eClipboard.at(-1) || '',
    write: async items => keep('[ClipboardItem]'), read: async () => [] } }); } catch {}
  try { const clip = require('electron').clipboard; clip.writeText = text => keep(text); clip.readText = () => window.__e2eClipboard.at(-1) || ''; clip.write = data => keep(data?.text || ''); } catch {}
  window.__e2eRecorder = { at: performance.now(), plugins: Object.keys(window.app?.plugins?.plugins || {}).length };
})();`;

const pluginLoadsSettled = ids => {
  const plugins = window.app.plugins;
  return !plugins.loadingPluginId && ids.every(id => !plugins.enabledPlugins.has(id) || !plugins.manifests[id] || Boolean(plugins.plugins[id]?._loaded));
};
const noPluginLoading = () => !window.app.plugins.loadingPluginId;

export class Cdp {
  static async connect(url, { timeoutMs = CDP_CONNECT_TIMEOUT_MS } = {}) {
    const socket = new WebSocket(url), cdp = new Cdp(socket);
    let timer = null;
    try {
      await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = () => reject(new Error(`CDP connection failed: ${url}`));
        timer = setTimeout(() => reject(new Error(`CDP connection to ${url} did not open within ${timeoutMs} ms`)), timeoutMs);
      });
    } catch (error) {
      cdp.close();
      throw error;
    } finally {
      clearTimeout(timer);
    }
    return cdp;
  }
  constructor(socket) {
    this.socket = socket; this.next = 0; this.pending = new Map(); this.listeners = new Map(); this.closed = false;
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) { const { resolve, reject } = this.pending.get(message.id); this.pending.delete(message.id); if (message.error) reject(new Error(`${message.error.message} ${message.error.data || ''}`)); else resolve(message.result); }
      else if (message.method) for (const fn of this.listeners.get(message.method) || []) fn(message.params, message.sessionId || null);
    };
    socket.onclose = () => { this.closed = true; for (const { reject } of this.pending.values()) reject(new Error('CDP socket closed')); this.pending.clear(); };
  }
  send(method, params = {}, timeout = CDP_SEND_TIMEOUT_MS, { sessionId = null } = {}) {
    try { assertActive(); } catch (error) { return Promise.reject(error); }
    if (this.closed) return Promise.reject(new Error('CDP socket closed'));
    return whileActive(new Promise((resolve, reject) => {
      const id = ++this.next, timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} timed out after ${timeout} ms`)); }, timeout);
      this.pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
      this.socket.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    }));
  }
  on(method, fn) { if (!this.listeners.has(method)) this.listeners.set(method, []); this.listeners.get(method).push(fn); }
  off(method, fn) { const list = this.listeners.get(method), at = list ? list.indexOf(fn) : -1; if (at >= 0) list.splice(at, 1); }
  close() { try { this.socket.close(); } catch {} }
}

async function portOpen(port) {
  return new Promise(resolve => { const socket = net.connect({ port, host: '127.0.0.1' }); socket.once('connect', () => { socket.destroy(); resolve(true); }); socket.once('error', () => resolve(false)); setTimeout(() => { socket.destroy(); resolve(false); }, 1000); });
}
export function cpuSecondsOf(text) {
  const [days, clock] = String(text).includes('-') ? String(text).split('-') : ['0', String(text)];
  const seconds = clock.split(':').map(Number).reduce((total, part) => total * 60 + part, 0);
  return Number(days) * 86400 + seconds;
}

export function parseProcessTable(text) {
  return String(text).split('\n').map(line => PROCESS_ROW.exec(line.trim())).filter(Boolean)
    .map(([, pid, ppid, time, rss, command]) => ({ pid: Number(pid), ppid: Number(ppid), cpuSeconds: cpuSecondsOf(time), rssBytes: Number(rss) * 1024, command }));
}

export function parseWindowsProcessTable(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return [];
  let parsed;
  try { parsed = JSON.parse(trimmed); } catch { return []; }
  const items = Array.isArray(parsed) ? parsed : [parsed];
  const rows = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const pid = Number(item.pid), ppid = Number(item.ppid);
    const command = typeof item.command === 'string' ? item.command : '';
    if (!Number.isInteger(pid) || pid <= 0 || !command) continue;
    rows.push({
      pid,
      ppid: Number.isInteger(ppid) && ppid >= 0 ? ppid : 0,
      cpuSeconds: Number.isFinite(Number(item.cpuSeconds)) ? Number(item.cpuSeconds) : 0,
      rssBytes: Number.isFinite(Number(item.rssBytes)) ? Number(item.rssBytes) : 0,
      command,
    });
  }
  return rows;
}

function normalizeForPlatform(value, platform) {
  const text = String(value);
  return platform === 'win32' ? text.replaceAll('/', '\\').toLowerCase() : text;
}

export function ownsProcess(command, userdata, platform = process.platform) {
  const text = normalizeForPlatform(command, platform);
  const target = normalizeForPlatform(userdata, platform);
  const prefix = '--user-data-dir=';
  for (let index = text.indexOf(prefix); index >= 0; index = text.indexOf(prefix, index + 1)) {
    const quotedWhole = index > 0 && text[index - 1] === '"';
    let valueStart = index + prefix.length;
    const quotedValue = text[valueStart] === '"';
    if (quotedValue) valueStart += 1;
    if (!text.startsWith(target, valueStart)) continue;
    const after = valueStart + target.length;
    const next = text[after];
    if (quotedWhole || quotedValue) {
      if (next === '"' && (text[after + 1] === undefined || /\s/.test(text[after + 1]))) return true;
    } else if (next === undefined || /\s/.test(next)) {
      return true;
    }
  }
  return false;
}

export function ownsProfile(command, profile, platform = process.platform) {
  const text = normalizeForPlatform(command, platform);
  const base = normalizeForPlatform(profile, platform).replace(/[\\/]+$/, '');
  if (!base) return false;
  const separator = platform === 'win32' ? '\\' : '/';
  const prefix = '--user-data-dir=';
  for (let index = text.indexOf(prefix); index >= 0; index = text.indexOf(prefix, index + 1)) {
    const quotedWhole = index > 0 && text[index - 1] === '"';
    let valueStart = index + prefix.length;
    const quotedValue = text[valueStart] === '"';
    if (quotedValue) valueStart += 1;
    if (!text.startsWith(base, valueStart)) continue;
    const after = valueStart + base.length;
    const next = text[after];
    if (next === separator) return true;
    if (next === undefined || /\s/.test(next)) return true;
    if ((quotedWhole || quotedValue) && next === '"' && (text[after + 1] === undefined || /\s/.test(text[after + 1]))) return true;
  }
  return false;
}

function matchesBinary(command, binary, platform = process.platform) {
  const raw = String(command).trimStart();
  const normBin = normalizeForPlatform(String(binary).replace(/^"|"$/g, ''), platform);
  const normCmd = normalizeForPlatform(raw, platform);
  if (normCmd.startsWith('"')) {
    const closing = normCmd.indexOf('"', 1);
    return closing > 1 && normCmd.slice(1, closing) === normBin;
  }
  if (platform === 'win32') {
    if (!normCmd.startsWith(normBin)) return false;
    const next = normCmd[normBin.length];
    return next === undefined || /\s/.test(next);
  }
  return normCmd.startsWith(normBin);
}

export function mainProcessOf(rows, userdata, binary = obsidianBinary(), platform = process.platform) {
  return rows.find(row => ownsProcess(row.command, userdata, platform) && matchesBinary(row.command, binary, platform) && !/--type=/.test(row.command)) || null;
}

export function launchArgs({ userdata, port, platform = process.platform }) {
  const args = [];
  if (platform === 'darwin') args.push('-ApplePersistence', 'NO', '-ApplePersistenceIgnoreState', 'YES');
  args.push(`--user-data-dir=${userdata}`, `--remote-debugging-port=${port}`);
  if (platform !== 'win32') args.push('--use-mock-keychain');
  if (platform === 'linux') args.push('--no-sandbox');
  args.push(
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--disable-background-timer-throttling',
    `--host-resolver-rules=${OFFLINE_RULES}`,
  );
  return args;
}

export function taskkillArgs(pid, { force = false, tree = true } = {}) {
  const args = ['/PID', String(pid)];
  if (tree) args.push('/T');
  if (force) args.push('/F');
  return args;
}

function withinTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

export async function stopProcess(pid, { force = false, tree = true, platform = process.platform, exec = runAsync, kill = process.kill, timeoutMs = PROCESS_STOP_TIMEOUT_MS } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (platform === 'win32') {
    try {
      await withinTimeout(exec('taskkill.exe', taskkillArgs(pid, { force, tree }), { windowsHide: true, timeout: timeoutMs }), timeoutMs, 'taskkill');
      return;
    } catch {
      if (force) {
        try { kill(pid); } catch {}
      }
      return;
    }
  }
  try { kill(pid, force ? 'SIGKILL' : 'SIGTERM'); } catch {}
}

export function stopProcessSync(pid, { force = true, tree = true, platform = process.platform, execSync = execFileSync, kill = process.kill, timeoutMs = PROCESS_STOP_TIMEOUT_MS } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (platform === 'win32') {
    try {
      execSync('taskkill.exe', taskkillArgs(pid, { force, tree }), { stdio: 'ignore', windowsHide: true, timeout: timeoutMs });
      return;
    } catch {
      if (force) {
        try { kill(pid); } catch {}
      }
      return;
    }
  }
  try { kill(pid, force ? 'SIGKILL' : 'SIGTERM'); } catch {}
}

export async function listProcesses() {
  if (process.platform === 'win32') {
    const { stdout } = await runAsync('powershell.exe', WINDOWS_PS_ARGS, { maxBuffer: PS_MAX_BUFFER_BYTES, windowsHide: true, timeout: PROCESS_LIST_TIMEOUT_MS });
    return parseWindowsProcessTable(stdout);
  }
  const { stdout } = await runAsync('ps', PS_ARGS, { maxBuffer: PS_MAX_BUFFER_BYTES, timeout: PROCESS_LIST_TIMEOUT_MS });
  return parseProcessTable(stdout);
}

export function createProcessSampler(list = listProcesses) {
  let pending = null;
  return {
    sample() {
      if (!pending) pending = Promise.resolve().then(list).finally(() => { pending = null; });
      return pending;
    },
  };
}

const processes = createProcessSampler();

export async function profileProcesses(userdata, sampler = processes) {
  return (await sampler.sample()).filter(row => ownsProcess(row.command, userdata) && row.pid !== process.pid);
}

export function profilePids(userdata) {
  let out = '';
  try {
    if (process.platform === 'win32') {
      out = execFileSync('powershell.exe', WINDOWS_PS_ARGS, { encoding: 'utf8', maxBuffer: PS_MAX_BUFFER_BYTES, windowsHide: true, timeout: PROCESS_LIST_TIMEOUT_MS });
      return parseWindowsProcessTable(out).filter(row => ownsProcess(row.command, userdata) && row.pid !== process.pid).map(row => row.pid);
    }
    out = execFileSync('ps', PS_ARGS, { encoding: 'utf8', maxBuffer: PS_MAX_BUFFER_BYTES, timeout: PROCESS_LIST_TIMEOUT_MS });
  } catch { return []; }
  return parseProcessTable(out).filter(row => ownsProcess(row.command, userdata) && row.pid !== process.pid).map(row => row.pid);
}
const alive = pid => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error?.code === 'EPERM'; }
};

const live = new Set();
function emergencyKill() {
  for (const host of live) {
    const pids = new Set(profilePids(host.device.userdata));
    if (host.pid > 0) pids.add(host.pid);
    for (const pid of pids) stopProcessSync(pid, { force: true, tree: true });
  }
}
process.once('exit', emergencyKill);
let interruptHandler = null;
export function onInterrupt(handler) {
  interruptHandler = handler;
  return () => { if (interruptHandler === handler) interruptHandler = null; };
}
export { emergencyKill };
for (const signal of Object.keys(SIGNAL_NUMBERS)) process.on(signal, () => {
  if (interruptHandler) { interruptHandler(signal); return; }
  emergencyKill();
  process.exit(128 + SIGNAL_NUMBERS[signal]);
});

export async function prepareAttachedTarget(send, { sessionId, targetInfo, waitingForDebugger }, source, pages) {
  try {
    if (targetInfo?.type !== 'page') return;
    pages.set(targetInfo.targetId, { paused: Boolean(waitingForDebugger), url: targetInfo.url });
    await send('Page.enable', {}, sessionId);
    await send('Page.addScriptToEvaluateOnNewDocument', { source }, sessionId);
  } finally {
    if (waitingForDebugger) await send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
  }
}

export function recorderProblems(state) {
  const problems = [];
  if (!state?.stub || !state?.recorder) problems.push('window.Notification is not the recorder');
  if (state?.pluginsAtInstall) problems.push(`the recorder ran after ${state.pluginsAtInstall} plugins had loaded`);
  if (state?.banner === false) problems.push('the probe banner did not reach the recorder');
  return problems;
}

export class Host {
  constructor(device, { shots, log = () => {}, probe = '' } = {}) { this.device = device; this.shots = shots; this.log = log; this.probe = probe; this.cdp = null; this.pid = 0; this.consoleErrors = []; this.early = null; this.lastLaunch = null; }
  get name() { return this.device.name; }
  get documentScript() { return this.probe ? `${STUB}\n${this.probe}` : STUB; }

  async launch({ earlyAttach = false } = {}) {
    const { home, userdata, port, log } = this.device;
    if (await portOpen(port)) throw new Error(`Port ${port} is already in use; refusing to start ${this.name}.`);
    if ((await profileProcesses(userdata)).length) throw new Error(`An instance with ${userdata} is already running.`);
    await mkdir(home, { recursive: true }); await mkdir(userdata, { recursive: true });
    const args = launchArgs({ userdata, port });
    const binary = obsidianBinary();
    live.add(this);
    this.pid = 0;
    this.lastLaunch = { launchedAt: Date.now(), earlyAttach, late: null };
    let spawnError = null;
    if (process.platform === 'darwin') {
      execFileSync('open', ['-n', '-g', ...HIDDEN, '-a', OBSIDIAN_APP, '--env', `HOME=${home}`, '--env', 'ORBIT_PROJECTS_ALLOW_HTTP=1', '--env', 'ORBIT_E2E_ALLOW_HTTP=1', '--stdout', log, '--stderr', log, '--args', ...args], { env: environmentWithoutGit() });
    } else {
      const env = { ...environmentWithoutGit(), HOME: home, USERPROFILE: home, ORBIT_PROJECTS_ALLOW_HTTP: '1', ORBIT_E2E_ALLOW_HTTP: '1' };
      if (process.platform === 'win32') {
        const roaming = path.join(home, 'AppData', 'Roaming');
        const local = path.join(home, 'AppData', 'Local');
        await mkdir(roaming, { recursive: true });
        await mkdir(local, { recursive: true });
        env.APPDATA = roaming;
        env.LOCALAPPDATA = local;
      }
      const out = await openFile(log, 'a');
      try {
        const child = spawn(binary, args, { env, detached: true, windowsHide: !VISIBLE, stdio: ['ignore', out.fd, out.fd] });
        child.once('error', error => { spawnError = error; });
        child.unref();
      } finally {
        await out.close();
      }
    }
    for (const end = Date.now() + LAUNCH_WAIT_MS; !this.pid && Date.now() < end;) {
      if (spawnError) throw new Error(`${this.name}: could not spawn ${binary}: ${spawnError.message}`);
      this.pid = mainProcessOf(await processes.sample(), userdata, binary)?.pid || 0;
      if (!this.pid) await sleep(PROCESS_POLL_MS);
    }
    if (!this.pid) {
      const tail = await this.deviceLogTail();
      throw new Error(`${this.name}: Obsidian did not start within ${LAUNCH_WAIT_MS} ms (see ${log})${tail ? `: ${tail}` : '.'}`);
    }
    const version = await this.devtoolsVersion();
    if (earlyAttach) this.early = await this.attachEarly(version.webSocketDebuggerUrl);
    const prepared = await this.prepareFirstWindow();
    this.log(`${this.name}: Obsidian pid ${this.pid} on port ${port}${earlyAttach ? ' (attached before its first window)' : ''}${VISIBLE ? ' (windows visible)' : ''}${prepared ? '' : ' (its first window could not be prepared)'}`);
  }
  async prepareFirstWindow() {
    for (const end = Date.now() + VEIL_WAIT_MS; Date.now() < end;) {
      const target = (await this.targets().catch(() => [])).find(item => item.type === 'page');
      const cdp = target ? await Cdp.connect(target.webSocketDebuggerUrl).catch(() => null) : null;
      if (cdp) {
        try {
          let ready = true;
          for (const expression of PREPARE) ready = (await cdp.send('Runtime.evaluate', { expression, returnByValue: true }, VEIL_WAIT_MS)).result?.value === true && ready;
          if (ready) return true;
        } catch {}
        finally { cdp.close(); }
      }
      await sleep(VEIL_POLL_MS);
    }
    return false;
  }
  async deviceLogTail() {
    return (await readFile(this.device.log, 'utf8').catch(() => '')).trim().slice(-1200);
  }
  async devtoolsVersion(wait = DEVTOOLS_WAIT_MS) {
    const { port } = this.device;
    let failure = null;
    for (const end = Date.now() + wait; Date.now() < end;) {
      try { return await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch (error) { failure = error; await sleep(PROCESS_POLL_MS); }
    }
    const tail = await this.deviceLogTail();
    throw new Error(`${this.name}: the DevTools endpoint on port ${port} did not answer within ${wait} ms (${failure?.message || 'no answer'}) (see ${this.device.log})${tail ? `: ${tail}` : '.'}`);
  }
  async attachEarly(browserUrl) {
    const browser = await Cdp.connect(browserUrl), pages = new Map(), source = this.documentScript;
    const send = (method, params, sessionId) => browser.send(method, params, CDP_SEND_TIMEOUT_MS, { sessionId });
    browser.on('Target.attachedToTarget', params => {
      void prepareAttachedTarget(send, params, source, pages).catch(error => this.log(`${this.name}: could not prepare ${params.targetInfo?.type} ${params.targetInfo?.url}: ${error.message}`));
    });
    await browser.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    return {
      pages,
      async close() {
        await browser.send('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }).catch(() => {});
        browser.close();
      },
    };
  }
  async targets() { return (await fetch(`http://127.0.0.1:${this.device.port}/json`)).json(); }
  async attach(target, { native = false } = {}) {
    this.cdp?.close();
    this.cdp = await Cdp.connect(target.webSocketDebuggerUrl);
    this.cdp.on('Runtime.exceptionThrown', params => this.consoleErrors.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception'));
    this.cdp.on('Runtime.consoleAPICalled', params => { if (params.type === 'error') this.consoleErrors.push(params.args.map(arg => arg.value ?? arg.description ?? '').join(' ').slice(0, 500)); });
    await this.cdp.send('Runtime.enable'); await this.cdp.send('Page.enable');
    if (native) return;
    await this.cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    await this.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: this.documentScript });
    await this.raw(this.documentScript);
  }
  async vaultTarget() {
    const vaultName = path.basename(this.device.vault);
    return (await this.targets()).find(t => t.type === 'page' && t.title.includes(vaultName) && /^app:\/\/obsidian\.md\/index\.html(?:[?#]|$)/.test(t.url));
  }
  async openVault() {
    const vaultName = path.basename(this.device.vault);
    let target = null;
    for (const end = Date.now() + (this.early ? LAUNCH_WAIT_MS : 0); !target && Date.now() < end;) { target = await this.vaultTarget(); if (!target) await sleep(PROCESS_POLL_MS); }
    if (!target) {
      let starter = null;
      for (let i = 0; i < 80 && !starter; i++) { starter = (await this.targets()).find(t => t.type === 'page'); if (!starter) await sleep(250); }
      if (!starter) throw new Error(`${this.name}: no Obsidian window target.`);
      if (!starter.title.includes(vaultName)) {
        const cdp = await Cdp.connect(starter.webSocketDebuggerUrl);
        try { await cdp.send('Runtime.evaluate', { expression: `require('electron').ipcRenderer.sendSync('vault-open', ${JSON.stringify(this.device.vault)}, false)`, returnByValue: true }, 20000); }
        catch (error) { if (!/closed/.test(error.message)) throw error; }
        cdp.close();
      }
      for (let i = 0; i < 120 && !target; i++) { target = await this.vaultTarget(); if (!target) await sleep(250); }
    }
    if (!target) throw new Error(`${this.name}: the vault window did not open.`);
    await this.attach(target);
    if (this.early) {
      const late = !this.early.pages.get(target.id)?.paused;
      this.lastLaunch = { ...this.lastLaunch, late };
      await this.early.close();
      this.early = null;
      if (late) {
        this.log(`${this.name}: the vault window started before the recorder was attached; it is reloaded so that the recorder runs first.`);
        await this.reload();
      }
    }
    await this.waitFor(() => Boolean(window.app?.workspace?.layoutReady), [], { timeout: 60000, label: 'layout ready' });
  }
  async reload() {
    const origin = await this.raw('performance.timeOrigin').catch(() => 0);
    await this.cdp.send('Page.reload', { ignoreCache: false });
    await this.waitFor(previous => window.performance.timeOrigin !== previous && Boolean(window.app?.workspace?.layoutReady), [origin], { timeout: RELOAD_WAIT_MS, interval: 100, label: 'layout ready after the reload' });
  }
  async relaunch({ cold = false } = {}) {
    const report = await this.quit();
    if (!report.gone) throw new Error(`${this.name}: the instance did not quit before the relaunch (${report.how}).`);
    if (cold) for (const cache of ['plugin-scripts', 'Code Cache', 'GPUCache']) await rm(path.join(this.device.userdata, cache), { recursive: true, force: true });
    await this.launch({ earlyAttach: true });
    await this.openVault();
    return { ...this.lastLaunch, cold };
  }
  async verifyRecorder({ banner = false } = {}) {
    const state = await this.eval(() => ({ stub: window.__e2eStub === true, recorder: window.Notification?.name === 'E2ENotification',
      pluginsAtInstall: window.__e2eRecorder?.plugins ?? null, clipboard: Array.isArray(window.__e2eClipboard) }));
    if (banner && !recorderProblems(state).length) {
      state.banner = await this.eval(async waitMs => {
        const api = window.app.plugins.plugins['orbit-notify']?.api;
        if (typeof api?.testBanner !== 'function') return 'no test banner in this build';
        const before = window.__e2eBanners.length;
        try { await api.testBanner(); } catch (error) { return `the test banner failed: ${error?.message || error}`; }
        for (const end = Date.now() + waitMs; Date.now() < end && window.__e2eBanners.length === before;) await new Promise(resolve => setTimeout(resolve, 50));
        const caught = window.__e2eBanners.length > before;
        window.__e2eBanners.splice(before);
        return caught;
      }, RECORDER_BANNER_WAIT_MS);
    }
    const problems = recorderProblems(state);
    if (problems.length) throw new Error(`${this.name}: the banner recorder is not in place (${problems.join('; ')}); the run stops so that no banner of a test instance reaches the screen.`);
    return state;
  }
  async reattach() {
    const target = await this.vaultTarget();
    if (!target) throw new Error(`${this.name}: vault window not found`);
    await this.attach(target);
  }
  async raw(expression, timeout = 60000) {
    const result = await this.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, timeout);
    if (result.exceptionDetails) throw new Error(`${this.name}: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`);
    return result.result?.value;
  }
  async eval(fn, ...args) { return this.raw(`(${fn.toString()})(...${JSON.stringify(args)})`); }
  async waitFor(fn, args = [], { timeout = 30000, interval = 500, label = 'condition' } = {}) {
    const end = Date.now() + timeout; let last;
    while (Date.now() < end) {
      assertActive();
      try { last = await this.eval(fn, ...args); if (last) return last; } catch (error) { assertActive(); last = error.message; }
      await sleep(interval);
    }
    throw new Error(`${this.name}: timed out waiting for ${label} (last: ${JSON.stringify(last)?.slice(0, 300)})`);
  }
  async enablePlugins(ids, { timeout = PLUGIN_LOAD_WAIT_MS } = {}) {
    const trusted = await this.eval(async waitMs => {
      const plugins = window.app.plugins;
      const trustModals = () => [...document.querySelectorAll('.modal-container .modal')]
        .filter(modal => modal.classList.contains('mod-trust-folder') || [...modal.querySelectorAll('button')].some(button => /Trust author/i.test(button.textContent)));
      const open = trustModals();
      for (const modal of open) {
        const buttons = [...modal.querySelectorAll('button')];
        const trust = buttons.find(button => /Trust author/i.test(button.textContent) && !button.classList.contains('mod-cancel'))
          || buttons.find(button => !button.classList.contains('mod-cancel'));
        if (trust) trust.click();
      }
      if (!open.length && !plugins.isEnabled()) await plugins.setEnable(true);
      if (open.length) {
        const end = Date.now() + waitMs;
        while ((trustModals().length > 0 || !plugins.isEnabled()) && Date.now() < end) {
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        if (trustModals().length) throw new Error('Trust dialog is still open after clicking its enable button');
        if (!plugins.isEnabled()) throw new Error('Restricted mode is still on after trusting the vault');
      }
      return open.length > 0;
    }, Math.min(timeout, 15000));
    const settled = await this.waitForPluginLoads(ids, timeout);
    const state = await this.eval(async (ids, settled) => {
      const plugins = window.app.plugins, errors = {};
      const absent = ids.filter(id => !plugins.enabledPlugins.has(id) && !plugins.plugins[id]);
      if (settled && absent.some(id => !plugins.manifests[id])) await plugins.loadManifests();
      for (const id of absent) { try { await plugins.enablePlugin(id); } catch (error) { errors[id] = String(error?.message || error); } }
      await new Promise(r => setTimeout(r, 500));
      try { window.app.setting?.close?.(); } catch {}
      return { enabled: ids.filter(id => Boolean(plugins.plugins[id]?._loaded ?? plugins.plugins[id])), missing: ids.filter(id => !plugins.plugins[id]), errors,
        versions: Object.fromEntries(ids.map(id => [id, plugins.manifests[id]?.version || null])), loading: plugins.loadingPluginId || null };
    }, ids, settled);
    return { ...state, trusted, settled };
  }
  async waitForPlugins(test, args, timeout) {
    try { await this.waitFor(test, args, { timeout, interval: PLUGIN_LOAD_POLL_MS, label: 'the plugins Obsidian is loading' }); return true; }
    catch (error) { if (error instanceof Aborted) throw error; return false; }
  }
  async waitForPluginLoads(ids, timeout = PLUGIN_LOAD_WAIT_MS) { return this.waitForPlugins(pluginLoadsSettled, [ids], timeout); }
  async restorePlugins(ids, timeout = PLUGIN_LOAD_WAIT_MS) {
    const absent = await this.eval(ids => ids.filter(id => !window.app.plugins.plugins[id]), ids);
    if (!absent.length) return [];
    await this.waitForPlugins(noPluginLoading, [], timeout);
    return this.eval(async ids => {
      const plugins = window.app.plugins, done = [];
      for (const id of ids) {
        if (plugins.plugins[id]) continue;
        if (plugins.loadingPluginId === id) { done.push(`${id} is still loading`); continue; }
        try { await plugins.enablePlugin(id); done.push(`enabled ${id}`); } catch (error) { done.push(`could not enable ${id}: ${error?.message || error}`); }
      }
      return done;
    }, absent);
  }
  async captureBaseline() {
    return this.eval(() => {
      const workspace = window.app.workspace;
      const side = split => (split ? { collapsed: Boolean(split.collapsed), size: Number(split.size) || (split.collapsed ? 0 : Math.round(split.containerEl?.getBoundingClientRect?.().width || 0)) || null } : null);
      return { dark: document.body.classList.contains('theme-dark'), left: side(workspace.leftSplit), right: side(workspace.rightSplit), plugins: Object.keys(window.app.plugins.plugins).sort(),
        viewport: { width: window.innerWidth, height: window.innerHeight } };
    });
  }
  async restoreBaseline(baseline) {
    const changed = [];
    await this.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    await this.cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    const viewport = await this.eval(() => ({ width: window.innerWidth, height: window.innerHeight }));
    if (baseline?.viewport && (viewport.width !== baseline.viewport.width || viewport.height !== baseline.viewport.height)) changed.push(`viewport ${viewport.width}×${viewport.height}, not ${baseline.viewport.width}×${baseline.viewport.height}`);
    for (let press = 0; press < ESCAPE_PRESSES && await this.eval(selector => [...document.querySelectorAll(selector)].some(node => node.getClientRects().length > 0), OVERLAYS); press++) {
      await this.key('Escape', 'Escape', 27);
      await sleep(100);
      if (!press) changed.push('closed an open dialog, menu or popover');
    }
    if (await this.eval(selector => [...document.querySelectorAll(selector)].some(node => node.getClientRects().length > 0), OVERLAYS)) {
      const forced = await this.eval((selector, key) => {
        const stack = document[Symbol.for(key)]?.stack, kit = Array.isArray(stack) ? [...stack].reverse() : [];
        for (const entry of kit) { try { entry.close('unload'); } catch {} }
        const modals = [...document.querySelectorAll('.modal-container .modal-close-button')];
        for (const button of modals) button.click();
        return { kit: kit.length, modals: modals.length };
      }, OVERLAYS, KIT_OVERLAYS_KEY);
      await sleep(100);
      const open = await this.eval(selector => [...document.querySelectorAll(selector)].some(node => node.getClientRects().length > 0), OVERLAYS);
      changed.push(open ? 'a dialog, menu or popover stays open' : `closed what Escape left open (${forced.kit} kit overlays, ${forced.modals} dialogs)`);
    }
    if (!baseline) return changed;
    changed.push(...await this.eval(baseline => {
      const done = [], workspace = window.app.workspace;
      if (document.body.classList.contains('theme-dark') !== baseline.dark) {
        document.body.classList.toggle('theme-dark', baseline.dark); document.body.classList.toggle('theme-light', !baseline.dark);
        done.push(`theme ${baseline.dark ? 'dark' : 'light'}`);
      }
      for (const [name, split] of [['left', workspace.leftSplit], ['right', workspace.rightSplit]]) {
        const wanted = baseline[name];
        if (!wanted || !split) continue;
        if (Boolean(split.collapsed) !== wanted.collapsed) { if (wanted.collapsed) split.collapse(); else split.expand(); done.push(`${name} sidebar ${wanted.collapsed ? 'folded' : 'opened'}`); }
        const size = Number(split.size) || (split.collapsed ? 0 : Math.round(split.containerEl?.getBoundingClientRect?.().width || 0));
        if (wanted.size && typeof split.setSize === 'function' && Math.abs(size - wanted.size) > 1) { split.setSize(wanted.size); done.push(`${name} sidebar width ${wanted.size}`); }
      }
      return done;
    }, baseline));
    changed.push(...await this.restorePlugins(baseline.plugins));
    return changed;
  }
  async type(text) { await this.cdp.send('Input.insertText', { text }); }
  async key(key, code = key, keyCode = 0) {
    for (const type of ['keyDown', 'keyUp']) await this.cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode });
  }
  async screenshot(name) {
    if (!this.shots) return null;
    await mkdir(this.shots, { recursive: true });
    const file = path.join(this.shots, `${name.replace(/[^\w.-]+/g, '_')}.png`);
    try { const { data } = await this.cdp.send('Page.captureScreenshot', { format: 'png' }, 15000); await writeFile(file, Buffer.from(data, 'base64')); return file; }
    catch (error) { this.log(`${this.name}: screenshot ${name} failed: ${error.message}`); return null; }
  }
  async processStats() {
    const rows = await profileProcesses(this.device.userdata), pids = new Set(rows.map(row => row.pid));
    const children = (await processes.sample()).filter(row => pids.has(row.ppid) && !pids.has(row.pid));
    return { pids: rows.length, cpuSeconds: rows.reduce((sum, row) => sum + row.cpuSeconds, 0), rssBytes: rows.reduce((sum, row) => sum + row.rssBytes, 0), children: children.map(row => row.command.split(/\s+/, 1)[0]) };
  }
  async metrics({ collectGarbage = false } = {}) {
    await this.cdp.send('Performance.enable').catch(() => {});
    if (collectGarbage) await this.cdp.send('HeapProfiler.collectGarbage').catch(() => {});
    const values = Object.fromEntries(((await this.cdp.send('Performance.getMetrics').catch(() => null))?.metrics || []).map(metric => [metric.name, metric.value]));
    const dom = await this.cdp.send('Memory.getDOMCounters').catch(() => null);
    const heap = await this.cdp.send('Runtime.getHeapUsage').catch(() => null);
    return { performance: values, dom, heap };
  }
  async quit() {
    const { userdata, port } = this.device, report = { name: this.name, pid: this.pid, how: 'none', gone: false, portClosed: false };
    if (!live.has(this) && !this.pid && !this.cdp) return { ...report, gone: true, portClosed: true };
    const quit = `setTimeout(() => { try { require('@electron/remote').app.quit(); } catch { window.app.commands.executeCommandById('app:quit'); } }, 50); true`;
    const gone = async () => {
      try { if ((await profileProcesses(userdata)).length) return false; } catch { return false; }
      return !(this.pid && alive(this.pid));
    };
    const waitGone = async ms => { for (const end = Date.now() + ms; Date.now() < end;) { if (await gone()) return true; await sleep(PROCESS_POLL_MS); } return gone(); };
    const remainingPids = async () => {
      const pids = new Set();
      try { for (const row of await profileProcesses(userdata)) pids.add(row.pid); } catch {}
      if (this.pid && alive(this.pid)) pids.add(this.pid);
      return [...pids];
    };
    if (this.pid > 0 && alive(this.pid)) {
      if (this.cdp && !this.cdp.closed) { this.cdp.send('Runtime.evaluate', { expression: quit }, 5000).catch(() => {}); report.how = 'app.quit'; }
      if (!await waitGone(QUIT_WAIT_MS)) {
        report.how = process.platform === 'win32' ? 'taskkill' : 'SIGTERM';
        for (const pid of await remainingPids()) await stopProcess(pid, { force: false, tree: true });
        await waitGone(SIGNAL_WAIT_MS);
      }
    }
    if (!await gone()) {
      report.how = process.platform === 'win32' ? 'taskkill /F' : 'SIGKILL';
      for (const pid of await remainingPids()) await stopProcess(pid, { force: true, tree: true });
      await waitGone(SIGNAL_WAIT_MS);
    }
    this.cdp?.close();
    report.gone = await gone();
    for (const end = Date.now() + PORT_CLOSE_WAIT_MS; Date.now() < end && await portOpen(port);) await sleep(PROCESS_POLL_MS);
    report.portClosed = !(await portOpen(port));
    if (report.gone) live.delete(this);
    return report;
  }
}
