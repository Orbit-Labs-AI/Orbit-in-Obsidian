import { randomUUID } from 'node:crypto';
import { CronExpressionParser } from 'cron-parser';
import { cronCode, cronLabel, statusName } from './presentation.mjs';

export const DEFAULT_TIMEZONE = 'Asia/Shanghai';
export const MAX_SCHEDULES = 50;
export const MAX_CRON_PROMPT = 4000;
export const CRON_HELP = `微信定时任务（仅绑定者可管理）
/cron add 0 9 * * * | 任务文字
/cron add --tz Asia/Shanghai 0 9 * * 1-5 | 任务文字
/cron add --feedback day 0 22 * * * | 根据当天已保存反馈复盘并建议明日安排
/cron at 2026-12-01T09:00:00+08:00 | 任务文字：单次提醒
/cron update P1 0 10 * * * | 新任务文字：修改计划
/cron list：列出计划
/cron show <ID>：详情及最近结果
/cron pause <ID>：暂停并取消尚未开始的执行
/cron pause all：暂停全部计划
/cron resume <ID>：恢复，从下一个时间点开始
/cron run <ID>：立即执行一次，不改变原计划
/cron delete <ID>：删除计划，保留执行历史

计划使用 P1、P2 等编号；命令中的 ID 可填此编号，旧 ID 仍兼容。
五字段：分 时 日 月 周；默认北京时间 Asia/Shanghai。支持数字、*、逗号、范围和步长，最短每分钟。每个绑定最多 50 个计划，任务文字最多 4000 字符。
/stop 只停止当前及排队任务，不暂停未来计划；要全部停下，请先 /cron pause all，再 /stop。
每次执行使用独立微信会话。错过一分钟以上、队列已满或同一计划仍未结束时跳过本次，不补跑。任务会调用模型，可能产生费用。电脑和网关需在线；微信会话令牌过期时无法保证准时推送，可发一条消息刷新。`;

export class CronInputError extends Error {}
const inputError = message => new CronInputError(message);

export function nextCronTime(expression, timezone, now) {
  if (typeof expression !== 'string' || expression.length > 200) throw inputError('cron 表达式过长或无效。');
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5 || fields.some(field => !/^[\d*,/\-]+$/.test(field))) {
    throw inputError('请使用五字段 cron：分 时 日 月 周；仅支持数字、*、逗号、范围和步长，不支持秒字段或 @ 别名。');
  }
  if (typeof timezone !== 'string' || timezone.length > 80 || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)*$/.test(timezone)) {
    throw inputError('时区无效，请使用 Asia/Shanghai、UTC 等 IANA 时区名称。');
  }
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }).format(0); }
  catch { throw inputError('时区无效，请使用 Asia/Shanghai、UTC 等 IANA 时区名称。'); }
  if (!Number.isSafeInteger(now) || now < 0) throw inputError('调度时间无效。');
  try {
    // Bound the search, including impossible dates. No random/hashed cron fields.
    return CronExpressionParser.parse(fields.join(' '), {
      currentDate: now, endDate: now + 8 * 366 * 86400000, tz: timezone,
    }).next().getTime();
  } catch { throw inputError('cron 表达式无效，或未来八年内没有可执行时间，请检查日期、范围和步长。'); }
}

export function formatCronTime(time, timezone = DEFAULT_TIMEZONE) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(time) + ` (${timezone})`;
}

const SKIP_REASONS = { missed: '错过触发时间', busy: '上一次执行尚未结束', full: '等待队列已满', duplicate: '该触发时间已处理' };

