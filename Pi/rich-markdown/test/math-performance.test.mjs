import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { MathCache } from '../src/math-cache.ts';
import { typesetCells, geometryCacheStatus } from '../src/math-worker.mjs';

const request = source => ({ source, foreground: '#dddddd', emPx: 16 });
const cells = (source, extra = {}) => ({
  ...request(source), mode: 'display', cellWidthPx: 9, cellHeightPx: 18, maxColumns: 80, maxRows: 32, ...extra,
});
const sample = { data: 'cG5n', widthPx: 1, heightPx: 1 }; // Accounting-only worker response, not a raster fixture.

async function waitFor(predicate, timeoutMs = 10_000) {
  const deadline = performance.now() + timeoutMs;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error('Math worker did not settle within the test deadline.');
    await pause(5);
  }
}

function cacheFor(t, onChange = () => {}, timeoutMs = 5000) {
  const cache = new MathCache(onChange, timeoutMs);
  t.after(async () => { cache.dispose(); await waitFor(() => !cache.status().retiring); });
  return cache;
}

// Keep the real Worker lifecycle, but control replies for queue/accounting tests.
// TS-private state is inspected only here; no production injection API is needed.
function controlled(t, onChange) {
  const cache = cacheFor(t, onChange);
  cache.prewarm();
  const worker = cache.worker;
  const messages = [];
  t.mock.method(worker, 'postMessage', message => messages.push(message));
  const reply = (result = sample) => {
    const message = messages.shift();
    assert.ok(message, 'there must be exactly one active job to reply to');
    worker.emit('message', { id: message.id, result });
  };
  return { cache, worker, messages, reply };
}

test('construction is lazy, prewarming is explicit/idempotent, and status measures actual jobs', async t => {
  let changes = 0;
  const cache = cacheFor(t, () => changes++);
  assert.equal(cache.status().workerStarts, 0);
  assert.equal(cache.status().lastJobMs, undefined);
  assert.equal(cache.get(request('x'.repeat(8193))), undefined);
  assert.equal(cache.get({ ...request('x'), foreground: 'url(https://example.com)' }), undefined);
  assert.equal(cache.status().workerStarts, 0);
  cache.prewarm();
  cache.prewarm();
  assert.equal(cache.status().workerStarts, 1);
  assert.equal(cache.status().pending, 0);
  const input = request(String.raw`\int_0^1 x^2\,dx`);
  const start = performance.now();
  assert.equal(cache.get(input), undefined, 'the first lookup never synchronously typesets');
  assert.equal(changes, 0);
  await waitFor(() => cache.status().pending === 0);
  const status = cache.status();
  assert.equal(status.completed, 1);
  assert.equal(status.failures, 0);
  assert.ok(Number.isFinite(status.lastJobMs) && status.lastJobMs >= 0);
  assert.ok(status.lastJobMs <= performance.now() - start + 1);
  assert.ok(cache.get(input)?.data);
  assert.equal(cache.status().lastJobMs, status.lastJobMs, 'cache hits do not invent a new job latency');
  assert.equal(cache.status().pendingBytes, 0);
  t.diagnostic(`Prewarmed first-job round trip: ${status.lastJobMs.toFixed(1)} ms (includes any unfinished startup).`);
});

