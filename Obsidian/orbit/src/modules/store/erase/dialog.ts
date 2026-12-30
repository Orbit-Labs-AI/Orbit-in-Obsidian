import {
  cancelErase,
  eraseDialogCopy,
  type PendingEraseRow,
  eraseNow,
  previewErase,
  type TargetRef,
} from "../../../contracts/erase.ts";
import type { Gesture, Name, Of, Speaker, Stay } from "../../../kernel/index.ts";
import { eraseTime, itemNames, reviewedTargets } from "../../../ui/erase.ts";
import { confirm, pair, type ConfirmSpec, type From } from "../../../ui/index.ts";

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

export function cancelScheduled(stay: Stay, row: PendingEraseRow, press: (event: Event) => Gesture | undefined) {
  const [zh, en] = eraseTime(row.eraseAt);
  return confirm({
    title: ["停止这次定时抹除？", "Stop this scheduled erasure?"],
    says: [`这台设备将不再于 ${zh} 抹除以下内容。取消排期不会恢复已删除的内容。`, `This device will no longer erase the following at ${en}. Canceling won’t restore deleted items.`],
    items: [row.label], tone: "main",
    act: { label: ["停止抹除", "Stop erasure"], onPress: from =>
      stay.call(cancelErase, { ticket: row.ticket }, { expect: row.$.revision, press: press(from.event) }) },
  });
}

export function buildEraseConfirmSpec(
  preview: Pick<ErasePreview, "items" | "limits" | "staying">,
  options: {
    readonly subject?: EraseDialogSubject;
    readonly onConfirm: (from: From) => unknown;
  },
): ConfirmSpec {
  const copy = eraseDialogCopy(preview, options.subject);
  return {
    title: pair(copy.title),
    says: pair(copy.says),
    items: copy.items,
    tone: copy.tone,
    act: {
      label: pair(copy.actionLabel),
      onPress: options.onConfirm,
    },
  };
}

export function openEraseConfirm(
  from: From,
  preview: ErasePreview,
  options: EraseConfirmOptions,
) {
  return confirm(buildEraseConfirmSpec(itemNames(preview, from.ground.host.language.value), {
    ...(options.subject ? { subject: options.subject } : {}),
    onConfirm: nextFrom => options.onConfirm(nextFrom, preview),
  }))(from);
}

export function reviewedErase(preview: ErasePreview): Of<typeof eraseNow.input> {
  return {
    scope: preview.scope,
    targets: reviewedTargets(preview),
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
