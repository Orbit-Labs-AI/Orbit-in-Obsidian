import { FileView, MarkdownView, TFile, type App, type WorkspaceLeaf } from "obsidian";
import { FileText } from "../../shared/markdown/text.ts";
import { state, type Live } from "../component.ts";
import type { Notes, OpenNote, Picked } from "../host.ts";
import type { End, Life } from "../life.ts";
import type { Sections } from "./reading.ts";

const inSource = (view: FileView | null | undefined): boolean => view instanceof MarkdownView && view.getMode() === "source";

/** What is selected in a drawn view. While the focus is elsewhere the page has another selection, so the last one of the note counts: undefined. */
function drawnIn(view: FileView): Range | null | undefined {
  const found = view.containerEl.ownerDocument.getSelection();
  return found?.anchorNode && view.contentEl.contains(found.anchorNode) ? found.isCollapsed ? null : found.getRangeAt(0).cloneRange() : undefined;
}

/**
 * The note that the person came from: he may press in the sidebar, in a dialog or in another window and it stays, until something else
 * covers it or it is closed. Obsidian's activeEditor is no help, because a field of ours in a dialog sets it.
 */
export function openNote({ workspace, vault }: App, life: Life, sections: Sections): { now(): Live<OpenNote | null>; readonly notes: Notes } {
  const now = state<OpenNote | null>(null);
  let leaf: WorkspaceLeaf | null = null, heard: Document | null = null, deaf: End | null = null, mode: string | null = null, drawn: Range | null = null;
  /** Outline and backlinks are views of a file too, but no note. */
  const beside = (one: WorkspaceLeaf) => !(one.view instanceof MarkdownView) && [workspace.leftSplit, workspace.rightSplit].some(side => side === one.getRoot());
  const look = () => {
    const view = leaf?.view, file = view instanceof FileView && view.containerEl.isShown() ? view.file : null, before = now.peek();
    if (!file) { now.value = mode = drawn = null; return; }
    const page = (view as FileView).containerEl.ownerDocument;
    if (page !== heard) { deaf?.(); heard = page; deaf = life.on(page, "selectionchange", look); }
    const past = mode;
    mode = view instanceof MarkdownView ? view.getMode() : "file";
    if (inSource(view as FileView)) drawn = null;
    else {
      const found = drawnIn(view as FileView);
      if (found !== undefined || before?.path !== file.path || past !== mode) drawn = found ?? null;
    }
    const selected = inSource(view as FileView) ? (view as MarkdownView).editor.somethingSelected() : drawn !== null;
    if (before?.path !== file.path || before.selected !== selected) now.value = { path: file.path, selected };
  };
  const come = (next: WorkspaceLeaf | null) => {
    if (next?.view instanceof FileView && next.view.file && !beside(next)) {
      if (leaf !== next) drawn = null;
      leaf = next;
    }
    look();
  };
  /** Obsidian knows the active leaf at once and tells of it a moment later. */
  const active = () => workspace.getActiveViewOfType(MarkdownView)?.leaf ?? null;
  const heardOf = [
    workspace.on("active-leaf-change", come), workspace.on("file-open", () => come(active() ?? workspace.getMostRecentLeaf())), workspace.on("layout-change", look),
  ], renamed = vault.on("rename", look);
  life.own(() => { for (const one of heardOf) workspace.offref(one); vault.offref(renamed); });
  workspace.onLayoutReady(() => { if (!life.ended) come(workspace.getMostRecentLeaf()); });
  const showing = (path: string) => [...leaf ? [leaf] : [], ...workspace.getLeavesOfType("markdown")].find(({ view }) => view instanceof MarkdownView && view.file?.path === path) ?? null;
  const notes: Notes = {
    picked(): Picked | null {
      come(active());
      const view = leaf?.view, path = now.peek()?.path;
      if (!path || !now.peek()!.selected || !(view instanceof MarkdownView)) return null;
      if (inSource(view)) {
        const { editor } = view, text = editor.getValue();
        const spans = editor.listSelections().map(({ anchor, head }) => [editor.posToOffset(anchor), editor.posToOffset(head)] as const).map(([a, b]) => ({ from: Math.min(a, b), to: Math.max(a, b) }));
        return { path, text, spans: spans.filter(({ from, to }) => text.slice(from, to).trim()) };
      }
      const text = view.getViewData(), span = drawn && sections.spanOf(drawn, path, text);
      return { path, text: new FileText(text).text, spans: span ? [span] : [] };
    },
    async text(path) {
      const { view } = showing(path) ?? {}, file = vault.getAbstractFileByPath(path);
      return view instanceof MarkdownView ? view.getViewData() : file instanceof TFile ? vault.cachedRead(file) : null;
    },
    async show(path, span, current) {
      const file = vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return;
      const place = showing(path) ?? workspace.getLeaf(false);
      if (!(place.view instanceof FileView) || place.view.file !== file) await place.openFile(file);
      await workspace.revealLeaf(place);
      workspace.setActiveLeaf(place, { focus: true });
      const { view } = place;
      if (!span || !(view instanceof MarkdownView) || view.file?.path !== path || current && !current(view.getViewData())) return;
      if (inSource(view)) {
        const from = view.editor.offsetToPos(span.from), to = view.editor.offsetToPos(span.to);
        view.editor.setSelection(from, to);
        view.editor.scrollIntoView({ from, to }, true);
      } else view.setEphemeralState({ line: new FileText(view.getViewData()).text.slice(0, span.from).split("\n").length - 1 });
    },
  };
  return { now: () => { come(active()); return now; }, notes };
}
