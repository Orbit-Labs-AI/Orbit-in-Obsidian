import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MarkdownAssist } from '../src/editor-assist.ts';

function apply(source, edit) {
  assert.deepEqual(Object.keys(edit).sort(), ['cursor', 'end', 'insert', 'start']);
  for (const name of ['start', 'end', 'cursor']) assert.ok(Number.isInteger(edit[name]), name);
  assert.ok(edit.start >= 0 && edit.start <= edit.end && edit.end <= source.length);
  const result = source.slice(0, edit.start) + edit.insert + source.slice(edit.end);
  assert.ok(edit.cursor >= 0 && edit.cursor <= result.length);
  assert.ok(result.length <= 16_384);
  assert.ok(result.isWellFormed());
  return result;
}

// This is only a source fixture, not a host editor. Native undo, shortcuts,
// grapheme handling, selection, IME and paste remain integration concerns.
function editor(source = '', cursor = source.length) {
  const assist = new MarkdownAssist();
  return {
    assist, source, cursor,
    key(key) {
      const edit = assist.plan(this.source, this.cursor, key);
      if (edit) {
        this.source = apply(this.source, edit);
        this.cursor = edit.cursor;
      } else if (key === 'newline') {
        this.source = this.source.slice(0, this.cursor) + '\n' + this.source.slice(this.cursor);
        this.cursor++;
      } else if (key === 'backspace' && this.cursor) {
        const length = Array.from(this.source.slice(0, this.cursor)).at(-1).length;
        this.source = this.source.slice(0, this.cursor - length) + this.source.slice(this.cursor);
        this.cursor -= length;
      } else if ([...key].length === 1) {
        this.source = this.source.slice(0, this.cursor) + key + this.source.slice(this.cursor);
        this.cursor += key.length;
      }
      return edit;
    },
    type(text) { for (const key of text) this.key(key); },
  };
}

function expectNewline(source, expected, cursor = source.length, expectedCursor = expected.length) {
  const edit = new MarkdownAssist().plan(source, cursor, 'newline');
  assert.ok(edit, JSON.stringify(source));
  assert.equal(apply(source, edit), expected);
  assert.equal(edit.cursor, expectedCursor);
}

test('continues unordered/ordered lists, exact marker spacing, padding and nested indentation', () => {
  for (const [source, expected] of [
    ['- first', '- first\n- '], ['+ first', '+ first\n+ '], ['* first', '* first\n* '],
    ['8. item', '8. item\n9. '], ['9) item', '9) item\n10) '], ['009. item', '009. item\n010. '],
    ['- parent\n  - child', '- parent\n  - child\n  - '],
    ['    + child', '    + child\n    + '], ['\t2)\tchild', '\t2)\tchild\n\t3)\t'],
    ['3.   item', '3.   item\n4.   '], ['0. first', '0. first\n1. '],
  ]) expectNewline(source, expected);
});

test('task continuation resets checked boxes while preserving container, marker and whitespace', () => {
  for (const [source, expected] of [
    ['- [x] done', '- [x] done\n- [ ] '], ['+ [X] done', '+ [X] done\n+ [ ] '],
    ['* [ ] pending', '* [ ] pending\n* [ ] '], ['9. [x]\tdone', '9. [x]\tdone\n10. [ ]\t'],
    ['  > >   - [x] done', '  > >   - [x] done\n  > >   - [ ] '],
  ]) expectNewline(source, expected);
});

test('continues blockquotes, mixed nesting and a split list without replacing its suffix', () => {
  expectNewline('> text', '> text\n> ');
  expectNewline('>>text', '>>text\n>>');
  expectNewline('  > >  text', '  > >  text\n  > >  ');
  expectNewline('> - outer\n>   2. inner', '> - outer\n>   2. inner\n>   3. ');
  expectNewline('Before\n- abcDEF\nAfter', 'Before\n- abc\n- DEF\nAfter', 12, 15);
  expectNewline('> alphaomega', '> alpha\n> omega', 7, 10);
});

