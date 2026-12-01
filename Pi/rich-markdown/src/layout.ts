import type { MarkdownTheme } from '@earendil-works/pi-tui';

type Tui = Pick<typeof import('@earendil-works/pi-tui'), 'visibleWidth' | 'sliceByColumn' | 'truncateToWidth' | 'wrapTextWithAnsi'>;
export interface Token {
  type: string; raw: string; text?: string; depth?: number; lang?: string; pending?: boolean; href?: string; escaped?: boolean;
  tokens?: Token[]; items?: ListItem[]; ordered?: boolean; start?: number | string; loose?: boolean;
  header?: Cell[]; rows?: Cell[][]; align?: Array<'left' | 'center' | 'right' | null>;
}
interface ListItem { raw: string; task?: boolean; checked?: boolean; tokens: Token[] }
interface Cell { text: string; tokens?: Token[] }
export interface Paint {
  border: (text: string) => string;
  background: (text: string) => string;
}
const RESET = '\x1b[0m';

/** Column wrapping, not prose wrapping: never discard code indentation or spaces. */
export function literalLines(tui: Tui, line: string, width: number): string[] {
  width = Math.max(1, width);
  const total = tui.visibleWidth(line);
  if (total <= width) return [line];
  const result: string[] = [];
  for (let offset = 0; offset < total;) {
    let part = tui.sliceByColumn(line, offset, width, true);
    let consumed = tui.visibleWidth(part);
    if (!consumed) {
      part = tui.sliceByColumn(line, offset, width, false);
      consumed = Math.max(1, tui.visibleWidth(part));
      part = tui.truncateToWidth(part, width, '');
    }
    result.push(part + RESET);
    offset += consumed;
  }
  return result;
}

export function heading(tui: Tui, theme: MarkdownTheme, level: number, title: string[], width: number): string[] {
  const titles = [...title];
  while (titles.length && !tui.visibleWidth(titles.at(-1) ?? '')) titles.pop();
  const desired = ['', '', '▌ ', '  ▸ ', '    · ', '      › '][level - 1] ?? '';
  let prefix = '';
  if (width >= 12) prefix = desired;
  else if (level >= 3 && width >= 5) prefix = '› ';
  const indent = ' '.repeat(tui.visibleWidth(prefix));
  const lines = titles.flatMap(line => tui.wrapTextWithAnsi(line, Math.max(1, width - indent.length)))
    .map((line, index) => theme.heading(index === 0 ? prefix : indent) + line);
  if (level <= 2 && width >= 4) {
    lines.push(theme.heading((level === 1 ? '═' : '─').repeat(Math.min(width, 80))));
  }
  return lines;
}

/** Fully framed text blocks. Pixel-image reservation rows must never pass here. */
export function panel(tui: Tui, width: number, label: string, content: string[], paint: Paint,
  options: { center?: boolean; breathingRoom?: boolean } = {}): string[] {
  if (width < 8) return content.flatMap(line => literalLines(tui, line, width));
  const inner = width - 4;
  const wrapped = content.flatMap(line => literalLines(tui, line, inner));
  const blockWidth = Math.max(0, ...wrapped.map(line => tui.visibleWidth(line)));
  const left = options.center ? Math.floor(Math.max(0, inner - blockWidth) / 2) : 0;
  const name = tui.truncateToWidth(label, Math.max(0, width - 6), '…');
  const top = `╭─ ${name} ${'─'.repeat(Math.max(0, width - tui.visibleWidth(name) - 5))}╮`;
  const row = (line: string) => {
    const text = ' '.repeat(left) + line;
    const padding = ' '.repeat(Math.max(0, inner - tui.visibleWidth(text)));
    return paint.border('│') + paint.background(' ' + text + RESET + padding + ' ') + paint.border('│');
  };
  const blank = paint.border('│') + paint.background(' '.repeat(width - 2)) + paint.border('│');
  return [paint.border(top), ...(options.breathingRoom ? [blank] : []),
    ...wrapped.map(row), ...(options.breathingRoom ? [blank] : []), paint.border('╰' + '─'.repeat(width - 2) + '╯')];
}

