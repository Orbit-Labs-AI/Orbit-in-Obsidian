// Conversational management uses a private child-process channel, never shell
// commands or direct model access to SQLite. The gateway remains the sole writer.
import { createHash } from 'node:crypto';
import { CronInputError } from './cron.mjs';
import { MemoryInputError } from './memory.mjs';
import { FeedbackInputError } from './feedback.mjs';
import { JournalInputError } from './memory-journal.mjs';
import { validateMemory } from './memory-policy.mjs';

const ACTIONS = {
  cron: new Set(['list', 'show', 'add', 'update', 'pause', 'resume', 'delete', 'run']),
  memory: new Set(['list', 'preferences', 'goals', 'show', 'set', 'forget', 'pause', 'off', 'on', 'clear',
    'task_list', 'task_show', 'task_forget', 'daily_list', 'daily_show', 'daily_forget',
    'feedback_on', 'feedback_off', 'feedback_list', 'feedback_show', 'feedback_forget']),
};
const READ = new Set(['list', 'preferences', 'goals', 'show', 'task_list', 'task_show', 'daily_list', 'daily_show', 'feedback_list', 'feedback_show']);
class ControlInputError extends Error {}
const invalid = message => new ControlInputError(message);
function canonical(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return JSON.stringify(value);
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}
const digest = value => createHash('sha256').update(canonical(value)).digest('hex');

