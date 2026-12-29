import { createComposer } from "./composer.ts";
import { createField } from "./field.ts";
import { createShow } from "./show.ts";
import { createText } from "./text.ts";
import type { Fields } from "./types.ts";
import type { Shared } from "./writer.ts";

export { createField, createShow, createText, createComposer };

export function createFields(shared: Shared): Fields {
  return {
    field: (host, parent, options) => createField(host, parent, options, shared.triggers, shared.pasting),
    composer: (host, parent, options) => createComposer(host, parent, options, shared),
    text: (host, parent, options) => createText(host, parent, options, shared),
    show: (host, parent, options) => createShow(host, parent, options),
  };
}

export { allowFieldCommand, type FieldCommandRegistration, type FieldMenuSpec } from "./commands.ts";
export { Writings } from "./drafts.ts";
export { picked } from "./picks.ts";
export { textCommands, Triggers } from "./triggers.ts";
export type { Shared } from "./writer.ts";
export type {
  ActionButton,
  BannerHost,
  ButtonHost,
  DraftStore,
  FieldClock,
  FieldFrame,
  FieldFrameIds,
  FieldFrameStatus,
  MergeThree,
  RenderPreview,
} from "./ports.ts";
export type {
  Asked,
  Asking,
  Base,
  Choice,
  Composer,
  ComposerOptions,
  Draft,
  DraftKey,
  Field,
  FieldHost,
  FieldOptions,
  FieldOptionsBase,
  Fields,
  FurtherAction,
  Picked,
  Sending,
  SendingQuestion,
  Sent,
  SettleResult,
  Shape,
  ShowOptions,
  Text,
  TextOptions,
  Tick,
  Ticked,
  Trigger,
  WritingOptions,
} from "./types.ts";
