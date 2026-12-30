import {
  eraseDialogCopy,
  eraseNow,
  previewErase,
  type TargetRef,
} from "../../../contracts/erase.ts";
import type { Gesture, Name, Of, Speaker } from "../../../kernel/index.ts";
import { confirm, type ConfirmSpec, type From, type Words } from "../../../ui/index.ts";

export type ErasePreview = Of<typeof previewErase.output>;
export type EraseOutcome = Of<typeof eraseNow.output>;

export interface EraseDialogSubject {
  readonly singular: Name;
  readonly plural: Name;
}

export interface EraseConfirmOptions {
  readonly subject?: EraseDialogSubject;
  readonly onConfirm: (from: From, preview: ErasePreview) => unknown;
}

export interface ConfirmEraseOptions {
  readonly subject?: EraseDialogSubject;
  readonly press?: (event: Event) => Gesture | undefined;
  readonly onErased?: (outcome: EraseOutcome, preview: ErasePreview) => void;
}

const pairWords = (name: Name): Words => [name.zh, name.en];

export function buildEraseConfirmSpec(
  preview: Pick<ErasePreview, "items" | "limits" | "staying">,
  options: {
    readonly subject?: EraseDialogSubject;
    readonly onConfirm: (from: From) => unknown;
  },
): ConfirmSpec {
  const copy = eraseDialogCopy(preview, options.subject);
  return {
    title: pairWords(copy.title),
    says: pairWords(copy.says),
    items: copy.items,
    tone: copy.tone,
    act: {
      label: pairWords(copy.actionLabel),
      onPress: options.onConfirm,
    },
  };
}

export function openEraseConfirm(
  from: From,
  preview: ErasePreview,
  options: EraseConfirmOptions,
) {
  return confirm(buildEraseConfirmSpec(preview, {
    ...(options.subject ? { subject: options.subject } : {}),
    onConfirm: nextFrom => options.onConfirm(nextFrom, preview),
  }))(from);
}

export function reviewedErase(preview: ErasePreview): Of<typeof eraseNow.input> {
  return {
    scope: preview.scope,
    targets: preview.items.map(({ of, key, revision }) => ({ of, key, revision })),
    ...(preview.stayingTargets !== undefined ? { staying: preview.stayingTargets } : {}),
  };
}

export async function confirmEraseTargets(
  stay: Pick<Speaker, "call">,
  from: From,
  targets: readonly TargetRef[],
  options: ConfirmEraseOptions = {},
) {
  const { out: preview } = await stay.call(previewErase, { targets });
  return openEraseConfirm(from, preview, {
    ...(options.subject ? { subject: options.subject } : {}),
    onConfirm: async nextFrom => {
      const press = options.press?.(nextFrom.event);
      const { out } = await stay.call(
        eraseNow,
        reviewedErase(preview),
        press ? { press } : {},
      );
      options.onErased?.(out, preview);
    },
  });
}
