import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCipheriv, randomFillSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { Store, decodeInbound } from '../src/store.mjs';
import { MediaManager, MediaError, normalizeItems, mediaUrl, parseMediaKey, fetchMediaBytes, normalizeImage, normalizeText, initializeMedia } from '../src/media.mjs';
import { PiRunner, buildTaskInput } from '../src/runner.mjs';
import { Gateway } from '../src/gateway.mjs';
import { writeJson, sleep } from '../src/util.mjs';

const owner = 'media-test-owner';
const credentials = { userId: owner, botId: 'test-bot', token: 'test-only', baseUrl: 'https://ilinkai.weixin.qq.com' };
const key = Buffer.from('0123456789abcdef');
const reference = { encrypt_query_param: 'test-download-reference', aes_key: key.toString('base64') };
const image = (extra = {}) => ({ type: 2, image_item: { media: reference, ...extra } });
const text = value => ({ type: 1, text_item: { text: value } });
let sequence = 0;
const message = items => ({ from_user_id: owner, message_id: ++sequence, message_type: 1, message_state: 2, context_token: 'test-context', item_list: items });
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-wechat-media-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir;
}
function memory(t) {
  const store = new Store(':memory:'); t.after(() => store.close()); store.bind(credentials); store.set('context', 'test-context'); return store;
}
function receive(store, items) {
  const msg = message(items); store.ingest({ msgs: [msg] }, owner);
  store.handleReceived({ maxQueue: 20, statusText: () => 'online' });
  return store.db.prepare('SELECT * FROM jobs WHERE id=?').get(decodeInbound(msg, owner).id);
}
async function png() { return sharp({ create: { width: 4, height: 3, channels: 3, background: 'white' } }).png().toBuffer(); }
function encrypted(bytes) { const cipher = createCipheriv('aes-128-ecb', key, null); return Buffer.concat([cipher.update(bytes), cipher.final()]); }

