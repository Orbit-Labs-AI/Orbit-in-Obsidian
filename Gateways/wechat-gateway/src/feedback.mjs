// The gateway is the only feedback writer. No transcript scans or model extraction.
import { CronExpressionParser } from 'cron-parser';
import { DEFAULT_TIMEZONE, formatCronTime } from './cron.mjs';
import { FEEDBACK_LIMIT, FEEDBACK_CONTEXT_LIMIT, FEEDBACK_CONTEXT_COUNT, feedbackInput, validateFeedback } from './feedback-policy.mjs';

export class FeedbackInputError extends Error {}
const invalid = text => new FeedbackInputError(text);
const DAY = 86400000;
export const FEEDBACK_HELP = `小时反馈记忆（默认关闭，与长期偏好分开保存）
/memory feedback on：开启，只记录开启后的明确反馈
/memory feedback off：停止记录，保留已有反馈
/memory feedback list [YYYY-MM-DD] [页码]：按北京时间查看当天记录
/memory feedback show F1：查看原文和时间
/memory feedback forget F1：删除一条反馈
开启后发送“小时反馈：完成了什么；卡在哪里；下一步是什么”。不必凑齐这些项目，保留你的原文，不推测完成状态。
仅接收亲自输入的文字；引用消息时只记录你新写的反馈，不保存引用原文、语音转写或附件。不扫描旧聊天、不补存停用期间的反馈。
/memory pause 或 off 同时停止反馈记录；off 也停止自动读取。clear confirm 会连同反馈一起清空并关闭记录。反馈保留至删除，上限 ${FEEDBACK_LIMIT} 条，满后明确拒绝，不自动删旧记录。
创建复盘计划时需明确附带反馈读取范围（hour 或 day），不会自动新增提醒。`;

