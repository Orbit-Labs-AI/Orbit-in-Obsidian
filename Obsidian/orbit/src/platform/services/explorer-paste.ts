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

const actions = new WeakMap<App, ClipboardActions>();
export function hearClipboard(app: App, handler: ClipboardActions) {
  actions.set(app, handler);
  return () => { if (actions.get(app) === handler) actions.delete(app); };
}

export function acceptClipboard(app: App, view: List, area: HTMLElement, pane: string) {
  const target = (file?: TAbstractFile) => file ? ("children" in file ? file : file.parent)?.path : undefined;
  const paste = (event: ClipboardEvent) => {
    const raw = event.clipboardData?.getData("obsidian/files"), act = actions.get(app);
    if (!raw || !act) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void (async () => {
      const input: unknown = JSON.parse(raw);
      if (!input || typeof input !== "object" || !("paths" in input) || !Array.isArray(input.paths) ||
        !input.paths.length || !input.paths.every(path => typeof path === "string" && !!path) ||
        !("operation" in input) || input.operation !== "cut" && input.operation !== "copy") throw new Error("Invalid Obsidian file selection");
      const cut = input.operation === "cut", selected = new Map(view.itemsBeingCut?.map(item => [item.file.path, item.file]));
      const folder = target(view.tree.focusedItem?.file) ?? act.folder(pane);
      const paths = await act.paste(input.paths, folder === "/" ? "" : folder, cut,
        path => !selected.has(path) || selected.get(path) === app.vault.getAbstractFileByPath(path));
      if (!paths.length) return;
      for (const item of view.itemsBeingCut ?? []) item.selfEl?.classList.remove("is-cut");
      view.itemsBeingCut = [];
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
    const act = actions.get(app);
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
    area.removeEventListener("paste", paste, true);
    area.removeEventListener("dragover", importing, true);
    area.removeEventListener("drop", importing, true);
  };
}
