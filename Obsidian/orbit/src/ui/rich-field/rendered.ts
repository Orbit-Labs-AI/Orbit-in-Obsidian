import type { App } from "obsidian";

const renderers = new WeakMap<App, (root: HTMLElement, reading: boolean) => void>();

export function renderWith(app: App, draw: (root: HTMLElement, reading: boolean) => void): () => void {
  renderers.set(app, draw);
  return () => { if (renderers.get(app) === draw) renderers.delete(app); };
}

export function renderedMarks(app: App, root: HTMLElement, reading = false): void {
  renderers.get(app)?.(root, reading);
}
