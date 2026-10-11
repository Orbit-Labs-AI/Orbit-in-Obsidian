import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { replyChunks, taskLabel } from './presentation.mjs';
import { MAX_OUTPUT_COUNT } from './media-types.mjs';
import { MessageLinks, wireIds, quotedMessages } from './message-links.mjs';
import { CronJobs } from './cron.mjs';
import { Tasks } from './tasks.mjs';
import { redundantCourtesy } from './reply-context.mjs';
import { Memories } from './memory.mjs';
import { feedbackInput } from './feedback-policy.mjs';
import { GatewayControl } from './control.mjs';
import { normalizeItems, initializeMedia } from './media.mjs';

export const HELP = `直接发送文字、图片、视频、语音或文件即可。\n引用原消息或结果，继续同一任务。\n\n/task list：任务列表\n/task show T1：查看进度\n/task result T1：重发结果及附件\n/task help：任务与协作\n/status：运行情况\n/stop：停止当前和等待中的任务\n/last：重发最近结果及附件\n/cron help：定时任务（也可直接告诉我时间和内容）\n/memory：查看与管理长期记忆\n/help：此说明`;

export function decodeInbound(msg, owner) {
  if (!msg || msg.from_user_id !== owner || msg.group_id || msg.message_type !== 1 ||
      (msg.message_state !== undefined && msg.message_state !== 2)) return null;
  const items = Array.isArray(msg.item_list) ? msg.item_list : [];
  const content = normalizeItems(items);
  const identity = msg.message_id ?? msg.client_id ?? msg.seq;
  if (identity == null && !msg.create_time_ms) return null;
  const source = identity == null ? JSON.stringify([msg.create_time_ms, items]) : String(identity);
  return {
    id: createHash('sha256').update(`${owner}\0${source}`).digest('hex'),
    sender: owner, ...content, wireIds: wireIds(msg), quotes: quotedMessages(items),
    context: typeof msg.context_token === 'string' ? msg.context_token : '',
  };
}

