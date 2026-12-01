import { stripVTControlCharacters } from 'node:util';
import type { ExtensionUIContext, KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import type { Component, TUI, TuiMouseEvent, TuiMouseEventResult } from '@earendil-works/pi-tui';
import { paintBackground, sampleBackground } from './background.ts';
import { createVisualPainter, type VisualPainter, type VisualPaintMode } from './visual-painter.ts';
import { cameraGeometry, visualViewport } from './visual-geometry.mjs';
import type { VisualFrame, VisualRequest, VisualSource, VisualState, VisualView } from './visual-types.ts';

type Tui = typeof import('@earendil-works/pi-tui');
export interface VisualViewerOptions {
  host: TUI;
  theme(): Theme;
  keybindings: KeybindingsManager;
  /** Display label only; terminal controls are stripped before rendering. */
  title: string;
  source: VisualSource;
  /** Synchronous cache lookup; asynchronous completions only invalidate the view. */
  request(request: VisualRequest): VisualState;
  done(): void;
  /** Pi's terminal.showImages preference. False prevents even cache requests. */
  images(): boolean;
  enabled?(): boolean;
  /** Reload/shutdown must complete the owned overlay, not merely hide it. */
  signal?: AbortSignal;
  /** A dedicated, viewer-owned painter. It is attached and disposed by the viewer. */
  painter?: VisualPainter;
  /** Optional backend onChange adapter. Unsubscribed on close/dispose. */
  subscribe?(invalidate: () => void): () => void;
}
export interface VisualViewer extends Component {
  focused: boolean;
  handleInput(data: string): void;
  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined;
  dispose(): void;
}
export type ShowVisualViewerOptions = Omit<VisualViewerOptions, 'host' | 'theme' | 'keybindings' | 'done'>;

type Action = 'out' | 'in' | 'fit' | 'original' | 'close';
interface Button { action: Action; label: string; x: number }
interface Layout {
  width: number; height: number; title: number; toolbar: number; footer: number;
  x: number; y: number; columns: number; rows: number;
}
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const dimension = (value: number, max: number) => Number.isFinite(value) ? clamp(Math.floor(value), 0, max) : 0;
const zoomLimit = (value: number) => clamp(value, 0.25, 4096);
const plain = (value: string) => stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, ' ').slice(0, 512);

function layoutFor(width: number, height: number, mode: VisualPaintMode): Layout {
  const title = height >= 4 ? 0 : -1;
  const toolbar = height >= 3 ? Number(title >= 0) : -1;
  const footer = height >= 2 ? height - 1 : -1;
  const top = Number(title >= 0) + Number(toolbar >= 0);
  const body = height - top - Number(footer >= 0);
  const columns = Math.min(width, mode === 'ansi' ? 64 : 240), rows = Math.min(body, mode === 'ansi' ? 20 : 100);
  return { width, height, title, toolbar, footer, x: Math.floor((width - columns) / 2),
    y: top + Math.floor((body - rows) / 2), columns, rows };
}

/** Validate a ready result against the requested camera, not just its dimensions.
 * Invalidation callbacks carry no frames, so a late completion cannot select an old camera. */
function matchesFrame(frame: VisualFrame, request: VisualRequest): boolean {
  try {
    if (frame.widthPx !== request.widthPx || frame.heightPx !== request.heightPx) return false;
    const expected = cameraGeometry(frame.view.naturalWidth, frame.view.naturalHeight, request.widthPx, request.heightPx,
      request.zoom, request.centerX, request.centerY);
    return (Object.keys(expected) as (keyof VisualView)[]).every(key =>
      Number.isFinite(frame.view[key]) && Math.abs(frame.view[key] - expected[key]) <= 1e-8 * Math.max(1, Math.abs(expected[key])));
  } catch { return false; }
}

