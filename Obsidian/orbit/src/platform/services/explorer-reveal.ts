import type { App, TAbstractFile } from "obsidian";
import type { ListPart, OpenPanes } from "./explorer-parts.ts";
import { replace } from "./patch.ts";

interface CoreExplorerInstance {
  revealInFolder?(file: TAbstractFile): unknown;
}

interface AppWithInternalPlugins extends App {
  internalPlugins?: {
    plugins?: Record<string, { instance?: CoreExplorerInstance } | undefined>;
  };
}

export const revealOnlyListed: ListPart = ({ view, lists }) => {
  const reveal = view.revealActiveFile;
  if (typeof reveal !== "function") return () => {};
  return replace(view, "revealActiveFile", () => {
    const file = view.activeDom?.file;
    if (file && lists(file)) reveal.call(view);
  });
};

export function oneActiveMark(app: App): ListPart {
  return ({ view, lists }) => {
    const onOpen = view.onFileOpen;
    if (typeof onOpen !== "function") return () => {};
    const restore = replace(view, "onFileOpen", file => {
      onOpen.call(view, file && lists(file) ? file : null);
    });
    const active = app.workspace.getActiveFile();
    onOpen.call(view, active && lists(active) ? active : null);
    return restore;
  };
}

export function patchCoreReveal(app: App, onScreen: OpenPanes): () => void {
  const inst = (app as AppWithInternalPlugins).internalPlugins?.plugins?.["file-explorer"]?.instance;
  const original = inst?.revealInFolder;
  if (!inst || typeof original !== "function") return () => {};
  return replace(inst, "revealInFolder", file => {
    if (!onScreen.routed) return original.call(inst, file);
    void onScreen.reveal(file, () => { original.call(inst, file); });
    return undefined;
  });
}
