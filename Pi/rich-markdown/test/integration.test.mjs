import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters as strip } from 'node:util';
import { tui, sdk, sdkFile } from './host.mjs';
import { renderedCells } from './terminal.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const hasImage = lines => lines.some(line => line.includes('\x1b_G'));

// Real SDK + jiti extension loading, isolated configuration, no credentials/model calls.
test('actual Pi extension loading, assistant/user rendering, commands, reload, and JSON isolation', async t => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  assert.equal(manifest.version, '0.0.5');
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
  let repaintCount = 0;
  const host = { invalidate() {}, requestRender() { repaintCount++; } };
  const uiContext = {
    ...session.extensionRunner.getUIContext(),
    notify(message, level) { notifications.push({ message, level }); },
    async confirm(title, message) { confirmations.push({ title, message }); return false; },
    async editor(title, text) { editors.push({ title, text }); return 'discarded edit'; },
    setWidget(_key, factory) { if (typeof factory === 'function') factory(host); },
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
  const command = async args => {
    const runner = session.extensionRunner;
    await runner.getCommand('rich-markdown').handler(args, runner.createCommandContext());
  };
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

  await command('status');
  assert.match(notifications.at(-1).message, /show images: true/);
  await command('setup');
  assert.match(notifications.at(-1).message, /Setup is read-only/);
  assert.match(notifications.at(-1).message, /No other Pi plugins are required/);
  assert.equal(confirmations.length, 0, 'read-only setup must not offer an installation');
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
  for (let attempt = 0; attempt < 100 && !cards.render(80).map(strip).join('\n').includes('Image · thumbnail'); attempt++) await pause(25);
  const cardLines = cards.render(80);
  assert.match(cardLines.map(strip).join('\n'), /Image · thumbnail/);
  assert.match(cardLines.map(strip).join('\n'), /Mermaid · diagram/);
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
  assert.doesNotMatch(cards.render(80).map(strip).join('\n'), /Image · thumbnail/);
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
  await command('on');
  await command('math unicode');
  assert.equal(JSON.parse(await readFile(join(temp, 'rich-markdown.json'), 'utf8')).math, 'unicode');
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
  await command('images on');
  assert.equal(settingsManager.getShowImages(), true);
  assert.equal(reloads, 2);
  await session.reload();
  await assert.rejects(stat(preview), { code: 'ENOENT' });
  await assert.rejects(stat(lastPreview), { code: 'ENOENT' });
  assert.deepEqual(errors, []);
  await command('status');
  assert.ok(notifications.at(-1).message.includes(`Rich Markdown ${manifest.version}: on`));
  assert.equal(notifications.filter(item => item.level === 'warning').length, 2, 'only the explicitly tested busy setup/image warnings');
  await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
  assert.equal(tui.Markdown.prototype.render, oldRender);
  assert.equal(tui.Box.prototype.render, oldBox);
  assert.equal(tui.Text.prototype.render, oldText);
  await session.bindExtensions({ mode: 'json', onError: error => errors.push(error) });
  assert.equal(tui.Markdown.prototype.render, oldRender, 'non-TUI sessions must not install the adapter');
  await command('setup install');
  assert.match(notifications.at(-1).message, /TUI-only/);
  assert.equal(confirmations.length, 1, 'non-TUI setup must not ask to install an application');
  assert.deepEqual(errors, []);
});
