// Owner-scoped task/daily memory. Only the parent gateway writes these tables.
import { createHash } from 'node:crypto';
import { DEFAULT_TIMEZONE } from './cron.mjs';
import { feedbackDate, feedbackDay } from './feedback.mjs';
import { statusName } from './presentation.mjs';
import { statements } from './memory-policy.mjs';
import { SUMMARY_TEXT_LIMIT, SUMMARY_REQUEST_LIMIT, JOURNAL_RETENTION_DAYS, JOURNAL_LIMIT,
  DAILY_CONTEXT_LIMIT, DAILY_TASK_LIMIT, DAILY_TEXT_LIMIT, excerpt, privateSummaryText, summaryOptOut,
  validateTaskSummary, selectTaskSummaries } from './memory-journal-policy.mjs';

const DAY = 86400000;
const hash = value => createHash('sha256').update(value.normalize('NFKC').trim().toLowerCase()).digest('hex');
export class JournalInputError extends Error {}
const invalid = text => new JournalInputError(text);
const unique = values => [...new Set(values)];
const reference = row => ({ id: `S${row.id}`, task: `T${row.display_no}`, status: row.status, kind: row.kind,
  request: row.request, assistantReport: row.summary, suggestedNextStep: row.next_step, source: row.method, redacted: Boolean(row.redacted) });

