import { createComposer } from "./composer.ts";
import { createField } from "./field.ts";
import { createShow } from "./show.ts";
import { createText } from "./text.ts";
import type { Fields } from "./types.ts";
import type { Shared } from "./writer.ts";

export { createField, createShow, createText, createComposer };

export function createFields(shared: Shared): Fields {
  return {
    field: (host, parent, options) => createField(host, parent, options, shared.triggers),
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
export {
  declarations,
  type Asked,
  type Asking,
  type Base,
  type Choice,
  type Composer,
  type ComposerOptions,
  type Draft,
  type DraftKey,
  type DraftPlace,
  type Field,
  type FieldHost,
  type FieldOptions,
  type FieldOptionsBase,
  type Fields,
  type FurtherAction,
  type Picked,
  type Sending,
  type SendingQuestion,
  type Sent,
  type SettleResult,
  type Shape,
  type ShowOptions,
  type Text,
  type TextOptions,
  type Tick,
  type Ticked,
  type Trigger,
  type WritingOptions,
} from "./types.ts";
