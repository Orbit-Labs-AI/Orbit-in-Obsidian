import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { layout, SIDEBAR_SETTLE_MS, SIDEBAR_ROUNDS } from './ui.mjs';

const EXPANSION_MS = SIDEBAR_SETTLE_MS / 2;

function obsidianSplit({ size, collapsed }) {
  const containerEl = { style: { width: collapsed ? '0px' : `${size}px` }, getBoundingClientRect() { return { width: Number.parseFloat(this.style.width) || 0 }; } };
  return {
    size, collapsed, containerEl, sizes: 0,
    expand() { const width = this.size; this.collapsed = false; setTimeout(() => { containerEl.style.width = `${width}px`; }, EXPANSION_MS); },
    collapse() { this.collapsed = true; containerEl.style.width = '0px'; },
    setSize(value) { this.sizes++; this.size = value; containerEl.style.width = `${value}px`; },
  };
}

async function settle(t, running) {
  let finished = false;
  running.then(() => { finished = true; }, () => { finished = true; });
  for (let step = 0; step < 4 * SIDEBAR_ROUNDS && !finished; step++) {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(EXPANSION_MS);
  }
  return running;
}

describe('guide sidebars', () => {
  it('leave an opened sidebar at the width the shot asked for when Obsidian ends its expansion with the width the sidebar had before', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const left = obsidianSplit({ size: 300, collapsed: false }), right = obsidianSplit({ size: 300, collapsed: true });
    globalThis.window = { app: { workspace: { leftSplit: left, rightSplit: right, requestSaveLayout() {} } } };
    t.after(() => { delete globalThis.window; });
    const host = { eval: async (fn, ...args) => fn(...args) };
    await settle(t, layout(host, { left: false, right: true }));
    assert.equal(right.containerEl.getBoundingClientRect().width, 330);
    assert.equal(right.size, 330);
    assert.equal(right.sizes, 2);
    assert.equal(left.collapsed, true);
    assert.equal(left.containerEl.getBoundingClientRect().width, 0);
  });

  it('sets nothing again when the sidebars already have their widths', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const left = obsidianSplit({ size: 300, collapsed: false }), right = obsidianSplit({ size: 330, collapsed: false });
    globalThis.window = { app: { workspace: { leftSplit: left, rightSplit: right, requestSaveLayout() {} } } };
    t.after(() => { delete globalThis.window; });
    const host = { eval: async (fn, ...args) => fn(...args) };
    await settle(t, layout(host, { left: true, right: true }));
    assert.deepEqual([left.sizes, right.sizes], [0, 0]);
    assert.deepEqual([left.containerEl.getBoundingClientRect().width, right.containerEl.getBoundingClientRect().width], [300, 330]);
  });
});
