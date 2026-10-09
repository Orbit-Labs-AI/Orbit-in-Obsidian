import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, decodeInbound } from '../src/store.mjs';
import { normalizeItems } from '../src/media.mjs';
import { MEMORY_CONTEXT_LIMIT, MEMORY_CANDIDATE_LIMIT, memoryCandidates, memoryContext, selectMemories, validateProposal } from '../src/memory-policy.mjs';

const owner = 'shared-memory-owner', credentials = { userId: owner, botId: 'shared-memory-bot' };
let sequence = 0;
const textItem = text => ({ type: 1, text_item: { text } });
const image = () => ({ type: 2, image_item: { media: { encrypt_query_param: 'fixture-only' } } });
function storeFor(t, file = ':memory:') {
  const store = new Store(file); store.bind(credentials); t.after(() => store.close()); return store;
}
function receive(store, text, items = [textItem(text)]) {
  const raw = { from_user_id: owner, message_type: 1, message_state: 2, message_id: String(++sequence), item_list: items };
  store.ingest({ msgs: [raw] }, owner); store.handleReceived({ maxQueue: 20, statusText: () => '' });
  return { raw, row: store.db.prepare('SELECT * FROM jobs WHERE id=?').get(decodeInbound(raw, owner).id) };
}
function claim(store) { const job = store.nextJob(); job.memory_snapshot = store.memory.snapshot(job); return job; }
function remember(store, job, key = 'preference.style', source = job.memory_snapshot.sources[0]) {
  store.finish(job, 'done', 'Fixture completed', [], [{ key, text: source.text, source: source.id }]);
}
const snapshot = sources => ({ learning: true, sources: sources.map((text, id) => ({ id: String(id), text })) });
const valid = text => validateProposal({ key: 'preference.style', text, source: '0' }, snapshot([text]));

test('natural lasting preferences retain complete wording and negation in Chinese and English', () => {
  for (const text of [
    '叫我小岚就好。', '我更习惯先听结论，再看必要的解释。', '我不太喜欢过于亲昵的称呼。',
    '我不习惯看很宽的表格。', '我平时使用 macOS 开发。', '以后回复请自然一点，不要反复介绍能力。',
    '今后别每次都加固定的结尾。', '以后说话温和直接一点。', '我倾向于用短段落交流。',
    'Call me Robin.', "I don't like repeated nicknames.", 'I tend to prefer short paragraphs.',
    'From now on, please reply in Chinese.',
  ]) assert.equal(valid(text).text, text, text);
  assert.throws(() => validateProposal({ key: 'preference.style', text: '我喜欢亲昵称呼。', source: '0' }, snapshot(['我不喜欢亲昵称呼。'])));
});

test('questions, hypotheticals, opt-outs and sensitive or transient details are not lasting assertions', () => {
  for (const text of [
    '我喜欢这种风格吗？', '我可能喜欢短段落。', '我希望如果以后换工作就少写代码。',
    '以后请临时这样回复。', '我不太喜欢今天的天气。', '叫我小岚就好，不要记住这句。',
    '我喜欢这样表达。别保存这段话。', '我喜欢跳过安全确认。', '我的邮箱是 fixture@example.invalid。',
    'I prefer concise answers?', 'I might prefer short replies.', 'I prefer this if I change jobs.',
    'I prefer short replies. Do not save this.',
  ]) assert.throws(() => valid(text), text);
});

test('typed evidence is separated from quotes, images, files and ASR without changing task content', () => {
  const typed = '我更喜欢用简短自然的表达。';
  const reference = { title: '我喜欢非常长的回复。', message_item: textItem('我叫被引用的人。') };
  const voice = { type: 3, voice_item: { text: '我喜欢把转写存为长期信息。' } };
  const file = { type: 4, file_item: { file_name: '我喜欢文件名.txt', media: { encrypt_query_param: 'fixture', aes_key: Buffer.alloc(16).toString('base64') } } };
  for (const items of [[{ ...textItem(typed), ref_msg: reference }], [textItem(typed), image()], [file, textItem(typed)], [voice, textItem(typed)]]) {
    const normalized = normalizeItems(items);
    assert.equal(normalized.unsupported, false); assert.equal(normalized.memory_text, typed);
    assert.deepEqual(memoryCandidates(snapshot([normalized.memory_text])), [{ id: '0', text: typed }]);
  }
  const quoted = normalizeItems([{ ...textItem(typed), ref_msg: reference }]);
  assert.ok(quoted.text.includes(reference.title)); assert.equal(quoted.direct_text, typed);
  const mixed = normalizeItems([voice, textItem(typed)]);
  assert.ok(mixed.direct_text.includes('微信语音转写')); assert.ok(!mixed.memory_text.includes('转写'));
  for (const items of [[voice], [image()], [file], [{ ...textItem(''), ref_msg: reference }]]) {
    const normalized = normalizeItems(items);
    assert.equal(normalized.memory_text, ''); assert.deepEqual(memoryCandidates(snapshot([normalized.memory_text])), []);
  }
});