export class Store {
  constructor(file) {
    this.db = new DatabaseSync(file);
    if (file !== ':memory:') fs.chmodSync(file, 0o600);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY, sender TEXT NOT NULL, text TEXT NOT NULL,
        unsupported INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL,
        session_id TEXT, created INTEGER NOT NULL, started INTEGER, finished INTEGER,
        result TEXT, pid INTEGER
      );
      CREATE TABLE IF NOT EXISTS outbox (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
        recipient TEXT NOT NULL, text TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt INTEGER NOT NULL DEFAULT 0, sent INTEGER
      );
      CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status, created);
      CREATE INDEX IF NOT EXISTS outbox_pending ON outbox(sent, seq);`);
    initializeMedia(this.db);
    const jobColumns = new Set(this.db.prepare('PRAGMA table_info(jobs)').all().map(row => row.name));
    if (!jobColumns.has('result_media_json')) this.db.exec("ALTER TABLE jobs ADD COLUMN result_media_json TEXT NOT NULL DEFAULT '[]'");
    const outboxColumns = new Set(this.db.prepare('PRAGMA table_info(outbox)').all().map(row => row.name));
    for (const [name, type] of Object.entries({ media_json: 'TEXT', upload_json: 'TEXT', failed: 'INTEGER' })) {
      if (!outboxColumns.has(name)) this.db.exec(`ALTER TABLE outbox ADD COLUMN ${name} ${type}`);
    }
    this.cron = new CronJobs(this);
    if (!this.get('session')) this.set('session', randomUUID());
    this.tasks = new Tasks(this);
    this.links = new MessageLinks(this);
    this.db.exec('CREATE INDEX IF NOT EXISTS outbox_job ON outbox(job_id,seq)');
    this.memory = new Memories(this);
    this.control = new GatewayControl(this);
  }
  close() { this.db.close(); }
  get(key) { return this.db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value || ''; }
  set(key, value) {
    this.db.prepare('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
  }
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  bind(credentials) {
    const identity = JSON.stringify([credentials.botId, credentials.userId]);
    if (identity === this.get('binding')) return;
    this.tx(() => {
      this.db.prepare("UPDATE jobs SET status='cancelled' WHERE status IN ('received','queued','running','cancel_requested')").run();
      this.db.exec('DELETE FROM outbox');
      this.cron.pauseOnRebind();
      this.tasks.resetBinding();
      this.set('binding', identity);
      this.set('cursor', ''); this.set('context', ''); this.set('session', randomUUID());
    });
    this.links.backfillMediaReferences();
  }
  ingest(response, owner) {
    // Persist inbox and continuation cursor in ONE transaction. A crash cannot
    // acknowledge a batch that was never durably enqueued.
    this.tx(() => {
      for (const raw of response.msgs || []) {
        if (raw && typeof raw === 'object') this.links.echo(raw, owner);
        const msg = decodeInbound(raw, owner);
        if (!msg) continue;
        const inserted = this.db.prepare(`INSERT OR IGNORE INTO jobs
          (id,sender,text,unsupported,status,created,media_json,unsupported_reason,direct_text,wire_ids_json,quote_json,memory_text,feedback_text,feedback_epoch,summary_epoch) VALUES (?,?,?,?,'received',?,?,?,?,?,?,?,?,?,?)`)
          .run(msg.id, msg.sender, msg.text.slice(0, 32001), Number(msg.unsupported), Date.now(), JSON.stringify(msg.media), msg.unsupported_reason,
            (msg.direct_text ?? msg.text).slice(0, 32001), JSON.stringify(msg.wireIds), JSON.stringify(msg.quotes), (msg.memory_text || '').slice(0, 32001),
            (feedbackInput(msg.feedback_text) || '').slice(0, 32001), this.memory.feedback.receiptEpoch(), this.memory.journal.receiptEpoch());
        // A replayed old message must not roll back a fresher reply context.
        if (inserted.changes && msg.context) { this.set('context', msg.context); this.db.exec('UPDATE outbox SET next_attempt=0 WHERE sent IS NULL'); }
      }
      if (typeof response.get_updates_buf === 'string') this.set('cursor', response.get_updates_buf);
    });
  }
  enqueueReply(to, text, { taskId = null, jobId = null, heading = '' } = {}) {
    if (taskId && !heading) heading = taskLabel(this.tasks.resolve(taskId));
    if (heading && text.startsWith(heading + '\n')) text = text.slice(heading.length + 1);
    for (const content of replyChunks(text, { heading })) {
      const id = `pi-wx-${randomUUID()}`;
      this.db.prepare('INSERT INTO outbox(id,recipient,text,binding,task_id,job_id) VALUES (?,?,?,?,?,?)')
        .run(id, to, content, this.get('binding'), taskId, jobId);
      if (taskId) this.links.record('out', id, taskId, jobId, content, [id]);
    }
  }
  enqueueMedia(to, media, { taskId = null, jobId = null } = {}) {
    if (!Array.isArray(media) || media.length > MAX_OUTPUT_COUNT) throw new Error('Invalid media output count');
    for (const item of media) {
      if (item.caption) this.enqueueReply(to, item.caption, { taskId, jobId });
      const id = `pi-wx-${randomUUID()}`;
      this.db.prepare('INSERT INTO outbox(id,recipient,text,binding,task_id,job_id,media_json) VALUES (?,?,\'\',?,?,?,?)')
        .run(id, to, this.get('binding'), taskId, jobId, JSON.stringify(item));
      if (taskId) this.links.record('out', id, taskId, jobId, '', [id]);
    }
  }
  counts() {
    return Object.fromEntries(this.db.prepare('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status').all().map(row => [row.status, row.n]));
  }
  handleReceived({ maxQueue, statusText, mergeWindowMs = 0 }) {
    let stop = false;
    const incoming = this.db.prepare("SELECT * FROM jobs WHERE status='received' ORDER BY rowid").all();
    this.tx(() => {
      for (const job of incoming) {
        const command = job.text.toLowerCase();
        let reply;
        if (job.unsupported) reply = job.unsupported_reason || '消息含无法处理的内容，本轮不会只执行其中的文字。请改发受支持的图片或纯文字。';
        else if (job.text.length > 32000) reply = '消息过长，请拆分为较小的任务（每条最多 32000 字符）。';
        else if (['/help', '帮助'].includes(command)) reply = HELP;
        else if (['/status', '状态'].includes(command)) reply = statusText();
        else if (['/stop', '停止'].includes(command)) {
          this.db.exec("UPDATE jobs SET status='cancelled' WHERE status='queued'; UPDATE jobs SET status='cancel_requested' WHERE status='running'");
          this.tasks.cancelMail();
          stop = true; reply = '已清空等待队列和待处理协作答复，并请求停止全部运行任务。已发生的修改不会自动撤销。';
        } else if (['/new', '新会话'].includes(command)) {
          const counts = this.counts();
          if (counts.running || counts.queued || counts.cancel_requested) reply = '还有任务未结束，请先发 /stop，等停止后再发 /new。';
          else {
            this.set('session', randomUUID()); this.set('focused_task', ''); this.set('last_task', '');
            reply = '已开始新会话，恢复独立任务模式。旧会话仍保存在本机，不会删除文件。';
          }
        } else if (command === '/last') {
          job.replyTaskId = this.get('focused_task') || this.get('last_task') || null;
          if (job.replyTaskId) job.replyMedia = JSON.parse(this.db.prepare('SELECT result_media_json FROM jobs WHERE task_id=? AND result IS NOT NULL ORDER BY finished DESC,rowid DESC LIMIT 1').get(job.replyTaskId)?.result_media_json || '[]');
          reply = this.tasks.lastResult() || this.db.prepare(`SELECT result FROM jobs WHERE session_id=? AND result IS NOT NULL
            ORDER BY finished DESC LIMIT 1`).get(this.get('session'))?.result || '当前会话还没有任务结果。';
        } else if (/^\/memory(?:\s|$)/i.test(job.text)) reply = this.memory.command(job.text, job.sender);
        else if (/^\/cron(?:\s|$)/i.test(job.text)) reply = this.cron.command(job.text, job.sender, { maxQueue });
        else if (/^\/task(?:\s|$)/i.test(job.text) || !job.text.startsWith('/')) {
          const feedbackReceipt = this.memory.feedback.capture(job);
          reply = this.tasks.handle(job, { maxQueue, mergeWindowMs });
          reply = [reply, feedbackReceipt].filter(Boolean).join('\n\n');
          const status = this.db.prepare('SELECT status FROM jobs WHERE id=?').get(job.id).status;
          if (status === 'queued' || status === 'merged') {
            // Keep originals quotable while work is pending, without a start receipt.
            this.links.inbound(job, job.replyTaskId);
            if (reply) this.enqueueReply(job.sender, reply, { taskId: job.replyTaskId, jobId: job.id });
            continue;
          }
        } else reply = '未知命令，发送 /help 查看帮助。自然语言任务请直接发送。';
        this.db.prepare("UPDATE jobs SET status='control',finished=? WHERE id=?").run(Date.now(), job.id);
        if (job.replyTaskId) this.links.inbound(job, job.replyTaskId);
        this.enqueueReply(job.sender, reply, { taskId: job.replyTaskId, jobId: job.id });
        if (job.replyMedia?.length) this.enqueueMedia(job.sender, job.replyMedia, { taskId: job.replyTaskId, jobId: job.id });
      }
    });
    return stop;
  }
  nextJob(options) { return this.tx(() => this.tasks.claim(options)); }
  setPid(id, pid) { this.db.prepare('UPDATE jobs SET pid=? WHERE id=?').run(pid, id); }
  running() { return this.db.prepare("SELECT * FROM jobs WHERE status IN ('running','cancel_requested')").all(); }
  absorbCourtesy(job, now = Date.now()) {
    return this.tx(() => {
      const kind = redundantCourtesy(this, job, now);
      if (!kind) return false;
      // Retain the inbox/quote identity, but no new model round, result or summary.
      // In particular, do not bury the last substantive S report under small talk.
      this.db.prepare("UPDATE jobs SET status='done',reply_suppressed=?,finished=?,pid=NULL WHERE id=?").run(kind, now, job.id);
      this.tasks.finished(job, 'done', '', false);
      return true;
    });
  }
  finish(job, status, text, media = [], proposals = [], summary = null) {
    const now = Date.now();
    return this.tx(() => {
      const current = this.db.prepare('SELECT status FROM jobs WHERE id=?').get(job.id);
      // A repeated completion must not rewrite history or enqueue another reply.
      if (!current || !['running', 'cancel_requested'].includes(current.status)) return false;
      // Give each scheduled execution a resumable task, never the whole plan.
      if (!job.task_id && job.cron_id) {
        const task = this.tasks.create(job.sender, `定时：${job.text.slice(0, 60)}`);
        this.db.prepare('UPDATE tasks SET session_id=? WHERE id=?').run(job.session_id, task.id);
        this.db.prepare('UPDATE jobs SET task_id=? WHERE id=?').run(task.id, job.id);
        job = { ...job, task_id: task.id };
      }
      const wasCancelled = current.status === 'cancel_requested';
      if (wasCancelled && job.task_id) status = 'cancelled';
      if (status !== 'done' || wasCancelled) media = [];
      const memoryText = text;
      const remembered = status === 'done' && !wasCancelled ? this.memory.learn(job, proposals, job.memory_snapshot, now) : 0;
      if (remembered) text += `\n\n这次记下了 ${remembered} 条长期信息；想查看或删除，直接告诉我就好。`;
      this.db.prepare('UPDATE jobs SET status=?,result=?,result_media_json=?,finished=?,pid=NULL WHERE id=?').run(status, text, JSON.stringify(media), now, job.id);
      this.memory.journal.record(job, status, memoryText, summary, job.memory_snapshot, now);
      this.tasks.finished(job, status, text, wasCancelled);
      const label = job.task_id ? taskLabel(this.tasks.resolve(job.task_id)) : '任务结果';
      this.enqueueReply(job.sender, text, { taskId: job.task_id, jobId: job.id, heading: label });
      this.enqueueMedia(job.sender, media, { taskId: job.task_id, jobId: job.id });
      return true;
    });
  }
  nextReply(kind = 'all') {
    const filter = kind === 'media' ? 'AND o.media_json IS NOT NULL' : kind === 'text' ? 'AND o.media_json IS NULL' : '';
    return this.db.prepare(`SELECT o.* FROM outbox o WHERE o.sent IS NULL AND o.failed IS NULL AND o.next_attempt<=? ${filter}
      AND NOT EXISTS(SELECT 1 FROM outbox earlier WHERE earlier.seq<o.seq AND earlier.job_id IS o.job_id AND earlier.sent IS NULL AND earlier.failed IS NULL)
      ORDER BY o.seq LIMIT 1`).get(Date.now()) || null;
  }
  uploaded(id, item) {
    this.db.prepare('UPDATE outbox SET upload_json=? WHERE id=? AND sent IS NULL').run(JSON.stringify(item), id);
  }
  mediaFailed(reply) {
    this.tx(() => {
      const changed = this.db.prepare('UPDATE outbox SET failed=? WHERE id=? AND failed IS NULL AND sent IS NULL').run(Date.now(), reply.id);
      if (!changed.changes) return;
      this.enqueueReply(reply.recipient, '有一个附件未能发送。可以回复我重试，或换成较小的文件。', { taskId: reply.task_id, jobId: reply.job_id });
    });
  }
  sent(id, response) {
    this.tx(() => {
      const reply = this.db.prepare('SELECT * FROM outbox WHERE id=?').get(id);
      if (!reply) return;
      this.db.prepare('UPDATE outbox SET sent=? WHERE id=?').run(Date.now(), id);
      this.links.sent(reply, response);
    });
  }
  retry(reply) {
    const delay = Math.min(60000, 2000 * 2 ** Math.min(reply.attempts, 5));
    this.db.prepare('UPDATE outbox SET attempts=attempts+1,next_attempt=? WHERE id=?').run(Date.now() + delay, reply.id);
  }
  pendingReplies() { return this.db.prepare('SELECT COUNT(*) AS n FROM outbox WHERE sent IS NULL AND failed IS NULL').get().n; }
}
