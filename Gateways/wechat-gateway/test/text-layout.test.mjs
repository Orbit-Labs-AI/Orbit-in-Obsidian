import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wechatText, replyChunks } from '../src/presentation.mjs';
import { chunkText } from '../src/util.mjs';
import { Store } from '../src/store.mjs';
import { Gateway } from '../src/gateway.mjs';
import { ILink } from '../src/ilink.mjs';

const credentials = { userId: 'layout-owner', botId: 'layout-bot', token: 'fixture-token' };
let sequence = 0;
function memory(t, file = ':memory:') { const store = new Store(file); store.bind(credentials); t.after(() => store.close()); return store; }
function receive(store, text, statusText = () => 'online') {
  store.ingest({ msgs: [{ message_id: ++sequence, from_user_id: credentials.userId, message_type: 1, message_state: 2,
    context_token: 'fixture-context', item_list: [{ type: 1, text_item: { text } }] }] }, credentials.userId);
  store.handleReceived({ maxQueue: 20, statusText });
}
const lastReply = store => store.db.prepare('SELECT * FROM outbox ORDER BY seq DESC LIMIT 1').get();
const paragraphs = text => text.split(/\n\n+/);
// A minimal consumer model for the reported failure class, not a WeChat UI test.
const softBreakView = text => paragraphs(text).map(part => part.replace(/\n/g, ' ')).join('\n');
const stripHeading = text => text.replace(/^T\d+(?: · \d+\/\d+)?\n\n/, '');
function codeBodies(text) {
  const result = []; let block = null;
  for (const line of stripHeading(text).split('\n')) {
    if (!block) {
      const match = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line);
      if (match) block = { marker: match[2], lines: [] };
    } else if (new RegExp(`^ {0,3}${block.marker[0]}{${block.marker.length},}[ \\t]*$`).test(line)) {
      result.push(block.lines); block = null;
    } else block.lines.push(line);
  }
  assert.equal(block, null, 'Every individual message must close its code fences');
  return result;
}

test('physical newlines become explicit prose paragraphs; literal escapes, URLs and paths stay intact', () => {
  const input = '第一项\r\n第二项\r第三项\n第四项\u2028第五项\u2029第六项\n\n\n末项';
  assert.equal(wechatText(input), ['第一项', '第二项', '第三项', '第四项', '第五项', '第六项', '末项'].join('\n\n'));
  const literal = String.raw`C:\new\team\notes.txt`;
  const command = String.raw`/cron add * * * * * | print("\n")`;
  const url = 'https://example.test/a_**b**?q=a|b&next=%0A';
  assert.equal(wechatText([literal, command, url].join('\n')), [literal, command, url].join('\n\n'));
  assert.equal(wechatText(wechatText(input)), wechatText(input));
  assert.doesNotMatch(wechatText(input), /<br|\u200b|\u2060|\r/);
});

test('headings, bullets and numbered lists remain separate in plain and simulated soft-break readers', () => {
  const source = '## 状态\n**正常**\n- 第一项\n* 第二项\n1. 第一步\n2) 第二步';
  assert.equal(softBreakView('模型：fixture\n任务：空闲'), '模型：fixture 任务：空闲');
  const output = wechatText(source);
  assert.equal(output, '状态\n\n正常\n\n• 第一项\n\n• 第二项\n\n1）第一步\n\n2）第二步');
  assert.equal(softBreakView(output).split('\n').length, 6);
  assert.equal(output.split('\n').filter(Boolean).length, 6);
});

test('status prioritizes work, separates fields, and exposes connection phase without losing details', t => {
  const store = memory(t);
  const gateway = new Gateway({ cwd: '/fixture/project', taskTimeoutMs: 5400000 }, '/unused', store, credentials, {}, { capacity: 3 });
  gateway.connection = 'connected';
  receive(store, '/status', () => gateway.statusText());
  const output = lastReply(store).text, visible = softBreakView(output);
  assert.ok(output.indexOf('当前任务：空闲') < output.indexOf('模型：'));
  for (const field of ['Pi Gateway 在线', '当前任务：空闲', '并行：0/3 · 排队：0', '待发送回复：', '定时计划：', '长期记忆：', '模型：', '推理：', '任务时限：90 分钟', '工作目录：', '/fixture/project']) {
    assert.ok(visible.split('\n').some(line => line.startsWith(field)), field);
  }
  assert.ok(paragraphs(output).every(part => !part.includes('\n')));
  gateway.connection = 'reconnecting'; assert.match(gateway.statusText(), /^Pi Gateway 重连中/);
  const task = store.tasks.create(credentials.userId, 'fixture');
  gateway.runner.activeJobs = [{ job: { id: 'job', task_id: task.id, task_label: 'T1' }, started: Date.now() - 60000, lastTool: 'bash', runtime: { model: 'fixture/local' } }];
  const active = wechatText(gateway.statusText());
  assert.match(active, /当前任务：1 个\n\nT1 · 已运行 \d+ 秒\n\n进度：执行命令\n\n实际模型：fixture\/local/);
});

