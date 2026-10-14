import fs from 'node:fs';
import path from 'node:path';
import { Store } from './store.mjs';
import { stopOrphan } from './runner.mjs';
import { RunnerPool } from './pool.mjs';
import { pipelineConfig } from './tasks.mjs';
import { MediaManager, MediaError } from './media.mjs';
import { taskCode, toolLabel } from './presentation.mjs';
import { uploadStaged, OutboundMediaError } from './outbound-media.mjs';
import { ILink, trustedBase } from './ilink.mjs';
import { privateDir, readJson, writeJson, sleep, log, errorCode, isAlive } from './util.mjs';

// Status text for the model: fixed in the gateway config, or whatever Pi uses.
const modelLabel = config => config.modelSource === 'gateway' ? `${config.provider}/${config.model}` : '跟随 Pi 当前配置';

export function validateCredentials(value) {
  if (!value) return null;
  for (const key of ['token', 'userId', 'botId']) {
    if (typeof value[key] !== 'string' || !value[key].trim() || value[key].length > 4096) {
      throw new Error(`Invalid credential field: ${key}`);
    }
  }
  return { ...value, baseUrl: trustedBase(value.baseUrl) };
}

export class Gateway {
  constructor(config, dir, store, credentials, api = new ILink(credentials), runner) {
    this.config = { ...config, ...pipelineConfig(config), mediaOutDir: path.join(dir, 'media-out') }; this.dir = dir; this.store = store;
    this.credentials = credentials; this.api = api;
    this.runner = runner || new RunnerPool(this.config, privateDir(path.join(dir, 'sessions')));
    this.capacity = this.runner.capacity ?? 1;
    this.media = new MediaManager(dir, fetch, this.config);
    this.preparing = new Map();
    this.started = Date.now(); this.lastPoll = null; this.connection = 'connecting';
    this.controller = new AbortController(); this.stale = false;
  }
  status() {
    const active = [...this.preparing.values(), ...(this.runner.activeJobs || (this.runner.active ? [this.runner.active] : []))];
    return {
      pid: process.pid, phase: this.connection, startedAt: this.started, updatedAt: Date.now(),
      lastPollAt: this.lastPoll, model: modelLabel(this.config),
      piConfig: { source: this.config.modelSource || 'pi', reload: '每轮重新加载', extensions: true, mcp: true, quoteRouting: true },
      cwd: this.config.cwd, session: this.store.get('session'),
      activeTask: active[0]?.job.task_label || active[0]?.job.cron_code || null,
      lastTool: active[0]?.lastTool || null,
      thinking: this.config.modelSource === 'gateway' ? this.config.thinking : '跟随 Pi 当前配置', concurrency: this.capacity, taskTimeoutMs: this.config.taskTimeoutMs,
      capabilities: { memory: true, feedbackMemory: true, conversationalManagement: true, oneTimeSchedules: true, fullPiTools: true, parallelTasks: true, images: true, textFiles: true, files: true, videos: true, audio: true, voiceTranscripts: true, automaticTranscription: Boolean(this.config.transcribeCommand), outboundMedia: true, outboundVoice: true },
      activeTasks: active.map(item => ({ id: item.job.id.slice(0, 8), taskId: item.job.task_id?.slice(0, 8) || null,
        label: item.job.task_label || (item.job.task_id ? taskCode(this.store.tasks.resolve(item.job.task_id)) : '定时任务'),
        model: item.runtime?.model || null, mode: item.job.task_mode || 'write', startedAt: item.started, lastTool: item.lastTool || null })),
      counts: this.store.counts(), pendingReplies: this.store.pendingReplies(), cron: this.store.cron.counts(), memory: this.store.memory.status(), feedback: this.store.memory.feedback.status(),
    };
  }
  statusText() {
    const s = this.status();
    const phase = { connected: '在线', connecting: '连接中', reconnecting: '重连中' }[s.phase] || '运行中';
    const tasks = s.activeTasks.map(item => [
      `${item.label} · 已运行 ${Math.max(0, Math.floor((Date.now() - item.startedAt) / 1000))} 秒`,
      `进度：${toolLabel(item.lastTool)}`, item.model ? `实际模型：${item.model}` : '',
    ].filter(Boolean).join('\n\n')).join('\n\n');
    return [
      `Pi Gateway ${phase}`, `当前任务：${s.activeTasks.length ? `${s.activeTasks.length} 个` : '空闲'}`, tasks,
      `并行：${s.activeTasks.length}/${s.concurrency} · 排队：${s.counts.queued || 0}`,
      `待发送回复：${s.pendingReplies}`,
      `定时计划：${s.cron.enabled} 个启用 / 共 ${s.cron.total} 个`,
      `长期记忆：${({ on: '参考并学习', pause: '只参考', off: '关闭' })[s.memory.mode]} · ${s.memory.count} 条`,
      `小时反馈：${s.feedback.recording ? '正在记录' : '未记录新反馈'} · ${s.feedback.count} 条`,
      `模型：${s.model}`, `推理：${s.thinking || '按配置'}`,
      `任务时限：${s.taskTimeoutMs ? `${s.taskTimeoutMs / 60000} 分钟` : '按配置'}`,
      `工作目录：\n\n${s.cwd}`,
    ].filter(Boolean).join('\n\n');
  }
  cancelAll(reason = 'user') {
    for (const item of this.preparing.values()) item.controller.abort();
    this.runner.cancel(reason);
  }
  cancelJobs(ids) {
    for (const id of ids) this.preparing.get(id)?.controller.abort();
    if (this.runner.cancelJobs) this.runner.cancelJobs(ids);
    else if (this.runner.active && ids.includes(this.runner.active.job.id)) this.runner.cancel();
  }
  async poll() {
    const signal = this.controller.signal;
    let failures = 0;
    while (!signal.aborted) {
      try {
        const response = await this.api.updates(this.store.get('cursor'), signal);
        if (signal.aborted) break;
        this.store.ingest(response, this.credentials.userId);
        this.lastPoll = Date.now(); this.connection = 'connected'; failures = 0;
        // Prevent a tight spin if the upstream returns immediately with no data.
        await sleep(100, signal);
      } catch (error) {
        if (signal.aborted) break;
        if (Number(error.code) === -14) { this.stale = true; this.controller.abort(); break; }
        this.connection = 'reconnecting';
        log('poll_failed', { code: errorCode(error) });
        await sleep(Math.min(30000, 1000 * 2 ** Math.min(++failures, 5)), signal);
      }
    }
  }
  async dispatch() {
    const signal = this.controller.signal;
    let lastStatusWrite = 0, lastCronTick = -Infinity, lastMemoryTick = -Infinity;
    while (!signal.aborted) {
      if (this.store.handleReceived({ maxQueue: this.config.maxQueue, mergeWindowMs: this.config.mergeWindowMs, statusText: () => this.statusText() })) this.cancelAll();
      const cancelled = this.store.running().filter(job => job.status === 'cancel_requested').map(job => job.id);
      this.cancelJobs(cancelled);
      this.store.tasks.deliverMail({ maxQueue: this.config.maxQueue });
      if (Date.now() - lastStatusWrite > 2000) {
        // Changing or removing credentials revokes this channel instance promptly.
        const current = readJson(path.join(this.dir, 'credentials.json'));
        if (!current || current.token !== this.credentials.token || current.userId !== this.credentials.userId || current.botId !== this.credentials.botId) {
          this.controller.abort(); break;
        }
        writeJson(path.join(this.dir, 'status.json'), this.status());
        lastStatusWrite = Date.now();
      }
      // Wall-clock corrections must not suspend the scheduler's polling loop.
      const tick = performance.now();
      if (tick - lastCronTick >= 1000) {
        this.store.cron.tick({ maxQueue: this.config.maxQueue });
        lastCronTick = tick;
      }
      if (tick - lastMemoryTick >= 60000) {
        this.store.tx(() => this.store.memory.journal.tick());
        lastMemoryTick = tick;
      }
      await sleep(200, signal);
    }
  }
  async executeJob(job) {
    if (this.store.absorbCourtesy(job)) {
      log('task_courtesy_absorbed', { task: job.task_code, round: job.task_round });
      return;
    }
    log('task_started', { task: job.task_code || job.cron_code || 'legacy', round: job.task_round || 1 });
    let result;
    const controller = new AbortController();
    this.preparing.set(job.id, { job, controller, started: Date.now(), lastTool: '准备附件' });
    try {
      const prepared = await this.media.prepare(job, controller.signal);
      controller.signal.throwIfAborted();
      job.memory_snapshot = this.store.memory.snapshot(job);
      prepared.memory_snapshot = job.memory_snapshot;
      this.preparing.delete(job.id);
      result = await this.runner.run(prepared, pid => this.store.setPid(job.id, pid),
        request => this.store.control.execute(job, request, { maxQueue: this.config.maxQueue }));
    } catch (error) {
      log('runner_failed', { code: errorCode(error) });
      result = controller.signal.aborted ? { status: 'cancelled', text: '任务已停止，本轮未继续执行。已发生的操作不会自动撤销。' }
        : { status: 'failed', text: error instanceof MediaError ? error.message : '此轮任务未正常完成，其他任务可继续运行。为避免重复操作，不会自动重做。' };
    } finally { this.preparing.delete(job.id); }
    this.store.finish(job, result.status, result.text, result.media || [], result.memories || [], result.summary);
    log('task_finished', { task: job.task_code || job.cron_code || 'legacy', round: job.task_round || 1, status: result.status });
  }
  async work() {
    const signal = this.controller.signal, inflight = new Set();
    let failure;
    try {
      while (!signal.aborted) {
        if (failure) throw failure;
        while (!signal.aborted && inflight.size < this.capacity) {
          const job = this.store.nextJob({ maxConcurrent: this.capacity });
          if (!job) break;
          const pending = this.executeJob(job);
          inflight.add(pending);
          pending.then(() => inflight.delete(pending), error => { inflight.delete(pending); failure = error; });
        }
        await sleep(100, signal);
      }
    } finally {
      this.cancelAll('shutdown');
      await Promise.allSettled([...inflight]);
    }
    if (failure) throw failure;
  }
  async deliver(kind = 'all') {
    const signal = this.controller.signal;
    while (!signal.aborted) {
      const reply = this.store.nextReply(kind);
      if (!reply || !this.store.get('context')) { await sleep(300, signal); continue; }
      try {
        // Persist completed uploads before sending, so a send retry need not
        // upload again. Text and media lanes share per-job ordering, not HOL blocking.
        let response;
        if (reply.media_json) {
          const item = reply.upload_json ? JSON.parse(reply.upload_json)
            : await uploadStaged(this.api, JSON.parse(reply.media_json), reply.recipient, this.config.mediaOutDir, signal);
          if (!reply.upload_json) this.store.uploaded(reply.id, item);
          signal.throwIfAborted();
          response = await this.api.sendItem(reply.recipient, item, this.store.get('context'), reply.id, signal);
        } else response = await this.api.send(reply.recipient, reply.text, this.store.get('context'), reply.id, signal);
        this.store.sent(reply.id, response);
        await sleep(300, signal);
      } catch (error) {
        if (signal.aborted) break;
        if (reply.media_json && ![-2, -14].includes(Number(error.code)) && ((error instanceof OutboundMediaError && error.permanent) || reply.attempts >= 3)) this.store.mediaFailed(reply);
        else this.store.retry(reply);
        log('reply_deferred', { code: errorCode(error), attempts: reply.attempts + 1 });
        if (Number(error.code) === -14) { this.stale = true; this.controller.abort(); break; }
      }
    }
  }
  async run(outerSignal) {
    // Aborting the controller cancels all work once; work() also awaits in-flight jobs.
    const abort = () => this.controller.abort();
    outerSignal.addEventListener('abort', abort, { once: true });
    this.controller.signal.addEventListener('abort', () => this.cancelAll('shutdown'), { once: true });
    if (outerSignal.aborted) abort();
    const tasks = [];
    try {
      try { await this.api.notify(true, this.controller.signal); } catch {}
      tasks.push(this.poll(), this.dispatch(), this.work(), this.deliver('text'), this.deliver('media'));
      await Promise.all(tasks);
    } finally {
      abort();
      await Promise.allSettled(tasks);
      outerSignal.removeEventListener('abort', abort);
      try { await this.api.notify(false); } catch {}
    }
    return { stale: this.stale };
  }
}

