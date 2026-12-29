import type { Extension } from "@codemirror/state";
import type { ContributedNoteMarks, ContributedNotePanels } from "../../contracts/editor.ts";
import { EditorCalls } from "./editor-calls.ts";
import type { MarkdownPostProcessor } from "./internals.ts";
import { createNoteMarksExtension, type NoteMarksPaneHandle } from "./note-marks.ts";
import { createNotePanelsExtension, type NotePanelsPaneHandle } from "./note-panels.ts";
import { createNotePicksExtension, type NotePicksPaneHandle } from "./note-picks.ts";
import { createNoteReadingHost, type NoteViews } from "./note-reading.ts";
import type { Trigger } from "./types.ts";

export type NoteExtension = Extension;

export interface NoteHostPorts {
  readonly triggers: () => readonly Trigger[];
  readonly noteMarks: () => readonly ContributedNoteMarks[];
  readonly notePanels: () => readonly ContributedNotePanels[];
  readonly isSuggestOpen: () => boolean;
}

export interface NoteHostController {
  readonly extension: Extension;
  readonly postProcessor: MarkdownPostProcessor;
  activate(ports: NoteHostPorts): void;
  handleModEnter(event: KeyboardEvent): boolean;
  focusPanel(): boolean;
  syncTriggers(): void;
  syncNoteMarks(): void;
  syncNotePanels(): void;
  /** An editor sees this by itself, a drawn note doesn't. */
  notesRenamed(): void;
  deactivate(): void;
}

export function createNoteHost(calls = new EditorCalls(), views?: NoteViews): NoteHostController {
  let active = false;
  let ports: NoteHostPorts | null = null;
  const pickPanes = new Set<NotePicksPaneHandle>();
  const markPanes = new Set<NoteMarksPaneHandle>();
  const panelPanes = new Set<NotePanelsPaneHandle>();

  const isActive = (): boolean => active;
  const getTriggers = (): readonly Trigger[] => (active && ports ? ports.triggers() : []);
  const getNoteMarks = (): readonly ContributedNoteMarks[] => (active && ports ? ports.noteMarks() : []);
  const getNotePanels = (): readonly ContributedNotePanels[] => (active && ports ? ports.notePanels() : []);
  const isSuggestOpen = (): boolean => (active && ports ? ports.isSuggestOpen() : false);

  const picksHost = createNotePicksExtension({
    calls,
    isActive,
    triggers: getTriggers,
    isSuggestOpen,
    registerPane(handle) {
      pickPanes.add(handle);
      return () => {
        pickPanes.delete(handle);
      };
    },
  });

  const marksExtension = createNoteMarksExtension({
    calls,
    isActive,
    contributors: getNoteMarks,
    registerPane(handle) {
      markPanes.add(handle);
      return () => {
        markPanes.delete(handle);
      };
    },
  });

  const panelsExtension = createNotePanelsExtension({
    calls,
    isActive,
    contributors: getNotePanels,
    registerPane(handle) {
      panelPanes.add(handle);
      return () => {
        panelPanes.delete(handle);
      };
    },
  });

  const readingHost = createNoteReadingHost(getNoteMarks, calls, views);

  return {
    extension: [picksHost.extension, marksExtension, panelsExtension],
    postProcessor: readingHost.processor,
    activate(nextPorts) {
      ports = nextPorts;
      active = true;
      for (const pane of [...pickPanes]) pane.refresh();
      for (const pane of [...markPanes]) pane.sync();
      for (const pane of [...panelPanes]) pane.sync();
      readingHost.sync();
    },
    handleModEnter(event) {
      return picksHost.handleModEnter(event);
    },
    focusPanel() {
      const focused = [...panelPanes].find(pane => pane.hasFocus());
      if (focused?.focusPanel()) return true;
      for (const pane of [...panelPanes]) {
        if (pane !== focused && pane.focusPanel()) return true;
      }
      return false;
    },
    syncTriggers() {
      for (const pane of [...pickPanes]) pane.refresh();
    },
    syncNoteMarks() {
      for (const pane of [...markPanes]) pane.sync();
      readingHost.sync();
    },
    syncNotePanels() {
      for (const pane of [...panelPanes]) pane.sync();
    },
    notesRenamed() {
      readingHost.sync();
    },
    deactivate() {
      active = false;
      ports = null;
      for (const pane of [...pickPanes]) pane.clear();
      for (const pane of [...markPanes]) pane.clear();
      for (const pane of [...panelPanes]) pane.clear();
      readingHost.sync();
    },
  };
}
