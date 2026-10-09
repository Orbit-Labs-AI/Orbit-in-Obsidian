import { chunkText } from './util.mjs';

const MAX_DISPLAY_CHARS = 48000;
const TRUNCATED = '（微信显示已截短，完整结果保存在本机会话中。）';
const LONG_CODE_LINE = '代码中的超长单行已分段展示；请使用原文件或附件复制执行，勿直接拼接这些片段。';
const LONG_LITERAL = '某条链接、路径或代码过长，已分段展示；复制时请使用原文件或附件。';
const bytes = value => Buffer.byteLength(value);
const fenceStart = line => /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line);

// Preserve inline literals before interpreting prose markup. Match closing
// backtick runs by length, including a single backtick inside a double span.
function inlineParts(text) {
  const parts = []; let start = 0, index = 0;
  while (index < text.length) {
    if (text[index] === '\\') { index += 2; continue; }
    if (text[index] !== '`') { index++; continue; }
    const opening = /^`+/.exec(text.slice(index))[0], runs = /`+/g;
    runs.lastIndex = index + opening.length;
    let closing;
    while ((closing = runs.exec(text)) && closing[0].length !== opening.length) {}
    if (!closing) { index += opening.length; continue; }
    if (index > start) parts.push({ text: text.slice(start, index), literal: false });
    const end = closing.index + closing[0].length;
    parts.push({ text: text.slice(index, end), literal: true }); index = end; start = end;
  }
  if (start < text.length) parts.push({ text: text.slice(start), literal: false });
  return parts;
}
function inlineText(text) {
  return inlineParts(text).map(part => part.literal ? part.text : part.text
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s]+)\)/g, '$1：$2')
    .split(/(https?:\/\/[^\s<>]+)/g).map(value => /^https?:\/\//.test(value) ? value : value.replace(/\*\*([^*\n]+)\*\*/g, '$1')).join('')).join('');
}

function proseLine(line) {
  // Literal standalone commands and paths should not become Markdown lists.
  if (/^\s*(?:\/|[A-Za-z]:\\|https?:\/\/)/.test(line)) return line;
  return inlineText(line.replace(/^\s{0,3}#{1,6}\s+/, '').replace(/^(\s*)[-*+]\s+/, '$1• ')
    .replace(/^(\s*)(\d{1,6})[.)]\s+/, '$1$2）'));
}

function tableCells(line) {
  const cells = []; let cell = '', ticks = '', separators = 0;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '\\' && !ticks && i + 1 < line.length) { cell += char + line[++i]; continue; }
    if (char === '`') {
      const run = /^`+/.exec(line.slice(i))[0];
      if (!ticks) ticks = run; else if (ticks === run) ticks = '';
      cell += run; i += run.length - 1; continue;
    }
    if (char === '|' && !ticks) { cells.push(cell.trim()); cell = ''; separators++; }
    else cell += char;
  }
  cells.push(cell.trim());
  if (line.trimStart().startsWith('|')) cells.shift();
  if (line.trimEnd().endsWith('|') && !ticks && cells.at(-1) === '') cells.pop();
  return separators && cells.length >= 2 ? cells : null;
}

function cellText(text) {
  // Unescape Markdown table delimiters, never pipes inside inline code.
  return inlineParts(inlineText(text)).map(part => part.literal ? part.text : part.text.replace(/\\\|/g, '|')).join('');
}

function blocksFor(value) {
  // Normalize physical newline conventions, not literal backslash-n sequences.
  // Unicode separators inside fenced literals remain untouched.
  const lines = String(value ?? '').replace(/\r\n?/g, '\n').split('\n'), blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const opening = fenceStart(lines[i]);
    if (opening && (opening[2][0] !== '`' || !opening[3].includes('`'))) {
      const marker = opening[2], closing = new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}[ \\t]*$`);
      const body = [], open = lines[i];
      while (++i < lines.length && !closing.test(lines[i])) body.push(lines[i]);
      blocks.push({ kind: 'code', open, close: i < lines.length ? lines[i] : opening[1] + marker, lines: body });
      continue;
    }
    const headers = tableCells(lines[i]), alignment = i + 1 < lines.length && tableCells(lines[i + 1]);
    if (headers && alignment?.length === headers.length && alignment.every(cell => /^:?-{3,}:?$/.test(cell))) {
      i++; let row = 0;
      while (i + 1 < lines.length) {
        if (fenceStart(lines[i + 1])) break;
        const cells = tableCells(lines[i + 1]);
        if (!cells) break;
        i++; row++;
        const fields = Array.from({ length: Math.max(headers.length, cells.length) }, (_, n) =>
          `${cellText(headers[n] || `列 ${n + 1}`)}：${cellText(cells[n] || '')}`);
        blocks.push({ kind: 'prose', text: [`条目 ${row}`, ...fields].join('\n\n') });
      }
      if (!row) blocks.push({ kind: 'prose', text: headers.map(cellText).join(' · ') });
      continue;
    }
    for (const line of lines[i].split(/[\u2028\u2029]/)) {
      if (!line.trim() || /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) continue;
      blocks.push({ kind: 'prose', text: proseLine(line) });
    }
  }
  return blocks;
}

