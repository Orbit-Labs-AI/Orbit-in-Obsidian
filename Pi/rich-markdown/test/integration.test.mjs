import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters as strip } from 'node:util';
import { tui, sdk, sdkFile, piVersion } from './host.mjs';
import { renderedCells } from './terminal.mjs';
import { discoverBrowser } from '../src/visual-browser.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const hasImage = lines => lines.some(line => line.includes('\x1b_G'));
const { KeybindingsManager } = await import(sdkFile('core/keybindings.js').href);

// Real SDK + jiti extension loading, isolated configuration, no credentials/model calls.
test('actual Pi extension loading, assistant/user rendering, commands, reload, and JSON isolation', async t => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  assert.equal(manifest.version, '0.0.10');
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.packages[''].version, manifest.version);
  const temp = await mkdtemp(join(tmpdir(), 'pi-rich-markdown-test-'));
  const previousDir = process.env.PI_CODING_AGENT_DIR;
  const previousOffline = process.env.PI_OFFLINE;
  const terminalEnvironment = Object.fromEntries(['TMUX', 'TERM', 'TERM_PROGRAM', 'KITTY_WINDOW_ID', 'GHOSTTY_RESOURCES_DIR']
    .map(key => [key, process.env[key]]));
  for (const key of Object.keys(terminalEnvironment)) delete process.env[key];
  process.env.TERM = 'xterm-256color';
  process.env.PI_CODING_AGENT_DIR = temp;
  process.env.PI_OFFLINE = '1';
  let session;
  const oldRender = tui.Markdown.prototype.render;
  const oldBox = tui.Box.prototype.render;
  const oldText = tui.Text.prototype.render;
  const oldInputLayout = sdk.CustomEditor.prototype.layoutText;
  const oldInputVisual = sdk.CustomEditor.prototype.buildVisualLineMap;
  const oldCaps = tui.getCapabilities();
  t.after(async () => {
    if (session) {
      await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
      session.dispose();
    }
    if (previousDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousDir;
    if (previousOffline === undefined) delete process.env.PI_OFFLINE;
    else process.env.PI_OFFLINE = previousOffline;
    tui.setCapabilities(oldCaps);
    for (const [key, value] of Object.entries(terminalEnvironment)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(temp, { recursive: true, force: true });
  });
  await mkdir(join(temp, '.pi'));
  // Untrusted project settings must not override the enabled global image preference.
  await writeFile(join(temp, '.pi/settings.json'), JSON.stringify({ terminal: { showImages: false } }));
  sdk.initTheme('dark', false);
  const settingsManager = sdk.SettingsManager.create(temp, temp, { projectTrusted: false });
  const loader = new sdk.DefaultResourceLoader({
    cwd: temp, agentDir: temp, settingsManager,
    additionalExtensionPaths: [fileURLToPath(new URL('../index.ts', import.meta.url))],
    noSkills: true, noThemes: true, noPromptTemplates: true, noContextFiles: true,
  });
  await loader.reload({ resolveProjectTrust: async () => false });
  assert.deepEqual(loader.getExtensions().errors, []);
  assert.equal(tui.Markdown.prototype.render, oldRender, 'factory must not patch the TUI');
  const runtime = await sdk.ModelRuntime.create({
    authPath: join(temp, 'auth.json'), modelsPath: null, modelsStorePath: join(temp, 'models.json'),
    allowModelNetwork: false, refreshOnCreate: false,
  });
  const manager = sdk.SessionManager.inMemory(temp);
  ({ session } = await sdk.createAgentSession({
    cwd: temp, agentDir: temp, resourceLoader: loader, settingsManager,
    sessionManager: manager, modelRuntime: runtime, model: runtime.getModels()[0], noTools: true,
  }));
  const notifications = [];
  const errors = [];
  const confirmations = [];
  const editors = [];
  const statusScreens = [];
  const widgets = new Map();
  let draftText = '';
  let repaintCount = 0;
  const host = { invalidate() {}, requestRender() { repaintCount++; } };
  const uiContext = {
    ...session.extensionRunner.getUIContext(),
    notify(message, level) { notifications.push({ message, level }); },
    async confirm(title, message) { confirmations.push({ title, message }); return false; },
    async editor(title, text) { editors.push({ title, text }); return 'discarded edit'; },
    async custom(factory, options) {
      assert.equal(options.overlay, true);
      assert.equal(options.overlayOptions.maxHeight, '100%');
      let closed = 0;
      const statusHost = { ...host, mode: 'regular', terminal: { columns: 86, rows: 40 } };
      const screen = await factory(statusHost, this.theme, new KeybindingsManager(), () => { closed++; });
      const summary = screen.render(86).map(strip).join('\n');
      screen.handleInput('d');
      const details = screen.render(86).map(strip).join('\n');
      statusScreens.push({ summary, details });
      screen.handleInput('\x1b');
      assert.equal(closed, 1, 'status resolves through the supplied custom-UI callback');
      screen.dispose();
    },
    getEditorText() { return draftText; },
    setEditorComponent() { assert.fail('The live preview must not replace an existing custom editor'); },
    setEditorText() { assert.fail('The live preview must not rewrite source'); },
    setWidget(key, factory) {
      if (typeof factory === 'function') widgets.set(key, factory(host));
      else widgets.delete(key);
    },
  };
  tui.setCapabilities({ images: 'kitty', trueColor: true, hyperlinks: false });
  tui.setCellDimensions({ widthPx: 8, heightPx: 16 });
  let reloads = 0;
  await session.bindExtensions({ mode: 'tui', uiContext, onError: error => errors.push(error),
    commandContextActions: { waitForIdle: () => session.waitForIdle(),
      reload: async () => { reloads++; await session.reload(); } } });
  assert.deepEqual(errors, []);
  assert.deepEqual(notifications, []);
  assert.notEqual(tui.Markdown.prototype.render, oldRender);
  assert.notEqual(sdk.CustomEditor.prototype.layoutText, oldInputLayout);
  const nativeInput = new sdk.CustomEditor({ terminal: { rows: 40 }, requestRender() {} },
    { borderColor: text => text, selectList: {} }, new KeybindingsManager());
  const imagePath = '/synthetic/long/directory/image.png';
  nativeInput.setText(imagePath);
  assert.match(nativeInput.render(80).map(strip).join('\n'), /\[Image · image.png\]/u);
  assert.equal(nativeInput.getText(), imagePath);
  const command = async args => {
    const runner = session.extensionRunner;
    await runner.getCommand('rich-markdown').handler(args, runner.createCommandContext());
  };
  const liveDraft = widgets.get('fhgs-rich-markdown-renderer');
  assert.ok(liveDraft, 'actual extension registers shared input/dock resources');
  draftText = '**Live draft**';
  assert.deepEqual(liveDraft.render(80), [], 'separate draft is opt-in, including without saved preferences');
  nativeInput.setText(draftText);
  assert.doesNotMatch(nativeInput.render(80).map(strip).join('\n'), /\*\*Live draft\*\*/);
  assert.equal(nativeInput.getText(), draftText);
  assert.equal(session.messages.length, 0);
  assert.ok(session.extensionRunner.getShortcuts({}).has('ctrl+alt+i'));
  assert.ok(session.extensionRunner.getShortcuts({}).has('ctrl+alt+v'));
  await command('draft on');
  assert.match(liveDraft.render(80).map(strip).join('\n'), /Live draft/);
  await command('draft off');
  assert.deepEqual(liveDraft.render(80), []);
  assert.doesNotMatch(nativeInput.render(80).map(strip).join('\n'), /\*\*Live draft\*\*/);
  const savedInput = JSON.parse(await readFile(join(temp, 'rich-markdown.json'), 'utf8'));
  assert.equal(savedInput.draft, false);
  assert.equal(savedInput.input, 'rich');
  assert.equal(savedInput.assist, true);
  await command('input source');
  assert.match(nativeInput.render(80).map(strip).join('\n'), /\*\*Live draft\*\*/);
  await command('input rich');
  assert.doesNotMatch(nativeInput.render(80).map(strip).join('\n'), /\*\*Live draft\*\*/);
  nativeInput.setText('- item'); nativeInput.handleInput('\n');
  assert.equal(nativeInput.getText(), '- item\n- ');
  await command('assist off');
  nativeInput.setText(''); nativeInput.handleInput('('); assert.equal(nativeInput.getText(), '(');
  await command('assist on');
  nativeInput.setText(''); nativeInput.handleInput('('); assert.equal(nativeInput.getText(), '()');
  nativeInput.setText(''); draftText = '';
  assert.deepEqual(liveDraft.render(80), []);
  // Undo the deliberate configuration fixture so the pre-existing read-only
  // status assertions still begin with no persisted Rich Markdown preferences.
  await rm(join(temp, 'rich-markdown.json'));
  const source = '## Heading\n\n### Subheading\n\n- List\n\n```js\nconst n = 2;\n```\n\n$$\\underbrace{x+x}_{2x}$$';
  const message = { role: 'assistant', content: [{ type: 'text', text: source }], stopReason: 'stop' };
  const originalMessage = JSON.stringify(message);
  const assistant = new sdk.AssistantMessageComponent(message, false, sdk.getMarkdownTheme(), 'Thinking', 1,
    session.extensionRunner.getMarkdownTransformers());
  const first = assistant.render(80);
  assert.doesNotMatch(first.map(strip).join('\n'), /### Subheading|```js/);
  for (let attempt = 0; attempt < 100 && !hasImage(assistant.render(80)); attempt++) await pause(25);
  assert.ok(hasImage(assistant.render(80)), 'worker-created PNG must reach the actual assistant component');
  assert.equal(JSON.stringify(message), originalMessage);
  assert.ok(repaintCount > 0);
  const user = new sdk.UserMessageComponent('$$\\frac{1}{2}$$', sdk.getMarkdownTheme(), 1,
    session.extensionRunner.getMarkdownTransformers());
  const userLines = user.render(80).filter(line => line !== '');
  assert.ok(!hasImage(userLines), 'colored cards must not contain unsafe pixel-image reservations');
  assert.deepEqual(userLines.map(line => strip(line).trim()).filter(Boolean), ['1', '───', '2']);
  assert.doesNotMatch(userLines.map(strip).join('\n'), /Equation · text/);
  const userCells = await renderedCells(userLines, 80);
  const userBackground = userCells[0][0].bg;
  assert.ok(userCells.every(row => row.every(cell => !cell.bgDefault && cell.bg === userBackground)),
    'the actual user component must keep its background across every column');

  const branchBeforeStatus = JSON.stringify(manager.getBranch());
  const settingsBeforeStatus = settingsManager.getSettings();
  const noticesBeforeStatus = notifications.length;
  await command('status');
  assert.match(statusScreens.at(-1).summary, /Pi images\s+On · terminal.showImages/);
  assert.match(statusScreens.at(-1).details, /MathJax · local worker/);
  assert.equal(notifications.length, noticesBeforeStatus, 'status uses an overlay, not a transcript notification');
  assert.equal(JSON.stringify(manager.getBranch()), branchBeforeStatus, 'status never appends session/context records');
  assert.deepEqual(settingsManager.getSettings(), settingsBeforeStatus, 'status does not change native settings');
  await assert.rejects(readFile(join(temp, 'rich-markdown.json')), { code: 'ENOENT' });
  await command('');
  assert.equal(statusScreens.length, 2, 'the bare command opens the same status screen');
  await command('setup');
  assert.match(notifications.at(-1).message, /Setup is read-only/);
  assert.match(notifications.at(-1).message, /No other Pi plugins are required/);
  assert.equal(confirmations.length, 0, 'neither status nor read-only setup may offer an installation');
  assert.equal(statusScreens.length, 2, 'setup keeps its notification behavior alongside the status overlay');
  await command('demo');
  const demoEntry = manager.getBranch().find(entry => entry.type === 'custom' && entry.customType === 'fhgs-rich-markdown-demo');
  assert.equal(demoEntry?.data.version, manifest.version);
  assert.equal(session.messages.length, 0, 'display-only demo must not enter model context');
  await command('demo blocks');
  const entry = manager.getBranch().find(entry => entry.type === 'custom' && entry.customType === 'fhgs-rich-markdown-block-demo');
  assert.ok(entry);
  assert.equal(entry.data.version, manifest.version);
  const { CustomEntryComponent } = await import(sdkFile('modes/interactive/components/custom-entry.js').href);
  const cards = new CustomEntryComponent(entry, session.extensionRunner.getEntryRenderer(entry.customType));
  for (let attempt = 0; attempt < 600; attempt++) {
    const text = cards.render(80).map(strip).join('\n');
    if (text.includes('Bundled illustration') && !/Rendering locally|Loading local image/.test(text)) break;
    await pause(25);
  }
  const cardLines = cards.render(80);
  assert.match(cardLines.map(strip).join('\n'), /Bundled illustration/);
  assert.match(cardLines.map(strip).join('\n'), /Mermaid/);
  assert.match(cardLines.map(strip).join('\n'), /ANSI preview|Fit/);
  assert.doesNotMatch(cardLines.map(strip).join('\n'), /Mermaid · source/);
  await t.test('full-engine Mermaid reaches the real extension rendering path',
    { skip: await discoverBrowser().then(() => false, () => 'Installed Chrome/Chromium unavailable') }, () => {
      assert.doesNotMatch(cardLines.map(strip).join('\n'), /Visual unavailable/);
    });
  assert.match(cardLines.map(strip).join('\n'), /After the colored cards/);
  assert.match(cardLines.map(strip).join('\n'), /Formatting: bold, strong, italic, bold italic, and strike\./);
  assert.doesNotMatch(cardLines.map(strip).join('\n'), /renderer failed/);
  assert.equal(session.messages.length, 0);
  await command('demo math');
  const mathEntry = manager.getBranch().find(entry => entry.type === 'custom' && entry.customType === 'fhgs-rich-markdown-math-demo');
  assert.ok(mathEntry);
  assert.equal(mathEntry.data.version, manifest.version);
  tui.setCapabilities({ images: null, trueColor: true, hyperlinks: false });
  const gallery = new CustomEntryComponent(mathEntry, session.extensionRunner.getEntryRenderer(mathEntry.customType));
  const galleryText = gallery.render(80).map(strip).join('\n');
  assert.match(galleryText, /Formula gallery/);
  assert.match(galleryText, /┌────────/);
  assert.match(galleryText, /⎛/);
  assert.doesNotMatch(galleryText, /Equation · (?:text|source|compact)|renderer failed/);
  assert.equal(session.messages.length, 0, 'formula demo is also display-only');
  tui.setCapabilities({ images: 'kitty', trueColor: true, hyperlinks: false });
  settingsManager.setShowImages(false);
  await settingsManager.flush();
  await session.extensionRunner.emit({ type: 'ui_prompt_start' });
  cards.invalidate();
  assert.match(cards.render(80).map(strip).join('\n'), /Images disabled/);
  assert.doesNotMatch(cards.render(80).map(strip).join('\n'), /ANSI preview|Fit ·/);
  settingsManager.setShowImages(true);
  await settingsManager.flush();
  await session.extensionRunner.emit({ type: 'ui_prompt_start' });
  await command('export demo');
  const preview = /Local, private preview: (.+)\n/.exec(notifications.at(-1).message)?.[1];
  assert.ok(preview, notifications.at(-1).message);
  const html = await readFile(preview, 'utf8');
  assert.match(html, /class="katex"/);
  assert.match(html, /data-mermaid/);
  assert.match(html, /<img src="data:image\/png;base64,/);
  assert.equal((await stat(preview)).mode & 0o777, 0o600);
  assert.equal(session.messages.length, 0, 'preview must not enter model context');
  manager.appendMessage({ role: 'user', content: 'SYNTHETIC_USER_TEXT', timestamp: Date.now() });
  const completed = { role: 'assistant', stopReason: 'stop', content: [
    { type: 'thinking', thinking: 'SYNTHETIC_THINKING_TEXT' },
    { type: 'text', text: '# Completed answer\n\n![Remote](https://example.invalid/p.png?token=SYNTHETIC_QUERY)' },
  ] };
  const saved = JSON.stringify(completed);
  manager.appendMessage(completed);
  manager.appendMessage({ role: 'assistant', stopReason: 'toolUse', content: [{ type: 'text', text: 'SYNTHETIC_PARTIAL_TEXT' }] });
  await command('export');
  const lastPreview = /Local, private preview: (.+)\n/.exec(notifications.at(-1).message)?.[1];
  assert.ok(lastPreview);
  const lastHtml = await readFile(lastPreview, 'utf8');
  assert.match(lastHtml, /Completed answer/);
  assert.doesNotMatch(lastHtml, /SYNTHETIC_USER_TEXT|SYNTHETIC_THINKING_TEXT|SYNTHETIC_PARTIAL_TEXT/);
  assert.doesNotMatch(lastHtml, /<img /);
  assert.equal(confirmations.length, 1);
  assert.match(confirmations[0].message, /example.invalid/);
  assert.doesNotMatch(confirmations[0].message, /SYNTHETIC_QUERY/);
  assert.equal(JSON.stringify(completed), saved);
  await command('source');
  assert.equal(editors.at(-1).text, completed.content[1].text);
  assert.match(editors.at(-1).title, /nothing is sent/);
  assert.equal(JSON.stringify(completed), saved);
  const promptOptions = { promptGuidelines: [] };
  await session.extensionRunner.emit({ type: 'before_agent_start', messageType: 'user', prompt: '',
    systemPrompt: '', systemPromptOptions: promptOptions });
  assert.ok(promptOptions.promptGuidelines.some(line => line.includes('$...$') && line.includes('$$...$$')));
  await command('prompt off');
  const disabledPrompt = { promptGuidelines: [] };
  await session.extensionRunner.emit({ type: 'before_agent_start', messageType: 'user', prompt: '',
    systemPrompt: '', systemPromptOptions: disabledPrompt });
  assert.deepEqual(disabledPrompt.promptGuidelines, []);
  await command('prompt on');
  await command('off');
  assert.equal(JSON.parse(await readFile(join(temp, 'rich-markdown.json'), 'utf8')).enabled, false);
  assert.match(assistant.render(80).map(strip).join('\n'), /```js/);
  await command('status');
  assert.match(statusScreens.at(-1).summary, /Renderer\s+Off · native Pi/);
  assert.match(statusScreens.at(-1).summary, /Math now\s+Native Pi/);
  assert.doesNotMatch(statusScreens.at(-1).summary, /Math now\s+Images/);
  await command('on');
  await command('math unicode');
  assert.equal(JSON.parse(await readFile(join(temp, 'rich-markdown.json'), 'utf8')).math, 'unicode');
  const preferencesBeforeStatus = await readFile(join(temp, 'rich-markdown.json'), 'utf8');
  await command('status');
  assert.match(statusScreens.at(-1).summary, /Math now\s+Text only/);
  assert.match(statusScreens.at(-1).summary, /Text math was explicitly selected/);
  assert.equal(await readFile(join(temp, 'rich-markdown.json'), 'utf8'), preferencesBeforeStatus);
  await command('math auto');
  await pause(60);

  const busyContext = session.extensionRunner.createCommandContext();
  busyContext.isIdle = () => false;
  await session.extensionRunner.getCommand('rich-markdown').handler('setup install', busyContext);
  assert.match(notifications.at(-1).message, /Wait until Pi is idle/);
  assert.equal(confirmations.length, 1, 'busy setup must not show a second consent dialog');
  await session.extensionRunner.getCommand('rich-markdown').handler('images off', busyContext);
  assert.match(notifications.at(-1).message, /unchanged/);
  assert.equal(notifications.at(-1).level, 'warning');
  assert.equal(settingsManager.getShowImages(), true);
  assert.equal(reloads, 0);
  await command('images off');
  assert.equal(settingsManager.getShowImages(), false, 'reload updates Pi’s own manager, not just the plugin copy');
  await command('status');
  assert.match(statusScreens.at(-1).summary, /Pi images\s+Off · terminal.showImages/);
  assert.match(statusScreens.at(-1).summary, /Pi images are off/);
  await command('images on');
  assert.equal(settingsManager.getShowImages(), true);
  assert.equal(reloads, 2);
  await session.reload();
  await assert.rejects(stat(preview), { code: 'ENOENT' });
  await assert.rejects(stat(lastPreview), { code: 'ENOENT' });
  assert.deepEqual(errors, []);
  await command('status');
  assert.match(statusScreens.at(-1).summary, /Renderer\s+On · rich Markdown/);
  assert.ok(statusScreens.at(-1).details.includes(`Rich Markdown ${manifest.version} · Pi ${piVersion}`));
  assert.equal(notifications.filter(item => item.level === 'warning').length, 2, 'only the explicitly tested busy setup/image warnings');
  await writeFile(join(temp, 'rich-markdown.json'), '{"enabled":"invalid"}');
  await session.reload();
  await command('status');
  assert.match(statusScreens.at(-1).summary, /Renderer\s+Unavailable/);
  assert.match(statusScreens.at(-1).summary, /Math now\s+Native Pi/);
  assert.match(statusScreens.at(-1).summary, /Invalid rich-markdown.json/);
  assert.match(statusScreens.at(-1).details, /Worker\s+Unavailable/);
  assert.deepEqual(errors, [], 'startup failure still permits the read-only status screen');
  await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
  assert.equal(tui.Markdown.prototype.render, oldRender);
  assert.equal(tui.Box.prototype.render, oldBox);
  assert.equal(tui.Text.prototype.render, oldText);
  assert.equal(sdk.CustomEditor.prototype.layoutText, oldInputLayout);
  assert.equal(sdk.CustomEditor.prototype.buildVisualLineMap, oldInputVisual);
  const screensBeforeNonTui = statusScreens.length;
  for (const mode of ['json', 'rpc', 'print']) {
    await session.bindExtensions({ mode, uiContext, onError: error => errors.push(error) });
    await command('status');
    assert.match(notifications.at(-1).message, /TUI-only renderer/);
    assert.equal(statusScreens.length, screensBeforeNonTui, `${mode} must not open custom terminal UI`);
    assert.equal(tui.Markdown.prototype.render, oldRender, 'non-TUI sessions must not install the adapter');
    assert.equal(sdk.CustomEditor.prototype.layoutText, oldInputLayout);
    await command('setup install');
    assert.match(notifications.at(-1).message, /TUI-only/);
    assert.equal(confirmations.length, 1, `${mode} setup must not ask to install an application`);
  }
  assert.deepEqual(errors, []);
});
