/** A single native undo transaction. All positions are UTF-16 source offsets. */
export interface EditPlan {
  start: number;
  end: number;
  insert: string;
  /** Absolute cursor position in the source AFTER applying this edit. */
  cursor: number;
}

const MAX_SOURCE = 16_384;
const MAX_PAIRS = 32;
const commands: ReadonlyArray<readonly [string, number]> = [
  ['frac', 2], ['sqrt', 1],
  ...('alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda ' +
    'mu nu xi omicron pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega ' +
    'Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega')
    .split(' ').map(name => [name, 0] as const),
];

type Pair = {
  start: number;
  close: number;
  opening: string;
  closing: string;
  through: number;
  /** Only a freshly generated fence has an empty interior containing a newline. */
  emptyGap?: string;
};
type MathDelimiter = '$' | '$$' | '\\(' | '\\[';
type Context = { literal: boolean; math?: MathDelimiter };
type Line = {
  start: number;
  end: number;
  text: string;
  prefix: string;
  lastQuote: number;
  marker?: string;
  digits?: string;
  punctuation?: string;
  spacing?: string;
  task?: string;
  content: number;
};

function lineAt(source: string, cursor: number): Line {
  const start = cursor === 0 ? 0 : source.lastIndexOf('\n', cursor - 1) + 1;
  const next = source.indexOf('\n', cursor);
  return parseLine(source.slice(start, next < 0 ? source.length : next), start);
}

const RAW_TAG_CLOSE = {
  pre: /<\/pre\s*>/i,
  code: /<\/code\s*>/i,
  script: /<\/script\s*>/i,
  style: /<\/style\s*>/i,
  textarea: /<\/textarea\s*>/i,
} as const;
type RawTag = keyof typeof RAW_TAG_CLOSE;

function isRawTag(value: string): value is RawTag {
  return Object.hasOwn(RAW_TAG_CLOSE, value);
}

function parseLine(text: string, start: number): Line {
  let position = 0, lastQuote = -1;
  // Preserve the spelling of indentation and every blockquote level.
  for (; position < text.length;) {
    for (; text[position] === ' ' || text[position] === '\t'; position++) { /* skip leading indent */ }
    if (text[position] !== '>') break;
    lastQuote = position++;
    if (text[position] === ' ' || text[position] === '\t') position++;
  }
  const prefix = text.slice(0, position);
  const match = /^([-+*]|(\d+)([.)]))([ \t]+)/.exec(text.slice(position));
  let task: string | undefined;
  if (match) {
    position += match[0].length;
    const checkbox = /^\[[ xX]\]([ \t]+|$)/.exec(text.slice(position));
    if (checkbox) {
      task = '[ ]' + checkbox[1];
      position += checkbox[0].length;
    }
  }
  return { start, end: start + text.length, text, prefix, lastQuote,
    marker: match?.[1], digits: match?.[2], punctuation: match?.[3], spacing: match?.[4],
    task, content: position };
}

function escaped(source: string, offset: number): boolean {
  let count = 0;
  while (offset > 0 && source[--offset] === '\\') count++;
  return count % 2 === 1;
}

function before(source: string, cursor: number): string {
  if (cursor === 0) return '';
  const last = source.charCodeAt(cursor - 1);
  return source.slice(cursor - (last >= 0xdc00 && last <= 0xdfff ? 2 : 1), cursor);
}

