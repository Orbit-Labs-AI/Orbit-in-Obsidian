import { createHash, randomBytes } from 'node:crypto';

// Kitty's Unicode-placeholder mechanism lets a raster image occupy ordinary
// terminal cells: the cells scroll, wrap, clip and repaint exactly like text.
// The image itself is transmitted out of band, because Pi's Markdown renderer
// treats any line containing a graphics APC as an opaque image line and skips
// wrapping and background painting for it.
//
// Protocol reference:
// https://sw.kovidgoyal.net/kitty/graphics-protocol/#unicode-placeholders

const PLACEHOLDER = String.fromCodePoint(0x10_ee_ee);
const MAX_PLACEHOLDER_DIMENSION = 297;
const CHUNK_SIZE = 4096;

// Kitty's canonical row/column diacritic table (Unicode combining class 230).
// Data transcribed from kitty's rowcolumn-diacritics.txt; the same canonical
// table is used by the MIT-licensed pi-math extension.
const DIACRITIC_CODE_POINTS = [
  0x305, 0x30d, 0x30e, 0x310, 0x312, 0x33d, 0x33e, 0x33f, 0x346, 0x34a, 0x34b, 0x34c,
  0x350, 0x351, 0x352, 0x357, 0x35b, 0x363, 0x364, 0x365, 0x366, 0x367, 0x368, 0x369,
  0x36a, 0x36b, 0x36c, 0x36d, 0x36e, 0x36f, 0x483, 0x484, 0x485, 0x486, 0x487, 0x592,
  0x593, 0x594, 0x595, 0x597, 0x598, 0x599, 0x59c, 0x59d, 0x59e, 0x59f, 0x5a0, 0x5a1,
  0x5a8, 0x5a9, 0x5ab, 0x5ac, 0x5af, 0x5c4, 0x610, 0x611, 0x612, 0x613, 0x614, 0x615,
  0x616, 0x617, 0x657, 0x658, 0x659, 0x65a, 0x65b, 0x65d, 0x65e, 0x6d6, 0x6d7, 0x6d8,
  0x6d9, 0x6da, 0x6db, 0x6dc, 0x6df, 0x6e0, 0x6e1, 0x6e2, 0x6e4, 0x6e7, 0x6e8, 0x6eb,
  0x6ec, 0x730, 0x732, 0x733, 0x735, 0x736, 0x73a, 0x73d, 0x73f, 0x740, 0x741, 0x743,
  0x745, 0x747, 0x749, 0x74a, 0x7eb, 0x7ec, 0x7ed, 0x7ee, 0x7ef, 0x7f0, 0x7f1, 0x7f3,
  0x816, 0x817, 0x818, 0x819, 0x81b, 0x81c, 0x81d, 0x81e, 0x81f, 0x820, 0x821, 0x822,
  0x823, 0x825, 0x826, 0x827, 0x829, 0x82a, 0x82b, 0x82c, 0x82d, 0x951, 0x953, 0x954,
  0xf82, 0xf83, 0xf86, 0xf87, 0x135d, 0x135e, 0x135f, 0x17dd, 0x193a, 0x1a17, 0x1a75, 0x1a76,
  0x1a77, 0x1a78, 0x1a79, 0x1a7a, 0x1a7b, 0x1a7c, 0x1b6b, 0x1b6d, 0x1b6e, 0x1b6f, 0x1b70, 0x1b71,
  0x1b72, 0x1b73, 0x1cd0, 0x1cd1, 0x1cd2, 0x1cda, 0x1cdb, 0x1ce0, 0x1dc0, 0x1dc1, 0x1dc3, 0x1dc4,
  0x1dc5, 0x1dc6, 0x1dc7, 0x1dc8, 0x1dc9, 0x1dcb, 0x1dcc, 0x1dd1, 0x1dd2, 0x1dd3, 0x1dd4, 0x1dd5,
  0x1dd6, 0x1dd7, 0x1dd8, 0x1dd9, 0x1dda, 0x1ddb, 0x1ddc, 0x1ddd, 0x1dde, 0x1ddf, 0x1de0, 0x1de1,
  0x1de2, 0x1de3, 0x1de4, 0x1de5, 0x1de6, 0x1dfe, 0x20d0, 0x20d1, 0x20d4, 0x20d5, 0x20d6, 0x20d7,
  0x20db, 0x20dc, 0x20e1, 0x20e7, 0x20e9, 0x20f0, 0x2cef, 0x2cf0, 0x2cf1, 0x2de0, 0x2de1, 0x2de2,
  0x2de3, 0x2de4, 0x2de5, 0x2de6, 0x2de7, 0x2de8, 0x2de9, 0x2dea, 0x2deb, 0x2dec, 0x2ded, 0x2dee,
  0x2def, 0x2df0, 0x2df1, 0x2df2, 0x2df3, 0x2df4, 0x2df5, 0x2df6, 0x2df7, 0x2df8, 0x2df9, 0x2dfa,
  0x2dfb, 0x2dfc, 0x2dfd, 0x2dfe, 0x2dff, 0xa66f, 0xa67c, 0xa67d, 0xa6f0, 0xa6f1, 0xa8e0, 0xa8e1,
  0xa8e2, 0xa8e3, 0xa8e4, 0xa8e5, 0xa8e6, 0xa8e7, 0xa8e8, 0xa8e9, 0xa8ea, 0xa8eb, 0xa8ec, 0xa8ed,
  0xa8ee, 0xa8ef, 0xa8f0, 0xa8f1, 0xaab0, 0xaab2, 0xaab3, 0xaab7, 0xaab8, 0xaabe, 0xaabf, 0xaac1,
  0xfe20, 0xfe21, 0xfe22, 0xfe23, 0xfe24, 0xfe25, 0xfe26, 0x10a0f, 0x10a38, 0x1d185, 0x1d186, 0x1d187,
  0x1d188, 0x1d189, 0x1d1aa, 0x1d1ab, 0x1d1ac, 0x1d1ad, 0x1d242, 0x1d243, 0x1d244,
];

