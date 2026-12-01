import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import {
  CustomEditor, getAgentDir, getMarkdownTheme, SettingsManager, VERSION,
  type ExtensionAPI, type ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import * as tui from '@earendil-works/pi-tui';
import { installAdapter } from './src/adapter.ts';
import { MathCache } from './src/math-cache.ts';
import { placeholderSupport } from './src/kitty.ts';
import { terminalReport, usableProtocol } from './src/terminal.ts';
import { inspectTerminalSetup } from './src/setup.ts';
import { installationCommand, offerTerminalInstallation } from './src/setup-install.ts';
import { runInstallCommand } from './src/install-process.ts';
import { DEMO, BLOCK_DEMO, MATH_DEMO, INLINE_DEMO } from './src/demo.ts';
import { restoreBackground } from './src/background.ts';
import { ThumbnailCache } from './src/thumbnail-cache.ts';
import type { PreviewStore } from './src/preview.ts';
import { showStatus } from './src/status.ts';
import { createDraftPreview } from './src/draft.ts';
import { installRichInput } from './src/editor.ts';
import { collectVisuals, createVisuals, viewerSource } from './src/visuals.ts';
import { showVisualViewer } from './src/visual-viewer.ts';
import { VisualCache } from './src/visual-cache.ts';

interface Config { enabled: boolean; math: 'auto' | 'unicode'; prompt: boolean; draft: boolean; input: 'rich' | 'source'; assist: boolean }
const defaults: Config = { enabled: true, math: 'auto', prompt: true, draft: false, input: 'rich', assist: true };
const WIDGET = 'fhgs-rich-markdown-renderer';
const DEMO_ENTRY = 'fhgs-rich-markdown-demo';
const BLOCK_DEMO_ENTRY = 'fhgs-rich-markdown-block-demo';
const MATH_DEMO_ENTRY = 'fhgs-rich-markdown-math-demo';
const RELEASE_VERSION = '0.0.13';
const MATH_GUIDELINE =
  'Write mathematics as LaTeX: $...$ for inline math and $$...$$ for display math. Do not replace formulas with Unicode symbols or plain-text notation.';

export default function richMarkdown(pi: ExtensionAPI) {
  let config = { ...defaults };
  let context: ExtensionContext | undefined;
  let adapter: ReturnType<typeof installAdapter> | undefined;
  let math: MathCache | undefined;
  let draftMath: MathCache | undefined;
  let draft: ReturnType<typeof createDraftPreview> | undefined;
  let richInput: ReturnType<typeof installRichInput> | undefined;
  let thumbnails: ThumbnailCache | undefined;
  let visuals: ReturnType<typeof createVisuals> | undefined;
  let viewerController: AbortController | undefined;
  let viewerCache: VisualCache | undefined;
  let viewerTask: Promise<void> | undefined;
  let panelShade: { key: string; prefix: string } | undefined;
  let terminal: tui.TUI | undefined;
  let settings: SettingsManager | undefined;
  let repaint: ReturnType<typeof setTimeout> | undefined;
  let draftRepaint: ReturnType<typeof setTimeout> | undefined;
  let startupError: string | undefined;
  let previews: PreviewStore | undefined;
  let generation = 0;
  let stopped = true;
  let hinted = false;
  let setupController: AbortController | undefined;
  let installProcess: ReturnType<typeof runInstallCommand> | undefined;
  const configPath = join(getAgentDir(), 'rich-markdown.json');

  function refresh() {
    if (stopped || repaint) return;
    repaint = setTimeout(() => {
      repaint = undefined;
      if (stopped) return;
      adapter?.invalidate();
      draft?.invalidate();
      richInput?.invalidate();
      terminal?.invalidate();
      terminal?.requestRender();
    }, 32);
    repaint.unref();
  }

  function refreshDraft() {
    if (stopped || draftRepaint) return;
    draftRepaint = setTimeout(() => {
      draftRepaint = undefined;
      if (stopped) return;
      draft?.invalidate();
      richInput?.invalidate();
      terminal?.requestRender();
    }, 32);
    draftRepaint.unref();
  }

  function loadConfig() {
    try {
      const value = JSON.parse(readFileSync(configPath, 'utf8')) as Partial<Config>;
      if (typeof value.enabled !== 'boolean' || !['auto', 'unicode'].includes(value.math ?? '')) {
        throw new Error('Invalid rich-markdown.json; expected enabled:boolean and math:auto|unicode.');
      }
      config = { enabled: value.enabled, math: value.math as Config['math'],
        prompt: typeof value.prompt === 'boolean' ? value.prompt : true,
        draft: typeof value.draft === 'boolean' ? value.draft : false,
        input: value.input === 'source' ? 'source' : 'rich',
        assist: typeof value.assist === 'boolean' ? value.assist : true };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') config = { ...defaults };
      else throw error;
    }
  }

  function saveConfig(next: Config) {
    const temporary = `${configPath}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(temporary, configPath);
    config = next;
    if (!config.enabled) visuals?.clear();
    refresh();
  }

  async function refreshSettings() {
    if (!settings || !context || stopped) return;
    settings.setProjectTrusted(context.isProjectTrusted());
    await settings.reload();
    if (!settings.getShowImages()) visuals?.clear();
    refresh();
  }

  pi.registerMarkdownTransformer((markdown, renderContext) => adapter?.transform(markdown, renderContext) ?? markdown);
  pi.registerEntryRenderer(DEMO_ENTRY, () => new tui.Markdown(DEMO, 1, 0, getMarkdownTheme()));
  pi.registerEntryRenderer(MATH_DEMO_ENTRY, () => new tui.Markdown(MATH_DEMO, 1, 0, getMarkdownTheme()));

  pi.registerEntryRenderer(BLOCK_DEMO_ENTRY, (_entry, _options, theme) => {
    const cards = new tui.Container();
    for (const [name, color] of [['Pink · custom/translation card', 'customMessageBg'],
      ['Blue · user-style card', 'userMessageBg'], ['Green · display/tool-result card', 'toolSuccessBg']] as const) {
      const box = new tui.Box(1, 1, line => theme.bg(color, line));
      box.addChild(new tui.Text(theme.fg('accent', theme.bold(name)), 0, 0));
      box.addChild(new tui.Spacer(1));
      const content = new tui.Markdown(BLOCK_DEMO, 0, 0, getMarkdownTheme());
      box.addChild(content);
      cards.addChild(box);
      cards.addChild(new tui.Spacer(1));
    }
    const tail = new tui.Markdown('## After the colored cards\n\n' + INLINE_DEMO, 1, 0, getMarkdownTheme());
    cards.addChild(tail);
    return cards;
  });

  pi.on('before_agent_start', event => {
    if (!config.prompt || !config.enabled || !context || !settings) return;
    const guidelines = event.systemPromptOptions.promptGuidelines;
    if (!guidelines.includes(MATH_GUIDELINE)) guidelines.push(MATH_GUIDELINE);
  });

  pi.on('session_start', (_event, ctx) => {
    if (ctx.mode !== 'tui') return;
    context = ctx;
    stopped = false;
    hinted = false;
    try {
      loadConfig();
      settings = SettingsManager.create(ctx.cwd, getAgentDir(), { projectTrusted: ctx.isProjectTrusted() });
      math ??= new MathCache(refresh);
      if (config.enabled && config.math === 'auto' && settings.getShowImages() &&
          usableProtocol(tui.getCapabilities().images, settings.getTuiMode() === 'fullscreen')) math.prewarm();
      thumbnails ??= new ThumbnailCache({ cwd: ctx.cwd, onChange: refresh,
        dimensions: (data, mime) => tui.getImageDimensions(data, mime) ?? undefined });
      visuals ??= createVisuals(tui, { cwd: ctx.cwd, enabled: () => config.enabled && !stopped,
        images: () => settings?.getShowImages() ?? false, fullscreen: () => terminal?.mode === 'fullscreen',
        rows: () => terminal?.terminal?.rows ?? 40, theme: () => ctx.ui.theme.appearance, onChange: refresh });
      adapter ??= installAdapter(tui, VERSION, {
        enabled: () => config.enabled,
        images: () => config.math === 'auto' && (settings?.getShowImages() ?? false) &&
          usableProtocol(tui.getCapabilities().images, terminal?.mode === 'fullscreen'),
        placeholders: () => placeholderSupport(process.env, tui.getCapabilities().images),
        surface: () => {
          if (terminal instanceof tui.TuiAltScreen) return 'fullscreen';
          if (terminal instanceof tui.TuiMainScreen) return 'regular';
          return 'unknown';
        },
        hint: () => {
          if (hinted || process.env.TERM_PROGRAM !== 'Apple_Terminal') return;
          hinted = true;
          queueMicrotask(() => {
            if (!stopped) ctx.ui.notify('This terminal cannot show typeset LaTeX images. Run /rich-markdown setup for the Ghostty/Kitty path; text math remains available meanwhile.', 'info');
          });
        },
        foreground: renderContext => tui.colorToHex(
          ctx.ui.theme.colors[renderContext.messageType === 'user' ? 'userMessageText' : 'text']),
        math: request => math?.get(request),
        draftMath: request => (draftMath ??= new MathCache(refreshDraft)).get(request),
        diagrams: streaming => settings?.getMermaidRenderingMode() !== 'off' && (!streaming || settings?.getMermaidRenderingMode() === 'streaming'),
        visual: (source, width, scope) => visuals?.render(source, width, scope) ?? ['Visual renderer unavailable'],
        clearVisual: scope => visuals?.clearScope(scope),
        thumbnail: (href, columns, aspect) => settings?.getShowImages() ? thumbnails?.get(href, columns, aspect) : undefined,
        resolveLink: href => {
          try { return pathToFileURL(resolve(ctx.cwd, decodeURIComponent(href))).href; } catch { return undefined; }
        },
        background: text => {
          const theme = ctx.ui.theme;
          const mode = tui.getTerminalColorMode();
          const key = `${tui.colorToHex(theme.colors.toolPendingBg)}:${tui.colorToHex(theme.colors.text)}:${theme.appearance}:${mode}`;
          if (panelShade?.key !== key) {
            const color = tui.mixColors(theme.colors.toolPendingBg, theme.colors.text, theme.appearance === 'dark' ? 0.035 : 0.02);
            panelShade = { key, prefix: tui.backgroundAnsi(color, mode) };
          }
          return panelShade.prefix + restoreBackground(text, panelShade.prefix) + '\x1b[49m';
        },
        warn: () => queueMicrotask(() => {
          if (!stopped) ctx.ui.notify('Rich Markdown fell back to native rendering for incompatible content.', 'warning');
        }),
      });
      const nativeEditor = () => ctx.ui.getEditorComponent?.() === undefined;
      richInput ??= installRichInput(CustomEditor, tui, VERSION, {
        enabled: () => config.enabled && config.input === 'rich' && !stopped,
        assist: () => config.assist,
        nativeEditor,
        begin: signature => adapter?.beginInput(signature),
        render: (text, width) => draft?.renderInput(text, width) ?? [],
        clear: () => adapter?.clearInput(),
        invalidate: () => draft?.invalidate(),
      });
      if (!richInput.ready) ctx.ui.notify('Rich input is unavailable because the native editor API is incompatible or already customized. Source editing is retained; draft preview remains opt-in.', 'warning');
      ctx.ui.setWidget(WIDGET, host => {
        const previousTerminal = terminal?.terminal;
        terminal = host;
        if (host.terminal && host.terminal !== previousTerminal) {
          visuals?.detach();
          adapter?.attachTerminal(host.terminal);
          visuals?.attach(host.terminal);
        }
        draft?.dispose();
        draft = createDraftPreview(tui, {
          ui: ctx.ui, host, cwd: ctx.cwd,
          enabled: () => config.enabled && !stopped && (config.draft ||
            config.input === 'rich' && Boolean(richInput?.ready) && nativeEditor()),
          dock: () => config.draft,
          showImages: () => settings?.getShowImages() ?? false,
          markdownTheme: getMarkdownTheme,
          useDraft: component => adapter?.useDraft(component),
          useInput: component => adapter?.useInput(component),
          renderImage: (source, width, rows, scope) => visuals?.render({ kind: 'image', source }, width, scope, true, rows) ?? [],
          clearMath: () => adapter?.clearDraft(),
          clearVisuals: () => visuals?.clearDraftData(),
          requestRender: refreshDraft,
        });
        return draft;
      });
      refresh();
    } catch (error) {
      startupError = error instanceof Error ? error.message : 'Rich Markdown could not start.';
      void visuals?.dispose().catch(() => ctx.ui.notify('Visual renderer cleanup could not be verified.', 'warning'));
      visuals = undefined;
      draft?.dispose();
      draft = undefined;
      richInput?.dispose();
      richInput = undefined;
      adapter?.dispose();
      adapter = undefined;
      math?.dispose();
      math = undefined;
      thumbnails?.dispose();
      thumbnails = undefined;
      terminal = undefined;
      ctx.ui.notify(startupError, 'warning');
    }
  });

  // Refresh the native image preference without polling or touching untrusted project settings.
  pi.on('ui_prompt_start', refreshSettings);
  pi.on('agent_start', refreshSettings);
  pi.on('session_shutdown', async () => {
    stopped = true;
    generation++;
    setupController?.abort();
    setupController = undefined;
    viewerController?.abort();
    viewerController = undefined;
    await viewerTask?.catch(() => undefined);
    viewerTask = undefined;
    const visualCleanup = await Promise.allSettled([viewerCache?.dispose(), visuals?.dispose()]);
    viewerCache = undefined;
    visuals = undefined;
    await installProcess?.catch(() => undefined);
    clearTimeout(repaint);
    repaint = undefined;
    clearTimeout(draftRepaint);
    draftRepaint = undefined;
    draft?.dispose();
    draft = undefined;
    richInput?.dispose();
    richInput = undefined;
    await draftMath?.dispose();
    draftMath = undefined;
    adapter?.dispose();
    adapter = undefined;
    await math?.dispose();
    math = undefined;
    thumbnails?.dispose();
    thumbnails = undefined;
    panelShade = undefined;
    terminal = undefined;
    context = undefined;
    settings = undefined;
    const oldPreviews = previews;
    previews = undefined;
    await oldPreviews?.dispose();
    if (visualCleanup.some(result => result.status === 'rejected')) throw new Error('Visual browser cleanup could not be verified.');
  });

  pi.registerShortcut('ctrl+alt+i', {
    description: 'Approve exact local files for the current Rich Markdown draft preview',
    handler: async ctx => { if (ctx.mode === 'tui') await draft?.approveImages(); },
  });

  function lastAnswer(ctx: ExtensionContext): string {
    for (const entry of ctx.sessionManager.getBranch().toReversed()) {
      if (entry.type !== 'message' || entry.message.role !== 'assistant' || !['stop', 'length'].includes(entry.message.stopReason)) continue;
      const text = entry.message.content.filter(part => part.type === 'text').map(part => part.text).join('\n\n');
      if (text) return text;
    }
    return '';
  }

  async function view(source: string, ctx: ExtensionContext) {
    if (ctx.mode !== 'tui' || stopped || viewerController) return;
    if (!config.enabled || !settings?.getShowImages()) {
      ctx.ui.notify('Enable Rich Markdown and Pi images before opening the visual viewer.', 'info'); return;
    }
    if (Buffer.byteLength(source, 'utf8') > 256_000) {
      ctx.ui.notify('Visual selection is limited to 256 KB of Markdown. Source is unchanged.', 'info'); return;
    }
    const items = collectVisuals(tui, source);
    if (!items.length) { ctx.ui.notify('No complete Mermaid diagram or image found. Try /rich-markdown view demo, or Ctrl+Alt+V for the current draft.', 'info'); return; }
    const controller = new AbortController();
    viewerController = controller;
    let cache: VisualCache | undefined;
    try {
      let item = items[0];
      if (items.length > 1) {
        const labels = items.map((entry, index) => `${index + 1}. ${tui.stripTerminalSequences(entry.title).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').slice(0, 100)}`);
        const selected = await ctx.ui.select(items.length === 64 ? 'Open diagram or image (first 64)' : 'Open diagram or image', labels, { signal: controller.signal });
        if (!selected || controller.signal.aborted) return;
        item = items[labels.indexOf(selected)];
        if (!item) return;
      }
      const visual = await viewerSource(item, ctx, tui, controller.signal);
      if (stopped || controller.signal.aborted) return;
      if (!visual) { ctx.ui.notify('Image unavailable or permission declined. Remote images require the separate browser-preview confirmation.', 'info'); return; }
      const listeners = new Set<() => void>();
      const localCache = new VisualCache({ onChange: () => { for (const listener of listeners) listener(); } });
      cache = localCache;
      viewerCache = localCache;
      const task = showVisualViewer(tui, ctx.ui, { source: visual, title: item.title, signal: controller.signal,
        request: request => localCache.getLatest(request),
        images: () => !controller.signal.aborted && (settings?.getShowImages() ?? false),
        enabled: () => !stopped && config.enabled,
        subscribe: callback => { listeners.add(callback); return () => { listeners.delete(callback); }; } });
      viewerTask = task;
      try { await task; } finally { if (viewerTask === task) viewerTask = undefined; }
    } catch {
      if (!stopped && !controller.signal.aborted) ctx.ui.notify('The visual viewer could not open. Source and editor state are unchanged.', 'warning');
    } finally {
      await cache?.dispose();
      if (viewerCache === cache) viewerCache = undefined;
      if (viewerController === controller) viewerController = undefined;
    }
  }

  pi.registerShortcut('ctrl+alt+v', {
    description: 'Zoom diagrams and images from the current draft without submitting it',
    handler: async ctx => { if (ctx.mode === 'tui') await view(ctx.ui.getEditorText(), ctx); },
  });

  pi.registerCommand('rich-markdown', {
    description: 'Rich rendering: status, setup [install], demo [math|blocks], view [demo], source, preview/export, on/off, input rich|source, assist on/off, draft on/off, math auto|text, images on/off, prompt on/off',
    handler: async (args, ctx) => {
      const command = args.trim() || 'status';
      if (ctx.mode !== 'tui') {
        ctx.ui.notify('Rich Markdown is a TUI-only renderer; RPC/JSON/print output is unchanged.', 'info');
        return;
      }
      if (command === 'view' || command === 'view demo') {
        await view(command === 'view demo' ? DEMO : lastAnswer(ctx), ctx);
        return;
      }
      if (command === 'setup install') {
        if (setupController || !ctx.isIdle()) {
          ctx.ui.notify('Wait until Pi is idle and any previous setup has finished, then retry.', 'warning');
          return;
        }
        const owner = generation;
        const controller = new AbortController();
        setupController = controller;
        try {
          const result = await offerTerminalInstallation({
            signal: controller.signal,
            confirm: async recipe => {
              const approved = await ctx.ui.confirm('Install optional Ghostty with Homebrew?',
                `${installationCommand(recipe)}\n\nThis downloads an external application and may install Homebrew dependencies. It does not install Homebrew, other Pi plugins, or change terminal/Pi settings. The current terminal will not gain graphics support. Decline to keep text math and browser preview.`);
              return approved && !stopped && generation === owner && ctx.isIdle();
            },
            progress: () => ctx.ui.notify('Installing Ghostty (up to 15 minutes). Reload/exit cancels the process; Homebrew may leave partial changes. Package-manager output is not added to this conversation.', 'info'),
            run: async (command, args, options) => {
              const job = runInstallCommand(command, args, options);
              installProcess = job;
              try { return await job; } finally { if (installProcess === job) installProcess = undefined; }
            },
          });
          if (!stopped && generation === owner) ctx.ui.notify(
            [result.message, ...result.report.guidance].join('\n'), result.status === 'failed' ? 'warning' : 'info');
        } catch {
          if (!stopped && generation === owner) ctx.ui.notify('Terminal setup could not complete. No automatic retry is made.', 'warning');
        } finally {
          if (setupController === controller) setupController = undefined;
        }
        return;
      }
      if (command === 'status') {
        await showStatus(tui, ctx.ui, host => {
          const protocol = tui.getCapabilities().images;
          return {
            version: RELEASE_VERSION, piVersion: VERSION, enabled: config.enabled,
            adapterReady: Boolean(adapter) && !stopped, mathPreference: config.math,
            showImages: settings?.getShowImages(), prompt: config.prompt, draft: config.draft, mode: host.mode,
            input: config.input, assist: config.assist, inputReady: Boolean(richInput?.ready) &&
              ctx.ui.getEditorComponent?.() === undefined,
            terminal: terminalReport({ protocol, placeholders: Boolean(protocol === 'kitty' &&
              placeholderSupport(process.env, protocol)), cell: tui.getCellDimensions(),
              showImages: true, fullscreen: host.mode === 'fullscreen' }),
            math: math?.status(), thumbnails: thumbnails?.status(), images: adapter?.mathStatus(), startupError,
          };
        });
        return;
      }
      if (command === 'setup') {
        const protocol = tui.getCapabilities().images;
        let mode: string | undefined;
        if (terminal instanceof tui.TuiMainScreen) mode = 'regular';
        else if (terminal instanceof tui.TuiAltScreen) mode = 'fullscreen';
        else mode = settings?.getTuiMode();
        const cells = tui.getCellDimensions();
        const report = terminalReport({ protocol, placeholders: Boolean(protocol === 'kitty' &&
          placeholderSupport(process.env, protocol)), cell: cells, showImages: config.math === 'auto' && (settings?.getShowImages() ?? false),
          fullscreen: mode === 'fullscreen' });
        const owner = generation;
        const dependencies = await inspectTerminalSetup();
        if (stopped || owner !== generation) return;
        ctx.ui.notify([
          `Rich Markdown ${RELEASE_VERSION} · ${report.program}`,
          `Pi image protocol: ${protocol ?? 'none'}; Unicode placeholders: ${report.placeholders ? 'yes' : 'no'}.`,
          `Math path: ${report.path}.`,
          report.reason,
          ...report.setup.map((line, index) => `${index + 1}. ${line}`),
          `Installed compatible terminals: ${dependencies.terminals.map(item => item.name).join(', ') || 'none found in checked locations'}.`,
          dependencies.reason,
          ...dependencies.guidance,
          ...(dependencies.install ? ['Run /rich-markdown setup install to review and optionally install Ghostty.'] : []),
          'Mermaid 12.2.0 uses an installed local Chrome/Chromium in a private, network-blocked headless profile. No browser is downloaded.',
          'Set RICH_MARKDOWN_BROWSER to an absolute browser executable path if automatic discovery fails. Try /rich-markdown view demo.',
          'Viewer: +/- zoom, arrows pan, f fit, 1 original size; fullscreen supports buttons, Ctrl+wheel and drag, not native pinch.',
          'No other Pi plugins are required. Renderer libraries are package dependencies, not competing math extensions.',
          'Setup is read-only. Only setup install can offer an installation, after confirmation.',
        ].join('\n'), 'info');
        return;
      }
      if (command === 'clear-images') {
        adapter?.clearImages();
        visuals?.clear();
        refresh();
        ctx.ui.notify('Owned images and visual caches cleared; current content will render again.', 'info');
      } else if (command === 'images on' || command === 'images off') {
        if (!settings || !ctx.isIdle()) {
          ctx.ui.notify('Image preference unchanged. Wait until Pi is idle (including compaction), then retry.', 'warning');
          return;
        }
        settings.setShowImages(command === 'images on');
        await settings.flush();
        // A new run can start during the settings flush. Pi's interactive
        // reload handler refuses busy sessions, so wait before invoking it.
        await ctx.waitForIdle();
        ctx.ui.notify(`Saved Pi inline images ${command === 'images on' ? 'enabled' : 'disabled'}. Reloading so native images and Rich Markdown use the same setting.`, 'info');
        await ctx.reload();
        return; // The extension runtime above no longer owns a live context.
      }
      if (command === 'source' || /^(preview|export)(?: demo)?$/.test(command)) {
        const owner = generation;
        let source = command.endsWith(' demo') ? DEMO : '';
        if (!source) {
          for (const entry of ctx.sessionManager.getBranch().toReversed()) {
            if (entry.type !== 'message' || entry.message.role !== 'assistant' ||
                !['stop', 'length'].includes(entry.message.stopReason)) continue;
            source = entry.message.content.filter(part => part.type === 'text').map(part => part.text).join('\n\n');
            if (source) break;
          }
        }
        if (!source) { ctx.ui.notify('No completed assistant answer found. Try /rich-markdown preview demo.', 'info'); return; }
        try {
          if (Buffer.byteLength(source, 'utf8') > 256_000) { ctx.ui.notify('Source/preview is limited to 256 KB per answer.', 'warning'); return; }
          if (command === 'source') {
            // Native editor provides selection/copy; dismissing it discards
            // edits. Never submit the source or add it to model context.
            await ctx.ui.editor('Original Markdown / LaTeX · edits are discarded, nothing is sent', source);
            return;
          }
          const { PreviewStore, remoteImageHosts } = await import('./src/preview.ts');
          if (stopped || generation !== owner) return;
          const hosts = remoteImageHosts(source);
          const remote = hosts.length > 0 && await ctx.ui.confirm('Load remote images for this preview?',
            `Hosts: ${hosts.slice(0, 8).join(', ')}${hosts.length > 8 ? ', …' : ''}\n\nFetching contacts these hosts and any public HTTPS redirects. Requested URLs may contain query parameters. No other conversation content is sent. Decline to keep labeled image references.`);
          if (stopped || generation !== owner) return;
          previews ??= new PreviewStore();
          const file = await previews.create(source, undefined, { cwd: ctx.cwd, remote });
          if (stopped || generation !== owner) return;
          if (command.startsWith('preview') && process.platform === 'darwin') {
            try {
              const result = await pi.exec('open', [file], { timeout: 5000 });
              if (result.code !== 0) throw new Error('Browser launch failed.');
            } catch {
              if (!stopped && generation === owner) ctx.ui.notify('The browser could not be opened automatically; open the local file below.', 'warning');
            }
          }
          if (!stopped && generation === owner) ctx.ui.notify(`Local, private preview: ${file}\nRemoved on /reload or exit. Only bundled Mermaid code runs; the browser makes no external requests.`, 'info');
        } catch {
          if (!stopped && generation === owner) ctx.ui.notify('Preview could not be generated. Source content was left unchanged.', 'warning');
        }
      } else if (command === 'demo' || command === 'demo blocks' || command === 'demo math') {
        let entryType = DEMO_ENTRY;
        if (command === 'demo blocks') entryType = BLOCK_DEMO_ENTRY;
        else if (command === 'demo math') entryType = MATH_DEMO_ENTRY;
        pi.appendEntry(entryType, { version: RELEASE_VERSION });
        refresh();
      } else if (command === 'on' || command === 'off') {
        saveConfig({ ...config, enabled: command === 'on' });
        ctx.ui.notify(`Rich Markdown ${command}.`, 'info');
      } else if (command === 'input rich' || command === 'input source') {
        saveConfig({ ...config, input: command === 'input rich' ? 'rich' : 'source' });
        ctx.ui.notify(`Input view: ${config.input}. Existing draft text and submission keys are preserved.`, 'info');
      } else if (command === 'assist on' || command === 'assist off') {
        saveConfig({ ...config, assist: command === 'assist on' });
        ctx.ui.notify(`Markdown typing assistance ${config.assist ? 'on' : 'off'}. Newline keys continue lists; Enter still submits.`, 'info');
      } else if (command === 'draft on' || command === 'draft off') {
        saveConfig({ ...config, draft: command === 'draft on' });
        ctx.ui.notify(`Separate draft preview ${config.draft ? 'on' : 'off'}. The input view is unchanged.`, 'info');
      } else if (command === 'math auto' || command === 'math unicode' || command === 'math text') {
        saveConfig({ ...config, math: command === 'math auto' ? 'auto' : 'unicode' });
        await refreshSettings();
        ctx.ui.notify(`Math rendering: ${config.math === 'auto' ? 'images when the terminal supports them' : 'text only'}.`, 'info');
      } else if (command === 'prompt on' || command === 'prompt off') {
        saveConfig({ ...config, prompt: command === 'prompt on' });
        ctx.ui.notify(`LaTeX prompt guideline ${config.prompt ? 'enabled' : 'disabled'}.`, 'info');
      } else {
        ctx.ui.notify('Usage: /rich-markdown [status|setup [install]|demo [math|blocks]|view [demo]|source|preview [demo]|export [demo]|on|off|input rich|source|assist on|off|draft on|off|math auto|text|images on|off|prompt on|off|clear-images]', 'warning');
      }
    },
  });
}
