import { createHash } from 'node:crypto';

const textKey = text => String(text || '').replace(/\r\n?/g, '\n').trim();
const idValue = value => (typeof value === 'string' || Number.isSafeInteger(value)) && String(value).length <= 256 ? String(value) : '';
function mediaAlias(item) {
  const media = (item?.image_item || item?.video_item || item?.voice_item || item?.file_item)?.media;
  let param = media?.encrypt_query_param;
  if (!param && media?.full_url) { try { param = new URL(media.full_url).searchParams.get('encrypted_query_param'); } catch {} }
  return typeof param === 'string' && param.length > 0 && param.length <= 16000
    ? 'media:' + createHash('sha256').update(param).digest('hex') : '';
}
export function wireIds(value = {}) {
  const items = (Array.isArray(value.item_list) ? value.item_list : []).slice(0, 32);
  return [...new Set([value.svr_id, value.message_id, value.msg_id, value.client_id, ...items.map(item => item?.msg_id), mediaAlias(value), ...items.map(mediaAlias)]
    .map(idValue).filter(Boolean))];
}
export function quotedMessages(items) {
  return items.slice(0, 32).filter(item => item?.ref_msg).map(item => {
    const ref = item.ref_msg, quoted = ref.message_item || {};
    return { ids: [...new Set([...wireIds(ref), ...wireIds(quoted)])], text: typeof quoted.text_item?.text === 'string' ? quoted.text_item.text.slice(0, 48000) : '',
      partial: Boolean(ref.partial_text), media: Boolean(quoted.type && quoted.type !== 1) };
  });
}

