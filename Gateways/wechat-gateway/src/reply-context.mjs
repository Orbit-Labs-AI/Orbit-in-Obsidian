// Same-task conversation continuity, not cross-task memory or semantic deduplication.
export const COURTESY_WINDOW_MS = 15 * 60 * 1000;
export const REPLY_CONTEXT_LIMIT = 1200;

export function courtesyKind(text) {
  if (typeof text !== 'string' || text.length > 80) return null;
  // Keep question marks, quotes, commands and all other words significant.
  const value = text.normalize('NFKC').toLowerCase().replace(/[\s，,。.!！、~～🙏😊🙂🌙😴👍\uFE0F]/gu, '');
  if (/^(?:好(?:的)?|嗯嗯?|谢谢你?|收到|ok)*(?:晚安[啦呀哦了]?|goodnight)$/.test(value)) return 'goodnight';
  if (/^(?:好(?:的)?|嗯嗯?|ok)?(?:谢谢(?:你|啦|了)?|非常感谢|多谢|thanks|thankyou|thanksalot)$/.test(value)) return 'thanks';
  if (/^(?:好(?:的)?|嗯嗯?|谢谢你?|ok)?(?:再见|回头见|bye|byebye|goodbye)$/.test(value)) return 'goodbye';
  return null; // In particular, "yes/OK/好的" may authorize pending work.
}

export function acknowledgedCourtesies(text) {
  // Do not guess around questions/confirmation prompts, quotations or code.
  if (!text || /[?？`]|~~~|请(?:确认|回复)|是否|要不要|\b(?:confirm|shall I)\b/i.test(text)) return [];
  const prose = text.replace(/[*_]/g, '').split('\n').filter(line => !/^\s*>/.test(line)).join('\n');
  const boundary = '(?:^|[\\n。！.!，,])\\s*';
  const patterns = {
    goodnight: '(?:晚安(?:[啦呀哦了])?(?=$|[\\s，,。！.!🌙😴])|good\\s*night\\b)',
    thanks: '(?:(?:不客气|不用谢|别客气)(?=$|[\\s，,。！.!😊🙏])|you(?:[’\u0027]re| are) welcome\\b)',
    goodbye: '(?:(?:再见|回头见)(?=$|[\\s，,。！.!])|bye\\b|goodbye\\b|see you\\b)',
  };
  return Object.entries(patterns).filter(([, pattern]) => new RegExp(boundary + pattern, 'iu').test(prose)).map(([kind]) => kind);
}

function previousRows(store, job) {
  if (!job.task_id) return [];
  return store.db.prepare(`SELECT j.* FROM jobs j JOIN tasks t ON t.id=j.task_id
    WHERE j.task_id=? AND j.sender=? AND t.binding=? AND j.merged_into IS NULL AND j.reply_suppressed IS NULL
      AND j.rowid<(SELECT rowid FROM jobs WHERE id=?)
    ORDER BY j.rowid DESC LIMIT 2`).all(job.task_id, job.sender, store.get('binding'), job.id);
}

function outgoing(store, row) {
  const parts = store.db.prepare(`SELECT text,sent FROM outbox
    WHERE job_id=? AND task_id=? AND binding=? AND media_json IS NULL AND failed IS NULL ORDER BY seq`)
    .all(row.id, row.task_id, store.get('binding'));
  return { delivery: !parts.length ? 'unavailable' : parts.every(part => part.sent !== null) ? 'sent' : 'pending',
    text: parts.length ? parts.map(part => part.text).join('\n\n') : row.result || '' };
}

function boundedReply(text = '') {
  const chars = Array.from(text || '');
  if (chars.length <= REPLY_CONTEXT_LIMIT) return chars.join('');
  // Preserve the conclusion and closing, without cutting a Unicode code point.
  return chars.slice(0, 800).join('') + '\n…\n' + chars.slice(-(REPLY_CONTEXT_LIMIT - 803)).join('');
}

export function recentTaskReplies(store, job) {
  return previousRows(store, job).reverse().map(row => {
    const sent = outgoing(store, row);
    return { status: row.status, finishedAt: row.finished == null ? null : new Date(row.finished).toISOString(),
      delivery: sent.delivery, reply: boundedReply(sent.text),
      truncated: Array.from(sent.text).length > REPLY_CONTEXT_LIMIT,
      courtesies: acknowledgedCourtesies(sent.text).filter(kind => acknowledgedCourtesies(row.result).includes(kind)) };
  });
}

function literalInputContext(store, job, previous) {
  // A bare "good night" may be input to an ongoing translation/echo exercise.
  // Check the opening and recent turns (including their merged inputs), not an
  // unbounded transcript scan. Uncertainty goes to Pi, never to this fast path.
  const opening = store.db.prepare(`SELECT id FROM jobs WHERE task_id=? AND task_kind='user'
    AND merged_into IS NULL ORDER BY rowid LIMIT 1`).get(job.task_id);
  const ids = [...new Set([opening?.id, ...previous.map(row => row.id)].filter(Boolean))];
  const pattern = /翻译|译成|译为|改写|复述|重复|重发|朗读|跟读|接龙|记录|逐条|每条(?:消息|输入)|关键词|关键字|\b(?:translat\w*|repeat|rewrite|rephrase|proofread|echo|record|dictat\w*)\b|each (?:message|input)/i;
  return ids.some(id => store.db.prepare('SELECT task_input,text FROM jobs WHERE id=? OR merged_into=?').all(id, id)
    .some(row => pattern.test(row.task_input || row.text)));
}

export function redundantCourtesy(store, job, now = Date.now()) {
  const current = store.db.prepare(`SELECT j.* FROM jobs j JOIN tasks t ON t.id=j.task_id
    WHERE j.id=? AND t.binding=? AND t.state='open'`).get(job.id, store.get('binding'));
  if (!current || current.status !== 'running' || current.task_kind !== 'user' || current.cron_id || current.reply_task_id ||
      current.sender !== JSON.parse(store.get('binding') || '[]')[1] ||
      store.db.prepare('SELECT 1 FROM task_dependencies WHERE job_id=?').get(current.id)) return null;
  const inputs = store.db.prepare('SELECT * FROM jobs WHERE id=? OR merged_into=? ORDER BY rowid').all(current.id, current.id);
  if (inputs.some(row => row.unsupported || row.feedback_text || JSON.parse(row.media_json || '[]').length)) return null;
  const kinds = inputs.map(row => courtesyKind(row.task_input));
  if (!kinds.length || kinds.some(kind => !kind)) return null;
  const history = previousRows(store, current), previous = history[0];
  if (!previous || previous.status !== 'done' || !previous.result || !previous.finished ||
      now < previous.finished || now - previous.finished > COURTESY_WINDOW_MS) return null;
  if (literalInputContext(store, current, history)) return null;
  const sent = outgoing(store, previous);
  if (sent.delivery === 'unavailable') return null;
  const acknowledged = acknowledgedCourtesies(sent.text).filter(kind => acknowledgedCourtesies(previous.result).includes(kind));
  return kinds.every(kind => acknowledged.includes(kind)) ? [...new Set(kinds)].join(',') : null;
}