const DIACRITICS = DIACRITIC_CODE_POINTS.map(codePoint => String.fromCodePoint(codePoint));

export type SequenceSink = (text: string) => void;

export interface KittyTransportOptions {
  /** True only for a direct Kitty/Ghostty TUI: Pi disables images under tmux. */
  enabled(): boolean;
  /** Zero-width graphics escape sink. Never called for ordinary text. */
  write?: SequenceSink;
}

interface Placement {
  data: string;
  columns: number;
  rows: number;
  pixels: number;
  sent: boolean;
}

type TerminalWriter = { write(text: string): void };
const MAX_IMAGES = 128;
const MAX_BYTES = 16_000_000;
const MAX_PIXELS = 32_000_000;

/**
 * Bounded, deterministic Kitty virtual-image transport.
 *
 * Image IDs are derived from the formula geometry, so a repaint or a streamed
 * delta reuses byte-identical placeholder cells. Transmissions are deduplicated
 * until the terminal surface changes or the extension is disposed.
 */
export class KittyTransport {
  private readonly placements = new Map<number, Placement>();
  private readonly pending = new Set<number>();
  private readonly keys = new Map<number, string>();
  private readonly namespace = randomBytes(8);
  private write: SequenceSink;
  private detach?: () => void;
  private readonly enabled: () => boolean;
  private bytes = 0;
  private pixels = 0;
  private disposed = false;
  private scheduled = false;
  private epoch = 0;

  constructor(options: KittyTransportOptions) {
    this.enabled = options.enabled;
    this.write = options.write ?? (text => {
      if (!process.stdout.isTTY) return;
      try { process.stdout.write(text); } catch { /* A closing terminal must not break shutdown. */ }
    });
  }

