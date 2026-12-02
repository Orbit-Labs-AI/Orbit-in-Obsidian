type Tui = Pick<typeof import('@earendil-works/pi-tui'), 'visibleWidth' | 'truncateToWidth'>;
export type Background = (text: string) => string;
export interface Surface { sample: string; code?: string; rgb?: [number, number, number] }

// Keep OSC/DCS/APC payloads opaque, including OSC 8 links. Only actual SGRs
// participate in background composition; RGB zero/49 operands are not resets.
const SGRS = /\x1b\[[\d;:]*m/g;
const SGR = /^\x1b\[([\d;:]*)m$/;
const SENTINEL = '\0pi-rich-background\0';
export const imageLine = (line: string) => /\x1b_G|\x1b\]1337;File=/.test(line);

/** undefined: untouched; null: reset; string: explicit background set. */
function backgroundChange(sequence: string): string | null | undefined {
  const match = SGR.exec(sequence);
  if (!match) return undefined;
  const parameters = match[1].split(';');
  let change: string | null | undefined;
  for (let i = 0; i < parameters.length; i++) {
    const pieces = parameters[i].split(':');
    const code = Number(pieces[0]);
    if (code === 0 || code === 49) change = null;
    else if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) change = `\x1b[${code}m`;
    else if (code === 38 || code === 48 || code === 58) {
      if (pieces.length > 1) {
        if (code === 48 && ['2', '5'].includes(pieces[1])) change = `\x1b[${parameters[i]}m`;
        continue;
      }
      const mode = Number(parameters[i + 1]);
      let count = 0;
      if (mode === 5) count = 2;
      else if (mode === 2) count = parameters[i + 2] === '' ? 5 : 4;
      if (count && i + count < parameters.length) {
        if (code === 48) change = `\x1b[${parameters.slice(i, i + count + 1).join(';')}m`;
        i += count;
      }
    }
  }
  return change;
}