test('empty list/task newline is an explicit marker-removal edit, never native submission', () => {
  for (const [source, expected] of [
    ['- ', ''], ['* \t ', ''], ['9. ', ''], ['- [x] ', ''], ['- [X]', ''], ['- [ ]\t', ''],
    ['  - ', '  '], ['> - [x] ', '> '], ['> >   2) ', '> >   '], ['\t+ ', '\t'],
  ]) expectNewline(source, expected);
  expectNewline('First\n> - \nLast', 'First\n> \nLast', 10, 8);
  expectNewline('-   ', '', 2, 0);
});

test('empty quote newline removes only the innermost quote level', () => {
  expectNewline('> ', '');
  expectNewline('> > ', '> ');
  expectNewline('  > ', '  ');
  expectNewline('>>', '>');
});

test('ordered increments never round or overflow, and non-list prose remains native', () => {
  expectNewline('9007199254740990. safe', '9007199254740990. safe\n9007199254740991. ');
  for (const source of [
    '9007199254740991. full', '9007199254740992. rounded', '9'.repeat(100) + '. huge',
    '00000000000000000. padded', '3.14', '1.no space', '-no space', String.raw`\- escaped`,
    'plain prose', '---', '* * *', '- - -', '___', '-\n',
  ]) assert.equal(new MarkdownAssist().plan(source, source.length, 'newline'), undefined, source);
  assert.equal(new MarkdownAssist().plan('- item', 1, 'newline'), undefined, 'cursor inside prefix');
  assert.equal(new MarkdownAssist().plan('\n- item', 0, 'newline'), undefined, 'UTF-16 offset zero');
});

test('code fences, inline code, indented code and raw code tags exclude all new assistance', () => {
  for (const source of [
    '```js\n- literal', '~~~~\n- literal', '````\n```\n- literal',
    '> ```js\n> - literal', '- ```js\n  - literal', '```math\n- literal',
    '`- literal', '``before `\n- literal', '    literal ', '\tliteral ',
    '<pre>\n- literal', '<code>literal ', '<script>\n- literal',
  ]) {
    for (const key of ['newline', '(', '[', '{', '*', '_', '$', '`', 'tab']) {
      assert.equal(new MarkdownAssist().plan(source, source.length, key), undefined, `${source}: ${key}`);
    }
  }
  expectNewline('```\n- code\n```\n- prose', '```\n- code\n```\n- prose\n- ');
  expectNewline('~~~\n- code\n~~~\n> prose', '~~~\n- code\n~~~\n> prose\n> ');
  expectNewline('- `closed code`', '- `closed code`\n- ');
  expectNewline('<pre>\n- literal\n</pre>\n- prose', '<pre>\n- literal\n</pre>\n- prose\n- ');
});

test('list/quote markers inside open math never continue; completed inline math can continue a list', () => {
  for (const source of ['$$\n- x', '\\[\n> x', '$$\n  1. x', '- $x', '\\(\n- x']) {
    assert.equal(new MarkdownAssist().plan(source, source.length, 'newline'), undefined, source);
  }
  expectNewline('- $x$', '- $x$\n- ');
  expectNewline('- \\(x\\)', '- \\(x\\)\n- ');
  expectNewline('$$\nx\n$$\n- prose', '$$\nx\n$$\n- prose\n- ');
});

for (const [opening, closing] of [['(', ')'], ['[', ']'], ['{', '}'], ['*', '*'], ['_', '_'], ['`', '`'], ['$', '$']]) {
  test(`${opening}${closing}: owned pair, native content, cursor-only type-through and paired Backspace`, () => {
    const f = editor();
    assert.deepEqual(f.key(opening), { start: 0, end: 0, insert: opening + closing, cursor: 1 });
    assert.deepEqual(f.key('backspace'), { start: 0, end: 2, insert: '', cursor: 0 });
    assert.equal(f.source, '');
    f.key(opening);
    assert.equal(f.key('x'), undefined, 'ordinary content stays native');
    assert.deepEqual(f.key(closing), { start: 2, end: 2, insert: '', cursor: 3 });
    assert.equal(f.source, opening + 'x' + closing);
    assert.equal(f.key(closing), undefined, 'a consumed closer is no longer owned');
    assert.equal(f.source, opening + 'x' + closing + closing);
  });
}

