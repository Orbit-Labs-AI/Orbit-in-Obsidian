import { FileView, MarkdownView, type App, type WorkspaceLeaf } from "obsidian";
import { state, type Live } from "../component.ts";
import type { OpenNote } from "../host.ts";
import type { End, Life } from "../life.ts";

/** Words selected in what this view shows. While the focus is elsewhere the page has another selection, so the last one of the note counts: undefined. */
function selectedIn(view: FileView): boolean | undefined {
  if (view instanceof MarkdownView && view.getMode() === "source") return view.editor.somethingSelected();
  const found = view.containerEl.ownerDocument.getSelection();
  return found?.anchorNode && view.contentEl.contains(found.anchorNode) ? !found.isCollapsed : undefined;
}

/**
 * The note that the person came from: he may press in the sidebar, in a dialog or in another window and it stays, until something else
 * covers it or it is closed. Obsidian's activeEditor is no help, because a field of ours in a dialog sets it.
 */
export function openNote({ workspace, vault }: App, life: Life): () => Live<OpenNote | null> {
  const now = state<OpenNote | null>(null);
  let leaf: WorkspaceLeaf | null = null, heard: Document | null = null, deaf: End | null = null, mode: string | null = null;
  /** Outline and backlinks are views of a file too, but no note. */
  const beside = (one: WorkspaceLeaf) => !(one.view instanceof MarkdownView) && [workspace.leftSplit, workspace.rightSplit].some(side => side === one.getRoot());
  const look = () => {
    const view = leaf?.view, file = view instanceof FileView && view.containerEl.isShown() ? view.file : null, before = now.peek();
    if (!file) { now.value = mode = null; return; }
    const page = (view as FileView).containerEl.ownerDocument;
    if (page !== heard) { deaf?.(); heard = page; deaf = life.on(page, "selectionchange", look); }
    const past = mode;
    mode = view instanceof MarkdownView ? view.getMode() : "file";
    const selected = selectedIn(view as FileView) ?? (before?.path === file.path && past === mode && before.selected);
    if (before?.path !== file.path || before.selected !== selected) now.value = { path: file.path, selected };
  };
  const come = (next: WorkspaceLeaf | null) => {
    if (next?.view instanceof FileView && next.view.file && !beside(next)) leaf = next;
    look();
  };
  /** Obsidian knows the active leaf at once and tells of it a moment later. */
  const active = () => workspace.getActiveViewOfType(MarkdownView)?.leaf ?? null;
  const heardOf = [
    workspace.on("active-leaf-change", come), workspace.on("file-open", () => come(active() ?? workspace.getMostRecentLeaf())), workspace.on("layout-change", look),
  ], renamed = vault.on("rename", look);
  life.own(() => { for (const one of heardOf) workspace.offref(one); vault.offref(renamed); });
  workspace.onLayoutReady(() => { if (!life.ended) come(workspace.getMostRecentLeaf()); });
  return () => { come(active()); return now; };
}
