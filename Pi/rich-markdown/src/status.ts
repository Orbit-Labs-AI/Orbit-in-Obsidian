import { stripVTControlCharacters } from 'node:util';
import type { ExtensionUIContext, KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import type { Component, TUI } from '@earendil-works/pi-tui';
import type { MathCache } from './math-cache.ts';
import type { ThumbnailCache } from './thumbnail-cache.ts';
import type { TerminalReport } from './terminal.ts';

type Tui = typeof import('@earendil-works/pi-tui');
export interface StatusState {
  version: string;
  piVersion: string;
  enabled: boolean;
  adapterReady: boolean;
  mathPreference: 'auto' | 'unicode';
  showImages?: boolean;
  prompt: boolean;
  draft?: boolean;
  input?: 'rich' | 'source';
  assist?: boolean;
  inputReady?: boolean;
  mode?: string;
  /** Capability report, independent of the user's rendering preferences. */
  terminal: TerminalReport;
  math?: ReturnType<MathCache['status']>;
  thumbnails?: ReturnType<ThumbnailCache['status']>;
  images?: { images: number; bytes: number };
  startupError?: string;
}

type Tone = 'text' | 'success' | 'warning' | 'error';
interface Row { label: string; value: string; tone?: Tone }
interface Section { title: string; rows: Row[] }

function effectiveMath(state: StatusState): { value: string; reason: string; tone: Tone } {
  if (!state.adapterReady) return { value: 'Native Pi', tone: 'warning',
    reason: state.startupError ?? 'The Rich Markdown adapter is not available.' };
  if (!state.enabled) return { value: 'Native Pi', tone: 'text', reason: 'Rich Markdown is off. /rich-markdown on enables it.' };
  if (state.mathPreference === 'unicode') return { value: 'Text only', tone: 'text', reason: 'Text math was explicitly selected.' };
  if (state.showImages === undefined) return { value: 'Text only', tone: 'warning', reason: 'Pi image preference is unavailable.' };
  if (!state.showImages) return { value: 'Text only', tone: 'text', reason: 'Pi images are off (terminal.showImages).' };
  if (state.terminal.path === 'text') return { value: 'Text only', tone: 'text', reason: state.terminal.reason };
  if (!state.math || state.math.disposed) return { value: 'Text only', tone: 'warning', reason: 'The math worker is unavailable.' };
  if (state.math.disabled) return { value: 'Text fallback; cached images may remain', tone: 'warning',
    reason: 'Math worker stopped after failures. /reload retries.' };
  return { value: state.terminal.path === 'kitty-placeholders' ? 'Images when ready · inline + display' : 'Images when ready · display blocks only',
    tone: 'success', reason: 'Pending or unsupported formulas retain text.' };
}

const count = (value: number | undefined) => value === undefined ? 'Unavailable' : String(value);
const onOff = (value: boolean | undefined) => value === undefined ? 'Unavailable' : value ? 'On' : 'Off';
const bytes = (value: number | undefined) => value === undefined ? 'Unavailable' : value === 0 ? '0 KiB' :
  value < 1024 ? '<1 KiB' : `${Math.round(value / 1024)} KiB`;

function sections(state: StatusState, details: boolean): Section[] {
  if (details) {
    const math = state.math;
    const cell = state.terminal.cell;
    const cellSize = Number.isFinite(cell.widthPx) && cell.widthPx > 0 && Number.isFinite(cell.heightPx) && cell.heightPx > 0 ?
      `${cell.widthPx} × ${cell.heightPx} px (Pi value; may be a default)` : 'Unavailable';
    return [
      { title: 'Runtime', rows: [
        { label: 'Versions', value: `Rich Markdown ${state.version} · Pi ${state.piVersion}` },
        { label: 'Cell size', value: cellSize },
        { label: 'Path note', value: state.terminal.reason },
        { label: 'Adapter', value: state.adapterReady ? 'Installed' : 'Unavailable', tone: state.adapterReady ? 'text' : 'warning' },
        ...(state.startupError ? [{ label: 'Startup', value: state.startupError, tone: 'error' as const }] : []),
      ] },
      { title: 'MathJax · local worker', rows: [
        { label: 'Worker', value: !math || math.disposed ? 'Unavailable' : math.disabled ? 'Stopped after failures · /reload retries' :
          math.retiring ? 'Retiring' : math.workerStarts === 0 ? 'Not started (lazy)' : 'Available',
        tone: math?.disabled ? 'warning' : 'text' },
        { label: 'Completed', value: count(math?.completed) },
        { label: 'Pending', value: count(math?.pending) + ' · queued + active' },
        { label: 'Failed jobs', value: count(math?.failures) },
        { label: 'Timeouts', value: count(math?.timeouts) },
        { label: 'Last job', value: math?.lastJobMs === undefined ? 'Not measured' : `${math.lastJobMs} ms` },
        { label: 'Timing', value: 'Client-side job time, not end-to-end display latency.' },
      ] },
      { title: 'Retained Kitty images', rows: [
        { label: 'Images', value: count(state.images?.images) },
        { label: 'Encoded size', value: bytes(state.images?.bytes) },
        { label: 'Scope', value: 'Owned placeholder images, not proof of current rendering.' },
      ] },
      { title: 'Local thumbnails', rows: [
        { label: 'Completed', value: count(state.thumbnails?.completed) },
        { label: 'Pending', value: count(state.thumbnails?.pending) },
        { label: 'Failed jobs', value: count(state.thumbnails?.failures) },
      ] },
      { title: 'Commands · after closing', rows: [
        { label: 'Renderer', value: '/rich-markdown on|off' },
        { label: 'Math', value: '/rich-markdown math auto|text' },
        { label: 'Pi images', value: '/rich-markdown images on|off (reloads Pi)' },
        { label: 'LaTeX prompt', value: '/rich-markdown prompt on|off' },
        { label: 'Input view', value: '/rich-markdown input rich|source' },
        { label: 'Typing help', value: '/rich-markdown assist on|off · newline continues lists; Tab completes math' },
        { label: 'Draft dock', value: '/rich-markdown draft on|off · Ctrl+Alt+I approves external image previews' },
        { label: 'Reupload', value: '/rich-markdown clear-images' },
      ] },
    ];
  }
  const active = state.adapterReady && state.enabled;
  const math = effectiveMath(state);
  const protocol = state.terminal.protocol === 'kitty' ? 'Kitty' : state.terminal.protocol === 'iterm2' ? 'iTerm2' : 'None detected';
  return [
    { title: 'Overview', rows: [
      { label: 'Renderer', value: !state.adapterReady ? `Unavailable · ${state.enabled ? 'on' : 'off'} requested` : active ? 'On · rich Markdown' : 'Off · native Pi',
        tone: !state.adapterReady ? 'warning' : active ? 'success' : 'text' },
      { label: 'Math now', value: math.value, tone: math.tone },
      { label: 'Why', value: math.reason, tone: state.startupError && !state.adapterReady ? 'error' : 'text' },
    ] },
    { title: 'Terminal & capability', rows: [
      { label: 'Terminal', value: `${state.terminal.program} · ${state.mode ?? 'unknown'} TUI` },
      { label: 'Protocol', value: protocol },
      { label: 'Capability', value: state.terminal.path === 'kitty-placeholders' ? 'Inline + display images (Kitty placeholders)' :
        state.terminal.path === 'blocks' ? 'Top-level display images; inline/nested math uses text' : 'Text only on this terminal path' },
    ] },
    { title: 'Preferences', rows: [
      { label: 'Math', value: state.mathPreference === 'auto' ? 'Auto · prefer images where supported' : 'Text · no formula images' },
      { label: 'Pi images', value: `${onOff(state.showImages)} · terminal.showImages` },
      { label: 'Input view', value: !active ? 'Native source · renderer off/unavailable' : state.input === 'source' ? 'Source · explicitly selected' :
        state.inputReady ? `Rich · help ${onOff(state.assist).toLowerCase()} · source on cursor entry` : 'Native source · custom/incompatible editor' },
      { label: 'Draft dock', value: `${onOff(state.draft)} · ${active ? 'optional separate preview' : 'inactive while renderer is off/unavailable'}` },
      { label: 'LaTeX prompt', value: `${onOff(state.prompt)} · ${state.prompt && (!state.enabled || state.showImages === undefined) ? 'not applied while off/uninitialized' : 'guideline for future TUI turns'}` },
    ] },
    { title: 'Commands · after closing', rows: [
      { label: 'Help', value: '/rich-markdown setup · terminal guidance' },
      { label: 'Try it', value: '/rich-markdown demo math · formula samples' },
    ] },
  ];
}

/** Environment names and errors are data, never terminal escape sequences. */
function plain(value: string): string {
  return stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').slice(0, 2048);
}

export function createStatusScreen(tui: Tui, options: {
  host: TUI;
  theme: () => Theme;
  keybindings: KeybindingsManager;
  read: () => StatusState;
  done: () => void;
}): Component & { dispose(): void } {
  const { host, keybindings, read } = options;
  let details = false;
  let closed = false;
  const requestRender = () => { if (!closed) host.requestRender(); };
  // Overlay components render lines in both TUI modes, rather than owning a
  // fullscreen layout root. Reuse ScrollView's clamping/navigation, then slice
  // its lines to leave the title and keyboard hints fixed above/below the body.
  const viewport = new tui.ScrollView({
    invalidate() {},
    render(width) {
      const theme = options.theme();
      const lines: string[] = [];
      for (const section of sections(read(), details)) {
        if (lines.length) lines.push('');
        lines.push(...tui.wrapTextWithAnsi(theme.fg('accent', theme.bold(section.title)), width));
        for (const row of section.rows) {
          const label = theme.fg('muted', row.label);
          const value = theme.fg(row.tone ?? 'text', plain(row.value));
          if (width >= 50) {
            const labelWidth = 14;
            const values = tui.wrapTextWithAnsi(value, width - labelWidth);
            for (const [index, line] of values.entries()) {
              lines.push((index === 0 ? label + ' '.repeat(labelWidth - tui.visibleWidth(label)) : ' '.repeat(labelWidth)) + line);
            }
          } else {
            lines.push(...tui.wrapTextWithAnsi(`${label}: ${value}`, width));
          }
        }
      }
      return lines;
    },
  }, { follow: 'none', scrollbar: 'hidden' });

  function close() {
    if (closed) return;
    closed = true;
    options.done();
  }

  function hint(width: number, total: number): string {
    const key = (action: Parameters<KeybindingsManager['getKeys']>[0], fallback: string) => {
      const name = keybindings.getKeys(action)[0] ?? fallback;
      return ({ escape: 'Esc', up: '↑', down: '↓' } as Record<string, string>)[name] ?? name;
    };
    const closeKey = key('tui.select.cancel', 'q');
    const arrows = `${key('tui.select.up', 'up')}/${key('tui.select.down', 'down')}`;
    const range = `${viewport.scrollTop + 1}-${Math.min(total, viewport.scrollTop + viewport.viewportHeight)}/${total}`;
    const scrolling = total > viewport.viewportHeight;
    const scroll = scrolling ? ` · ${arrows} ${range}` : '';
    // Prefer real configured keys; q is an unconditional close path even if a
    // long remapped key cannot fit. Tiny terminals keep the essential controls.
    return [
      `${closeKey} close · d ${details ? 'summary' : 'diagnostics'}${scrolling ? ` · ${arrows} scroll · ${range}` : ''}`,
      `${closeKey} close · d details${scroll}`,
      `q close · d${scroll}`,
      'q close · d',
      'q/d',
    ].find(text => tui.visibleWidth(text) <= width) ?? 'q';
  }

  return {
    render(width) {
      width = Math.max(0, Math.floor(width));
      if (width === 0) return [];
      const theme = options.theme();
      const height = Math.max(1, Math.min(30, host.terminal.rows));
      const framed = width >= 20 && height >= 7;
      const hasTitle = height >= 4;
      const hasFooter = height >= 2;
      const innerWidth = Math.max(1, width - (framed ? 4 : 0));
      const bodyHeight = Math.max(1, height - (framed ? 4 : Number(hasTitle) + Number(hasFooter)));
      const content = viewport.render(innerWidth);
      viewport.updateLayout(content.length, bodyHeight, requestRender);
      const body = content.slice(viewport.scrollTop, viewport.scrollTop + bodyHeight);
      const fit = (line: string, columns: number) => tui.truncateToWidth(line, columns, '…', true);
      const border = (line: string) => theme.fg('border', line);
      const title = `Rich Markdown · ${details ? 'Diagnostics' : 'Status'}`;
      const footer = theme.fg('muted', hint(innerWidth, content.length));
      const lines: string[] = [];
      if (framed) {
        const heading = tui.truncateToWidth(` ${title} `, width - 2, '…');
        lines.push(border('╭') + theme.fg('accent', theme.bold(heading)) + border('─'.repeat(Math.max(0, width - 2 - tui.visibleWidth(heading))) + '╮'));
        for (const line of body) lines.push(border('│') + ' ' + fit(line, innerWidth) + ' ' + border('│'));
        lines.push(border('├' + '─'.repeat(width - 2) + '┤'));
        lines.push(border('│') + ' ' + fit(footer, innerWidth) + ' ' + border('│'));
        lines.push(border('╰' + '─'.repeat(width - 2) + '╯'));
      } else {
        if (hasTitle) lines.push(theme.fg('accent', theme.bold(fit(title, width))));
        lines.push(...body.map(line => fit(line, width)));
        if (hasFooter) lines.push(fit(footer, width));
      }
      // Rebuild all theme-dependent strings each render, including after a
      // theme switch. No hard-coded colors, image glyphs or patched fonts.
      return lines.map(line => theme.bg('toolPendingBg', fit(line, width)));
    },
    invalidate() { viewport.invalidate(); },
    handleInput(data) {
      if (closed) return;
      if (keybindings.matches(data, 'tui.select.cancel') || keybindings.matches(data, 'tui.select.confirm') || tui.matchesKey(data, 'q')) close();
      else if (tui.matchesKey(data, 'd')) {
        details = !details;
        viewport.scrollToStart();
        requestRender();
      } else if (keybindings.matches(data, 'tui.select.up')) viewport.scrollBy(-1);
      else if (keybindings.matches(data, 'tui.select.down')) viewport.scrollBy(1);
      else if (keybindings.matches(data, 'tui.select.pageUp')) viewport.scrollBy(-Math.max(1, viewport.viewportHeight - 1));
      else if (keybindings.matches(data, 'tui.select.pageDown')) viewport.scrollBy(Math.max(1, viewport.viewportHeight - 1));
      else if (tui.matchesKey(data, 'home')) viewport.scrollToStart();
      else if (tui.matchesKey(data, 'end')) viewport.scrollToEnd();
    },
    dispose() { closed = true; },
  };
}

export async function showStatus(tui: Tui, ui: ExtensionUIContext, read: (host: TUI) => StatusState): Promise<void> {
  await ui.custom<void>((host, _theme, keybindings, done) => createStatusScreen(tui, {
    host, theme: () => ui.theme, keybindings, done, read: () => read(host),
  }), { overlay: true, overlayOptions: { anchor: 'center', width: 86, maxHeight: '100%' } });
}
