import {
  eraseDialogCopy, eraseLimits, eraseRefusals, pendingErases, previewErase, scheduleErase, type TargetRef,
} from "../contracts/erase.ts";
import { Refusal, type Gesture, type Of, type Stay } from "../kernel/index.ts";
import { confirm } from "./parts/confirm/confirm.ts";
import { toast } from "./parts/toast/toast.ts";
import type { From } from "./press.ts";
import { counted, type Language, type Words } from "./words.ts";

type ErasePreview = Of<typeof previewErase.output>;

export function itemNames(preview: ErasePreview, language: Language): ErasePreview {
  if (preview.scope !== "private") return preview;
  return { ...preview, items: preview.items.map((item, index) => {
    if (item.label !== item.key.slice(0, eraseLimits.maxLabel)) return item;
    const name = item.of === "alphaino.turns" || item.key.startsWith("msg:")
      ? { en: "Chat message", zh: "对话消息" }
      : item.key.startsWith("attachment:")
        ? { en: "Attachment", zh: "附件" }
        : { en: `Item ${index + 1}`, zh: `第 ${index + 1} 项` };
    return { ...item, label: name[language] };
  }) };
}

export function eraseTime(at: string | number): Words {
  const date = new Date(at);
  return [date.toLocaleString("zh-CN"), date.toLocaleString("en")];
}

export function reviewedTargets(preview: ErasePreview) {
  return preview.items.map(({ of, key, revision }) => ({ of, key, revision }));
}

export async function scheduleDeleted(
  stay: Stay, from: From, target: TargetRef, revision: string, deleteAct: string, press: (event: Event) => Gesture | undefined,
) {
  const { out } = await stay.call(previewErase, { targets: [target] });
  const first = out.items[0];
  if (out.scope !== "private" || !first || first.of !== target.of || first.key !== target.key ||
      first.revision !== revision || out.stayingTargets?.length) throw new Refusal("stale", eraseRefusals.stale);
  const preview = itemNames(out, from.ground.host.language.value);
  const copy = eraseDialogCopy(preview);
  const targets = reviewedTargets(preview);
  const pending = () => [...stay.all(pendingErases)].some(row => row.scope === "private" &&
    row.targets.some(item => item.of === target.of && item.key === target.key && item.revision === revision));
  const [zh, en] = eraseTime(stay.now() + eraseLimits.defaultGraceMs);
  const [waitZh, waitEn] = counted(eraseLimits.defaultGraceMs / 3_600_000, "小时", "hour", "hours");
  const [filesZh, filesEn] = counted(preview.attachments, "个附件", "attachment", "attachments");
  return confirm({
    title: [`安排 ${waitZh}后彻底抹除？`, `Erase for good in ${waitEn}?`],
    says: [`现在确认，预计于 ${zh} 抹除。此前可在“维护”的“存储与记录”中取消，撤销删除也会取消排期。${copy.says.zh}`,
      `If you confirm now, erasure is due at ${en}. Cancel before then in Maintenance under Store and records, or undo the deletion. ${copy.says.en}`],
    items: preview.attachments ? [...copy.items, from.ground.host.language.value === "zh" ? filesZh : filesEn] : copy.items,
    tone: copy.tone,
    act: {
      label: ["安排抹除", "Schedule erasure"],
      blocked: pending() ? ["已安排抹除，可在“存储与记录”中取消。", "Already scheduled. Cancel in Store and records."] : undefined,
      onPress: async next => {
        if (pending()) throw new Refusal("stale", eraseRefusals.stale);
        const { out: ticket } = await stay.call(scheduleErase, {
          scope: "private", targets, deleteActs: [deleteAct],
          delayMs: eraseLimits.defaultGraceMs, label: preview.items[0]!.label,
        }, { press: press(next.event) });
        const [zh, en] = eraseTime(ticket.eraseAt);
        toast(from.ground, { text: [`已安排于 ${zh} 彻底抹除。可在“维护”的“存储与记录”中取消。`, `Scheduled for ${en}. Cancel in Maintenance under Store and records.`] });
      },
    },
  })(from);
}
