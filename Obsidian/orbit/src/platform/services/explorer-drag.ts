import type { App, TAbstractFile } from "obsidian";
import type { Dragged, ListPlace, PaneId } from "../../contracts/split.ts";
import type { Words } from "../../kernel/index.ts";
import { parentOf } from "../../shared/paths.ts";
import type { ListPart, OpenPane } from "./explorer-parts.ts";
import type { Row } from "./obsidian-explorer.ts";

interface DragManager {
  draggable?: {
    type?: string;
    file?: TAbstractFile;
    files?: readonly TAbstractFile[];
  } | null;
  setAction?(text: string): void;
  updateHover?(el: HTMLElement | null, cls?: string): void;
}

const HOVER_OPEN_MS = 600;

function managerOf(app: App): DragManager | undefined {
  return (app as App & { dragManager?: DragManager }).dragManager;
}

function draggedOf(app: App, event: DragEvent): Dragged | null {
  const draggable = managerOf(app)?.draggable;
  if (draggable) {
    const raw = Array.isArray(draggable.files)
      ? draggable.files
      : draggable.file
        ? [draggable.file]
        : [];
    const paths = raw
      .map(item => item?.path)
      .filter((path): path is string => typeof path === "string" && path.length > 0);
    return paths.length ? { from: "here", paths } : null;
  }
  const transfer = event.dataTransfer;
  if (transfer && Array.from(transfer.types ?? []).includes("Files")) {
    const names = Array.from(transfer.files ?? [], file => file.name).filter(Boolean);
    return { from: "outside", names };
  }
  return null;
}

function sayWords(el: HTMLElement, says: Words): string {
  const lang = el.closest("[lang]")?.getAttribute("lang")
    || el.ownerDocument.documentElement?.lang
    || "zh";
  return lang.toLowerCase().startsWith("en") ? says.en : says.zh;
}

function placeOf(app: App, pane: OpenPane, target: EventTarget | null, inHead: boolean): {
  readonly place: ListPlace;
  readonly hoverEl: HTMLElement;
  readonly openRow: Row | null;
} {
  const node = target as { closest?: Element["closest"]; parentElement?: HTMLElement | null } | null;
  const el = typeof node?.closest === "function" ? node as Element : node?.parentElement ?? null;
  if (inHead) {
    const choice = el?.closest<HTMLElement>("[data-choice]") ?? null;
    if (choice && pane.head.contains(choice)) {
      return { place: { folder: choice.dataset.choice ?? null, at: "icon" }, hoverEl: choice, openRow: null };
    }
    return { place: { folder: pane.scope(), at: "room" }, hoverEl: pane.head, openRow: null };
  }
  const rowEl = el?.closest<HTMLElement>(".nav-folder-title[data-path], .nav-file-title[data-path], [data-path]") ?? null;
  if (rowEl && pane.body.contains(rowEl)) {
    const rawPath = rowEl.dataset.path ?? "";
    const file = rawPath ? app.vault.getAbstractFileByPath(rawPath) : null;
    if (file && "children" in file) {
      const folder = file.path === "/" ? "" : file.path;
      const row = folder ? pane.view.fileItems[folder] : undefined;
      const openRow = row?.collapsed && typeof row.setCollapsed === "function" ? row : null;
      return { place: { folder, at: "row" }, hoverEl: rowEl, openRow };
    }
    if (file) {
      const parent = file.parent?.path ?? "";
      const folder = !parent || parent === "/" ? "" : parent;
      const hoverEl = rowEl.closest<HTMLElement>(".nav-folder") ?? pane.body;
      return { place: { folder, at: "row" }, hoverEl, openRow: null };
    }
    if (rowEl.classList.contains("nav-folder-title")) {
      const folder = rawPath === "/" ? "" : rawPath;
      const row = folder ? pane.view.fileItems[folder] : undefined;
      const openRow = row?.collapsed && typeof row.setCollapsed === "function" ? row : null;
      return { place: { folder, at: "row" }, hoverEl: rowEl, openRow };
    }
    return { place: { folder: parentOf(rawPath), at: "row" }, hoverEl: pane.body, openRow: null };
  }
  return { place: { folder: pane.scope(), at: "room" }, hoverEl: pane.body, openRow: null };
}