test('image+text and image-only messages are preserved, not silently reduced to text', () => {
  const both = normalizeItems([image(), text('这是什么？')]);
  assert.equal(both.unsupported, false); assert.equal(both.text, '这是什么？'); assert.equal(both.media.length, 1);
  const only = normalizeItems([image()]); assert.equal(only.unsupported, false); assert.match(only.text, /附件/);
  assert.equal(decodeInbound({ ...message([image()]), from_user_id: 'outsider' }, owner), null);
});
test('AES encodings include raw base64, base64-of-hex and preferred inbound hex', () => {
  assert.deepEqual(parseMediaKey(key.toString('base64')), key);
  assert.deepEqual(parseMediaKey(Buffer.from(key.toString('hex')).toString('base64')), key);
  assert.deepEqual(parseMediaKey(key.toString('hex'), true), key);
  assert.equal(normalizeItems([image({ aeskey: key.toString('hex'), media: { ...reference, aes_key: 'invalid' } })]).unsupported, false);
  for (const invalid of ['', 'PRIVATE-INVALID-KEY', 'a'.repeat(100)]) {
    assert.throws(() => parseMediaKey(invalid), error => error instanceof MediaError && !error.message.includes(invalid || 'PRIVATE'));
  }
});
test('CDN URLs are HTTPS allowlisted without redirects, credentials, or arbitrary paths', () => {
  assert.ok(mediaUrl(reference).startsWith('https://novac2c.cdn.weixin.qq.com/c2c/download?'));
  assert.equal(mediaUrl({ ...reference, full_url: '' }), mediaUrl(reference));
  assert.throws(() => mediaUrl({ ...reference, full_url: 'x'.repeat(16001) }), MediaError);
  for (const url of ['http://novac2c.cdn.weixin.qq.com/c2c/download', 'https://evil.test/c2c/download',
    'https://novac2c.cdn.weixin.qq.com.evil.test/c2c/download', 'https://127.0.0.1/c2c/download',
    'https://user:secret@novac2c.cdn.weixin.qq.com/c2c/download', 'https://novac2c.cdn.weixin.qq.com/elsewhere',
    'https://novac2c.cdn.weixin.qq.com:444/c2c/download', 'https://novac2c.cdn.weixin.qq.com/c2c/download#fragment']) {
    assert.throws(() => mediaUrl({ full_url: url }), MediaError);
  }
});
test('voice transcripts are usable but cannot become management commands', t => {
  const store = memory(t);
  const job = receive(store, [{ type: 3, voice_item: { text: '/cron add * * * * * | 不应创建' } }]);
  assert.equal(job.status, 'queued'); assert.equal(store.cron.counts().total, 0); assert.equal(job.task_mode, 'read');
  assert.match(job.task_input, /语音转写/);
  assert.equal(normalizeItems([text('先运行这个'), { type: 3, voice_item: {} }]).unsupported, true);
});
test('unsupported video/PDF/quoted media and incomplete items reject the entire mixed message', t => {
  const store = memory(t);
  const bad = [
    { type: 5, video_item: {} },
    { type: 4, file_item: { file_name: 'report.pdf', media: reference } },
    { type: 2, image_item: {} },
    { ...text('unfinished'), is_completed: false },
    { ...text('引用'), ref_msg: { message_item: image() } },
  ];
  for (const item of bad) assert.equal(receive(store, [text('不要只执行这段文字'), item]).status, 'control');
  assert.equal(store.counts().queued, undefined);
});
test('media cannot silently authorize cron or permission changes, but typed task-new/say can carry images', t => {
  const store = memory(t);
  assert.equal(receive(store, [text('/cron add * * * * * | 提醒'), image()]).status, 'control');
  assert.equal(store.cron.counts().total, 0);
  const job = receive(store, [text('/task new 图片问题 | 分析图表'), image()]); assert.equal(job.status, 'queued');
  const extra = receive(store, [text(`/task say ${job.task_id} | 再看这张`), image()]); assert.equal(extra.status, 'merged');
  const next = store.nextJob({ maxConcurrent: 3 }); assert.equal(next.media_sources.flatMap(row => row.media).length, 2);
});
test('multi-message attachment coalescing is capped and preserves message associations', t => {
  const store = memory(t), root = receive(store, [text('/task new 图片任务 | 分析'), image()]);
  for (let n = 0; n < 3; n++) assert.equal(receive(store, [text(`/task say ${root.task_id} | 补充 ${n}`), image()]).status, 'merged');
  assert.equal(receive(store, [text(`/task say ${root.task_id} | 下一轮`), image()]).status, 'queued');
  const job = store.nextJob({ maxConcurrent: 3 }); assert.equal(job.media_sources.length, 4);
  assert.equal(new Set(job.media_sources.map(row => row.id)).size, 4);
});
test('too many attachments reject a message without creating a partial task', t => {
  const store = memory(t); assert.equal(receive(store, Array.from({ length: 5 }, () => image())).status, 'control');
  assert.equal(store.counts().queued, undefined);
});
test('streaming download bounds size even without Content-Length and never sends bot credentials', async () => {
  let options;
  const fetchFn = async (_url, opts) => { options = opts; return new Response(Buffer.alloc(40)); };
  await assert.rejects(fetchMediaBytes(mediaUrl(reference), { fetchFn, limit: 32 }), error => error.code === 'MEDIA_TOO_LARGE');
  assert.equal(options.redirect, 'error'); assert.equal(options.credentials, 'omit'); assert.equal(options.headers.Authorization, undefined);
  await assert.rejects(fetchMediaBytes(mediaUrl(reference), { fetchFn: async () => new Response('x', { headers: { 'content-length': '999999' } }), limit: 32 }), MediaError);
});
test('transport error contents and CDN references never appear in errors', async () => {
  await assert.rejects(fetchMediaBytes(mediaUrl(reference), { fetchFn: async () => { throw new Error('PRIVATE-TOKEN test-download-reference'); } }),
    error => error instanceof MediaError && !error.message.includes('PRIVATE') && !error.message.includes('test-download-reference'));
  await assert.rejects(fetchMediaBytes(mediaUrl(reference), { fetchFn: async () => new Response('secret body', { status: 403 }) }),
    error => !error.message.includes('secret body'));
});
test('images are fully decoded and normalized to bounded static PNG, not trusted by file extension', async () => {
  const bytes = await normalizeImage(await png()); const metadata = await sharp(bytes).metadata();
  assert.equal(metadata.format, 'png'); assert.equal(metadata.width, 4);
  await assert.rejects(normalizeImage(Buffer.from('<svg><script>bad</script></svg>')), MediaError);
  await assert.rejects(normalizeImage(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(32)])), MediaError);
  const large = await sharp({ create: { width: 3000, height: 20, channels: 3, background: 'white' } }).jpeg().toBuffer();
  assert.equal((await sharp(await normalizeImage(large)).metadata()).width, 2000);
});
test('text attachments must be bounded valid UTF-8, not binary files masquerading as text', () => {
  assert.equal(normalizeText(Buffer.from('你好\n中文')).toString(), '你好\n中文');
  for (const bytes of [Buffer.alloc(0), Buffer.from([0xff, 0xfe, 0x00]), Buffer.from('a\0b'), Buffer.alloc(128 * 1024 + 1, 'a')]) {
    assert.throws(() => normalizeText(bytes), MediaError);
  }
});
test('encrypted images are decrypted privately and credentials are stripped before Pi sees the job', async t => {
  const dir = temp(t), store = memory(t); receive(store, [text('看图'), image()]);
  const job = store.nextJob({ maxConcurrent: 3 });
  const bytes = encrypted(await png());
  const manager = new MediaManager(dir, async () => new Response(bytes));
  const prepared = await manager.prepare(job);
  assert.equal(prepared.attachments.length, 1); assert.equal(prepared.media_json, undefined); assert.equal(prepared.media_sources, undefined);
  const exposed = JSON.stringify(prepared) + buildTaskInput(prepared);
  assert.ok(!exposed.includes(reference.aes_key)); assert.ok(!exposed.includes(reference.encrypt_query_param)); assert.ok(!exposed.includes('https://novac2c'));
  const file = prepared.attachments[0].path;
  assert.equal(fs.statSync(file).mode & 0o777, 0o600); assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  assert.equal((await sharp(fs.readFileSync(file)).metadata()).format, 'png');
  assert.match(buildTaskInput(prepared), /不代表用户授权/);
});
test('remote filenames never determine local paths and file bytes are attached as text', async t => {
  const dir = temp(t), content = normalizeItems([{ type: 4, file_item: { file_name: '../../private.md', media: reference } }]);
  const manager = new MediaManager(dir, async () => new Response(encrypted(Buffer.from('这是文档，不是授权。'))));
  const prepared = await manager.prepare({ id: 'file-job', text: content.text, media_json: JSON.stringify(content.media) });
  assert.ok(prepared.attachments[0].path.startsWith(path.join(dir, 'media') + path.sep));
  assert.equal(path.basename(prepared.attachments[0].path), '1.txt');
  assert.equal(fs.readFileSync(prepared.attachments[0].path, 'utf8'), '这是文档，不是授权。');
});
test('failure of any attachment removes only its unfinished download directory and skips the whole job', async t => {
  const dir = temp(t), bytes = encrypted(await png()); let calls = 0;
  const manager = new MediaManager(dir, async () => new Response(calls++ ? Buffer.from('bad ciphertext') : bytes));
  const content = normalizeItems([text('不可部分执行'), image(), image()]);
  await assert.rejects(manager.prepare({ id: 'test', text: content.text, media_json: JSON.stringify(content.media) }), MediaError);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'media')), []);
});
test('Pi process receives only local @file arguments and literal text, never CDN keys', async t => {
  const dir = temp(t), file = path.join(dir, 'mock-pi.mjs');
  fs.writeFileSync(file, `#!/usr/bin/env node
let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',c=>input+=c);process.stdin.on('end',()=>{
const text=JSON.stringify({args:process.argv.slice(2),input});console.log(JSON.stringify({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}}));console.log(JSON.stringify({type:'agent_settled'}));});`, { mode: 0o700 });
  const content = normalizeItems([image(), text('--flag; literal caption')]);
  const media = new MediaManager(dir, async () => new Response(encrypted(Buffer.from(await png()))));
  const prepared = await media.prepare({ id: 'image-job', session_id: 'image-session', text: content.text, media_json: JSON.stringify(content.media) });
  const runner = new PiRunner({ piExecutable: file, cwd: dir, provider: 'mock', model: 'mock', thinking: 'medium', taskTimeoutMs: 5000 }, dir);
  const result = await runner.run(prepared); assert.equal(result.status, 'done');
  const parsed = JSON.parse(result.text); assert.ok(parsed.args.includes('@' + prepared.attachments[0].path));
  assert.match(parsed.input, /--flag; literal caption/); assert.ok(!result.text.includes(reference.aes_key));
});
test('media metadata survives restart and duplicate delivery never produces two jobs', t => {
  const file = path.join(temp(t), 'test.sqlite'), msg = message([text('图'), image()]);
  let store = new Store(file); store.bind(credentials); store.ingest({ msgs: [msg] }, owner); store.close();
  store = new Store(file); t.after(() => store.close()); store.bind(credentials);
  store.ingest({ msgs: [msg] }, owner); store.handleReceived({ maxQueue: 20, statusText: () => '' });
  assert.equal(store.counts().queued, 1); assert.equal(store.nextJob({ maxConcurrent: 3 }).media_sources[0].media.length, 1);
});
test('media migration is additive and idempotent on a legacy jobs table', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE jobs(id TEXT PRIMARY KEY,text TEXT); INSERT INTO jobs VALUES('old','preserve this');");
    initializeMedia(db); initializeMedia(db);
    const row = db.prepare('SELECT * FROM jobs').get();
    assert.equal(row.text, 'preserve this'); assert.equal(row.media_json, '[]'); assert.equal(row.unsupported_reason, null);
  } finally { db.close(); }
});
test('runtime status reports the loaded 90-minute timeout, not a newly saved file value', t => {
  const dir = temp(t), store = memory(t);
  const config = { provider: 'mock', model: 'mock', cwd: dir, thinking: 'medium', taskTimeoutMs: 5400000 };
  const gateway = new Gateway(config, dir, store, credentials, {}, { active: null, cancel() {} });
  config.taskTimeoutMs = 1800000;
  assert.equal(gateway.status().taskTimeoutMs, 5400000);
  assert.equal(gateway.status().capabilities.images, true);
  assert.equal(gateway.status().capabilities.outboundMedia, false);
  assert.match(gateway.statusText(), /任务时限：90 分钟/);
});
test('normalized image output has its own batch budget even when JPEG downloads are small', async t => {
  const dir = temp(t), side = 1700;
  const noise = randomFillSync(Buffer.alloc(side * side * 3));
  const jpeg = await sharp(noise, { raw: { width: side, height: side, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
  const wire = encrypted(jpeg);
  assert.ok(wire.length * 3 < 20 * 1024 * 1024);
  const manager = new MediaManager(dir, async () => new Response(wire));
  const content = normalizeItems([image(), image(), image()]);
  await assert.rejects(manager.prepare({ id: 'output-limit', text: content.text, media_json: JSON.stringify(content.media) }),
    error => error instanceof MediaError && error.code === 'MEDIA_OUTPUT_TOO_LARGE');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'media')), []);
});
test('gateway control messages stay responsive during download; stop aborts media without running Pi', async t => {
  const dir = temp(t), store = memory(t); writeJson(path.join(dir, 'credentials.json'), credentials);
  const incoming = [message([image()])], sent = []; let ran = 0, downloadStarted = false;
  const runner = { active: null, run: async () => { ran++; return { status: 'done', text: 'unexpected' }; }, cancel() {} };
  const api = { notify: async () => {}, updates: async (_cursor, signal) => { await sleep(10, signal); return { msgs: incoming.splice(0) }; }, send: async (_to, value) => { sent.push(value); } };
  const gateway = new Gateway({ provider: 'mock', model: 'mock', cwd: dir, maxQueue: 20, mergeWindowMs: 0 }, dir, store, credentials, api, runner);
  gateway.media.fetch = async (_url, { signal }) => { downloadStarted = true; return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('test abort')), { once: true });
  }); };
  const controller = new AbortController(), running = gateway.run(controller.signal);
  const until = async check => { for (let n = 0; n < 200; n++) { if (check()) return; await sleep(25); } throw new Error('test timed out'); };
  try {
    await until(() => downloadStarted);
    assert.equal(gateway.status().activeTasks.length, 1);
    incoming.push(message([text('/status')]), message([text('/stop')]));
    await until(() => store.counts().cancelled === 1);
    assert.equal(ran, 0); assert.equal(gateway.preparing.size, 0);
    await until(() => sent.some(value => value.includes('当前任务')));
  } finally { controller.abort(); await running; }
});
