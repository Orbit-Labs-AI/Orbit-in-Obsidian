import { KittyTransport, placeholderSupport, type SequenceSink } from './kitty.ts';
import { usableProtocol } from './terminal.ts';
import { renderThumbnail, type Thumbnail } from './thumbnails.ts';
import type { VisualFrame } from './visual-types.ts';

type Tui = typeof import('@earendil-works/pi-tui');
type TerminalWriter = { write(text: string): void };
export type VisualPaintMode = 'kitty' | 'ansi' | 'off';

export interface VisualPainterOptions {
  enabled(): boolean;
  /** Pi's terminal.showImages preference, not protocol detection. */
  images(): boolean;
  fullscreen(): boolean;
  /** Optional capability probe; usableProtocol still gates this path. */
  placeholders?(): boolean;
  /** Test/embedding sink, replaced by the existing host writer on attach(). */
  sequence?: SequenceSink;
  /** A viewer replaces its single frame; inline painters retain every placement. */
  transient?: boolean;
}

export interface VisualPainter {
  mode(): VisualPaintMode;
  paint(frame: VisualFrame, key: string, columns: number, rows: number): string[] | undefined;
  clear(): void;
  attach(terminal: TerminalWriter): void;
  detach?(): void;
  dispose(): void;
}

/** Fit the entire thumbnail, never crop or upscale its already bounded pixels. */
function fitThumbnail(thumb: Thumbnail, columns: number, rows: number): Thumbnail | undefined {
  const { widthPx: width, heightPx: height, pixels } = thumb;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || width > 64 || height < 1 || height > 40 ||
      thumb.columns !== width || thumb.rows !== Math.ceil(height / 2) ||
      !(pixels instanceof Uint8Array) || pixels.length !== width * height * 4) return undefined;
  const scale = Math.min(1, columns / width, rows * 2 / height);
  if (scale === 1) return thumb;
  const widthPx = Math.max(1, Math.floor(width * scale)), heightPx = Math.max(1, Math.floor(height * scale));
  const output = new Uint8Array(widthPx * heightPx * 4);
  for (let y = 0; y < heightPx; y++) for (let x = 0; x < widthPx; x++) {
    const sx = Math.min(width - 1, Math.floor((x + 0.5) * width / widthPx));
    const sy = Math.min(height - 1, Math.floor((y + 0.5) * height / heightPx));
    output.set(pixels.subarray((sy * width + sx) * 4, (sy * width + sx) * 4 + 4), (y * widthPx + x) * 4);
  }
  return { columns: widthPx, rows: Math.ceil(heightPx / 2), widthPx, heightPx, pixels: output };
}

/** Independent ownership: no transcript, input or math placements are touched. */
export function createVisualPainter(tui: Tui, options: VisualPainterOptions): VisualPainter {
  let disposed = false;
  // After a transport refusal, use ANSI for this painter's remaining lifetime.
  // This avoids repeated failed uploads/relayout loops and never evicts inline IDs.
  let refused = false;
  let active: { key: string; data: string; columns: number; rows: number } | undefined;
  let hadPixels = false;
  const capability = (): VisualPaintMode => {
    if (disposed || !options.enabled() || !options.images()) return 'off';
    const protocol = tui.getCapabilities().images;
    return protocol === 'kitty' && usableProtocol(protocol, options.fullscreen()) &&
      (options.placeholders?.() ?? placeholderSupport(process.env, protocol)) ? 'kitty' : 'ansi';
  };
  const transport = new KittyTransport({ enabled: () => capability() === 'kitty' && !refused, write: options.sequence });
  const clear = () => { transport.reset(); active = undefined; hadPixels = false; };
  const mode = (): VisualPaintMode => {
    const result = capability();
    if (result !== 'kitty' && hadPixels) clear();
    return result === 'kitty' && refused ? 'ansi' : result;
  };
  return {
    mode,
    paint(frame, key, columns, rows) {
      const path = mode();
      if (path === 'off' || !Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) || columns < 1 || rows < 1) return undefined;
      if (path === 'kitty') {
        if (options.transient && active && (active.key !== key || active.data !== frame.data || active.columns !== columns || active.rows !== rows)) clear();
        // Include the bytes as well as the caller's cache key: reusing a key must
        // not silently display the old raster. KittyTransport retains only hashes.
        const id = transport.id(`${key}\0${columns}x${rows}\0${frame.data}`);
        if (transport.transmit(id, frame.data, columns, rows)) {
          hadPixels = true;
          if (options.transient) active = { key, data: frame.data, columns, rows };
          return transport.placeholders(id, columns, rows);
        }
        refused = true;
      }
      const thumbnail = fitThumbnail(frame.thumbnail, Math.min(64, columns), Math.min(20, rows));
      if (!thumbnail) return undefined;
      const colors = tui.getTerminalColorMode();
      const lines = renderThumbnail(thumbnail, {
        foreground: (r, g, b) => tui.foregroundAnsi(tui.rgbColor(r, g, b), colors),
        background: (r, g, b) => tui.backgroundAnsi(tui.rgbColor(r, g, b), colors),
      });
      return lines.length ? lines : undefined;
    },
    clear,
    attach(terminal) { if (!disposed) transport.attach(terminal); },
    detach() { transport.detachTerminal(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      active = undefined;
      hadPixels = false;
      transport.dispose();
    },
  };
}