function leftBoundary(source: string, cursor: number): boolean {
  return cursor === 0 || /^[\s([{>,:;!?]$/u.test(before(source, cursor));
}

function rightBoundary(source: string, cursor: number): boolean {
  return cursor === source.length || /^[\s)\]},.:;!?*_`$]$/u.test(source[cursor]);
}

function printable(key: string): boolean {
  return /^[^\p{C}\p{Zl}\p{Zp}]$/u.test(key);
}

function rule(text: string): boolean {
  return /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(text.trim());
}

/** A bounded lexical guard, deliberately not a full Markdown/TeX parser. */
function contextAt(source: string, cursor: number): Context {
  let fence: { character: string; length: number } | undefined;
  let ticks = 0;
  let math: MathDelimiter | undefined;
  let rawTag: RawTag | undefined;
  for (let start = 0; start <= cursor;) {
    const next = source.indexOf('\n', start);
    const end = next < 0 ? source.length : next;
    const line = parseLine(source.slice(start, end), start);
    const current = cursor <= end;
    const body = line.text.slice(line.content);
    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(body);
    let literal = false;
    if (rawTag) {
      literal = true;
      if (RAW_TAG_CLOSE[rawTag].test(line.text)) rawTag = undefined;
    } else if (fence) {
      literal = true;
      if (fenceMatch && fenceMatch[1][0] === fence.character &&
          fenceMatch[1].length >= fence.length && /^[ \t]*$/.test(fenceMatch[2])) fence = undefined;
    } else if (!ticks && !math && fenceMatch) {
      // Even a malformed fence header remains literal rather than inviting edits.
      literal = true;
      fence = { character: fenceMatch[1][0], length: fenceMatch[1].length };
    } else if (!ticks && !math) {
      const tagMatch = /<(pre|code|script|style|textarea)\b/i.exec(body);
      const matchedTag = tagMatch?.[1].toLowerCase();
      if (matchedTag && isRawTag(matchedTag)) {
        literal = true;
        rawTag = RAW_TAG_CLOSE[matchedTag].test(body) ? undefined : matchedTag;
      } else if (line.lastQuote < 0 && !line.marker && /^(?: {4}|\t)/.test(line.text)) {
        literal = true;
      }
    }
    if (!literal) {
      const stop = current ? cursor - start : line.text.length;
      for (let i = 0; i < stop;) {
        const ch = line.text[i];
        if (ticks) {
          if (ch !== '`') { i++; continue; }
          let j = i + 1;
          while (j < stop && line.text[j] === '`') j++;
          if (j - i === ticks) ticks = 0;
          i = j;
        } else if (ch === '\\') {
          const token = line.text.slice(i, i + 2);
          if ((math === '\\(' && token === '\\)') || (math === '\\[' && token === '\\]')) math = undefined;
          else if (!math && (token === '\\(' || token === '\\[')) math = token;
          i += 2; // Other backslash escapes are never delimiter candidates.
        } else if (ch === '`' && !math) {
          let j = i + 1;
          while (j < stop && line.text[j] === '`') j++;
          ticks = j - i;
          i = j;
        } else if (ch === '$') {
          let j = i + 1;
          while (j < stop && line.text[j] === '$') j++;
          const length = j - i;
          if (math === '$' && length === 1 && !/\s/.test(line.text[i - 1] ?? '')) math = undefined;
          else if (math === '$$' && length === 2) math = undefined;
          else if (!math && length === 2) math = '$$';
          else if (!math && length === 1 && leftBoundary(line.text, i) &&
              !/[\s\p{N}$]/u.test(line.text[i + 1] ?? '')) math = '$';
          i = j;
        } else i++;
      }
    }
    if (current) return { literal: literal || ticks > 0, math };
    start = end + 1;
  }
  return { literal: true };
}

function newline(source: string, cursor: number): EditPlan | undefined {
  const line = lineAt(source, cursor);
  if (rule(line.text.slice(line.prefix.length))) return;
  if (line.marker) {
    const spacing = line.spacing ?? '';
    const minimum = line.prefix.length + line.marker.length + (line.task ? spacing.length + 3 : 1);
    if (cursor < line.start + minimum) return;
    // Decimal numbering is exact only within JS's safe integer range. Preserve padding.
    const digits = line.digits;
    const number = digits === undefined ? undefined : Number(digits);
    if (digits !== undefined && number !== undefined && (digits.length > 16 || !Number.isSafeInteger(number))) return;
    if (!line.text.slice(line.content).trim()) {
      const start = line.start + line.prefix.length;
      return { start, end: line.end, insert: '', cursor: start };
    }
    if (cursor < line.start + line.content || (number !== undefined && !Number.isSafeInteger(number + 1))) return;
    const marker = digits === undefined || number === undefined ? line.marker :
      String(number + 1).padStart(digits.length, '0') + line.punctuation;
    const insert = '\n' + line.prefix + marker + line.spacing + (line.task ?? '');
    return { start: cursor, end: cursor, insert, cursor: cursor + insert.length };
  }
  if (line.lastQuote >= 0) {
    if (cursor < line.start + line.lastQuote + 1) return;
    if (!line.text.slice(line.content).trim()) {
      const start = line.start + line.lastQuote;
      return { start, end: line.end, insert: '', cursor: start };
    }
    const insert = '\n' + line.prefix;
    return { start: cursor, end: cursor, insert, cursor: cursor + insert.length };
  }
}