export async function runGateway(config, dir, signal) {
  privateDir(dir);
  const store = new Store(path.join(dir, 'gateway.sqlite'));
  let staleToken = null;
  const offlineStatus = phase => writeJson(path.join(dir, 'status.json'), {
    pid: process.pid, phase, updatedAt: Date.now(), model: modelLabel(config),
    cwd: config.cwd, counts: store.counts(), pendingReplies: store.pendingReplies(),
  });
  try {
    for (const job of store.running()) {
      await stopOrphan(job);
      store.finish(job, 'interrupted', '网关曾意外中断，此任务不会自动重做，以免重复执行。请先检查已完成的操作，再决定是否重新下达任务。');
    }
    let lastPhase;
    while (!signal.aborted) {
      let credentials;
      try { credentials = validateCredentials(readJson(path.join(dir, 'credentials.json'))); }
      catch { offlineStatus('invalid_credentials'); await sleep(2000, signal); continue; }
      const phase = !credentials ? 'awaiting_login' : credentials.token === staleToken ? 'login_expired' : 'ready';
      if (phase !== lastPhase) { log(phase); lastPhase = phase; }
      if (phase !== 'ready') { offlineStatus(phase); await sleep(2000, signal); continue; }
      store.bind(credentials);
      const gateway = new Gateway(config, dir, store, credentials);
      const result = await gateway.run(signal);
      if (result.stale) staleToken = credentials.token;
    }
  } finally { offlineStatus('stopped'); store.close(); }
}

export function acquireLock(dir) {
  const lock = path.join(privateDir(dir), 'gateway.lock');
  try { fs.mkdirSync(lock, { mode: 0o700 }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const owner = readJson(path.join(lock, 'owner.json'));
    if (!owner) throw new Error('Gateway lock has no owner; inspect it locally before removing');
    if (isAlive(owner.pid)) throw new Error(`Gateway already running (PID ${owner.pid})`);
    fs.rmSync(lock, { recursive: true });
    fs.mkdirSync(lock, { mode: 0o700 });
  }
  writeJson(path.join(lock, 'owner.json'), { pid: process.pid });
  return () => fs.rmSync(lock, { recursive: true, force: true });
}