function rgb(code?: string): Surface['rgb'] {
  if (!code) return undefined;
  const match = /^\x1b\[48;2;(\d+);(\d+);(\d+)m$/.exec(code) ??
    /^\x1b\[48:2:(?:\d*:)?(\d+):(\d+):(\d+)m$/.exec(code);
  if (match) return [Number(match[1]), Number(match[2]), Number(match[3])];
  const indexed = /^\x1b\[48[;:]5[;:](\d+)m$/.exec(code);
  const index = indexed ? Number(indexed[1]) : -1;
  // The first sixteen entries can be customized by the terminal; do not guess
  // their RGB values. The extended cube/grayscale use the host's 256-color map.
  if (index >= 232 && index <= 255) return [8 + (index - 232) * 10, 8 + (index - 232) * 10, 8 + (index - 232) * 10];
  if (index >= 16 && index < 232) {
    const value = index - 16, levels = [0, 95, 135, 175, 215, 255];
    return [levels[Math.floor(value / 36)], levels[Math.floor(value / 6) % 6], levels[value % 6]];
  }
  return undefined;
}

export function sampleBackground(background?: Background): Surface | undefined {
  if (!background) return undefined;
  const sample = background(SENTINEL);
  const index = sample.indexOf(SENTINEL);
  if (index < 0 || sample.includes(SENTINEL, index + SENTINEL.length)) return { sample };
  const prefix = sample.slice(0, index);
  const suffix = sample.slice(index + SENTINEL.length);
  // An opaque callback can transform content or move the cursor. Do not infer
  // a paint scope from it. Standard theme.bg/style wrappers contain only SGRs.
  if (prefix.replace(SGRS, '') || suffix.replace(SGRS, '')) return { sample };
  let code: string | null | undefined;
  for (const sequence of prefix.match(SGRS) ?? []) {
    const change = backgroundChange(sequence);
    if (change !== undefined) code = change;
  }
  return { sample, code: code ?? undefined, rgb: rgb(code ?? undefined) };
}

export function restoreBackground(text: string, code: string): string {
  const chunks: string[] = [];
  let copied = 0;
  // A linear scan also handles unterminated control strings without regex
  // backtracking over every embedded ESC. Never inject SGRs into OSC payloads.
  for (let i = 0; i < text.length;) {
    const escape = text.indexOf('\x1b', i);
    if (escape < 0) break;
    const kind = text[escape + 1];
    if (kind && ']PX^_'.includes(kind)) {
      for (i = escape + 2; i < text.length; i++) {
        if (kind === ']' && text[i] === '\x07') { i++; break; }
        if (text[i] === '\x1b' && text[i + 1] === '\\') { i += 2; break; }
      }
    } else if (kind === '[') {
      i = escape + 2;
      while (i < text.length && text.charCodeAt(i) >= 0x20 && text.charCodeAt(i) <= 0x3f) i++;
      if (i < text.length && text.charCodeAt(i) >= 0x40 && text.charCodeAt(i) <= 0x7e) {
        i++;
        if (backgroundChange(text.slice(escape, i)) === null) {
          chunks.push(text.slice(copied, i), code);
          copied = i;
        }
      }
    } else i = escape + 1;
  }
  return chunks.length ? chunks.join('') + text.slice(copied) : text;
}

/** Paint full-width text rows, preserving inner colors and closing our scope. */
export function paintBackground(tui: Tui, line: string, width: number, background: Background, surface = sampleBackground(background)): string {
  if (imageLine(line)) return line;
  const clipped = tui.visibleWidth(line) > width ? tui.truncateToWidth(line, Math.max(0, width), '') : line;
  const padded = clipped + ' '.repeat(Math.max(0, width - tui.visibleWidth(clipped)));
  return background(surface?.code ? restoreBackground(padded, surface.code) : padded);
}

interface Painted { input: readonly string[]; output: string[]; sample: string; width: number }
export function backgroundRows(tui: Tui) {
  const cache = new WeakMap<WeakKey, Painted>();
  return (owner: WeakKey, lines: readonly string[], width: number, background?: Background, surface = sampleBackground(background)): readonly string[] => {
    if (!background || !surface?.code || !lines.length) return lines;
    // Native image reservations are structural empty strings, not blank text.
    const previous = cache.get(owner);
    if (previous?.sample === surface.sample && previous.width === width &&
      (previous.input === lines || (previous.input.length === lines.length && previous.input.every((line, i) => line === lines[i])))) return previous.output;
    const images = lines.some(imageLine);
    const output = lines.map(line => images && (line === '' || imageLine(line)) ? line : paintBackground(tui, line, width, background, surface));
    cache.set(owner, { input: lines, output, sample: surface.sample, width });
    return output;
  };
}

/** Pi 1.3.0 scoped compatibility hooks. Never mutate native cached line arrays. */
export function installSurfaces(tui: typeof import('@earendil-works/pi-tui'), enabled: () => boolean) {
  // SAFETY: Box.prototype.render is verified by the Pi TUI runtime adapter; structural cast exposes the private prototype method.
  const boxes = tui.Box.prototype as unknown as { render(this: WeakKey, width: number): readonly string[] };
  // SAFETY: Text.prototype.render is verified by the Pi TUI runtime adapter; structural cast exposes the private prototype method.
  const texts = tui.Text.prototype as unknown as { render(this: WeakKey, width: number): readonly string[] };
  const originalBox = boxes.render;
  const originalText = texts.render;
  const paintRows = backgroundRows(tui);
  const textSamples = new WeakMap<WeakKey, string | undefined>();
  let current: Surface | undefined;
  let depth = 0;
  let disposed = false;

  function boxRender(this: WeakKey, width: number): readonly string[] {
    if (disposed || !enabled()) return originalBox.call(this, width);
    // SAFETY: boxRender is installed on Box.prototype, whose instances hold the private optional bgFn field.
    const box = this as unknown as { bgFn?: Background };
    const surface = sampleBackground(box.bgFn);
    const previous = current;
    if (surface?.code) current = surface;
    depth++;
    try {
      const lines = originalBox.call(this, width);
      // Native Box already pads image reservations. Do not make that layout
      // less safe, and never put our own raster/image-protocol rows in a Box.
      return lines.some(imageLine) ? lines : paintRows(this, lines, width, box.bgFn, surface);
    } finally { depth--; current = previous; }
  }
  function textRender(this: WeakKey, width: number): readonly string[] {
    if (disposed || !enabled()) return originalText.call(this, width);
    // SAFETY: textRender is installed on Text.prototype, whose instances provide customBgFn and invalidate().
    const text = this as unknown as { customBgFn?: Background; invalidate(): void };
    const surface = sampleBackground(text.customBgFn);
    if (textSamples.has(this) && textSamples.get(this) !== surface?.sample) text.invalidate();
    textSamples.set(this, surface?.sample);
    return paintRows(this, originalText.call(this, width), width, text.customBgFn, surface);
  }
  boxes.render = boxRender;
  texts.render = textRender;
  return {
    get current() { return current; },
    get depth() { return depth; },
    paintRows,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (boxes.render === boxRender) boxes.render = originalBox;
      if (texts.render === textRender) texts.render = originalText;
    },
  };
}
