import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recoverCjkLabels } from '../src/inline-labels.ts';

const text = source => ({ type: 'text', raw: source, text: source });

test('CJK label recovery produces temporary strong tokens with exact literal spacing and source ranges', () => {
  for (const source of [
    '**语法说明：**删除线使用', '**已验证：**TypeScript', '**说明： **紧跟正文',
    '**说明： ** 后续文字', '前文 **QA / 检查：**结果与 **完成：**下一项',
    '**注意：**これは例', '**メモ：**これは例', '**주의:**설명',
  ]) {
    const token = Object.freeze(text(source));
    const tokens = recoverCjkLabels(token);
    const bold = tokens.filter(token => token.type === 'strong');
    assert.ok(bold.length, source);
    assert.equal(tokens.map(token => token.raw).join(''), source);
    for (const token of bold) {
      assert.equal(token.raw, '**' + token.text + '**');
      assert.deepEqual(token.tokens, [text(token.text)]);
    }
    assert.deepEqual(token, text(source), 'the native token is never mutated');
    assert.deepEqual(tokens.flatMap(recoverCjkLabels), tokens, 'ordinary recovered output is stable');
  }
});

test('label recovery does not guess at escapes, delimiter runs, other grammar, URLs, or structural tokens', () => {
  const unchanged = [
    ...['Plain text', '**Note:**text', '**说明**正文', '**说明：**', '**说明： **',
      '**说明：', '说明：**正文', '***说明：***正文', '****说明：****正文',
      '~~说明：~~正文', '~~~~说明：~~~~正文', '**说明：**_identifier',
      '**说\n明：**正文', '**说`明`：**正文', '**说<em>明</em>：**正文',
      '**说\\明：**正文', '**说\x1b[0m明：**正文', '**说\u202e明：**正文',
      'https://example.invalid/**说明：**x', 'http://example.invalid?q=**说明：**x',
      'www.example.invalid/**说明：**x', 'file:///tmp/**说明：**x', 'folder/**说明：**x',
      String.raw`\**说明：**正文`, String.raw`\*\*说明：\*\*正文`,
    ].map(text),
    ...['codespan', 'code', 'escape', 'html', 'latex', 'latexBlock', 'link', 'image', 'unknown']
      .map(type => ({ ...text('**说明：**正文'), type })),
    { ...text('**说明：**正文'), escaped: true },
    { ...text('**说明：**正文'), raw: String.raw`\*\*说明：\*\*正文` },
    { ...text('**说明：**正文'), tokens: [text('child')] },
    { type: 'text', raw: '**说明：**正文' },
  ];
  for (const token of unchanged) {
    const result = recoverCjkLabels(Object.freeze(token));
    assert.deepEqual(result, [token], JSON.stringify(token));
    assert.equal(result[0], token);
  }
});

test('label recovery is bounded and retains all source when text or label budgets are reached', () => {
  const source = ('**说明：**正文 ').repeat(100);
  const tokens = recoverCjkLabels(text(source));
  assert.equal(tokens.filter(token => token.type === 'strong').length, 64);
  assert.ok(tokens.length <= 129);
  assert.equal(tokens.map(token => token.raw).join(''), source);
  assert.ok(tokens.at(-1).text.includes('**说明：**正文'));
  for (const source of ['**说明：**正文' + 'a'.repeat(65_536), '**' + '中'.repeat(80) + '：**正文']) {
    const token = Object.freeze(text(source));
    assert.deepEqual(recoverCjkLabels(token), [token]);
  }
});
