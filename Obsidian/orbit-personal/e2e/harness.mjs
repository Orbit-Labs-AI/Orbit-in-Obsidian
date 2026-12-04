import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const { Host } = await import(process.env.ORBIT_E2E_HOST ? pathToFileURL(path.resolve(process.env.ORBIT_E2E_HOST)).href : '../../orbit-collab-core/e2e/host.mjs');

export const TOOL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PLUGINS = Object.freeze(['orbit-personal', 'orbit-board', 'orbit-notify', 'orbit-split-explorer', 'orbit-diagrams', 'orbit-pdf']);
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function portBase() {
  const value = Number(process.env.ORBIT_E2E_PORT_BASE);
  if (!Number.isInteger(value) || value < 1024 || value > 65520) throw new Error('Set ORBIT_E2E_PORT_BASE to a free block of ten ports (1024 to 65520) and run through the slot wrapper.');
  return value;
}

function insideGitWorkTree(folder) {
  try { execFileSync('git', ['-C', folder, 'rev-parse', '--is-inside-work-tree'], { stdio: ['ignore', 'pipe', 'ignore'] }); return true; } catch { return false; }
}

export async function tempRoot() {
  const chosen = process.env.ORBIT_E2E_TMP;
  if (!chosen) throw new Error('Set ORBIT_E2E_TMP to a folder outside any Git work tree and outside every vault.');
  await mkdir(chosen, { recursive: true });
  const root = await realpath(chosen);
  if (insideGitWorkTree(root)) throw new Error(`${root} lies inside a Git work tree; choose another ORBIT_E2E_TMP.`);
  for (let folder = root; folder !== path.dirname(folder); folder = path.dirname(folder)) {
    if (existsSync(path.join(folder, '.obsidian'))) throw new Error(`${root} lies inside a vault (${folder}); choose another ORBIT_E2E_TMP.`);
  }
  return root;
}

export function git(cwd, args, env = {}) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Person', GIT_AUTHOR_EMAIL: 'person@example.invalid', GIT_COMMITTER_NAME: 'Person', GIT_COMMITTER_EMAIL: 'person@example.invalid', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
}

export async function buildInto(folder) {
  execFileSync(process.execPath, [path.join(TOOL_DIR, 'build.mjs'), '--out', folder], { cwd: TOOL_DIR, stdio: ['ignore', 'pipe', 'pipe'] });
  return folder;
}

export async function installBuild(vault, build, plugins = PLUGINS, { guide = false } = {}) {
  const config = path.join(vault, '.obsidian');
  await mkdir(path.join(config, 'plugins'), { recursive: true });
  for (const id of plugins) await cp(path.join(build, id), path.join(config, 'plugins', id), { recursive: true });
  await writeFile(path.join(config, 'community-plugins.json'), `${JSON.stringify(plugins, null, 2)}\n`);
  const appFile = path.join(config, 'app.json');
  const app = existsSync(appFile) ? JSON.parse(await readFile(appFile, 'utf8')) : {};
  await writeFile(appFile, `${JSON.stringify({ ...app, trashOption: 'local', nativeMenus: false }, null, 2)}\n`);
  if (guide || !plugins.includes('orbit-personal')) return;
  const dataFile = path.join(config, 'plugins', 'orbit-personal', 'data.json');
  const data = existsSync(dataFile) ? JSON.parse(await readFile(dataFile, 'utf8')) : {};
  await writeFile(dataFile, `${JSON.stringify({ ...data, guide: 'dismissed' }, null, 2)}\n`);
}

export async function writeNotes(vault, notes) {
  for (const [name, text] of Object.entries(notes)) {
    const file = path.join(vault, ...name.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  }
}

export function device(env, name, index, vault) {
  const root = path.join(env, 'devices', name);
  return { name, vault, home: path.join(root, 'home'), userdata: path.join(root, 'userdata'), port: portBase() + index, log: path.join(env, 'results', `${name}-obsidian.log`) };
}

export class Run {
  constructor(results) { this.results = results; this.checks = []; this.notes = []; this.shots = []; this.failed = false; }
  check(label, ok, evidence = '') {
    const passed = Boolean(ok);
    this.checks.push({ label, ok: passed, evidence: typeof evidence === 'string' ? evidence.slice(0, 600) : JSON.stringify(evidence).slice(0, 600) });
    if (!passed) this.failed = true;
    console.log(`  ${passed ? 'ok  ' : 'FAIL'} ${label}${evidence ? ` — ${typeof evidence === 'string' ? evidence.slice(0, 200) : JSON.stringify(evidence).slice(0, 200)}` : ''}`);
    return passed;
  }
  note(text) { this.notes.push(text); console.log(`  note ${text}`); }
  async shot(host, name) { const file = await host.screenshot(name); if (file) this.shots.push(file); return file; }
}

export async function launch(dev, { shots, log = message => console.log(message), plugins = null } = {}) {
  await mkdir(path.dirname(dev.log), { recursive: true });
  const host = new Host(dev, { shots, log });
  await host.launch();
  await host.openVault();
  let wanted = plugins;
  if (!wanted) {
    const cfg = path.join(dev.vault, '.obsidian', 'community-plugins.json');
    wanted = existsSync(cfg) ? JSON.parse(await readFile(cfg, 'utf8')) : PLUGINS;
  }
  const enabled = await host.enablePlugins(wanted);
  if (enabled.missing.length || Object.keys(enabled.errors).length) throw new Error(`${dev.name}: plugins did not load: ${JSON.stringify(enabled)}`);
  await host.waitFor(() => window.app.plugins.plugins['orbit-personal']?.api?.status?.().state === 'ready', [], { timeout: 90000, label: 'Orbit in Obsidian Personal ready' });
  return host;
}

export async function viewport(host, width, height = 900) {
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
}

export async function theme(host, dark) {
  await host.eval(value => { document.body.classList.toggle('theme-dark', value); document.body.classList.toggle('theme-light', !value); return true; }, dark);
  await sleep(300);
}

export async function axTree(host, selector) {
  await host.cdp.send('Accessibility.enable').catch(() => {});
  const { root } = await host.cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await host.cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  if (!nodeId) return [];
  const { node } = await host.cdp.send('DOM.describeNode', { nodeId });
  const { nodes } = await host.cdp.send('Accessibility.getFullAXTree');
  const byId = new Map(nodes.map(item => [item.nodeId, item]));
  const start = nodes.find(item => item.backendDOMNodeId === node.backendNodeId);
  const out = [];
  const visit = (item, depth) => {
    if (!item || depth > 40) return;
    const role = item.role?.value || '', name = item.name?.value || '';
    if (!item.ignored && role && !['generic', 'none', 'StaticText', 'InlineTextBox', 'LineBreak'].includes(role)) out.push({ role, name, focusable: Boolean(item.properties?.find(prop => prop.name === 'focusable')?.value?.value), depth });
    for (const child of item.childIds || []) visit(byId.get(child), depth + 1);
  };
  visit(start, 0);
  return out;
}

export async function newEnvironment() {
  const root = await tempRoot();
  const env = await mkdtemp(path.join(root, 'personal-'));
  await mkdir(path.join(env, 'results'), { recursive: true });
  return env;
}

export async function writeResults(env, record) {
  const file = path.join(env, 'results', 'results.json');
  await writeFile(file, `${JSON.stringify(record, null, 2)}\n`);
  return file;
}

export async function removeEnvironment(env) { await rm(env, { recursive: true, force: true }); }

export async function readText(file) { return readFile(file, 'utf8'); }