test('closed streaming inline/display formulas asynchronously upgrade without blocking append-only prose', async t => {
  const { tui, piVersion, plainTheme } = await import('./host.mjs');
  const { installAdapter } = await import('../src/adapter.ts');
  const oldCaps = tui.getCapabilities();
  const oldCell = tui.getCellDimensions();
  tui.setCapabilities({ images: 'kitty', trueColor: true, hyperlinks: false });
  tui.setCellDimensions({ widthPx: 9, heightPx: 18 });
  const writes = [];
  let changes = 0;
  const cache = cacheFor(t, () => changes++);
  const adapter = installAdapter(tui, piVersion, {
    enabled: () => true, images: () => true, placeholders: () => true,
    foreground: () => '#dddddd', math: input => cache.get(input), sequence: value => writes.push(value),
    warn: () => assert.fail('Unexpected host incompatibility'),
  });
  t.after(() => { adapter.dispose(); tui.setCapabilities(oldCaps); tui.setCellDimensions(oldCell); });
  const markdown = source => new tui.Markdown(source, 0, 0, plainTheme, undefined, {
    transform: value => adapter.transform(value, { messageType: 'assistant', isStreaming: true, availableWidth: 80 }),
  });
  markdown('Before $x_i').render(80);
  markdown('$$\\frac{1}{2}').render(80);
  assert.equal(cache.status().attempted, 0, 'unclosed formulas must not enter the worker');
  const source = 'Before $x_i$ after.\n\n$$\\frac{1}{2}$$';
  const component = markdown(source);
  assert.ok(component.render(80).every(line => !line.includes('\u{10eeee}')));
  assert.equal(cache.status().pending, 2);
  assert.equal(writes.length, 0);
  assert.equal(changes, 0, 'the render call returns before typesetting');
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  t.after(() => clearInterval(timer));
  await waitFor(() => cache.status().pending === 0);
  assert.ok(ticks > 0, 'the UI event loop remains available while MathJax loads/renders');
  assert.equal(cache.status().completed, 2);
  adapter.invalidate();
  component.invalidate();
  assert.ok(component.render(80).some(line => line.includes('\u{10eeee}')));
  await Promise.resolve();
  assert.equal(writes.length, 2);
  markdown(source + '\n\nMore streamed text.').render(80);
  await Promise.resolve();
  assert.equal(cache.status().attempted, 2);
  assert.equal(writes.length, 2, 'append-only redraws reuse rasters without retransmitting');
});

test('width/theme/cell-size changes reuse one warm geometry; timing is measured, not a flaky speed threshold', t => {
  const source = String.raw`\int_{0}^{17} e^{-x^2}\,dx+\frac{\sqrt{1+x}}{2}`;
  const before = geometryCacheStatus();
  const start = performance.now();
  const first = typesetCells(cells(source));
  const coldMs = performance.now() - start;
  const warmMs = [];
  for (let i = 0; i < 12; i++) {
    const start = performance.now();
    const result = typesetCells(cells(source, {
      maxColumns: 20 + i * 4, foreground: i % 2 ? '#123456' : '#dddddd',
      cellWidthPx: i % 2 ? 10 : 9, cellHeightPx: i % 2 ? 20 : 18,
    }));
    warmMs.push(performance.now() - start);
    assert.ok(result.widthPx * result.heightPx <= 4_000_000);
    if (i % 2) assert.notEqual(result.data, first.data);
  }
  const after = geometryCacheStatus();
  assert.equal(after.typesets - before.typesets, 1);
  assert.equal(after.hits - before.hits, warmMs.length);
  warmMs.sort((a, b) => a - b);
  t.diagnostic(`Geometry miss + raster: ${coldMs.toFixed(2)} ms; 12 warm rerasterizations median: ${warmMs[6].toFixed(2)} ms.`);
});

test('geometry LRU bounds entries, retains recent hits, and tombstones failed/evicted source hashes', async () => {
  const worker = await import('../src/math-worker.mjs?geometry-lru');
  const { limits } = worker.geometryCacheStatus();
  for (let i = 0; i < limits.entries; i++) worker.typesetSvg(request(`x_{${i}}`));
  const typesets = worker.geometryCacheStatus().typesets;
  worker.typesetSvg({ ...request('x_{0}'), foreground: '#222222' });
  worker.typesetSvg(request(`x_{${limits.entries}}`));
  worker.typesetSvg(request('x_{0}'));
  assert.throws(() => worker.typesetSvg(request('x_{1}')), /budget exhausted/u);
  assert.equal(worker.geometryCacheStatus().typesets, typesets + 1);
  assert.equal(worker.geometryCacheStatus().cached, limits.entries);
  assert.ok(worker.geometryCacheStatus().bytes <= limits.bytes);
  const bad = request(String.raw`\notconfiguredcachecommand`);
  assert.throws(() => worker.typesetSvg(bad));
  const failed = worker.geometryCacheStatus().typesets;
  assert.throws(() => worker.typesetSvg({ ...bad, foreground: '#ffffff', emPx: 24 }));
  assert.equal(worker.geometryCacheStatus().typesets, failed);
});