test('all control lists and help messages use the same paragraph policy', t => {
  const store = memory(t);
  receive(store, 'fixture task'); store.finish(store.nextJob(), 'done', '第一段\n第二段');
  receive(store, '/cron add 0 9 * * * | fixture reminder');
  receive(store, '/memory set preference.style | fixture preference');
  for (const command of ['/help', '/task help', '/task list', '/task show T1', '/cron help', '/cron list', '/cron show P1', '/memory help', '/memory', '/memory show M1']) {
    const previous = store.db.prepare('SELECT COALESCE(MAX(seq),0) n FROM outbox').get().n;
    receive(store, command);
    const replies = store.db.prepare('SELECT text FROM outbox WHERE seq>? ORDER BY seq').all(previous);
    assert.ok(replies.length, command);
    for (const { text } of replies) {
      assert.ok(Buffer.byteLength(text) <= 2800, command);
      assert.ok(paragraphs(text).every(part => !part.includes('\n')), command);
      assert.ok(softBreakView(text).split('\n').length > 1, command);
      assert.doesNotMatch(text, /────────|<br\s*\/?\s*>|\u200b/);
    }
  }
});

test('tables become narrow vertical records, with escaped and inline-code pipes preserved', () => {
  const output = wechatText('| **名称** | 内容 |\n| :--- | ---: |\n| A | `a|b` |\n| B | 左\\|右 |');
  assert.equal(output, '条目 1\n\n名称：A\n\n内容：`a|b`\n\n条目 2\n\n名称：B\n\n内容：左|右');
  assert.doesNotMatch(output, /\| :---|名称：A；/);
  assert.equal(wechatText('A | B\n--- | ---\nx | y | z'), '条目 1\n\nA：x\n\nB：y\n\n列 3：z');
  assert.equal(wechatText('a|b\nnot a separator'), 'a|b\n\nnot a separator');
  assert.equal(wechatText('| A | B |\n| --- | --- |\n```text\nx|y\n```'), 'A · B\n\n```text\nx|y\n```');
});

test('fenced literals retain indentation, blank lines, Markdown, Unicode separators and matching fence lengths', () => {
  const cases = [
    '```python\n    code = """a\n\n\n\nb"""\n```',
    '~~~text\n\t**literal**\n- not a list\n1. not numbering\n| a | b |\n| --- | --- |\n\n~~~',
    '````md\n```js\nconst x = `a|b`;\n```\n````',
    '```text\n\n\u2028\u2029\n\n```',
  ];
  for (const source of cases) {
    assert.equal(wechatText(source), source);
    assert.equal(wechatText(wechatText(source)), source);
    assert.deepEqual(codeBodies(replyChunks(source, { heading: 'T1' })[0]), codeBodies(source));
  }
  assert.equal(wechatText('```sh\necho ok'), '```sh\necho ok\n```');
  const inline = '说明：`` a`**b**|c ``、`printf("\\n")`，**重点**，https://example.test/**literal**';
  assert.equal(wechatText(inline), inline.replace('**重点**', '重点'));
});

test('long code closes and reopens fences per message and keeps every original line, including blanks', () => {
  const lines = Array.from({ length: 80 }, (_, i) => i % 9 ? `    value_${i} = "中文🙂"` : '');
  const source = '说明\n\n```python\n' + lines.join('\n') + '\n```\n\n结束';
  const pieces = replyChunks(source, { heading: 'T7', maxBytes: 400 });
  assert.ok(pieces.length > 2);
  assert.deepEqual(pieces.flatMap(piece => codeBodies(piece).flatMap(body => body)), lines);
  assert.ok(pieces.every(piece => Buffer.byteLength(piece) <= 400));
  assert.ok(pieces.every(piece => /^T7 · \d+\/\d+\n\n/.test(piece)));
  assert.ok(pieces[0].endsWith('说明')); assert.ok(pieces.at(-1).endsWith('结束'));
});

test('oversized single code lines warn instead of pretending the fragments are copy-safe', () => {
  const pieces = replyChunks('```text\n' + '中文🙂'.repeat(300) + '\n```', { heading: 'T4', maxBytes: 300 });
  assert.match(pieces[0], /超长单行已分段/);
  assert.ok(pieces.every(piece => Buffer.byteLength(piece) <= 300));
  const fragments = pieces.flatMap(piece => codeBodies(piece).flatMap(body => body));
  assert.equal(fragments.join(''), '中文🙂'.repeat(300));
  assert.ok(fragments.every(fragment => !/[\ud800-\udbff]$|^[\udc00-\udfff]/u.test(fragment)));
});

