import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import {
  getAgentDir, getMarkdownTheme, SettingsManager, VERSION,
  type ExtensionAPI, type ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import * as tui from '@earendil-works/pi-tui';
import { installAdapter } from './src/adapter.ts';
import { MathCache } from './src/math-cache.ts';
import { DEMO, BLOCK_DEMO, MATH_DEMO, INLINE_DEMO } from './src/demo.ts';
import { restoreBackground } from './src/background.ts';
import { ThumbnailCache } from './src/thumbnail-cache.ts';
import type { PreviewStore } from './src/preview.ts';

interface Config { enabled: boolean; math: 'auto' | 'unicode' }
const defaults: Config = { enabled: true, math: 'auto' };
const WIDGET = 'fhgs-rich-markdown-renderer';
const DEMO_ENTRY = 'fhgs-rich-markdown-demo';
const BLOCK_DEMO_ENTRY = 'fhgs-rich-markdown-block-demo';
const MATH_DEMO_ENTRY = 'fhgs-rich-markdown-math-demo';
const RELEASE_VERSION = '0.0.4';

export default function richMarkdown(pi: ExtensionAPI) {
  let config = { ...defaults };
  let context: ExtensionContext | undefined;
  let adapter: ReturnType<typeof installAdapter> | undefined;
  let math: MathCache | undefined;
  let thumbnails: ThumbnailCache | undefined;
  let panelShade: { key: string; prefix: string } | undefined;
  let terminal: tui.TUI | undefined;
  let settings: SettingsManager | undefined;
  let repaint: ReturnType<typeof setTimeout> | undefined;
  let startupError: string | undefined;
  let previews: PreviewStore | undefined;
  let generation = 0;
  let stopped = true;
  const configPath = join(getAgentDir(), 'rich-markdown.json');

  function refresh() {
    if (stopped || repaint) return;
    repaint = setTimeout(() => {
      repaint = undefined;
      if (stopped) return;
      adapter?.invalidate();
      terminal?.invalidate();
      terminal?.requestRender();
    }, 32);
    repaint.unref();
  }

  function loadConfig() {
    try {
      const value = JSON.parse(readFileSync(configPath, 'utf8')) as Partial<Config>;
      if (typeof value.enabled !== 'boolean' || !['auto', 'unicode'].includes(value.math ?? '')) {
        throw new Error('Invalid rich-markdown.json; expected enabled:boolean and math:auto|unicode.');
      }
      config = value as Config;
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
    refresh();
  }

  async function refreshSettings() {
    if (!settings || !context || stopped) return;
    settings.setProjectTrusted(context.isProjectTrusted());
    await settings.reload();
    refresh();
  }

  pi.registerMarkdownTransformer((markdown, renderContext) => adapter?.transform(markdown, renderContext) ?? markdown);
  pi.registerEntryRenderer(DEMO_ENTRY, () => {
    const component = new tui.Markdown(DEMO, 1, 0, getMarkdownTheme());
    adapter?.allowImages(component);
    return component;
  });

  pi.registerEntryRenderer(MATH_DEMO_ENTRY, () => {
    const component = new tui.Markdown(MATH_DEMO, 1, 0, getMarkdownTheme());
    adapter?.allowImages(component);
    return component;
  });

  pi.registerEntryRenderer(BLOCK_DEMO_ENTRY, (_entry, _options, theme) => {
    const cards = new tui.Container();
    for (const [name, color] of [['Pink · custom/translation card', 'customMessageBg'],
      ['Blue · user-style card', 'userMessageBg'], ['Green · display/tool-result card', 'toolSuccessBg']] as const) {
      const box = new tui.Box(1, 1, line => theme.bg(color, line));
      box.addChild(new tui.Text(theme.fg('accent', theme.bold(name)), 0, 0));
      box.addChild(new tui.Spacer(1));
      box.addChild(new tui.Markdown(BLOCK_DEMO, 0, 0, getMarkdownTheme()));
      cards.addChild(box);
      cards.addChild(new tui.Spacer(1));
    }
    cards.addChild(new tui.Markdown('## After the colored cards\n\n' + INLINE_DEMO, 1, 0, getMarkdownTheme()));
    return cards;
  });

  pi.on('session_start', (_event, ctx) => {
    if (ctx.mode !== 'tui') return;
    context = ctx;
    stopped = false;
    try {
      loadConfig();
      settings = SettingsManager.create(ctx.cwd, getAgentDir(), { projectTrusted: ctx.isProjectTrusted() });
      math ??= new MathCache(refresh);
      thumbnails ??= new ThumbnailCache({ cwd: ctx.cwd, onChange: refresh,
        dimensions: (data, mime) => tui.getImageDimensions(data, mime) ?? undefined });
      adapter ??= installAdapter(tui, VERSION, {
        enabled: () => config.enabled,
        images: () => config.math === 'auto' && (settings?.getShowImages() ?? false),
        foreground: renderContext => tui.colorToHex(
          ctx.ui.theme.colors[renderContext.messageType === 'user' ? 'userMessageText' : 'text']),
        math: request => math?.get(request),
        diagrams: () => settings?.getMermaidRenderingMode() !== 'off',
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
      ctx.ui.setWidget(WIDGET, host => {
        terminal = host;
        return { render: () => [], invalidate() {} };
      });
      refresh();
    } catch (error) {
      startupError = error instanceof Error ? error.message : 'Rich Markdown could not start.';
      adapter?.dispose();
      adapter = undefined;
      math?.dispose();
      math = undefined;
      thumbnails?.dispose();
      thumbnails = undefined;
      ctx.ui.notify(startupError, 'warning');
    }
  });

  // Refresh the native image preference without polling or touching untrusted project settings.
  pi.on('ui_prompt_start', refreshSettings);
  pi.on('agent_start', refreshSettings);
  pi.on('session_shutdown', async () => {
    stopped = true;
    generation++;
    clearTimeout(repaint);
    repaint = undefined;
    adapter?.dispose();
    adapter = undefined;
    math?.dispose();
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
  });

  pi.registerCommand('rich-markdown', {
    description: 'Rich rendering: status, demo [math|blocks], preview [demo], export [demo], on/off, math auto|unicode',
    handler: async (args, ctx) => {
      const command = args.trim() || 'status';
      if (ctx.mode !== 'tui') {
        ctx.ui.notify('Rich Markdown is a TUI-only renderer; RPC/JSON/print output is unchanged.', 'info');
        return;
      }
      if (command === 'status') {
        const stats = math?.status();
        const pictures = thumbnails?.status();
        const protocol = tui.getCapabilities().images;
        const terminalName = process.env.TERM_PROGRAM ?? 'not reported';
        const mode = terminal instanceof tui.TuiMainScreen ? 'regular' : terminal instanceof tui.TuiAltScreen ? 'fullscreen' : settings?.getTuiMode();
        const reason = !adapter || !config.enabled ? 'Extension is inactive.' : config.math === 'unicode' ? 'Text math was explicitly selected.' :
          !settings?.getShowImages() ? 'Pi has inline images disabled.' : protocol ? 'MathJax image rendering is available.' :
          terminalName === 'Apple_Terminal' ? 'Apple Terminal does not support Pi inline images.' :
          terminalName === 'iTerm.app' && mode === 'fullscreen' ? 'Pi disables iTerm2 images in fullscreen mode; use regular mode.' :
          'No compatible inline-image protocol was detected.';
        ctx.ui.notify([
          `Rich Markdown ${RELEASE_VERSION}: ${adapter && config.enabled ? 'on' : 'off'}; Pi ${VERSION}.`,
          `Terminal: ${terminalName}; TUI: ${mode ?? 'unknown'}.`,
          `Math: ${config.math}; terminal images: ${protocol ?? 'unavailable'}; show images: ${settings?.getShowImages() ?? false}.`,
          reason,
          'TUI: full-row colored cards, supported Mermaid diagrams, and local raster thumbnails. /rich-markdown demo blocks checks them together.',
          'Inline labels: CJK punctuation recovery; code and escaped markers stay literal.',
          'Text math: aligned fractions, radical overbars, scripts, limits and matrices. /rich-markdown demo math shows them.',
          'Successful equations have no frame. Colored/padded cards use text math to preserve backgrounds and scrolling.',
          stats ? `MathJax jobs: ${stats.completed}; pending: ${stats.pending}; fallbacks: ${stats.failures}.` : '',
          pictures ? `Thumbnails: ${pictures.completed}; pending: ${pictures.pending}; failed jobs: ${pictures.failures}.` : '',
          startupError ?? '',
        ].filter(Boolean).join('\n'), 'info');
      } else if (/^(preview|export)(?: demo)?$/.test(command)) {
        const owner = generation;
        let source = command.endsWith(' demo') ? DEMO : '';
        if (!source) {
          for (const entry of [...ctx.sessionManager.getBranch()].reverse()) {
            if (entry.type !== 'message' || entry.message.role !== 'assistant' ||
                !['stop', 'length'].includes(entry.message.stopReason)) continue;
            source = entry.message.content.filter(part => part.type === 'text').map(part => part.text).join('\n\n');
            if (source) break;
          }
        }
        if (!source) { ctx.ui.notify('No completed assistant answer found. Try /rich-markdown preview demo.', 'info'); return; }
        try {
          if (Buffer.byteLength(source, 'utf8') > 256_000) { ctx.ui.notify('Preview is limited to 256 KB per answer.', 'warning'); return; }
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
        pi.appendEntry(command === 'demo blocks' ? BLOCK_DEMO_ENTRY : command === 'demo math' ? MATH_DEMO_ENTRY : DEMO_ENTRY, { version: RELEASE_VERSION });
        refresh();
      } else if (command === 'on' || command === 'off') {
        saveConfig({ ...config, enabled: command === 'on' });
        ctx.ui.notify(`Rich Markdown ${command}.`, 'info');
      } else if (command === 'math auto' || command === 'math unicode') {
        saveConfig({ ...config, math: command === 'math auto' ? 'auto' : 'unicode' });
        await refreshSettings();
        ctx.ui.notify(`Math rendering: ${config.math}.`, 'info');
      } else {
        ctx.ui.notify('Usage: /rich-markdown [status|demo [math|blocks]|preview [demo]|export [demo]|on|off|math auto|math unicode]', 'warning');
      }
    },
  });
}
