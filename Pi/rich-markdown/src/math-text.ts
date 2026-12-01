import { createHash } from 'node:crypto';
import katex from 'katex';
import { DOMParser, type Element, type Node } from '@xmldom/xmldom';

export interface TextMathLayout {
  lines: string[];
  width: number;
  /** Zero-based row of the mathematical baseline (the bar in a fraction). */
  baseline: number;
}

type Role = 'atom' | 'binary' | 'unary' | 'open' | 'close' | 'punct' | 'space' | 'operator' | 'fraction';
type Box = TextMathLayout & {
  left: Role;
  right: Role;
  /** Only simple mathematical tokens, never text, spacing, or nested scripts. */
  flat?: string;
  fence?: string;
  limits?: boolean;
  application?: boolean;
  functionName?: string;
};

const MATHML = 'http://www.w3.org/1998/Math/MathML';
const MAX_SOURCE = 2048;
const MAX_MARKUP = 65_536;
const MAX_NODES = 1024;
const MAX_DEPTH = 48;
const MAX_WIDTH = 256;
const MAX_HEIGHT = 64;
const MAX_AREA = 8192;
const MAX_WORK = 131_072;
const CACHE_ENTRIES = 128;
const CACHE_BYTES = 512 * 1024;
const LARGE_OPERATORS = new Set(Array.from('∑∏∐⋃⋂⨆⨄⋁⋀∫∬∭∮∯∰⨌'));
const OPEN = new Set(Array.from('([{⟨⌊⌈'));
const CLOSE = new Set(Array.from(')]}⟩⌋⌉'));
const URL = /(?:[a-z][a-z\d+.-]*:\/\/|(?:mailto|tel|data|javascript|vbscript|file):|www\.)/iu;
const URI_TEXT = /[a-z][a-z\d+.-]*:\S/iu;
// Terminal controls, bidi/zero-width formatting, isolated surrogates and private glyphs.
const UNSAFE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}]/u;
const SOURCE_UNSAFE = /[\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u;
const SUPERS = new Map(Array.from('0123456789+-−=()in′', (c, i) => [c, Array.from('⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁼⁽⁾ⁱⁿ′')[i]]));
const SUBS = new Map(Array.from('0123456789+-−=()aehijklmnoprstuvx', (c, i) => [c, Array.from('₀₁₂₃₄₅₆₇₈₉₊₋₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ')[i]]));

function fail(): never { throw new Error('Unsupported text math'); }

/** This is a resource/metadata screen, NOT a TeX parser. KaTeX owns parsing. */
function preflight(source: string): boolean {
  if (!source.trim() || SOURCE_UNSAFE.test(source) || URL.test(source)) return false;
  // KaTeX's public MathML sometimes omits these declarations altogether (e.g.
  // mathit/mathnormal, notag, arraystretch, or an explicit row-break size).
  // Explicit dimension commands can also be silently clamped by maxSize;
  // accept named spaces (quad, thinspace, etc.), not arbitrary TeX dimensions.
  // Reject these at source as well as rejecting unsupported MathML metadata.
  const lost = /^(?:math(?:bb|bf|bfit|cal|frak|it|normal|rm|scr|sf|sfit|tt)|text(?:bf|it|md|normal|rm|sc|sf|sl|tt|up)|bm|boldsymbol|boldmath|unboldmath|rm|bf|it|sf|tt|cal|frak|em|emph|tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|tag|notag|nonumber|label|ref|eqref|arraystretch|arraycolsep|hspace|hskip|kern|mkern|mskip|href|url|includegraphics|html.*|class|style|cssId|char|unicode|csname|endcsname|message|errmessage|show|typeout)$/u;
  if (/\\\\\s*\[/u.test(source)) return false;
  // Macro definitions/internal expansion primitives and font aliases are
  // rejected below: public MathML can omit the directives they expand to.
  let braces = 0;
  let commands = 0;
  let structural = 0;
  let chain = 0;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '\\') {
      const command = /^[a-zA-Z@]+/u.exec(source.slice(i + 1))?.[0];
      if (++commands > 128 || ++chain > 24) return false;
      if (command) {
        if (lost.test(command) || command.includes('@') ||
          /^(?:[gex]?def|newcommand|renewcommand|providecommand|let|futurelet|expandafter|noexpand|TextOrMath|cr|newline)$/u.test(command) ||
          /^var(?:Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Upsilon|Phi|Psi|Omega)$/u.test(command)) return false;
        // An intentionally conservative total bound also limits unbraced
        // command nesting, which a brace-only screen cannot see.
        if (/^(?:[dtc]?frac|sqrt|root|left|begin|bgroup|begingroup|def|gdef|edef|xdef|newcommand|renewcommand)$/u.test(command) && ++structural > 32) return false;
        i += command.length;
      } else i++; // Escaped braces/percent and \\ are not grouping tokens.
    } else if (char === '{') {
      if (++braces > 24) return false;
    } else if (char === '}') {
      if (--braces < 0) return false;
      chain = 0;
    } else if (char === '%') return false; // No comment-dependent preflight interpretation.
    else if (!/\s/u.test(char)) chain = 0;
  }
  return braces === 0;
}

