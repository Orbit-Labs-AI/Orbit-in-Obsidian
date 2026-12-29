import { FileView, MarkdownView, TFile, type App, type WorkspaceLeaf } from "obsidian";
import { FileText } from "../../shared/markdown/text.ts";
import { state, type Child, type Ground, type Live, type State } from "../component.ts";
import type { Cursor, Host, Notes, OpenNote, Picked } from "../host.ts";
import type { End, Life, Win } from "../life.ts";
import { mount, type Mounted } from "../mount.ts";
import { caretOf, nextCaretStamp } from "../note-layer/caret.ts";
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
  const readingStamp = new WeakMap<WorkspaceLeaf, number>();
  /** Outline and backlinks are views of a file too, but no note. */
  const beside = (one: WorkspaceLeaf) => !(one.view instanceof MarkdownView) && [workspace.leftSplit, workspace.rightSplit].some(side => side === one.getRoot());
  const look = () => {
    const view = leaf?.view, file = view instanceof FileView && view.containerEl.isShown() ? view.file : null, before = now.peek();
    if (!file) { now.value = mode = drawn = null; return; }
    const page = (view as FileView).containerEl.ownerDocument;
    if (page !== heard) { deaf?.(); heard = page; deaf = life.on(page, "selectionchange", look); }
    const past = mode;
    mode = view instanceof MarkdownView ? view.getMode() : "file";
    if (view instanceof MarkdownView) {
      if (inSource(view)) readingStamp.delete(leaf!);
      else if (past !== mode || before?.path !== file.path || !readingStamp.has(leaf!)) readingStamp.set(leaf!, nextCaretStamp());
    }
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
      const changed = leaf !== next;
      if (changed) drawn = null;
      leaf = next;
      if (changed && next.view instanceof MarkdownView && !inSource(next.view)) readingStamp.set(next, nextCaretStamp());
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
  const markdownLeaves = (path: string): WorkspaceLeaf[] => {
    const found: WorkspaceLeaf[] = [], seen = new Set<WorkspaceLeaf>();
    const add = (one: WorkspaceLeaf) => { if (!seen.has(one) && one.view instanceof MarkdownView && one.view.file?.path === path) { seen.add(one); found.push(one); } };
    if (typeof workspace.iterateAllLeaves === "function") workspace.iterateAllLeaves(add);
    for (const one of workspace.getLeavesOfType("markdown")) add(one);
    return found;
  };
  const showing = (path: string) => [...leaf ? [leaf] : [], ...workspace.getLeavesOfType("markdown")].find(({ view }) => view instanceof MarkdownView && view.file?.path === path) ?? null;
  const notes: Notes = {
    caret(path: string): number | null {
      come(active());
      const leaves = markdownLeaves(path);
      if (!leaves.length) return null;
      if (leaf && leaf.view instanceof MarkdownView && leaf.view.file?.path === path && !inSource(leaf.view)) return null;
      let best: { readonly at: number; readonly stamp: number } | null = null;
      let latestReading = 0;
      for (const one of leaves) {
        const view = one.view as MarkdownView;
        if (!inSource(view)) {
          latestReading = Math.max(latestReading, readingStamp.get(one) ?? 0);
          continue;
        }
        const cm = (view.editor as unknown as { readonly cm?: unknown } | undefined)?.cm;
        const info = cm ? caretOf(cm) : null;
        if (info && info.at !== null && (!best || info.stamp > best.stamp)) best = { at: info.at, stamp: info.stamp };
      }
      if (!best || latestReading > best.stamp) return null;
      return best.at;
    },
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
    cursor(): Cursor | null {
      come(active());
      const view = leaf?.view, path = now.peek()?.path;
      if (!path || !(view instanceof MarkdownView)) return null;
      if (inSource(view)) {
        const { editor } = view, text = editor.getValue();
        return { path, text, offset: Math.min(editor.posToOffset(editor.getCursor("to")), text.length) };
      }
      return { path, text: new FileText(view.getViewData()).text, offset: null };
    },
    async text(path) {
      const { view } = showing(path) ?? {}, file = vault.getAbstractFileByPath(path);
      return view instanceof MarkdownView ? view.getViewData() : file instanceof TFile ? vault.cachedRead(file) : null;
    },
    async show(path, span, current) {
      const file = vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return;
      const empty = workspace.getMostRecentLeaf()?.view.getViewType() === "empty";
      const place = showing(path) ?? workspace.getLeaf(empty ? false : "tab");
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

export type NoteTopSetup = (path: Live<string>, ground: Ground, life: Life) => () => Child;

/** Mounts a hairline top slot inside every open MarkdownView (Live Preview and Reading mode). */
export function noteTops(app: App, host: Host, life: Life): (setup: NoteTopSetup) => End {
  const drawers = new Set<NoteTopSetup>();
  const slots = new Map<WorkspaceLeaf, { readonly view: MarkdownView; readonly el: HTMLElement; readonly path: State<string>; readonly mounted: Map<NoteTopSetup, { readonly box: HTMLElement; readonly end: Mounted }> }>();

  const dropSlot = (leaf: WorkspaceLeaf) => {
    const slot = slots.get(leaf);
    if (!slot) return;
    for (const one of slot.mounted.values()) { one.end.end(); one.box.remove(); }
    slot.mounted.clear();
    slot.el.remove();
    slots.delete(leaf);
  };

  const attachDrawer = (leaf: WorkspaceLeaf, setup: NoteTopSetup) => {
    const slot = slots.get(leaf);
    if (!slot || slot.mounted.has(setup)) return;
    const doc = slot.el.ownerDocument;
    const box = doc.createElement("div");
    box.className = "orbit orbit-note-top-slot";
    slot.el.appendChild(box);
    const win = state((doc.defaultView ?? host.home.win.peek()) as Win);
    const viewLife = life.child();
    const ground: Ground = { ...host.home, win, view: viewLife };
    const render = setup(slot.path, ground, viewLife);
    const end = mount(host, box, render);
    slot.mounted.set(setup, { box, end: { element: end.element, life: end.life, end: () => { end.end(); viewLife.end(); } } });
  };

  const sync = () => {
    if (life.ended) return;
    const active = new Set<WorkspaceLeaf>();
    app.workspace.iterateAllLeaves(leaf => {
      if (!(leaf.view instanceof MarkdownView) || !leaf.view.file) return;
      active.add(leaf);
      const existing = slots.get(leaf);
      const hostParent = leaf.view.contentEl.parentElement ?? leaf.view.containerEl;
      if (existing && existing.view === leaf.view && existing.el.parentElement === hostParent) {
        if (existing.path.peek() !== leaf.view.file.path) existing.path.value = leaf.view.file.path;
        for (const setup of drawers) attachDrawer(leaf, setup);
        return;
      }
      if (existing) dropSlot(leaf);
      if (!drawers.size) return;
      const el = leaf.view.contentEl.ownerDocument.createElement("div");
      el.className = "orbit orbit-note-top";
      leaf.view.contentEl.before(el);
      const path = state(leaf.view.file.path);
      slots.set(leaf, { view: leaf.view, el, path, mounted: new Map() });
      for (const setup of drawers) attachDrawer(leaf, setup);
    });
    for (const leaf of [...slots.keys()]) if (!active.has(leaf)) dropSlot(leaf);
  };

  const refs = [
    app.workspace.on("active-leaf-change", sync),
    app.workspace.on("file-open", sync),
    app.workspace.on("layout-change", sync),
  ];
  const renamed = app.vault.on("rename", sync);
  app.workspace.onLayoutReady(sync);
  life.own(() => {
    for (const ref of refs) app.workspace.offref(ref);
    app.vault.offref(renamed);
    for (const leaf of [...slots.keys()]) dropSlot(leaf);
    drawers.clear();
  });

  return setup => {
    drawers.add(setup);
    sync();
    return () => {
      drawers.delete(setup);
      for (const leaf of [...slots.keys()]) {
        const slot = slots.get(leaf)!;
        const one = slot.mounted.get(setup);
        if (one) { one.end.end(); one.box.remove(); slot.mounted.delete(setup); }
        if (!slot.mounted.size) dropSlot(leaf);
      }
    };
  };
}
