import { FileView, MarkdownView, Platform, TFile, type App, type WorkspaceLeaf } from "obsidian";
import { FileText } from "../../shared/markdown/text.ts";
import type { Span } from "../../shared/markdown/tree.ts";
import { state, type Child, type Ground, type Live, type State } from "../component.ts";
import type { Cursor, Host, Notes, OpenNote, Picked } from "../host.ts";
import type { End, Life, Win } from "../life.ts";
import { mount, type Mounted } from "../mount.ts";
import { caretOf, nextCaretStamp, setCaretIn } from "../note-layer/caret.ts";
import { pointIn } from "./pointing.ts";
import type { Sections } from "./reading.ts";
import { glow, glowSource, locate, unfoldDrawn, unfoldHeadings, unfoldSource } from "../note-layer/reveal.ts";

const paneOf = ({ editor }: MarkdownView) => editor && "cm" in editor ? editor.cm : null;
const inSource = (view: FileView | null | undefined): boolean => view instanceof MarkdownView && view.getMode() === "source";

/** What is selected in a drawn view. While the focus is elsewhere the page has another selection, so the last one of the note counts: undefined. */
function drawnIn(view: FileView, held?: Range): Range | null | undefined {
  const found = view.containerEl.ownerDocument.getSelection();
  if (!found?.anchorNode || !view.contentEl.contains(found.anchorNode)) return;
  if (!found.isCollapsed) return found.getRangeAt(0).cloneRange();
  // Remounting a section collapses both the palette's selection and our clone to the same gap.
  if (held?.collapsed && found.anchorNode === held.startContainer && found.anchorOffset === held.startOffset) return;
  return null;
}

type DrawnSelection = { range: Range; held?: { text: string; span: Span | null } };

/**
 * The note that the person came from: he may press in the sidebar, in a dialog or in another window and it stays, until something else
 * covers it or it is closed. Obsidian's activeEditor is no help, because a field of ours in a dialog sets it.
 */