export function feedbackDate(time, timezone = DEFAULT_TIMEZONE) {
  try {
    const parts = new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(time);
    const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${value.year}-${value.month}-${value.day}`;
  } catch { throw invalid('反馈时区或时间无效。'); }
}

export function feedbackDay(date, timezone = DEFAULT_TIMEZONE) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date) throw invalid('请提供有效日期 YYYY-MM-DD。');
  feedbackDate(Date.parse(date), timezone);
  // Iterate a bounded set of local midnights: offsets and DST need not be 24h.
  const iterator = CronExpressionParser.parse('0 0 * * *', { currentDate: Date.parse(date) - 2 * DAY, tz: timezone });
  for (let n = 0; n < 5; n++) {
    const start = iterator.next().getTime();
    if (feedbackDate(start, timezone) === date) return { start, end: iterator.next().getTime() };
  }
  throw invalid('该时区不存在这一天，请核对日期。');
}

export class FeedbackMemories {
  constructor(memory) {
    this.memory = memory; this.store = memory.store; this.db = memory.db;
    const settings = new Set(this.db.prepare('PRAGMA table_info(memory_settings)').all().map(row => row.name));
    if (!settings.has('feedback_enabled')) this.db.exec('ALTER TABLE memory_settings ADD COLUMN feedback_enabled INTEGER NOT NULL DEFAULT 0');
    const jobs = new Set(this.db.prepare('PRAGMA table_info(jobs)').all().map(row => row.name));
    for (const name of ['feedback_text', 'feedback_epoch']) {
      if (!jobs.has(name)) this.db.exec(`ALTER TABLE jobs ADD COLUMN ${name} TEXT NOT NULL DEFAULT ''`);
    }
    this.db.exec(`CREATE TABLE IF NOT EXISTS feedback_memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT, binding TEXT NOT NULL, source_job TEXT NOT NULL,
      text TEXT NOT NULL, received_at INTEGER NOT NULL, saved_at INTEGER NOT NULL,
      UNIQUE(binding,source_job)
    );
    CREATE INDEX IF NOT EXISTS feedback_time ON feedback_memories(binding,received_at,id);`);
  }
  status() {
    const settings = this.memory.settings();
    return { enabled: Boolean(settings.feedback_enabled), recording: settings.mode === 'on' && Boolean(settings.feedback_enabled),
      count: this.db.prepare('SELECT COUNT(*) n FROM feedback_memories WHERE binding=?').get(settings.binding).n };
  }
  receiptEpoch() {
    const settings = this.memory.settings();
    return settings.mode === 'on' && settings.feedback_enabled ? settings.epoch : '';
  }
  // Invoked only for newly received owner messages, inside the inbox transaction.
  capture(job, now = Date.now()) {
    const text = feedbackInput(job.feedback_text);
    if (!text || job.unsupported || job.cron_id || job.task_kind !== 'user' ||
        JSON.parse(this.store.get('binding') || '[]')[1] !== job.sender) return '';
    const settings = this.memory.settings();
    if (!settings.feedback_enabled || settings.mode !== 'on') return '本条小时反馈未存入长期记忆：反馈记录未开启，或记忆学习已暂停/关闭。';
    if (!job.feedback_epoch || job.feedback_epoch !== settings.epoch) return '本条小时反馈未保存：接收后记忆设置已改变，或接收时尚未开启记录。需要保存时请在开启确认后重新提交。';
    try { validateFeedback(text); } catch (error) { return error.message; }
    let row = this.db.prepare('SELECT id FROM feedback_memories WHERE binding=? AND source_job=?').get(settings.binding, job.id);
    if (!row) {
      if (this.status().count >= FEEDBACK_LIMIT) return `本条小时反馈未保存：已达到 ${FEEDBACK_LIMIT} 条上限，请先删除不再需要的反馈。旧记录未被自动删除。`;
      const result = this.db.prepare('INSERT INTO feedback_memories(binding,source_job,text,received_at,saved_at) VALUES (?,?,?,?,?)')
        .run(settings.binding, job.id, text, job.created, now);
      row = { id: Number(result.lastInsertRowid) };
    }
    return `已保存小时反馈 F${row.id} · ${formatCronTime(job.created)}。原文保留至你删除，不代表其中的计划已经完成。`;
  }
  resolve(id) {
    if (!/^F[1-9]\d{0,12}$/i.test(id || '')) throw invalid('请指定反馈编号，例如 F1。');
    const row = this.db.prepare('SELECT * FROM feedback_memories WHERE binding=? AND id=?').get(this.store.get('binding'), Number(id.slice(1)));
    if (!row) throw invalid('没有找到这条小时反馈。');
    return row;
  }
  rows(start, end, limit, offset = 0, reverse = false) {
    return this.db.prepare(`SELECT * FROM feedback_memories WHERE binding=? AND received_at>=? AND received_at<?
      ORDER BY received_at ${reverse ? 'DESC' : 'ASC'},id ${reverse ? 'DESC' : 'ASC'} LIMIT ? OFFSET ?`)
      .all(this.store.get('binding'), start, end, limit, offset);
  }
  count(start, end) {
    return this.db.prepare('SELECT COUNT(*) n FROM feedback_memories WHERE binding=? AND received_at>=? AND received_at<?')
      .get(this.store.get('binding'), start, end).n;
  }
  clear() {
    this.db.prepare('DELETE FROM feedback_memories WHERE binding=?').run(this.store.get('binding'));
    this.db.prepare('UPDATE memory_settings SET feedback_enabled=0 WHERE binding=?').run(this.store.get('binding'));
  }
  captureContext(job) {
    if (job.cron_id || job.task_kind !== 'user' || this.memory.settings().mode === 'off') return null;
    const saved = this.db.prepare(`SELECT f.id FROM feedback_memories f JOIN jobs j ON j.id=f.source_job
      WHERE f.binding=? AND (j.id=? OR j.merged_into=?) ORDER BY j.rowid`).all(this.store.get('binding'), job.id, job.id)
      .map(row => `F${row.id}`);
    return saved.length || feedbackInput(job.feedback_text) ? { recording: this.status().recording, saved } : null;
  }
  snapshot(job, now = Date.now()) {
    if (!job.cron_id || job.feedback_binding !== this.store.get('binding') ||
        JSON.parse(job.feedback_binding || '[]')[1] !== job.sender || !['hour', 'day'].includes(job.feedback_window)) return null;
    const timezone = job.feedback_timezone || DEFAULT_TIMEZONE, anchor = job.cron_due ?? job.created;
    const end = Math.min(anchor, now), start = job.feedback_window === 'hour' ? anchor - 3600000 : feedbackDay(feedbackDate(anchor, timezone), timezone).start;
    const context = { window: job.feedback_window, timezone, start: new Date(start).toISOString(), end: new Date(end).toISOString(), records: [] };
    if (this.memory.settings().mode === 'off') return { ...context, disabled: true };
    const total = this.count(start, end);
    for (const row of this.rows(start, end, FEEDBACK_CONTEXT_COUNT, 0, true)) {
      const item = { id: `F${row.id}`, receivedAt: new Date(row.received_at).toISOString(), text: row.text };
      if (JSON.stringify([...context.records, item]).length > FEEDBACK_CONTEXT_LIMIT) break;
      context.records.push(item);
    }
    context.records.reverse();
    return { ...context, total, omitted: total - context.records.length };
  }
  handle(action, params, sender, now = Date.now()) {
    if (JSON.parse(this.store.get('binding') || '[]')[1] !== sender) throw invalid('只有当前绑定者可以管理反馈记忆。');
    if (['on', 'off'].includes(action)) {
      if (action === 'on' && this.memory.settings().mode !== 'on') throw invalid('记忆学习当前已暂停或关闭；不会替你重新开启。请先明确恢复记忆，再开启反馈记录。');
      const enabled = Number(action === 'on');
      if (this.memory.settings().feedback_enabled !== enabled) {
        this.db.prepare('UPDATE memory_settings SET feedback_enabled=? WHERE binding=?').run(enabled, this.store.get('binding'));
        this.memory.invalidate();
      }
      return action === 'on' ? '已开启小时反馈记忆。今后请以“小时反馈：”开头提交自己的进展；收到后由网关直接保存原文和时间，并返回 F 编号。不会读取旧聊天，也不会自动创建提醒。'
        : '已停止保存新的小时反馈，已有记录仍保留，可查看或删除；暂停或删除复盘计划需要另行提出。';
    }
    if (action === 'show' || action === 'forget') {
      const row = this.resolve(params.id);
      if (action === 'forget') {
        this.db.prepare('DELETE FROM feedback_memories WHERE binding=? AND id=?').run(this.store.get('binding'), row.id);
        this.memory.invalidate();
        return `已删除小时反馈 F${row.id}。不会从旧消息补存；原聊天、已发送内容和备份不会随之删除。`;
      }
      return `小时反馈 F${row.id}\n${row.text}\n接收：${formatCronTime(row.received_at)}\n保存：${new Date(row.saved_at).toISOString()}\n来源：你主动提交的文字原文，保留至删除。`;
    }
    if (action === 'list') {
      const timezone = params.timezone || DEFAULT_TIMEZONE, date = params.date || feedbackDate(now, timezone);
      if (params.page && !/^[1-9]\d{0,3}$/.test(params.page)) throw invalid('页码需要是正整数。');
      const { start, end } = feedbackDay(date, timezone), count = this.count(start, end), page = Number(params.page || 1), pages = Math.max(1, Math.ceil(count / 10));
      if (page > pages) throw invalid(`共 ${pages} 页。`);
      const state = this.status();
      return `小时反馈记忆：${state.recording ? '正在记录' : '未记录新反馈'}；${date} · ${timezone} · ${count} 条（${page}/${pages} 页）\n` +
        (count ? this.rows(start, end, 10, (page - 1) * 10).map(row => `F${row.id} · ${formatCronTime(row.received_at, timezone)}\n${row.text}`).join('\n\n') : '当天没有已保存的反馈，不代表当天没有做事。');
    }
    throw invalid(FEEDBACK_HELP);
  }
  command(rest, sender) {
    const [action = 'list', ...args] = rest.trim().split(/\s+/).filter(Boolean);
    if (action === 'help') return FEEDBACK_HELP;
    if (['on', 'off'].includes(action) && args.length === 0) return this.handle(action, {}, sender);
    if (['show', 'forget'].includes(action) && args.length === 1) return this.handle(action, { id: args[0] }, sender);
    if (action === 'list' && args.length <= 2) return this.handle(action, { date: args[0], page: args[1] }, sender);
    throw invalid(FEEDBACK_HELP);
  }
}
