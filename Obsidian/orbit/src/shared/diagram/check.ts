import type { DiagramCheckEntry, DiagramCheckReport } from "../../contracts/diagram.ts";
import { FolderMapParseError, folderMapMermaid, parseFolderMap, validateFolderMap, type FolderMapLabels, type FolderVaultLike, type SplitViewLike } from "./folder-map.ts";
import { HeatmapParseError, detectHeatmapSource, parseHeatmap } from "./heatmap.ts";
import { peleErrorDetails, type PeleEngine } from "./pele.ts";
import { extractDiagramBlocks } from "./svg.ts";

export interface CheckDeps {
  readonly readNote?: (path: string) => Promise<{ readonly path: string; readonly text: string } | "folder" | "not-found" | null>;
  readonly getVault?: () => FolderVaultLike | null;
  readonly getSplit?: () => SplitViewLike | null;
  readonly getLabels?: () => FolderMapLabels;
  readonly loadPele?: () => Promise<PeleEngine | null>;
  readonly mountOptions?: () => Record<string, unknown>;
  readonly styleVersion?: () => number;
  readonly themeOn?: () => boolean;
  readonly isUnloaded?: () => boolean;
}

const DEFAULT_LABELS: FolderMapLabels = { upper: "Upper", middle: "Middle", agent: "Lower (Agent)" };
interface CachedCheck { readonly engine: PeleEngine | null; readonly ok: boolean; readonly type?: string; readonly error?: string; readonly errorLine?: number; readonly errorColumn?: number }

function toEntry(c: CachedCheck, line: number, count: number, isFile: boolean): DiagramCheckEntry {
  if (c.ok) return c.type ? { line, ok: true, type: c.type } : { line, ok: true };
  const e: { line: number; ok: boolean; type?: string; error?: string; errorLine?: number; errorColumn?: number } = { line, ok: false, error: c.error ?? "Error" };
  if (c.type) e.type = c.type;
  if (c.errorLine && c.errorLine > 0) {
    e.errorLine = (isFile ? line : 0) + Math.min(c.errorLine, Math.max(1, count));
    if (c.errorColumn && c.errorColumn > 0 && c.errorLine <= Math.max(1, count)) e.errorColumn = c.errorColumn;
  }
  return e;
}

export function createDiagramChecker(deps: CheckDeps) {
  const cache = new Map<string, CachedCheck>();
  const validate = (engine: PeleEngine | null, src: string, line: number, count: number, isFile: boolean, reqHead: boolean): DiagramCheckEntry => {
    const isHm = !reqHead || Boolean(detectHeatmapSource(src));
    const key = `p:${deps.styleVersion?.() ?? 0}:${Number(deps.themeOn?.() ?? true)}:${Number(isHm)}:${Number(reqHead)}\0${src}`;
    const hit = cache.get(key);
    if (hit && hit.engine === (isHm ? null : engine)) { cache.delete(key); cache.set(key, hit); return toEntry(hit, line, count, isFile); }
    let rec: CachedCheck;
    if (isHm) {
      try { parseHeatmap(src, { requireHeader: reqHead }); rec = { engine: null, ok: true, type: "heatmap" }; }
      catch (err) {
        rec = err instanceof HeatmapParseError
          ? { engine: null, ok: false, type: "heatmap", error: err.message, errorLine: err.line, errorColumn: err.column }
          : { engine: null, ok: false, type: "heatmap", error: err instanceof Error ? err.message : String(err) };
      }
    } else if (!engine) {
      rec = { engine: null, ok: false, error: "Renderer unavailable." };
    } else {
      try { const res = engine.render(src, deps.mountOptions?.() ?? {}); rec = { engine, ok: true, type: res.mermaidType ?? res.type ?? "mermaid" }; }
      catch (err) {
        const d = peleErrorDetails(err);
        rec = { engine, ok: false, error: d.message, ...(d.line > 0 ? { errorLine: d.line } : {}), ...(d.column > 0 ? { errorColumn: d.column } : {}) };
      }
    }
    if (!deps.isUnloaded?.()) {
      cache.delete(key);
      cache.set(key, rec);
      if (cache.size > 256) { const k = cache.keys().next().value; if (k !== undefined) cache.delete(k); }
    }
    return toEntry(rec, line, count, isFile);
  };

  async function check(target: string): Promise<DiagramCheckReport> {
    const input = String(target ?? "");
    const fail = (error: string): DiagramCheckReport => ({ path: input, engine: "pele", blocks: 0, failed: 1, results: [{ line: 0, ok: false, error }] });
    if (deps.isUnloaded?.()) return fail("Diagrams was unloaded.");
    const note = deps.readNote ? await deps.readNote(input) : null;
    if (deps.isUnloaded?.()) return fail("Diagrams was unloaded.");
    if (note === "folder") return fail("Folder, not a note.");
    if (note === "not-found") return fail("Note not found.");

    const isFile = note !== null, source = isFile ? note.text : input;
    const blocks = isFile ? extractDiagramBlocks(source) : [{
      line: 1,
      lang: /^folders(?:\s*[:：]|\s*$)/i.test(source.trimStart().split(/\r?\n/, 1)[0] ?? "") ? "orbit-folders" as const : "mermaid" as const,
      source,
      lineCount: source.split("\n").length,
    }];
    const needsPele = blocks.some(b => b.lang === "orbit-folders" || (b.lang === "mermaid" && !detectHeatmapSource(b.source)));
    const engine = needsPele && deps.loadPele ? await deps.loadPele() : null;
    if (deps.isUnloaded?.()) return fail("Diagrams was unloaded.");

    const vault = deps.getVault?.() ?? null, split = deps.getSplit?.() ?? null, labels = deps.getLabels?.() ?? DEFAULT_LABELS;
    const results: DiagramCheckEntry[] = [];
    for (const block of blocks) {
      if (deps.isUnloaded?.()) return fail("Diagrams was unloaded.");
      if (block.lang === "heatmap" || block.lang === "mermaid") {
        results.push(validate(block.lang === "mermaid" ? engine : null, block.source, block.line, block.lineCount, isFile, block.lang === "mermaid"));
        continue;
      }
      try {
        validateFolderMap(block.source, isFile ? vault : null);
        if (vault && engine) {
          const res = validate(engine, folderMapMermaid(vault, parseFolderMap(block.source), split, labels), block.line, block.lineCount, isFile, true);
          results.push(res.ok ? { line: block.line, ok: true, type: "orbit-folders" } : { line: block.line, ok: false, type: "orbit-folders", ...(res.error ? { error: res.error } : {}) });
        } else {
          results.push({ line: block.line, ok: true, type: "orbit-folders" });
        }
      } catch (err) {
        results.push(err instanceof FolderMapParseError
          ? { line: block.line, ok: false, type: "orbit-folders", error: err.message, errorLine: (isFile ? block.line : 0) + err.line, errorColumn: err.column }
          : { line: block.line, ok: false, type: "orbit-folders", error: err instanceof Error ? err.message.split("\n")[0]! : String(err) });
      }
    }
    return { path: isFile ? note.path : null, engine: "pele", blocks: results.length, failed: results.filter(r => !r.ok).length, results };
  }

  return { check, clearCache() { cache.clear(); } };
}
