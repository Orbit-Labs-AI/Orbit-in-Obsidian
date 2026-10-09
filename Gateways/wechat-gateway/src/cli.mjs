#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { stateDir, configFile, privateDir, readJson, writeJson, isAlive, log, errorCode } from './util.mjs';
import { runGateway, acquireLock } from './gateway.mjs';
import { login } from './login.mjs';
import { service } from './service.mjs';
import { PiRunner } from './runner.mjs';
import { pipelineConfig } from './tasks.mjs';
import { randomUUID } from 'node:crypto';

process.umask(0o077);
function loadConfig() {
  const config = readJson(configFile);
  if (!config) throw new Error('请先运行 node src/cli.mjs init');
  for (const key of ['piExecutable', 'cwd', ...(config.modelSource === 'gateway' ? ['provider', 'model', 'thinking'] : [])]) {
    if (typeof config[key] !== 'string' || !config[key]) throw new Error(`Invalid config: ${key}`);
  }
  if (!path.isAbsolute(config.piExecutable) || !path.isAbsolute(config.cwd)) throw new Error('Executable and cwd must be absolute paths');
  if (!fs.statSync(config.cwd).isDirectory()) throw new Error('cwd is not a directory');
  fs.accessSync(config.piExecutable, fs.constants.X_OK);
  if (config.thinking && !['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(config.thinking)) throw new Error('Invalid thinking level');
  if (!['pi', 'gateway'].includes(config.modelSource || 'pi')) throw new Error('Invalid modelSource');
  if (config.piAgentDir && (typeof config.piAgentDir !== 'string' || !path.isAbsolute(config.piAgentDir))) throw new Error('Invalid piAgentDir');
  for (const key of ['ffmpegExecutable', 'ffprobeExecutable']) if (config[key] !== undefined && (typeof config[key] !== 'string' || !path.isAbsolute(config[key]))) throw new Error(`Invalid ${key}`);
  if (config.transcribeCommand !== undefined && (!Array.isArray(config.transcribeCommand) || config.transcribeCommand.length < 2
    || config.transcribeCommand.some(arg => typeof arg !== 'string' || !arg || arg.includes('\0'))
    || !path.isAbsolute(config.transcribeCommand[0]) || !config.transcribeCommand.includes('{input}'))) throw new Error('Invalid transcribeCommand');
  if (!Number.isSafeInteger(config.taskTimeoutMs) || config.taskTimeoutMs < 1000 || config.taskTimeoutMs > 86400000) throw new Error('Invalid taskTimeoutMs');
  if (!Number.isSafeInteger(config.maxQueue) || config.maxQueue < 1 || config.maxQueue > 100) throw new Error('Invalid maxQueue');
  return { ...config, ...pipelineConfig(config) };
}

async function main() {
  const [command, action] = process.argv.slice(2);
  if (command === 'init') {
    privateDir(stateDir);
    if (!readJson(configFile)) {
      const managed = path.join(os.homedir(), '.pi/agent/bin/pi');
      const which = spawnSync('/usr/bin/which', ['pi'], { encoding: 'utf8' }).stdout.trim();
      const piExecutable = fs.existsSync(managed) ? managed : which;
      if (!piExecutable) throw new Error('Pi CLI not found');
      writeJson(configFile, {
        piExecutable, cwd: os.homedir(), modelSource: 'pi',
        taskTimeoutMs: 90 * 60_000, maxQueue: 20,
      });
    }
    loadConfig();
    console.log(`配置：${configFile}\n私有状态目录：${stateDir}`);
  } else if (command === 'run') {
    const config = loadConfig();
    const release = acquireLock(stateDir);
    const controller = new AbortController();
    const abort = () => controller.abort();
    process.once('SIGTERM', abort); process.once('SIGINT', abort); process.once('SIGHUP', abort);
    try { await runGateway(config, stateDir, controller.signal); }
    finally { release(); }
  } else if (command === 'login') {
    loadConfig(); await login(stateDir, process.argv.includes('--open'));
  } else if (command === 'status') {
    const status = readJson(path.join(stateDir, 'status.json'));
    const credentials = readJson(path.join(stateDir, 'credentials.json'));
    const running = status && isAlive(status.pid) && Date.now() - status.updatedAt < 10000 && status.phase !== 'stopped';
    console.log(JSON.stringify({ running: Boolean(running), bound: Boolean(credentials?.token && credentials?.userId), ...status, configFile, stateDir }, null, 2));
  } else if (command === 'service') {
    loadConfig(); await service(action, stateDir, configFile);
  } else if (command === 'doctor') {
    const config = loadConfig();
    const agentDir = config.piAgentDir || process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), '.pi/agent');
    const settings = readJson(path.join(agentDir, 'settings.json'), {});
    const provider = config.modelSource === 'gateway' ? config.provider : settings.defaultProvider;
    if (!provider) throw new Error('Configure a default provider in Pi first');
    const check = spawnSync(config.piExecutable, ['auth', 'check', '--provider', provider, '--json'], { encoding: 'utf8', timeout: 30000, cwd: config.cwd,
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir } });
    console.log(`Node ${process.version}\nPi：${config.piExecutable}\n模型配置：${config.modelSource === 'gateway' ? '网关固定设置' : '跟随 Pi，每轮刷新'}\n工具：跟随 Pi 完整配置；媒体通过专用附件工具发送\n工作目录：${config.cwd}`);
    console.log(check.stdout.trim() || '认证检查未返回结果');
    if (check.status !== 0) process.exitCode = 1;
  } else if (command === 'smoke-test') {
    const config = loadConfig();
    const runner = new PiRunner({ ...config, thinking: 'low', taskTimeoutMs: 120000 }, privateDir(path.join(stateDir, 'smoke-sessions')));
    const result = await runner.run({ id: 'smoke', task_mode: 'full', session_id: randomUUID(), text: '这是网关连通性测试。不要调用任何工具，不要读写文件。只回复：PI_GATEWAY_OK' });
    console.log(JSON.stringify(result, null, 2));
    if (result.status !== 'done' || !result.text.includes('PI_GATEWAY_OK')) process.exitCode = 1;
  } else {
    console.log('Pi WeChat Gateway\n\n  init\n  doctor\n  smoke-test\n  login [--open]\n  run\n  status\n  service install|start|stop|uninstall\n\n在项目目录运行 node src/cli.mjs <命令>。');
    if (command) process.exitCode = 2;
  }
}
main().catch(error => {
  // Error messages from JSON parsers or transports may contain credential text.
  log('fatal', { code: errorCode(error) });
  console.error('操作失败。请检查配置、进程状态及 README；为保护凭据，不输出原始错误正文。');
  process.exitCode = 1;
});