test('nested owned pairs shift with native typing and retain outer ownership', () => {
  const f = editor('A ');
  f.type('([{x');
  assert.equal(f.source, 'A ([{x}])');
  assert.equal(f.cursor, 6);
  for (const key of ['}', ']', ')']) assert.equal(f.key(key).insert, '');
  assert.equal(f.source, 'A ([{x}])');
  assert.equal(f.cursor, f.source.length);

  const empty = editor();
  empty.type('([');
  empty.key('backspace');
  assert.equal(empty.source, '()');
  empty.key('backspace');
  assert.equal(empty.source, '');
});

test('ASCII native backspace is predicted without handling nonempty deletion itself', () => {
  const f = editor();
  f.type('(xy');
  assert.equal(f.key('backspace'), undefined);
  assert.equal(f.source, '(x)');
  assert.equal(f.key('backspace'), undefined);
  assert.equal(f.source, '()');
  assert.equal(f.key('backspace').insert, '');
  assert.equal(f.source, '');
});

test('existing, manually entered and pasted closers are never adopted or removed as pairs', () => {
  for (const [source, cursor, key] of [
    ['()', 1, ')'], ['[]', 1, ']'], ['{}', 1, '}'], ['*x*', 2, '*'], ['`x`', 2, '`'],
    ['$x$', 2, '$'], ['()', 1, 'backspace'], ['**', 1, 'backspace'], ['\\(\\)', 2, 'backspace'],
    [')', 0, '('], [']', 0, '['], ['}', 0, '{'],
  ]) assert.equal(new MarkdownAssist().plan(source, cursor, key), undefined, source);
  const f = editor(')', 0);
  f.key('(');
  assert.equal(f.source, '()');
  assert.equal(f.key(')'), undefined);
  assert.equal(f.source, '())', 'the original closer was not consumed');
});

test('empty emphasis upgrades and double delimiters type through one key at a time', () => {
  for (const key of ['*', '_', '$']) {
    const f = editor();
    f.key(key);
    assert.deepEqual(f.key(key), { start: 0, end: 2, insert: key.repeat(4), cursor: 2 });
    f.key('x');
    for (let i = 0; i < 2; i++) assert.equal(f.key(key).insert, '');
    assert.equal(f.source, key.repeat(2) + 'x' + key.repeat(2));
    const empty = editor();
    empty.type(key.repeat(2));
    assert.deepEqual(empty.key('backspace'), { start: 0, end: 4, insert: '', cursor: 0 });
  }
});

test('backticks upgrade to an editable fenced header only on a standalone, shallow-indented line', () => {
  const f = editor('Intro\n  ');
  f.type('```');
  assert.equal(f.source, 'Intro\n  ```\n  ```');
  assert.equal(f.cursor, 11, 'cursor stays after the opening fence for a language name');
  f.type('js');
  assert.equal(f.key('newline'), undefined);
  f.type('const x = 1;');
  assert.equal(f.source, 'Intro\n  ```js\nconst x = 1;\n  ```');
  assert.equal(f.key('('), undefined, 'literal code does not get new pairs');

  const empty = editor(' ');
  empty.type('```');
  assert.equal(empty.key('backspace').start, 1);
  assert.equal(empty.source, ' ');
  const inline = editor('Use ');
  inline.type('``');
  assert.equal(inline.source, 'Use ````');
  inline.key('`');
  assert.equal(inline.source, 'Use ````', 'third inline tick types through instead of creating a block');
  assert.equal(inline.cursor, 7);
});

