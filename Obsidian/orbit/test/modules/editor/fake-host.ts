import {
  editorHost,
  fields,
  type BoundFields,
  type ComposerHandle,
  type ComposerOptions,
  type DraftBase,
  type EditorDraftPort,
  type EditorHostBridge,
  type EditorRuntimePort,
  type FieldHandle,
  type FieldLife,
  type FieldOptions,
  type FieldsService,
  type MarkdownHandle,
  type PickedItem,
  type ShowOptions,
  type ShownHandle,
  type TextHandle,
  type TextOptions,
} from "../../../src/contracts/editor.ts";
import { offer, Refusal } from "../../../src/kernel/index.ts";
import { Writings, type Writing } from "../../../src/ui/rich-field/drafts.ts";

class StubEl {
  readonly tagName: string;
  constructor(tagName = "div") {
    this.tagName = tagName.toUpperCase();
  }
}

export function createFakeLife(): FieldLife & { end(): void; readonly ended: boolean } {
  const ends = new Set<() => void>();
  let ended = false;
  return {
    get ended() {
      return ended;
    },
    own(fn) {
      if (ended) {
        fn();
        return () => {};
      }
      const once = () => {
        if (ends.delete(once)) fn();
      };
      ends.add(once);
      return once;
    },
    end() {
      if (ended) return;
      ended = true;
      for (const fn of [...ends].reverse()) fn();
      ends.clear();
    },
  };
}

interface TrackedBox {
  readonly writing: Writing;
  readonly field: FieldHandle;
}

