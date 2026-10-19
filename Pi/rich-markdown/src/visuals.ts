import { createHash } from 'node:crypto';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { loadImages } from './assets.ts';
import { DraftImages } from './draft-images.ts';
import { imageName, parseDraft } from './draft.ts';
import { VisualCache } from './visual-cache.ts';
import { createVisualPainter } from './visual-painter.ts';
import { visualViewport } from './visual-geometry.mjs';
import type { VisualSource } from './visual-types.ts';

type Tui = typeof import('@earendil-works/pi-tui');
export type VisualScope = 'transcript' | 'draft' | 'input';
export interface VisualItem extends VisualSource { title: string }

/** Read-only selection; never infer a diagram from thinking/tool content. */
export function collectVisuals(tui: Tui, source: string): VisualItem[] {
  if (Buffer.byteLength(source, 'utf8') > 256_000) return [];
  const result: VisualItem[] = [];
  const images = new Set<string>();
  const image = (href: string, title?: string) => {
    if (result.length >= 64 || images.has(href)) return;
    images.add(href);
    result.push({ kind: 'image', source: href, title: `Image · ${title || imageName(href)}` });
  };
  try {
    const parser = new tui.Marked();
    parser.walkTokens(parser.lexer(source), token => {
      if (result.length >= 64) return;
      if (token.type === 'image') image(token.href, token.text);
      if (token.type !== 'code' || token.lang?.trim().split(/\s+/)[0]?.toLowerCase() !== 'mermaid') return;
      const fence = /^ {0,3}(`{3,}|~{3,})/.exec(token.raw)?.[1];
      if (!fence || !new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`).test(token.raw.trimEnd().split('\n').at(-1) ?? '')) return;
      result.push({ kind: 'mermaid', source: token.text, title: `Mermaid · ${result.length + 1}` });
    });
    for (const href of parseDraft(source).images) image(href);
    return result;
  } catch { return []; } // Never surface a parser diagnostic containing draft text.
}

interface ImageEntry { state: 'loading' | 'ready' | 'error'; data?: string }

