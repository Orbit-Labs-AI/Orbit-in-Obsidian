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

function onOff(value: boolean | undefined): string {
  if (value === undefined) return 'Unavailable';
  return value ? 'On' : 'Off';
}

function bytes(value: number | undefined): string {
  if (value === undefined) return 'Unavailable';
  if (value === 0) return '0 KiB';
  if (value < 1024) return '<1 KiB';
  return `${Math.round(value / 1024)} KiB`;
}

function workerLabel(math: StatusState['math']): string {
  if (!math || math.disposed) return 'Unavailable';
  if (math.disabled) return 'Stopped after failures · /reload retries';
  if (math.retiring) return 'Retiring';
  if (math.workerStarts === 0) return 'Not started (lazy)';
  return 'Available';
}

function protocolLabel(protocol: StatusState['terminal']['protocol']): string {
  if (protocol === 'kitty') return 'Kitty';
  if (protocol === 'iterm2') return 'iTerm2';
  return 'None detected';
}

function rendererRow(state: StatusState, active: boolean): { value: string; tone: Tone } {
  if (!state.adapterReady) {
    return { value: `Unavailable · ${state.enabled ? 'on' : 'off'} requested`, tone: 'warning' };
  }
  if (active) return { value: 'On · rich Markdown', tone: 'success' };
  return { value: 'Off · native Pi', tone: 'text' };
}

function capabilityLabel(path: StatusState['terminal']['path']): string {
  if (path === 'kitty-placeholders') return 'Inline + display images (Kitty placeholders)';
  if (path === 'blocks') return 'Top-level display images; inline/nested math uses text';
  return 'Text only on this terminal path';
}

function inputViewLabel(state: StatusState, active: boolean): string {
  if (!active) return 'Native source · renderer off/unavailable';
  if (state.input === 'source') return 'Source · explicitly selected';
  if (state.inputReady) return `Rich · help ${onOff(state.assist).toLowerCase()} · source on cursor entry`;
  return 'Native source · custom/incompatible editor';
}