export function list(tui: Tui, token: Token, width: number, theme: MarkdownTheme,
  render: (token: Token, width: number) => string[], preserve: boolean, depth = 0, baseIndent = 0): string[] {
  const lines: string[] = [];
  const items = token.items ?? [];
  const start = typeof token.start === 'number' ? token.start : 1;
  items.forEach((item, index) => {
    const indent = ' '.repeat(Math.min(baseIndent, Math.max(0, width - 5)));
    const original = /^(?: {0,3})(\d{1,9}[.)]|[-+*])(?:[ \t]+|$)/.exec(item.raw)?.[1];
    let bullet: string;
    if (preserve && original) bullet = original;
    else if (token.ordered) bullet = `${start + index}.`;
    else bullet = ['•', '◦', '▪'][depth % 3];
    let marker: string;
    if (item.task && !preserve) marker = item.checked ? '☑' : '☐';
    else if (item.task) marker = `${bullet} [${item.checked ? 'x' : ' '}]`;
    else marker = bullet;
    const prefix = indent + theme.listBullet(marker + ' ');
    const prefixWidth = tui.visibleWidth(prefix);
    const available = Math.max(1, width - prefixWidth);
    const continuation = ' '.repeat(prefixWidth);
    let started = false;
    for (const child of item.tokens) {
      if (child.type === 'list') {
        if (!started) { lines.push(prefix); started = true; }
        lines.push(...list(tui, child, width, theme, render, preserve, depth + 1, prefixWidth));
        continue;
      }
      for (const line of render(child, available)) {
        for (const part of literalLines(tui, line, available)) {
          lines.push((started ? continuation : prefix) + part);
          started = true;
        }
      }
    }
    if (!started) lines.push(prefix);
    if (token.loose && index < items.length - 1) lines.push('');
  });
  return lines;
}

export function table(tui: Tui, token: Token, width: number, theme: MarkdownTheme,
  inline: (tokens: Token[]) => string): string[] {
  const header = token.header ?? [];
  const count = header.length;
  if (!count) return [];
  const data = [header, ...(token.rows ?? [])].map(row => header.map((_, column) => inline(row[column]?.tokens ?? [])));
  const budget = width - 3 * count - 1;
  if (budget < count * 2) {
    // A narrow viewport should show structured records, not raw Markdown pipes.
    const records = data.length > 1 ? data.slice(1) : [new Array<string>(count).fill('')];
    return records.flatMap((row, index) => [
      ...(index ? [''] : []),
      ...row.flatMap((cell, column) => tui.wrapTextWithAnsi(`${theme.bold(data[0][column])}: ${cell}`, Math.max(1, width))),
    ]);
  }
  const natural = header.map((_, column) => Math.max(2, ...data.map(row => tui.visibleWidth(row[column]))));
  const widths = new Array<number>(count).fill(2);
  let remaining = budget - count * 2;
  while (remaining > 0) {
    let grew = false;
    for (let column = 0; column < count && remaining > 0; column++) {
      if (widths[column] < natural[column]) { widths[column]++; remaining--; grew = true; }
    }
    if (!grew) break;
  }
  const border = (left: string, middle: string, right: string) =>
    theme.codeBlockBorder(left + widths.map(size => '─'.repeat(size + 2)).join(middle) + right);
  const result = [border('╭', '┬', '╮')];
  data.forEach((row, rowIndex) => {
    const cells = row.map((value, column) => tui.wrapTextWithAnsi(value, widths[column]));
    const height = Math.max(...cells.map(cell => cell.length));
    for (let line = 0; line < height; line++) {
      const pieces = cells.map((cell, column) => {
        const value = tui.truncateToWidth(cell[line] ?? '', widths[column], '');
        const spare = Math.max(0, widths[column] - tui.visibleWidth(value));
        const alignment = token.align?.[column];
        let left = 0;
        if (alignment === 'right') left = spare;
        else if (alignment === 'center') left = Math.floor(spare / 2);
        return ' ' + ' '.repeat(left) + (rowIndex === 0 ? theme.bold(value) : value) + RESET + ' '.repeat(spare - left) + ' ';
      });
      result.push(theme.codeBlockBorder('│') + pieces.join(theme.codeBlockBorder('│')) + theme.codeBlockBorder('│'));
    }
    if (rowIndex === 0) result.push(border('├', '┼', '┤'));
  });
  result.push(border('╰', '┴', '╯'));
  return result;
}