  static supportedDimension(columns: number, rows: number): boolean {
    return Number.isSafeInteger(columns) && Number.isSafeInteger(rows) &&
      columns > 0 && rows > 0 && columns <= MAX_PLACEHOLDER_DIMENSION &&
      rows <= MAX_PLACEHOLDER_DIMENSION;
  }

  private static rgb(id: number): string {
    return `${(id >> 16) & 0xff};${(id >> 8) & 0xff};${id & 0xff}`;
  }

  /** Stable within this transport, salted against other renderers; no source retained. */
  id(key: string): number {
    const digest = createHash('sha256').update(this.namespace).update(key).digest();
    const ownerKey = digest.toString('hex');
    let id = digest.readUInt32BE(0) || 1;
    for (let probe = 0; probe < 64; probe++) {
      const owner = this.keys.get(id);
      if (owner === ownerKey) return id;
      if (owner === undefined) {
        if (this.keys.size >= 4096) return 0;
        this.keys.set(id, ownerKey);
        return id;
      }
      id = (id % 0xffff_ffff) + 1;
    }
    return 0; // Never alias somebody else's image on exhaustion.
  }

  /** Observe the existing host writer, not stdout or a second terminal renderer. */
  attach(terminal: TerminalWriter): void {
    this.detach?.();
    const original = terminal.write;
    const previousSink = this.write;
    this.write = text => original.call(terminal, text);
    const observe = (text: string) => this.observe(text);
    function write(this: TerminalWriter, text: string) {
      original.call(this, text);
      observe(text);
    }
    terminal.write = write;
    this.detach = () => {
      if (terminal.write === write) terminal.write = original;
      this.write = previousSink;
      this.detach = undefined;
    };
  }

  /** Restore the owned writer wrapper before another transport reattaches. */
  detachTerminal(): void { this.detach?.(); }

