import { MarkdownView, type App, type WorkspaceLeaf } from "obsidian";
import { state, type Child, type Ground, type Live, type State } from "../component.ts";
import type { Host } from "../host.ts";
import type { End, Life, Win } from "../life.ts";
import { mount, type Mounted } from "../mount.ts";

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
    box.className = "orbit orbit-root orbit-note-top-slot";
    slot.el.appendChild(box);
    const win = state((doc.defaultView ?? activeWindow) as Win);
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
      if (existing && existing.view === leaf.view && existing.el.parentElement === leaf.view.contentEl) {
        if (existing.path.peek() !== leaf.view.file.path) existing.path.value = leaf.view.file.path;
        for (const setup of drawers) attachDrawer(leaf, setup);
        return;
      }
      if (existing) dropSlot(leaf);
      if (!drawers.size) return;
      const el = leaf.view.contentEl.ownerDocument.createElement("div");
      el.className = "orbit orbit-root orbit-note-top";
      leaf.view.contentEl.prepend(el);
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