/** A bounded overlay, not an editor replacement or a second terminal renderer. */
export function createVisualViewer(tui: Tui, options: VisualViewerOptions): VisualViewer {
  options.signal?.throwIfAborted();
  const { host, keybindings } = options;
  const source = { ...options.source };
  const title = plain(options.title);
  const painter = options.painter ?? createVisualPainter(tui, {
    enabled: () => options.enabled?.() ?? true, images: options.images,
    fullscreen: () => host.mode === 'fullscreen', transient: true,
  });
  painter.attach(host.terminal);
  let closed = false, dirty = true, scheduled = false;
  let zoom = 1, centerX = 0.5, centerY = 0.5, originalPending = false;
  let natural: { width: number; height: number } | undefined;
  let layout: Layout | undefined, viewport: ReturnType<typeof visualViewport> | undefined;
  let buttons: Button[] = [];
  let drag: { x: number; y: number } | undefined;
  let terminalSize = '', layoutKey = '', requestKey = '', expectedKey: string | undefined;
  let cached: VisualState | undefined;
  let unsubscribe: (() => void) | undefined;
  // Only bounded scalar request signatures, never a history of source/frames.
  const knownKeys = new Map<string, string>();

  function requestRender() {
    if (closed || scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      if (closed || !scheduled) return;
      scheduled = false;
      host.requestRender();
    });
  }
  function invalidate() { if (!closed) dirty = true; }
  function dispose() {
    if (closed) return;
    closed = true;
    scheduled = false;
    drag = undefined;
    cached = undefined;
    knownKeys.clear();
    options.signal?.removeEventListener('abort', close);
    try { unsubscribe?.(); } finally { unsubscribe = undefined; painter.dispose(); }
  }
  function close() { if (!closed) { dispose(); options.done(); } }
  function view(): VisualView | undefined {
    return natural && viewport ? cameraGeometry(natural.width, natural.height, viewport.widthPx, viewport.heightPx, zoom, centerX, centerY) : undefined;
  }
  function camera(nextZoom: number, x = centerX, y = centerY) {
    nextZoom = zoomLimit(nextZoom);
    if (natural && viewport) {
      const next = cameraGeometry(natural.width, natural.height, viewport.widthPx, viewport.heightPx, nextZoom, x, y);
      x = next.centerX; y = next.centerY;
    }
    if (zoom === nextZoom && centerX === x && centerY === y) return;
    zoom = nextZoom; centerX = x; centerY = y;
    dirty = true;
    requestRender();
  }
  function zoomTo(value: number, x = 0.5, y = 0.5) {
    originalPending = false;
    const before = view(), nextZoom = zoomLimit(value);
    if (!before) { camera(nextZoom); return; }
    const px = x * before.widthPx, py = y * before.heightPx;
    const nextScale = before.fit * nextZoom;
    camera(nextZoom, (px - before.x) / (before.naturalWidth * before.scale) - (px - before.widthPx / 2) / (before.naturalWidth * nextScale),
      (py - before.y) / (before.naturalHeight * before.scale) - (py - before.heightPx / 2) / (before.naturalHeight * nextScale));
  }
  function pan(dx: number, dy: number) {
    const current = view();
    if (!current || !layout) return;
    camera(zoom, current.centerX + clamp(dx, -layout.columns, layout.columns) * current.widthPx / layout.columns / (current.naturalWidth * current.scale),
      current.centerY + clamp(dy, -layout.rows, layout.rows) * current.heightPx / layout.rows / (current.naturalHeight * current.scale));
  }
  function action(value: Action) {
    if (value === 'close') close();
    else if (value === 'fit') { originalPending = false; camera(1, 0.5, 0.5); }
    else if (value === 'original') {
      const current = view();
      if (current) zoomTo(1 / current.fit);
      else { originalPending = true; requestRender(); }
    } else zoomTo(zoom * (value === 'in' ? 1.25 : 1 / 1.25));
  }
  function toolbar(width: number): string {
    const choices: Omit<Button, 'x'>[] = [
      { action: 'out', label: '[-]' }, { action: 'in', label: '[+]' }, { action: 'fit', label: '[Fit]' },
      { action: 'original', label: '[1:1]' }, { action: 'close', label: '[Close]' },
    ];
    let selected = choices;
    if (width < 27) {
      selected = [];
      let remaining = width;
      for (const index of [4, 0, 1, 2, 3]) {
        const choice = choices[index], size = choice.label.length + Number(selected.length > 0);
        if (size <= remaining) { selected.push(choice); remaining -= size; }
      }
      if (!selected.length) selected = [{ action: 'close', label: 'q' }];
    }
    let text = '';
    buttons = selected.map(button => {
      if (text) text += ' ';
      const result = { ...button, x: text.length };
      text += button.label;
      return result;
    });
    return text;
  }

  const component: VisualViewer = {
    focused: false,
    invalidate,
    dispose,
    render(inputWidth) {
      scheduled = false;
      if (closed) return [];
      const width = dimension(inputWidth, 4096), height = dimension(host.terminal.rows, 4096);
      if (!width || !height) { painter.clear(); layout = undefined; drag = undefined; return []; }
      const theme = options.theme();
      const mode = !options.images() || options.enabled?.() === false ? 'off' : painter.mode();
      const nextLayout = layoutFor(width, height, mode);
      const nextLayoutKey = JSON.stringify(nextLayout);
      const size = `${host.terminal.columns}:${host.terminal.rows}`;
      if (layoutKey !== nextLayoutKey || size !== terminalSize) {
        drag = undefined;
        painter.clear();
        layoutKey = nextLayoutKey;
        terminalSize = size;
      }
      layout = nextLayout;
      const cell = tui.getCellDimensions();
      const cellWidth = Number.isFinite(cell.widthPx) && cell.widthPx >= 1 ? cell.widthPx : 9;
      const cellHeight = Number.isFinite(cell.heightPx) && cell.heightPx >= 1 ? cell.heightPx : 18;
      viewport = visualViewport(layout.columns, layout.rows, mode === 'ansi' ? 1 : cellWidth, mode === 'ansi' ? 2 : cellHeight);
      const current = view();
      if (current) { centerX = current.centerX; centerY = current.centerY; }
      const request: VisualRequest = { ...source, ...viewport, zoom, centerX, centerY, theme: theme.appearance };
      const requestSignature = [viewport.columns, viewport.rows, viewport.widthPx, viewport.heightPx, zoom, centerX, centerY, theme.appearance].join(':');
      const signature = `${mode}:${requestSignature}`;
      if (signature !== requestKey) {
        painter.clear(); cached = undefined; expectedKey = undefined; dirty = true; requestKey = signature;
      }
      if (mode !== 'off' && dirty) {
        dirty = false;
        try {
          const state = options.request(request);
          const previous = knownKeys.get(state.key);
          const stale = previous !== undefined && previous !== requestSignature || expectedKey !== undefined && expectedKey !== state.key;
          if (stale || state.state === 'ready' && !matchesFrame(state.frame, request)) cached = undefined;
          else {
            knownKeys.set(state.key, requestSignature);
            if (knownKeys.size > 64) {
              const oldest = knownKeys.keys().next().value;
              if (oldest !== undefined) knownKeys.delete(oldest);
            }
            expectedKey = state.key;
            cached = state;
          }
        } catch { cached = { state: 'error', key: '', message: 'Visual unavailable.' }; }
      }
      const lines = Array.from({ length: height }, () => '');
      let status = 'Loading visual';
      if (mode === 'off') status = 'Images off';
      else if (cached?.state === 'error') status = 'Visual unavailable';
      const activeLayout = layout;
      if (mode !== 'off' && cached?.state === 'ready') {
        natural = { width: cached.frame.view.naturalWidth, height: cached.frame.view.naturalHeight };
        if (originalPending) {
          originalPending = false;
          zoomTo(1 / cached.frame.view.fit);
        }
        // An original-size action deferred until geometry arrived needs a new raster.
        const now = view();
        if (now?.zoom === cached.frame.view.zoom && now.centerX === cached.frame.view.centerX && now.centerY === cached.frame.view.centerY) {
          const bitmap = painter.paint(cached.frame, cached.key, activeLayout.columns, activeLayout.rows);
          if (bitmap && painter.mode() === mode) {
            const y = activeLayout.y + Math.floor((activeLayout.rows - bitmap.length) / 2);
            bitmap.slice(0, activeLayout.rows).forEach((line, index) => {
              const columns = tui.visibleWidth(line);
              lines[y + index] = ' '.repeat(activeLayout.x + Math.max(0, Math.floor((activeLayout.columns - columns) / 2))) + tui.truncateToWidth(line, activeLayout.columns, '');
            });
            status = 'Ready';
          } else {
            painter.clear();
            status = 'Preview unavailable';
            if (painter.mode() !== mode) { dirty = true; requestRender(); }
          }
        } else painter.clear();
      } else painter.clear();
      if (status !== 'Ready') {
        // Do not display the source or untrusted backend error/stack text.
        const message = mode === 'off' ? 'Images off (terminal.showImages)' : `${status}…`;
        lines[activeLayout.y + Math.floor(activeLayout.rows / 2)] = ' '.repeat(activeLayout.x) + tui.truncateToWidth(theme.fg('muted', message), activeLayout.columns, '');
      }
      let path = 'Kitty pixels';
      if (mode === 'off') path = 'Images off';
      else if (painter.mode() === 'ansi') path = 'ANSI preview';
      if (layout.title >= 0) lines[layout.title] = theme.fg('accent', theme.bold(`${title || 'Visual viewer'} · ${path}`));
      buttons = [];
      if (layout.toolbar >= 0) lines[layout.toolbar] = theme.fg('accent', toolbar(width));
      if (layout.footer >= 0) {
        const cancel = plain(keybindings.getKeys('tui.select.cancel')[0] ?? 'Esc');
        const scale = `${Number((zoom * 100).toFixed(2))}% fit`;
        const pointer = host.mode === 'fullscreen' ? ' · Ctrl+wheel zoom · drag pan' : '';
        const hints = [
          `${path} · ${scale} · +/- zoom · arrows pan · f fit · 1 1:1 · ${cancel}/q close${pointer}`,
          `${path} · ${scale} · +/- zoom · f fit · q close`, `${path} · q close`, 'q close', 'q',
        ];
        lines[layout.footer] = theme.fg('muted', hints.find(hint => tui.visibleWidth(hint) <= width) ?? 'q');
      }
      const background = (line: string) => theme.bg('toolPendingBg', line), surface = sampleBackground(background);
      return lines.map(line => paintBackground(tui, line, width, background, surface));
    },
    handleInput(data) {
      if (closed) return;
      if (keybindings.matches(data, 'tui.select.cancel') || tui.matchesKey(data, 'escape') || tui.matchesKey(data, 'q')) action('close');
      else if (tui.matchesKey(data, '+') || tui.matchesKey(data, '=')) action('in');
      else if (tui.matchesKey(data, '-')) action('out');
      else if (tui.matchesKey(data, 'f') || tui.matchesKey(data, '0')) action('fit');
      else if (tui.matchesKey(data, '1')) action('original');
      else if (tui.matchesKey(data, 'left')) pan(-(layout?.columns ?? 1) / 10, 0);
      else if (tui.matchesKey(data, 'right')) pan((layout?.columns ?? 1) / 10, 0);
      else if (tui.matchesKey(data, 'up') || keybindings.matches(data, 'tui.select.up')) pan(0, -(layout?.rows ?? 1) / 10);
      else if (tui.matchesKey(data, 'down') || keybindings.matches(data, 'tui.select.down')) pan(0, (layout?.rows ?? 1) / 10);
    },
    handleMouse(event) {
      if (closed || host.mode !== 'fullscreen') return undefined;
      // Always consume the wheel, including at camera bounds and over chrome.
      const handled = { handled: true, render: false };
      if (!layout || terminalSize !== `${host.terminal.columns}:${host.terminal.rows}`) { drag = undefined; return handled; }
      const inside = event.x >= layout.x && event.x < layout.x + layout.columns && event.y >= layout.y && event.y < layout.y + layout.rows;
      if (event.type === 'wheel') {
        const rawDelta = event.wheelDelta;
        const delta = rawDelta !== undefined && Number.isFinite(rawDelta) ? clamp(rawDelta, -12, 12) : 0;
        if (event.ctrl) zoomTo(zoom * 1.25 ** -clamp(delta, -4, 4),
          inside ? (event.x - layout.x + 0.5) / layout.columns : 0.5, inside ? (event.y - layout.y + 0.5) / layout.rows : 0.5);
        else if (event.shift) pan(delta, 0);
        else pan(0, delta);
        return handled;
      }
      if (event.type === 'press' && event.button === 'left') {
        if (inside && Number.isFinite(event.screenX) && Number.isFinite(event.screenY)) {
          drag = { x: event.screenX, y: event.screenY };
          return { ...handled, capture: true, focus: true };
        }
        return { ...handled, focus: true };
      }
      if (event.type === 'drag' && drag) {
        if (Number.isFinite(event.screenX) && Number.isFinite(event.screenY)) {
          pan(drag.x - event.screenX, drag.y - event.screenY);
          drag = { x: event.screenX, y: event.screenY };
        } else drag = undefined;
      } else if (event.type === 'release') drag = undefined;
      else if (event.type === 'click' && event.button === 'left' && event.y === layout.toolbar) {
        const button = buttons.find(button => event.x >= button.x && event.x < button.x + button.label.length);
        if (button) action(button.action);
      }
      return handled;
    },
  };
  unsubscribe = options.subscribe?.(() => { invalidate(); requestRender(); });
  options.signal?.addEventListener('abort', close, { once: true });
  if (options.signal?.aborted) { dispose(); options.signal.throwIfAborted(); }
  return component;
}

/** ctx.ui.custom owns dismissal/focus restoration; never call its overlay handle.hide(). */
export async function showVisualViewer(tui: Tui, ui: ExtensionUIContext, options: ShowVisualViewerOptions): Promise<void> {
  options.signal?.throwIfAborted();
  let mounted = false, pendingClose = false;
  let finish: (() => void) | undefined;
  await ui.custom<void>((host, _theme, keybindings, done) => {
    finish = done;
    return createVisualViewer(tui, { ...options, host, keybindings, theme: () => ui.theme,
      done: () => { if (mounted) done(); else pendingClose = true; } });
  }, { overlay: true, overlayOptions: { width: '100%', maxHeight: '100%', anchor: 'center' },
    onHandle: () => { mounted = true; if (pendingClose) finish?.(); } });
}
