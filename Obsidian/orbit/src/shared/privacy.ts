import type { FileKey, FileRegister } from "../contracts/document.ts";

export type TargetPrivacy = "shared" | "private" | "unknown";

export interface TargetWorkspace {
  readonly kind: "solo" | "team";
}

export function classifyTarget(
  workspace: TargetWorkspace | undefined,
  register: Pick<FileRegister, "about"> | undefined,
  target: string | null,
  hasRecord?: (target: string) => boolean,
): TargetPrivacy {
  if (workspace?.kind !== "solo") return "unknown";
  if (target === null) return register ? "shared" : "unknown";
  if (target.startsWith("file:")) {
    if (!register) return "unknown";
    const info = register.about(target as FileKey);
    return info.is === "here" && Boolean(info.path) ? "shared" : "unknown";
  }
  const colon = target.indexOf(":");
  if (colon <= 0 || colon === target.length - 1) return "unknown";
  return hasRecord?.(target) ? "shared" : "unknown";
}
