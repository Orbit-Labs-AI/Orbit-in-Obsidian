import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters as strip } from 'node:util';
import { Resvg } from '@resvg/resvg-js';
import { tui, sdk, sdkFile, piVersion } from './host.mjs';
import { collectVisuals, createVisuals, viewerSource } from '../src/visuals.ts';
import { installAdapter } from '../src/adapter.ts';
import { createDraftPreview } from '../src/draft.ts';
import { KittyTransport } from '../src/kitty.ts';
const { createMermaidMarkdownTransformer } = await import(sdkFile('modes/interactive/components/mermaid.js').href);
const { getThemeByName } = await import(sdkFile('modes/interactive/theme/theme.js').href);
const png = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="16"><rect width="64" height="16" fill="red"/></svg>').render().asPng();
const source = '```mermaid\nflowchart LR\nA[Complete first] --> B[Complete last]\n```';
const data = `data:image/png;base64,${png.toString('base64')}`;

sdk.initTheme('dark', false);
test('visual selection preserves exact diagrams, resolves reference images and ignores incomplete/literal fences', () => {
  const text = source + '\n\n![Plot][p]\n\n[p]: ./plot.png\n\n```js\n```mermaid\n```\n\n```mermaid\nflowchart LR\nA-->B';
  const items = collectVisuals(tui, text);
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], { kind: 'mermaid', source: 'flowchart LR\nA[Complete first] --> B[Complete last]', title: 'Mermaid · 1' });
  assert.equal(items[1].source, './plot.png');
  assert.deepEqual(collectVisuals(tui, 'x'.repeat(256001)), []);
});

test('full visual renderer precedes native grok conversion without mutating source or options', () => {
  const seen = [], context = { messageType: 'assistant', isStreaming: false, availableWidth: 60 };
  const adapter = installAdapter(tui, piVersion, { enabled: () => true, images: () => false,
    foreground: () => '#ffffff', math: () => undefined, diagrams: () => true, warn: () => assert.fail('native fallback'),
    visual: (visual, width, scope) => { seen.push({ visual, width, scope }); return ['FULL VISUAL']; } });
  try {
    const native = createMermaidMarkdownTransformer({ getMode: () => 'final' });
    const options = { transform: (text, width) => adapter.transform(native(text, { ...context, availableWidth: width }), context) };
    const markdown = new tui.Markdown(source, 0, 0, sdk.getMarkdownTheme(), undefined, options);
    const installedOptions = markdown.options;
    const result = markdown.render(60).map(strip).join('\n');
    assert.match(result, /FULL VISUAL/);
    assert.doesNotMatch(result, /Complete first|Mermaid · source/);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].visual.source, collectVisuals(tui, source)[0].source);
    assert.equal(markdown.text, source);
    assert.equal(markdown.options, installedOptions);
    assert.equal(markdown.options.transform, options.transform);
    const input = new tui.Markdown(source, 0, 0, sdk.getMarkdownTheme());
    adapter.useInput(input); adapter.beginInput('one'); input.render(60);
    assert.equal(seen.at(-1).scope, 'input');
    const incomplete = new tui.Markdown(source.slice(0, -3), 0, 0, sdk.getMarkdownTheme(), undefined, options);
    assert.match(incomplete.render(60).map(strip).join('\n'), /Complete first/);
    assert.equal(seen.length, 2);
  } finally { adapter.dispose(); }
});

test('input and dock image tokens never bypass the exact-file draft loader', () => {
  const seen = [];
  const adapter = installAdapter(tui, piVersion, { enabled: () => true, images: () => true,
    foreground: () => '#ffffff', math: () => undefined, warn: () => assert.fail('native fallback'),
    visual: (visual, width, scope) => { seen.push({ visual, scope }); return ['UNAUTHORIZED VISUAL']; } });
  let text = '';
  const draft = createDraftPreview(tui, { cwd: tmpdir(),
    ui: { getEditorText: () => text, theme: getThemeByName('dark'), confirm: async () => assert.fail('no consent requested') },
    host: { mode: 'regular', terminal: { rows: 40, write() {} } }, enabled: () => true,
    showImages: () => true, markdownTheme: sdk.getMarkdownTheme,
    useDraft: component => adapter.useDraft(component), useInput: component => adapter.useInput(component),
    clearMath: () => adapter.clearDraft(), requestRender() {} });
  try {
    for (const href of [data, './cost$.png', '../outside$.png', 'https://example.invalid/cost$.png']) {
      text = `![cost$](${href})`;
      assert.doesNotMatch(draft.render(80).map(strip).join('\n'), /UNAUTHORIZED VISUAL/);
      assert.doesNotMatch(draft.renderInput(text, 80).map(strip).join('\n'), /UNAUTHORIZED VISUAL/);
    }
    assert.deepEqual(seen, []);
    new tui.Markdown(`![cost$](${data})`, 0, 0, sdk.getMarkdownTheme()).render(80);
    assert.equal(seen.length, 1, 'transcript embedded images retain their separate policy');
    assert.equal(seen[0].scope, 'transcript');
  } finally { draft.dispose(); adapter.dispose(); }
});