function attrs(node: Element, allowed: Record<string, string | RegExp> = {}): void {
  for (let i = 0; i < node.attributes.length; i++) {
    const attr = node.attributes.item(i);
    if (!attr || !Object.hasOwn(allowed, attr.name)) fail();
    const rule = allowed[attr.name];
    if (typeof rule === 'string' ? attr.value !== rule : !rule.test(attr.value)) fail();
  }
}

function children(node: Element): Element[] {
  const result: Element[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1) result.push(child as Element);
    else if (child.nodeType !== 3 || child.nodeValue?.trim()) fail();
  }
  return result;
}

function text(node: Element): string {
  let result = '';
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== 3) fail();
    result += child.nodeValue ?? '';
  }
  return result;
}

/** Parse only KaTeX's public output; unexpected schemas fail closed. */
function expression(markup: string, source: string): Element {
  if (markup.length > MAX_MARKUP || /<!|<\?/u.test(markup)) fail();
  // Throw even on warnings: xmldom must neither repair a partial tree nor log.
  const document = new DOMParser({ onError: fail }).parseFromString(markup, 'application/xml');
  let count = 0;
  const visit = (node: Node, depth: number): void => {
    if (++count > MAX_NODES || depth > MAX_DEPTH) fail();
    if (node.nodeType !== 1 && node.nodeType !== 3 && node.nodeType !== 9) fail();
    for (let child = node.firstChild; child; child = child.nextSibling) visit(child, depth + 1);
  };
  visit(document, 0);
  let root = document.documentElement;
  if (!root) fail();
  for (let child = document.firstChild; child; child = child.nextSibling) {
    if (child !== root && (child.nodeType !== 3 || child.nodeValue?.trim())) fail();
  }
  // A bare <math> or the public, unstyled KaTeX wrapper is sufficient. No
  // version sniffing, HTML rendering, or undocumented parse/AST APIs are used.
  if (root.tagName === 'span') {
    if (root.namespaceURI && root.namespaceURI !== 'http://www.w3.org/1999/xhtml') fail();
    attrs(root, { class: 'katex' });
    if (root.getAttribute('class') !== 'katex') fail();
    const nested = children(root);
    if (nested.length !== 1) fail();
    root = nested[0];
  }
  if (root.tagName !== 'math' || root.namespaceURI !== MATHML) fail();
  attrs(root, { xmlns: MATHML, display: 'block' });
  if (root.getAttribute('display') !== 'block') fail();
  const math = children(root);
  if (math.length !== 1 || math[0].tagName !== 'semantics') fail();
  const semantics = math[0];
  attrs(semantics);
  const body = children(semantics);
  if (body.length !== 2 || body[1].tagName !== 'annotation') fail();
  attrs(body[1], { encoding: 'application/x-tex' });
  if (body[1].getAttribute('encoding') !== 'application/x-tex' || text(body[1]) !== source.replace(/\r\n?/gu, '\n')) fail();
  const namespace = (node: Element): void => {
    if (node.namespaceURI !== MATHML || node.prefix) fail();
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 1) namespace(child as Element);
    }
  };
  namespace(root);
  return body[0];
}

