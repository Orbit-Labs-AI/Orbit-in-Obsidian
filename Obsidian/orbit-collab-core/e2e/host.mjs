// Isolated Obsidian instances for the e2e harness, one per device, driven through the Chrome DevTools Protocol.
// Each instance gets the device's own HOME (keeps it off ~/.obsidian-cli.sock and the user's settings), its own
// --user-data-dir, --use-mock-keychain (no keychain prompt) and its own debug port. Native notifications are replaced
// by a recorder before any plugin loads and after every reload, so no banner reaches the user's screen. Teardown always
// quits each instance and verifies that its process (found by its unique --user-data-dir) is gone and its port closed;
// only processes carrying that profile path are ever signalled. obsidian:// URLs are never opened.
import { spawn, execFileSync } from 'node:child_process';
import { writeFile, mkdir, open as openFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

export const OBSIDIAN_APP = process.env.ORBIT_E2E_OBSIDIAN_APP || '/Applications/Obsidian.app';
const BINARY = process.platform === 'darwin' ? path.join(OBSIDIAN_APP, 'Contents/MacOS/Obsidian') : (process.env.ORBIT_E2E_OBSIDIAN_BIN || 'obsidian');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Replaces window.Notification with a recorder (window.__e2eBanners) and keeps a probe of the original permission.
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
})();`;

// Minimal CDP client over Node's global WebSocket.
export class Cdp {
  static async connect(url) {
    const socket = new WebSocket(url), cdp = new Cdp(socket);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error(`CDP connection failed: ${url}`)); });
    return cdp;
  }
  constructor(socket) {
    this.socket = socket; this.next = 0; this.pending = new Map(); this.listeners = new Map(); this.closed = false;
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) { const { resolve, reject } = this.pending.get(message.id); this.pending.delete(message.id); message.error ? reject(new Error(`${message.error.message} ${message.error.data || ''}`)) : resolve(message.result); }
      else if (message.method) for (const fn of this.listeners.get(message.method) || []) fn(message.params);
    };
    socket.onclose = () => { this.closed = true; for (const { reject } of this.pending.values()) reject(new Error('CDP socket closed')); this.pending.clear(); };
  }
  send(method, params = {}, timeout = 60000) {
    if (this.closed) return Promise.reject(new Error('CDP socket closed'));
    return new Promise((resolve, reject) => {
      const id = ++this.next, timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} timed out after ${timeout} ms`)); }, timeout);
      this.pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) { if (!this.listeners.has(method)) this.listeners.set(method, []); this.listeners.get(method).push(fn); }
  close() { try { this.socket.close(); } catch {} }
}

async function portOpen(port) {
  return new Promise(resolve => { const socket = net.connect({ port, host: '127.0.0.1' }); socket.once('connect', () => { socket.destroy(); resolve(true); }); socket.once('error', () => resolve(false)); setTimeout(() => { socket.destroy(); resolve(false); }, 1000); });
}
// PIDs of every process launched with this profile (main process and helpers): the profile path is unique per device.
export function profilePids(userdata) {
  let out = '';
  try { out = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }); } catch { return []; }
  return out.split('\n').map(line => line.trim()).filter(line => line.includes(`--user-data-dir=${userdata}`)).map(line => Number(line.split(/\s+/, 1)[0])).filter(pid => pid && pid !== process.pid);
}
function mainPid(userdata) {
  let out = '';
  try { out = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }); } catch { return 0; }
  const line = out.split('\n').map(l => l.trim()).find(l => l.includes(`--user-data-dir=${userdata}`) && l.split(/\s+/).slice(1).join(' ').startsWith(BINARY) && !/--type=/.test(l));
  return line ? Number(line.split(/\s+/, 1)[0]) : 0;
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

// Every host launched by this process, so an interrupted run still tears them down.
const live = new Set();
function emergencyKill() {
  for (const host of live) for (const pid of profilePids(host.device.userdata)) { try { process.kill(pid, 'SIGKILL'); } catch {} }
}
process.once('exit', emergencyKill);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { emergencyKill(); process.exit(130); });

export class Host {
  constructor(device, { shots, log = () => {} } = {}) { this.device = device; this.shots = shots; this.log = log; this.cdp = null; this.pid = 0; this.consoleErrors = []; }
  get name() { return this.device.name; }