test('formula admissions cannot starve a later complete diagram', () => {
  const caps = tui.getCapabilities();
  tui.setCapabilities({ ...caps, images: 'kitty' });
  let diagrams = 0;
  const adapter = installAdapter(tui, piVersion, { enabled: () => true, images: () => true, placeholders: () => true,
    foreground: () => '#ffffff', math: () => undefined, warn: () => assert.fail('native fallback'),
    visual: () => { diagrams++; return ['FULL VISUAL']; } });
  try {
    const markdown = new tui.Markdown(Array(10).fill('$$x$$').join('\n\n') + '\n\n' + source, 0, 0, sdk.getMarkdownTheme());
    assert.match(markdown.render(60).map(strip).join('\n'), /FULL VISUAL/);
    assert.equal(diagrams, 1);
  } finally { adapter.dispose(); tui.setCapabilities(caps); }
});

test('inline transport reattachment unwinds visual owners before underlying math observers', async () => {
  const service = createVisuals(tui, { cwd: tmpdir(), enabled: () => true, images: () => false,
    fullscreen: () => false, rows: () => 40, theme: () => 'dark', onChange() {} });
  const first = { write() {} }, second = { write() {} }, originalFirst = first.write, originalSecond = second.write;
  const lower = new KittyTransport({ enabled: () => false });
  lower.attach(first); service.attach(first);
  const attached = first.write; service.attach(first); assert.equal(first.write, attached);
  service.detach(); lower.attach(second); service.attach(second);
  assert.equal(first.write, originalFirst);
  await service.dispose(); lower.dispose();
  assert.equal(second.write, originalSecond);
});

test('automatic image visuals fit both axes asynchronously and honor disabled images without launching work', async () => {
  let enabled = false;
  const service = createVisuals(tui, { cwd: tmpdir(), enabled: () => true, images: () => enabled,
    fullscreen: () => false, rows: () => 40, theme: () => 'dark', onChange() {} });
  try {
    assert.match(service.render({ kind: 'image', source: data }, 32, 'transcript', true).join(''), /disabled/);
    assert.equal(service.cache.status().workerStarts, 0);
    enabled = true;
    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('visual deadline')), 10000);
      const unsubscribe = service.subscribe(() => { if (service.cache.status().completed) { clearTimeout(timer); unsubscribe(); resolve(); } });
    });
    assert.match(service.render({ kind: 'image', source: data }, 32, 'transcript', true).join(''), /Rendering/);
    await ready;
    const lines = service.render({ kind: 'image', source: data }, 32, 'transcript', true);
    assert.ok(lines.every(line => tui.visibleWidth(line) <= 32));
    assert.ok(lines.length <= 25);
    assert.match(lines.map(strip).join('\n'), /ANSI preview|Fit/);
    assert.equal(service.cache.status().failures, 0);
    const starts = service.cache.status().workerStarts;
    assert.match(service.render({ kind: 'image', source: 'https://example.invalid/private.png' }, 80, 'transcript').join(''), /not read automatically/);
    assert.equal(service.cache.status().workerStarts, starts);
  } finally { await service.dispose(); }
});

test('draft references cannot use transcript image access even when called directly', async () => {
  const service = createVisuals(tui, { cwd: tmpdir(), enabled: () => true, images: () => true,
    fullscreen: () => false, rows: () => 40, theme: () => 'dark', onChange() {} });
  try {
    for (const scope of ['input', 'draft']) {
      assert.match(service.render({ kind: 'image', source: data }, 80, scope).join(''), /exact-file loader/);
    }
    assert.equal(service.cache.status().workerStarts, 0);
    assert.equal(service.draftCache.status().workerStarts, 0);
  } finally { await service.dispose(); }
});