export function openNote(app: App, { life }: { readonly life: Life }, sections: Sections, host: () => Host): { now(): Live<OpenNote | null>; readonly notes: Notes } {
  const { workspace, vault } = app, now = state<OpenNote | null>(null);
  let leaf: WorkspaceLeaf | null = null, heard: Document | null = null, hearing: Life | null = null, mode: string | null = null, drawn: DrawnSelection | null = null;
  const readingStamp = new WeakMap<WorkspaceLeaf, number>();
  /** Outline and backlinks are views of a file too, but no note. */
  const beside = (one: WorkspaceLeaf) => !(one.view instanceof MarkdownView) && [workspace.leftSplit, workspace.rightSplit].some(side => side === one.getRoot());
  const hold = (event: FocusEvent) => {
    const view = leaf?.view;
    if (!(view instanceof MarkdownView) || !view.file || inSource(view) || !view.contentEl.contains(event.target as Node)) return;
    const range = drawnIn(view);
    if (!range) return;
    const text = view.getViewData();
    drawn = { range, held: { text, span: sections.spanOf(range, view.file.path, text) } };
  };
  const look = () => {
    const view = leaf?.view, file = view instanceof FileView && view.containerEl.isShown() ? view.file : null, before = now.peek();
    if (!file) { now.value = mode = drawn = null; return; }
    const page = (view as FileView).containerEl.ownerDocument;
    if (page !== heard) {
      hearing?.end();
      heard = page;
      hearing = life.child();
      hearing.on(page, "selectionchange", look);
      hearing.on(page, "focusout", hold, { capture: true });
    }
    const past = mode;
    mode = view instanceof MarkdownView ? view.getMode() : "file";
    if (view instanceof MarkdownView) {
      if (inSource(view)) readingStamp.delete(leaf!);
      else if (past !== mode || before?.path !== file.path || !readingStamp.has(leaf!)) readingStamp.set(leaf!, nextCaretStamp());
    }
    if (inSource(view as FileView)) drawn = null;
    else {
      if (drawn?.held && view instanceof MarkdownView && view.getViewData() !== drawn.held.text) drawn = null;
      const found = drawnIn(view as FileView, drawn?.held && drawn.range);
      if (found !== undefined || before?.path !== file.path || past !== mode) drawn = found ? { range: found } : null;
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
  const tabFor = (fresh: boolean): WorkspaceLeaf => {
    const last = workspace.getMostRecentLeaf();
    return !fresh && last && !last.getViewState().pinned && !beside(last) ? last : workspace.getLeaf("tab");
  };
  const frame = () => new Promise<void>(done => {
    if (life.ended) { done(); return; }
    const stop = life.own(done);
    life.after(16, stop);
  });
  const showSource = async (view: MarkdownView, span: Span) => {
    const { editor } = view, { cm } = editor as unknown as { readonly cm?: unknown }, from = editor.offsetToPos(span.from), to = editor.offsetToPos(span.to);
    if (cm) unfoldSource(cm, span);
    editor.setSelection(from, to);
    if (cm) setCaretIn(cm, span.to);
    editor.scrollIntoView({ from, to }, true);
    await frame();
    glowSource(cm, span, life);
  };
  const showDrawn = async (view: MarkdownView, text: string, span: Span) => {
    const line = text.slice(0, span.from).split("\n").length - 1, { contentEl } = view;
    view.setEphemeralState({ line });
    const section = await unfoldHeadings(() => sections.at(contentEl, line), () => sections.above(contentEl, line), frame);
    const nodes = section ? sections.nodesOf(section, text, span) : [], [first] = nodes;
    if (life.ended || !section || !first) return;
    unfoldDrawn(first, section);
    await frame();
    if (life.ended) return;
    first.parentElement?.scrollIntoView({ block: "center" });
    const range = contentEl.ownerDocument.createRange();
    range.setStartBefore(first);
    range.setEndAfter(nodes.at(-1)!);
    glow(range, life);
  };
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
        const cm = paneOf(view);
        const info = cm ? caretOf(cm) : null;
        if (info && info.at !== null && (!best || info.stamp > best.stamp)) best = { at: info.at, stamp: info.stamp };
      }
      if (!best || latestReading > best.stamp) return null;
      return best.at;
    },
    selectionBox() {
      const view = leaf?.view;
      if (!(view instanceof MarkdownView) || !view.containerEl.isShown()) return null;
      const range = drawnIn(view);
      return range && view.contentEl.contains(range.commonAncestorContainer) ? range.getBoundingClientRect() : null;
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
      const text = view.getViewData(), span = drawn?.held ? drawn.held.span : drawn && sections.spanOf(drawn.range, path, text);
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
      if (!(view instanceof MarkdownView)) return file instanceof TFile ? vault.cachedRead(file) : null;
      const live = view.getViewData(), unloaded = live === "" && !view.data;
      return unloaded && file instanceof TFile ? (await vault.cachedRead(file)) || live : live;
    },
    point(path, owner) {
      come(active());
      const at = leaf?.view instanceof MarkdownView && leaf.view.file?.path === path ? leaf : showing(path);
      return at?.view instanceof MarkdownView ? pointIn(app, host(), at.view, sections, owner) : null;
    },
    async show(path, rawPlace, rawHow, target) {
      const { fresh = false, quiet = false, current } = typeof rawHow === "function" ? { current: rawHow } : (rawHow ?? {});
      const place = rawPlace && "from" in rawPlace && "to" in rawPlace ? { span: rawPlace } : rawPlace;
      const file = vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return "none";
      const where = target?.beside;
      const at = where && where !== "here" ? workspace.getLeaf(where === "window" && Platform.isMobile ? "tab" : where)
        : target ? showing(path) ?? workspace.getLeaf(false) : tabFor(fresh);
      if (target?.page) await at.openFile(file, { active: !quiet, eState: { subpath: `#page=${target.page}` } });
      else if (!(at.view instanceof FileView) || at.view.file !== file) await at.openFile(file, { active: !quiet });
      await workspace.revealLeaf(at);
      workspace.setActiveLeaf(at, { focus: !quiet });
      if (!place) return "shown";
      const { view } = at;
      if (!(view instanceof MarkdownView) || view.file?.path !== path || current && !current(view.getViewData())) return "gone";
      const { text } = new FileText(view.getViewData()), span = locate(text, place);
      if (!span) return "gone";
      if (inSource(view)) await showSource(view, span);
      else {
        await showDrawn(view, text, span);
        if (target) sections.select(view.contentEl, path, text, span, life);
      }
      return "shown";
    },
  };
  return { now: () => { come(active()); return now; }, notes };
}