/**
 * Host-neutral typing assistance, not an editor or a completion provider.
 * Call once before each ordinary key with current RAW source. Apply a returned
 * plan as one native transaction, including cursor-only type-through plans.
 * Forward undefined to the host. Do not call for paste/IME batches; reset on
 * editor replacement, submit, undo/redo, navigation or disabling assistance.
 *
 * Only one expected source (<=16 Ki UTF-16) and <=32 owned pairs are retained.
 * Exact source AND cursor agreement is required to retain ownership. A native
 * key is predicted only while pairs exist; mismatches discard all ownership.
 * Identical unseen edits cannot be detected, so lifecycle reset remains the
 * host's responsibility. No existing/pasted delimiter is ever adopted.
 */
export class MarkdownAssist {
  private pairs: Pair[] = [];
  private expected?: { source: string; cursor: number };

  reset(): void {
    this.pairs = [];
    this.expected = undefined;
  }

  plan(source: string, cursor: number, key: string): EditPlan | undefined {
    if (source.length > MAX_SOURCE || !Number.isInteger(cursor) || cursor < 0 || cursor > source.length ||
        /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\ud800-\udfff]/u.test(source) ||
        (cursor > 0 && /[\ud800-\udbff]/.test(source[cursor - 1]) && /[\udc00-\udfff]/.test(source[cursor] ?? '')) ||
        (!printable(key) && !['newline', 'backspace', 'tab'].includes(key))) {
      this.reset();
      return;
    }
    if (this.expected?.source !== source || this.expected.cursor !== cursor) this.reset();
    // Pi slash/shell drafts stay entirely native, including subsequent lines.
    if (/^\s*(?:\/|!(?!\[))/.test(source)) { this.reset(); return; }

    const empty = this.pairs.findLast(pair => pair.through === 0 &&
      cursor === pair.start + pair.opening.length &&
      source.slice(cursor, pair.close) === (pair.emptyGap ?? ''));
    if (empty) {
      if (key === 'backspace') {
        return this.accept(source, { start: empty.start, end: empty.close + empty.closing.length,
          insert: '', cursor: empty.start });
      }
      if ((empty.opening === '*' || empty.opening === '_' || empty.opening === '$' || empty.opening === '`') &&
          key === empty.opening) {
        const opening = key + key;
        return this.accept(source, { start: empty.start, end: empty.close + empty.closing.length,
          insert: opening + opening, cursor: empty.start + 2 },
        [{ start: empty.start, close: empty.start + 2, opening, closing: opening, through: 0 }]);
      }
      if (empty.opening === '``' && key === '`') {
        const line = lineAt(source, cursor);
        const indent = source.slice(line.start, empty.start);
        if (/^ {0,3}$/.test(indent) && /^[ \t]*$/.test(source.slice(empty.close + 2, line.end))) {
          const gap = '\n' + indent;
          return this.accept(source, { start: empty.start, end: empty.close + 2,
            insert: '```' + gap + '```', cursor: empty.start + 3 },
          [{ start: empty.start, close: empty.start + 3 + gap.length,
            opening: '```', closing: '```', through: 0, emptyGap: gap }]);
        }
      }
      // A list marker / literal emphasis or a currency amount is not math/prose
      // to rewrite. Retract only our still-empty synthetic closer on that key.
      if ((/^\*{1,2}$|^_{1,2}$/.test(empty.opening) && /^\p{Zs}$/u.test(key)) ||
          (empty.opening === '$' && /^[\p{Zs}\p{N}.+-]$/u.test(key))) {
        return this.accept(source, { start: empty.close, end: empty.close + empty.closing.length,
          insert: key, cursor: cursor + key.length });
      }
    }
    const closing = this.pairs.findLast(pair => cursor === pair.close + pair.through &&
      key === pair.closing[pair.through]);
    // Backslashes are literal in code spans. The second character of an owned
    // \\) or \\] is intentionally escaped, unlike an ordinary escaped closer.
    if (closing && (!escaped(source, cursor) || closing.opening.startsWith('`') ||
        (closing.through > 0 && closing.closing.startsWith('\\')))) {
      closing.through++;
      if (closing.through === closing.closing.length) this.pairs = this.pairs.filter(pair => pair !== closing);
      return this.accept(source, { start: cursor, end: cursor, insert: '', cursor: cursor + 1 });
    }

    const context = contextAt(source, cursor);
    if (!context.literal) {
      if (key === 'newline' && !context.math) {
        const edit = newline(source, cursor);
        if (edit) return this.accept(source, edit);
      }
      if (key === 'tab' && context.math) {
        const match = /\\([A-Za-z]{1,32})$/.exec(source.slice(0, cursor));
        if (match && !escaped(source, match.index) && !/[A-Za-z{\[]/.test(source[cursor] ?? '')) {
          const candidates = commands.filter(([name]) => name.startsWith(match[1]));
          if (candidates.length === 1) {
            const [name, args] = candidates[0];
            const insert = '\\' + name + '{}'.repeat(args);
            if (insert !== match[0] && this.pairs.length < MAX_PAIRS) {
              const start = match.index;
              const position = start + name.length + 2;
              return this.accept(source, { start, end: cursor, insert,
                cursor: args ? position : start + insert.length }, args ?
                [{ start: position - 1, close: position, opening: '{', closing: '}', through: 0 }] : []);
            }
          }
        }
      }
      if (this.pairs.length < MAX_PAIRS && (rightBoundary(source, cursor) ||
          (context.math && /^\\[)\]]/.test(source.slice(cursor))))) {
        // A single backslash plus ( or [ is an explicit TeX delimiter, not an
        // escaped punctuation pair. Other escapes remain completely native.
        if (!context.math && (key === '(' || key === '[') && source[cursor - 1] === '\\' &&
            !escaped(source, cursor - 1) && leftBoundary(source, cursor - 1)) {
          const closing = key === '(' ? '\\)' : '\\]';
          return this.accept(source, { start: cursor, end: cursor, insert: key + closing, cursor: cursor + 1 },
            [{ start: cursor - 1, close: cursor + 1, opening: '\\' + key, closing, through: 0 }]);
        }
        if (!escaped(source, cursor)) {
          const brackets: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
          const end = brackets[key] ?? (!context.math && ['*', '_', '`', '$'].includes(key) ? key : undefined);
          const owned = this.pairs.some(pair => pair.close === cursor && pair.through === 0);
          if (end && (context.math || leftBoundary(source, cursor)) && (source[cursor] !== end || owned)) {
            return this.accept(source, { start: cursor, end: cursor, insert: key + end, cursor: cursor + key.length },
              [{ start: cursor, close: cursor + key.length, opening: key, closing: end, through: 0 }]);
          }
        }
      }
    }
    this.native(source, cursor, key, context);
  }