test('removing an approved draft image revokes queued and cached visuals without clearing the transcript', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rich-visual-revoke-'));
  const cwd = join(root, 'cwd'); await mkdir(cwd);
  const path = join(root, 'outside.png'); await writeFile(path, png);
  const service = createVisuals(tui, { cwd, enabled: () => true, images: () => true,
    fullscreen: () => false, rows: () => 40, theme: () => 'dark', onChange() {} });
  const adapter = installAdapter(tui, piVersion, { enabled: () => true, images: () => true,
    foreground: () => '#ffffff', math: () => undefined, warn: () => assert.fail('native fallback'),
    visual: (visual, width, scope) => service.render(visual, width, scope), clearVisual: scope => service.clearScope(scope) });
  let text = path, approvals = 0, showImages = true;
  const draft = createDraftPreview(tui, { cwd,
    ui: { getEditorText: () => text, theme: getThemeByName('dark'), confirm: async () => { approvals++; return true; } },
    host: { mode: 'regular', terminal: { rows: 40, write() {} } }, enabled: () => true,
    showImages: () => showImages, markdownTheme: sdk.getMarkdownTheme,
    useDraft: component => adapter.useDraft(component), useInput: component => adapter.useInput(component),
    renderImage: (source, width, rows, scope) => service.render({ kind: 'image', source }, width, scope, true, rows),
    clearMath: () => adapter.clearDraft(), clearVisuals: () => service.clearDraftData(), requestRender() {} });
  const until = async predicate => {
    for (let i = 0; i < 500; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
    assert.fail('draft visual deadline');
  };
  const render = () => draft.render(80).map(strip).join('\n');
  try {
    service.render({ kind: 'image', source: data }, 32, 'transcript', true);
    await until(() => service.cache.status().cached === 1);
    for (const completed of [false, true]) {
      text = path;
      await until(() => render().includes('Ctrl+Alt+I'));
      await draft.approveImages();
      await until(() => { render(); return service.draftCache.status().pending > 0; });
      if (completed) await until(() => service.draftCache.status().cached > 0);
      text = ''; render();
      assert.equal(service.draftCache.status().pendingBytes, 0);
      assert.equal(service.draftCache.status().cachedBytes, 0);
      await until(() => !service.draftCache.status().retiring);
      assert.equal(service.draftCache.status().cached, 0, 'late frames cannot repopulate revoked data');
      assert.equal(service.cache.status().cached, 1, 'transcript data has an independent lifetime');
    }
    assert.equal(approvals, 2, 're-adding an outside file needs new exact-file consent');
    text = path;
    await until(() => render().includes('Ctrl+Alt+I'));
    await draft.approveImages();
    await until(() => { render(); return service.draftCache.status().cached > 0; });
    showImages = false; render();
    assert.equal(service.draftCache.status().pendingBytes, 0);
    assert.equal(service.draftCache.status().cachedBytes, 0);
  } finally { draft.dispose(); adapter.dispose(); await service.dispose(); await rm(root, { recursive: true, force: true }); }
});

test('viewer reads only the selected exact outside image after invocation-local consent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rich-visual-selection-'));
  await mkdir(join(root, 'cwd'));
  const path = join(root, 'outside.png'); await writeFile(path, png);
  let accepted = false, calls = 0;
  const ctx = { cwd: join(root, 'cwd'), ui: { async confirm(title, text) { calls++; assert.match(title, /local image/); assert.ok(text.includes(path)); return accepted; } } };
  const item = { kind: 'image', source: path, title: 'Synthetic' };
  try {
    assert.equal(await viewerSource(item, ctx, tui, new AbortController().signal), undefined);
    accepted = true;
    const result = await viewerSource(item, ctx, tui, new AbortController().signal);
    assert.equal(result.kind, 'image'); assert.match(result.source, /^data:image\/png;base64,/);
    assert.equal(calls, 2);
    assert.equal(await viewerSource({ ...item, source: 'https://example.invalid/a.png' }, ctx, tui, new AbortController().signal), undefined);
    assert.equal(calls, 2);
  } finally { await rm(root, { recursive: true, force: true }); }
});