test('double backtick content stays literal; navigating to a generated fence drops ownership', () => {
  const f = editor();
  f.type('``x()');
  assert.equal(f.source, '``x()``');
  assert.equal(f.key('`').insert, '');
  assert.equal(f.key('`').insert, '');
  const fence = editor();
  fence.type('```');
  fence.key('newline');
  fence.type('literal *');
  assert.equal(fence.source, '```\nliteral *\n```');
  fence.cursor = fence.source.lastIndexOf('```');
  assert.equal(fence.assist.plan(fence.source, fence.cursor, '`'), undefined);
});

test('TeX parenthesis/bracket delimiters pair explicitly and support their two-character closers', () => {
  for (const [opening, closing] of [['(', ')'], ['[', ']']]) {
    const f = editor();
    f.key('\\');
    assert.deepEqual(f.key(opening), { start: 1, end: 1, insert: opening + '\\' + closing, cursor: 2 });
    assert.equal(f.source, '\\' + opening + '\\' + closing);
    assert.deepEqual(f.key('backspace'), { start: 0, end: 4, insert: '', cursor: 0 });
    f.type('\\' + opening + 'x');
    assert.equal(f.key('\\').insert, '');
    assert.equal(f.key(closing).insert, '');
    assert.equal(f.source, '\\' + opening + 'x\\' + closing);
  }
});

test('math permits argument braces after commands, but not Markdown emphasis or code pairing', () => {
  const f = editor('$\\frac');
  assert.equal(f.key('{').insert, '{}');
  f.key('a');
  assert.equal(f.key('}').insert, '');
  assert.equal(f.source, '$\\frac{a}');
  for (const key of ['*', '_', '`', '$']) {
    assert.equal(new MarkdownAssist().plan('$x ', 3, key), undefined, key);
  }
  const tex = editor('\\(x \\)', 4);
  assert.equal(tex.key('{').insert, '{}', 'braces can precede a TeX closing delimiter');
});

test('currency, spaces after emphasis and typed list markers retract only empty owned closers', () => {
  for (const prefix of ['', 'Price: ', 'Pay ']) for (const amount of ['$50.25', '$.50', '$-5', '$+10', '$５０']) {
    const f = editor(prefix);
    f.type(amount);
    assert.equal(f.source, prefix + amount);
  }
  for (const source of ['US', 'USD', '5', 'foo', '中文', 'e\u0301']) {
    assert.equal(new MarkdownAssist().plan(source, source.length, '$'), undefined, source);
  }
  assert.equal(new MarkdownAssist().plan('50', 0, '$'), undefined);
  const list = editor();
  list.type('* ');
  assert.equal(list.source, '* ');
  assert.ok(list.key('newline'));
  assert.equal(list.source, '');
  for (const keys of ['_ ', '** ', '$ ', '*\u00a0', '$\u00a0']) {
    const f = editor(); f.type(keys);
    assert.equal(f.source, keys);
  }
  const math = editor();
  math.type('$x*y');
  assert.equal(math.key('$').insert, '', 'multiplication does not forfeit an unrelated math closer');
});

test('word interiors, prose punctuation, escapes, URL/path tokens and slash/shell drafts stay native', () => {
  for (const source of ['word', '中', 'e\u0301', 'emoji😀', 'https://example.invalid/', 'file/', 'a_b', 'x=', "it's"]) {
    for (const key of ['(', '[', '{', '*', '_', '$', '`']) {
      assert.equal(new MarkdownAssist().plan(source, source.length, key), undefined, `${source}: ${key}`);
    }
  }
  for (const source of ['\\', 'literal \\', 'path\\', 'word\\\\']) {
    for (const key of ['{', '*', '_', '$', '`']) {
      assert.equal(new MarkdownAssist().plan(source, source.length, key), undefined, source);
    }
  }
  for (const source of ['/command ', '/command\n- item', '/tmp/path ', '!echo ', ' !!echo ', '!echo\n- item']) {
    for (const key of ['newline', '(', '[', '{', '*', '$', 'tab']) {
      assert.equal(new MarkdownAssist().plan(source, source.length, key), undefined, source);
    }
  }
  const f = editor();
  f.type('(\\');
  assert.equal(f.key(')'), undefined, 'an escaped owned closer must not be eaten');
  assert.equal(f.source, '(\\))');
});

