import { Marked } from 'marked';
import { draftImageLines } from './draft.ts';

export interface EditorBlock {
  first: number;
  last: number;
  start: number;
  end: number;
  source: string;
  renderSource?: string;
  literal: boolean;
}

// Only block boundaries are needed here. The existing Pi Markdown component
// remains the renderer, including its inline LaTeX and literal-code rules.
const parser = new Marked({ extensions: [{
  name: 'editorMath', level: 'block',
  start(source: string) {
    const match = /(?:^|\n) {0,3}(?:\$\$|\\\[)/.exec(source);
    if (!match) return undefined;
    return match.index + (match[0].startsWith('\n') ? 1 : 0);
  },
  tokenizer(source: string) {
    const opening = /^ {0,3}(\$\$|\\\[)/.exec(source);
    if (!opening) return;
    const close = opening[1] === '$$' ? '$$' : '\\]';
    for (let offset = source.indexOf(close, opening[0].length); offset >= 0;
      offset = source.indexOf(close, offset + close.length)) {
      let slashes = 0;
      for (let p = offset - 1; p >= 0 && source[p] === '\\'; p--) slashes++;
      const tail = /^[ \t]*(?:\n|$)/.exec(source.slice(offset + close.length));
      if (slashes % 2 === 0 && tail) return { type: 'editorMath', raw: source.slice(0, offset + close.length + tail[0].length), pending: false };
    }
    return { type: 'editorMath', raw: source, pending: true };
  },
}] });

export function lineOffsets(lines: readonly string[]): number[] {
  let offset = 0;
  return lines.map(line => { const start = offset; offset += line.length + 1; return start; });
}

export function sourcePosition(lines: readonly string[], offset: number): { line: number; col: number } {
  for (let line = 0; line < lines.length; line++) {
    if (offset <= lines[line].length || line === lines.length - 1) return { line, col: Math.min(offset, lines[line].length) };
    offset -= lines[line].length + 1;
  }
  return { line: 0, col: 0 };
}

/** Whole, source-backed blocks. Unknown boundaries fall back to literal rows. */
export function editorBlocks(source: string): EditorBlock[] | undefined {
  if (source.length > 16_384 || /^\s*(?:\/[\w-]+(?:\s|$)|!(?!\[))/.test(source)) return;
  const lines = source.split('\n'), starts = lineOffsets(lines);
  const images = [...draftImageLines(source).keys()];
  const blocks: EditorBlock[] = [], definitions: string[] = [];
  let offset = 0, nextLine = 0;
  const add = (first: number, last: number, literal: boolean, gap = false) => {
    if (first > last) return;
    const start = starts[first], end = starts[last] + lines[last].length, text = source.slice(start, end);
    blocks.push({ first, last, start, end, source: text, literal });
    // Marked consumes definitions into its link table, not output tokens. Keep
    // those exact omitted spans as rendering context; never rebuild file URLs.
    if (gap && text.trim()) definitions.push(text);
  };
  for (const token of parser.lexer(source)) {
    const found = source.indexOf(token.raw, offset);
    if (found < 0) return;
    offset = found + token.raw.length;
    if (token.type === 'space') continue;
    const raw = token.raw.replace(/\n+$/, '');
    const first = sourcePosition(lines, found).line;
    const last = sourcePosition(lines, found + raw.length).line;
    if (starts[first] !== found || found + raw.length !== starts[last] + lines[last].length || first < nextLine) return;
    add(nextLine, first - 1, true, true);
    if (token.type === 'def') definitions.push(raw);
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(raw)?.[1];
    const closingFence = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[last])?.[1];
    const closed = !fence || (raw.split('\n').length > 1 && Boolean(closingFence && closingFence[0] === fence[0] && closingFence.length >= fence.length));
    const plain = token.type === 'paragraph' && (token.tokens ?? []).every(part => part.type === 'text') &&
      !/\$|\\[([]/.test(raw) && !images.some(line => line >= first && line <= last);
    add(first, last, plain || token.type === 'html' || token.type === 'def' ||
      token.type === 'editorMath' && Boolean(token.pending) || token.type === 'code' && !closed);
    nextLine = last + 1;
    if (blocks.length > 128) return;
  }
  add(nextLine, lines.length - 1, true, true);
  if (blocks.length > 128) return;
  if (definitions.length) for (const block of blocks) if (!block.literal) {
    block.renderSource = `${block.source}\n\n${definitions.join('\n\n')}`;
  }
  return blocks;
}
