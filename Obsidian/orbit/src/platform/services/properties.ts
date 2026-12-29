import type { App, EventRef, TAbstractFile, TFile, WorkspaceLeaf } from "obsidian";
import type { PropertyHost, PropertyPlace, PropertyTakes, PropertyValues } from "../../contracts/property.ts";
import type { BorrowedReport } from "../borrowed.ts";

type Win = Window & typeof globalThis;
/** `data` is the text of the view, also before it is saved, and at once at hand. It follows the editor some milliseconds later; `getViewData` puts the text together anew. */
type NoteView = WorkspaceLeaf["view"] & { readonly file?: { readonly path: string } | null; readonly data?: string; getViewData?(): string };

/** The head of a note as Obsidian cuts it out. `read` gives null where Obsidian can't read it. */
export interface Head { readonly raw: string; read(): PropertyValues | null }

interface OpenNote {
  readonly leaf: WorkspaceLeaf;
  readonly view: NoteView;
  readonly rows: HTMLElement;
  readonly title: HTMLElement | null;
  readonly win: Win;
  path: string;
  raw: string | null;
  values: PropertyValues | null;
  end(): void;
}
interface Standing {
  readonly note: OpenNote;
  readonly name: string;
  readonly path: string;
  readonly el: HTMLElement;
  tell(values: PropertyValues): void;
  end(): void;
}
/** One call of draw or drawTitle, with all places that it has now. */
interface Drawing {
  readonly places: Map<HTMLElement, Standing>;
  readonly failed: WeakMap<HTMLElement, string>;
  /** What can't be seen can't be measured, so it stays as it is until then. */
  readonly measures: boolean;
  wants(note: OpenNote, values: PropertyValues): ReadonlyMap<HTMLElement, string>;
  into(at: HTMLElement): HTMLElement | null;
  back(at: HTMLElement, note: OpenNote): void;
  show(place: PropertyPlace, name: string): void;
}

const PLACE = "orbit-property-place", ROW = ".metadata-property", VALUE = ".metadata-property-value", KEY = ".metadata-property-key-input", TITLE = ".view-header-title-container";
const STOPS = "button, input, textarea, select, a[href], [tabindex]";
const INTO_VALUE = new Set(["Enter", " ", "Tab", "ArrowRight", "l", "i", "A"]), OUT_OF_NAME = new Set(["Enter", "Tab"]);
const TITLE_ROOM = 320;

const nameOf = (row: HTMLElement) => row.dataset["propertyKey"]?.toLowerCase() ?? "";
const isShown = (element: Element) => element.getClientRects().length > 0;
const firstStop = (within: Element) => [...within.querySelectorAll<HTMLElement>(STOPS)].find(one => one.tabIndex >= 0 && isShown(one));
const isNote = (file: TAbstractFile): file is TFile => (file as Partial<TFile>).extension === "md";
function until(signal: AbortSignal, stop: () => void) {
  if (signal.aborted) stop();
  else signal.addEventListener("abort", stop, { once: true });
}

