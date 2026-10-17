import xterm from '@xterm/headless';

export function terminal(columns, rows = 30) {
  return new xterm.Terminal({ cols: Math.max(1, columns), rows: Math.max(1, rows),
    allowProposedApi: true, scrollback: 0, logLevel: 'off' });
}
export const writeTerminal = (term, ansi) => new Promise(resolve => term.write(ansi, resolve));

/** Consume actual ANSI, rather than inferring colors from strings or widths. */
export async function renderedCells(lines, columns) {
  const term = terminal(columns, lines.length + 1);
  try {
    await writeTerminal(term, '\x1b[?7l' + lines.map(line => line + '\x1b[0m').join('\r\n'));
    return lines.map((_, y) => Array.from({ length: columns }, (_, x) => {
      const cell = term.buffer.active.getLine(y).getCell(x);
      return {
        text: cell.getChars(), width: cell.getWidth(),
        bg: cell.getBgColor(), bgDefault: cell.isBgDefault(), bgRGB: cell.isBgRGB(),
        fg: cell.getFgColor(), fgDefault: cell.isFgDefault(), fgRGB: cell.isFgRGB(),
        bold: Boolean(cell.isBold()), italic: Boolean(cell.isItalic()), underline: Boolean(cell.isUnderline()),
        strikethrough: Boolean(cell.isStrikethrough()),
      };
    }));
  } finally { term.dispose(); }
}