class Layout {
  private work = 0;
  private readonly visibleWidth: (text: string) => number;
  constructor(visibleWidth: (text: string) => number) {
    this.visibleWidth = visibleWidth;
    // All drawing primitives must occupy exactly one cell on this host.
    for (const char of ' ─┌│√⎛⎜⎝⎞⎟⎠⎡⎢⎣⎤⎥⎦⎧⎪⎨⎩⎫⎬⎭║⌊⌋⌈⌉') {
      if (visibleWidth(char) !== 1) fail();
    }
  }

  private measure(value: string): number {
    if (UNSAFE.test(value) || /\p{M}/u.test(value) || URL.test(value) || URI_TEXT.test(value)) fail();
    const width = this.visibleWidth(value);
    if (!Number.isSafeInteger(width) || width < 0 || width > MAX_WIDTH || (value && width === 0)) fail();
    return width;
  }

  private dimensions(width: number, height: number): void {
    if (width > MAX_WIDTH || height > MAX_HEIGHT || width * height > MAX_AREA) fail();
  }

  private box(lines: string[], baseline: number, meta: Partial<Box> = {}): Box {
    const width = Math.max(0, ...lines.map(line => this.measure(line)));
    this.dimensions(width, lines.length);
    this.work += Math.max(1, width) * lines.length;
    if (this.work > MAX_WORK || !lines.length || baseline < 0 || baseline >= lines.length) fail();
    const padded = lines.map(line => line + ' '.repeat(width - this.measure(line)));
    if (padded.some(line => this.measure(line) !== width)) fail();
    return { left: 'atom', right: 'atom', ...meta, width, baseline, lines: padded };
  }

  private literal(value: string, meta: Partial<Box> = {}): Box { return this.box([value], 0, meta); }

  private pad(box: Box, width: number, align = 'center'): Box {
    const remaining = width - box.width;
    if (remaining < 0) fail();
    let left: number;
    if (align === 'left') left = 0;
    else if (align === 'right') left = remaining;
    else left = Math.floor(remaining / 2);
    const result = this.box(box.lines.map(line => ' '.repeat(left) + line + ' '.repeat(remaining - left)), box.baseline, box);
    if (result.width !== width) fail();
    return result;
  }

  private horizontal(boxes: Box[]): Box {
    if (!boxes.length) return this.literal('', { flat: '' });
    const baseline = Math.max(...boxes.map(box => box.baseline));
    const height = baseline + 1 + Math.max(...boxes.map(box => box.lines.length - box.baseline - 1));
    const width = boxes.reduce((sum, box) => sum + box.width, 0);
    this.dimensions(width, height);
    const result = this.box(Array.from({ length: height }, (_, y) => boxes.map(box =>
      box.lines[y - baseline + box.baseline] ?? ' '.repeat(box.width)).join('')), baseline);
    // Adjacent Unicode runs must not fuse into a different-width grapheme and
    // shift a stem, script or cell. Fall back instead of guessing at geometry.
    if (result.width !== width) fail();
    return result;
  }

  private stretch(box: Box, height: number, baseline: number): Box {
    if (height === 1) return box;
    const forms: Record<string, string[]> = {
      '(': ['⎛', '⎜', '⎝'], ')': ['⎞', '⎟', '⎠'],
      '[': ['⎡', '⎢', '⎣'], ']': ['⎤', '⎥', '⎦'],
      '{': ['⎧', '⎪', '⎩', '⎨'], '}': ['⎫', '⎪', '⎭', '⎬'],
      '|': ['│', '│', '│'], '∣': ['│', '│', '│'],
      '‖': ['║', '║', '║'], '∥': ['║', '║', '║'],
      '⌊': ['│', '│', '⌊'], '⌋': ['│', '│', '⌋'],
      '⌈': ['⌈', '│', '│'], '⌉': ['⌉', '│', '│'],
    };
    const form = box.fence ? forms[box.fence] : undefined;
    if (!form) fail(); // No misleading straight-sided approximation of angle brackets.
    const middle = Math.floor(height / 2);
    const lines = Array.from({ length: height }, (_, y) => {
      if (y === 0) return form[0];
      if (y === height - 1) return form[2];
      if (form[3] && y === middle) return form[3];
      return form[1];
    });
    return this.box(lines, baseline, { left: box.left, right: box.right });
  }