// Uses the same SQLite transaction as inbox commands and the durable job queue.
// This class never creates OS cron entries, child processes, or a second daemon.
export class CronJobs {
  constructor(store) {
    this.store = store;
    this.db = store.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS cron_schedules (
      id TEXT PRIMARY KEY, binding TEXT NOT NULL, sender TEXT NOT NULL,
      expression TEXT NOT NULL, timezone TEXT NOT NULL, prompt TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, next_run INTEGER NOT NULL,
      created INTEGER NOT NULL, updated INTEGER NOT NULL,
      skipped INTEGER NOT NULL DEFAULT 0, last_skip_at INTEGER, last_skip_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS cron_due ON cron_schedules(binding, enabled, next_run);`);
    const planColumns = new Set(this.db.prepare('PRAGMA table_info(cron_schedules)').all().map(row => row.name));
    if (!planColumns.has('display_no')) this.db.exec('ALTER TABLE cron_schedules ADD COLUMN display_no INTEGER');
    if (!planColumns.has('kind')) this.db.exec("ALTER TABLE cron_schedules ADD COLUMN kind TEXT NOT NULL DEFAULT 'recurring'");
    if (!planColumns.has('feedback_window')) this.db.exec("ALTER TABLE cron_schedules ADD COLUMN feedback_window TEXT NOT NULL DEFAULT 'none'");
    this.db.exec('UPDATE cron_schedules SET display_no=rowid WHERE display_no IS NULL; CREATE UNIQUE INDEX IF NOT EXISTS cron_number ON cron_schedules(display_no)');
    store.set('cron_number', Math.max(Number(store.get('cron_number')) || 0, this.db.prepare('SELECT COALESCE(MAX(display_no),0) n FROM cron_schedules').get().n));
    // Additive migration; preserve existing jobs, history, and inbox identities.
    const columns = new Set(this.db.prepare('PRAGMA table_info(jobs)').all().map(row => row.name));
    if (!columns.has('cron_id')) this.db.exec('ALTER TABLE jobs ADD COLUMN cron_id TEXT');
    if (!columns.has('cron_due')) this.db.exec('ALTER TABLE jobs ADD COLUMN cron_due INTEGER');
    if (!columns.has('feedback_window')) this.db.exec("ALTER TABLE jobs ADD COLUMN feedback_window TEXT NOT NULL DEFAULT 'none'");
    if (!columns.has('feedback_timezone')) this.db.exec("ALTER TABLE jobs ADD COLUMN feedback_timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai'");
    if (!columns.has('feedback_binding')) this.db.exec('ALTER TABLE jobs ADD COLUMN feedback_binding TEXT');
    this.db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS jobs_cron_due ON jobs(cron_id, cron_due)
      WHERE cron_id IS NOT NULL AND cron_due IS NOT NULL;
      CREATE INDEX IF NOT EXISTS jobs_cron_state ON jobs(cron_id, status);`);
  }
  list() {
    return this.db.prepare('SELECT * FROM cron_schedules WHERE binding=? ORDER BY created, rowid').all(this.store.get('binding'));
  }
  counts() {
    const rows = this.list();
    return { total: rows.length, enabled: rows.filter(row => row.enabled).length };
  }
  resolve(id) {
    if (/^P?[1-9]\d{0,9}$/i.test(id || '')) {
      const row = this.db.prepare('SELECT * FROM cron_schedules WHERE binding=? AND display_no=?').get(this.store.get('binding'), Number(id.replace(/^P/i, '')));
      if (row) return row;
      if (!/^[0-9a-f]{8,36}$/i.test(id)) throw inputError('没有找到这个计划，请用 /cron list 查看编号。');
    }
    if (!/^[0-9a-f-]{8,36}$/i.test(id || '')) throw inputError('请提供计划编号（例如 P1），可用 /cron list 查看。');
    const rows = this.db.prepare('SELECT * FROM cron_schedules WHERE binding=? AND id LIKE ?')
      .all(this.store.get('binding'), `${id.toLowerCase()}%`);
    if (!rows.length) throw inputError('没有找到这个定时任务，请用 /cron list 核对 ID。');
    if (rows.length > 1) throw inputError('这个短 ID 对应多个任务，请使用 /cron list 中的完整 ID。');
    return rows[0];
  }
  isBusy(id) {
    return Boolean(this.db.prepare("SELECT 1 FROM jobs WHERE cron_id=? AND status IN ('queued','running','cancel_requested') LIMIT 1").get(id));
  }
  enqueue(schedule, due, now) {
    const id = randomUUID();
    this.db.prepare(`INSERT INTO jobs(id,sender,text,status,session_id,created,cron_id,cron_due,feedback_window,feedback_timezone,feedback_binding,summary_epoch)
      VALUES (?,?,?,'queued',?,?,?,?,?,?,?,?)`).run(id, schedule.sender, schedule.prompt, randomUUID(), now, schedule.id, due, schedule.feedback_window || 'none', schedule.timezone, this.store.get('binding'), this.store.memory.journal.receiptEpoch());
    return id;
  }
  cancelQueued(id, now) {
    this.db.prepare("UPDATE jobs SET status='cancelled',finished=? WHERE cron_id=? AND status='queued'").run(now, id);
  }
  pauseOnRebind(now = Date.now()) {
    this.db.prepare('UPDATE cron_schedules SET enabled=0,updated=? WHERE enabled=1').run(now);
  }
  // Shared by explicit commands and the owner-scoped conversational tool.
  // The caller owns the transaction; validation precedes any queue mutation.
  save({ id, expression, at, timezone = DEFAULT_TIMEZONE, prompt, feedback }, sender, now = Date.now()) {
    if (JSON.parse(this.store.get('binding') || '[]')[1] !== sender) throw inputError('只有当前绑定者可以管理定时任务。');
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > MAX_CRON_PROMPT) throw inputError(`任务文字不能为空，且不能超过 ${MAX_CRON_PROMPT} 字符。`);
    prompt = prompt.trim();
    const old = id ? this.resolve(id) : null;
    feedback ??= old?.feedback_window || 'none';
    if (!['none', 'hour', 'day'].includes(feedback)) throw inputError('反馈读取范围只能是 none、hour 或 day；不会读取未保存的聊天。');
    if (!old && this.list().length >= MAX_SCHEDULES) throw inputError(`最多保存 ${MAX_SCHEDULES} 个计划，请先删除不再需要的任务。`);
    let next, kind = 'recurring';
    if (at !== undefined) {
      if (expression !== undefined || typeof at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(at)) throw inputError('单次时间必须是带时区的 ISO 日期，且不能同时提供重复规则。');
      nextCronTime('0 0 * * *', timezone, now); // Validate the display timezone too.
      const [year, month, day, hour] = at.match(/\d+/g).slice(0, 4).map(Number);
      const calendar = new Date(Date.UTC(year, month - 1, day));
      if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day || hour > 23) throw inputError('单次提醒的日历日期或时间无效。');
      next = Date.parse(at);
      if (!Number.isSafeInteger(next) || next <= now || next > now + 8 * 366 * 86400000) throw inputError('单次提醒需要未来八年内的有效时间；过去的时间不会猜成明天。');
      kind = 'once'; expression = '';
    } else {
      next = nextCronTime(expression, timezone, now);
      expression = expression.trim().replace(/\s+/g, ' ');
    }
    if (old) {
      this.cancelQueued(old.id, now);
      this.db.prepare('UPDATE cron_schedules SET expression=?,timezone=?,prompt=?,kind=?,next_run=?,updated=?,feedback_window=? WHERE id=?')
        .run(expression, timezone, prompt, kind, next, now, feedback, old.id);
    } else {
      const display = Number(this.store.get('cron_number')) + 1;
      this.store.set('cron_number', display);
      id = randomUUID();
      this.db.prepare(`INSERT INTO cron_schedules(id,binding,sender,expression,timezone,prompt,kind,next_run,created,updated,display_no,feedback_window)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, this.store.get('binding'), sender, expression, timezone, prompt, kind, next, now, now, display, feedback);
    }
    const row = this.resolve(old?.id || id);
    return `已${old ? '修改' : '创建'}定时任务 ${cronCode(row)}\n${kind === 'once' ? '单次' : `重复规则：${expression}`} · ${timezone}\n${row.enabled ? '下次' : '已暂停，设定时间'}：${formatCronTime(next, timezone)}\n任务：${prompt}${feedback === 'none' ? '' : `\n读取已保存小时反馈：${feedback === 'day' ? '计划时区当天截至触发时刻' : '触发前一小时'}；记忆关闭时不读取。`}\n到点进入队列，可能产生模型费用。${old ? '已取消旧的等待轮次；正在运行的轮次不受影响。' : '你可以直接告诉我修改或暂停。'}`;
  }
  // All expected errors are safe user messages, never raw parser/DB errors.
  command(text, sender, { maxQueue, now = Date.now() }) {
    try { return this.handleCommand(text, sender, { maxQueue, now }); }
    catch (error) { if (error instanceof CronInputError) return error.message; throw error; }
  }
  handleCommand(text, sender, { maxQueue, now }) {
    const binding = this.store.get('binding');
    if (!binding || JSON.parse(binding)[1] !== sender) throw inputError('只有当前绑定者可以管理定时任务。');
    const match = /^\/cron(?:\s+(\S+))?(?:\s+([\s\S]*))?$/i.exec(text.trim());
    if (!match) return CRON_HELP;
    const action = (match[1] || 'list').toLowerCase(), rest = (match[2] || '').trim();
    if (action === 'help' && !rest) return CRON_HELP;
    if (action === 'list' && !rest) {
      const rows = this.list();
      if (!rows.length) return '还没有定时任务。直接告诉我什么时候、提醒什么就好。';
      return rows.map(row => `${cronLabel(row)}\n${row.enabled ? '启用' : '暂停'} | ${row.kind === 'once' ? '单次' : row.expression} | ${row.timezone}\n${row.enabled ? `下次：${formatCronTime(row.next_run, row.timezone)}\n` : ''}${row.feedback_window === 'none' ? '' : `反馈读取：${row.feedback_window}\n`}任务：${row.prompt.slice(0, 100)}${row.prompt.length > 100 ? '…' : ''}`).join('\n\n');
    }
    if (['add', 'at', 'update'].includes(action)) {
      const separator = rest.indexOf('|');
      if (separator < 0) throw inputError('格式：/cron add 0 9 * * * | 任务文字（表达式和任务之间用 | 分隔）。');
      let expression = rest.slice(0, separator).trim(), timezone = DEFAULT_TIMEZONE, id, feedback;
      if (action === 'update') {
        const update = /^(\S+)\s+([\s\S]+)$/.exec(expression);
        if (!update) throw inputError('格式：/cron update P1 0 10 * * * | 新任务文字。');
        [, id, expression] = update;
      }
      const options = new Set();
      while (expression.startsWith('--')) {
        const option = /^--(tz|feedback)\s+(\S+)\s+([\s\S]+)$/.exec(expression);
        if (!option || options.has(option[1])) throw inputError('计划选项只支持一次 --tz 和 --feedback。');
        options.add(option[1]);
        if (option[1] === 'tz') timezone = option[2]; else feedback = option[2];
        expression = option[3];
      }
      expression = expression.trim().replace(/\s+/g, ' ');
      const prompt = rest.slice(separator + 1).trim();
      return this.save({ id, timezone, prompt, feedback, ...(action === 'at' || expression.startsWith('at ') ? { at: expression.replace(/^at\s+/, '') } : { expression }) }, sender, now);
    }
    if (action === 'pause' && rest.toLowerCase() === 'all') {
      const rows = this.list();
      for (const row of rows) {
        this.db.prepare('UPDATE cron_schedules SET enabled=0,updated=? WHERE id=?').run(now, row.id);
        this.cancelQueued(row.id, now);
      }
      return `已暂停全部 ${rows.length} 个定时计划，并取消其尚未开始的执行。正在运行的任务不会被中断；如需停止，请发送 /stop。`;
    }
    if (!['show', 'pause', 'resume', 'delete', 'run'].includes(action)) return CRON_HELP;
    const row = this.resolve(rest);
    if (action === 'show') {
      const last = this.db.prepare('SELECT status,result,created FROM jobs WHERE cron_id=? ORDER BY created DESC,rowid DESC LIMIT 1').get(row.id);
      return `${cronLabel(row)}\n状态：${row.enabled ? '启用' : '暂停'}\n时间规则：${row.kind === 'once' ? '单次' : row.expression} | ${row.timezone}\n${row.enabled ? `下次：${formatCronTime(row.next_run, row.timezone)}\n` : ''}任务：${row.prompt}\n反馈读取：${row.feedback_window}\n跳过次数：${row.skipped}${row.last_skip_at ? `（最近：${SKIP_REASONS[row.last_skip_reason] || '调度跳过'}，${formatCronTime(row.last_skip_at, row.timezone)}）` : ''}\n最近执行：${last ? `${formatCronTime(last.created, row.timezone)}，${statusName(last.status)}${last.result ? `\n${last.result.slice(0, 1000)}${last.result.length > 1000 ? '\n[结果节选]' : ''}` : ''}` : '暂无'}`;
    }
    if (action === 'pause' || action === 'delete') {
      this.cancelQueued(row.id, now);
      if (action === 'delete') this.db.prepare('DELETE FROM cron_schedules WHERE id=?').run(row.id);
      else this.db.prepare('UPDATE cron_schedules SET enabled=0,updated=? WHERE id=?').run(now, row.id);
      return `已${action === 'delete' ? '删除' : '暂停'}${cronLabel(row)}，并取消尚未开始的执行。执行历史保留；正在运行的任务不会被中断，如需停止请发送 /stop。`;
    }
    if (action === 'resume') {
      if (row.enabled) return `${cronLabel(row)} 已经启用，下次：${formatCronTime(row.next_run, row.timezone)}。`;
      const next = row.kind === 'once' ? row.next_run : nextCronTime(row.expression, row.timezone, now);
      if (next <= now) throw inputError('这条单次计划的时间已过，请明确指定新的时间；不会自动重跑。');
      this.db.prepare('UPDATE cron_schedules SET enabled=1,next_run=?,updated=? WHERE id=?').run(next, now, row.id);
      return `已恢复 ${cronLabel(row)}，下次：${formatCronTime(next, row.timezone)}。暂停期间错过的任务不会补跑。`;
    }
    if (this.isBusy(row.id)) throw inputError('这个计划已经有任务在运行或排队，本次不重复添加。');
    if ((this.store.counts().queued || 0) >= maxQueue) throw inputError('等待队列已满，请稍后再试。');
    this.enqueue(row, null, now);
    return `已将 ${cronLabel(row)} 加入队列，立即执行一次；原计划和暂停状态保持不变。`;
  }
  tick({ maxQueue, now = Date.now() }) {
    if (!this.store.get('binding') || !this.store.get('context')) return 0;
    return this.store.tx(() => {
      const rows = this.db.prepare('SELECT * FROM cron_schedules WHERE binding=? AND enabled=1 AND next_run<=? ORDER BY next_run,created,rowid')
        .all(this.store.get('binding'), now);
      let queued = this.store.counts().queued || 0, added = 0;
      for (const row of rows) {
        let next;
        try { next = row.kind === 'once' ? row.next_run : nextCronTime(row.expression, row.timezone, now); }
        catch (error) {
          if (!(error instanceof CronInputError)) throw error;
          this.db.prepare('UPDATE cron_schedules SET enabled=0,updated=? WHERE id=?').run(now, row.id);
          this.store.enqueueReply(row.sender, `${cronLabel(row)} 的时间设置无效，已暂停。请用 /cron show ${cronCode(row)} 查看，删除后重新创建。`);
          continue;
        }
        // Advancing the cursor and enqueuing are committed together. Never
        // replay missed occurrences or start overlapping copies of a schedule.
        this.db.prepare('UPDATE cron_schedules SET next_run=?,enabled=?,updated=? WHERE id=?').run(next, row.kind === 'once' ? 0 : 1, now, row.id);
        // A clock rollback followed by pause/resume may point at an already
        // committed timestamp. Skip it rather than crashing on the unique key.
        const duplicate = this.db.prepare('SELECT 1 FROM jobs WHERE cron_id=? AND cron_due=?').get(row.id, row.next_run);
        const reason = now - row.next_run >= 60000 ? 'missed' : duplicate ? 'duplicate' : this.isBusy(row.id) ? 'busy' : queued >= maxQueue ? 'full' : null;
        if (reason) {
          this.db.prepare('UPDATE cron_schedules SET skipped=skipped+1,last_skip_at=?,last_skip_reason=? WHERE id=?').run(now, reason, row.id);
          if (row.kind === 'once') this.store.enqueueReply(row.sender, `单次提醒 ${cronCode(row)} 未能执行：${SKIP_REASONS[reason]}。不会自动补跑；需要重新安排时，直接告诉我新时间。`);
          continue;
        }
        this.enqueue(row, row.next_run, now);
        queued++; added++;
      }
      return added;
    });
  }
}
