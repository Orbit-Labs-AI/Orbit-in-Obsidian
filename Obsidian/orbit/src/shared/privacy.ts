import type { FileKey, FileRegister } from "../contracts/document.ts";
import type { About } from "../kernel/index.ts";

export type TargetPrivacy = ReturnType<FileRegister["privacy"]>;

export interface TargetWorkspace {
  readonly kind: "solo" | "team";
}

export function classifyTarget(
  workspace: TargetWorkspace | undefined,
  register: Pick<FileRegister, "about" | "privacy"> | undefined,
  target: string,
  record?: (target: string) => { readonly $: Pick<About, "private"> } | undefined,
): TargetPrivacy {
  if (!workspace) return "unknown";
  if (target.startsWith("file:")) {
    if (!register) return "unknown";
    const info = register.about(target as FileKey);
    return info.is === "here" && info.path ? register.privacy(info.path) : "unknown";
  }
  const colon = target.indexOf(":");
  if (colon <= 0 || colon === target.length - 1) return "unknown";
  const row = record?.(target);
  if (!row) return "unknown";
  return row.$.private ? "private" : "shared";
}
