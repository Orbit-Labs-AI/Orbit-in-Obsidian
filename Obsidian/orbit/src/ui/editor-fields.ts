import type { App, EditorSuggest, KeymapEventHandler } from "obsidian";
import {
  editorHost,
  fields,
  type BoundFields,
  type ComposerHandle,
  type ComposerOptions,
  type ContributedTrigger,
  type EditorHostBridge,
  type EditorMountedHost,
  type EditorRuntimePort,
  type FieldHandle,
  type FieldLife,
  type FieldOptions,
  type FieldsService,
  type ShowOptions,
  type MarkdownHandle,
  type TextHandle,
  type TextOptions,
} from "../contracts/editor.ts";
import { offer, Refusal, type Pane, type Service } from "../kernel/index.ts";
import {
  createFields,
  textCommands,
  Triggers,
  Writings,
  type BannerHost,
  type ButtonHost,
  type FieldHost,
  type MergeThree,
  type RenderPreview,
  type Shared,
  type Trigger,
} from "./rich-field/index.ts";
import { DeviceWords, finishWrites } from "./unsent.ts";
import { vaultKeep } from "./obsidian.ts";
import { EditorCalls, type EditorReport } from "./rich-field/editor-calls.ts";
import { prependScopeHandler } from "./rich-field/commands.ts";
import { Component, look, MarkdownView, Notice, type InternalApp, type MarkdownPostProcessor } from "./rich-field/internals.ts";
import { renderWith } from "./rich-field/rendered.ts";
import { createNoteHost, type NoteExtension } from "./rich-field/note-host.ts";

export interface EditorServiceOptions {
  readonly language?: import("./host.ts").Host["language"];
  /** Holds the fields while the editor runs, for the parts of the interface. */
  readonly writing?: import("./host.ts").Host["writing"];
  readonly report?: (where: string, error: unknown) => void;
  readonly registerEditorSuggest?: (suggest: EditorSuggest<unknown>) => void;
  readonly unregisterEditorSuggest?: (suggest: EditorSuggest<unknown>) => void;
  readonly registerEditorExtension?: (extension: NoteExtension) => void;
  readonly registerMarkdownPostProcessor?: (processor: MarkdownPostProcessor) => void;
  readonly pasting?: NoteExtension;
  readonly merge?: MergeThree;
  readonly banner?: BannerHost;
  readonly button?: ButtonHost;
  readonly render?: RenderPreview;
  readonly notify?: (message: string, durationMs?: number) => void;
}

interface WorkspaceWithSuggest {
  editorSuggest?: {
    addSuggest?(suggest: EditorSuggest<unknown>): void;
    removeSuggest?(suggest: EditorSuggest<unknown>): void;
  };
}

function adaptTrigger(item: ContributedTrigger, language: () => "zh" | "en", calls: EditorCalls): Trigger {
  const { id, data, code } = item;
  return {
    id,
    opens: data.opens,
    ...(code.notAfter ? { notAfter: code.notAfter } : {}),
    ...(data.blanks !== undefined ? { blanks: data.blanks } : {}),
    ...(data.where ? { where: data.where } : {}),
    ...(code.now ? { get now(): string { return code.now![language()]; } } : {}),
    find: asking => code.find(asking),
    show: (entry, row) => code.show(entry, row),
    ...(code.into ? { into: entry => code.into!(entry) } : {}),
    text: (entry, asking) => code.text(entry, asking),
    ...(code.value ? { value: entry => code.value!(entry) } : {}),
    ...(code.chosen
      ? {
          chosen: (entry, choice) =>
            code.chosen!(entry, {
              asking: choice.asking,
              pane: choice.view as unknown as Pane,
              at: choice.at,
              ...(choice.pick ? { pick: choice.pick } : {}),
              now: choice.now,
            }),
        }
      : {}),
    ...(code.going ? { going: now => code.going!(now) } : {}),
    ...(code.onPicks ? { onPicks: update => calls.run(id, "onPicks", () => code.onPicks!(update)) } : {}),
    ...(code.waiting ? { waiting: query => code.waiting!(query) } : {}),
    ...(code.act ? { act: run => code.act!(run) } : {}),
    ...(code.strip ? { strip: (picks, line, change, now) => calls.run(id, "strip", () => code.strip!(picks, line, change, now)) } : {}),
    ...(code.before ? { before: (asked, signal) => code.before!(asked, signal) } : {}),
    ...(code.sent ? { sent: (asked, made) => code.sent!(asked, made) } : {}),
  };
}