test('SVG bytes/source length and geometry-attempt budgets remain bounded, including failures', async () => {
  const worker = await import('../src/math-worker.mjs?geometry-budgets');
  const { limits } = worker.geometryCacheStatus();
  for (let i = 0; i < 8; i++) worker.typesetCells(cells('x'.repeat(600) + `+${i}`));
  let status = worker.geometryCacheStatus();
  assert.ok(status.cached < 8, 'the byte budget evicts before the entry budget');
  assert.ok(status.bytes <= limits.bytes);
  assert.throws(() => worker.typesetCells(cells('x'.repeat(600) + '+0')), /budget exhausted/u);
  assert.throws(() => worker.typesetCells(cells('x'.repeat(2000))), /SVG limit/u);
  const typesets = worker.geometryCacheStatus().typesets;
  assert.throws(() => worker.typesetCells(cells('x'.repeat(limits.sourceChars + 1))));
  assert.equal(worker.geometryCacheStatus().typesets, typesets, 'oversized sources are rejected before hashing/layout');
  // Short invalid expressions exercise the real expansion/parser failure path
  // without allocating thousands of PNGs or retaining private source strings.
  for (let i = typesets; i < limits.attempts; i++) {
    assert.throws(() => worker.typesetSvg(request(`\\notconfigured%${i}`)));
  }
  status = worker.geometryCacheStatus();
  assert.equal(status.attempted, limits.attempts);
  assert.equal(status.typesets, limits.attempts);
  assert.ok(status.cached <= limits.entries && status.bytes <= limits.bytes);
  assert.throws(() => worker.typesetSvg(request('z')), /budget exhausted/u);
  assert.equal(worker.geometryCacheStatus().typesets, limits.attempts);
});

test('pending-job and request-byte budgets include the active job, and overflow can be retried later', t => {
  const small = controlled(t);
  const { limits } = small.cache.status();
  for (let i = 0; i < limits.pendingJobs + 1; i++) small.cache.get(request(`x+${i}`));
  assert.equal(small.cache.status().pending, limits.pendingJobs);
  assert.equal(small.cache.status().attempted, limits.pendingJobs);
  assert.equal(small.messages.length, 1);
  small.reply();
  small.cache.get(request(`x+${limits.pendingJobs}`));
  assert.equal(small.cache.status().pending, limits.pendingJobs);
  assert.equal(small.cache.status().attempted, limits.pendingJobs + 1);

  const large = controlled(t);
  for (let i = 0; i < limits.pendingJobs; i++) large.cache.get(request('x%' + 'a'.repeat(8000) + i));
  const status = large.cache.status();
  assert.ok(status.pending > 0 && status.pending < limits.pendingJobs);
  assert.ok(status.pendingBytes <= limits.pendingBytes && status.pendingBytes > limits.pendingBytes - 17_000);
  assert.equal(status.attempted, status.pending, 'backpressure does not spend tombstones');
});

test('queued requests are immutable bounded snapshots; irrelevant/circular fields are not hashed or retained', t => {
  const { cache, messages, reply } = controlled(t);
  const input = { ...request('x_i'), cells: { mode: 'inline', cellWidthPx: 9, cellHeightPx: 18, maxColumns: 24, maxRows: 1 } };
  input.unrelated = input;
  cache.get(input);
  input.source = 'mutated';
  input.cells.maxColumns = 1;
  assert.equal(messages[0].request.source, 'x_i');
  assert.equal(messages[0].request.cells.maxColumns, 24);
  assert.equal(messages[0].request.unrelated, undefined);
  reply();
  assert.equal(cache.status().pendingBytes, 0);
});

