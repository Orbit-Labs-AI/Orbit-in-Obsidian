import { stripVTControlCharacters } from 'node:util';
import { hasMethods, hasWritableMethods } from './compatibility.ts';
import { randomUUID } from 'node:crypto';
import type { VisualSource } from './visual-types.ts';
import type { MarkdownTransformContext } from '@earendil-works/pi-coding-agent';
import type { DefaultTextStyle, Image, MarkdownOptions, MarkdownTheme } from '@earendil-works/pi-tui';
import type { MathImage, MathRequest } from './math-cache.ts';
import { heading, list, panel, table, type Token } from './layout.ts';
import { installSurfaces, sampleBackground } from './background.ts';
import { createDiagramRenderer } from './diagrams.ts';
import { renderThumbnail, type Thumbnail } from './thumbnails.ts';
import { createTextMathRenderer } from './math-text.ts';
import { recoverCjkLabels } from './inline-labels.ts';
import { KittyTransport, placeholderSupport, type SequenceSink } from './kitty.ts';

type Tui = typeof import('@earendil-works/pi-tui');
// This deliberately small private compatibility surface is checked at runtime.
// Never modify release files, tokens, message content, or the model's context.
interface NativeMarkdown {
  text: string;
  paddingX: number;
  paddingY: number;
  theme: MarkdownTheme;
  defaultTextStyle?: DefaultTextStyle;
  options: MarkdownOptions;
  cachedLines?: readonly string[];
  cachedText?: string;
  cachedWidth?: number;
  cachedTokens?: WeakRef<{ source: string }>;
  render(width: number): readonly string[];
  invalidate(): void;
  applyDefaultStyle(text: string): string;
  renderToken(token: Token, width: number, next?: string, style?: unknown): string[];
  renderInlineTokens(tokens: Token[], style?: unknown): string;
}
interface Formula {
  marker: string;
  source: string;
  raw: string;
  image?: Image;
  imageData?: MathImage;
}
interface Frame {
  draft: boolean;
  input: boolean;
  inputEpoch: number;
  generation: number;
  depth: number;
  context?: MarkdownTransformContext;
  formulas: Map<string, Formula>;
  images: number;
  visuals: number;
  tables: number;
  inlineWidth: number;
  inlineDisabled: boolean;
  inlineRuns: Map<string, number>;
  surfaceKey: string;
  colored: boolean;
  inBox: boolean;
  canvas?: [number, number, number];
}
export interface AdapterOptions {
  enabled(): boolean;
  images(): boolean;
  foreground(context: MarkdownTransformContext): string;
  math(request: MathRequest): MathImage | undefined;
  /** Separate bounded worker/cache for transient, never-transcript drafts. */
  draftMath?(request: MathRequest): MathImage | undefined;
  /** Unicode virtual placements (Kitty/Ghostty) are available. */
  placeholders?(): boolean;
  /** Zero-width escape sink for image transmission; defaults to stdout. */
  sequence?: SequenceSink;
  /** Current TUI surface, used to re-transmit after fullscreen transitions. */
  surface?(): string;
  /** One-time setup hint when a terminal cannot display formula images. */
  hint?(): void;
  background?(text: string): string;
  resolveLink?(href: string): string | undefined;
  diagrams?(streaming?: boolean): boolean;
  visual?(source: VisualSource, width: number, scope: 'transcript' | 'draft' | 'input'): string[];
  clearVisual?(scope: 'draft' | 'input'): void;
  thumbnail?(href: string, columns: number, cellAspect: number): Thumbnail | undefined;
  warn(): void;
}
const OWNER = Symbol.for('fhgs.pi.rich-markdown.adapter');
type TrackedComponent = WeakKey;
function isClosingFence(closing: string, fence: string): boolean {
  const trimmed = closing.replace(/^ {0,3}/, '').replace(/[ \t]*$/, '');
  return trimmed.length >= fence.length && [...trimmed].every(ch => ch === fence[0]);
}
function visualScope(frame: Frame): 'input' | 'draft' | 'transcript' {
  if (frame.input) return 'input';
  if (frame.draft) return 'draft';
  return 'transcript';
}

