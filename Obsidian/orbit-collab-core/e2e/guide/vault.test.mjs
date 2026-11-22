import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { obsidianSettings } from './vault.mjs';

describe('guide vault', () => {
  it('writes app.json, appearance.json and core-plugins.json the way Obsidian saves them, so no first start rewrites a team file', () => {
    for (const theme of ['light', 'dark']) {
      const files = obsidianSettings(theme);
      assert.deepEqual(Object.keys(files).sort(), ['.obsidian/app.json', '.obsidian/appearance.json', '.obsidian/core-plugins.json']);
      for (const [name, text] of Object.entries(files)) assert.equal(text, JSON.stringify(JSON.parse(text), null, 2), `${name} is two-space JSON without a final newline`);
    }
  });

  it('keeps nativeMenus in appearance.json only, where Obsidian 1.15 moves it from app.json', () => {
    const files = obsidianSettings('light');
    assert.equal(Object.hasOwn(JSON.parse(files['.obsidian/app.json']), 'nativeMenus'), false);
    assert.equal(JSON.parse(files['.obsidian/appearance.json']).nativeMenus, false);
    assert.equal(JSON.parse(obsidianSettings('dark')['.obsidian/appearance.json']).theme, 'obsidian');
  });
});