export function dragPart(app: App, open: ReadonlyMap<PaneId, OpenPane>): ListPart {
  let hoverTimer: number | null = null;
  let hoverWin: Window | null = null;
  let hoverRow: Row | null = null;
  let activeHoverEl: HTMLElement | null = null;
  let activeHoverClass = "";
  let revealed: OpenPane[] = [];

  const stopHover = () => {
    if (hoverTimer !== null && hoverWin) hoverWin.clearTimeout(hoverTimer);
    hoverTimer = null;
    hoverRow = null;
  };

  const clearHoverClass = () => {
    if (activeHoverEl && activeHoverClass) activeHoverEl.classList.remove(activeHoverClass);
    activeHoverEl = null;
    activeHoverClass = "";
  };

  const revealEmpty = () => {
    for (const pane of open.values()) {
      if (pane.body.hasAttribute("data-empty") && (pane.head.hidden || pane.body.hidden)) {
        pane.head.hidden = false;
        pane.body.hidden = false;
        pane.head.dataset.orbitDragOpen = "1";
        pane.body.dataset.orbitDragOpen = "1";
        revealed.push(pane);
      }
    }
  };

  const restoreEmpty = () => {
    for (const pane of revealed) {
      if (pane.body.hasAttribute("data-empty")) {
        pane.head.hidden = true;
        pane.body.hidden = true;
      }
      delete pane.head.dataset.orbitDragOpen;
      delete pane.body.dataset.orbitDragOpen;
    }
    revealed = [];
  };

  const endVisuals = () => {
    stopHover();
    clearHoverClass();
    restoreEmpty();
    managerOf(app)?.updateHover?.(null, "");
  };

  return (pane: OpenPane) => {
    const controller = new AbortController();
    const captureOpts: AddEventListenerOptions = { capture: true, signal: controller.signal };
    const win = pane.body.ownerDocument.defaultView;

    const attach = (container: HTMLElement, inHead: boolean) => {
      const onOver = (event: DragEvent) => {
        const what = draggedOf(app, event);
        if (!what) return;
        if (what.from === "here" && revealed.length === 0) revealEmpty();
        const { place, hoverEl, openRow } = placeOf(app, pane, event.target, inHead);
        const answer = pane.hears.over?.(pane.id, place, what);
        if (!answer) return;
        const mgr = managerOf(app);
        const text = sayWords(pane.head, answer.says);
        if (!answer.takes) {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
          mgr?.setAction?.(text);
          mgr?.updateHover?.(null, "");
          clearHoverClass();
          stopHover();
          return;
        }
        if (what.from === "here") {
          event.preventDefault();
          event.stopPropagation();
          if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
        }
        mgr?.setAction?.(text);
        const cls = place.at === "icon" ? "is-drop-target" : "is-being-dragged-over";
        if (mgr?.updateHover) {
          mgr.updateHover(hoverEl, cls);
        } else {
          clearHoverClass();
          activeHoverEl = hoverEl;
          activeHoverClass = cls;
          hoverEl.classList.add(cls);
        }
        if (openRow) {
          if (hoverRow !== openRow) {
            stopHover();
            hoverRow = openRow;
            hoverWin = pane.body.ownerDocument.defaultView;
            if (hoverWin) {
              hoverTimer = hoverWin.setTimeout(() => {
                hoverTimer = null;
                const row = hoverRow;
                hoverRow = null;
                void row?.setCollapsed?.(false, false);
              }, HOVER_OPEN_MS);
            }
          }
        } else {
          stopHover();
        }
      };

      const onLeave = (event: DragEvent) => {
        const related = event.relatedTarget as Node | null;
        if (!related || typeof related.nodeType !== "number" || !container.contains(related)) {
          stopHover();
          if (activeHoverEl && container.contains(activeHoverEl)) clearHoverClass();
        }
      };

      const onDrop = (event: DragEvent) => {
        const what = draggedOf(app, event);
        if (!what) {
          endVisuals();
          return;
        }
        const { place } = placeOf(app, pane, event.target, inHead);
        const answer = pane.hears.over?.(pane.id, place, what);
        endVisuals();
        if (!answer) return;
        if (what.from === "outside") {
          if (!answer.takes) {
            event.preventDefault();
            event.stopImmediatePropagation();
            pane.hears.drop?.(pane.id, place, what);
          }
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        pane.hears.drop?.(pane.id, place, what);
      };

      container.addEventListener("dragenter", onOver, captureOpts);
      container.addEventListener("dragover", onOver, captureOpts);
      container.addEventListener("dragleave", onLeave, captureOpts);
      container.addEventListener("drop", onDrop, captureOpts);
    };

    pane.body.addEventListener("dragstart", event => {
      if (draggedOf(app, event)?.from === "here") revealEmpty();
    }, captureOpts);
    attach(pane.body, false);
    attach(pane.head, true);
    win?.addEventListener("dragend", endVisuals, { signal: controller.signal });

    return () => {
      controller.abort();
      endVisuals();
    };
  };
}