  // Starts the instance in the background (macOS: open -g, so it does not take focus from the user).
  async launch() {
    const { home, userdata, port, log } = this.device;
    if (await portOpen(port)) throw new Error(`Port ${port} is already in use; refusing to start ${this.name}.`);
    if (profilePids(userdata).length) throw new Error(`An instance with ${userdata} is already running.`);
    await mkdir(home, { recursive: true }); await mkdir(userdata, { recursive: true });
    // A background window keeps rendering (animation frames and timers), so margin cards and menus that wait for a frame
    // open as they do in front.
    const args = [`--user-data-dir=${userdata}`, `--remote-debugging-port=${port}`, '--use-mock-keychain',
      '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling'];
    live.add(this);
    if (process.platform === 'darwin') {
      execFileSync('open', ['-n', '-g', '-a', OBSIDIAN_APP, '--env', `HOME=${home}`, '--env', 'ORBIT_PROJECTS_ALLOW_HTTP=1', '--env', 'ORBIT_E2E_ALLOW_HTTP=1', '--stdout', log, '--stderr', log, '--args', ...args]);
    } else {
      const out = await openFile(log, 'a');
      const child = spawn(BINARY, args, { env: { ...process.env, HOME: home, USERPROFILE: home, ORBIT_PROJECTS_ALLOW_HTTP: '1', ORBIT_E2E_ALLOW_HTTP: '1' }, detached: true, stdio: ['ignore', out.fd, out.fd] });
      child.unref();
    }
    for (let i = 0; i < 120 && !this.pid; i++) { this.pid = mainPid(userdata); if (!this.pid) await sleep(250); }
    if (!this.pid) throw new Error(`${this.name}: Obsidian did not start (see ${log}).`);
    for (let i = 0; i < 120; i++) { try { await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); break; } catch { await sleep(250); } }
    this.log(`${this.name}: Obsidian pid ${this.pid} on port ${port}`);
  }
  async targets() { return (await fetch(`http://127.0.0.1:${this.device.port}/json`)).json(); }
  async attach(target) {
    this.cdp?.close();
    this.cdp = await Cdp.connect(target.webSocketDebuggerUrl);
    await this.cdp.send('Runtime.enable'); await this.cdp.send('Page.enable');
    // The page believes it has focus although the window stays in the background (focus events, editors, typing).
    await this.cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    await this.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    this.cdp.on('Runtime.exceptionThrown', params => this.consoleErrors.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception'));
    this.cdp.on('Runtime.consoleAPICalled', params => { if (params.type === 'error') this.consoleErrors.push(params.args.map(arg => arg.value ?? arg.description ?? '').join(' ').slice(0, 500)); });
    await this.raw(STUB);
  }
  // Opens the device's vault from the starter window and attaches to the vault window.
  async openVault() {
    let starter = null;
    for (let i = 0; i < 80 && !starter; i++) { starter = (await this.targets()).find(t => t.type === 'page'); if (!starter) await sleep(250); }
    if (!starter) throw new Error(`${this.name}: no Obsidian window target.`);
    const vaultName = path.basename(this.device.vault);
    if (!starter.title.includes(vaultName)) {
      const cdp = await Cdp.connect(starter.webSocketDebuggerUrl);
      try { await cdp.send('Runtime.evaluate', { expression: `require('electron').ipcRenderer.sendSync('vault-open', ${JSON.stringify(this.device.vault)}, false)`, returnByValue: true }, 20000); }
      catch (error) { if (!/closed/.test(error.message)) throw error; }
      cdp.close();
    }
    let target = null;
    for (let i = 0; i < 120 && !target; i++) { target = (await this.targets()).find(t => t.type === 'page' && t.title.includes(vaultName)); if (!target) await sleep(250); }
    if (!target) throw new Error(`${this.name}: the vault window did not open.`);
    await this.attach(target);
    await this.waitFor(() => Boolean(window.app?.workspace?.layoutReady), [], { timeout: 60000, label: 'layout ready' });
  }
  // Re-attaches after a reload or a new window (the CDP socket of a reloaded page survives; a new window does not).
  async reattach() {
    const vaultName = path.basename(this.device.vault);
    const target = (await this.targets()).find(t => t.type === 'page' && t.title.includes(vaultName));
    if (!target) throw new Error(`${this.name}: vault window not found`);
    await this.attach(target);
  }
  async raw(expression, timeout = 60000) {
    const result = await this.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, timeout);
    if (result.exceptionDetails) throw new Error(`${this.name}: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`);
    return result.result?.value;
  }
  // Runs fn(...args) in the vault window; fn is serialized, so it may use only its arguments and page globals.
  async eval(fn, ...args) { return this.raw(`(${fn.toString()})(...${JSON.stringify(args)})`); }
  async waitFor(fn, args = [], { timeout = 30000, interval = 500, label = 'condition' } = {}) {
    const end = Date.now() + timeout; let last;
    while (Date.now() < end) {
      try { last = await this.eval(fn, ...args); if (last) return last; } catch (error) { last = error.message; }
      await sleep(interval);
    }
    throw new Error(`${this.name}: timed out waiting for ${label} (last: ${JSON.stringify(last)?.slice(0, 300)})`);
  }
  // Turns restricted mode off (loads community-plugins.json) and enables any listed plugin that is still off.
  async enablePlugins(ids) {
    return this.eval(async ids => {
      const plugins = window.app.plugins;
      // A first open shows "Do you trust the author of this vault?": answer it (the vault is the synthetic fixture).
      const trust = [...document.querySelectorAll('.modal-container button')].find(b => /Trust author/i.test(b.textContent));
      if (trust) { trust.click(); await new Promise(r => setTimeout(r, 1000)); }
      if (!plugins.isEnabled()) await plugins.setEnable(true);
      await plugins.loadManifests();
      const errors = {};
      for (const id of ids) if (!plugins.enabledPlugins.has(id) || !plugins.plugins[id]) { try { await plugins.enablePlugin(id); } catch (error) { errors[id] = String(error?.message || error); } }
      await new Promise(r => setTimeout(r, 500));
      // Obsidian 1.15 opens Settings in a window of its own when community plugins are switched on. While it is open it
      // is the active window, so every dialog and menu of a scenario would open there and seem not to render: close it.
      try { window.app.setting?.close?.(); } catch { /* Not open. */ }
      return { enabled: ids.filter(id => Boolean(plugins.plugins[id]?._loaded ?? plugins.plugins[id])), missing: ids.filter(id => !plugins.plugins[id]), errors,
        versions: Object.fromEntries(ids.map(id => [id, plugins.manifests[id]?.version || null])) };
    }, ids);
  }
  // Types through the real input path into the focused editor.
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
  // Quits through Electron's app.quit(), then verifies the process is gone and the port closed; signals only this profile's PIDs.
  async quit() {
    const { userdata, port } = this.device, report = { name: this.name, pid: this.pid, how: 'none', gone: false, portClosed: false };
    // Obsidian 1.14 registers no app:quit command (executeCommandById returns false and nothing happens), so quit the
    // Electron app through @electron/remote, which closes the windows normally (plugins unload, editors save).
    const quit = `setTimeout(() => { try { require('@electron/remote').app.quit(); } catch { window.app.commands.executeCommandById('app:quit'); } }, 50); true`;
    if (this.cdp && !this.cdp.closed) { this.cdp.send('Runtime.evaluate', { expression: quit }, 5000).catch(() => {}); report.how = 'app.quit'; }
    const gone = () => !profilePids(userdata).length && !(this.pid && alive(this.pid));
    for (let i = 0; i < 40 && !gone(); i++) await sleep(250);
    if (!gone()) { report.how = 'SIGTERM'; for (const pid of profilePids(userdata)) { try { process.kill(pid, 'SIGTERM'); } catch {} } for (let i = 0; i < 20 && !gone(); i++) await sleep(250); }
    if (!gone()) { report.how = 'SIGKILL'; for (const pid of profilePids(userdata)) { try { process.kill(pid, 'SIGKILL'); } catch {} } for (let i = 0; i < 20 && !gone(); i++) await sleep(250); }
    this.cdp?.close();
    report.gone = gone();
    for (let i = 0; i < 20 && await portOpen(port); i++) await sleep(250);
    report.portClosed = !(await portOpen(port));
    if (report.gone) live.delete(this);
    return report;
  }
}

// Launches every device, runs fn(hosts) and always tears down; returns { value, teardown }.
export async function withHosts(devices, options, fn) {
  const hosts = devices.map(device => new Host(device, { ...options, shots: options.shots }));
  const teardown = [];
  try {
    await Promise.all(hosts.map(async host => { await host.launch(); await host.openVault(); }));
    return { value: await fn(Object.fromEntries(hosts.map(host => [host.name, host]))), teardown };
  } finally {
    for (const host of hosts) teardown.push(await host.quit().catch(error => ({ name: host.name, error: error.message, gone: false })));
  }
}