test('result LRU and lifetime attempts stop repaint/eviction loops with bounded hashed bookkeeping', t => {
  const { cache, reply } = controlled(t);
  const { limits } = cache.status();
  for (let i = 0; i < limits.attempts; i++) {
    cache.get(request(`x+${i}`));
    reply();
  }
  const status = cache.status();
  assert.equal(status.completed, limits.attempts);
  assert.equal(status.cached, limits.cacheEntries);
  assert.equal(status.attempted, limits.attempts);
  assert.equal(cache.get(request('x+0')), undefined, 'eviction is not a retry');
  assert.equal(cache.get(request(`x+${limits.attempts}`)), undefined, 'lifetime budget is final until reload');
  assert.equal(cache.status().pending, 0);
  assert.equal(cache.status().workerStarts, 1);
  const last = request(`x+${limits.attempts - 1}`);
  cache.get(last).widthPx = -1;
  assert.equal(cache.get(last).widthPx, 1, 'returned images cannot corrupt cached geometry');
  assert.ok([...cache.attempted].every(key => /^[a-f\d]{64}$/u.test(key)));
});

test('PNG cache byte budget evicts independently of entry count', t => {
  const { cache, reply } = controlled(t);
  for (let i = 0; i < 20; i++) {
    cache.get(request(`x+${i}`));
    reply({ ...sample, data: 'A'.repeat(1_000_000) });
  }
  assert.equal(cache.status().cached, 16);
  assert.equal(cache.status().cachedBytes, 16_000_000);
  assert.equal(cache.get(request('x+0')), undefined);
  assert.equal(cache.status().pending, 0);
});

for (const disposeDuringRetirement of [false, true]) {
  test(`timeout retirement waits for termination before ${disposeDuringRetirement ? 'disposal (no respawn)' : 'replacement (no overlap)'}`, async t => {
    const cache = new MathCache(() => {}, 10);
    cache.prewarm();
    const worker = cache.worker;
    const terminate = worker.terminate.bind(worker);
    let release;
    const retirement = new Promise(resolve => { release = resolve; });
    const blockedTermination = t.mock.method(worker, 'terminate', () => retirement);
    t.mock.method(worker, 'postMessage', () => {});
    t.after(async () => {
      blockedTermination.mock.restore();
      cache.dispose();
      await terminate();
      release(0);
      await waitFor(() => !cache.status().retiring);
    });
    cache.get(request('x+1'));
    const oldId = cache.active.id;
    cache.get(request('x+2'));
    await waitFor(() => cache.status().timeouts === 1);
    assert.equal(cache.status().retiring, true);
    assert.equal(cache.status().pending, 1);
    for (let i = 0; i < 20; i++) { cache.prewarm(); cache.get(request('x+2')); }
    // Even late success/error/exit notifications cannot finish the next job or
    // clear the retirement barrier while terminate() is still unresolved.
    worker.emit('message', { id: oldId, result: sample });
    worker.emit('error', new Error('Synthetic late worker error'));
    worker.emit('exit', 1);
    await pause(20);
    assert.equal(cache.status().workerStarts, 1);
    assert.equal(cache.status().completed, 0);
    assert.equal(cache.status().failures, 1);
    assert.notEqual(worker.threadId, -1, 'the old thread really is still alive');
    if (disposeDuringRetirement) cache.dispose();
    else cache.timeoutMs = 5000; // Allow the replacement's real MathJax startup.
    await terminate();
    assert.equal(cache.status().workerStarts, 1, 'even exit does not bypass the unresolved termination promise');
    release(0);
    await waitFor(() => !cache.status().retiring && cache.status().pending === 0);
    assert.equal(worker.threadId, -1);
    assert.equal(cache.status().workerStarts, disposeDuringRetirement ? 1 : 2);
    assert.equal(cache.status().completed, disposeDuringRetirement ? 0 : 1);
  });
}