  private row(boxes: Box[]): Box {
    boxes = boxes.filter(box => box.width || box.lines.length > 1);
    if (!boxes.length) return this.literal('', { flat: '' });
    const ordinary = boxes.filter(box => !box.fence);
    const baseline = Math.max(0, ...ordinary.map(box => box.baseline));
    let height = baseline + 1 + Math.max(0, ...ordinary.map(box => box.lines.length - box.baseline - 1));
    if (height > 1 && boxes.some(box => box.fence === '{' || box.fence === '}')) height = Math.max(3, height);
    const flat = boxes.every(box => box.flat !== undefined) ? boxes.map(box => box.flat).join('') : undefined;
    const parts: Box[] = [];
    let previous: Role | undefined;
    for (let index = 0; index < boxes.length; index++) {
      let box = boxes[index];
      // A function name (including a scripted one) is followed by MathML's
      // invisible application token. Keep coefficients distinct from its name.
      if (boxes[index + 1]?.application) box = { ...box, left: 'operator', right: 'operator' };
      if (box.fence) box = this.stretch(box, height, baseline);
      if ((box.flat === '+' || box.flat === '−' || box.flat === '±' || box.flat === '∓') &&
        (!previous || previous === 'binary' || previous === 'open' || previous === 'unary')) {
        box = { ...box, left: 'unary', right: 'unary' };
      }
      const noGap = previous === 'space' || box.left === 'space' || previous === 'open' || box.left === 'close' || box.left === 'punct';
      const needsGap = !noGap && (
        previous === 'binary' || box.left === 'binary' || previous === 'operator' ||
        (previous !== undefined && (box.left === 'operator' || box.left === 'fraction')) ||
        previous === 'fraction' || previous === 'punct'
      );
      if (needsGap) parts.push(this.literal(' ', { left: 'space', right: 'space' }));
      parts.push(box);
      previous = box.right;
    }
    const result = this.horizontal(parts);
    let functionName: string | undefined;
    if (boxes.length === 1) functionName = boxes[0].functionName;
    else if (boxes.length === 2 && boxes[1].application && /^[\p{L}]+$/u.test(boxes[0].flat ?? '')) functionName = boxes[0].flat;
    const lastPart = parts[parts.length - 1] ?? parts[0];
    return { ...result, flat, left: parts[0].left, right: lastPart.right,
      functionName,
      limits: boxes.length === 1 ? boxes[0].limits : boxes.length === 2 && boxes[0].flat !== undefined && boxes[1].limits === true };
  }