const codeText = block => [block.open, ...block.lines, block.close].join('\n');
const blockText = block => block.kind === 'code' ? codeText(block) : block.text;

// Single LF is a soft break in some text/Markdown views. Use actual blank
// paragraphs for prose, not HTML, trailing-space tricks or invisible glyphs.
// Fence contents stay literal; even plain-text clients retain readable code.
export function wechatText(value) { return blocksFor(value).map(blockText).join('\n\n'); }

function splitProse(text, budget) {
  const standaloneLiteral = !text.includes('\n') && /^\s*(?:\/|[A-Za-z]:\\)/.test(text);
  const tokens = standaloneLiteral ? [{ text, atomic: true }] : inlineParts(text).flatMap(part => part.literal ? [{ text: part.text, atomic: true }] :
    part.text.split(/(https?:\/\/[^\s<>]+)/g).filter(Boolean).map(value => ({ text: value, atomic: /^https?:\/\//.test(value) })));
  const pieces = []; let current = '', splitLiteral = false;
  const flush = () => { if (current) pieces.push(current); current = ''; };
  for (const token of tokens) {
    if (token.atomic && bytes(token.text) > budget) splitLiteral = true;
    const parts = bytes(token.text) <= budget ? [token.text] : chunkText(token.text, budget);
    for (const part of parts) {
      if (bytes(current + part) > budget) flush();
      current += part;
    }
  }
  flush();
  return splitLiteral ? [LONG_LITERAL, ...pieces] : pieces;
}

function splitCode(block, budget) {
  const room = budget - bytes(block.open + '\n\n' + block.close);
  if (room < 64 || bytes(block.open) + bytes(block.close) > 256) {
    // Pathological fence/info lines cannot fit safely. Refuse to turn the body
    // into prose (which could hide or modify copyable code) or exceed the limit.
    return ['代码块的围栏或语言标记过长，无法安全展示；请使用原文件或附件。'];
  }
  const pieces = [], lines = [];
  let used = 0, splitLine = false;
  const flush = () => {
    if (!lines.length) return;
    pieces.push(codeText({ ...block, lines: [...lines] })); lines.length = 0; used = 0;
  };
  for (const line of block.lines) {
    if (bytes(line) > room) {
      flush(); splitLine = true;
      for (const fragment of chunkText(line, room)) pieces.push(codeText({ ...block, lines: [fragment] }));
    } else {
      const size = bytes(line) + (lines.length ? 1 : 0);
      if (used + size > room) flush();
      used += bytes(line) + (lines.length ? 1 : 0); lines.push(line);
    }
  }
  flush();
  if (!pieces.length) pieces.push(codeText({ ...block, lines: [] }));
  return splitLine ? [LONG_CODE_LINE, ...pieces] : pieces;
}

export function replyChunks(text, { heading = '', maxBytes = 2800 } = {}) {
  // Bound the complete wire text, including repeated identity, counters and
  // reopened code fences. Never split a surrogate pair or a UTF-8 code point.
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 256 || typeof heading !== 'string' || /[\r\n]/.test(heading)) throw new Error('Invalid reply framing');
  const budget = maxBytes - bytes(heading) - 80;
  if (budget < 160) throw new Error('Reply heading is too long');
  const chars = [...String(text ?? '')], truncated = chars.length > MAX_DISPLAY_CHARS;
  const blocks = blocksFor(truncated ? chars.slice(0, MAX_DISPLAY_CHARS).join('') : text);
  if (truncated) blocks.push({ kind: 'prose', text: TRUNCATED });
  if (!blocks.length) blocks.push({ kind: 'prose', text: '没有可显示的文字。' });
  const pieces = []; let current = '';
  const flush = () => { if (current) pieces.push(current); current = ''; };
  const add = content => {
    if (current && bytes(current + '\n\n' + content) > budget) flush();
    current = current ? current + '\n\n' + content : content;
  };
  for (const block of blocks) {
    const content = blockText(block);
    if (bytes(content) <= budget) add(content);
    else {
      flush();
      const chunks = block.kind === 'code' ? splitCode(block, budget) : splitProse(content, budget);
      for (let i = 0; i < chunks.length; i++) {
        // Only prose framing blank lines may be removed at message boundaries.
        const chunk = block.kind === 'code' ? chunks[i] : chunks[i].replace(/^\n+|\n+$/g, '');
        if (!chunk) continue;
        add(chunk); if (i < chunks.length - 1) flush();
      }
    }
  }
  flush();
  return pieces.map((piece, index) => {
    const label = [heading, pieces.length > 1 ? `${index + 1}/${pieces.length}` : ''].filter(Boolean).join(' · ');
    if (pieces.length === 1 && heading && piece.startsWith(`任务 ${heading} `)) return piece;
    return label ? `${label}\n\n${piece}` : piece;
  });
}