export function createFakeEditorServices(keep?: import("../../../src/ui/draft.ts").Keep) {
  let mounts = 0;
  let activeService: FieldsService | undefined;
  let isDisposed = false;
  let lastLang: "zh" | "en" = "zh";
  let lastAct: { readonly id: string; readonly name: string } = { id: "", name: "" };
  let activeTriggerIds: string[] = [];
  let activeNoteMarkIds: string[] = [];
  let activeNotePanelIds: string[] = [];
  let focusPanelCalls = 0;
  let focusPanelResult = false;
  let lastStore: EditorDraftPort | undefined;
  const handles = new Set<ShownHandle>();
  const openFieldHandles = new Set<ShownHandle>();
  const boxes = new WeakMap<ComposerHandle, TrackedBox>();

  const bridge: EditorHostBridge = {
    mount(runtime: EditorRuntimePort) {
      mounts++;
      isDisposed = false;
      lastStore = runtime.store;
      const writings = new Writings(runtime.store, runtime.clock, keep && { keep, person: runtime.actor().id });
      const syncTriggers = () => {
        activeTriggerIds = runtime.triggers().map(item => item.id);
      };
      const syncNoteMarks = () => {
        activeNoteMarkIds = (runtime.noteMarks?.() ?? []).map(item => item.id);
      };
      const syncNotePanels = () => {
        activeNotePanelIds = (runtime.notePanels?.() ?? []).map(item => item.id);
      };
      syncTriggers();
      syncNoteMarks();
      syncNotePanels();

      const track = <T extends ShownHandle>(life: FieldLife, handle: T, isField: boolean, onUnload: () => void): T => {
        let done = false;
        const close = () => {
          if (done) return;
          done = true;
          handles.delete(handle);
          if (isField) openFieldHandles.delete(handle);
          onUnload();
        };
        const originalUnload = handle.unload.bind(handle);
        handle.unload = () => {
          close();
          originalUnload();
        };
        handles.add(handle);
        if (isField) openFieldHandles.add(handle);
        life.own(close);
        return handle;
      };

      const service: FieldsService = (life: FieldLife): BoundFields => {
        if (!activeService) throw new Refusal("off", fields.missing);
        lastLang = runtime.language();
        lastAct = runtime.actor();
        const makeField = (options: FieldOptions): FieldHandle => {
          let value = options.text ?? "";
          let locked = false;
          const el = new StubEl("div") as unknown as HTMLElement;
          return {
            el,
            get text() {
              return value;
            },
            set text(next: string) {
              value = next;
            },
            get empty() {
              return value.trim().length === 0;
            },
            composing: false,
            get locked() {
              return locked;
            },
            set locked(next: boolean) {
              locked = next;
            },
            kind: "plain",
            focus() {},
            insert(chunk: string) {
              value += chunk;
              options.onInput?.();
            },
            unload() {},
          };
        };

        return {
          field(_parent: HTMLElement, options: FieldOptions): FieldHandle {
            const handle = makeField(options);
            return track(life, handle, true, () => {});
          },
          composer(_parent: HTMLElement, options: ComposerOptions): ComposerHandle {
            const { writing, first, leave } = writings.take(options.draft);
            const field = makeField({ label: options.label, text: writing.mine ? writing.text : options.text ?? "" });
            const stopWatch = writing.watch(() => {
              if (writing.mine && field.text !== writing.text) field.text = writing.text;
            });
            if (first) {
              writing.base ??= options.base;
              void writing.load(found => {
                writing.adopt(found);
                field.text = found.text;
                writing.tell();
              });
            } else {
              void writing.whenLoaded().then(() => {
                if (writing.mine) field.text = writing.text;
              });
            }
            const handle: ComposerHandle = {
              field,
              get state() {
                return field.empty ? "empty" : "draft";
              },
              async send(action = "send") {
                const res = await options.send(field.text, {
                  key: "req",
                  picks: writing.picks,
                  lapsed: [],
                  base: writing.base,
                  action,
                  question: "none",
                });
                if ("done" in res) {
                  await writing.forget(res.base);
                  field.text = "";
                }
              },
              async discard() {
                await writing.forget(options.base);
                field.text = "";
              },
              atWork() {},
              changed(base: DraftBase) {
                writing.base = base;
              },
              async settle() {
                await writing.flush();
                if (writing.kept === "only here") return "only here";
                return writing.mine ? "kept" : "saved";
              },
              unload() {},
            };
            boxes.set(handle, { writing, field });
            return track(life, handle, true, () => {
              stopWatch();
              void leave();
            });
          },
          text(_parent: HTMLElement, options: TextOptions): TextHandle {
            const el = new StubEl("div") as unknown as HTMLElement;
            let active: FieldHandle | null = null;
            const handle: TextHandle = {
              el,
              get field() {
                return active;
              },
              edit() {
                active ??= makeField({ label: options.label, text: options.base.text });
                return active;
              },
              changed() {},
              async settle() {
                return "saved";
              },
              unload() {
                active?.unload();
                active = null;
              },
            };
            return track(life, handle, true, () => {
              active?.unload();
              active = null;
            });
          },
          show(_parent: HTMLElement, _options: ShowOptions): MarkdownHandle {
            const handle: MarkdownHandle = { unload() {}, async update() {} };
            return track(life, handle, false, () => {});
          },
        };
      };

      activeService = service;
      return {
        fields: service,
        syncTriggers,
        syncNoteMarks,
        syncNotePanels,
        flush: () => writings.flush(),
        isOpen: key => writings.isOpen(key),
        status: () => ({ mode: "plain", missing: [], openFields: openFieldHandles.size }),
        focusPanel: () => {
          focusPanelCalls++;
          return focusPanelResult;
        },
        dispose: () => {
          isDisposed = true;
          activeService = undefined;
          for (const handle of [...handles]) handle.unload();
          handles.clear();
          openFieldHandles.clear();
          activeTriggerIds = [];
          activeNoteMarkIds = [];
          activeNotePanelIds = [];
        },
      };
    },
  };

  const fieldsProvider: FieldsService = life => {
    if (!activeService) throw new Refusal("off", fields.missing);
    return activeService(life);
  };

  return {
    services: [offer(editorHost, bridge), offer(fields, fieldsProvider)] as const,
    mountCount: () => mounts,
    activeHandles: () => handles.size,
    disposed: () => isDisposed,
    lastLanguage: () => lastLang,
    lastActor: () => lastAct,
    triggerIds: () => [...activeTriggerIds],
    noteMarkIds: () => [...activeNoteMarkIds],
    notePanelIds: () => [...activeNotePanelIds],
    focusPanelCalls: () => focusPanelCalls,
    setFocusPanelResult: (value: boolean) => {
      focusPanelResult = value;
    },
    store: () => {
      if (!lastStore) throw new Error("The editor host is not mounted");
      return lastStore;
    },
    parent: () => new StubEl("div") as unknown as HTMLElement,
    typeIn(box: ComposerHandle, text: string, picks: readonly PickedItem[] = []) {
      const tracked = boxes.get(box);
      if (!tracked) throw new Error("Unknown composer handle");
      tracked.field.text = text;
      tracked.writing.text = text;
      tracked.writing.picks = picks;
      tracked.writing.touch();
      tracked.writing.tell();
    },
    picksOf(box: ComposerHandle): readonly PickedItem[] {
      return boxes.get(box)?.writing.picks ?? [];
    },
  };
}