  private observe(text: string): void {
    if (this.disposed) return;
    // Pi may clear at unchanged dimensions (external editor, Ctrl+Z, forced
    // redraw). Re-upload after its frame, including cached Markdown rows.
    if (/\x1b\[(?:2J|\?1049[hl])|\x1b_Ga=d,d=A[,\x1b]/.test(text)) {
      for (const placement of this.placements.values()) placement.sent = false;
    }
    if (text.includes(PLACEHOLDER)) {
      for (const [id, placement] of this.placements) if (!placement.sent) this.pending.add(id);
      this.schedule();
    }
  }

  /**
   * Queue one image. Transmission is deferred to the next microtask, after
   * Pi's current frame has been written: a fullscreen full redraw begins with
   * a delete-all-images command, so sending during render would be erased.
   */
  transmit(id: number, base64Data: string, columns: number, rows: number): boolean {
    if (this.disposed || !this.enabled() || !Number.isSafeInteger(id) || id < 1 || id > 0xffff_ffff ||
        !KittyTransport.supportedDimension(columns, rows)) return false;
    const known = this.placements.get(id);
    if (known) {
      if (known.columns !== columns || known.rows !== rows) return false;
      if (!known.sent) { this.pending.add(id); this.schedule(); }
      return true;
    }
    if (typeof base64Data !== 'string' || !base64Data || base64Data.length > 2_666_668 ||
        base64Data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64Data)) return false;
    const head = Buffer.from(base64Data.slice(0, 44), 'base64');
    if (head.length < 24 || !head.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
        head.readUInt32BE(8) !== 13 || head.subarray(12, 16).toString() !== 'IHDR') return false;
    const width = head.readUInt32BE(16);
    const height = head.readUInt32BE(20);
    const pixels = width * height;
    if (!width || !height || width > 4096 || height > 4096 || pixels > 4_000_000) return false;
    // Refuse new placements instead of evicting rasters still referenced by
    // cached/offscreen placeholder cells. /reload resets this bounded budget.
    if (this.placements.size >= MAX_IMAGES || this.bytes + base64Data.length > MAX_BYTES ||
        this.pixels + pixels > MAX_PIXELS) return false;
    this.placements.set(id, { data: base64Data, columns, rows, pixels, sent: false });
    this.bytes += base64Data.length;
    this.pixels += pixels;
    this.pending.add(id);
    this.schedule();
    return true;
  }

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    const epoch = this.epoch;
    queueMicrotask(() => {
      if (this.disposed || epoch !== this.epoch) return;
      this.scheduled = false;
      const ids = [...this.pending];
      this.pending.clear();
      if (!this.enabled()) return;
      for (const id of ids) {
        const entry = this.placements.get(id);
        if (entry && !entry.sent) this.send(id, entry);
      }
    });
  }

  private send(id: number, entry: Placement): void {
    const { data: base64Data, columns, rows } = entry;
    const params = [
      'a=T', 'f=100', 'q=2', 'U=1', 'C=1', `i=${id}`,
      `c=${columns}`, `r=${rows}`,
    ];
    const chunks: string[] = [];
    for (let offset = 0; offset < base64Data.length; offset += CHUNK_SIZE) {
      const chunk = base64Data.slice(offset, offset + CHUNK_SIZE);
      const last = offset + CHUNK_SIZE >= base64Data.length;
      if (offset === 0) chunks.push(`\x1b_G${params.join(',')},m=${last ? 0 : 1};${chunk}\x1b\\`);
      else chunks.push(`\x1b_Gm=${last ? 0 : 1},q=2;${chunk}\x1b\\`);
    }
    try {
      this.write(chunks.join(''));
      entry.sent = true;
    } catch { /* A closing terminal must not break rendering or shutdown. */ }
  }

  /** One or more rows of ordinary text cells that display the image. */
  placeholders(id: number, columns: number, rows: number): string[] | undefined {
    if (this.disposed || !Number.isSafeInteger(id) || id < 1 || id > 0xffff_ffff ||
        !KittyTransport.supportedDimension(columns, rows)) return undefined;
    const fg = KittyTransport.rgb(id);
    return Array.from({ length: rows }, (_, row) => {
      // Exactly one virtual placement per image: no SGR 58 needed. Pi 1.3.0
      // misinterprets its RGB operands when wrapping/slicing ANSI text.
      let line = `\x1b[38;2;${fg}m`;
      for (let column = 0; column < columns; column++) {
        line += `${PLACEHOLDER}${DIACRITICS[row]}${DIACRITICS[column]}${DIACRITICS[id >>> 24]}`;
      }
      return line + '\x1b[39m';
    });
  }

  /** Drop queued work and delete terminal-side images before a re-layout. */
  reset(): void {
    this.epoch++;
    this.scheduled = false;
    this.pending.clear();
    if (this.placements.size) {
      try { this.write([...this.placements.keys()].map(id => `\x1b_Ga=d,d=I,i=${id},q=2\x1b\\`).join('')); }
      catch { /* The terminal may already be closed. */ }
    }
    this.placements.clear();
    this.keys.clear();
    this.bytes = 0;
    this.pixels = 0;
  }

  status(): { images: number; bytes: number } {
    return { images: this.placements.size, bytes: this.bytes };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
    this.detach?.();
  }
}

/** True for terminals that implement Kitty's Unicode virtual placements. */
export function placeholderSupport(
  env: NodeJS.ProcessEnv = process.env,
  images: 'kitty' | 'iterm2' | null | undefined,
): boolean {
  if (images !== 'kitty') return false;
  const term = (env.TERM ?? '').toLowerCase();
  if (env.TMUX || term.startsWith('tmux') || term.startsWith('screen')) return false;
  const program = (env.TERM_PROGRAM ?? '').toLowerCase();
  return Boolean(
    env.KITTY_WINDOW_ID ||
    program === 'kitty' ||
    program === 'ghostty' ||
    program === 'rex' ||
    env.GHOSTTY_RESOURCES_DIR ||
    term.includes('xterm-kitty') ||
    term.includes('ghostty') ||
    term.includes('xterm-rex'),
  );
}