function detailSections(state: StatusState): Section[] {
  const math = state.math;
  const cell = state.terminal.cell;
  const validCell = Number.isFinite(cell.widthPx) && cell.widthPx > 0 && Number.isFinite(cell.heightPx) && cell.heightPx > 0;
  const cellSize = validCell ? `${cell.widthPx} × ${cell.heightPx} px (Pi value; may be a default)` : 'Unavailable';
  const runtimeRows: Row[] = [
    { label: 'Versions', value: `Rich Markdown ${state.version} · Pi ${state.piVersion}` },
    { label: 'Cell size', value: cellSize },
    { label: 'Path note', value: state.terminal.reason },
    { label: 'Adapter', value: state.adapterReady ? 'Installed' : 'Unavailable', tone: state.adapterReady ? 'text' : 'warning' },
  ];
  if (state.startupError) runtimeRows.push({ label: 'Startup', value: state.startupError, tone: 'error' });
  return [
    { title: 'Runtime', rows: runtimeRows },
    { title: 'MathJax · local worker', rows: [
      { label: 'Worker', value: workerLabel(math), tone: math?.disabled ? 'warning' : 'text' },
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

function summarySections(state: StatusState): Section[] {
  const active = state.adapterReady && state.enabled;
  const math = effectiveMath(state);
  const renderer = rendererRow(state, active);
  const promptNote = state.prompt && (!state.enabled || state.showImages === undefined)
    ? 'not applied while off/uninitialized' : 'guideline for future TUI turns';
  return [
    { title: 'Overview', rows: [
      { label: 'Renderer', value: renderer.value, tone: renderer.tone },
      { label: 'Math now', value: math.value, tone: math.tone },
      { label: 'Why', value: math.reason, tone: state.startupError && !state.adapterReady ? 'error' : 'text' },
    ] },
    { title: 'Terminal & capability', rows: [
      { label: 'Terminal', value: `${state.terminal.program} · ${state.mode ?? 'unknown'} TUI` },
      { label: 'Protocol', value: protocolLabel(state.terminal.protocol) },
      { label: 'Capability', value: capabilityLabel(state.terminal.path) },
    ] },
    { title: 'Preferences', rows: [
      { label: 'Math', value: state.mathPreference === 'auto' ? 'Auto · prefer images where supported' : 'Text · no formula images' },
      { label: 'Pi images', value: `${onOff(state.showImages)} · terminal.showImages` },
      { label: 'Input view', value: inputViewLabel(state, active) },
      { label: 'Draft dock', value: `${onOff(state.draft)} · ${active ? 'optional separate preview' : 'inactive while renderer is off/unavailable'}` },
      { label: 'LaTeX prompt', value: `${onOff(state.prompt)} · ${promptNote}` },
    ] },
    { title: 'Commands · after closing', rows: [
      { label: 'Help', value: '/rich-markdown setup · terminal guidance' },
      { label: 'Try it', value: '/rich-markdown demo math · formula samples' },
    ] },
  ];
}

/** Environment names and errors are data, never terminal escape sequences. */
function plain(value: string): string {
  const stripped = stripVTControlCharacters(value).slice(0, 2048);
  let out = '';
  for (let i = 0; i < stripped.length; i++) {
    const code = stripped.charCodeAt(i);
    const isControl = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
    out += isControl ? ' ' : stripped[i];
  }
  return out;
}

function renderStatusSections(tui: Tui, theme: Theme, list: Section[], width: number): string[] {
  const lines: string[] = [];
  for (const section of list) {
    if (lines.length) lines.push('');
    lines.push(...tui.wrapTextWithAnsi(theme.fg('accent', theme.bold(section.title)), width));
    for (const row of section.rows) {
      const label = theme.fg('muted', row.label);
      const value = theme.fg(row.tone ?? 'text', plain(row.value));
      if (width < 50) {
        lines.push(...tui.wrapTextWithAnsi(`${label}: ${value}`, width));
        continue;
      }
      const labelWidth = 14;
      const values = tui.wrapTextWithAnsi(value, width - labelWidth);
      for (const [index, line] of values.entries()) {
        const prefix = index === 0 ? label + ' '.repeat(labelWidth - tui.visibleWidth(label)) : ' '.repeat(labelWidth);
        lines.push(prefix + line);
      }
    }
  }
  return lines;
}

function formatKeyLabel(keybindings: KeybindingsManager, action: Parameters<KeybindingsManager['getKeys']>[0], fallback: string): string {
  const name = keybindings.getKeys(action)[0] ?? fallback;
  const aliases: Record<string, string> = { escape: 'Esc', up: '↑', down: '↓' };
  return aliases[name] ?? name;
}

function buildStatusHint(opts: {
  tui: Tui;
  keybindings: KeybindingsManager;
  viewport: { scrollTop: number; viewportHeight: number };
  details: boolean;
  width: number;
  total: number;
}): string {
  const { tui, keybindings, viewport, details, width, total } = opts;
  const closeKey = formatKeyLabel(keybindings, 'tui.select.cancel', 'q');
  const arrows = `${formatKeyLabel(keybindings, 'tui.select.up', 'up')}/${formatKeyLabel(keybindings, 'tui.select.down', 'down')}`;
  const range = `${viewport.scrollTop + 1}-${Math.min(total, viewport.scrollTop + viewport.viewportHeight)}/${total}`;
  const scrolling = total > viewport.viewportHeight;
  const scroll = scrolling ? ` · ${arrows} ${range}` : '';
  const detailScroll = scrolling ? ` · ${arrows} scroll · ${range}` : '';
  return [
    `${closeKey} close · d ${details ? 'summary' : 'diagnostics'}${detailScroll}`,
    `${closeKey} close · d details${scroll}`,
    `q close · d${scroll}`,
    'q close · d',
    'q/d',
  ].find(text => tui.visibleWidth(text) <= width) ?? 'q';
}

function composeStatusBox(opts: {
  tui: Tui;
  theme: Theme;
  width: number;
  height: number;
  title: string;
  footer: string;
  body: string[];
}): string[] {
  const { tui, theme, width, height, title, footer, body } = opts;
  const framed = width >= 20 && height >= 7;
  const fit = (line: string, columns: number) => tui.truncateToWidth(line, columns, '…', true);
  const lines: string[] = [];
  if (framed) {
    const innerWidth = Math.max(1, width - 4);
    const border = (line: string) => theme.fg('border', line);
    const heading = tui.truncateToWidth(` ${title} `, width - 2, '…');
    const ruleLen = Math.max(0, width - 2 - tui.visibleWidth(heading));
    lines.push(border('╭') + theme.fg('accent', theme.bold(heading)) + border('─'.repeat(ruleLen) + '╮'));
    for (const line of body) lines.push(border('│') + ' ' + fit(line, innerWidth) + ' ' + border('│'));
    lines.push(border('├' + '─'.repeat(width - 2) + '┤'));
    lines.push(border('│') + ' ' + fit(footer, innerWidth) + ' ' + border('│'));
    lines.push(border('╰' + '─'.repeat(width - 2) + '╯'));
  } else {
    if (height >= 4) lines.push(theme.fg('accent', theme.bold(fit(title, width))));
    lines.push(...body.map(line => fit(line, width)));
    if (height >= 2) lines.push(fit(footer, width));
  }
  return lines.map(line => theme.bg('toolPendingBg', fit(line, width)));
}

function dispatchStatusKey(opts: {
  data: string;
  tui: Tui;
  keybindings: KeybindingsManager;
  viewport: { viewportHeight: number; scrollBy(delta: number): void; scrollToStart(): void; scrollToEnd(): void };
  close(): void;
  toggleDetails(): void;
}): void {
  const { data, tui, keybindings, viewport, close, toggleDetails } = opts;
  if (keybindings.matches(data, 'tui.select.cancel') || keybindings.matches(data, 'tui.select.confirm') || tui.matchesKey(data, 'q')) {
    close();
    return;
  }
  if (tui.matchesKey(data, 'd')) {
    toggleDetails();
    return;
  }
  if (keybindings.matches(data, 'tui.select.up')) { viewport.scrollBy(-1); return; }
  if (keybindings.matches(data, 'tui.select.down')) { viewport.scrollBy(1); return; }
  if (keybindings.matches(data, 'tui.select.pageUp')) { viewport.scrollBy(-Math.max(1, viewport.viewportHeight - 1)); return; }
  if (keybindings.matches(data, 'tui.select.pageDown')) { viewport.scrollBy(Math.max(1, viewport.viewportHeight - 1)); return; }
  if (tui.matchesKey(data, 'home')) { viewport.scrollToStart(); return; }
  if (tui.matchesKey(data, 'end')) viewport.scrollToEnd();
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
      const state = read();
      const list = details ? detailSections(state) : summarySections(state);
      return renderStatusSections(tui, options.theme(), list, width);
    },
  }, { follow: 'none', scrollbar: 'hidden' });

  const close = () => {
    if (closed) return;
    closed = true;
    options.done();
  };
  const toggleDetails = () => {
    details = !details;
    viewport.scrollToStart();
    requestRender();
  };

  return {
    render(width) {
      width = Math.max(0, Math.floor(width));
      if (width === 0) return [];
      const theme = options.theme();
      const height = Math.max(1, Math.min(30, host.terminal.rows));
      const framed = width >= 20 && height >= 7;
      const innerWidth = Math.max(1, width - (framed ? 4 : 0));
      const bodyHeight = Math.max(1, height - (framed ? 4 : Number(height >= 4) + Number(height >= 2)));
      const content = viewport.render(innerWidth);
      viewport.updateLayout(content.length, bodyHeight, requestRender);
      const body = content.slice(viewport.scrollTop, viewport.scrollTop + bodyHeight);
      const title = `Rich Markdown · ${details ? 'Diagnostics' : 'Status'}`;
      const footer = theme.fg('muted', buildStatusHint({ tui, keybindings, viewport, details, width: innerWidth, total: content.length }));
      // Rebuild all theme-dependent strings each render, including after a
      // theme switch. No hard-coded colors, image glyphs or patched fonts.
      return composeStatusBox({ tui, theme, width, height, title, footer, body });
    },
    invalidate() { viewport.invalidate(); },
    handleInput(data) {
      if (!closed) dispatchStatusKey({ data, tui, keybindings, viewport, close, toggleDetails });
    },
    dispose() { closed = true; },
  };
}

export async function showStatus(tui: Tui, ui: ExtensionUIContext, read: (host: TUI) => StatusState): Promise<void> {
  await ui.custom<void>((host, _theme, keybindings, done) => createStatusScreen(tui, {
    host, theme: () => ui.theme, keybindings, done, read: () => read(host),
  }), { overlay: true, overlayOptions: { anchor: 'center', width: 86, maxHeight: '100%' } });
}