export class MemoryJournal {
  constructor(memory) {
    this.memory = memory; this.store = memory.store; this.db = memory.db;
    const columns = new Set(this.db.prepare('PRAGMA table_info(jobs)').all().map(row => row.name));
    if (!columns.has('summary_epoch')) this.db.exec("ALTER TABLE jobs ADD COLUMN summary_epoch TEXT NOT NULL DEFAULT ''");
    const taskColumns = new Set(this.db.prepare('PRAGMA table_info(tasks)').all().map(row => row.name));
    if (!taskColumns.has('memory_private')) this.db.exec('ALTER TABLE tasks ADD COLUMN memory_private INTEGER NOT NULL DEFAULT 0');
    this.db.exec(`CREATE TABLE IF NOT EXISTS task_memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT, binding TEXT NOT NULL, source_job TEXT NOT NULL,
      task_id TEXT NOT NULL, display_no INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL,
      status TEXT NOT NULL, request TEXT NOT NULL, summary TEXT NOT NULL, next_step TEXT NOT NULL,
      method TEXT NOT NULL, redacted INTEGER NOT NULL DEFAULT 0, refs_json TEXT NOT NULL,
      finished INTEGER NOT NULL, UNIQUE(binding,source_job)
    );
    CREATE INDEX IF NOT EXISTS task_memory_day ON task_memories(binding,day,finished,id);
    CREATE TABLE IF NOT EXISTS daily_memories (
      binding TEXT NOT NULL, day TEXT NOT NULL, payload TEXT NOT NULL,
      finalized INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL, PRIMARY KEY(binding,day)
    );`);
  }
  receiptEpoch() { const state = this.memory.settings(); return state.mode === 'on' ? state.epoch : ''; }
  restrictTask(id) {
    this.db.prepare('UPDATE tasks SET memory_private=1 WHERE id=? AND binding=?').run(id, this.store.get('binding'));
  }
  restricted(job) {
    if (['hour', 'day'].includes(job.feedback_window)) return true;
    if (job.task_id && this.db.prepare('SELECT memory_private FROM tasks WHERE id=? AND binding=?').get(job.task_id, this.store.get('binding'))?.memory_private) return true;
    if (this.db.prepare("SELECT 1 FROM jobs WHERE (id=? OR merged_into=?) AND feedback_text<>'' LIMIT 1").get(job.id, job.id)) return true;
    return Boolean(this.db.prepare(`SELECT 1 FROM task_dependencies d JOIN jobs j ON j.id=d.source_job_id
      JOIN tasks t ON t.id=j.task_id WHERE d.job_id=? AND t.memory_private=1
      UNION ALL SELECT 1 FROM task_mail m JOIN tasks t ON t.id=m.source_task WHERE m.delivered_job=? AND t.memory_private=1 LIMIT 1`).get(job.id, job.id));
  }
  blocked(value) { return Boolean(this.db.prepare('SELECT 1 FROM memory_blocks WHERE binding=? AND digest=?').get(this.store.get('binding'), hash(value))); }
  block(value) { this.db.prepare('INSERT OR IGNORE INTO memory_blocks VALUES (?,?)').run(this.store.get('binding'), hash(value)); }
  eligible(job, snapshot) {
    const state = this.memory.settings();
    if (!job || state.mode !== 'on' || !job.summary_epoch || job.summary_epoch !== state.epoch || job.sender !== JSON.parse(state.binding || '[]')[1]) return false;
    if (snapshot && (snapshot.binding !== state.binding || snapshot.epoch !== state.epoch)) return false;
    if (job.cron_id && job.feedback_binding !== state.binding) return false;
    return !job.task_id || Boolean(this.db.prepare('SELECT 1 FROM tasks WHERE id=? AND binding=?').get(job.task_id, state.binding));
  }
  record(job, status, text, proposed, snapshot, now = Date.now()) {
    const current = this.db.prepare('SELECT * FROM jobs WHERE id=?').get(job.id);
    if (!this.eligible(current, snapshot) || !current.task_id || current.status !== status || !['done', 'failed', 'cancelled', 'interrupted'].includes(status) ||
        this.blocked('summary-job:' + job.id)) return false;
    const day = feedbackDate(now);
    const binding = this.store.get('binding'), task = this.store.tasks.resolve(current.task_id);
    const inputs = this.db.prepare('SELECT id,memory_text,feedback_text,task_input,direct_text,text FROM jobs WHERE id=? OR merged_into=? ORDER BY rowid').all(job.id, job.id);
    const raw = inputs.map(row => row.task_input || row.direct_text || row.text).join('\n');
    if (summaryOptOut(raw)) { this.restrictTask(task.id); return false; }
    const restricted = this.restricted(current);
    const redacted = restricted || privateSummaryText(raw) || privateSummaryText(text) ||
      inputs.some(row => statements(row.memory_text).some(sentence => this.blocked('text:' + sentence)));
    if (redacted) this.restrictTask(task.id);
    let summary, method = 'extractive', nextStep = '';
    if (!redacted && status === 'done' && proposed) {
      try { ({ summary, nextStep } = validateTaskSummary(proposed, snapshot)); method = 'model'; }
      catch { /* Missing/invalid summaries never block delivery of the real result. */ }
    }
    if (redacted) {
      summary = restricted ? '本轮涉及范围受限或私密上下文，正文不并入通用任务记忆。' : '本轮正文因隐私要求未纳入记忆。';
      method = 'metadata';
    } else summary ||= excerpt(text, SUMMARY_TEXT_LIMIT) || '本轮没有可用的文字结果。';
    const previous = this.db.prepare('SELECT id FROM task_memories WHERE binding=? AND task_id=? AND source_job<>? ORDER BY finished DESC,id DESC LIMIT 1').get(binding, task.id, job.id);
    const refs = { m: unique([...(snapshot?.memories || []).map(row => row.id), ...(snapshot?.journal?.refs?.m || []),
      ...this.db.prepare('SELECT id FROM memories WHERE binding=? AND source_job IN (SELECT id FROM jobs WHERE id=? OR merged_into=?)').all(binding, job.id, job.id).map(row => `M${row.id}`)]),
      s: unique([...(snapshot?.journal?.refs?.s || []), ...(previous ? [`S${previous.id}`] : [])]) };
    const inserted = this.db.prepare(`INSERT OR IGNORE INTO task_memories
      (binding,source_job,task_id,display_no,day,kind,status,request,summary,next_step,method,redacted,refs_json,finished)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(binding, job.id, task.id, task.display_no, day,
        current.cron_id ? 'scheduled' : current.task_kind === 'user' ? 'user' : 'collaboration', status,
        redacted ? '内容未纳入摘要' : excerpt(raw, SUMMARY_REQUEST_LIMIT), summary, nextStep, method, Number(redacted), JSON.stringify(refs), now);
    if (!inserted.changes) return false;
    this.prune(now); this.consolidateDay(day, now);
    return true;
  }
  rows(day) {
    return day ? this.db.prepare('SELECT * FROM task_memories WHERE binding=? AND day=? ORDER BY finished DESC,id DESC').all(this.store.get('binding'), day)
      : this.db.prepare('SELECT * FROM task_memories WHERE binding=? ORDER BY finished DESC,id DESC').all(this.store.get('binding'));
  }
  prune(now = Date.now()) {
    const binding = this.store.get('binding'), cutoff = feedbackDate(now - JOURNAL_RETENTION_DAYS * DAY);
    this.db.prepare('DELETE FROM task_memories WHERE binding=? AND day<?').run(binding, cutoff);
    this.db.prepare('DELETE FROM daily_memories WHERE binding=? AND day<?').run(binding, cutoff);
    const excess = this.db.prepare('SELECT id,day FROM task_memories WHERE binding=? ORDER BY finished DESC,id DESC LIMIT -1 OFFSET ?').all(binding, JOURNAL_LIMIT);
    for (const row of excess) this.db.prepare('DELETE FROM task_memories WHERE id=? AND binding=?').run(row.id, binding);
    for (const day of unique(excess.map(row => row.day))) this.consolidateDay(day, now);
  }
  consolidateDay(day, now = Date.now()) {
    if (this.memory.settings().mode !== 'on') return;
    const rows = this.rows(day), binding = this.store.get('binding');
    if (!rows.length) { this.db.prepare('DELETE FROM daily_memories WHERE binding=? AND day=?').run(binding, day); return; }
    const seen = new Set(), selected = [], counts = {};
    for (const row of rows) {
      counts[row.status] = (counts[row.status] || 0) + 1;
      if (seen.has(row.task_id)) continue;
      seen.add(row.task_id);
      // A daily brief keeps at most one outcome per T, but counts every round.
      if (selected.length < DAILY_TASK_LIMIT) selected.push(row.id);
    }
    const { start, end } = feedbackDay(day);
    const changed = this.memory.list(now).filter(row => row.updated >= start && row.updated < end);
    const payload = { date: day, timezone: DEFAULT_TIMEZONE, turns: rows.length, tasks: seen.size, outcomes: counts,
      summaryIds: selected.map(id => `S${id}`), omittedTasks: seen.size - selected.length,
      preferences: changed.filter(row => /^(?:profile|preference)\./.test(row.key)).map(row => `M${row.id}`),
      goals: changed.filter(row => row.key.startsWith('goal.')).map(row => `M${row.id}`),
      projects: changed.filter(row => row.key.startsWith('project.')).map(row => `M${row.id}`) };
    const data = JSON.stringify(payload), finalized = Number(day < feedbackDate(now));
    if (data.length > DAILY_TEXT_LIMIT) throw new Error('Daily memory exceeds its bounded metadata budget');
    const old = this.db.prepare('SELECT payload,finalized FROM daily_memories WHERE binding=? AND day=?').get(binding, day);
    if (old?.payload === data && old.finalized === finalized) return;
    this.db.prepare(`INSERT INTO daily_memories(binding,day,payload,finalized,updated) VALUES (?,?,?,?,?)
      ON CONFLICT(binding,day) DO UPDATE SET payload=excluded.payload,finalized=excluded.finalized,updated=excluded.updated`).run(binding, day, data, finalized, now);
  }
  tick(now = Date.now()) {
    this.prune(now);
    if (this.memory.settings().mode !== 'on') return;
    // Reconcile only saved summaries, never scan historical jobs or Pi transcripts.
    for (const { day } of this.db.prepare('SELECT DISTINCT day FROM task_memories WHERE binding=?').all(this.store.get('binding'))) this.consolidateDay(day, now);
  }
  dailyView(row, now = Date.now()) {
    const payload = JSON.parse(row.payload), memories = new Map(this.memory.list(now).map(item => [`M${item.id}`, item]));
    const resolve = ids => ids.flatMap(id => {
      const item = memories.get(id);
      return item && feedbackDate(item.updated) === row.day ? [{ id, key: item.key, text: item.text, updated: new Date(item.updated).toISOString() }] : [];
    });
    const tasks = payload.summaryIds.flatMap(id => {
      const item = this.db.prepare('SELECT * FROM task_memories WHERE binding=? AND id=?').get(this.store.get('binding'), Number(id.slice(1)));
      return item ? [reference(item)] : [];
    });
    return { ...payload, finalized: Boolean(row.finalized), tasks: payload.tasks, taskReports: tasks,
      unavailableReports: payload.summaryIds.length - tasks.length,
      preferences: resolve(payload.preferences), goals: resolve(payload.goals), projects: resolve(payload.projects) };
  }
  snapshot(job, query, now = Date.now()) {
    const state = this.memory.settings(), result = { recording: this.eligible(job) && !this.restricted(job) && !privateSummaryText(query), timezone: DEFAULT_TIMEZONE, tasks: [], daily: [], refs: { m: [], s: [] } };
    if (state.mode === 'off') return result;
    const rows = this.rows().filter(row => row.day >= feedbackDate(now - JOURNAL_RETENTION_DAYS * DAY));
    result.tasks = selectTaskSummaries(rows, query, { scheduled: Boolean(job.cron_id), now });
    result.refs.s = result.tasks.map(row => row.id);
    if (job.cron_id) {
      const row = this.db.prepare('SELECT * FROM daily_memories WHERE binding=? AND day<=? AND day>=? ORDER BY day DESC LIMIT 1')
        .get(state.binding, feedbackDate(now), feedbackDate(now - JOURNAL_RETENTION_DAYS * DAY));
      if (row) {
        const day = this.dailyView(row, now);
        const brief = { date: day.date, timezone: day.timezone, finalized: day.finalized, tasks: day.tasks, turns: day.turns,
          outcomes: day.outcomes, taskReports: [], preferences: [], goals: [], omittedTasks: day.tasks };
        for (const item of day.taskReports.filter(item => item.kind === 'user' && !item.redacted)) {
          if (JSON.stringify({ ...brief, taskReports: [...brief.taskReports, item] }).length > DAILY_CONTEXT_LIMIT) break;
          brief.taskReports.push(item); result.refs.s.push(item.id);
        }
        brief.omittedTasks = day.tasks - brief.taskReports.length;
        for (const key of ['goals', 'preferences']) for (const item of day[key]) {
          if (JSON.stringify({ ...brief, [key]: [...brief[key], item] }).length > DAILY_CONTEXT_LIMIT) continue;
          brief[key].push(item); result.refs.m.push(item.id);
        }
        result.daily.push(brief);
      }
    }
    result.refs.s = unique(result.refs.s);
    return result;
  }
  resolve(id) {
    if (!/^S[1-9]\d{0,12}$/i.test(id || '')) throw invalid('请指定任务摘要编号，例如 S1。');
    const row = this.db.prepare('SELECT * FROM task_memories WHERE binding=? AND id=?').get(this.store.get('binding'), Number(id.slice(1)));
    if (!row) throw invalid('没有找到这份任务摘要。');
    return row;
  }
  forget(ids, { memoryId = null, sourceJob = null } = {}) {
    const rows = this.rows(), removed = new Set(ids), days = new Set();
    let changed = true;
    while (changed) {
      changed = false;
      for (const row of rows) {
        const id = `S${row.id}`, refs = JSON.parse(row.refs_json);
        if (removed.has(id)) continue;
        if (memoryId && refs.m.includes(memoryId) || sourceJob && row.source_job === sourceJob || refs.s.some(parent => removed.has(parent))) {
          removed.add(id); changed = true;
        }
      }
    }
    for (const row of rows.filter(item => removed.has(`S${item.id}`))) {
      this.block('summary-job:' + row.source_job); days.add(row.day);
      // Its Pi session still contains old messages; do not re-summarize them.
      this.restrictTask(row.task_id);
      this.db.prepare('DELETE FROM task_memories WHERE binding=? AND id=?').run(this.store.get('binding'), row.id);
    }
    // Remove affected rollups even while paused/off; rebuild only while learning.
    for (const day of days) {
      this.db.prepare('DELETE FROM daily_memories WHERE binding=? AND day=?').run(this.store.get('binding'), day);
      this.consolidateDay(day);
    }
  }
  clear() {
    for (const row of this.rows()) { this.block('summary-job:' + row.source_job); this.restrictTask(row.task_id); }
    this.db.prepare('DELETE FROM task_memories WHERE binding=?').run(this.store.get('binding'));
    this.db.prepare('DELETE FROM daily_memories WHERE binding=?').run(this.store.get('binding'));
  }
  command(kind, action, params = {}, now = Date.now()) {
    this.prune(now);
    const binding = this.store.get('binding');
    if (action === 'list') {
      if (params.page && !/^[1-9]\d{0,3}$/.test(params.page)) throw invalid('页码需要是正整数。');
      const rows = kind === 'tasks' ? this.rows() : this.db.prepare('SELECT * FROM daily_memories WHERE binding=? ORDER BY day DESC').all(binding);
      const page = Number(params.page || 1), pages = Math.max(1, Math.ceil(rows.length / 10));
      if (page > pages) throw invalid(`共 ${pages} 页。`);
      return `${kind === 'tasks' ? '任务摘要' : '每日摘要'}：共 ${rows.length} 条（${page}/${pages} 页）\n` +
        (rows.slice((page - 1) * 10, page * 10).map(row => kind === 'tasks'
          ? `S${row.id} · T${row.display_no} · ${row.day} · ${statusName(row.status)}\n${row.summary}`
          : `${row.day} · ${row.finalized ? '已汇总' : '当天更新中'}\n${JSON.parse(row.payload).tasks} 个任务，${JSON.parse(row.payload).turns} 轮`).join('\n\n') || '尚无已保存摘要，不代表没有工作或进展。');
    }
    if (!['show', 'forget'].includes(action)) throw invalid('摘要命令支持 list、show 和 forget。');
    if (kind === 'tasks') {
      const row = this.resolve(params.id);
      if (action === 'forget') {
        this.forget([`S${row.id}`]); this.memory.invalidate();
        return `已删除摘要 S${row.id} 及依赖它的派生摘要，并更新每日汇总。原任务、聊天、模型已收到的内容及备份不会随之删除。`;
      }
      return `S${row.id} · T${row.display_no} · ${row.day} · ${statusName(row.status)}\n任务类型：${row.kind}\n请求摘要：${row.request}\n助手工作摘要：${row.summary}${row.next_step ? `\n建议下一步（未执行）：${row.next_step}` : ''}\n来源：${row.method}\n完成轮次：${new Date(row.finished).toISOString()}\n任务完成不代表用户已执行建议或完成生活目标。`;
    }
    if (action === 'forget' && !params.date) throw invalid('删除每日摘要需要明确日期 YYYY-MM-DD。');
    const date = params.date || feedbackDate(now); feedbackDay(date);
    const row = this.db.prepare('SELECT * FROM daily_memories WHERE binding=? AND day=?').get(binding, date);
    if (!row) throw invalid('这一天没有已保存的每日摘要。');
    if (action === 'forget') {
      this.forget(this.rows(date).map(item => `S${item.id}`));
      this.db.prepare('DELETE FROM daily_memories WHERE binding=? AND day=?').run(binding, date);
      this.memory.invalidate();
      return `已删除 ${date} 的每日摘要、来源任务摘要及派生摘要，不会从旧任务补建。偏好和目标条目、原聊天及备份不受影响。`;
    }
    const day = this.dailyView(row, now);
    return `${date} · ${DEFAULT_TIMEZONE} · ${day.finalized ? '每日汇总' : '当天更新中'}\n${day.tasks} 个任务，${day.turns} 轮；${Object.entries(day.outcomes).map(([status, count]) => `${statusName(status)} ${count}`).join('，')}\n` +
      day.taskReports.map(item => `${item.id} · ${item.task} · ${statusName(item.status)}\n${item.assistantReport}`).join('\n\n') +
      `\n偏好：${day.preferences.map(item => `${item.id} ${item.text}`).join('；') || '没有本日可用更新'}\n目标：${day.goals.map(item => `${item.id} ${item.text}`).join('；') || '没有本日可用更新'}` +
      (day.omittedTasks || day.unavailableReports ? `\n摘要节选：${day.omittedTasks} 个任务未展开，${day.unavailableReports} 份摘要已不可用。` : '') +
      '\n只汇总助手任务和用户明确表达的记忆，不推断吃饭、运动等现实活动是否完成。';
  }
}
