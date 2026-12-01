import { render } from 'grok-mermaid';
import type { MarkdownTheme } from '@earendil-works/pi-tui';

type Tui = Pick<typeof import('@earendil-works/pi-tui'), 'visibleWidth'>;

/** Bounded terminal layout only: no browser, SVG execution, or network. */
export function createDiagramRenderer() {
  const cache = new Map<string, { art: ReturnType<typeof render>; cost: number }>();
  let bytes = 0;
  return {
    render(source: string, width: number, tui: Tui, theme: MarkdownTheme): { lines?: string[]; label: string } {
      if (!source || source.length > 8192 || source.split('\n').length > 160) return { label: 'Mermaid · source' };
      let art = cache.get(source)?.art;
      if (!cache.has(source)) {
        try { art = render(source); } catch { art = null; }
        // Grok can shorten labels with an ellipsis without reporting a warning.
        // Conservatively retain source in that case, as well as for partial
        // parses and excessively large drawings. Never hide omitted content.
        if (art && (art.warnings.length || art.plain.some(line => line.includes('…')) ||
          art.width > 512 || art.plain.length > 160 || art.width * art.plain.length > 40_000)) art = null;
        const cost = 2 * source.length + (art ? 4 * art.width * art.plain.length +
          art.styled.reduce((total, row) => total + row.length * 64, 0) : 0);
        cache.set(source, { art: art ?? null, cost });
        bytes += cost;
        while (cache.size > 128 || bytes > 2 * 1024 * 1024) {
          const oldest = cache.keys().next().value;
          if (oldest === undefined) break;
          bytes -= cache.get(oldest)?.cost ?? 0;
          cache.delete(oldest);
        }
      }
      if (!art) return { label: 'Mermaid · source' };
      if (art.width > width || art.plain.some(line => tui.visibleWidth(line) > width)) {
        return { label: `Mermaid · source · needs ${art.width} columns` };
      }
      const lines = art.styled.map(row => row.map(span => {
        switch (span.cls) {
          case 'border': return theme.codeBlockBorder(span.text);
          case 'edge': return theme.heading(span.text);
          case 'edgeLabel': return theme.quote(span.text);
          case 'title': return theme.bold(span.text);
          default: return span.text;
        }
      }).join(''));
      const columns = Math.max(0, ...lines.map(line => tui.visibleWidth(line)));
      if (columns > width) return { label: `Mermaid · source · needs ${columns} columns` };
      return { lines, label: 'Mermaid · diagram' };
    },
    dispose() { cache.clear(); bytes = 0; },
  };
}
