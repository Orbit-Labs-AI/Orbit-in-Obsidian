import { conflictHelp } from "../../contracts/conflict.ts";
import { Refusal, same } from "../../kernel/index.ts";
import { apply, merge } from "../../shared/merge/index.ts";

interface CanvasView {
  file: { path: string } | null;
  lastSavedData: string | null;
  data: string | null;
  dirty: boolean;
  saving?: boolean;
  canvas: {
    isDragging?: boolean;
    data: unknown;
    nodes: Map<string, {
      isEditing?: boolean; text?: string;
      child?: { requestSave?: { run?(): void }; editor?: { getValue?(): string; cm?: { composing?: boolean } } };
    }>;
    history: { data: unknown[]; current: number };
    requestPushHistory?: { run?(): void };
    updateHistoryUI?(): void;
  };
  getViewData(): string;
  setViewData(text: string, clear: boolean): void;
  requestSave(): void;
}

interface Workspace {
  getLeavesOfType(type: string): readonly { readonly view: unknown }[];
  on(event: "layout-change", run: () => void): unknown;
  offref(ref: never): void;
}

const busy = () => new Refusal("busy", conflictHelp.canvas);
const originalSet = Symbol("originalCanvasSetter");
const originalOf = (view: CanvasView) => (view.setViewData as { [originalSet]?: CanvasView["setViewData"] })[originalSet];
function checked(view: unknown): view is CanvasView {
  const v = view as Partial<CanvasView> | null;
  return !!v?.canvas && typeof v.getViewData === "function" && typeof v.setViewData === "function" &&
    typeof v.requestSave === "function" && Array.isArray(v.canvas.history?.data) &&
    Number.isInteger(v.canvas.history.current) && v.canvas.nodes instanceof Map;
}

function scene(text: string) {
  const result = JSON.parse(text);
  if (!result || !Array.isArray(result.nodes) || !Array.isArray(result.edges)) throw busy();
  return result;
}

function snapshot(view: CanvasView) {
  if (view.saving || view.canvas.isDragging) throw busy();
  for (const node of view.canvas.nodes.values()) if (node.isEditing && typeof node.text === "string") {
    const editor = node.child?.editor;
    if (editor?.cm?.composing) throw busy();
    node.child?.requestSave?.run?.();
    if (editor?.getValue && editor.getValue() !== node.text) throw busy();
  }
  const text = view.getViewData();
  scene(text);
  return text;
}

export function readyCanvas(view: unknown) {
  if (!checked(view) || !view.lastSavedData || !originalOf(view)) return false;
  try { return same(scene(snapshot(view)), scene(view.lastSavedData)); }
  catch (error) {
    if (error instanceof Refusal || error instanceof SyntaxError) return false;
    throw error;
  }
}

function weave(base: string, ours: string, theirs: string, history = false) {
  const merged = merge("canvas", { base, ours, theirs });
  let text = merged.text;
  for (const clash of merged.clashes) {
    if (!history || clash.kind !== "json") throw busy();
    const kept = apply(text, clash, "ours");
    if (kept === null) throw busy();
    text = kept;
  }
  scene(text);
  return text;
}

function display(view: CanvasView, before: string, next: string) {
  const { canvas } = view;
  const wanted = scene(next);
  if (same(scene(before), wanted)) return;
  canvas.requestPushHistory?.run?.();
  const { current, data } = canvas.history;
  const revised = data.map(step => scene(weave(before, next, JSON.stringify(step), true)));
  const set = originalOf(view) ?? view.setViewData;
  try {
    set.call(view, next, false);
    if (!same(scene(view.getViewData()), wanted)) throw busy();
    Object.assign(canvas.history, { data: revised, current });
    canvas.updateHistoryUI?.();
  } catch (error) {
    set.call(view, before, false);
    Object.assign(canvas.history, { data, current });
    throw error;
  }
}

export function canvasTurn(workspace: Pick<Workspace, "getLeavesOfType">, path: string, disk: string) {
  let live = disk;
  const panes = workspace.getLeavesOfType("canvas").flatMap(({ view }) => {
    if ((view as Partial<CanvasView> | null)?.file?.path !== path) return [];
    if (!checked(view) || !view.lastSavedData) throw busy();
    const before = snapshot(view);
    if (!same(scene(before), scene(view.lastSavedData))) live = weave(view.lastSavedData, before, live);
    return [{ view, before }];
  });
  const ready = () => {
    const open = workspace.getLeavesOfType("canvas").filter(({ view }) => (view as CanvasView)?.file?.path === path);
    return open.length === panes.length && panes.every(({ view, before }) =>
      open.some(leaf => leaf.view === view) && snapshot(view) === before);
  };
  return {
    live, ready, open: panes.length > 0,
    show(next: string) {
      if (!ready()) throw busy();
      for (const { view, before } of panes) {
        display(view, before, next);
        view.lastSavedData = view.data = next;
        view.dirty = false;
      }
    },
  };
}

export function watchCanvases(workspace: Workspace, refused?: (path: string, error: unknown) => void) {
  const bound = new Map<CanvasView, () => void>();
  const attach = () => {
    const visible = new Set(workspace.getLeavesOfType("canvas").map(leaf => leaf.view));
    for (const [view, release] of bound) if (!visible.has(view)) release();
    for (const view of visible) {
      if (!checked(view) || bound.has(view) || originalOf(view)) continue;
      const original = view.setViewData;
      const own = Object.hasOwn(view, "setViewData");
      let base = view.lastSavedData, path = view.file?.path;
      const set: CanvasView["setViewData"] = (text, clear) => {
        if (clear || !view.file || view.file.path !== path || !base) {
          original.call(view, text, clear);
          path = view.file?.path;
          base = text;
          return;
        }
        try {
          const before = snapshot(view);
          const next = same(scene(before), scene(base)) ? text : weave(base, before, text);
          display(view, before, next);
          base = text;
          if (!same(scene(next), scene(text))) view.requestSave();
        } catch (error) {
          if (!refused) throw error;
          refused(view.file.path, error);
        }
      };
      view.setViewData = Object.assign(set, { [originalSet]: original });
      bound.set(view, () => {
        if (view.setViewData === set) {
          if (own) view.setViewData = original;
          else Reflect.deleteProperty(view, "setViewData");
        }
        bound.delete(view);
      });
    }
  };
  attach();
  const event = workspace.on("layout-change", attach);
  return () => {
    workspace.offref(event as never);
    for (const release of bound.values()) release();
  };
}
