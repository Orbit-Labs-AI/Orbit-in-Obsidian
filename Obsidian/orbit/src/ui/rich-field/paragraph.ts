import type { EditorState, StateField, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { NotePaneId, NoteParagraph, NoteViewMode } from "../../contracts/editor.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { editorInfoField, editorLivePreviewField } from "./internals.ts";

const MAX_PARAGRAPH_SCAN = 200;

let nextPaneSerial = 0;
const paneIds = new WeakMap<EditorView, NotePaneId>();

export function paneIdOf(view: EditorView): NotePaneId {
  let id = paneIds.get(view);
  if (!id) {
    id = "note-pane-" + String(++nextPaneSerial);
    paneIds.set(view, id);
  }
  return id;
}

export interface OpenNoteInfo {
  readonly file: object;
  readonly note: string;
  readonly mode: Exclude<NoteViewMode, "reading">;
}

export function noteInfoOf(state: EditorState): OpenNoteInfo | null {
  const info = state.field(editorInfoField as unknown as StateField<unknown>, false) as
    | { file?: { path?: string } | null; orbitField?: true }
    | null
    | undefined;
  if (!info?.file?.path || info.orbitField) return null;
  const live = Boolean(state.field(editorLivePreviewField as unknown as StateField<boolean>, false));
  return {
    file: info.file,
    note: info.file.path,
    mode: live ? "live" : "source",
  };
}

export function paragraphAt(doc: Text, pos: number): NoteParagraph {
  const clamped = Math.max(0, Math.min(pos, doc.length));
  const anchor = doc.lineAt(clamped);
  let startLine = anchor.number;
  let endLine = anchor.number;
  if (anchor.text.trim().length > 0) {
    let steps = 0;
    while (startLine > 1 && steps < MAX_PARAGRAPH_SCAN) {
      if (doc.line(startLine - 1).text.trim().length === 0) break;
      startLine--;
      steps++;
    }
    steps = 0;
    while (endLine < doc.lines && steps < MAX_PARAGRAPH_SCAN) {
      if (doc.line(endLine + 1).text.trim().length === 0) break;
      endLine++;
      steps++;
    }
  }
  const from = doc.line(startLine).from;
  const to = doc.line(endLine).to;
  const text = doc.sliceString(from, to);
  if (startLine === endLine) return { from, to, text };
  const tree = parse(text);
  const offset = clamped - from;
  const block = tree.blockAt(clamped === anchor.to ? offset - 1 : offset);
  if (!block) return { from: anchor.from, to: anchor.to, text: anchor.text };
  const span = tree.locate(block).own;
  return { from: from + span.from, to: from + span.to, text: text.slice(span.from, span.to) };
}

export function isVimNormalMode(view: EditorView): boolean {
  return Boolean(view.dom.querySelector?.(".cm-fat-cursor"));
}

export function rectFromCoords(coords: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number } | null): DOMRect | undefined {
  if (!coords) return undefined;
  const width = Math.max(0, coords.right - coords.left);
  const height = Math.max(0, coords.bottom - coords.top);
  return {
    x: coords.left,
    y: coords.top,
    left: coords.left,
    right: coords.right,
    top: coords.top,
    bottom: coords.bottom,
    width,
    height,
    toJSON() {
      return {
        x: coords.left,
        y: coords.top,
        left: coords.left,
        right: coords.right,
        top: coords.top,
        bottom: coords.bottom,
        width,
        height,
      };
    },
  };
}
