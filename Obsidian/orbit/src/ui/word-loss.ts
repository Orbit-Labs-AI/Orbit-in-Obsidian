import type { Ground } from "./component.ts";
import { confirm } from "./parts/confirm/confirm.ts";

export function askBeforeLoss(ground: Ground, at: HTMLElement, secret: boolean, leave: () => void) {
  let allowed = false;
  const question = confirm({
    title: secret ? ["关闭并放弃未保存的密钥？", "Close without saving the key?"] : ["关闭并放弃未保存的输入？", "Close without saving your changes?"],
    says: secret ? ["密钥不会保留。请先保存，或在关闭后重新输入。", "Keys are not kept in drafts. Save first or enter the key again later."] : ["这台设备无法保留草稿。请先保存或复制输入的内容。", "This device could not keep your draft. Save or copy it first."],
    act: { label: ["放弃并关闭", "Discard and close"], onPress: () => { allowed = true; } },
  })({ ground, life: ground.view, at, event: at.ownerDocument.createEvent("Event") });
  question?.life.own(() => { if (allowed && at.isConnected) leave(); });
  return question;
}