test('escaped content does not consume or forfeit owned closers; backslashes in code stay literal', () => {
  for (const [opening, closing] of [['(', ')'], ['[', ']'], ['{', '}'], ['*', '*'], ['$', '$']]) {
    const f = editor();
    f.type(opening + 'x\\');
    assert.equal(f.key(closing), undefined, 'the escaped delimiter is inserted normally');
    assert.equal(f.source, opening + 'x\\' + closing + closing);
    assert.equal(f.key(closing).insert, '', 'the following unescaped delimiter still types through');
    assert.equal(f.source, opening + 'x\\' + closing + closing);
  }
  for (const ticks of ['`', '``']) {
    const f = editor();
    f.type(ticks + 'literal\\');
    for (const key of ticks) assert.equal(f.key(key).insert, '');
    assert.equal(f.source, ticks + 'literal\\' + ticks);
  }
});

test('Tab completes only unambiguous local LaTeX prefixes inside recognized math', () => {
  for (const [source, expected, cursor] of [
    ['$\\fra', '$\\frac{}{}', 7], ['$\\sq', '$\\sqrt{}', 7], ['$\\frac', '$\\frac{}{}', 7],
    ['$\\alp', '$\\alpha', 7], ['$\\bet', '$\\beta', 6], ['$\\Gam', '$\\Gamma', 7],
    ['$$\n\\sq', '$$\n\\sqrt{}', 9], ['\\(\\fra', '\\(\\frac{}{}', 8],
    ['\\[\n\\the', '\\[\n\\theta', 9],
  ]) {
    const edit = new MarkdownAssist().plan(source, source.length, 'tab');
    assert.ok(edit, source);
    assert.equal(apply(source, edit), expected);
    assert.equal(edit.cursor, cursor);
  }
  const f = editor();
  f.type('$\\fra');
  assert.equal(f.key('tab').insert, '\\frac{}{}');
  f.key('x');
  assert.equal(f.key('}').insert, '');
  assert.equal(f.source, '$\\frac{x}{}$');
  const empty = editor('$\\sq');
  empty.key('tab');
  assert.ok(empty.key('backspace'), 'the first inserted argument is owned');
  assert.equal(empty.source, '$\\sqrt');
});

test('Tab leaves normal indentation, ambiguous/unknown commands, literals and existing arguments native', () => {
  for (const [source, cursor] of [
    ['', 0], ['plain', 5], ['\\fra', 4], ['$\\p', 3], ['$\\om', 4], ['$\\unknown', 9],
    ['$\\alpha', 7], ['$\\', 2], ['$\\'.concat('a'.repeat(33)), 35],
    ['`$\\fra', 6], ['```math\n\\fra', 12], ['$50 \\fra', 8],
    [String.raw`$x \\fra`, 8], ['$\\fraction', 5], ['$\\frac{}', 6], ['$\\sq[2]', 4],
  ]) assert.equal(new MarkdownAssist().plan(source, cursor, 'tab'), undefined, source);
});

test('stale source/cursor, paste, unapplied plans, reset and native Tab invalidate ownership', () => {
  for (const action of [
    f => { f.source = '(pasted)'; f.cursor = 7; },
    f => { f.source = 'prefix ()'; f.cursor = 8; },
    f => { f.source = '[]'; },
    f => { f.cursor = 0; f.assist.plan(f.source, f.cursor, 'tab'); f.cursor = 1; },
    f => { f.assist.reset(); },
    f => { f.key('tab'); },
    f => { f.assist.plan(f.source, f.cursor, '\x1b[D'); },
  ]) {
    const f = editor(); f.key('('); action(f);
    assert.equal(f.assist.plan(f.source, f.cursor, ')'), undefined);
    assert.equal(f.assist.plan(f.source, f.cursor, 'backspace'), undefined);
  }
  const unapplied = new MarkdownAssist();
  unapplied.plan('', 0, '(');
  assert.equal(unapplied.plan('()', 0, 'backspace'), undefined, 'the expected cursor is required too');
  const paste = editor();
  paste.key('(');
  paste.source = '(😀)'; paste.cursor = 3;
  assert.equal(paste.assist.plan(paste.source, paste.cursor, ')'), undefined);
});

