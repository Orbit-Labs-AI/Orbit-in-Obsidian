import { createHash, randomUUID } from 'node:crypto';
import { MEMORY_LIMIT, MEMORY_TURN_LIMIT, validateMemory, validateProposal, selectMemories } from './memory-policy.mjs';
import { FeedbackMemories, FeedbackInputError } from './feedback.mjs';
import { MemoryJournal, JournalInputError } from './memory-journal.mjs';

const hash = value => createHash('sha256').update(value.normalize('NFKC').trim().toLowerCase()).digest('hex');
const DAY = 86400000;
export const MEMORY_HELP = `统一记忆：用户明确表达的偏好、背景和目标；助手任务摘要；每日汇总。不扫描旧会话，摘要只记录启用后的任务。小时反馈仍须另行开启。也可以直接说“记住我的目标”“忘掉 M1”“暂停学习”。
/memory 或 /memory list [页码]：查看记忆
/memory show M1：来源和详情
/memory preferences 或 goals [页码]：按类型查看
/memory tasks list [页码]、show S1、forget S1：任务摘要
/memory daily list [页码]、show YYYY-MM-DD、forget YYYY-MM-DD：每日摘要
/memory set preference.style | 先说结论，再给细节：添加或替换
/memory forget M1：删除并阻止自动重新记住
/memory pause：暂停学习，仍参考已有记忆
/memory off：停止学习和参考
/memory on：恢复学习和参考
/memory clear confirm：清空偏好、目标、任务/每日摘要和小时反馈，并关闭记忆
/memory feedback help：按时间保存的小时反馈（需另行开启）
键前缀：profile. 基本背景、preference. 偏好、project. 项目、goal. 目标。
任务/每日摘要按 Asia/Shanghai 汇总，保留最近 180 天，最多 5000 份任务摘要；不额外发送摘要消息，不另起总结模型调用。任务完成不证明用户已执行建议。
删除会清理依赖该记忆的派生摘要，不删除微信消息、任务历史、备份或已送给模型的内容。`;

export class MemoryInputError extends Error {}
const invalid = text => new MemoryInputError(text);