export interface OfferedEditorServices {
  readonly ready: Promise<void>;
  readonly entries: readonly (readonly [Service, unknown])[];
  readonly fields: FieldsService;
  dispose(): void;
}

export function createEditorServices(
  app: App,
  options: EditorServiceOptions = {},
): OfferedEditorServices {
  let activeService: FieldsService | undefined;
  let ready = Promise.resolve();
  let activeDispose: (() => void) | undefined;
  let moduleOf: EditorRuntimePort["moduleOf"] | undefined;
  const report: EditorReport = (where, error, owner) => {
    const module = moduleOf?.(owner);
    options.report?.(module && !where.startsWith(module + ".") ? module + "." + where : where, error);
  };
  const calls = new EditorCalls(report, options.language);
  const noteHost = createNoteHost(calls, {
    fileAt: path => app.vault.getAbstractFileByPath(path),
    showLine(root, line) {
      const view = app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).find(view => view instanceof MarkdownView && view.previewMode.containerEl === root.parentElement?.parentElement);
      if (view instanceof MarkdownView) view.previewMode.applyScroll(line);
      return !!view;
    },
  });
  options.registerEditorExtension?.(noteHost.extension);
  options.registerMarkdownPostProcessor?.(noteHost.postProcessor);

  const bridge: EditorHostBridge = {
    mount(runtime: EditorRuntimePort): EditorMountedHost {
      const writings = new Writings(runtime.store, runtime.clock, {
        person: runtime.actor().id,
        keep: vaultKeep(app, error => options.report?.("editor.drafts", error)),
      }, runtime.holdDraft);
      const drafts = new DeviceWords(runtime.store, runtime.clock), detach = drafts.attach(app);
      ready = drafts.ready.catch(error => report("editor.drafts", error, "editor"));
      moduleOf = runtime.moduleOf;
      const triggerSuggest = new Triggers(app, calls);
      const workspace = app.workspace as unknown as WorkspaceWithSuggest;
      const registerSuggest = options.registerEditorSuggest ?? (s => workspace.editorSuggest?.addSuggest?.(s));
      const unregisterSuggest = options.unregisterEditorSuggest ?? (s => workspace.editorSuggest?.removeSuggest?.(s));
      registerSuggest(triggerSuggest as unknown as EditorSuggest<unknown>);

      const builtInSlash = textCommands(app);
      const syncTriggers = () => {
        triggerSuggest.all.clear();
        triggerSuggest.add(builtInSlash);
        for (const item of runtime.triggers()) {
          triggerSuggest.add(adaptTrigger(item, runtime.language, calls));
        }
        noteHost.syncTriggers();
      };
      const syncNoteMarks = () => {
        noteHost.syncNoteMarks();
      };
      const syncNotePanels = () => {
        noteHost.syncNotePanels();
      };
      syncTriggers();
      const renamed = app.vault.on("rename", () => noteHost.notesRenamed());
      noteHost.activate({
        triggers: () => [...triggerSuggest.all],
        noteMarks: () => runtime.noteMarks?.() ?? [],
        notePanels: () => runtime.notePanels?.() ?? [],
        isSuggestOpen: () => triggerSuggest.hasOpenList(),
      });
      const stopRendering = renderWith(app, (root, reading) => {
        for (const { id, code } of runtime.noteMarks?.() ?? []) {
          if (code.rendered) calls.run(id, "rendered", () => code.rendered!(root, reading));
        }
      });
      const rootScope = (app as InternalApp).scope;
      let modEnterHandler: KeymapEventHandler | undefined;
      if (rootScope) {
        modEnterHandler = prependScopeHandler(rootScope, null, null, event =>
          noteHost.handleModEnter(event) ? false : undefined,
        );
      }

      const shared: Shared = {
        triggers: triggerSuggest.all,
        writings,
        clock: runtime.clock,
        ...(options.pasting ? { pasting: options.pasting } : {}),
        ...(options.merge ? { merge: options.merge } : {}),
        ...(options.banner ? { banner: options.banner } : {}),
        ...(options.button ? { button: options.button } : {}),
        ...(options.render ? { render: options.render } : {}),
        notify:
          options.notify ??
          ((message, durationMs) => {
            new Notice(message, durationMs);
          }),
      };

      const factory = createFields(shared);
      const activeOwners = new Set<Component>();
      const openFields = new Set<Component>();
      let disposed = false;

      const trackOpen = <T extends Component>(component: T): T => {
        openFields.add(component);
        component.register(() => {
          openFields.delete(component);
        });
        return component;
      };

      const fieldsService: FieldsService = (life: FieldLife): BoundFields => {
        if (disposed || !activeService) throw new Refusal("off", fields.missing);
        const owner = new Component();
        let ownerEnded = false;
        const endOwner = () => {
          if (ownerEnded) return;
          ownerEnded = true;
          activeOwners.delete(owner);
          owner.unload();
        };
        if (life.ended) {
          ownerEnded = true;
        } else {
          owner.load();
          activeOwners.add(owner);
          life.own(endOwner);
        }

        const host: FieldHost = { app, owner, language: calls.language };
        const settleLate = <T extends Component>(made: T): T => {
          if (ownerEnded || disposed) made.unload();
          return made;
        };

        return {
          field(parent: HTMLElement, fieldOptions: FieldOptions): FieldHandle {
            return settleLate(trackOpen(factory.field(host, parent, fieldOptions)));
          },
          composer(parent: HTMLElement, composerOptions: ComposerOptions): ComposerHandle {
            return settleLate(trackOpen(factory.composer(host, parent, composerOptions)));
          },
          text(parent: HTMLElement, textOptions: TextOptions): TextHandle {
            return settleLate(trackOpen(factory.text(host, parent, textOptions)));
          },
          show(parent: HTMLElement, showOptions: ShowOptions): MarkdownHandle {
            return settleLate(factory.show(host, parent, showOptions));
          },
        };
      };

      const dispose = () => {
        if (disposed) return;
        disposed = true;
        detach();
        activeService = undefined;
        if (options.writing) options.writing.value = null;
        activeDispose = undefined;
        for (const owner of [...activeOwners]) {
          activeOwners.delete(owner);
          owner.unload();
        }
        if (modEnterHandler && rootScope) {
          rootScope.unregister(modEnterHandler);
          modEnterHandler = undefined;
        }
        openFields.clear();
        app.vault.offref(renamed);
        stopRendering();
        noteHost.deactivate();
        triggerSuggest.close();
        triggerSuggest.all.clear();
        unregisterSuggest(triggerSuggest as unknown as EditorSuggest<unknown>);
      };

      activeService = fieldsService;
      if (options.writing) options.writing.value = fieldsService;
      activeDispose = dispose;

      return {
        fields: fieldsService,
        fault: (id, method, error) => calls.fault(id, method, error),
        syncTriggers,
        syncNoteMarks,
        syncNotePanels,
        focusPanel: () => noteHost.focusPanel(),
        flush: () => finishWrites([writings.flush(), drafts.flush()]),
        forgetDraft: key => drafts.forget(key),
        syncDrafts: () => drafts.sync().catch(error => report("editor.drafts", error, "editor")),
        isOpen: key => writings.isOpen(key) || drafts.writing(key),
        status: () => {
          const found = look(app, calls.language);
          return {
            mode: found.Base ? "native" : "plain",
            missing: found.gone.map(item => item.name),
            openFields: openFields.size,
          };
        },
        dispose,
      };
    },
  };

  const fieldsProvider: FieldsService = life => {
    if (!activeService) throw new Refusal("off", fields.missing);
    return activeService(life);
  };

  return {
    get ready() { return ready; },
    entries: [offer(editorHost, bridge), offer(fields, fieldsProvider)],
    fields: fieldsProvider,
    dispose: () => {
      activeDispose?.();
    },
  };
}

export function offerEditorServices(
  app: App,
  options: EditorServiceOptions = {},
): readonly (readonly [Service, unknown])[] {
  return createEditorServices(app, options).entries;
}