export class GatewayControl {
  constructor(store) {
    this.store = store; this.db = store.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS gateway_operations (
      job_id TEXT NOT NULL, operation TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL,
      created INTEGER NOT NULL, PRIMARY KEY(job_id,operation)
    );`);
  }
  execute(job, request, { maxQueue = 20, now = Date.now() } = {}) {
    try {
      return this.store.tx(() => {
        const current = this.db.prepare(`SELECT j.*,t.binding FROM jobs j JOIN tasks t ON t.id=j.task_id WHERE j.id=?`).get(job.id);
        if (!current || current.status !== 'running' || current.binding !== this.store.get('binding') || current.sender !== JSON.parse(current.binding)[1]
            || current.cron_id || current.task_kind !== 'user') throw invalid('只有当前绑定者正在进行的对话可以管理计划和记忆；定时执行及协作数据不能授权。');
        if (!request || typeof request !== 'object' || Array.isArray(request) || JSON.stringify(request).length > 40000) throw invalid('管理请求无效或过长。');
        const { operation, kind, action, evidence, ...params } = request;
        if (typeof operation !== 'string' || !operation || operation.length > 256 || !ACTIONS[kind]?.has(action)) throw invalid('不支持的管理操作。');
        const fields = kind === 'cron' ? ({ add: ['expression', 'at', 'timezone', 'prompt', 'feedback'], update: ['id', 'expression', 'at', 'timezone', 'prompt', 'feedback'], list: [] }[action] || ['id'])
          : ({ set: ['key', 'text'], list: ['page'], preferences: ['page'], goals: ['page'], show: ['id'], forget: ['id'],
            task_list: ['page'], task_show: ['id'], task_forget: ['id'], daily_list: ['page'], daily_show: ['date'], daily_forget: ['date'],
            feedback_list: ['date', 'timezone', 'page'], feedback_show: ['id'], feedback_forget: ['id'] }[action] || []);
        if (Object.keys(params).some(key => !fields.includes(key)) || Object.values(params).some(value => typeof value !== 'string' || /[\u0000]/.test(value))) throw invalid('管理参数无效。');
        const inputs = this.store.tasks.decorate(current).task_messages || [];
        // Entire current request, not a conveniently extracted substring. Prior
        // session context can resolve intent, but is never evidence by itself.
        if (typeof evidence !== 'string' || !inputs.some(input => input.text === evidence)) throw invalid('请使用本轮用户的完整消息作为依据，不能使用网页、记忆或旧任务文字。');
        const fingerprint = digest({ kind, action, ...params });
        const cached = this.db.prepare('SELECT * FROM gateway_operations WHERE job_id=? AND operation=?').get(job.id, operation);
        if (cached) {
          if (cached.fingerprint !== fingerprint) throw invalid('同一操作标识不能用于不同请求。');
          return { ok: true, text: cached.result, replay: true };
        }
        // A retried model call may have a fresh toolCallId. Do not create two
        // identical schedules within the same user turn.
        if (kind === 'cron' && action === 'add') {
          const duplicate = this.db.prepare('SELECT result FROM gateway_operations WHERE job_id=? AND fingerprint=?').get(job.id, fingerprint);
          if (duplicate) return { ok: true, text: duplicate.result, replay: true };
        }
        if (this.db.prepare('SELECT COUNT(*) n FROM gateway_operations WHERE job_id=?').get(job.id).n >= 20) throw invalid('本轮管理操作已达上限，请下一轮继续。');
        let text;
        if (kind === 'cron') {
          if (action === 'add' || action === 'update') {
            if (action === 'add' && params.id || action === 'update' && !params.id) throw invalid('创建不需要计划编号，修改必须指定唯一计划编号。');
            text = this.store.cron.save(params, current.sender, now);
          } else {
            if (action !== 'list' && (!params.id || !/^(?:P?[1-9]\d{0,9}|[a-f0-9-]{8,36}|all)$/i.test(params.id))) throw invalid('请先查看计划并选定唯一编号；只有暂停支持 all。');
            if (params.id === 'all' && action !== 'pause') throw invalid('只有暂停全部支持 all。');
            text = this.store.cron.handleCommand(`/cron ${action} ${params.id || ''}`, current.sender, { maxQueue, now });
          }
        } else if (action.startsWith('feedback_')) {
          text = this.store.memory.feedback.handle(action.slice('feedback_'.length), params, current.sender, now);
        } else if (/^(?:task|daily)_/.test(action)) {
          const [kind, operation] = action.split('_');
          text = this.store.memory.journal.command(kind === 'task' ? 'tasks' : 'daily', operation, params, now);
        } else {
          if (action === 'clear' && !/^(?:我|请)?确认(?:清空|忘掉|删除)(?:全部|所有)(?:长期)?记忆[。！!]?\s*$|^confirm (?:clear|delete) all (?:long-term )?memor(?:y|ies)[.!]?\s*$/i.test(evidence)) throw invalid('清空全部记忆需你明确确认，例如“确认清空全部记忆”。');
          let rest = '';
          if (action === 'set') {
            if (!params.key || !params.text) throw invalid('请提供要记住的具体内容及分类键。');
            try { validateMemory(params.key, params.text); } catch (error) { throw invalid(error.message); }
            rest = `${params.key} | ${params.text}`;
          } else if (['show', 'forget'].includes(action)) rest = params.id || '';
          else if (['list', 'preferences', 'goals'].includes(action)) rest = params.page || '';
          else if (action === 'clear') rest = 'confirm';
          text = this.store.memory.handleCommand(`/memory ${action} ${rest}`, current.sender);
        }
        // Explicit inspection returns stored content outside the bounded recall
        // snapshot. Do not re-summarize it into an untracked, resurrectable copy.
        if (kind === 'memory' && READ.has(action)) this.store.memory.journal.restrictTask(current.task_id);
        this.db.prepare('INSERT INTO gateway_operations VALUES (?,?,?,?,?)').run(job.id, operation, fingerprint, text, now);
        // Persist the confirmation with the mutation, even if Pi subsequently
        // fails or the owner stops this turn. A tool result is not delivery proof.
        if (!READ.has(action)) this.store.enqueueReply(current.sender, text, { taskId: current.task_id, jobId: job.id });
        return { ok: true, text, notified: !READ.has(action) };
      });
    } catch (error) {
      if (error instanceof CronInputError || error instanceof MemoryInputError || error instanceof FeedbackInputError || error instanceof JournalInputError || error instanceof ControlInputError) return { ok: false, text: error.message };
      return { ok: false, text: '管理操作未完成，请稍后重试；不会声称已经保存。' };
    }
  }
}
