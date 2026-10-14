import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv } from 'node:crypto';
import sharp from 'sharp';
import { Store, decodeInbound } from '../src/store.mjs';
import { MediaManager, normalizeItems } from '../src/media.mjs';
import { stageMedia, validateStaged, uploadStaged, cdnUploadUrl, OutboundMediaError } from '../src/outbound-media.mjs';
import { executable, runMediaProcess, silkCodec, probeMedia, transcribeAudio } from '../src/media-process.mjs';
import { ILink } from '../src/ilink.mjs';
import { Gateway } from '../src/gateway.mjs';
import { PiRunner } from '../src/runner.mjs';
import { wireIds } from '../src/message-links.mjs';
import { sleep } from '../src/util.mjs';

const credentials = { userId: 'owner', botId: 'bot', token: 'private-token', baseUrl: 'https://ilinkai.weixin.qq.com' };
const key = Buffer.from('0123456789abcdef');
const reference = { encrypt_query_param: 'private-cdn-parameter', aes_key: key.toString('base64') };
let sequence = 1000;
function temp(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-multimodal-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }
function memory(t) { const store = new Store(':memory:'); store.bind(credentials); t.after(() => store.close()); return store; }
function message(text, extra = {}) {
  return { from_user_id: 'owner', message_id: ++sequence, message_type: 1, message_state: 2, context_token: 'context', item_list: [{ type: 1, text_item: { text }, ...extra }] };
}
function receive(store, msg) {
  store.ingest({ msgs: [msg] }, 'owner'); store.handleReceived({ maxQueue: 20, statusText: () => 'online' });
  return store.db.prepare('SELECT * FROM jobs WHERE id=?').get(decodeInbound(msg, 'owner').id);
}
function encrypt(bytes) { const cipher = createCipheriv('aes-128-ecb', key, null); return Buffer.concat([cipher.update(bytes), cipher.final()]); }
async function av(dir, video = true) {
  const file = path.join(dir, video ? 'clip.mp4' : 'sound.wav');
  const args = ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=16000'];
  if (video) args.push('-f', 'lavfi', '-i', 'color=c=blue:s=96x64:r=8', '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', '-c:a', 'aac');
  args.push('-t', '1', file); await runMediaProcess(executable('ffmpeg'), args); return file;
}
async function until(check) { for (let n = 0; n < 150; n++) { if (check()) return; await sleep(20); } throw new Error('Timed out'); }

