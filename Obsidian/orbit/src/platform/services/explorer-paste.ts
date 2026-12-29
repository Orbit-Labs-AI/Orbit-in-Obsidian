import type { App, TAbstractFile } from "obsidian";
import type { ClipboardActions } from "../../contracts/split-moves.ts";

type Item = { file: TAbstractFile; selfEl?: HTMLElement };
interface List {
  fileItems: Record<string, Item>;
  itemsBeingCut?: Item[];
  revealInFolder(file: TAbstractFile): void;
  tree: {
    id?: string;
    focusedItem?: Item;
    clearSelectedDoms?(): void;
    selectItem?(item: Item): void;
    setFocusedItem?(item: Item, focus: boolean): void;
  };
}

interface ClipboardSlot {
  handler?: ClipboardActions | undefined;
  readonly views: Set<List>;
}

function isList(value: unknown): value is List {
  return value !== null && typeof value === "object" && "fileItems" in value && "tree" in value && "revealInFolder" in value;
}

class ClipboardRegistry {
  readonly #slots = new WeakMap<App, ClipboardSlot>();

  slot(app: App): ClipboardSlot {
    let found = this.#slots.get(app);
    if (!found) this.#slots.set(app, found = { views: new Set() });
    return found;
  }

  handler(app: App): ClipboardActions | undefined {
    return this.#slots.get(app)?.handler;
  }
}

const registry = new ClipboardRegistry();

export function hearClipboard(app: App, handler: ClipboardActions) {
  const slot = registry.slot(app);
  slot.handler = handler;
  return () => { if (slot.handler === handler) slot.handler = undefined; };
}

export function acceptClipboard(app: App, view: List, area: HTMLElement, pane: string) {
  const slot = registry.slot(app);
  slot.views.add(view);
  const target = (file?: TAbstractFile) => file ? ("children" in file ? file : file.parent)?.path : undefined;
  const allViews = (): List[] => {
    const seen = new Set<List>([view, ...slot.views]);
    for (const leaf of app.workspace?.getLeavesOfType?.("file-explorer") ?? []) {
      if (isList(leaf.view)) seen.add(leaf.view);
    }
    return [...seen];
  };
  const paste = (event: ClipboardEvent) => {
    const raw = event.clipboardData?.getData("obsidian/files"), act = registry.handler(app);
    if (!raw || !act) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void (async () => {
      const input: unknown = JSON.parse(raw);
      if (!input || typeof input !== "object" || !("paths" in input) || !Array.isArray(input.paths) ||
        !input.paths.length || !input.paths.every(path => typeof path === "string" && !!path) ||
        !("operation" in input) || input.operation !== "cut" && input.operation !== "copy") throw new Error("Invalid Obsidian file selection");
      const cut = input.operation === "cut";
      const cutItems = allViews().flatMap(v => Array.isArray(v.itemsBeingCut) ? v.itemsBeingCut : []);
      const folder = target(view.tree.focusedItem?.file) ?? act.folder(pane);
      const paths = await act.paste(input.paths, folder === "/" ? "" : folder, cut,
        path => !cut || cutItems.some(item => item.file.path === path && item.file === app.vault.getAbstractFileByPath(path)));
      if (!paths.length) return;
      if (cut) {
        for (const v of allViews()) {
          for (const item of v.itemsBeingCut ?? []) item.selfEl?.classList.remove("is-cut");
          if (v.itemsBeingCut) v.itemsBeingCut = [];
        }
      }
      const rows = paths.flatMap(path => view.fileItems[path] ?? []);
      view.tree.clearSelectedDoms?.();
      for (const row of rows) view.tree.selectItem?.(row);
      if (rows[0]) {
        view.tree.setFocusedItem?.(rows[0], true);
        view.revealInFolder(rows[0].file);
      }
    })().catch(act.report);
  };
  const importing = (event: DragEvent) => {
    const act = registry.handler(app);
    if (!act || !event.dataTransfer?.types.includes("Files") || (app as App & { dragManager?: { draggable?: unknown } }).dragManager?.draggable) return;
    const el = (event.target as Element | null)?.closest<HTMLElement>("[data-path]");
    const path = el?.dataset.path, file = path ? app.vault.getAbstractFileByPath(path) : null;
    const into = file && target(file);
    try {
      act.check(into === "/" ? "" : into ?? null, Array.from(event.dataTransfer.files, f => f.name));
    } catch (error) {
      event.preventDefault();
      event.stopImmediatePropagation();
      event.dataTransfer.dropEffect = "none";
      if (event.type === "drop") act.report(error);
    }
  };
  area.addEventListener("paste", paste, true);
  area.addEventListener("dragover", importing, true);
  area.addEventListener("drop", importing, true);
  return () => {
    slot.views.delete(view);
    area.removeEventListener("paste", paste, true);
    area.removeEventListener("dragover", importing, true);
    area.removeEventListener("drop", importing, true);
  };
}