  private token(node: Element): Box {
    attrs(node, node.tagName === 'mo' ? {
      mathvariant: 'normal', fence: /^(?:true|false)$/u, stretchy: /^(?:true|false)$/u,
      separator: /^(?:true|false)$/u, lspace: '0em', rspace: '0em',
    } : { mathvariant: 'normal' });
    let value = text(node);
    if (node.tagName === 'mo' && value === '\u2061') {
      return this.literal(' ', { left: 'space', right: 'space', limits: true, application: true }); // Function application, not a terminal format code.
    }
    if (!value) fail();
    // Uppercase Greek defaults to italic in <mi>, while ordinary TeX \Gamma
    // is explicitly upright. Do not collapse italic aliases to the same glyph.
    if (node.tagName === 'mi' && /^[ΓΔΘΛΞΠΣΥΦΨΩ]$/u.test(value) && !node.hasAttribute('mathvariant')) fail();
    // Positive TeX text spaces are quantized to terminal cells. Negative spaces
    // (KaTeX's U+2063 marker) and combining overlays are deliberately rejected.
    value = value.replace(/[\u00a0\u2000-\u200a\u202f\u205f]/gu, ' ');
    const flat = node.tagName === 'mtext' ? undefined : value;
    let role: Role = 'atom';
    const limits = node.tagName === 'mo' && LARGE_OPERATORS.has(value);
    if (/^ +$/u.test(value)) role = 'space';
    else if (node.tagName === 'mo') {
      if (OPEN.has(value)) role = 'open';
      else if (CLOSE.has(value)) role = 'close';
      else if (limits) role = 'operator';
      else if (value === ',' || value === ';') role = 'punct';
      else if (/^(?:!|′|″|‴|\||∣|∥|‖)$/u.test(value)) role = 'atom';
      else role = 'binary';
    }
    const fence = node.getAttribute('fence') === 'true' && node.getAttribute('stretchy') !== 'false' ? value : undefined;
    if (node.getAttribute('stretchy') === 'true' && !fence) fail();
    return this.literal(value, { flat, left: role, right: role, fence, limits });
  }

  private fraction(top: Box, bottom: Box, rule: boolean): Box {
    if (!top.width || !bottom.width) fail();
    const width = Math.max(top.width, bottom.width) + 2;
    this.dimensions(width, top.lines.length + bottom.lines.length + 1);
    return this.box([...this.pad(top, width).lines, (rule ? '─' : ' ').repeat(width), ...this.pad(bottom, width).lines], top.lines.length,
      { left: 'fraction', right: 'fraction' });
  }

  private radical(body: Box, index?: Box): Box {
    if (!body.width || (index && !index.width)) fail();
    const indexWidth = index?.width ?? 0;
    const head = index?.lines.length ?? 1;
    const width = indexWidth + 1 + body.width;
    this.dimensions(width, head + body.lines.length);
    const lines = Array.from({ length: head }, (_, y) => (index?.lines[y] ?? '') +
      (y === head - 1 ? '┌' + '─'.repeat(body.width) : ' '.repeat(1 + body.width)));
    lines.push(...body.lines.map((line, y) => ' '.repeat(indexWidth) + (y === body.lines.length - 1 ? '√' : '│') + line));
    return this.box(lines, head + body.baseline);
  }

  private script(base: Box, sub?: Box, sup?: Box): Box {
    if (!base.width || (sub && !sub.width) || (sup && !sup.width)) fail();
    const convert = (box: Box | undefined, alphabet: Map<string, string>): string | undefined => {
      if (!box) return '';
      if (box.flat === undefined || box.lines.length !== 1) return undefined;
      const chars = Array.from(box.flat);
      return chars.every(char => alphabet.has(char)) ? chars.map(char => alphabet.get(char)).join('') : undefined;
    };
    const lower = convert(sub, SUBS);
    const upper = convert(sup, SUPERS);
    if (base.functionName) {
      if (lower !== undefined && upper !== undefined) {
        return this.literal(base.functionName + lower + upper, { left: 'operator', right: 'operator', limits: true });
      }
      base = this.literal(base.functionName, { left: 'operator', right: 'operator', limits: true });
    }
    if (base.lines.length === 1 && !base.limits && base.flat && /^[\p{L}\p{N}]+$/u.test(base.flat) && lower !== undefined && upper !== undefined) {
      return this.literal(base.lines[0] + lower + upper, { left: base.left, right: base.right });
    }
    const side = Math.max(sub?.width ?? 0, sup?.width ?? 0);
    const above = sup?.lines.length ?? 0;
    this.dimensions(base.width + side, above + base.lines.length + (sub?.lines.length ?? 0));
    const lines = [
      ...(sup ? this.pad(sup, side, 'left').lines.map(line => ' '.repeat(base.width) + line) : []),
      ...base.lines.map(line => line + ' '.repeat(side)),
      ...(sub ? this.pad(sub, side, 'left').lines.map(line => ' '.repeat(base.width) + line) : []),
    ];
    return this.box(lines, above + base.baseline, { left: base.left, right: base.right, limits: base.limits });
  }