/** One session's bounded inline images and independent per-surface placements. */
export function createVisuals(tui: Tui, options: {
  cwd: string; enabled(): boolean; images(): boolean; fullscreen(): boolean;
  rows(): number; theme(): 'dark' | 'light'; onChange(): void;
}) {
  let disposed = false, epoch = 0, imageBytes = 0, active = false;
  let controller = new AbortController();
  const listeners = new Set<() => void>();
  const changed = () => {
    if (disposed) return;
    try { options.onChange(); } catch { /* A closing UI must not break reader cleanup. */ }
    for (const callback of listeners) { try { callback(); } catch { /* Independent subscribers. */ } }
  };
  const cache = new VisualCache({ onChange: changed });
  // Never let an authorized draft image survive in the transcript's cache.
  const draftCache = new VisualCache({ onChange: changed });
  const painters = Object.fromEntries((['transcript', 'draft', 'input'] as const).map(scope =>
    [scope, createVisualPainter(tui, { enabled: () => !disposed && options.enabled(), images: options.images,
      fullscreen: options.fullscreen })])) as Record<VisualScope, ReturnType<typeof createVisualPainter>>;
  const images = new Map<string, ImageEntry>();
  const queue: { href: string; entry: ImageEntry; epoch: number }[] = [];
  let terminal: { write(text: string): void } | undefined;
  let geometry = '';

  async function pump() {
    if (active || disposed || !queue.length) return;
    active = true;
    const job = queue.shift()!;
    try {
      const data = (await loadImages([job.href], { cwd: options.cwd, signal: controller.signal })).get(job.href);
      if (disposed || job.epoch !== epoch) return;
      if (data && imageBytes + data.length * 2 <= 24 * 1024 * 1024) {
        imageBytes += data.length * 2;
        Object.assign(job.entry, { state: 'ready', data });
      } else job.entry.state = 'error';
      changed();
    } catch { if (job.epoch === epoch) { job.entry.state = 'error'; changed(); } }
    finally { active = false; void pump(); }
  }
  function image(href: string): ImageEntry {
    // Remote images never cause TUI network requests. Large embedded references
    // are bounded before hashing, allocation or filesystem work.
    if (!href || href.length > 256_000 || /^https?:|^[\\/]{2}/i.test(href)) return { state: 'error' };
    const key = createHash('sha256').update(href).digest('hex');
    const known = images.get(key);
    if (known) return known;
    if (images.size >= 64 || queue.length >= 8) return { state: 'error' };
    const entry: ImageEntry = { state: 'loading' };
    images.set(key, entry);
    queue.push({ href, entry, epoch });
    void pump();
    return entry;
  }
  function clearScope(scope: VisualScope) { painters[scope].clear(); }
  function clearDraftData() {
    draftCache.clear();
    clearScope('input'); clearScope('draft');
  }
  function clear() {
    epoch++;
    controller.abort(); controller = new AbortController();
    queue.length = 0; images.clear(); imageBytes = 0; cache.clear(); draftCache.clear();
    for (const scope of ['input', 'draft', 'transcript'] as const) clearScope(scope);
    changed();
  }
  return {
    cache, draftCache,
    subscribe(callback: () => void) { listeners.add(callback); return () => { listeners.delete(callback); }; },
    attach(next: { write(text: string): void }) {
      if (terminal === next) return;
      for (const scope of ['input', 'draft', 'transcript'] as const) painters[scope].detach?.();
      terminal = next;
      for (const scope of ['transcript', 'draft', 'input'] as const) painters[scope].attach(next);
    },
    detach() {
      for (const scope of ['input', 'draft', 'transcript'] as const) painters[scope].detach?.();
      terminal = undefined;
    },
    clearScope,
    clearDraftData,
    clear,
    /** Raw image data is accepted only from an already authorized draft loader. */
    render(source: VisualSource, width: number, scope: VisualScope, authorized = false, maxRows?: number): string[] {
      const painter = painters[scope];
      const fit = (text: string) => tui.truncateToWidth(text, Math.max(1, width), '…');
      if (!options.enabled() || !options.images() || disposed) return [fit('Images disabled · terminal.showImages')];
      const mode = painter.mode(), cell = tui.getCellDimensions();
      const signature = `${cell.widthPx}:${cell.heightPx}:${tui.getCapabilities().images}:${options.fullscreen()}:${options.theme()}`;
      if (signature !== geometry) {
        geometry = signature;
        for (const target of Object.values(painters)) target.clear();
      }
      const available = scope === 'input' ? Math.max(1, Math.floor(options.rows() * 0.3) - 4) :
        scope === 'draft' ? Math.max(1, Math.min(18, Math.floor(options.rows() * 0.35)) - 4) : Math.max(1, Math.min(24, Math.floor(options.rows() * 0.6)));
      const viewport = visualViewport(Math.max(1, Math.min(width, mode === 'ansi' ? 64 : 240)),
        Math.max(1, Math.min(maxRows ?? available, available, mode === 'ansi' ? 20 : 100)),
        mode === 'ansi' ? 1 : Number.isFinite(cell.widthPx) && cell.widthPx >= 1 ? cell.widthPx : 8,
        mode === 'ansi' ? 2 : Number.isFinite(cell.heightPx) && cell.heightPx >= 1 ? cell.heightPx : 16);
      let data = source.source;
      if (source.kind === 'image' && !authorized) {
        if (scope !== 'transcript') return [fit('Image reference · draft previews require the exact-file loader')];
        const entry = image(data);
        if (entry.state !== 'ready') return [fit(entry.state === 'loading' ? 'Loading local image…' : 'Image unavailable · remote/outside files are not read automatically')];
        data = entry.data!;
      }
      const state = (scope === 'transcript' ? cache : draftCache).get({ ...source, source: data, ...viewport, theme: options.theme() });
      if (state.state !== 'ready') return [fit(state.state === 'loading' ? 'Rendering locally…' : 'Visual unavailable · check Chrome, syntax and rendering limits')];
      const bitmap = painter.paint(state.frame, state.key, viewport.columns, viewport.rows);
      if (!bitmap) return [fit('Visual unavailable · graphics budget reached')];
      const label = painter.mode() === 'ansi' ? 'ANSI preview' : 'Fit';
      const hint = scope === 'transcript' ? '/rich-markdown view to zoom' : 'Ctrl+Alt+V to zoom';
      const indent = ' '.repeat(Math.max(0, Math.floor((width - Math.max(...bitmap.map(line => tui.visibleWidth(line)))) / 2)));
      return [...bitmap.map(line => indent + line), fit(`${label} · ${hint}`)];
    },
    async dispose() {
      if (disposed) return;
      disposed = true; epoch++; controller.abort(); queue.length = 0; images.clear(); listeners.clear();
      for (const scope of ['input', 'draft', 'transcript'] as const) painters[scope].dispose();
      const cleanup = await Promise.allSettled([draftCache.dispose(), cache.dispose()]);
      if (cleanup.some(result => result.status === 'rejected')) throw new Error('Visual browser cleanup could not be verified.');
    },
  };
}

/** Viewer permission is local to this invocation, never a directory allowlist. */
export async function viewerSource(item: VisualItem, ctx: ExtensionContext, tui: Tui, signal: AbortSignal): Promise<VisualSource | undefined> {
  if (item.kind === 'mermaid') return { kind: 'mermaid', source: item.source };
  if (/^https?:|^[\\/]{2}/i.test(item.source)) return;
  if (item.source.startsWith('data:')) {
    if (item.source.length > 256_000) return;
    const data = (await loadImages([item.source], { cwd: ctx.cwd, signal })).get(item.source);
    return data ? { kind: 'image', source: data } : undefined;
  }
  let notify: (() => void) | undefined;
  const loader = new DraftImages({ cwd: ctx.cwd, dimensions: (data, mime) => tui.getImageDimensions(data, mime) ?? undefined,
    onChange: () => notify?.() });
  const settle = () => new Promise<void>(resolve => {
    let timer: ReturnType<typeof setTimeout>;
    const finish = () => { clearTimeout(timer); notify = undefined; signal.removeEventListener('abort', finish); resolve(); };
    const check = () => { if (loader.get(item.source)?.state !== 'loading' || signal.aborted) finish(); };
    notify = check; timer = setTimeout(finish, 6000); signal.addEventListener('abort', finish, { once: true }); check();
  });
  try {
    loader.update([item.source]);
    await settle();
    if (signal.aborted) return;
    if (loader.get(item.source)?.state === 'blocked') {
      await loader.approve((names, approvalSignal) => ctx.ui.confirm('Allow this local image in the viewer?',
        names.join('\n') + '\n\nRead only these exact files for this viewer. Nothing is uploaded or attached to a model request.',
        { signal: AbortSignal.any([signal, approvalSignal]) }));
      await settle();
    }
    const state = loader.get(item.source);
    return !signal.aborted && state?.state === 'ready' ? { kind: 'image', source: `data:${state.mime};base64,${state.data}` } : undefined;
  } finally { loader.dispose(); }
}