export class Memories {
  constructor(store) {
    this.store = store; this.db = store.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS memory_settings (
      binding TEXT PRIMARY KEY, mode TEXT NOT NULL DEFAULT 'on', epoch TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT, binding TEXT NOT NULL, key TEXT NOT NULL, text TEXT NOT NULL,
      origin TEXT NOT NULL, source_job TEXT, source_order INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL, updated INTEGER NOT NULL, expires INTEGER,
      UNIQUE(binding,key)
    );
    CREATE TABLE IF NOT EXISTS memory_blocks (
      binding TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(binding,digest)
    );`);
    const columns = new Set(this.db.prepare('PRAGMA table_info(jobs)').all().map(row => row.name));
    if (!columns.has('memory_text')) this.db.exec("ALTER TABLE jobs ADD COLUMN memory_text TEXT NOT NULL DEFAULT ''");
    this.feedback = new FeedbackMemories(this);
    this.journal = new MemoryJournal(this);
  }
  settings() {
    const binding = this.store.get('binding');
    this.db.prepare('INSERT OR IGNORE INTO memory_settings(binding,epoch) VALUES (?,?)').run(binding, randomUUID());
    return this.db.prepare('SELECT * FROM memory_settings WHERE binding=?').get(binding);
  }
  invalidate(mode = this.settings().mode) {
    this.db.prepare('UPDATE memory_settings SET mode=?,epoch=? WHERE binding=?').run(mode, randomUUID(), this.store.get('binding'));
  }
  prune(now = Date.now()) { this.db.prepare('DELETE FROM memories WHERE binding=? AND expires IS NOT NULL AND expires<=?').run(this.store.get('binding'), now); }
  list(now = Date.now()) {
    this.prune(now);
    return this.db.prepare('SELECT * FROM memories WHERE binding=? ORDER BY updated DESC,id DESC').all(this.store.get('binding'));
  }
  status() { return { mode: this.settings().mode, count: this.list().length }; }
  resolve(id) {
    if (!/^M[1-9]\d{0,12}$/i.test(id || '')) throw invalid('请指定记忆编号，例如 M1；也可以让我先列出记忆。');
    const row = this.db.prepare('SELECT * FROM memories WHERE binding=? AND id=?').get(this.store.get('binding'), Number(id.slice(1)));
    if (!row || row.expires && row.expires <= Date.now()) throw invalid('没有找到这条有效记忆。');
    return row;
  }
  put(key, text, { origin = 'manual', source = null, order = 0, now = Date.now() } = {}) {
    try { ({ key, text } = validateMemory(key, text)); } catch (error) { throw invalid(error.message); }
    this.prune(now);
    const binding = this.store.get('binding');
    const old = this.db.prepare('SELECT * FROM memories WHERE binding=? AND key=?').get(binding, key);
    if (origin === 'learned') {
      if (this.db.prepare('SELECT 1 FROM memories WHERE binding=? AND text=? AND key<>?').get(binding, text, key)) return false;
      if (old && (old.origin === 'manual' || old.source_order > order)) return false;
      if ([hash('key:' + key), hash('text:' + text)].some(digest => this.db.prepare('SELECT 1 FROM memory_blocks WHERE binding=? AND digest=?').get(binding, digest))) return false;
    }
    if (!old && this.list(now).length >= MEMORY_LIMIT) {
      if (origin === 'learned') return false;
      throw invalid(`最多保留 ${MEMORY_LIMIT} 条记忆，请先删除不再需要的内容。`);
    }
    const expires = origin === 'manual' ? null : now + (/^(?:project|goal)\./.test(key) ? 90 : 180) * DAY;
    this.db.prepare(`INSERT INTO memories(binding,key,text,origin,source_job,source_order,created,updated,expires)
      VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(binding,key) DO UPDATE SET text=excluded.text,origin=excluded.origin,
      source_job=excluded.source_job,source_order=excluded.source_order,updated=excluded.updated,expires=excluded.expires`)
      .run(binding, key, text, origin, source, order, now, now, expires);
    if (origin === 'manual') {
      this.settings(); this.invalidate();
      for (const digest of [hash('key:' + key), hash('text:' + text)]) this.db.prepare('DELETE FROM memory_blocks WHERE binding=? AND digest=?').run(binding, digest);
    }
    return !old || old.text !== text;
  }
  block(row) {
    for (const digest of [hash('key:' + row.key), hash('text:' + row.text)]) {
      this.db.prepare('INSERT OR IGNORE INTO memory_blocks VALUES (?,?)').run(this.store.get('binding'), digest);
    }
    this.db.prepare('DELETE FROM memories WHERE binding=? AND id=?').run(this.store.get('binding'), row.id);
    this.journal.forget([], { memoryId: `M${row.id}`, sourceJob: row.source_job });
  }
  sources(job) {
    if (!job.task_id || job.cron_id || job.task_kind !== 'user') return [];
    const rows = this.db.prepare(`SELECT j.id,j.rowid AS source_order,j.memory_text FROM jobs j JOIN tasks t ON t.id=j.task_id
      WHERE (j.id=? OR j.merged_into=?) AND t.binding=? AND j.sender=? AND j.summary_epoch=? AND j.summary_epoch<>''
      ORDER BY j.rowid`).all(job.id, job.id, this.store.get('binding'), job.sender, this.settings().epoch);
    return rows.filter(row => row.memory_text).map(row => ({ id: row.id, order: row.source_order,
      text: row.memory_text.replace(/^\/task\s+(?:new|say)\s+[^|]+\|\s*/i, '') }));
  }
  snapshot(job, now = Date.now()) {
    const settings = this.settings(), sources = this.sources(job);
    const query = job.task_messages?.map(item => item.text).join('\n') || job.task_input || job.text;
    return { binding: settings.binding, epoch: settings.epoch, mode: settings.mode, timestamp: now,
      learning: settings.mode === 'on' && sources.length > 0,
      memories: settings.mode === 'off' ? [] : selectMemories(this.list(now), query, now),
      scheduled: Boolean(job.cron_id), journal: this.journal.snapshot(job, query, now),
      feedback: this.feedback.snapshot(job, now), feedbackCapture: this.feedback.captureContext(job),
      sources: settings.mode === 'on' ? sources : [] };
  }
  learn(job, proposals, snapshot, now = Date.now()) {
    if (!Array.isArray(proposals) || proposals.length > MEMORY_TURN_LIMIT || !snapshot?.learning) return 0;
    const settings = this.settings();
    if (settings.mode !== 'on' || settings.binding !== snapshot.binding || settings.epoch !== snapshot.epoch) return 0;
    // Recheck evidence in the parent process; the model never supplies source text.
    const current = { ...snapshot, sources: this.sources(job) };
    let changed = 0;
    for (const proposal of proposals) {
      let valid;
      try { valid = validateProposal(proposal, current); } catch { continue; }
      const source = current.sources.find(item => item.id === valid.source);
      if (this.put(valid.key, valid.text, { origin: 'learned', source: valid.source, order: source.order, now })) changed++;
    }
    return changed;
  }
  command(text, sender) {
    try { return this.handleCommand(text, sender); }
    catch (error) { if (error instanceof MemoryInputError || error instanceof FeedbackInputError || error instanceof JournalInputError) return error.message; throw error; }
  }
  handleCommand(text, sender) {
    if (JSON.parse(this.store.get('binding') || '[]')[1] !== sender) throw invalid('只有当前绑定者可以管理记忆。');
    const match = /^\/memory(?:\s+(\S+))?(?:\s+([\s\S]*))?$/i.exec(text.trim());
    const action = (match?.[1] || 'list').toLowerCase(), rest = (match?.[2] || '').trim();
    this.settings();
    if (action === 'help') return MEMORY_HELP;
    if (action === 'feedback') return this.feedback.command(rest, sender);
    if (['tasks', 'daily'].includes(action)) {
      const [operation = 'list', value, ...extra] = rest.split(/\s+/).filter(Boolean);
      if (extra.length) throw invalid('摘要命令只接受一个编号、日期或页码。');
      return this.journal.command(action, operation, operation === 'list' ? { page: value } : action === 'tasks' ? { id: value } : { date: value });
    }
    if (['list', 'preferences', 'goals'].includes(action)) {
      if (rest && !/^[1-9]\d{0,3}$/.test(rest)) throw invalid('页码需要是正整数。');
      const rows = this.list().filter(row => action === 'list' || (action === 'goals' ? row.key.startsWith('goal.') : /^(?:profile|preference)\./.test(row.key))),
        page = Number(rest || 1), pages = Math.max(1, Math.ceil(rows.length / 10));
      if (page > pages) throw invalid(`共 ${pages} 页。`);
      const state = { on: '参考并学习', pause: '只参考，学习已暂停', off: '已关闭' }[this.settings().mode];
      return `长期记忆：${state}，共 ${rows.length} 条（${page}/${pages} 页）\n` +
        (rows.length ? rows.slice((page - 1) * 10, page * 10).map(row => `M${row.id} · ${row.key}${row.origin === 'manual' ? ' · 你指定的' : ''}\n${row.text}`).join('\n\n') : '还没有保存长期信息。') +
        '\n\n可直接告诉我想记住或忘掉什么；完整说明：/memory help。';
    }
    if (action === 'show') {
      const row = this.resolve(rest);
      const task = row.source_job && this.db.prepare('SELECT t.display_no FROM jobs j JOIN tasks t ON t.id=j.task_id WHERE j.id=? AND t.binding=?').get(row.source_job, this.store.get('binding'));
      return `M${row.id} · ${row.key}\n${row.text}\n来源：${row.origin === 'manual' ? '你明确指定' : '本轮原句学习'}${task ? ` · T${task.display_no}` : ''}\n更新：${new Date(row.updated).toISOString()}\n有效期：${row.expires ? new Date(row.expires).toISOString() : '保留至你修改或删除'}`;
    }
    if (action === 'set') {
      const separator = rest.indexOf('|');
      if (separator < 0) throw invalid('格式：/memory set preference.style | 先说结论，再给细节。');
      const key = rest.slice(0, separator).trim(), value = rest.slice(separator + 1).trim();
      this.put(key, value);
      const row = this.db.prepare('SELECT id FROM memories WHERE binding=? AND key=?').get(this.store.get('binding'), key);
      return `已记住 M${row.id}：${value}${this.settings().mode === 'off' ? '\n记忆参考仍处于关闭状态。' : ''}`;
    }
    if (action === 'forget') {
      const row = this.resolve(rest); this.block(row); this.invalidate();
      return `已删除 M${row.id}，也会阻止自动重新记住。原聊天记录和备份不会随之删除。`;
    }
    if (['on', 'pause', 'off'].includes(action) && !rest) {
      this.invalidate(action);
      return { on: '已恢复参考和学习长期记忆。', pause: '已暂停学习新记忆，仍会参考已有记忆。', off: '已关闭长期记忆参考和学习；已保存的内容仍保留。' }[action] + ' 已开始的轮次可能已收到旧信息，下一轮起生效。';
    }
    if (action === 'clear') {
      if (rest !== 'confirm') throw invalid('清空会删除全部长期记忆并关闭学习，不删除聊天历史。确认请发送 /memory clear confirm，或在对话中明确确认。');
      this.journal.clear();
      for (const row of this.list()) this.block(row);
      this.feedback.clear(); this.invalidate('off');
      return '已清空统一记忆（偏好、目标、任务/每日摘要及小时反馈），并关闭参考、学习和反馈记录。原聊天、模型已收到的内容及备份不会被删除。';
    }
    return MEMORY_HELP;
  }
}