  private limits(base: Box, below?: Box, above?: Box): Box {
    if (!base.limits || !base.width || (below && !below.width) || (above && !above.width)) fail();
    const width = Math.max(base.width, below?.width ?? 0, above?.width ?? 0);
    const top = above ? this.pad(above, width).lines : [];
    return this.box([...top, ...this.pad(base, width).lines, ...(below ? this.pad(below, width).lines : [])],
      top.length + base.baseline, { left: 'operator', right: 'operator', limits: true });
  }

  private em(value: string): number {
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)em$/u.test(value)) fail();
    const em = Number.parseFloat(value);
    if (em > 4) fail();
    return em;
  }

  private table(node: Element): Box {
    attrs(node, { columnalign: /^(?:left|center|right)(?: (?:left|center|right))*$/u,
      columnspacing: /^[\d.em ]+$/u, rowspacing: /^[\d.em ]+$/u });
    const rows = children(node);
    if (!rows.length || rows.length > 16) fail();
    const cells = rows.map(row => {
      if (row.tagName !== 'mtr') fail();
      attrs(row);
      return children(row).map(cell => {
        if (cell.tagName !== 'mtd') fail();
        attrs(cell);
        return this.row(children(cell).map(child => this.render(child)));
      });
    });
    const columns = cells[0].length;
    if (!columns || columns > 16 || cells.some(row => row.length !== columns)) fail();
    const list = (name: string, fallback: string, count: number): string[] => {
      const values = (node.getAttribute(name) || fallback).split(' ');
      if (values.length !== 1 && values.length !== Math.max(1, count)) fail();
      return Array.from({ length: count }, (_, i) => values[i] ?? values[0]);
    };
    const aligns = list('columnalign', 'center', columns);
    const gaps = list('columnspacing', '1em', columns - 1).map(value => Math.ceil(this.em(value) * 2));
    const rowGaps = list('rowspacing', '0.16em', rows.length - 1).map(value => Math.ceil(this.em(value)));
    const widths = Array.from({ length: columns }, (_, col) => Math.max(...cells.map(row => row[col].width)));
    const width = widths.reduce((sum, value) => sum + value, 0) + gaps.reduce((sum, value) => sum + value, 0);
    const lines: string[] = [];
    for (const [r, row] of cells.entries()) {
      const parts = row.flatMap((cell, c) => c === 0 ? [this.pad(cell, widths[c], aligns[c])] :
        [this.literal(' '.repeat(gaps[c - 1])), this.pad(cell, widths[c], aligns[c])]);
      lines.push(...this.horizontal(parts).lines);
      if (r < cells.length - 1) lines.push(...Array.from({ length: rowGaps[r] }, () => ' '.repeat(width)));
      this.dimensions(width, lines.length);
    }
    return this.box(lines, Math.floor(lines.length / 2));
  }

  render(node: Element): Box {
    const name = node.tagName;
    if (['mi', 'mn', 'mo', 'mtext'].includes(name)) return this.token(node);
    if (name === 'mtable') return this.table(node);
    if (name === 'mspace') {
      attrs(node, { width: /^[\d.]+em$/u });
      const width = node.getAttribute('width');
      // KaTeX emits an empty mspace for an ignored display-mode \\ even with
      // strict:'error'. Dropping it would merge separate values (1\\2 → 12).
      if (!width || children(node).length) fail();
      return this.literal(' '.repeat(Math.ceil(this.em(width) * 2)), { left: 'space', right: 'space' });
    }
    let allowedAttrs: Record<string, string | RegExp> = {};
    if (name === 'mstyle') allowedAttrs = { scriptlevel: '0', displaystyle: /^(?:true|false)$/u };
    else if (name === 'mfrac') allowedAttrs = { linethickness: '0px' };
    else if (['munder', 'mover', 'munderover'].includes(name)) allowedAttrs = { accent: 'false', accentunder: 'false' };
    attrs(node, allowedAttrs);
    const nodes = children(node);
    if (name === 'mrow' || name === 'mstyle') return this.row(nodes.map(child => this.render(child)));
    let arity = 0;
    if (name === 'msqrt') arity = 1;
    else if (['mfrac', 'mroot', 'msub', 'msup', 'munder', 'mover'].includes(name)) arity = 2;
    else if (['msubsup', 'munderover'].includes(name)) arity = 3;
    if (!arity || nodes.length !== arity) fail();
    const boxes = nodes.map(child => this.render(child));
    switch (name) {
      case 'mfrac': return this.fraction(boxes[0], boxes[1], !node.hasAttribute('linethickness'));
      case 'msqrt': return this.radical(boxes[0]);
      case 'mroot': return this.radical(boxes[0], boxes[1]);
      case 'msub': return this.script(boxes[0], boxes[1]);
      case 'msup': return this.script(boxes[0], undefined, boxes[1]);
      case 'msubsup': return this.script(boxes[0], boxes[1], boxes[2]);
      case 'munder': return this.limits(boxes[0], boxes[1]);
      case 'mover': return this.limits(boxes[0], undefined, boxes[1]);
      case 'munderover': return this.limits(boxes[0], boxes[1], boxes[2]);
      default: return fail();
    }
  }
}