export function createObsidianProperties({ app, borrowed, headOf, registerPropertyType, report, signal }: {
  readonly app: App;
  readonly borrowed: BorrowedReport;
  readonly headOf: (text: string) => Head;
  /** Missing before Obsidian 1.16: then Obsidian chooses its fields by itself. */
  readonly registerPropertyType?: ((name: string, kind: string) => void) | undefined;
  readonly report: (error: unknown) => void;
  readonly signal: AbortSignal;
}): PropertyHost {
  const kinds = new Map<string, string>(), drawings = new Set<Drawing>(), notes = new Map<NoteView, OpenNote>();
  let unwatch: (() => void) | null = null;

  const rowsOf = (view: NoteView) => borrowed.read("propertyRows", rows => rows(view));
  const values = (path: string): PropertyValues | null => {
    const file = app.vault.getFileByPath(path), cache = file && app.metadataCache.getFileCache(file);
    return cache ? cache.frontmatter ?? {} : null;
  };

  function stand(note: OpenNote, drawing: Drawing, at: HTMLElement, into: HTMLElement, name: string) {
    const ended = new AbortController(), hears = new Set<(values: PropertyValues) => void>(), el = at.ownerDocument.createElement("div"), { path } = note;
    let told = note.values;
    el.className = PLACE;
    const place: Standing = {
      note, name, path, el,
      tell(now) { if (now !== told) { told = now; for (const hear of hears) hear(now); } },
      end() { if (drawing.places.delete(at)) { ended.abort(); el.remove(); } },
    };
    drawing.places.set(at, place);
    into.append(el);
    try {
      drawing.show({ el, path, signal: ended.signal, values() { read(note, note.view.getViewData?.()); return note.values ?? {}; }, follow(hear) { hears.add(hear); if (told) hear(told); }, leave: () => drawing.back(at, note) }, name);
    } catch (error) {
      drawing.failed.set(at, path);
      place.end();
      report(error);
    }
  }

  function look(note: OpenNote) {
    for (const drawing of drawings) {
      if (drawing.measures && !isShown(note.view.containerEl)) continue;
      const wanted = note.values ? drawing.wants(note, note.values) : new Map<HTMLElement, string>();
      for (const [at, place] of drawing.places) if (place.note === note && (wanted.get(at) !== place.name || place.path !== note.path)) place.end();
      for (const [at, name] of wanted) {
        const into = drawing.into(at), place = drawing.places.get(at);
        if (!into || drawing.failed.get(at) === note.path) continue;
        if (!place) stand(note, drawing, at, into, name);
        else {
          if (place.el.parentElement !== into) into.append(place.el);
          place.tell(note.values!);
        }
      }
    }
  }

  function read(note: OpenNote, text = note.view.data!): boolean {
    const head = headOf(text);
    if (head.raw === note.raw) return false;
    note.raw = head.raw;
    note.values = head.read();
    look(note);
    return true;
  }

  function byKey(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229 || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const at = event.target as HTMLElement, row = at.closest<HTMLElement>(ROW), place = row && [...drawings].map(({ places }) => places.get(row)).find(Boolean);
    if (!row || !place) return;
    const first = firstStop(place.el), back = event.key === "Tab" && event.shiftKey;
    const to = place.el.contains(at) ? event.key === "Escape" || back && at === first ? row : null
      : !back && (at === row ? INTO_VALUE : at.matches(KEY) ? OUT_OF_NAME : null)?.has(event.key) ? first ?? null : null;
    if (!to) return;
    event.preventDefault();
    event.stopPropagation();
    to.focus({ preventScroll: true });
  }

  function open(leaf: WorkspaceLeaf, view: NoteView, rows: HTMLElement, path: string) {
    const win = rows.ownerDocument.defaultView as Win, title = view.containerEl.querySelector<HTMLElement>(TITLE), ended = new AbortController();
    const note: OpenNote = {
      leaf, view, rows, title, win, path, raw: null, values: null,
      end() {
        notes.delete(view);
        ended.abort();
        changes.disconnect();
        sizes.disconnect();
        for (const { places } of drawings) for (const place of places.values()) if (place.note === note) place.end();
      },
    };
    const changes = new win.MutationObserver(records => { if (records.some(({ target }) => !(target as Element).closest(`.${PLACE}`)) && !read(note)) look(note); });
    const sizes = new win.ResizeObserver(() => look(note));
    notes.set(view, note);
    changes.observe(rows, { childList: true, subtree: true });
    sizes.observe(rows);
    if (title) sizes.observe(title);
    rows.addEventListener("keydown", byKey, { capture: true, signal: ended.signal });
    read(note);
  }

  function sync() {
    const here = new Set<NoteView>();
    app.workspace.iterateAllLeaves(leaf => {
      const view = leaf.view as NoteView, path = view.file?.path, rows = path !== undefined && view.getViewType() === "markdown" && typeof view.data === "string" ? rowsOf(view) : undefined;
      if (path === undefined || !rows) return;
      here.add(view);
      const note = notes.get(view);
      if (!note || note.rows !== rows || note.win !== rows.ownerDocument.defaultView) {
        note?.end();
        open(leaf, view, rows, path);
        return;
      }
      if (note.path !== path) { note.path = path; note.raw = null; }
      read(note);
    });
    for (const [view, note] of notes) if (!here.has(view)) note.end();
  }

  function watch(): () => void {
    const { workspace, vault, metadataCache } = app, again = ({ path }: { readonly path: string }) => { for (const note of notes.values()) if (note.path === path) read(note); };
    const heard: EventRef[] = [workspace.on("layout-change", sync), workspace.on("file-open", sync), workspace.on("quick-preview", again)], saved = metadataCache.on("changed", again), renamed = vault.on("rename", sync);
    return () => {
      for (const ref of heard) workspace.offref(ref);
      metadataCache.offref(saved);
      vault.offref(renamed);
      for (const note of notes.values()) note.end();
    };
  }

  function begin(drawing: Omit<Drawing, "places" | "failed">, ends: AbortSignal) {
    const both = AbortSignal.any([signal, ends]), own: Drawing = { ...drawing, places: new Map(), failed: new WeakMap() };
    if (both.aborted) return;
    drawings.add(own);
    until(both, () => {
      drawings.delete(own);
      for (const place of own.places.values()) place.end();
      if (!drawings.size) { unwatch?.(); unwatch = null; }
    });
    if (unwatch) for (const note of notes.values()) look(note);
    else { unwatch = watch(); sync(); }
  }

  return {
    values,
    changed(tell, ends) {
      const { metadataCache, vault } = app, both = AbortSignal.any([signal, ends]);
      if (both.aborted) return;
      const heard = [metadataCache.on("changed", file => tell(file.path)), metadataCache.on("deleted", file => tell(file.path))];
      const renamed = vault.on("rename", (file, before) => { if (isNote(file)) { tell(before); tell(file.path); } });
      until(both, () => { for (const ref of heard) metadataCache.offref(ref); vault.offref(renamed); });
    },
    kinds(of, ends) {
      if (ends.aborted || signal.aborted || !registerPropertyType) return;
      for (const [name, kind] of Object.entries(of)) if (kinds.get(name) !== kind) { kinds.set(name, kind); registerPropertyType(name, kind); }
    },
    draw(names, takes, show, ends) {
      const known = new Map(names.map(name => [name.toLowerCase(), name]));
      begin({
        measures: false,
        wants: ({ rows, path }, now) => new Map([...rows.querySelectorAll<HTMLElement>(ROW)].flatMap(row => {
          const name = known.get(nameOf(row));
          return name !== undefined && takes(path, now, name) ? [[row, name] as const] : [];
        })),
        into: row => row.querySelector<HTMLElement>(VALUE),
        back: row => row.focus({ preventScroll: true }),
        show,
      }, ends);
    },
    drawTitle(name, takes, show, ends) {
      const key = name.toLowerCase();
      begin({
        measures: true,
        wants({ rows, title, path }, now) {
          if (!title) return new Map();
          const stands = title.clientWidth >= TITLE_ROOM && ![...rows.querySelectorAll<HTMLElement>(ROW)].some(row => nameOf(row) === key && isShown(row));
          return new Map(stands && takes(path, now, name) ? [[title, name]] : []);
        },
        into: title => title,
        back: (_, { leaf }) => app.workspace.setActiveLeaf(leaf, { focus: true }),
        show,
      }, ends);
    },
    isEditing(path) {
      let found = false;
      app.workspace.iterateAllLeaves(leaf => {
        const view = leaf.view as NoteView, rows = view.file?.path === path ? rowsOf(view) : undefined, at = rows?.ownerDocument.activeElement as HTMLElement | null | undefined;
        if (at && rows!.contains(at) && (at.isContentEditable || at.matches("input, textarea"))) found = true;
      });
      return found;
    },
    templates: () => borrowed.read("templateFolders", folders => folders()) ?? [],
  };
}