/** Everything that stands in open notes: one `open` for each view of a note, also in a window of its own, ended with the view. */
export function inNotes(app: App, life: Life, open: (view: MarkdownView, path: Live<string>, own: Life, win: Live<Win>) => { look?(): void } | void): void {
  const all = new Map<MarkdownView, { readonly own: Life; readonly path: State<string>; readonly win: State<Win>; readonly look: (() => void) | undefined }>();
  const sync = () => {
    if (life.ended) return;
    const seen = new Set<MarkdownView>();
    app.workspace.iterateAllLeaves(({ view }) => {
      if (!(view instanceof MarkdownView) || !view.file) return;
      seen.add(view);
      const win = view.contentEl.ownerDocument.defaultView as Win | null, known = all.get(view);
      if (known) {
        known.path.value = view.file.path;
        if (win) known.win.value = win;
        known.look?.();
        return;
      }
      const own = life.child(), path = state(view.file.path), here = state((win ?? app.workspace.containerEl.ownerDocument.defaultView) as Win), one = open(view, path, own, here);
      all.set(view, { own, path, win: here, look: one?.look?.bind(one) });
    });
    for (const [view, { own }] of all) if (!seen.has(view)) { all.delete(view); own.end(); }
  };
  const heard = [app.workspace.on("active-leaf-change", sync), app.workspace.on("file-open", sync), app.workspace.on("layout-change", sync)], renamed = app.vault.on("rename", sync);
  life.own(() => { for (const one of heard) app.workspace.offref(one); app.vault.offref(renamed); all.clear(); });
  app.workspace.onLayoutReady(sync);
  sync();
}

export function dragSelection(app: App, host: Host, label: string, press: (path: string) => void, move: (picked: Picked, path: string, at: number) => Promise<void>): End {
  const life = host.life.child(), mime = "application/x-orbit-selection";
  let picked: Picked | null = null;
  inNotes(app, life, (view, path, own) => {
    const handle = view.addAction("grip-vertical", label, () => press(path.peek()));
    handle.draggable = true;
    own.own(() => handle.remove());
    own.on(handle, "dragstart", event => {
      const editor = view.editor;
      if (!event.dataTransfer || !inSource(view) || !editor.somethingSelected()) { event.preventDefault(); return; }
      const spans = editor.listSelections().map(({ anchor, head }) => {
        const a = editor.posToOffset(anchor), b = editor.posToOffset(head);
        return { from: Math.min(a, b), to: Math.max(a, b) };
      });
      picked = { path: path.peek(), text: editor.getValue(), spans };
      event.dataTransfer.setData(mime, "selection");
      event.dataTransfer.effectAllowed = "move";
    });
    own.on(handle, "dragend", () => { picked = null; });
    const accepts = (event: DragEvent) => picked && picked.path !== path.peek() && inSource(view) && event.dataTransfer?.types.includes(mime);
    own.on(view.contentEl, "dragover", event => {
      if (!accepts(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer!.dropEffect = "move";
    }, { capture: true });
    own.on(view.contentEl, "drop", event => {
      if (!picked || !accepts(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const cm = paneOf(view);
      if (cm && typeof cm === "object" && "posAtCoords" in cm && typeof cm.posAtCoords === "function") {
        const at: unknown = cm.posAtCoords({ x: event.clientX, y: event.clientY });
        if (typeof at === "number" && Number.isSafeInteger(at)) void move(picked, path.peek(), at).catch(error => host.report(error, host.home));
      }
      picked = null;
    }, { capture: true });
  });
  return () => life.end();
}

export type NoteTopSetup = (path: Live<string>, ground: Ground, life: Life) => () => Child;

/** A line above the text of every open note, for as long as the returned end is not called. */
export function noteTop(app: App, host: Host, life: Life, setup: NoteTopSetup): End {
  const all = life.child();
  inNotes(app, all, (view, path, own, win) => {
    const box = view.contentEl.ownerDocument.createElement("div");
    box.className = "orbit orbit-note-top";
    const stand = () => { if (view.contentEl.previousElementSibling !== box) view.contentEl.before(box); };
    stand();
    own.own(() => box.remove());
    const ground: Ground = { ...host.home, win, view: own }, mounted = mount(host, box, setup(path, ground, own));
    own.own(() => mounted.end());
    return { look: stand };
  });
  return () => all.end();
}
