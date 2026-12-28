import { Component, Notice, type App, type EditorSuggest } from "obsidian";
import {
  editorHost,
  fields,
  type BoundFields,
  type ComposerHandle,
  type ComposerOptions,
  type ContributedTrigger,
  type EditorClockPort,
  type EditorHostBridge,
  type EditorMountedHost,
  type EditorRuntimePort,
  type FieldHandle,
  type FieldLife,
  type FieldOptions,
  type FieldsService,
  type ShowOptions,
  type ShownHandle,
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
  type FieldClock,
  type FieldHost,
  type MergeThree,
  type RenderPreview,
  type Shared,
  type Trigger,
} from "./rich-field/index.ts";
import { look } from "./rich-field/internals.ts";

export interface EditorServiceOptions {
  readonly registerEditorSuggest?: (suggest: EditorSuggest<unknown>) => void;
  readonly unregisterEditorSuggest?: (suggest: EditorSuggest<unknown>) => void;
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

function adaptTrigger(item: ContributedTrigger, language: () => "zh" | "en"): Trigger {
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
    ...(code.strip ? { strip: (picks, line, change) => code.strip!(picks, line, change) } : {}),
    ...(code.before ? { before: (asked, signal) => code.before!(asked, signal) } : {}),
    ...(code.sent ? { sent: (asked, made) => code.sent!(asked, made) } : {}),
  };
}

export interface OfferedEditorServices {
  readonly entries: readonly (readonly [Service, unknown])[];
  readonly fields: FieldsService;
  dispose(): void;
}

export function createEditorServices(
  app: App,
  options: EditorServiceOptions = {},
): OfferedEditorServices {
  let activeService: FieldsService | undefined;
  let activeDispose: (() => void) | undefined;

  const adaptClock = (clock: EditorClockPort): FieldClock => ({
    now: () => clock.now(),
    ["setTimeout"]: (fn: () => void, ms: number) => clock.after(ms, fn),
    ["clearTimeout"]: (handle: unknown) => {
      if (typeof handle === "function") (handle as () => void)();
    },
  });

  const bridge: EditorHostBridge = {
    mount(runtime: EditorRuntimePort): EditorMountedHost {
      const clock = adaptClock(runtime.clock);
      const writings = new Writings(runtime.store, clock);
      const triggerSuggest = new Triggers(app);
      const workspace = app.workspace as unknown as WorkspaceWithSuggest;
      const registerSuggest = options.registerEditorSuggest ?? (s => workspace.editorSuggest?.addSuggest?.(s));
      const unregisterSuggest = options.unregisterEditorSuggest ?? (s => workspace.editorSuggest?.removeSuggest?.(s));
      registerSuggest(triggerSuggest as unknown as EditorSuggest<unknown>);

      const builtInSlash = textCommands(app);
      const syncTriggers = () => {
        triggerSuggest.all.clear();
        triggerSuggest.add(builtInSlash);
        for (const item of runtime.triggers()) {
          triggerSuggest.add(adaptTrigger(item, runtime.language));
        }
      };
      syncTriggers();

      const shared: Shared = {
        triggers: triggerSuggest.all,
        writings,
        clock,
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

        const host: FieldHost = { app, owner };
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
          show(parent: HTMLElement, showOptions: ShowOptions): ShownHandle {
            return settleLate(factory.show(host, parent, showOptions));
          },
        };
      };

      const dispose = () => {
        if (disposed) return;
        disposed = true;
        activeService = undefined;
        activeDispose = undefined;
        for (const owner of [...activeOwners]) {
          activeOwners.delete(owner);
          owner.unload();
        }
        openFields.clear();
        triggerSuggest.close();
        triggerSuggest.all.clear();
        unregisterSuggest(triggerSuggest as unknown as EditorSuggest<unknown>);
      };

      activeService = fieldsService;
      activeDispose = dispose;

      return {
        fields: fieldsService,
        syncTriggers,
        flush: () => writings.flush(),
        tidy: now => writings.tidy(now),
        status: () => {
          const found = look(app);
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
