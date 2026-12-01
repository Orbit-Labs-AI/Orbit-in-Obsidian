import { basename, join } from 'node:path';
import { homedir } from 'node:os';
import { Lexer, type Token, type Tokens } from 'marked';
import type { ExtensionUIContext } from '@earendil-works/pi-coding-agent';
import type { Markdown, TUI } from '@earendil-works/pi-tui';
import { DraftImages } from './draft-images.ts';
import { ThumbnailCache } from './thumbnail-cache.ts';
import { renderThumbnail } from './thumbnails.ts';
import { usableProtocol } from './terminal.ts';

type Tui = typeof import('@earendil-works/pi-tui');
const MAX_SOURCE = 16_384;
const raster = /\.(?:png|jpe?g|gif|webp)$/i;
const control = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;
const escapeMarkdown = (text: string) => text.replace(/[\\`*_[\]<>!]/g, '\\$&');

/** Local references only; no shell execution, environment substitution or URL fetch. */
function localReference(value: string): string | undefined {
  if (value.startsWith('@')) value = value.slice(1);
  if (!value || value.length > 8192 || control.test(value) || /^[\\/]{2}/.test(value)) return;
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) {
    if (!/^file:\/\/\//i.test(value)) return;
    try {
      const url = new URL(value);
      if (url.hostname || url.search || url.hash || !raster.test(url.pathname)) return;
    } catch { return; }
  } else if (!raster.test(value) || /[<>|]/.test(value)) return;
  return value.startsWith('~/') ? join(homedir(), value.slice(2)) : value;
}

/** Recognize complete shell-quoted/escaped drop paths, never evaluate them. */
function pathLine(line: string): string[] | undefined {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('`') || trimmed.startsWith('![')) return;
  const words: string[] = [];
  let word = '', quote = '', started = false;
  for (let i = 0; i < trimmed.length; i++) {
    const char = trimmed[i];
    if (char === '\\' && quote !== "'") {
      if (i + 1 >= trimmed.length) return;
      word += trimmed[++i]; started = true;
    } else if (quote) {
      if (char === quote) quote = ''; else word += char;
    } else if (char === '"' || char === "'") {
      quote = char; started = true;
    } else if (/\s/.test(char)) {
      if (started) { words.push(word); word = ''; started = false; }
    } else { word += char; started = true; }
  }
  if (quote) return;
  if (started) words.push(word);
  const paths = words.map(localReference);
  if (paths.length && paths.every(path => path !== undefined)) return paths as string[];
  // Native clipboard file paths can contain unquoted spaces. Require an
  // explicit path prefix, not a prose sentence ending with an image name.
  if (/^(?:@?(?:\/|\.\.?\/|~\/)|file:\/\/\/)/i.test(trimmed) && !/["'\\]/.test(trimmed)) {
    const path = localReference(trimmed);
    if (path) return [path];
  }
}

export function imageName(href: string): string {
  try {
    const path = /^file:/i.test(href) ? decodeURIComponent(new URL(href).pathname) : href;
    return basename(path).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 160) || 'Image';
  } catch { return 'Image'; }
}

/** The resulting Markdown is a view, never a replacement for editor text. */
export function parseDraft(source: string, onImageLine?: (line: number, paths: string[]) => void):
  { markdown: string; images: string[]; limited: boolean } {
  if (source.length > MAX_SOURCE) return { markdown: '', images: [], limited: true };
  const images: string[] = [];
  const label = (href: string) => {
    const path = localReference(href);
    if (path && !images.includes(path) && images.length < 4) images.push(path);
    return `**Image · ${escapeMarkdown(path ? imageName(path) : 'external reference')}**`;
  };
  function inline(raw: string, tokens?: Token[]): string {
    if (!tokens) return raw;
    let cursor = 0, output = '';
    for (const token of tokens) {
      const offset = raw.indexOf(token.raw, cursor);
      if (offset < 0) continue;
      output += raw.slice(cursor, offset);
      if (token.type === 'image') output += label(token.href);
      else if (token.type === 'codespan' || token.type === 'html') output += token.raw;
      else output += inline(token.raw, 'tokens' in token ? token.tokens : undefined);
      cursor = offset + token.raw.length;
    }
    return output + raw.slice(cursor);
  }
  const hasCode = (tokens?: Token[]): boolean => Boolean(tokens?.some(token =>
    token.type === 'codespan' || ('tokens' in token && hasCode(token.tokens))));
  let sourceOffset = 0, sourceLine = 0;
  const markdown = Lexer.lex(source).map(token => {
    const offset = onImageLine ? source.indexOf(token.raw, sourceOffset) : -1;
    if (offset >= 0) sourceLine += source.slice(sourceOffset, offset).split('\n').length - 1;
    const tokenLine = sourceLine;
    if (offset >= 0) {
      sourceOffset = offset + token.raw.length;
      sourceLine += token.raw.split('\n').length - 1;
    }
    if (token.type === 'code' || token.type === 'html' || /\$|\\[([]/.test(token.raw)) return token.raw;
    if (token.type === 'paragraph') {
      // Keep code spans intact, even when a multiline span crosses a path line.
      if (!hasCode(token.tokens)) {
        const lines = token.raw.split('\n');
        if (lines.some(line => pathLine(line))) {
          return lines.map((line, index) => {
            const paths = pathLine(line);
            if (!paths) return inline(line, Lexer.lexInline(line));
            const result = paths.map(label).join('\n\n');
            if (offset >= 0 && paths.every(path => images.includes(path))) onImageLine?.(tokenLine + index, paths);
            return result;
          }).join('\n');
        }
      }
    }
    if (token.type === 'list') return inline(token.raw, token.items.flatMap((item: Tokens.ListItem) => item.tokens));
    return inline(token.raw, 'tokens' in token ? token.tokens : undefined);
  }).join('');
  return { markdown, images, limited: false };
}

/** Source line numbers eligible for compact labels in Pi's default editor. */
export function draftImageLines(source: string): Map<number, string[]> {
  const lines = new Map<number, string[]>();
  if (!/^\s*(?:\/[\w-]+(?:\s|$)|!(?!\[))/.test(source)) {
    parseDraft(source, (line, paths) => lines.set(line, paths));
  }
  return lines;
}

export interface DraftOptions {
  ui: Pick<ExtensionUIContext, 'getEditorText' | 'confirm' | 'theme'>;
  host: TUI;
  cwd: string;
  enabled(): boolean;
  /** Keep the old dock opt-in while sharing bounded image access with input. */
  dock?(): boolean;
  showImages(): boolean;
  markdownTheme(): ConstructorParameters<Tui['Markdown']>[3];
  useDraft(component: Markdown): void;
  useInput?(component: Markdown): void;
  renderImage?(source: string, width: number, rows: number, scope: 'draft' | 'input'): string[];
  clearMath(): void;
  /** Revoke derived visual data without disturbing transcript caches. */
  clearVisuals?(): void;
  requestRender(): void;
}

/** Read-only dock: no editor factory, input hook, timer polling or context entry.
 * Native editor redraws sample the draft after editing, paste, undo or history.
 * Image/equation completions request their own bounded repaint. */
export function createDraftPreview(tui: Tui, options: DraftOptions) {
  let disposed = false;
  let source = '', parsed = parseDraft('');
  let imageSelection = '[]';
  let markdown: Markdown | undefined;
  const inputViews = new Map<string, Markdown>();
  const native = new Map<string, { image: InstanceType<Tui['Image']>; key: string }>();
  const repaint = () => { if (!disposed) options.requestRender(); };
  const images = new DraftImages({ cwd: options.cwd, onChange: repaint,
    dimensions: (data, mime) => tui.getImageDimensions(data, mime) ?? undefined });
  const thumbnails = new ThumbnailCache({ cwd: options.cwd, onChange: repaint,
    dimensions: (data, mime) => tui.getImageDimensions(data, mime) ?? undefined });

  function removeNative(href: string) {
    const image = native.get(href)?.image;
    native.delete(href);
    const id = image?.getImageId();
    if (id !== undefined) {
      try { options.host.terminal.write(tui.deleteKittyImage(id)); } catch { /* Closing terminal. */ }
    }
  }
  function sync() {
    const text = options.enabled() ? options.ui.getEditorText() : '';
    // Shell and slash commands are not Markdown prompts. Absolute image paths
    // contain a further slash and remain eligible for file-reference previews.
    const next = /^\s*(?:\/[\w-]+(?:\s|$)|!(?!\[))/.test(text) ? '' : text;
    if (next !== source) {
      source = next;
      parsed = parseDraft(source);
      inputViews.clear();
      options.clearMath();
      if (!source) options.clearVisuals?.();
      markdown?.setText(parsed.markdown);
    }
    const selected = options.showImages() ? parsed.images : [];
    const selection = JSON.stringify(selected);
    if (selection !== imageSelection) {
      imageSelection = selection;
      options.clearVisuals?.();
    }
    images.update(selected);
    for (const href of native.keys()) if (!options.showImages() || options.dock?.() === false || !parsed.images.includes(href)) removeNative(href);
  }
  function imageCard(href: string, width: number, height: number, pixels: boolean): string[] {
    const theme = options.ui.theme;
    const fit = (text: string) => tui.truncateToWidth(text, width, '…');
    const caption = `[Image · ${imageName(href)}]`;
    if (!options.showImages() || !parsed.images.includes(href)) return [fit(theme.fg('muted', caption))];
    const state = images.get(href);
    if (state?.state !== 'ready' || !state.data || !state.mime || !state.dimensions) {
      let hint = 'loading preview…';
      if (state?.state === 'blocked') hint = 'Ctrl+Alt+I to allow preview';
      else if (state?.state === 'unavailable') hint = 'preview unavailable';
      return [fit(theme.fg('muted', `${caption} · ${hint}`))];
    }
    const { data, mime, dimensions } = state;
    const lines = [fit(theme.fg('muted', caption))];
    const remaining = Math.min(6, height - 1);
    if (remaining < 1) return lines;
    if (options.renderImage && remaining > 1) {
      lines.push(...options.renderImage(`data:${mime};base64,${data}`, width, remaining - 1, pixels ? 'draft' : 'input'));
      return lines;
    }
    const cell = tui.getCellDimensions(), protocol = tui.getCapabilities().images;
    const safeWidth = protocol === 'iterm2' ? Math.floor(remaining * cell.heightPx *
      dimensions.widthPx / (dimensions.heightPx * cell.widthPx)) : 48;
    // Native image reservation rows are safe only in the bounded dock. The
    // scrollable input uses ordinary ANSI cells so clipping cannot orphan pixels.
    if (pixels && safeWidth >= 1 && usableProtocol(protocol, options.host.mode === 'fullscreen')) {
      const maxWidth = Math.max(1, Math.min(48, width, safeWidth));
      const key = `${remaining}:${maxWidth}:${mime}`;
      let cached = native.get(href);
      if (cached?.key !== key) {
        removeNative(href);
        cached = { key, image: new tui.Image(data, mime, { fallbackColor: text => options.ui.theme.fg('dim', text) },
          { maxWidthCells: maxWidth, maxHeightCells: remaining, filename: imageName(href) }, dimensions) };
        native.set(href, cached);
      }
      try {
        const bitmap = cached.image.render(width);
        if (bitmap.length <= remaining) lines.push(...bitmap);
      } catch { lines.push(fit(theme.fg('dim', 'Image preview unavailable'))); }
    } else {
      const aspect = 2 * cell.widthPx / cell.heightPx;
      const columns = Math.max(1, Math.min(32, width,
        Math.floor(2 * remaining * dimensions.widthPx / (dimensions.heightPx * aspect))));
      const thumb = thumbnails.get(`data:${mime};base64,${data}`, columns, aspect);
      const mode = tui.getTerminalColorMode();
      const bitmap = thumb ? renderThumbnail(thumb, {
        foreground: (r, g, b) => tui.foregroundAnsi(tui.rgbColor(r, g, b), mode),
        background: (r, g, b) => tui.backgroundAnsi(tui.rgbColor(r, g, b), mode),
      }) : [];
      if (bitmap.length && bitmap.length <= remaining) lines.push(...bitmap);
      else lines.push(fit(theme.fg('dim', 'Image ready · pixel preview needs a compatible terminal')));
    }
    return lines;
  }
  return {
    renderInput(text: string, width: number): string[] {
      if (disposed || !options.enabled() || !options.useInput || width < 1) return [];
      sync();
      const part = parseDraft(text);
      if (part.limited) return [];
      const imageOnly = part.images.length > 0 && Lexer.lex(part.markdown).every(token =>
        token.type === 'space' || token.type === 'def' || token.type === 'paragraph' &&
          token.raw.trim().split('\n').filter(line => line.trim()).every(line => /^\*\*Image · .*\*\*$/.test(line)));
      const lines: string[] = [];
      if (!imageOnly) {
        let component = inputViews.get(part.markdown);
        if (!component) {
          if (inputViews.size >= 128) inputViews.clear();
          component = new tui.Markdown(part.markdown, 0, 0, options.markdownTheme());
          options.useInput(component);
          inputViews.set(part.markdown, component);
        }
        lines.push(...component.render(width));
        while (lines.length) {
          const tail = lines.at(-1);
          if (tail === undefined || tui.stripTerminalSequences(tail).trim()) break;
          lines.pop();
        }
      }
      for (const href of part.images) lines.push(...imageCard(href, width, 5, false));
      return lines;
    },
    async approveImages() {
      if (disposed || !options.enabled() || !options.showImages()) return;
      sync();
      await images.approve(async (names, signal) => {
        const accepted = await options.ui.confirm('Allow local draft image previews?',
          names.join('\n') + '\n\nRead only these exact files for this draft. Nothing is uploaded or added to the model request by this preview. Removing the reference revokes permission.', { signal });
        // An open dialog does not necessarily redraw the editor. Recheck now.
        if (!disposed) sync();
        return accepted && !disposed;
      });
    },
    render(width: number): string[] {
      if (disposed || width < 1) return [];
      sync();
      if (!source.trim() || options.dock?.() === false) return [];
      const theme = options.ui.theme;
      const fit = (text: string) => tui.truncateToWidth(text, width, '…');
      const rows = options.host.terminal?.rows ?? 40;
      const height = Math.max(1, Math.min(18, Math.floor(rows * 0.35)));
      if (parsed.limited) return [fit(theme.fg('muted', 'Live preview paused · draft exceeds 16,384 characters'))];
      if (height < 3) return [fit(theme.fg('muted', 'Live draft · source below'))];
      if (!markdown) {
        markdown = new tui.Markdown(parsed.markdown, 0, 0, options.markdownTheme());
        options.useDraft(markdown);
      }
      const lines = [fit(theme.fg('accent', 'Live draft · source below'))];
      const body = markdown.render(width);
      const imageRows = options.showImages() && parsed.images.length ? Math.min(height - 3, 7) : 0;
      const textRows = Math.max(1, height - 1 - imageRows);
      // Tail follows typing; truncated output is explicitly labeled. Draft math
      // uses ordinary Kitty cells or text, never native image reservation rows.
      if (body.length > textRows) {
        if (textRows > 1) lines.push(fit(theme.fg('dim', '… earlier draft content')));
        lines.push(...body.slice(-(textRows > 1 ? textRows - 1 : 1)));
      } else lines.push(...body);
      if (!options.showImages()) return lines;
      for (const href of parsed.images) {
        if (lines.length >= height - 1) break;
        lines.push(...imageCard(href, width, height - lines.length - 1, true));
      }
      return lines;
    },
    invalidate() {
      inputViews.clear();
      markdown = undefined; // Rebuild with the active theme, not saved ANSI colors.
      for (const entry of native.values()) entry.image.invalidate();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const href of native.keys()) removeNative(href);
      images.dispose();
      thumbnails.dispose();
      options.clearMath();
      options.clearVisuals?.();
      inputViews.clear();
      source = '';
      parsed = parseDraft('');
      markdown = undefined;
    },
  };
}