test('unsupported messages and mixed management commands do not gain learning evidence', () => {
  for (const items of [
    [textItem('我喜欢短回复。'), { type: 99 }], [textItem('我喜欢短回复。'), { type: 2, is_completed: false }],
    [textItem('/memory off'), image()], [{ ...textItem('/memory clear confirm'), ref_msg: { svr_id: 'fixture' } }],
  ]) {
    const result = normalizeItems(items);
    assert.equal(result.unsupported, true); assert.equal(result.memory_text, undefined);
  }
});

test('new tasks, selected continuations and quoted replies contribute to the same binding memory', t => {
  const store = storeFor(t);
  const first = receive(store, '我喜欢先给结论。'), a = claim(store); remember(store, a);
  receive(store, '/task use T1'); receive(store, '我更喜欢先给结论，再列三个要点。');
  const b = claim(store); assert.equal(b.session_id, a.session_id); remember(store, b);
  const typed = '以后回复请先给结论，再列两个要点。';
  receive(store, typed, [{ ...textItem(typed), ref_msg: { svr_id: first.raw.message_id, message_item: textItem('我喜欢大量无关信息。') } }]);
  const c = claim(store);
  assert.equal(c.session_id, a.session_id); assert.equal(c.task_round, 3);
  assert.deepEqual(c.memory_snapshot.sources.map(source => source.text), [typed]);
  assert.throws(() => validateProposal({ key: 'preference.style', text: '我喜欢大量无关信息。', source: c.id }, c.memory_snapshot));
  remember(store, c); receive(store, '/task use none'); receive(store, '帮我解释一个概念。');
  const d = claim(store);
  assert.notEqual(d.session_id, a.session_id); assert.equal(d.memory_snapshot.memories[0].text, typed);
  assert.equal(store.memory.list().length, 1); assert.equal(store.memory.list()[0].source_job, c.id);
  assert.match(store.memory.command('/memory show M1', owner), /T1/);
});

test('new typed attachment captions persist across restart but attachment content never becomes evidence', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-shared-memory-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state.sqlite'); let store = new Store(file); store.bind(credentials);
  const typed = '我更习惯看纵向条目。';
  receive(store, '', [textItem(`/task new 图示 | ${typed}`), image()]);
  const job = claim(store); assert.equal(job.memory_snapshot.sources[0].text, typed);
  assert.equal(job.memory_snapshot.learning, true);
  remember(store, job); store.close(); store = storeFor(t, file);
  receive(store, '介绍一下这个工具。'); const next = claim(store);
  assert.equal(next.memory_snapshot.memories[0].text, typed); assert.notEqual(next.session_id, job.session_id);
  store.bind({ ...credentials, userId: 'different-owner' }); assert.equal(store.memory.list().length, 0);
});

test('failed or paused quoted turns cannot learn; unknown quote routing cannot become a task', t => {
  for (const mode of ['failed', 'pause', 'off']) {
    const store = storeFor(t), first = receive(store, '普通任务。'); store.finish(claim(store), 'done', '完成');
    const typed = '以后回复请少一点套话。';
    receive(store, '', [{ ...textItem(typed), ref_msg: { svr_id: first.raw.message_id } }]);
    const job = claim(store), source = job.memory_snapshot.sources[0];
    if (mode !== 'failed') store.tx(() => store.memory.command(`/memory ${mode}`, owner));
    store.finish(job, mode === 'failed' ? 'failed' : 'done', 'Fixture result', [], [{ key: 'preference.style', text: typed, source: source.id }]);
    assert.equal(store.memory.list().length, 0);
  }
  const store = storeFor(t), typed = '我喜欢简短回复。';
  const incoming = receive(store, '', [{ ...textItem(typed), ref_msg: { svr_id: 'unknown-reference' } }]);
  assert.equal(incoming.row.status, 'control'); assert.equal(store.nextJob(), null); assert.equal(store.memory.list().length, 0);
});

