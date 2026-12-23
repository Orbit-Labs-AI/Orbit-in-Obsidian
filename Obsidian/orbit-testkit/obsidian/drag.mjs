import { printsAs } from "../print.mjs";
import { setIcon } from "./controls.mjs";

export function createDragManager(dom) {
  const { clock, window: win } = dom;
  let ghost = null, sources = [], sourceClass = "", hovered = null, hoverClass = "";
  let staleAction = false, staleHover = false;
  const beforeAnswers = () => {
    staleAction = staleHover = true;
    clock.setTimeout(() => {
      if (staleAction) manager.setAction(null);
      if (staleHover) manager.updateHover(null, "");
    }, 0);
  };
  const ownsDrop = (event, always) => (always || manager.draggable) && !event.defaultPrevented;
  const manager = printsAs({
    draggable: null,
    get action() { return ghost?.querySelector(".drag-ghost-action").textContent ?? ""; },
    onDragStart(event, dragged) {
      if (this.draggable) return;
      this.draggable = dragged;
      const { body } = event.target.ownerDocument;
      body.addClass("is-grabbing");
      event.target.addEventListener("dragend", () => this.onDragEnd(), { once: true });
      ghost = body.createDiv("drag-ghost");
      const self = ghost.createDiv("drag-ghost-self");
      setIcon(self, dragged.icon);
      self.createSpan({ text: dragged.title });
      ghost.createDiv("drag-ghost-action");
    },
    onDragEnd() {
      ghost?.ownerDocument.body.removeClass("is-grabbing");
      ghost?.remove();
      ghost = this.draggable = null;
      this.updateSource(null, "");
      this.updateHover(null, "");
    },
    handleDrag(element, take) {
      element.draggable = true;
      element.addEventListener("dragstart", event => {
        const dragged = take(event);
        if (dragged) this.onDragStart(event, dragged);
      });
    },
    handleDrop(element, answer, always = false) {
      const over = event => {
        const taken = ownsDrop(event, always) && answer(event, this.draggable, true);
        if (!taken) return;
        event.preventDefault();
        if (taken.action) this.setAction(taken.action);
        if (taken.dropEffect) event.dataTransfer.dropEffect = taken.dropEffect;
        if (taken.hoverEl && taken.hoverClass) this.updateHover(taken.hoverEl, taken.hoverClass);
      };
      element.addEventListener("dragover", over);
      element.addEventListener("dragenter", over);
      element.addEventListener("drop", event => { if (ownsDrop(event, always) && answer(event, this.draggable, false)) event.preventDefault(); });
    },
    dragFile: (event, file, source) => ({ source, type: "file", icon: "lucide-file", title: file.getShortName(), file }),
    dragFolder: (event, file, source) => ({ source, type: "folder", icon: "lucide-folder-open", title: file.name, file }),
    dragFiles: (event, files, source) => (files.length ? { source, type: "files", icon: "lucide-files", title: files.length + " items", files } : null),
    setAction(text) {
      staleAction = false;
      ghost?.querySelector(".drag-ghost-action").setText(text ?? "");
    },
    updateSource(elements, name) {
      for (const element of sources) element.removeClass(sourceClass);
      [sources, sourceClass] = [elements ?? [], name];
      for (const element of sources) element.addClass(name);
    },
    updateHover(element, name) {
      staleHover = false;
      if (hovered && hoverClass) hovered.removeClass(hoverClass);
      [hovered, hoverClass] = [element, name];
      if (hovered && name) hovered.addClass(name);
    },
    dispose() {
      win.removeEventListener("dragover", beforeAnswers, { capture: true });
      this.onDragEnd();
    },
  }, () => "drag manager");
  win.addEventListener("dragover", beforeAnswers, { capture: true });
  return manager;
}