test('repeated real startup timeouts trip a bounded circuit breaker instead of a respawn storm', async t => {
  const cache = cacheFor(t, () => {}, 1);
  for (let i = 0; i < 10; i++) cache.get(request(`x+${i}`));
  await waitFor(() => cache.status().disabled && !cache.status().retiring);
  const status = cache.status();
  assert.equal(status.workerStarts, status.limits.consecutiveTimeouts);
  assert.equal(status.timeouts, status.limits.consecutiveTimeouts);
  assert.equal(status.failures, 10);
  assert.equal(status.pending, 0);
  assert.equal(status.pendingBytes, 0);
  for (let i = 0; i < 50; i++) { cache.prewarm(); cache.get(request(`y+${i}`)); }
  assert.equal(cache.status().workerStarts, status.workerStarts);
});

test('broken workers drain the backlog once and stay disabled despite repaints or throwing callbacks', async t => {
  const { cache, worker } = controlled(t, () => { throw new Error('Synthetic repaint failure'); });
  for (let i = 0; i < 3; i++) cache.get(request(`x+${i}`));
  worker.emit('error', new Error('Synthetic missing installation'));
  await waitFor(() => !cache.status().retiring);
  assert.equal(cache.status().disabled, true);
  assert.equal(cache.status().failures, 3);
  assert.equal(cache.status().pendingBytes, 0);
  for (let i = 0; i < 100; i++) { cache.prewarm(); cache.get(request(`z+${i}`)); }
  assert.equal(cache.status().workerStarts, 1);
  assert.equal(cache.status().pending, 0);
});

test('synchronous postMessage failures are contained and do not strand pending jobs', t => {
  const { cache, worker } = controlled(t);
  t.mock.method(worker, 'postMessage', () => { throw new Error('Synthetic failed send'); });
  assert.doesNotThrow(() => cache.get(request('x')));
  assert.equal(cache.status().disabled, true);
  assert.equal(cache.status().failures, 1);
  assert.equal(cache.status().pending, 0);
  assert.equal(cache.status().pendingBytes, 0);
});

test('failed termination disables replacements when the old worker cannot be confirmed dead', async t => {
  const { cache, worker } = controlled(t);
  const terminate = worker.terminate.bind(worker);
  const failedTermination = t.mock.method(worker, 'terminate', () => Promise.reject(new Error('Synthetic failed termination')));
  t.after(async () => { failedTermination.mock.restore(); await terminate(); });
  cache.timeoutMs = 5;
  cache.get(request('x'));
  cache.get(request('y'));
  await waitFor(() => cache.status().disabled && !cache.status().retiring);
  assert.equal(cache.status().workerStarts, 1);
  assert.equal(cache.status().pending, 0);
  cache.prewarm();
  assert.equal(cache.status().workerStarts, 1);
});

test('disposing active/backlogged work is idempotent, clears budgets, and ignores late events', async t => {
  let changed = 0;
  const { cache, worker, messages } = controlled(t, () => changed++);
  for (let i = 0; i < 4; i++) cache.get(request(`x+${i}`));
  const id = messages[0].id;
  cache.dispose();
  cache.dispose();
  worker.emit('message', { id, result: sample });
  worker.emit('error', new Error('Synthetic stale worker error'));
  cache.prewarm();
  assert.equal(cache.get(request('x+5')), undefined);
  await waitFor(() => !cache.status().retiring);
  assert.equal(changed, 0);
  assert.equal(cache.status().pending, 0);
  assert.equal(cache.status().pendingBytes, 0);
  assert.equal(cache.status().cachedBytes, 0);
  assert.equal(cache.status().attempted, 0);
  assert.equal(cache.status().workerStarts, 1);
  assert.equal(cache.status().disposed, true);
});