// A durable, binding-scoped index of messages actually received or emitted by
// this gateway. Never route by a model-generated task number or a fuzzy match.
export class MessageLinks {
  constructor(store) {
    this.store = store; this.db = store.db;
    const columns = new Set(this.db.prepare('PRAGMA table_info(jobs)').all().map(row => row.name));
    for (const [name, type] of Object.entries({ direct_text: 'TEXT', wire_ids_json: "TEXT NOT NULL DEFAULT '[]'", quote_json: "TEXT NOT NULL DEFAULT '[]'" })) {
      if (!columns.has(name)) this.db.exec(`ALTER TABLE jobs ADD COLUMN ${name} ${type}`);
    }
    const outbox = new Set(this.db.prepare('PRAGMA table_info(outbox)').all().map(row => row.name));
    for (const name of ['binding', 'task_id', 'job_id']) if (!outbox.has(name)) this.db.exec(`ALTER TABLE outbox ADD COLUMN ${name} TEXT`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS message_links (
      binding TEXT NOT NULL, direction TEXT NOT NULL, message_key TEXT NOT NULL,
      task_id TEXT NOT NULL, job_id TEXT, text TEXT NOT NULL,
      PRIMARY KEY(binding,direction,message_key));
      CREATE INDEX IF NOT EXISTS message_link_text ON message_links(binding,text);
      CREATE TABLE IF NOT EXISTS message_aliases (
        binding TEXT NOT NULL, alias TEXT NOT NULL, direction TEXT NOT NULL, message_key TEXT NOT NULL,
        PRIMARY KEY(binding,alias,direction,message_key));
      INSERT OR IGNORE INTO message_links(binding,direction,message_key,task_id,job_id,text)
        SELECT t.binding,'in',j.id,t.id,j.id,COALESCE(j.direct_text,j.text) FROM jobs j JOIN tasks t ON t.id=j.task_id;
      INSERT OR IGNORE INTO message_links(binding,direction,message_key,task_id,job_id,text)
        SELECT binding,'out',id,task_id,job_id,text FROM outbox WHERE task_id IS NOT NULL AND binding IS NOT NULL;`);
    this.backfillLegacyReplies();
    this.backfillMediaReferences();
  }
  backfillMediaReferences() {
    const binding = this.store.get('binding');
    if (!binding) return;
    const marker = 'media_links_v1:' + createHash('sha256').update(binding).digest('hex').slice(0, 16);
    if (this.store.get(marker)) return;
    const jobs = this.db.prepare("SELECT j.id,j.task_id,j.text,j.media_json FROM jobs j JOIN tasks t ON t.id=j.task_id WHERE t.binding=? AND j.media_json!='[]'").all(binding);
    for (const job of jobs) {
      try {
        const ids = JSON.parse(job.media_json).map(item => mediaAlias({ file_item: { media: { full_url: item.url } } })).filter(Boolean);
        this.record('in', job.id, job.task_id, job.id, job.text, ids);
      } catch { /* Do not infer associations from incomplete historical metadata. */ }
    }
    this.store.set(marker, '1');
  }
  backfillLegacyReplies() {
    if (this.store.get('message_links_migrated_v1')) return;
    const binding = this.store.get('binding');
    if (!binding) return;
    const tasks = this.db.prepare('SELECT * FROM tasks WHERE binding=?').all(binding);
    const jobs = this.db.prepare('SELECT j.id,j.task_id FROM jobs j JOIN tasks t ON t.id=j.task_id WHERE t.binding=?').all(binding);
    const replies = this.db.prepare('SELECT * FROM outbox WHERE task_id IS NULL AND (binding IS NULL OR binding=?) ORDER BY seq').all(binding);
    for (const reply of replies) {
      const body = reply.text.replace(/^\[\d+\/\d+\]\n/, '');
      const matches = new Set(tasks.filter(task => body.startsWith(task.id + '\n') ||
        [`任务 ${task.id.slice(0, 8)}（轮次 `, `已收到任务 ${task.id.slice(0, 8)}（`, `已合并到任务 ${task.id.slice(0, 8)} 的`].some(prefix => body.startsWith(prefix))).map(task => task.id));
      for (const job of jobs) if (body.startsWith(`任务 ${job.id.slice(0, 8)}\n`)) matches.add(job.task_id);
      if (matches.size !== 1) continue;
      const taskId = [...matches][0];
      this.db.prepare('UPDATE outbox SET binding=?,task_id=? WHERE id=?').run(binding, taskId, reply.id);
      this.record('out', reply.id, taskId, null, reply.text, [reply.id]);
    }
    this.store.set('message_links_migrated_v1', '1');
  }
  record(direction, key, taskId, jobId, text, ids = []) {
    const binding = this.store.get('binding');
    if (!this.db.prepare('SELECT 1 FROM tasks WHERE id=? AND binding=?').get(taskId, binding)) return;
    this.db.prepare('INSERT OR IGNORE INTO message_links VALUES (?,?,?,?,?,?)').run(binding, direction, key, taskId, jobId || null, textKey(text));
    for (const id of ids) this.db.prepare('INSERT OR IGNORE INTO message_aliases VALUES (?,?,?,?)').run(binding, id, direction, key);
  }
  inbound(job, taskId) {
    this.record('in', job.id, taskId, job.id, job.direct_text ?? job.text, JSON.parse(job.wire_ids_json || '[]'));
  }
  sent(reply, response) {
    if (reply.binding !== this.store.get('binding') || !reply.task_id) return;
    this.record('out', reply.id, reply.task_id, reply.job_id, reply.text, [reply.id, ...wireIds(response || {}), ...wireIds(response?.msg || {}), ...wireIds(JSON.parse(reply.upload_json || '{}'))]);
  }
  echo(msg, owner) {
    if (msg.message_type !== 2 || msg.to_user_id !== owner || msg.group_id || !msg.client_id) return;
    const reply = this.db.prepare('SELECT * FROM outbox WHERE id=? AND recipient=? AND binding=?').get(msg.client_id, owner, this.store.get('binding'));
    if (reply) this.sent(reply, msg);
  }
  resolve(quotes, owner) {
    const binding = this.store.get('binding'), targets = new Set();
    for (const quote of quotes) {
      let candidates = [];
      // Native IDs take precedence over CDN-reference fingerprints, because
      // forwarding the same media can legitimately occur in different tasks.
      for (const aliases of [quote.ids.filter(id => !id.startsWith('media:')), quote.ids.filter(id => id.startsWith('media:'))]) {
        for (const id of aliases) {
          candidates.push(...this.db.prepare(`SELECT l.task_id FROM message_aliases a JOIN message_links l
            ON l.binding=a.binding AND l.direction=a.direction AND l.message_key=a.message_key
            WHERE a.binding=? AND a.alias=?`).all(binding, id));
          const digest = createHash('sha256').update(`${owner}\0${id}`).digest('hex');
          candidates.push(...this.db.prepare("SELECT task_id FROM message_links WHERE binding=? AND direction='in' AND message_key=?").all(binding, digest));
        }
        if (candidates.length) break;
      }
      if (!candidates.length && quote.text) {
        candidates = this.db.prepare('SELECT task_id FROM message_links WHERE binding=? AND text=?').all(binding, textKey(quote.text));
        // Selected substrings are accepted only when explicitly marked as such,
        // long enough, and all matching stored messages belong to ONE task.
        if (!candidates.length && quote.partial && [...quote.text].length >= 16) {
          candidates = this.db.prepare('SELECT task_id FROM message_links WHERE binding=? AND instr(text,?)>0').all(binding, textKey(quote.text));
        }
      }
      const ids = new Set(candidates.map(row => row.task_id));
      if (!ids.size) return { error: '没有找到这条引用对应的任务，未创建或执行新任务。请引用本助手的任务回执/结果，或用 /task list 查看编号，再发 /task say T编号 | 补充内容。' };
      if (ids.size !== 1) return { error: '这条引用对应多个任务，暂未执行，避免串线。请引用带任务编号的回执，或用 /task say T编号 | 补充内容 指定任务。' };
      targets.add([...ids][0]);
    }
    if (targets.size !== 1) return { error: '引用了不同任务的消息，暂未执行。请只引用一个任务；需要跨任务汇总可用 /task merge。' };
    return { taskId: [...targets][0] };
  }
}