  private accept(source: string, edit: EditPlan, added: Pair[] = []): EditPlan | undefined {
    const length = source.length + edit.insert.length - (edit.end - edit.start);
    if (length > MAX_SOURCE) { this.reset(); return; }
    const delta = length - source.length;
    const intersects = (start: number, end: number) => edit.start === edit.end
      ? edit.start > start && edit.start < end
      : edit.start < end && edit.end > start;
    this.pairs = this.pairs.filter(pair => !intersects(pair.start, pair.start + pair.opening.length) &&
      !intersects(pair.close, pair.close + pair.closing.length)).map(pair => ({ ...pair,
      start: pair.start >= edit.end ? pair.start + delta : pair.start,
      close: pair.close >= edit.end ? pair.close + delta : pair.close,
    }));
    this.pairs.push(...added);
    this.expected = this.pairs.length ? {
      source: source.slice(0, edit.start) + edit.insert + source.slice(edit.end), cursor: edit.cursor,
    } : undefined;
    return edit;
  }

  private native(source: string, cursor: number, key: string, context: Context): void {
    if (!this.pairs.length) return;
    if (printable(key) || key === 'newline') {
      // An unpaired opener (including at the depth bound), mismatched closer,
      // or manual code-span delimiter makes corresponding ownership ambiguous.
      const structural = !context.literal && !escaped(source, cursor) &&
        (!context.math || !['*', '_', '`'].includes(key));
      if (structural) this.pairs = this.pairs.filter(pair => key !== '`' &&
        !(key !== '\\' && (pair.opening.includes(key) || pair.closing.includes(key))));
      const insert = key === 'newline' ? '\n' : key;
      this.accept(source, { start: cursor, end: cursor, insert, cursor: cursor + insert.length });
    } else if (key === 'backspace' && /^[\x20-\x7e]$/.test(source[cursor - 1] ?? '')) {
      // Predict only unambiguous ASCII deletion. The native editor owns Unicode
      // grapheme deletion, indentation, shortcuts, completion and tab handling.
      this.accept(source, { start: cursor - 1, end: cursor, insert: '', cursor: cursor - 1 });
    } else this.reset();
  }
}