test('paragraphs and short literal URLs stay whole whenever one message can hold them', () => {
  const url = 'https://example.test/' + 'path_'.repeat(16) + '?next=%0A';
  const pieces = replyChunks('甲'.repeat(50) + '\n' + url + '\n下一条', { heading: 'T8', maxBytes: 300 });
  assert.ok(pieces.some(piece => paragraphs(piece).includes(url)));
  assert.ok(pieces.every(piece => Buffer.byteLength(piece) <= 300));
  assert.deepEqual(replyChunks('任务 T8 已开启。', { heading: 'T8' }), ['任务 T8 已开启。']);
  const code = '`printf("a|b\\n")`';
  const inline = replyChunks('甲'.repeat(40) + ' ' + url + ' 然后 ' + code + ' 乙'.repeat(100), { heading: 'T8', maxBytes: 300 });
  assert.ok(inline.some(piece => piece.includes(url))); assert.ok(inline.some(piece => piece.includes(code)));
  assert.ok(inline.every(piece => Buffer.byteLength(piece) <= 300));
});

test('oversized links, paths, commands and inline code carry a copy warning within the wire budget', () => {
  for (const literal of ['https://example.test/' + 'path_'.repeat(200), '`' + 'code_'.repeat(200) + '`', '/fixture/' + 'path/'.repeat(200), '/cron add 0 9 * * * | ' + '文字'.repeat(200)]) {
    const pieces = replyChunks(literal, { heading: 'T8', maxBytes: 300 });
    assert.match(pieces[0], /链接、路径或代码过长/);
    assert.ok(pieces.every(piece => Buffer.byteLength(piece) <= 300));
    assert.equal(pieces.slice(1).map(stripHeading).join(''), literal);
  }
});

test('truncation closes an unfinished fence and puts the omission notice outside the code', () => {
  const pieces = replyChunks('```text\n' + 'line\n'.repeat(12000));
  for (const piece of pieces) codeBodies(piece);
  assert.match(pieces.at(-1), /微信显示已截短/);
  assert.ok(!pieces.flatMap(piece => codeBodies(piece).flat()).some(line => line.includes('微信显示已截短')));
  assert.ok(pieces.every(piece => Buffer.byteLength(piece) <= 2800));
});

test('reply byte budgets reject invalid framing and pathological fences fail visibly without oversized sends', () => {
  for (const options of [{ maxBytes: 0 }, { maxBytes: 255 }, { maxBytes: 300.1 }, { heading: 'x'.repeat(2700) }, { heading: 'bad\nheader' }]) assert.throws(() => replyChunks('text', options));
  const pieces = replyChunks('`'.repeat(200) + '\n' + 'line\n'.repeat(200) + '`'.repeat(200), { maxBytes: 400 });
  assert.match(pieces[0], /围栏或语言标记过长/); assert.ok(pieces.every(piece => Buffer.byteLength(piece) <= 400));
  assert.deepEqual(replyChunks('\n\n'), ['没有可显示的文字。']);
});

test('UTF-8 splitting never invents a paragraph boundary inside a surrogate pair at a tiny budget', () => {
  for (const text of ['🙂🙂🙂', '中文🙂🙂', 'a🙂b🙂']) {
    const pieces = chunkText(text, 4);
    assert.equal(pieces.join(''), text); assert.ok(pieces.every(piece => Buffer.byteLength(piece) <= 4));
    assert.ok(pieces.every(piece => piece.isWellFormed()));
  }
});

test('queue, restart, wire JSON, retry and quoting use the same exact formatted message', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-layout-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state.sqlite'); let store = new Store(file); store.bind(credentials);
  receive(store, 'fixture'); const job = store.nextJob(); store.finish(job, 'done', '## 结果\n- 第一项\n- 第二项\n```sh\nprintf "a\\nb"\n```');
  const reply = lastReply(store); store.close(); store = new Store(file); t.after(() => store.close());
  assert.equal(lastReply(store).text, reply.text);
  let body;
  const api = new ILink(credentials, async (_url, options) => { body = JSON.parse(options.body); return new Response('{"ret":0}'); });
  await api.send(credentials.userId, reply.text, 'fixture-context', reply.id);
  assert.equal(body.msg.item_list[0].text_item.text, reply.text);
  assert.match(reply.text, /结果\n\n• 第一项\n\n• 第二项/);
  store.retry(reply); await api.send(credentials.userId, reply.text, 'fixture-context', reply.id);
  assert.equal(body.msg.client_id, reply.id);
  const quote = { ids: [], text: reply.text, partial: false };
  assert.equal(store.links.resolve([quote], credentials.userId).taskId, job.task_id);
  assert.equal(store.links.resolve([{ ...quote, text: reply.text.replaceAll('\n', '\r\n') }], credentials.userId).taskId, job.task_id);
  receive(store, '/last'); assert.equal(lastReply(store).text, reply.text, 'Resending must not grow blank lines');
});
