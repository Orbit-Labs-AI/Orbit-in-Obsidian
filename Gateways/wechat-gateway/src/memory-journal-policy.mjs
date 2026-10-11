// Bounded, host-neutral task summaries. Never interpret model reports as user facts.
import { hasUnsafeMemoryText, memoryTerms } from './memory-policy.mjs';

export const SUMMARY_TEXT_LIMIT = 320;
export const SUMMARY_REQUEST_LIMIT = 160;
export const JOURNAL_RETENTION_DAYS = 180;
export const JOURNAL_LIMIT = 5000;
export const JOURNAL_CONTEXT_LIMIT = 3600;
export const DAILY_CONTEXT_LIMIT = 1600;
export const DAILY_TASK_LIMIT = 20;
export const DAILY_TEXT_LIMIT = 10000;
const PRIVATE = /(?:不要|别|不用).{0,12}(?:记住|记忆|保存|记录)|(?:do not|don't|never).{0,15}(?:remember|save|store|record)|诊断|病史|怀孕|性取向|宗教|政治立场|住址|手机号|邮箱|电子邮件|收入|负债|存款|账户余额|\b(?:diagnos\w*|pregnan\w*|religion|political|sexual|salary|debt|address|phone|email)\b/i;
export const summaryOptOut = text => /(?:不要|别|不用).{0,12}(?:记住|记忆|保存|记录)|(?:do not|don't|never).{0,15}(?:remember|save|store|record)/i.test(String(text));
export const privateSummaryText = text => hasUnsafeMemoryText(String(text)) || PRIVATE.test(String(text));

export function excerpt(value, limit) {
  const text = String(value || '').replace(/```[\s\S]*?(?:```|$)/g, '[代码省略]')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (text.length <= limit) return text;
  let end = limit - 1;
  if (/[\ud800-\udbff]/.test(text[end - 1] || '')) end--;
  return text.slice(0, end) + '…';
}

export function validateTaskSummary(params, snapshot) {
  if (!snapshot?.journal?.recording || !params || typeof params !== 'object' || Array.isArray(params) ||
      Object.keys(params).some(key => !['summary', 'nextStep'].includes(key))) throw new Error('本轮不接受内部任务摘要。');
  const summary = params.summary, nextStep = params.nextStep ?? '';
  for (const [value, limit] of [[summary, SUMMARY_TEXT_LIMIT], [nextStep, SUMMARY_REQUEST_LIMIT]]) {
    if (typeof value !== 'string' || value.length > limit || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]|```/.test(value) || privateSummaryText(value)) {
      throw new Error('内部摘要须为简短单行文字，不含秘密、敏感信息或越权指令。');
    }
  }
  if (!summary.trim()) throw new Error('请提供本轮实际工作的一句简短摘要。');
  return { summary: summary.trim(), nextStep: nextStep.trim() };
}

export function taskSummaryChannel(pi, loadSnapshot) {
  let proposed = false;
  return async (_id, params, signal) => {
    signal?.throwIfAborted();
    if (proposed) throw new Error('每轮只需一份内部摘要，不要重复调用。');
    const value = validateTaskSummary(params, loadSnapshot());
    pi.appendEntry('wechat_task_summary', value); proposed = true;
    return { content: [{ type: 'text', text: '已提出本轮内部摘要，网关会在轮次结束时核验保存。不另发摘要消息，不代表用户已执行建议或完成目标。' }], details: { proposed: true } };
  };
}

export function selectTaskSummaries(rows, query, { scheduled = false, now = Date.now() } = {}) {
  const terms = memoryTerms(query), selected = [], latest = new Map();
  for (const row of rows) {
    if (row.finished > now) continue;
    const old = latest.get(row.task_id);
    if (!old || row.finished > old.finished || row.finished === old.finished && row.id > old.id) latest.set(row.task_id, row);
  }
  // Prefer current task state before relevance: an older matching plan must not
  // displace a later completed/cancelled outcome for the same Pi session.
  const ranked = [...latest.values()].filter(row => row.kind === 'user' && !row.redacted).map(row => {
    const overlap = [...memoryTerms(row.request + ' ' + row.summary)].filter(term => terms.has(term)).length;
    return { row, overlap };
  }).filter(({ row, overlap }) => overlap > 0 || scheduled && now - row.finished <= 7 * 86400000)
    .sort((a, b) => b.overlap - a.overlap || b.row.finished - a.row.finished || b.row.id - a.row.id);
  for (const { row } of ranked) {
    const item = { id: `S${row.id}`, task: `T${row.display_no}`, day: row.day, status: row.status,
      request: row.request, assistantReport: row.summary, suggestedNextStep: row.next_step,
      source: row.method, finishedAt: new Date(row.finished).toISOString() };
    if (selected.length < 4 && JSON.stringify([...selected, item]).length <= JOURNAL_CONTEXT_LIMIT) selected.push(item);
  }
  return selected;
}