/**
 * Synchronous, unthemed, display-only layout. Never wraps, crops or scales a
 * structure to fit. Cache keys exclude columns: a narrow miss must not poison
 * a later wide render. Callers own returned arrays, never the cached originals.
 */
export function createTextMathRenderer(visibleWidth: (text: string) => number): {
  render(source: string, columns: number): TextMathLayout | undefined;
  dispose(): void;
} {
  const cache = new Map<string, { layout: TextMathLayout | undefined; cost: number }>();
  // Hashed tombstones stop whole-transcript invalidations from repeatedly
  // re-parsing evicted formulas on the UI thread. Reload renews this budget.
  const attempted = new Set<string>();
  let bytes = 0;
  let disposed = false;
  return {
    render(source, columns) {
      if (disposed || typeof source !== 'string' || !source || source.length > MAX_SOURCE ||
        !Number.isSafeInteger(columns) || columns < 1) return undefined;
      const key = createHash('sha256').update(source).digest('hex');
      let entry = cache.get(key);
      if (!entry) {
        if (attempted.has(key) || attempted.size >= 4096) return undefined;
        attempted.add(key);
        let layout: TextMathLayout | undefined;
        try {
          if (!preflight(source)) fail();
          const markup = katex.renderToString(source, {
            output: 'mathml', displayMode: true, trust: false, throwOnError: true, strict: 'error',
            macros: Object.create(null), maxExpand: 256, maxSize: 4,
          });
          const box = new Layout(visibleWidth).render(expression(markup, source));
          if (box.width && box.lines.some(line => line.trim())) {
            layout = { lines: box.lines, width: box.width, baseline: box.baseline };
          }
        } catch { /* Invalid, unsupported or over-budget: the caller selects its safe fallback. */ }
        const cost = 192 + (layout ? layout.lines.reduce((sum, line) => sum + 32 + line.length * 2, 0) : 0);
        entry = { layout, cost };
        cache.set(key, entry);
        bytes += cost;
        while (cache.size > CACHE_ENTRIES || bytes > CACHE_BYTES) {
          const oldest = cache.keys().next().value;
          if (oldest === undefined) break;
          bytes -= cache.get(oldest)?.cost ?? 0;
          cache.delete(oldest);
        }
      } else {
        cache.delete(key);
        cache.set(key, entry);
      }
      const layout = entry.layout;
      return layout && layout.width <= columns ? { ...layout, lines: [...layout.lines] } : undefined;
    },
    dispose() { disposed = true; cache.clear(); attempted.clear(); bytes = 0; },
  };
}
