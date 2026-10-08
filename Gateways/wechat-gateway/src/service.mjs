import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { privateDir, readJson, isAlive, sleep } from './util.mjs';

export const LABEL = 'local.pi-wechat-gateway';
export function xml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}
export async function service(action, dir, configFile) {
  if (process.platform !== 'darwin') throw new Error('This service installer currently supports macOS launchd only');
  const domain = `gui/${process.getuid()}`;
  const target = `${domain}/${LABEL}`;
  const plist = path.join(os.homedir(), 'Library/LaunchAgents', `${LABEL}.plist`);
  const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
  // Prefer a stable Homebrew symlink so an upgrade/cleanup does not break login startup.
  const node = ['/opt/homebrew/bin/node', '/usr/local/bin/node'].find(candidate => {
    try { return fs.realpathSync(candidate) === fs.realpathSync(process.execPath); } catch { return false; }
  }) || process.execPath;
  const run = (args, optional = false) => {
    const result = spawnSync('/bin/launchctl', args, { encoding: 'utf8' });
    if (!optional && result.status !== 0) throw new Error(`launchctl ${args[0]} failed: ${result.stderr.trim()}`);
    return result;
  };
  const waitForStop = async () => {
    // bootout can return before the old process has finished its shutdown.
    for (let n = 0; n < 100; n++) {
      const owner = readJson(path.join(dir, 'gateway.lock/owner.json'));
      if (!owner || !isAlive(owner.pid)) return;
      await sleep(250);
    }
    throw new Error('Gateway did not stop; check for a foreground run before installing the service');
  };
  const bootstrap = async () => {
    await waitForStop();
    // launchd may briefly reject reusing a label during asynchronous removal.
    for (let attempt = 0; attempt < 10; attempt++) {
      const result = run(['bootstrap', domain, plist], true);
      if (result.status === 0) return;
      if (attempt === 9) throw new Error(`launchctl bootstrap failed: ${result.stderr.trim()}`);
      await sleep(1000);
    }
  };
  if (action === 'install') {
    privateDir(dir);
    fs.mkdirSync(path.dirname(plist), { recursive: true });
    const log = path.join(dir, 'service.log');
    fs.closeSync(fs.openSync(log, 'a', 0o600)); fs.chmodSync(log, 0o600);
    const env = {
      HOME: os.homedir(),
      PATH: [path.dirname(node), path.join(os.homedir(), '.pi/agent/bin'), path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
      PI_WECHAT_STATE_DIR: dir, PI_WECHAT_CONFIG: configFile,
    };
    const strings = values => values.map(value => `<string>${xml(value)}</string>`).join('');
    const data = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key><array>${strings([node, cli, 'run'])}</array>
<key>WorkingDirectory</key><string>${xml(path.dirname(path.dirname(cli)))}</string>
<key>EnvironmentVariables</key><dict>${Object.entries(env).map(([k, v]) => `<key>${xml(k)}</key><string>${xml(v)}</string>`).join('')}</dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>15</integer><key>ExitTimeOut</key><integer>20</integer>
<key>ProcessType</key><string>Background</string><key>Umask</key><integer>63</integer>
<key>StandardOutPath</key><string>${xml(log)}</string>
<key>StandardErrorPath</key><string>${xml(log)}</string>
</dict></plist>\n`;
    run(['bootout', target], true);
    fs.writeFileSync(plist, data, { mode: 0o600 });
    await bootstrap();
    console.log(`已安装并启动后台服务：${plist}`);
  } else if (action === 'stop') {
    const result = run(['bootout', target], true);
    await waitForStop();
    console.log(result.status === 0 ? '后台服务已停止。再次启动可运行 service start。' : '服务未加载，或停止失败；请用 launchctl 检查。');
  } else if (action === 'start') {
    if (run(['print', target], true).status === 0) console.log('后台服务已运行。');
    else { await bootstrap(); console.log('后台服务已启动。'); }
  } else if (action === 'uninstall') {
    run(['bootout', target], true);
    fs.rmSync(plist, { force: true });
    console.log('已移除后台启动项。配置、凭据和历史记录保留在本机。');
  } else throw new Error('service requires install | start | stop | uninstall');
}
