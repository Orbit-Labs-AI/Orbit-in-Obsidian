/** Straight-alpha, downsampled RGBA. One pixel column is one terminal column;
 * two pixel rows form one terminal row. An odd final pixel row is not padded. */
export interface Thumbnail {
  columns: number;
  rows: number;
  widthPx: number;
  heightPx: number;
  pixels: Uint8Array;
}

type RGB = [number, number, number];
type Colors = {
  foreground: (r: number, g: number, b: number) => string;
  background: (r: number, g: number, b: number) => string;
};

const RESET_FG = '\x1b[39m';
const RESET_BG = '\x1b[49m';

/** Ordinary ANSI text, never terminal image-protocol/reservation rows.
 * Zero alpha inherits the surrounding surface, even when a canvas is supplied.
 * Without a known canvas, partial alpha uses its unassociated RGB: ANSI cannot
 * blend with an unknown terminal background. With a canvas, blend in sRGB. */
export function renderThumbnail(thumbnail: Thumbnail, colors: Colors, canvas?: RGB): string[] {
  const { widthPx: width, heightPx: height, columns, rows, pixels } = thumbnail;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || width > 64 || height < 1 || height > 40 ||
      columns !== width || rows !== Math.ceil(height / 2) || !(pixels instanceof Uint8Array) || pixels.length !== width * height * 4) return [];

  const pixel = (x: number, y: number): number | null => {
    if (y >= height) return null;
    const offset = (y * width + x) * 4;
    const alpha = pixels[offset + 3];
    if (alpha === 0) return null;
    const channel = (index: number) => canvas && alpha < 255 ?
      Math.round((pixels[offset + index] * alpha + canvas[index] * (255 - alpha)) / 255) : pixels[offset + index];
    return (channel(0) << 16) | (channel(1) << 8) | channel(2);
  };
  const rgb = (value: number): RGB => [value >>> 16, (value >>> 8) & 255, value & 255];
  const lines: string[] = [];
  for (let y = 0; y < height; y += 2) {
    let line = '';
    let foreground: number | undefined;
    let background: number | null | undefined;
    const setForeground = (value: number) => {
      if (foreground !== value) { line += colors.foreground(...rgb(value)); foreground = value; }
    };
    const setBackground = (value: number | null) => {
      if (background !== value) { line += value === null ? RESET_BG : colors.background(...rgb(value)); background = value; }
    };
    for (let x = 0; x < width; x++) {
      const top = pixel(x, y);
      const bottom = pixel(x, y + 1);
      if (top === null) {
        if (bottom === null) {
          setBackground(null);
          line += ' ';
        } else {
          setForeground(bottom);
          setBackground(null);
          line += '▄';
        }
      } else {
        setForeground(top);
        setBackground(bottom);
        line += '▀';
      }
    }
    // The caller's surface compositor can restore these to its own colors.
    lines.push(line + RESET_FG + RESET_BG);
  }
  return lines;
}
