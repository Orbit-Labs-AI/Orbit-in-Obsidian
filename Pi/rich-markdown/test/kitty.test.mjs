import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KittyTransport, placeholderSupport } from '../src/kitty.ts';

const enabled = { enabled: () => true };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('kitty virtual images use the canonical placeholder and diacritic encoding', async () => {
  const writes = [];
  const transport = new KittyTransport({ ...enabled, write: text => writes.push(text) });
  const id = transport.id('formula:x');
  assert.ok(id > 0 && id <= 0xffffffff);
  assert.equal(transport.id('formula:x'), id, 'IDs are deterministic');
  assert.ok(transport.transmit(id, PNG, 3, 2));
  await Promise.resolve();
  const rows = transport.placeholders(id, 3, 2);
  assert.equal(rows.length, 2);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /^\x1b_Ga=T,f=100,q=2,U=1,C=1,i=\d+,c=3,r=2/);
  assert.ok(!writes[0].includes('\n'));
  for (const row of rows) {
    assert.match(row, /^\x1b\[38;2;\d+;\d+;\d+m/);
    assert.doesNotMatch(row, /\x1b\[58;/);
    assert.ok(row.endsWith('\x1b[39m'));
    const cells = [...row.matchAll(/\u{10eeee}([\u0300-\u036f])/gu)];
    assert.equal(cells.length, 3);
  }
  assert.equal([...rows[0].matchAll(/\u{10eeee}/gu)].length, 3);
  assert.equal(transport.status().images, 1);
  transport.dispose();
});

test('large payloads are chunked and repeated transmissions are suppressed', async () => {
  const writes = [];
  const transport = new KittyTransport({ ...enabled, write: text => writes.push(text) });
  const data = Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.alloc(9000)]).toString('base64');
  const id = transport.id('large');
  assert.ok(transport.transmit(id, data, 4, 1));
  assert.ok(transport.transmit(id, data, 4, 1));
  await Promise.resolve();
  assert.equal(writes.length, 1, 'one formula is transmitted once');
  assert.ok(writes[0].includes(',m=1;'));
  assert.ok(writes[0].includes('\x1b_Gm=0'));
  const chunks = [...writes[0].matchAll(/\x1b_G[^;]*;([^\x1b]*)\x1b\\/g)].map(match => match[1]);
  assert.equal(chunks.join(''), data);
  assert.equal(transport.transmit(id, data, 5, 1), false, 'geometry cannot silently change');
  transport.reset();
  assert.ok(writes.at(-1).includes(`a=d,d=I,i=${id}`), 'reset frees terminal-side data');
  assert.ok(transport.transmit(id, data, 4, 1));
  await Promise.resolve();
  assert.equal(writes.filter(text => text.includes('a=T')).length, 2);
  transport.dispose();
});

test('dispose deletes transmitted image data and rejects later work', async () => {
  const writes = [];
  const transport = new KittyTransport({ ...enabled, write: text => writes.push(text) });
  const id = transport.id('cleanup');
  transport.transmit(id, PNG, 1, 1);
  await Promise.resolve();
  transport.dispose();
  assert.ok(writes.at(-1).includes(`a=d,d=I,i=${id}`));
  assert.equal(transport.transmit(id, 'AA==', 1, 1), false);
  assert.equal(transport.placeholders(id, 1, 1), undefined);
  transport.dispose();
});

test('invalid or oversized geometry and payloads never reach the terminal', async () => {
  const writes = [];
  const transport = new KittyTransport({ ...enabled, write: text => writes.push(text) });
  const id = transport.id('invalid');
  for (const [columns, rows] of [[0, 1], [298, 1], [1, 298], [1.5, 1], [NaN, 1]]) {
    assert.equal(transport.transmit(id, 'AA==', columns, rows), false);
    assert.equal(transport.placeholders(id, columns, rows), undefined);
  }
  assert.equal(transport.transmit(id, 'not base64!', 1, 1), false);
  assert.equal(transport.transmit(id, 'A'.repeat(12_000_001), 1, 1), false);
  await Promise.resolve();
  assert.deepEqual(writes, []);
  const disabled = new KittyTransport({ enabled: () => false, write: text => writes.push(text) });
  assert.equal(disabled.transmit(disabled.id('x'), 'AA==', 1, 1), false);
  assert.deepEqual(writes, []);
});

test('placeholder support is limited to direct Kitty, Ghostty and Rex sessions', () => {
  assert.equal(placeholderSupport({ TERM_PROGRAM: 'Ghostty' }, 'kitty'), true);
  assert.equal(placeholderSupport({ TERM_PROGRAM: 'kitty', TERM: 'xterm-kitty' }, 'kitty'), true);
  assert.equal(placeholderSupport({ TERM_PROGRAM: 'rex', TERM: 'xterm-rex' }, 'kitty'), true);
  assert.equal(placeholderSupport({ TERM: 'xterm-rex' }, 'kitty'), true);
  assert.equal(placeholderSupport({ KITTY_WINDOW_ID: '1' }, 'kitty'), true);
  assert.equal(placeholderSupport({ TERM_PROGRAM: 'Ghostty', TMUX: '/tmp/tmux' }, 'kitty'), false);
  assert.equal(placeholderSupport({ TERM_PROGRAM: 'rex', TMUX: '/tmp/tmux' }, 'kitty'), false);
  assert.equal(placeholderSupport({ TERM_PROGRAM: 'Ghostty', TERM: 'tmux-256color' }, 'kitty'), false);
  assert.equal(placeholderSupport({ TERM_PROGRAM: 'Ghostty' }, 'iterm2'), false);
  assert.equal(placeholderSupport({ TERM_PROGRAM: 'rex' }, 'iterm2'), false);
  assert.equal(placeholderSupport({ TERM_PROGRAM: 'Apple_Terminal' }, null), false);
  assert.equal(placeholderSupport({ TERM_PROGRAM: 'WezTerm' }, 'kitty'), false);
});