test('native video, raw voice and arbitrary files are accepted without losing authored input', () => {
  for (const item of [{ type: 5, video_item: { media: reference } }, { type: 3, voice_item: { media: reference, encode_type: 6 } },
    { type: 4, file_item: { file_name: 'report.pdf', media: reference } }, { type: 4, file_item: { file_name: 'sheet.xlsx', media: reference } }]) {
    const normalized = normalizeItems([{ type: 1, text_item: { text: '请处理附件' } }, item]);
    assert.equal(normalized.unsupported, false); assert.equal(normalized.media.length, 1); assert.equal(normalized.text, '请处理附件');
  }
});
test('PDF and large UTF-8 files are preserved as private files rather than silently truncated', async t => {
  const dir = temp(t);
  for (const [name, bytes] of [['report.pdf', Buffer.from('%PDF-1.4\nexample')], ['large.txt', Buffer.alloc(150000, 'a')]]) {
    const normalized = normalizeItems([{ type: 4, file_item: { file_name: name, media: reference } }]);
    const job = await new MediaManager(dir, async () => new Response(encrypt(bytes))).prepare({ id: name, media_json: JSON.stringify(normalized.media) });
    assert.equal(job.attachments[0].kind, 'file'); assert.deepEqual(fs.readFileSync(job.attachments[0].path), bytes);
    assert.equal(fs.statSync(job.attachments[0].path).mode & 0o777, 0o600);
  }
});
test('encrypted video produces timestamped frames, original video and an honest untranscribed audio track', async t => {
  const dir = temp(t), clip = await av(dir);
  const normalized = normalizeItems([{ type: 5, video_item: { media: reference } }]);
  const job = await new MediaManager(dir, async () => new Response(encrypt(fs.readFileSync(clip))))
    .prepare({ id: 'video', media_json: JSON.stringify(normalized.media) });
  assert.ok(job.attachments.some(item => item.kind === 'video' && item.duration > 0));
  assert.ok(job.attachments.some(item => item.kind === 'image' && /秒/.test(item.name)));
  const audio = job.attachments.find(item => item.kind === 'audio'); assert.equal(audio.transcript, null); assert.match(audio.note, /尚未转写/);
  assert.ok(!JSON.stringify(job).includes(reference.encrypt_query_param));
});
test('native voice roundtrips through bounded SILK encoding and decoding', async t => {
  const dir = temp(t), wav = await av(dir, false), silk = path.join(dir, 'test.silk'), decoded = path.join(dir, 'decoded.wav');
  await silkCodec('encode', wav, silk); await silkCodec('decode', silk, decoded);
  assert.ok((await probeMedia(decoded)).audio);
  const normalized = normalizeItems([{ type: 3, voice_item: { media: reference, encode_type: 6 } }]);
  const job = await new MediaManager(dir, async () => new Response(encrypt(fs.readFileSync(silk)))).prepare({ id: 'voice', media_json: JSON.stringify(normalized.media) });
  assert.equal(job.attachments[0].kind, 'audio'); assert.match(job.attachments[0].path, /\.wav$/);
  assert.equal(job.attachments[0].transcript, null);
});
test('PCM voice is wrapped with validated metadata and goes through the same transcription path', async t => {
  const dir = temp(t), pcm = Buffer.alloc(32000);
  const normalized = normalizeItems([{ type: 3, voice_item: { media: reference, encode_type: 1, sample_rate: 16000, bits_per_sample: 16 } }]);
  const job = await new MediaManager(dir, async () => new Response(encrypt(pcm))).prepare({ id: 'pcm', media_json: JSON.stringify(normalized.media) });
  assert.equal(job.attachments[0].kind, 'audio'); assert.match(job.attachments[0].path, /pcm\.wav$/);
  assert.equal((await probeMedia(job.attachments[0].path)).duration, 1);
  normalized.media[0].sampleRate = 1;
  await assert.rejects(new MediaManager(dir, async () => new Response(encrypt(pcm))).prepare({ id: 'invalid', media_json: JSON.stringify(normalized.media) }));
});
test('configured transcription is an argv adapter, never shell interpolation; failures stay private', async t => {
  const dir = temp(t), file = path.join(dir, 'audio; do-not-run.wav'); fs.writeFileSync(file, 'sample');
  const config = { transcribeCommand: [process.execPath, '-e', 'process.stdout.write(process.argv[1])', '{input}'] };
  assert.equal(await transcribeAudio(file, config), file);
  assert.equal(await transcribeAudio(file, { transcribeCommand: [process.execPath, '-e', 'throw new Error("PRIVATE")', '{input}'] }), null);
  const controller = new AbortController(), running = runMediaProcess(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { signal: controller.signal });
  controller.abort(); await assert.rejects(running, error => error.code === 'MEDIA_ABORTED');
});
test('staging snapshots files privately, rejects credentials, and detects tampering and path escapes', async t => {
  const dir = temp(t), root = path.join(dir, 'out'), file = path.join(dir, 'report.txt'); fs.writeFileSync(file, 'original');
  const media = await stageMedia(file, { name: '../../safe.txt' }, root);
  fs.writeFileSync(file, 'changed'); assert.equal(validateStaged(media, root).toString(), 'original'); assert.equal(media.name, 'safe.txt');
  assert.equal(fs.statSync(media.path).mode & 0o777, 0o600);
  assert.throws(() => validateStaged({ ...media, path: file }, root), OutboundMediaError);
  fs.writeFileSync(media.path, 'tampered'); assert.throws(() => validateStaged(media, root), OutboundMediaError);
  const secret = path.join(dir, 'auth.json'); fs.writeFileSync(secret, '{}');
  await assert.rejects(stageMedia(secret, {}, root), error => error.code === 'PRIVATE_OUTPUT_FILE');
  const alias = path.join(dir, 'alias.txt'); fs.symlinkSync(secret, alias);
  await assert.rejects(stageMedia(alias, {}, root), OutboundMediaError);
  await assert.rejects(stageMedia('relative.txt', {}, root), OutboundMediaError);
  await assert.rejects(stageMedia(dir, {}, root), OutboundMediaError);
});
test('native image/video/voice and generic files use correct upload types, AES payloads and wire message types', async t => {
  const dir = temp(t), root = path.join(dir, 'out');
  const image = path.join(dir, 'image.png'); await sharp({ create: { width: 20, height: 10, channels: 3, background: 'red' } }).png().toFile(image);
  const video = await av(dir), voice = await av(dir, false), file = path.join(dir, 'data.csv'); fs.writeFileSync(file, 'x,y\n1,2\n');
  for (const [source, kind, uploadType, wireType] of [[image, 'image', 1, 2], [video, 'video', 2, 5], [voice, 'voice', 4, 3], [file, 'file', 3, 4]]) {
    const staged = await stageMedia(source, { kind }, root); let grant, uploaded, sent;
    const api = new ILink(credentials, async (url, opts) => {
      if (String(url).includes('getuploadurl')) { assert.equal(opts.headers.Authorization, 'Bearer private-token'); grant = JSON.parse(opts.body); return Response.json({ upload_param: 'upload-only' }); }
      if (String(url).includes('sendmessage')) { sent = JSON.parse(opts.body); return Response.json({ message_id: '12345678901234567890' }); }
      uploaded = opts; assert.equal(new URL(url).hostname, 'novac2c.cdn.weixin.qq.com');
      return new Response('', { headers: { 'x-encrypted-param': 'download-only' } });
    });
    const item = await uploadStaged(api, staged, 'owner', root);
    assert.equal(grant.media_type, uploadType); assert.equal(item.type, wireType);
    assert.equal(uploaded.headers.Authorization, undefined); assert.equal(uploaded.credentials, 'omit'); assert.equal(uploaded.redirect, 'error');
    const decipher = createDecipheriv('aes-128-ecb', Buffer.from(grant.aeskey, 'hex'), null);
    assert.deepEqual(Buffer.concat([decipher.update(uploaded.body), decipher.final()]), validateStaged(staged, root));
    const mediaReference = (item.image_item || item.video_item || item.voice_item || item.file_item).media;
    assert.equal(Buffer.from(mediaReference.aes_key, 'base64').toString(), grant.aeskey);
    await api.sendItem('owner', item, 'latest-context', 'stable-client-id');
    assert.equal(sent.msg.context_token, 'latest-context'); assert.equal(sent.msg.client_id, 'stable-client-id'); assert.equal(sent.msg.item_list[0].type, wireType);
  }
});
test('upload grant URLs cannot redirect private attachments to arbitrary destinations', () => {
  for (const upload_full_url of ['http://novac2c.cdn.weixin.qq.com/c2c/upload', 'https://evil.test/c2c/upload',
    'https://user:pass@novac2c.cdn.weixin.qq.com/c2c/upload', 'https://novac2c.cdn.weixin.qq.com:444/c2c/upload',
    'https://novac2c.cdn.weixin.qq.com/other', 'https://novac2c.cdn.weixin.qq.com/c2c/upload#fragment', 'x'.repeat(16001)]) {
    assert.throws(() => cdnUploadUrl({ upload_full_url }, 'test'), OutboundMediaError);
  }
  assert.throws(() => cdnUploadUrl({}, 'test'), OutboundMediaError);
  assert.equal(cdnUploadUrl({ upload_full_url: 'https://novac2c.cdn.weixin.qq.com/c2c/upload?x=y' }, 'test'), 'https://novac2c.cdn.weixin.qq.com/c2c/upload?x=y');
});
test('outbox persists ordered attachments, completed uploads, task aliases and explicit resends across restart', async t => {
  const dir = temp(t), database = path.join(dir, 'state.sqlite'), file = path.join(dir, 'file.txt'); fs.writeFileSync(file, 'hello');
  const media = await stageMedia(file, {}, path.join(dir, 'out'));
  let store = new Store(database); store.bind(credentials);
  receive(store, message('给我一个文件')); const job = store.nextJob(); store.finish(job, 'done', '文件如下。', [media]);
  let reply;
  while ((reply = store.nextReply('text'))) store.sent(reply.id, {});
  const queued = store.nextReply('media'), item = { type: 4, file_item: { media: reference, file_name: 'file.txt' } };
  store.uploaded(queued.id, item); store.close();
  store = new Store(database); t.after(() => store.close()); store.bind(credentials);
  assert.equal(store.nextReply('media').id, queued.id); assert.deepEqual(JSON.parse(store.nextReply('media').upload_json), item); assert.equal(store.nextJob(), null);
  store.sent(queued.id, { message_id: '99999999999999999999' });
  const follow = receive(store, message('解释这个文件', { ref_msg: { message_item: item } }));
  assert.equal(follow.task_id, job.task_id); assert.equal(follow.session_id, job.session_id);
  assert.ok(store.db.prepare('SELECT alias FROM message_aliases').all().every(row => !row.alias.includes(reference.encrypt_query_param)));
  receive(store, message('/task result T1'));
  const count = store.db.prepare('SELECT COUNT(*) AS n FROM outbox WHERE media_json IS NOT NULL').get().n;
  assert.equal(count, 2);
});
test('media quotations use fingerprints only as fallback, rejecting ambiguous media while respecting explicit IDs', t => {
  const store = memory(t), image = { type: 2, image_item: { media: reference } };
  const a = message(''), b = message(''); a.item_list = [image]; b.item_list = [image];
  const first = receive(store, a), second = receive(store, b); assert.notEqual(first.task_id, second.task_id);
  assert.ok(wireIds(a).some(id => id.startsWith('media:')));
  const ambiguous = receive(store, message('继续', { ref_msg: { message_item: image } })); assert.equal(ambiguous.status, 'control');
  const explicit = receive(store, message('继续', { ref_msg: { svr_id: a.message_id, message_item: image } })); assert.equal(explicit.task_id, first.task_id);
});
test('historical inbound media references can be backfilled without changing jobs or session IDs', t => {
  const dir = temp(t), database = path.join(dir, 'old.sqlite');
  let store = new Store(database); store.bind(credentials);
  const msg = message(''); const image = { type: 2, image_item: { media: reference } }; msg.item_list = [image];
  const original = receive(store, msg);
  store.db.exec("DELETE FROM message_aliases WHERE alias LIKE 'media:%'; DELETE FROM meta WHERE key LIKE 'media_links_v1:%'");
  store.close(); store = new Store(database); t.after(() => store.close());
  const next = receive(store, message('补充问题', { ref_msg: { message_item: image } }));
  assert.equal(next.task_id, original.task_id); assert.equal(next.session_id, original.session_id);
  assert.equal(store.db.prepare('SELECT text FROM jobs WHERE id=?').get(original.id).text, original.text);
});
test('parallel text delivery stays responsive while a media upload waits, and uses fresh context', async t => {
  const dir = temp(t), store = memory(t), file = path.join(dir, 'file.txt'); fs.writeFileSync(file, 'hello');
  const media = await stageMedia(file, {}, path.join(dir, 'media-out'));
  receive(store, message('文件')); const job = store.nextJob(); store.finish(job, 'done', '正文', [media]);
  while (store.nextReply('text')) store.sent(store.nextReply('text').id);
  let release, uploading = false, mediaContext, mediaAttempts = 0, uploadCount = 0; const texts = [];
  const api = {
    request: async () => ({ upload_param: 'param' }),
    fetch: async () => { uploading = true; uploadCount++; await new Promise(resolve => { release = resolve; }); return new Response('', { headers: { 'x-encrypted-param': 'download' } }); },
    send: async (_to, text) => { texts.push(text); },
    sendItem: async (_to, _item, context) => { mediaContext = context; if (++mediaAttempts === 1) throw new Error('transient'); return { message_id: 'server-media-id' }; },
  };
  const gateway = new Gateway({ cwd: dir }, dir, store, credentials, api, { active: null, cancel() {} });
  const work = [gateway.deliver('media'), gateway.deliver('text')];
  try {
    await until(() => uploading); store.enqueueReply('owner', '仍可收发文字', { jobId: 'unrelated' });
    await until(() => texts.length); assert.match(texts[0], /仍可收发/);
    store.set('context', 'fresh-context'); release();
    await until(() => mediaAttempts === 1);
    assert.ok(store.db.prepare('SELECT upload_json FROM outbox WHERE media_json IS NOT NULL').get().upload_json);
    store.db.prepare('UPDATE outbox SET next_attempt=0 WHERE media_json IS NOT NULL').run();
    await until(() => mediaAttempts === 2);
    assert.equal(uploadCount, 1); assert.equal(mediaContext, 'fresh-context'); assert.equal(store.pendingReplies(), 0);
  } finally { release?.(); gateway.controller.abort(); await Promise.all(work); }
});
test('permanent attachment failures notify once without silently dropping text or retrying forever', t => {
  const store = memory(t); receive(store, message('附件')); const job = store.nextJob();
  store.finish(job, 'done', '正文', [{ kind: 'file', path: '/missing', name: 'missing.txt' }]);
  while (store.nextReply('text')) store.sent(store.nextReply('text').id);
  const reply = store.nextReply('media'); store.mediaFailed(reply); store.mediaFailed(reply);
  assert.equal(store.nextReply('media'), null); assert.equal(store.pendingReplies(), 1);
  assert.match(store.nextReply('text').text, /^T1\n\n有一个附件未能发送/);
});
test('cancelled rounds never enqueue prepared media or start receipts; results omit dividers', t => {
  const store = memory(t); receive(store, message('任务')); const job = store.nextJob();
  store.finish(job, 'cancelled', '已停止。', [{ kind: 'file', path: '/not-sent' }]);
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM outbox WHERE media_json IS NOT NULL').get().n, 0);
  const replies = store.db.prepare('SELECT text FROM outbox').all().map(row => row.text);
  assert.deepEqual(replies, ['T1\n\n已停止。']);
});
test('staging refuses Pi transcripts in a relocated state directory, also behind a symbolic link', t => {
  const dir = temp(t), state = path.join(dir, 'state'), link = path.join(dir, 'state-link'), transcript = path.join(state, 'sessions', 'task.jsonl');
  fs.mkdirSync(path.dirname(transcript), { recursive: true }); fs.writeFileSync(transcript, '{}\n'); fs.symlinkSync(state, link);
  const staging = new URL('../src/outbound-media.mjs', import.meta.url).href;
  for (const [stateDir, file] of [[state, transcript], [link, fs.realpathSync(transcript)], [link, path.join(link, 'sessions', 'task.jsonl')]]) {
    const script = `import { stageMedia } from ${JSON.stringify(staging)};
stageMedia(${JSON.stringify(file)}, {}, ${JSON.stringify(path.join(dir, 'out'))}).then(() => console.log('staged'), error => console.log(error.code));`;
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, PI_WECHAT_STATE_DIR: stateDir } });
    assert.equal(output.trim(), 'PRIVATE_OUTPUT_FILE');
  }
});
test('staging refuses transcripts in the sessions folder the runner passes, by either path', async t => {
  const dir = temp(t), root = path.join(dir, 'out'), real = path.join(dir, 'real'), link = path.join(dir, 'link');
  const transcript = path.join(real, 'sessions', 'task.jsonl'), report = path.join(real, 'report.txt');
  fs.mkdirSync(path.dirname(transcript), { recursive: true }); fs.writeFileSync(transcript, '{}\n'); fs.writeFileSync(report, 'result'); fs.symlinkSync(real, link);
  for (const sessionDir of [path.join(real, 'sessions'), path.join(link, 'sessions')]) {
    for (const file of [transcript, path.join(link, 'sessions', 'task.jsonl')]) {
      await assert.rejects(stageMedia(file, {}, root, { sessionDir }), error => error.code === 'PRIVATE_OUTPUT_FILE');
    }
    assert.equal((await stageMedia(path.join(link, 'report.txt'), {}, root, { sessionDir })).name, 'report.txt');
  }
});
test('runner captures staged attachment entries but keeps audio/video out of Pi image-only @file parsing', async t => {
  const dir = temp(t), source = path.join(dir, 'source.txt'); fs.writeFileSync(source, 'result');
  const mock = path.join(dir, 'mock.mjs'), stagingModule = new URL('../src/outbound-media.mjs', import.meta.url).href;
  fs.writeFileSync(mock, `#!/usr/bin/env node
import {stageMedia} from ${JSON.stringify(stagingModule)};
let input='';process.stdin.on('data',x=>input+=x);process.stdin.on('end',async()=>{
const args=process.argv.slice(2), root=args[args.indexOf('--wechat-media-dir')+1];
const data=await stageMedia(${JSON.stringify(source)}, {}, root);
console.log(JSON.stringify({type:'entry_appended',entry:{customType:'wechat_media',data}}));
console.log(JSON.stringify({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:JSON.stringify({args,input})}]}}));
console.log(JSON.stringify({type:'agent_settled'}));});`, { mode: 0o700 });
  const runner = new PiRunner({ piExecutable: mock, cwd: dir, taskTimeoutMs: 5000 }, dir);
  const result = await runner.run({ id: 'job', session_id: 'session', text: '处理', attachments: [{ kind: 'video', path: '/private/video.mp4' }, { kind: 'audio', path: '/private/audio.wav' }, { kind: 'image', path: '/private/frame.png' }] });
  assert.equal(result.status, 'done'); assert.equal(result.media.length, 1);
  const parsed = JSON.parse(result.text); assert.ok(parsed.args.includes('@/private/frame.png'));
  assert.ok(!parsed.args.includes('@/private/video.mp4')); assert.ok(!parsed.args.includes('@/private/audio.wav'));
  assert.match(parsed.input, /video\.mp4/);
  assert.equal(JSON.parse(parsed.args[parsed.args.indexOf('--wechat-media-config') + 1]).sessionDir, dir);
});