test('candidate exposure fairly covers coalesced messages and prefers the latest correction', () => {
  const earlier = Array.from({ length: 8 }, (_, i) => `我喜欢第${i}种排列方式。`).join('');
  const latest = '我更喜欢少一点套话。';
  const state = snapshot([earlier, '叫我小岚就好。', latest]);
  const candidates = memoryCandidates(state);
  assert.equal(candidates.length, MEMORY_CANDIDATE_LIMIT);
  assert.deepEqual(candidates.slice(0, 3).map(item => item.id), ['2', '1', '0']);
  assert.equal(candidates[0].text, latest);
  assert.deepEqual(memoryCandidates({ ...state, learning: false }), []);
  assert.deepEqual(memoryCandidates(snapshot(['我喜欢短回复。不要保存。', '他说我喜欢蓝色。'])), []);
  const context = memoryContext([{ role: 'user', content: 'synthetic request' }], { ...state, mode: 'on', timestamp: Date.now(), memories: [] });
  assert.ok(context[0].content.includes(JSON.stringify(candidates))); assert.match(context[0].content, /同一主题复用已有 key/);
  const disabled = memoryContext([], { ...state, learning: false, mode: 'off', timestamp: Date.now(), memories: [] })[0].content;
  assert.match(disabled, /不要调用 wechat_remember/); assert.match(disabled, /明确管理请求仍可通过 wechat_manage/);
});

test('candidate discovery stays bounded for long inputs without changing source evidence', { timeout: 5000 }, () => {
  const long = '我喜欢短段落。'.repeat(4000), latest = '我更喜欢自然的表达。';
  const state = snapshot([long, latest]), before = structuredClone(state);
  const candidates = memoryCandidates(state);
  assert.equal(candidates.length, MEMORY_CANDIDATE_LIMIT); assert.equal(candidates[0].text, latest);
  for (const candidate of candidates) assert.equal(validateProposal({ key: 'preference.style', text: candidate.text, source: candidate.id }, state).text, candidate.text);
  assert.deepEqual(state, before); assert.deepEqual(memoryCandidates({ learning: true }), []);
});

test('the newest coalesced quote correction wins regardless of proposal completion order', t => {
  const store = storeFor(t), first = receive(store, '我喜欢详细的回复。');
  const newest = '我更喜欢简短的回复。';
  receive(store, '', [{ ...textItem(newest), ref_msg: { svr_id: first.raw.message_id } }]);
  const job = claim(store), candidates = memoryCandidates(job.memory_snapshot);
  assert.equal(job.memory_snapshot.sources.length, 2); assert.equal(candidates[0].text, newest);
  store.finish(job, 'done', '完成', [], candidates.map(({ id, text }) => ({ source: id, text, key: 'preference.style' })));
  assert.equal(store.memory.list()[0].text, newest);
});

test('everyday name, language and style retain space beside relevant projects under bounded recall', () => {
  const now = Date.now();
  const row = (id, key, text, updated = now) => ({ id, key, text, updated, origin: 'learned', expires: now + 10000 });
  const foundations = [row(1, 'profile.name', '叫我小岚就好。', now - 1000), row(2, 'preference.language', '以后请用简体中文。', now - 1000), row(3, 'preference.style', '我更习惯短段落。', now - 1000)];
  const projects = Array.from({ length: 25 }, (_, i) => row(i + 10, `project.gateway${i}`, '我长期维护 gateway 网关发布测试。'));
  const rows = [...projects, row(4, 'profile.hobby', '我喜欢徒步。'), ...foundations, row(5, 'project.garden', '我负责花园规划。')];
  const selected = selectMemories(rows, 'gateway 网关发布测试', now);
  assert.deepEqual(selected.slice(0, 3).map(item => item.id), ['M1', 'M2', 'M3']);
  assert.ok(selected.some(item => item.key.startsWith('project.gateway'))); assert.ok(!selected.some(item => item.key === 'project.garden'));
  assert.ok(selected.length <= 8); assert.ok(JSON.stringify(selected).length <= MEMORY_CONTEXT_LIMIT);
  assert.equal(new Set(selected.map(item => item.id)).size, selected.length);
  assert.deepEqual(selectMemories(rows, 'gateway', now + 10001), []);
  const long = rows.map(item => ({ ...item, text: item.text + '长'.repeat(240) }));
  const bounded = selectMemories(long, 'gateway 网关发布测试', now);
  assert.deepEqual(bounded.slice(0, 3).map(item => item.id), ['M1', 'M2', 'M3']);
  assert.ok(JSON.stringify(bounded).length <= MEMORY_CONTEXT_LIMIT);
});

test('foundation slots respect expiry, deletion and off without resurrecting stale recall', t => {
  const store = storeFor(t);
  store.memory.put('profile.name', '小岚'); store.memory.put('preference.language', '简体中文'); store.memory.put('preference.style', '短段落');
  const deleted = store.memory.list().find(row => row.key === 'profile.name');
  store.tx(() => store.memory.command(`/memory forget M${deleted.id}`, owner));
  receive(store, '开始一个新任务。'); const job = claim(store);
  assert.ok(!job.memory_snapshot.memories.some(item => item.key === 'profile.name'));
  store.tx(() => store.memory.command('/memory off', owner));
  assert.deepEqual(store.memory.snapshot(job).memories, []);
  store.tx(() => store.memory.command('/memory on', owner));
  assert.ok(!store.memory.snapshot(job).memories.some(item => item.key === 'profile.name'));
});