test('unpaired nested openers and mismatched keys cannot consume an outer owned closer', () => {
  const f = editor();
  f.type('(function(');
  assert.equal(f.source, '(function()');
  assert.equal(f.key(')'), undefined);
  assert.equal(f.source, '(function())');
  const bounded = editor();
  for (let i = 0; i < 32; i++) assert.ok(bounded.key('('));
  assert.equal(bounded.key('('), undefined, 'ownership depth is bounded');
  assert.equal(bounded.key(')'), undefined, 'unpaired opener must not eat an outer closer');
});

test('UTF-16 plans preserve emoji, combining marks and CJK source without splitting scalars', () => {
  const f = editor('🦊 中文 ');
  const offset = f.source.length;
  assert.equal(f.key('[').cursor, offset + 1);
  f.type('😀e\u0301中');
  assert.equal(f.key(']').cursor, f.source.length);
  assert.equal(f.source, '🦊 中文 [😀e\u0301中]');
  expectNewline('😀\n- 中文', '😀\n- 中文\n- ');
  for (const key of ['(', 'newline', 'backspace', 'tab']) {
    assert.equal(new MarkdownAssist().plan('😀', 1, key), undefined, 'inside surrogate pair');
  }
  const deletion = editor();
  deletion.type('(😀');
  assert.equal(deletion.key('backspace'), undefined, 'native Unicode deletion is not guessed');
  assert.equal(deletion.key('backspace'), undefined, 'uncertain deletion drops ownership');
});

test('invalid offsets, multi-character keys, control/lone-surrogate sources and oversized drafts fail closed', () => {
  for (const cursor of [-1, 2, 0.5, NaN, Infinity]) {
    assert.equal(new MarkdownAssist().plan('x', cursor, '('), undefined);
  }
  for (const key of ['paste text', 'ab', '', '\n', '\t', '\x7f', '\u200d', '\ud800', 'e\u0301']) {
    assert.equal(new MarkdownAssist().plan('', 0, key), undefined, JSON.stringify(key));
  }
  for (const source of ['\ud800', '\udc00', 'a\x1bb', '- item\r\n', 'x'.repeat(16_385)]) {
    assert.equal(new MarkdownAssist().plan(source, source.length, '('), undefined);
  }
  const exact = 'x'.repeat(16_382) + ' ';
  assert.equal(new MarkdownAssist().plan(exact, exact.length, '('), undefined, 'result bound also enforced');
  const allowed = 'x'.repeat(16_381) + ' ';
  const edit = new MarkdownAssist().plan(allowed, allowed.length, '(');
  assert.equal(apply(allowed, edit).length, 16_384);
  const removable = 'x'.repeat(16_381) + '\n- ';
  assert.equal(apply(removable, new MarkdownAssist().plan(removable, removable.length, 'newline')), removable.slice(0, -2));
  const f = editor(); f.key('(');
  f.assist.plan('x'.repeat(16_385), 16_385, 'x');
  assert.equal(f.assist.plan(f.source, f.cursor, 'backspace'), undefined);
});

test('deterministic mixed-key sequences always produce valid bounded source edits', () => {
  const keys = ['(', ')', '[', ']', '{', '}', '*', '_', '`', '$', 'a', ' ', '\\', '😀', '中', 'newline', 'backspace', 'tab'];
  const first = editor(), second = editor();
  let seed = 1;
  for (let i = 0; i < 2_000; i++) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    const key = keys[seed % keys.length];
    assert.deepEqual(first.key(key), second.key(key));
    assert.equal(first.source, second.source);
    assert.equal(first.cursor, second.cursor);
    if (i % 100 === 0) {
      first.assist.reset(); second.assist.reset();
      first.source = second.source = ''; first.cursor = second.cursor = 0;
    }
  }
});