export function installAdapter(tui: Tui, version: string, options: AdapterOptions) {
  if (!hasMethods(tui, ['Markdown', 'Box', 'Text', 'Image', 'visibleWidth', 'wrapTextWithAnsi',
    'truncateToWidth', 'sliceByColumn', 'stripTerminalSequences', 'getCapabilities', 'getCellDimensions',
    'getTerminalColorMode', 'renderLatex', 'foregroundAnsi', 'backgroundAnsi', 'rgbColor'])) {
    throw new Error(`Required TUI APIs are missing in Pi ${version}. Native rendering retained.`);
  }
  // SAFETY: tui.Markdown.prototype is checked immediately below for every method/property on NativeMarkdown before patching.
  const prototype = tui.Markdown.prototype as unknown as NativeMarkdown & { [OWNER]?: boolean };
  if (!prototype) throw new Error('The Markdown prototype is missing. Native rendering retained.');
  const originalRender = prototype.render;
  const originalToken = prototype.renderToken;
  const originalInline = prototype.renderInlineTokens;
  const originalInvalidate = prototype.invalidate;
  if (prototype[OWNER] || !Object.isExtensible(prototype) ||
    !hasWritableMethods(prototype, ['render', 'renderToken', 'renderInlineTokens']) ||
    !hasWritableMethods(tui.Box.prototype, ['render']) || !hasWritableMethods(tui.Text.prototype, ['render']) ||
    [originalRender, originalToken, originalInline, originalInvalidate, prototype.applyDefaultStyle,
      tui.Box.prototype.render, tui.Text.prototype.render].some(method => typeof method !== 'function')) {
    throw new Error('Another renderer is active or the Markdown API changed. Native rendering retained.');
  }
  // SAFETY: probe is a freshly constructed tui.Markdown instance whose runtime fields (text, paddingX, paddingY, theme, options) are verified immediately below.
  const probe = new tui.Markdown('', 0, 0, {} as MarkdownTheme) as unknown as NativeMarkdown;
  if (typeof probe.text !== 'string' || typeof probe.paddingX !== 'number' ||
    typeof probe.paddingY !== 'number' || !probe.theme || !probe.options || typeof probe.options !== 'object') {
    throw new Error('The Markdown component shape changed. Native rendering retained.');
  }

  const surfaces = installSurfaces(tui, options.enabled);
  const diagrams = createDiagramRenderer();
  const textMath = createTextMathRenderer(tui.visibleWidth);
  const frames = new WeakMap<NativeMarkdown, Frame>();
  const live = new Set<WeakRef<NativeMarkdown>>();
  const tracked = new WeakSet<NativeMarkdown>();
  let current: Frame | undefined;
  let generation = 0;
  let bypass = 0;
  let disposed = false;
  let warned = false;
  let hinted = false;

  function track(component: NativeMarkdown) {
    if (tracked.has(component)) return;
    tracked.add(component);
    if (live.size % 128 === 0) for (const ref of live) if (!ref.deref()) live.delete(ref);
    live.add(new WeakRef(component));
  }

  const paint = (component: NativeMarkdown) => ({
    border: component.theme.codeBlockBorder,
    background: frames.get(component)?.colored ? (text: string) => text : options.background ?? ((text: string) => text),
  });
  const spaceAfter = (lines: string[], next?: string) => next && next !== 'space' ? [...lines, ''] : lines;
  const placeholderMath = () => !disposed && options.enabled() && options.images() && tui.getCapabilities().images === 'kitty' &&
    (options.placeholders?.() ?? placeholderSupport(process.env, tui.getCapabilities().images));
  const kitty = new KittyTransport({
    enabled: placeholderMath,
    write: options.sequence,
  });
  // Draft placements are disposable: editing must not consume the transcript's
  // retained-image budget or delete pixels from an already displayed answer.
  const draftKitty = new KittyTransport({ enabled: placeholderMath, write: options.sequence });
  const inputKitty = new KittyTransport({ enabled: placeholderMath, write: options.sequence });
  const drafts = new WeakSet<TrackedComponent>(), inputs = new WeakSet<TrackedComponent>();
  const selectTransport = (frame: Frame) => {
    if (frame.input) return inputKitty;
    if (frame.draft) return draftKitty;
    return kitty;
  };
  let draftSignature = '', inputSignature = '';
  let inputEpoch = 0, inputAdmissions = 0, inputVisualAdmissions = 0;
  let environment = '';
  const MAX_COMPONENT_IMAGES = 64;

  /** Use the component's concrete default text color when it is truecolor. */
  function formulaColor(component: NativeMarkdown, frame: Frame): string {
    try {
      const match = /\x1b\[38;2;(\d+);(\d+);(\d+)m/.exec(component.applyDefaultStyle('x'));
      if (match) return '#' + [match[1], match[2], match[3]]
        .map(value => Math.min(255, Number(value)).toString(16).padStart(2, '0')).join('');
    } catch { /* Fall back to the message-type theme color. */ }
    return options.foreground(frame.context ?? { messageType: 'assistant', isStreaming: false, availableWidth: frame.inlineWidth });
  }

  /**
   * Typeset one formula into Kitty placeholder cells. The raster is requested
   * asynchronously; until it is ready the caller shows text. The zero-width
   * transmission sequence goes through the side channel so the visible cells
   * remain ordinary text and keep wrapping, selection, backgrounds and scroll.
   */
  function kittyEquation(component: NativeMarkdown, frame: Frame, source: string, width: number,
    inline: boolean): { lines: string[]; columns: number } | undefined {
    if (!frame.context || source.length > 8192 || width < (inline ? 6 : 8) ||
        (inline && (frame.tables > 0 || frame.inlineDisabled)) ||
        frame.images >= (frame.draft ? 8 : MAX_COMPONENT_IMAGES) || (frame.input && inputAdmissions >= 8) ||
        frame.context.messageType === 'assistant-thinking') return undefined;
    if (!placeholderMath()) return undefined;
    const cell = tui.getCellDimensions();
    if (!(cell.widthPx >= 4 && cell.widthPx <= 256 && cell.heightPx >= 4 && cell.heightPx <= 256)) return undefined;
    // Reserve the slot even on a cache miss/failure: partial results must not
    // admit an unbounded number of requests over successive repaints.
    frame.images++;
    if (frame.input) inputAdmissions++;
    const maxColumns = Math.max(1, Math.min(inline ? 24 : 200, Math.floor(width)));
    const foreground = formulaColor(component, frame);
    const result = (frame.draft ? options.draftMath : options.math)?.({
      source,
      foreground,
      emPx: Math.max(8, Math.min(64, cell.heightPx)),
      cells: { mode: inline ? 'inline' : 'display', cellWidthPx: cell.widthPx, cellHeightPx: cell.heightPx,
        maxColumns, maxRows: inline ? 1 : 32 },
    });
    if (!result?.columns || !result.rows || result.columns > maxColumns) return undefined;
    const transport = selectTransport(frame);
    const id = transport.id(JSON.stringify([source, result.columns, result.rows, cell.widthPx, cell.heightPx, inline, foreground]));
    if (!transport.transmit(id, result.data, result.columns, result.rows)) return undefined;
    const lines = transport.placeholders(id, result.columns, result.rows);
    if (!lines) return undefined;
    if (inline) {
      const run = stripVTControlCharacters(lines[0]);
      frame.inlineRuns.set(run, (frame.inlineRuns.get(run) ?? 0) + 1);
    }
    return { lines, columns: result.columns };
  }
  function textEquation(component: NativeMarkdown, source: string, raw: string, width: number): string[] {
    const frame = frames.get(component);
    const context = frame?.context;
    const image = frame && source.length <= 8192 ? kittyEquation(component, frame, source, width, false) : undefined;
    if (image) {
      const indent = ' '.repeat(Math.max(0, Math.floor((width - image.columns) / 2)));
      return image.lines.map(line => indent + line);
    }
    if (!hinted && context && !tui.getCapabilities().images) {
      hinted = true;
      options.hint?.();
    }
    const enhanced = !context?.isStreaming && context?.messageType !== 'assistant-thinking'
      ? textMath.render(source, width) : undefined;
    const native = !enhanced && source.length <= 8192 ? tui.renderLatex(source, { display: true }) : undefined;
    const rows = enhanced?.lines ?? native?.split('\n');
    const columns = rows ? Math.max(0, ...rows.map(line => tui.visibleWidth(line))) : 0;
    if (rows && columns <= width) {
      // Center the entire structure, never each row separately. Markdown's
      // normal block spacing is sufficient; no code-like frame or backend label.
      const indent = ' '.repeat(Math.max(0, Math.floor((width - columns) / 2)));
      return rows.map(line => indent + component.applyDefaultStyle(line.trimEnd()));
    }
    // Reflowing a two-dimensional fraction/matrix destroys its meaning. A
    // narrow viewport gets an explicitly labeled linear form, or intact TeX.
    const compact = native !== undefined ? tui.renderLatex(source, { display: false }) : undefined;
    if (compact && !compact.includes('\n')) {
      return panel(tui, width, 'Equation · compact', tui.wrapTextWithAnsi(component.applyDefaultStyle(compact), Math.max(1, width - 4)), paint(component));
    }
    return panel(tui, width, 'Equation · source', tui.stripTerminalSequences(raw.trim()).split('\n')
      .map(line => component.applyDefaultStyle(line)), paint(component));
  }

  function fallback(component: NativeMarkdown, formula: Formula, width: number) {
    return textEquation(component, formula.source, formula.raw, Math.max(1, width - component.paddingX * 2))
      .map(line => ' '.repeat(component.paddingX) + line + ' '.repeat(component.paddingX));
  }

  function imageLines(component: NativeMarkdown, frame: Frame, formula: Formula, width: number) {
    if (!frame.context || !options.images() || !tui.getCapabilities().images || width < 8) {
      return fallback(component, formula, width);
    }
    const cell = tui.getCellDimensions();
    const result = options.math({
      source: formula.source,
      foreground: options.foreground(frame.context),
      emPx: Math.max(8, Math.min(64, cell.heightPx)),
    });
    if (!result) return fallback(component, formula, width);
    // MathCache returns a defensive object copy. Compare immutable raster
    // content, not wrapper identity, or every repaint allocates a new host ID.
    if (!formula.image || formula.imageData?.data !== result.data || formula.imageData?.widthPx !== result.widthPx ||
        formula.imageData?.heightPx !== result.heightPx) {
      formula.imageData = result;
      formula.image = new tui.Image(result.data, 'image/png', { fallbackColor: text => text }, {
        maxWidthCells: Math.max(1, Math.ceil(result.widthPx / (2 * cell.widthPx))),
        maxHeightCells: Math.min(32, Math.max(1, Math.ceil(result.heightPx / (2 * cell.heightPx)))),
      }, result);
    }
    const available = Math.max(3, width - component.paddingX * 2);
    const lines = formula.image.render(available);
    const naturalColumns = Math.min(Math.max(1, available - 2), Math.ceil(result.widthPx / (2 * cell.widthPx)));
    const offset = component.paddingX + Math.max(0, Math.floor((available - naturalColumns) / 2));
    // Images use the same quiet, centered presentation as text equations.
    // Reservation rows stay EXACTLY empty for the fullscreen cropper.
    return lines.map(line => line ? ' '.repeat(offset) + line : '');
  }

  function picture(component: NativeMarkdown, token: Token, width: number, style?: unknown): string[] {
    const inner = Math.max(1, width - 4);
    const reference = tui.wrapTextWithAnsi(component.renderInlineTokens([token], style), inner);
    const frame = frames.get(component);
    const cell = tui.getCellDimensions();
    // Draft image cards must come through DraftImages, never transcript access.
    if (options.visual && frame && !frame.draft && !frame.context?.isStreaming && frame.context?.messageType !== 'assistant-thinking') {
      const bitmap = options.visual({ kind: 'image', source: token.href ?? '' }, inner, visualScope(frame));
      return panel(tui, width, 'Image', [...bitmap, ...reference], paint(component));
    }
    const thumbnail = width >= 12 && !frame?.draft && !frame?.context?.isStreaming && frame?.context?.messageType !== 'assistant-thinking'
      ? options.thumbnail?.(token.href ?? '', Math.min(64, inner), 2 * cell.widthPx / cell.heightPx) : undefined;
    if (!thumbnail) return panel(tui, width, 'Image · reference', reference, paint(component));
    const mode = tui.getTerminalColorMode();
    const bitmap = renderThumbnail(thumbnail, {
      foreground: (r, g, b) => tui.foregroundAnsi(tui.rgbColor(r, g, b), mode),
      background: (r, g, b) => tui.backgroundAnsi(tui.rgbColor(r, g, b), mode),
    }, frame?.canvas ?? sampleBackground(paint(component).background)?.rgb);
    const indent = ' '.repeat(Math.max(0, Math.floor((inner - thumbnail.columns) / 2)));
    return panel(tui, width, 'Image · thumbnail', [...bitmap.map(line => indent + line), '', ...reference], paint(component));
  }

  /** Native Pi's text-only Mermaid transformer runs before extensions. Shield
   * fence language tags only during that display transform, then restore them
   * before lexing. Source, tokens, stored options and messages stay unchanged. */
  function nativeRender(component: NativeMarkdown, width: number): readonly string[] {
    const saved = component.options;
    const savedTransform = saved.transform;
    if (!options.visual || !options.enabled() || options.diagrams?.() === false || !savedTransform) return originalRender.call(component, width);
    const alias = `rich-mermaid-${randomUUID()}`;
    const wrapped = { ...saved, transform: (text: string, columns: number) => savedTransform(
      text.replace(/^( {0,3}(?:`{3,}|~{3,})[ \t]*)mermaid(?=[ \t\r\n]|$)/gim, `$1${alias}`), columns).split(alias).join('mermaid') };
    component.options = wrapped;
    try { return originalRender.call(component, width); }
    finally { if (component.options === wrapped) component.options = saved; }
  }

  function render(this: NativeMarkdown, width: number): readonly string[] {
    if (bypass || disposed) return originalRender.call(this, width);
    track(this);
    let frame = frames.get(this);
    if (!options.enabled()) {
      // Invalidate old placeholder caches before falling back to the host renderer.
      if (frame) { originalInvalidate.call(this); frames.delete(this); }
      return originalRender.call(this, width);
    }
    const ownSurface = sampleBackground(this.defaultTextStyle?.bgColor);
    const parentSurface = surfaces.current;
    // Pi frees Kitty image data on fullscreen transitions and terminal clears.
    // Re-transmit whenever the surface, width or cell geometry changes; IDs are
    // deterministic, so existing placeholder cells simply regain their raster.
    const cell = tui.getCellDimensions();
    // Component widths vary (cards, quotes); only the terminal dimensions are
    // global. A resize is what makes Pi free its uploaded kitty images.
    const nextEnvironment = `${options.surface?.() ?? ''}:${process.stdout.columns ?? ''}x${process.stdout.rows ?? ''}:${cell.widthPx}x${cell.heightPx}`;
    if (nextEnvironment !== environment) {
      environment = nextEnvironment;
      kitty.reset();
      draftKitty.reset();
      inputKitty.reset();
      generation++;
    }
    const input = inputs.has(this), draft = input || drafts.has(this);
    if (draft && !input) {
      const signature = `${width}:${this.text}`;
      if (signature !== draftSignature) {
        draftSignature = signature;
        draftKitty.reset();
        originalInvalidate.call(this);
      }
    }
    const surfaceKey = JSON.stringify([ownSurface?.sample, parentSurface?.sample, surfaces.depth > 0]);
    if (!frame || frame.generation !== generation || frame.surfaceKey !== surfaceKey ||
        (input && frame.inputEpoch !== inputEpoch)) originalInvalidate.call(this);
    if (!frame || !this.cachedLines || this.cachedText !== this.text || this.cachedWidth !== width || frame.generation !== generation || frame.surfaceKey !== surfaceKey) {
      frame = { draft, input, inputEpoch, generation, depth: 0, formulas: new Map(), images: 0, visuals: 0, tables: 0, surfaceKey,
        inlineWidth: Math.max(1, width - this.paddingX * 2), inlineDisabled: false, inlineRuns: new Map(),
        colored: Boolean(ownSurface?.code || parentSurface?.code), inBox: surfaces.depth > 0,
        canvas: ownSurface?.rgb ?? parentSurface?.rgb };
      // Custom/Translator cards construct ordinary Markdown without Pi's
      // message transformer. They still deserve math; a transformer, when
      // present, supplies the authoritative streaming/thinking context.
      frame.context = { messageType: 'assistant', isStreaming: false, availableWidth: width };
      frames.set(this, frame);
    }
    const previous = current;
    current = frame;
    try {
      let lines = nativeRender(this, width);
      // Native wrapping can split a long unspaced word containing an inline
      // image. Never display scattered image fragments: redo this component
      // with selectable inline text. Normal whitespace-separated runs wrap as
      // whole words and take the cached, single-pass path.
      const joined = frame.inlineRuns.size ? lines.map(stripVTControlCharacters).join('\n') : undefined;
      if (joined !== undefined && [...frame.inlineRuns].some(([run, count]) => joined.split(run).length - 1 < count)) {
        originalInvalidate.call(this);
        frame.inlineDisabled = true;
        frame.inlineRuns.clear();
        frame.images = 0;
        frame.visuals = 0;
        frame.formulas.clear();
        lines = nativeRender(this, width);
      }
      const activeFrame = frame;
      let rendered: readonly string[];
      if (!activeFrame.formulas.size) {
        rendered = lines;
      } else {
        rendered = lines.flatMap(line => {
          const formula = activeFrame.formulas.get(stripVTControlCharacters(line).trim());
          return formula ? imageLines(this, activeFrame, formula, width) : [line];
        });
      }
      // Clamp AFTER substitution: pending/failed image fallbacks can contain
      // wide glyphs too. Never pad or truncate native image reservation rows.
      const overflow = (line: string) => !line.includes('\x1b_G') && !line.includes('\x1b]1337;') && tui.visibleWidth(line) > width;
      const clampRow = (line: string) => (overflow(line) ? tui.truncateToWidth(line, Math.max(0, width), '') : line);
      const fitted = rendered.some(overflow) ? rendered.map(clampRow) : rendered;
      return surfaces.paintRows(this, fitted, width, this.defaultTextStyle?.bgColor, ownSurface);
    } catch {
      originalInvalidate.call(this);
      frames.delete(this);
      if (!warned) { warned = true; options.warn(); }
      bypass++;
      try { return surfaces.paintRows(this, originalRender.call(this, width), width, this.defaultTextStyle?.bgColor, ownSurface); }
      finally { bypass--; }
    } finally { current = previous; }
  }

  function linkTarget(href: string): string | undefined {
    if (!href || /[\u0000-\u001f\u007f]/.test(href)) return undefined;
    try {
      const url = new URL(href);
      if (['https:', 'http:', 'mailto:'].includes(url.protocol) || (url.protocol === 'file:' && !url.hostname)) return url.href;
    } catch {
      if (!/^[a-z][a-z\d+.-]*:|^#|^\/\//i.test(href)) return options.resolveLink?.(href);
    }
    return undefined;
  }

  function renderInline(this: NativeMarkdown, tokens: Token[], style?: unknown): string {
    const frame = frames.get(this);
    if (bypass || disposed || !options.enabled() || !frame) return originalInline.call(this, tokens, style);
    // Inline rasters have one row. Keep them narrow enough for prose, table
    // cells and list content; longer expressions keep Pi's Unicode text.
    const inlineWidth = Math.max(1, Math.min(24, frame.inlineWidth - 2));
    const safe = tokens.flatMap(recoverCjkLabels).map(token => {
      if (token.type === 'latex' && !token.pending && token.text && frame.context && this.options.renderLatex !== false) {
        const image = kittyEquation(this, frame, token.text, inlineWidth, true);
        if (image?.lines.length === 1) return { type: 'text', raw: token.raw, text: image.lines[0] };
        return token;
      }
      if (token.type !== 'image' && token.type !== 'link') return token;
      const href = token.href ?? '';
      const target = linkTarget(href);
      const label = tui.stripTerminalSequences(token.text || (token.type === 'image' ? 'Image' : 'Link'));
      if (token.type === 'link') {
        if (target) return { ...token, href: target, text: token.text === href ? target : token.text };
        const detail = href.startsWith('#') ? ` (${tui.stripTerminalSequences(href)})` : ' (unsupported link)';
        return { type: 'text', raw: token.raw, text: label + detail };
      }
      const text = `▧ ${label}`;
      if (!target) return { type: 'text', raw: token.raw, text: text + (href.startsWith('data:') ? ' (embedded image)' : ' (image reference)') };
      return { type: 'link', raw: token.raw, href: target, text, tokens: [{ type: 'text', raw: label, text }] };
    });
    return originalInline.call(this, safe, style);
  }

  function renderToken(this: NativeMarkdown, token: Token, width: number, next?: string, style?: unknown): string[] {
    const frame = frames.get(this);
    if (bypass || disposed || !options.enabled() || !frame) return originalToken.call(this, token, width, next, style);
    const topLevel = frame.depth++ === 0;
    const previousInlineWidth = frame.inlineWidth;
    frame.inlineWidth = width;
    try {
      if (token.type === 'heading') {
        const depth = Math.max(1, Math.min(6, token.depth ?? 1));
        const title = originalToken.call(this, { ...token, depth: Math.min(2, depth) }, width, undefined, style);
        return spaceAfter(heading(tui, this.theme, depth, title, width), next);
      }
      if (token.type === 'list') {
        return list(tui, token, width, this.theme, (child, childWidth) => this.renderToken(child, childWidth, undefined, style),
          this.options.preserveOrderedListMarkers === true);
      }
      if (token.type === 'table') {
        frame.tables++;
        try {
          return spaceAfter(table(tui, token, width, this.theme, tokens => this.renderInlineTokens(tokens, style)), next);
        } finally { frame.tables--; }
      }
      if (token.type === 'paragraph' && token.tokens?.some(child => child.type === 'image') &&
          token.tokens.every(child => child.type === 'image' || child.type === 'br' || (child.type === 'text' && !child.text?.trim()))) {
        return spaceAfter(token.tokens.filter(child => child.type === 'image').flatMap(child => picture(this, child, width, style)), next);
      }
      const fence = token.type === 'code' ? /^ {0,3}(`{3,}|~{3,})/.exec(token.raw)?.[1] : undefined;
      const closing = token.raw.trimEnd().split('\n').at(-1) ?? '';
      const completeFence = Boolean(fence && token.raw.includes('\n') && isClosingFence(closing, fence));
      const isMathFence = token.type === 'code' && token.lang?.trim().toLowerCase() === 'math' && completeFence;
      const completeMath = token.type === 'latexBlock' && !token.pending;
      // Non-placeholder image backends need native, top-level reservation rows.
      // Completed expressions can upgrade while the rest of the answer streams.
      if (topLevel && !frame.draft && !this.defaultTextStyle?.bgColor && !frame.inBox && (completeMath || isMathFence) && token.text && frame.context &&
          frame.context.messageType !== 'assistant-thinking' && !placeholderMath() &&
          this.options.renderLatex !== false && options.images() && tui.getCapabilities().images &&
          frame.formulas.size < 64 && token.text.length <= 8192) {
        // The native lexer caches the FINAL transformed source, including
        // transformers registered after ours. Do not collide with their text.
        const source = this.cachedTokens?.deref()?.source ?? this.text;
        let codepoint = 0xe000 + frame.formulas.size;
        while (codepoint < 0xf800 && (source.includes(String.fromCharCode(codepoint)) ||
          frame.formulas.has(String.fromCharCode(codepoint)))) codepoint++;
        if (codepoint < 0xf800) {
          const marker = String.fromCharCode(codepoint);
          if (!frame.formulas.has(marker)) {
            frame.formulas.set(marker, { marker, source: token.text, raw: isMathFence ? `$$\n${token.text}\n$$` : token.raw });
            return next && next !== 'space' ? [marker, ''] : [marker];
          }
        }
      }
      if ((isMathFence || completeMath) && this.options.renderLatex !== false) {
        return spaceAfter(textEquation(this, token.text ?? '', isMathFence ? `$$\n${token.text}\n$$` : token.raw, width), next);
      }
      if (token.type === 'code') {
        const theme = this.theme;
        const lang = token.lang?.split(/\s+/)[0] || 'code';
        const code = token.text ?? '';
        let label = lang.toLowerCase() === 'mermaid' ? 'Mermaid · source' : lang;
        if (lang.toLowerCase() === 'mermaid' && options.visual && options.diagrams?.(frame.context?.isStreaming) !== false && completeFence &&
            frame.context?.messageType !== 'assistant-thinking') {
          let lines: string[];
          if (frame.visuals++ < 8 && (!frame.input || inputVisualAdmissions++ < 8)) {
            lines = options.visual({ kind: 'mermaid', source: code }, Math.max(1, width - 4), visualScope(frame));
          } else {
            lines = ['Preview limit · open /rich-markdown view'];
          }
          return spaceAfter(panel(tui, width, 'Mermaid', lines, paint(this)), next);
        }
        if (lang.toLowerCase() === 'mermaid' && !frame.draft && options.diagrams?.() !== false && !frame.context?.isStreaming && completeFence) {
          const drawing = diagrams.render(code, Math.max(1, width), tui, theme);
          label = drawing.label;
          if (drawing.lines) {
            const columns = Math.max(0, ...drawing.lines.map(line => tui.visibleWidth(line)));
            if (columns <= width - 4) return spaceAfter(panel(tui, width, label, drawing.lines, paint(this), { center: true }), next);
            // Keep a diagram that fits the available text columns rather than
            // rejecting it just because a decorative frame would cost four.
            const indent = ' '.repeat(Math.max(0, Math.floor((width - columns) / 2)));
            const rule = theme.codeBlockBorder('─'.repeat(Math.max(1, width)));
            return spaceAfter([theme.codeBlockBorder(tui.truncateToWidth(label, width, '')), rule,
              ...drawing.lines.map(line => indent + line), rule], next);
          }
        }
        const highlighted = theme.highlightCode?.(code, token.lang) ?? code.split('\n').map(line => theme.codeBlock(line));
        return spaceAfter(panel(tui, width, label, highlighted, paint(this)), next);
      }
      return originalToken.call(this, token, width, next, style);
    } finally { frame.depth--; frame.inlineWidth = previousInlineWidth; }
  }

  prototype[OWNER] = true;
  prototype.render = render;
  prototype.renderToken = renderToken;
  prototype.renderInlineTokens = renderInline;
  return {
    /** Attach through Pi's public, display-only transformer to identify host messages. */
    transform(markdown: string, context: MarkdownTransformContext) {
      if (current) current.context = context;
      return markdown;
    },
    invalidate() { generation++; },
    useDraft(component: TrackedComponent) { drafts.add(component); },
    useInput(component: TrackedComponent) { inputs.add(component); },
    beginInput(signature: string) {
      inputAdmissions = 0;
      inputVisualAdmissions = 0;
      if (signature !== inputSignature) { inputSignature = signature; inputEpoch++; inputKitty.reset(); options.clearVisual?.('input'); }
    },
    clearInput() { inputKitty.reset(); inputSignature = ''; inputEpoch++; options.clearVisual?.('input'); },
    clearDraft() { draftKitty.reset(); draftSignature = ''; options.clearVisual?.('draft'); },
    attachTerminal(terminal: { write(text: string): void }) {
      // Unwind in reverse order before reattaching nested writer observers.
      inputKitty.detachTerminal();
      draftKitty.detachTerminal();
      kitty.attach(terminal);
      draftKitty.attach(terminal);
      inputKitty.attach(terminal);
    },
    mathStatus() { return kitty.status(); },
    clearImages() { kitty.reset(); draftKitty.reset(); inputKitty.reset(); generation++; },
    dispose() {
      if (disposed) return;
      disposed = true;
      inputKitty.dispose();
      draftKitty.dispose();
      kitty.dispose();
      // Purge placeholders even from components retained across /reload.
      for (const ref of live) {
        const component = ref.deref();
        if (component) originalInvalidate.call(component);
      }
      live.clear();
      surfaces.dispose();
      diagrams.dispose();
      textMath.dispose();
      // Never overwrite a renderer installed after us.
      if (prototype.render === render) prototype.render = originalRender;
      if (prototype.renderToken === renderToken) prototype.renderToken = originalToken;
      if (prototype.renderInlineTokens === renderInline) prototype.renderInlineTokens = originalInline;
      delete prototype[OWNER];
    },
  };
}
